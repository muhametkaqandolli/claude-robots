// Where things are: from <claude>/robots/settings.json, which the mod reads too (hooks/place.ts).
import fs from 'node:fs';
import os from 'node:os';
import { claudeFolders, placeFrom } from '../../shared/rules.mjs';

export function readPlace({ env = process.env, home = os.homedir() } = {}) {
  const { claudeDir, own } = claudeFolders({ home, config: env.CLAUDE_CONFIG_DIR });
  let text = null;
  try { text = fs.readFileSync(`${own}/settings.json`, 'utf8'); } catch { /* none yet */ }
  const { projects, board, key } = placeFrom(text, { home, own });
  return { claudeDir, own, projectsDir: projects, board, key };
}
