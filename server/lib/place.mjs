// Where things are: from <claude>/robots/settings.json, which the mod reads too (hooks/place.ts): keep the two alike.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const slashes = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');

export function readPlace({ env = process.env, home = os.homedir() } = {}) {
  const claudeDir = slashes(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')), own = `${claudeDir}/robots`;
  let set = {};
  try { set = JSON.parse(fs.readFileSync(`${own}/settings.json`, 'utf8')) ?? {}; } catch { /* none yet: the usual places */ }
  const at = (v, usual) => (typeof v === 'string' && v ? slashes(v) : usual);
  return { claudeDir, own, projectsDir: at(set.projects, `${slashes(home)}/projects`), board: at(set.board, `${own}/board.json`), key: `${own}/key` };
}
