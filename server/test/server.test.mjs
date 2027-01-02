// The server: who may ask it, its answers, and how it makes room for a newer one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { STYLE } from '../../shared/robot.mjs';
import { Guard, pageOf, proof, readKey } from '../lib/key.mjs';
import { isNewer, VERSION } from '../lib/version.mjs';
import { KEY, PAGE, createServer, fetch, NOW, HOUR, iso, answer, setup } from './tools.mjs';

test('a report brings the whole view only when the session has another one', async (t) => {
  const { dir } = await setup({ 'robots/board.json': JSON.stringify({ tasks: [{ id: 'a', num: 1, project: 'bakery', title: 'Oven', status: 'todo', rank: 1 }] }) }, t);
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {} }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const report = async (more) => (await fetch(`http://127.0.0.1:${server.address().port}/api/report`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify({ session: 'a', waiting: [], took: null, ...more }) })).json();
  let first; for (let i = 0; i < 50 && !first?.ready; i++) { first = await report(); await new Promise((r) => setTimeout(r, 50)); }
  assert.deepEqual([first.tasks.length, typeof first.id, first.same], [1, 'string', undefined]);
  const same = await report({ has: first.id });
  assert.deepEqual(same, { same: true, id: first.id, alerts: [], prompt: null, promptId: null, outdated: false });
  for (const has of ['x', null, 5, {}]) assert.equal((await report({ has })).tasks.length, 1);
  await fs.writeFile(path.join(dir, 'robots/board.json'), JSON.stringify({ tasks: [] })); await fs.utimes(path.join(dir, 'robots/board.json'), new Date(), new Date(Date.now() + 5000));
  const next = await report({ has: first.id });
  assert.deepEqual([next.tasks, next.same, next.id === first.id], [[], undefined, false], 'something changed: all of it');
});

test('a page in a hidden tab gets its answer and keeps no server running', async (t) => {
  const { dir } = await setup({}, t), { server, idleFor } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const ask = async (more) => { await new Promise((r) => setTimeout(r, 120)); const r = await fetch(`http://127.0.0.1:${server.address().port}/api/live`, { headers: { ...PAGE, ...more } }); return [r.status, idleFor() < 100]; };
  assert.deepEqual([await ask({ 'x-robots-hidden': '1' }), await ask({})], [[200, false], [200, true]]);
});

test('a click opens only a running session of the app, and only from the page itself', async (t) => {
  const session = (id, more) => JSON.stringify({ pid: process.pid, sessionId: id, cwd: 'C:\\projects\\x', startedAt: NOW, status: 'idle', ...more });
  const { dir } = await setup({ 'sessions/1.json': session('app', { hostSessionId: 'local_1' }), 'sessions/2.json': session('terminal') }, t);
  const opened = [];
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', openInApp: (l) => opened.push(l) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const host = `127.0.0.1:${server.address().port}`;
  const post = (id, origin) => new Promise((resolve, reject) => http.request(`http://${host}/api/open?id=${id}`, { method: 'POST', headers: { ...PAGE, ...(origin && { origin }) } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end());
  assert.equal(await post('app', 'https://evil.example'), 403);
  assert.equal(await post('app'), 403);
  assert.equal(await post('terminal', `http://${host}`), 404);
  assert.equal(await post('claude://x', `http://${host}`), 404);
  assert.deepEqual(opened, []);
  assert.equal(await post('app', `http://${host}`), 204);
  assert.deepEqual(opened, ['claude://claude.ai/epitaxy/local_1']);
});

test('the mod can report and open, a website cannot', async (t) => {
  const { dir } = await setup({ 'sessions/1.json': JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: 'C:\\projects\\x', startedAt: NOW, status: 'busy', hostSessionId: 'local_1' }) }, t);
  const opened = [], played = [];
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', openInApp: (l) => opened.push(l), play: (k) => played.push(k), settingsFile: path.join(dir, 'settings.json'), crewFile: path.join(dir, 'crew.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`, mod = { 'x-robots-mod': '1' };
  const report = (body, headers = mod) => fetch(`${base}/api/report`, { method: 'POST', headers, body });
  const good = JSON.stringify({ session: 'app', waiting: ['Bash'], limits: null });
  assert.equal((await report(good, {})).status, 403);
  assert.equal((await report(good, { ...mod, origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${base}/api/report`, { method: 'OPTIONS' })).status, 403); // so no website gets to send the header
  assert.equal((await report('{')).status, 400);
  assert.equal((await report(' '.repeat(40_000))).status, 413);
  const r = await (await report(good)).json();
  assert.deepEqual([r.sessions[0].state, r.today, r.limits, r.alerts, r.sound], ['needs', 0, null, [], false]);
  const sound = (body, headers = mod) => fetch(`${base}/api/sound`, { method: 'POST', headers, body }).then((x) => x.status);
  assert.deepEqual([await sound('{"on":true}', {}), await sound('{"on":1}'), await sound('{"on":true}')], [403, 400, 204]);
  assert.deepEqual(played, ['done']);
  assert.equal((await (await report(good)).json()).sound, true);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'settings.json'), 'utf8')), { sound: true });
  assert.equal((await fetch(`${base}/api/open?id=app`, { method: 'POST', headers: mod })).status, 204);
  assert.deepEqual(opened, ['claude://claude.ai/epitaxy/local_1']);
  assert.equal((await fetch(`${base}/robot.svg?state=needs`)).status, 404, 'each mod draws its own');
  const file = async (name) => { const r = await fetch(`${base}/${name}`); return [r.status, r.headers.get('content-type'), await r.text()]; };
  assert.deepEqual(await file('robot.css'), [200, 'text/css; charset=utf-8', STYLE]);
  assert.deepEqual(await file('robot.js'), [200, 'text/javascript; charset=utf-8', await fs.readFile(new URL('../../shared/robot.mjs', import.meta.url), 'utf8')]);
});

