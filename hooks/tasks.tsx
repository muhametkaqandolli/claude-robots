import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BoardDeleted, BoardFilter, BoardKind, BoardLevel, BoardStatus, BoardTask } from '../types'
import {
  KIND_TAG, KINDS, LEVELS, STATUS_NAME, STATUSES, TITLE_MAX, addTask, asLevel, asProject, bar, counts, dayOf, describeOthers, describeProjects, describeTask,
  diffEffects, findTask, fmtDay, homeProject, inProject, isOld, isTooLong, labels, lane, nextUp, oldBackup, oldFile, oneLine, parseQuick, pickProject,
  projects, readBoard, resolvePath, restoreTask, serialize, trash, undoable, updateTask, withOld,
} from './board'
import type { TaskPatch } from './board'
import { readPlace } from './place'
import type { Place } from './place'

const PANE = 'tasks'
/** Where the board's file is; known from the session's start on. */
let place: Place | null = null
const DONE_SHOWN = 6
/** How often a change is tried again when another session was quicker, or the file is half written. */
const TRIES = 20
const AGAIN_MS = 50

const tasksAtom = atom({ plugin: 'robots', key: 'tasks' } as const, [])
const deletedAtom = atom({ plugin: 'robots', key: 'deleted' } as const, [])
const problemAtom = atom({ plugin: 'robots', key: 'boardProblem' } as const, null)
const projectAtom = atom({ plugin: 'robots', key: 'boardProject' } as const, null)
const homeAtom = atom({ plugin: 'robots', key: 'home' } as const, null)
const selectedAtom = atom({ plugin: 'robots', key: 'selected' } as const, null)
const armedAtom = atom({ plugin: 'robots', key: 'armed' } as const, null)
const editingAtom = atom({ plugin: 'robots', key: 'editing' } as const, null)
const filterAtom = atom({ plugin: 'robots', key: 'filter' } as const, 'all')
const showAllAtom = atom({ plugin: 'robots', key: 'showAllDone' } as const, false)
const effectsAtom = atom({ plugin: 'robots', key: 'effects' } as const, [])
const frameAtom = atom({ plugin: 'robots', key: 'frame' } as const, 0)
const shownAtom = atom({ plugin: 'robots', key: 'shown' } as const, 0)
const addKeyAtom = atom({ plugin: 'robots', key: 'addKey' } as const, 0)

const COLOR: Record<BoardStatus, string> = { todo: 'text', doing: 'suggestion', waiting: 'warning', done: 'success' }
const KIND_COLOR: Record<BoardKind, string> = { feature: 'claude', fix: 'error', question: 'merged', setup: 'remember' }
const KIND_NAME: Record<BoardKind, string> = { feature: 'Feature', fix: 'Fix', question: 'Question', setup: 'Setup' }
const GLYPH: Record<BoardStatus, string> = { todo: '○', doing: '◐', waiting: '◌', done: '✓' }
const MOVE: Record<BoardStatus, string> = { todo: '○ To do', doing: '▶ Start', waiting: '◌ Waiting', done: '✓ Done' }
const EMPTY: Record<BoardStatus, string> = {
  todo: 'Nothing planned.',
  doing: 'Nothing in progress. Open a task and press Start.',
  waiting: 'Nothing blocked on anyone.',
  done: 'Nothing done yet.',
}
const SPARK = ['✦', '✧', '✶', '✷', '✸', '★', '✸', '✷']

/** Claude Code skips this text where an organization manages it (managed settings, a Team or Enterprise login), so the descriptions in TOOLS say every rule too. */
const rules = (home: string | null) => ({
  id: 'robots:board',
  scope: 'session',
  text: [
    'Task board: the robots mod shows the Tasks pane, one board per project, each named after its folder in the projects folder.',
    home
      ? `This session's project is ${home}: a new task goes there unless task_add names another project.`
      : 'This session did not start in a project folder: name the project with each task_add, else the task goes to "general".',
    'Keep the board current, in the same turn as the work, for every project that already has tasks on it and any the user asks to track:',
    '- add a task (mcp__robots__task_add) for each new feature, fix, question or setup step the user asks for or that gets put off, with its priority and impact;',
    '- move it to doing when you start it, and to done with ref = the commit hash once it is pushed and CI is green, or committed where there is no remote (mcp__robots__task_update);',
    '- move it to waiting when it is blocked on someone else.',
    'Read the board (mcp__robots__board) before suggesting what to do next.',
  ].join('\n'),
} as const)

