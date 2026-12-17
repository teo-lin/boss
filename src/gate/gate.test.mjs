// Tests for src/gate/gate.mjs, including the three M0 fixtures from the plan:
// stale-evidence rejection, a repeated review request versus a second reviewer, and
// fourth-cycle escalation.
//   node --test src/gate/

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, canClose, createTicket, mergeCheck, needs, replay } from './gate.mjs'

const CRITERIA = ['AC1', 'AC2']

// A small driver: keeps the state, numbers assignments, and fails loudly when an
// event the test expects to succeed is rejected.
function driver() {
  let s = createTicket({ ticket: 'afox-1', attempt: 1, criteria: CRITERIA })
  let n = 0
  const d = {
    get s() { return s },
    send(event) { const r = apply(s, event); s = r.state; return r },
    ok(event) { const r = d.send(event); assert.equal(r.ok, true, r.reason); return r },
    assign(role, extra = {}) {
      n++
      return d.ok({ type: 'assign', role, requestId: `req-${n}`, assignmentId: `asg-${n}`, nonce: `nonce-${n}`, ...extra }).assignment
    },
    // The open assignment for this role, if a rejected reply left one, else a new one.
    slot(role) { return Object.values(s.assignments).find((a) => a.role === role && a.status === 'open') || d.assign(role) },
    reply(a, revision, body, extra = {}) {
      return d.send({ type: 'report', assignmentId: a.id, ticket: 'afox-1', attempt: 1, nonce: a.nonce, revision, body, ...extra })
    },
    handoff(revision) { return d.reply(d.slot('DEVELOPER'), revision, handoff()) },
    test(verdicts, revision = s.candidate) { return d.reply(d.slot('TESTER'), revision, verdict(verdicts)) },
    review(findings, revision = s.candidate) { return d.reply(d.slot('REVIEWER'), revision, { kind: 'findings', findings }) },
    dispose(items, revision) { return d.reply(d.slot('DEVELOPER'), revision, { kind: 'disposition', items }) },
  }
  return d
}

const handoff = () => ({ kind: 'handoff', howToRun: 'npm test', changes: 'adds the shelf', criteria: CRITERIA })
const verdict = (v) => ({
  kind: 'verdict',
  results: CRITERIA.map((criterion, i) => ({
    criterion,
    environment: 'local node 26',
    command: 'npm test',
    untested: [],
    verdict: Array.isArray(v) ? v[i] : v,
    ...(v === 'blocked' ? { reason: 'no staging credentials' } : {}),
  })),
})
const finding = (id, severity = 'Important') => ({ id, severity, location: 'shelf.js:10', consequence: 'books fall off', closure: 'a test that stacks 200 books' })

test('a clean pass: test, review without findings, close at the handed-off revision', () => {
  const d = driver()
  assert.deepEqual(needs(d.s).role, 'DEVELOPER')
  d.handoff('r1')
  assert.equal(needs(d.s).role, 'TESTER')
  assert.equal(d.test('pass').ok, true)
  assert.equal(needs(d.s).role, 'REVIEWER')
  assert.equal(canClose(d.s), false)
  assert.equal(d.review([]).ok, true)
  assert.equal(canClose(d.s), true)
  assert.deepEqual(d.s.decision, { outcome: 'done', revision: 'r1', by: 'normal cycle', cycle: 1 })
  assert.equal(mergeCheck(d.s, 'r1').ok, true)
  assert.equal(mergeCheck(d.s, 'r2').ok, false)
})

test('REVIEWER is not assigned before the tests are green', () => {
  const d = driver()
  d.handoff('r1')
  const r = d.send({ type: 'assign', role: 'REVIEWER', requestId: 'early', assignmentId: 'early', nonce: 'x' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /test needs TESTER/)
})

test('findings: DEVELOPER fixes, the fix is retested, the ticket closes at the fixed revision', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  d.review([finding('F1'), finding('F2', 'Nitpick')])
  assert.equal(needs(d.s).stage, 'dispose')
  const r = d.dispose([{ findingId: 'F1', action: 'fixed' }, { findingId: 'F2', action: 'follow-up', ticket: 'afox-2' }], 'r2')
  assert.equal(r.ok, true, r.reason)
  assert.equal(needs(d.s).stage, 'retest')
  assert.equal(needs(d.s).revision, 'r2')
  d.test('pass')
  assert.deepEqual(d.s.decision, { outcome: 'done', revision: 'r2', by: 'normal cycle', cycle: 1 })
  assert.equal(mergeCheck(d.s, 'r1').ok, false)
})

