// Unit tests for src/gate/acp.mjs (node --test src/gate/acp.test.mjs); Windows and Linux paths are only unit-tested here, the POSIX kills run in service.test.mjs.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { descendants, descendantsIn, killCommand, orphansIn, parseCreationDate, parseProcStat, parseStartTimes, processTableCommand, startedAt, startTimeCommand, stopProblems, stopTree, windowsTreeIn } from './acp.mjs'

test('descendants are found through a parent line that has no args', () => {
  const table = '  10     1    10 afox-worker\n  11    10    10\n  12    11    12 sleep 600\n  13     1    13 other'
  assert.deepEqual(descendantsIn(table, 10), [{ pid: 11, group: 10, args: '' }, { pid: 12, group: 12, args: 'sleep 600' }])
})

test('with groups, a double-forked member of the worker\'s group, or of a found leader\'s group, is found; another group is not', () => {
  const table = [
    '  10     1    10 afox-worker', '  11    10    11 setsid-child', '  20     1    10 orphan-in-worker-group',
    '  21     1    11 orphan-in-child-group', '  30     1    30 daemon', '  31    30    30 daemon-child', '  40     1    40 other',
  ].join('\n')
  assert.deepEqual(descendantsIn(table, 10).map((d) => d.pid), [11])
  assert.deepEqual(descendantsIn(table, 10, { groups: true }).map((d) => d.pid).sort(), [11, 20, 21])
})

test('orphans: same-user processes re-parented to PID 1 that started since the given time, minus known PIDs and macOS system services', () => {
  const table = [
    '  50     1   501 Thu Dec 17 10:00:05 2026 sleep 600', '  51     1   501 Thu Dec 17 09:59:59 2026 older',
    '  52     1     0 Thu Dec 17 10:00:06 2026 root-owned', '  53    10   501 Thu Dec 17 10:00:06 2026 has-a-parent',
    '  54     1   501 Thu Dec 17 10:00:00 2026 same-second', '  55     1   501 Thu Dec 17 10:00:07 2026 known',
    '  56     1   501 Thu Dec 17 10:00:07 2026 /System/Library/PrivateFrameworks/X.framework/XPCServices/Y', '  57     1   501 Thu Dec 17 10:00:07 2026 /usr/libexec/z',
  ].join('\n')
  const since = Date.parse('2026-12-17T10:00:00.700Z')
  assert.deepEqual(orphansIn(table, { since, uid: 501, skip: new Set([55]) }), [{ pid: 50, args: 'sleep 600' }, { pid: 54, args: 'same-second' }])
})

test('on Linux, the start value is field 22 of /proc/<pid>/stat, even when the command name holds spaces and parentheses', () => {
  const stat = '4242 (node (worker) x) S 1 4242 4242 0 -1 4194560 1234 0 0 0 10 5 0 0 20 0 11 0 987654 1234567 890 18446744073709551615 1 1 0 0 0 0 0 4096 17663 0 0 0 17 3 0 0 0 0 0'
  assert.equal(parseProcStat(stat), 987654)
  assert.equal(parseProcStat('garbage'), null)
})

test('on Windows, each process is stopped alone with taskkill /PID /F, never /T, run without a shell', () => {
  assert.deepEqual(killCommand(4242), ['taskkill', ['/PID', '4242', '/F']])
  const [cmd, args] = processTableCommand()
  assert.equal(cmd, 'powershell')
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command'])
  assert.match(args[3], /^\[Console\]::OutputEncoding = \[Text\.Encoding\]::UTF8; Get-CimInstance Win32_Process \| /)
  assert.match(args[3], /ProcessId, \$_\.ParentProcessId, \$t, \(\$_\.CommandLine -replace '\[\\r\\n\\t\]', ' '\)\) -join \[char\]9/)
  assert.doesNotMatch(args[3], /"/)
})

