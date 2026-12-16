// The gate service against the fake ACP agent, a throwaway git repository and a throwaway Beads database.
//   GATE_TEST_DIR=<scratch dir> node --test gate/service.test.mjs

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { close, dispatch, load, logPath, merge, readLog, record, reopen, start, status } from './service.mjs'

const FAKE = join(dirname(fileURLToPath(import.meta.url)), '..', 'qualify', 'fake-acp-agent.mjs')
const BD = ['--sandbox']
const hasBd = spawnSync('bd', ['--version']).status === 0
const base = process.env.GATE_TEST_DIR || tmpdir()
mkdirSync(base, { recursive: true })
const root = mkdtempSync(join(base, 'gate-service-'))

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

// A repository with main checked out and a work branch in its own worktree, as DEVELOPER has it.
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
  const ticket = beads(['q', `gate test ${name}`]).out
  return {
    repo,
    ticket,
    commit() {
      writeFileSync(join(work, 'shelf.txt'), `change ${++n}\n`, { flag: 'a' })
      sh('git', ['add', 'shelf.txt'], work)
      sh('git', ['commit', '--quiet', '--message', `change ${n}`], work)
      return sh('git', ['rev-parse', 'HEAD'], work).out
    },
  }
}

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
  const r = await dispatch({ repo: p.repo, ticket: p.ticket, agent: worker(body), timeoutMs: 10_000 })
  assert.equal(r.outcome, 'applied', r.reason)
  assert.equal(r.phase, phase)
  return r
}

// Close and merge both refuse, and Beads still holds the ticket open.
function refused(p, why) {
  const c = close({ repo: p.repo, ticket: p.ticket, branch: 'work', bdArgs: BD })
  const m = merge({ repo: p.repo, ticket: p.ticket, branch: 'work' })
  assert.equal(c.ok, false, 'close must fail')
  assert.equal(m.ok, false, 'merge must fail')
  if (why) { assert.match(c.reason, why); assert.match(m.reason, why) }
  return { close: c.reason, merge: m.reason }
}

test('a revision advance after TESTER passed: close and merge fail until TESTER and REVIEWER qualify the tip', { skip: !hasBd && 'bd is not installed' }, async () => {
  const p = project('advance')
  const { beadsGate } = start({ repo: p.repo, ticket: p.ticket, criteria: CRITERIA, bdArgs: BD })

  const direct = beads(['close', p.ticket, '--reason', 'an agent closes it directly'], false)
  assert.equal(direct.ok, false)
  assert.match(direct.err, /blocked/)

  const r1 = p.commit()
  await step(p, handoff(r1), 'test')
  refused(p, /phase test/)
  await step(p, verdict('pass'), 'review') // TESTER approved r1
  const r2 = p.commit() // ...and the working revision advances
  refused(p, /phase review/)
  await step(p, findings(), 'closed') // REVIEWER read the r1 snapshot
  refused(p, new RegExp(`covers revision ${r1}, not ${r2}`))

  assert.deepEqual(reopen({ repo: p.repo, ticket: p.ticket }), { attempt: 2 })
  await step(p, handoff(r2), 'test')
  refused(p, /phase test/)
  await step(p, verdict('pass'), 'review')
  refused(p, /phase review/) // TESTER alone does not qualify r2
  await step(p, findings(), 'closed')

  assert.equal(merge({ repo: p.repo, ticket: p.ticket, branch: 'work' }).ok, true)
  assert.equal(sh('git', ['rev-parse', 'HEAD^2'], p.repo).out, r2)
  assert.equal(close({ repo: p.repo, ticket: p.ticket, branch: 'work', bdArgs: BD }).ok, true)
  assert.equal(issue(p.ticket).status, 'closed')
  assert.equal(issue(beadsGate).status, 'closed')
  assert.throws(() => reopen({ repo: p.repo, ticket: p.ticket }), /already closed/)
})

