// How the logs are read and what is counted in them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Logs, READING, describeTool, homeOf, hookLabel, projectOf, repoBeside, toolLabel } from '../lib/logs.mjs';
import { dayStart, stats } from '../lib/stats.mjs';
import { homeProject, parseBoard } from '../../hooks/board.ts';
import { fits } from '../lib/crew.mjs';
import { createHash } from 'node:crypto';
import { PAGE, createServer, fetch, NOW, DAY, iso, answer, use, command, setup } from './tools.mjs';

test('one answer logged on several lines, or in two files, counts once with its final size', async (t) => {
  const { logs } = await setup({
    'projects/p/a.jsonl': [answer('m1', NOW, { out: 5 }), answer('m1', NOW, { out: 80 }), answer('m2', NOW, { out: 20 })],
    'projects/p/b.jsonl': [answer('m1', NOW, { out: 80 })],
  }, t);
  const s = stats(logs, { days: 7, now: NOW });
  assert.equal(s.totals.today.output, 100);
  assert.equal(s.totals.today.answers, 2);
  assert.equal(s.totals.today.all, 100 + 2 * 1011);
});

test('days follow the local calendar and empty days stay in the chart', async (t) => {
  const midnight = dayStart(NOW);
  const { logs } = await setup({ 'projects/p/a.jsonl': [answer('a', midnight, { out: 1 }), answer('b', midnight - 1, { out: 2 }), answer('c', NOW - 6 * DAY, { out: 4 }), answer('d', NOW - 7 * DAY, { out: 8 })] }, t);
  const s = stats(logs, { days: 7, now: NOW });
  assert.equal(s.totals.today.output, 1);
  assert.equal(s.totals.yesterday.output, 2);
  assert.equal(s.totals.week.output, 7);
  assert.equal(s.totals.weekBefore.output, 8);
  assert.equal(s.daily.length, 7);
  assert.deepEqual(s.daily.map((d) => d.output), [4, 0, 0, 0, 0, 2, 1]);
  assert.deepEqual(s.weekly.map((w) => [w.date, w.output]), [['2026-12-21', 6], ['2026-12-28', 1]]);
  assert.equal(stats(logs, { days: 0, now: NOW }).totals.range.output, 15);
});

test('a clock change neither loses nor repeats a day', () => {
  const at = new Date(2026, 9, 27, 12).getTime();
  const days = Array.from({ length: 5 }, (_, i) => new Date(dayStart(at, i)).getDate());
  assert.deepEqual(days, [27, 26, 25, 24, 23]);
});

test('models, projects, skills, commands, hooks and tools are ranked', async (t) => {
  const { logs } = await setup({
    'projects/p/a.jsonl': [
      answer('m1', NOW, { out: 10, content: [use('t1', 'Bash'), use('t2', 'Skill', { skill: 'deliver' }), use('t3', 'mcp__ccd_turn__update_plan')] }),
      answer('m2', NOW, { out: 90, model: 'claude-opus-5-5', cwd: 'C:\\projects\\blog\\src', content: [use('t4', 'Bash')] }),
      command('compact', NOW, 'c1'), command('compact', NOW, 'c1'), command('compact', NOW, 'c2'),
      JSON.stringify({ type: 'user', uuid: 'x', timestamp: iso(NOW), message: { content: 'what does <command-name>/fake</command-name> mean?' } }),
      JSON.stringify({ type: 'attachment', uuid: 'h1', timestamp: iso(NOW), attachment: { type: 'hook_success', command: 'node C:/x/guard.mjs' } }),
      JSON.stringify({ type: 'system', subtype: 'stop_hook_summary', uuid: 'h2', timestamp: iso(NOW), hookInfos: [{ command: 'bash "C:/x/guard.mjs"' }, { command: 'callback' }] }),
    ],
    'projects/p/a/subagents/agent-1.jsonl': [answer('s1', NOW, { out: 7 })],
  }, t);
  const s = stats(logs, { days: 7, now: NOW });
  assert.deepEqual(s.models.map((m) => m.name), ['claude-opus-5-5', 'claude-opus-5-6']);
  assert.deepEqual(s.projects.map((p) => p.name), ['blog', 'bakery']);
  assert.deepEqual(s.top.commands, [{ name: '/compact', count: 2 }]);
  assert.deepEqual(s.top.skills, [{ name: 'deliver', count: 1 }]);
  assert.deepEqual(s.top.hooks[0], { name: 'guard.mjs', count: 2 });
  assert.deepEqual(s.top.tools, [{ name: 'Bash', count: 2 }, { name: 'Skill', count: 1 }]);
  assert.equal(s.totals.helpers.output, 7);
});

