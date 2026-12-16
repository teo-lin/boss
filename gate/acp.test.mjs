// Unit tests for gate/acp.mjs (node --test gate/acp.test.mjs); Windows and Linux paths are only unit-tested here, the POSIX kills run in service.test.mjs.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { descendants, descendantsIn, killCommand, parseProcStat, parseStartTimes, startedAt, startTimeCommand } from './acp.mjs'

test('descendants are found through a parent line that has no args', () => {
  const table = '  10     1    10 afox-worker\n  11    10    10\n  12    11    12 sleep 600\n  13     1    13 other'
  assert.deepEqual(descendantsIn(table, 10), [{ pid: 11, group: 10, args: '' }, { pid: 12, group: 12, args: 'sleep 600' }])
})

test('on Linux, the start value is field 22 of /proc/<pid>/stat, even when the command name holds spaces and parentheses', () => {
  const stat = '4242 (node (worker) x) S 1 4242 4242 0 -1 4194560 1234 0 0 0 10 5 0 0 20 0 11 0 987654 1234567 890 18446744073709551615 1 1 0 0 0 0 0 4096 17663 0 0 0 17 3 0 0 0 0 0'
  assert.equal(parseProcStat(stat), 987654)
  assert.equal(parseProcStat('garbage'), null)
})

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

test('on macOS, start times come from ps lstart, printed in UTC', () => {
  assert.deepEqual(startTimeCommand([4242], false), ['ps', ['-o', 'pid=,lstart=', '-p', '4242']])
  assert.deepEqual(parseStartTimes(' 4242 Wed Dec 16 09:28:21 2026\n\n', false), new Map([[4242, Date.parse('2026-12-16T09:28:21Z')]]))
  assert.equal(descendants(4242, true).length, 0) // Windows records no descendants
})

test('this process: its start time is in the past, to the second', { skip: process.platform !== 'darwin' && 'start values from ps on macOS' }, () => {
  const t = startedAt(process.pid)
  assert.ok(t <= Date.now() && t > Date.now() - 600_000, `started at ${t}`)
  assert.equal(t % 1000, 0)
})
