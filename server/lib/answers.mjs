// What the server answers, one function a route. Each gets the server's own things and the call: `json()` is its body, `send` answers it.
// The door, which decides who may ask, is in server.mjs.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fits, goOnPrompt, onTask, OUTCOMES, reviewPrompt, taskPrompt } from './crew.mjs';
import { finish, newQueue, outcome as queueOutcome, runAnyway, tightLimit, waitingIn } from './queue.mjs';
import { stats as statsOf } from './stats.mjs';
import { isOwnPath } from './system.mjs';
import { isNewer } from './version.mjs';
import { robotFile, STATES } from '../public/robot.js';
import { BRIEF_MAX, REVIEWS } from '../../shared/rules.mjs';

const ANGLES = REVIEWS.map(([angle]) => angle);
const PAGE = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/robot.js': ['robot.js', 'text/javascript'], '/robot.css': ['robot.css', 'text/css'], '/style.css': ['style.css', 'text/css'] };
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const SKILL = path.join(PUBLIC, '..', '..', 'skills', 'review-project', 'SKILL.md').replaceAll('\\', '/');
const RESERVED = /^(con|prn|aux|nul|(com|lpt)\d)$/; // on a Mac too: the project may come to a Windows computer later

const live = async ({ logs, reports, robots }) => { const limits = reports.limits(); return { ready: logs.ready, ...(await robots.state()), limits, tight: tightLimit(limits) }; };
/** Where a new session most likely goes: the projects folder, the ones in it, and ~/.claude/mods. */
const foldersIn = async ({ claudeDir, projectsDir }) => { const mods = path.join(claudeDir, 'mods').replaceAll('\\', '/'); try { return [projectsDir, ...(await fs.readdir(projectsDir, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => `${projectsDir}/${d.name}`), ...await fs.stat(mods).then(() => [mods], () => [])]; } catch { return []; } };
const newSession = ({ openInApp }, folder, text) => openInApp(!folder ? 'claude://code/new' : `claude://code/new?folder=${encodeURIComponent(path.resolve(folder))}${text ? `&q=${encodeURIComponent(text)}` : ''}`);

/** A session's regular report. It gets everyone's robots back, and a prompt when one is left for it. */
export async function report(server, { json, send, res }) {
  const { alerts, crew, logs, reports, robots, settings, version } = server;
  const said = json();
  if (!reports.take(said)) return send(400, 'text/plain', 'Not a report.');
  if (Date.now() - server.today.at > 10_000) server.today = { at: Date.now(), output: statsOf(logs, { days: 1 }).totals.today.output };
  const confirms = said.took !== undefined, took = confirms && crew.confirm(said.session, said.took);
  const prompt = confirms ? crew.offer(said.session) : crew.collect(said.session);
  if (prompt && !confirms) { server.answering++; res.on('close', () => { server.answering--; }); } // at once: from here on only this answer holds it
  const key = (took || (prompt && !confirms)) && (await robots.shown()).find((s) => s.id === said.session)?.key;
  if (key) await crew.took(key); // before the answer is made, which shows it
  return send(200, 'application/json', JSON.stringify({ ...(await live(server)), today: server.today.output, folders: await foldersIn(server), alerts: alerts.list, sound: settings.sound, prompt: prompt?.text ?? null, promptId: prompt?.id ?? null, outdated: isNewer(said.version, version) }));
}

/** A newer mod starts its own server next; an older one never ends a newer server, so they don't take turns. */
export async function quit(server, { json, send, res }) {
  const { crew, end, version } = server;
  if (!isNewer(json()?.version, version)) return send(409, 'text/plain', 'This server is not older.');
  if (!end) return send(409, 'text/plain', 'This server was started by hand. Stop it there.');
  await crew.save();
  if (crew.isHanding() || server.answering) return send(409, 'text/plain', 'A task is on its way to a session. Try again in a minute.');
  res.on('finish', end);
  return send(204, 'text/plain');
}

/** Names a robot; an empty name takes its name away. */
export async function name({ crew, robots }, { json, send }) {
  const { robot: key, name } = json() ?? {};
  const sessions = await robots.running(), robot = sessions.find((s) => s.key === key);
  if (!robot || typeof name !== 'string') return send(400, 'text/plain', 'Needs a robot and a name.');
  await crew.rename(robot, name);
  return send(204, 'text/plain');
}

/** Gives a task to a robot, or takes it back. */
export async function assign({ crew, robots }, { json, send }) {
  const { robot: key, task: num } = json() ?? {};
  const sessions = await robots.running(), robot = sessions.find((s) => s.key === key), task = (await robots.tasksFor(sessions)).find((t) => t.num === num);
  if (!task || (key !== null && !robot)) return send(400, 'text/plain', 'Needs an open task and a robot, or null to take it back.');
  if (robot && !fits(task, robot)) return send(409, 'text/plain', `#${num} belongs to ${task.project}. Give it to a session that runs in that folder.`);
  await crew.assign(num, key);
  return send(204, 'text/plain');
}

/** Start and Continue: hands the task to its robot's session. */
export async function start({ crew, reports, robots }, { json, send }) {
  const { task: num } = json() ?? {};
  const sessions = await robots.running(), task = (await robots.tasksFor(sessions)).find((t) => t.num === num);
  const to = task && sessions.find((s) => s.key === task.robot);
  if (!to || to.asleep || reports.waiting(to.id) === null) return send(409, 'text/plain', 'Its session is not listening. Open it first.');
  const goesOn = task.status === 'doing' || (crew.started(to.key)?.num === num && crew.started(to.key).got);
  await crew.start(to.key, num);
  crew.send(to.id, (goesOn ? goOnPrompt : taskPrompt)(task)); // the words come from the board, never from the caller
  return send(204, 'text/plain');
}

/** The app says that its session was archived or deleted. */
export async function gone({ crew, robots }, { json, send }) {
  const { robot: key } = json() ?? {};
  if (!(await robots.running()).find((s) => s.key === key)?.asleep) return send(409, 'text/plain', 'Only a sleeping robot can go.');
  await crew.letGo(key);
  return send(204, 'text/plain');
}

/** Review: asks a robot to look for to-dos in its project. */
export async function review({ crew, reports, robots }, { json, send }) {
  const { robot: key, angle } = json() ?? {}, robot = (await robots.running()).find((s) => s.key === key);
  if (!robot || !ANGLES.includes(angle)) return send(400, 'text/plain', `Needs a robot and one of ${ANGLES.join(', ')}.`);
  if (robot.asleep || reports.waiting(robot.id) === null) return send(409, 'text/plain', 'Its session is not listening. Open it first.');
  if (robot.state === 'working' || robot.state === 'needs' || crew.queues.has(key)) return send(409, 'text/plain', 'It is busy. Try again when it is done.');
  if (!robot.home) return send(409, 'text/plain', 'It runs in no project folder, so its finds would have no board.');
  crew.send(robot.id, reviewPrompt(angle, robot.home, SKILL));
  return send(204, 'text/plain');
}

/** Starts, stops or moves on a robot's queue. */
export async function queue({ crew, reports, robots }, { json, send }) {
  const { robot: key, action } = json() ?? {}, q = crew.queues.get(key);
  if (action === 'run') {
    const sessions = await robots.running(), robot = sessions.find((s) => s.key === key);
    if (!robot || robot.asleep || reports.waiting(robot.id) === null) return send(409, 'text/plain', 'Its session is not listening. Open it first.');
    if (!waitingIn(newQueue(), (await robots.tasksFor(sessions)).filter((t) => t.robot === key)).length) return send(409, 'text/plain', 'This robot has no to-dos to work on.');
    if (!q) crew.queues.set(key, newQueue());
  } else if (action === 'stop') crew.queues.delete(key);
  else if (action === 'skip') { if (q && q.current !== null) finish(q); }
  else if (action === 'anyway') { if (q) runAnyway(q, reports.limits(), Date.now()); }
  else return send(400, 'text/plain', 'action must be run, skip, anyway or stop');
  await crew.save();
  return send(204, 'text/plain');
}

/** The session's own word on its task, through its mod's tool. */
export async function outcome({ crew, robots }, { json, send }) {
  const { session, outcome: how, note } = json() ?? {};
  if (!OUTCOMES.includes(how) || (note != null && typeof note !== 'string')) return send(400, 'text/plain', `outcome must be one of ${OUTCOMES.join(', ')}`);
  const sessions = await robots.running(), s = sessions.find((x) => x.id === session), why = note?.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  if (s && queueOutcome(crew.queues.get(s.key), { how, note: why })) {
    await crew.save();
    return send(200, 'text/plain', 'Noted. End your turn now; the queue does the rest.');
  }
  const its = s && onTask({ started: crew.started(s.key), queue: null, robotTasks: (await robots.tasksFor(sessions)).filter((t) => t.robot === s.key) });
  if (!its) return send(409, 'text/plain', 'No task of the Robots pane runs in this session. Nothing to report.');
  await crew.say(s.key, its.num, how, why);
  return send(200, 'text/plain', `Noted: the Robots pane shows it on task #${its.num}. End your turn now.`);
}

/** Opens a new session in a folder. */
export async function newIn(server, { json, send }) {
  const folder = json()?.folder;
  if (folder === '') { newSession(server); return send(204, 'text/plain'); } // the app's own folder picker
  // only a folder on this computer's own drives
  const there = typeof folder === 'string' && isOwnPath(folder) && await fs.stat(folder).then((s) => s.isDirectory(), () => false);
  if (!there) return send(400, 'text/plain', `No such folder. Give its full path, like ${process.platform === 'win32' ? 'C:' : ''}/work/app`);
  newSession(server, folder);
  return send(204, 'text/plain');
}

/** What is wrong with the name or brief of a new project, or null. */
function wrongProject(name, brief) {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(name)) return 'Give a short name of letters, digits and dashes, like bread-shop';
  if (RESERVED.test(name)) return `Windows keeps the name ${name} for itself, and git can't work in such a folder. Pick another name.`;
  if (brief !== null && typeof brief !== 'string') return 'The brief must be text.';
  if (brief?.length > BRIEF_MAX) return `The brief has ${brief.length} characters, and there is room for at most ${BRIEF_MAX}. Make it shorter; the name is fine.`;
  return null;
}

