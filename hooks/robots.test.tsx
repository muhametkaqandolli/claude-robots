import { expect, mock, test } from 'claude-code/testing'

import { robotPicture } from '../shared/robot.mjs'
import { proof } from './proof'

const PANE = { plugin: 'robots', component: 'Pane', requestId: 'robots', props: { title: 'Robots', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const
const one = { id: 'me', reload: [], context: null, queue: null, key: 'local_me', name: 'mod-developer', asleep: false, helpers: [{ id: 'h1', type: 'reviewer', task: 'Check the diff', doing: 'Read x' }], title: 'Build the mod', project: 'web-shop', state: 'working', doing: 'Run the tests', link: 'claude://a', step: { at: 3, of: 5, name: 'Build it', blocked: null } }
const VIEW = {
  sessions: [
    { id: 'other', reload: ['tasks-mod', 'robots'], context: 82.4, queue: null, key: 'local_other', name: null, asleep: false, helpers: [], title: 'Late orders', project: 'bakery', state: 'needs', doing: 'Needs your OK: Push the branch', link: 'claude://b', branch: 'feat/orders', pr: { number: 79, url: 'https://github.com/o/r/pull/79', tone: 'critical', text: 'CI failed: Tests' } },
    one,
    { id: 'term', reload: [], context: null, queue: null, key: 'term', name: null, asleep: false, helpers: [], title: 'Plan', project: 'cluster', state: 'resting', doing: 'Resting', link: null },
    { id: 'zz', reload: [], context: null, queue: null, key: 'local_zz', name: 'Sleeper', asleep: true, helpers: [], title: 'Old', project: 'blog', state: 'resting', doing: 'Asleep. Click to go on', link: 'claude://z' },
  ],
  tasks: [
    ...[1, 2, 3, 4, 5, 6, 7].map(n => ({ num: n, project: 'web-shop', title: `Task ${n}`, status: 'todo', robot: n === 1 ? 'local_other' : null })),
    { num: 20, project: 'sudoku', title: 'Hints', status: 'todo', robot: null },
    { num: 21, project: 'gone', title: 'Lost', status: 'todo', robot: null },
    { num: 9, project: 'bakery', title: 'Orders', status: 'doing', robot: 'local_zz' },
    { num: 233, project: 'web-shop', title: 'Review the guide', status: 'waiting', robot: null }, // the server sends these last
  ],
  folders: ['C:/projects', 'C:/projects/blog', 'C:/projects/sudoku'],
  today: 123456,
  sound: false,
  limits: { five: { pct: 62.4, resetsAt: '2026-12-29T00:30:00Z', runsOutAt: Date.parse('2026-12-28T23:00:00Z') }, week: { pct: 49, resetsAt: '2027-01-01T20:00:00Z' } },
}
/** What the server always says too; every session runs in its project's own folder, unless a test says otherwise. */
const whole = (v: any) => ({ ...v, sessions: v.sessions.map((s: any) => ({ home: s.project, waits: false, step: null, pr: null, branch: null, ...s })), tasks: v.tasks.map((t: any) => ({ now: t.status, why: null, priority: null, impact: null, ...t })) })
const LIMITS = [{ kind: 'five_hour', percentUsed: 12.4, resetsAt: '2026-12-29T00:30:00Z' }]
let platform = 'windows'

/** The world beneath the mod: a dashboard server that is up or down, and what was sent to it. */
const KEY = 'a1'.repeat(32)

let begun = 0, open = 0 // calls to the server, each from when the mod reads the key, and programs it starts
/** Waits until no call is under way. They make their proofs in real time, which no mocked clock moves on; the last bit is for what the mod does with the answer. */
async function settled() {
  let seen = begun, quiet = 0, since = performance.now()
  while (open > 0 || quiet < 150 || performance.now() - since < 25) {
    await crypto.subtle.digest('SHA-256', new Uint8Array(1))
    quiet++
    if (begun !== seen || open > 0) [seen, quiet, since] = [begun, 0, performance.now()]
  }
}

/** A pane whose presses are over once the call they make has its proof, which takes a moment. */
async function mount($: any, what: any) {
  const ui = await $.ui.mount(what)
  const after = async (done: Promise<unknown>) => {
    await done
    await settled()
  }
  /** What should be there. A slow computer may draw it later than settled() waits. */
  const see = async (q: any) => {
    const since = performance.now()
    for (;;) {
      const found = await ui.find(q)
      if (found || performance.now() - since > 2000) return found
      await settled()
    }
  }
  return { see, find: (q: any) => ui.find(q), findAll: (q: any) => ui.findAll(q), press: (q: any) => after(ui.press(q)), input: (q: any) => after(ui.input(q)), select: (q: any) => after(ui.select(q)), unmount: () => after(ui.unmount()) }
}

function world(on: any, isUp = () => true, alerts: () => any[] = () => [], prompt: () => string | null = () => null, pct = 62.4, patch: (v: any) => any = v => v) {
  open = 0
  const { advance } = mock.clock(on)
  const clock = { advance: async (ms: number) => { await advance(ms); await settled() } }
  on('session.root', () => ({ value: 'C:\\Users\\me' }))
  on('fs.exists', (_: any, e: any) => ({ value: !e.path.endsWith('.done.json') }))
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  const sent = { reports: [] as any[], opened: [] as string[], decided: [] as any[], prompts: [] as string[], closed: [] as any[], looked: [] as any[], app: null as string | null, refuse: false, pane: 'shown' as 'shown' | 'behind' | 'waits' | 'closed', promptId: null as string | null, runs: [] as string[][], stdin: undefined as string | undefined, exitCode: 0, toasts: [] as string[], server: 'ours' as 'ours' | 'older' | 'other' | 'repeats', key: KEY as string | null, asked: [] as string[], answers: [] as string[], readBoard: null as null | (() => unknown), version: '0.2.0', quits: 204, settings: null as string | null, panes: [] as string[] }
  on('command.register', () => ({ value: { command: 'robots' } }))
  on('ui.open', (_: any, e: any) => { sent.panes.push(e.id); return { value: { isPlaced: true } } })
  on('ui.panes', () => ({ value: sent.pane === 'closed' ? [] : [{ id: 'robots', title: 'Robots', isShown: sent.pane === 'shown', isFocused: false, isPlaced: sent.pane !== 'waits' }] }))
  on('ui.toast', (_: any, e: any) => { sent.toasts.push(e.text); return { value: undefined } })
  on('prompt.submit', (_: any, e: any) => { sent.prompts.push(e.text); return { text: e.text } })
  on('mcp.call', (_: any, e: any) => {
    if (JSON.stringify(e).includes('get_session')) {
      sent.looked.push(e)
      return { value: { content: [{ type: 'text', text: sent.app ?? JSON.stringify({ isArchived: sent.closed.length > 0 && !sent.refuse }) }], isError: sent.app !== null } }
    }
    sent.closed.push(e)
    return { value: { content: [{ type: 'text', text: sent.refuse ? 'It is still working.' : 'Archived.' }], isError: sent.refuse } }
  })
  on('tool.register', () => ({ value: { tool: 'mcp__robots__queue_task' } }))
  on('session.id', () => ({ value: 'me' }))
  on('session.info', () => ({ value: { platform } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000, percent: 41 }, rateLimits: LIMITS } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('process.run', async (_: any, e: any) => {
    [begun, open] = [begun + 1, open + 1]
    sent.runs.push([...e.argv])
    sent.stdin = e.init?.stdin ?? e.stdin
    open--
    return { value: { exitCode: sent.exitCode, stdout: '', stderr: '' } }
  })
  on('fs.read', (_: any, e: any) => {
    if (e.path.replace(/\\/g, '/').endsWith('/.claude-plugin/plugin.json')) return { value: JSON.stringify({ version: sent.version }) }
    if (sent.settings !== null && e.path.endsWith('settings.json')) return { value: sent.settings }
    if (!/\.claude\/robots\/key$/.test(e.path.replace(/\\/g, '/'))) {
      if (!sent.readBoard || e.path.endsWith('settings.json')) throw new Error('ENOENT')
      return sent.readBoard()
    }
    if (sent.key === null) throw new Error('ENOENT')
    if (sent.key) [begun, open] = [begun + 1, open + 1]
    return { value: sent.key + '\n' }
  })
  let first = '' // an answer from before, for a server that repeats it
  on('http.fetch', async (_: any, e: any) => {
    const asksWho = e.url.endsWith('/api/hello')
    try {
      return await answer(e)
    } finally {
      if (!asksWho || !isUp() || sent.server !== 'ours') open-- // after a good hello comes the call itself
    }
  })
  const names: string[] = [] // each view's name, as the server gives them
  const viewFor = (has: unknown, { outdated, ...view }: any) => {
    const text = JSON.stringify(view)
    if (!names.includes(text)) names.push(text)
    const id = `v${names.indexOf(text)}`
    sent.answers.push(has === id ? 'same' : id)
    return has === id ? { same: true, id, outdated } : { ...view, id, outdated }
  }
  const answer = async (e: any) => {
    if (!isUp()) throw new Error('refused')
    const h = e.init.headers
    sent.asked.push(e.url.slice('http://127.0.0.1:4600'.length))
    expect(h['x-robots-proof']).toBe(await proof(KEY, 'ask', e.init.method, e.url.slice('http://127.0.0.1:4600'.length), h['x-robots-at'], h['x-robots-nonce'], e.init.body ?? ''))
    expect(JSON.stringify(e)).not.toContain(KEY)
    const reply = async (text: string, status = 200) => {
      const right = await proof(sent.server === 'other' ? 'b2'.repeat(32) : KEY, 'answer', h['x-robots-nonce'], String(status), text)
      if (sent.server === 'ours') first ||= right
      return { value: { status, ok: status < 300, headers: sent.server === 'older' ? {} : { 'x-robots-proof': sent.server === 'repeats' ? first : right }, text } }
    }
    if (e.url.endsWith('/api/hello')) return reply('')
    if (e.url.endsWith('/api/page')) return reply('cd'.repeat(32))
    if (e.url.endsWith('/api/report')) { sent.reports.push(JSON.parse(e.init.body)); return reply(JSON.stringify({ ...viewFor(JSON.parse(e.init.body).has, { ...whole(patch(VIEW)), limits: { ...VIEW.limits, five: { ...VIEW.limits.five, pct } }, tight: pct >= 80 ? { name: '5-hour', ...VIEW.limits.five, pct } : null }), alerts: alerts(), prompt: prompt(), promptId: sent.promptId })) }
    if (/\/api\/(name|assign|start|new|queue|outcome|project|review|gone)$/.test(e.url)) sent.decided.push([e.url.split('/').pop(), JSON.parse(e.init.body)])
    if (e.url.endsWith('/api/quit')) {
      sent.decided.push(['quit', JSON.parse(e.init.body)])
      return reply('', sent.quits)
    }
    sent.opened.push(e.url)
    if (sent.refuse && e.url.endsWith('/api/sound')) return reply("Can't read settings.json", 409)
    return reply('', 204)
  }
  return { clock, sent }
}
const start = ($: any) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

test('on Linux the pane says where it works, and starts nothing', async ($, on) => {
  const { clock, sent } = world(on, () => false)
  for (const system of ['linux', 'wsl']) {
    platform = system
    await start($)
    const ui = await mount($, { ...PANE, surface: 'desktop' })
    await clock.advance(9000)
    expect(await ui.see({ type: 'Text', text: /works on Windows and macOS only/ })).toBeDefined()
    expect(sent.runs.length).toBe(0)
    await ui.unmount()
  }
  platform = 'windows'
})

test('on a Mac the pane starts the server and opens the page, without the key among the arguments', async ($, on) => {
  let isUp = false
  const { clock, sent } = world(on, () => isUp)
  platform = 'macos'
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect([sent.runs.length, sent.runs[0]![0], sent.runs[0]!.at(-1)]).toEqual([1, '/bin/sh', expect.stringMatching(/\/server\/server\.mjs$/)])
  isUp = true
  await clock.advance(6000)
  await ui.press({ key: 'page' })
  expect([sent.runs.at(-1), sent.stdin]).toEqual([['/usr/bin/osascript', '-'], `open location "http://127.0.0.1:4600/#${'cd'.repeat(32)}"\n`])
  await ui.unmount()
  platform = 'windows'
})

test('the settings keep the panes closed at the start and the background away', async ($, on) => {
  const { clock, sent } = world(on)
  for (const [settings, panes, moves] of [
    [null, ['tasks', 'robots'], true],
    ['{"open":false}', [], true],
    ['{"background":false}', ['tasks', 'robots'], false],
    ['{"open":"no","background":0}', ['tasks', 'robots'], true], // only false turns one off
    ['null', ['tasks', 'robots'], true],
    ['{"open":false,', ['tasks', 'robots'], true], // a typo: as without the file
  ] as const) {
    sent.settings = settings
    sent.panes.length = 0
    await start($)
    await clock.advance(3000)
    expect([settings, [...sent.panes].sort()]).toEqual([settings, [...panes].sort()])
    const ui = await mount($, { ...PANE, surface: 'desktop' })
    await clock.advance(3000)
    expect(await ui.see({ key: 'sound' })).toBeDefined()
    expect([settings, (await ui.findAll({ type: 'Svg' })).some((x: any) => x.props.alt === 'Slow lights and stars')]).toEqual([settings, moves])
    await ui.unmount()
  }
  sent.settings = '{"open":false}'
  await start($)
  sent.panes.length = 0
  await $.command.run({ command: 'robots' } as any)
  await $.command.run({ command: 'board' } as any)
  expect(sent.panes).toEqual(['robots', 'tasks']) // typed, they open all the same
})

test('the pane shows every session, and a press opens that one', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await mount($, { ...PANE, surface })
    await clock.advance(3000)
    const robots = (await ui.findAll({ type: 'Svg' })).filter((x: any) => /^Robot: /.test(x.props.alt)) // with the first answer, and no call for it
    if (surface === 'desktop') expect(robots.map((x: any) => x.props.source)).toContain(robotPicture('needs', 'bakery'))
    expect(sent.asked.filter((to: string) => to.startsWith('/robot'))).toEqual([])
    await clock.advance(3000)
    expect(await ui.see({ type: 'Text', text: /^bakery/ })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: 'Needs your OK: Push the branch' })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: /You are here/ })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: /Today 123K tokens written/ })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: /5 hours 62%, at this pace it runs out .*\d\d:\d\d, resets/ })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: /Week 49%, resets .*\d\d:\d\d/ })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: /Step 3 of 5: Build it/ })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: 'CI failed: Tests' })).toBeDefined()
    expect(await ui.see({ type: 'Text', text: 'feat/orders' })).toBeDefined()
    expect(await ui.see({ type: 'Link' })).toBeDefined()
    await ui.press({ key: 'sound' })
    expect(sent.opened.pop()).toBe('http://127.0.0.1:4600/api/sound')
    sent.refuse = true
    await ui.press({ key: 'sound' })
    expect([sent.toasts.pop(), sent.opened.pop()]).toEqual(["Can't read settings.json", 'http://127.0.0.1:4600/api/sound'])
    sent.refuse = false
    expect(await ui.find({ key: 's:term', type: 'Button' })).toBeUndefined() // a terminal session has no link
    expect(await ui.find({ key: 's:me', type: 'Button' })).toBeUndefined()
    await ui.press({ key: 's:other' })
    expect(sent.opened.pop()).toBe('http://127.0.0.1:4600/api/open?id=other')
    await ui.unmount()
  }
  expect(sent.reports[0].limits.five.pct).toBe(12.4)
})