test('no fix means no new revision and no retest: the evidence is still current', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  d.review([finding('F1')])
  const moved = d.dispose([{ findingId: 'F1', action: 'rejected', reason: 'out of scope by design' }], 'r2')
  assert.equal(moved.ok, false)
  assert.match(moved.reason, /nothing was fixed/)
  assert.equal(d.dispose([{ findingId: 'F1', action: 'rejected', reason: 'out of scope by design' }], 'r1').ok, true)
  assert.deepEqual(d.s.decision, { outcome: 'done', revision: 'r1', by: 'normal cycle', cycle: 1 })
})

test('a fix that claims the old revision is rejected', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  d.review([finding('F1')])
  const r = d.dispose([{ findingId: 'F1', action: 'fixed' }], 'r1')
  assert.equal(r.ok, false)
  assert.match(r.reason, /new revision/)
})

test('every finding needs one disposition; follow-ups name a ticket, rejections a reason', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  d.review([finding('F1'), finding('F2')])
  assert.match(d.dispose([{ findingId: 'F1', action: 'fixed' }], 'r2').reason, /F2 needs exactly one disposition/)
  assert.match(d.dispose([{ findingId: 'F1', action: 'follow-up' }, { findingId: 'F2', action: 'fixed' }], 'r2').reason, /names the ticket/)
  assert.match(d.dispose([{ findingId: 'F1', action: 'rejected' }, { findingId: 'F2', action: 'fixed' }], 'r2').reason, /gives its reason/)
})

test('findings are validated: severity, location, consequence, closure evidence', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  assert.match(d.review([{ ...finding('F1'), severity: 'Blocker' }]).reason, /severity must be one of/)
  assert.match(d.review([{ ...finding('F1'), closure: '' }]).reason, /closure evidence/)
})

test('a failed first test sends the work back without starting a new review cycle', () => {
  const d = driver()
  d.handoff('r1')
  d.test(['pass', 'fail'])
  assert.equal(needs(d.s).role, 'DEVELOPER')
  d.handoff('r2')
  d.test('pass')
  d.review([])
  assert.equal(d.s.decision.cycle, 1)
})

test('a handoff must change the revision', () => {
  const d = driver()
  d.handoff('r1')
  d.test('fail')
  const r = d.handoff('r1')
  assert.equal(r.ok, false)
  assert.match(r.reason, /already handed off/)
})

test('a verdict must cover every acceptance criterion with its evidence', () => {
  const d = driver()
  d.handoff('r1')
  const a = d.assign('TESTER')
  const partial = { kind: 'verdict', results: [verdict('pass').results[0]] }
  assert.match(d.reply(a, 'r1', partial).reason, /incomplete verdict.*AC2/)
  const noCommand = verdict('pass')
  noCommand.results[1].command = ''
  assert.match(d.reply(a, 'r1', noCommand).reason, /environment, command/)
  assert.equal(d.reply(a, 'r1', verdict('pass')).ok, true)
})

test('missing credentials block the ticket with a reason until unblocked', () => {
  const d = driver()
  d.handoff('r1')
  d.test('blocked')
  assert.equal(d.s.phase, 'blocked')
  assert.match(needs(d.s).blocked, /no staging credentials/)
  assert.equal(d.send({ type: 'assign', role: 'TESTER', requestId: 'b', assignmentId: 'b', nonce: 'b' }).ok, false)
  d.ok({ type: 'unblock' })
  assert.equal(needs(d.s).role, 'TESTER')
  d.test('pass')
  assert.equal(d.s.phase, 'review')
})

