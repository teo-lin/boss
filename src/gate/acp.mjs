// ACP workers over stdio: a turn can be cancelled and the worker kept for the next one; askOnce resolves only after its worker exits.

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

// Every descendant of pid, as { pid, group, args }, detached ones included (POSIX only); groups adds the groups pid and found leaders lead, so only while pid is alive.
export function descendants(pid, windows = WINDOWS, { groups = false } = {}) {
  if (windows) return []
  return descendantsIn(spawnSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,pgid=,args='], { encoding: 'utf8' }).stdout, pid, { groups })
}

// A line with no args (a zombie, a kernel thread) still links its children. A group member whose parent exited (a double fork) is found only through its group.
export function descendantsIn(table, pid, { groups = false } = {}) {
  const children = new Map()
  const members = new Map()
  for (const line of String(table ?? '').split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/)
    if (!m) continue
    const [child, parent, group] = m.slice(1, 4).map(Number)
    const p = { pid: child, group, args: m[4] ?? '' }
    children.set(parent, [...(children.get(parent) ?? []), p])
    if (child !== group) members.set(group, [...(members.get(group) ?? []), p])
  }
  const found = []
  const seen = new Set([Number(pid)])
  for (const todo = [{ pid: Number(pid), group: Number(pid) }]; todo.length;) {
    const at = todo.pop()
    const next = [...(children.get(at.pid) ?? []), ...(groups && at.pid === at.group ? members.get(at.pid) ?? [] : [])]
    for (const c of next) if (!seen.has(c.pid)) { seen.add(c.pid); found.push(c); todo.push(c) }
  }
  return found
}

// Same-user processes re-parented to launchd or init since `since` (ms), as a double-forked child is, minus macOS system services; reported, never stopped.
export function orphansIn(table, { since, uid, skip = new Set() }) {
  const found = []
  const from = Math.floor(since / 1000) * 1000
  for (const line of String(table ?? '').split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\w{3} \w{3}\s+\d+ \d{2}:\d{2}:\d{2} \d{4})(?:\s+(.*))?$/)
    if (!m || m[2] !== '1' || Number(m[3]) !== uid || skip.has(Number(m[1])) || /^\/(System|usr\/libexec)\//.test(m[5] ?? '')) continue
    const t = Date.parse(`${m[4]} UTC`)
    if (Number.isFinite(t) && t >= from) found.push({ pid: Number(m[1]), args: m[5] ?? '' })
  }
  return found
}

export function orphans(since, skip = new Set(), windows = WINDOWS) {
  if (windows || since == null) return []
  const r = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,uid=,lstart=,args='], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } })
  return orphansIn(r.stdout, { since, uid: process.getuid(), skip: new Set([process.pid, ...skip]) })
}

// One replayed chunk: a new message at a role change, a new messageId, or a user chunk without one (a prompt is not streamed).
export function addReplayed(messages, role, update) {
  const last = messages.at(-1)
  const id = update?.messageId ?? null
  const text = update?.content?.text ?? ''
  if (last?.role === role && (id ? last.id === id : role === 'agent' && !last.id)) last.text += text
  else messages.push({ role, text, ...(id ? { id } : {}) })
  return messages
}

// session/resume does not replay the history; session/load does, and the replay is dropped as text outside a turn.
export function resumeMethod(init) {
  const caps = init?.result?.agentCapabilities ?? {}
  return caps.sessionCapabilities?.resume ? 'session/resume' : caps.loadSession ? 'session/load' : null
}

