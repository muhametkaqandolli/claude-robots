// What a robot shows: its state, steps, alerts and limits, and when its session is outdated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { appLink, liveSessions, liveStatus } from '../lib/live.mjs';
import { Alerts } from '../lib/alerts.mjs';
import { runsOutAt } from '../lib/forecast.mjs';
import { newQueue } from '../lib/queue.mjs';
import { Plugins } from '../lib/reload.mjs';
import { robotPicture } from '../../shared/robot.mjs';
import { Crew } from '../lib/crew.mjs';
import { Steps } from '../lib/steps.mjs';
import { Reports } from '../lib/reports.mjs';
import { createServer, fetch, NOW, HOUR, DAY, iso, answer, use, setup } from './tools.mjs';

test('status: working, needs you, done, failed, resting', () => {
  const live = (pending = [], more = {}) => ({ pending: new Map(pending.map((p, i) => [i, { started: false, label: 'x', ...p }])), logsStarts: true, failed: false, ...more });
  const of = (status, l, statusAt = NOW) => liveStatus({ status, statusAt, live: l, now: NOW }).state;
  assert.equal(of('busy', live()), 'working');
  assert.equal(of('busy', live([{ name: 'Bash', t: NOW - 60e3, started: true }])), 'working');
  assert.equal(of('busy', live([{ name: 'Bash', t: NOW - 60e3, started: true }, { name: 'Bash', t: NOW - 60e3 }])), 'working', 'queued behind a running one');
  assert.equal(of('busy', live([{ name: 'Bash', t: NOW - 5e3 }])), 'working');
  assert.equal(of('busy', live([{ name: 'Bash', t: NOW - 60e3 }])), 'needs');
  assert.equal(of('busy', live([{ name: 'Bash', t: NOW - 60e3 }], { logsStarts: false })), 'working', 'older logs do not say when a call starts');
  assert.equal(of('busy', live([{ name: 'AskUserQuestion', t: NOW, started: true }])), 'needs');
  assert.equal(of('waiting', live()), 'needs');
  assert.equal(of('idle', live()), 'done');
  assert.equal(of('idle', live([], { failed: true })), 'failed');
  assert.equal(of('idle', live(), NOW - HOUR), 'resting');
  assert.equal(of('busy', null), 'working');
});

test('running sessions: ended ones and broken files are skipped, results clear a call', async (t) => {
  const s = (pid, more) => JSON.stringify({ pid, sessionId: `s${pid}`, cwd: 'C:\\projects\\sudoku', name: 'Fix it', startedAt: NOW, status: 'busy', statusUpdatedAt: NOW, ...more });
  const { dir, logs } = await setup({
    'sessions/1.json': s(1), 'sessions/2.json': s(2), 'sessions/3.json': '{"pid":', 'sessions/1.abc.key': 'secret',
    'projects/p/s1.jsonl': [answer('m', NOW, { content: [use('t1', 'Read', { file_path: 'C:\\a\\b.ts' }), use('t2', 'Bash', { command: 'x', description: 'Run the tests' })] }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } }), JSON.stringify({ type: 'call-started', timestamp: iso(NOW), toolUseId: 't2' })],
  }, t);
  const list = await liveSessions({ sessionsDir: path.join(dir, 'sessions'), projectsDir: 'C:/projects', logs, now: NOW, isAlive: (p) => p === 1 });
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].project, list[0].state, list[0].doing], ['sudoku', 'working', 'Run the tests']);
});

