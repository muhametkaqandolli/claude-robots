import { expect, mock, test } from 'claude-code/testing'

import { addTask, parseBoard, readBoard, serialize, updateTask } from './board'

const FILE = 'C:/Users/me/.claude/robots/board.json'
const SETTINGS = 'C:/Users/me/.claude/robots/settings.json'
/** A path as the tests keep it. On a Mac C:/ is no full path, so Claude Code puts the folder of the session before it. */
const slashes = (path: string) => path.replace(/\\/g, '/').replace(/^.+\/(?=C:\/)/, '')
const START = serialize(parseBoard(JSON.stringify([
  { id: 'a7', title: 'Export the orders as CSV', kind: 'feature', status: 'todo', rank: 1000, note: 'With a header row.' },
  { id: 'hours', title: 'Opening hours', kind: 'question', status: 'waiting', rank: 1000 },
  { id: 'old', title: 'Price list', status: 'done', ref: 'cb05115', rank: 1000, done_on: '2026-10-09' },
])))

test('the board draws on desktop and terminal, and Done moves a task with a burst', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  const files = new Map([[FILE, START]])
  let mtime = 1
  on('fs.exists', ($, e) => ({ value: files.has(slashes(e.path)) }))
  on('fs.read', ($, e) => ({ value: files.get(slashes(e.path)) ?? '' }))
  on('fs.write', ($, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== mtime) return { value: { isSet: false, version: mtime } }
    files.set(slashes(e.path), e.text)
    mtime++
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: mtime } }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: mtime, version: mtime, isLink: false } }))
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ plugin: 'robots', surface, component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
    await ui.drawn()
    if (surface === 'desktop') {
      // the board loads from its file on the first change: here, a task typed in
      await ui.input({ key: 'add:0', text: 'fix: export cuts the last row' })
      expect(await ui.find({ key: 't:export-cuts-the-last-row' })).toBeDefined()
    expect(parseBoard(files.get(FILE) ?? '').find(t => t.id === 'export-cuts-the-last-row')?.num).toBe(4)
    }
    expect(await ui.find({ type: 'Text', text: /Next #1 Export/ })).toBeDefined()
    await ui.press({ key: 'f:waiting' })
    expect(await ui.find({ key: 't:a7' })).toBeUndefined()
    expect(await ui.find({ key: 't:hours' })).toBeDefined()
    await ui.press({ key: 'f:all' })
    await ui.unmount()
  }

  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  await ui.press({ key: 't:a7' })
  expect(await ui.find({ type: 'Text', text: 'With a header row.' })).toBeDefined()
  await ui.press({ key: 'mv:a7:doing' })
  await clock.advance(5000)
  for (let i = 0; i < 12; i++) { // a task in progress keeps no clock running
    await clock.advance(120)
    expect(await ui.find({ type: 'Text', text: /^◐ $/ })).toBeDefined()
  }
  await ui.press({ key: 'mv:a7:done' })
  expect(parseBoard(files.get(FILE) ?? '').find(t => t.id === 'a7')?.status).toBe('done')
  expect(toasts).toEqual(['✓ Done: #1 Export the orders as CSV'])
  expect(await ui.find({ type: 'Text', text: /DONE 2/ })).toBeDefined()
  await clock.advance(5000)
  await ui.unmount()
})