test('the fourth correction cycle escalates to ARCHITECT, whose decision is recorded in the log and in Beads', { skip: !hasBd && 'bd is not installed' }, async () => {
  const p = project('escalate')
  start({ repo: p.repo, ticket: p.ticket, criteria: CRITERIA, bdArgs: BD })
  for (let cycle = 1; cycle <= 3; cycle++) {
    await step(p, handoff(p.commit()), 'test')
    await step(p, verdict('pass'), 'review')
    await step(p, findings(`F${cycle}`), 'dispose')
    await step(p, fixed(p.commit(), `F${cycle}`), 'retest')
    refused(p, /phase retest/)
    await step(p, verdict('fail'), 'develop') // the retest fails: the correction starts the next cycle
    assert.equal(load(p.repo, p.ticket).state.cycle, cycle)
  }
  const last = p.commit()
  await step(p, handoff(last), 'escalated')
  const s = status({ repo: p.repo, ticket: p.ticket })
  assert.equal(s.cycle, 4)
  assert.equal(s.needs.role, 'ARCHITECT')
  refused(p, /phase escalated/)

  await step(p, { kind: 'decision', outcome: 'accept', reason: 'the remaining failure is the test clock; ship it' }, 'closed')
  const { state, records } = load(p.repo, p.ticket)
  assert.deepEqual(state.decision, { outcome: 'done', revision: last, by: 'ARCHITECT', cycle: 4 })
  assert.equal(state.evidence.decision.reason, 'the remaining failure is the test clock; ship it')
  assert.ok(records.some((r) => r.kind === 'event' && r.ok && r.event.body?.kind === 'decision'))

  assert.equal(close({ repo: p.repo, ticket: p.ticket, branch: 'work', bdArgs: BD }).ok, true)
  const closed = issue(p.ticket)
  assert.equal(closed.status, 'closed')
  assert.match(closed.close_reason, /by ARCHITECT, attempt 1, cycle 4; ARCHITECT decided accept: the remaining failure is the test clock/)
  assert.equal(merge({ repo: p.repo, ticket: p.ticket, branch: 'work' }).ok, true)
})

test('retry limit: lost and silent workers are reassigned; one loss too many blocks the ticket until unblocked', { skip: !hasBd && 'bd is not installed' }, async () => {
  const p = project('retry')
  start({ repo: p.repo, ticket: p.ticket, criteria: CRITERIA, bdArgs: BD })
  const r1 = p.commit()
  const go = (agent, timeoutMs = 10_000) => dispatch({ repo: p.repo, ticket: p.ticket, agent, timeoutMs })

  const silent = await go([process.execPath, FAKE, '--delay-ready', '5000'], 300)
  assert.equal(silent.outcome, 'lost')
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

  const generations = Object.values(load(p.repo, p.ticket).state.assignments).map((a) => [a.generation, a.status])
  assert.deepEqual(generations, [[1, 'superseded'], [2, 'superseded'], [3, 'superseded']])
  assert.equal(record(p.repo, p.ticket, { type: 'unblock' }).ok, true)
  await step(p, handoff(r1), 'test')
})

test('the log is append-only and hash-chained; replay rebuilds the state; a rewritten line is refused', { skip: !hasBd && 'bd is not installed' }, async () => {
  const p = project('log')
  start({ repo: p.repo, ticket: p.ticket, criteria: CRITERIA, bdArgs: BD })
  await step(p, handoff(p.commit()), 'test')
  const live = record(p.repo, p.ticket, { type: 'report', assignmentId: 'ASG-NOPE', nonce: 'NONCE-NOPE', ticket: p.ticket, attempt: 1, revision: 'x', body: {} })
  assert.equal(live.ok, false) // an unmatched reply is rejected, and still logged
  assert.deepEqual(load(p.repo, p.ticket).state, live.state)

  const file = logPath(p.repo, p.ticket)
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n')
  assert.deepEqual(readLog(file).records.map((r) => r.kind), ['start', 'event', 'event', 'event'])
  lines[1] = lines[1].replace('"ok":true', '"ok":false')
  writeFileSync(file, lines.join('\n') + '\n')
  assert.throws(() => load(p.repo, p.ticket), /broken at line 3/)
})