test('a call that never got its answer counts no more once the session runs anew or works on', async (t) => {
  const ask = (id, at) => answer(id, at, { content: [use(`q-${id}`, 'AskUserQuestion', { questions: [{ question: 'Which colour?' }] })] });
  const bash = (id, at) => answer(id, at, { content: [use(`b-${id}`, 'Bash', { command: 'x', description: 'Run the tests' })] });
  const look = async (log, startedAt = NOW - HOUR) => {
    const { dir, logs } = await setup({ 'sessions/1.json': JSON.stringify({ pid: 1, sessionId: 's1', cwd: 'C:\\projects\\bakery', startedAt, status: 'busy', statusUpdatedAt: NOW }), 'projects/p/s1.jsonl': log }, t);
    const [s] = await liveSessions({ sessionsDir: path.join(dir, 'sessions'), projectsDir: 'C:/projects', logs, now: NOW, isAlive: () => true });
    return [s.state, s.doing];
  };
  const old = NOW - 30 * 60e3, starts = JSON.stringify({ type: 'call-started', timestamp: iso(old), toolUseId: 'x' });
  assert.equal((await look([ask('m1', old)]))[0], 'needs', 'an open question waits however long');
  assert.deepEqual(await look([ask('m1', old)], NOW - 60e3), ['working', 'Thinking'], 'from before a crash');
  assert.deepEqual(await look([ask('m1', old), bash('m2', NOW)]), ['working', 'Run the tests'], 'newer work');
  assert.deepEqual(await look([ask('m1', old), answer('m2', NOW)]), ['working', 'Thinking'], 'a newer answer without a call');
  assert.equal((await look([ask('m1', NOW), bash('m1', NOW)]))[0], 'needs', 'asked together with another call');
  assert.equal((await look([ask('m1', old), ask('m2', NOW)]))[0], 'needs', 'a new question counts');
  assert.equal((await look([starts, bash('m1', old)]))[0], 'needs', 'the guess without the mod');
  assert.deepEqual(await look([starts, bash('m1', old)], NOW - 60e3), ['working', 'Thinking'], 'no guess from an old call');
});

test('a command, helper or monitor that runs on in the background is not your turn', async (t) => {
  const started = (id, result, at = NOW) => JSON.stringify({ type: 'user', timestamp: iso(at), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: result });
  const note = (id, status) => `<task-notification>\n<task-id>${id}</task-id>\n${status ? `<status>${status}</status>\n` : ''}</task-notification>`;
  const ended = (id, status) => JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(NOW), content: note(id, status) });
  const bash = (at = NOW) => [answer('m1', at, { content: [use('t1', 'Bash', { command: 'secret', description: 'Run the tests' })] }), started('t1', { stdout: '', backgroundTaskId: 'b1' }, at)];
  const look = async (log, { at = NOW, status = 'idle', now = NOW } = {}) => {
    const { dir, logs } = await setup({ 'sessions/1.json': JSON.stringify({ pid: 1, sessionId: 's1', cwd: 'C:\\projects\\bakery', startedAt: NOW - HOUR, status, statusUpdatedAt: at }), 'projects/p/s1.jsonl': log }, t);
    const [s] = await liveSessions({ sessionsDir: path.join(dir, 'sessions'), projectsDir: 'C:/projects', logs, now, isAlive: () => true });
    return [s.state, s.waits, s.doing];
  };
  const runs = ['done', true, 'Still running: Run the tests'], yours = ['done', false, 'Finished. Your turn'];
  assert.deepEqual(await look(bash()), runs);
  assert.deepEqual(await look(bash(), { at: NOW - 40 * 60e3 }), ['resting', false, runs[2]], 'a web server never ends: it rests, and says what runs');
  assert.equal((await look(bash(), { status: 'busy' }))[1], false, 'still at work itself');
  for (const how of ['completed', 'failed', 'killed']) assert.deepEqual(await look([...bash(), ended('b1', how)]), yours, how);
  assert.deepEqual(await look([...bash(), ended('b2', 'completed')]), runs, 'another one ended');
  assert.deepEqual(await look([...bash(), started('t9', { stdout: note('b1', 'completed') })]), runs, 'only text that a command printed');
  assert.deepEqual(await look([...bash(), answer('m2', NOW, { content: [use('t2', 'TaskStop', { task_id: 'b1' })] })]), yours, 'stopped by hand');
  assert.deepEqual(await look(bash(NOW - 2 * HOUR)), yours, 'it ended with the Claude Code that ran it');
  const more = [answer('m3', NOW, { content: [use('t3', 'Agent', { description: 'Review it' })] }), started('t3', { isAsync: true, agentId: 'a1' })];
  assert.deepEqual(await look(more), ['done', true, 'Still running: Helper: Review it']);
  assert.deepEqual(await look([...bash(), ...more]), ['done', true, 'Still running: Run the tests, and 1 more']);
  const monitor = [answer('m4', NOW, { content: [use('t4', 'Monitor', { description: 'x' })] }), started('t4', { taskId: 'w1', timeoutMs: 60e3, persistent: false }), ended('w1')];
  assert.equal((await look(monitor))[1], true, 'an event does not end it');
  assert.equal((await look(monitor, { now: NOW + 61e3 }))[1], false, 'its time is up');
});

