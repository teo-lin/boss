// Unit tests for gate/acp.mjs that need no worker; the POSIX kill paths run in service.test.mjs.
// The Windows commands are only unit-tested here: nothing in this suite has run on Windows.
//   node --test gate/acp.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { descendants, killCommand, parseStartTimes, startedAt, startTimeCommand } from './acp.mjs'

test('on Windows, a worker tree is stopped with taskkill /T /F, run without a shell', () => {
  assert.deepEqual(killCommand(4242), ['taskkill', ['/pid', '4242', '/T', '/F']])
})

test('on Windows, start times come from Get-Process in UTC, run without a shell', () => {
  const [cmd, args] = startTimeCommand([4242, 17], true)
  assert.equal(cmd, 'powershell')
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command'])
  assert.match(args[3], /^Get-Process -Id 4242,17 -ErrorAction SilentlyContinue \| ForEach-Object \{ "\$\(\$_\.Id\) \$\(\$_\.StartTime\.ToUniversalTime\(\)\.ToString\('o'\)\)" \}$/)
  assert.deepEqual(parseStartTimes('4242 2026-12-16T09:28:21.1234567Z\r\n17 2026-12-16T09:28:22.0000000Z\r\n', true), new Map([[4242, Date.parse('2026-12-16T09:28:21.123Z')], [17, Date.parse('2026-12-16T09:28:22Z')]]))
})

test('on POSIX, start times come from ps lstart, printed in UTC', () => {
  assert.deepEqual(startTimeCommand([4242], false), ['ps', ['-o', 'pid=,lstart=', '-p', '4242']])
  assert.deepEqual(parseStartTimes(' 4242 Wed Dec 16 09:28:21 2026\n\n', false), new Map([[4242, Date.parse('2026-12-16T09:28:21Z')]]))
  assert.equal(descendants(4242, true).length, 0) // Windows records no descendants
})

test('this process: its start time is in the past, to the second', { skip: process.platform === 'win32' && 'POSIX ps' }, () => {
  const t = startedAt(process.pid)
  assert.ok(t <= Date.now() && t > Date.now() - 600_000, `started at ${t}`)
  assert.equal(t % 1000, 0)
})
