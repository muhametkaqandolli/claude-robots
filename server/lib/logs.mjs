// Reads Claude Code's own logs (~/.claude/projects/**/*.jsonl). Read-only: it never writes there.
// Every file is read once, then only what was added since.
import fs from 'node:fs/promises';
import path from 'node:path';
import { projectName } from './crew.mjs';
import { prLink } from './prs.mjs';
import { Steps } from './steps.mjs';

const CHUNK = 8 * 1024 * 1024;
const LIST_MS = 10_000; // listing every folder costs ten times as much as asking the known logs for their size
const num = (v) => (Number.isFinite(v) ? v : 0);

export function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The folder a session works in, as a project name. */
export function projectOf(cwd, projectsDir) {
  if (!cwd) return 'unknown';
  const c = clean(cwd), root = clean(projectsDir);
  if (c.toLowerCase() === root.toLowerCase()) return 'general';
  if (c.toLowerCase().startsWith(root.toLowerCase() + '/')) return c.slice(root.length + 1).split('/')[0];
  if (/\/\.claude\/mods(\/|$)/i.test(c)) return 'mods';
  if (/\/(temp|tmp)(\/|$)/i.test(c)) return 'scratch';
  return c.split('/').pop() || 'unknown';
}

const clean = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
const within = (at, dir) => `${clean(at || '')}/`.toLowerCase().startsWith(`${clean(dir)}/`.toLowerCase());
/** The folder in the projects folder that holds `at`, or ''. */
const folderOf = (at, projectsDir) => (within(at, projectsDir) ? clean(at).slice(clean(projectsDir).length + 1).split('/')[0] : '');

/** The project whose own folder a session works in, a worktree inside it included, or `mods`; null anywhere else, also where the folder has a project's name, and for a folder the board can't name. */
export function homeOf(cwd, projectsDir, modsDir) {
  if (modsDir && within(cwd, modsDir)) return 'mods';
  const name = folderOf(cwd, projectsDir);
  return projectName(name) && name.trim();
}

/** The repo in the projects folder that the folder beside it is a git worktree of; null for any other folder. Git keeps the
 *  link at both ends, and both have to agree: a copied folder still names the repo. The same as `repoBeside` in hooks/tasks.tsx. */
export async function repoBeside(cwd, projectsDir) {
  const name = folderOf(cwd, projectsDir), slashes = (p) => p.replace(/\\/g, '/');
  if (!name) return null;
  try {
    const file = path.resolve(projectsDir, name, '.git');
    const git = path.resolve(path.dirname(file), /^gitdir: (.+)$/m.exec(await fs.readFile(file, 'utf8'))[1].trim());
    const back = path.resolve(git, (await fs.readFile(path.join(git, 'gitdir'), 'utf8')).trim());
    const [root, its, own, named] = await Promise.all([projectsDir, git, file, back].map((p) => fs.realpath(p))); // git writes the long path, where ours may be a short one (RUNNER~1) or a link
    const repo = named === own ? /^([^/]+)\/\.git\/worktrees\/[^/]+$/.exec(slashes(path.relative(root, its)))?.[1] : null;
    return projectName(repo) && repo;
  } catch { return null; } // a repo of its own, whose .git is a folder, or no repo
}

/** What a tool call is doing, in a few safe words: never the command itself, which could hold a secret. */
export function describeTool(name, input = {}) {
  const file = String(input.file_path || input.path || '').split(/[\\/]/).pop();
  if (name === 'Bash' || name === 'PowerShell') return input.description || 'Running a command';
  if (name === 'Read') return `Reading ${file || 'a file'}`;
  if (name === 'Edit' || name === 'Write' || name === 'NotebookEdit') return `Editing ${file || 'a file'}`;
  if (name === 'Grep' || name === 'Glob') return 'Searching the code';
  if (name === 'WebSearch' || name === 'WebFetch') return 'Looking on the web';
  if (name === 'Skill') return `Using the ${input.skill || ''} skill`.replace('  ', ' ');
  if (name === 'Agent' || name === 'Task') return `Helper: ${input.description || 'working'}`;
  if (name === 'AskUserQuestion') return 'Has a question for you';
  if (name === 'ExitPlanMode') return 'Has a plan for you to approve';
  if (/Browser|chrome/i.test(name)) return 'Using the browser';
  return `Using ${toolLabel(name)}`;
}