test('only sessions of the Claude app get a link, and only with a well-formed id', () => {
  assert.equal(appLink('local_1234abcd-0000-4000-8000-000000000000'), 'claude://claude.ai/epitaxy/local_1234abcd-0000-4000-8000-000000000000');
  for (const bad of [undefined, null, '', 'last', 'local_', 'local_a&source=x', 'javascript:alert(1)', 'local_' + 'a'.repeat(65)]) assert.equal(appLink(bad), null);
});

test('a reporting session needs you only while a call waits, however slowly calls start', () => {
  const pending = new Map([['a', { name: 'Read', label: 'Read x', t: NOW - HOUR, started: false }], ['b', { name: 'Bash', label: 'Push the branch', t: NOW - HOUR, started: false }]]);
  const of = (waiting, status = 'busy') => liveStatus({ status, statusAt: NOW, now: NOW, waiting, live: { pending, logsStarts: true } });
  assert.deepEqual(of(['Bash']), { state: 'needs', doing: 'Needs your OK: Push the branch' });
  assert.equal(of(['Bash'], 'waiting').doing, 'Needs your OK: Push the branch'); // Claude Code's own status says only that it waits
  assert.equal(of(['Edit']).doing, 'Needs your OK: Edit'); // not in the log yet
  assert.equal(of([]).state, 'working');
  assert.equal(of(null).state, 'needs'); // the guess, without the mod
  assert.equal(of(['Bash'], 'idle').state, 'done');
});

test('reports: wrong ones are refused, old ones expire, the newest limits win until they reset', () => {
  const r = new Reports(), week = { pct: 40, resetsAt: iso(NOW + DAY) }, ok = { session: 's', waiting: ['Bash'], limits: { at: 2, five: { pct: 10, resetsAt: iso(NOW + HOUR) }, week } };
  for (const bad of [null, 'x', {}, { session: 's' }, { session: '../x', waiting: [] }, { session: 's', waiting: [1] }, { session: 's', waiting: ['<b>'] }, { ...ok, limits: { at: 1, five: { pct: 'x' } } }, { ...ok, limits: { at: 1, week: { pct: 1, resetsAt: 'soon' } } }]) assert.equal(r.take(bad, NOW), false, JSON.stringify(bad));
  assert.equal(r.limits(NOW), null);
  assert.ok(r.take(ok, NOW));
  assert.ok(r.take({ session: 'older', waiting: [], limits: { at: 1, five: null, week: { ...week, pct: 5 } } }, NOW));
  assert.deepEqual([r.waiting('s', NOW), r.waiting('older', NOW), r.waiting('none', NOW), r.waiting('s', NOW + 19_000), r.waiting('s', NOW + 21_000)], [['Bash'], [], null, ['Bash'], null], 'one report of a hidden pane, every 9 seconds, may get lost');
  assert.equal(r.limits(NOW).week.pct, 40);
  assert.deepEqual(r.limits(NOW + 2 * HOUR), { five: null, week: { ...week, runsOutAt: null } });
});

test('a robot is a picture of its own in each state, and its name only picks the colour', () => {
  for (const state of ['working', 'needs', 'done', 'failed', 'resting']) {
    const svg = robotPicture(state, '"><script>');
    assert.match(svg, new RegExp(`^<svg xmlns="http://www\\.w3\\.org/2000/svg" width="200" height="180" class="robot ${state}"[^>]*><style>[^<]+</style>`));
    assert.doesNotMatch(svg, /script|undefined|NaN/);
  }
  assert.notEqual(robotPicture('done', 'bakery'), robotPicture('done', 'web-shop'));
});

test('steps follow both plan tools, and the newest unfinished plan shows', () => {
  const s = new Steps(); let n = 0;
  const plan = (input) => s.take(`i${n++}`, 'mcp__ccd_turn__update_plan', input), band = (input) => s.take(`i${n++}`, 'mcp__usage-band__progress', input);
  const at = () => s.now && [s.now.at, s.now.of, s.now.name];
  plan({ advance: true }); assert.equal(s.now, null); // nothing to advance
  plan({ items: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }, { content: 'd', status: 'pending' }] });
  assert.deepEqual(at(), [2, 4, 'b']);
  s.take('x', 'mcp__ccd_turn__update_plan', { advance: true }); s.take('x', 'mcp__ccd_turn__update_plan', { advance: true });
  assert.deepEqual(at(), [3, 4, 'c'], 'the same call twice counts once');
  plan({ done: [3], start: 4 }); assert.deepEqual(at(), [4, 4, 'd']);
  band({ task: 'T', steps: ['one', 'two'] }); assert.deepEqual(at(), [1, 2, 'one']);
  band({ done: 1, blocked: 'CI' }); assert.equal(s.now.blocked, 'CI');
  band({ done: 2, blocked: '' }); assert.deepEqual(at(), [4, 4, 'd']);
  s.take('w', 'mcp__ccd_turn__wrap_up', { recap: '' }); assert.equal(s.now, null);
  plan({ items: 'x' }); band({ steps: 5 }); s.take('y', 'Bash', { advance: true }); assert.equal(s.now, null);
});