test('only what was added is read, half-written and broken lines do no harm', async (t) => {
  const { dir, logs } = await setup({ 'projects/p/a.jsonl': ['not json "type":"assistant"', answer('m1', NOW)] }, t);
  const file = path.join(dir, 'projects/p/a.jsonl'), next = answer('m2', NOW, { out: 50 });
  await fs.appendFile(file, next.slice(0, 40));
  await logs.scan();
  assert.equal(stats(logs, { now: NOW }).totals.today.output, 100);
  await fs.appendFile(file, next.slice(40) + '\n');
  await logs.scan();
  assert.equal(stats(logs, { now: NOW }).totals.today.output, 150);
});

test('after a start the logs of running sessions come first, helpers too, then the newest, a slice at a time', async (t) => {
  const { dir } = await setup({ 'projects/p/run.jsonl': [answer('m1', NOW, { out: 1 })], 'projects/p/run/subagents/h.jsonl': [answer('m2', NOW, { out: 2 })], 'projects/p/new.jsonl': [answer('m3', NOW, { out: 4 })], 'projects/p/old.jsonl': [answer('m4', NOW, { out: 8 })] }, t);
  for (const [f, at] of [['run.jsonl', 1], ['run/subagents/h.jsonl', 1], ['new.jsonl', 9], ['old.jsonl', 5]]) await fs.utimes(path.join(dir, 'projects/p', f), at, at);
  const logs = new Logs({ root: path.join(dir, 'projects'), projectsDir: 'C:/projects', sliceMs: -1 }), seen = [];
  for (let i = 0; i < 4; i++) { await logs.scan(Date.now(), ['run']); seen.push([stats(logs, { now: NOW }).totals.today.output, logs.ready]); }
  assert.deepEqual(seen, [[3, false], [7, false], [15, true], [15, true]]);
});

test('known logs are read every round, new ones are looked for every 10 seconds, and a removed one stops nothing', async (t) => {
  const { dir, logs } = await setup({ 'projects/p/a.jsonl': [answer('m1', NOW)], 'projects/p/gone.jsonl': [answer('m2', NOW)] }, t);
  const today = () => stats(logs, { now: NOW }).totals.today.output, at = Date.now();
  await fs.writeFile(path.join(dir, 'projects/p/new.jsonl'), answer('m3', NOW) + '\n');
  await fs.rm(path.join(dir, 'projects/p/gone.jsonl'));
  await fs.appendFile(path.join(dir, 'projects/p/a.jsonl'), answer('m4', NOW, { out: 7 }) + '\n');
  await logs.scan(at + 2000);
  assert.equal(today(), 207, 'the known one is up to date, the folders are not listed again');
  await logs.scan(at + 11_000);
  assert.equal(today(), 307, 'the new one is found');
});

