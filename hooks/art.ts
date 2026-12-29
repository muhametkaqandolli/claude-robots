import type { RobotLevel, RobotState, RobotTask } from '../types'

/** What each state of a to-do is called, its colour as a theme key and, for the drawings, as one that reads on light and dark. */
export const TASK: Record<RobotTask['now'], { name: string; color: string; ink: string; glyph: string }> = {
  todo: { name: 'To do', color: 'inactive', ink: '#8b93a7', glyph: '○' },
  sent: { name: 'Starting…', color: 'suggestion', ink: '#4a9df0', glyph: '◔' },
  working: { name: 'Working on it', color: 'suggestion', ink: '#4a9df0', glyph: '◐' },
  needs: { name: 'Needs you', color: 'warning', ink: '#eba62a', glyph: '!' },
  asks: { name: 'Needs your answer', color: 'warning', ink: '#eba62a', glyph: '?' },
  finished: { name: 'Finished, have a look', color: 'success', ink: '#35b777', glyph: '✓' },
  paused: { name: 'Stopped, your turn', color: 'success', ink: '#35b777', glyph: '◑' },
  failed: { name: 'Stopped on an error', color: 'error', ink: '#e2595a', glyph: '✕' },
  doing: { name: 'In progress', color: 'merged', ink: '#9b7ff0', glyph: '◑' },
  waiting: { name: 'Waiting', color: 'inactive', ink: '#8b93a7', glyph: '◌' },
}

/** The same for a robot: a colour for its card that reads on light and dark. */
export const INK: Record<RobotState, string> = { working: '#4a9df0', needs: '#eba62a', done: '#35b777', failed: '#e2595a', resting: '#8b93a7' }

/** The labels of a to-do. */
export const PRIORITY: Record<RobotLevel, string> = { high: '#e2595a', medium: '#eba62a', low: '#8b93a7' }
export const IMPACT: Record<RobotLevel, string> = { high: '#9b7bea', medium: '#4a9df0', low: '#8b93a7' }

const calm = '@media (prefers-reduced-motion:no-preference)'
const inside: Record<RobotTask['now'], string> = {
  todo: '<circle cx="14" cy="14" r="9"/>',
  sent: `<style>${calm}{.p{animation:p 1.1s ease-out infinite}}@keyframes p{from{r:4px;opacity:1}to{r:12px;opacity:0}}</style><circle class="p" cx="14" cy="14" r="9" opacity=".5"/><circle cx="14" cy="14" r="3.5" fill="INK"/>`,
  working: `<style>${calm}{.s{animation:s 1.3s linear infinite;transform-origin:14px 14px}}@keyframes s{to{transform:rotate(360deg)}}</style><circle cx="14" cy="14" r="9" opacity=".25"/><path class="s" d="M14 5a9 9 0 0 1 9 9"/><circle cx="14" cy="14" r="2.5" fill="INK" stroke="none"/>`,
  needs: `<style>${calm}{.g{animation:g 1s ease-in-out infinite alternate}}@keyframes g{to{opacity:.35}}</style><circle class="g" cx="14" cy="14" r="10" fill="INK" fill-opacity=".2"/><path d="M14 9v6M14 19v.1"/>`,
  asks: '<circle cx="14" cy="14" r="10" fill="INK" fill-opacity=".2"/><path d="M11 11.4a3 3 0 1 1 4.4 2.7c-.9.5-1.4 1-1.4 1.9M14 19.4v.1"/>',
  finished: '<circle cx="14" cy="14" r="10" fill="INK" fill-opacity=".2"/><path d="M9.8 14.4l3 3 5.6-6.4"/>',
  paused: '<circle cx="14" cy="14" r="10" fill="INK" fill-opacity=".2"/><path d="M11.5 10.5v7M16.5 10.5v7"/>',
  failed: '<circle cx="14" cy="14" r="10" fill="INK" fill-opacity=".2"/><path d="M10.8 10.8l6.4 6.4M17.2 10.8l-6.4 6.4"/>',
  doing: '<circle cx="14" cy="14" r="9" opacity=".3"/><path d="M14 5a9 9 0 0 1 0 18"/>',
  waiting: '<circle cx="14" cy="14" r="9" opacity=".3"/><path d="M14 9v5l3.2 2"/>',
}