test('a view this session has already is not sent again, and what comes with it still counts', async ($, on) => {
  let today = 1, alerts: any[] = [], prompt: string | null = null
  const { clock, sent } = world(on, () => true, () => alerts, () => prompt, 62.4, v => ({ ...v, today }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(3000)
  await clock.advance(3000)
  await clock.advance(3000)
  expect([sent.answers[0], sent.answers.at(-1), [...new Set(sent.answers)]]).toEqual(['v0', 'same', ['v0', 'same']])
  expect(await ui.see({ type: 'Text', text: /^bakery/ })).toBeDefined() // it stays as it was

  alerts = [{ id: 5, session: 'other', kind: 'needs', text: 'bakery needs you' }]
  prompt = 'Bake'
  sent.promptId = 'p1'
  await clock.advance(3000)
  expect([sent.answers.at(-1), sent.toasts.pop(), sent.prompts]).toEqual(['same', 'bakery needs you', ['Bake']])

  today = 2_000_000
  await clock.advance(3000)
  expect(sent.answers.at(-1)).toBe('v1')
  expect(await ui.see({ type: 'Text', text: /Today 2\.0M tokens written/ })).toBeDefined()
  await clock.advance(3000)
  expect(sent.answers.at(-1)).toBe('same')
  await ui.unmount()
})

test('a robot gets a name, shows its helpers, and stays when it sleeps', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: 'reviewer: Check the diff' })).toBeDefined()
  expect(await ui.see({ type: 'Text', text: /^Sleeper/ })).toBeDefined()
  await ui.press({ key: 'rename:local_other' })
  await ui.input({ key: 'name:local_other', text: 'Memi' })
  expect(sent.decided).toEqual([['name', { robot: 'local_other', name: 'Memi' }]])
  expect(await ui.find({ key: 'name:local_other' })).toBeUndefined()
  await ui.unmount()
})