test('a quiet log is looked at every few minutes, and everything that runs, is new or was just written at once', async (t) => {
  const { dir, logs } = await setup({ 'projects/p/run.jsonl': [answer('m1', NOW, { out: 1 })], 'projects/p/quiet.jsonl': [answer('m2', NOW, { out: 2 })], 'projects/p/ended.jsonl': [answer('m3', NOW, { out: 4 })] }, t);
  const today = () => stats(logs, { now: NOW }).totals.today.output, at = Date.now(), file = (name) => path.join(dir, 'projects', name);
  const write = async (name, id, out) => { await fs.mkdir(path.dirname(file(name)), { recursive: true }); await fs.appendFile(file(name), answer(id, NOW, { out }) + '\n'); };
  await fs.utimes(file('p/quiet.jsonl'), 1, 1);
  await logs.scan(at + 11_000, ['run']); assert.equal(today(), 7); // the first look at all of them
  const looks = t.mock.method(fs, 'stat'), lists = t.mock.method(fs, 'readdir');
  await write('p/run.jsonl', 'm4', 8); await write('p/ended.jsonl', 'm5', 16); await write('p/quiet.jsonl', 'm6', 32);
  await write('p/new.jsonl', 'm7', 64); await write('other/first.jsonl', 'm8', 128); await write('p/run/subagents/deep/agent-1.jsonl', 'm9', 256); await write('p/run/tool-results/x.jsonl', 'm10', 512);
  await logs.scan(at + 13_000, ['run']);
  assert.equal(today(), 7 + 8 + 16, 'what runs or was just written, the others not'); assert.equal(lists.mock.callCount(), 0);
  await logs.scan(at + 21_000, ['run']);
  assert.equal(today(), 31 + 64 + 128 + 256, 'a new session, a new project and a new helper, after 10 seconds as before');
  assert.deepEqual(lists.mock.calls.filter((c) => c.arguments[1]?.recursive).map((c) => path.relative(dir, c.arguments[0])), [path.join('projects', 'p', 'run', 'subagents')], 'only a running session is searched deeper');
  assert.equal(looks.mock.calls.some((c) => path.basename(c.arguments[0]) === 'quiet.jsonl'), false);
  await logs.scan(at + 11_000 + 5 * 60_000, ['run']);
  assert.equal(today(), 479 + 32 + 512, 'in the end everything counts');
});

test('a log or a folder of logs this account may not read is skipped, the rest is read, and it counts once it may', async (t) => {
  const line = (id) => answer(id, NOW) + '\n';
  const { dir } = await setup({ 'projects/a/good.jsonl': line('m1'), 'projects/a/shut.jsonl': line('m2'), 'projects/b/shut/x.jsonl': line('m3'), 'projects/b/y.jsonl': line('m4'), 'projects/c/z.jsonl': line('m5') }, t);
  const logs = new Logs({ root: path.join(dir, 'projects'), projectsDir: 'C:/projects' });
  const shut = ['projects/a/shut.jsonl', 'projects/b/shut'].map((f) => path.join(dir, f)), isWindows = process.platform === 'win32';
  const open = async () => { for (const f of shut) isWindows ? execFileSync('icacls', [f, '/remove:d', '*S-1-1-0']) : await fs.chmod(f, 0o700); };
  for (const f of shut) isWindows ? execFileSync('icacls', [f, '/deny', '*S-1-1-0:(RD)']) : await fs.chmod(f, 0); // everyone
  try {
    await assert.rejects(fs.readFile(shut[0]), /EPERM|EACCES/); await assert.rejects(fs.readdir(shut[1]), /EPERM|EACCES/);
    await logs.scan(NOW);
    assert.deepEqual([[...logs.messages.keys()].sort(), logs.ready], [['m1', 'm4', 'm5'], true]);
  } finally { await open(); }
  await logs.scan(NOW + 10_000);
  assert.deepEqual([...logs.messages.keys()].sort(), ['m1', 'm2', 'm3', 'm4', 'm5']);
});