test('on Windows, CreationDate is read in ISO 8601 and WMI formats, to the microsecond', () => {
  const base = Date.parse('2026-12-17T09:30:00Z') * 1000
  assert.equal(parseCreationDate('2026-12-17T09:30:00.1234567Z'), base + 123456)
  assert.equal(parseCreationDate('2026-12-17T10:30:00.1234560+01:00'), base + 123456)
  assert.equal(parseCreationDate('2026-12-17T09:30:00Z'), base)
  assert.equal(parseCreationDate('20261217103000.123456+060'), base + 123456)
  assert.equal(parseCreationDate('20261217083000.000001-060'), base + 1)
  for (const bad of ['', 'garbage', '2026-13-17T09:30:00Z', '20261217093000+000', '2026-12-17 09:30:00', null]) assert.equal(parseCreationDate(bad), null, String(bad))
})

// Hand-written, in the expected shape of the Get-CimInstance output: pid, parent, CreationDate, command line, tab-separated.
const T = '\t'
const row = (pid, parent, created, args) => [pid, parent, created, args].join(T)
const table = [
  row(0, 0, '', 'System Idle Process'),
  row(900, 4, '2026-12-01T08:00:00.0000000Z', 'services.exe'),
  row(500, 900, '2026-12-17T09:00:00.0000000Z', 'node gate.mjs'),
  row(4242, 500, '2026-12-17T09:30:00.5000000Z', 'goose acp'),
  row(3000, 4242, '2026-12-10T12:00:00.0000000Z', 'C:\\Tools\\backup.exe --daily'), // started by an earlier owner of PID 4242
  row(3001, 3000, '2026-12-17T09:31:00.0000000Z', 'backup-helper.exe'), // the stale process's own child
  row(5000, 4242, '2026-12-17T09:30:01.0000000Z', 'node mcp-server.js'),
  row(5001, 5000, '20261217103002.000000+060', 'rg --json foo'),
].join('\r\n') + '\r\n'

test('on Windows, a stale child that names a reused worker PID as its parent is not selected; the real child and grandchild are', () => {
  const tree = windowsTreeIn(table, 4242)
  assert.deepEqual(tree.kill, [5000, 5001])
  assert.deepEqual(tree.foreign, [{ pid: 3000, args: 'C:\\Tools\\backup.exe --daily' }])
  assert.deepEqual(tree.unverified, [])
  assert.equal(tree.malformed, 0)
})

test('on Windows, a line that cannot be read fails safe: nothing below it is stopped, and it is reported', () => {
  const bad = table.replace(row(5000, 4242, '2026-12-17T09:30:01.0000000Z', 'node mcp-server.js'), row(5000, 4242, 'not a date', 'node mcp-server.js'))
  assert.deepEqual(windowsTreeIn(bad, 4242), { root: { state: 'listed', created: parseCreationDate('2026-12-17T09:30:00.5000000Z') }, kill: [], foreign: [{ pid: 3000, args: 'C:\\Tools\\backup.exe --daily' }], unverified: [{ pid: 5000, args: 'node mcp-server.js', reason: 'creation time unreadable' }], malformed: 0 })
  const torn = table.replace(row(5000, 4242, '2026-12-17T09:30:01.0000000Z', 'node mcp-server.js'), '5000 4242 garbled')
  assert.deepEqual(windowsTreeIn(torn, 4242).kill, [])
  assert.equal(windowsTreeIn(torn, 4242).malformed, 1)
  const noRoot = windowsTreeIn(table.replace(row(4242, 500, '2026-12-17T09:30:00.5000000Z', 'goose acp'), ''), 4242)
  assert.deepEqual(noRoot.kill, [])
  assert.deepEqual(noRoot.unverified.map((u) => [u.pid, u.reason]), [[3000, 'parent creation time unknown'], [5000, 'parent creation time unknown']])
})

test('on Windows, a child created at the same instant as its parent is not selected, and a PID cycle does not loop', () => {
  const t = '2026-12-17T09:30:00.5000000Z'
  assert.deepEqual(windowsTreeIn([row(4242, 1, t, 'w'), row(6000, 4242, t, 'x')].join('\n'), 4242).kill, [])
  const cycle = [row(4242, 7000, '2026-12-17T09:30:00Z', 'w'), row(7000, 4242, '2026-12-17T09:30:01Z', 'x')].join('\n')
  assert.deepEqual(windowsTreeIn(cycle, 4242).kill, [7000])
})