// --- reply matching -------------------------------------------------------------

test('replies that do not match are rejected, recorded, and change nothing', () => {
  const d = driver()
  d.handoff('r1')
  const a = d.assign('TESTER')
  const before = d.s.phase
  const cases = [
    [{ nonce: 'wrong' }, /nonce does not match/],
    [{ ticket: 'afox-9' }, /names afox-9/],
    [{ attempt: 2 }, /attempt 2/],
    [{ assignmentId: 'nope' }, /unknown assignment/],
  ]
  for (const [override, why] of cases) {
    const r = d.reply(a, 'r1', verdict('pass'), override)
    assert.equal(r.ok, false)
    assert.match(r.reason, why)
  }
  assert.equal(d.s.phase, before)
  assert.equal(d.s.rejected.length, cases.length)
  assert.equal(d.reply(a, 'r1', verdict('pass')).ok, true)
  assert.match(d.reply(a, 'r1', verdict('pass')).reason, /already answered/)
})

test('after a reassignment, the old owner\'s late result cannot advance the ticket', () => {
  const d = driver()
  d.handoff('r1')
  const old = d.assign('TESTER')
  const fresh = d.ok({ type: 'reassign', assignmentId: old.id, newAssignmentId: 'asg-new', nonce: 'nonce-new' }).assignment
  assert.equal(fresh.generation, 2)
  assert.equal(fresh.supersedes, old.id)
  const late = d.reply(old, 'r1', verdict('pass'))
  assert.equal(late.ok, false)
  assert.match(late.reason, /superseded/)
  assert.equal(d.reply(fresh, 'r1', verdict('pass')).ok, true)
})

test('a redelivery gives the same assignment a new nonce: a reply under an earlier nonce is rejected, and no nonce is used twice', () => {
  const d = driver()
  d.handoff('r1')
  const a = d.assign('TESTER')
  const first = a.nonce
  const again = d.ok({ type: 'redeliver', assignmentId: a.id, nonce: 'nonce-again' }).assignment
  assert.equal(again.id, a.id)
  assert.equal(again.generation, 1) // not a new owner: no step toward the retry limit
  assert.deepEqual(again.earlierNonces, [first])
  assert.match(d.send({ type: 'redeliver', assignmentId: a.id, nonce: first }).reason, /already used/)
  assert.match(d.send({ type: 'redeliver', assignmentId: a.id, nonce: 'nonce-1' }).reason, /already used/) // another assignment's
  assert.match(d.reply(a, 'r1', verdict('pass')).reason, /nonce does not match/)
  assert.equal(d.reply(again, 'r1', verdict('pass')).ok, true)
  assert.match(d.send({ type: 'redeliver', assignmentId: a.id, nonce: 'nonce-late' }).reason, /answered/)
})

test('a reply that came back from one delivery cannot answer another open assignment of the same role', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  const a = d.assign('REVIEWER')
  const b = d.assign('REVIEWER', { additional: true })
  const crossed = d.reply(a, 'r1', { kind: 'findings', findings: [] }, { delivery: b.id })
  assert.match(crossed.reason, new RegExp(`came back from the delivery of ${b.id}`))
  assert.equal(d.reply(a, 'r1', { kind: 'findings', findings: [] }, { delivery: a.id }).ok, true)
})

test('a reassignment starts the new owner without the old owner\'s earlier nonces', () => {
  const d = driver()
  d.handoff('r1')
  const a = d.assign('TESTER')
  d.ok({ type: 'redeliver', assignmentId: a.id, nonce: 'nonce-again' })
  const fresh = d.ok({ type: 'reassign', assignmentId: a.id, newAssignmentId: 'asg-new', nonce: 'nonce-new' }).assignment
  assert.equal(fresh.earlierNonces, undefined)
  assert.match(d.send({ type: 'redeliver', assignmentId: fresh.id, nonce: 'nonce-again' }).reason, /already used/)
})

