import { robot, colourOf } from './robot.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const svg = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const full = (n) => n.toLocaleString('en-GB');
const short = (n) => (n < 10_000 ? full(n) : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n));
const date = (d, opts = { day: 'numeric', month: 'short' }) => new Date(d + 'T12:00').toLocaleDateString('en-GB', opts);
const modelName = (m) => m?.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1').replace(/^./, (c) => c.toUpperCase());

// ---- the page's key, from the link the Robots pane opens: it shows whose dashboard this is, until the server stops

if (/^#[0-9a-f]{64}$/.test(location.hash)) { localStorage.setItem('key', location.hash.slice(1)); history.replaceState(null, '', '/'); }
const ask = (url, more) => fetch(url, { ...more, headers: { 'x-robots-page': localStorage.getItem('key') ?? '', ...(document.hidden && { 'x-robots-hidden': '1' }) } });

// ---- choices, remembered on this computer

const view = { days: '30', measure: 'output', group: 'daily', ...JSON.parse(localStorage.getItem('view') || '{}') };
for (const id of ['days', 'measure', 'group']) {
  const paint = () => { for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.v === view[id]); };
  $(id).addEventListener('click', (e) => {
    if (!e.target.dataset.v) return;
    view[id] = e.target.dataset.v;
    localStorage.setItem('view', JSON.stringify(view));
    paint();
    if (id === 'days') loadStats(); else drawStats();
  });
  paint();
}

// ---- the robots

const STATES = { working: 'Working', needs: 'Needs you', done: 'Done, your turn', failed: 'Failed', resting: 'Resting' };
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d`; };
const cards = new Map();

function drawRobots(sessions, tasks) {
  const list = $('robots');
  for (const [id, card] of cards) if (!sessions.some((s) => s.id === id)) { card.li.remove(); cards.delete(id); }
  list.querySelector('.empty')?.remove();
  if (!sessions.length) {
    const art = el('div', { className: 'art' }); art.innerHTML = robot('resting', colourOf(''));
    list.append(el('li', { className: 'empty' }, art, el('p', { textContent: 'No Claude session is open. Start one and its robot sits down here.' })));
  }
  sessions.forEach((s, i) => {
    let c = cards.get(s.id);
    if (!c) {
      c = { li: el('li'), art: el('div', { className: 'art' }), badge: el('span', { className: 'badge' }), project: el('h3'), open: el('a'), title: el('p', { className: 'title' }), doing: el('p', { className: 'doing' }), pr: el('p', { className: 'pr' }), tasks: el('ul', { className: 'tasks' }), helpers: el('ul', { className: 'helpers' }), meta: el('p', { className: 'meta' }) };
      c.li.append(c.art, el('div', { className: 'head' }, c.project, c.badge), c.title, c.doing, c.helpers, c.tasks, c.pr, c.meta);
      c.open.addEventListener('click', async (e) => {
        e.preventDefault();
        const ok = await ask(`/api/open?id=${encodeURIComponent(s.id)}`, { method: 'POST' }).then((r) => r.ok, () => false);
        if (!ok) $('now-sum').textContent = "Couldn't open that session. Is it still open in Claude?";
      });
      cards.set(s.id, c);
    }
    const called = s.name || s.project;
    const look = s.waits ? 'resting' : s.state, says = s.waits ? 'Waiting' : STATES[s.state];
    if (c.says !== says || c.name !== called) { c.art.innerHTML = robot(look, colourOf(s.name || s.project)); c.li.className = look; c.badge.textContent = says; c.says = says; } // only then, so the movement isn't restarted
    if (c.link !== s.link || c.name !== called) { // the link covers the whole card
      c.link = s.link; c.name = called;
      if (s.link) { c.open.href = s.link; c.open.textContent = called; c.open.title = 'Open this session in Claude'; c.project.replaceChildren(c.open); } else { c.project.textContent = called; c.project.title = 'This session runs in a terminal, so there is no link to it'; }
    }
    c.title.textContent = c.title.title = s.name ? `${s.project}: ${s.title}` : s.title;
    c.doing.textContent = c.doing.title = s.step ? `Step ${s.step.at} of ${s.step.of}: ${s.step.blocked ? `blocked, ${s.step.blocked}` : s.step.name}. ${s.doing}` : s.doing;
    const work = JSON.stringify([s.pr, s.branch]);
    if (c.work !== work) {
      c.work = work;
      c.pr.dataset.tone = s.pr?.tone ?? 'quiet';
      c.pr.replaceChildren(...(s.pr ? [el('a', { href: s.pr.url, target: '_blank', rel: 'noopener', textContent: `PR ${s.pr.number}` }), ` ${s.pr.text}`] : []), ...(s.branch ? [el('small', { textContent: s.branch, title: s.branch })] : []));
    }
    const mine = tasks.filter((t) => t.robot === s.key), given = JSON.stringify(mine);
    if (c.given !== given) { c.given = given; c.tasks.replaceChildren(...mine.map((t) => el('li', { textContent: `#${t.num} ${t.title}`, title: `${t.project}, ${t.status}` }))); }
    const team = JSON.stringify(s.helpers);
    if (c.team !== team) {
      c.team = team;
      for (const li of [...c.helpers.children]) if (!s.helpers.some((h) => h.id === li.dataset.id)) li.remove();
      for (const h of s.helpers) {
        let li = [...c.helpers.children].find((x) => x.dataset.id === h.id);
        if (!li) { const art = el('span'); art.innerHTML = robot('working', colourOf(h.type)); li = el('li', {}, art, el('span')); li.dataset.id = h.id; c.helpers.append(li); }
        li.lastChild.textContent = li.title = `${h.type}: ${h.task || h.doing}`;
      }
    }
    c.meta.textContent = [modelName(s.model), s.since && ago(s.since), s.context !== null && `context ${Math.round(s.context)}% full`, s.queue && `queue: ${s.queue.done} done, ${s.queue.left + (s.queue.current !== null)} to go`, s.reload.length && 'needs /reload-plugins'].filter(Boolean).join(' · ');
    if (list.children[i] !== c.li) list.insertBefore(c.li, list.children[i] || null);
  });
  const count = (st) => sessions.filter((s) => (s.waits ? 'waits' : s.state) === st).length, need = count('needs') + count('failed');
  const text = sessions.length ? [need && `${need} ${need > 1 ? 'need' : 'needs'} you`, count('working') && `${count('working')} working`, count('done') && `${count('done')} done`, count('waits') && `${count('waits')} waiting`, count('resting') && `${count('resting')} resting`].filter(Boolean).join(', ') : '';
  if ($('now-sum').textContent !== text) $('now-sum').textContent = text;
  document.title = need ? `(${need}) Claude dashboard` : 'Claude dashboard';
}

