// How far can another process's Date.now() be ahead of ours, at the moment we hear it?
import { spawn } from 'node:child_process';
const ahead = [];
for (let i = 0; i < 60; i++) {
  const c = spawn(process.execPath, ['-e', 'process.stdout.write(String(Date.now()))']);
  ahead.push(await new Promise((r) => c.stdout.once('data', (d) => { const now = Date.now(); r(Number(d) - now); })));
}
ahead.sort((a, b) => b - a);
console.log('child ahead of us by ms, highest first:', ahead.slice(0, 8).join(' '), '| lowest', ahead.at(-1), '| ahead in', ahead.filter((x) => x > 0).length, 'of', ahead.length);
