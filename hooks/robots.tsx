import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, Register, RenderChildren, SessionRateLimit } from 'claude-code'

import { IMPACT, INK, PRIORITY, SCENE, stateDot, TASK, taskIcon, TYPING } from './art'
import { readPlace } from './place'
import { proof } from './proof'
import { pageCommand, startCommand } from './system'
import { undoable } from './board'
import { removeTask, undo } from './tasks'
import type { RobotAlert, RobotLevel, RobotLimit, RobotPr, RobotSession, RobotState, RobotTask, RobotView } from '../types'

const URL_ = 'http://127.0.0.1:4600'
/** The server this mod brings along. */
const SERVER = 'server/server.mjs'
const PANE = 'robots'
/** To-dos shown before "Show all". */
const FEW = 5
const EVERY_MS = 3000
const HIDDEN_TICKS = 3 // every 9 seconds while nobody sees the pane: still two reports before the server counts this session as gone, and three while a prompt waits
const START_AGAIN_MS = 60_000
const LOOK_AGAIN_MS = 5 * 60_000
const NOT_OURS = 'Something else answers on port 4600: an older version of the dashboard server, another program, or the dashboard of another account on this computer. Stop it, and yours starts by itself.'
const NO_NODE = 'Could not start the dashboard server. It needs Node 20 or newer.'

const viewAtom = atom({ plugin: 'robots', key: 'view' } as const, null)
const problemAtom = atom({ plugin: 'robots', key: 'problem' } as const, null)
const artAtom = atom({ plugin: 'robots', key: 'art' } as const, {})
const meAtom = atom({ plugin: 'robots', key: 'me' } as const, '')
const namingAtom = atom({ plugin: 'robots', key: 'naming' } as const, null)
const projectAtom = atom({ plugin: 'robots', key: 'project' } as const, null)
const givingAtom = atom({ plugin: 'robots', key: 'giving' } as const, null)
const showAllAtom = atom({ plugin: 'robots', key: 'showAll' } as const, false)
const startingAtom = atom({ plugin: 'robots', key: 'starting' } as const, null)
const openAtom = atom({ plugin: 'robots', key: 'open' } as const, [])
const tookAtom = atom({ plugin: 'robots', key: 'took' } as const, null)
const loadedAtom = atom({ plugin: 'robots', key: 'loadedAt' } as const, null)
const ELSEWHERE = 'elsewhere' // the pick that leaves the folder to the app's own picker
const openingAtom = atom({ plugin: 'robots', key: 'opening' } as const, false)
const reviewingAtom = atom({ plugin: 'robots', key: 'reviewing' } as const, null)
const removingAtom = atom({ plugin: 'robots', key: 'removing' } as const, null)
const deletedAtom = atom({ plugin: 'robots', key: 'deleted' } as const, []) // the board's, as in tasks.tsx: the engine wants it declared in each file
const closingAtom = atom({ plugin: 'robots', key: 'closing' } as const, null)

const NAME: Record<RobotState, string> = { working: 'Working', needs: 'Needs you', done: 'Done, your turn', failed: 'Failed', resting: 'Resting' }
const COLOR: Record<RobotState, string> = { working: 'suggestion', needs: 'warning', done: 'success', failed: 'error', resting: 'inactive' }

const TONE: Record<RobotPr['tone'], string> = { good: 'success', busy: 'suggestion', warning: 'warning', critical: 'error', quiet: 'inactive' }

/** What a Review can look for, as the server and the skill review-project know it. */
const REVIEWS = [['bugs security tests', 'Bugs & security'], ['speed simpler', 'Speed & simpler code'], ['design features', 'Design & features'], ['everything', 'Everything']] as const

/** A to-do its robot is on right now. */
const LIVE: RobotTask['now'][] = ['sent', 'working', 'needs']

const QUEUE_TOOL = 'mcp__robots__queue_task'
const QUEUE = {
  name: 'queue_task',
  description:
    'Tells the Robots pane how a task stands. Call it only for a task whose prompt comes from that pane and names this tool: once, last thing in your turn, and again when it changes. ' +
    'outcome "finished": done and checked, or its pull request is ready and only waits for approval; a queue then starts the next task. ' +
    'outcome "waiting": it waits for something other than the user, such as CI or another person. ' +
    'outcome "needs_you": it failed, is not checked, or needs an answer from the user. A queue waits on both, and you can report "finished" later.',
  inputSchema: {
    type: 'object',
    properties: {
      outcome: { type: 'string', enum: ['finished', 'waiting', 'needs_you'] },
      note: { type: 'string', description: 'Why, in a few words: what is finished, waited for or needed' },
    },
    required: ['outcome'],
  },
}

const BRIEF_MAX = 4000 // the same as in server/lib/answers.mjs
const PROJECT_TOOL = 'mcp__robots__new_project'
const PROJECT = {
  name: 'new_project',
  description:
    'Turns what this conversation came to into a project of its own: makes its folder in the projects folder with an empty git repository, and opens a new session there in the Claude app with your brief filled in. ' +
    'The user confirms the folder and sends it. Use it when the user says so or agreed to it, never for a project whose folder exists. Write nothing for the project in this session first.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Folder name: short, lower case, dashes, like "bread-shop"' },
      brief: { type: 'string', description: 'The first message of the new session, for someone who has not seen this conversation: the goal, what was decided and why, limits, the first step, and to write a short CLAUDE.md first. At most 4000 characters. No secrets.' },
    },
    required: ['name', 'brief'],
  },
}

type Wait = { tool: string; input: Record<string, unknown> }
let waits: Wait[] = []
let limits: { at: number; five: RobotLimit | null; week: RobotLimit | null } | null = null
let seen = false
let startedAt = -Infinity
let cantStart = false
let version: string | null = null // the one this session loaded
let replacedAt = -Infinity
let lastAlert: number | null = null
let asking = false
let background = true // the setting, read when the session starts
let isMac = false
let elsewhere = false // neither Windows nor macOS: the server can't be started
let again = false
let hidden = false // as far as the last look
let ticks = HIDDEN_TICKS // since the last report
const looked = new Map<string, number>() // when the app was last asked about a sleeping session
const fetching = new Set<string>()

