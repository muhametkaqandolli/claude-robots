// How the mod starts the server and opens the page on this computer. Server side: server/lib/system.mjs.

export type Command = { argv: string[]; stdin?: string }

// An app on a Mac doesn't see the PATH of your terminal: first the usual folders of Homebrew and the Node installer, then your own shell, which may load Node only when it is used (nvm and the like).
const MAC_START = `PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
node=$(command -v node || "\${SHELL:-/bin/zsh}" -lic "node -p process.execPath" </dev/null 2>/dev/null | tail -n 1)
[ -x "$node" ] || exit 1
export PATH="$PATH:$(dirname "$node")"
nohup "$node" "$0" --idle-exit 10 </dev/null >/dev/null 2>&1 &`

/** Starts the server `file` without a window, and ends with another code than 0 when there is no Node. */
export const startCommand = (isMac: boolean, file: string): Command => ({
  argv: isMac
    ? ['/bin/sh', '-c', MAC_START, file]
    : ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `Start-Process -WindowStyle Hidden -FilePath node -ArgumentList '"${file.replace(/'/g, "''")}"','--idle-exit','10'`],
})

/** Opens the page in the browser. On a Mac every account can read the arguments of a running program, and the link holds the page's key: it goes in through stdin. */
export const pageCommand = (isMac: boolean, url: string): Command => (isMac ? { argv: ['/usr/bin/osascript', '-'], stdin: `open location "${url}"\n` } : { argv: ['explorer.exe', url] })
