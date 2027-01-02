// The server as a program, as the mod and a person start it, and where it and the mod look for their files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPlace as placeOfMod } from '../../hooks/place.ts';
import { proof } from '../lib/key.mjs';
import { readPlace } from '../lib/place.mjs';

const KEY = 'a1'.repeat(32), SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Its exit code, or that it still runs after `ms`. */
const endsIn = (ended, ms) => Promise.race([ended, new Promise((r) => setTimeout(() => r('still runs'), ms).unref())]);

async function folder(files, t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'robots-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), text);
  }
  return dir;
}

const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

/** Starts the program; `said` is its first words, `ended` its exit code. */
async function start(t, { dir, port, args = [], node = [] }) {
  const child = spawn(process.execPath, [...node, SERVER, '--port', String(port), ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((r) => child.on('exit', r));
  t.after(async () => { child.kill(); await ended; });
  const said = await new Promise((r) => { child.stdout.once('data', (d) => r(String(d))); child.on('exit', () => r('')); });
  await pause(50); // it refuses calls from before it had the port, and two processes can read the clock some ms apart
  return { child, said, ended };
}

/** A call with the mod's proof. */
function ask(port, route, body) {
  const method = body ? 'POST' : 'GET', text = body ? JSON.stringify(body) : undefined, at = String(Date.now()), nonce = crypto.randomUUID();
  return fetch(`http://127.0.0.1:${port}${route}`, { method, body: text, headers: { 'x-robots-at': at, 'x-robots-nonce': nonce, 'x-robots-proof': proof(KEY, 'ask', method, route, at, nonce, text ?? '') } });
}

test('the mod and the server look for everything in the same places', async (t) => {
  const root = (await folder({}, t)).replaceAll('\\', '/'), back = (p) => p.replaceAll('/', '\\');
  const usual = (home, claude = `${home}/.claude`) => ({ projects: `${home}/projects`, board: `${claude}/robots/board.json`, key: `${claude}/robots/key` });
  const own = { projects: 'D:/work', board: 'D:/boards/mine.json' };
  const cases = [
    ['no settings', { want: usual }],
    ['own folders', { settings: JSON.stringify(own), want: (home) => ({ ...usual(home), ...own }) }],
    ['only the projects', { settings: '{"projects":"D:/work"}', want: (home) => ({ ...usual(home), projects: 'D:/work' }) }],
    ['backslashes, and one at the end', { settings: JSON.stringify({ projects: 'D:\\work\\', board: 'D:\\boards\\mine.json' }), want: (home) => ({ ...usual(home), ...own }) }],
    ['a home with a slash at the end', { home: (home) => `${home}/`, want: usual }],
    ['CLAUDE_CONFIG_DIR', { config: (home) => `${home}/other`, settings: JSON.stringify(own), want: (home) => ({ ...usual(home, `${home}/other`), ...own }) }],
    ['CLAUDE_CONFIG_DIR with a slash at the end', { config: (home) => `${home}/other/`, want: (home) => usual(home, `${home}/other`) }],
    ['an empty CLAUDE_CONFIG_DIR', { config: () => '', want: usual }],
    ['a broken file', { settings: '{"projects":"D:/work",', want: usual }],
    ...['null', '5', '[]', '{"projects":5,"board":null}', '{"projects":"","board":""}'].map((settings) => [`settings of ${settings}`, { settings, want: usual }]),
  ];
  for (const [i, [name, { settings, config, home: typed = back, want }]] of cases.entries()) {
    const home = `${root}/${i}`, claude = config?.(home) || `${home}/.claude`;
    await fs.mkdir(`${claude}/robots`, { recursive: true });
    if (settings) await fs.writeFile(`${claude}/robots/settings.json`, settings);
    // on a Mac a backslash is part of a name, so there the home stays as it is
    const at = process.platform === 'win32' || typed !== back ? typed(home) : home, env = { [process.platform === 'win32' ? 'USERPROFILE' : 'HOME']: at, ...(config && { CLAUDE_CONFIG_DIR: config(home) }) };
    const $ = { env: { get: async (k) => env[k] }, fs: { read: (file) => fs.readFile(file, 'utf8') } };
    const server = readPlace({ env, home: at }), mod = await placeOfMod($);
    assert.deepEqual({ projects: server.projectsDir, board: server.board, key: server.key }, want(home), `the server: ${name}`);
    assert.deepEqual({ projects: mod.projects, board: mod.board, key: mod.key }, want(home), `the mod: ${name}`);
  }
});

test('the program uses the folders of its settings, and a second one on the same port ends', async (t) => {
  const dir = await folder({ 'robots/key': `${KEY}\n`, 'work/bakery/x': '', 'mine.json': JSON.stringify({ tasks: [{ id: 'a', num: 7, project: 'bakery', title: 'Oven', status: 'todo', rank: 1 }] }) }, t), port = await freePort();
  await fs.writeFile(path.join(dir, 'robots', 'settings.json'), JSON.stringify({ projects: path.join(dir, 'work'), board: path.join(dir, 'mine.json') }));
  const first = await start(t, { dir, port, args: ['--idle-exit', '10'] });
  assert.match(first.said, /^Claude dashboard: /);
  const view = async () => { const { tasks, folders } = await (await ask(port, '/api/report', { session: 'app', waiting: [] })).json(); return [tasks.map((x) => x.num), folders.map((f) => path.basename(f))]; };
  assert.deepEqual(await view(), [[7], ['work', 'bakery']]);
  for (const args of [['--idle-exit', '10'], []]) { // started by the mod, and by hand
    const second = await start(t, { dir, port, args });
    assert.match(second.said, /^This dashboard runs already: /);
    assert.equal(await endsIn(second.ended, 10_000), 0);
  }
  assert.deepEqual([first.child.exitCode, await view()], [null, [[7], ['work', 'bakery']]], 'the first one goes on');
});

test('a port that something else has ends the program, and it says so', async (t) => {
  const dir = await folder({ 'robots/key': `${KEY}\n` }, t);
  const other = http.createServer((req, res) => res.end('hello'));
  await new Promise((r) => other.listen(0, '127.0.0.1', r)); t.after(() => { other.closeAllConnections(); other.close(); });
  const { said, ended } = await start(t, { dir, port: other.address().port, args: ['--idle-exit', '10'] });
  assert.match(said, /is taken by something else/);
  assert.equal(await endsIn(ended, 10_000), 0);
});

test('a server the mod started ends once nobody of this account asks any more, one started by hand stays', async (t) => {
  const dir = await folder({ 'robots/key': `${KEY}\n` }, t), fast = ['--import', 'data:text/javascript,const every=setInterval;globalThis.setInterval=(f,ms)=>every(f,ms/300)']; // it looks every 30 seconds: here every 0.1
  const [port, byHandPort] = [await freePort(), await freePort()];
  const [mine, byHand] = await Promise.all([start(t, { dir, port, node: fast, args: ['--idle-exit', '0.05'] }), start(t, { dir, port: byHandPort, node: fast })]); // 3 seconds
  const from = Date.now();
  while (Date.now() - from < 4500) { assert.equal((await ask(port, '/api/hello')).status, 200); await pause(200); }
  assert.equal(mine.child.exitCode, null, 'asked all the time, it stays');
  const strangers = setInterval(() => fetch(`http://127.0.0.1:${port}/`).catch(() => {}), 200); t.after(() => clearInterval(strangers)); // calls without a proof don't keep it
  const quiet = Date.now();
  assert.equal(await endsIn(mine.ended, 15_000), 0);
  assert.ok(Date.now() - quiet > 2000, 'not before its time');
  assert.deepEqual([byHand.child.exitCode, (await ask(byHandPort, '/api/hello')).status], [null, 200]);
});