test('the sound switch changes the sound and no other setting', async (t) => {
  const { dir } = await setup({ 'settings.json': '{"projects":"D:/work","sound":false}' }, t), file = path.join(dir, 'settings.json'), played = [];
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: (k) => played.push(k), settingsFile: file, crewFile: path.join(dir, 'crew.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const post = (what, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify(body) });
  const isOn = async () => (await (await post('report', { session: 'app', waiting: [] })).json()).sound;
  assert.equal(await isOn(), false);
  await fs.writeFile(file, '{"projects":"D:/new","board":"D:/board.json"}'); // edited while the server runs
  assert.equal((await post('sound', { on: true })).status, 204);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { projects: 'D:/new', board: 'D:/board.json', sound: true });
  for (const broken of ['{"projects":"D:/new",}', '', '[]', 'null']) {
    await fs.writeFile(file, broken);
    const r = await post('sound', { on: false });
    assert.deepEqual([r.status, await fs.readFile(file, 'utf8'), await isOn()], [409, broken, true], broken);
    assert.match(await r.text(), /settings\.json/);
  }
  assert.deepEqual(played, ['done']);
  await fs.rm(file);
  assert.equal((await post('sound', { on: false })).status, 204, 'none yet: it is made');
  assert.deepEqual([JSON.parse(await fs.readFile(file, 'utf8')), await isOn()], [{ sound: false }, false]);
});

