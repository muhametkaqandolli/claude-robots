// The page, its answers and one action (open a session in the Claude app), for this computer only.
//   node server.mjs [--open] [--port 4600] [--idle-exit 10]
import http from 'node:http';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as answers from './lib/answers.mjs';
import { Logs } from './lib/logs.mjs';
import { openSessions } from './lib/live.mjs';
import { Alerts } from './lib/alerts.mjs';
import { Crew } from './lib/crew.mjs';
import { readPlace } from './lib/place.mjs';
import { Prs } from './lib/prs.mjs';
import { Guard, pageOf, readKey } from './lib/key.mjs';
import { Plugins } from './lib/reload.mjs';
import { Reports } from './lib/reports.mjs';
import { robotsView } from './lib/robots.mjs';
import { openLink, playSound } from './lib/system.mjs';
import { VERSION } from './lib/version.mjs';

const SCAN_MS = 2000;

/** Every route and who answers it. A test reads the names here, and asks each one without the key. */
const POST = { '/api/report': answers.report, '/api/quit': answers.quit, '/api/name': answers.name, '/api/assign': answers.assign, '/api/start': answers.start, '/api/gone': answers.gone, '/api/review': answers.review,
  '/api/queue': answers.queue, '/api/outcome': answers.outcome, '/api/new': answers.newIn, '/api/project': answers.project, '/api/sound': answers.sound, '/api/open': answers.open };
const GET = { '/api/hello': answers.hello, '/api/page': answers.pageKey, '/api/live': answers.liveNow, '/api/stats': answers.stats };

/** The body of a small request; null when it is too long. */
async function bodyOf(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) { if ((size += part.length) > 32_768) return null; parts.push(part); }
  return Buffer.concat(parts).toString('utf8');
}

/** Answers one request: first who asks, then what. `server`: its own things, as createServer makes them. */
async function handle(server, req, res) {
  let who = null, body = '';
  const send = (code, type, answer) => {
    if (req.method === 'POST' && req.url !== '/api/report') server.robots.changed(); // it may have changed something
    res.writeHead(code, { ...(who === 'mod' && { 'X-Robots-Proof': server.guard.answer(req.headers['x-robots-nonce'], code, answer ?? '') }), 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'" });
    res.end(answer);
  };
  const json = () => { try { return JSON.parse(body); } catch { return null; } };
  try {
    await server.loaded;
    // by name too, so that a website can't reach it through its own domain
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(403, 'text/plain', 'Only on this computer.');
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST') body = await bodyOf(req);
    if (body === null) return send(413, 'text/plain', 'Too long.');
    who = server.guard.who(req, body);
    if (who && !req.headers['x-robots-hidden']) server.lastAsked = Date.now(); // a page in a hidden tab keeps no server running
    // Every route that tells or does something is only for this account's own mod, and some for its dashboard page.
    const forPage = url.pathname === '/api/open' ? req.headers.origin === `http://${req.headers.host}` : req.method === 'GET';
    if ((req.method === 'POST' || url.pathname.startsWith('/api/')) && who !== 'mod' && !(who === 'page' && forPage)) return send(403, 'text/plain', 'Only from the robots mod or its dashboard page.');
    const call = { json, send, url, res };
    if (req.method === 'POST' && POST[url.pathname]) return await POST[url.pathname](server, call);
    if (req.method !== 'GET') return send(405, 'text/plain', 'Not possible.');
    return await (GET[url.pathname] ?? answers.page)(server, call);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(500, 'text/plain', 'Something went wrong. See the terminal.');
  }
}

/** Looks at the logs every 2 seconds, moves the queues on and says what is new, until the server closes. */
function watchLogs(web, scanMs, { alerts, claudeDir, crew, loaded, logs, play, plugins, reports, robots, settings }) {
  const sessionsDir = path.join(claudeDir, 'sessions');
  let timer;
  const watch = async () => {
    const sessions = await robots.running();
    await crew.tasks();
    await crew.pick(logs.picked, sessions);
    await crew.goesOn(sessions);
    alerts.watchReload(sessions, Math.max(0, ...(await plugins.changed()).values())); // a message, never a sound
    const fresh = [...await robots.runQueues(sessions), ...alerts.watch(sessions), ...alerts.watchLimits(reports.limits())];
    if (settings.sound && fresh.length) play((fresh.find((a) => a.kind !== 'done') ?? fresh[0]).kind);
  };
  const loop = async () => { let wait = scanMs; try { await loaded; await logs.scan(Date.now(), (await openSessions(sessionsDir)).map((s) => s.sessionId)); await watch(); if (!logs.ready) wait = 0; } catch (e) { console.error('Reading the logs failed:', e.message); } if (web.listening) timer = setTimeout(loop, wait); }; // closed meanwhile: it ends
  web.on('listening', loop);
  web.on('close', () => clearTimeout(timer));
}

/** `scanMs`: how often it looks at the logs; a test has no time to wait. `key`: what readKey() gives. `quit`: ends this server for a newer one; without it nobody can. */
export function createServer({ key: secret, version = VERSION, scanMs = SCAN_MS, quit = null, claudeDir, projectsDir, board = path.join(claudeDir, 'robots', 'board.json'), prs = new Prs(), openInApp = openLink, play = playSound, settingsFile = path.join(claudeDir, 'robots', 'settings.json'), crewFile = path.join(claudeDir, 'robots', 'crew.json') }) {
  const logs = new Logs({ root: path.join(claudeDir, 'projects'), projectsDir, memory: path.join(claudeDir, 'robots', 'read-logs.jsonl') });
  const reports = new Reports(), alerts = new Alerts(), plugins = new Plugins(claudeDir), guard = new Guard(secret);
  const crew = new Crew({ file: crewFile, board });
  const robots = robotsView({ claudeDir, projectsDir, logs, reports, prs, crew, plugins, alerts });
  const settings = { sound: false };
  const loaded = fs.readFile(settingsFile, 'utf8').then((t) => { settings.sound = JSON.parse(t).sound === true; }).catch(() => {}) // none yet: quiet
    .then(() => crew.load());
  const server = { alerts, claudeDir, crew, end: quit, guard, loaded, logs, openInApp, play, plugins, projectsDir, reports, robots, settings, settingsFile, version,
    today: { at: 0 }, lastAsked: Date.now(), answering: 0 }; // answers on their way that hold a prompt
  const web = http.createServer((req, res) => handle(server, req, res));
  web.on('listening', () => guard.opens());
  watchLogs(web, scanMs, server);
  return { server: web, logs, page: guard.page, idleFor: () => Date.now() - server.lastAsked };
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