const WORKER_STARTED = Date.parse('2026-12-17T09:30:00.500Z') // as startedAt gives it from Get-Process
const fakeRun = (list, kill = () => ({ status: 0 })) => {
  const calls = []
  const run = (cmd, args) => { calls.push([cmd, args]); return cmd === 'powershell' ? list() : kill(args) }
  return { calls, run }
}
const kills = (calls) => calls.slice(1).map(([, args]) => Number(args[1]))

test('on Windows, a duplicate PID in the list is never trusted: nothing below it is selected', () => {
  const staleRoot = row(4242, 77, '2026-12-01T00:00:00.0000000Z', 'old')
  const tree = windowsTreeIn(table + staleRoot + '\r\n' + row(3500, 4242, '2026-12-05T00:00:00.0000000Z', 'stale') + '\r\n', 4242)
  assert.equal(tree.root.state, 'listed twice')
  assert.deepEqual(tree.kill, [])
  const dupChild = windowsTreeIn(table + row(5000, 1, '2026-12-01T00:00:00.0000000Z', 'other') + '\r\n', 4242)
  assert.deepEqual(dupChild.kill, [])
  assert.deepEqual(dupChild.unverified.map((u) => [u.pid, u.reason]), [[5000, 'PID listed twice']])
  assert.deepEqual(windowsTreeIn('﻿' + table, 4242).kill, [5000, 5001])
})

test('on Windows, stopTree stops the worker and each verified descendant by PID, and leaves the stale child', () => {
  const { calls, run } = fakeRun(() => ({ status: 0, stdout: table }))
  const r = stopTree(4242, 'SIGTERM', { windows: true, run, started: WORKER_STARTED })
  assert.deepEqual(calls.slice(1), [4242, 5000, 5001].map((p) => killCommand(p)))
  assert.ok(calls.every(([, args]) => !args.includes('/T')))
  assert.deepEqual(r.stopped, [4242, 5000, 5001])
  assert.equal(stopProblems(r), null)
  const pinned = fakeRun(() => ({ status: 0, stdout: table }))
  assert.deepEqual(stopTree(4242, 'SIGTERM', { windows: true, run: pinned.run, pinned: true }).stopped, [4242, 5000, 5001])
})

test('on Windows, a worker whose start value no longer matches, or that cannot be checked, is not stopped, nor anything below it', () => {
  for (const opts of [{ started: WORKER_STARTED + 1 }, {}]) {
    const { calls, run } = fakeRun(() => ({ status: 0, stdout: table }))
    const r = stopTree(4242, 'SIGKILL', { windows: true, run, ...opts })
    assert.deepEqual(kills(calls), [])
    assert.ok(stopProblems(r).workerUnverified, JSON.stringify(opts))
  }
  const twice = fakeRun(() => ({ status: 0, stdout: table + row(4242, 1, '2026-12-17T09:30:00.5000000Z', 'goose acp') }))
  assert.equal(stopProblems(stopTree(4242, 'SIGKILL', { windows: true, run: twice.run, started: WORKER_STARTED })).workerUnverified, 'listed twice')
  assert.deepEqual(kills(twice.calls), [])
})

test('on Windows, a failed or empty process list stops only the checked worker, and is reported', () => {
  for (const list of [() => ({ status: 1, stdout: table }), () => ({ status: 0, stdout: ' \r\n' }), () => { throw new Error('no powershell') }]) {
    const { calls, run } = fakeRun(list)
    const r = stopTree(4242, 'SIGKILL', { windows: true, run, started: WORKER_STARTED })
    assert.deepEqual(kills(calls), [4242])
    assert.deepEqual(stopProblems(r), { worker: 4242, listFailed: true })
  }
})

test('on Windows, a taskkill that fails or throws does not skip the rest, and is reported', () => {
  const { calls, run } = fakeRun(() => ({ status: 0, stdout: table }), (args) => { if (args[1] === '4242') throw new Error('spawn failed'); return { status: args[1] === '5000' ? 128 : 0 } })
  const r = stopTree(4242, 'SIGKILL', { windows: true, run, started: WORKER_STARTED })
  assert.deepEqual(kills(calls), [4242, 5000, 5001])
  assert.deepEqual(r.stopped, [5001])
  assert.deepEqual(stopProblems(r), { worker: 4242, killFailed: [4242, 5000] })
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