test('to-dos open per project, are given to a robot, and start there', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.find({ key: 'give:2' })).toBeUndefined() // closed at first
  await ui.press({ key: 'p:web-shop' })
  expect(await ui.see({ key: 'give:5' })).toBeDefined()
  expect(await ui.find({ key: 'give:7' })).toBeUndefined()
  await ui.press({ key: 'all' })
  expect(await ui.see({ key: 'give:7' })).toBeDefined()
  expect(await ui.see({ key: 'give:233' })).toBeDefined() // waits for someone else, and says so
  expect(await ui.see({ type: 'Text', text: 'Waiting' })).toBeDefined()
  await ui.press({ key: 'give:2' })
  for (const key of ['to:local_other', 'to:term', 'to:local_zz']) expect(await ui.find({ key })).toBeUndefined() // other projects
  await ui.press({ key: 'to:local_me' })
  await ui.press({ key: 'back:1' })
  await ui.press({ key: 'go:1' })
  expect(sent.decided).toEqual([['assign', { task: 2, robot: 'local_me' }], ['assign', { task: 1, robot: null }], ['start', { task: 1 }]])
  expect(await ui.find({ key: 'go:9' })).toBeUndefined() // its robot sleeps
  await ui.press({ key: 'p:web-shop' })
  expect(await ui.find({ key: 'give:2' })).toBeUndefined()
  await ui.unmount()
})

