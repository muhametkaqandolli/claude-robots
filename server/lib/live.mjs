// Who is running now. Claude Code keeps one small file per running session in ~/.claude/sessions.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homeOf, projectOf, repoBeside, toolLabel } from './logs.mjs';
import { branchOf } from './prs.mjs';

const ASKS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const PERMISSION_MS = 15_000; // a call that hasn't started by then is most likely waiting for a yes
const DONE_MS = 30 * 60_000; // after that a finished session rests
const HELPER_MS = 10 * 60_000; // a helper that wrote nothing for so long was most likely cut off

/** One of working, needs, done, failed, resting, with a few words on what it is doing.
 *  `startedAt`: when Claude Code began to run this session.
 *  `waiting`: the tools that wait for a yes, told by the robots mod; null without it, and then a slow start is a guess. */
export function liveStatus({ status, statusAt, live, now, startedAt = 0, waiting = null }) {
  const pending = [...(live?.pending.values() || [])].filter((p) => p.t >= startedAt && p.of === live.answer); // after a crash or newer work, no answer comes any more
  if (status === 'idle') {
    if (live?.failed) return { state: 'failed', doing: 'Stopped on an error' };
    return now - statusAt < DONE_MS ? { state: 'done', doing: 'Finished. Your turn' } : { state: 'resting', doing: 'Resting' };
  }
  const ask = pending.find((p) => ASKS.has(p.name));
  if (ask) return { state: 'needs', doing: ask.label };
  if (waiting?.length) return { state: 'needs', doing: `Needs your OK: ${pending.find((p) => p.name === waiting[0] && !p.started)?.label ?? toolLabel(waiting[0])}` };
  if (status && status !== 'busy') return { state: 'needs', doing: 'Waiting for you' };
  const last = pending.at(-1);
  if (!waiting && last && live.logsStarts && !pending.some((p) => p.started) && now - last.t > PERMISSION_MS) return { state: 'needs', doing: `May need your OK: ${last.label}` };
  return { state: 'working', doing: last ? last.label : 'Thinking' };
}

/** What still runs in the background of a session whose turn ended, in a few words; null when nothing does. */
function stillRunning(live, startedAt, now) {
  const left = [...live?.background.values() ?? []].filter((b) => b.t >= (startedAt || 0) && now < b.until); // older ones ended with the Claude Code that ran them
  return left.length ? `Still running: ${left[0].label}${left.length > 1 ? `, and ${left.length - 1} more` : ''}` : null;
}

/** The Claude app's own link to one of its sessions; null for a session in a terminal, which has none. */
export const appLink = (hostId) => (/^local_[A-Za-z0-9-]{1,64}$/.test(hostId || '') ? `claude://claude.ai/epitaxy/${hostId}` : null);

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }; // signal 0 only asks

/** A subagent at work, from the small file Claude Code keeps beside its log; null once it finished. */
async function helper(file, f) {
  let meta = {};
  try { meta = JSON.parse(await fs.readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { /* being written, or an older version without it */ }
  if (meta.finished) return null;
  return { id: path.basename(file, '.jsonl'), type: String(meta.agentType || 'helper'), task: String(meta.description || ''), doing: [...f.live.pending.values()].at(-1)?.label ?? 'Thinking' };
}

/** What Claude Code keeps about each running session. */
export async function openSessions(sessionsDir, isAlive = alive) {
  let names = [];
  try { names = await fs.readdir(sessionsDir); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) continue;
    let s;
    try { s = JSON.parse(await fs.readFile(path.join(sessionsDir, n), 'utf8')); } catch { continue; } // being written
    if (s.sessionId && isAlive(s.pid)) out.push(s);
  }
  return out;
}

export async function liveSessions({ sessionsDir, projectsDir, logs, reports, prs, crew, plugins, now = Date.now(), isAlive = alive }) {
  const out = [];
  for (const s of await openSessions(sessionsDir, isAlive)) {
    let live = null;
    const helpers = [];
    for (const [file, f] of logs.files) {
      if (f.session !== s.sessionId) continue;
      if (!f.sub) live = f.live; else if (now - f.mtime < HELPER_MS) { const h = await helper(file, f); if (h) helpers.push(h); }
    }
    const at = s.statusUpdatedAt || s.updatedAt || s.startedAt || now;
    const status = liveStatus({ status: s.status, statusAt: at, live, now, startedAt: s.startedAt, waiting: reports?.waiting(s.sessionId, now) });
    const runs = ['done', 'resting'].includes(status.state) ? stillRunning(live, s.startedAt, now) : null;
    const pr = prs?.get(live?.pr, now) ?? null;
    const key = /^local_[A-Za-z0-9-]{1,64}$/.test(s.hostSessionId || '') ? s.hostSessionId : s.sessionId; // the app's id outlives a /clear
    const reload = await plugins?.since(Math.max(s.startedAt || 0, reports?.loadedAt(s.sessionId) ?? 0), now) ?? [];
    const repo = await repoBeside(s.cwd, projectsDir);
    out.push({ id: s.sessionId, reload, context: reports?.context(s.sessionId, now) ?? null, key, name: crew?.name(key) ?? null, asleep: false, pr, branch: pr?.branch ?? await branchOf(s.cwd), title: s.name || 'New session', project: repo ?? projectOf(s.cwd, projectsDir), home: repo ?? homeOf(s.cwd, projectsDir, path.join(path.dirname(sessionsDir), 'mods')), model: live?.model || null, link: appLink(s.hostSessionId),
      since: at, startedAt: s.startedAt, helpers, step: ['working', 'needs'].includes(status.state) ? live?.steps.now ?? null : null, ...status, waits: !!runs && status.state === 'done', ...(runs && { doing: runs }) }); // a web server runs for days: such a robot rests
  }
  for (const r of await crew?.asleep(out) ?? []) out.push({ ...r, asleep: true, state: 'resting', waits: false, doing: 'Asleep. Click to go on', model: null, branch: null, pr: null, step: null, helpers: [], reload: [], context: null, since: null, startedAt: 0 });
  const order = ['needs', 'failed', 'working', 'done', 'resting'];
  return out.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.asleep - b.asleep || a.startedAt - b.startedAt);
}
