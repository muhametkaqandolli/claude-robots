// Queues, and how a task that was started stands.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Alerts } from '../lib/alerts.mjs';
import { finish, heldBy, newQueue, outcome, runAnyway, step, waitingIn } from '../lib/queue.mjs';
import { nowOf } from '../lib/crew.mjs';
import { createServer, fetch, NOW, HOUR, iso, answer, use, clock, setup } from './tools.mjs';

test('a queue goes on only when its task is finished', () => {
  const T = (num, status = 'todo') => ({ num, status, title: `T${num}`, project: 'p' });
  const q = newQueue(); let now = 1e6, state = 'done', since = 0, tasks = [T(1), T(2), T(3, 'waiting'), T(4)], limits = null, listens = true, session;
  const look = (ms = 0) => { now += ms; return step(q, { session: session === null ? undefined : { state, since }, tasks, limits, listens, now }); };
  const become = (s) => { state = s; since = now; };
  listens = false; assert.equal(look(), null); assert.match(q.note, /does not answer/); listens = true;
  limits = { five: { pct: 80 }, week: null }; assert.equal(look(), null); assert.match(q.note, /5-hour limit is 80% used/);
  limits = { five: { pct: 79 }, week: { pct: 90 } }; assert.equal(look(), null); assert.match(q.note, /weekly/); limits = null;
  assert.equal(look().send.num, 1);
  assert.equal(look(30_000), null, 'not started yet, and not sent twice');
  become('working'); assert.equal(look(1000), null);
  become('needs'); assert.equal(look(600_000), null, 'waits for the person as long as it takes');
  become('working'); look(1000); become('done');
  assert.equal(look(2000), null); assert.equal(look(6000), null, 'quiet without a word: no next task'); assert.match(q.note, /without saying/);
  assert.match(look(61_000).stuck, /waits at #1/); assert.equal(look(61_000), null, 'told once');
  become('working'); look(1000); assert.equal(q.note, null); assert.equal(outcome(q, { how: 'finished' }), true);
  assert.equal(look(60_000), null, 'still talking'); become('done'); assert.equal(look(1000), null);
  limits = { five: { pct: 85 } }; assert.equal(look(5000), null); limits = null;
  assert.equal(look().send.num, 2);
  become('working'); look(1000); outcome(q, { how: 'waiting', note: 'CI' }); look(1000); become('done'); look(6000); assert.deepEqual([q.note, q.how], ['CI', 'waiting']);
  become('working'); look(1000); assert.deepEqual([q.note, q.how], [null, null], 'it works on, so its old word is gone'); become('done'); look(6000);
  tasks = [T(1), T(2, 'waiting'), T(4)]; assert.equal(look(1000).send.num, 4, 'the board says it waits for someone else');
  assert.equal(look(61_000), null); assert.match(q.note, /did not start/);
  finish(q); assert.deepEqual(waitingIn(q, tasks), []); assert.equal(outcome(q, { how: 'finished' }), false);
  assert.match(look(1000).end, /3 tasks finished/);
  const gone = newQueue(); assert.equal(step(gone, { session: undefined, tasks, now: 0 }), null); assert.match(step(gone, { session: undefined, tasks, now: 121_000 }).end, /closed/);
});

test('Run anyway lets a queue past the limit that holds it, until that one resets', () => {
  const tasks = [1, 2, 3].map((num) => ({ num, status: 'todo' })), at = (ms) => new Date(ms).toISOString(), week = { pct: 96, resetsAt: at(100_000) }, five = { pct: 2, resetsAt: at(50_000) };
  const look = (q, limits, now) => step(q, { session: { state: 'resting', since: -1e6 }, tasks, limits, listens: true, now });
  const { anyway: _, ...old } = newQueue(); // one saved before there was a Run anyway
  for (const q of [newQueue(), old]) {
    runAnyway(q, null, 1); runAnyway(q, { five, week: { pct: 89, resetsAt: at(100_000) } }, 1); assert.equal(q.anyway, undefined, 'nothing holds it: nothing to pass');
    assert.equal(look(q, { five, week }, 1000), null); assert.equal(heldBy(q, { five, week }, 1000).name, 'weekly');
    runAnyway(q, { five, week }, 2000); assert.deepEqual([q.note, heldBy(q, { five, week }, 2000)], [null, null]);
    assert.equal(look(q, { five, week }, 3000).send.num, 1); finish(q);
    assert.equal(look(JSON.parse(JSON.stringify(q)), { five, week }, 4000).send.num, 2, 'the whole queue, also after a restart');
    const full = { five: { ...five, pct: 80 }, week };
    assert.equal(look(q, full, 5000), null); assert.match(q.note, /5-hour/, 'the other limit still holds it');
    runAnyway(q, full, 5000); assert.equal(heldBy(q, full, 5000), null, 'past both');
    assert.equal(heldBy(q, { five: null, week: { pct: 91, resetsAt: at(900_000) } }, 100_000).name, 'weekly', 'the next week counts again');
    q.current = 2; assert.equal(heldBy(q, { five: null, week: { pct: 91, resetsAt: at(900_000) } }, 100_000), null, 'a task under way is not held');
  }
});

test('a queue pauses while its session sleeps, and never starts by itself after an hour', () => {
  const MIN = 60_000, tasks = [{ num: 1, status: 'todo' }, { num: 2, status: 'todo' }], awake = { state: 'resting', since: 0 }, asleep = { ...awake, asleep: true };
  const look = (q, session, now) => step(q, { session, tasks, limits: null, listens: true, now });
  const fresh = () => { const q = newQueue(); assert.equal(look(q, awake, 10 * MIN).send.num, 1); q.began = true; finish(q); return q; };
  const short = fresh(); for (let m = 11; m < 69; m++) assert.equal(look(short, asleep, m * MIN), null);
  assert.equal(look(short, awake, 69 * MIN).send.num, 2, 'back in time: it goes on');
  assert.match(look(fresh(), asleep, 71 * MIN).end, /over an hour/);
  assert.match(look(JSON.parse(JSON.stringify(fresh())), awake, 3 * 24 * 60 * MIN).end, /over an hour/, 'the computer was off for days');
  const long = fresh(); for (let m = 11; m < 300; m++) look(long, { state: 'working', since: 0 }, m * MIN);
  assert.equal(look(long, awake, 300 * MIN).send.num, 2, 'at work for hours is no pause');
});

test('while a background command runs, a queue calls nothing stuck, a task waits and no alert says done', () => {
  const T = 1_000_000, task = { num: 1, status: 'doing', robot: 'r' }, session = (waits, more) => ({ id: 'a', project: 'blog', title: 't', state: 'done', waits, since: T, ...more });
  const q = { ...newQueue(), current: 1, sentAt: T, began: true }, look = (waits, now) => step(q, { session: session(waits), tasks: [task], limits: null, listens: true, now });
  assert.equal(look(true, T + 10e3), null); assert.equal(look(true, T + 500e3), null); assert.equal(q.note, null);
  look(false, T + 501e3); assert.match(look(false, T + 562e3).stuck, /without saying/);
  const now = (waits, said) => nowOf(task, { session: session(waits), started: { num: 1, at: 1, got: 1, said }, queue: null, robotTasks: [task], now: T });
  assert.deepEqual([now(true), now(false), now(true, { outcome: 'needs_you' })], ['waiting', 'paused', 'asks']);
  const alerts = new Alerts(), at = (s, now) => alerts.watch([s], now).map((a) => a.kind);
  at(session(false, { state: 'working' }), 0); at(session(true), 60e3);
  assert.deepEqual(at(session(true), 70e3), []); assert.deepEqual(at(session(false), 80e3), ['done'], 'once it ended');
});

test('the queue over the server: run, report, skip, stop, and it outlives a restart', async (t) => {
  const pass = clock(t);
  const { dir } = await setup({ 'robots/board.json': JSON.stringify({ tasks: [1, 2, 3].map((num) => ({ id: `t${num}`, num, project: 'web-shop', title: `T${num}`, status: 'todo', rank: num })) }), 'projects/p/app.jsonl': [answer('m', NOW)],
    'sessions/1.json': JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: 'C:\\projects\\web-shop', startedAt: 1, statusUpdatedAt: Date.now() - 9000, status: 'idle', hostSessionId: 'local_1' }) }, t);
  const files = { settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') };
  const run = async () => { const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, scanMs: 100, ...files }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close()); return server; };
  let server = await run();
  const post = (what, body, headers = { 'x-robots-mod': '1' }) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers, body: JSON.stringify(body) });
  let limits = null;
  const report = async () => (await post('report', { session: 'app', waiting: [], limits })).json();
  const until = async (ok) => { for (let i = 0; i < 40; i++) { const r = await report(); if (ok(r)) return r; pass(300); await new Promise((x) => setTimeout(x, 50)); } assert.fail('waited too long'); };
  const queue = (action) => post('queue', { robot: 'local_1', action });
  assert.equal((await queue('run')).status, 409, 'not listening');
  await report(); assert.equal((await queue('run')).status, 409, 'no to-dos');
  for (const task of [1, 2, 3]) await post('assign', { task, robot: 'local_1' });
  assert.equal((await post('outcome', { session: 'app', outcome: 'finished' })).status, 409, 'no queue');
  assert.deepEqual([(await post('queue', { robot: 'local_1', action: 'run' }, {})).status, (await queue('fly')).status, (await post('outcome', { session: 'app' })).status], [403, 400, 400]);
  assert.equal((await queue('run')).status, 204);
  assert.match((await until((r) => r.prompt)).prompt, /^Task #1 of the web-shop board, from the queue/);
  assert.deepEqual((await report()).sessions[0].queue, { current: 1, left: 2, done: 0, held: null, note: null });
  const nowOf1 = async () => (await report()).tasks.find((x) => x.num === 1).now;
  await post('outcome', { session: 'app', outcome: 'needs_you', note: 'Which colour?' }); assert.equal(await nowOf1(), 'asks');
  await post('outcome', { session: 'app', outcome: 'waiting', note: 'CI' }); assert.equal(await nowOf1(), 'waiting', 'not your turn');
  assert.equal((await report()).sessions[0].waits, true, 'and its robot says so too');
  server.close(); server.closeAllConnections(); server = await run();
  assert.deepEqual((await report()).sessions[0].queue.current, 1, 'kept over a restart');
  assert.equal(await nowOf1(), 'waiting', 'its word too');
  assert.equal((await post('outcome', { session: 'app', outcome: 'finished' })).status, 200);
  assert.match((await until((r) => r.prompt)).prompt, /^Task #2/);
  const resetsAt = new Date(Date.now() + HOUR).toISOString(); limits = { at: 1, five: null, week: { pct: 96, resetsAt } }; await report();
  await queue('skip'); assert.match((await until((r) => r.sessions[0].queue.note)).sessions[0].queue.note, /weekly limit is 96% used/);
  assert.equal((await report()).sessions[0].queue.held, resetsAt);
  assert.equal((await queue('anyway')).status, 204); assert.match((await until((r) => r.prompt)).prompt, /^Task #3/);
  await queue('stop'); assert.equal((await report()).sessions[0].queue, null);
});

test('a robot says why it stopped, and Continue does not start it over', async (t) => {
  const pass = clock(t);
  const file = (status) => JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: 'C:\\projects\\web-shop', startedAt: 1, statusUpdatedAt: Date.now(), status, hostSessionId: 'local_1' });
  const { dir } = await setup({ 'robots/board.json': JSON.stringify({ tasks: [{ id: 't1', num: 1, project: 'web-shop', title: 'T1', status: 'todo', rank: 1 }] }), 'projects/p/app.jsonl': [answer('m', NOW)], 'sessions/1.json': file('idle') }, t);
  const files = { settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') };
  let read;
  const run = async () => { const { server, logs } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, scanMs: 100, ...files }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close()); read = logs; return server; };
  let server = await run();
  const post = (what, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify(body) });
  const report = async () => (await post('report', { session: 'app', waiting: [], limits: null })).json();
  // longer than the 10 seconds a card says "sent" after Start
  const until = async (now) => { let r; for (let i = 0; i < 150; i++) { r = (await report()).tasks[0]; if (r.now === now) return r; pass(500); await new Promise((x) => setTimeout(x, 50)); } assert.fail(`${r.now}, not ${now}`); };
  const be = (status) => fs.writeFile(path.join(dir, 'sessions/1.json'), file(status));
  const say = (outcome, note) => post('outcome', { session: 'app', outcome, note });
  await report(); await post('assign', { task: 1, robot: 'local_1' });
  assert.equal((await say('waiting')).status, 409, 'nothing was started');
  await post('start', { task: 1 }); assert.match((await report()).prompt, /^I pressed Start[^]*move it to doing[^]*queue_task/);
  await be('busy'); await until('working');
  assert.equal((await say('great')).status, 400);
  assert.equal((await say('waiting', 'the macOS check')).status, 200);
  const robot = async () => { const { state, waits, doing } = (await report()).sessions[0]; return [state, waits, doing]; };
  assert.equal((await robot())[1], false, 'still at work');
  await be('idle'); assert.equal((await until('waiting')).why, 'the macOS check');
  assert.deepEqual(await robot(), ['done', true, 'Waiting. Nothing for you to do']);
  server.close(); server.closeAllConnections(); server = await run();
  assert.equal((await until('waiting')).why, 'the macOS check', 'kept over a restart');
  await be('busy'); assert.equal((await until('working')).why, null, 'it works on, so its old word is gone');
  await say('needs_you', 'Which colour?'); await be('idle'); assert.equal((await until('asks')).why, 'Which colour?');
  assert.deepEqual(await robot(), ['done', false, 'Finished. Your turn']);
  await fs.appendFile(path.join(dir, 'projects/p/app.jsonl'), [answer('m2', Date.now(), { content: [use('t1', 'Bash', { description: 'Start the site' })] }),
    JSON.stringify({ type: 'user', timestamp: iso(Date.now()), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1' }] }, toolUseResult: { backgroundTaskId: 'b1' } })].join('\n') + '\n');
  for (let i = 0; i < 100 && ![...read.files.values()].some((f) => f.live.background.size); i++) await new Promise((r) => setTimeout(r, 100)); assert.deepEqual(await robot(), ['done', false, 'Finished. Your turn'], 'it asks you, whatever still runs');
  await be('busy'); for (let i = 0; i < 100 && (await fs.readFile(files.crewFile, 'utf8')).includes('needs_you'); i++) await new Promise((r) => setTimeout(r, 100)); // it works on, so its word is gone
  await be('idle'); await until('waiting'); assert.deepEqual(await robot(), ['done', true, 'Still running: Start the site']);
  await be('busy'); await until('working'); await say('finished', 'PR 18'); await be('idle'); await until('finished');
  await post('start', { task: 1 }); const { prompt } = await report();
  assert.match(prompt, /^I pressed Continue[^]*don't start it over/); assert.doesNotMatch(prompt, /move it to doing/);
});