test('only this account is answered: every route wants its key, and a call counts once', async (t) => {
  const { dir } = await setup({ 'sessions/1.json': JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: 'C:\\projects\\x', startedAt: NOW, status: 'idle', hostSessionId: 'local_1' }) }, t), opened = [];
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, openInApp: (l) => opened.push(l), settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`, body = JSON.stringify({ session: 'app', waiting: [] });
  const call = async (key, { route = '/api/report', method = 'POST', at = Date.now(), nonce = crypto.randomUUID(), sent = body, asked = route, ...more } = {}) => {
    const r = await globalThis.fetch(base + asked, { method, body: method === 'POST' ? sent : undefined, headers: { 'x-robots-at': String(at), 'x-robots-nonce': nonce, 'x-robots-proof': proof(key, 'ask', method, route, String(at), nonce, method === 'POST' ? body : ''), ...more } });
    return [r.status, r.headers.get('x-robots-proof') !== null, (await r.text()).includes('sessions')];
  };
  const no = [403, false, false];
  assert.deepEqual(await call(KEY), [200, true, true]);
  assert.deepEqual(await call('b2'.repeat(32)), no, 'the key of another account');
  assert.deepEqual([await call(KEY, { at: Date.now() - 31_000 }), await call(KEY, { at: Date.now() + 31_000 }), await call(KEY, { at: 'x' })], [no, no, no], 'too old, too new, no time');
  assert.deepEqual([await call(KEY, { sent: body + ' ' }), await call(KEY, { asked: '/api/sound' }), await call(KEY, { origin: 'https://evil.example' })], [no, no, no], 'another body, another route, a website');
  assert.deepEqual(await call(KEY, { 'x-robots-proof': '\u00e9'.repeat(64) }), no, 'as long as a proof, but not in bytes');
  const nonce = crypto.randomUUID();
  assert.deepEqual([await call(KEY, { nonce }), await call(KEY, { nonce })], [[200, true, true], no], 'the same call twice');
  const get = async (route, headers) => (await globalThis.fetch(base + route, { headers })).status;
  for (const route of ['/api/live', '/api/stats?days=7', '/api/anything']) assert.deepEqual([await get(route, {}), await get(route, { 'x-robots-page': 'x' }), await get(route, { 'x-robots-page': KEY })], [403, 403, 403], route);
  assert.deepEqual([await get('/api/live', PAGE), await get('/api/stats?days=7', PAGE), await get('/', {}), await get('/app.js', {})], [200, 200, 200, 200], 'the page itself holds nothing of yours');
  const page = async (route) => (await globalThis.fetch(base + route, { method: 'POST', body: '{"on":true}', headers: { ...PAGE, origin: base } })).status;
  assert.deepEqual([await page('/api/sound'), await page('/api/start'), await page('/api/report')], [403, 403, 403], 'the page can look, not decide');
  assert.deepEqual([(await globalThis.fetch(`${base}/api/open?id=app`, { method: 'POST', headers: { origin: base } })).status, opened.length], [403, 0]);
  assert.deepEqual([await page('/api/open?id=app'), opened.length], [204, 1]);
});

test('the server makes the same proofs as the mod', () => { // the same numbers as in hooks/proof.test.ts
  assert.equal(proof(KEY, 'ask', 'POST', '/api/start', '5', 'n', '{"name":"Čao \u2028 😀"}'), '989236f61db222fc4f739848eb209ed569887b67dcdf737203ed8aa3c19a7fbd');
});

test('a new server knows no call and no page from before it had the port', async (t) => {
  const { dir } = await setup({}, t), old = createServer({ claudeDir: dir, projectsDir: 'C:/projects' }), oldPage = PAGE, before = Date.now();
  await new Promise((r) => setTimeout(r, 20));
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects' });
  assert.notEqual(old.page, PAGE['x-robots-page']);
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const live = (headers) => globalThis.fetch(`${base}/api/live`, { headers }).then((r) => r.status);
  const signed = (at) => { const nonce = crypto.randomUUID(); return { 'x-robots-at': String(at), 'x-robots-nonce': nonce, 'x-robots-proof': proof(KEY, 'ask', 'GET', '/api/live', String(at), nonce, '') }; };
  assert.deepEqual([await live(signed(before)), await live(signed(Date.now())), await live(oldPage), await live(PAGE)], [403, 200, 403, 200]);
  assert.equal(await pageOf(base, KEY), PAGE['x-robots-page']);
  await assert.rejects(pageOf(base, 'b2'.repeat(32)), /Not our server/);
});

test('only a later version counts as newer', () => {
  for (const [a, b] of [['0.2.0', '0.1.0'], ['0.10.0', '0.9.9'], ['1.0.0', '0.99.99'], ['0.1.10', '0.1.9']]) assert.deepEqual([isNewer(a, b), isNewer(b, a)], [true, false], `${a} ${b}`);
  for (const a of ['0.1.0', undefined, null, 2, '', '9', '9.9', 'v9.9.9', '9.9.9-beta', '9.9.9\n9', ['9.9.9'], `${'9'.repeat(400)}.0.0`]) assert.equal(isNewer(a, '0.1.0'), false, String(a));
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test('reports share one list of sessions, a change shows at once, and a button looks anew', async (t) => {
  const file = (pid, id, more) => JSON.stringify({ pid, sessionId: id, cwd: 'C:\\projects\\web-shop', startedAt: 1, status: 'busy', hostSessionId: `local_${id}`, ...more });
  const { dir } = await setup({ 'sessions/1.json': file(process.pid, 'a'), 'sessions/2.json': file(process.pid, 'b'), 'sessions/3.json': file(process.pid, 'c') }, t), sessionsDir = path.join(dir, 'sessions');
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, openInApp: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const post = (what, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify(body) });
  const report = async (session, waiting = [], more = {}) => { const r = await (await post('report', { session, waiting, ...more })).json(); return Object.fromEntries(r.sessions.map((s) => [s.id, s])); };
  for (const id of ['a', 'b', 'c']) await report(id);
  const looks = t.mock.method(fs, 'readdir'), count = () => looks.mock.calls.filter((c) => c.arguments[0] === sessionsDir).length;
  const begun = Date.now();
  for (let i = 0; i < 10; i++) await Promise.all(['a', 'b', 'c'].map((id) => report(id)));
  const rounds = Math.ceil((Date.now() - begun) / 2000) + 1; // its own look every 2 seconds reads the folder twice
  assert.ok(count() <= 3 * rounds, `${count()} looks for 30 reports`);
  // from here on each answer is the next one after the change
  assert.equal((await report('b', ['Bash'])).b.state, 'needs');
  assert.equal((await report('a')).b.state, 'needs', 'others see it too');
  assert.equal((await report('b')).b.state, 'working');
  assert.equal((await report('c', [], { context: 40 })).c.context, 40);
  assert.equal((await post('name', { robot: 'local_a', name: 'Ada' })).status, 204);
  assert.equal((await report('c', [], { context: 40 })).a.name, 'Ada');
  await fs.rm(path.join(sessionsDir, '1.json')); assert.equal((await post('sound', { on: false })).status, 204);
  assert.equal((await report('b')).a.asleep, true);
  await fs.writeFile(path.join(sessionsDir, '1.json'), file(process.pid, 'a')); // it wakes up
  assert.equal((await post('gone', { robot: 'local_a' })).status, 409, 'a list from before would let it go');
});

test('a server ends only for a newer mod, never while it hands over a task or when a person started it', async (t) => {
  const { dir } = await setup({ 'robots/board.json': JSON.stringify({ tasks: [{ id: 't1', num: 1, project: 'web-shop', title: 'T1', status: 'todo', rank: 1 }] }),
    'sessions/1.json': JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: 'C:\\projects\\web-shop', startedAt: 1, status: 'idle', hostSessionId: 'local_1' }) }, t);
  let ended = 0;
  const run = async (quit) => { const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, version: '0.2.0', quit }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
    return (what, body, headers = { 'x-robots-mod': '1' }) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers, body: JSON.stringify(body) }); };
  const post = await run(() => { ended++; }), quit = async (version) => (await post('quit', { version })).status;
  const report = async (version) => (await post('report', { session: 'app', waiting: [], version })).json();
  assert.deepEqual([(await report('0.1.0')).outdated, (await report('0.2.0')).outdated, (await report(undefined)).outdated, (await report('0.3.0')).outdated], [false, false, false, true]);
  assert.deepEqual([await quit('0.1.0'), await quit('0.2.0'), await quit(undefined), (await post('quit', null)).status, (await post('quit', { version: '0.3.0' }, PAGE)).status, ended], [409, 409, 409, 409, 403, 0], 'older, the same, none, nothing, the page');
  await post('assign', { task: 1, robot: 'local_1' }); assert.equal((await post('start', { task: 1 })).status, 204);
  assert.deepEqual([await quit('0.3.0'), ended], [409, 0], 'the task would be lost');
  assert.match((await report('0.3.0')).prompt, /T1/);
  assert.equal(await quit('0.3.0'), 204); await new Promise((r) => setTimeout(r, 50)); assert.equal(ended, 1);
  const byHand = await run(null); assert.equal((await byHand('quit', { version: '0.3.0' })).status, 409);
});

test('a real old server makes room for a newer one, and that one stays when an older mod asks', async (t) => {
  const { dir } = await setup({ 'robots/key': `${KEY}\n` }, t), here = new URL('../../', import.meta.url);
  const port = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const start = async (version) => { // as the mod starts it
    const root = path.join(dir, version);
    for (const part of ['server', 'shared']) await fs.cp(new URL(part, here), path.join(root, part), { recursive: true });
    await fs.mkdir(path.join(root, '.claude-plugin')); await fs.writeFile(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
    await fs.symlink(root, `${root}-link`, 'junction'); // a plugin folder can be a link
    const child = spawn(process.execPath, [path.join(`${root}-link`, 'server', 'server.mjs'), '--port', String(port), '--idle-exit', '10'], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((r) => child.on('exit', r)); t.after(async () => { child.kill(); await ended; });
    const said = await new Promise((r) => { child.stdout.once('data', (d) => r(String(d))); child.on('exit', () => r('')); });
    assert.match(said, /^Claude dashboard: /, 'it has the port');
    await new Promise((r) => setTimeout(r, 50)); // it refuses calls from before it had the port, and two processes can read the clock some ms apart
    return { ended };
  };
  const post = (what, body) => fetch(`http://127.0.0.1:${port}/api/${what}`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify(body) });
  const outdated = async (version) => (await (await post('report', { session: 'app', waiting: [], version })).json()).outdated;
  const old = await start('0.1.0');
  assert.equal(await outdated('0.2.0'), true);
  assert.equal((await post('quit', { version: '0.2.0' })).status, 204); assert.equal(await old.ended, 0);
  await start('0.2.0');
  assert.deepEqual([await outdated('0.2.0'), await outdated('0.1.0'), (await post('quit', { version: '0.1.0' })).status], [false, false, 409]);
});