/** mcp__server__tool -> "tool (server)"; a server that is only an id is left out. */
export function toolLabel(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!m) return name;
  return /^[0-9a-f]{8}-/.test(m[1]) ? m[2] : `${m[2]} (${m[1].replace(/^plugin_/, '').replace(/_/g, ' ')})`;
}

const SHELLS = /^(?:ba|z|da)?sh$|^(?:node|bun|deno|python3?|py|pwsh|powershell|ruby|perl)$/i;

/** What a hook runs: its script's file name, else the program's name. Never more of the command, which could hold a secret. */
export function hookLabel(command) {
  if (!command || command === 'callback') return command ? 'built-in or plugin callback' : null;
  const words = (command.match(/(?:"[^"]*"|'[^']*'|[^\s"';|&])+/g) ?? []).map((w) => w.replace(/["']/g, ''))
    .filter((w) => !/^(?:-|[$\w:]+=)|:\/\//.test(w)); // no options, no KEY=value, no links
  const files = words.map((w) => w.split(/[\\/]/).pop()), script = files.find((f) => /^[\w.-]+\.(?:sh|mjs|cjs|js|py|ps1|ts)$/.test(f));
  if (script) return script;
  const program = files[0]?.replace(/\.exe$/i, '') ?? '';
  const run = SHELLS.test(program) && /^[^\s]*[\\/][\w.-]+$/.test(words[1] ?? '') ? files[1] : program; // a script without an ending
  return /^[\w.-]{1,30}$/.test(run) ? run : 'a command';
}

// The app's own bookkeeping, not work: left out of the tool ranking.
const BOOKKEEPING = /^mcp__(ccd_turn|usage-band)__|^ToolSearch$/;

/** The session a log belongs to, and whether it is one of its helpers'. */
function ownerOf(name) {
  const parts = name.split(/[\\/]/), at = parts.indexOf('subagents');
  return { sub: at > 0, session: at > 0 ? parts[at - 1] : path.basename(name, '.jsonl') };
}

const isDenied = (e) => e.code === 'EPERM' || e.code === 'EACCES';

/** Every file and folder in a folder. One inside it that may not be read is skipped, where Node would list nothing at all. */
async function listAll(dir) {
  try { return await fs.readdir(dir, { recursive: true }); } catch (e) { if (!isDenied(e)) throw e; }
  const out = [];
  for (const name of await fs.readdir(dir)) out.push(name, ...(await listAll(path.join(dir, name)).catch(() => [])).map((f) => path.join(name, f))); // a file holds none
  return out;
}

export class Logs {
  #names = []; #listedAt = -Infinity;

  /** `sliceMs`: how long one scan with `first` reads before it leaves the rest to the next. */
  constructor({ root, projectsDir, sliceMs = 1000 }) {
    this.sliceMs = sliceMs;
    this.root = root;
    this.projectsDir = projectsDir;
    this.files = new Map(); // path -> { offset, session, sub, mtime, live }
    this.messages = new Map(); // message id -> usage; one answer is logged several times
    this.events = new Map(); // id -> { t, kind, name }
    this.picked = new Map(); // task number -> { t, session }: who last moved it to doing on the board
    this.ready = false; // true once every log was read
    this.scanning = null;
  }

  /** Reads what is new. Calls made while one runs share it.
   *  `first`: ids of running sessions. Their logs are always read, and the others, newest first, only for a while. */
  scan(now = Date.now(), first = null) {
    this.scanning ??= this.#scan(now, first).finally(() => { this.scanning = null; });
    return this.scanning;
  }

