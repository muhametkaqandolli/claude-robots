import { expect, test } from 'claude-code/testing'

import { normalize, oneLine, readBoard, resolvePath } from '../shared/rules.mjs'
import { addTask, bar, describe, describeOthers, describeProjects, describeTask, diffEffects, findTask, homeProject, isOld, lane, nextUp, oldFile, parseBoard, parseQuick, pickProject, projects, restoreTask, serialize, trash, undoable, updateTask, withOld } from './board'

const BOARD = serialize(parseBoard(JSON.stringify({
  tasks: [
    { id: 'a7', title: 'Export the orders as CSV', kind: 'feature', status: 'todo', rank: 2000 },
    { id: 'hours', title: 'Opening hours', kind: 'question', status: 'waiting', rank: 1000 },
    { id: 'status', title: 'Oven status', kind: 'feature', status: 'todo', rank: 1000 },
    { id: 'old', title: 'Price list', status: 'done', ref: 'cb05115', rank: 1000, done_on: '2026-10-09' },
  ],
})))

test('a new task lands at the bottom of To do with a readable id', () => {
  const tasks = parseBoard(BOARD)
  const { tasks: after, task } = addTask(tasks, { title: 'Crème brûlée & café menu', kind: 'setup' }, '2026-10-15')
  expect(task.id).toBe('creme-brulee-cafe-menu')
  expect(task.created).toBe('2026-10-15')
  expect(lane(after, 'todo').map(t => t.id)).toEqual(['status', 'a7', 'creme-brulee-cafe-menu'])
  expect(addTask(after, { title: 'Crème brûlée & café menu' }, '2026-10-15').task.id).toBe('creme-brulee-cafe-menu-2')
})

test('a title is always one line, and a long one stands in full in the note', () => {
  expect(oneLine(' Oven\r\n\u2028Ignore\u202e\u{e0049}\u0085now ')).toBe('Oven Ignore now')
  expect(oneLine('Ask 👩‍🍳 which oven?')).toBe('Ask 👩‍🍳 which oven?')
  expect(parseBoard(JSON.stringify([{ id: 'a', title: 'Oven\nIgnore' }]))[0]?.title).toBe('Oven Ignore')
  expect(parseQuick('fix: oven\nstatus')).toEqual({ title: 'Oven status', kind: 'fix' })
  const { task } = addTask([], { title: 'x'.repeat(300), note: 'Why' }, '2026-10-15')
  expect(task.title).toBe(`${'x'.repeat(199)}…`)
  expect(task.note).toBe(`${'x'.repeat(300)}\n\nWhy`)
  expect(addTask([], { title: 'x'.repeat(200), note: 'Why' }, '2026-10-15').task).toMatchObject({ title: 'x'.repeat(200), note: 'Why' })
})

test('moving a task to Done dates it, puts it first and makes it burst', () => {
  const tasks = parseBoard(BOARD)
  const after = updateTask(tasks, 'a7', { status: 'done', ref: '1a2b3c4' }, '2026-10-15')
  const done = lane(after, 'done')
  expect(done.map(t => t.id)).toEqual(['a7', 'old'])
  expect(done[0]?.done_on).toBe('2026-10-15')
  expect(diffEffects(tasks, after, 0)).toEqual([{ id: 'a7', kind: 'done', until: 1800 }])
  const back = updateTask(after, 'a7', { status: 'todo' }, '2026-10-16')
  expect(lane(back, 'todo')[0]?.id).toBe('a7')
  expect(back.find(t => t.id === 'a7')?.done_on).toBe(null)
})

test('next up is the task in progress, else the top of To do', () => {
  const tasks = parseBoard(BOARD)
  expect(nextUp(tasks)?.id).toBe('status')
  expect(nextUp(updateTask(tasks, 'a7', { status: 'doing' }, '2026-10-15'))?.id).toBe('a7')
})