test('the next start reads only the logs that changed, and counts the same', async (t) => {
  const secret = 'hunter2', line = (id, out, more) => answer(id, NOW, { out, ...more }) + '\n', task = (id) => use(id, 'mcp__robots__task_update', { id: '7', status: 'doing' });
  const plan = use('p1', 'mcp__ccd_turn__update_plan', { items: [{ content: `Plan ${secret}`, status: 'in_progress' }] });
  const { dir } = await setup({
    'projects/p/same.jsonl': line('m1', 1, { content: [use('t1', 'Bash', { command: secret, description: `Say ${secret}` }), use('t2', 'Skill', { skill: 'deliver' }), task('t3')] }) + command('compact', NOW, 'c1') + '\n'
      + JSON.stringify({ type: 'user', uuid: 'x', timestamp: iso(NOW), message: { content: `text ${secret}` } }) + '\n' + JSON.stringify({ type: 'attachment', uuid: 'h1', timestamp: iso(NOW), attachment: { type: 'hook_success', command: `KEY=${secret} node guard.mjs ${secret}` } }) + '\n',
    'projects/p/copy.jsonl': line('m1', 1) + line('m2', 2), 'projects/p/grows.jsonl': line('m3', 4), 'projects/p/gone.jsonl': line('m4', 8) + line('m1', 1),
    'projects/p/run.jsonl': line('m5', 16, { content: [plan, use('t4', 'Read', { file_path: `C:/${secret}.txt` })] }),
  }, t);
  const at = (name) => path.join(dir, 'projects/p', name), memory = path.join(dir, 'robots/read-logs.jsonl'), errors = t.mock.method(console, 'error', () => {});
  const start = async (more = {}, first = null) => { const logs = new Logs({ root: path.join(dir, 'projects'), projectsDir: 'C:/projects', memory, version: '1', rememberBytes: 1, ...more }); await logs.scan(NOW, first); return logs; };
  const sums = (logs) => { const { ready, totals, models, projects, top, daily } = stats(logs, { now: NOW }); return { ready, totals, models, projects, top, daily, picked: [...logs.picked].map(([n, p]) => [n, p.t, p.session]) }; };
  const out = (logs) => stats(logs, { now: NOW }).totals.today.output;

  await start({ rememberBytes: 1e6 }); await assert.rejects(fs.stat(memory), { code: 'ENOENT' }, 'so little is not worth it');
  const before = sums(await start());
  assert.deepEqual([before.totals.today.output, before.picked], [31, [[7, NOW, 'same']]]);
  const kept = await fs.readFile(memory, 'utf8');
  assert.doesNotMatch(kept, new RegExp(secret), 'no command, message, plan or file name');
  const { size, mtime, atime } = await fs.stat(at('same.jsonl')); // the same from outside: who reads it finds nothing
  const real = await fs.readFile(at('same.jsonl'));
  await fs.writeFile(at('same.jsonl'), 'x'.repeat(size)); await fs.utimes(at('same.jsonl'), atime, mtime);
  const { mtimeMs } = await fs.stat(at('same.jsonl'));
  await fs.writeFile(memory, kept.split('\n').map((l) => { if (!l.includes('same.jsonl')) return l; return JSON.stringify({ ...JSON.parse(l), mtime: mtimeMs }); }).join('\n')); // utimes keeps no fractions of a millisecond
  assert.deepEqual(sums(await start()), before, 'taken over unread');

  await fs.appendFile(at('grows.jsonl'), line('m6', 32)); await fs.rm(at('gone.jsonl')); await fs.writeFile(at('new.jsonl'), line('m7', 64));
  const next = await start({}, ['run']);
  assert.equal(out(next), 1 + 2 + 4 + 16 + 32 + 64, 'what the removed log alone held is gone');
  const of = (logs, name) => logs.files.get(at(name)).live;
  assert.deepEqual([of(next, 'run.jsonl').steps.now?.name, of(next, 'run.jsonl').pending.size], [`Plan ${secret}`, 2], 'a running session is read in full');
  const later = await start(); assert.equal(of(later, 'run.jsonl').pending.size, 0);
  await later.scan(NOW + 1, ['run']); assert.deepEqual([of(later, 'run.jsonl').pending.size, out(later)], [2, 119], 'also when it runs only later');

  await fs.writeFile(at('same.jsonl'), real); await start();
  await fs.writeFile(memory, (await fs.readFile(memory, 'utf8')).replace(/(\["m2",[^\]]*?,false,1,)2,/, '$11002,')); // to see who believes it
  const read = { rememberBytes: 1e6 }; // and keeps nothing
  assert.deepEqual([out(await start(read)), out(await start({ ...read, version: '2' })), out(await start({ ...read, projectsDir: 'C:/work' }))], [1119, 119, 119], 'only the same version with the same projects folder');
  await fs.writeFile(at('copy.jsonl'), line('m8', 128)); assert.equal(out(await start(read)), 119 - 2 + 128, 'written anew: what it held before is gone');
  await fs.writeFile(at('copy.jsonl'), line('m1', 1) + line('m2', 2));
  assert.equal(errors.mock.callCount(), 0);
  for (const odd of ['', '{"version":"1"', 'null', '{"version":"1","projectsDir":"C:/projects"}\n{"name":"x"}', '{"version":"1","projectsDir":"C:/projects"}\n{"messages":[1],"events":[],"picks":[]}']) { await fs.writeFile(memory, odd); assert.equal(out(await start({ rememberBytes: 1e6 })), 119, odd); }
  assert.equal(errors.mock.callCount(), 5, 'it says so');
  await fs.rm(memory); await fs.mkdir(memory); assert.equal(out(await start()), 119, 'where nothing can be kept it works too');
});

