// What you decide about the robots: their names, the board tasks you gave them and their queues. Kept in crew.json.
import fs from 'node:fs/promises';
import path from 'node:path';

const OPEN = ['doing', 'todo', 'waiting'];
const LEVELS = ['high', 'medium', 'low'];
const level = (v) => (LEVELS.includes(v) ? v : null);
const weight = (v) => (level(v) ? LEVELS.indexOf(v) : 1); // no label counts as medium

export class Crew {
  #file; #board; #robots = new Map(); #tasks = new Map(); #inbox = new Map(); #started = new Map(); #seen = new Map(); #saving = Promise.resolve(); #boardAt = -1; #open = [];

  /** Robot key to its running queue (lib/queue.mjs). Call save() after a change. */
  queues = new Map();

  constructor({ file, board }) { this.#file = file; this.#board = board; }

  async load() {
    try {
      const d = JSON.parse(await fs.readFile(this.#file, 'utf8'));
      this.#robots = new Map(Object.entries(d.robots || {}));
      this.#tasks = new Map(Object.entries(d.tasks || {}).map(([n, key]) => [Number(n), key]));
      this.queues = new Map(Object.entries(d.queues || {}));
      this.#started = new Map(Object.entries(d.started || {}));
      this.#seen = new Map(Object.entries(d.seen || {}).map(([n, t]) => [Number(n), t]));
    } catch (e) { if (e.code !== 'ENOENT') console.error('Reading the names failed:', e.message); }
  }

  #save() {
    const text = JSON.stringify({ robots: Object.fromEntries(this.#robots), tasks: Object.fromEntries(this.#tasks), queues: Object.fromEntries(this.queues), started: Object.fromEntries(this.#started), seen: Object.fromEntries(this.#seen) }, null, 1);
    this.#saving = this.#saving.then(async () => { await fs.mkdir(path.dirname(this.#file), { recursive: true }); await fs.writeFile(`${this.#file}.tmp`, text); await fs.rename(`${this.#file}.tmp`, this.#file); }).catch((e) => console.error('Saving the names failed:', e.message));
    return this.#saving;
  }

  save() { return this.#save(); }

  name(key) { return this.#robots.get(key)?.name ?? null; }

  /** Names the robot of a running session, which keeps it here when the session isn't running. An empty name lets it go. */
  async rename({ key, id, title, project, home, link }, name) {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 30);
    if (clean) this.#robots.set(key, { name: clean, id, title, project, home, link }); else this.#robots.delete(key);
    await this.#save();
  }

  /** Named robots whose session isn't among the running ones; keeps what is known of the running ones up to date. */
  async asleep(running) {
    let changed = false;
    for (const s of running) {
      const r = this.#robots.get(s.key);
      if (r && ['id', 'title', 'project', 'home', 'link'].some((k) => r[k] !== s[k])) { Object.assign(r, { id: s.id, title: s.title, project: s.project, home: s.home, link: s.link }); changed = true; }
    }
    if (changed) await this.#save();
    return [...this.#robots].filter(([key, r]) => r.link && !running.some((s) => s.key === key)).map(([key, r]) => ({ key, home: r.project, ...r })); // one kept by an older version has no home yet
  }

  /** The open tasks of the board, each with the robot it was given to. Only ever reads the board. */
  async tasks() {
    try {
      const { mtimeMs } = await fs.stat(this.#board);
      if (mtimeMs !== this.#boardAt) {
        const all = JSON.parse(await fs.readFile(this.#board, 'utf8')).tasks.filter((t) => Number.isInteger(t?.num) && typeof t.title === 'string');
        this.#open = all.filter((t) => OPEN.includes(t.status)).sort((a, b) => OPEN.indexOf(a.status) - OPEN.indexOf(b.status) || weight(a.priority) - weight(b.priority) || weight(a.impact) - weight(b.impact) || a.rank - b.rank)
          .map(({ num, project, title, status, priority, impact }) => ({ num, project: project || 'general', title, status, priority: level(priority), impact: level(impact) }));
        this.#boardAt = mtimeMs;
        const done = [...this.#tasks.keys()].filter((n) => !this.#open.some((t) => t.num === n));
        if (done.length) { done.forEach((n) => { this.#tasks.delete(n); this.#seen.delete(n); }); await this.#save(); }
      }
    } catch (e) { if (e.code === 'ENOENT') this.#open = []; } // half written: the last good one stands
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
  send(id, text, now = Date.now()) { this.#inbox.set(id, { text, t: now }); }

  /** The prompt left for this session, handed out once and only while it is fresh. */
  collect(id, now = Date.now()) {
    const m = this.#inbox.get(id);
    this.#inbox.delete(id);
    return m && now - m.t < 30_000 ? m.text : null;
  }
}

/** A task belongs to the sessions that run in its project's own folder: that folder decides the CLAUDE.md and the code. */
export const fits = (task, session) => task.project.toLowerCase() === session.home?.toLowerCase();

const FETCH_MS = 30_000; // a prompt nobody fetched by then is lost (collect), and Start comes back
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

/** What a Review can look for; the skill `review-project` of the robots mod says how. */
/** What the Review buttons ask for: angles of the skill review-project that read the same code. The pane has the same list. */
export const REVIEWS = ['bugs security tests', 'speed simpler', 'design features', 'everything'];

export const reviewPrompt = (angle, project, skill) => `I pressed Review in the Robots pane: review this project (${project}) for "${angle.replaceAll(' ', ', ')}".

Use the skill robots:review-project with the argument "${angle}". If this session doesn't have it, read ${skill} and follow it. It only adds up to 10 to-dos to the board and changes no code.`;

export const goOnPrompt = (t) => `I pressed Continue in the Robots pane, for task #${t.num} of the ${t.project} board: ${t.title}

Go on where you stopped; don't start it over. If you haven't worked on it in this session, read the task and its note on the board first. If there is nothing you can do right now, only say what it waits for.
${REPORT}`;
