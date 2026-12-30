import { expect, test } from 'claude-code/testing'

import { pageKey, proof } from './proof'

// The same numbers as in server/test/dashboard.test.mjs, so that the two sides can't drift apart.
test('the mod makes the same proofs as the server', async () => {
  expect(await proof('a1'.repeat(32), 'ask', 'POST', '/api/start', '5', 'n', '{"name":"Čao \u2028 😀"}')).toBe('989236f61db222fc4f739848eb209ed569887b67dcdf737203ed8aa3c19a7fbd')
  expect(await pageKey('a1'.repeat(32))).toBe('49561223ca25794accc646a73aedbc432187937b6eb210b748503e639c3fe713')
})