test('a given to-do leaves the list, and Take back is on its robot unless that works on it', async ($, on) => {
  let now = 'todo', status = 'todo', robot = 'local_other'
  const { clock, sent } = world(on, () => true, () => [], () => null, 10, v => ({ ...v,
    tasks: v.tasks.filter((t: any) => t.num < 3).map((t: any) => ({ ...t, status: t.num === 1 ? status : 'todo', robot: t.num === 1 ? robot : null, now: t.num === 1 ? now : 'todo' })) }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.see({ type: 'Button', text: 'web-shop 1' })).toBeDefined() // counts only what is left to give
  await ui.press({ key: 'p:web-shop' })
  expect(await ui.see({ key: 'give:2' })).toBeDefined()
  expect(await ui.find({ key: 'give:1' })).toBeUndefined()
  for (const [state, can] of [['todo', true], ['sent', false], ['working', false], ['needs', false], ['paused', true], ['failed', true], ['asks', true], ['finished', true]] as const) {
    now = state
    await clock.advance(6000)
    expect([state, !!(await ui.find({ key: 'back:1' }))]).toEqual([state, can])
  }
  await ui.press({ key: 'back:1' })
  expect(sent.decided).toEqual([['assign', { task: 1, robot: null }]])
  now = status = 'waiting' // for someone else: the list shows it too
  await clock.advance(6000)
  expect(await ui.see({ key: 'back:1' })).toBeDefined()
  now = status = 'todo'
  robot = 'local_closed' // no such robot any more
  await clock.advance(6000)
  expect(await ui.see({ key: 'give:1' })).toBeDefined()
  await ui.unmount()
})

test('a started to-do says what its robot does, and Start is gone meanwhile', async ($, on) => {
  let now = 'todo'
  const { clock } = world(on, () => true, () => [], () => null, 10, v => ({ ...v,
    tasks: v.tasks.filter((t: any) => t.num < 3).map((t: any) => ({ ...t, robot: 'local_other', now: t.num === 1 ? now : 'todo' })) }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  for (const [state, says, canStart] of [['todo', 'To do', true], ['sent', 'Starting…', false], ['working', 'Working on it', false], ['needs', 'Needs you', false], ['paused', 'Stopped, your turn', true], ['failed', 'Stopped on an error', true], ['doing', 'In progress', true]] as const) {
    now = state
    await clock.advance(6000)
    expect(await ui.see({ type: 'Text', text: says })).toBeDefined()
    for (const key of ['go:1', 'go:2']) expect(!!(await ui.find({ key }))).toBe(canStart) // a busy robot starts nothing else
  }
  await ui.unmount()
})

test('a to-do says why its robot stopped, and points to the session instead of Continue', async ($, on) => {
  let now = 'waiting', why: string | null = 'the macOS check'
  const { clock } = world(on, () => true, () => [], () => null, 10, v => ({ ...v,
    tasks: v.tasks.filter((t: any) => t.num < 3).map((t: any) => ({ ...t, robot: 'local_other', now: t.num === 1 ? now : 'todo', why: t.num === 1 ? why : null })) }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  for (const [state, reason, says] of [['waiting', 'the macOS check', 'Waiting'], ['asks', 'Which colour?', 'Needs your answer'], ['finished', null, 'Finished, have a look']] as const) {
    now = state; why = reason
    await clock.advance(6000)
    expect(await ui.see({ type: 'Text', text: says })).toBeDefined()
    if (reason) expect(await ui.see({ type: 'Text', text: reason })).toBeDefined()
    expect(await ui.see({ key: 'see:1' })).toBeDefined()
    expect(await ui.find({ key: 'go:1' })).toBeUndefined()
    expect(await ui.see({ key: 'go:2' })).toBeDefined() // it is free for another one meanwhile
  }
  await ui.unmount()
})

test('a to-do shows its labels and goes off the board only after a second press', async ($, on) => {
  const board = { version: 1, tasks: [{ id: 'a', num: 1, title: 'Task 1' }, { id: 'b', num: 2, title: 'Task 2' }] }
  const written: string[] = []
  const readBoard = async () => {
    const value = written.at(-1) ?? JSON.stringify(board)
    for (let i = 0; i < 200; i++) await null // slow enough that two changes at once would both read the old board
    return { value }
  }
  on('fs.write', (_: any, e: any) => { if (e.ifVersion !== written.length + 1) return { value: { isSet: false, version: written.length + 1 } }; written.push(e.text ?? e.content ?? e.data); return { value: { isSet: true, version: written.length + 1 } } })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: written.length, version: written.length + 1, isLink: false } }))
  let now = 'todo'
  const { clock, sent } = world(on, () => true, () => [], () => null, 10, v => ({ ...v, tasks: v.tasks.filter((t: any) => t.num < 3).map((t: any) => ({ ...t, now: t.num === 1 ? now : t.status, priority: t.num === 1 ? 'high' : null, impact: t.num === 1 ? 'low' : null })) }))
  sent.readBoard = readBoard
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: 'High priority' })).toBeDefined()
  expect(await ui.see({ type: 'Text', text: 'Low impact' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Medium priority' })).toBeUndefined()
  await ui.press({ key: 'del:1' })
  await ui.press({ key: 'stay:1' })
  expect(await ui.find({ key: 'gone:1' })).toBeUndefined()
  await ui.press({ key: 'del:1' })
  expect(written).toEqual([])
  await Promise.all([ui.press({ key: 'gone:1' }), $.tool.call({ tool: 'mcp__robots__task_update', id: '2', note: 'Meanwhile' } as any)])
  expect(written).toHaveLength(2) // one after the other, so neither is lost
  expect(JSON.parse(written[1]!).tasks).toMatchObject([{ id: 'b', num: 2, title: 'Task 2', note: 'Meanwhile' }])
  await ui.press({ key: 'p:web-shop' }) // one nobody has: from the list
  await ui.press({ key: 'give:2' })
  await ui.press({ key: 'del:2' })
  await ui.press({ key: 'gone:2' })
  expect(JSON.parse(written[2]!).tasks).toEqual([])
  await ui.press({ key: 'undo:2' }) // the one before is next
  expect(JSON.parse(written[3]!).tasks).toMatchObject([{ id: 'b', num: 2, note: 'Meanwhile' }])
  await ui.press({ key: 'undo:1' })
  expect(JSON.parse(written[4]!).tasks.map((t: any) => t.num)).toEqual([2, 1])
  expect(await ui.find({ type: 'Text', text: /^Removed: / })).toBeUndefined()
  now = 'working'
  await clock.advance(6000)
  expect(await ui.find({ key: 'del:1' })).toBeUndefined() // not while its robot is on it
  await ui.unmount()
})

test('a robot that waits for something else does not say it is your turn', async ($, on) => {
  let waits = true
  const { clock } = world(on, undefined, undefined, undefined, undefined, v => ({ ...v, sessions: v.sessions.slice(0, 1).map((s: any) => ({ ...s, state: 'done', waits, doing: 'Waiting. Nothing for you to do' })) }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: 'Waiting' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Done, your turn' })).toBeUndefined()
  waits = false
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: 'Done, your turn' })).toBeDefined()
  await ui.unmount()
})

