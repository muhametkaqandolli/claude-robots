import { spawn, execFileSync } from 'node:child_process';
console.log(execFileSync(process.execPath, ['server/test/diag-clock.mjs'], { encoding: 'utf8' }));
const one = (file) => new Promise((r) => { let out = ''; const c = spawn(process.execPath, ['--test', '--test-name-pattern', 'a real old server makes room', file]); c.stdout.on('data', (d) => { out += d; }); c.on('exit', (code) => r([code, out])); });
for (const [name, file] of [['old', 'server/test/diag-old.mjs'], ['waits', 'server/test/dashboard.test.mjs']]) {
  let bad = 0; const why = new Set();
  for (let i = 0; i < 12; i++) for (const [code, out] of await Promise.all([one(file), one(file)])) if (code) { bad++; why.add(/\w*Error.*/.exec(out)?.[0]); }
  console.log(`RESULT ${name}: ${bad} of 24 failed`, [...why]);
}
