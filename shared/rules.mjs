// The rules that the mod (hooks/) and its server (server/) both go by. Plain JavaScript, as the server runs on Node alone,
// and without Node or `$`, as the mod has no Node. The type check reads the types from the comments.

/** @typedef {import('../types').BoardTask} BoardTask */
/** @typedef {import('../types').BoardDeleted} BoardDeleted */
/** @typedef {import('../types').BoardLevel} BoardLevel */

/** @type {readonly import('../types').BoardStatus[]} */
export const STATUSES = ['todo', 'doing', 'waiting', 'done'];
/** @type {readonly import('../types').BoardKind[]} */
export const KINDS = ['feature', 'fix', 'question', 'setup'];
/** @type {readonly BoardLevel[]} */
export const LEVELS = ['high', 'medium', 'low'];

/** The project of a task that names none. */
export const DEFAULT_PROJECT = 'general';

/** What the Review buttons ask for, and their names: angles of the skill review-project that read the same code. */
export const REVIEWS = /** @type {const} */ ([['bugs security tests', 'Bugs & security'], ['speed simpler', 'Speed & simpler code'], ['design features', 'Design & features'], ['everything', 'Everything']]);

/** The longest brief of a new project, in characters. */
export const BRIEF_MAX = 4000;

// Names and titles

/** One line without characters nobody sees: it goes into prompts, where a line of its own would read like your instruction. @param {string} text */
export const oneLine = (text) => text.replace(/[\s\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\u{e0000}-\u{e007f}]+/gu, ' ').trim();

