// The gate service against the fake ACP agent, throwaway git repositories and a throwaway Beads database.
//   GATE_TEST_DIR=<scratch dir outside any git repository> node --test gate/service.test.mjs

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { POLICY } from './gate.mjs'
import { close, dispatch, load, logPath, merge, record, reopen, start, status } from './service.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FAKE = join(HERE, '..', 'qualify', 'fake-acp-agent.mjs')
const SERVICE = join(HERE, 'service.mjs')
const BD = ['--sandbox']
const hasBd = spawnSync('bd', ['--version']).status === 0
const skip = !hasBd && 'bd is not installed'

mkdirSync(process.env.GATE_TEST_DIR || tmpdir(), { recursive: true })
const base = realpathSync(process.env.GATE_TEST_DIR || tmpdir())
// bd init writes and commits agent files into an enclosing git repository, so never run inside one.
if (spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: base }).status === 0) throw new Error(`refusing to run: ${base} is inside a git repository`)
const root = mkdtempSync(join(base, 'gate-service-'))
process.env.AFOX_GATE_KEY_FILE = join(root, 'gate-key')

function sh(cmd, args, cwd, expectOk = true) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' })
  if (expectOk) assert.equal(r.status, 0, `${cmd} ${args.join(' ')}: ${r.stderr}`)
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() }
}

before(() => {
  if (!hasBd) return
  const dir = join(root, 'beads')
  mkdirSync(dir)
  process.env.BEADS_DIR = join(dir, '.beads') // every bd call, the service's included, uses the throwaway database
  sh('bd', ['init', '--prefix', 'gt', '--non-interactive', '--skip-hooks', '--sandbox', '--quiet'], dir)
})
after(() => { if (!process.env.GATE_TEST_KEEP) rmSync(root, { recursive: true, force: true }) })

const beads = (args, expectOk = true) => sh('bd', [...BD, ...args], root, expectOk)
const issue = (id) => JSON.parse(beads(['--json', 'show', id]).out)[0]

// A repository with main checked out and the ticket branch in its own worktree, as DEVELOPER has it.
function project(name) {
  const repo = join(root, name)
  const work = join(root, `${name}-work`)
  mkdirSync(repo)
  sh('git', ['init', '--quiet', '--initial-branch=main'], repo)
  for (const [k, v] of [['user.name', 'gate test'], ['user.email', 'gate-test'], ['commit.gpgsign', 'false'], ['core.hooksPath', 'no-hooks']]) sh('git', ['config', k, v], repo)
  writeFileSync(join(repo, 'README'), 'shelf\n')
  sh('git', ['add', 'README'], repo)
  sh('git', ['commit', '--quiet', '--message', 'start'], repo)
  sh('git', ['branch', 'work'], repo)
  sh('git', ['worktree', 'add', '--quiet', work, 'work'], repo)
  let n = 0
  return {
    repo,
    ticket: beads(['q', `gate test ${name}`]).out,
    commit() {
      writeFileSync(join(work, 'shelf.txt'), `change ${++n}\n`, { flag: 'a' })
      sh('git', ['add', 'shelf.txt'], work)
      sh('git', ['commit', '--quiet', '--message', `change ${n}`], work)
      return sh('git', ['rev-parse', 'HEAD'], work).out
    },
  }
}
const ctx = (p) => ({ repo: p.repo, ticket: p.ticket, bdArgs: BD })
const begin = (p, policy) => start({ ...ctx(p), branch: 'work', criteria: CRITERIA, policy })

// --- the fake harness: one process per assignment ------------------------------------
let replies = 0
function worker(body, ...flags) {
  const file = join(root, `reply-${++replies}.json`)
  writeFileSync(file, JSON.stringify({ 'NONCE-': JSON.stringify(body) }))
  return [process.execPath, FAKE, '--reply-extra', file, ...flags]
}
const LOST = [process.execPath, FAKE, '--exit-after-accept']

