import http from 'node:http'; import { execFileSync, spawnSync } from 'node:child_process';
import { linkCommand, soundCommand } from '../lib/system.mjs'; import { startCommand } from '../../hooks/system.ts';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let got = null; const s = http.createServer((q, r) => { got ??= [q.url, q.headers['user-agent']]; r.end('ok'); }); await new Promise((r) => s.listen(0, '127.0.0.1', r));
const c = linkCommand(`http://127.0.0.1:${s.address().port}/?a=1&b=2#key`); const r = spawnSync(c.argv[0], c.argv.slice(1), { input: c.stdin, encoding: 'utf8', timeout: 20000 });
for (let i = 0; i < 40 && !got; i++) await wait(500);
console.log('RESULT link: exit', r.status, r.stderr.trim(), 'browser asked', got);
const u = linkCommand('claude://code/new?folder=%2Ftmp&q=x'); const v = spawnSync(u.argv[0], u.argv.slice(1), { input: u.stdin, encoding: 'utf8', timeout: 20000 });
console.log('RESULT claude link without the app: exit', v.status, v.stderr.trim());
const w = soundCommand('done').argv, x = spawnSync(w[0], w.slice(1), { encoding: 'utf8', timeout: 15000 }); console.log('RESULT sound: exit', x.status, (x.stdout + x.stderr).trim().slice(0, 200));
const { argv } = startCommand(true, new URL('../server.mjs', import.meta.url).pathname);
const t = Date.now(), y = spawnSync(argv[0], argv.slice(1), { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME }, encoding: 'utf8', timeout: 30000 });
let st = null; for (let i = 0; i < 40 && !st; i++) { await wait(250); st = await fetch('http://127.0.0.1:4600/').then((a) => a.status, () => null); }
console.log('RESULT start: exit', y.status, 'after', Date.now() - t, 'ms, page', st); console.log(execFileSync('/bin/sh', ['-c', 'ps -axo ppid,stat,args | grep "[i]dle-exit"; ls -l ~/.claude/robots/key'], { encoding: 'utf8' }));
s.closeAllConnections(); s.close();