const TOOLS = [
  {
    name: 'board',
    description: 'Reads the task board of this session\'s project, and counts the tasks of the others (each folder in the projects folder that has tasks is a project): To do, Doing, Waiting and Done, each task with its number (#12). Numbers are unique across projects. Done tasks come without their notes, and only the last few unless you ask for status "done"; with id you get one task and its note. Read it before suggesting what to work on next.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'This project instead, e.g. web-shop. Left out: the project of the folder the session started in' },
        all: { type: 'boolean', description: 'true: every project in full. Long: only when the user asks about all projects' },
        status: { type: 'string', enum: [...STATUSES], description: 'Only this lane' },
        id: { type: 'string', description: 'Only this task, by its number, with its note, e.g. 12' },
      },
    },
    isDeferred: false,
  },
  {
    name: 'task_add',
    description: 'Adds a task to the board, by default to To do, in the project of the folder the session started in. Use it, in the same turn as the work, for each new feature, fix, question or setup step the user asks for or that gets put off, with its priority and impact: for every project that already has tasks on the board and any the user asks to track.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short and plain, e.g. "Export the orders as CSV"' },
        project: { type: 'string', description: 'The project it is for, as its folder is named (web-shop). Left out: the project of the session\'s folder, else general' },
        note: { type: 'string', description: 'Detail worth keeping: why, what it needs' },
        kind: { type: 'string', enum: [...KINDS], description: 'feature, fix, question (for someone to answer) or setup (a step on a machine)' },
        status: { type: 'string', enum: [...STATUSES] },
        priority: { type: 'string', enum: [...LEVELS], description: 'How soon it should be done' },
        impact: { type: 'string', enum: [...LEVELS], description: 'How much it changes for the people it is for' },
        ref: { type: 'string', description: 'A commit hash, an issue or a source ("review: bugs")' },
      },
      required: ['title'],
    },
    isDeferred: false,
  },
  {
    name: 'task_update',
    description: 'Moves or edits a task on the board. Keep the board current in the same turn as the work: status doing when you start a task, done with ref = the commit hash once it is pushed and CI is green, or committed where there is no remote, waiting when it is blocked on someone else.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The task number as the board lists it, e.g. 12' },
        status: { type: 'string', enum: [...STATUSES] },
        priority: { type: 'string', enum: [...LEVELS], description: 'How soon it should be done' },
        impact: { type: 'string', enum: [...LEVELS], description: 'How much it changes for the people it is for' },
        project: { type: 'string', description: 'Move it to this project, e.g. web-shop' },
        title: { type: 'string' },
        note: { type: 'string' },
        kind: { type: 'string', enum: [...KINDS] },
        ref: { type: 'string' },
      },
      required: ['id'],
    },
    isDeferred: false,
  },
  {
    name: 'task_delete',
    description: 'Removes a task from the board. Only when the user asks, or for a duplicate. The user can undo it in the Tasks or Robots pane for a day.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The task number, e.g. 12' } }, required: ['id'] },
    isDeferred: false,
  },
] as const

const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const asStatus = (v: unknown) => (STATUSES.includes(v as BoardStatus) ? (v as BoardStatus) : undefined)
const asKind = (v: unknown) => (KINDS.includes(v as BoardKind) ? (v as BoardKind) : undefined)
const cut = (s: string, n: number) => ([...s].length <= n ? s : [...s].slice(0, Math.max(1, n - 1)).join('') + '…')

/** Why the board's file can't be used, as the pane shows it. */
let problem: string | null = null
/** The tasks done long ago, as last read from their own file, and the version of it. `tasks` is null when it can't be used: then it is left alone, and nothing more is moved there. */
let old: { version: number; tasks: BoardTask[] | null } | null = null
/** Whether the last try to move tasks there failed. */
let isStuck = false
/** The version of the board's file that the pane shows. */
let shownVersion: number | undefined
let writing: Promise<unknown> = Promise.resolve()
let ticker: { cancel: () => void } | undefined
let busy = false
/** What is typed into the task being edited, which its fields show and Save writes, and what the board held when that began. */
let draft: { id: string; title: string; note: string; base: { title: string; note: string } } | null = null

async function today($: EngineInterface) {
  return dayOf(await $.clock.now())
}

async function boardFile($: EngineInterface) {
  place ??= await readPlace($)
  return place.board
}

async function setProblem($: EngineInterface, why: string | null) {
  problem = why
  if ((await read($, problemAtom)) !== why) await update($, problemAtom, () => why)
}

/** What a tool says when the board's file could not be read or written. */
const cannot = (what: 'read' | 'write') => `Could not ${what} the board file ${place?.board ?? ''}.${problem ? ` ${problem} It is left as it is.` : ''}`

/** A file that was read and makes no sense, unlike one that could not be read just now. */
class Unusable extends Error {}

/** What a file holds and the version it was read at: asked before reading, so that a write in between counts as newer. */
async function readVersion($: EngineInterface, file: string, tries = TRIES) {
  for (let n = 1; ; n++) {
    const { version } = await $.fs.stat(file)
    if (version === undefined) throw new Error('the board has no version to write against')
    const text = String(await $.fs.read(file))
    try {
      return { ...readBoard(text), version }
    } catch (err) {
      const isCut = err instanceof SyntaxError
      if (!isCut || n === tries) throw new Unusable(isCut ? 'It is not valid JSON.' : (err as Error).message)
      await $.clock.sleep(AGAIN_MS) // another session may be writing it
    }
  }
}