test('the key is made once, only this account may read it, and a broken one is not replaced', async (t) => {
  const { dir } = await setup({}, t), file = path.join(dir, 'robots', 'key');
  await fs.mkdir(path.dirname(file));
  if (process.platform === 'win32') execFileSync('icacls.exe', [path.dirname(file), '/grant', '*S-1-1-0:(OI)(CI)R']); // everyone may read what comes into this folder
  const keys = await Promise.all([readKey(file), readKey(file), readKey(file)]);
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  assert.deepEqual([new Set(keys).size, await readKey(file), await fs.readdir(path.dirname(file))], [1, keys[0], ['key']]);
  if (process.platform === 'win32') {
    const who = execFileSync('icacls.exe', [file], { encoding: 'utf8' }).replace(file, '').split('\n').filter((l) => /:\(/.test(l));
    assert.deepEqual([who.length, who[0].toLowerCase().includes(os.userInfo().username.toLowerCase())], [1, true], who.join());
  }
  await fs.writeFile(file, 'short');
  await assert.rejects(readKey(file), /holds no key/);
  assert.throws(() => new Guard(undefined), /needs its key/);
  assert.throws(() => new Guard('short'), /needs its key/);
});

test('a server closed while it reads the logs ends', async (t) => {
  const { dir } = await setup({}, t);
  const { server, logs } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', scanMs: 100, settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') });
  let scans = 0; const scan = logs.scan.bind(logs); logs.scan = () => { scans++; return scan(); };
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await new Promise((r) => server.close(r));
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(scans <= 1, `${scans} looks at the logs`);
});

