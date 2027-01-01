// Keeps personal details out of this repo: run by the git hooks in .githooks before every commit.
//   node tools/personal.mjs              what is about to be committed, and as whom
//   node tools/personal.mjs --all        every file git has here
//   node tools/personal.mjs --message F  a commit message
// Your own words (names, clients, private projects) go one per line in ~/.claude/robots/private-words.txt,
// never in here: a list of them would give away what it hides.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NOREPLY = /@(users\.noreply\.github\.com|anthropic\.com|example\.(com|org))$/i;
const MADE_UP = /^(me|you|user|username|runner|<[^>]*>)$/i;

/** What a text gives away: a list of { line, what }, without repeating the detail itself. */
export function findPersonal(text, words = []) {
  const found = [], plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const own = words.map(plain).filter((w) => w.length > 1);
  text.split('\n').forEach((l, i) => {
    for (const m of l.matchAll(/(?:[a-z]:|\/mnt\/[a-z]|\/[a-z])?[\\/]+(?:Users|home)[\\/]+([^\\/\s'"`)]+)/gi)) if (!MADE_UP.test(m[1])) found.push({ line: i + 1, what: 'a home folder' });
    for (const m of l.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) if (!NOREPLY.test(m[0])) found.push({ line: i + 1, what: 'an email address' });
    const rest = plain(l.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (a) => (NOREPLY.test(a) ? '' : a))); // GitHub shows the account's name anyway
    const n = own.findIndex((w) => rest.includes(w));
    if (n >= 0) found.push({ line: i + 1, what: `private word ${n + 1} of your list` });
  });
  return found;
}

function main() {
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const list = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'robots', 'private-words.txt');
  let words = [];
  try { words = fs.readFileSync(list, 'utf8').split(/\r?\n/).map((w) => w.trim()).filter((w) => w && !w.startsWith('#')); } catch { console.error(`No ${list}: only folders, emails and your user name are checked.`); }
  if (!MADE_UP.test(os.userInfo().username)) words.push(os.userInfo().username); // GitHub's Mac is called runner
  const bad = [], look = (name, text) => { for (const f of findPersonal(text, words)) bad.push(`${name}:${f.line}: ${f.what}`); };
  const at = process.argv.indexOf('--message');
  const hasComments = process.env.GIT_EDITOR !== ':'; // Git sets that for its hooks when no editor opens: then a line with # stays in the commit
  if (at > 0) look('commit message', fs.readFileSync(process.argv[at + 1], 'utf8').split('\n').map((l) => (hasComments && l.startsWith('#') ? '' : l)).join('\n'));
  else {
    const all = process.argv.includes('--all');
    const files = git(...(all ? ['ls-files', '-z'] : ['diff', '--cached', '--name-only', '--diff-filter=d', '-z'])).split('\0').filter(Boolean);
    for (const f of files) { look(`name of ${f}`, f); look(f, git('show', `:${f}`)); }
    if (!all) for (const who of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) look(who, git('var', who));
  }
  if (!bad.length) return;
  console.error(`Personal details, nothing is committed:\n  ${bad.join('\n  ')}`);
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