let liveTimer;
/** Every 2 seconds, and in a hidden tab, where only the title can be seen, every 30. */
const liveAgain = () => { clearTimeout(liveTimer); liveTimer = setTimeout(loadLive, document.hidden ? 30_000 : 2000); };
async function loadLive() {
  clearTimeout(liveTimer);
  try {
    const r = await ask('/api/live');
    if (r.status === 403) { $('now-sum').textContent = 'To see your dashboard, press "Open the dashboard" in the Robots pane. That is needed again each time the server has started.'; liveAgain(); return; }
    const live = await r.json();
    drawRobots(live.sessions, live.tasks);
    const when = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    $('limits').textContent = live.limits ? `Plan: ${[['5 hours', live.limits.five], ['week', live.limits.week]].filter(([, w]) => w).map(([n, w]) => `${n} ${Math.round(w.pct)}% (${w.runsOutAt ? `at this pace it runs out ${when(w.runsOutAt)}, ` : ''}resets ${when(w.resetsAt)})`).join(', ')}` : '';
  } catch { $('now-sum').textContent = 'The dashboard server has stopped. Start it again to go on.'; }
  liveAgain();
}

// ---- the numbers

let data, timer;
async function loadStats() {
  clearTimeout(timer);
  const days = view.days;
  try {
    const r = await ask(`/api/stats?days=${days}`);
    if (!r.ok) throw new Error(String(r.status));
    const d = await r.json();
    if (days !== view.days) return; // another period was chosen meanwhile
    data = d; drawStats();
  } catch {} // the live part says it
  clearTimeout(timer);
  if (!document.hidden) timer = setTimeout(loadStats, data?.ready ? 20_000 : 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadLive(); loadStats(); } });

