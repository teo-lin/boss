// afox's gate service: the gate's append-only log, ACP dispatch, and the close and merge checks (PLAN.md M2).

import { spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { descendants, openWorker, orphans, startedAt, startTimes, stopProblems, stopProcess, stopTree } from './acp.mjs'
import { POLICY, apply, canClose, createTicket, mergeCheck, needs, replay } from './gate.mjs'
import { loadFleet } from '../config/config.mjs'
import { HOST_FACTS, gather, preflight, rolePolicy, sessionCheck, writeCheck } from './guard.mjs'

// --- processes ------------------------------------------------------------------
function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' })
  if (r.error) return { ok: false, out: '', err: r.error.message }
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() }
}

function git(repo, args) {
  const r = run('git', args, repo)
  if (!r.ok) throw new Error(`git ${args.join(' ')}: ${r.err || 'failed'}`)
  return r.out
}

function bd(repo, bdArgs, args) {
  const r = run('bd', [...bdArgs, ...args], repo)
  if (!r.ok) throw new Error(`bd ${args.join(' ')}: ${r.err || r.out}`)
  return r.out
}

const bdJson = (repo, bdArgs, args) => JSON.parse(bd(repo, bdArgs, ['--json', ...args]))

export const revisionOf = (repo, ref) => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
const tipOf = (repo, branch) => revisionOf(repo, `refs/heads/${branch}`) // never a tag, a SHA or another ref of the same name

// --- Beads ----------------------------------------------------------------------
const gateTitle = (ticket) => `afox gate: ${ticket}`

function beadsView(repo, bdArgs, ticket, gateId) {
  const t = bdJson(repo, bdArgs, ['show', ticket])[0]
  const deps = t.dependencies || []
  const gate = deps.find((d) => d.id === gateId)
  const afoxGates = deps.filter((d) => d.issue_type === 'gate' && d.title === gateTitle(ticket))
  return { ticket: t.status, gate: gate ? gate.status : 'missing', afoxGates }
}

// --- the log --------------------------------------------------------------------
export function logPath(repo, ticket) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ticket || '')) throw new Error(`unexpected ticket id ${ticket}`)
  return join(resolve(repo, git(repo, ['rev-parse', '--git-common-dir'])), 'afox-gate', `${ticket}.jsonl`)
}

const keys = new Map()
// Only start creates a key: a missing key for an existing log is reported, never silently replaced.
export function key(create = false) {
  const file = process.env.AFOX_GATE_KEY_FILE || join(homedir(), '.config', 'afox', 'gate-key')
  if (keys.has(file)) return keys.get(file)
  if (!existsSync(file)) {
    if (!create) throw new Error(`gate key missing or changed: there is no key at ${file}`)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, randomBytes(32).toString('hex'), { mode: 0o600 })
    try { linkSync(tmp, file) } catch (e) { if (e.code !== 'EEXIST') throw e } finally { unlinkSync(tmp) } // a whole key or none, even with two starts at once
  }
  if (process.platform !== 'win32' && statSync(file).mode & 0o077) throw new Error(`the gate key ${file} is readable by group or others; run chmod 600 on it`)
  const k = readFileSync(file, 'utf8').trim()
  if (!/^[0-9a-f]{64}$/.test(k)) throw new Error(`the gate key ${file} is empty or malformed`)
  keys.set(file, k)
  return k
}
const mac = (text) => createHmac('sha256', key()).update(text).digest('hex')

// Each line is { seq, prev, at, ...record, hash }: hash is the keyed MAC of the line without it, prev the line before's.
export function readLog(file) {
  if (!existsSync(file)) return []
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l !== '')
  let prev = null
  return lines.map((line, i) => {
    let r
    try { r = JSON.parse(line) } catch { r = null }
    const { hash, ...rest } = r ?? {}
    if (r?.seq !== i || r.prev !== prev) throw new Error(`the gate log ${file} is broken at line ${i + 1}`)
    if (hash !== mac(JSON.stringify(rest))) throw new Error(`the gate log ${file} is broken at line ${i + 1}${i === 0 ? ': gate key missing or changed, or the line was edited' : ''}`)
    prev = hash
    return r
  })
}

// The log's head is also kept in Beads, so a cut or rewritten tail cannot pass as the whole log.
const anchorKey = (ticket) => `afox-gate.${ticket}`

function readAnchor(repo, bdArgs, ticket) {
  const r = run('bd', [...bdArgs, 'kv', 'get', anchorKey(ticket)], repo)
  if (r.ok) return r.out
  if (/not set/.test(r.err)) return null
  throw new Error(`bd kv get ${anchorKey(ticket)}: ${r.err || r.out}`)
}

// Returns how many lines follow the anchored head (a crash between a write and its anchor leaves one).
function checkAnchor(records, anchor, file) {
  if (!records.length) {
    if (anchor) throw new Error(`the gate log ${file} is missing, but Beads holds its head (${anchor})`)
    return 0
  }
  if (!anchor) throw new Error(`the gate log ${file} has no head anchored in Beads`)
  const [seq, hash] = anchor.split(' ')
  if (records[Number(seq)]?.hash !== hash) throw new Error(`the gate log ${file} does not match the head anchored in Beads (line ${Number(seq) + 1}): it was cut or rewritten`)
  const after = records.length - 1 - Number(seq)
  if (after > 1) throw new Error(`the gate log ${file} has ${after} lines after the head anchored in Beads; only one can come from a crash`)
  return after
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

let own
const self = () => (own ??= { pid: process.pid, started: startedAt(process.pid) })

// The same PID and start time: the same process, not a later one that reuses the PID. An unreadable start time counts as the same.
function running(pid, started) {
  if (!alive(pid)) return false
  if (started == null) return true
  const now = startedAt(pid)
  return now == null || now === started
}

const holderOf = (text) => {
  const [pid, started] = String(text).trim().split(' ').map(Number)
  return { pid: pid || null, started: Number.isFinite(started) ? started : null }
}

// A close in progress holds the lock between resolving the gate and closing the ticket.
function lockedByLiveProcess(file) {
  let text
  try { text = readFileSync(`${file}.lock`, 'utf8') } catch { return false }
  const h = holderOf(text)
  return Boolean(h.pid) && running(h.pid, h.started)
}

// One marker per dead holder serializes takeovers, and rename replaces the lock file, so it is never missing.
const takeoverMarker = (path, text) => `${path}.takeover-${createHash('sha256').update(text).digest('hex').slice(0, 16)}`

function takeOver(path, text, mine) {
  const marker = takeoverMarker(path, text)
  try { closeSync(openSync(marker, 'wx')) } catch (e) { if (e.code === 'EEXIST') return false; throw e }
  try {
    let now
    try { now = readFileSync(path, 'utf8') } catch { return false }
    if (now !== text) return false
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, mine)
    renameSync(tmp, path)
    return true
  } finally {
    unlinkSync(marker)
  }
}

