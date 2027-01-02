// The page, its answers and one action (open a session in the Claude app), for this computer only.
//   node server.mjs [--open] [--port 4600] [--idle-exit 10]
import http from 'node:http';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Logs } from './lib/logs.mjs';
import { stats } from './lib/stats.mjs';
import { liveSessions, openSessions } from './lib/live.mjs';
import { Alerts } from './lib/alerts.mjs';
import { Crew, fits, goOnPrompt, nowOf, onTask, OUTCOMES, REVIEWS, reviewPrompt, taskPrompt } from './lib/crew.mjs';
import { readPlace } from './lib/place.mjs';
import { Prs } from './lib/prs.mjs';
import { Guard, pageOf, readKey } from './lib/key.mjs';
import { finish, heldBy, newQueue, outcome, queuePrompt, runAnyway, step, tightLimit, waitingIn } from './lib/queue.mjs';
import { Plugins } from './lib/reload.mjs';
import { Reports } from './lib/reports.mjs';
import { isOwnPath, openLink, playSound } from './lib/system.mjs';
import { isNewer, VERSION } from './lib/version.mjs';
import { robotFile, STATES } from './public/robot.js';

const PAGE = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/robot.js': ['robot.js', 'text/javascript'], '/robot.css': ['robot.css', 'text/css'], '/style.css': ['style.css', 'text/css'] };
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const SKILL = path.join(path.dirname(PUBLIC), '..', 'skills', 'review-project', 'SKILL.md').replaceAll('\\', '/');
const SCAN_MS = 2000;
const RESERVED = /^(con|prn|aux|nul|(com|lpt)\d)$/; // on a Mac too: the project may come to a Windows computer later
const BRIEF_MAX = 4000; // the same as in hooks/robots.tsx

/** The body of a small request; null when it is too long. */
async function bodyOf(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) { if ((size += part.length) > 32_768) return null; parts.push(part); }
  return Buffer.concat(parts).toString('utf8');
}