// One ACP worker: a cancelled turn leaves it running for the next turn, unless the cancel was not acknowledged or afterCancel asks for a restart; stop() ends it and its group.
export function openWorker({ command, cwd, killGraceMs = 2_000, onSpawn, beforeStop, onTurn, afterCancel, resume = null, onSession }) {
  const [cmd, ...args] = command
  const p = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'], detached: !WINDOWS })
  if (p.pid) onSpawn?.(p.pid) // a throw here reaches the caller; onSpawn stops the worker first
  const pending = new Map()
  const notStopped = []
  let buf = ''
  let id = 0
  let text = ''
  let gone = null
  let session = null
  let turn = null
  let stopping = null
  let collecting = null // the session whose turn is running; text outside a turn is never a reply
  let dropped = 0
  let replay = null // set while history() reads a session/load replay
  let retired = null
  // pinned: Node holds the child's process handle until its exit is handled, and stopTree is synchronous, so the PID cannot be reused meanwhile.
  const signal = (sig) => { const left = stopProblems(stopTree(p.pid, sig, { pinned: true })); if (left) notStopped.push(left) }
  const running = () => Boolean(p.pid) && p.exitCode === null && p.signalCode === null

  const end = (why) => {
    gone ??= why
    for (const res of pending.values()) res({ error: { message: gone } })
    pending.clear()
  }
  p.on('error', (e) => end(e.message))
  p.on('exit', (code, sig) => {
    if (!WINDOWS) signal('SIGKILL') // the group may outlive its leader; only here, before the PID can be reused
    end(`the worker exited (${sig ?? code}) before replying`)
  })
  p.stdin.on('error', () => {}) // a worker that already exited; the exit handler reports it

  const write = (msg) => { if (!gone) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n') }
  const request = (method, params) => new Promise((res) => {
    if (gone) return res({ error: { message: gone } })
    const i = ++id
    pending.set(i, res)
    write({ id: i, method, params })
  })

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
      else if (m.method === 'session/update' && m.params?.update?.sessionUpdate === 'agent_message_chunk') {
        if (collecting && m.params.sessionId === collecting) text += m.params.update.content?.text ?? ''
        else if (replay && m.params.sessionId === replay.id) replay.add('agent', m.params.update)
        else dropped++
      }
      else if (m.method === 'session/update' && m.params?.update?.sessionUpdate === 'user_message_chunk' && replay && m.params.sessionId === replay.id) {
        replay.add('user', m.params.update)
      }
    }
  })

  const open = () => (session ??= (async () => {
    const init = await request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    if (init.error) return { lost: gone ?? `initialize failed: ${init.error.message}` }
    let resumeFailed = null
    if (resume?.sessionId) {
      const method = resumeMethod(init)
      if (method) {
        const r = await request(method, { sessionId: resume.sessionId, cwd, mcpServers: [] })
        if (gone) return { lost: gone }
        if (!r.error) return opened({ sessionId: resume.sessionId, method, reported: reported(init, r.result) })
        resumeFailed = `${method} failed: ${r.error.message}`
      } else resumeFailed = 'the agent advertises neither session/resume nor session/load'
    }
    const s = await request('session/new', { cwd, mcpServers: [] })
    if (s.error) return { lost: gone ?? `session/new failed: ${s.error.message}` }
    return opened({ sessionId: s.result.sessionId, method: 'session/new', reported: reported(init, s.result), ...(resumeFailed ? { resumeFailed, previous: resume.sessionId } : {}) })
  })())
  const opened = async (info) => { await onSession?.(info); return info }
  // What the agent says it runs, for the dispatch guard: raw, so a harness that reports more is not cut short here.
  const reported = (init, res) => ({ agentInfo: init.result?.agentInfo ?? null, models: res?.models ?? null, modes: res?.modes ?? null, configOptions: res?.configOptions ?? null })

  // ACP: the client sends session/cancel; the agent ends the running session/prompt with stopReason "cancelled".
  async function cancel({ graceMs = 2_000 } = {}) {
    const t = turn
    if (!t) return { stopReason: null, acknowledged: false, idle: 'no turn is running; nothing was stopped' }
    const s = await session // a turn exists only once its session is open
    write({ method: 'session/cancel', params: { sessionId: s.sessionId } })
    let timer
    const r = await Promise.race([t.reply, new Promise((res) => { timer = setTimeout(() => res(null), graceMs) })])
    clearTimeout(timer)
    const stopReason = r?.result?.stopReason ?? null
    let children = {}
    try { children = afterCancel?.() ?? {} } catch (e) { children = { afterCancelFailed: e.message, restart: 'the processes the turn started could not be checked' } }
    if (stopReason !== 'cancelled') retired ??= 'its cancel was not acknowledged, so the turn may still be running'
    else if (children.restart) retired ??= children.restart
    else if (children.notStopped?.length) retired ??= 'the cancel left processes it could not stop' // maybeEscaped is only a report: any new orphan of the user matches
    return { stopReason, acknowledged: stopReason === 'cancelled', ...children, ...(retired ? { reusable: false, retired } : { reusable: true }) }
  }

  async function prompt(message, { timeoutMs = 120_000, signal: abort, cancelGraceMs = 2_000 } = {}) {
    if (retired) throw new Error(`this worker must not take another turn: ${retired}; stop it, start a new one and resume the session`)
    if (turn) throw new Error('a turn is already running on this worker')
    let timer
    let onAbort
    const interrupt = new Promise((res) => {
      timer = setTimeout(() => res('timeout'), timeoutMs)
      onAbort = () => res('cancel')
      if (abort?.aborted) onAbort()
      else abort?.addEventListener('abort', onAbort, { once: true })
    })
    const late = (why) => (why === 'timeout' ? { lost: `no reply within ${timeoutMs} ms` } : { cancelled: true })
    try {
      const s = await Promise.race([open(), interrupt])
      if (typeof s === 'string') return { ...late(s), beforeTurn: true, text: '' }
      if (s.lost) return s
      text = ''
      try { onTurn?.() } catch {}
      collecting = s.sessionId
      turn = { reply: request('session/prompt', { sessionId: s.sessionId, prompt: [{ type: 'text', text: message }] }) }
      const r = await Promise.race([turn.reply, interrupt])
      if (typeof r === 'string') {
        return { ...late(r), text, cancel: await cancel({ graceMs: cancelGraceMs }) }
      }
      if (r.error) return { lost: gone ?? `session/prompt failed: ${r.error.message}` }
      return { text, stopReason: r.result?.stopReason }
    } finally {
      clearTimeout(timer)
      abort?.removeEventListener('abort', onAbort)
      turn = null
      collecting = null
    }
  }

  // Reads a saved session through session/load and sends no prompt; the worker takes no turn after it.
  async function history(sessionId, { timeoutMs = 30_000 } = {}) {
    retired ??= 'it was opened only to read a session history'
    const init = await request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    if (init.error) return { unavailable: gone ?? `initialize failed: ${init.error.message}` }
    if (!init.result?.agentCapabilities?.loadSession) return { unavailable: 'the agent does not offer session/load, so its history cannot be read' }
    const messages = []
    replay = { id: sessionId, add: (role, update) => addReplayed(messages, role, update) }
    let timer
    const late = new Promise((res) => { timer = setTimeout(() => res({ error: { message: `no answer within ${timeoutMs} ms` } }), timeoutMs) })
    const r = await Promise.race([request('session/load', { sessionId, cwd, mcpServers: [] }), late])
    clearTimeout(timer)
    replay = null
    if (r.error) return { unavailable: gone ?? `session/load failed: ${r.error.message}` }
    return { messages }
  }

  function stop() {
    return (stopping ??= new Promise((resolve) => {
      try { beforeStop?.() } catch {}
      const settle = () => resolve({ notStopped })
      if (!running()) return settle() // reaped: its group was killed in the exit handler, and the PID may be reused now
      const hard = setTimeout(() => signal('SIGKILL'), killGraceMs)
      p.once('exit', () => { clearTimeout(hard); settle() })
      p.stdin.end()
      signal('SIGTERM')
    }))
  }

  return { pid: p.pid, running, prompt, cancel, history, stop, reusable: () => !retired, dropped: () => dropped }
}

export async function askOnce({ command, cwd, prompt, timeoutMs = 120_000, killGraceMs = 2_000, onSpawn, beforeStop }) {
  const w = openWorker({ command, cwd, killGraceMs, onSpawn, beforeStop })
  const reply = await w.prompt(prompt, { timeoutMs })
  const { notStopped } = await w.stop()
  return notStopped.length ? { ...reply, notStopped } : reply
}