const CRITERIA = ['AC1 the shelf holds 200 books', 'AC2 the shelf is level']
const handoff = (revision) => ({ revision, kind: 'handoff', howToRun: 'node shelf.mjs', changes: 'the shelf', criteria: CRITERIA })
const verdict = (v) => ({ kind: 'verdict', results: CRITERIA.map((criterion) => ({ criterion, environment: 'fake harness', command: 'node shelf.mjs', verdict: v, untested: [] })) })
const findings = (...ids) => ({ kind: 'findings', findings: ids.map((id) => ({ id, severity: 'Important', location: 'shelf.txt:1', consequence: 'books fall off', closure: 'a test with 200 books' })) })
const fixed = (revision, ...ids) => ({ revision, kind: 'disposition', items: ids.map((findingId) => ({ findingId, action: 'fixed' })) })

async function step(p, body, phase) {
  const r = await dispatch({ ...ctx(p), agent: worker(body), timeoutMs: 10_000 })
  assert.equal(r.outcome, 'applied', r.reason)
  assert.equal(r.phase, phase)
  return r
}

// Gate events without a worker, for paths whose dispatch is covered elsewhere.
let directs = 0
function direct(p, role, revision, body) {
  const n = ++directs
  const a = record(ctx(p), { type: 'assign', role, requestId: `direct-${n}`, assignmentId: `ASG-D${n}`, nonce: `NONCE-D${n}` })
  assert.equal(a.ok, true, a.reason)
  const r = record(ctx(p), { type: 'report', assignmentId: `ASG-D${n}`, nonce: `NONCE-D${n}`, ticket: p.ticket, attempt: a.state.attempt, revision, body })
  assert.equal(r.ok, true, r.reason)
  return r.state
}

// Close and merge both refuse.
function refused(p, why) {
  const c = close(ctx(p))
  const m = merge({ ...ctx(p), into: 'main' })
  assert.equal(c.ok, false, 'close must fail')
  assert.equal(m.ok, false, 'merge must fail')
  if (why) { assert.match(c.reason, why); assert.match(m.reason, why) }
}

test('a revision advance after TESTER passed: close and merge fail until TESTER and REVIEWER qualify the tip', { skip }, async () => {
  const p = project('advance')
  const { beadsGate } = begin(p)

  const byHand = beads(['close', p.ticket, '--reason', 'an agent closes it directly'], false)
  assert.equal(byHand.ok, false)
  assert.match(byHand.err, /blocked/)

  const r1 = p.commit()
  await step(p, handoff(r1), 'test')
  refused(p, /phase test/)
  await step(p, verdict('pass'), 'review') // TESTER approved r1
  const r2 = p.commit() // ...and the working revision advances
  refused(p, /phase review/)
  await step(p, findings(), 'closed') // REVIEWER read the r1 snapshot
  const moved = new RegExp(`covers revision ${r1}, not ${r2}`)
  refused(p, moved)

  // Only the branch named at start counts: not a tag that shadows it, another branch, or a SHA.
  sh('git', ['tag', 'work', r1], p.repo)
  sh('git', ['branch', 'alias', r1], p.repo)
  assert.match(close({ ...ctx(p), branch: r1 }).reason, moved)
  assert.match(merge({ ...ctx(p), into: 'main', branch: 'alias' }).reason, moved)
  refused(p, moved)
  for (const ref of [r1, 'alias', 'refs/tags/work']) {
    const cli = sh(process.execPath, [SERVICE, 'close', '--repo', p.repo, '--ticket', p.ticket, '--branch', ref, '--bd-arg', '--sandbox'], root, false)
    assert.match(cli.err, /close takes no --branch/)
  }
  assert.equal(issue(p.ticket).status, 'open')

  assert.deepEqual(reopen(ctx(p)), { attempt: 2 })
  await step(p, handoff(r2), 'test')
  refused(p, /phase test/)
  await step(p, verdict('pass'), 'review')
  refused(p, /phase review/) // TESTER alone does not qualify r2
  await step(p, findings(), 'closed')
  assert.throws(() => reopen(ctx(p)), /already covers the tip/)

  assert.match(merge({ ...ctx(p), into: 'work' }).reason, /into itself/)
  assert.match(merge({ ...ctx(p), into: 'release' }).reason, /is on main, not release/)
  const m = merge({ ...ctx(p), into: 'main' })
  assert.equal(m.ok, true, m.reason)
  assert.equal(sh('git', ['rev-parse', 'HEAD^2'], p.repo).out, r2)
  assert.deepEqual(merge({ ...ctx(p), into: 'main' }), { ok: true, upToDate: true })
  const c = close(ctx(p))
  assert.equal(c.ok, true, c.reason)
  assert.equal(issue(p.ticket).status, 'closed')
  assert.equal(issue(beadsGate).status, 'closed')
  assert.equal(status(ctx(p)).violation, null)
  assert.throws(() => reopen(ctx(p)), /already covers the tip|already closed/)
  assert.equal(sh('git', ['status', '--porcelain'], p.repo).out, '') // nothing but the merge reached the repository
})