test('a task is edited in the pane, and what another session wrote meanwhile is not lost', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  const files = new Map([[FILE, START]])
  let mtime = 1
  on('fs.exists', ($, e) => ({ value: files.has(slashes(e.path)) }))
  on('fs.read', ($, e) => ({ value: files.get(slashes(e.path)) ?? '' }))
  on('fs.write', ($, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== mtime) return { value: { isSet: false, version: mtime } }
    files.set(slashes(e.path), e.text)
    mtime++
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: mtime } }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: mtime, version: mtime, isLink: false } }))
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  const a7 = () => parseBoard(files.get(FILE) ?? '').find(t => t.id === 'a7')
  const theirs = (patch: object) => {
    files.set(FILE, serialize(updateTask(parseBoard(files.get(FILE) ?? ''), 'a7', patch, '2026-12-30')))
    mtime++
  }
  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  await ui.input({ key: 'add:0', text: 'Recipes' }) // the board loads on the first change
  const open = async () => {
    await ui.press({ key: 'edit:a7' })
    expect(await ui.find({ key: 'mv:a7:doing' })).toBeUndefined()
  }
  const type = (field: string, text: string) => ui.input({ key: `${field}:a7`, text, kind: 'change' })

  await ui.press({ key: 't:a7' })
  await open()
  expect((await ui.find({ key: 'note:a7' }))?.props.value).toBe('With a header row.')
  await type('title', 'Export the\norders') // both fields, then Save
  await type('note', 'With a header row.\nAnd totals. ')
  await ui.press({ key: 'save:a7' })
  expect([a7()?.title, a7()?.note, a7()?.num, a7()?.status]).toEqual(['Export the orders', 'With a header row.\nAnd totals.', 1, 'todo'])
  expect(await ui.find({ key: 'save:a7' })).toBeUndefined()

  await open() // Enter in one field saves the other too
  await type('title', 'Export orders')
  await ui.input({ key: 'note:a7', text: 'Short' })
  expect([a7()?.title, a7()?.note]).toEqual(['Export orders', 'Short'])

  await open() // nothing of a cancelled one stays
  await type('title', 'Nonsense')
  await ui.press({ key: 'f:waiting' }) // drawn anew, the field shows what Save would write
  expect(await ui.find({ key: 'title:a7' })).toBeUndefined()
  await ui.press({ key: 'f:all' })
  expect((await ui.find({ key: 'title:a7' }))?.props.value).toBe('Nonsense')
  await ui.press({ key: 'cancel:a7' })
  await open()
  await ui.press({ key: 'save:a7' })
  expect(a7()?.title).toBe('Export orders')

  await open()
  for (const bad of [' \n ', 'x'.repeat(201)]) {
    await type('title', bad)
    await ui.press({ key: 'save:a7' })
    expect(toasts.pop()).toMatch(/needs a title|at most 200/)
  }
  expect(a7()?.title).toBe('Export orders')
  await type('title', 'Export all orders')
  theirs({ note: 'Theirs' }) // another field: both stay
  await ui.press({ key: 'save:a7' })
  expect([a7()?.title, a7()?.note]).toEqual(['Export all orders', 'Theirs'])

  await open()
  await type('note', 'Mine')
  theirs({ note: 'Theirs again' }) // the same field: said first
  await ui.press({ key: 'save:a7' })
  expect([a7()?.note, toasts.pop()]).toEqual(['Theirs again', expect.stringMatching(/^Another session changed/)])
  expect(await ui.find({ key: 'save:a7' })).toBeDefined()
  await ui.press({ key: 'save:a7' })
  expect(a7()?.note).toBe('Mine')

  await open()
  await type('note', 'Still typing')
  await ui.press({ key: 'priority:a7:high' })
  await ui.press({ key: 'impact:a7:low' })
  expect([a7()?.priority, a7()?.impact, a7()?.note]).toEqual(['high', 'low', 'Mine'])
  await ui.press({ key: 'priority:a7:high' })
  expect(a7()?.priority).toBe(null)
  await ui.press({ key: 'save:a7' })
  expect([a7()?.note, a7()?.impact]).toEqual(['Still typing', 'low'])

  await open()
  files.set(FILE, serialize(parseBoard(files.get(FILE) ?? '').filter(t => t.id !== 'a7')))
  mtime++
  await type('note', 'Too late')
  await ui.press({ key: 'save:a7' })
  expect([a7(), toasts.pop()]).toEqual([undefined, 'That task is not on the board any more.'])
  await clock.advance(5000)
  await ui.unmount()
})