/** Whether this call is the one that waited: the permission event has no call id, so its input decides. */
const isCall = (w: Wait, call: Record<string, unknown>) =>
  w.tool === call.tool && Object.entries(w.input).every(([k, v]) => JSON.stringify(call[k]) === JSON.stringify(v))

function settle(call: Record<string, unknown>): boolean {
  const i = waits.findIndex(w => isCall(w, call))
  if (i < 0) return false
  waits = waits.filter((_, n) => n !== i)
  return true
}

function keepLimits(windows: readonly SessionRateLimit[], at: number) {
  const of = (kind: string): RobotLimit | null => {
    const w = windows.find(x => x.kind === kind)
    return w?.resetsAt ? { pct: w.percentUsed, resetsAt: w.resetsAt } : null
  }
  const five = of('five_hour'), week = of('seven_day')
  if (five || week) limits = { at, five, week }
}

const BAD_KEY = 'The file ~/.claude/robots/key holds no key. Delete it and stop the dashboard server; both come back by themselves.'
/** The server can't show that it is this account's own. Nothing it says is used, and it is told nothing. */
class NotOurs extends Error {}

/** The key this account's server made; there is none before its first start. */
async function readKey($: EngineInterface) {
  const key = String(await $.fs.read((await readPlace($)).key)).trim()
  if (!/^[0-9a-f]{64}$/.test(key)) throw new NotOurs(BAD_KEY) // an empty one anybody could know
  return key
}

/** One call to the dashboard server. Both sides prove with the key that they belong to this account, and never send the key. */
async function call($: EngineInterface, key: string, method: 'GET' | 'POST', to: string, body = '', more: { timeoutMs?: number } = {}) {
  const { href, pathname, search } = new URL(to, URL_), path = pathname + search // as it is sent: a ' becomes %27
  const at = String(await $.clock.now()), nonce = crypto.randomUUID()
  const got = await $.http.fetch(href, {
    ...more, method, ...(method === 'POST' ? { body } : {}),
    headers: { 'content-type': 'application/json', 'x-robots-at': at, 'x-robots-nonce': nonce, 'x-robots-proof': await proof(key, 'ask', method, path, at, nonce, body) },
  })
  if (got.headers['x-robots-proof'] !== (await proof(key, 'answer', nonce, String(got.status), got.text))) throw new NotOurs(NOT_OURS)
  return got
}

/** Every call goes out through here: first one that tells nothing, to see that the server is this account's own. */
async function ask($: EngineInterface, method: 'GET' | 'POST', to: string, body = '', more: { timeoutMs?: number } = {}) {
  const key = await readKey($)
  await call($, key, 'GET', '/api/hello', '', more)
  return call($, key, method, to, body, more)
}

function post($: EngineInterface, what: string, body: object = {}, more: { timeoutMs?: number } = {}) {
  return ask($, 'POST', `/api/${what}`, JSON.stringify(body), more)
}

/** Starts the dashboard server without a window; a second one at the same time finds the port taken and ends. */
async function startServer($: EngineInterface) {
  const now = await $.clock.now()
  if (now - startedAt < START_AGAIN_MS) return
  startedAt = now
  const { argv } = startCommand(isMac, `${$.plugin.root}/${SERVER}`)
  const { exitCode } = await $.process.run(argv)
  if (exitCode !== 0) throw new Error('no Node') // nothing to start
  cantStart = false
}

/** The version in the plugin's folder right now: what startServer would start. */
async function readVersion($: EngineInterface) {
  return (JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))) as { version: string }).version
}

/** The server says that it is older than this mod: ends it and starts the one this mod brings along. */
async function replaceServer($: EngineInterface) {
  const now = await $.clock.now()
  if (now - replacedAt < START_AGAIN_MS) return
  replacedAt = now
  if ((await readVersion($).catch(() => null)) !== version) return // the folder changed since: its server may be the older one
  startedAt = -Infinity // also when its last answer gets lost: it is down then, and the next report starts ours
  const { ok } = await post($, 'quit', { version })
  if (!ok) return // it hands over a task or was started by hand: asked again in a minute
  await startServer($)
}

/** The regular report: less often while the pane is closed or behind another one. */
async function tick($: EngineInterface) {
  ticks++
  hidden = await $.ui.panes().then(panes => !panes.some(p => p.id === PANE && p.isPlaced && p.isShown), () => false)
  if (!hidden || ticks >= HIDDEN_TICKS) await report($)
}

/** Tells the dashboard about this session and gets everyone's robots back. */
async function report($: EngineInterface) {
  if (elsewhere) return
  if (asking) {
    again = true // something changed while the last report was on its way
    return
  }
  asking = true
  ticks = 0
  try {
    const session = await $.session.id()
    const context = (await $.session.usage()).context.percent ?? null // read each time: a /clear empties it
    const { ok, status, text } = await post($, 'report', { session, waiting: waits.map(w => w.tool), limits, context, loadedAt: await read($, loadedAtom), version, took: await read($, tookAtom) }, { timeoutMs: 5000 })
    if (!ok) {
      await update($, problemAtom, () => `The dashboard server answered ${status}. It may be an older version: restart it.`)
      return
    }
    const got = JSON.parse(text) as RobotView & { alerts: RobotAlert[]; prompt: string | null; promptId?: string | null; outdated?: boolean }
    const view: RobotView = {
      sessions: got.sessions.map(({ id, key, name, asleep, helpers, reload, context, queue, title, project, home, state, waits, doing, link, step, pr, branch }) => ({ id, key, name, asleep, helpers, reload, context, queue, title, project, home, state, waits, doing, link, step, pr, branch })), // not the rest, such as times, which would draw the pane anew each time
      tasks: got.tasks,
      folders: got.folders,
      today: got.today,
      limits: got.limits,
      tight: got.tight,
      sound: got.sound,
    }
    const { alerts } = got
    // What happened before this session listened is no news, and what happens here you see here.
    if (lastAlert !== null) for (const a of alerts) if (a.id > lastAlert && a.session !== session) $.ui.toast(a.text, { timeoutMs: a.kind === 'done' ? 6000 : 12_000 })
    lastAlert = alerts.reduce((max, a) => Math.max(max, a.id), lastAlert ?? 0)
    if (got.prompt && (!got.promptId || got.promptId !== (await read($, tookAtom)))) { // a task you started on this robot; it comes again until the server knows that it arrived
      const id = got.promptId
      if (id) {
        await update($, tookAtom, () => id) // first, so that it never runs twice
        again = true // and tell the server at once
      }
      void $.prompt.submit({ text: got.prompt })
    }
    const before = await read($, viewAtom)
    if (JSON.stringify(before) !== JSON.stringify(view)) await update($, viewAtom, () => view) // else nothing is redrawn
    if ((await read($, problemAtom)) !== null) await update($, problemAtom, () => null)
    if ((await read($, meAtom)) !== session) await update($, meAtom, () => session)
    if (seen) for (const s of view.sessions) if (s.asleep) void stillThere($, s.key)
    if (seen) for (const s of view.sessions) {
      await draw($, artOf(s))
      for (const h of s.helpers) await draw($, { state: 'working', of: h.type })
    }
    if (seen && got.outdated) await replaceServer($) // only where the pane is drawn, as only there a server is started
  } catch (err) {
    if (err instanceof NotOurs) await update($, problemAtom, () => err.message)
    else if (seen) { // where nobody looks at the pane, nothing is started for it
      try {
        await update($, problemAtom, () => (cantStart ? NO_NODE : 'Starting the dashboard server…'))
        await startServer($)
      } catch {
        cantStart = true
        await update($, problemAtom, () => NO_NODE)
      }
    }
  } finally {
    asking = false
  }
  if (again) {
    again = false
    await report($)
  }
}