/** The tasks done long ago. Their file seldom changes, so it is only read when it did. */
async function loadOld($: EngineInterface) {
  const file = oldFile(await boardFile($))
  let version: number | undefined
  try {
    version = (await $.fs.exists(file)) ? (await $.fs.stat(file)).version : 0
    if (version === 0) return (old = { version, tasks: [] })
    const isKnown = old?.version === version
    if (old?.tasks && isKnown) return old
    const { tasks, version: at } = await readVersion($, file, isKnown ? 1 : TRIES) // no long wait each time for one that stays damaged
    return (old = { version: at, tasks })
  } catch {
    return (old = { version: version ?? -1, tasks: null })
  }
}

type Board = { /** From both files. */ tasks: BoardTask[]; /** Those of the board's own file. */ own: ReadonlySet<BoardTask>; old: { version: number; tasks: BoardTask[] | null }; last: number; deleted: BoardDeleted[]; gone: number[]; version: number }

/** The whole board and the version of its own file. Both files are read as they stood at one moment: else a task on its way from one to the other could be missing, or an older one take its place. */
async function load($: EngineInterface): Promise<Board> {
  const FILE = await boardFile($)
  if (!(await $.fs.exists(FILE))) await $.fs.write(FILE, serialize([]), { ifVersion: 0 })
  for (let n = 1; n <= TRIES; n++) {
    if (n > 2) await $.clock.sleep(Math.random() * AGAIN_MS)
    const board = await readVersion($, FILE).catch(async err => {
      if (err instanceof Unusable) await setProblem($, err.message)
      throw err
    })
    await setProblem($, null)
    const filed = await loadOld($)
    if ((await $.fs.stat(FILE)).version === board.version) return { ...board, tasks: withOld(board.tasks, filed.tasks ?? [], board.gone), own: new Set(board.tasks), old: filed }
  }
  throw new Error('other sessions keep changing the board')
}

/** Copies tasks done long ago to their own file, as the board has them. `false` when another session wrote there since `board` was read: then it is out of date. */
async function file($: EngineInterface, { old: { version, tasks } }: Board, aged: readonly BoardTask[]): Promise<boolean> {
  const FILE = await boardFile($)
  const nums = new Set(aged.map(t => t.num)), next = [...(tasks ?? []).filter(t => !nums.has(t.num)), ...aged]
  if (tasks?.length) await $.fs.write(oldBackup(FILE), serialize(tasks))
  return (await $.fs.write(oldFile(FILE), serialize(next), { ifVersion: version })).isSet
}

async function readFile($: EngineInterface): Promise<BoardTask[]> {
  return (await load($)).tasks
}

/** The project the pane shows, that project's tasks, and the projects to switch between. */
async function current($: EngineInterface, all: readonly BoardTask[]) {
  const home = await read($, homeAtom)
  const project = pickProject(all, await read($, projectAtom), home)
  return { project, tasks: inProject(all, project), names: projects(all, home) }
}

