import { expect, test } from 'claude-code/testing'

import { addTask, bar, describe, describeProjects, diffEffects, findTask, homeProject, lane, nextUp, parseBoard, parseQuick, pickProject, projects, serialize, updateTask } from './board'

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

test('typed prefixes set the kind', () => {
  expect(parseQuick('fix: export cuts the last row')).toEqual({ title: 'Export cuts the last row', kind: 'fix' })
  expect(parseQuick('ask: Which blue?')).toEqual({ title: 'Which blue?', kind: 'question' })
  expect(parseQuick('setup: calendar notifications')).toEqual({ title: 'Calendar notifications', kind: 'setup' })
  expect(parseQuick('Recipes')).toEqual({ title: 'Recipes', kind: 'feature' })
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
    { id: 'odd', title: 'Odd', num: 3, project: 'no spaces allowed' },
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
