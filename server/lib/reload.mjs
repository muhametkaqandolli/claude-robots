// Which sessions run an older version of a plugin: it changed after they last loaded their plugins.
import fs from 'node:fs/promises';
import path from 'node:path';

const LOOK_MS = 5000;
const CODE = /\.(tsx?|m?js|json|md)$/, NOT_LOADED = /\.test\.|(^|[\\/])(README\.md|CLAUDE\.md|tsconfig\.json|types[\\/].*)$|^(server|tools)[\\/]/i; // this mod's own server is restarted, not reloaded
const read = async (f) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return null; } };

const SKIP = /^(\.git|node_modules|server|tools|skills)$/i; // in a plugin's own folder: no session loads them, and skills load by themselves

/** When a file of this plugin that a session loads was last saved; 0 without one. */
async function savedAt(dir) {
  const inside = async (name) => { try { return (await fs.readdir(path.join(dir, name), { recursive: true })).map((f) => path.join(name, f)); } catch { return [name]; } }; // a file
  const top = (await fs.readdir(dir).catch(() => [])).filter((name) => !SKIP.test(name)); // none: moved away
  const files = (await Promise.all(top.map(inside))).flat().filter((f) => CODE.test(f) && !NOT_LOADED.test(f) && !/node_modules/.test(f));
  const times = await Promise.all(files.map((f) => fs.stat(path.join(dir, f)).then((s) => s.mtimeMs, () => 0)));
  return Math.max(0, ...times);
}

export class Plugins {
  #dir; #claude; #at = 0; #changed; // a promise, so that whoever asks while it still looks waits for the same answer
  constructor(claudeDir) { this.#claude = claudeDir; this.#dir = path.join(claudeDir, 'plugins'); }

  /** Plugin name to the time it last changed: its folder for one read in place, else its last update. */
  changed(now = Date.now()) {
    if (this.#changed && now - this.#at < LOOK_MS) return this.#changed;
    this.#at = now;
    return this.#changed = this.#look();
  }
  async #look() {
    const [installed, markets, settings] = await Promise.all([read(path.join(this.#dir, 'installed_plugins.json')), read(path.join(this.#dir, 'known_marketplaces.json')), read(path.join(this.#claude, 'settings.json'))]);
    const out = new Map();
    for (const [id, copies] of Object.entries(installed?.plugins ?? {})) {
      const [name, market] = id.split('@'), copy = copies.find((c) => c.scope === 'user');
      if (!copy || settings?.enabledPlugins?.[id] === false) continue;
      const from = markets?.[market]?.source;
      const root = from?.source === 'directory' ? from.path : null;
      const source = root && (await read(path.join(root, '.claude-plugin', 'marketplace.json')))?.plugins?.find((p) => p.name === name)?.source;
      out.set(name, typeof source === 'string' ? await savedAt(path.resolve(root, source)) : Date.parse(copy.lastUpdated) || 0);
    }
    return out;
  }

  /** The plugins that changed since then. */
  async since(t, now = Date.now()) { return [...await this.changed(now)].filter(([, at]) => at > t).map(([name]) => name).sort(); }
}