test('alerts: once per change, not for what was so already, too short or gone again', () => {
  const a = new Alerts(), s = (state, doing = 'x') => [{ id: 's', project: 'kp', title: 'T', state, doing }];
  let now = NOW;
  const after = (sec, state, doing) => { now += sec * 1000; return a.watch(s(state, doing), now).map((x) => x.kind); };
  assert.deepEqual([after(0, 'needs'), after(9, 'needs')], [[], []], 'was so before we looked');
  assert.deepEqual([after(2, 'working'), after(2, 'needs'), after(2, 'working'), after(9, 'working')], [[], [], [], []], 'gone again');
  assert.deepEqual([after(2, 'needs', 'Needs your OK: Push'), after(4, 'needs', 'Needs your OK: Push'), after(4, 'needs')], [[], ['needs'], []]);
  assert.equal(a.list.at(-1).text, 'kp needs you: OK for Push');
  assert.deepEqual([after(20, 'working'), after(20, 'done'), after(4, 'done'), after(4, 'done'), after(4, 'resting'), after(9, 'resting')], [[], [], ['done'], [], [], []]);
  assert.deepEqual([after(2, 'working'), after(5, 'done'), after(5, 'done')], [[], [], []], 'five seconds of work is no news');
  assert.deepEqual([after(2, 'working'), after(5, 'failed'), after(5, 'failed')], [[], [], ['failed']]);
  const ids = a.list.map((x) => x.id); assert.deepEqual(ids, [...new Set(ids)].sort((x, y) => x - y));
  after(61, 'failed'); assert.equal(a.list.length, 0);
  const five = { pct: 60, resetsAt: iso(now + HOUR), runsOutAt: now + 1000 };
  assert.equal(a.watchLimits({ five: { ...five, pct: 40 }, week: null }, now).length, 0);
  assert.equal(a.watchLimits({ five: { ...five, runsOutAt: null }, week: null }, now).length, 0);
  assert.equal(a.watchLimits({ five, week: null }, now).length, 1);
  assert.equal(a.watchLimits({ five, week: null }, now).length, 0, 'once per window');
  assert.equal(a.watchLimits(null, now).length, 0);
});

test('the forecast goes by the last hour, else the average, and stays silent when too early', () => {
  const five = (pct, left) => ({ pct, resetsAt: iso(NOW + left * HOUR) });
  assert.equal(runsOutAt('five', five(50, 3), [], NOW), NOW + 2 * HOUR); // 50% in 2 hours
  assert.equal(runsOutAt('five', five(20, 3), [], NOW), null); // lasts
  assert.equal(runsOutAt('five', five(20, 3), [{ at: NOW - HOUR / 2, pct: 0 }], NOW), NOW + 2 * HOUR); // busy lately: 40% an hour
  assert.equal(runsOutAt('five', five(50, 3), [{ at: NOW - HOUR, pct: 50 }], NOW), null); // quiet lately
  assert.equal(runsOutAt('five', five(5, 4.9), [{ at: NOW - 60_000, pct: 1 }], NOW), null); // too early
  assert.deepEqual([0, 3000, 200_000].map((ms) => runsOutAt('five', five(100, 1), [], NOW + ms)), [NOW, NOW, NOW], 'the same for a while: no redraw at every report');
  assert.equal(runsOutAt('week', five(50, 6 * 24), [], NOW), NOW + DAY);
  assert.equal(runsOutAt('week', five(5, 7 * 24 - 2), [], NOW), null);
});