function lock(file, until = Date.now() + 30_000) {
  const path = `${file}.lock`
  const mine = `${self().pid} ${self().started ?? ''}`.trim()
  const unlock = () => { try { if (readFileSync(path, 'utf8') === mine) unlinkSync(path) } catch {} }
  let holder = { pid: null }
  let text
  let checked = null
  for (let first = true; first || Date.now() < until; first = false) {
    try {
      const fd = openSync(path, 'wx')
      writeSync(fd, mine)
      closeSync(fd)
      return { unlock }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    try { text = readFileSync(path, 'utf8') } catch { continue }
    holder = holderOf(text)
    // A start-time read starts ps or PowerShell: once per holder and second, while alive() is a cheap signal.
    if (holder.pid && (checked?.text !== text || Date.now() - checked.at >= 1_000)) checked = { text, at: Date.now(), live: running(holder.pid, holder.started) }
    if (holder.pid && !(checked.live && alive(holder.pid)) && takeOver(path, text, mine)) return { unlock, takenFrom: holder }
    sleep(50)
  }
  if (text !== undefined && existsSync(takeoverMarker(path, text))) throw new Error(`the gate log lock is held by process ${holder.pid}, which is gone, and a writer died while taking it over; remove ${path} and ${takeoverMarker(path, text)}`)
  throw new Error(`the gate log is locked by running process ${holder.pid || 'unknown'}; try again later`)
}

// A close that died after resolving the Beads gate leaves the ticket closable by plain bd close; every write re-opens that gate first.
function reopenInterrupted(repo, bdArgs, records) {
  if (lastClose(records)?.intent !== true || closedInBeads(records)) return null
  const st = startOf(records)
  const b = beadsView(repo, bdArgs, st.ticket, st.beadsGate)
  if (b.ticket === 'closed' || b.gate !== 'closed') return null
  bd(repo, bdArgs, ['reopen', st.beadsGate])
  return st.beadsGate
}

// fn runs under the lock; a line after the anchored head blocks every write but `anchor`, so none is anchored unexamined.
function withLog({ repo, ticket, bdArgs = [], lockUntil }, fn, { allowUnanchored = false } = {}) {
  const file = logPath(repo, ticket)
  mkdirSync(dirname(file), { recursive: true })
  const { unlock, takenFrom } = lock(file, lockUntil)
  try {
    const records = readLog(file)
    const unanchored = checkAnchor(records, readAnchor(repo, bdArgs, ticket), file)
    const reopenedGate = reopenInterrupted(repo, bdArgs, records.slice(0, records.length - unanchored))
    const append = (record) => {
      const line = { seq: records.length, prev: records.at(-1)?.hash ?? null, at: new Date().toISOString(), ...record }
      const full = { ...line, hash: mac(JSON.stringify(line)) }
      const fd = openSync(file, 'a')
      try { writeSync(fd, JSON.stringify(full) + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
      records.push(full)
      bd(repo, bdArgs, ['kv', 'set', anchorKey(ticket), `${full.seq} ${full.hash}`])
    }
    const notes = [
      ...(takenFrom ? [{ kind: 'action', action: 'lock-takeover', ok: true, from: takenFrom }] : []),
      ...(reopenedGate ? [{ kind: 'action', action: 'reopen-gate', ok: true, gate: reopenedGate, reason: 'resolved by an interrupted close' }] : []),
    ]
    if (unanchored) {
      for (const n of notes) console.error(`afox gate: ${JSON.stringify(n)} (not logged: the log has an unanchored line)`)
      if (!allowUnanchored) throw new Error(`the gate log has ${unanchored} line after the head anchored in Beads (a crash, or a forged line); check it with status, then run anchor`)
    } else {
      for (const n of notes) append(n)
    }
    return fn({ records, append, file, reopenedGate, takenFrom, unanchored })
  } finally {
    unlock()
  }
}

// The state of the current attempt: the last start record, then its events replayed.
export function stateOf(records) {
  const at = records.findLastIndex((r) => r.kind === 'start')
  if (at < 0) throw new Error('the gate log has no start record; run start first')
  const { ticket, attempt, criteria, policy } = records[at]
  const events = records.slice(at + 1).filter((r) => r.kind === 'event').map((r) => r.event)
  return replay(createTicket({ ticket, attempt, criteria, policy }), events)
}

const startOf = (records) => records.findLast((r) => r.kind === 'start')
const closedInBeads = (records) => records.some((r) => r.kind === 'action' && r.action === 'close' && r.ok === true)
const lastClose = (records) => records.findLast((r) => r.kind === 'action' && r.action === 'close') // an intent last means a close was interrupted
const lostBefore = (records, id) => records.some((r) => r.kind === 'action' && r.action === 'dispatch' && r.lost && r.assignment === id)
const cancels = (records, id) => records.filter((r) => r.kind === 'action' && r.action === 'dispatch' && r.cancelled && r.assignment === id).length
const rejections = (records, id) => records.filter((r) => r.kind === 'event' && r.event.type === 'report' && r.event.delivery === id && !r.ok).length

export function load({ repo, ticket, bdArgs = [] }) {
  const file = logPath(repo, ticket)
  const records = readLog(file)
  const unanchored = checkAnchor(records, readAnchor(repo, bdArgs, ticket), file)
  return { records, state: stateOf(records), unanchored }
}

// Apply one gate event and log it, rejected or not, so replay rebuilds the rejections too. A guard that returns a value under the lock stops it.
export function record(ctx, event, guard = null) {
  return withLog(ctx, ({ records, append }) => {
    const stop = guard?.(records)
    if (stop) return { ok: false, stopped: stop }
    const r = apply(stateOf(records), event)
    append({ kind: 'event', event, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}) })
    return r
  })
}

// --- commands -------------------------------------------------------------------
export function start({ repo, ticket, branch, criteria, bdArgs = [], policy = POLICY }) {
  if (!branch) throw new Error('start needs the ticket branch')
  tipOf(repo, branch)
  createTicket({ ticket, criteria, policy }) // validates before anything is created
  key(true)
  return withLog({ repo, ticket, bdArgs }, ({ records, append, file }) => {
    if (records.length) throw new Error(`the gate for ${ticket} has already started`)
    const open = beadsView(repo, bdArgs, ticket, null).afoxGates.filter((g) => g.status !== 'closed')
    if (open.length) throw new Error(`${ticket} already has an open afox gate (${open.map((g) => g.id).join(', ')}) but no log here; check why before resolving it by hand`)
    const gate = bdJson(repo, bdArgs, ['gate', 'create', '--blocks', ticket, '--title', gateTitle(ticket), '--reason', 'closes only through the afox gate'])
    append({ kind: 'start', ticket, branch, attempt: 1, criteria, policy, beadsGate: gate.id })
    return { file, beadsGate: gate.id }
  })
}

// After a done decision that the branch has moved past, the next attempt qualifies the new tip.
export function reopen(ctx) {
  return withLog(ctx, ({ records, append }) => {
    const s = stateOf(records)
    const st = startOf(records)
    if (s.decision?.outcome !== 'done') throw new Error(`reopen follows a done decision; attempt ${s.attempt} is ${s.decision ? s.decision.outcome : `in phase ${s.phase}`}`)
    if (closedInBeads(records)) throw new Error(`${s.ticket} was already closed through the gate`)
    if (tipOf(ctx.repo, st.branch) === s.decision.revision) throw new Error(`the decision already covers the tip of ${st.branch}; close and merge instead`)
    const attempt = s.attempt + 1
    append({ kind: 'start', ticket: s.ticket, branch: st.branch, attempt, criteria: s.criteria, policy: s.policy, beadsGate: st.beadsGate })
    return { attempt }
  })
}

const token = (prefix) => `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`

const BODY = {
  develop: '{"revision": "<the commit SHA you hand off>", "kind": "handoff", "howToRun": "...", "changes": "...", "criteria": ["<criteria addressed>"]}',
  test: '{"kind": "verdict", "results": [{"criterion": "...", "environment": "...", "command": "...", "verdict": "pass | fail | blocked", "untested": [], "reason": "<if blocked>"}]}',
  review: '{"kind": "findings", "findings": [{"id": "...", "severity": "Critical | Important | Minor | Nitpick", "location": "...", "consequence": "...", "closure": "..."}]}',
  dispose: '{"revision": "<the new commit SHA if anything was fixed, else the reviewed one>", "kind": "disposition", "items": [{"findingId": "...", "action": "fixed | follow-up | rejected", "ticket": "<if follow-up>", "reason": "<if rejected>"}]}',
  settle: '{"kind": "decision", "outcome": "accept | abandon", "reason": "..."}',
}
BODY.retest = BODY.test

export function brief(s, a) {
  return [
    `afox assignment ${a.id} ${a.nonce}`,
    `Ticket ${s.ticket}, attempt ${s.attempt}, cycle ${s.cycle}. You are ${a.role}; stage ${a.stage}.`,
    a.revision ? `Revision: REV-${a.revision}` : 'Revision: none handed off yet.',
    `Acceptance criteria: ${s.criteria.join('; ')}`,
    ...(a.stage === 'dispose' ? [`Findings: ${JSON.stringify(s.findings)}`] : []),
    ...(a.stage === 'settle' ? [`Evidence so far: ${JSON.stringify(s.evidence)}`] : []),
    // report() rejects a reviewing stage's reply that does not name its revision, so the line the worker copies must carry it.
    `Reply with this first line exactly: ${a.nonce} ${a.id}${a.revision && !['develop', 'dispose'].includes(a.stage) ? ` REV-${a.revision}` : ''}`,
    `Then one JSON object: ${BODY[a.stage]}`,
  ].join('\n')
}

// Match by nonce and assignment ID only; the gate rejects and records anything that does not fit.
export function parseReply(text, s) {
  const lines = String(text).split('\n')
  const i = lines.findIndex((l) => /NONCE-[A-Z0-9]+/.test(l))
  // A worker may start the body on the first line, right after its tokens.
  const brace = i >= 0 ? lines[i].indexOf('{') : -1
  const head = i < 0 ? '' : brace >= 0 ? lines[i].slice(0, brace) : lines[i]
  // Models often fence the JSON although asked not to; one fence around the whole body is unwrapped, anything else still fails.
  const bodyText = [brace >= 0 ? lines[i].slice(brace) : '', ...lines.slice(i + 1)].join('\n').trim()
  const fenced = bodyText.match(/^```(?:json)?[ \t]*\n([\s\S]*)\n```$/)
  let body
  try { body = JSON.parse(fenced ? fenced[1] : bodyText) } catch { body = null }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) body = {}
  const { revision = head.match(/\bREV-([0-9a-f]+)\b/)?.[1] ?? null, ticket = s.ticket, attempt = s.attempt, ...rest } = body
  return {
    type: 'report',
    assignmentId: head.match(/ASG-[A-Z0-9]+/)?.[0] ?? null,
    nonce: head.match(/NONCE-[A-Z0-9]+/)?.[0] ?? null,
    ticket,
    attempt,
    revision,
    body: rest,
  }
}

