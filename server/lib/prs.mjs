// Pull requests and their CI, read through the GitHub CLI and its login. Only ever reads.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const FIELDS = 'number,state,isDraft,url,title,headRefName,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,mergedAt,closedAt';
const BAD = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
const MOVING_MS = 30_000, STILL_MS = 120_000, OVER_MS = 600_000, FORGET_MS = 3600e3;

const gh = (repo, number) => new Promise((resolve, reject) => {
  execFile('gh', ['pr', 'view', String(number), '--repo', repo, '--json', FIELDS], { timeout: 15_000, windowsHide: true, maxBuffer: 8e6 }, (e, out) => (e ? reject(e) : resolve(JSON.parse(out))));
});

/** The checks that count: the newest run of each, as a re-run or a second trigger leaves the old one in the list. */
export function checks(rollup) {
  const newest = new Map();
  for (const c of rollup || []) {
    const key = `${c.workflowName || ''}/${c.name || c.context}`, old = newest.get(key);
    if (!old || (c.startedAt || '') >= (old.startedAt || '')) newest.set(key, c);
  }
  const all = [...newest.values()], result = (c) => c.conclusion || (c.state === 'PENDING' || c.state === 'EXPECTED' ? '' : c.state) || '';
  return { of: all.length, running: all.filter((c) => !result(c)).length, failed: all.filter((c) => BAD.has(result(c))).map((c) => c.name || c.context) };
}

/** What a PR waits for, most pressing first: { tone: good | busy | warning | critical | quiet, text }. */
export function verdict(pr) {
  if (pr.state === 'MERGED') return { tone: 'good', text: 'merged' };
  if (pr.state === 'CLOSED') return { tone: 'quiet', text: 'closed' };
  const c = checks(pr.statusCheckRollup);
  if (c.failed.length) return { tone: 'critical', text: `CI failed: ${c.failed[0]}${c.failed.length > 1 ? ` and ${c.failed.length - 1} more` : ''}` };
  if (pr.mergeable === 'CONFLICTING') return { tone: 'critical', text: 'has a merge conflict' };
  if (c.running) return { tone: 'busy', text: `CI running, ${c.of - c.running} of ${c.of} done` };
  const ci = c.of ? 'CI green' : 'no CI';
  if (pr.isDraft) return { tone: 'quiet', text: `draft, ${ci}` };
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return { tone: 'warning', text: `changes requested, ${ci}` };
  if (pr.reviewDecision === 'REVIEW_REQUIRED') return { tone: 'warning', text: `needs a review, ${ci}` };
  if (pr.mergeable !== 'MERGEABLE' || pr.mergeStateStatus === 'UNKNOWN') return { tone: 'busy', text: `${ci}, GitHub still checks for conflicts` };
  if (pr.mergeStateStatus === 'BLOCKED') return { tone: 'warning', text: `blocked by a rule on GitHub, ${ci}` };
  if (pr.mergeStateStatus === 'BEHIND') return { tone: 'warning', text: `needs an update from its base branch, ${ci}` };
  return { tone: c.of ? 'good' : 'warning', text: `ready to merge, ${ci}` };
}

export class Prs {
  #known = new Map(); // "owner/repo#1" -> { next, asking, pr }
  #read;
  constructor(read = gh) { this.#read = read; }

  /** The PR as last read, or null while unknown and an hour after it was merged or closed. Reads it again when due. */
  get(link, now = Date.now()) {
    if (!link) return null;
    const key = `${link.repo}#${link.number}`;
    let k = this.#known.get(key);
    if (!k) this.#known.set(key, k = { next: 0, asking: null, pr: null, failed: false });
    if (!k.asking && now >= k.next) k.asking = this.#refresh(link, k, now);
    if (!k.pr || (k.pr.over && now - k.pr.over > FORGET_MS)) return null;
    const { over, ...pr } = k.pr;
    return pr;
  }

  /** Resolves when nothing is being read; for the tests. */
  settled() { return Promise.all([...this.#known.values()].map((k) => k.asking)); }

  async #refresh({ repo, number }, k, now) {
    try {
      const p = await this.#read(repo, number), v = verdict(p);
      const over = Date.parse(p.mergedAt || p.closedAt) || null;
      k.pr = { repo, number, url: `https://github.com/${repo}/pull/${number}`, branch: p.headRefName, ...v, over };
      k.next = now + (over ? OVER_MS : v.tone === 'busy' ? MOVING_MS : STILL_MS);
      k.failed = false;
    } catch (e) {
      if (!k.failed) console.error(`Reading ${repo}#${number} failed:`, e.message.split('\n')[0]);
      k.failed = true;
      k.pr = k.pr?.over ? k.pr : { repo, number, url: `https://github.com/${repo}/pull/${number}`, branch: null, tone: 'quiet', text: 'state unknown, GitHub did not answer', over: null };
      k.next = now + STILL_MS;
    } finally { k.asking = null; }
  }
}

/** The link in a log line, or null when it isn't a GitHub one. */
export const prLink = (o) => (/^[\w.-]+\/[\w.-]+$/.test(o.prRepository || '') && Number.isInteger(o.prNumber) && o.prNumber > 0 && String(o.prUrl).startsWith('https://github.com/') ? { repo: o.prRepository, number: o.prNumber } : null);

/** The branch checked out in `dir` or a folder above it; null for main, master, no branch and no repo. */
export async function branchOf(dir) {
  for (let d = dir; d; d = path.dirname(d) === d ? null : path.dirname(d)) {
    try {
      let git = path.join(d, '.git');
      if ((await fs.stat(git)).isFile()) git = path.resolve(d, /^gitdir: (.+)$/m.exec(await fs.readFile(git, 'utf8'))[1].trim()); // a worktree
      const name = /^ref: refs\/heads\/(.+)$/m.exec(await fs.readFile(path.join(git, 'HEAD'), 'utf8'))?.[1].trim();
      return !name || name === 'main' || name === 'master' ? null : name;
    } catch (e) { if (e.code !== 'ENOENT') return null; }
  }
  return null;
}
