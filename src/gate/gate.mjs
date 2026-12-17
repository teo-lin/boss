// afox's ticket gate: the README's merge gate (functional spec 13) as a pure state
// machine. No I/O: the coordinator persists the events, and replay() rebuilds the
// state after a restart.
//
// The gate, as specified:
//   1. DEVELOPER hands off a revision. TESTER tests it.
//   2. All green, and REVIEWER reviews. Not before.
//   3. DEVELOPER disposes of every finding: fixed, follow-up filed, or rejected.
//   4. A fix produces a new revision, and TESTER retests it. (No fix, no new revision:
//      the evidence is still current and the cycle settles.)
//   5. A failed retest, then a correction: a new review cycle starts.
//   6. The fourth cycle goes to ARCHITECT, who settles the ticket.
//   7. The ticket closes only at a terminal decision, bound to one revision.
//
// Reply matching: every result names the ticket, attempt, assignment, nonce and
// revision. A result that doesn't match is rejected and recorded, never applied, so a
// plausible reply from the wrong turn, an old owner or an old revision cannot advance
// the ticket.

export const POLICY = Object.freeze({
  version: 2,
  escalateAtCycle: 4,
  retryLimit: 2, // reassignments of one assignment; the next one parks the ticket as blocked
  rejectLimit: 3, // rejected replies after which the coordinator treats a worker as lost
  cancelLimit: 3, // cancelled turns of one assignment after which the coordinator treats it as lost
  severities: ['Critical', 'Important', 'Minor', 'Nitpick'],
  dispositions: ['fixed', 'follow-up', 'rejected'],
  verdicts: ['pass', 'fail', 'blocked'],
})

// Who acts in each phase, and under which stage name their assignment runs.
const STAGE = {
  develop: { role: 'DEVELOPER', stage: 'develop' },
  test: { role: 'TESTER', stage: 'test' },
  review: { role: 'REVIEWER', stage: 'review' },
  dispose: { role: 'DEVELOPER', stage: 'dispose' },
  retest: { role: 'TESTER', stage: 'retest' },
  escalated: { role: 'ARCHITECT', stage: 'settle' },
}

export function createTicket({ ticket, attempt = 1, criteria, policy = POLICY }) {
  if (!ticket) throw new Error('ticket is required')
  if (!Array.isArray(criteria) || criteria.length === 0) throw new Error('at least one acceptance criterion is required')
  return {
    ticket,
    attempt,
    criteria: [...criteria],
    policy: { ...policy },
    phase: 'develop',
    cycle: 1,
    newCycleOnHandoff: false, // set by a failed retest: the correction starts the next cycle
    candidate: null, // the revision under test, review or decision
    assignments: {},
    findings: [], // the current review round's findings
    evidence: { handoffs: [], tests: [], reviews: [], dispositions: [], invalidated: [] },
    blocked: null,
    decision: null,
    rejected: [],
    events: [],
  }
}

// Apply one event; returns { state, ok, reason?, assignment?, repeated? }. The input
// state is not modified. Rejections are recorded in state.rejected.
export function apply(state, event) {
  const s = structuredClone(state)
  s.events.push(event)
  const handler = HANDLERS[event?.type]
  const result = handler ? handler(s, event) : reject(s, event, `unknown event type ${event?.type}`)
  return { state: s, ...result }
}

export const replay = (initial, events) => events.reduce((s, e) => apply(s, e).state, initial)

// What the coordinator should do next: which role to assign, at which revision.
export function needs(s) {
  if (s.phase === 'closed') return null
  if (s.phase === 'blocked') return { blocked: s.blocked.reason }
  const { role, stage } = STAGE[s.phase]
  const waiting = open(s, stage).map((a) => a.id)
  return { role, stage, revision: s.candidate, cycle: s.cycle, waitingOn: waiting }
}

export const canClose = (s) => s.phase === 'closed'

// The merge check: only a revision with a terminal "done" decision passes.
export function mergeCheck(s, revision) {
  if (s.phase !== 'closed') return { ok: false, reason: `the gate has not reached a decision (phase ${s.phase})` }
  if (s.decision.outcome !== 'done') return { ok: false, reason: `the ticket was ${s.decision.outcome}` }
  if (s.decision.revision !== revision) return { ok: false, reason: `the decision covers revision ${s.decision.revision}, not ${revision}` }
  return { ok: true }
}

// --- internals --------------------------------------------------------------------
function reject(s, event, reason) {
  s.rejected.push({ event, reason })
  return { ok: false, reason }
}

const open = (s, stage) => Object.values(s.assignments).filter((a) => a.status === 'open' && (!stage || a.stage === stage))