  async #scan(now, first) {
    const missing = (e) => { if (e.code !== 'ENOENT' && e.code !== 'EBUSY' && !isDenied(e)) throw e; return null; }; // tried again at the next scan
    if (now - this.#listedAt >= LIST_MS) {
      this.#names = (await listAll(this.root).catch((e) => { if (e.code !== 'ENOENT') throw e; return []; })).filter((n) => n.endsWith('.jsonl'));
      this.#listedAt = now;
    }
    const found = await Promise.all(this.#names.map(async (name) => { const file = path.join(this.root, name); return { file, st: await fs.stat(file).catch(missing), ...ownerOf(name) }; }));
    const begun = Date.now(), runs = (x) => !!first?.includes(x.session);
    let read = false;
    for (const x of found.filter((y) => y.st).sort((a, b) => runs(b) - runs(a) || b.st.mtimeMs - a.st.mtimeMs)) {
      if (this.files.get(x.file)?.offset === x.st.size) { this.files.get(x.file).mtime = x.st.mtimeMs; continue; }
      if (first && read && !runs(x) && Date.now() - begun > this.sliceMs) return;
      await this.#readFile(x).catch(missing);
      read = true;
    }
    this.ready = true;
  }

  async #readFile({ file, st, session, sub }) {
    let f = this.files.get(file);
    if (!f) this.files.set(file, f = { offset: 0, sub, session, live: newLive() });
    f.mtime = st.mtimeMs;
    if (st.size < f.offset) f.offset = 0; // rewritten: read again, ids keep it from counting twice
    if (st.size === f.offset) return; // empty
    const h = await fs.open(file, 'r');
    try {
      let size = CHUNK;
      while (f.offset < st.size) {
        const buf = Buffer.allocUnsafe(Math.min(size, st.size - f.offset));
        const { bytesRead } = await h.read(buf, 0, buf.length, f.offset);
        const end = buf.subarray(0, bytesRead).lastIndexOf(10);
        if (end < 0) {
          if (f.offset + bytesRead >= st.size) break; // a line still being written
          size *= 2; // one line longer than the chunk
          continue;
        }
        for (const line of buf.toString('utf8', 0, end).split('\n')) this.#line(line, f);
        f.offset += end + 1;
      }
    } finally { await h.close(); }
  }

  #line(line, f) {
    // most of a log is tool output: look at the text first, parse only the lines that matter
    if (line.includes('"toolUseResult"') || line.includes('<task-notification>')) this.#background(line, f); // first: it needs the call's label
    if (line.includes('"tool_use_id"')) for (const m of line.matchAll(/"tool_use_id":"([^"]+)"/g)) {
      const adds = f.live.pending.get(m[1])?.adds, added = adds && /"Added #(\d+) to /.exec(line); // a new task that starts at once: only the answer has its number
      if (added) this.#pick(Number(added[1]), adds, f);
      f.live.pending.delete(m[1]);
    }
    const wanted = line.includes('"type":"assistant"') || line.includes('<command-name>') || line.includes('"type":"call-started"')
      || line.includes('"type":"pr-link"') || line.includes('"hook_success"') || line.includes('"stop_hook_summary"');
    if (!wanted) return;
    let o;
    try { o = JSON.parse(line); } catch { return; }
    const t = Date.parse(o.timestamp);
    if (!t) return;
    if (o.type === 'assistant') this.#assistant(o, t, f);
    else if (o.type === 'call-started') { const p = f.live.pending.get(o.toolUseId); f.live.logsStarts = true; if (p) p.started = true; }
    else if (o.type === 'pr-link') f.live.pr = prLink(o) ?? f.live.pr;
    else if (o.type === 'user') this.#command(o, t);
    else if (o.type === 'attachment' && o.attachment?.type === 'hook_success') this.#event(o.uuid, t, 'hooks', hookLabel(o.attachment.command));
    else if (o.subtype === 'stop_hook_summary') (o.hookInfos || []).forEach((h, i) => this.#event(`${o.uuid}:${i}`, t, 'hooks', hookLabel(h.command)));
  }

  /** Keeps what a session left running when its call returned: a command, a helper or a monitor. */
  #background(line, f) {
    const calls = [...line.matchAll(/"tool_use_id":"([^"]+)"/g)].map((m) => f.live.pending.get(m[1])).filter(Boolean);
    if (!line.includes('<task-notification>') && !/"backgroundTaskId":"|"isAsync":true/.test(line) && !calls.some((c) => c.name === 'Monitor')) return;
    let o;
    try { o = JSON.parse(line); } catch { return; }
    const r = o.toolUseResult, id = r?.backgroundTaskId || (r?.isAsync && r.agentId) || (calls[0]?.name === 'Monitor' && r?.taskId);
    if (o.type === 'user' && id) {
      const t = Date.parse(o.timestamp);
      f.live.background.set(id, { label: calls[0]?.label ?? 'a command', t, until: r.timeoutMs && !r.persistent ? t + r.timeoutMs : Infinity });
    }
    // the app's own note that one ended, not a text that quotes such a note; a monitor's event has no status
    const note = o.type === 'queue-operation' ? o.content : o.type === 'user' ? o.message?.content : null;
    if (typeof note === 'string' && note.startsWith('<task-notification>') && note.includes('<status>')) f.live.background.delete(/<task-id>([^<]+)</.exec(note)?.[1]);
  }

  #assistant(o, t, f) {
    const m = o.message || {}, u = m.usage || {};
    f.live.failed = !!o.isApiErrorMessage;
    f.live.model = m.model;
    f.live.answer = m.id;
    if (m.id && m.model && m.model !== '<synthetic>') {
      const old = this.messages.get(m.id), out = num(u.output_tokens);
      if (!old) {
        this.messages.set(m.id, { t, day: localDay(t), model: m.model, project: projectOf(o.cwd, this.projectsDir), sub: f.sub,
          input: num(u.input_tokens), output: out, cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens) });
      } else if (out > old.output) old.output = out;
    }
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c?.type !== 'tool_use' || !c.name) continue;
      const starts = c.input?.status === 'doing';
      f.live.pending.set(c.id, { name: c.name, label: describeTool(c.name, c.input), t, of: m.id, started: false, adds: starts && /^mcp__[\w-]+__task_add$/.test(c.name) ? t : null });
      if (starts && /^mcp__[\w-]+__task_update$/.test(c.name)) this.#pick(Number(String(c.input.id).replace('#', '')), t, f);
      if (c.name === 'TaskStop') f.live.background.delete(c.input?.task_id);
      f.live.steps.take(c.id, c.name, c.input);
      if (!BOOKKEEPING.test(c.name)) this.#event(c.id, t, 'tools', toolLabel(c.name));
      if (c.name === 'Skill') this.#event(`${c.id}:s`, t, 'skills', c.input?.skill);
    }
  }

  #command(o, t) {
    const c = o.message?.content;
    for (const text of typeof c === 'string' ? [c] : (c || []).filter((x) => x?.type === 'text').map((x) => x.text)) {
      const m = /^\s*<command-(?:name|message)>/.test(text) && /<command-name>\/?([^<]+)<\/command-name>/.exec(text);
      if (m) this.#event(o.uuid, t, 'commands', '/' + m[1].trim());
    }
  }

  #pick(num, t, f) {
    if (!(this.picked.get(num)?.t >= t)) this.picked.set(num, { t, session: f.session });
  }

  #event(id, t, kind, name) {
    if (id && name && !this.events.has(id)) this.events.set(id, { t, kind, name });
  }
}

const newLive = () => ({ pending: new Map(), background: new Map(), failed: false, logsStarts: false, answer: undefined, model: null, pr: null, steps: new Steps() });