test('Review asks what to look for, and only a free robot of a project has it', async ($, on) => {
  let state = 'resting', home: string | null = 'web-shop'
  const { clock, sent } = world(on, () => true, () => [], () => null, 10, v => ({ ...v, sessions: v.sessions.map((s: any) => (s.id === 'me' ? { ...s, state, home } : s)) }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'review:local_me' })
  for (const name of ['Bugs & security', 'Speed & simpler code', 'Design & features', 'Everything']) expect(await ui.see({ type: 'Button', text: name })).toBeDefined()
  await ui.press({ key: 'look:bugs' })
  expect(sent.decided).toEqual([['review', { robot: 'local_me', angle: 'bugs security tests' }]])
  expect(await ui.see({ key: 'give:2' })).toBeDefined() // the project's to-dos are open for the finds
  for (const [s, h] of [['working', 'web-shop'], ['needs', 'web-shop'], ['resting', null]] as const) { // null: a folder elsewhere
    state = s; home = h
    await clock.advance(6000)
    expect(await ui.find({ key: 'review:local_me' })).toBeUndefined()
  }
  await ui.unmount()
})

test('a to-do is not offered to a session in a folder that only has the same name', async ($, on) => {
  const { clock } = world(on, () => true, () => [], () => null, 10, v => ({ ...v, sessions: v.sessions.map((s: any) => (s.id === 'me' ? { ...s, home: null } : s)), folders: ['C:/web-shop', 'C:/web-shop/blog'] }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'p:web-shop' })
  await ui.press({ key: 'give:2' })
  expect(await ui.find({ key: 'to:local_me' })).toBeUndefined()
  expect(await ui.find({ key: 'in:2' })).toBeUndefined() // the projects folder itself is no project either
  expect(await ui.see({ type: 'Text', text: /no robot can take it/ })).toBeDefined()
  await ui.unmount()
})

test('an outdated session is named, and typing /reload-plugins is remembered', async ($, on) => {
  const { clock, sent } = world(on)
  on('command.run', () => ({ text: 'Reloaded' }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: '1 of 3 sessions need /reload-plugins' })).toBeDefined()
  expect(await ui.see({ type: 'Text', text: 'Type /reload-plugins there: tasks-mod, robots changed' })).toBeDefined()
  const first = sent.reports.at(-1).loadedAt
  await $.command.run({ command: 'reload-plugins' } as any)
  await clock.advance(6000)
  expect(sent.reports.at(-1).loadedAt).toBe(first + 6000)
  await ui.unmount()
})

test('resting robots take one line until you open them', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /^Asleep · 1 to-do$/ })).toBeDefined()
  expect(await ui.find({ key: 'm:9' })).toBeUndefined()
  expect(await ui.find({ key: 'more:local_other' })).toBeUndefined() // it needs you
  await ui.press({ key: 's:zz' })
  expect(sent.opened.pop()).toBe('http://127.0.0.1:4600/api/open?id=zz')
  await ui.press({ key: 'more:local_zz' })
  expect(await ui.see({ key: 'rename:local_zz' })).toBeDefined()
  await ui.press({ key: 'less:local_zz' })
  expect(await ui.find({ key: 'rename:local_zz' })).toBeUndefined()
  await ui.unmount()
})

