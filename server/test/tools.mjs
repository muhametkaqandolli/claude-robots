// What the server's tests share: logs to write, a folder of their own, a server and calls with the mod's proof.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Logs } from '../lib/logs.mjs';
import { proof } from '../lib/key.mjs';
import { createServer as realServer } from '../server.mjs';

export const KEY = 'a1'.repeat(32);
export let PAGE; // of the newest server
export const createServer = (o) => { const made = realServer({ key: KEY, ...o }); PAGE = { 'x-robots-page': made.page }; return made; };
/** Like the mod: a call marked with x-robots-mod gets its proof, and its answer is checked. */
export async function fetch(url, { headers: { 'x-robots-mod': mod, ...headers } = {}, ...init } = {}) {
  if (!mod) return globalThis.fetch(url, { headers, ...init });
  const { pathname, search } = new URL(url), at = String(Date.now()), nonce = crypto.randomUUID();
  const r = await globalThis.fetch(url, { ...init, headers: { ...headers, 'x-robots-at': at, 'x-robots-nonce': nonce, 'x-robots-proof': proof(KEY, 'ask', init.method ?? 'GET', pathname + search, at, nonce, init.body ?? '') } });
  if (r.status !== 403 && r.status !== 413) assert.equal(r.headers.get('x-robots-proof'), proof(KEY, 'answer', nonce, String(r.status), await r.clone().text()), 'the answer shows whose it is');
  return r;
}

export const NOW = new Date(2026, 11, 28, 15, 0).getTime(); // a Monday
export const HOUR = 3600e3, DAY = 24 * HOUR;
export const iso = (ms) => new Date(ms).toISOString();
let n = 0;
export const answer = (id, t, { out = 100, model = 'claude-opus-5-6', content = [], cwd = 'C:\\projects\\bakery', ...more } = {}) => JSON.stringify({ type: 'assistant', uuid: `u${n++}`, timestamp: iso(t), cwd,
  message: { id, model, content, usage: { input_tokens: 1, output_tokens: out, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10 } }, ...more });
export const use = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
export const command = (name, t, uuid = `u${n++}`) => JSON.stringify({ type: 'user', uuid, timestamp: iso(t), message: { content: `<command-name>/${name}</command-name>` } });

/** Moves the clock ahead for this process, the server under test too: nobody waits for real. It runs on from there. */
export function clock(t) {
  const real = Date.now; let ahead = 0;
  t.mock.method(Date, 'now', () => real() + ahead);
  return (ms) => { ahead += ms; };
}

export async function setup(files, t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dash-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const [name, lines] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), Array.isArray(lines) ? lines.join('\n') + '\n' : lines);
  }
  const logs = new Logs({ root: path.join(dir, 'projects'), projectsDir: 'C:/projects' });
  await logs.scan();
  return { dir, logs };
}
