// The key that the mod and its server share: only this Windows account can read it, so that nobody else's mod is
// answered and nobody else's server is believed. It never goes over the port, only proofs made with it (hooks/proof.ts).
import { execFile } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const KEY = /^[0-9a-f]{64}$/;
const FRESH_MS = 30_000; // a call is as good as this old, and only once

/** The same as `proof` in hooks/proof.ts: keep the two alike. */
export const proof = (key, ...parts) => createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
/** What the dashboard page shows in place of the key: enough to look and to open a session, no more. */
export const pageKey = (key) => proof(key, 'page');

const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Takes the rights a folder hands down off a file, and leaves them to this account alone. */
const onlyMine = (file) => new Promise((resolve, reject) => {
  if (process.platform !== 'win32') { resolve(); return; } // there the file's mode says it
  const me = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${os.userInfo().username}` : os.userInfo().username;
  execFile('icacls.exe', [file, '/inheritance:r', '/grant:r', `${me}:F`], { windowsHide: true }, (e) => (e ? reject(e) : resolve()));
});

/** Reads the key, and makes it the first time. Two servers that start at once end up with the same one. */
export async function readKey(file) {
  const now = await fs.readFile(file, 'utf8').then((t) => t.trim(), (e) => { if (e.code !== 'ENOENT') throw e; return null; });
  if (now !== null) {
    if (!KEY.test(now)) throw new Error(`${file} holds no key. Delete it, and a new one is made.`);
    return now;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const own = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    await fs.writeFile(own, '', { mode: 0o600, flag: 'wx' });
    await onlyMine(own); // before the key is in it
    await fs.writeFile(own, `${randomBytes(32).toString('hex')}\n`);
    await fs.link(own, file).catch((e) => { if (e.code !== 'EEXIST') throw e; }); // whole or not at all, and the first one stays
  } finally { await fs.rm(own, { force: true }); }
  return readKey(file);
}

/** Who asks: `mod` with a proof for exactly this call, `page` with the page's key, or null. */
export class Guard {
  #key; #page; #used = new Map(); // nonce -> when it is forgotten
  constructor(key) {
    if (!KEY.test(key)) throw new Error('The server needs its key.');
    this.#key = key; this.#page = pageKey(key);
  }

  who(req, body, now = Date.now()) {
    const h = req.headers, at = h['x-robots-at'], nonce = h['x-robots-nonce'];
    if (h['x-robots-proof'] !== undefined) {
      if (h.origin || !nonce || !(Math.abs(now - Number(at)) <= FRESH_MS)) return null; // a website's call says where it comes from
      if (!same(h['x-robots-proof'], proof(this.#key, 'ask', req.method, req.url, at, nonce, body))) return null;
      for (const [n, until] of this.#used) if (now > until) this.#used.delete(n);
      if (this.#used.has(nonce)) return null; // the same call once more: somebody repeats it
      this.#used.set(nonce, now + 2 * FRESH_MS);
      return 'mod';
    }
    return same(h['x-robots-page'], this.#page) ? 'page' : null;
  }

  /** Shows the mod that this answer is to its call, and from its own server. */
  answer(nonce, status, body) { return proof(this.#key, 'answer', nonce, String(status), body); }
}