// Move to a phase; open assignments for any other stage can no longer report.
function enter(s, phase) {
  s.phase = phase
  const keep = STAGE[phase]?.stage
  for (const a of open(s)) if (a.stage !== keep) a.status = 'superseded'
}

function close(s, outcome, by) {
  s.decision = { outcome, revision: s.candidate, by, cycle: s.cycle }
  enter(s, 'closed')
  return { ok: true }
}

const text = (v) => typeof v === 'string' && v.trim() !== ''

// --- events ---------------------------------------------------------------------
const HANDLERS = {
  // { requestId, assignmentId, role, nonce, additional? }: allocate a worker for the
  // current stage. Repeating a request returns the same assignment instead of paying
  // for another worker; a second reviewer must be asked for explicitly.
  assign(s, e) {
    const prior = Object.values(s.assignments).find((a) => a.requestId === e.requestId)
    if (e.requestId && prior) {
      if (prior.role !== e.role) return reject(s, e, `request ${e.requestId} was for ${prior.role}, not ${e.role}`)
      return { ok: true, assignment: prior, repeated: true }
    }
    if (s.phase === 'closed') return reject(s, e, 'the ticket is closed')
    if (s.phase === 'blocked') return reject(s, e, `the ticket is blocked: ${s.blocked.reason}`)
    if (!text(e.requestId) || !text(e.assignmentId) || !text(e.nonce)) return reject(s, e, 'requestId, assignmentId and nonce are required')
    if (s.assignments[e.assignmentId]) return reject(s, e, `assignment id ${e.assignmentId} is already used`)
    const { role, stage } = STAGE[s.phase]
    if (e.role !== role) return reject(s, e, `${s.phase} needs ${role}, not ${e.role}`)
    const busy = open(s, stage)
    if (busy.length && !e.additional) return reject(s, e, `${stage} is already assigned (${busy.map((a) => a.id).join(', ')}); a second ${role} needs additional: true`)
    if (e.additional && stage !== 'review') return reject(s, e, 'only review takes an additional assignee')
    const a = { id: e.assignmentId, requestId: e.requestId, role, stage, revision: s.candidate, nonce: e.nonce, generation: 1, status: 'open' }
    s.assignments[a.id] = a
    return { ok: true, assignment: a }
  },

  // { assignmentId, newAssignmentId, nonce }: hand the same work to a new owner, after a
  // cancel or a lost worker. The old owner's late result can no longer advance the ticket.
  reassign(s, e) {
    const old = s.assignments[e.assignmentId]
    if (!old) return reject(s, e, `unknown assignment ${e.assignmentId}`)
    if (old.status !== 'open') return reject(s, e, `assignment ${old.id} is ${old.status}`)
    if (!text(e.newAssignmentId) || !text(e.nonce)) return reject(s, e, 'newAssignmentId and nonce are required')
    if (s.assignments[e.newAssignmentId]) return reject(s, e, `assignment id ${e.newAssignmentId} is already used`)
    old.status = 'superseded'
    if (old.generation > s.policy.retryLimit) {
      s.blocked = { reason: `retry limit: ${old.stage} lost ${old.generation} owners`, resume: s.phase }
      enter(s, 'blocked')
      return { ok: true, blocked: true }
    }
    const { earlierNonces, ...kept } = old // the new owner's nonces start afresh
    const a = { ...kept, id: e.newAssignmentId, requestId: `${old.requestId}#${old.generation + 1}`, nonce: e.nonce, generation: old.generation + 1, status: 'open', supersedes: old.id }
    s.assignments[a.id] = a
    return { ok: true, assignment: a }
  },

  // { assignmentId, nonce }: the same work again under a new nonce, so a late reply to an earlier delivery no longer matches.
  redeliver(s, e) {
    const a = s.assignments[e.assignmentId]
    if (!a) return reject(s, e, `unknown assignment ${e.assignmentId}`)
    if (a.status !== 'open') return reject(s, e, `assignment ${a.id} is ${a.status}`)
    if (!text(e.nonce)) return reject(s, e, 'nonce is required')
    const used = Object.values(s.assignments).some((b) => b.nonce === e.nonce || b.earlierNonces?.includes(e.nonce))
    if (used) return reject(s, e, `nonce ${e.nonce} was already used`)
    a.earlierNonces = [...(a.earlierNonces ?? []), a.nonce]
    a.nonce = e.nonce
    return { ok: true, assignment: a }
  },

  // { revision }: the working tree moved off the candidate outside a handoff. Evidence
  // in progress no longer describes the code, so the stage is abandoned. Under the
  // default snapshot isolation the coordinator never sends this. ARCHITECT's decision
  // binds to its revision anyway, so an edit while escalated changes nothing here; the
  // merge check rejects the edited revision.
  edit(s, e) {
    if (!['test', 'review', 'retest'].includes(s.phase) || e.revision === s.candidate) return { ok: true }
    s.evidence.invalidated.push({ from: s.candidate, to: e.revision, phase: s.phase })
    enter(s, 'develop')
    return { ok: true }
  },

  unblock(s, e) {
    if (s.phase !== 'blocked') return reject(s, e, 'the ticket is not blocked')
    const resume = s.blocked.resume
    s.blocked = null
    enter(s, resume)
    return { ok: true }
  },

  // { assignmentId, ticket, attempt, nonce, revision, body }: a worker's result.
  report(s, e) {
    const a = s.assignments[e.assignmentId]
    if (!a) return reject(s, e, `unknown assignment ${e.assignmentId}`)
    if (e.delivery !== undefined && e.delivery !== e.assignmentId) return reject(s, e, `the reply names assignment ${e.assignmentId}, but it came back from the delivery of ${e.delivery}`)
    if (e.ticket !== s.ticket || e.attempt !== s.attempt) return reject(s, e, `the reply names ${e.ticket} attempt ${e.attempt}; this gate holds ${s.ticket} attempt ${s.attempt}`)
    if (e.nonce !== a.nonce) return reject(s, e, `the nonce does not match assignment ${a.id}`)
    if (a.status === 'superseded') return reject(s, e, `assignment ${a.id} was superseded; its result cannot advance the ticket`)
    if (a.status === 'answered') return reject(s, e, `assignment ${a.id} was already answered`)
    if (a.revision !== s.candidate) return reject(s, e, `stale evidence: assignment ${a.id} was for revision ${a.revision}, the candidate is ${s.candidate}`)
    // Reviewing stages report on the revision they were given; DEVELOPER reports a new one.
    if (!['develop', 'dispose'].includes(a.stage) && e.revision !== a.revision) return reject(s, e, `the result is for revision ${e.revision}, assignment ${a.id} was for ${a.revision}`)
    const result = STAGES[a.stage](s, a, e)
    if (result.ok) a.status = 'answered'
    return result
  },
}

