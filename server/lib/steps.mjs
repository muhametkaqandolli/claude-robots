// The step a session is on, from the two tools Claude reports its plan with.
const text = (v) => (typeof v === 'string' ? v.trim() : '');

export class Steps {
  #seen = new Set();
  #plans = {}; // by tool: { steps, done, now, blocked, begun }
  #begun = 0;

  /** Takes a tool call; anything but the two plan tools is ignored. The same call logged twice counts once. */
  take(id, name, input) {
    const tool = /__(progress|update_plan|wrap_up)$/.exec(name)?.[1];
    if (!tool || !input || this.#seen.has(id)) return;
    this.#seen.add(id);
    if (tool === 'wrap_up') delete this.#plans.update_plan;
    else if (tool === 'update_plan') this.#plan(input);
    else this.#band(input);
  }

  // the list under the message: each step is pending, in_progress or completed
  #plan({ items, advance, done, start }) {
    let p = this.#plans.update_plan;
    if (Array.isArray(items)) {
      const of = (s) => items.flatMap((x, i) => (x?.status === s ? [i] : []));
      p = this.#plans.update_plan = { steps: items.map((x) => text(x?.content)), finished: new Set(of('completed')), now: of('in_progress')[0] ?? -1, begun: ++this.#begun };
    }
    if (!p) return;
    const next = () => p.steps.findIndex((_, i) => !p.finished.has(i));
    if (advance) { if (p.now >= 0) p.finished.add(p.now); p.now = next(); }
    if (Array.isArray(done)) { for (const n of done) p.finished.add(n - 1); if (p.finished.has(p.now)) p.now = next(); }
    if (Number.isInteger(start)) p.now = start - 1;
  }

  // the band above the prompt: how many steps are done
  #band({ task, steps, done, blocked, clear }) {
    if (clear) { delete this.#plans.progress; return; }
    let p = this.#plans.progress;
    if (text(task) && text(task) !== p?.task) p = this.#plans.progress = { task: text(task), steps: [], now: 0, begun: ++this.#begun };
    if (!p) return;
    if (Array.isArray(steps)) p.steps = steps.map(text);
    if (Number.isFinite(done)) p.now = done;
    if (blocked !== undefined) p.blocked = text(blocked);
  }

  /** { at, of, name, blocked } of the plan begun last that isn't finished, or null. */
  get now() {
    const open = Object.values(this.#plans).filter((p) => p.now >= 0 && p.now < p.steps.length).sort((a, b) => b.begun - a.begun)[0];
    return open ? { at: open.now + 1, of: open.steps.length, name: open.steps[open.now], blocked: open.blocked || null } : null;
  }
}
