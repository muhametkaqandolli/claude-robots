import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findPersonal } from './personal.mjs';

// Put together here, so that this file passes the check itself.
const home = ['C:', 'Users', 'jane'], at = '@';

test('home folders, emails and private words are found, and never repeated', () => {
  const text = ['fine', home.join('\\'), home.join('\\\\'), home.join('/') + '/x', ['', 'home', 'jane', 'x'].join('/'), `write to jane${at}mail.test`, 'made for ACMÉ Ltd'].join('\n');
  const found = findPersonal(text, ['Acme']);
  assert.deepEqual(found.map((f) => f.line), [2, 3, 4, 5, 6, 7]);
  assert.ok(!JSON.stringify(found).match(/jane|acm/i));
});

test('made-up folders, noreply addresses and links pass', () => {
  assert.deepEqual(findPersonal(`C:/Users/me/.claude C:\\Users\\me ~/projects 1+x${at}users.noreply.github.com a${at}example.com http://127.0.0.1:4600/home`, ['acme', '']), []);
});

/** A repository of its own with this one's hooks and check, a private word, and nothing of your own Git settings. */
async function repo(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-')), root = path.join(dir, 'repo'), here = fileURLToPath(new URL('..', import.meta.url));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  await fs.mkdir(path.join(root, 'tools'), { recursive: true });
  await fs.cp(path.join(here, '.githooks'), path.join(root, '.githooks'), { recursive: true });
  await fs.copyFile(path.join(here, 'tools/personal.mjs'), path.join(root, 'tools/personal.mjs'));
  await fs.mkdir(path.join(dir, 'claude/robots'), { recursive: true });
  const list = path.join(dir, 'claude/robots/private-words.txt');
  await fs.writeFile(list, '# clients\r\nZorblax\r\n');
  await fs.writeFile(path.join(dir, 'gitconfig'), '');
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_DIR: undefined, GIT_INDEX_FILE: undefined, GIT_WORK_TREE: undefined, GIT_EDITOR: undefined };
  const run = (program, args, { cwd = root, ...more } = {}) => { const r = spawnSync(program, args, { cwd, env: { ...env, ...more }, encoding: 'utf8' }); return { code: r.status, said: r.stdout + r.stderr }; };
  const git = (...args) => { const r = run('git', args); assert.equal(r.code, 0, r.said); return r.said.trim(); };
  git('init', '-q');
  for (const [k, v] of Object.entries({ 'core.hooksPath': '.githooks', 'core.autocrlf': 'false', 'user.name': 'baker', 'user.email': `1+baker${at}users.noreply.github.com` })) git('config', k, v);
  const write = (name, text) => fs.writeFile(path.join(root, name), text);
  const commits = () => Number(run('git', ['rev-list', '--count', '--all']).said.trim());
  /** Whether a commit of what is staged goes through, and what was said. */
  const commit = (args = ['-m', 'Add a file'], more) => { const before = commits(), { code, said } = run('git', ['commit', ...args], more); assert.equal(commits() - before, code === 0 ? 1 : 0, said); return { passes: code === 0, said }; };
  return { dir, root, list, run, git, write, commit };
}

test('a commit with a personal detail is refused, in a file, its name, the message and the author', async (t) => {
  const { git, write, commit, run } = await repo(t);
  const refused = (r, where) => { assert.equal(r.passes, false, `${where} went through`); assert.ok(r.said.includes(where), r.said); assert.ok(!/zorblax ltd/i.test(r.said), 'the detail is not repeated'); };
  await write('a.txt', 'bread\n'); git('add', 'a.txt');
  assert.equal(commit().passes, true, 'a clean one');

  await write('a.txt', 'bread\nfor ZORBLAX Ltd\n'); git('add', 'a.txt');
  refused(commit(), 'a.txt:2: private word 1');
  await write('a.txt', 'bread\n'); // clean on disk, but not what is staged
  refused(commit(), 'a.txt:2: private word 1');
  await write('a.txt', 'bread\nrolls\n'); git('add', 'a.txt'); await write('a.txt', 'for Zorblax Ltd\n');
  assert.equal(commit().passes, true, 'only what is staged counts');
  git('checkout', '-q', 'a.txt');

  await write('zorblax.txt', 'bread\n'); git('add', 'zorblax.txt');
  refused(commit(), 'name of zorblax.txt:1: private word 1');
  git('rm', '-q', '-f', 'zorblax.txt');

  await write('a.txt', 'cake\n'); git('add', 'a.txt');
  refused(commit(['-m', 'Add cake', '-m', 'For Zorblax Ltd']), 'commit message:3: private word 1');
  refused(commit(['-m', '# For Zorblax Ltd']), 'commit message:1: private word 1');
  refused(commit(['-m', 'Add cake', '--author', `Jane <jane${at}mail.test>`]), 'GIT_AUTHOR_IDENT:1: an email address');
  refused(commit(undefined, { GIT_COMMITTER_EMAIL: `jane${at}mail.test` }), 'GIT_COMMITTER_IDENT:1: an email address');
  await write('zorblax-notes.txt', 'not added\n'); // Git lists it in a comment of the message you edit
  assert.equal(commit([], { GIT_EDITOR: 'echo Add cake >' }).passes, true, "Git's own comments are not in the commit");

  git('add', 'zorblax-notes.txt'); git('commit', '-q', '--no-verify', '-m', 'Past the hook');
  const all = () => run(process.execPath, ['tools/personal.mjs', '--all']);
  const r = all(); assert.equal(r.code, 1, 'every file, as on GitHub'); assert.match(r.said, /name of zorblax-notes\.txt/);
  git('rm', '-q', 'zorblax-notes.txt');
  assert.equal(commit().passes, true, 'taking it out');
  assert.equal(all().code, 0);
});

test('without a list of words the rest is still checked, also where the repository is a link', async (t) => {
  const { dir, root, list, git, write, commit } = await repo(t);
  await fs.rm(list);
  await write('a.txt', `write to jane${at}mail.test\n`); git('add', 'a.txt');
  const r = commit();
  assert.deepEqual([r.passes, /No .*private-words\.txt/.test(r.said), /a\.txt:1: an email address/.test(r.said)], [false, true, true], r.said);
  await fs.symlink(root, path.join(dir, 'link'), 'junction');
  assert.equal(commit(undefined, { cwd: path.join(dir, 'link') }).passes, false, 'through a link');
});