test('retry limit: a stage that loses one owner too many parks the ticket as blocked', () => {
  const d = driver()
  d.handoff('r1')
  let a = d.assign('TESTER')
  for (let g = 2; g <= 3; g++) a = d.ok({ type: 'reassign', assignmentId: a.id, newAssignmentId: `asg-g${g}`, nonce: `nonce-g${g}` }).assignment
  assert.equal(a.generation, 3)
  const r = d.ok({ type: 'reassign', assignmentId: a.id, newAssignmentId: 'asg-g4', nonce: 'nonce-g4' })
  assert.equal(r.blocked, true)
  assert.equal(d.s.phase, 'blocked')
  assert.match(needs(d.s).blocked, /retry limit: test lost 3 owners/)
  assert.equal(d.reply(a, 'r1', verdict('pass')).ok, false) // the last owner's late result is void too
  d.ok({ type: 'unblock' })
  assert.equal(d.test('pass').ok, true)
  assert.equal(d.s.phase, 'review')
})

// --- M0 fixtures ----------------------------------------------------------------

test('fixture: stale evidence is rejected (Orka-style)', () => {
  // TESTER was given r1. DEVELOPER edits the tree to r2 before TESTER reports: the
  // pass for r1 must not count, and nothing can close or merge on it.
  const d = driver()
  d.handoff('r1')
  const tester = d.assign('TESTER')
  d.ok({ type: 'edit', revision: 'r2' })
  const stale = d.reply(tester, 'r1', verdict('pass'))
  assert.equal(stale.ok, false)
  assert.match(stale.reason, /superseded/)
  assert.equal(d.s.phase, 'develop')
  assert.deepEqual(d.s.evidence.invalidated, [{ from: 'r1', to: 'r2', phase: 'test' }])

  // A result that names another revision than its assignment is rejected as well.
  d.handoff('r2')
  const t2 = d.assign('TESTER')
  assert.match(d.reply(t2, 'r1', verdict('pass')).reason, /for revision r1, assignment .* was for r2/)
  d.reply(t2, 'r2', verdict('pass'))
  d.review([])
  assert.equal(mergeCheck(d.s, 'r2').ok, true)
  assert.equal(mergeCheck(d.s, 'r1').ok, false)

  // With snapshot isolation (no edit event), evidence for r1 approves r1 only: a
  // later tree at r3 cannot merge on it.
  const snap = driver()
  snap.handoff('r1')
  snap.test('pass')
  snap.review([])
  assert.match(mergeCheck(snap.s, 'r3').reason, /covers revision r1, not r3/)
})

test('fixture: a repeated review request is not a second reviewer', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  const req = { type: 'assign', role: 'REVIEWER', requestId: 'review-r1', assignmentId: 'rev-a', nonce: 'na' }
  const first = d.ok(req).assignment
  // The same request again (a retry after a lost acknowledgement) allocates nothing.
  const again = d.ok({ ...req, assignmentId: 'rev-b', nonce: 'nb' })
  assert.equal(again.repeated, true)
  assert.equal(again.assignment.id, first.id)
  assert.equal(Object.keys(d.s.assignments).filter((k) => d.s.assignments[k].role === 'REVIEWER').length, 1)
  // A different request for the same stage is refused unless it asks for a second reviewer.
  const dup = d.send({ type: 'assign', role: 'REVIEWER', requestId: 'review-r1-bis', assignmentId: 'rev-c', nonce: 'nc' })
  assert.equal(dup.ok, false)
  assert.match(dup.reason, /additional: true/)
  const second = d.ok({ type: 'assign', role: 'REVIEWER', requestId: 'review-r1-second', assignmentId: 'rev-d', nonce: 'nd', additional: true }).assignment
  // The stage completes only when both reviewers have reported; findings are pooled.
  assert.equal(d.reply(first, 'r1', { kind: 'findings', findings: [finding('F1')] }).ok, true)
  assert.equal(d.s.phase, 'review')
  assert.deepEqual(needs(d.s).waitingOn, ['rev-d'])
  assert.match(d.reply(second, 'r1', { kind: 'findings', findings: [finding('F1')] }).reason, /already used/)
  assert.equal(d.reply(second, 'r1', { kind: 'findings', findings: [finding('F2', 'Minor')] }).ok, true)
  assert.equal(d.s.phase, 'dispose')
  assert.deepEqual(d.s.findings.map((f) => [f.id, f.reviewer]), [['F1', 'rev-a'], ['F2', 'rev-d']])
})

