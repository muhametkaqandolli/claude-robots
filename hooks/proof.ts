const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')

/** HMAC-SHA-256 of `parts`. Node has its own for the server (`proof` in server/lib/key.mjs), the mod has none. Tests on both sides hold them to the same result. */
export async function proof(key: string, ...parts: string[]): Promise<string> {
  const text = new TextEncoder(), block = new Uint8Array(64)
  block.set(text.encode(key).length > 64 ? new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(key))) : text.encode(key))
  const step = async (pad: number, data: Uint8Array) => {
    const all = new Uint8Array(64 + data.length)
    all.set(block.map(b => b ^ pad))
    all.set(data, 64)
    return crypto.subtle.digest('SHA-256', all)
  }
  return hex(await step(0x5c, new Uint8Array(await step(0x36, text.encode(JSON.stringify(parts))))))
}
