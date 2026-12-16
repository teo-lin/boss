// Unit tests for gate/acp.mjs that need no worker; the POSIX kill paths run in service.test.mjs.
//   node --test gate/acp.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { killCommand } from './acp.mjs'

test('on Windows, a worker tree is stopped with taskkill /T /F, run without a shell', () => {
  assert.deepEqual(killCommand(4242), ['taskkill', ['/pid', '4242', '/T', '/F']])
})