test('fixture: the fourth cycle is escalated to ARCHITECT', () => {
  const d = driver()
  let rev = 0
  const next = () => `r${++rev}`
  d.handoff(next())
  for (let cycle = 1; cycle <= 3; cycle++) {
    assert.equal(d.s.cycle, cycle)
    d.test('pass')
    d.review([finding(`F${cycle}`)])
    d.dispose([{ findingId: `F${cycle}`, action: 'fixed' }], next())
    d.test(['pass', 'fail']) // the retest fails...
    assert.equal(needs(d.s).role, 'DEVELOPER')
    d.handoff(next()) // ...and the correction starts the next cycle
  }
  assert.equal(d.s.cycle, 4)
  assert.equal(d.s.phase, 'escalated')
  assert.equal(needs(d.s).role, 'ARCHITECT')
  // Nobody else can take the fourth cycle.
  for (const role of ['DEVELOPER', 'TESTER', 'REVIEWER']) {
    assert.equal(d.send({ type: 'assign', role, requestId: `x-${role}`, assignmentId: `x-${role}`, nonce: 'x' }).ok, false)
  }
  const architect = d.assign('ARCHITECT')
  assert.match(d.reply(architect, d.s.candidate, { kind: 'decision', outcome: 'accept' }).reason, /with a reason/)
  assert.equal(d.reply(architect, d.s.candidate, { kind: 'decision', outcome: 'accept', reason: 'flaky AC2 is a test defect; tracked in afox-3' }).ok, true)
  assert.deepEqual(d.s.decision, { outcome: 'done', revision: 'r7', by: 'ARCHITECT', cycle: 4 })
  assert.equal(mergeCheck(d.s, 'r7').ok, true)
})

test('ARCHITECT can abandon; an abandoned ticket closes but never merges', () => {
  const d = driver()
  d.handoff('r1')
  for (let i = 0; i < 3; i++) {
    d.test('pass')
    d.review([finding(`F${i}`)])
    d.dispose([{ findingId: `F${i}`, action: 'fixed' }], `r1-${i}-fix`)
    d.test('fail')
    d.handoff(`r1-${i}-correction`)
  }
  const architect = d.assign('ARCHITECT')
  d.reply(architect, d.s.candidate, { kind: 'decision', outcome: 'abandon', reason: 'the approach cannot meet AC2' })
  assert.equal(canClose(d.s), true)
  assert.match(mergeCheck(d.s, d.s.candidate).reason, /abandoned/)
})

test('a closed ticket takes no new work', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  d.review([])
  const r = d.send({ type: 'assign', role: 'DEVELOPER', requestId: 'late', assignmentId: 'late', nonce: 'late' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /closed/)
})

test('replaying the recorded events rebuilds the same state', () => {
  const d = driver()
  d.handoff('r1')
  d.test('pass')
  d.review([finding('F1')])
  d.send({ type: 'report', assignmentId: 'bogus', ticket: 'afox-1', attempt: 1, nonce: 'x', revision: 'r1', body: {} })
  d.dispose([{ findingId: 'F1', action: 'fixed' }], 'r2')
  const rebuilt = replay(createTicket({ ticket: 'afox-1', attempt: 1, criteria: CRITERIA }), d.s.events)
  assert.deepEqual(rebuilt, d.s)
})

test('apply never modifies the state it is given', () => {
  const s0 = createTicket({ ticket: 'afox-1', criteria: CRITERIA })
  const copy = structuredClone(s0)
  apply(s0, { type: 'assign', role: 'DEVELOPER', requestId: 'r', assignmentId: 'a', nonce: 'n' })
  assert.deepEqual(s0, copy)
})