test('an update of the plugin keeps what was read', async (t) => {
  const { dir } = await setup({ 'projects/p/a.jsonl': [answer('m1', Date.now(), { out: 5 })] }, t), memory = path.join(dir, 'robots/read-logs.jsonl');
  await new Logs({ root: path.join(dir, 'projects'), projectsDir: 'C:/projects', memory, rememberBytes: 1 }).scan();
  const kept = await fs.readFile(memory, 'utf8'), told = kept.replace(/(\["m1",[^\]]*?,false,1,)5,/, '$11005,'); // to see who believes it
  assert.notEqual(told, kept);
  const today = async (version) => {
    const { server } = createServer({ claudeDir: dir, projectsDir: 'C:/projects', play: () => {}, settingsFile: path.join(dir, 's.json'), crewFile: path.join(dir, 'crew.json'), version });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      for (let i = 0; i < 100; i++) { const d = await (await fetch(`http://127.0.0.1:${server.address().port}/api/stats?days=7`, { headers: PAGE })).json(); if (d.ready) return d.totals.today.output; await new Promise((r) => setTimeout(r, 50)); }
    } finally { await new Promise((r) => server.close(r)); }
  };
  await fs.writeFile(memory, told);
  assert.deepEqual([await today('0.5.15'), await today('9.0.0')], [1005, 1005]);
  await fs.writeFile(memory, told.replace(`"version":${READING}`, '"version":"0.5.14"')); // as it was before the file had a number of its own
  assert.equal(await today('0.5.15'), 5);
});

// A reading that changed and kept its number would show old numbers for good, so this looks at the code and not at samples of logs.
test('whoever changes how logs are read thinks of the number of the remembered file', async () => {
  const code = (await fs.readFile(new URL('../lib/logs.mjs', import.meta.url), 'utf8')).replace(/^\s*(?:\/\*\*|\*|\/\/).*$|\s\/\/ .*$/gm, '').replace(/\s+/g, ' '); // without comments
  assert.deepEqual([READING, createHash('sha256').update(code).digest('hex').slice(0, 12)], [1, 'bffe90653f37'],
    'server/lib/logs.mjs changed. Would the same log now give other messages, events or picks, or does the remembered file look different? Then raise READING there. Then put both values here.');
});

test('no logs at all gives an empty page, not an error', async (t) => {
  const { logs } = await setup({}, t);
  const s = stats(logs, { days: 0, now: NOW });
  assert.equal(s.ready, true);
  assert.equal(s.totals.range.output, 0);
  assert.equal(s.daily.length, 1);
});