// A DEVELOPER's revision becomes a full commit ID; anything that is not a commit is refused by the gate.
function normalise(repo, report) {
  const raw = report.revision
  let full = null
  if (typeof raw === 'string' && /^[0-9a-f]{4,64}$/i.test(raw)) { try { full = revisionOf(repo, raw) } catch {} }
  return full ? { ...report, revision: full } : { ...report, revision: null, unresolvedRevision: raw }
}

// --- workers left by a crashed afox ----------------------------------------------
const workerFile = (ctx, pid) => join(dirname(logPath(ctx.repo, ctx.ticket)), `${ctx.ticket}.worker-${pid}.json`)
const refusedFiles = (ctx) => {
  const dir = dirname(logPath(ctx.repo, ctx.ticket))
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith(`${ctx.ticket}.worker-`) && n.endsWith('.refused')).map((n) => join(dir, n)) : []
}

// command is the worker's argv, or a descendant's args as ps printed them.
function runs(pid, command) {
  if (process.platform === 'win32') {
    if (!Array.isArray(command)) return false
    const image = `"${basename(command[0]).toLowerCase().replace(/\.exe$/, '')}.exe"`
    return run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']).out.toLowerCase().includes(image)
  }
  return run('ps', ['-ww', '-o', 'args=', '-p', String(pid)]).out === (Array.isArray(command) ? command.join(' ') : command)
}

// Signed with the gate key, so a forged file cannot name a process for reap to kill.
function writeWorker(file, w) {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...w, hash: mac(JSON.stringify(w)) }))
  renameSync(tmp, file) // reap never reads half a file
}

function readWorker(path) {
  let w
  try { w = JSON.parse(readFileSync(path, 'utf8')) } catch { return { reason: 'unreadable' } }
  const { hash, ...rest } = w ?? {}
  if (typeof hash !== 'string') return { reason: 'unsigned' }
  return hash === mac(JSON.stringify(rest)) ? { w: rest } : { reason: 'badly signed (forged, or another gate key)' }
}

// The same process: alive, with the recorded start value and command.
const same = (pid, started, command) => Boolean(pid) && started != null && alive(pid) && startedAt(pid) === started && runs(pid, command)

// Never a group kill for a dead PID: once reused, its group can hold anyone's processes. A live, checked leader's group is its own.
function stopIfOurs(pid, started, command, { leader = false, notStopped = [] } = {}) {
  if (!same(pid, started, command)) return false
  let report
  if (leader) report = stopProcess(pid, { started })
  else if (process.platform === 'win32') report = stopTree(pid, 'SIGKILL', { started })
  else { try { process.kill(pid, 'SIGKILL') } catch {} }
  const left = stopProblems(report)
  if (left) notStopped.push(left)
  return true
}

// Workers whose afox is gone: the worker, then its recorded descendants. An unsigned or badly signed file is set aside, and nothing it names is stopped.
export function reap(ctx) {
  const dir = dirname(logPath(ctx.repo, ctx.ticket))
  const prefix = `${ctx.ticket}.worker-`
  const stopped = []
  const refused = []
  const notStopped = []
  if (!existsSync(dir)) return { stopped, refused, notStopped }
  for (const name of readdirSync(dir).filter((n) => n.startsWith(prefix) && n.endsWith('.json'))) {
    const path = join(dir, name)
    const { w, reason } = readWorker(path)
    if (!w) { renameSync(path, `${path}.refused`); refused.push({ file: `${path}.refused`, reason }); continue }
    if (w.owner?.pid && running(w.owner.pid, w.owner.started)) continue // its dispatch is still running
    const leaderStopped = stopIfOurs(w.pid, w.started, w.command, { leader: true, notStopped })
    if (leaderStopped) stopped.push(w.pid)
    for (const d of w.descendants ?? []) {
      if (leaderStopped && d.group === w.pid) continue // went with the leader's group
      if (stopIfOurs(d.pid, d.started, d.args, { notStopped })) stopped.push(d.pid)
    }
    unlinkSync(path)
  }
  return { stopped, refused, notStopped }
}

// All descendants: detached ones escape the group kill, and after the leader dies its group is only stopped PID by PID.
function watchDescendants(w, save, running) {
  const known = new Set(w.descendants.map((d) => `${d.pid}@${d.started}@${d.args}`))
  const check = () => {
    const found = descendants(w.pid, undefined, { groups: running() }) // a live, unreaped worker still owns its group
    const times = startTimes(found.map((d) => d.pid))
    const add = found.filter((d) => times.has(d.pid) && !known.has(`${d.pid}@${times.get(d.pid)}@${d.args}`)).map((d) => ({ pid: d.pid, group: d.group, started: times.get(d.pid), args: d.args }))
    if (!add.length) return
    for (const d of add) known.add(`${d.pid}@${d.started}@${d.args}`)
    w.descendants.push(...add)
    try { save() } catch {}
  }
  const timer = process.platform === 'win32' ? null : setInterval(check, DESCENDANT_CHECK_MS)
  timer?.unref()
  return { check, stop: () => clearInterval(timer) }
}
const DESCENDANT_CHECK_MS = 1_000

const stopIfSame = (d, notStopped) => {
  if (!same(d.pid, d.started, d.args)) return false
  const left = stopProblems(stopProcess(d.pid, { started: d.started }))
  if (left) notStopped.push(left)
  return true
}