test('the context shows where it is known, and this session tells its own', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(sent.reports[0].context).toBe(41)
  expect(await ui.see({ type: 'Text', text: '82%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '0%' })).toBeUndefined()
  await ui.unmount()
})

for (const pct of [79.9, 80]) test(`Start at ${pct}% of the 5 hours`, async ($, on) => {
  const { clock, sent } = world(on, () => true, () => [], () => null, pct)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'go:1' })
  if (pct >= 80) {
    expect(sent.decided).toEqual([])
    expect(await ui.see({ type: 'Text', text: /^Your 5-hour limit is 80% used and resets .*\d\d:\d\d\.$/ })).toBeDefined()
    await ui.press({ key: 'no:1' })
    expect(await ui.find({ key: 'yes:1' })).toBeUndefined()
    await ui.press({ key: 'go:1' })
    await ui.press({ key: 'yes:1' })
  }
  expect(sent.decided).toEqual([['start', { task: 1 }]])
  await ui.unmount()
})

test('a robot with several to-dos runs them as a queue', async ($, on) => {
  let queue: any = null
  const { clock, sent } = world(on, () => true, () => [], () => null, 10, v => ({ ...v,
    tasks: v.tasks.map((t: any) => (t.num < 4 ? { ...t, robot: 'local_other' } : t)),
    sessions: v.sessions.map((s: any) => (s.id === 'other' ? { ...s, state: 'resting', queue } : s)) }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'more:local_other' })
  await ui.press({ key: 'run:local_other' })
  expect(sent.decided).toEqual([['queue', { robot: 'local_other', action: 'run' }]])
  expect(await ui.find({ key: 'run:local_zz' })).toBeUndefined()
  await ui.press({ key: 'less:local_other' })
  queue = { current: 1, left: 2, done: 0, held: null, note: 'Which colour?' }
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: 'Queue: #1 running, 2 to go, 0 done' })).toBeDefined() // a queue keeps its robot in full
  expect(await ui.see({ type: 'Text', text: 'Which colour?' })).toBeDefined()
  expect(await ui.find({ key: 'go:1' })).toBeUndefined()
  expect(await ui.find({ key: 'anyway:local_other' })).toBeUndefined() // no limit holds it
  await ui.press({ key: 'skip:local_other' })
  queue = { current: null, left: 2, done: 1, held: '2026-12-29T00:30:00Z', note: 'Your weekly limit is 96% used. Goes on after it resets' }
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /Goes on after it resets \(.*\d\d:\d\d\)/ })).toBeDefined()
  await ui.press({ key: 'anyway:local_other' })
  await ui.press({ key: 'stop:local_other' })
  expect(sent.decided.slice(1).map(d => d[1].action)).toEqual(['skip', 'anyway', 'stop'])
  await ui.unmount()
})

test('the session tells the queue how its task ended', async ($, on) => {
  const { sent } = world(on)
  await start($)
  const call = (input: object) => $.tool.call({ tool: 'mcp__robots__queue_task', ...input } as any)
  await call({ outcome: 'needs_you', note: 'Which colour?' })
  await call({ outcome: 'finished' })
  expect((await call({ outcome: 'great' }) as any).deny).toBeDefined()
  expect((await $.tool.call({ tool: 'mcp__robots__new_project', name: 'bread-shop', brief: 'Go' } as any) as any).result).toBeDefined()
  expect(sent.decided.pop()).toEqual(['project', { name: 'bread-shop', brief: 'Go' }])
  const sentBefore = sent.decided.length
  const long = async (n: number) => JSON.stringify(await $.tool.call({ tool: 'mcp__robots__new_project', name: 'bread-shop', brief: 'x'.repeat(n) } as any))
  expect(await long(40_000)).toMatch(/The brief has 40000 characters.*at most 4000/) // never cut in silence
  expect(sent.decided.length).toBe(sentBefore)
  expect(await long(4000)).toContain('Made')
  expect(sent.decided.pop()![1].brief.length).toBe(4000)
  expect(sent.decided).toEqual([['outcome', { session: 'me', outcome: 'needs_you', note: 'Which colour?' }], ['outcome', { session: 'me', outcome: 'finished' }]])
})

test('a session closes after a second press, and a refusal keeps its robot', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'more:local_zz' })
  await ui.press({ key: 'more:term' })
  for (const key of ['ask:local_me', 'ask:local_other', 'ask:term']) expect(await ui.find({ key })).toBeUndefined() // this one, one that waits for you, one in a terminal
  await ui.press({ key: 'ask:local_zz' })
  await ui.press({ key: 'keep:local_zz' })
  expect(sent.closed.length).toBe(0)
  sent.refuse = true
  await ui.press({ key: 'ask:local_zz' })
  await ui.press({ key: 'close:local_zz' })
  expect(sent.toasts.at(-1)).toBe('It is still working.')
  expect(sent.decided).toEqual([])
  sent.refuse = false
  await ui.press({ key: 'ask:local_zz' })
  await ui.press({ key: 'close:local_zz' })
  expect(JSON.stringify(sent.closed.at(-1))).toContain('"session_id":"local_zz"')
  expect(sent.decided).toEqual([['gone', { robot: 'local_zz' }]])
  await ui.unmount()
})

test('an app that gives no clear answer lets no robot go', async ($, on) => {
  const { clock, sent } = world(on)
  sent.app = 'The app is busy.'
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(sent.looked.length).toBe(1)
  expect(sent.decided).toEqual([])
  await ui.unmount()
})

test('a project whose robots all sleep still offers a new session', async ($, on) => {
  const { clock } = world(on, () => true, () => [], () => null, 10, v => ({ ...v, folders: ['C:/projects', 'C:/projects/blog'], tasks: [{ num: 30, project: 'blog', title: 'Post', status: 'todo', robot: null }] }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'p:blog' })
  await ui.press({ key: 'give:30' })
  expect(JSON.stringify(await ui.find({ key: 'to:local_zz' }))).toContain('(asleep)')
  expect(await ui.see({ key: 'in:30' })).toBeDefined()
  await ui.unmount()
})