test('a robot without a name sleeps too, until it is let go or quiet for 3 days', async (t) => {
  const DAY = 24 * 3600e3, { dir } = await setup({ 'board.json': JSON.stringify({ tasks: [{ id: 't1', num: 1, project: 'blog', title: 'T', status: 'todo', rank: 1 }] }) }, t);
  const files = { file: path.join(dir, 'crew.json'), board: path.join(dir, 'board.json') };
  const again = async () => { const c = new Crew(files); await c.load(); return c; };
  const robot = (n, link = 'claude://x') => ({ key: `local_${n}`, id: `s${n}`, title: 'T', project: 'blog', home: 'blog', link });
  const asleep = async (c, now, running = []) => (await c.asleep(running, now)).map((r) => r.key);
  let c = await again();
  assert.deepEqual(await asleep(c, NOW, [robot(1), robot(2), robot(3), robot(4), robot(5, null)]), []);
  await c.rename(robot(2), 'Memi'); await c.tasks(); await c.assign(1, 'local_3');
  c = await again(); // the server restarted meanwhile
  assert.deepEqual(await asleep(c, NOW + DAY, [robot(4)]), ['local_1', 'local_2', 'local_3'], 'a terminal session has no link to open it again');
  assert.deepEqual(await asleep(c, NOW + 3.5 * DAY), ['local_2', 'local_3', 'local_4'], 'a name or a to-do keeps it, and it counts from when it last ran');
  c.queues.set('local_3', newQueue()); await c.letGo('local_3'); await c.letGo('local_2');
  c = await again();
  assert.deepEqual([await asleep(c, NOW + 3.5 * DAY), (await c.tasks())[0].robot, c.queues.size], [['local_4'], null, 0], 'its to-do is free again');
});

test('a session is outdated once a plugin it loaded changes', async (t) => {
  const user = [{ scope: 'user', lastUpdated: new Date(5000).toISOString() }];
  const { dir } = await setup({
    'plugins/installed_plugins.json': JSON.stringify({ plugins: { 'mine@local': user, 'far@web': user, 'off@local': user, 'other@local': [{ ...user[0], scope: 'project' }] } }),
    'settings.json': JSON.stringify({ enabledPlugins: { 'off@local': false } }),
    'market/.claude-plugin/marketplace.json': JSON.stringify({ plugins: [{ name: 'mine', source: './mine' }] }),
    'market/mine/hooks/a.ts': 'x', 'market/mine/hooks/a.test.ts': 'x', 'market/mine/README.md': 'x', 'market/mine/server/s.mjs': 'x', 'market/mine/.claude-plugin/types/b/index.d.ts': 'x',
    'market/mine/.git/x/a.json': 'x', 'market/mine/node_modules/b/c.js': 'x', 'market/mine/main.js': 'x', 'market/mine/shared/b.mjs': 'x',
  }, t);
  await fs.writeFile(path.join(dir, 'plugins/known_marketplaces.json'), JSON.stringify({ local: { source: { source: 'directory', path: path.join(dir, 'market') } }, web: { source: { source: 'github' } } }));
  await fs.utimes(path.join(dir, 'market/mine/hooks/a.ts'), 8, 8); await fs.utimes(path.join(dir, 'market/mine/main.js'), 7, 7); await fs.utimes(path.join(dir, 'market/mine/shared/b.mjs'), 7, 7);
  const p = new Plugins(dir), lists = t.mock.method(fs, 'readdir');
  assert.deepEqual([...await p.changed(NOW)], [['mine', 8000], ['far', 5000]], 'tests, the README, its server and the engine\'s own types do not count');
  const listed = lists.mock.calls.map(({ arguments: [at, how] }) => [path.relative(path.join(dir, 'market/mine'), at), !!how?.recursive]); lists.mock.restore();
  assert.deepEqual(listed.filter(([at, all]) => /^(\.git|node_modules|server)/.test(at) || (at === '' && all)), [], 'big folders that no session loads are not even listed');
  await fs.utimes(path.join(dir, 'market/mine/main.js'), 9, 9); assert.equal((await new Plugins(dir).changed(NOW)).get('mine'), 9000, 'a file beside the folders counts');
  await fs.utimes(path.join(dir, 'market/mine/shared/b.mjs'), 10, 10); assert.equal((await new Plugins(dir).changed(NOW)).get('mine'), 10000, 'and one the mod shares with its server'); await fs.utimes(path.join(dir, 'market/mine/shared/b.mjs'), 7, 7);
  assert.deepEqual([await p.since(4000, NOW), await p.since(5000, NOW), await p.since(8000, NOW)], [['far', 'mine'], ['mine'], []]);
  const both = new Plugins(dir); assert.deepEqual((await Promise.all([both.since(4000, NOW), both.since(4000, NOW)]))[1], ['far', 'mine'], 'asked while it still looks');
  assert.deepEqual(await new Plugins(path.join(dir, 'nothing')).since(0), []);
  const a = new Alerts(), s = (reload) => [{ id: 'x', name: 'Memi', project: 'p', reload }];
  assert.deepEqual(a.watchReload(s(['mine']), 1000, 1e6), [], 'was so before we looked');
  assert.deepEqual(a.watchReload(s(['mine']), 990_000, 1e6), [], 'still being edited');
  assert.match(a.watchReload(s(['mine']), 990_000, 1_060_000)[0].text, /^mine changed\. Type \/reload-plugins in Memi$/);
  assert.deepEqual(a.watchReload(s(['mine']), 990_000, 1_070_000), [], 'said once');
});