// A worker with its signed file and descendant watch. cancel() ends the turn and stops what the turn started, keeping the worker; stop() ends both.
export function startWorker(ctx, { agent, cwd = ctx.repo, assignment = null, killGraceMs, cancelGraceMs, resume = null, onSession } = {}) {
  let pidFile = null
  let watch = null
  let w = null
  let worker = null
  let baseline = new Set()
  let turnAt = null
  const notStopped = []
  const born = (d) => `${d.pid}@${d.started}` // not args: a shell that execs keeps its PID and start value
  const onSpawn = (pid) => {
    const file = workerFile(ctx, pid)
    try {
      w = { pid, started: startedAt(pid), command: agent, assignment, at: new Date().toISOString(), owner: self(), descendants: [] }
      writeWorker(file, w)
    } catch (e) { stopTree(pid, 'SIGKILL', { pinned: true }); throw e } // the worker's handle is still held
    pidFile = file
    watch = watchDescendants(w, () => writeWorker(file, w), () => worker?.running() ?? true)
  }
  const escaped = (since) => {
    const found = orphans(since, new Set((w?.descendants ?? []).map((d) => d.pid)))
    return found.length ? { maybeEscaped: found } : {}
  }
  // Processes the harness had before the turn (its engine, MCP servers) stay with the worker after a cancel.
  const onTurn = () => { watch?.check(); baseline = new Set((w?.descendants ?? []).map(born)); turnAt = Date.now() }
  const afterCancel = () => {
    watch?.check()
    const stopped = (w?.descendants ?? []).filter((d) => !baseline.has(born(d)) && stopIfSame(d, notStopped))
    // A harness may need what it ran in its own group (Codex's code-mode host); restarting and resuming is the safe default.
    const ownGroup = stopped.filter((d) => d.group === w.pid).map((d) => d.pid)
    const restart = ownGroup.length ? { restart: `the cancel stopped processes in the worker's own group (${ownGroup.join(', ')})` } : {}
    return { stopped: stopped.map((d) => d.pid), ...restart, ...escaped(turnAt), ...(notStopped.length ? { notStopped: notStopped.splice(0) } : {}) }
  }
  worker = openWorker({ command: agent, cwd, killGraceMs, onSpawn, beforeStop: () => watch?.check(), onTurn, afterCancel, resume, onSession })
  return {
    pid: worker.pid,
    reusable: () => worker.reusable(),
    dropped: () => worker.dropped(),
    prompt: (text, opts = {}) => worker.prompt(text, { cancelGraceMs, ...opts }),
    cancel: (opts = {}) => worker.cancel({ graceMs: cancelGraceMs, ...opts }),
    history: (sessionId, opts) => worker.history(sessionId, opts),
    async stop() {
      let ended
      try { ended = await worker.stop() } finally { watch?.stop() }
      const stopped = (w?.descendants ?? []).filter((d) => stopIfSame(d, notStopped)).map((d) => d.pid) // detached children escape the group kill
      const report = { stopped, ...escaped(w ? Date.parse(w.at) : null), notStopped: [...ended.notStopped, ...notStopped.splice(0)] }
      if (pidFile) { unlinkSync(pidFile); pidFile = null }
      return report
    },
  }
}