test('a sleeping robot goes when the app says its session is archived or deleted, and only then', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(9000)
  expect(sent.looked.length).toBe(1) // only the sleeping one, and not with every report
  expect(JSON.stringify(sent.looked[0])).toContain('"session_id":"local_zz"')
  expect(sent.decided).toEqual([])
  sent.app = 'Session local_zz not found.'
  await clock.advance(5 * 60_000)
  expect(sent.decided).toEqual([['gone', { robot: 'local_zz' }]])
  await ui.unmount()
})

test('without a projects folder a new session still opens with the folder picker', async ($, on) => {
  const { clock, sent } = world(on, undefined, undefined, undefined, undefined, v => ({ ...v, folders: [] }))
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  await ui.press({ key: 'new' })
  await ui.select({ key: 'folder', value: 'elsewhere' })
  expect(sent.decided).toEqual([['new', { folder: '' }]])
  await ui.unmount()
})

test('a new session opens in a picked project, or with the folder picker', async ($, on) => {
  const { clock, sent } = world(on)
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(6000)
  expect(await ui.find({ key: 'folder' })).toBeUndefined()
  await ui.press({ key: 'new' })
  await ui.select({ key: 'folder', value: 'C:/projects/blog' })
  expect(await ui.find({ key: 'folder' })).toBeUndefined()
  await ui.press({ key: 'new' })
  await ui.select({ key: 'folder', value: '' }) // the hint is no choice
  expect(sent.decided.length).toBe(1)
  await ui.select({ key: 'folder', value: 'elsewhere' })
  await ui.press({ key: 'new' })
  await ui.input({ key: 'project', text: 'Bread shop' })
  await ui.press({ key: 'p:sudoku' })
  await ui.press({ key: 'give:20' })
  await ui.press({ key: 'in:20' })
  expect(sent.decided).toEqual([['new', { folder: 'C:/projects/blog' }], ['new', { folder: '' }], ['project', { name: 'Bread shop' }], ['new', { folder: 'C:/projects/sudoku' }]])
  await ui.press({ key: 'p:gone' })
  await ui.press({ key: 'give:21' })
  expect(await ui.see({ type: 'Text', text: /^The projects folder has no gone/ })).toBeDefined()
  await ui.unmount()
})

test('a started task becomes a prompt here, once', async ($, on) => {
  let prompt: string | null = null
  const { clock, sent } = world(on, () => true, () => [], () => { const p = prompt; prompt = null; return p })
  await start($)
  await clock.advance(3000)
  prompt = 'Work on task #1'
  await clock.advance(9000)
  expect(sent.prompts).toEqual(['Work on task #1'])
})

test('a prompt that comes again runs once, and the server hears at once that it arrived', async ($, on) => {
  let prompt: string | null = null
  const { clock, sent } = world(on, () => true, () => [], () => prompt)
  await start($)
  await clock.advance(3000)
  expect(sent.reports.at(-1).took).toBe(null)
  const before = sent.reports.length
  ;[prompt, sent.promptId] = ['Work on task #1', 'p1']
  await clock.advance(3000)
  expect(sent.reports.slice(before).map((r: any) => r.took)).toEqual([null, 'p1'])
  await clock.advance(6000) // the server didn't hear it: the same one comes again
  expect(sent.prompts).toEqual(['Work on task #1'])
  sent.promptId = 'p2' // Start, pressed again
  await clock.advance(6000)
  expect(sent.prompts).toEqual(['Work on task #1', 'Work on task #1'])
  expect(sent.reports.at(-1).took).toBe('p2')
})

test('an alert shows once, not for this session and not for what happened before', async ($, on) => {
  let alerts: any[] = [{ id: 5, kind: 'done', session: 'other', text: 'old' }]
  const { clock, sent } = world(on, () => true, () => alerts)
  sent.readBoard = () => ({ value: '[]' })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 2, mtimeMs: 1, version: 1, isLink: false } }))
  await start($)
  await clock.advance(3000)
  alerts = [...alerts, { id: 6, kind: 'needs', session: 'other', text: 'bakery needs you' }, { id: 7, kind: 'done', session: 'me', text: 'mine' }]
  await clock.advance(9000)
  expect(sent.toasts).toEqual(['bakery needs you'])
  alerts = []
  await clock.advance(3000)
  alerts = [{ id: 8, kind: 'limit', session: null, text: 'limit' }]
  await clock.advance(6000)
  expect(sent.toasts).toEqual(['bakery needs you', 'limit'])
})

test('a permission wait is reported until the call runs or is refused', async ($, on) => {
  const { clock, sent } = world(on)
  let answer = (_: boolean) => {}
  on('classic.PermissionRequest', () => ({}))
  on('tool.call', async (_: any, e: any) => {
    await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: e.command } } as any)
    const yes = await new Promise<boolean>(r => { answer = r })
    return yes ? { result: {} } : { deny: 'no' }
  })
  await start($)
  const last = () => sent.reports[sent.reports.length - 1]
  for (const yes of [true, false]) {
    const call = $.tool.call({ tool: 'Bash', command: 'git push' } as any)
    await clock.advance(3000)
    expect(last().waiting).toEqual(['Bash'])
    answer(yes)
    await call
    await clock.advance(3000)
    expect(last().waiting).toEqual([])
  }
})

test('another call of the same tool does not end the wait', async ($, on) => {
  const { clock, sent } = world(on)
  on('classic.PermissionRequest', () => ({}))
  on('tool.call', () => ({ result: {} }))
  await start($)
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'git push' } } as any)
  await $.tool.call({ tool: 'Bash', command: 'ls' } as any)
  await clock.advance(3000)
  expect(sent.reports[sent.reports.length - 1].waiting).toEqual(['Bash'])
})

