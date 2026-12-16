// afox's gate service: the gate's append-only log, ACP dispatch, and the close and merge checks (PLAN.md M2).

import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { askOnce } from './acp.mjs'
import { POLICY, apply, canClose, createTicket, mergeCheck, needs, replay } from './gate.mjs'

// --- processes ------------------------------------------------------------------
function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' })
  if (r.error) return { ok: false, out: '', err: r.error.message }
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() }
}

function git(repo, args) {
  const r = run('git', args, repo)
  if (!r.ok) throw new Error(`git ${args.join(' ')}: ${r.err}`)
  return r.out
}

function bd(repo, bdArgs, args) {
  const r = run('bd', [...bdArgs, ...args], repo)
  if (!r.ok) throw new Error(`bd ${args.join(' ')}: ${r.err || r.out}`)
  return r.out
}

export const revisionOf = (repo, ref) => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])

// --- the log --------------------------------------------------------------------
export function logPath(repo, ticket) {
  if (!/^[A-Za-z0-9._-]+$/.test(ticket || '')) throw new Error(`unexpected ticket id ${ticket}`)
  return join(resolve(repo, git(repo, ['rev-parse', '--git-common-dir'])), 'afox-gate', `${ticket}.jsonl`)
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex')

// Returns the records and the raw last line; refuses a log whose chain is broken.
export function readLog(file) {
  if (!existsSync(file)) throw new Error(`no gate log at ${file}; run start first`)
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l !== '')
  let prev = null
  const records = lines.map((line, i) => {
    let r
    try { r = JSON.parse(line) } catch { r = null }
    if (r?.seq !== i || r.prev !== prev) throw new Error(`the gate log ${file} is broken at line ${i + 1}`)
    prev = sha256(line)
    return r
  })
  return { records, last: lines.at(-1) ?? null }
}

// The state of the current attempt: the last start record, then its events replayed.
export function stateOf(records) {
  const at = records.findLastIndex((r) => r.kind === 'start')
  if (at < 0) throw new Error('the gate log has no start record')
  const { ticket, attempt, criteria, policy } = records[at]
  const events = records.slice(at + 1).filter((r) => r.kind === 'event').map((r) => r.event)
  return replay(createTicket({ ticket, attempt, criteria, policy }), events)
}

function lock(file) {
  const path = `${file}.lock`
  for (let i = 0; i < 100; i++) {
    try {
      closeSync(openSync(path, 'wx'))
      return () => unlinkSync(path)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
  }
  throw new Error(`the gate log is locked; if no afox process is running, remove ${path}`)
}

// Under the lock, fn sees the records and returns { record?, result }; the record is appended.
function update(file, fn) {
  mkdirSync(dirname(file), { recursive: true })
  const unlock = lock(file)
  try {
    const { records, last } = existsSync(file) ? readLog(file) : { records: [], last: null }
    const { record, result } = fn(records)
    if (record) {
      const line = JSON.stringify({ seq: records.length, prev: last === null ? null : sha256(last), at: new Date().toISOString(), ...record })
      appendFileSync(file, line + '\n')
    }
    return result
  } finally {
    unlock()
  }
}

const startOf = (records) => records.findLast((r) => r.kind === 'start')
const closedInBeads = (records) => records.some((r) => r.kind === 'action' && r.action === 'close' && r.ok)

export function load(repo, ticket) {
  const { records } = readLog(logPath(repo, ticket))
  return { records, state: stateOf(records) }
}

// Apply one gate event and log it, rejected or not, so replay rebuilds the rejections too.
export function record(repo, ticket, event) {
  return update(logPath(repo, ticket), (records) => {
    const r = apply(stateOf(records), event)
    return { record: { kind: 'event', event, ok: r.ok, ...(r.reason ? { reason: r.reason } : {}) }, result: r }
  })
}

const note = (repo, ticket, action) => update(logPath(repo, ticket), () => ({ record: { kind: 'action', ...action } }))

// --- commands -------------------------------------------------------------------
export function start({ repo, ticket, criteria, bdArgs = [] }) {
  const file = logPath(repo, ticket)
  if (existsSync(file)) throw new Error(`the gate for ${ticket} has already started`)
  createTicket({ ticket, criteria }) // validates before anything is created
  const gate = JSON.parse(bd(repo, bdArgs, ['--json', 'gate', 'create', '--blocks', ticket, '--title', `afox gate: ${ticket}`, '--reason', 'closes only through the afox gate']))
  return update(file, (records) => {
    if (records.length) throw new Error(`the gate for ${ticket} has already started`)
    return { record: { kind: 'start', ticket, attempt: 1, criteria, policy: POLICY, beadsGate: gate.id }, result: { file, beadsGate: gate.id } }
  })
}

// After a decision that cannot close (the branch moved on), the next attempt qualifies the tip.
export function reopen({ repo, ticket }) {
  return update(logPath(repo, ticket), (records) => {
    const s = stateOf(records)
    if (!canClose(s)) throw new Error(`attempt ${s.attempt} has not reached a decision (phase ${s.phase})`)
    if (closedInBeads(records)) throw new Error(`${ticket} was already closed through the gate`)
    const { beadsGate } = startOf(records)
    const attempt = s.attempt + 1
    return { record: { kind: 'start', ticket, attempt, criteria: s.criteria, policy: s.policy, beadsGate }, result: { attempt } }
  })
}

const token = (prefix) => `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`

const BODY = {
  develop: '{"revision": "<the commit you hand off>", "kind": "handoff", "howToRun": "...", "changes": "...", "criteria": ["<criteria addressed>"]}',
  test: '{"kind": "verdict", "results": [{"criterion": "...", "environment": "...", "command": "...", "verdict": "pass | fail | blocked", "untested": [], "reason": "<if blocked>"}]}',
  review: '{"kind": "findings", "findings": [{"id": "...", "severity": "Critical | Important | Minor | Nitpick", "location": "...", "consequence": "...", "closure": "..."}]}',
  dispose: '{"revision": "<the new commit if anything was fixed, else the reviewed one>", "kind": "disposition", "items": [{"findingId": "...", "action": "fixed | follow-up | rejected", "ticket": "<if follow-up>", "reason": "<if rejected>"}]}',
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
    `Reply with this first line exactly: ${a.nonce} ${a.id}`,
    `Then one JSON object: ${BODY[a.stage]}`,
  ].join('\n')
}