/** `key`: what readKey() gives. `quit`: ends this server for a newer one; without it nobody can. */
export function createServer({ key: secret, version = VERSION, quit = null, claudeDir, projectsDir, board = path.join(claudeDir, 'robots', 'board.json'), prs = new Prs(), openInApp = openLink, play = playSound, settingsFile = path.join(claudeDir, 'robots', 'settings.json'), crewFile = path.join(claudeDir, 'robots', 'crew.json') }) {
  const logs = new Logs({ root: path.join(claudeDir, 'projects'), projectsDir, memory: path.join(claudeDir, 'robots', 'read-logs.jsonl'), version });
  const reports = new Reports(), alerts = new Alerts();
  const crew = new Crew({ file: crewFile, board });
  const plugins = new Plugins(claudeDir);
  const guard = new Guard(secret);
  const settings = { sound: false };
  const loaded = fs.readFile(settingsFile, 'utf8').then((t) => { settings.sound = JSON.parse(t).sound === true; }).catch(() => {}) // none yet: quiet
    .then(() => crew.load());
  const sessionsDir = path.join(claudeDir, 'sessions');
  let list = null; // { at, changes, sessions }
  /** The sessions as they are now. */
  const running = () => { list = { at: Date.now(), changes: reports.changes, sessions: liveSessions({ sessionsDir, projectsDir, logs, reports, prs, crew, plugins }) }; return list.sessions; };
  /** The same list for everyone who only looks, until the next look at the logs, a report with news or a change made here. Whoever decides something asks running(). */
  const shown = () => (list?.changes === reports.changes && Date.now() - list.at < SCAN_MS ? list.sessions : running());
  /** Where a new session most likely goes: the projects folder, the ones in it, and ~/.claude/mods. */
  const folders = async () => { try { return [projectsDir, ...(await fs.readdir(projectsDir, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => `${projectsDir}/${d.name}`), ...await fs.stat(mods).then(() => [mods], () => [])]; } catch { return []; } };
  /** The sessions and tasks as the pane shows them, each robot with its queue. */
  const state = async () => {
    const sessions = await shown(), tasks = await tasksFor(sessions);
    const view = (key) => { const q = crew.queues.get(key); return q ? { current: q.current, left: waitingIn(q, tasks.filter((t) => t.robot === key)).length, done: q.past.length, held: heldBy(q, reports.limits(), Date.now())?.resetsAt ?? null, note: q.note ?? (sessions.find((s) => s.key === key)?.asleep ? 'Its session sleeps. Open it within an hour, and it goes on' : null) } : null; };
    /** Its own word on its task, once its turn ended. */
    const said = (s) => (['done', 'resting'].includes(s.state) && !s.asleep ? onTask({ started: crew.started(s.key), queue: crew.queues.get(s.key), robotTasks: tasks.filter((t) => t.robot === s.key) })?.said?.outcome : null);
    /** That word counts first; without one, what still runs in its background. */
    const waiting = (s) => { const word = said(s); return word === 'waiting' ? { waits: true, doing: s.waits ? s.doing : 'Waiting. Nothing for you to do' } : word && s.waits ? { waits: false, doing: 'Finished. Your turn' } : {}; };
    return { sessions: sessions.map((s) => ({ ...s, queue: view(s.key), ...waiting(s) })),
      tasks: tasks.map((t) => {
        const started = crew.started(t.robot), now = nowOf(t, { session: sessions.find((s) => s.key === t.robot), started, queue: crew.queues.get(t.robot), robotTasks: tasks.filter((x) => x.robot === t.robot) });
        return { ...t, now, why: ['asks', 'waiting', 'finished'].includes(now) && started?.num === t.num ? started.said?.note ?? null : null };
      }) };
  };
  /** Moves every queue on; returns the new alerts. */
  const runQueues = async (sessions) => {
    if (!crew.queues.size) return [];
    const tasks = await tasksFor(sessions), fresh = [], before = JSON.stringify([...crew.queues]);
    for (const [key, q] of crew.queues) {
      const session = sessions.find((s) => s.key === key), name = session?.name || session?.project || crew.name(key) || 'A robot';
      const did = step(q, { session, tasks: tasks.filter((t) => t.robot === key), limits: reports.limits(), listens: !!session && reports.waiting(session.id) !== null, now: Date.now() });
      if (did?.send) crew.send(session.id, queuePrompt(did.send));
      if (did?.stuck) fresh.push(alerts.say('needs', session.id, `${name}: ${did.stuck}`));
      if (did?.end) { crew.queues.delete(key); fresh.push(alerts.say('done', session?.id ?? null, `${name}: the queue ended, ${did.end}`)); }
    }
    if (JSON.stringify([...crew.queues]) !== before) await crew.save();
    return fresh;
  };
  const mods = path.join(claudeDir, 'mods').replaceAll('\\', '/');
  /** The open tasks. One given to a robot of another project counts as given to nobody. */
  const tasksFor = async (sessions) => (await crew.tasks()).map((t) => { const s = sessions.find((x) => x.key === t.robot); return s && !fits(t, s) ? { ...t, robot: null } : t; });
  const newSession = (folder, text) => openInApp(!folder ? 'claude://code/new' : `claude://code/new?folder=${encodeURIComponent(path.resolve(folder))}${text ? `&q=${encodeURIComponent(text)}` : ''}`);
  let today = { at: 0 }, lastAsked = Date.now(), answering = 0; // answers on their way that hold a prompt
  const server = http.createServer(async (req, res) => {
    let who = null, body = '';
    const send = (code, type, answer) => {
      if (req.method === 'POST' && req.url !== '/api/report') list = null; // it may have changed something
      res.writeHead(code, { ...(who === 'mod' && { 'X-Robots-Proof': guard.answer(req.headers['x-robots-nonce'], code, answer ?? '') }), 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'" });
      res.end(answer);
    };
    const json = () => { try { return JSON.parse(body); } catch { return null; } };
    try {
      await loaded;
      // by name too, so that a website can't reach it through its own domain
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(403, 'text/plain', 'Only on this computer.');
      const url = new URL(req.url, 'http://localhost');
      const live = async () => { const limits = reports.limits(); return { ready: logs.ready, ...(await state()), limits, tight: tightLimit(limits) }; };
      if (req.method === 'POST') body = await bodyOf(req);
      if (body === null) return send(413, 'text/plain', 'Too long.');
      who = guard.who(req, body);
      if (who) lastAsked = Date.now();
      // Every route that tells or does something is only for this account's own mod, and some for its dashboard page.
      const forPage = url.pathname === '/api/open' ? req.headers.origin === `http://${req.headers.host}` : req.method === 'GET';
      if ((req.method === 'POST' || url.pathname.startsWith('/api/')) && who !== 'mod' && !(who === 'page' && forPage)) return send(403, 'text/plain', 'Only from the robots mod or its dashboard page.');
      if (req.method === 'POST' && url.pathname === '/api/report') {
        const said = json();
        if (!reports.take(said)) return send(400, 'text/plain', 'Not a report.');
        if (Date.now() - today.at > 10_000) today = { at: Date.now(), output: stats(logs, { days: 1 }).totals.today.output };
        const confirms = said.took !== undefined, took = confirms && crew.confirm(said.session, said.took);
        const prompt = confirms ? crew.offer(said.session) : crew.collect(said.session);
        if (prompt && !confirms) { answering++; res.on('close', () => { answering--; }); } // at once: from here on only this answer holds it
        const key = (took || (prompt && !confirms)) && (await shown()).find((s) => s.id === said.session)?.key;
        if (key) await crew.took(key); // before the answer is made, which shows it
        return send(200, 'application/json', JSON.stringify({ ...(await live()), today: today.output, folders: await folders(), alerts: alerts.list, sound: settings.sound, prompt: prompt?.text ?? null, promptId: prompt?.id ?? null, outdated: isNewer(said.version, version) }));
      }
      if (req.method === 'POST' && url.pathname === '/api/quit') { // a newer mod starts its own server next; an older one never ends a newer server, so they don't take turns
        if (!isNewer(json()?.version, version)) return send(409, 'text/plain', 'This server is not older.');
        if (!quit) return send(409, 'text/plain', 'This server was started by hand. Stop it there.');
        await crew.save();
        if (crew.isHanding() || answering) return send(409, 'text/plain', 'A task is on its way to a session. Try again in a minute.');
        res.on('finish', quit);
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && ['/api/name', '/api/assign', '/api/start'].includes(url.pathname)) {
        const { robot: key, name, task: num } = json() ?? {};
        const sessions = await running(), robot = sessions.find((s) => s.key === key), task = (await tasksFor(sessions)).find((t) => t.num === num);
        if (url.pathname === '/api/name') {
          if (!robot || typeof name !== 'string') return send(400, 'text/plain', 'Needs a robot and a name.');
          await crew.rename(robot, name);
        } else if (url.pathname === '/api/assign') {
          if (!task || (key !== null && !robot)) return send(400, 'text/plain', 'Needs an open task and a robot, or null to take it back.');
          if (robot && !fits(task, robot)) return send(409, 'text/plain', `#${num} belongs to ${task.project}. Give it to a session that runs in that folder.`);
          await crew.assign(num, key);
        } else {
          const to = task && sessions.find((s) => s.key === task.robot);
          if (!to || to.asleep || reports.waiting(to.id) === null) return send(409, 'text/plain', 'Its session is not listening. Open it first.');
          const goesOn = task.status === 'doing' || (crew.started(to.key)?.num === num && crew.started(to.key).got);
          await crew.start(to.key, num);
          crew.send(to.id, (goesOn ? goOnPrompt : taskPrompt)(task)); // the words come from the board, never from the caller
        }
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && url.pathname === '/api/gone') { // the app says that its session was archived or deleted
        const { robot: key } = json() ?? {};
        if (!(await running()).find((s) => s.key === key)?.asleep) return send(409, 'text/plain', 'Only a sleeping robot can go.');
        await crew.letGo(key);
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && url.pathname === '/api/review') {
        const { robot: key, angle } = json() ?? {}, robot = (await running()).find((s) => s.key === key);
        if (!robot || !REVIEWS.includes(angle)) return send(400, 'text/plain', `Needs a robot and one of ${REVIEWS.join(', ')}.`);
        if (robot.asleep || reports.waiting(robot.id) === null) return send(409, 'text/plain', 'Its session is not listening. Open it first.');
        if (robot.state === 'working' || robot.state === 'needs' || crew.queues.has(key)) return send(409, 'text/plain', 'It is busy. Try again when it is done.');
        if (!robot.home) return send(409, 'text/plain', 'It runs in no project folder, so its finds would have no board.');
        crew.send(robot.id, reviewPrompt(angle, robot.home, SKILL));
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && url.pathname === '/api/queue') {
        const { robot: key, action } = json() ?? {}, q = crew.queues.get(key);
        if (action === 'run') {
          const sessions = await running(), robot = sessions.find((s) => s.key === key);
          if (!robot || robot.asleep || reports.waiting(robot.id) === null) return send(409, 'text/plain', 'Its session is not listening. Open it first.');
          if (!waitingIn(newQueue(), (await tasksFor(sessions)).filter((t) => t.robot === key)).length) return send(409, 'text/plain', 'This robot has no to-dos to work on.');
          if (!q) crew.queues.set(key, newQueue());
        } else if (action === 'stop') crew.queues.delete(key);
        else if (action === 'skip') { if (q && q.current !== null) finish(q); }
        else if (action === 'anyway') { if (q) runAnyway(q, reports.limits(), Date.now()); }
        else return send(400, 'text/plain', 'action must be run, skip, anyway or stop');
        await crew.save();
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && url.pathname === '/api/outcome') { // the session's own word, through its mod's tool
        const { session, outcome: how, note } = json() ?? {};
        if (!OUTCOMES.includes(how) || (note != null && typeof note !== 'string')) return send(400, 'text/plain', `outcome must be one of ${OUTCOMES.join(', ')}`);
        const sessions = await running(), s = sessions.find((x) => x.id === session), why = note?.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
        if (s && outcome(crew.queues.get(s.key), { how, note: why })) {
          await crew.save();
          return send(200, 'text/plain', 'Noted. End your turn now; the queue does the rest.');
        }
        const its = s && onTask({ started: crew.started(s.key), queue: null, robotTasks: (await tasksFor(sessions)).filter((t) => t.robot === s.key) });
        if (!its) return send(409, 'text/plain', 'No task of the Robots pane runs in this session. Nothing to report.');
        await crew.say(s.key, its.num, how, why);
        return send(200, 'text/plain', `Noted: the Robots pane shows it on task #${its.num}. End your turn now.`);
      }
      if (req.method === 'POST' && url.pathname === '/api/new') {
        const folder = json()?.folder;
        if (folder === '') { newSession(); return send(204, 'text/plain'); } // the app's own folder picker
        // only a folder on this computer's own drives
        const there = typeof folder === 'string' && isOwnPath(folder) && await fs.stat(folder).then((s) => s.isDirectory(), () => false);
        if (!there) return send(400, 'text/plain', `No such folder. Give its full path, like ${process.platform === 'win32' ? 'C:' : ''}/work/app`);
        newSession(folder);
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && url.pathname === '/api/project') {
        const { name, brief: said = null } = json() ?? {}, brief = typeof said === 'string' ? said.trim() : said;
        const clean = typeof name === 'string' ? name.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
        if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(clean)) return send(400, 'text/plain', 'Give a short name of letters, digits and dashes, like bread-shop');
        if (RESERVED.test(clean)) return send(400, 'text/plain', `Windows keeps the name ${clean} for itself, and git can't work in such a folder. Pick another name.`);
        if (brief !== null && typeof brief !== 'string') return send(400, 'text/plain', 'The brief must be text.');
        if (brief?.length > BRIEF_MAX) return send(400, 'text/plain', `The brief has ${brief.length} characters, and there is room for at most ${BRIEF_MAX}. Make it shorter; the name is fine.`);
        const folder = `${projectsDir}/${clean}`;
        await fs.mkdir(projectsDir, { recursive: true }); // none on a new computer
        try { await fs.mkdir(folder); } catch (e) { if (e.code === 'EEXIST') return send(409, 'text/plain', `${folder} is there already. Pick it under New session.`); throw e; }
        await new Promise((done) => execFile('git', ['init', '-q', '-b', 'main', folder], { windowsHide: true }, (e) => { if (e) console.error('git init failed:', e.message); done(); })); // the folder works without it too
        newSession(folder, brief);
        return send(200, 'text/plain', folder);
      }
      if (req.method === 'POST' && url.pathname === '/api/sound') {
        const on = json()?.on;
        if (typeof on !== 'boolean') return send(400, 'text/plain', 'on must be true or false');
        // read again: the file is yours to edit, and what it says now stays, but for the sound
        const now = await fs.readFile(settingsFile, 'utf8').then(JSON.parse).catch((e) => (e.code === 'ENOENT' ? {} : null));
        if (!now || typeof now !== 'object' || Array.isArray(now)) return send(409, 'text/plain', `Can't read ${settingsFile.replaceAll('\\', '/')}, so the sound stays as it is. Look for a typo there, such as a comma too many.`);
        await fs.mkdir(path.dirname(settingsFile), { recursive: true });
        await fs.writeFile(settingsFile, JSON.stringify({ ...now, sound: on }, null, 2) + '\n');
        settings.sound = on;
        if (on) play('done'); // so you hear what you chose
        return send(204, 'text/plain');
      }
      if (req.method === 'POST' && url.pathname === '/api/open') {
        const s = (await running()).find((x) => x.id === url.searchParams.get('id')); // never a link the caller made up
        if (!s?.link) return send(404, 'text/plain', 'This session is not open in the Claude app.');
        openInApp(s.link);
        return send(204, 'text/plain');
      }
      if (req.method !== 'GET') return send(405, 'text/plain', 'Not possible.');
      if (url.pathname === '/api/hello') return send(200, 'text/plain', ''); // the mod asks who is there before it tells anything
      if (url.pathname === '/api/page') return send(200, 'text/plain', guard.page);
      if (url.pathname === '/api/live') return send(200, 'application/json', JSON.stringify(await live()));
      if (url.pathname === '/api/stats') {
        const days = Number(url.searchParams.get('days') ?? 30);
        if (!Number.isInteger(days) || days < 0 || days > 3650) return send(400, 'text/plain', 'days must be 0 to 3650');
        return send(200, 'application/json', JSON.stringify(stats(logs, { days })));
      }
      if (url.pathname === '/robot.svg') {
        const state = url.searchParams.get('state');
        if (!STATES.includes(state)) return send(400, 'text/plain', `state must be one of ${STATES.join(', ')}`);
        return send(200, 'image/svg+xml', robotFile(state, url.searchParams.get('project') || '', await fs.readFile(path.join(PUBLIC, 'robot.css'), 'utf8')));
      }
      const page = PAGE[url.pathname];
      if (!page) return send(404, 'text/plain', 'Not found');
      return send(200, page[1], await fs.readFile(path.join(PUBLIC, page[0])));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(500, 'text/plain', 'Something went wrong. See the terminal.');
    }
  });
  let timer;
  const watch = async () => {
    const sessions = await running();
    await crew.tasks();
    await crew.pick(logs.picked, sessions);
    await crew.goesOn(sessions);
    alerts.watchReload(sessions, Math.max(0, ...(await plugins.changed()).values())); // a message, never a sound
    const fresh = [...await runQueues(sessions), ...alerts.watch(sessions), ...alerts.watchLimits(reports.limits())];
    if (settings.sound && fresh.length) play((fresh.find((a) => a.kind !== 'done') ?? fresh[0]).kind);
  };
  const loop = async () => { let wait = SCAN_MS; try { await loaded; await logs.scan(Date.now(), (await openSessions(sessionsDir)).map((s) => s.sessionId)); await watch(); if (!logs.ready) wait = 0; } catch (e) { console.error('Reading the logs failed:', e.message); } if (server.listening) timer = setTimeout(loop, wait); }; // closed meanwhile: it ends
  server.on('listening', () => { guard.opens(); loop(); });
  server.on('close', () => clearTimeout(timer));
  return { server, logs, page: guard.page, idleFor: () => Date.now() - lastAsked };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) { // Node names the real file, also when it was started through a link
  const at = process.argv.indexOf('--port'), port = at > 0 ? Number(process.argv[at + 1]) : 4600;
  const place = readPlace(), key = await readKey(place.key);
  const url = `http://127.0.0.1:${port}`; // not localhost: that can be ::1 too, where somebody else may listen
  const open = (page) => { if (process.argv.includes('--open') && ['win32', 'darwin'].includes(process.platform)) openLink(`${url}/#${page}`); };
  const idle = process.argv.indexOf('--idle-exit'), minutes = idle > 0 ? Number(process.argv[idle + 1]) : 0; // only the mod starts it so
  const { server, idleFor, page } = createServer({ ...place, key, quit: minutes > 0 ? () => process.exit(0) : null });
  server.on('error', async (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    const its = await pageOf(url, key).catch(() => null);
    console.log(its ? `This dashboard runs already: ${url}` : `Port ${port} is taken by something else: an older version of this server, another program or another account's dashboard. Stop it first.`);
    if (its) open(its);
  });
  server.listen(port, '127.0.0.1', () => { console.log(`Claude dashboard: ${url}  (Ctrl+C stops it)`); open(page); });
  if (minutes > 0) setInterval(() => { if (idleFor() > minutes * 60_000) process.exit(0); }, 30_000).unref(); // unref: one that found the port taken ends at once; for a server the mod started: nobody looks any more
}