export const TITLE_MAX = 200;
/** A title as one line of limited length. @param {string} text */
export function titleOf(text) {
  const line = [...oneLine(text)];
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).join('')}…` : line.join('');
}

/**
 * A project name as the board keeps it: a folder's name in small letters ("web-shop", "my app"), or undefined for one it cannot.
 * It goes into prompts, so it is one short line, as a title is.
 * @param {unknown} v
 */
export function asProject(v) {
  if (typeof v !== 'string') return undefined;
  const name = v.trim().toLowerCase();
  return name && name.length <= 100 && oneLine(name) === name && !/^\.|[\\/:*?"<>|]/.test(name) ? name : undefined;
}

// The board's file

/** @template T @param {readonly T[]} all @param {unknown} v @returns {T | undefined} */
const oneOf = (all, v) => all.find((x) => x === v);

/** @param {unknown} v @returns {BoardLevel | null} */
export const asLevel = (v) => oneOf(LEVELS, v) ?? null;

/**
 * Throws on what it would have to leave out: the next change writes the whole board, and that would be gone.
 * @param {unknown} raw
 * @returns {BoardTask[]}
 */
export function normalize(raw) {
  if (!Array.isArray(raw)) throw new Error('It holds no list of tasks.');
  return raw.map((item, i) => {
    const x = /** @type {Record<string, unknown>} */ (item ?? {});
    if (typeof x.id !== 'string' || !x.id) throw new Error(`Task ${i + 1} in its list has no id.`);
    return {
      id: x.id,
      num: typeof x.num === 'number' && Number.isInteger(x.num) && x.num > 0 ? x.num : 0,
      project: asProject(x.project) ?? DEFAULT_PROJECT,
      title: oneLine(String(x.title ?? '')),
      note: String(x.note ?? ''),
      kind: oneOf(KINDS, x.kind) ?? 'feature',
      status: oneOf(STATUSES, x.status) ?? 'todo',
      priority: asLevel(x.priority),
      impact: asLevel(x.impact),
      ref: String(x.ref ?? ''),
      rank: typeof x.rank === 'number' && Number.isFinite(x.rank) ? x.rank : 0,
      created: typeof x.created === 'string' ? x.created : '',
      done_on: typeof x.done_on === 'string' ? x.done_on : null,
    };
  });
}

/**
 * The board's tasks and the last number it gave, which may be that of a task deleted since. Throws on a file it does not understand.
 * @param {string} text
 * @returns {{ tasks: BoardTask[], last: number, deleted: BoardDeleted[], gone: number[] }}
 */
export function readBoard(text) {
  const data = JSON.parse(text);
  const { version = 1, tasks: raw, last: said, deleted, gone } = /** @type {Record<string, unknown>} */ (Array.isArray(data) ? { tasks: data } : data ?? {});
  if (version !== 1) throw new Error('It is in a format this version does not know.');
  const last = typeof said === 'number' && Number.isSafeInteger(said) ? said : 0; // none in a board from before it was kept
  const tasks = numbered(normalize(raw), last);
  return { tasks, last: lastNum(tasks, last), deleted: asDeleted(deleted), gone: (Array.isArray(gone) ? gone : []).filter((n) => Number.isSafeInteger(n)) };
}

/** Unlike a task on the board, a deleted one that makes no sense is left out. @param {unknown} raw @returns {BoardDeleted[]} */
const asDeleted = (raw) => (Array.isArray(raw) ? raw : []).flatMap((x) => {
  try {
    const [task] = normalize([x?.task]);
    return task?.num && Number.isFinite(x.at) ? [{ task, at: x.at }] : [];
  } catch {
    return [];
  }
});

/** @param {readonly BoardTask[]} tasks @param {number} last */
export const lastNum = (tasks, last) => Math.max(0, last, ...tasks.map((t) => t.num));

/** Gives a task with no number, or a number already taken, the next free one, in file order. @param {readonly BoardTask[]} tasks @returns {BoardTask[]} */
export function numbered(tasks, last = 0) {
  const seen = new Set();
  let free = lastNum(tasks, last) + 1;
  return tasks.map((t) => {
    if (t.num && !seen.has(t.num)) {
      seen.add(t.num);
      return t;
    }
    return { ...t, num: free++ };
  });
}

/** @param {BoardLevel | null} v */
const weight = (v) => LEVELS.indexOf(v ?? 'medium'); // no label counts as medium

/** The order of open tasks in a lane, for sort(): priority, impact, then rank. @param {BoardTask} a @param {BoardTask} b */
export const byLabels = (a, b) => weight(a.priority) - weight(b.priority) || weight(a.impact) - weight(b.impact) || a.rank - b.rank;

// Folders

/** With forward slashes, and none at the end. @param {string} path */
export const slashes = (path) => path.replace(/\\/g, '/').replace(/\/+$/, '');

/** Claude Code's folder, and ours in it. `config`: what CLAUDE_CONFIG_DIR says. @param {{ home: string, config?: string | null }} from */
export function claudeFolders({ home, config }) {
  const claudeDir = slashes(config || `${slashes(home)}/.claude`);
  return { claudeDir, own: `${claudeDir}/robots` };
}

/**
 * Where everything is, by the text of `own`/settings.json; without one, or with a broken one, the usual places.
 * @param {string | null} text
 * @param {{ home: string, own: string }} folders
 */
export function placeFrom(text, { home, own }) {
  /** @type {Record<string, unknown>} */
  let set = {};
  try { set = JSON.parse(text ?? '{}') ?? {}; } catch { /* broken */ }
  const at = (/** @type {unknown} */ v, /** @type {string} */ usual) => (typeof v === 'string' && v ? slashes(v) : usual);
  return {
    /** Where the projects are, one folder each. */
    projects: at(set.projects, `${slashes(home)}/projects`),
    /** The file of the task board. */
    board: at(set.board, `${own}/board.json`),
    /** The file with the key that the mod and its server share. */
    key: `${own}/key`,
    /** Whether the panes open by themselves when a session starts. */
    open: set.open !== false,
    /** Whether lights and stars move behind the robots. */
    background: set.background !== false,
  };
}

/** `path` seen from the folder `from`, with forward slashes and without "..". @param {string} from @param {string} path */
export function resolvePath(from, path) {
  const to = path.trim().replace(/\\/g, '/'), full = /^([a-z]:)?\//i.test(to) ? to : `${from.replace(/\\/g, '/')}/${to}`;
  /** @type {string[]} */
  const out = [];
  for (const part of full.split('/')) {
    if (part === '..') out.pop();
    else if (part !== '.' && (part || !out.length)) out.push(part);
  }
  return (/^\/\/[^/]/.test(full) ? '/' : '') + out.join('/'); // a folder on another computer begins with two
}

/** Whether `at` is the folder `dir` or in it. @param {string | null | undefined} at @param {string} dir */
export const within = (at, dir) => `${slashes(at || '')}/`.toLowerCase().startsWith(`${slashes(dir)}/`.toLowerCase());

/** The folder in the projects folder that holds `at`, or ''. @param {string | null | undefined} at @param {string} projectsDir */
export const folderOf = (at, projectsDir) => (at && within(at, projectsDir) ? slashes(at).slice(slashes(projectsDir).length + 1).split('/')[0] ?? '' : '');

/**
 * The repo in the projects folder that the folder beside it is a git worktree of, by its folder's name; undefined for any other
 * folder. Git keeps the link at both ends, and both have to agree: a copied folder still names the repo.
 * @param {string | null | undefined} cwd
 * @param {string} projectsDir
 * @param {{ read: (file: string) => Promise<string>, real: (path: string) => Promise<string> }} disk `real`: the path without links and short names
 */
export async function repoBeside(cwd, projectsDir, { read, real }) {
  const name = cwd && folderOf(resolvePath(projectsDir, cwd), projectsDir);
  if (!name) return undefined;
  const folder = `${slashes(projectsDir)}/${name}`;
  try {
    const git = resolvePath(folder, /^gitdir: (.+)$/m.exec(await read(`${folder}/.git`))?.[1] ?? '');
    const back = resolvePath(git, await read(`${git}/gitdir`));
    // git writes the long path, where ours may be a short one (PROJEC~1) or a link
    const [root, its, own, named] = await Promise.all([projectsDir, git, `${folder}/.git`, back].map(async (p) => slashes(await real(p))));
    if (!root || !its || !own || named?.toLowerCase() !== own.toLowerCase() || !within(its, root)) return undefined;
    const repo = /^([^/]+)\/\.git\/worktrees\/[^/]+$/.exec(its.slice(root.length + 1))?.[1];
    return asProject(repo) && repo;
  } catch {
    return undefined; // a repo of its own, whose .git is a folder, or no repo
  }
}
