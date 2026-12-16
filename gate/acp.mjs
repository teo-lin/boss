// One assignment, one ACP worker process; resolves only after it exits, so no worker outlives a call.

import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const WINDOWS = process.platform === 'win32'

// Never /T: it follows ParentProcessId, which Windows leaves pointing at a dead parent's reused PID.
export const killCommand = (pid) => ['taskkill', ['/PID', String(pid), '/F']]

export const processTableCommand = () => ['powershell', ['-NoProfile', '-NonInteractive', '-Command',
  String.raw`[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { $d = $_.CreationDate; $t = if ($d) { $d.ToUniversalTime().ToString('o') } else { '' }; ($_.ProcessId, $_.ParentProcessId, $t, ($_.CommandLine -replace '[\r\n\t]', ' ')) -join [char]9 }`]]

// Microseconds after the epoch, from ISO 8601 ('o') or WMI DMTF (yyyymmddHHMMSS.ffffff+UUU, offset in minutes); null if neither.
export function parseCreationDate(text) {
  const s = String(text ?? '').trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?(Z|[+-]\d{2}:\d{2})$/)
  let offsetMin
  if (m) offsetMin = m[8] === 'Z' ? 0 : (m[8][0] === '-' ? -1 : 1) * (Number(m[8].slice(1, 3)) * 60 + Number(m[8].slice(4, 6)))
  else if ((m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.(\d{6})([+-]\d{3})$/))) offsetMin = Number(m[8])
  else return null
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null
  const micro = Number((m[7] ?? '').padEnd(6, '0').slice(0, 6))
  return (Date.UTC(y, mo - 1, d, h, mi, se) - offsetMin * 60_000) * 1000 + micro
}

// The worker's descendants that are provably its own: each created after its parent. A process that cannot be checked is reported, never stopped.
export function windowsTreeIn(table, root) {
  const byPid = new Map()
  const twice = new Set()
  const children = new Map()
  let malformed = 0
  for (const line of String(table ?? '').replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const [pidText, parentText, created, ...rest] = line.split('\t')
    if (!/^\d+$/.test(pidText?.trim() ?? '') || !/^\d+$/.test(parentText?.trim() ?? '') || created === undefined) { malformed++; continue }
    const p = { pid: Number(pidText), parent: Number(parentText), created: parseCreationDate(created), args: rest.join('\t').trim() }
    if (byPid.has(p.pid)) twice.add(p.pid)
    byPid.set(p.pid, p)
    if (p.pid !== p.parent) children.set(p.parent, [...(children.get(p.parent) ?? []), p])
  }
  const kill = []
  const foreign = []
  const unverified = []
  const rootPid = Number(root)
  const rootRow = twice.has(rootPid) ? null : byPid.get(rootPid) ?? null
  const rootCreated = rootRow?.created ?? null
  const seen = new Set([rootPid])
  for (const todo = [[rootPid, rootCreated]]; todo.length;) {
    const [pid, created] = todo.shift()
    for (const c of children.get(pid) ?? []) {
      if (seen.has(c.pid)) continue
      seen.add(c.pid)
      const reason = created === null ? 'parent creation time unknown' : twice.has(c.pid) ? 'PID listed twice' : c.created === null ? 'creation time unreadable' : null
      if (reason) unverified.push({ pid: c.pid, args: c.args, reason })
      else if (c.created > created) { kill.push(c.pid); todo.push([c.pid, c.created]) }
      else foreign.push({ pid: c.pid, args: c.args })
    }
  }
  const state = twice.has(rootPid) ? 'listed twice' : !rootRow ? 'gone' : rootCreated === null ? 'creation time unreadable' : 'listed'
  return { root: { state, created: rootCreated }, kill, foreign, unverified, malformed }
}

// What a Windows stop left running or could not check, or null; POSIX stops report nothing.
export function stopProblems(report) {
  if (!report) return null
  const { worker, workerUnverified, unverified = [], malformed = 0, listFailed = false, killFailed = [] } = report
  if (!workerUnverified && !unverified.length && !malformed && !listFailed && !killFailed.length) return null
  return { worker, ...(workerUnverified ? { workerUnverified } : {}), ...(unverified.length ? { unverified } : {}), ...(malformed ? { malformed } : {}), ...(listFailed ? { listFailed } : {}), ...(killFailed.length ? { killFailed } : {}) }
}