// Match by nonce and assignment ID only; the gate rejects and records anything that does not fit.
export function parseReply(text, s) {
  const lines = String(text).split('\n')
  const i = lines.findIndex((l) => /NONCE-[A-Z0-9]+/.test(l))
  const head = i >= 0 ? lines[i] : ''
  let body
  try { body = JSON.parse(lines.slice(i + 1).join('\n')) } catch { body = null }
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

// Assign the next stage to one worker (or reassign a lost one), deliver it, and record the reply.
export async function dispatch({ repo, ticket, agent, timeoutMs }) {
  const { state } = load(repo, ticket)
  const need = needs(state)
  if (!need) return { outcome: 'closed', decision: state.decision }
  if (need.blocked) return { outcome: 'blocked', reason: need.blocked }
  const assignmentId = token('ASG')
  const nonce = token('NONCE')
  const r = need.waitingOn.length
    ? record(repo, ticket, { type: 'reassign', assignmentId: need.waitingOn[0], newAssignmentId: assignmentId, nonce })
    : record(repo, ticket, { type: 'assign', role: need.role, requestId: `${need.stage}:c${need.cycle}:${need.revision ?? 'none'}:e${state.events.length}`, assignmentId, nonce })
  if (!r.ok) return { outcome: 'rejected', reason: r.reason }
  if (r.blocked) return { outcome: 'blocked', reason: r.state.blocked.reason }
  const a = r.assignment
  const reply = await askOnce({ command: agent, cwd: repo, prompt: brief(r.state, a), timeoutMs })
  if (reply.lost) {
    note(repo, ticket, { action: 'dispatch', ok: false, assignment: a.id, reason: reply.lost })
    return { outcome: 'lost', assignment: a.id, reason: reply.lost }
  }
  const res = record(repo, ticket, parseReply(reply.text, r.state))
  return { outcome: res.ok ? 'applied' : 'rejected', assignment: a.id, reason: res.reason, phase: res.state.phase }
}

function closeReason(s) {
  const d = s.decision
  let text = `afox gate: ${d.outcome} at ${d.revision} by ${d.by}, attempt ${s.attempt}, cycle ${d.cycle}`
  if (d.by === 'ARCHITECT') text += `; ARCHITECT decided ${s.evidence.decision.outcome}: ${s.evidence.decision.reason}`
  return text
}

// The only path that closes a gated ticket: Beads refuses `bd close` while the gate bead is open.
export function close({ repo, ticket, branch, bdArgs = [] }) {
  return update(logPath(repo, ticket), (records) => {
    const s = stateOf(records)
    const tip = branch ? revisionOf(repo, branch) : null
    let check
    if (!canClose(s)) check = { ok: false, reason: `the gate has not reached a decision (phase ${s.phase})` }
    else if (s.decision.outcome !== 'done') check = { ok: true }
    else check = tip ? mergeCheck(s, tip) : { ok: false, reason: 'a done decision is checked against the branch tip; name the branch' }
    if (check.ok) {
      const reason = closeReason(s)
      try { bd(repo, bdArgs, ['gate', 'resolve', startOf(records).beadsGate, '--reason', reason]) } catch {} // already resolved by an earlier, interrupted close
      try { bd(repo, bdArgs, ['close', ticket, '--reason', reason]) } catch (e) { check = { ok: false, reason: e.message } }
    }
    const entry = { kind: 'action', action: 'close', ok: check.ok, ...(check.ok ? {} : { reason: check.reason }), attempt: s.attempt, revision: tip }
    return { record: entry, result: check }
  })
}

// Merge the branch tip into the checkout at repo only if the gate's decision covers that commit.
export function merge({ repo, ticket, branch }) {
  return update(logPath(repo, ticket), (records) => {
    const s = stateOf(records)
    const tip = revisionOf(repo, branch)
    let check = mergeCheck(s, tip)
    if (check.ok) {
      const r = run('git', ['merge', '--no-ff', '--no-edit', '--message', `Merge ${branch} for ${ticket} (afox gate: done at ${tip})`, tip], repo)
      if (!r.ok) {
        run('git', ['merge', '--abort'], repo)
        check = { ok: false, reason: `git merge failed: ${r.err || r.out}` }
      }
    }
    const entry = { kind: 'action', action: 'merge', ok: check.ok, ...(check.ok ? {} : { reason: check.reason }), attempt: s.attempt, revision: tip }
    return { record: entry, result: check }
  })
}

export function status({ repo, ticket }) {
  const { records, state: s } = load(repo, ticket)
  return { ticket: s.ticket, attempt: s.attempt, phase: s.phase, cycle: s.cycle, candidate: s.candidate, needs: needs(s), decision: s.decision, rejected: s.rejected.length, closedInBeads: closedInBeads(records), beadsGate: startOf(records).beadsGate }
}

// --- CLI ------------------------------------------------------------------------
const USAGE = `usage: node gate/service.mjs <command> --repo <dir> --ticket <id> [options]
  start    --criterion <text> (repeat)          create the Beads gate and the log
  dispatch --agent '<JSON array: command, args>' [--timeout-ms <n>]
                                                assign the next stage to one ACP worker
  edit     --revision <commit>                  the checkout moved off the candidate (one-checkout mode)
  unblock                                       resume a blocked ticket
  reopen                                        start the next attempt after a decision
  close    [--branch <name>]                    close the Beads ticket if the gate allows it
  merge    --branch <name>                      merge the branch tip if the gate allows it
  status
  --bd-arg <arg> (repeat) is passed to every bd call.`

function parseArgs(argv) {
  const [command, ...rest] = argv
  const o = { command, criterion: [], 'bd-arg': [] }
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i]?.replace(/^--/, '')
    if (!rest[i]?.startsWith('--') || i + 1 >= rest.length) throw new Error(`expected --option value at ${rest[i]}`)
    if (Array.isArray(o[k])) o[k].push(rest[i + 1])
    else o[k] = rest[i + 1]
  }
  return o
}

async function main(argv) {
  const o = parseArgs(argv)
  const repo = resolve(o.repo || '.')
  const { ticket } = o
  const bdArgs = o['bd-arg']
  switch (o.command) {
    case 'start': return start({ repo, ticket, criteria: o.criterion, bdArgs })
    case 'dispatch': return dispatch({ repo, ticket, agent: JSON.parse(o.agent), timeoutMs: o['timeout-ms'] ? Number(o['timeout-ms']) : undefined })
    case 'edit': return record(repo, ticket, { type: 'edit', revision: revisionOf(repo, o.revision) })
    case 'unblock': return record(repo, ticket, { type: 'unblock' })
    case 'reopen': return reopen({ repo, ticket })
    case 'close': return close({ repo, ticket, branch: o.branch, bdArgs })
    case 'merge': return merge({ repo, ticket, branch: o.branch })
    case 'status': return status({ repo, ticket })
    default: throw new Error(USAGE)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (r) => {
      const { state, ...shown } = r ?? {}
      console.log(JSON.stringify(shown, null, 1))
      process.exitCode = shown.ok === false || ['lost', 'rejected', 'blocked'].includes(shown.outcome) ? 1 : 0
    },
    (e) => { console.error(e.message); process.exitCode = 2 },
  )
}