test('the fourth correction cycle escalates to ARCHITECT, whose decision is recorded in the log and in Beads', { skip }, async () => {
  const p = project('escalate')
  begin(p)
  for (let cycle = 1; cycle <= 3; cycle++) {
    await step(p, handoff(p.commit()), 'test')
    await step(p, verdict('pass'), 'review')
    await step(p, findings(`F${cycle}`), 'dispose')
    await step(p, fixed(p.commit(), `F${cycle}`), 'retest')
    refused(p, /phase retest/)
    await step(p, verdict('fail'), 'develop') // the retest fails: the correction starts the next cycle
    assert.equal(load(ctx(p)).state.cycle, cycle)
  }
  const last = p.commit()
  await step(p, handoff(last), 'escalated')
  const s = status(ctx(p))
  assert.equal(s.cycle, 4)
  assert.equal(s.needs.role, 'ARCHITECT')
  refused(p, /phase escalated/)

  await step(p, { kind: 'decision', outcome: 'accept', reason: 'the remaining failure is the test clock; ship it' }, 'closed')
  const { state, records } = load(ctx(p))
  assert.deepEqual(state.decision, { outcome: 'done', revision: last, by: 'ARCHITECT', cycle: 4 })
  assert.equal(state.evidence.decision.reason, 'the remaining failure is the test clock; ship it')
  assert.ok(records.some((r) => r.kind === 'event' && r.ok && r.event.body?.kind === 'decision'))

  assert.equal(close(ctx(p)).ok, true)
  assert.match(issue(p.ticket).close_reason, /by ARCHITECT, attempt 1, cycle 4; ARCHITECT decided accept: the remaining failure is the test clock/)
  assert.equal(merge({ ...ctx(p), into: 'main' }).ok, true)
})

test('an ARCHITECT abandon closes the ticket, never merges, and cannot be reopened', { skip }, async () => {
  const p = project('abandon')
  begin(p, { ...POLICY, escalateAtCycle: 2 })
  direct(p, 'DEVELOPER', 'r1', handoff('r1'))
  direct(p, 'TESTER', 'r1', verdict('pass'))
  direct(p, 'REVIEWER', 'r1', findings('F1'))
  direct(p, 'DEVELOPER', 'r2', fixed('r2', 'F1'))
  direct(p, 'TESTER', 'r2', verdict('fail'))
  assert.equal(direct(p, 'DEVELOPER', 'r3', handoff('r3')).phase, 'escalated')
  assert.equal(direct(p, 'ARCHITECT', 'r3', { kind: 'decision', outcome: 'abandon', reason: 'the shelf cannot be level' }).decision.outcome, 'abandoned')
  assert.throws(() => reopen(ctx(p)), /reopen follows a done decision; attempt 1 is abandoned/)
  assert.match(merge({ ...ctx(p), into: 'main' }).reason, /abandoned/)
  assert.equal(close(ctx(p)).ok, true)
  assert.match(issue(p.ticket).close_reason, /afox gate: abandoned at r3 by ARCHITECT.*the shelf cannot be level/)
})