/** The app ends quiet sessions to save memory, and their robots sleep. One that was archived or deleted meanwhile goes. */
async function stillThere($: EngineInterface, key: string) {
  const now = await $.clock.now()
  if (now - (looked.get(key) ?? -Infinity) < LOOK_AGAIN_MS) return
  looked.set(key, now)
  try {
    const { content, isError } = await $.mcp.call('ccd_session_mgmt', 'get_session', { session_id: key })
    const said = content.map(c => ('text' in c ? c.text : '')).join('')
    if (isError ? !/not found/i.test(said) : JSON.parse(said).isArchived !== true) return
    await post($, 'gone', { robot: key })
    await report($)
  } catch {
    // no app to ask, or no clear answer: it sleeps on
  }
}

type Art = { state: RobotState; of: string }
const called = (s: RobotSession) => s.name ?? s.project
/** One that waits for something else looks at rest, as nothing is up to you. */
const lookOf = (s: RobotSession): RobotState => (s.waits ? 'resting' : s.state)
const sayOf = (s: RobotSession) => (s.waits ? 'Waiting' : NAME[s.state])
const artOf = (s: RobotSession): Art => ({ state: lookOf(s), of: called(s) })
const artKey = (a: Art) => `${a.state} ${a.of}`

async function draw($: EngineInterface, s: Art) {
  const key = artKey(s)
  if (fetching.has(key) || (await read($, artAtom))[key]) return
  fetching.add(key)
  try {
    const { ok, text } = await ask($, 'GET', `/robot.svg?state=${s.state}&project=${encodeURIComponent(s.of)}`)
    if (ok) await update($, artAtom, art => ({ ...art, [key]: text }))
  } finally {
    fetching.delete(key)
  }
}

async function openSession($: EngineInterface, s: RobotSession) {
  try {
    const { ok } = await post($, `open?id=${encodeURIComponent(s.id)}`)
    if (!ok) $.ui.toast("Couldn't open that session. Is it still open in Claude?")
  } catch {
    $.ui.toast('The dashboard server does not answer.')
  }
}

/** explorer.exe ends with code 1 even when it opened the page, so only a failed start counts. */
async function openDashboard($: EngineInterface) {
  try {
    const { ok, text } = await ask($, 'GET', '/api/page')
    if (!ok) throw new Error(text)
    const { argv, stdin } = pageCommand(isMac, `${URL_}/#${text}`)
    await $.process.run(argv, stdin ? { stdin } : undefined) // not localhost: that can be ::1 too, where somebody else may listen
  } catch (err) {
    $.ui.toast(err instanceof NotOurs ? err.message : 'Could not open the dashboard. Try again in a moment.')
  }
}

/** Tells the server what you decided, then draws the answer. */
async function decide($: EngineInterface, what: 'name' | 'assign' | 'start' | 'new' | 'queue' | 'project' | 'review', body: { angle?: string; action?: 'run' | 'skip' | 'anyway' | 'stop'; folder?: string; robot?: string | null; name?: string; task?: number }) {
  try {
    const { ok, status, text } = await post($, what, body)
    if (!ok) $.ui.toast(status === 404 || status === 405 ? 'The dashboard server is an older version. Restart it.' : text)
    else if (what === 'review') $.ui.toast('The review starts. Its finds, 10 at most, come to the to-dos.')
    else if (what === 'project') $.ui.toast(`Made ${text}. Confirm the folder in the new session.`)
    await report($)
  } catch {
    $.ui.toast('The dashboard server does not answer.')
  }
}

/** Takes a to-do off the board. */
async function takeOff($: EngineInterface, num: number) {
  try {
    await removeTask($, num)
    await report($)
  } catch {
    $.ui.toast(`Couldn't remove #${num}. Try again.`)
  }
}

/** Archives a session in the Claude app, which stops it. The app has the last word, and what it says is shown. */
async function closeSession($: EngineInterface, s: RobotSession) {
  try {
    const { content, isError } = await $.mcp.call('ccd_session_mgmt', 'archive_session', { session_id: s.key, reason: 'You pressed Close in the Robots pane' })
    const said = content.map(c => ('text' in c ? c.text : '')).join(' ')
    $.ui.toast(said.slice(0, 300) || (isError ? "Couldn't close it." : `${called(s)} is closed.`), { timeoutMs: 12_000 })
    return !isError
  } catch (err) {
    $.ui.toast(`Couldn't close it from here: ${String(err).slice(0, 200)}. Right-click the session in the sidebar to archive it.`, { timeoutMs: 12_000 })
    return false
  }
}

