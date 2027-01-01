// What you decide about the robots: their names, the board tasks you gave them and their queues. Kept in crew.json.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const OPEN = ['doing', 'todo', 'waiting'];
const LEVELS = ['high', 'medium', 'low'];
const level = (v) => (LEVELS.includes(v) ? v : null);
const weight = (v) => (level(v) ? LEVELS.indexOf(v) : 1); // no label counts as medium

const TITLE_MAX = 200;
/** A title as one line of limited length, without characters nobody sees: it goes into prompts, where a line of its own would read like your instruction. The same characters as in hooks/board.ts. */
export function titleOf(text) {
  const line = [...text.replace(/[\s\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\u{e0000}-\u{e007f}]+/gu, ' ').trim()];
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).join('')}…` : line.join('');
}

/** The board's open tasks, in the order both panes show. Reads the file as hooks/board.ts does, which writes it, and throws where that one does: a test holds the two together. */
function openTasks(text) {
  const d = JSON.parse(text), list = Array.isArray(d) ? d : d?.tasks;
  if (!Array.isArray(list) || ![undefined, 1].includes(d.version) || !list.every((t) => t?.id && typeof t.id === 'string')) throw new Error('Not a board this version knows.');
  const all = list.map((t) => ({
    num: Number.isInteger(t.num) && t.num > 0 ? t.num : 0, project: projectName(t.project) ?? 'general', title: titleOf(String(t.title ?? '')),
    status: t.status === 'done' || OPEN.includes(t.status) ? t.status : 'todo', priority: level(t.priority), impact: level(t.impact), rank: Number.isFinite(t.rank) ? t.rank : 0,
  }));
  const seen = new Set();
  let free = Math.max(0, Number.isSafeInteger(d?.last) ? d.last : 0, ...all.map((t) => t.num)) + 1;
  for (const t of all) { if (!t.num || seen.has(t.num)) t.num = free++; else seen.add(t.num); }
  return all.filter((t) => t.status !== 'done')
    .sort((a, b) => OPEN.indexOf(a.status) - OPEN.indexOf(b.status) || weight(a.priority) - weight(b.priority) || weight(a.impact) - weight(b.impact) || a.rank - b.rank)
    .map(({ rank, ...t }) => t);
}

/** A project name as the board keeps it: a folder's name in small letters, or null for one it cannot. The same as `asProject` in hooks/board.ts. */
export function projectName(v) {
  const name = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return name && name.length <= 100 && titleOf(name) === name && !/^\.|[\\/:*?"<>|]/.test(name) ? name : null;
}

const KEEP_MS = 3 * 24 * 3600e3; // a sleeping robot without a name or a to-do stays so long
const SEEN_MS = 10 * 60_000; // how exactly it is kept when a session last ran

const isMap = (v, holds) => v === undefined || (!!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => !holds || (x !== null && typeof x === holds)));
/** What crew.json holds. Throws when it isn't ours to use: cut off, or not what this server writes. */
function readCrew(text) {
  const d = JSON.parse(text);
  if (!d || !isMap(d) || !['robots', 'queues', 'started'].every((k) => isMap(d[k], 'object')) || !isMap(d.tasks, 'string') || !isMap(d.seen, 'number')) throw new Error('It holds something else.');
  return d;
}

export class Crew {
  #isDamaged = false; // crew.json couldn't be used and is still there
  #file; #board; #robots = new Map(); #tasks = new Map(); #inbox = new Map(); #started = new Map(); #seen = new Map(); #saving = Promise.resolve(); #boardAt = -1; #open = [];

  /** Robot key to its running queue (lib/queue.mjs). Call save() after a change. */
  queues = new Map();

  constructor({ file, board }) { this.#file = file; this.#board = board; }

  async load() {
    try {
      const d = readCrew(await fs.readFile(this.#file, 'utf8'));
      this.#robots = new Map(Object.entries(d.robots || {}));
      this.#tasks = new Map(Object.entries(d.tasks || {}).map(([n, key]) => [Number(n), key]));
      this.queues = new Map(Object.entries(d.queues || {}));
      this.#started = new Map(Object.entries(d.started || {}));
      this.#seen = new Map(Object.entries(d.seen || {}).map(([n, t]) => [Number(n), t]));
    } catch (e) {
      if (e.code === 'ENOENT') return;
      console.error('Reading the names failed:', e.message);
      this.#isDamaged = true;
      await this.#putAside().catch((err) => console.error('Keeping the damaged file failed:', err.message)); // tried again before the first save
    }
  }

  /** Keeps a damaged crew.json under another name, so that no save replaces what it held. */
  async #putAside() {
    if (!this.#isDamaged) return;
    const { dir, name, ext } = path.parse(this.#file), to = path.join(dir, `${name}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 4)}${ext}`);
    await fs.rename(this.#file, to).catch((e) => { if (e.code !== 'ENOENT') throw e; }); // gone meanwhile
    this.#isDamaged = false;
    console.error('The damaged file is kept as', to);
  }

  #save() {
    const text = JSON.stringify({ robots: Object.fromEntries(this.#robots), tasks: Object.fromEntries(this.#tasks), queues: Object.fromEntries(this.queues), started: Object.fromEntries(this.#started), seen: Object.fromEntries(this.#seen) }, null, 1);
    this.#saving = this.#saving.then(async () => { await this.#putAside(); await fs.mkdir(path.dirname(this.#file), { recursive: true }); await fs.writeFile(`${this.#file}.tmp`, text); await fs.rename(`${this.#file}.tmp`, this.#file); }).catch((e) => console.error('Saving the names failed:', e.message));
    return this.#saving;
  }

  save() { return this.#save(); }

  name(key) { return this.#robots.get(key)?.name ?? null; }

  /** Names a robot, which keeps it here however long its session sleeps. An empty name takes the name away. */
  async rename({ key, id, title, project, home, link }, name) {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 30);
    if (clean || link) this.#robots.set(key, { name: clean || null, id, title, project, home, link, seen: Date.now() }); else this.#robots.delete(key);
    await this.#save();
  }

  /** The robots whose session isn't running: the Claude app ends quiet ones when memory is short, and opens them again.
   *  Keeps what is known of the running ones, and forgets those that have slept for days without a name or a to-do. */
  async asleep(running, now = Date.now()) {
    let changed = false;
    for (const { key, id, title, project, home, link } of running) {
      const r = this.#robots.get(key), is = { id, title, project, home, link };
      if (!r && !link) continue; // one in a terminal can't be opened again
      if (r && now - (r.seen ?? 0) < SEEN_MS && Object.keys(is).every((k) => r[k] === is[k])) continue;
      this.#robots.set(key, { name: null, ...r, ...is, seen: now }); changed = true;
    }
    const given = new Set(this.#tasks.values()), out = [];
    for (const [key, { seen = now, ...r }] of this.#robots) {
      if (!r.link || running.some((s) => s.key === key)) continue;
      if (r.name || given.has(key) || now - seen < KEEP_MS) out.push({ key, ...r }); else { this.#robots.delete(key); changed = true; }
    }
    if (changed) await this.#save();
    return out;
  }

  /** A robot whose session was archived or deleted: its to-dos go back to the list. */
  async letGo(key) {
    for (const [num, k] of this.#tasks) if (k === key) this.#tasks.delete(num);
    for (const m of [this.#robots, this.queues, this.#started]) m.delete(key);
    await this.#save();
  }

  /** The open tasks of the board, each with the robot it was given to. Only ever reads the board. */
  async tasks() {
    try {
      const { mtimeMs } = await fs.stat(this.#board);
      if (mtimeMs !== this.#boardAt) {
        this.#open = openTasks(await fs.readFile(this.#board, 'utf8'));
        this.#boardAt = mtimeMs;
        const done = [...this.#tasks.keys()].filter((n) => !this.#open.some((t) => t.num === n));
        if (done.length) { done.forEach((n) => { this.#tasks.delete(n); this.#seen.delete(n); }); await this.#save(); }
      }
    } catch (e) { if (e.code === 'ENOENT') this.#open = []; } // half written, or not a board we know: the last good one stands
    return this.#open.map((t) => ({ ...t, robot: this.#tasks.get(t.num) ?? null }));
  }

  async assign(num, key, now = Date.now()) {
    this.#seen.set(num, now); // your choice stands against anything older in the logs
    if (key) this.#tasks.set(num, key); else this.#tasks.delete(num);
    await this.#save();
  }

  /** The task you started last on this robot: { num, at, got }, `got` once its session took the prompt. */
  started(key) { return this.#started.get(key) ?? null; }
  async start(key, num, now = Date.now()) { this.#started.set(key, { num, at: now, got: 0 }); await this.#save(); }
  async took(key, now = Date.now()) { const s = this.#started.get(key); if (s && !s.got) { s.got = now; await this.#save(); } }

  /** A session that moved a task of its project to doing itself has that task, as if you had started it here. `picked`: from the logs, each used once. */
  async pick(picked, sessions) {
    let changed = false;
    for (const [num, { t, session }] of [...picked].sort((a, b) => a[1].t - b[1].t)) {
      if (t <= (this.#seen.get(num) ?? 0)) continue;
      const s = sessions.find((x) => x.id === session), task = this.#open.find((x) => x.num === num && x.status === 'doing');
      if (!s || !task || !fits(task, s)) continue;
      this.#seen.set(num, t); this.#tasks.set(num, s.key); changed = true;
      if (this.#started.get(s.key)?.num !== num) this.#started.set(s.key, { num, at: t, got: t });
    }
    if (changed) await this.#save();
  }

  /** The session's own word on how its task stands: { outcome, note }. It counts until the session works again (goesOn). */
  async say(key, num, outcome, note) {
    const s = this.#started.get(key);
    this.#started.set(key, { ...(s?.num === num ? s : { num, at: 0, got: 1 }), said: { outcome, note, ended: false } });
    await this.#save();
  }
  /** Forgets what a session said once it works on after that turn. */
  async goesOn(sessions) {
    let changed = false;
    for (const x of sessions) {
      const s = this.#started.get(x.key);
      if (!s?.said) continue;
      if (x.state !== 'working' && x.state !== 'needs') { if (!s.said.ended) changed = s.said.ended = true; } else if (s.said.ended && x.state === 'working') { delete s.said; changed = true; }
    }
    if (changed) await this.#save();
  }

  /** Leaves a prompt for a session; its own mod fetches it with the next report. */
  send(id, text, now = Date.now()) { this.#inbox.set(id, { id: randomUUID(), text, t: now }); }

  /** Whether a prompt is on its way to a session. It is kept nowhere else, so a server that stops now loses it. */
  isHanding(now = Date.now()) { return [...this.#inbox.values()].some((p) => now - p.t <= FETCH_MS); }

  /** The prompt left for this session, { id, text }, while it is fresh. An answer can get lost, so it is offered until its mod confirms it. */
  offer(id, now = Date.now()) {
    const m = this.#inbox.get(id);
    return m && now - m.t < FETCH_MS ? { id: m.id, text: m.text } : null;
  }

  /** Its mod took the prompt with this id, also when it says so late. False when that one isn't left here (any more). */
  confirm(id, took) { return this.#inbox.get(id)?.id === took && this.#inbox.delete(id); }

  /** The same prompt for a mod before 0.5.2, which confirms nothing and would run it twice: handed out once. */
  collect(id, now = Date.now()) {
    const m = this.offer(id, now);
    this.#inbox.delete(id);
    return m;
  }
}

/** A task belongs to the sessions that run in its project's own folder: that folder decides the CLAUDE.md and the code. */
export const fits = (task, session) => task.project.toLowerCase() === session.home?.toLowerCase();

const FETCH_MS = 30_000; // a prompt nobody fetched by then is lost (offer), and Start comes back
const BEGIN_MS = 10_000; // from the prompt to the first sign of work

/** The task a robot is on, { num, at, got, said }, or null. `robotTasks`: all open tasks of that robot. */
export function onTask({ started, queue, robotTasks }) {
  if (queue?.current != null) return { num: queue.current, at: queue.sentAt, got: queue.sentAt, said: queue.how ? { outcome: queue.how, note: queue.note } : undefined };
  if (started && robotTasks.some((t) => t.num === started.num)) return started;
  const doing = robotTasks.filter((t) => t.status === 'doing');
  return doing.length === 1 ? { num: doing[0].num, at: 0, got: 1 } : null; // started by hand: the only one in progress
}

const SAID = { finished: 'finished', needs_you: 'asks', waiting: 'waiting' };
export const OUTCOMES = Object.keys(SAID);

/** What a robot's task is up to: its status on the board, and what its session does with it right now. */
export function nowOf(task, { session, started, queue, robotTasks, now = Date.now() }) {
  if (!session || session.asleep) return task.status;
  const its = onTask({ started, queue, robotTasks });
  if (its?.num !== task.num) return task.status;
  if (!its.got) return now - its.at < FETCH_MS ? 'sent' : task.status;
  if (session.state === 'working' || session.state === 'needs') return session.state;
  if (its.said) return SAID[its.said.outcome];
  if (now - its.got < BEGIN_MS) return 'sent';
  if (task.status === 'waiting' || session.waits) return 'waiting';
  return session.state === 'failed' ? 'failed' : 'paused';
}

const REPORT = `Last thing before you end your turn, call the tool mcp__robots__queue_task once, so that the pane shows how the task stands: "finished" (done and checked, or its pull request only waits for my approval), "waiting" (for something other than me, such as CI or another person) or "needs_you" (you need my answer), each with a few words why. Call it again when that changes.`;

export const taskPrompt = (t) => `I pressed Start on this task in the Robots pane. Work on task #${t.num} of the ${t.project} board: ${t.title}

Read the task and its note on the board first and move it to doing, then follow the project's own CLAUDE.md.
${REPORT}`;

/** What the Review buttons ask for: angles of the skill review-project that read the same code. The pane has the same list. */
export const REVIEWS = ['bugs security tests', 'speed simpler', 'design features', 'everything'];

export const reviewPrompt = (angle, project, skill) => `I pressed Review in the Robots pane: review this project (${project}) for "${angle.replaceAll(' ', ', ')}".

Use the skill robots:review-project with the argument "${angle}". If this session doesn't have it, read ${skill} and follow it. It only adds up to 10 to-dos to the board and changes no code.`;

export const goOnPrompt = (t) => `I pressed Continue in the Robots pane, for task #${t.num} of the ${t.project} board: ${t.title}

Go on where you stopped; don't start it over. If you haven't worked on it in this session, read the task and its note on the board first. If there is nothing you can do right now, only say what it waits for.
${REPORT}`;
