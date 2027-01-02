// The key that the mod and its server share: only this account can read it, so that nobody else's mod is
// answered and nobody else's server is believed. It never goes over the port, only proofs made with it (hooks/proof.ts).
import { execFile } from 'node:child_process';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const KEY = /^[0-9a-f]{64}$/;
const FRESH_MS = 30_000; // a call is as good as this old, and only once

/** The mod, which has no Node, makes the same in hooks/proof.ts. Tests on both sides hold them to the same result. */
export const proof = (key, ...parts) => createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');

const same = (a, b) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// The file has these rights from its first moment: who opened it before they were tight could read the key later. No cmdlets, which need modules.
const ONLY_ME = `$ErrorActionPreference = 'Stop'
$a = [Security.AccessControl.FileSecurity]::new()
$a.SetAccessRuleProtection($true, $false)
$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.WindowsIdentity]::GetCurrent().User, 'FullControl', 'Allow'))
[IO.FileStream]::new($env:ROBOTS_KEY_FILE, 'CreateNew', 'FullControl', 'None', 4096, 'None', $a).Dispose()`;
/** Makes an empty file that this account alone can open, whatever its folder allows. */
const makeMine = (file) => (process.platform !== 'win32' ? fs.writeFile(file, '', { mode: 0o600, flag: 'wx' }) : new Promise((resolve, reject) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ONLY_ME], { windowsHide: true, env: { ...process.env, ROBOTS_KEY_FILE: file } }, (e) => (e ? reject(e) : resolve()));
}));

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
    await makeMine(own);
    await fs.writeFile(own, `${randomBytes(32).toString('hex')}\n`);
    await fs.link(own, file).catch((e) => { if (e.code !== 'EEXIST') throw e; }); // whole or not at all, and the first one stays
  } finally { await fs.rm(own, { force: true }); }
  return readKey(file);
}

/** Who asks: `mod` with a proof for exactly this call, `page` with the page's key, or null. */
export class Guard {
  #key; #since = Infinity; #used = new Map(); // nonce -> when it is forgotten
  /** What the dashboard page shows in place of the key: enough to look and to open a session. It ends with this server, as whoever has the port next can read what a browser kept for it. */
  page = randomBytes(32).toString('hex');
  constructor(key) {
    if (!KEY.test(key)) throw new Error('The server needs its key.');
    this.#key = key;
  }

  /** From now on the port is ours. A call made earlier may have gone to somebody else who had it, and is never answered. */
  opens(now = Date.now()) { this.#since = now; }

  who(req, body, now = Date.now()) {
    const h = req.headers, at = h['x-robots-at'], nonce = h['x-robots-nonce'];
    if (h['x-robots-proof'] !== undefined) {
      if (h.origin || !nonce || !(Number(at) >= this.#since && Math.abs(now - Number(at)) <= FRESH_MS)) return null; // a website's call says where it comes from
      if (!same(h['x-robots-proof'], proof(this.#key, 'ask', req.method, req.url, at, nonce, body))) return null;
      for (const [n, until] of this.#used) if (now > until) this.#used.delete(n);
      if (this.#used.has(nonce)) return null; // the same call once more: somebody repeats it
      this.#used.set(nonce, now + 2 * FRESH_MS);
      return 'mod';
    }
    return same(h['x-robots-page'], this.page) ? 'page' : null;
  }

  /** Shows the mod that this answer is to its call, and from its own server. */
  answer(nonce, status, body) { return proof(this.#key, 'answer', nonce, String(status), body); }
}

/** The page's key from a server of this account that runs already; an error when another one has the port. */
export async function pageOf(url, key) {
  const at = String(Date.now()), nonce = randomUUID();
  const r = await fetch(`${url}/api/page`, { signal: AbortSignal.timeout(5000), headers: { 'x-robots-at': at, 'x-robots-nonce': nonce, 'x-robots-proof': proof(key, 'ask', 'GET', '/api/page', at, nonce, '') } });
  const page = await r.text();
  if (!r.ok || !same(r.headers.get('x-robots-proof'), proof(key, 'answer', nonce, String(r.status), page))) throw new Error('Not our server.');
  return page;
}