async function setSound($: EngineInterface, on: boolean) {
  try {
    const { ok, text } = await post($, 'sound', { on })
    if (!ok) $.ui.toast(text, { timeoutMs: 12_000 })
    await report($)
  } catch {
    $.ui.toast('The dashboard server does not answer.')
  }
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "16:40" within a day, else "Fri 21:00". */
function clock(at: number, now: number): string {
  const d = new Date(at), pad = (n: number) => String(n).padStart(2, '0')
  return `${at - now < 20 * 3600e3 ? '' : `${DAYS[d.getDay()]} `}${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const short = (n: number) => (n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K` : `${(n / 1_000_000).toFixed(1)}M`)

/** What a drawing needs: the elements of the surface, and everything it shows. */
async function lookAt($: EngineInterface, table: ElementTable) {
  const { Box, Text, Button, Link } = table
  const Svg = 'Svg' in table ? table.Svg : undefined
  const art = await read($, artAtom)
  const me = await read($, meAtom)
  const now = await $.clock.now()
  const naming = await read($, namingAtom)
  const project = await read($, projectAtom)
  const giving = await read($, givingAtom)
  const showAll = await read($, showAllAtom)
  const opening = await read($, openingAtom)
  const closing = await read($, closingAtom)
  const reviewing = await read($, reviewingAtom)
  const removing = await read($, removingAtom)
  const starting = await read($, startingAtom)
  const open = await read($, openAtom)
  const gone = undoable(await read($, deletedAtom), now)[0]?.task
  const Select = 'Select' in table ? table.Select : undefined
  const Input = 'Input' in table ? table.Input : undefined
  return { Box, Text, Button, Link, Svg, Select, Input, art, me, now, naming, project, giving, showAll, opening, closing, reviewing, removing, starting, open, gone }
}
type Look = Awaited<ReturnType<typeof lookAt>> & { view: RobotView; tight: RobotView['tight'] }

async function startIn($: EngineInterface, folder: string) {
  await update($, openingAtom, () => false)
  await decide($, 'new', { folder })
}

/** Priority or impact, as a small label. */
function chip({ Box, Text }: Look, level: RobotLevel | null, of: string, inks: Record<RobotLevel, string>) {
  return level && (
    <Box borderStyle="round" borderColor={`${inks[level]}66`} backgroundColor={`${inks[level]}26`} paddingX={0.8} paddingY={0}><Text size="caption" weight="medium">{level.charAt(0).toUpperCase() + level.slice(1)} {of}</Text></Box>
  )
}

function remove($: EngineInterface, { Button }: Look, t: RobotTask, word = '✕') {
  return !LIVE.includes(t.now) && <Button key={`del:${t.num}`} plain dimColor label={`Remove #${t.num}`} onPress={() => void update($, removingAtom, n => (n === t.num ? null : t.num))}>{word}</Button>
}

/** Asks once more, as ✕ is easily hit by mistake. */
function sure($: EngineInterface, { Box, Text, Button, removing }: Look, t: RobotTask) {
  return removing === t.num && (
    <Box flexDirection="column" gap={0.3} paddingLeft={2}>
      <Text color="warning" wrap="wrap">Remove #{t.num} from the board? You can undo it for a day.</Text>
      <Box gap={1}>
        <Button key={`gone:${t.num}`} label={`Really remove #${t.num}`} onPress={() => void (async () => {
          await update($, removingAtom, () => null)
          await takeOff($, t.num)
        })()}>Remove</Button>
        <Button key={`stay:${t.num}`} onPress={() => void update($, removingAtom, () => null)}>Keep</Button>
      </Box>
    </Box>
  )
}

/** A to-do as a card: what it is up to in a drawing, a colour and words. */
function todo(look: Look, t: RobotTask, action: RenderChildren) {
  const { Box, Text, Svg } = look
  const { name, color, ink, glyph } = TASK[t.now]
  return (
    <Box gap={1} alignItems="center" justifyContent="space-between" borderStyle="round" borderColor={t.now === 'todo' || t.now === 'waiting' ? 'promptBorder' : ink} backgroundColor={`${ink}1f`} paddingX={1} paddingY={0.3}>
      <Box gap={1} alignItems="center" flexShrink={1}>
        <Box flexShrink={0}>{Svg ? <Svg source={taskIcon(t.now)} alt={name} width={26} height={26} /> : <Text color={color}>{glyph}</Text>}</Box>
        <Box flexDirection="column" flexShrink={1}>
          <Text weight="medium" maxLines={2}>{t.title}</Text>
          {t.why && <Text size="footnote" dimColor maxLines={3}>{t.why}</Text>}
          <Text size="caption" wrap="truncate-end"><Text color={color}>{name}</Text><Text dimColor> · #{t.num}</Text></Text>
          {(t.priority || t.impact) && <Box gap={0.6} flexWrap="wrap">{chip(look, t.priority, 'priority', PRIORITY)}{chip(look, t.impact, 'impact', IMPACT)}</Box>}
        </Box>
      </Box>
      {action && <Box flexShrink={0}>{action}</Box>}
    </Box>
  )
}

/** A robot at rest: one line, until you press More. */
function restingRow($: EngineInterface, { Box, Text, Button, Svg, art }: Look, s: RobotSession, mine: RobotTask[]) {
  const svg = art[artKey(artOf(s))]
  const more = [s.asleep ? 'Asleep' : sayOf(s), s.reload.length && 'needs /reload-plugins', mine.length && `${mine.length} to-do${mine.length > 1 ? 's' : ''}`, s.pr && `PR ${s.pr.number}: ${s.pr.text}`].filter(Boolean).join(' · ')
  const line = (
    <Box gap={1} alignItems="center">
      <Box flexShrink={0}>{Svg && svg ? <Svg source={svg} alt="" width={40} height={36} /> : <Text color="inactive">●</Text>}</Box>
      <Box flexDirection="column" flexShrink={1} minWidth={0}>
        <Text weight="semibold" wrap="truncate-end">{called(s)}</Text>
        <Text size="caption" dimColor wrap="truncate-end">{more}</Text>
      </Box>
    </Box>
  )
  return (
    <Box key={`r:${s.id}`} gap={1} alignItems="center" justifyContent="space-between" borderStyle="round" borderColor="promptBorder" backgroundColor={`${INK.resting}14`} paddingX={1} paddingY={0.3}>
      {s.link ? <Button key={`s:${s.id}`} plain label={`Open ${called(s)}: ${s.title}, ${more}`} onPress={() => void openSession($, s)}>{line}</Button> : line}
      <Button key={`more:${s.key}`} plain dimColor onPress={() => void update($, openAtom, keys => [...keys, s.key])}>More</Button>
    </Box>
  )
}

/** The step of its plan it is at, as a bar and in words. */
function steps({ Box, Text }: Look, s: RobotSession) {
  const ink = INK[lookOf(s)]
  return s.step && (
    <Box flexDirection="column" gap={0.3}>
      <Box gap={0.4}>
        {Array.from({ length: Math.min(s.step.of, 12) }, (_, i) => { // one piece a step; a long plan shares them
          const step = s.step!, upTo = (step.at / step.of) * Math.min(step.of, 12)
          return <Box flexGrow={1} height={0.25} borderStyle="round" borderColor={i < upTo ? ink : `${INK.resting}40`} backgroundColor={i < upTo ? ink : `${INK.resting}40`} padding={0} />
        })}
      </Box>
      <Text size="caption" wrap="truncate-end" color={s.step.blocked ? 'warning' : undefined}>Step {s.step.at} of {s.step.of}: {s.step.blocked ? `blocked, ${s.step.blocked}` : s.step.name}</Text>
    </Box>
  )
}

/** How full its context is. */
function contextBar({ Box, Text }: Look, s: RobotSession) {
  const full = s.context === null ? null : Math.round(s.context)
  return full !== null && (
    <Box gap={1} alignItems="center">
      <Text size="caption" dimColor>Context</Text>
      <Box flexGrow={1} height={0.25} backgroundColor={`${INK.resting}40`} overflow="hidden">
        <Box width={`${Math.min(100, full)}%`} height={0.25} backgroundColor={full >= 80 ? INK.failed : full >= 60 ? INK.needs : INK.done} />
      </Box>
      <Text size="caption" tabular color={full >= 80 ? 'error' : full >= 60 ? 'warning' : undefined}>{full}%</Text>
    </Box>
  )
}

/** The robot itself: who it is, how it is and what it does. */
function face(look: Look, s: RobotSession) {
  const { Box, Text, Svg, art } = look
  const svg = art[artKey(artOf(s))], ink = INK[lookOf(s)]
  return (
    <Box gap={1} alignItems="center">
      <Box flexShrink={0}>{Svg && svg ? <Svg source={svg} alt={`Robot: ${sayOf(s)}`} width={104} height={94} /> : <Text color={COLOR[lookOf(s)]}>●</Text>}</Box>
      <Box flexDirection="column" gap={0.4} flexGrow={1} flexShrink={1} minWidth={0}>
        <Box gap={1} alignItems="center" justifyContent="space-between">
          <Box flexShrink={1} minWidth={0}><Text size="heading" weight="semibold" wrap="truncate-end">{called(s)}</Text></Box>
          <Box flexShrink={0} gap={0.5} alignItems="center" borderStyle="round" borderColor={`${ink}66`} backgroundColor={`${ink}26`} paddingX={0.8} paddingY={0}>
            {Svg && <Svg source={stateDot(lookOf(s))} alt="" width={12} height={12} />}
            <Text size="caption" weight="semibold" color={COLOR[lookOf(s)]}>{sayOf(s)}</Text>
          </Box>
        </Box>
        <Text size="caption" dimColor wrap="truncate-end">{[s.name && s.project, s.title].filter(Boolean).join(' · ')}</Text>
        <Box gap={0.8} alignItems="center" borderStyle="round" borderColor={`${ink}40`} backgroundColor={`${ink}14`} paddingX={1} paddingY={0.3}>
          {Svg && s.state === 'working' && <Box flexShrink={0}><Svg source={TYPING} alt="" width={22} height={11} /></Box>}
          <Box flexShrink={1} minWidth={0}><Text size="footnote" maxLines={2}>{s.doing}</Text></Box>
        </Box>
        {steps(look, s)}
        {contextBar(look, s)}
      </Box>
    </Box>
  )
}

/** Its helpers, as small robots under it. */
function helpersOf({ Box, Text, Svg, art }: Look, s: RobotSession) {
  return s.helpers.map(sub => {
    const small = art[artKey({ state: 'working', of: sub.type })]
    return (
      <Box key={`h:${sub.id}`} gap={1} alignItems="center" paddingLeft={4}>
        {Svg && small ? <Svg source={small} alt="Small robot: working" width={44} height={40} /> : <Text color="suggestion">↳</Text>}
        <Text wrap="truncate-end">{sub.type}: {sub.task || sub.doing}</Text>
      </Box>
    )
  })
}

function queueBox($: EngineInterface, { Box, Text, Button, now }: Look, s: RobotSession) {
  return s.queue && (
    <Box flexDirection="column">
      <Text wrap="wrap">Queue: {s.queue.current ? `#${s.queue.current} running, ` : ''}{s.queue.left} to go, {s.queue.done} done</Text>
      {s.queue.note && <Text color="warning" wrap="wrap">{s.queue.note}{s.queue.held && !s.asleep ? ` (${clock(Date.parse(s.queue.held), now)})` : ''}</Text>}
      <Box gap={1}>
        {s.queue.current && s.state !== 'working' && <Button key={`skip:${s.key}`} onPress={() => void decide($, 'queue', { robot: s.key, action: 'skip' })}>Next task</Button>}
        {s.queue.held && !s.asleep && <Button key={`anyway:${s.key}`} onPress={() => void decide($, 'queue', { robot: s.key, action: 'anyway' })}>Run anyway</Button>}
        <Button key={`stop:${s.key}`} onPress={() => void decide($, 'queue', { robot: s.key, action: 'stop' })}>Stop the queue</Button>
      </Box>
    </Box>
  )
}

/** One to-do of this robot, with what you can do about it. */
function taskRow($: EngineInterface, look: Look, s: RobotSession, t: RobotTask, mine: RobotTask[]) {
  const { Box, Text, Button, me, now, starting, tight } = look
  const go = t.now === 'todo' || t.now === 'waiting' ? 'Start' : 'Continue'
  const busy = mine.some(x => LIVE.includes(x.now)) // one at a time
  return (
    <Box key={`m:${t.num}`} flexDirection="column">
      {todo(look, t, <Box flexDirection="column" alignItems="flex-end" gap={0.3}><Box gap={1} alignItems="center">{t.now === 'asks' || t.now === 'finished' || (t.now === 'waiting' && t.why) // the answer is in its session
        ? s.link && s.id !== me && <Button key={`see:${t.num}`} variant={t.now === 'waiting' ? 'secondary' : 'primary'} label={`Open the session of #${t.num}`} onPress={() => void openSession($, s)}>Open</Button>
        : !s.asleep && !s.queue && !busy
        ? <Button key={`go:${t.num}`} variant={t.now === 'waiting' ? 'secondary' : 'primary'} label={`${go} #${t.num}`} onPress={() => void (tight ? update($, startingAtom, () => t.num) : decide($, 'start', { task: t.num }))}>{go}</Button>
        : null}{remove($, look, t)}</Box>{!LIVE.includes(t.now) && <Button key={`back:${t.num}`} plain dimColor label={`Take back #${t.num}`} onPress={() => void decide($, 'assign', { task: t.num, robot: null })}>Take back</Button>}</Box>)}
      {sure($, look, t)}
      {tight && starting === t.num && !s.asleep && !busy && (
        <Box flexDirection="column" paddingLeft={2}>
          <Text color="warning" wrap="wrap">Your {tight.name} limit is {Math.round(tight.pct)}% used and resets {clock(Date.parse(tight.resetsAt), now)}.</Text>
          <Box gap={1}>
            <Button key={`yes:${t.num}`} onPress={() => void (async () => {
              await update($, startingAtom, () => null)
              await decide($, 'start', { task: t.num })
            })()}>Start anyway</Button>
            <Button key={`no:${t.num}`} onPress={() => void update($, startingAtom, () => null)}>Not now</Button>
          </Box>
        </Box>
      )}
    </Box>
  )
}

/** The field for its name. */
function nameField($: EngineInterface, { Input }: Look, s: RobotSession) {
  return Input && (
    <Input key={`name:${s.key}`} autoFocus value={s.name ?? ''} placeholder="Name, or empty for none" submitLabel="save" onSubmit={name => void (async () => {
      await update($, namingAtom, () => null)
      await decide($, 'name', { robot: s.key, name })
    })()} />
  )
}

/** Asks before it closes its session. */
function closeBox($: EngineInterface, { Box, Text, Button }: Look, s: RobotSession) {
  return (
    <Box flexDirection="column">
      <Text wrap="wrap">Close it? It moves to Archived in the app. If it has a worktree of its own, that folder goes too.</Text>
      <Box gap={1}>
        <Button key={`close:${s.key}`} onPress={() => void (async () => {
          await update($, closingAtom, () => null)
          if (!await closeSession($, s)) return
          looked.delete(s.key) // its robot goes once the app says so
          await report($)
        })()}>Close it</Button>
        <Button key={`keep:${s.key}`} onPress={() => void update($, closingAtom, () => null)}>Keep</Button>
      </Box>
    </Box>
  )
}

/** What a Review should look for. */
function reviewBox($: EngineInterface, { Box, Text, Button }: Look, s: RobotSession) {
  return (
    <Box flexDirection="column" gap={0.4}>
      <Text wrap="wrap">What should it look for in {s.home}? It adds up to 10 to-dos and changes no code.</Text>
      <Box gap={1} flexWrap="wrap">
        {REVIEWS.map(([angle, name]) => <Button key={`look:${angle.split(' ')[0]}`} onPress={() => void (async () => {
          await update($, reviewingAtom, () => null)
          await update($, projectAtom, () => s.home) // where they will show
          await decide($, 'review', { robot: s.key, angle })
        })()}>{name}</Button>)}
        <Button key="look:not" plain dimColor onPress={() => void update($, reviewingAtom, () => null)}>Not now</Button>
      </Box>
    </Box>
  )
}

/** What you can do with the robot itself. */
function robotButtons($: EngineInterface, { Box, Button, Input, me }: Look, s: RobotSession, rests: boolean) {
  return (
    <Box gap={1} alignItems="center">
      {!s.asleep && !s.queue && s.state !== 'working' && s.state !== 'needs' && s.home && <Button key={`review:${s.key}`} label={`Review ${s.home}`} onPress={() => void update($, reviewingAtom, () => s.key)}>Review</Button>}
      {Input && <Button key={`rename:${s.key}`} plain dimColor onPress={() => void update($, namingAtom, () => s.key)}>{s.name ? 'Rename' : 'Give it a name'}</Button>}
      {s.link && s.id !== me && s.state !== 'working' && s.state !== 'needs' && <Button key={`ask:${s.key}`} plain dimColor onPress={() => void update($, closingAtom, () => s.key)}>Close</Button>}
      {rests && <Button key={`less:${s.key}`} plain dimColor onPress={() => void update($, openAtom, keys => keys.filter(k => k !== s.key))}>Less</Button>}
    </Box>
  )
}

/** Under its card: a question that is open, else the buttons. */
function foot($: EngineInterface, look: Look, s: RobotSession, rests: boolean) {
  if (look.Input && look.naming === s.key) return nameField($, look, s)
  if (look.closing === s.key) return closeBox($, look, s)
  return look.reviewing === s.key ? reviewBox($, look, s) : robotButtons($, look, s, rests)
}

/** One session as a robot. */
function robotCard($: EngineInterface, look: Look, s: RobotSession) {
  const { Box, Text, Button, Link, view, me, open } = look
  const mine = view.tasks.filter(t => t.robot === s.key)
  const rests = s.state === 'resting' && s.id !== me && !s.helpers.length && !s.queue
  if (rests && !open.includes(s.key)) return restingRow($, look, s, mine)
  const ink = INK[lookOf(s)], card = face(look, s)
  const robot = s.link && s.id !== me
    ? <Button key={`s:${s.id}`} plain label={`Open ${called(s)}: ${s.title}, ${sayOf(s)}`} onPress={() => void openSession($, s)}>{card}</Button>
    : <Box key={`s:${s.id}`} flexDirection="column">{card}</Box>
  return (
    <Box key={`r:${s.id}`} flexDirection="column" gap={0.6} borderStyle={s.id === me ? 'bold' : 'round'} borderColor={s.id === me ? 'text' : `${ink}59`} backgroundColor={`${ink}${s.id === me ? '1f' : '0f'}`} paddingX={1} paddingY={0.8}>
      {s.id === me && <Box><Box borderStyle="round" borderColor="text" backgroundColor="text" paddingX={1} paddingY={0}><Text size="caption" weight="semibold" inverse>You are here</Text></Box></Box>}
      {robot}
      {s.reload.length > 0 && <Text color="warning" wrap="wrap">Type /reload-plugins {s.id === me ? 'here' : 'there'}: {s.reload.join(', ')} changed</Text>}
      {helpersOf(look, s)}
      {queueBox($, look, s)}
      {!s.queue && !s.asleep && mine.filter(t => t.status !== 'waiting').length > 1 && (
        <Box><Button key={`run:${s.key}`} onPress={() => void decide($, 'queue', { robot: s.key, action: 'run' })}>Run all {mine.filter(t => t.status !== 'waiting').length}, one by one</Button></Box>
      )}
      {mine.map(t => taskRow($, look, s, t, mine))}
      {s.pr && <Box gap={1} flexWrap="wrap" alignItems="center"><Link href={s.pr.url} label={`PR ${s.pr.number}`} /><Text color={TONE[s.pr.tone]}>{s.pr.text}</Text></Box>}
      {s.branch && <Text size="caption" mono dimColor wrap="truncate-end">{s.branch}</Text>}
      {foot($, look, s, rests)}
    </Box>
  )
}

/** New session, in a folder you pick or in a project of its own. */
function newSession($: EngineInterface, { Box, Button, Select, Input, view, opening }: Look) {
  return (
    <Box flexDirection="column">
      <Button key="new" onPress={() => void update($, openingAtom, is => !is)}>{opening ? 'No new session' : 'New session'}</Button>
      {opening && Select && <Select key="folder" label="In" value="" options={[{ value: '', label: 'Pick a project…' }, ...view.folders.map(f => ({ value: f, label: f.split('/').pop() ?? f })), { value: ELSEWHERE, label: 'Another folder…' }]} onSelect={f => { if (f) void startIn($, f === ELSEWHERE ? '' : f) }} />}
      {opening && Input && <Input key="project" placeholder="Or a new project: its name" submitLabel="make" onSubmit={name => void (async () => {
        await update($, openingAtom, () => false)
        await decide($, 'project', { name })
      })()} />}
    </Box>
  )
}

/** A to-do nobody has yet, and whom to give it to. */
function openTodo($: EngineInterface, look: Look, t: RobotTask) {
  const { Box, Text, Button, view, giving } = look
  const team = view.sessions.filter(s => s.home?.toLowerCase() === t.project.toLowerCase()) // the server refuses the others
  const folder = view.folders.slice(1).find(f => /* the first is the projects folder itself */ f.split('/').pop()?.toLowerCase() === t.project.toLowerCase())
  return (
    <Box key={`t:${t.num}`} flexDirection="column">
      <Button key={`give:${t.num}`} plain label={`#${t.num} ${t.title}`} onPress={() => void update($, givingAtom, n => (n === t.num ? null : t.num))}>
        {todo(look, t, null)}
      </Button>
      {giving === t.num && (
        <Box gap={1} flexWrap="wrap" paddingLeft={2}>
          {team.length > 0 && <Text dimColor>Give to</Text>}
          {!team.length && !folder && <Text color="warning" wrap="wrap">The projects folder has no {t.project}, so no robot can take it.</Text>}
          {team.map(s => (
            <Button key={`to:${s.key}`} onPress={() => void (async () => {
              await update($, givingAtom, () => null)
              await decide($, 'assign', { task: t.num, robot: s.key })
            })()}>{called(s)}{s.asleep ? ' (asleep)' : ''}</Button>
          ))}
          {folder && !team.some(s => !s.asleep) && <Button key={`in:${t.num}`} onPress={() => void startIn($, folder)}>New session in {t.project}</Button>}
          {remove($, look, t, 'Remove')}
        </Box>
      )}
      {giving === t.num && sure($, look, t)}
    </Box>
  )
}

/** The to-dos no robot here has, one project at a time. */
function openTodos($: EngineInterface, look: Look) {
  const { Box, Text, Button, view, project, showAll } = look
  const ready: RobotTask[] = view.tasks.filter(t => !view.sessions.some(s => s.key === t.robot)) // the rest is on its robot's card
  const projects = [...new Set(ready.map(t => t.project))]
  const list = ready.filter(t => t.project === project)
  return projects.length > 0 && (
    <Box flexDirection="column" gap={0.3}>
      <Text size="heading" weight="semibold">To-dos</Text>
      <Box gap={1} flexWrap="wrap">
        {projects.map(p => (
          <Button key={`p:${p}`} variant={p === project ? 'primary' : 'secondary'} onPress={() => void (async () => {
            await update($, showAllAtom, () => false)
            await update($, projectAtom, open => (open === p ? null : p))
          })()}>{`${p} ${ready.filter(t => t.project === p).length}`}</Button>
        ))}
      </Box>
      {(showAll ? list : list.slice(0, FEW)).map(t => openTodo($, look, t))}
      {list.length > FEW && <Button key="all" plain dimColor onPress={() => void update($, showAllAtom, all => !all)}>{showAll ? 'Show fewer' : `Show all ${list.length}`}</Button>}
    </Box>
  )
}

function undoRow($: EngineInterface, { Box, Text, Button, gone }: Look) {
  return gone && (
    <Box gap={1} alignItems="center" justifyContent="space-between">
      <Text dimColor wrap="truncate-end">Removed: #{gone.num} {gone.title} ({gone.project})</Text>
      <Box flexShrink={0}><Button key={`undo:${gone.num}`} label={`Undo removing #${gone.num}`} onPress={() => void (async () => {
        await undo($, gone.num)
        await report($)
      })()}>Undo</Button></Box>
    </Box>
  )
}

/** What was written today, and the plan limits. */
function usage({ Box, Text, view, now }: Look) {
  const plan = [['5 hours', view.limits?.five], ['Week', view.limits?.week]] as const
  return (
    <Box flexDirection="column">
      <Text dimColor>Today {short(view.today)} tokens written</Text>
      {plan.map(([n, w]) => w && (
        <Text wrap="wrap" dimColor={!w.runsOutAt} color={w.runsOutAt ? 'warning' : undefined}>
          {n} {Math.round(w.pct)}%, {w.runsOutAt ? `at this pace it runs out ${clock(w.runsOutAt, now)}, resets` : 'resets'} {clock(Date.parse(w.resetsAt), now)}
        </Text>
      ))}
    </Box>
  )
}

/** The robots pane, at the start of a session. */
export async function start($: EngineInterface) {
  waits = []
  const { platform } = await $.session.info()
  isMac = platform === 'macos'
  elsewhere = platform === 'linux' || platform === 'wsl'
  if (elsewhere) await update($, problemAtom, () => 'The Robots pane works on Windows and macOS only for now. The Tasks pane works here too.')
  if ((await read($, loadedAtom)) === null) {
    const now = await $.clock.now()
    await update($, loadedAtom, () => now)
  }
  version = await readVersion($).catch(() => null)
  await $.command.register({ name: 'robots', description: 'Show your running sessions as robots' })
    .catch(err => $.ui.toast(`robots: no slash command: ${String(err)}`))
  await $.tool.register({ ...QUEUE, inputSchema: { ...QUEUE.inputSchema } })
    .catch(err => $.ui.toast(`robots: the queue can't hear this session: ${String(err)}`))
  await $.tool.register({ ...PROJECT, inputSchema: { ...PROJECT.inputSchema } }).catch(() => {}) // the pane can do it too
  try {
    keepLimits((await $.session.usage()).rateLimits, await $.clock.now())
  } catch {
    // none known yet: session.measure brings them
  }
  ticks = HIDDEN_TICKS // the first one comes soon, so that the others see this session
  $.clock.every(EVERY_MS, () => void tick($))
  const set = await readPlace($)
  background = set.background
  if (set.open) void $.ui.open({ id: PANE, title: 'Robots' })
}

export const register: Register = on => {
  on('tool.call', { tool: QUEUE_TOOL }, async ($, e) => {
    const said = e as unknown as { outcome?: string; note?: string }
    if (!['finished', 'waiting', 'needs_you'].includes(said.outcome ?? '')) return { deny: 'outcome must be "finished", "waiting" or "needs_you"' }
    try {
      const { text } = await post($, 'outcome', { session: await $.session.id(), outcome: said.outcome, note: said.note?.slice(0, 200) })
      return { result: text }
    } catch {
      return { result: 'The dashboard server does not answer, so the pane does not show it. Tell the user how the task ended.' }
    }
  })

  on('tool.call', { tool: PROJECT_TOOL }, async ($, e) => {
    const said = e as unknown as { name?: string; brief?: string }
    const name = said.name, brief = typeof said.brief === 'string' ? said.brief.trim() : said.brief
    // here too: the server doesn't even read a much longer one
    if (brief && brief.length > BRIEF_MAX) return { deny: `The brief has ${brief.length} characters, and there is room for at most ${BRIEF_MAX}. Make it shorter; the name is fine.` }
    try {
      const { ok, text } = await post($, 'project', { name, brief })
      return ok ? { result: `Made ${text}. A new session there is open in the app with your brief filled in: the user confirms the folder and sends it. The work goes on there, not here.` } : { deny: text }
    } catch {
      return { deny: 'The dashboard server does not answer. Open the Robots pane, which starts it.' }
    }
  })

  // Written before the reload, which starts this module anew.
  on('command.run', { command: 'reload-plugins' }, async ($, e, next) => {
    const now = await $.clock.now()
    await update($, loadedAtom, () => now)
    return next(e)
  })

  on('command.run', { command: 'robots' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Robots', focus: true })
    return { text: opened.isPlaced ? 'Robots opened.' : 'The robots open once there is room for them.' }
  }).catch(() => ({ text: 'Could not open the robots.' }))

  on('classic.PermissionRequest', async ($, e, next) => {
    waits = [...waits, { tool: e.tool_name, input: (e.tool_input ?? {}) as Record<string, unknown> }]
    void report($)
    return next(e)
  })

  // After the yes the tool runs; after a no the call ends without having run.
  on('tool.run', async ($, e, next) => {
    if (settle(e as unknown as Record<string, unknown>)) void report($)
    return next(e)
  })
  on('tool.call', async ($, e, next) => {
    try {
      return await next(e)
    } finally {
      if (settle(e as unknown as Record<string, unknown>)) void report($)
    }
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined && waits.length) {
      waits = []
      void report($)
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    keepLimits(e.rateLimits, await $.clock.now())
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    seen = true
    if (hidden) { // it was just opened: what it shows may be 9 seconds old
      hidden = false
      void report($)
    }
    const table = $.ui.resolve(e)
    const view = await read($, viewAtom)
    const problem = await read($, problemAtom)
    const seenNow = await lookAt($, table)
    const { Box, Text, Button, Svg, me } = seenNow
    if (!view) return <Box><Text dimColor>{problem ?? 'Looking for your sessions…'}</Text></Box>
    const look: Look = { ...seenNow, view, tight: view.tight ?? null }
    const old = view.sessions.filter(s => s.reload.length)
    return (
      <Box flexDirection="column">
      {Svg && background && <Box position="absolute" top={0} left={0} right={0} bottom={0} overflow="hidden" flexDirection="column"><Svg source={SCENE} alt="Slow lights and stars" /></Box>}
      <Box flexDirection="column" gap={1}>
        <Box position="absolute" width={0} height={0} />{/* lifts this Box above the lights: the desktop app raises only a Box that holds an absolute one, and without it the lights take every click */}
        {problem && <Text color="warning" wrap="wrap">{problem}</Text>}
        {old.length > 0 && <Text color="warning" wrap="wrap">{old.length} of {view.sessions.filter(s => !s.asleep).length} sessions need /reload-plugins</Text>}
        {[...view.sessions].sort((a, b) => Number(b.id === me) - Number(a.id === me)).map(s => robotCard($, look, s))}{/* the one you are in comes first */}
        {newSession($, look)}
        {openTodos($, look)}
        {undoRow($, look)}
        {usage(look)}
        <Box gap={1} flexWrap="wrap">
          <Button key="sound" onPress={() => void setSound($, !view.sound)}>{view.sound ? 'Sound: on' : 'Sound: off'}</Button>
          <Button key="page" onPress={() => void openDashboard($)}>Open the dashboard</Button></Box>
      </Box>
      </Box>
    )
  })
}