test('a changed mod in ~/.claude/mods gives the notice, a changed skill or a folder that is not installed does not', async (t) => {
  const at = { scope: 'user', lastUpdated: new Date(5000).toISOString() };
  const { dir } = await setup({
    'plugins/installed_plugins.json': JSON.stringify({ plugins: { 'band@mine': [at] } }), 'mods/.claude-plugin/marketplace.json': JSON.stringify({ plugins: [{ name: 'band', source: './band' }] }),
    'mods/band/hooks/a.tsx': 'x', 'mods/band/skills/bake/SKILL.md': 'x', 'mods/band/skills/bake/more/list.json': '{}', 'mods/band/commands/go.md': 'x', 'mods/loose/hooks/a.tsx': 'x',
  }, t);
  await fs.writeFile(path.join(dir, 'plugins/known_marketplaces.json'), JSON.stringify({ mine: { source: { source: 'directory', path: path.join(dir, 'mods') } } }));
  const save = (f, s) => fs.utimes(path.join(dir, 'mods', f), s, s), since = (s) => new Plugins(dir).since(s * 1000, NOW);
  await save('band/hooks/a.tsx', 6); await save('band/commands/go.md', 6);
  assert.deepEqual(await since(6), [], 'Claude Code loads skills by itself, and a folder nobody installed not at all');
  await save('band/hooks/a.tsx', 8); assert.deepEqual([await since(7), await since(8)], [['band'], []]);
  await save('band/commands/go.md', 9); assert.deepEqual(await since(8), ['band'], 'a command is no skill');
});

test('a reload clears the notice, and a new session opens only in a real local folder', async (t) => {
  const { dir } = await setup({ 'plugins/installed_plugins.json': JSON.stringify({ plugins: { 'far@web': [{ scope: 'user', lastUpdated: new Date(NOW + 10).toISOString() }] } }), 'work/app/a.txt': 'x', 'work/.hidden/a.txt': 'x',
    'sessions/1.json': JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: 'C:\\projects\\x', startedAt: NOW, status: 'busy' }) }, t);
  const opened = [], work = path.join(dir, 'work').replaceAll('\\', '/');
  const { server } = createServer({ claudeDir: dir, projectsDir: work, play: () => {}, openInApp: (l) => opened.push(l), settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const post = (what, body, headers = { 'x-robots-mod': '1' }) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const report = async (loadedAt) => (await post('report', { session: 'app', waiting: [], limits: null, loadedAt })).json();
  const r = await report(null);
  assert.deepEqual([r.sessions[0].reload, r.folders], [['far'], [work, `${work}/app`]]);
  assert.deepEqual((await report(NOW + 20)).sessions[0].reload, []);
  assert.equal(r.sessions[0].context, null);
  assert.equal((await (await post('report', { session: 'app', waiting: [], context: 0 })).json()).sessions[0].context, 0);
  for (const bad of [{ loadedAt: 'x' }, { context: 101 }, { context: 'x' }, { context: -1 }]) assert.equal((await post('report', { session: 'app', waiting: [], ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await post('new', { folder: work }, {})).status, 403);
  for (const folder of [`${work}/nope`, `${work}/app/a.txt`, '\\\\server\\share', 'app', null]) assert.equal((await post('new', { folder })).status, 400, String(folder));
  assert.equal((await post('new', { folder: `${work}/app` })).status, 204);
  assert.equal((await post('new', { folder: '' })).status, 204);
  assert.deepEqual(opened, [`claude://code/new?folder=${encodeURIComponent(path.join(dir, 'work', 'app'))}`, 'claude://code/new']);
});