test('the pane shows one project at a time, and a task typed in goes to the one shown', async ($, on) => {
  mock.clock(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  const files = new Map([[SETTINGS, '{"projects":"C:/projects"}'], [FILE, serialize(parseBoard(JSON.stringify([
    { id: 'a7', title: 'Export the orders as CSV', status: 'todo', rank: 1000 },
    { id: 'about', title: 'About page contrast', project: 'web-shop', kind: 'fix', status: 'todo', rank: 1000 },
  ])))]])
  let mtime = 1
  on('fs.exists', ($, e) => ({ value: files.has(slashes(e.path)) }))
  on('fs.read', ($, e) => ({ value: files.get(slashes(e.path)) ?? '' }))
  on('fs.write', ($, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== mtime) return { value: { isSet: false, version: mtime } }
    files.set(slashes(e.path), e.text)
    mtime++
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: mtime } }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: mtime, version: mtime, isLink: false } }))
  const status: string[] = []
  on('ui.status', ($, e) => {
    status.push(e.text ?? '')
    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  await ui.input({ key: 'add:0', text: 'Bulk import' })
  expect(await ui.find({ key: 't:a7' })).toBeDefined()
  expect(await ui.find({ key: 't:about' })).toBeUndefined()
  expect(parseBoard(files.get(FILE) ?? '').find(t => t.id === 'bulk-import')?.project).toBe('general')

  await ui.press({ key: 'p:web-shop' })
  expect(await ui.find({ key: 't:about' })).toBeDefined()
  expect(await ui.find({ key: 't:a7' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Next #2 About page contrast/ })).toBeDefined()
  expect(status.at(-1)).toMatch(/^web-shop ✓ 0\/1 done/)
  await ui.input({ key: 'add:1', text: 'fix: footer map' })
  expect(parseBoard(files.get(FILE) ?? '').find(t => t.id === 'footer-map')).toMatchObject({ project: 'web-shop', kind: 'fix' })
  expect(await ui.find({ key: 't:footer-map' })).toBeDefined()
  await ui.unmount()
})

test('a session in a new project folder shows that project and files new tasks under it', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  const files = new Map([[SETTINGS, '{"projects":"C:/projects"}'], [FILE, serialize(parseBoard(JSON.stringify([
    { id: 'a7', title: 'Export the orders as CSV', status: 'todo', rank: 1000 },
  ])))]])
  let mtime = 1
  on('fs.exists', ($, e) => ({ value: files.has(slashes(e.path)) }))
  on('fs.read', ($, e) => ({ value: files.get(slashes(e.path)) ?? '' }))
  on('fs.write', ($, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== mtime) return { value: { isSet: false, version: mtime } }
    files.set(slashes(e.path), e.text)
    mtime++
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: mtime } }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: mtime, version: mtime, isLink: false } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'board' } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__robots__${e.name}` } }))
  on('session.root', () => ({ value: 'C:\\projects\\sudoku' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const board = () => parseBoard(files.get(FILE) ?? '')

  await $.session.start({ cwd: 'C:\\projects\\sudoku', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  expect(await ui.find({ key: 'p:sudoku' })).toBeDefined()
  expect(await ui.find({ key: 't:a7' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Nothing planned/ })).toBeDefined()

  await $.tool.call({ tool: 'mcp__robots__task_add', title: 'Hint button' })
  await $.tool.call({ tool: 'mcp__robots__task_add', title: 'Oven bug', project: 'bakery' })
  for (const title of ['x'.repeat(201), ' \n ']) expect(JSON.stringify(await $.tool.call({ tool: 'mcp__robots__task_update', id: '1', title } as any))).toMatch(/at most 200|needs a title/)
  expect(board().find(t => t.id === 'hint-button')?.project).toBe('sudoku')
  expect(board().find(t => t.id === 'oven-bug')?.project).toBe('bakery')
  expect(await ui.find({ key: 't:hint-button' })).toBeDefined()

  const taken = Math.max(...board().map(t => t.num))
  await $.tool.call({ tool: 'mcp__robots__task_add', title: 'Mistake' })
  await $.tool.call({ tool: 'mcp__robots__task_delete', id: String(taken + 1) })
  expect(JSON.stringify(await $.tool.call({ tool: 'mcp__robots__task_add', title: 'Right' }))).toContain(`#${taken + 2} `) // not the number of the deleted one
  await $.tool.call({ tool: 'mcp__robots__task_delete', id: String(taken + 2) })

  // what Claude deleted comes back from the pane, one after the other
  expect(await ui.find({ type: 'Text', text: /^Deleted: #\d+ Right$/ })).toBeDefined()
  await ui.press({ key: `undo:${taken + 2}` })
  expect(board().find(t => t.num === taken + 2)).toMatchObject({ title: 'Right', project: 'sudoku', status: 'todo' })
  expect(await ui.find({ key: 't:right' })).toBeDefined()
  await ui.press({ key: `undo:${taken + 1}` })
  expect(board().some(t => t.title === 'Mistake')).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^Deleted/ })).toBeUndefined()
  for (const id of [taken + 1, taken + 2]) await $.tool.call({ tool: 'mcp__robots__task_delete', id: String(id) })
  const oven = board().find(t => t.id === 'oven-bug')!
  await $.tool.call({ tool: 'mcp__robots__task_delete', id: String(oven.num) })
  await ui.press({ key: `undo:${oven.num}` }) // the last of its project, whose tab went with it
  expect(board().find(t => t.num === oven.num)).toEqual(oven)
  const before = files.get(FILE)!
  files.set(FILE, serialize(board().filter(t => t.id !== 'hint-button'), 99, board().filter(t => t.id === 'hint-button').map(task => ({ task, at: readBoard(before).deleted[0]!.at })))) // another session deletes one
  mtime++
  await clock.advance(2500)
  expect(await ui.find({ type: 'Text', text: /^Deleted: #\d+ Hint button$/ })).toBeDefined()
  files.set(FILE, before)
  mtime++
  await clock.advance(2500)

  const num = board().find(t => t.id === 'oven-bug')?.num
  await $.tool.call({ tool: 'mcp__robots__task_update', id: String(num), status: 'done', note: 'The fuse was loose' })
  const asked = async (more: object) => JSON.stringify(await $.tool.call({ tool: 'mcp__robots__board', ...more } as any))
  expect(await asked({ project: 'bakery' })).not.toContain('The fuse was loose')
  expect(await asked({ id: `#${num}` })).toContain('The fuse was loose')
  expect(await asked({ id: '999' })).toContain('No task 999')
  // its own project in full, the others only counted, and everything only for a real yes
  for (const more of [{}, { all: false }, { all: 'no' }]) {
    expect(await asked(more)).toMatch(/# sudoku.*Hint button.*- bakery: 0 open, 1 done/)
    expect(await asked(more)).not.toMatch(/# bakery|Oven bug/)
  }
  expect(await asked({ status: 'done' })).not.toContain('Hint button')
  expect(await asked({ all: true })).toMatch(/# bakery.*Oven bug.*# sudoku.*Hint button/)
  expect(await asked({ project: 'bakery' })).not.toMatch(/sudoku/)

  await ui.input({ key: 'add:0', text: 'Daily puzzle' })
  expect(board().find(t => t.id === 'daily-puzzle')?.project).toBe('sudoku')
  await ui.unmount()
})

/** A board that other sessions write too: `meanwhile` runs once, right after this session's next read. */
function shared(on: any, text: string) {
  const file = { text, version: 1, meanwhile: null as null | (() => void), toasts: [] as string[] }
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('fs.exists', () => ({ value: true }))
  on('fs.read', (_: any, e: any) => {
    if (!e.path.replace(/\\/g, '/').endsWith('/board.json')) return { value: '{}' }
    const value = file.text, then = file.meanwhile
    file.meanwhile = null
    then?.()
    return { value }
  })
  on('fs.write', (_: any, e: any) => {
    if (e.ifVersion !== undefined && e.ifVersion !== file.version) return { value: { isSet: false, version: file.version } }
    file.text = e.text
    file.version++
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: file.version } }
  })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: file.version, version: file.version, isLink: false } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => {
    file.toasts.push(e.text)
    return { value: undefined }
  })
  return file
}

test('a session in a worktree beside a repo files its tasks under that repo', async ($, on) => {
  mock.clock(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  const files = new Map([[SETTINGS, '{"projects":"C:/PROJEC~1"}'], [FILE, serialize([])], // the short name of C:/projects, which git doesn't write
    ['C:/projects/web-shop-wt/.git', 'gitdir: C:/projects/web-shop/.git/worktrees/web-shop-wt\n'], ['C:/projects/web-shop/.git/worktrees/web-shop-wt/gitdir', 'C:/projects/web-shop-wt/.git\n'],
    ['C:/projects/copy/.git', 'gitdir: C:/projects/web-shop/.git/worktrees/web-shop-wt\n']])
  let root = '', mtime = 1
  const key = (path: string) => slashes(path).replace('PROJEC~1', 'projects')
  on('fs.exists', ($, e) => ({ value: files.has(key(e.path)) }))
  on('fs.read', ($, e) => {
    const text = files.get(key(e.path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', ($, e) => {
    files.set(key(e.path), e.text)
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: ++mtime } }
  })
  on('fs.stat', ($, e) => ({ value: { kind: 'file' as const, size: 1, mtimeMs: mtime, version: mtime, isLink: false, realPath: key(e.path).replace(/\//g, '\\') } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'board' } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__robots__${e.name}` } }))
  on('session.root', () => ({ value: root }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  for (root of ['C:\\PROJEC~1\\web-shop-wt\\src', 'C:\\PROJEC~1\\copy', 'C:\\PROJEC~1\\bakery', 'C:\\PROJEC~1\\My App\\src']) {
    await $.session.start({ cwd: root, surface: 'desktop', isInteractive: true })
    await $.tool.call({ tool: 'mcp__robots__task_add', title: 'Mine' } as any)
  }
  expect(parseBoard(files.get(FILE) ?? '').map(t => t.project)).toEqual(['web-shop', 'copy', 'bakery', 'my app'])

  // a folder with a space has its board like any other: shown, chosen and named to the tools
  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  expect(await ui.find({ key: 't:mine-4' })).toBeDefined()
  await ui.press({ key: 'p:bakery' })
  expect(await ui.find({ key: 't:mine-4' })).toBeUndefined()
  await ui.press({ key: 'p:my app' })
  expect(await ui.find({ key: 't:mine-4' })).toBeDefined()
  expect(JSON.stringify(await $.tool.call({ tool: 'mcp__robots__board', project: 'My App' } as any))).toContain('#4')
  expect(JSON.stringify(await $.tool.call({ tool: 'mcp__robots__task_add', title: 'X', project: 'a\nb' } as any))).toContain('A project is a folder name')
  await ui.unmount()
})

test('two sessions that change the board at the same moment lose nothing', async ($, on) => {
  mock.clock(on)
  const file = shared(on, START)
  const theirs = (change: (tasks: ReturnType<typeof parseBoard>) => ReturnType<typeof parseBoard>) => () => {
    file.text = serialize(change(parseBoard(file.text)))
    file.version++
  }
  const board = () => parseBoard(file.text)

  file.meanwhile = theirs(tasks => addTask(tasks, { title: 'Theirs' }, '2026-12-30').tasks)
  const added = JSON.stringify(await $.tool.call({ tool: 'mcp__robots__task_add', title: 'Mine' } as any))
  expect(board().map(t => [t.num, t.title])).toEqual([[1, 'Export the orders as CSV'], [2, 'Opening hours'], [3, 'Price list'], [4, 'Theirs'], [5, 'Mine']])
  expect(added).toContain('Added #5') // the number it really got

  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  await ui.press({ key: 't:a7' })
  file.meanwhile = theirs(tasks => updateTask(tasks, 'hours', { status: 'done' }, '2026-12-30'))
  await ui.press({ key: 'mv:a7:doing' })
  expect([board().find(t => t.id === 'a7')?.status, board().find(t => t.id === 'hours')?.status]).toEqual(['doing', 'done'])
  await ui.unmount()
})

test('a board that is still being written is read again, never replaced', async ($, on) => {
  const clock = mock.clock(on)
  const file = shared(on, START.slice(0, 40))
  const adding = $.tool.call({ tool: 'mcp__robots__task_add', title: 'Mine' } as any)
  await clock.advance(100)
  file.text = START
  file.version++
  await clock.advance(1000)
  expect(JSON.stringify(await adding)).toContain('Added #4')
  expect(parseBoard(file.text)).toHaveLength(4)

  const broken = file.text = START.slice(0, 40) // for good, such as after a slip in an editor
  file.version++
  const refused = $.tool.call({ tool: 'mcp__robots__task_add', title: 'Again' } as any).then(JSON.stringify, String)
  await clock.advance(10_000)
  expect(await refused).toContain('Could not write the board file')
  expect(file.text).toBe(broken)
})

const KNOWN = JSON.parse(START).tasks
for (const [what, text, why] of [
  ['another list', '{"columns":[{"name":"To do","cards":["Mine"]}]}', 'no list of tasks'],
  ['tasks by id', '{"tasks":{"a7":{"title":"Mine"}}}', 'no list of tasks'],
  ['nothing', 'null', 'no list of tasks'],
  ['a later format', JSON.stringify({ version: 2, tasks: KNOWN }), 'a format this version does not know'],
  ['a task without an id', JSON.stringify({ version: 1, tasks: [...KNOWN, { title: 'By hand' }] }), 'Task 4 in its list has no id'],
  ['an empty task', JSON.stringify({ version: 1, tasks: [null, ...KNOWN] }), 'Task 1 in its list has no id'],
  ['cut off', START.slice(0, 40), 'not valid JSON'],
] as const) test(`a board file the mod does not understand is left alone, and the pane says why: ${what}`, async ($, on) => {
  const clock = mock.clock(on)
  const file = shared(on, START)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'board' } }))
  on('tool.register', ($: any, e: any) => ({ value: { tool: `mcp__robots__${e.name}` } }))
  on('session.root', () => ({ value: 'C:\\Users\\me' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: 'C:\\Users\\me', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  const banner = () => ui.find({ type: 'Text', text: /Can't use the board file/ })
  const tool = async (name: string, more: object) => {
    const said = $.tool.call({ tool: `mcp__robots__${name}`, ...more } as any).then(JSON.stringify, String)
    await clock.advance(3000)
    return await said
  }
  const good = file.version
  file.text = text
  file.version++
  await clock.advance(6000)
  expect((await banner())?.text).toContain(why)
  expect(await ui.find({ key: 't:a7' })).toBeDefined() // what it knew stays in sight
  expect(await tool('board', {})).toContain(why)
  for (const [name, more] of [['task_add', { title: 'Mine' }], ['task_update', { id: '1', status: 'done' }], ['task_delete', { id: '1' }]] as const) expect(await tool(name, more)).toContain(why)
  await ui.press({ key: 't:a7' })
  for (const act of [() => ui.press({ key: 'mv:a7:doing' }), () => ui.input({ key: 'add:0', text: 'Mine' }), async () => { await ui.press({ key: 'del:a7' }); await ui.press({ key: 'del:a7' }) }]) {
    file.toasts.length = 0
    const done = act()
    await clock.advance(3000)
    await done
    await clock.advance(3000)
    expect([why, file.toasts.length, file.toasts[0]]).toEqual([why, 1, expect.stringContaining(why)])
  }
  expect(await ui.find({ key: 'add:0' })).toBeDefined() // what was typed stays in the field
  expect(file.text).toBe(text)

  file.text = START
  file.version = good // a backup, with the date it had
  await clock.advance(6000)
  expect(await banner()).toBeUndefined()
  expect(await tool('task_add', { title: 'Mine' })).toContain('Added #4')
  await ui.unmount()
})

test('the tools say the board rules too, for where Claude Code skips the system prompt text', async ($, on) => {
  mock.clock(on)
  shared(on, START)
  const said: Record<string, string> = {}
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'board' } }))
  on('tool.register', (_: any, e: any) => {
    said[e.name] = e.description
    return { value: { tool: `mcp__robots__${e.name}` } }
  })
  on('session.root', () => ({ value: 'C:\\Users\\me' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: 'C:\\Users\\me', surface: 'desktop', isInteractive: true })
  for (const [tool, rules] of Object.entries({
    board: ['before suggesting what to work on next'],
    task_add: ['same turn as the work', 'gets put off', 'priority and impact', 'already has tasks', 'asks to track', 'folder the session started in'],
    task_update: ['same turn as the work', 'doing when you start', 'commit hash', 'CI is green', 'no remote', 'waiting when it is blocked'],
  })) for (const rule of rules) expect(said[tool]).toContain(rule)
})

test('what another session changed shows in the pane, also after Claude read the board here', async ($, on) => {
  const clock = mock.clock(on)
  const file = shared(on, START)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.register', () => ({ value: { command: 'board' } }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__robots__${e.name}` } }))
  on('session.root', () => ({ value: 'C:\\Users\\me' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: 'C:\\Users\\me', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'robots', surface: 'desktop', component: 'Pane', requestId: 'tasks', props: { title: 'Tasks', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  file.text = serialize(addTask(parseBoard(file.text), { title: 'Theirs' }, '2026-12-30').tasks)
  file.version++
  const outside = JSON.stringify(await $.tool.call({ tool: 'mcp__robots__board' } as any)) // a session in no project has none to show in full
  expect(outside).toMatch(/Projects, only counted here.* open, /)
  expect(outside).not.toContain('Theirs')
  await clock.advance(3000)
  expect(await ui.find({ key: 't:theirs' })).toBeDefined()
  await ui.unmount()
})