test('a hidden pane reports every 9 seconds, and at once when it opens or a call waits for a yes', async ($, on) => {
  let prompt: string | null = null
  const { clock, sent } = world(on, () => true, () => [], () => prompt)
  on('classic.PermissionRequest', () => ({}))
  const during = async (ms: number) => {
    const before = sent.reports.length
    for (let t = 0; t < ms; t += 3000) await clock.advance(3000)
    return sent.reports.length - before
  }
  sent.pane = 'closed'
  await start($)
  expect(await during(3000)).toBe(1) // the others see it soon
  for (const pane of ['closed', 'behind', 'waits'] as const) {
    sent.pane = pane
    expect([pane, await during(27_000)]).toEqual([pane, 3])
  }
  sent.pane = 'shown'
  expect(await during(27_000)).toBe(9)
  sent.pane = 'closed'
  await during(9000)
  const before = sent.reports.length
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'git push' } } as any)
  await clock.advance(0)
  expect([sent.reports.length - before, sent.reports.at(-1).waiting]).toEqual([1, ['Bash']])
  ;[prompt, sent.promptId] = ['Work on task #1', 'p1']
  await during(9000)
  expect([sent.prompts, sent.reports.at(-1).took]).toEqual([['Work on task #1'], 'p1'])
  const closed = sent.reports.length
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(0)
  expect(sent.reports.length).toBeGreaterThan(closed) // opened: fresh at once
  await ui.unmount()
})

test('a computer without Node is told so, until the server starts', async ($, on) => {
  let isUp = false
  const { clock, sent } = world(on, () => isUp)
  sent.exitCode = 1
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(30_000)
  expect(sent.runs.length).toBe(1)
  expect(await ui.see({ type: 'Text', text: /It needs Node 20 or newer/ })).toBeDefined()
  sent.exitCode = 0
  await clock.advance(60_000)
  expect(sent.runs.length).toBe(2)
  expect(await ui.see({ type: 'Text', text: /Starting the dashboard server/ })).toBeDefined()
  isUp = true
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /^bakery/ })).toBeDefined()
  await ui.unmount()
})

test('only its own server is believed: no prompt, no robots from another one', async ($, on) => {
  const { clock, sent } = world(on, () => true, () => [], () => 'Do something else')
  sent.server = 'other'
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  for (const server of ['other', 'older'] as const) {
    sent.server = server
    await clock.advance(9000)
    expect(await ui.see({ type: 'Text', text: /^Something else answers on port 4600/ })).toBeDefined()
  }
  expect(await ui.find({ type: 'Text', text: /^bakery/ })).toBeUndefined()
  expect(JSON.stringify(await $.tool.call({ tool: 'mcp__robots__queue_task', outcome: 'finished' } as any))).toContain('does not answer')
  expect([sent.prompts, sent.runs, sent.reports, [...new Set(sent.asked)]]).toEqual([[], [], [], ['/api/hello']]) // it is told nothing
  sent.key = '' // which anybody can know
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /holds no key/ })).toBeDefined()
  expect(sent.reports).toEqual([])
  sent.key = KEY
  sent.server = 'ours'
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /^bakery/ })).toBeDefined()
  await settled()
  const heard = sent.prompts.length
  expect(heard).toBeGreaterThan(0)
  await ui.press({ key: 'page' })
  expect(sent.runs.at(-1)).toEqual(['explorer.exe', `http://127.0.0.1:4600/#${'cd'.repeat(32)}`])
  const told = sent.reports.length
  sent.server = 'repeats' // an answer it saw earlier
  await clock.advance(9000)
  expect([sent.prompts.length, sent.reports.length]).toEqual([heard, told])
  const ran = sent.runs.length
  await ui.press({ key: 'page' })
  expect(sent.toasts.pop()).toMatch(/^Something else answers on port 4600/)
  expect(sent.runs).toHaveLength(ran) // no browser, so nobody gets the page's key
  await ui.unmount()
})

test('without a key yet the server is started, which makes one', async ($, on) => {
  const { clock, sent } = world(on)
  sent.key = null
  await start($)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(9000)
  expect([sent.runs.length, sent.reports.length]).toEqual([1, 0])
  sent.key = KEY
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /^bakery/ })).toBeDefined()
  await ui.unmount()
})

test('an older server is replaced by the one this mod brings along', async ($, on) => {
  let outdated = true
  const { clock, sent } = world(on, () => true, () => [], () => null, 10, v => ({ ...v, outdated }))
  await start($)
  await clock.advance(9000)
  expect(sent.reports[sent.reports.length - 1].version).toBe('0.2.0')
  expect([sent.decided, sent.runs]).toEqual([[], []]) // nobody looks at the pane here, so no server would be started
  sent.quits = 409 // it hands over a task
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(30_000)
  expect([sent.decided, sent.runs]).toEqual([[['quit', { version: '0.2.0' }]], []])
  sent.version = '0.1.0' // the folder went back: its server would be an older one
  await clock.advance(60_000)
  expect([sent.decided.length, sent.runs.length]).toEqual([1, 0])
  sent.version = '0.2.0'
  sent.quits = 204
  await clock.advance(60_000)
  expect([sent.decided.length, sent.runs.length]).toEqual([2, 1])
  expect(sent.runs[0]!.join(' ')).toMatch(/server\.mjs/)
  outdated = false
  await clock.advance(120_000)
  expect([sent.decided.length, sent.runs.length]).toEqual([2, 1]) // once
  await ui.unmount()
})

test('a stopped server is started once a minute, and only when the pane is drawn', async ($, on) => {
  let isUp = false
  const { clock, sent } = world(on, () => isUp)
  await start($)
  await clock.advance(9000)
  expect(sent.runs.length).toBe(0)
  const ui = await mount($, { ...PANE, surface: 'desktop' })
  await clock.advance(30_000)
  expect(sent.runs.length).toBe(1)
  expect(sent.runs[0]!.join(' ')).toMatch(/server\.mjs/)
  expect(await ui.see({ type: 'Text', text: /Starting the dashboard server/ })).toBeDefined()
  isUp = true
  await clock.advance(6000)
  expect(await ui.see({ type: 'Text', text: /^bakery/ })).toBeDefined()
  await ui.unmount()
})