test('labels are short and never show a command', () => {
  assert.equal(describeTool('Bash', { command: 'curl -H "token: abc"' }), 'Running a command');
  assert.equal(describeTool('Edit', { file_path: 'C:\\a\\b.ts' }), 'Editing b.ts');
  assert.equal(toolLabel('mcp__0ea9df73-0d8e-4c9a__create'), 'create');
  assert.equal(toolLabel('mcp__robots__board'), 'board (robots)');
  for (const [command, label] of [
    ['sh "${CLAUDE_PLUGIN_ROOT}/scripts/nsit-hook" Stop', 'nsit-hook'], ['sh ${CLAUDE_PLUGIN_ROOT}/scripts/nsit-hook Stop', 'nsit-hook'],
    ['"$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh --fast', 'check.sh'], ['node "C:\\my tools\\guard.mjs"', 'guard.mjs'], ['cd /work && python3 -u lint.py; true', 'lint.py'],
    ['powershell -ExecutionPolicy Bypass -File C:\\x\\say.ps1', 'say.ps1'], ['"C:\\Program Files\\nodejs\\node.exe" run', 'node'], ['npx prettier --check .', 'npx'], ['callback', 'built-in or plugin callback'], ['', null], [undefined, null],
  ]) assert.equal(hookLabel(command), label, command);
  for (const command of ['curl -H "Authorization: Bearer TOK3N" https://x.example', 'curl "https://x.example/hook/TOK3N"', 'curl https://x.example/TOK3N.js', 'API_KEY=TOK3N notify', 'API_KEY="a/TOK3N.js" notify', 'TOKEN=TOK3N', '$env:KEY="TOK3N"; notify',
    'bash -c "curl https://x.example/TOK3N"', "sh -c 'echo a/TOK3N | send'", 'notify --key TOK3N', 'notify --key=a/TOK3N.js', '(echo TOK3N)', 'node -e "send(\'TOK3N\')"', 'echo "TOK3N', 'TOK3N'.repeat(20)]) assert.doesNotMatch(hookLabel(command), /TOK3N/, command);
  assert.equal(hookLabel('API_KEY=TOK3N notify'), 'notify');
  assert.equal(hookLabel('(echo TOK3N)'), 'a command');
  assert.equal(projectOf('C:\\projects', 'C:/projects'), 'general');
  assert.equal(projectOf('C:\\projects-old\\x', 'C:/projects'), 'x');
  assert.equal(projectOf(undefined, 'C:/projects'), 'unknown');
});

test('a session is at home only in a project folder itself, not in one of the same name', () => {
  const home = (cwd) => homeOf(cwd, 'C:/projects', 'C:/Users/me/.claude/mods');
  assert.deepEqual(['C:\\projects\\web-shop', 'c:/Projects/web-shop/', 'C:\\projects\\web-shop\\.claude\\worktrees\\fix-1', 'C:\\Users\\me\\.claude\\mods', 'C:\\Users\\me\\.claude\\mods\\robots'].map(home), ['web-shop', 'web-shop', 'web-shop', 'mods', 'mods']);
  assert.deepEqual(['D:\\old\\web-shop', 'C:\\projects-old\\web-shop', 'C:\\projects', 'C:\\projects\\', 'D:\\x\\.claude\\mods', 'D:\\old\\general', 'C:\\Temp\\web-shop', '', undefined].map(home), Array(9).fill(null));
});

test('a folder gives the same project on the board and in the server, whatever its name', () => {
  const yes = ['web-shop', 'Web-Shop', 'My App', 'my.app', '_old', 'app (1)', "Baker's + Co", 'Bäckerei', 'Çka ka të re', '2026', '面包店', 'x'.repeat(100)];
  const no = ['.hidden', 'a\nb', 'a\u202eb', 'a\u200bb', 'x'.repeat(101)]; // it goes into prompts: one short line
  for (const name of [...yes, ...no]) {
    const cwd = `C:\\projects\\${name}\\src`, home = homeOf(cwd, 'C:/projects'), want = yes.includes(name) ? name.toLowerCase() : undefined;
    assert.deepEqual([homeProject(cwd, 'C:/projects'), home?.toLowerCase()], [want, want], name);
    const [task] = parseBoard(JSON.stringify([{ id: 'a', title: 'A', num: 1, project: name }])); // and the board keeps it
    assert.deepEqual([task.project, fits(task, { home })], [want ?? 'general', !!want], name);
  }
});