// On Windows the worker must still have the start value started (ms, as startedAt gives it), or be pinned by an open handle of the caller.
export function stopTree(pid, sig = 'SIGKILL', { windows = WINDOWS, run = spawnSync, started = null, pinned = false } = {}) {
  if (!pid) return
  if (!windows) { try { process.kill(-pid, sig) } catch {} return }
  const [listCmd, listArgs] = processTableCommand()
  let r
  try { r = run(listCmd, listArgs, { encoding: 'utf8' }) } catch (e) { r = { error: e } }
  const listed = r?.status === 0 && String(r.stdout ?? '').trim() !== ''
  const tree = windowsTreeIn(listed ? r.stdout : '', pid)
  const report = { worker: Number(pid), stopped: [], foreign: tree.foreign, unverified: tree.unverified, malformed: tree.malformed, listFailed: !listed, killFailed: [], workerUnverified: null }
  let targets = []
  if (!listed) {
    if (pinned || started != null) targets = [pid] // checked by the caller; its children cannot be found
    else report.workerUnverified = 'no start value to check'
  } else if (tree.root.state === 'gone') targets = []
  else if (tree.root.state !== 'listed') report.workerUnverified = tree.root.state
  else if (started != null && Math.floor(tree.root.created / 1000) !== Number(started)) report.workerUnverified = 'another process now has this PID'
  else if (started == null && !pinned) report.workerUnverified = 'no start value to check'
  else targets = [pid, ...tree.kill]
  if (report.workerUnverified) report.unverified = []
  for (const p of targets) {
    const [cmd, args] = killCommand(p)
    let k
    try { k = run(cmd, args, { stdio: 'ignore' }) } catch (e) { k = { error: e } }
    if (k?.error || k?.status !== 0) report.killFailed.push(Number(p))
    else report.stopped.push(Number(p))
  }
  const problems = stopProblems(report)
  if (problems) process.stderr.write(`gate: Windows stop left processes it could not verify or stop: ${JSON.stringify(problems)}\n`)
  return report
}

// Stops one process that may have left the worker's group, and the group it leads, if any.
export function stopProcess(pid, { windows = WINDOWS, started = null, run } = {}) {
  const report = stopTree(pid, 'SIGKILL', { windows, started, ...(run ? { run } : {}) })
  if (!windows) { try { process.kill(pid, 'SIGKILL') } catch {} }
  return report
}

// Start times tell a process from a later one that reuses its PID; ps prints them in UTC to whole seconds.
export const startTimeCommand = (pids, windows = WINDOWS) => windows
  ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', `Get-Process -Id ${pids.map(Number).join(',')} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.StartTime.ToUniversalTime().ToString('o'))" }`]]
  : ['ps', ['-o', 'pid=,lstart=', '-p', pids.map(Number).join(',')]]

export function parseStartTimes(text, windows = WINDOWS) {
  const times = new Map()
  for (const line of String(text).split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/)
    const t = m ? Date.parse(windows ? m[2] : `${m[2]} UTC`) : NaN
    if (Number.isFinite(t)) times.set(Number(m[1]), t)
  }
  return times
}

// Field 22 of /proc/<pid>/stat: clock ticks after boot, fixed for the process's life (procps's lstart moves when the clock is stepped).
export function parseProcStat(text) {
  const fields = String(text).slice(String(text).lastIndexOf(')') + 2).split(' ')
  const ticks = Number(fields[19])
  return Number.isInteger(ticks) ? ticks : null
}

// An opaque start value per live PID, compared only for equality; a PID that is gone or unreadable is left out.
export function startTimes(pids, platform = process.platform) {
  if (!pids.length) return new Map()
  if (platform === 'linux') {
    const times = new Map()
    for (const pid of pids.map(Number)) { try { const t = parseProcStat(readFileSync(`/proc/${pid}/stat`, 'utf8')); if (t !== null) times.set(pid, t) } catch {} }
    return times
  }
  const windows = platform === 'win32'
  const [cmd, args] = startTimeCommand(pids, windows)
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } })
  return parseStartTimes(r.stdout ?? '', windows)
}