async function statusLine($: EngineInterface, all: readonly BoardTask[]) {
  const { project, tasks } = await current($, all)
  const c = counts(tasks)
  const next = nextUp(tasks)
  $.ui.status(`${project} ✓ ${c.done}/${tasks.length} done · ◐ ${c.doing} doing · ◌ ${c.waiting} waiting${next ? ` · next: #${next.num} ${cut(next.title, 48)}` : ''}`)
}

async function choose($: EngineInterface, project: string) {
  await update($, projectAtom, () => project)
  await update($, selectedAtom, () => null)
  await update($, armedAtom, () => null)
  await statusLine($, await read($, tasksAtom))
  kick($)
}

async function show($: EngineInterface, next: BoardTask[], deleted: BoardDeleted[], quiet = false) {
  const prev = await read($, tasksAtom)
  const now = await $.clock.now()
  const fresh = quiet ? [] : diffEffects(prev, next, now)
  await update($, tasksAtom, () => next)
  await update($, deletedAtom, () => deleted)
  if (fresh.length) {
    await update($, effectsAtom, list => [...list.filter(x => x.until > now && !fresh.some(f => f.id === x.id)), ...fresh])
    for (const f of fresh) {
      const t = next.find(x => x.id === f.id)
      if (t && f.kind === 'done') $.ui.toast(`✓ Done: #${t.num} ${t.title}`)
    }
  }
  await statusLine($, next)
  kick($)
}

/** Reads the file fresh, applies `fn`, writes it back and shows the result; one change at a time.
 *  When another session wrote in between, it starts over from what is there now, so `fn` may run more than once.
 *  `last`: the last number the board gave. `deleted`: what Undo can bring back; whatever `fn` leaves out joins it.
 *  A task done long ago is copied to its own file first and leaves the board's with this change. That file is only added to, and only with what the board holds: stopped at any point, no task is lost. */
function mutate($: EngineInterface, fn: (tasks: BoardTask[], last: number, deleted: BoardDeleted[]) => BoardTask[]): Promise<BoardTask[]> {
  const run = writing.then(async () => {
    const FILE = await boardFile($)
    for (let n = 1; n <= TRIES; n++) {
      if (n > 2) await $.clock.sleep(Math.random() * AGAIN_MS) // several at once: not all in step again
      const board = await load($), { tasks, last, deleted, own } = board
      const next = fn(tasks, last, deleted)
      const now = await $.clock.now()
      const kept = trash(tasks, next, deleted, now)
      const aged = board.old.tasks ? next.filter(t => own.has(t) && isOld(t, now)) : [] // one that this change edits goes with the next
      isStuck = false
      if (aged.length) { // also when they stand there as they are: a session that read both files before has to notice
        const isSet = await file($, board, aged).catch(() => null)
        if (isSet === false) continue
        isStuck = isSet === null
      }
      const leaves = new Set(isStuck ? [] : aged), nums = new Set(next.map(t => t.num))
      const stay = next.filter(t => !leaves.has(t) && (own.has(t) || !tasks.includes(t))) // without those that stand in the other file as they are
      const gone = [...new Set([...board.gone, ...tasks.map(t => t.num)])].filter(num => !nums.has(num))
      const written = await $.fs.write(FILE, serialize(stay, Math.max(last, ...nums), kept, gone), { ifVersion: board.version })
      if (!written.isSet) continue
      shownVersion = written.version
      await show($, next, kept)
      return next
    }
    throw new Error('other sessions keep changing the board')
  })
  writing = run.catch(() => undefined)
  return run
}

/** Takes a task off the board; the Robots pane uses it too, as it does `undo`. */
export async function removeTask($: EngineInterface, num: number) {
  await mutate($, tasks => tasks.filter(t => t.num !== num))
}

/** Brings a deleted task back. */
export async function undo($: EngineInterface, num: number) {
  const isSaved = await change($, (tasks, _, deleted) => restoreTask(tasks, deleted, num))
  if (isSaved) $.ui.toast((await read($, tasksAtom)).some(t => t.num === num) ? `#${num} is back.` : `#${num} can't be brought back any more.`)
}

async function poll($: EngineInterface) {
  try {
    if ((await $.fs.stat(await boardFile($))).version === shownVersion && !problem && !isStuck && (!old || old.tasks)) return // a backup put back has its old version
    const { tasks, deleted, version } = await load($)
    shownVersion = version
    await show($, tasks, deleted)
  } catch {
    // a half-written or missing file: the next poll tries again
  }
}

/** Runs the animation clock while something moves: the progress bar or a burst. A task in progress has a still sign, else the clock would never stop. */
function kick($: EngineInterface) {
  if (ticker) return
  ticker = $.clock.every(120, () => void frame($))
}

async function frame($: EngineInterface) {
  if (busy) return
  busy = true
  try {
    const now = await $.clock.now()
    const { tasks } = await current($, await read($, tasksAtom))
    const c = counts(tasks)
    const target = tasks.length ? (c.done / tasks.length) * 100 : 0
    const shown = await read($, shownAtom)
    const effects = await read($, effectsAtom)
    const live = effects.filter(x => x.until > now)
    const isSettled = Math.abs(target - shown) < 0.05
    if (isSettled && live.length === 0) {
      ticker?.cancel()
      ticker = undefined
      if (effects.length) await update($, effectsAtom, () => [])
      await update($, shownAtom, () => target)
      return
    }
    if (!isSettled) await update($, shownAtom, s => (Math.abs(target - s) < 0.5 ? target : s + (target - s) * 0.2))
    if (live.length !== effects.length) await update($, effectsAtom, () => live)
    await update($, frameAtom, f => (f + 1) % SPARK.length)
  } finally {
    busy = false
  }
}

/** A change made in the pane: whether it was saved. If not, the pane says so. */
async function change($: EngineInterface, fn: Parameters<typeof mutate>[1]) {
  try {
    await mutate($, fn)
    return true
  } catch {
    $.ui.toast(cannot('write'))
    return false
  }
}

async function move($: EngineInterface, id: string, status: BoardStatus) {
  const day = await today($)
  if (status === 'done') await update($, selectedAtom, () => null)
  await change($, tasks => updateTask(tasks, id, { status }, day))
}

async function quickAdd($: EngineInterface, text: string) {
  const { title, kind } = parseQuick(text)
  if (!title) return
  const filter = await read($, filterAtom)
  const status: BoardStatus = filter === 'doing' || filter === 'waiting' ? filter : 'todo'
  const { project } = await current($, await read($, tasksAtom))
  const day = await today($)
  const isSaved = await change($, (tasks, last) => addTask(tasks, { title, project, kind, status }, day, last).tasks)
  if (isSaved) await update($, addKeyAtom, n => n + 1) // else the words stay in the field
}

async function edit($: EngineInterface, { id, title, note }: BoardTask) {
  draft = { id, title, note, base: { title, note } }
  await update($, editingAtom, () => id)
}

async function endEdit($: EngineInterface) {
  draft = null
  await update($, editingAtom, () => null)
}

/** Saves the fields that were changed. What another session wrote into the same field meanwhile is only replaced on a second Save. */
async function save($: EngineInterface) {
  const mine = draft
  if (!mine) return
  const typed = { title: oneLine(mine.title), note: mine.note.trim() }
  const changed = (['title', 'note'] as const).filter(k => typed[k] !== mine.base[k])
  if (!typed.title) return $.ui.toast('A task needs a title.')
  if (changed.includes('title') && isTooLong(typed.title)) return $.ui.toast(`A title has at most ${TITLE_MAX} characters. Put the rest in the note.`)
  const day = await today($)
  let found: BoardTask | undefined
  let isTheirs = false
  try {
    await mutate($, tasks => {
      const t = found = tasks.find(x => x.id === mine.id)
      isTheirs = t !== undefined && changed.some(k => t[k] !== mine.base[k] && t[k] !== typed[k])
      return isTheirs ? tasks : updateTask(tasks, mine.id, Object.fromEntries(changed.map(k => [k, typed[k]])), day)
    })
  } catch {
    return $.ui.toast(problem ? cannot('write') : "Couldn't save the task. Try again.")
  }
  if (found && isTheirs) {
    mine.base = { title: found.title, note: found.note }
    return $.ui.toast('Another session changed this task meanwhile. Save again to replace its words with yours, or Cancel to see them.', { timeoutMs: 12_000 })
  }
  if (!found) $.ui.toast('That task is not on the board any more.')
  if (draft === mine) await endEdit($)
}

/** Sets a label, or takes it away when it is the one the task has. */
async function setLevel($: EngineInterface, id: string, which: 'priority' | 'impact', level: BoardLevel) {
  const day = await today($)
  await change($, tasks => updateTask(tasks, id, { [which]: tasks.find(t => t.id === id)?.[which] === level ? null : level }, day))
}

async function remove($: EngineInterface, id: string) {
  if ((await read($, armedAtom)) !== id) {
    await update($, armedAtom, () => id)
    return
  }
  await update($, armedAtom, () => null)
  await update($, selectedAtom, () => null)
  if (await change($, tasks => tasks.filter(t => t.id !== id))) $.ui.toast('Task deleted. Undo is at the top of the pane.')
}

/** The repo in the projects folder that the folder beside it is a git worktree of. Both ends of git's link have to agree. The same as `repoBeside` in server/lib/logs.mjs. */
async function repoBeside($: EngineInterface, root: string, dir: string): Promise<string | undefined> {
  const at = resolvePath(dir, root), base = `${dir}/`.toLowerCase()
  if (!at.toLowerCase().startsWith(base)) return undefined
  const folder = at.slice(0, base.length) + at.slice(base.length).split('/')[0]
  try {
    const git = resolvePath(folder, /^gitdir: (.+)$/m.exec(String(await $.fs.read(`${folder}/.git`)))?.[1] ?? '')
    const back = resolvePath(git, String(await $.fs.read(`${git}/gitdir`)))
    // git writes the long path, where ours may be a short one (PROJEC~1) or a link
    const real = async (path: string) => resolvePath('', (await $.fs.stat(path, { resolve: true })).realPath ?? path).toLowerCase()
    if ((await real(back)) !== (await real(`${folder}/.git`))) return undefined
    const its = await real(git), all = `${await real(dir)}/`
    return its.startsWith(all) ? asProject(/^([^/]+)\/\.git\/worktrees\/[^/]+$/.exec(its.slice(all.length))?.[1]) : undefined
  } catch {
    return undefined // a repo of its own, whose .git is a folder, or no repo
  }
}

/** The task board, at the start of a session. */
export async function start($: EngineInterface) {
  // A name the engine refuses (2.1.299 made /tasks built in) must not cost the tools and the pane.
  await $.command.register({ name: 'board', description: 'Show the task board' })
    .catch(err => $.ui.toast(`robots: no slash command: ${String(err)}`))
  for (const tool of TOOLS) await $.tool.register({ ...tool, inputSchema: { ...tool.inputSchema } })
  try {
    await update($, shownAtom, () => 0)
    await endEdit($) // what was typed is gone with a reload
    // a session in a project's own folder shows that project and adds tasks to it
    place = await readPlace($)
    const root = await $.session.root()
    const home = (await repoBeside($, root, place.projects)) ?? homeProject(root, place.projects) ?? null
    await update($, homeAtom, () => home)
    const { tasks, deleted, version } = await load($)
    shownVersion = version
    await show($, tasks, deleted, true)
  } catch (err) {
    $.ui.toast(problem ? `robots: ${cannot('read')}` : `robots: could not read the task board: ${String(err)}`)
  }
  $.clock.every(2500, () => void poll($))
  if (place?.open !== false) void $.ui.open({ id: PANE, title: 'Tasks' })
}

export const register: Register = on => {
  on('command.run', { command: 'board' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Tasks', focus: true })
    return { text: opened.isPlaced ? 'Task board opened.' : 'The task board opens once there is room for it.' }
  }).catch(() => ({ text: 'Could not open the task board.' }))

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const section = rules(await read($, homeAtom))
    return { sections: [...composed.sections.filter(s => s.id !== section.id), section] }
  })

  on('tool.call', { tool: 'mcp__robots__board' }, async ($, e) => {
    const tasks = await readFile($)
    const id = str(e.id)
    if (id !== undefined) {
      const task = findTask(tasks, id)
      return { result: task ? describeTask(task) : `No task ${id} on the board.` }
    }
    const project = asProject(e.project)
    if (str(e.project) !== undefined && !(project && projects(tasks).includes(project))) {
      return { result: `No project ${str(e.project)} on the board. Projects: ${projects(tasks).join(', ')}.` }
    }
    const status = asStatus(e.status)
    if (project || e.all === true) return { result: describeProjects(tasks, status, project) }
    const home = (await read($, homeAtom)) ?? undefined
    return { result: [home && describeProjects(tasks, status, home), describeOthers(tasks, home)].filter(Boolean).join('\n\n') || 'The board has no tasks yet.' }
  }).catch(() => ({ deny: cannot('read') }))

  on('tool.call', { tool: 'mcp__robots__task_add' }, async ($, e) => {
    const title = oneLine(str(e.title) ?? '')
    if (!title) return { deny: 'A task needs a title.' }
    const project = asProject(e.project)
    if (str(e.project) !== undefined && !project) return { deny: 'A project is a folder name, such as web-shop.' }
    const home = (await read($, homeAtom)) ?? undefined
    const day = await today($)
    let added: BoardTask | undefined
    await mutate($, (tasks, last) => {
      const result = addTask(tasks, { title, project: project ?? home, note: str(e.note), kind: asKind(e.kind), status: asStatus(e.status), priority: asLevel(e.priority), impact: asLevel(e.impact), ref: str(e.ref) }, day, last)
      added = result.task
      return result.tasks
    })
    return { result: added ? `Added #${added.num} to ${added.project}, ${STATUS_NAME[added.status]}.` : 'Added.' }
  }).catch(() => ({ deny: cannot('write') }))

  on('tool.call', { tool: 'mcp__robots__task_update' }, async ($, e) => {
    const known = await readFile($)
    const task = findTask(known, str(e.id) ?? '')
    if (!task) return { deny: `No task ${str(e.id) ?? ''} on the board. Read it with mcp__robots__board for the numbers.` }
    const patch: TaskPatch = {}
    const status = asStatus(e.status)
    const kind = asKind(e.kind)
    const project = asProject(e.project)
    if (str(e.project) !== undefined && !project) return { deny: 'A project is a folder name, such as web-shop.' }
    if (status) patch.status = status
    if (kind) patch.kind = kind
    if (project) patch.project = project
    if (asLevel(e.priority)) patch.priority = asLevel(e.priority)
    if (asLevel(e.impact)) patch.impact = asLevel(e.impact)
    for (const key of ['title', 'note', 'ref'] as const) {
      const value = str(e[key])
      if (value !== undefined) patch[key] = key === 'title' ? oneLine(value) : value.trim()
    }
    if (patch.title === '') return { deny: 'A task needs a title.' }
    if (patch.title && isTooLong(patch.title)) return { deny: `A title has at most ${TITLE_MAX} characters. Put the rest in the note.` }
    const day = await today($)
    await mutate($, tasks => updateTask(tasks, task.id, patch, day))
    const moved = status && status !== task.status ? ` moved to ${STATUS_NAME[status]}` : ' updated'
    const report = status === 'doing' ? ' Last thing before you end your turn, tell the Robots pane how it stands with mcp__robots__queue_task, if you have that tool.' : ''
    return { result: `#${task.num}${moved}.${report}` }
  }).catch(() => ({ deny: cannot('write') }))

  on('tool.call', { tool: 'mcp__robots__task_delete' }, async ($, e) => {
    const task = findTask(await readFile($), str(e.id) ?? '')
    if (!task) return { deny: `No task ${str(e.id) ?? ''} on the board.` }
    await removeTask($, task.num)
    return { result: `Removed #${task.num}. The user can undo it in the Tasks or Robots pane for a day.` }
  }).catch(() => ({ deny: cannot('write') }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    const Input = 'Input' in table ? table.Input : undefined

    const all = await read($, tasksAtom)
    const { project, tasks, names } = await current($, all)
    const trouble = await read($, problemAtom)
    const selected = await read($, selectedAtom)
    const armed = await read($, armedAtom)
    const editing = await read($, editingAtom)
    const filter: BoardFilter = await read($, filterAtom)
    const showAll = await read($, showAllAtom)
    const effects = await read($, effectsAtom)
    const frame = await read($, frameAtom)
    const shown = await read($, shownAtom)
    const addKey = await read($, addKeyAtom)
    const now = await $.clock.now()

    const cols = Math.max(24, e.props.bodyColumns || 48)
    const c = counts(tasks)
    const next = nextUp(tasks)
    const progress = bar(shown, Math.max(10, cols - 2))
    const lanes = filter === 'all' ? STATUSES : [filter]
    const gone = undoable(await read($, deletedAtom), now).find(d => d.task.project === project || !names.includes(d.task.project))?.task // or its project went with it

    const row = (t: BoardTask) => {
      const fx = effects.find(x => x.id === t.id && x.until > now)
      const glyph = fx?.kind === 'done' ? (SPARK[frame % SPARK.length] ?? '✦')
        : GLYPH[t.status]
      const isOpen = selected === t.id
      const typed = Input && editing === t.id && draft?.id === t.id ? draft : null
      const tag = KIND_TAG[t.kind]
      const ref = t.ref ? ` ${cut(t.ref, 10)}` : ''
      const num = `#${t.num} `
      const title = cut(t.title, Math.max(8, cols - 4 - num.length - tag.length - ref.length))
      const parts = [
        <Text color={fx ? (fx.kind === 'done' ? 'success' : fx.kind === 'new' ? 'claude' : 'suggestion') : COLOR[t.status]} bold>{glyph} </Text>,
        <Text dimColor>{num}</Text>,
        <Text bold={isOpen || fx !== undefined} color={fx?.kind === 'done' ? 'success' : undefined} dimColor={t.status === 'done' && !fx && !isOpen}>{title}</Text>,
        <Text color={KIND_COLOR[t.kind]}> {tag}</Text>,
      ]
      if (ref) parts.push(<Text dimColor>{ref}</Text>)
      const when = t.done_on ? `done ${fmtDay(t.done_on)}` : t.created ? `added ${fmtDay(t.created)}` : ''
      return (
        <Box key={`row:${t.id}`} flexDirection="column">
          <Button key={`t:${t.id}`} plain onPress={() => void (async () => {
            await endEdit($)
            await update($, selectedAtom, s => (s === t.id ? null : t.id))
          })()}>
            {parts}
          </Button>
          {isOpen && Input && typed && (
            <Box flexDirection="column" paddingLeft={2} marginBottom={1} gap={1}>
              <Input key={`title:${t.id}`} label="Title " value={typed.title} submitLabel="save" autoFocus
                onInput={value => { if (draft) draft.title = value }}
                onSubmit={value => { if (draft) draft.title = value; void save($) }} />
              <Input key={`note:${t.id}`} label="Note " value={typed.note} rows={5} submitLabel="save" placeholder="Why, and what it needs"
                onInput={value => { if (draft) draft.note = value }}
                onSubmit={value => { if (draft) draft.note = value; void save($) }} />
              {(['priority', 'impact'] as const).map(which => (
                <Box key={`set:${which}`} flexWrap="wrap" columnGap={2}>
                  <Text dimColor>{which === 'priority' ? 'Priority' : 'Impact'}</Text>
                  {LEVELS.map(l => (
                    <Button key={`${which}:${t.id}:${l}`} plain dimColor={t[which] !== l} label={`${t[which] === l ? '●' : '○'} ${l}`} onPress={() => void setLevel($, t.id, which, l)} />
                  ))}
                </Box>
              ))}
              <Box columnGap={1}>
                <Button key={`save:${t.id}`} label="Save" variant="primary" onPress={() => void save($)} />
                <Button key={`cancel:${t.id}`} label="Cancel" onPress={() => void endEdit($)} />
              </Box>
            </Box>
          )}
          {isOpen && !typed && (
            <Box flexDirection="column" paddingLeft={2} marginBottom={1}>
              {t.note ? <Text wrap="wrap">{t.note}</Text> : <Text dimColor>No notes.</Text>}
              <Text dimColor>{[KIND_NAME[t.kind], labels(t), t.ref, when].filter(Boolean).join(' · ')}</Text>
              <Box flexWrap="wrap" columnGap={1}>
                {STATUSES.filter(s => s !== t.status).map(s => (
                  <Button key={`mv:${t.id}:${s}`} label={MOVE[s]} variant={s === 'done' ? 'primary' : undefined} onPress={() => void move($, t.id, s)} />
                ))}
                {Input && <Button key={`edit:${t.id}`} label="Edit" onPress={() => void edit($, t)} />}
                <Button key={`del:${t.id}`} label={armed === t.id ? 'Really delete?' : 'Delete'} dimColor={armed !== t.id} onPress={() => void remove($, t.id)} />
              </Box>
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {trouble && <Text color="warning" wrap="wrap">Can't use the board file {place?.board ?? ''}. {trouble} It is left as it is, and nothing here can change. Put the file right, and the pane goes on by itself.</Text>}
        {old && !old.tasks && <Text color="warning" wrap="wrap">Can't read {oldFile(place?.board ?? '')}, so tasks done over a month ago are missing here. It is left as it is. What it held before its last change is in {oldBackup(place?.board ?? '')}.</Text>}
        {isStuck && old?.tasks && <Text color="warning" wrap="wrap">Can't write {oldFile(place?.board ?? '')}, so tasks done over a month ago stay in the board's own file.</Text>}
        <Box flexDirection="column">
          <Box justifyContent="space-between" flexWrap="wrap" columnGap={2}>
            {names.length > 1 ? (
              <Box flexWrap="wrap" columnGap={2}>
                {names.map(p => (
                  <Button key={`p:${p}`} plain dimColor={p !== project} onPress={() => void choose($, p)}>
                    <Text bold color={p === project ? 'claude' : undefined}>{p === project ? '▸ ' : '  '}{p}</Text>
                    <Text dimColor> {inProject(all, p).length}</Text>
                  </Button>
                ))}
              </Box>
            ) : (
              <Text bold>{project}</Text>
            )}
            <Text dimColor>{c.done}/{tasks.length} done · {Math.round(shown)}%</Text>
          </Box>
          <Text>
            <Text color="success">{progress.filled}</Text>
            <Text dimColor>{progress.empty}</Text>
          </Text>
          {next && (
            <Text wrap="truncate-end">
              <Text color={next.status === 'doing' ? 'suggestion' : 'claude'} bold>{next.status === 'doing' ? 'Now ' : 'Next '}</Text>
              <Text dimColor>#{next.num} </Text>
              {next.title}
            </Text>
          )}
        </Box>

        <Box flexWrap="wrap" columnGap={2}>
          {(['all', ...STATUSES] as const).map(f => (
            <Button
              key={`f:${f}`}
              plain
              dimColor={filter !== f}
              label={`${filter === f ? '●' : '○'} ${f === 'all' ? 'All' : STATUS_NAME[f]} ${f === 'all' ? tasks.length : c[f]}`}
              onPress={() => void update($, filterAtom, () => f)}
            />
          ))}
        </Box>

        {gone && !trouble && (
          <Box justifyContent="space-between" columnGap={2}>
            <Text dimColor wrap="truncate-end">Deleted: #{gone.num} {gone.title}{gone.project === project ? '' : ` (${gone.project})`}</Text>
            <Box flexShrink={0}><Button key={`undo:${gone.num}`} label="Undo" onPress={() => void undo($, gone.num)} /></Box>
          </Box>
        )}

        {lanes.map(s => {
          const list = lane(tasks, s)
          const isCut = s === 'done' && filter !== 'done' && !showAll && list.length > DONE_SHOWN
          const visible = isCut ? list.slice(0, DONE_SHOWN) : list
          const head = `${GLYPH[s]} ${STATUS_NAME[s].toUpperCase()} ${list.length} `
          return (
            <Box key={`lane:${s}`} flexDirection="column">
              <Text>
                <Text color={COLOR[s]} bold>{head}</Text>
                <Text dimColor>{'─'.repeat(Math.max(0, cols - [...head].length))}</Text>
              </Text>
              {visible.map(row)}
              {list.length === 0 && <Text dimColor>  {EMPTY[s]}</Text>}
              {s === 'done' && filter !== 'done' && list.length > DONE_SHOWN && (
                <Button
                  key="more"
                  plain
                  dimColor
                  label={showAll ? 'Show fewer' : `Show ${list.length - DONE_SHOWN} older`}
                  onPress={() => void update($, showAllAtom, v => !v)}
                />
              )}
            </Box>
          )
        })}

        {Input && (
          <Input
            key={`add:${addKey}`}
            placeholder={`Add a task to ${project} (start with fix:, ask: or setup: to set the kind)`}
            submitLabel="add"
            onSubmit={value => void quickAdd($, value)}
          />
        )}
      </Box>
    )
  })
}
