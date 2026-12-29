// Adds the log records up for the page.
import { localDay } from './logs.mjs';

const KINDS = ['skills', 'commands', 'hooks', 'tools'];
export const tokens = (m) => ({ output: m.output, all: m.input + m.output + m.cacheRead + m.cacheWrite });

/** Midnight, `back` days before the day of `now`. Goes through the calendar, so clock changes don't shift it. */
export function dayStart(now, back = 0) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}
const monday = (ms) => dayStart(ms, (new Date(ms).getDay() + 6) % 7);

const add = (map, key, v) => {
  const x = map.get(key) || { output: 0, all: 0, answers: 0 };
  x.output += v.output; x.all += v.all; x.answers += 1;
  map.set(key, x);
};
const ranked = (map) => [...map].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.output - a.output);

/** @param days how many days back, today included; 0 = everything */
export function stats(logs, { days = 30, now = Date.now() } = {}) {
  const messages = [...logs.messages.values()], events = [...logs.events.values()];
  const first = messages.reduce((a, m) => Math.min(a, m.t), now);
  const from = days ? dayStart(now, days - 1) : dayStart(first);

  const perDay = new Map(), models = new Map(), projects = new Map();
  const sum = () => ({ output: 0, all: 0, answers: 0 });
  const totals = { today: sum(), yesterday: sum(), week: sum(), weekBefore: sum(), range: sum(), helpers: sum() };
  const count = (k, v) => { totals[k].output += v.output; totals[k].all += v.all; totals[k].answers += 1; };
  const t0 = dayStart(now), t1 = dayStart(now, 1), w0 = dayStart(now, 6), w1 = dayStart(now, 13);

  for (const m of messages) {
    if (m.t > now) continue;
    const v = tokens(m);
    if (m.t >= t0) count('today', v); else if (m.t >= t1) count('yesterday', v);
    if (m.t >= w0) count('week', v); else if (m.t >= w1) count('weekBefore', v);
    if (m.t < from) continue;
    count('range', v);
    if (m.sub) count('helpers', v);
    add(perDay, m.day, v); add(models, m.model, v); add(projects, m.project, v);
  }

  // every day and week in the range, the empty ones too
  const daily = [], weekly = [];
  for (let t = from; t <= now; t = dayStart(t, -1)) {
    const v = perDay.get(localDay(t)) || sum(), week = localDay(monday(t));
    daily.push({ date: localDay(t), ...v });
    if (weekly.at(-1)?.date !== week) weekly.push({ date: week, ...sum() });
    const w = weekly.at(-1);
    w.output += v.output; w.all += v.all; w.answers += v.answers;
  }

  const most = Object.fromEntries(KINDS.map((k) => [k, new Map()]));
  for (const e of events) if (e.t >= from && e.t <= now) most[e.kind].set(e.name, (most[e.kind].get(e.name) || 0) + 1);
  const top = Object.fromEntries(KINDS.map((k) => [k, [...most[k]].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))]));

  return { ready: logs.ready, since: localDay(first), totals, daily, weekly, models: ranked(models), projects: ranked(projects), top };
}
