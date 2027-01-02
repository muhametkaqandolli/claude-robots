import type { EngineInterface } from 'claude-code'

import { claudeFolders, placeFrom } from '../shared/rules.mjs'

export type Place = ReturnType<typeof placeFrom>

/** From <claude>/robots/settings.json, which the server reads too (server/lib/place.mjs). `open` and `background` are only for the mod. */
export async function readPlace($: EngineInterface): Promise<Place> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const { own } = claudeFolders({ home, config: await $.env.get('CLAUDE_CONFIG_DIR') })
  const text = await $.fs.read(`${own}/settings.json`).then(String, () => null) // none yet
  return placeFrom(text, { home, own })
}