test('no POST route answers without the mod\'s header, a new one included', async (t) => {
  const { dir } = await setup({}, t), opened = [];
  const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, openInApp: (l) => opened.push(l), settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const source = await fs.readFile(new URL('../server.mjs', import.meta.url), 'utf8'), routes = [...new Set([...source.matchAll(/'(\/api\/\w+)'/g)].map((m) => m[1]))].filter((r) => !['/api/live', '/api/stats', '/api/hello', '/api/page'].includes(r));
  assert.ok(routes.length >= 10, String(routes));
  const post = async (route, headers) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method: 'POST', headers, body: '{}' }); return [route, r.status]; };
  for (const route of [...routes, '/api/not-made-yet']) for (const headers of [{}, { 'x-robots-mod': '1', origin: 'https://evil.example' }]) assert.deepEqual(await post(route, headers), [route, 403]);
  assert.deepEqual(await post('/api/not-made-yet', { 'x-robots-mod': '1' }), ['/api/not-made-yet', 405], 'so the mod knows that the server is older');
  assert.deepEqual(opened, []);
});

test('the server tells the mod which limit is nearly used up', async (t) => {
  const { dir } = await setup({}, t), { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  let at = 0; const resetsAt = iso(Date.now() + HOUR);
  const tight = async (five, week) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/report`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify({ session: 'app', waiting: [], limits: { at: ++at, five: { pct: five, resetsAt }, week: { pct: week, resetsAt } } }) }); const l = (await r.json()).tight; return l && [l.name, l.pct, l.resetsAt === resetsAt]; };
  assert.deepEqual([await tight(79, 89), await tight(80, 89), await tight(95, 90)], [null, ['5-hour', 80, true], ['weekly', 90, true]]);
});

test('the server answers only this computer, only reads, and refuses wrong input', async (t) => {
  const { dir } = await setup({ 'projects/p/a.jsonl': [answer('m1', Date.now())] }, t);
  const { server, logs } = createServer({ claudeDir: dir, projectsDir: 'C:/projects' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  await logs.scan();
  const get = (p, opts = {}) => new Promise((resolve, reject) => http.request({ port: server.address().port, host: '127.0.0.1', path: p, ...opts, headers: { ...PAGE, ...opts.headers } }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b })); }).on('error', reject).end());
  assert.equal((await get('/')).code, 200);
  assert.equal(JSON.parse((await get('/api/stats?days=7')).body).totals.today.output, 100);
  assert.equal((await get('/api/stats?days=abc')).code, 400);
  assert.equal((await get('/api/stats?days=-1')).code, 400);
  assert.equal((await get('/../server.mjs')).code, 404);
  assert.equal((await get('/', { headers: { host: 'evil.example' } })).code, 403);
  assert.equal((await get('/api/live', { method: 'POST' })).code, 403);
});
