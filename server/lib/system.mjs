// What the server asks the system for: opening a link and playing a sound. The mod's side: hooks/system.ts.
import { spawn } from 'node:child_process';

const isMac = process.platform === 'darwin';

/** Opens a link of the Claude app. Through the system, since some browsers, the app's own pane too, don't follow claude:// links.
 *  Windows: not explorer.exe, which splits a link at "=" and opens the Documents folder instead.
 *  Mac: through stdin, as every account can read the arguments of a running program, and a link can hold your brief. */
export const linkCommand = (link, mac = isMac) => (mac
  ? { argv: ['/usr/bin/osascript', '-'], stdin: `open location "${link.replace(/[\\"]/g, encodeURIComponent)}"\n` }
  : { argv: ['rundll32.exe', 'url.dll,FileProtocolHandler', link] });

// One short sound of the system, played here so that it is heard once and not once per session.
const WINDOWS = { needs: 'Windows Notify System Generic', failed: 'Windows Notify System Generic', limit: 'Windows Notify System Generic', done: 'Windows Notify Calendar' };
const MAC = { needs: 'Ping', failed: 'Ping', limit: 'Ping', done: 'Glass' };
export const soundCommand = (kind, mac = isMac) => (mac
  ? { argv: ['/usr/bin/afplay', `/System/Library/Sounds/${MAC[kind]}.aiff`] }
  : { isHidden: true, argv: ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `(New-Object Media.SoundPlayer "$env:windir\\Media\\${WINDOWS[kind]}.wav").PlaySync()`] });

/** `isHidden`: without a window. Never for a link: the app or browser it starts would be hidden too. */
function run({ argv: [program, ...args], stdin, isHidden = false }, failed) {
  const child = spawn(program, args, { stdio: [stdin ? 'pipe' : 'ignore', 'ignore', 'ignore'], windowsHide: isHidden }).on('error', (e) => console.error(failed, e.message));
  child.stdin?.on('error', () => {}).end(stdin); // it did not start: said above
}
export const openLink = (link) => run(linkCommand(link), 'Opening the link failed:');
export const playSound = (kind) => run(soundCommand(kind), 'The sound failed:');

/** A full path on this computer's own drives; on Windows not one of another computer (\\server\share). */
export const isOwnPath = (folder, mac = process.platform !== 'win32') => (mac ? /^\/(?!\/)/ : /^[a-z]:[\\/]/i).test(folder);