function drawStats() {
  if (!data) return;
  const m = view.measure, t = data.totals;
  $('note').textContent = data.ready ? `Logs since ${date(data.since, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Reading your logs, a few seconds…';
  const tile = (label, value, sub) => el('div', { className: 'tile' }, el('p', { textContent: label }), el('strong', { textContent: value }), el('small', { textContent: sub }));
  const change = (now, was, name) => (was ? `${now >= was ? '+' : '−'}${Math.abs(Math.round((now / was - 1) * 100))}% vs ${name}` : `none in ${name}`);
  const period = view.days === '0' ? 'All time' : `Last ${view.days} days`;
  $('tiles').replaceChildren(
    tile('Today', short(t.today[m]), `${short(t.yesterday[m])} yesterday`),
    tile('Last 7 days', short(t.week[m]), change(t.week[m], t.weekBefore[m], 'the 7 days before')),
    ...(view.days === '7' ? [] : [tile(period, short(t.range[m]), `${short(t.range.answers)} answers`)]),
    tile('By helpers', t.helpers[m] ? `${(100 * t.helpers[m] / t.range[m]).toFixed(1)}%` : '0%', `subagents, ${period.toLowerCase()}`),
  );
  drawChart(data[view.group], m);
  const share = (rows, name) => { const all = rows.reduce((a, r) => a + r[m], 0); return rows.map((r) => ({ name: name(r.name), value: r[m], text: short(r[m]), tip: `${full(r[m])} tokens, ${(100 * r[m] / (all || 1)).toFixed(1)}%, ${full(r.answers)} answers` })).sort((a, b) => b.value - a.value); };
  bars('models', share(data.models, modelName), 'No tokens in this period.');
  bars('projects', share(data.projects, (n) => n), 'No tokens in this period.');
  const none = { skills: 'No skill used in this period.', commands: 'No command typed in this period.', tools: 'No tool used in this period.', hooks: 'No hook run logged in this period.' };
  for (const k in none) bars(k, data.top[k].map((r) => ({ name: r.name, value: r.count, text: full(r.count), tip: `${full(r.count)} times` })), none[k]);
}

const SHOW = 7, open = new Set();
function bars(id, rows, none) {
  if (!rows.length) { $(id).replaceChildren(el('p', { className: 'none', textContent: none })); return; }
  const max = rows[0].value || 1;
  const ol = el('ol', { className: 'bars' }, ...(open.has(id) ? rows : rows.slice(0, SHOW)).map((r) => {
    const fill = el('i'); fill.style.width = `${Math.max(0.5, 100 * r.value / max)}%`;
    return withTip(el('li', {}, el('span', { className: 'name', textContent: r.name }), el('span', { className: 'track' }, fill), el('span', { className: 'val', textContent: r.text })), r.name, r.tip);
  }));
  const more = rows.length > SHOW ? el('button', { type: 'button', className: 'more', textContent: open.has(id) ? 'Show fewer' : `Show all ${rows.length}`, onclick: () => { open.has(id) ? open.delete(id) : open.add(id); bars(id, rows, none); } }) : null;
  $(id).replaceChildren(ol, ...(more ? [more] : []));
}

function drawChart(rows, m) {
  const weekly = view.group === 'weekly', name = (r) => (weekly ? `Week of ${date(r.date)}` : date(r.date, { weekday: 'short', day: 'numeric', month: 'short' }));
  $('chart-h').textContent = `Tokens per ${weekly ? 'week' : 'day'}`;
  const box = $('chart'), W = Math.max(280, box.clientWidth), H = 220, L = 48, B = 24, T = 18, n = rows.length;
  const peak = Math.max(...rows.map((r) => r[m])), top = niceTop(peak), y = (v) => T + (H - T - B) * (1 - v / top);
  const s = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${$('chart-h').textContent}, highest ${short(peak)}. The table below has every value.` });
  const text = (x, yy, str, anchor, cls = '') => { const e = svg('text', { x, y: yy, 'text-anchor': anchor, class: cls }); e.textContent = str; s.append(e); };
  for (const v of [0, top / 2, top]) { s.append(svg('line', { x1: L, x2: W, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' })); text(L - 8, y(v) + 4, short(v), 'end'); }
  const band = (W - L) / n, w = Math.min(24, Math.max(1, band - 2)), step = Math.ceil(n / Math.max(2, Math.floor((W - L) / 64))), hi = rows.findIndex((r) => r[m] === peak);
  rows.forEach((r, i) => {
    const x = L + band * i + (band - w) / 2, top_ = y(r[m]), h = y(0) - top_, q = Math.min(4, w / 2, h);
    const g = svg('g', { class: 'col' });
    g.append(svg('rect', { x: L + band * i, y: T, width: band, height: H - T - B, class: 'hit' }));
    if (h > 0) g.append(svg('path', { class: 'bar', d: `M${x} ${y(0)}V${top_ + q}q0 ${-q} ${q} ${-q}h${w - 2 * q}q${q} 0 ${q} ${q}V${y(0)}z` }));
    s.append(withTip(g, name(r), `${full(r[m])} tokens, ${full(r.answers)} answers`));
    if ((n - 1 - i) % step === 0) text(Math.min(L + band * (i + 0.5), W - 18), H - 6, date(r.date), 'middle');
  });
  if (peak) text(Math.max(L + 18, Math.min(L + band * (hi + 0.5), W - 18)), y(peak) - 6, short(peak), 'middle', 'peak');
  box.replaceChildren(s);
  $('chart-table').replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, ...[weekly ? 'Week' : 'Day', 'Written by Claude', 'All, with cache', 'Answers'].map((h) => el('th', { textContent: h, scope: 'col' })))),
    el('tbody', {}, ...[...rows].reverse().map((r) => el('tr', {}, ...[name(r), full(r.output), full(r.all), full(r.answers)].map((v) => el('td', { textContent: v })))))));
}
function niceTop(v) { if (!v) return 1000; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 4, 5, 6, 8, 10].map((k) => k * p).find((x) => x >= v); }

function withTip(node, title, text) {
  const tip = $('tip');
  node.addEventListener('pointermove', (e) => {
    tip.replaceChildren(el('b', { textContent: title }), el('span', { textContent: text }));
    tip.hidden = false;
    tip.style.left = `${Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 12)}px`;
  });
  node.addEventListener('pointerleave', () => { tip.hidden = true; });
  return node;
}

let width = 0;
new ResizeObserver(() => { const w = $('chart').clientWidth; if (w !== width) { width = w; if (data) drawChart(data[view.group], view.measure); } }).observe($('chart'));
loadLive();
loadStats();