test('retry limit: only lost or silent workers count; a malformed reply is delivered again; short SHAs are resolved', { skip }, async () => {
  const p = project('retry')
  begin(p)
  const r1 = p.commit()
  const go = (agent, timeoutMs = 10_000) => dispatch({ ...ctx(p), agent, timeoutMs })

  const malformed = await go(worker('not a JSON object'))
  assert.equal(malformed.outcome, 'rejected')
  const silent = await go([process.execPath, FAKE, '--delay-ready', '5000'], 300)
  assert.equal(silent.outcome, 'lost')
  assert.equal(silent.assignment, malformed.assignment) // the rejected reply did not cost an owner
  assert.match(silent.reason, /no reply within 300 ms/)
  for (const _ of [2, 3]) {
    const lost = await go(LOST)
    assert.equal(lost.outcome, 'lost')
    assert.match(lost.reason, /exited/)
  }
  const blocked = await go(worker(handoff(r1)))
  assert.equal(blocked.outcome, 'blocked')
  assert.match(blocked.reason, /retry limit: develop lost 3 owners/)
  refused(p, /phase blocked/)
  assert.equal((await go(worker(handoff(r1)))).outcome, 'blocked') // stays blocked until someone decides

  const generations = Object.values(load(ctx(p)).state.assignments).map((a) => [a.generation, a.status])
  assert.deepEqual(generations, [[1, 'superseded'], [2, 'superseded'], [3, 'superseded']])
  assert.equal(record(ctx(p), { type: 'unblock' }).ok, true)
  await step(p, handoff(r1.slice(0, 8)), 'test')
  assert.equal(load(ctx(p)).state.candidate, r1)
})

test('a worker that ignores SIGTERM is killed with its process group after the grace period', { skip }, async () => {
  const p = project('stubborn')
  begin(p)
  const script = join(root, 'stubborn.cjs')
  const pidFile = join(root, 'stubborn-child.pid')
  writeFileSync(script, [
    "const { spawn } = require('node:child_process')",
    "process.on('SIGTERM', () => {})",
    "const c = spawn(process.execPath, ['-e', \"process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)\"], { stdio: 'ignore' })",
    'require(\'node:fs\').writeFileSync(process.argv[2], String(c.pid))',
    'setInterval(() => {}, 1000)',
  ].join('\n'))
  const t0 = Date.now()
  const r = await dispatch({ ...ctx(p), agent: [process.execPath, script, pidFile], timeoutMs: 500, killGraceMs: 500 })
  assert.equal(r.outcome, 'lost')
  assert.ok(Date.now() - t0 < 8_000, `took ${Date.now() - t0} ms`)
  await new Promise((res) => setTimeout(res, 300))
  assert.throws(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0), { code: 'ESRCH' })
})

test('the log is hash-chained, keyed and anchored in Beads: edits, forgeries and cuts are refused', { skip }, async () => {
  const p = project('log')
  begin(p)
  await step(p, handoff(p.commit()), 'test')
  const live = record(ctx(p), { type: 'report', assignmentId: 'ASG-NOPE', nonce: 'NONCE-NOPE', ticket: p.ticket, attempt: 1, revision: 'x', body: {} })
  assert.equal(live.ok, false) // an unmatched reply is rejected, and still logged
  assert.deepEqual(load(ctx(p)).state, live.state)

  const file = logPath(p.repo, p.ticket)
  const good = readFileSync(file, 'utf8')
  const lines = good.trimEnd().split('\n')
  const put = (ls) => writeFileSync(file, ls.join('\n') + '\n')
  const last = JSON.parse(lines.at(-1))
  const { hash, reason, ...flipped } = { ...last, ok: true }

  put([...lines.slice(0, -1), lines.at(-1).replace('"ok":false', '"ok":true')])
  assert.throws(() => load(ctx(p)), /broken at line 4/) // (a) an edited last line
  const sha = (k) => createHmac('sha256', k).update(JSON.stringify(flipped)).digest('hex')
  put([...lines.slice(0, -1), JSON.stringify({ ...flipped, hash: sha('a guessed key') })])
  assert.throws(() => load(ctx(p)), /broken at line 4/) // a chain rebuilt without the key
  put([...lines.slice(0, -1), JSON.stringify({ ...flipped, hash: sha(readFileSync(process.env.AFOX_GATE_KEY_FILE, 'utf8').trim()) })])
  assert.throws(() => load(ctx(p)), /does not match the head anchored in Beads/) // a writer with the key, but not Beads
  put(lines.slice(0, -1))
  assert.throws(() => load(ctx(p)), /does not match the head anchored in Beads/) // (c) the last record cut
  put(lines)
  assert.deepEqual(load(ctx(p)).state, live.state)
})

