// What differs between Windows and a Mac.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { homeOf, projectOf } from '../lib/logs.mjs';
import { homeProject } from '../../hooks/board.ts';
import { resolvePath } from '../../shared/rules.mjs';
import { startCommand } from '../../hooks/system.ts';
import { isOwnPath, linkCommand, soundCommand } from '../lib/system.mjs';
import { setup } from './tools.mjs';

test('the paths of a Mac', () => {
  const all = '/Users/me/projects', mods = '/Users/me/.claude/mods';
  for (const [cwd, home, project] of [[`${all}/web-shop/src`, 'web-shop', 'web-shop'], [all, undefined, 'general'], ['/Users/me/projects-old/web-shop', undefined, 'web-shop'], [`${mods}/x`, 'mods', 'mods'], ['/private/tmp/x', undefined, 'scratch']]) assert.deepEqual([homeProject(cwd, all), homeOf(cwd, all, mods) ?? undefined, projectOf(cwd, all)], [home, home, project], cwd);
  assert.deepEqual([resolvePath(`${all}/fix`, '../web-shop/.git'), resolvePath(`${all}/fix`, '/Users/me/x')], [`${all}/web-shop/.git`, '/Users/me/x']);
});

test('links, sounds and folders on each system', async () => {
  assert.deepEqual(linkCommand('claude://code/new?folder=C%3A&q=x', false), { argv: ['rundll32.exe', 'url.dll,FileProtocolHandler', 'claude://code/new?folder=C%3A&q=x'] });
  assert.deepEqual(linkCommand('claude://a"b\\c', true), { argv: ['/usr/bin/osascript', '-'], stdin: 'open location "claude://a%22b%5Cc"\n' }, 'nothing ends the text early');
  for (const [folder, windows, mac] of [['C:/work', true, false], ['c:\\work', true, false], ['/work/app', false, true], ['//server/share', false, false], ['\\\\server\\share', false, false], ['work', false, false], ['', false, false]]) assert.deepEqual([isOwnPath(folder, false), isOwnPath(folder, true)], [windows, mac], folder);
  assert.equal(soundCommand('done', false).isHidden, true, 'no window for a sound; a link has none of this, as above');
  for (const kind of ['needs', 'failed', 'limit', 'done']) {
    const { argv } = soundCommand(kind), file = process.platform === 'win32' ? path.join(process.env.windir, /Media\\.+\.wav/.exec(argv.at(-1))[0]) : argv.at(-1);
    if (['win32', 'darwin'].includes(process.platform)) assert.ok((await fs.stat(file)).size > 0, file);
  }
});

test('the mod starts the server on this system, also from an odd folder and without the PATH of a terminal', { skip: !['win32', 'darwin'].includes(process.platform) }, async (t) => {
  const { dir } = await setup({ "it's $HOME here/server.mjs": "import fs from 'node:fs'; fs.writeFileSync(new URL('said.tmp', import.meta.url), JSON.stringify(process.argv.slice(2))); fs.renameSync(new URL('said.tmp', import.meta.url), new URL('said', import.meta.url)); setTimeout(() => {}, 1500);" }, t);
  const isMac = process.platform === 'darwin', at = path.join(dir, "it's $HOME here").replaceAll('\\', '/'), run = (env) => { const { argv: [program, ...args] } = startCommand(isMac, `${at}/server.mjs`); execFileSync(program, args, { env, stdio: ['ignore', 'pipe', 'pipe'] }); };
  // a shell that knows a Node of its own and loads it only when it is used, as with nvm
  await fs.writeFile(path.join(dir, 'shell'), `#!/bin/sh\necho Welcome\nnode() { '${process.execPath}' "$@"; }\neval "$2"\n`, { mode: 0o755 });
  run(isMac ? { PATH: '/usr/bin:/bin', SHELL: path.join(dir, 'shell'), HOME: dir } : process.env);
  let said; for (let i = 0; i < 100 && !said; i++) { said = await fs.readFile(`${at}/said`, 'utf8').catch(() => null); if (!said) await new Promise((r) => setTimeout(r, 50)); }
  assert.deepEqual(JSON.parse(said), ['--idle-exit', '10']);
  await new Promise((r) => setTimeout(r, 1600)); // it has ended, so its folder can go
});
