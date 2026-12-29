import test from 'node:test';
import assert from 'node:assert/strict';
import { findPersonal } from './personal.mjs';

// Put together here, so that this file passes the check itself.
const home = ['C:', 'Users', 'jane'], at = '@';

test('home folders, emails and private words are found, and never repeated', () => {
  const text = ['fine', home.join('\\'), home.join('\\\\'), home.join('/') + '/x', ['', 'home', 'jane', 'x'].join('/'), `write to jane${at}mail.test`, 'made for ACMÉ Ltd'].join('\n');
  const found = findPersonal(text, ['Acme']);
  assert.deepEqual(found.map((f) => f.line), [2, 3, 4, 5, 6, 7]);
  assert.ok(!JSON.stringify(found).match(/jane|acm/i));
});

test('made-up folders, noreply addresses and links pass', () => {
  assert.deepEqual(findPersonal(`C:/Users/me/.claude C:\\Users\\me ~/projects 1+x${at}users.noreply.github.com a${at}example.com http://127.0.0.1:4600/home`, ['acme', '']), []);
});