// --- stage results ----------------------------------------------------------------
const STAGES = {
  // body { kind: 'handoff', howToRun, changes, criteria }: DEVELOPER claims done at e.revision.
  develop(s, a, e) {
    const b = e.body || {}
    if (b.kind !== 'handoff') return reject(s, e, 'DEVELOPER must report a handoff')
    if (!text(e.revision)) return reject(s, e, 'a handoff names its revision')
    if (!text(b.howToRun) || !text(b.changes)) return reject(s, e, 'a handoff says how to run it and what changed')
    const unknown = (b.criteria || []).filter((c) => !s.criteria.includes(c))
    if (!Array.isArray(b.criteria) || b.criteria.length === 0 || unknown.length) return reject(s, e, `a handoff names the acceptance criteria it addresses${unknown.length ? `; unknown: ${unknown.join(', ')}` : ''}`)
    if (e.revision === s.candidate) return reject(s, e, `revision ${e.revision} was already handed off; a correction is a new revision`)
    s.candidate = e.revision
    s.evidence.handoffs.push({ revision: e.revision, assignment: a.id, ...b })
    if (s.newCycleOnHandoff) {
      s.newCycleOnHandoff = false
      s.cycle += 1
      if (s.cycle >= s.policy.escalateAtCycle) { enter(s, 'escalated'); return { ok: true } }
    }
    enter(s, 'test')
    return { ok: true }
  },

  // body { kind: 'verdict', results: [{ criterion, environment, command, verdict, untested, reason? }] }
  test: (s, a, e) => verdict(s, a, e, false),
  retest: (s, a, e) => verdict(s, a, e, true),

  // body { kind: 'findings', findings: [{ id, severity, location, consequence, closure }] }
  review(s, a, e) {
    const b = e.body || {}
    if (b.kind !== 'findings' || !Array.isArray(b.findings)) return reject(s, e, 'REVIEWER must report findings (an empty list if none)')
    for (const f of b.findings) {
      if (!text(f.id)) return reject(s, e, 'every finding has an id')
      if (!s.policy.severities.includes(f.severity)) return reject(s, e, `finding ${f.id}: severity must be one of ${s.policy.severities.join(', ')}`)
      if (!text(f.location) || !text(f.consequence) || !text(f.closure)) return reject(s, e, `finding ${f.id}: location, consequence and closure evidence are required`)
      if (s.findings.some((g) => g.id === f.id) || b.findings.filter((g) => g.id === f.id).length > 1) return reject(s, e, `finding id ${f.id} is already used in this review`)
    }
    s.findings.push(...b.findings.map((f) => ({ ...f, reviewer: a.id })))
    s.evidence.reviews.push({ revision: s.candidate, cycle: s.cycle, assignment: a.id, findings: b.findings })
    a.status = 'answered'
    if (open(s, 'review').length) return { ok: true } // a second reviewer is still working
    if (s.findings.length === 0) return close(s, 'done', 'normal cycle')
    enter(s, 'dispose')
    return { ok: true }
  },

  // body { kind: 'disposition', items: [{ findingId, action, ticket?, reason? }] }; e.revision
  // is the new revision if anything was fixed, else the reviewed one.
  dispose(s, a, e) {
    const b = e.body || {}
    if (b.kind !== 'disposition' || !Array.isArray(b.items)) return reject(s, e, 'DEVELOPER must report a disposition of the findings')
    for (const f of s.findings) {
      const items = b.items.filter((i) => i.findingId === f.id)
      if (items.length !== 1) return reject(s, e, `finding ${f.id} needs exactly one disposition`)
    }
    for (const i of b.items) {
      if (!s.findings.some((f) => f.id === i.findingId)) return reject(s, e, `no finding ${i.findingId} in this review`)
      if (!s.policy.dispositions.includes(i.action)) return reject(s, e, `finding ${i.findingId}: action must be one of ${s.policy.dispositions.join(', ')}`)
      if (i.action === 'follow-up' && !text(i.ticket)) return reject(s, e, `finding ${i.findingId}: a follow-up names the ticket filed or updated`)
      if (i.action === 'rejected' && !text(i.reason)) return reject(s, e, `finding ${i.findingId}: a rejection gives its reason`)
    }
    const fixed = b.items.some((i) => i.action === 'fixed')
    if (fixed && (!text(e.revision) || e.revision === s.candidate)) return reject(s, e, 'a fix produces a new revision, which must be retested')
    if (!fixed && e.revision !== s.candidate) return reject(s, e, `nothing was fixed, yet the revision moved from ${s.candidate} to ${e.revision}`)
    s.evidence.dispositions.push({ revision: e.revision, from: s.candidate, cycle: s.cycle, assignment: a.id, items: b.items })
    s.findings = []
    if (!fixed) return close(s, 'done', 'normal cycle')
    s.candidate = e.revision
    enter(s, 'retest')
    return { ok: true }
  },

  // body { kind: 'decision', outcome: 'accept' | 'abandon', reason }
  settle(s, a, e) {
    const b = e.body || {}
    if (b.kind !== 'decision' || !['accept', 'abandon'].includes(b.outcome) || !text(b.reason)) return reject(s, e, 'ARCHITECT reports a decision: accept or abandon, with a reason')
    s.evidence.decision = { revision: s.candidate, assignment: a.id, ...b }
    return close(s, b.outcome === 'accept' ? 'done' : 'abandoned', 'ARCHITECT')
  },
}

