import type { BoardDeleted, BoardEffect, BoardKind, BoardLevel, BoardStatus, BoardTask } from '../types'

export const STATUSES: readonly BoardStatus[] = ['todo', 'doing', 'waiting', 'done']
export const KINDS: readonly BoardKind[] = ['feature', 'fix', 'question', 'setup']

export const LEVELS: readonly BoardLevel[] = ['high', 'medium', 'low']

export const STATUS_NAME: Record<BoardStatus, string> = {
  todo: 'To do',
  doing: 'Doing',
  waiting: 'Waiting',
  done: 'Done',
}
export const KIND_TAG: Record<BoardKind, string> = {
  feature: 'FEAT',
  fix: 'FIX',
  question: 'ASK',
  setup: 'SETUP',
}

/** The project of a task that names none. */
export const DEFAULT_PROJECT = 'general'

/** A project name as the board keeps it: a folder's name in small letters ("web-shop", "my app"), or undefined for one it cannot.
 *  It goes into prompts, so it is one short line, as a title is. The same as `projectName` in server/lib/crew.mjs. */
export function asProject(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const name = v.trim().toLowerCase()
  return name && name.length <= 100 && oneLine(name) === name && !/^\.|[\\/:*?"<>|]/.test(name) ? name : undefined
}

/**
 * The project a session works on: the folder in the projects folder it started in, a worktree inside
 * one included, or "mods" for ~/.claude/mods; undefined for the projects folder itself or anywhere else.
 */
export function homeProject(root: string, projectsDir: string): string | undefined {
  const at = root.replace(/\\/g, '/')
  if (/\/\.claude\/mods(\/|$)/i.test(at)) return 'mods'
  const dir = `${projectsDir}/`
  return at.toLowerCase().startsWith(dir.toLowerCase()) ? asProject(at.slice(dir.length).split('/')[0]) : undefined
}

/** `path` seen from the folder `from`, with forward slashes and without "..". */
export function resolvePath(from: string, path: string): string {
  const to = path.trim().replace(/\\/g, '/'), out: string[] = []
  for (const part of (/^([a-z]:)?\//i.test(to) ? to : `${from.replace(/\\/g, '/')}/${to}`).split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && (part || !out.length)) out.push(part)
  }
  return out.join('/')
}

/** The projects on the board, by name, with the session's own even before its first task. */
export const projects = (tasks: readonly BoardTask[], home?: string | null) =>
  [...new Set([...tasks.map(t => t.project), ...(home ? [home] : [])])].sort()

export const inProject = (tasks: readonly BoardTask[], project: string) => tasks.filter(t => t.project === project)

/** The project to show: the one picked while it is still there, else the session's own, else general, else the first. */
export function pickProject(tasks: readonly BoardTask[], picked: string | null, home?: string | null): string {
  const names = projects(tasks, home)
  if (picked && names.includes(picked)) return picked
  if (home) return home
  return names.includes(DEFAULT_PROJECT) ? DEFAULT_PROJECT : names[0] ?? DEFAULT_PROJECT
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

export const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const fmtDay = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number)
  return m && d ? `${d} ${MONTHS[m - 1]}` : iso
}

const isStatus = (v: unknown): v is BoardStatus => STATUSES.includes(v as BoardStatus)
const isKind = (v: unknown): v is BoardKind => KINDS.includes(v as BoardKind)

export const asLevel = (v: unknown): BoardLevel | null => (LEVELS.includes(v as BoardLevel) ? (v as BoardLevel) : null)

export const TITLE_MAX = 200
/** One line without characters nobody sees, as a title goes into prompts. The same characters as in server/lib/crew.mjs. */
export const oneLine = (text: string) => text.replace(/[\s\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\u{e0000}-\u{e007f}]+/gu, ' ').trim()
export const isTooLong = (title: string) => [...title].length > TITLE_MAX

/** Throws on what it would have to leave out: the next change writes the whole board, and that would be gone. */
export function normalize(raw: unknown): BoardTask[] {
  if (!Array.isArray(raw)) throw new Error('It holds no list of tasks.')
  return raw.map((item, i) => {
    const x = (item ?? {}) as Record<string, unknown>
    if (typeof x.id !== 'string' || !x.id) throw new Error(`Task ${i + 1} in its list has no id.`)
    return {
      id: x.id,
      num: typeof x.num === 'number' && Number.isInteger(x.num) && x.num > 0 ? x.num : 0,
      project: asProject(x.project) ?? DEFAULT_PROJECT,
      title: oneLine(String(x.title ?? '')),
      note: String(x.note ?? ''),
      kind: isKind(x.kind) ? x.kind : 'feature',
      status: isStatus(x.status) ? x.status : 'todo',
      priority: asLevel(x.priority),
      impact: asLevel(x.impact),
      ref: String(x.ref ?? ''),
      rank: typeof x.rank === 'number' && Number.isFinite(x.rank) ? x.rank : 0,
      created: typeof x.created === 'string' ? x.created : '',
      done_on: typeof x.done_on === 'string' ? x.done_on : null,
    }
  })
}

/** The board's tasks and the last number it gave, which may be that of a task deleted since. Throws on a file it does not understand. */
export function readBoard(text: string): { tasks: BoardTask[]; last: number; deleted: BoardDeleted[]; gone: number[] } {
  const data: unknown = JSON.parse(text)
  const { version = 1, tasks: raw, last: said, deleted, gone } = (Array.isArray(data) ? { tasks: data } : (data ?? {})) as { version?: unknown; tasks?: unknown; last?: unknown; deleted?: unknown; gone?: unknown }
  if (version !== 1) throw new Error('It is in a format this version does not know.')
  const last = Number.isSafeInteger(said) ? (said as number) : 0 // none in a board from before it was kept
  const tasks = numbered(normalize(raw), last)
  return { tasks, last: lastNum(tasks, last), deleted: asDeleted(deleted), gone: (Array.isArray(gone) ? gone : []).filter(n => Number.isSafeInteger(n)) }
}

/** Unlike a task on the board, a deleted one that makes no sense is left out. */
const asDeleted = (raw: unknown): BoardDeleted[] => (Array.isArray(raw) ? raw : []).flatMap(x => {
  try {
    const [task] = normalize([x?.task])
    return task?.num && Number.isFinite(x.at) ? [{ task, at: x.at as number }] : []
  } catch {
    return []
  }
})

export const parseBoard = (text: string) => readBoard(text).tasks

const lastNum = (tasks: readonly BoardTask[], last: number) => Math.max(0, last, ...tasks.map(t => t.num))

/** Gives a task with no number, or a number already taken, the next free one, in file order. */
export function numbered(tasks: readonly BoardTask[], last = 0): BoardTask[] {
  const seen = new Set<number>()
  let free = lastNum(tasks, last) + 1
  return tasks.map(t => {
    if (t.num && !seen.has(t.num)) {
      seen.add(t.num)
      return t
    }
    return { ...t, num: free++ }
  })
}

/** A task by its number ("12", "#12") or its id. */
export function findTask(tasks: readonly BoardTask[], key: string): BoardTask | undefined {
  const m = /^\s*#?(\d+)\s*$/.exec(key)
  return m ? tasks.find(t => t.num === Number(m[1])) : tasks.find(t => t.id === key.trim())
}

/** `last`: the last number the board gave, from readBoard, so that a deleted task's number is never given again. `gone`: the numbers of deleted tasks, for withOld. */
export const serialize = (tasks: readonly BoardTask[], last = 0, deleted: readonly BoardDeleted[] = [], gone: readonly number[] = []) =>
  JSON.stringify({ version: 1, last: lastNum(tasks, last), tasks, ...(deleted.length ? { deleted } : {}), ...(gone.length ? { gone } : {}) }, null, 2) + '\n'

/** A task done longer ago stands in a file of its own, so that the board's, which every change writes whole, stays small. */
const OLD_DAYS = 30
export const isOld = (t: BoardTask, now: number) => t.status === 'done' && !!t.done_on && t.done_on < dayOf(now - OLD_DAYS * 24 * 3600_000)

/** The file for those, beside the board's. */
export const oldFile = (board: string) => `${board.replace(/\.json$/i, '')}.done.json`

/** What that file held before its last change: a write that breaks off can leave it cut short, and its tasks stand nowhere else. */
export const oldBackup = (board: string) => oldFile(board).replace(/\.json$/, '.bak.json')

/** Both files as one board. Nothing ever leaves the file of old tasks, so the board's own says what counts: its tasks, and which are `gone`. */
export function withOld(tasks: readonly BoardTask[], old: readonly BoardTask[], gone: readonly number[]): BoardTask[] {
  const nums = new Set([...gone, ...tasks.map(t => t.num)]), ids = new Set(tasks.map(t => t.id))
  return [...tasks, ...old.filter(t => !nums.has(t.num)).map(t => {
    const id = ids.has(t.id) ? slug(t.title, ids) : t.id // a session on a version before 0.5.14 doesn't see it is taken
    ids.add(id)
    return id === t.id ? t : { ...t, id }
  })]
}

/** How long, and how many, deleted tasks are kept for Undo. */
const UNDO_MS = 24 * 3600_000
const UNDO_MAX = 10

/** What Undo can bring back after a change: what the change took away comes first, what it brought back goes. */
export function trash(before: readonly BoardTask[], after: readonly BoardTask[], deleted: readonly BoardDeleted[], now: number): BoardDeleted[] {
  const there = new Set(after.map(t => t.num))
  const gone = before.filter(t => !there.has(t.num)).map(task => ({ task, at: now }))
  return [...gone, ...undoable(deleted, now).filter(d => !there.has(d.task.num))].slice(0, UNDO_MAX)
}

export const undoable = (deleted: readonly BoardDeleted[], now: number) => deleted.filter(d => now - d.at < UNDO_MS)

/** Puts a deleted task back as it was, with its number; only its id changes if another task took it meanwhile. */
export function restoreTask(tasks: readonly BoardTask[], deleted: readonly BoardDeleted[], num: number): BoardTask[] {
  const task = deleted.find(d => d.task.num === num)?.task
  if (!task || tasks.some(t => t.num === num)) return [...tasks]
  const ids = new Set(tasks.map(t => t.id))
  return [...tasks, ids.has(task.id) ? { ...task, id: slug(task.title, ids) } : task]
}

const weight = (v: BoardLevel | null) => LEVELS.indexOf(v ?? 'medium') // no label counts as medium

/** A lane in display order: Done newest first, the others by priority, impact and then rank. The same as in server/lib/crew.mjs. */
export function lane(tasks: readonly BoardTask[], status: BoardStatus): BoardTask[] {
  const list = tasks.filter(t => t.status === status)
  if (status === 'done') return list.sort((a, b) => (b.done_on ?? '').localeCompare(a.done_on ?? '') || b.rank - a.rank)
  return list.sort((a, b) => weight(a.priority) - weight(b.priority) || weight(a.impact) - weight(b.impact) || a.rank - b.rank)
}

export function edgeRank(tasks: readonly BoardTask[], status: BoardStatus, where: 'top' | 'bottom'): number {
  const ranks = tasks.filter(t => t.status === status).map(t => t.rank)
  if (ranks.length === 0) return 1000
  return status === 'done' || where === 'bottom' ? Math.max(...ranks) + 1000 : Math.min(...ranks) - 1000
}

export function slug(title: string, taken: ReadonlySet<string>): string {
  const base = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'task'
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

/** "fix: broken export" → a fix titled "Broken export"; ask:, setup:, feat: likewise. */
export function parseQuick(typed: string): { title: string; kind: BoardKind } {
  const text = oneLine(typed), m = /^(feat|feature|fix|ask|q|setup)\s*:\s*(.+)$/i.exec(text)
  if (!m) return { title: text, kind: 'feature' }
  const word = (m[1] ?? '').toLowerCase()
  const kind: BoardKind = word === 'fix' ? 'fix' : word === 'ask' || word === 'q' ? 'question' : word === 'setup' ? 'setup' : 'feature'
  const rest = (m[2] ?? '').trim()
  return { title: rest.charAt(0).toUpperCase() + rest.slice(1), kind }
}

export type TaskInput = { title: string; project?: string; note?: string; kind?: BoardKind; status?: BoardStatus; priority?: BoardLevel | null; impact?: BoardLevel | null; ref?: string }
export type TaskPatch = Partial<Omit<BoardTask, 'id' | 'num' | 'rank' | 'created' | 'done_on'>>

/** A title that is too long is cut, and stands in full at the top of the note. */
export function addTask(tasks: readonly BoardTask[], input: TaskInput, today: string, last = 0): { tasks: BoardTask[]; task: BoardTask } {
  const status = input.status ?? 'todo'
  const full = oneLine(input.title), note = (input.note ?? '').trim(), isLong = isTooLong(full)
  const title = isLong ? `${[...full].slice(0, TITLE_MAX - 1).join('')}…` : full
  const task: BoardTask = {
    id: slug(title, new Set(tasks.map(t => t.id))),
    num: lastNum(tasks, last) + 1,
    project: input.project ?? DEFAULT_PROJECT,
    title,
    note: isLong ? `${full}\n\n${note}`.trim() : note,
    kind: input.kind ?? 'feature',
    status,
    priority: input.priority ?? null,
    impact: input.impact ?? null,
    ref: (input.ref ?? '').trim(),
    rank: edgeRank(tasks, status, 'bottom'),
    created: today,
    done_on: status === 'done' ? today : null,
  }
  return { tasks: [...tasks, task], task }
}

/** Edits a task; a new status puts it at the top of its lane and sets or clears `done_on`. */
export function updateTask(tasks: readonly BoardTask[], id: string, patch: TaskPatch, today: string): BoardTask[] {
  return tasks.map(t => {
    if (t.id !== id) return t
    const next = { ...t, ...patch }
    if (patch.status && patch.status !== t.status) {
      next.rank = edgeRank(tasks, patch.status, 'top')
      next.done_on = patch.status === 'done' ? today : null
    }
    return next
  })
}

export function counts(tasks: readonly BoardTask[]): Record<BoardStatus, number> {
  const c = { todo: 0, doing: 0, waiting: 0, done: 0 }
  for (const t of tasks) c[t.status]++
  return c
}

/** What to look at next: the first task in progress, else the top of To do. */
export const nextUp = (tasks: readonly BoardTask[]) => lane(tasks, 'doing')[0] ?? lane(tasks, 'todo')[0]

/** The animations a change deserves: a burst for a task just done, a glow for a new or moved one. */
export function diffEffects(prev: readonly BoardTask[], next: readonly BoardTask[], now: number): BoardEffect[] {
  const before = new Map(prev.map(t => [t.id, t]))
  const out: BoardEffect[] = []
  for (const t of next) {
    const old = before.get(t.id)
    if (!old) out.push({ id: t.id, kind: 'new', until: now + 2400 })
    else if (old.status !== t.status) out.push({ id: t.id, kind: t.status === 'done' ? 'done' : 'moved', until: now + (t.status === 'done' ? 1800 : 1400) })
  }
  return out
}

const EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']

/** A bar `width` cells wide filled to `pct`, smooth to an eighth of a cell. */
export function bar(pct: number, width: number): { filled: string; empty: string } {
  const cells = Math.max(0, Math.min(1, pct / 100)) * width
  const full = Math.floor(cells)
  const part = EIGHTHS[Math.round((cells - full) * 8)] ?? ''
  const filled = '█'.repeat(full) + (full < width ? part : '')
  return { filled, empty: '░'.repeat(Math.max(0, width - [...filled].length)) }
}

/** "high priority, low impact", or nothing for a task without labels. */
export const labels = (t: BoardTask) => [t.priority && `${t.priority} priority`, t.impact && `${t.impact} impact`].filter(Boolean).join(', ')

const line = (t: BoardTask) => `- #${t.num} ${KIND_TAG[t.kind]} ${t.title}${labels(t) ? ` [${labels(t)}]` : ''}${t.ref ? ` (${t.ref})` : ''}${t.done_on ? ` done ${t.done_on}` : ''}`
const full = (t: BoardTask) => line(t) + (t.note ? `\n    ${t.note}` : '')

/** One task with its note, for the model. */
export const describeTask = (t: BoardTask) => `# ${t.project}\n\n${full(t)}`

/** Done tasks named without being asked for. */
const DONE_NAMED = 5

/** Open tasks in full. Done ones pile up, so they come without their notes, and only the last few unless asked for. */
export function describe(tasks: readonly BoardTask[], status?: BoardStatus): string {
  const lanes = status ? [status] : STATUSES
  return lanes.map(s => {
    const list = lane(tasks, s)
    const rows = s === 'done' ? (status ? list : list.slice(0, DONE_NAMED)).map(line) : list.map(full)
    if (rows.length < list.length) rows.push(`${list.length - rows.length} older ones: ask for status "done". The note of a task: ask for its id.`)
    return `${STATUS_NAME[s]} (${list.length})${rows.length ? '\n' + rows.join('\n') : ''}`
  }).join('\n\n')
}

/** The projects besides `own`, each with how many tasks it has, so that the model knows what else it can ask for; '' when there are none. */
export function describeOthers(tasks: readonly BoardTask[], own?: string): string {
  const names = projects(tasks).filter(p => p !== own)
  const rows = names.map(p => {
    const { done, ...open } = counts(inProject(tasks, p))
    return `- ${p}: ${open.todo + open.doing + open.waiting} open, ${done} done`
  })
  return names.length ? `${own ? 'Other projects' : 'Projects'}, only counted here (name one with "project", or ask for "all"):\n${rows.join('\n')}` : ''
}

/** The board for the model: one project, or every project under its own heading. */
export function describeProjects(tasks: readonly BoardTask[], status?: BoardStatus, project?: string): string {
  const names = project ? [project] : projects(tasks)
  return names.map(p => `# ${p}\n\n${describe(inProject(tasks, p), status)}`).join('\n\n')
}