test('a git worktree beside its repo counts as that repo, a folder that only looks like one does not', async (t) => {
  const { dir } = await setup({ 'projects-dir/plain/a.txt': 'x', 'projects-dir/liar/.git': 'gitdir: ../web-shop/.git/worktrees/nope\n', 'projects-dir/module/.git': 'gitdir: ../web-shop/.git/modules/module\n', 'projects-dir/broken/.git': 'nonsense' }, t);
  const work = path.join(dir, 'projects-dir'), repo = path.join(work, 'Web-Shop'), git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=me', '-c', 'user.email=me', ...args], { stdio: 'pipe' });
  await fs.mkdir(repo); git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x');
  git('worktree', 'add', '-q', path.join(work, 'web-shop-wt')); git('worktree', 'add', '-q', path.join(dir, 'elsewhere'));
  await fs.mkdir(path.join(work, 'web-shop-wt', 'src')); await fs.cp(path.join(work, 'web-shop-wt'), path.join(work, 'copy'), { recursive: true });
  const of = (...at) => repoBeside(path.join(...at), work.replaceAll('\\', '/'));
  assert.deepEqual([await of(work, 'web-shop-wt'), await of(work, 'web-shop-wt', 'src'), await of(work, 'WEB-SHOP-WT')], ['Web-Shop', 'Web-Shop', 'Web-Shop']);
  for (const at of ['Web-Shop', 'plain', 'liar', 'module', 'broken', 'copy', 'gone', '.']) assert.equal(await of(work, at), null, at);
  assert.deepEqual([await of(dir, 'elsewhere'), await repoBeside(undefined, work)], [null, null]);
  const link = path.join(dir, 'link'); await fs.symlink(work, link, 'junction');
  assert.deepEqual([await repoBeside(path.join(link, 'web-shop-wt'), link), await repoBeside(path.join(link, 'copy'), link)], ['Web-Shop', null], 'the projects folder reached another way than git wrote it');
  const file = path.join(work, 'web-shop-wt', '.git'), its = /gitdir: (.+)/.exec(await fs.readFile(file, 'utf8'))[1].trim(); // newer versions of git can write both ends relative
  await fs.rm(file); // git hides it, and Windows doesn't overwrite a hidden file
  await fs.writeFile(file, `gitdir: ${path.relative(path.dirname(file), its)}\n`); await fs.writeFile(path.join(its, 'gitdir'), `${path.relative(its, file)}\n`);
  assert.equal(await of(work, 'web-shop-wt'), 'Web-Shop');

  await fs.mkdir(path.join(dir, 'sessions')); await fs.mkdir(path.join(dir, 'robots'));
  await fs.writeFile(path.join(dir, 'sessions/1.json'), JSON.stringify({ pid: process.pid, sessionId: 'app', cwd: path.dirname(file), startedAt: 1, status: 'idle', hostSessionId: 'local_1' }));
  await fs.writeFile(path.join(dir, 'robots/board.json'), JSON.stringify({ tasks: [{ id: 't1', num: 1, project: 'web-shop', title: 'T1', status: 'todo', rank: 1 }] }));
  const { server } = createServer({ claudeDir: dir, projectsDir: work, play: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close());
  const post = (what, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${what}`, { method: 'POST', headers: { 'x-robots-mod': '1' }, body: JSON.stringify(body) });
  const [s] = (await (await post('report', { session: 'app', waiting: [] })).json()).sessions; assert.deepEqual([s.project, s.home], ['Web-Shop', 'Web-Shop']);
  assert.equal((await post('assign', { task: 1, robot: 'local_1' })).status, 204, "it takes the repo's tasks");
});