// --- named workers: one ACP session per ticket and role, or per role for those that span tickets ---
export const PERSISTENT_ROLES = Object.freeze(['ORCHESTRATOR', 'ARCHITECT'])
const STATE_DIRS = ['HOME', 'USERPROFILE', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GOOSE_PATH_ROOT', 'XDG_DATA_HOME'] // where harnesses keep their sessions

const sessionRecords = (records, role) => records.filter((r) => r.kind === 'action' && r.action === 'session' && r.ok === true && r.role === role && typeof r.sessionId === 'string')

// Only the anchored part of each log counts; a log that fails its checks is skipped and reported.
function persistentSessions(ctx, role) {
  const dir = dirname(logPath(ctx.repo, ctx.ticket))
  const found = []
  const skipped = []
  for (const name of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.jsonl')) : []) {
    const ticket = name.slice(0, -'.jsonl'.length)
    try {
      const records = readLog(join(dir, name))
      const unanchored = checkAnchor(records, readAnchor(ctx.repo, ctx.bdArgs ?? [], ticket), join(dir, name))
      found.push(...sessionRecords(records.slice(0, records.length - unanchored), role))
    } catch (e) { skipped.push({ ticket, reason: e.message }) }
  }
  return { found: found.sort((x, y) => x.at.localeCompare(y.at)), skipped }
}

// The session to resume: only one opened with the same harness command, cwd and state folders, else a new one.
export function namedSession(ctx, role, { agent, cwd = ctx.repo, env = process.env }, records = anchoredRecords(load(ctx))) {
  const scope = PERSISTENT_ROLES.includes(role) ? 'role' : 'ticket'
  const binding = { harness: agent, cwd, home: Object.fromEntries(STATE_DIRS.filter((k) => env[k]).map((k) => [k, env[k]])) }
  const { found, skipped } = scope === 'role' ? persistentSessions(ctx, role) : { found: sessionRecords(records, role), skipped: [] }
  for (const sk of skipped) console.error(`afox gate: skipped the log of ${sk.ticket} while looking for the ${role} session: ${sk.reason}`)
  const last = found.at(-1)
  const same = last && JSON.stringify([last.harness, last.cwd, last.home]) === JSON.stringify([binding.harness, binding.cwd, binding.home])
  return { scope, binding, resume: same ? { sessionId: last.sessionId } : null }
}

// A line after the anchored head may be forged, so it never picks a session or a nonce.
const anchoredRecords = ({ records, unanchored }) => records.slice(0, records.length - unanchored)

// In the ticket's hash-chained log, before the first prompt, so a restarted afox can resume the session.
export function logSession(ctx, role, named, info, extra = {}) {
  withLog(ctx, ({ append }) => append(sessionLine(role, named, info, extra)))
}
function sessionLine(role, named, info, extra) {
  const failed = info.resumeFailed ? { resumeFailed: info.resumeFailed, previous: info.previous } : {}
  return { kind: 'action', action: 'session', ok: true, role, scope: named.scope, sessionId: info.sessionId, method: info.method, ...named.binding, ...extra, ...failed }
}

// A cancelled, rejected or interrupted delivery: the next one gets a new nonce.
const deliveredBefore = (records, id) => records.some((r) => (r.kind === 'action' && ['session', 'dispatch'].includes(r.action) && r.assignment === id) || (r.kind === 'event' && r.event.type === 'report' && r.event.delivery === id))

// --- the assignment ledger: a delivery line before each prompt, in the same hash-chained log ---
const isDelivery = (r, id) => r.kind === 'action' && r.action === 'delivery' && (id === undefined || r.assignment === id)
// A line that ends a delivery of assignment id: its answer, a cancel or loss, a later delivery state, or a new nonce or owner.
const ends = (r, id) => (r.kind === 'event' && r.event.type === 'report' && r.event.delivery === id)
  || (r.kind === 'event' && r.ok && ['redeliver', 'reassign'].includes(r.event.type) && r.event.assignmentId === id)
  || (r.kind === 'action' && r.action === 'dispatch' && r.assignment === id)
  || (isDelivery(r, id) && r.state !== 'sending')

// A delivery with no outcome yet: 'sending' (in flight, or its afox died) or 'unknown' (shown, not yet retried).
function openDelivery(records, id) {
  const i = records.findLastIndex((r) => isDelivery(r, id) && ['sending', 'unknown'].includes(r.state))
  return i >= 0 && !records.slice(i + 1).some((r) => ends(r, id)) ? records[i] : null
}

// One row per delivery: what was sent, and what became of it.
export function ledger(records) {
  return records.flatMap((d, i) => {
    if (!isDelivery(d) || d.state !== 'sending') return []
    const later = records.slice(i + 1)
    const end = later.find((r) => ends(r, d.assignment))
    const resolved = later.some((r) => isDelivery(r, d.assignment) && r.state === 'resolved' && r.nonce === d.nonce)
    const state = !end ? 'sending'
      : resolved ? (end.ok ? 'resolved' : 'resolved, rejected')
      : end.kind === 'event' && end.event.type === 'report' ? (end.ok ? 'answered' : 'rejected')
      : end.kind === 'event' ? 'superseded'
      : end.action === 'dispatch' ? (end.cancelled ? 'cancelled' : end.refused ? 'refused' : 'lost')
      : end.state
    const { at, ticket, attempt, role, assignment, nonce, revision, sessionId } = d
    return [{ at, ticket, attempt, role, assignment, nonce, revision, sessionId, state, ...(end?.reason ? { reason: end.reason } : {}) }]
  })
}

// A delivery's turn in a replayed history: how often its prompt arrived, and the agent's text between that prompt and the next user message, if it carries the nonce.
export function replyIn(messages, nonce) {
  const asked = (m) => m.role === 'user' && m.text.includes(nonce)
  const prompts = messages.filter(asked).length
  if (prompts !== 1) return { prompts, reply: null } // twice would be a double delivery: never pick one of them
  const at = messages.findIndex(asked)
  const next = messages.findIndex((m, i) => i > at && m.role === 'user')
  const text = messages.slice(at + 1, next < 0 ? undefined : next).filter((m) => m.role === 'agent').map((m) => m.text).join('')
  return { prompts, reply: text.includes(nonce) ? text : null }
}

const inFlightHere = new Set() // nonces this process is delivering now

// Whether the dispatch that wrote a sending line still runs. A PID without its start value proves nothing (it may be reused), so it counts as gone.
export function ownerLive(owner, nonce) {
  if (owner?.pid === process.pid) return inFlightHere.has(nonce)
  return Boolean(owner?.pid) && owner.started != null && running(owner.pid, owner.started)
}

// The dispatch that sent d died before its outcome was logged: read the agent's saved history, never prompt again.
async function recoverDelivery(ctx, d, s, a, anchored, { agent, killGraceMs, cancelGraceMs, timeoutMs, profile, host }) {
  const elsewhere = { outcome: 'in-flight', assignment: a.id, nonce: d.nonce, reason: 'another dispatch settled this delivery first' }
  // Under the lock, only while d is still the open delivery: a second recovery must not settle it again.
  const settle = (lines) => withLog(ctx, ({ records, append }) => {
    const still = openDelivery(records, a.id)
    if (still?.state !== 'sending' || still.nonce !== d.nonce) return null
    for (const line of lines(records)) append(line)
    return true
  })
  const unknown = (reason) => (settle(() => [{ kind: 'action', action: 'delivery', state: 'unknown', assignment: a.id, nonce: d.nonce, reason }])
    ? { outcome: 'unknown', assignment: a.id, nonce: d.nonce, reason, retry: 'dispatch --retry delivers it again under a new nonce' }
    : elsewhere)
  const line = anchored.findLast((r) => r.kind === 'action' && r.action === 'session' && r.assignment === a.id && r.sessionId === d.sessionId)
  const { binding } = namedSession(ctx, a.role, { agent, cwd: ctx.repo }, anchored)
  if (!line || JSON.stringify([line.harness, line.cwd, line.home]) !== JSON.stringify([binding.harness, binding.cwd, binding.home])) {
    return { ...unknown('the harness command, cwd or state folders differ from the delivery\'s, so its session is not read'), notStopped: [] }
  }
  const worker = startWorker(ctx, { agent, assignment: a.id, killGraceMs, cancelGraceMs })
  let h
  let ended
  try { h = await worker.history(d.sessionId, timeoutMs ? { timeoutMs } : {}) } finally { ended = await worker.stop() }
  const left = { notStopped: ended.notStopped }
  if (h.unavailable) return { ...unknown(h.unavailable), ...left }
  const found = replyIn(h.messages, d.nonce)
  if (!found.prompts) return { ...unknown(`the prompt with ${d.nonce} is not in the agent's history, so it may never have arrived`), ...left }
  if (found.prompts > 1) return { ...unknown(`the prompt with ${d.nonce} is in the agent's history ${found.prompts} times`), ...left }
  if (!found.reply) return { ...unknown(`the prompt reached the agent; no reply with ${d.nonce} follows it before the next prompt`), ...left }
  let report = { ...parseReply(found.reply, s), delivery: a.id }
  if (['develop', 'dispose'].includes(a.stage)) report = normalise(ctx.repo, report)
  const refusal = writeRefusal(profile, a.role, d.writeBase, producedBy(a, report), ctx.repo, host)
  if (refusal) {
    if (!settle(() => [refusalLine(a, refusal, { recovered: true })])) return { ...elsewhere, ...left }
    return { outcome: 'blocked', recovered: true, assignment: a.id, nonce: d.nonce, reason: refusal.reason, files: refusal.files, ...left }
  }
  let res
  const done = settle((records) => {
    res = apply(stateOf(records), report)
    return [
      { kind: 'event', event: report, ok: res.ok, ...(res.reason ? { reason: res.reason } : {}) },
      { kind: 'action', action: 'delivery', state: 'resolved', assignment: a.id, nonce: d.nonce, ok: res.ok, prompts: found.prompts },
    ]
  })
  if (!done) return { ...elsewhere, ...left }
  return { outcome: res.ok ? 'applied' : 'rejected', recovered: true, prompts: found.prompts, assignment: a.id, nonce: d.nonce, reason: res.reason, phase: res.state.phase, ...left }
}

// A reply whose worker wrote outside its role's writes: is not applied; null when it may be applied.
function writeRefusal(profile, role, base, revision, repo, host) {
  const writes = profile && rolePolicy(profile, role)?.writes
  if (!writes) return null
  const cannot = (why) => ({ reason: `${why}, so ${role}'s write boundary cannot be checked and its reply is not applied`, files: [], dirty: [] })
  if (!base) return cannot('no write base was recorded for this delivery')
  const v = writeCheck(base, writes, revision, repo, host)
  if (v.error) return cannot(v.error)
  if (!v.files.length) return null
  return { reason: `the worker left changes outside ${role}'s write boundary (${writes.join(', ')}): ${v.files.join(', ')}; its reply is not applied, and the next dispatch waits until they are committed or removed`, files: v.files, dirty: v.dirty }
}
// Only DEVELOPER's stages hand off a revision they made; a reviewing stage names one it was given.
const producedBy = (a, report) => (['develop', 'dispose'].includes(a.stage) ? report.revision : null)
const refusalLine = (a, r, extra = {}) => ({ kind: 'action', action: 'dispatch', ok: false, refused: 'write boundary', assignment: a.id, files: r.files, dirty: r.dirty, reason: r.reason, ...extra })

const tick = (ms) => new Promise((res) => setTimeout(res, ms))

// The lock wait and the reap are synchronous, so a SIGINT handler runs only at a yield: wait here, where it can.
async function abortedBeforeTurn(ctx, signal, until) {
  const file = logPath(ctx.repo, ctx.ticket)
  for (let i = 0, live = true; Date.now() < until && live && !signal?.aborted; i++) {
    if (i % 20 === 0) live = lockedByLiveProcess(file)
    else live = existsSync(`${file}.lock`)
    if (live) await tick(50)
  }
  await new Promise((res) => setImmediate(res)) // after the poll phase, where a pending signal is handled
  return Boolean(signal?.aborted)
}

// Only a lost worker, or one whose replies were rejected rejectLimit times or whose turns were cancelled cancelLimit times, gets a successor (and counts toward the retry limit).
export async function dispatch({ repo, ticket, bdArgs = [], agent, timeoutMs, killGraceMs, cancelGraceMs, signal, retry = false, profile = null, facts = {}, onWarn }) {
  const ctx = { repo, ticket, bdArgs }
  const { stopped: leftovers, refused, notStopped } = reap(ctx)
  const reaped = { leftovers, ...(refused.length ? { refusedWorkerFiles: refused } : {}) }
  const notStoppedOut = () => (notStopped.length ? { notStopped } : {})
  const pre = { ...ctx, lockUntil: Date.now() + 30_000 } // one deadline for the wait below and the lock of the assignment line
  if (await abortedBeforeTurn(ctx, signal, pre.lockUntil)) return { outcome: 'cancelled', beforeTurn: true, ...reaped, ...notStoppedOut() }
  // Under the lock, so another dispatch's line and its anchor are never read half done; it also re-opens a gate an interrupted close resolved.
  const loaded = withLog(pre, ({ records, unanchored }) => ({ records: [...records], state: stateOf(records), unanchored }), { allowUnanchored: true })
  const { records, state } = loaded
  const anchored = anchoredRecords(loaded)
  const need = needs(state)
  if (!need) return { outcome: 'closed', decision: state.decision, ...reaped, ...notStoppedOut() }
  if (need.blocked) return { outcome: 'blocked', reason: need.blocked, ...reaped, ...notStoppedOut() }
  const waiting = need.waitingOn[0]
  const open = waiting && openDelivery(anchored, waiting)
  const blockedBy = open ? refusedFiles(ctx) : [] // a worker afox could not stop may still be in its turn
  if (open && (blockedBy.length || notStopped.length) && (open.state === 'sending' || retry)) {
    const files = blockedBy.length ? { refusedWorkerFiles: blockedBy, clear: 'check that no worker of this ticket still runs, then remove these files' } : {}
    return { outcome: 'in-flight', assignment: waiting, nonce: open.nonce, reason: 'a worker of an earlier dispatch could not be stopped or checked (notStopped, or a .refused worker file)', ...reaped, ...files, ...notStoppedOut() }
  }
  const host = { ...HOST_FACTS, ...facts }
  if (open?.state === 'sending') {
    const owner = open.owner ?? {}
    if (ownerLive(owner, open.nonce)) return { outcome: 'in-flight', assignment: waiting, nonce: open.nonce, owner, ...reaped, ...notStoppedOut() }
    const { notStopped: more, ...shown } = await recoverDelivery(ctx, open, state, state.assignments[waiting], anchored, { agent, killGraceMs, cancelGraceMs, timeoutMs, profile, host })
    notStopped.push(...more)
    return { ...shown, ...reaped, ...notStoppedOut() }
  }
  if (open?.state === 'unknown' && !retry) return { outcome: 'unknown', assignment: waiting, nonce: open.nonce, reason: open.reason, retry: 'dispatch --retry delivers it again under a new nonce', ...reaped, ...notStoppedOut() }
  // Before any assignment or worker: a brief of the same length stands in for the real one in the size estimate.
  const draft = brief(state, { id: 'ASG-00000000', nonce: 'NONCE-00000000', role: need.role, stage: need.stage, revision: need.revision })
  const lastRefusal = anchored.findLast((r) => r.kind === 'action' && r.action === 'dispatch' && r.refused === 'write boundary')
  const known = await gather({ profile, role: need.role, command: agent, cwd: repo, branch: startOf(records)?.branch, refused: lastRefusal?.dirty }, host)
  const before = preflight({ profile, role: need.role, command: agent, brief: draft, facts: known })
  if (!before.ok) {
    withLog(ctx, ({ append }) => append({ kind: 'action', action: 'guard', ok: false, at: 'preflight', role: need.role, stage: need.stage, blocked: before.block, warnings: before.warn }))
    return { outcome: 'blocked', reason: before.block.join('; '), guard: { blocked: before.block, warnings: before.warn }, ...reaped, ...notStoppedOut() }
  }
  for (const w of before.warn) onWarn?.(w)
  const spent = waiting && (lostBefore(records, waiting) || rejections(records, waiting) >= (state.policy.rejectLimit ?? Infinity) || cancels(records, waiting) >= (state.policy.cancelLimit ?? POLICY.cancelLimit))
  let s = state
  let a
  // Another dispatch may have sent the assignment, or found it unknown, since our read: then no new nonce or owner.
  const notOpen = (recs) => { const o = waiting && openDelivery(recs, waiting); return o && (o.state === 'sending' || !retry) ? o : null }
  const busyOut = (o) => ({ outcome: o.state === 'unknown' ? 'unknown' : 'in-flight', assignment: waiting, nonce: o.nonce, reason: o.state === 'unknown' ? o.reason : 'another dispatch is delivering this assignment', ...reaped, ...notStoppedOut() })
  if (waiting && !spent) {
    a = state.assignments[waiting]
    if (deliveredBefore(anchored, waiting)) {
      const r = record(pre, { type: 'redeliver', assignmentId: waiting, nonce: token('NONCE') }, notOpen)
      if (r.stopped) return busyOut(r.stopped)
      if (!r.ok) return { outcome: 'rejected', reason: r.reason, ...reaped, ...notStoppedOut() }
      s = r.state
      a = r.assignment
    }
  } else {
    const assignmentId = token('ASG')
    const nonce = token('NONCE')
    const r = waiting
      ? record(pre, { type: 'reassign', assignmentId: waiting, newAssignmentId: assignmentId, nonce }, notOpen)
      : record(pre, { type: 'assign', role: need.role, requestId: `${need.stage}:c${need.cycle}:${need.revision ?? 'none'}:e${state.events.length}`, assignmentId, nonce })
    if (r.stopped) return busyOut(r.stopped)
    if (!r.ok) return { outcome: 'rejected', reason: r.reason, ...reaped, ...notStoppedOut() }
    if (r.blocked) return { outcome: 'blocked', reason: r.state.blocked.reason, ...reaped, ...notStoppedOut() }
    s = r.state
    a = r.assignment
  }
  // A new owner after a loss also gets a new session: the old one may be what failed (it repeated a rejected reply).
  const named = namedSession(ctx, a.role, { agent, cwd: repo }, anchored)
  if (a.supersedes && !anchored.some((r) => r.kind === 'action' && r.action === 'session' && r.assignment === a.id)) named.resume = null
  await new Promise((res) => setImmediate(res))
  const notStarted = { outcome: 'cancelled', beforeTurn: true, assignment: a.id } // no prompt was sent, so no cancel to count
  if (signal?.aborted) return { ...notStarted, ...reaped, ...notStoppedOut() }
  let opened = null
  let over = false
  let busy = null
  let guardStop = null
  let checked = null
  const text = brief(s, a)
  const policy = profile && rolePolicy(profile, a.role)
  const onSession = async (info) => {
    if (over) return // a session/new answer after the dispatch gave up: the prompt is never sent
    const ollamaNow = policy?.backend === 'ollama' ? await host.ollama() : null
    if (over) return
    checked = sessionCheck({ profile, role: a.role, reported: info.reported, command: agent, brief: text, ollama: ollamaNow })
    const warnings = [...before.warn, ...checked.warn]
    // Under the lock, before session/prompt: another dispatch may have sent this assignment, or given it a new nonce, since our load.
    withLog(ctx, ({ records, append }) => {
      const other = openDelivery(records, a.id)
      const now = stateOf(records).assignments[a.id]
      if (other || now?.status !== 'open' || now.nonce !== a.nonce) {
        busy = { outcome: 'in-flight', assignment: a.id, nonce: other?.nonce ?? now?.nonce ?? a.nonce, reason: other ? 'another dispatch is delivering this assignment' : 'another dispatch gave this assignment a new nonce or owner' }
        throw new Error(busy.reason)
      }
      append({ kind: 'action', action: 'guard', ok: checked.ok, at: 'session', ...(profile ? {} : { unchecked: true }), role: a.role, assignment: a.id, sessionId: info.sessionId, reported: checked.reported, ...(checked.ok ? {} : { blocked: checked.block }), warnings })
      if (!checked.ok) {
        guardStop = { outcome: 'blocked', assignment: a.id, reason: checked.block.join('; '), guard: { blocked: checked.block, warnings, reported: checked.reported } }
        throw new Error(guardStop.reason)
      }
      append(sessionLine(a.role, named, info, { assignment: a.id, pid: worker.pid }))
      append({ kind: 'action', action: 'delivery', state: 'sending', ticket: s.ticket, attempt: s.attempt, role: a.role, assignment: a.id, nonce: a.nonce, revision: a.revision ?? null, sessionId: info.sessionId, owner: self(), ...(known.base ? { writeBase: known.base } : {}) })
    })
    opened = info
    inFlightHere.add(a.nonce)
    for (const w of checked.warn) onWarn?.(w)
  }
  // One process per assignment; the next one resumes the role's session in a new process, so a cancelled or retired process is never reused.
  const worker = startWorker(ctx, { agent, assignment: a.id, killGraceMs, cancelGraceMs, resume: named.resume, onSession })
  let reply
  let ended
  try {
    reply = await worker.prompt(text, { timeoutMs, signal })
  } catch (e) {
    if (!busy && !guardStop) throw e
  } finally {
    over = true
    ended = await worker.stop()
    if (opened) inFlightHere.delete(a.nonce) // what follows is synchronous up to its outcome line; a busy dispatch never added it
  }
  const session = opened ? { session: { id: opened.sessionId, method: opened.method, ...(opened.resumeFailed ? { resumeFailed: opened.resumeFailed } : {}), ...(worker.dropped() ? { droppedChunks: worker.dropped() } : {}) } } : {}
  notStopped.push(...ended.notStopped)
  if (busy) return { ...busy, ...reaped, ...notStoppedOut() }
  if (guardStop) return { ...guardStop, ...reaped, ...notStoppedOut() }
  const guard = before.warn.length || checked?.warn.length || profile ? { guard: { warnings: [...before.warn, ...(checked?.warn ?? [])], ...(checked ? { reported: checked.reported } : {}) } } : {}
  const escaped = ended.maybeEscaped ? { maybeEscaped: ended.maybeEscaped } : {}
  const { notStopped: cancelLeft = [], ...cancelled } = reply.cancel ?? {}
  notStopped.push(...cancelLeft)
  const cancel = reply.cancel ? { cancel: cancelled } : {}
  if (reply.cancelled && reply.beforeTurn) {
    if (opened) withLog(ctx, ({ append }) => append({ kind: 'action', action: 'delivery', state: 'not-sent', assignment: a.id, nonce: a.nonce }))
    return { ...notStarted, ...session, ...escaped, ...reaped, ...notStoppedOut() }
  }
  if (reply.cancelled) {
    withLog(ctx, ({ append }) => append({ kind: 'action', action: 'dispatch', ok: false, cancelled: true, assignment: a.id, stopReason: reply.cancel?.stopReason ?? null }))
    return { outcome: 'cancelled', assignment: a.id, nonce: a.nonce, ...session, ...cancel, ...escaped, ...reaped, ...notStoppedOut() }
  }
  if (reply.lost) {
    withLog(ctx, ({ append }) => append({ kind: 'action', action: 'dispatch', ok: false, lost: true, assignment: a.id, reason: reply.lost }))
    return { outcome: 'lost', assignment: a.id, nonce: a.nonce, reason: reply.lost, ...session, ...cancel, ...escaped, ...reaped, ...notStoppedOut() }
  }
  let report = { ...parseReply(reply.text, s), delivery: a.id }
  if (['develop', 'dispose'].includes(a.stage)) report = normalise(repo, report)
  // A harness without a sandbox may write where its prompt said not to: such a reply is not applied.
  const refusal = writeRefusal(profile, a.role, known.base, producedBy(a, report), repo, host)
  if (refusal) {
    withLog(ctx, ({ append }) => append(refusalLine(a, refusal)))
    return { outcome: 'blocked', assignment: a.id, nonce: a.nonce, reason: refusal.reason, files: refusal.files, ...session, ...guard, ...escaped, ...reaped, ...notStoppedOut() }
  }
  const res = record(ctx, report)
  return { outcome: res.ok ? 'applied' : 'rejected', assignment: a.id, nonce: a.nonce, reason: res.reason, phase: res.state.phase, ...session, ...guard, ...escaped, ...reaped, ...notStoppedOut() }
}

function closeReason(s) {
  const d = s.decision
  let text = `afox gate: ${d.outcome} at ${d.revision} by ${d.by}, attempt ${s.attempt}, cycle ${d.cycle}`
  if (d.by === 'ARCHITECT') text += `; ARCHITECT decided ${s.evidence.decision.outcome}: ${s.evidence.decision.reason}`
  return text
}

// Intent is logged before Beads is touched, and a failed close re-opens the afox gate, so the ticket stays blocked.
export function close(ctx) {
  const { repo, ticket, bdArgs = [] } = ctx
  return withLog(ctx, ({ records, append, reopenedGate }) => {
    const s = stateOf(records)
    const st = startOf(records)
    const tip = tipOf(repo, st.branch)
    const outcome = (ok, extra = {}) => append({ kind: 'action', action: 'close', ok, attempt: s.attempt, revision: tip, ...extra })
    if (closedInBeads(records)) return { ok: true, reason: 'already closed through the gate' }
    let check
    if (!canClose(s)) check = { ok: false, reason: `the gate has not reached a decision (phase ${s.phase})` }
    else if (s.decision.outcome !== 'done') check = { ok: true }
    else check = mergeCheck(s, tip)
    const interrupted = lastClose(records)?.intent === true
    const before = beadsView(repo, bdArgs, ticket, st.beadsGate)
    if (!check.ok) {
      if (reopenedGate) check = { ...check, reason: `${check.reason}; the afox gate ${reopenedGate}, resolved by an interrupted close, was re-opened` }
      outcome(false, { reason: check.reason })
      return check
    }

    if (before.ticket === 'closed' && !interrupted) {
      const reason = 'the ticket was closed outside the gate'
      outcome(false, { reason })
      return { ok: false, reason }
    }
    const reason = closeReason(s)
    append({ kind: 'action', action: 'close', intent: true, attempt: s.attempt, revision: tip })
    let resolvedHere = false
    try {
      if (before.ticket !== 'closed') {
        if (!['closed', 'missing'].includes(before.gate)) { bd(repo, bdArgs, ['gate', 'resolve', st.beadsGate, '--reason', reason]); resolvedHere = true }
        bd(repo, bdArgs, ['close', ticket, '--reason', reason])
      }
    } catch (e) {
      if (resolvedHere) { try { bd(repo, bdArgs, ['reopen', st.beadsGate]) } catch {} }
      outcome(false, { reason: e.message })
      return { ok: false, reason: e.message }
    }
    outcome(true)
    return { ok: true, reason }
  })
}

// Merge the ticket branch's tip into the branch checked out at repo, only if the decision covers that tip.
export function merge({ repo, ticket, into, bdArgs = [] }) {
  return withLog({ repo, ticket, bdArgs }, ({ records, append }) => {
    const s = stateOf(records)
    const { branch } = startOf(records)
    const tip = tipOf(repo, branch)
    const head = run('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], repo).out || null
    let check
    if (!into) check = { ok: false, reason: 'merge needs --into <branch>' }
    else if (into === branch) check = { ok: false, reason: `cannot merge ${branch} into itself` }
    else if (head !== into) check = { ok: false, reason: `the checkout at ${repo} is on ${head ?? 'a detached HEAD'}, not ${into}` }
    else check = mergeCheck(s, tip)
    if (check.ok) {
      const before = git(repo, ['rev-parse', 'HEAD'])
      const r = run('git', ['merge', '--no-ff', '--no-edit', '--message', `Merge ${branch} for ${ticket} (afox gate: done at ${tip})`, tip], repo)
      if (!r.ok) {
        run('git', ['merge', '--abort'], repo)
        check = { ok: false, reason: `git merge failed: ${r.err || r.out}` }
      } else {
        const after = git(repo, ['rev-parse', 'HEAD'])
        check = after === before ? { ok: true, upToDate: true } : { ok: true, mergeCommit: after }
      }
    }
    const { ok, ...detail } = check
    append({ kind: 'action', action: 'merge', ok, into: into ?? null, attempt: s.attempt, revision: tip, ...detail })
    return check
  })
}

// Cross-checks Beads: a ticket or gate closed, resolved or unlinked outside the gate is reported.
export function status(ctx) {
  const { records, state: s, unanchored } = load(ctx)
  const st = startOf(records)
  const beads = beadsView(ctx.repo, ctx.bdArgs ?? [], s.ticket, st.beadsGate)
  let violation = null
  if (!closedInBeads(records) && lastClose(records)?.intent !== true) {
    if (beads.ticket === 'closed') violation = 'closed outside the gate'
    else if (beads.gate !== 'open') violation = `the afox gate ${st.beadsGate} is ${beads.gate}, outside the gate`
  } else if (!closedInBeads(records) && beads.ticket !== 'closed' && beads.gate === 'closed' && !lockedByLiveProcess(logPath(ctx.repo, ctx.ticket))) {
    violation = `the afox gate ${st.beadsGate} was resolved by an interrupted close, so a plain bd close succeeds; the next gate command re-opens it`
  }
  return {
    ticket: s.ticket, branch: st.branch, attempt: s.attempt, phase: s.phase, cycle: s.cycle, candidate: s.candidate,
    needs: needs(s), decision: s.decision, rejected: s.rejected.length, unanchored, ...(unanchored ? { unanchoredLine: records.at(-1) } : {}),
    closedInBeads: closedInBeads(records), beads: { ticket: beads.ticket, gate: beads.gate, gateId: st.beadsGate }, violation,
  }
}

// After a crash between a write and its anchor. A same-user worker with the key can forge that line, so the operator confirms the exact line (its hash).
export function anchor(ctx, { hash, confirmedBy } = {}) {
  if (!hash || !confirmedBy) throw new Error('anchor needs the hash of the checked line and who confirmed it')
  return withLog(ctx, ({ records, append }) => {
    const last = records.at(-1)
    if (!last) throw new Error('the gate log is empty')
    if (last.hash !== hash) throw new Error(`the last line of the gate log is no longer the one confirmed (line ${last.seq + 1}); check it again`)
    bd(ctx.repo, ctx.bdArgs ?? [], ['kv', 'set', anchorKey(ctx.ticket), `${last.seq} ${last.hash}`])
    append({ kind: 'action', action: 'anchor', ok: true, anchored: last.seq, confirmedBy })
    return { ok: true, seq: last.seq, hash: last.hash, confirmedBy }
  }, { allowUnanchored: true })
}

// The CLI's anchor: show the line, then ask on a TTY; without one, only --yes confirms.
export async function confirmAnchor(ctx, { yes = false, tty = Boolean(process.stdin.isTTY), ask = askTty } = {}) {
  const { records, unanchored } = load(ctx)
  if (!unanchored) return { ok: true, seq: records.at(-1)?.seq ?? null, unanchored: 0, reason: 'nothing to anchor' }
  const line = records.at(-1)
  const user = userInfo().username
  let confirmedBy
  if (yes) confirmedBy = `${user} (--yes)`
  else if (!tty) throw new Error('anchor asks the operator to confirm the line on a terminal; without one, check the line with status and pass --yes')
  else if (/^y(es)?$/i.test((await ask(`Line ${line.seq + 1} is not anchored in Beads:\n${JSON.stringify(line, null, 1)}\nA crash leaves such a line, and so can a forger with the gate key. Anchor it? [y/N] `)).trim())) confirmedBy = `${user} (terminal)`
  else return { ok: false, reason: 'the operator did not confirm the line' }
  return anchor(ctx, { hash: line.hash, confirmedBy })
}

async function askTty(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try { return await rl.question(question) } finally { rl.close() }
}

// --- CLI ------------------------------------------------------------------------
const USAGE = `usage: node src/gate/service.mjs <command> --repo <dir> --ticket <id> [options]
  start    --branch <ticket branch> --criterion <text> (repeat)
                                                create the Beads gate and the log
  dispatch --agent '<JSON array: command, args>' [--timeout-ms <n>] [--retry] [--profile <roles.yml>]
                                                assign the next stage to one ACP worker; SIGINT or SIGTERM cancels the turn;
                                                --profile turns on the dispatch guard's policy checks (model, backend, mode,
                                                write boundary, Ollama context, free memory); its warnings go to stderr;
                                                --retry delivers an assignment whose last delivery is unknown again;
                                                a <ticket>.worker-*.refused file next to the log blocks recovery and --retry:
                                                check that its worker no longer runs, then remove the file
  edit     --revision <commit>                  the checkout moved off the candidate (one-checkout mode)
  unblock                                       resume a blocked ticket
  reopen                                        start the next attempt after the branch moved past a done decision
  close                                         close the Beads ticket if the gate allows it
  merge    --into <branch>                      merge the ticket branch's tip into the checked-out branch
  status                                        the gate's state, cross-checked with Beads
  ledger                                        one row per delivery: assignment, nonce, revision, session, state
  anchor   [--yes]                              show a line written just before a crash and anchor it once the operator
                                                confirms it on the terminal; --yes confirms without one
  Every command takes --bd-arg <arg> (repeat), passed to every bd call.`

const OPTIONS = { start: ['branch', 'criterion'], dispatch: ['agent', 'timeout-ms', 'profile'], edit: ['revision'], unblock: [], reopen: [], close: [], merge: ['into'], status: [], ledger: [], anchor: [] }
const FLAGS = { anchor: ['yes'], dispatch: ['retry'] }

function parseArgs(argv) {
  const [command, ...rest] = argv
  if (!OPTIONS[command]) throw new Error(USAGE)
  const allowed = ['repo', 'ticket', 'bd-arg', ...OPTIONS[command]]
  const flags = FLAGS[command] ?? []
  const o = { command, criterion: [], 'bd-arg': [] }
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i]?.startsWith('--') ? rest[i].slice(2) : null
    if (k && flags.includes(k)) { o[k] = true; i -= 1; continue }
    if (!k || i + 1 >= rest.length) throw new Error(`expected --option value at ${rest[i]}`)
    if (!allowed.includes(k)) throw new Error(`${command} takes no --${k}\n${USAGE}`)
    if (Array.isArray(o[k])) o[k].push(rest[i + 1])
    else o[k] = rest[i + 1]
  }
  return o
}

