// The version of this server is the plugin's, as it stood when the server started. A newer mod replaces an older server.
import fs from 'node:fs';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;

const parts = (v) => (typeof v === 'string' ? /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(v)?.slice(1).map(Number) : undefined);

/** Whether version `a` came after `b`. Never for the same one, or for what is no version: then the server stays. */
export function isNewer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, at) => n !== y[at]);
  return i >= 0 && x[i] > y[i];
}