test('start: one gate per ticket, even with two starts at once or a lost log', { skip }, async () => {
  const p = project('race')
  const cli = () => new Promise((res) => {
    const c = spawn(process.execPath, [SERVICE, 'start', '--repo', p.repo, '--ticket', p.ticket, '--branch', 'work', '--criterion', 'AC1', '--bd-arg', '--sandbox'], { stdio: 'ignore' })
    c.on('exit', (code) => res(code))
  })
  const codes = await Promise.all([cli(), cli()])
  assert.deepEqual(codes.sort(), [0, 2])
  const gates = issue(p.ticket).dependencies.filter((d) => d.issue_type === 'gate')
  assert.equal(gates.length, 1)

  const file = logPath(p.repo, p.ticket)
  renameSync(file, `${file}.lost`) // a fresh clone: the log is gone, Beads still holds the gate and the head
  assert.throws(() => begin(p), /missing, but Beads holds its head/)

  const q = project('orphan')
  beads(['gate', 'create', '--blocks', q.ticket, '--title', `afox gate: ${q.ticket}`])
  assert.throws(() => begin(q), /already has an open afox gate/)
})

test('a failed bd close leaves the ticket blocked and the log consistent', { skip }, async () => {
  const p = project('blocked')
  const { beadsGate } = begin(p)
  const r1 = p.commit()
  await step(p, handoff(r1), 'test')
  await step(p, verdict('pass'), 'review')
  await step(p, findings(), 'closed')
  const other = beads(['q', 'another blocker']).out
  beads(['dep', 'add', p.ticket, other])

  const c = close(ctx(p))
  assert.equal(c.ok, false)
  assert.match(c.reason, /blocked/)
  assert.equal(issue(beadsGate).status, 'open') // re-opened after the failed close
  const closes = load(ctx(p)).records.filter((r) => r.action === 'close').map((r) => (r.intent ? 'intent' : r.ok))
  assert.deepEqual(closes, ['intent', false])
  assert.equal(status(ctx(p)).violation, null)

  beads(['close', other])
  assert.equal(close(ctx(p)).ok, true)
  assert.equal(issue(p.ticket).status, 'closed')
})

test('status reports a ticket or gate closed, resolved or unlinked outside the gate', { skip }, async () => {
  const resolved = project('resolved')
  const g1 = begin(resolved).beadsGate
  assert.equal(status(ctx(resolved)).violation, null)
  beads(['gate', 'resolve', g1])
  assert.match(status(ctx(resolved)).violation, new RegExp(`afox gate ${g1} is closed`))
  beads(['close', resolved.ticket])
  assert.equal(status(ctx(resolved)).violation, 'closed outside the gate')
  assert.equal(close(ctx(resolved)).ok, false)

  const forced = project('forced')
  begin(forced)
  beads(['close', '--force', forced.ticket])
  assert.equal(status(ctx(forced)).violation, 'closed outside the gate')

  const unlinked = project('unlinked')
  const g3 = begin(unlinked).beadsGate
  beads(['dep', 'remove', unlinked.ticket, g3])
  assert.match(status(ctx(unlinked)).violation, /is missing/)
})
