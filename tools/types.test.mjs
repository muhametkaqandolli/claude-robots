import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { findTypes } from './types.mjs';

test('the types are found inside a program, among other compressed and broken parts', { skip: !zlib.zstdCompressSync && 'needs Node 22.15' }, () => {
  const types = "// The API\ndeclare module 'claude-code' {\n}\ndeclare module 'claude-code/testing' {\n}\n", junk = Buffer.from('MZ\0junk'), start = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const other = zlib.zstdCompressSync("Write `declare module 'claude-code' {` in your contract"); // a text that only talks about them
  assert.equal(findTypes(Buffer.concat([junk, start, junk, other, junk, zlib.zstdCompressSync(types), junk])), types);
  assert.equal(findTypes(Buffer.concat([junk, start, other, junk])), null);
  assert.equal(findTypes(Buffer.alloc(0)), null);
});