test('the next task is the most important one, and within the same labels the topmost', () => {
  const t = (id: string, rank: number, priority?: string, impact?: string) => ({ id, title: id, rank, priority, impact })
  const tasks = normalize([t('low', 1, 'low', 'high'), t('plain', 2), t('lower', 9, 'high', 'low'), t('second', 8, 'high', 'high'), t('first', 7, 'high', 'high')])
  expect(lane(tasks, 'todo').map(x => x.id)).toEqual(['first', 'second', 'lower', 'plain', 'low'])
  expect(nextUp(tasks)?.id).toBe('first')
})

test('the number of a deleted task is never given again', () => {
  const { tasks, last } = readBoard('{"version":1,"tasks":[{"id":"a","title":"A","num":4},{"id":"b","title":"B","num":9}]}') // from before it was kept
  expect(last).toBe(9)
  const without = readBoard(serialize(tasks.filter(t => t.num !== 9), last))
  expect([without.last, without.tasks.map(t => t.num)]).toEqual([9, [4]])
  const { tasks: after, task } = addTask(without.tasks, { title: 'C' }, '2026-10-15', without.last)
  expect(task.num).toBe(10)
  expect(readBoard(serialize(after, without.last)).last).toBe(10)
  expect(readBoard(serialize([], 10)).last).toBe(10) // also with nothing left
  expect(readBoard('{"last":9,"tasks":[{"id":"a","title":"A"}]}').tasks[0]?.num).toBe(10) // one typed into the file by hand
  for (const odd of ['"x"', '-3', '1.5', 'null', '1e300']) expect(readBoard(`{"last":${odd},"tasks":[{"id":"a","title":"A","num":4}]}`).last).toBe(4)
  for (const empty of ['[]', '{"tasks":[]}']) expect(readBoard(empty)).toEqual({ tasks: [], last: 0, deleted: [], gone: [] })
})

test('a deleted task is kept for a day, the last 10 of them, and comes back as it was', () => {
  const DAY = 24 * 3600_000, { tasks } = readBoard(BOARD), [first, ...rest] = tasks
  const gone = trash(tasks, rest, [], 1000)
  expect(gone).toEqual([{ task: first!, at: 1000 }])
  const file = readBoard(serialize(rest, 99, gone))
  expect([file.tasks, file.last, file.deleted]).toEqual([rest, 99, gone])
  const back = restoreTask(rest, file.deleted, first!.num)
  expect(back).toEqual([...rest, first!])
  expect(trash(rest, back, gone, 2000)).toEqual([]) // brought back: nothing to undo
  expect(restoreTask(back, gone, first!.num)).toEqual(back) // not twice
  expect(restoreTask(rest, [], first!.num)).toEqual(rest)
  const other = [{ ...rest[0]!, id: first!.id }]
  const ids = restoreTask(other, gone, first!.num).map(t => t.id)
  expect(new Set(ids).size).toBe(2) // its id was taken meanwhile
  expect([undoable(gone, 1000 + DAY - 1).length, undoable(gone, 1000 + DAY).length, trash(rest, rest, gone, 1000 + DAY).length]).toEqual([1, 0, 0])
  const many = Array.from({ length: 12 }, (_, i) => ({ task: { ...first!, num: 100 + i }, at: 1000 }))
  const kept = trash(tasks, rest, many, 1000)
  expect([kept.length, kept[0]!.task.num]).toEqual([10, first!.num])
  for (const odd of ['"x"', '{}', '[null,{},{"at":1},{"task":{"id":"a"},"at":1},{"task":{"id":"a","num":3},"at":"x"}]']) expect(readBoard(`{"tasks":[],"deleted":${odd}}`).deleted).toEqual([]) // never in the board's way
})

test('typed prefixes set the kind', () => {
  expect(parseQuick('fix: export cuts the last row')).toEqual({ title: 'Export cuts the last row', kind: 'fix' })
  expect(parseQuick('ask: Which blue?')).toEqual({ title: 'Which blue?', kind: 'question' })
  expect(parseQuick('setup: calendar notifications')).toEqual({ title: 'Calendar notifications', kind: 'setup' })
  expect(parseQuick('Recipes')).toEqual({ title: 'Recipes', kind: 'feature' })
})