export const startedAt = (pid) => startTimes([pid]).get(Number(pid)) ?? null

// Every descendant of pid by parent link, as { pid, group, args }, detached ones included (POSIX; Windows returns none).
export function descendants(pid, windows = WINDOWS) {
  if (windows) return []
  return descendantsIn(spawnSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,pgid=,args='], { encoding: 'utf8' }).stdout, pid)
}

// A line with no args (a zombie, a kernel thread) still links its children.
export function descendantsIn(table, pid) {
  const children = new Map()
  for (const line of String(table ?? '').split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/)
    if (!m) continue
    const [child, parent, group] = m.slice(1, 4).map(Number)
    children.set(parent, [...(children.get(parent) ?? []), { pid: child, group, args: m[4] ?? '' }])
  }
  const found = []
  for (const todo = [pid]; todo.length;) for (const c of children.get(todo.pop()) ?? []) { found.push(c); todo.push(c.pid) }
  return found
}

export function askOnce({ command, cwd, prompt, timeoutMs = 120_000, killGraceMs = 2_000, onSpawn, beforeStop }) {
  return new Promise((resolve) => {
    const [cmd, ...args] = command
    const p = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'], detached: !WINDOWS })
    if (p.pid) onSpawn?.(p.pid) // a throw here rejects the call; onSpawn stops the worker first
    const pending = new Map()
    let buf = ''
    let id = 0
    let text = ''
    let done = false
    const notStopped = []
    // pinned: Node holds the child's process handle until its exit is handled, and stopTree is synchronous, so the PID cannot be reused meanwhile.
    const signal = (sig) => { const left = stopProblems(stopTree(p.pid, sig, { pinned: true })); if (left) notStopped.push(left) }
    const settle = (result) => resolve(notStopped.length ? { ...result, notStopped } : result)

    const finish = (result) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { beforeStop?.() } catch {}
      if (!p.pid || p.exitCode !== null || p.signalCode !== null) { if (!WINDOWS) signal('SIGKILL'); return settle(result) }
      const hard = setTimeout(() => signal('SIGKILL'), killGraceMs)
      p.once('exit', () => { clearTimeout(hard); if (!WINDOWS) signal('SIGKILL'); settle(result) }) // the group may outlive its leader
      p.stdin.end()
      signal('SIGTERM')
    }
    const timer = setTimeout(() => finish({ lost: `no reply within ${timeoutMs} ms` }), timeoutMs)
    p.on('error', (e) => finish({ lost: e.message }))
    p.on('exit', (code, signal) => finish({ lost: `the worker exited (${signal ?? code}) before replying` }))
    p.stdin.on('error', () => {}) // a worker that already exited; the exit handler reports it

    const write = (msg) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
    const req = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); write({ id: i, method, params }) })

    p.stdout.setEncoding('utf8')
    p.stdout.on('data', (d) => {
      buf += d
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let m
        try { m = JSON.parse(line) } catch { continue }
        if (m.id !== undefined && !m.method) { pending.get(m.id)?.(m); pending.delete(m.id) }
        else if (m.method === 'session/request_permission') {
          const no = m.params?.options?.find((o) => String(o.kind).startsWith('reject')) // unattended: decline, never grant
          write({ id: m.id, result: { outcome: no ? { outcome: 'selected', optionId: no.optionId } : { outcome: 'cancelled' } } })
        }
        else if (m.method === 'session/update' && m.params?.update?.sessionUpdate === 'agent_message_chunk') text += m.params.update.content?.text ?? ''
      }
    })

    ;(async () => {
      const init = await req('initialize', { protocolVersion: 1, clientCapabilities: {} })
      if (init.error) return finish({ lost: `initialize failed: ${init.error.message}` })
      const s = await req('session/new', { cwd, mcpServers: [] })
      if (s.error) return finish({ lost: `session/new failed: ${s.error.message}` })
      const r = await req('session/prompt', { sessionId: s.result.sessionId, prompt: [{ type: 'text', text: prompt }] })
      if (r.error) return finish({ lost: `session/prompt failed: ${r.error.message}` })
      finish({ text, stopReason: r.result?.stopReason })
    })()
  })
}
