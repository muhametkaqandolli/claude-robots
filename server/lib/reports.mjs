// What the robots mod in each Claude Code session tells: which calls wait for the person, and the plan limits.
import { runsOutAt } from './forecast.mjs';

const FRESH_MS = 20_000; // the mod reports every 3 seconds, or 9 while its pane is hidden: one may get lost; after this its session counts as not reporting
const NAME = /^[\w.:-]{1,120}$/;

export class Reports {
  #sessions = new Map();
  #limits = null;
  #samples = { five: [], week: [] };
  /** Counts the reports that said something new about a session. */
  changes = 0;

  /** Takes a report, or returns false when it isn't one. */
  take(r, now = Date.now()) {
    if (!r || typeof r !== 'object' || !NAME.test(r.session) || !Array.isArray(r.waiting) || r.waiting.length > 50 || !r.waiting.every((w) => typeof w === 'string' && NAME.test(w))) return false;
    if (r.loadedAt != null && !Number.isFinite(r.loadedAt)) return false;
    if (r.context != null && !(r.context >= 0 && r.context <= 100)) return false;
    if (r.limits != null && !(Number.isFinite(r.limits.at) && ['five', 'week'].every((k) => r.limits[k] == null || (Number.isFinite(r.limits[k].pct) && Number.isFinite(Date.parse(r.limits[k].resetsAt)))))) return false;
    for (const [id, s] of this.#sessions) if (now - s.t > FRESH_MS) this.#sessions.delete(id);
    const said = { waiting: r.waiting, loadedAt: r.loadedAt ?? 0, context: r.context ?? null }, { t, ...before } = this.#sessions.get(r.session) ?? {};
    if (JSON.stringify(said) !== JSON.stringify(before)) this.changes++;
    this.#sessions.set(r.session, { ...said, t: now });
    if (r.limits && r.limits.at > (this.#limits?.at ?? 0)) this.#keep(r.limits); // sessions learn them at their own last answer: the newest is right
    return true;
  }

  #keep(limits) {
    for (const k of ['five', 'week']) {
      const w = limits[k], old = this.#limits?.[k];
      if (!w) continue;
      if (old && Math.abs(Date.parse(w.resetsAt) - Date.parse(old.resetsAt)) > 600_000) this.#samples[k] = []; // a new window
      this.#samples[k] = [...this.#samples[k].filter((s) => limits.at - s.at < 2 * 3600e3), { at: limits.at, pct: w.pct }];
    }
    this.#limits = limits;
  }

  /** Tools whose calls wait for the person, or null when this session doesn't report. */
  waiting(session, now = Date.now()) {
    const s = this.#sessions.get(session);
    return s && now - s.t <= FRESH_MS ? s.waiting : null;
  }

  /** When this session last loaded its plugins, as far as its mod told; else 0. */
  loadedAt(session) { return this.#sessions.get(session)?.loadedAt ?? 0; }

  /** How full this session's context is, in percent; null when its mod doesn't say. */
  context(session, now = Date.now()) {
    const s = this.#sessions.get(session);
    return s && now - s.t <= FRESH_MS ? s.context : null;
  }

  /** The plan limits and when each runs out at this pace, without a window that has reset since. */
  limits(now = Date.now()) {
    const open = (w, k) => (w && Date.parse(w.resetsAt) > now ? { pct: w.pct, resetsAt: w.resetsAt, runsOutAt: runsOutAt(k, w, this.#samples[k], now) } : null);
    const l = { five: open(this.#limits?.five, 'five'), week: open(this.#limits?.week, 'week') };
    return l.five || l.week ? l : null;
  }
}