export const taskIcon = (now: RobotTask['now']) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="${TASK[now].ink}" stroke-width="2.4" stroke-linecap="round">${inside[now].replaceAll('INK', TASK[now].ink)}</svg>`

/** The dot in a robot's badge; it beats while the robot works or waits for you. */
export const stateDot = (state: RobotState) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" fill="${INK[state]}">${state === 'working' || state === 'needs' ? `<style>${calm}{.p{animation:p 1.6s ease-out infinite}}@keyframes p{from{r:3px;opacity:.7}to{r:8px;opacity:0}}</style><circle class="p" cx="8" cy="8" r="6" opacity=".3"/>` : ''}<circle cx="8" cy="8" r="3.5"/></svg>`

/** Three dots that take turns, as while someone types. */
export const TYPING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 12" width="24" height="12" fill="${INK.working}"><style>${calm}{circle{animation:t 1.2s ease-in-out infinite}}@keyframes t{0%,60%,to{transform:none;opacity:.45}30%{transform:translateY(-3px);opacity:1}}</style><circle cx="4" cy="7" r="2.2"/><circle cx="12" cy="7" r="2.2" style="animation-delay:.15s"/><circle cx="20" cy="7" r="2.2" style="animation-delay:.3s"/></svg>`

/** Behind the robots: slow lights, stars and folded paper shapes like the robots' own facets. It has no ground of its own, so it suits a light
 *  and a dark app, and the lights end before its edges, so none shows. */
function scene(): string {
  let seed = 11
  const at = (max: number) => { seed = (seed * 16807) % 2147483647; return Math.round((seed / 2147483647) * max) }
  const stars = Array.from({ length: 70 }, (_, i) => `<circle cx="${at(600)}" cy="${at(2400)}" r="${1 + at(14) / 10}"${i % 5 === 0 ? ` class="tw" style="animation-delay:-${at(60) / 10}s"` : ' opacity=".4"'}/>`).join('')
  const TINTS = [['#7db6f5', '#3f88dd', '#2a65b0'], ['#b5a6f2', '#8069d8', '#5b46ad'], ['#7fdcc8', '#2fae96', '#1d8272'], ['#ffb088', '#ee7a43', '#bf5626']]
  const gems = Array.from({ length: 12 }, (_, i) => {
    const [a, b, c] = TINTS[i % 4]!, x = i % 2 ? 470 + at(90) : 20 + at(90), y = 90 + i * 195 + at(60), s = (6 + at(9)) / 10
    return `<g transform="translate(${x} ${y}) scale(${s})"><g class="gem g${i % 3}"><path fill="${a}" d="M0 20L22 0 28 22z"/><path fill="${b}" d="M0 20L28 22 14 46z"/><path fill="${c}" d="M22 0L44 18 28 22zM28 22L44 18 14 46z"/></g></g>`
  }).join('')
  const lights = [[240, 230, '#3f88dd'], [360, 690, '#8069d8'], [240, 1150, '#2fae96'], [360, 1610, '#3f88dd'], [240, 2080, '#8069d8']]
    .map(([x, y, tint], i) => `<radialGradient id="l${i}"><stop stop-color="${tint}" stop-opacity=".34"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient><ellipse class="light a${i % 2}" cx="${x}" cy="${y}" rx="205" ry="290" fill="url(#l${i})"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 2400" width="1200" height="4800"><style>
.gem{opacity:.28}
${calm}{.light{animation:drift 26s ease-in-out infinite alternate}.a1{animation-duration:34s;animation-direction:alternate-reverse}
.tw{animation:tw 6s ease-in-out infinite}.gem{transform-box:fill-box;transform-origin:center;animation:float 14s ease-in-out infinite alternate}.g1{animation-duration:19s;animation-delay:-6s}.g2{animation-duration:23s;animation-delay:-11s}
.fall{animation:fall 13s linear infinite}.f2{animation-delay:-6s;animation-duration:17s}}
@keyframes drift{from{transform:translate(-30px,-60px)}to{transform:translate(30px,80px)}}
@keyframes tw{50%{opacity:.15}}
@keyframes float{from{transform:translateY(-14px) rotate(-16deg)}to{transform:translateY(18px) rotate(24deg)}}
@keyframes fall{0%,90%{transform:translate(0,0);opacity:0}91%{opacity:.8}100%{transform:translate(-420px,210px);opacity:0}}
</style>${lights}<g fill="#8fb4ff">${stars}</g>${gems}<g stroke="#a9c5ff" stroke-width="2.2" stroke-linecap="round"><path class="fall" opacity="0" d="M560 90l46-23"/><path class="fall f2" opacity="0" d="M590 760l46-23"/></g></svg>`
}
export const SCENE = scene()
