// The pull request and branch on a robot.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { liveSessions } from '../lib/live.mjs';
import { Prs, branchOf, prLink, verdict } from '../lib/prs.mjs';
import { NOW, iso, answer, setup } from './tools.mjs';

const run = (name, conclusion, startedAt = '1') => ({ name, workflowName: 'CI', conclusion, startedAt });
const open_ = (more) => ({ state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', headRefName: 'feat/x', statusCheckRollup: [run('a', 'SUCCESS'), run('b', 'SKIPPED')], ...more });

test('a pull request says what it waits for, most pressing first', () => {
  const of = (more) => { const v = verdict(open_(more)); return `${v.tone}: ${v.text}`; };
  assert.equal(of({}), 'good: ready to merge, CI green');
  assert.equal(of({ statusCheckRollup: [] }), 'warning: ready to merge, no CI');
  assert.equal(of({ statusCheckRollup: [run('a', ''), run('b', 'SUCCESS'), run('c', '')] }), 'busy: CI running, 1 of 3 done');
  assert.equal(of({ statusCheckRollup: [run('a', ''), run('b', 'FAILURE'), run('c', 'TIMED_OUT')] }), 'critical: CI failed: b and 1 more');
  assert.equal(of({ statusCheckRollup: [run('a', 'FAILURE', '1'), run('a', 'SUCCESS', '2')] }), 'good: ready to merge, CI green', 'the re-run counts');
  assert.equal(of({ statusCheckRollup: [run('a', 'SUCCESS', '2'), run('a', 'FAILURE', '1')] }), 'good: ready to merge, CI green');
  assert.equal(of({ statusCheckRollup: [{ context: 'old', state: 'PENDING' }, { context: 'ok', state: 'SUCCESS' }] }), 'busy: CI running, 1 of 2 done');
  assert.equal(of({ statusCheckRollup: [{ context: 'old', state: 'ERROR' }] }), 'critical: CI failed: old');
  assert.equal(of({ mergeable: 'CONFLICTING' }), 'critical: has a merge conflict');
  assert.equal(of({ mergeable: 'UNKNOWN' }), 'busy: CI green, GitHub still checks for conflicts');
  assert.equal(of({ mergeStateStatus: 'UNKNOWN' }), 'busy: CI green, GitHub still checks for conflicts');
  assert.equal(of({ mergeStateStatus: 'BLOCKED' }), 'warning: blocked by a rule on GitHub, CI green');
  assert.equal(of({ mergeStateStatus: 'BLOCKED', statusCheckRollup: [] }), 'warning: blocked by a rule on GitHub, no CI');
  assert.equal(of({ mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }), 'warning: needs a review, CI green', 'the reason, where it is known');
  assert.equal(of({ mergeStateStatus: 'BLOCKED', statusCheckRollup: [run('a', '')] }), 'busy: CI running, 0 of 1 done');
  assert.equal(of({ mergeStateStatus: 'BEHIND' }), 'warning: needs an update from its base branch, CI green');
  for (const mergeStateStatus of ['CLEAN', 'HAS_HOOKS', 'UNSTABLE']) assert.equal(of({ mergeStateStatus }), 'good: ready to merge, CI green', mergeStateStatus);
  assert.equal(of({ isDraft: true }), 'quiet: draft, CI green');
  assert.equal(of({ reviewDecision: 'CHANGES_REQUESTED' }), 'warning: changes requested, CI green');
  assert.equal(of({ reviewDecision: 'REVIEW_REQUIRED' }), 'warning: needs a review, CI green');
  assert.equal(of({ state: 'MERGED', statusCheckRollup: [run('a', 'FAILURE')] }), 'good: merged');
});

test('a PR is read when due, kept while GitHub is silent, and forgotten an hour after the merge', async () => {
  const link = { repo: 'o/r', number: 7 }; let now = NOW, answer = open_({ statusCheckRollup: [run('a', '')] }), calls = 0;
  const prs = new Prs(async () => { calls++; if (answer instanceof Error) throw answer; return answer; });
  const get = async (sec) => { now += sec * 1000; prs.get(link, now); await prs.settled(); return prs.get(link, now)?.text ?? null; };
  assert.equal(prs.get(null, now), null);
  assert.equal(prs.get(link, now), null, 'not known yet'); prs.get(link, now); await prs.settled();
  assert.equal(calls, 1, 'one question at a time');
  answer = open_();
  assert.equal(await get(10), 'CI running, 0 of 1 done'); assert.equal(calls, 1);
  assert.equal(await get(21), 'ready to merge, CI green'); assert.equal(calls, 2);
  assert.equal(await get(100), 'ready to merge, CI green'); assert.equal(calls, 2);
  const log = console.error; console.error = () => {}; answer = new Error('offline');
  assert.equal(await get(21), 'state unknown, GitHub did not answer'); console.error = log;
  answer = open_({ state: 'MERGED', mergedAt: iso(now) });
  assert.equal(await get(121), 'merged');
  assert.equal(await get(3700), null);
});

test('only GitHub links from the log are followed', () => {
  const link = (more) => prLink({ prRepository: 'o/r', prNumber: 1, prUrl: 'https://github.com/o/r/pull/1', ...more });
  assert.deepEqual(link({}), { repo: 'o/r', number: 1 });
  for (const bad of [{ prRepository: '--web' }, { prRepository: 'o/r/x' }, { prNumber: '1' }, { prNumber: -1 }, { prUrl: 'https://evil.example/' }, { prRepository: undefined }]) assert.equal(link(bad), null, JSON.stringify(bad));
});

test('the branch comes from the repo or worktree around the folder, without main', async (t) => {
  const { dir } = await setup({ 'r/.git/HEAD': 'ref: refs/heads/feat/a\n', 'r/sub/x': '', 'r/.git/worktrees/w/HEAD': 'ref: refs/heads/fix/b\n', 'w/.git': 'gitdir: ../r/.git/worktrees/w\n', 'm/.git/HEAD': 'ref: refs/heads/main\n', 'd/.git/HEAD': 'a1b2c3\n' }, t);
  const of = (p) => branchOf(path.join(dir, p));
  assert.deepEqual([await of('r'), await of('r/sub'), await of('w'), await of('m'), await of('d'), await of('none')], ['feat/a', 'feat/a', 'fix/b', null, null, null]);
});

test('a session shows the PR its log names last', async (t) => {
  const line = (n) => JSON.stringify({ type: 'pr-link', sessionId: 's', prNumber: n, prUrl: `https://github.com/o/r/pull/${n}`, prRepository: 'o/r', timestamp: iso(NOW) });
  const { dir, logs } = await setup({ 'projects/p/s.jsonl': [answer('m', NOW), line(1), line(2)], 'sessions/1.json': JSON.stringify({ pid: 1, sessionId: 's', cwd: 'C:\\nowhere', status: 'busy' }) }, t);
  const prs = new Prs(async () => open_()), get = () => liveSessions({ sessionsDir: path.join(dir, 'sessions'), projectsDir: 'C:/projects', logs, prs, now: NOW, isAlive: () => true });
  await get(); await prs.settled();
  const [s] = await get();
  assert.deepEqual([s.pr.number, s.pr.url, s.pr.text, s.branch], [2, 'https://github.com/o/r/pull/2', 'ready to merge, CI green', 'feat/x']);
});