function verdict(s, a, e, isRetest) {
  const b = e.body || {}
  if (b.kind !== 'verdict' || !Array.isArray(b.results)) return reject(s, e, 'TESTER must report a verdict per acceptance criterion')
  const missing = s.criteria.filter((c) => b.results.filter((r) => r.criterion === c).length !== 1)
  if (missing.length) return reject(s, e, `incomplete verdict: each criterion needs exactly one result; check ${missing.join(', ')}`)
  for (const r of b.results) {
    if (!s.criteria.includes(r.criterion)) return reject(s, e, `unknown criterion ${r.criterion}`)
    if (!s.policy.verdicts.includes(r.verdict)) return reject(s, e, `${r.criterion}: verdict must be one of ${s.policy.verdicts.join(', ')}`)
    if (!text(r.environment) || !text(r.command) || !Array.isArray(r.untested)) return reject(s, e, `${r.criterion}: environment, command or observation, and untested cases are required`)
    if (r.verdict === 'blocked' && !text(r.reason)) return reject(s, e, `${r.criterion}: a blocked verdict gives its reason`)
  }
  s.evidence.tests.push({ revision: s.candidate, cycle: s.cycle, stage: a.stage, assignment: a.id, results: b.results })
  const blocked = b.results.filter((r) => r.verdict === 'blocked')
  if (blocked.length) {
    a.status = 'answered'
    s.blocked = { reason: blocked.map((r) => `${r.criterion}: ${r.reason}`).join('; '), resume: s.phase }
    enter(s, 'blocked')
    return { ok: true }
  }
  if (b.results.every((r) => r.verdict === 'pass')) {
    if (isRetest) return close(s, 'done', 'normal cycle')
    enter(s, 'review')
    return { ok: true }
  }
  if (isRetest) s.newCycleOnHandoff = true // the correction that follows starts a new cycle
  enter(s, 'develop')
  return { ok: true }
}
