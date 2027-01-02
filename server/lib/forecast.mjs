// When a plan limit runs out if you go on like now.
const HOUR = 3600e3;
const WINDOW = { five: 5 * HOUR, week: 7 * 24 * HOUR };
const STEP = 5 * 60_000; // no false precision, and no redraw at every report
const RECENT = HOUR, ENOUGH = 15 * 60_000; // the 5 hours go by the last hour, once 15 minutes of it are known
const EARLY = { five: ENOUGH, week: 12 * HOUR }; // before that the average says nothing

/** Epoch ms when `kind` reaches 100%, or null when it lasts until the reset or it is too early to tell.
 *  @param samples earlier readings of this window, oldest first: [{ at, pct }] */
export function runsOutAt(kind, { pct, resetsAt }, samples, now) {
  const reset = Date.parse(resetsAt), begun = reset - WINDOW[kind];
  if (pct >= 100) return Math.floor(now / STEP) * STEP;
  const from = kind === 'five' ? samples.find((s) => now - s.at <= RECENT) : null;
  let rate;
  if (from && now - from.at >= ENOUGH) rate = (pct - from.pct) / (now - from.at);
  else if (now - begun >= EARLY[kind]) rate = pct / (now - begun);
  if (!(rate > 0)) return null;
  const at = now + (100 - pct) / rate;
  return at < reset ? Math.round(at / STEP) * STEP : null;
}