async function main(argv) {
  const o = parseArgs(argv)
  const ctx = { repo: resolve(o.repo || '.'), ticket: o.ticket, bdArgs: o['bd-arg'] }
  switch (o.command) {
    case 'start': return start({ ...ctx, branch: o.branch, criteria: o.criterion })
    case 'dispatch': {
      // SIGINT or SIGTERM cancels the turn; a repeat is ignored, so a second Ctrl-C cannot cut the cancel and stop short.
      const cancel = new AbortController()
      for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => cancel.abort())
      const profile = o.profile ? loadFleet(resolve(o.profile)) : null
      const onWarn = (w) => console.error(`afox guard: ${w}`)
      return dispatch({ ...ctx, agent: JSON.parse(o.agent), timeoutMs: o['timeout-ms'] ? Number(o['timeout-ms']) : undefined, signal: cancel.signal, retry: o.retry === true, profile, onWarn })
    }
    case 'edit': return record(ctx, { type: 'edit', revision: revisionOf(ctx.repo, o.revision) })
    case 'unblock': return record(ctx, { type: 'unblock' })
    case 'reopen': return reopen(ctx)
    case 'close': return close(ctx)
    case 'merge': return merge({ ...ctx, into: o.into })
    case 'status': return status(ctx)
    case 'ledger': { const { records, unanchored } = load(ctx); return { deliveries: ledger(records), unanchored } }
    case 'anchor': return confirmAnchor(ctx, { yes: o.yes === true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (r) => {
      const { state, ...shown } = r ?? {}
      console.log(JSON.stringify(shown, null, 1))
      process.exitCode = shown.ok === false || shown.violation || ['lost', 'rejected', 'blocked', 'cancelled', 'unknown', 'in-flight'].includes(shown.outcome) ? 1 : 0
    },
    (e) => { console.error(e.message); process.exitCode = 2 },
  )
}
