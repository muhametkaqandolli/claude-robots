// A robot's queue: it works through the to-dos it was given, one at a time. The next one starts only when the
// session said the last one is finished (or the board says so), never just because it went quiet.
const IDLE_MS = 5000; // quiet for so long before the next task goes in
const START_MS = 60_000; // a prompt that started nothing by then got lost
const LOOK_MS = 60_000; // how often a queue notes that its session is awake
const GONE_MS = 120_000; // a closed session ends its queue
const AWAY_MS = 3600_000; // so does a long sleep, of the session or the computer, so that opening it days later starts nothing
const STUCK_MS = 60_000; // tell the person after so long, once per stop

/** The plan limit that is nearly used up, if any: a queue stops there, and the robots mod asks once more.
 *  `anyway`: the limits the person lets a queue run past, each until its reset. */
export function tightLimit(l, anyway, now) {
  if (l?.week && l.week.pct >= 90 && !(anyway?.weekly > now)) return { name: 'weekly', ...l.week };
  if (l?.five && l.five.pct >= 80 && !(anyway?.['5-hour'] > now)) return { name: '5-hour', ...l.five };
  return null;
}

export const newQueue = () => ({ current: null, sentAt: 0, began: false, past: [], note: null, how: null, asked: false, quietAt: null, told: false, awakeAt: null });

/** What waits in this queue: the robot's open tasks that nobody else is needed for and that it hasn't had yet. */
export const waitingIn = (q, tasks) => tasks.filter((t) => t.status !== 'waiting' && t.num !== q.current && !q.past.includes(t.num));

/** The session's own word on its task: "finished", "waiting" or "needs_you". False when no task of a queue runs there. */
export function outcome(q, { how, note }) {
  if (!q || q.current === null) return false;
  if (how === 'finished') finish(q); else { q.how = how; q.note = note || (how === 'waiting' ? 'It waits for something' : 'It needs you'); q.asked = true; q.told = false; q.quietAt = null; }
  return true;
}

/** The limit that holds this queue back right now, if any. */
export const heldBy = (q, limits, now) => (q.current === null ? tightLimit(limits, q.anyway, now) : null);

/** "Run anyway": past the limit that holds the queue, until that one resets. The other limit still counts. */
export function runAnyway(q, limits, now) {
  const held = heldBy(q, limits, now);
  if (held) { q.anyway = { ...q.anyway, [held.name]: Date.parse(held.resetsAt) }; q.note = null; }
}

export function finish(q) { q.past.push(q.current); Object.assign(q, { current: null, began: false, note: null, how: null, asked: false, quietAt: null, told: false }); }

/** One look at a queue. Changes it, and returns what to do: { send: task }, { stuck: text }, { end: text } or null.
 *  `tasks`: the open board tasks of this robot; `listens`: whether its mod reports. */
export function step(q, { session, tasks, limits, listens, now }) {
  q.awakeAt ??= now;
  if (now - q.awakeAt > (session ? AWAY_MS : GONE_MS)) return { end: session ? 'it stood still for over an hour. Start it again when you like' : 'its session was closed' };
  if (!session || session.asleep) return null;
  if (now - q.awakeAt >= LOOK_MS) q.awakeAt = now;
  if (session.state === 'working') { if (q.current !== null) { q.began = true; if (!q.asked) q.note = q.how = null; } q.quietAt = null; q.told = false; return null; }
  if (session.state === 'needs') { if (q.current !== null) q.began = true; q.quietAt = null; return null; } // the robot itself says so
  if (now - session.since < IDLE_MS) return null;
  q.asked = false; // its turn is over: the reason it gave stands until it works again

  if (q.current !== null) {
    const t = tasks.find((x) => x.num === q.current);
    if (q.began && (!t || t.status === 'waiting')) finish(q); // the board says it: done, or waits for someone else
    else {
      if (!q.began && now - q.sentAt < START_MS) return null;
      if (q.began && session.waits && !q.note) return null; // something it started still runs, and wakes it up
      q.note ??= !q.began ? 'The task did not start' : session.state === 'failed' ? 'Stopped on an error' : 'Stopped without saying it is finished';
      q.quietAt ??= now;
      if (q.told || now - q.quietAt < STUCK_MS) return null;
      q.told = true;
      return { stuck: `the queue waits at #${q.current}: ${q.note}` };
    }
  }
  const next = waitingIn(q, tasks)[0];
  if (!next) return { end: `${q.past.length} task${q.past.length === 1 ? '' : 's'} finished` };
  const tight = tightLimit(limits, q.anyway, now);
  if (tight) { q.note = `Your ${tight.name} limit is ${Math.round(tight.pct)}% used. Goes on after it resets`; return null; }
  if (!listens) { q.note = 'Its session does not answer'; return null; }
  Object.assign(q, { current: next.num, sentAt: now, began: false, note: null, how: null, quietAt: null, told: false });
  return { send: next };
}

export const queuePrompt = (t) => `Task #${t.num} of the ${t.project} board, from the queue I started on this robot in the Robots pane: ${t.title}

Read the task and its note on the board first and move it to doing, then follow the project's own CLAUDE.md. Start from the project's up-to-date main branch, on a branch of its own.
Whatever needs my yes still needs it: the queue approves nothing. A pull request that is ready and only waits for my approval counts as finished.
When you are finished, or can't go on without me, call the tool mcp__robots__queue_task once with the outcome. The queue starts the next task only after "finished", so never say it for work that failed or isn't checked.`;
