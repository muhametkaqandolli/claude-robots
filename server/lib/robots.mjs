// The running robots, each with its tasks and its queue: what the pane and the page show, and what moves the queues on.
import path from 'node:path';
import { fits, nowOf, onTask } from './crew.mjs';
import { liveSessions } from './live.mjs';
import { heldBy, queuePrompt, step, waitingIn } from './queue.mjs';

const SHARE_MS = 2000; // as often as the server looks at the logs

export function robotsView({ claudeDir, projectsDir, logs, reports, prs, crew, plugins, alerts }) {
  const sessionsDir = path.join(claudeDir, 'sessions');
  let list = null; // { at, changes, sessions }
  /** The sessions as they are now. */
  const running = () => { list = { at: Date.now(), changes: reports.changes, sessions: liveSessions({ sessionsDir, projectsDir, logs, reports, prs, crew, plugins }) }; return list.sessions; };
  /** The same list for everyone who only looks, until the next look at the logs, a report with news or a change made here. Whoever decides something asks running(). */
  const shown = () => (list?.changes === reports.changes && Date.now() - list.at < SHARE_MS ? list.sessions : running());
  /** Something changed here: the next one who looks gets a new list. */
  const changed = () => { list = null; };
  /** The open tasks. One given to a robot of another project counts as given to nobody. */
  const tasksFor = async (sessions) => (await crew.tasks()).map((t) => { const s = sessions.find((x) => x.key === t.robot); return s && !fits(t, s) ? { ...t, robot: null } : t; });
  /** A robot's queue as the pane shows it, or null. */
  const queueOf = (key, sessions, tasks) => {
    const q = crew.queues.get(key);
    if (!q) return null;
    const isAsleep = sessions.find((s) => s.key === key)?.asleep;
    return { current: q.current, left: waitingIn(q, tasks.filter((t) => t.robot === key)).length, done: q.past.length, held: heldBy(q, reports.limits(), Date.now())?.resetsAt ?? null, note: q.note ?? (isAsleep ? 'Its session sleeps. Open it within an hour, and it goes on' : null) };
  };
  /** Its own word on its task, once its turn ended. */
  const saidBy = (s, tasks) => (['done', 'resting'].includes(s.state) && !s.asleep ? onTask({ started: crew.started(s.key), queue: crew.queues.get(s.key), robotTasks: tasks.filter((t) => t.robot === s.key) })?.said?.outcome : null);
  /** That word counts first; without one, what still runs in its background. */
  const waitsFor = (s, tasks) => { const word = saidBy(s, tasks); return word === 'waiting' ? { waits: true, doing: s.waits ? s.doing : 'Waiting. Nothing for you to do' } : word && s.waits ? { waits: false, doing: 'Finished. Your turn' } : {}; };
  /** A task with what its robot does with it now, and why. */
  const taskNow = (t, sessions, tasks) => {
    const started = crew.started(t.robot), now = nowOf(t, { session: sessions.find((s) => s.key === t.robot), started, queue: crew.queues.get(t.robot), robotTasks: tasks.filter((x) => x.robot === t.robot) });
    return { ...t, now, why: ['asks', 'waiting', 'finished'].includes(now) && started?.num === t.num ? started.said?.note ?? null : null };
  };
  /** The sessions and tasks as the pane shows them, each robot with its queue. */
  const state = async () => {
    const sessions = await shown(), tasks = await tasksFor(sessions);
    return { sessions: sessions.map((s) => ({ ...s, queue: queueOf(s.key, sessions, tasks), ...waitsFor(s, tasks) })), tasks: tasks.map((t) => taskNow(t, sessions, tasks)) };
  };
  /** Moves every queue on; returns the new alerts. */
  const runQueues = async (sessions) => {
    if (!crew.queues.size) return [];
    const tasks = await tasksFor(sessions), fresh = [], before = JSON.stringify([...crew.queues]);
    for (const [key, q] of crew.queues) {
      const session = sessions.find((s) => s.key === key), name = session?.name || session?.project || crew.name(key) || 'A robot';
      const did = step(q, { session, tasks: tasks.filter((t) => t.robot === key), limits: reports.limits(), listens: !!session && reports.waiting(session.id) !== null, now: Date.now() });
      if (did?.send) crew.send(session.id, queuePrompt(did.send));
      if (did?.stuck) fresh.push(alerts.say('needs', session.id, `${name}: ${did.stuck}`));
      if (did?.end) { crew.queues.delete(key); fresh.push(alerts.say('done', session?.id ?? null, `${name}: the queue ended, ${did.end}`)); }
    }
    if (JSON.stringify([...crew.queues]) !== before) await crew.save();
    return fresh;
  };
  return { running, shown, changed, state, tasksFor, runQueues };
}
