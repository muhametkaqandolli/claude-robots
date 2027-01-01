import type { EngineInterface } from 'claude-code'

export type Place = { /** Where the projects are, one folder each. */ projects: string; /** The file of the task board. */ board: string; /** The file with the key that the mod and its server share. */ key: string; /** Whether the panes open by themselves when a session starts. */ open: boolean; /** Whether lights and stars move behind the robots. */ background: boolean }

/** From <claude>/robots/settings.json, which the server reads too (server/lib/place.mjs): keep the two alike. `open` and `background` are only for the mod. */
export async function readPlace($: EngineInterface): Promise<Place> {
  const slashes = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const home = slashes((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '')
  const own = `${slashes((await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude`)}/robots`
  let set: { projects?: unknown; board?: unknown; open?: unknown; background?: unknown } = {}
  try {
    set = JSON.parse(String(await $.fs.read(`${own}/settings.json`))) as typeof set ?? {}
  } catch {
    // none yet: the usual places
  }
  const path = (v: unknown, usual: string) => (typeof v === 'string' && v ? slashes(v) : usual)
  return { projects: path(set.projects, `${home}/projects`), board: path(set.board, `${own}/board.json`), key: `${own}/key`, open: set.open !== false, background: set.background !== false }
}