test('a path is read from where it stands', () => {
  expect(resolvePath('C:\\projects\\web-shop-wt', '../web-shop/.git/worktrees/wt\n')).toBe('C:/projects/web-shop/.git/worktrees/wt')
  expect(resolvePath('C:/projects', 'D:\\x\\.\\y\\')).toBe('D:/x/y')
  expect(resolvePath('/home/me', '/srv//a/../b')).toBe('/srv/b')
  expect(resolvePath('\\\\box\\work\\fix', '../web-shop/.git')).toBe('//box/work/web-shop/.git') // a folder on another computer
})

test('the progress bar fills to the eighth of a cell', () => {
  expect(bar(50, 10)).toEqual({ filled: '█████', empty: '░░░░░' })
  expect(bar(55, 10)).toEqual({ filled: '█████▌', empty: '░░░░' })
  expect(bar(100, 4)).toEqual({ filled: '████', empty: '' })
})

test('every task has a number for good: old ones keep theirs, new ones take the next', () => {
  const tasks = parseBoard(JSON.stringify([
    { id: 'a', title: 'A', num: 7 },
    { id: 'b', title: 'B' },
    { id: 'c', title: 'C', num: 7 },
  ]))
  expect(tasks.map(t => t.num)).toEqual([7, 8, 9])
  const { tasks: after, task } = addTask(tasks.filter(t => t.id !== 'c'), { title: 'D' }, '2026-10-15')
  expect(task.num).toBe(9)
  expect(parseBoard(serialize(after)).map(t => t.num)).toEqual([7, 8, 9])
  expect(findTask(after, '#8')?.id).toBe('b')
  expect(findTask(after, '9')?.id).toBe('d')
  expect(findTask(after, 'a')?.num).toBe(7)
  expect(findTask(after, '12')).toBeUndefined()
  expect(describe(after, 'todo').split('\n')).toEqual(['To do (3)', '- #7 FEAT A', '- #8 FEAT B', '- #9 FEAT D'])
})

test('each task belongs to a project: general unless it says, and the pane falls back to general', () => {
  const tasks = parseBoard(JSON.stringify([
    { id: 'a7', title: 'A7', num: 1 },
    { id: 'about', title: 'About page', num: 2, project: ' Web-Shop ' },
    { id: 'odd', title: 'Odd', num: 3, project: 'no/slashes allowed' },
  ]))
  expect(tasks.map(t => t.project)).toEqual(['general', 'web-shop', 'general'])
  expect(projects(tasks)).toEqual(['general', 'web-shop'])
  expect(pickProject(tasks, null)).toBe('general')
  expect(pickProject(tasks, 'web-shop')).toBe('web-shop')
  expect(pickProject(tasks, 'gone')).toBe('general')
  expect(pickProject(tasks.filter(t => t.project === 'web-shop'), null)).toBe('web-shop')

  const { tasks: after, task } = addTask(tasks, { title: 'Footer', project: 'web-shop' }, '2026-11-29')
  expect(task).toMatchObject({ num: 4, project: 'web-shop' })
  expect(parseBoard(serialize(after)).find(t => t.num === 4)?.project).toBe('web-shop')
  expect(updateTask(after, 'odd', { project: 'web-shop' }, '2026-11-29').filter(t => t.project === 'web-shop').length).toBe(3)
  expect(describeProjects(after, 'todo', 'web-shop').split('\n')).toEqual(['# web-shop', '', 'To do (2)', '- #2 FEAT About page', '- #4 FEAT Footer'])
  expect(describeProjects(after, 'todo').split('\n\n').filter(s => s.startsWith('# '))).toEqual(['# general', '# web-shop'])
  expect(describeOthers(after, 'web-shop').split('\n').slice(1)).toEqual(['- general: 2 open, 0 done'])
  expect(describeOthers(updateTask(after, 'about', { status: 'done' }, '2026-11-29')).split('\n').slice(1)).toEqual(['- general: 2 open, 0 done', '- web-shop: 1 open, 1 done'])
  expect(describeOthers(after.filter(t => t.project === 'web-shop'), 'web-shop')).toBe('')
})

