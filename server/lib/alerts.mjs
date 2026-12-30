// What changed in the sessions that is worth a message: one needs you, failed or finished.
const HOLD_MS = 3000; // a state that is gone again by then is no news
const LONG_MS = 30_000; // finishing something shorter isn't either
const KEEP_MS = 60_000;
const QUIET_MS = 60_000;

export class Alerts {
  #sessions = new Map();
  #list = [];
  #last = 0;
  #limits = new Set();
  #reload = null;

  #add(alert, now) {
    this.#last = Math.max(this.#last + 1, now); // grows across restarts of the server too
    const a = { id: this.#last, t: now, ...alert };
    this.#list.push(a);
    return a;
  }

  /** Looks at the sessions as they are now and returns the new alerts. */
  watch(sessions, now = Date.now()) {
    const fresh = [];
    this.#list = this.#list.filter((a) => now - a.t < KEEP_MS);
    for (const id of this.#sessions.keys()) if (!sessions.some((s) => s.id === id)) this.#sessions.delete(id);
    for (const s of sessions) {
      const busy = s.state === 'working' || s.state === 'needs';
      let w = this.#sessions.get(s.id);
      if (!w) { this.#sessions.set(s.id, { state: s.state, since: now, told: true, busyAt: busy ? now : null }); continue; } // was so before we looked
      if (w.state !== s.state) {
        if (busy) w.busyAt ??= now;
        w.state = s.state; w.since = now; w.told = false;
      }
      if (w.told || now - w.since < HOLD_MS || (s.state === 'done' && s.waits)) continue; // not done while something it started still runs
      w.told = true;
      const worked = w.busyAt === null ? 0 : w.since - w.busyAt;
      if (!busy) w.busyAt = null;
      if (s.state === 'needs') fresh.push(this.#add({ kind: 'needs', session: s.id, text: `${s.name || s.project} needs you: ${s.doing.replace(/^Needs your OK: /, 'OK for ')}` }, now));
      else if (s.state === 'failed') fresh.push(this.#add({ kind: 'failed', session: s.id, text: `${s.name || s.project} stopped on an error: ${s.title}` }, now));
      else if (s.state === 'done' && worked >= LONG_MS) fresh.push(this.#add({ kind: 'done', session: s.id, text: `${s.name || s.project} is done: ${s.title}` }, now));
    }
    return fresh;
  }

  /** One warning per window that won't last, once half of it is used. */
  watchLimits(limits, now = Date.now()) {
    const fresh = [];
    for (const [k, name] of [['five', '5-hour'], ['week', 'weekly']]) {
      const w = limits?.[k], key = w && `${k} ${Math.round(Date.parse(w.resetsAt) / 3600e3)}`;
      if (!w?.runsOutAt || w.pct < 50 || this.#limits.has(key)) continue;
      this.#limits.add(key);
      fresh.push(this.#add({ kind: 'limit', session: null, text: `At this pace your ${name} limit runs out before it resets (${Math.round(w.pct)}% used)` }, now));
    }
    return fresh;
  }

  /** Says once per change that sessions run an older version of a plugin, when nobody edits it any more. */
  watchReload(sessions, changedAt, now = Date.now()) {
    const old = sessions.filter((s) => s.reload.length);
    this.#reload ??= changedAt; // was so before we looked
    if (!old.length || changedAt <= this.#reload || now - changedAt < QUIET_MS) return [];
    this.#reload = changedAt;
    const names = [...new Set(old.flatMap((s) => s.reload))].join(', ');
    return [this.#add({ kind: 'reload', session: null, text: `${names} changed. Type /reload-plugins in ${old.map((s) => s.name || s.project).join(', ')}` }, now)];
  }

  /** What a queue has to say. */
  say(kind, session, text, now = Date.now()) { return this.#add({ kind, session, text }, now); }

  get list() { return this.#list; }
}