/** Makes a new project: its folder with an empty git repository, and a session there. */
export async function project(server, { json, send }) {
  const { name, brief: said = null } = json() ?? {}, brief = typeof said === 'string' ? said.trim() : said;
  const clean = typeof name === 'string' ? name.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
  const wrong = wrongProject(clean, brief);
  if (wrong) return send(400, 'text/plain', wrong);
  const { projectsDir } = server, folder = `${projectsDir}/${clean}`;
  await fs.mkdir(projectsDir, { recursive: true }); // none on a new computer
  try { await fs.mkdir(folder); } catch (e) { if (e.code === 'EEXIST') return send(409, 'text/plain', `${folder} is there already. Pick it under New session.`); throw e; }
  await new Promise((done) => execFile('git', ['init', '-q', '-b', 'main', folder], { windowsHide: true }, (e) => { if (e) console.error('git init failed:', e.message); done(); })); // the folder works without it too
  newSession(server, folder, brief);
  return send(200, 'text/plain', folder);
}

/** Switches the sound on or off. */
export async function sound({ settings, settingsFile, play }, { json, send }) {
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

/** Opens a session in the Claude app. */
export async function open({ robots, openInApp }, { send, url }) {
  const s = (await robots.running()).find((x) => x.id === url.searchParams.get('id')); // never a link the caller made up
  if (!s?.link) return send(404, 'text/plain', 'This session is not open in the Claude app.');
  openInApp(s.link);
  return send(204, 'text/plain');
}

/** The mod asks who is there before it tells anything. */
export const hello = (server, { send }) => send(200, 'text/plain', '');
export const pageKey = ({ guard }, { send }) => send(200, 'text/plain', guard.page);
export const liveNow = async (server, { send }) => send(200, 'application/json', JSON.stringify(await live(server)));

/** The token counts of the last days. */
export async function stats({ logs }, { send, url }) {
  const days = Number(url.searchParams.get('days') ?? 30);
  if (!Number.isInteger(days) || days < 0 || days > 3650) return send(400, 'text/plain', 'days must be 0 to 3650');
  return send(200, 'application/json', JSON.stringify(statsOf(logs, { days })));
}

/** One robot as a drawing. */
export async function drawing(server, { send, url }) {
  const state = url.searchParams.get('state');
  if (!STATES.includes(state)) return send(400, 'text/plain', `state must be one of ${STATES.join(', ')}`);
  return send(200, 'image/svg+xml', robotFile(state, url.searchParams.get('project') || '', await fs.readFile(path.join(PUBLIC, 'robot.css'), 'utf8')));
}

/** The dashboard page and its files. */
export async function page(server, { send, url }) {
  const file = PAGE[url.pathname];
  if (!file) return send(404, 'text/plain', 'Not found');
  return send(200, file[1], await fs.readFile(path.join(PUBLIC, file[0])));
}