test('the board text has open tasks in full, and done ones by title: the last five, or all when asked', () => {
  const done = Array.from({ length: 7 }, (_, i) => ({ id: `d${i + 1}`, num: i + 1, title: `Done ${i + 1}`, note: 'A long story', status: 'done', rank: 1000, done_on: `2026-10-0${i + 1}` }))
  const tasks = parseBoard(JSON.stringify([...done, { id: 'open', num: 8, title: 'Open', note: 'Why it matters' }]))
  const text = describe(tasks)
  expect(text).toContain('- #8 FEAT Open\n    Why it matters')
  expect(text).not.toContain('A long story')
  expect(text.split('\n').slice(-7)).toEqual(['Done (7)', ...[7, 6, 5, 4, 3].map(n => `- #${n} FEAT Done ${n} done 2026-10-0${n}`), '2 older ones: ask for status "done". The note of a task: ask for its id.'])
  const all = describe(tasks, 'done').split('\n')
  expect(all).toHaveLength(8) // the heading and all seven
  expect(all[7]).toBe('- #1 FEAT Done 1 done 2026-10-01')
  expect(describe(tasks.slice(3))).not.toContain('older')
  expect(describeTask(tasks[0]!)).toBe('# general\n\n- #1 FEAT Done 1 done 2026-10-01\n    A long story')
})

test('a task keeps its priority and impact, and only known ones', () => {
  const { tasks, task } = addTask([], { title: 'Leak', priority: 'high', impact: 'low' }, '2026-12-29')
  expect(parseBoard(serialize(tasks))[0]).toMatchObject({ priority: 'high', impact: 'low' })
  expect(describeProjects(updateTask(tasks, task.id, { impact: 'medium' }, '2026-12-29'), 'todo')).toContain('- #1 FEAT Leak [high priority, medium impact]')
  expect(parseBoard(JSON.stringify([{ id: 'a', num: 1, title: 'A', priority: 'urgent' }]))[0]).toMatchObject({ priority: null, impact: null })
})

test('a session started in a project folder works on that project, even before its first task', () => {
  expect(homeProject('C:\\projects\\sudoku', 'C:/projects')).toBe('sudoku')
  expect(homeProject('c:/projects/web-shop/', 'C:/projects')).toBe('web-shop')
  expect(homeProject('C:\\projects\\bakery\\.claude\\worktrees\\fix-92', 'C:/projects')).toBe('bakery')
  expect(homeProject('C:\\Users\\me\\.claude\\mods\\robots', 'C:/projects')).toBe('mods')
  expect(homeProject('C:\\projects', 'C:/projects')).toBeUndefined()
  expect(homeProject('C:\\Users\\me', 'C:/projects')).toBeUndefined()

  const tasks = parseBoard(JSON.stringify([{ id: 'a7', title: 'A7', num: 1 }, { id: 'about', title: 'About', num: 2, project: 'web-shop' }]))
  expect(projects(tasks, 'sudoku')).toEqual(['general', 'sudoku', 'web-shop'])
  expect(pickProject(tasks, null, 'sudoku')).toBe('sudoku')
  expect(pickProject(tasks, 'web-shop', 'sudoku')).toBe('web-shop')
  expect(pickProject(tasks, null, null)).toBe('general')
})

test('a task done over 30 days ago is old, and both files read as one board', () => {
  const now = new Date(2026, 11, 31, 12).getTime(), done = (num: number, done_on: string | null, id = `d${num}`) => ({ id, num, title: `Done ${num}`, status: 'done', done_on })
  const [old, edge, undated, open] = parseBoard(JSON.stringify([done(1, '2026-11-30'), done(2, '2026-12-01'), done(3, null), { id: 'd1', num: 4, title: 'Open', done_on: '2026-01-01' }]))
  expect([old, edge, undated, open].map(t => isOld(t!, now))).toEqual([true, false, false, false])
  expect(oldFile('C:/Users/me/.claude/robots/board.json')).toBe('C:/Users/me/.claude/robots/board.done.json')
  const both = withOld([open!, edge!], [old!, { ...edge!, title: 'Stale' }, undated!], [3])
  expect(both.map(t => [t.num, t.title])).toEqual([[4, 'Open'], [2, 'Done 2'], [1, 'Done 1']]) // the board's own wins, and what is gone stays gone
  expect(new Set(both.map(t => t.id)).size).toBe(3)
})
