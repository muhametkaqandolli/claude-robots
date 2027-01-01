// Gets the types a mod is written against, for the type check:
//   node tools/types.mjs <claude.exe>
// Claude Code writes them itself, into .claude-plugin/types, but only where a session edits the mod. They are not ours to
// publish, so they are not in git either. The program holds the same text compressed (zstd); this takes it from there.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const START = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]); // of every zstd frame
const MAX = 8 * 1024 * 1024;

/** The types inside the program, or null. */
export function findTypes(program) {
  if (!zlib.zstdDecompressSync) throw new Error('Needs Node 22.15 or newer, which can read zstd.');
  for (let i = program.indexOf(START); i >= 0; i = program.indexOf(START, i + 1)) {
    let text;
    try { text = zlib.zstdDecompressSync(program.subarray(i, i + MAX), { maxOutputLength: MAX }).toString('utf8'); } catch { continue; } // the four bytes by chance, or something bigger
    if (/^declare module 'claude-code' \{/m.test(text) && /^declare module 'claude-code\/testing' \{/m.test(text)) return text;
  }
  return null;
}

/** What Claude Code writes beside them, which the tsconfig.json of this repo extends. */
const CONFIG = {
  compilerOptions: {
    target: 'es2023', lib: ['es2023'], module: 'esnext', moduleResolution: 'bundler', strict: true, noUncheckedIndexedAccess: true, noEmit: true, skipLibCheck: true,
    jsx: 'react', jsxFactory: 'h', jsxFragmentFactory: 'Fragment', typeRoots: ['.'], types: ['claude-code'],
  },
  include: ['../../hooks', '../../types'],
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = process.argv[2] ? findTypes(fs.readFileSync(process.argv[2])) : null;
  if (!text) {
    console.error(process.argv[2] ? `No types in ${process.argv[2]}. This version of Claude Code may keep them another way: see tools/types.mjs.` : 'Usage: node tools/types.mjs <claude.exe>');
    process.exit(1);
  }
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.claude-plugin', 'types');
  fs.mkdirSync(path.join(dir, 'claude-code'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'claude-code', 'index.d.ts'), text);
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify(CONFIG, null, 2) + '\n');
  console.log(`The types are in .claude-plugin/types (${text.split('\n').length} lines).`);
}
