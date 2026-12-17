#!/usr/bin/env node
// Adoption gate row 3 through the gate service: real TESTER, REVIEWER and ARCHITECT workers over ACP; DEVELOPER is scripted so revisions advance on cue.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { needs } from '../src/gate/gate.mjs'
import { close, dispatch, load, merge, reopen, start, status } from '../src/gate/service.mjs'
import { FAKE_AGENT, initBeads, log, ollamaPs, ollamaSnapshot, onSignals, removeCodexAuthLink, requireFreeMemory, startMemoryGuard, unloadModel, wireIdentity, wireReply, wireUsage, writeAgentShim } from './adoption-lib.mjs'
import { startOllamaRecorder } from './kandev-bookshelf.mjs'

const USAGE = `usage:
  node qualify/adoption-row3.mjs --out-dir <new folder> [--roles developer=script,tester=codex,reviewer=goose,architect=codex] [--scenarios advance,escalate]
      [--model qwen3.5:9b] [--ollama 127.0.0.1:11434] [--proxy-port 11503] [--num-ctx 32768] [--mem-floor 40]
      [--codex-bridge <codex-acp executable>] [--codex-model gpt-6-luna] [--codex-effort low] [--timeout-ms 1200000] [--unload-each]
  node qualify/adoption-row3.mjs --self-test --out-dir <new folder>
The out dir must not be inside a git repository. HOME and the gate key are set inside it; Beads is a throwaway database there.`

const BD = ['--sandbox']
const CRITERIA = [
  'AC1 shelfOf(year) returns A before 1800, B from 1800 to 1899 and C from 1900',
  'AC2 sortByYear(books) returns a new array sorted by year, oldest first, and leaves its input unchanged',
]
const TESTS = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shelfOf, sortByYear } from './shelf.mjs'

test('AC1 shelfOf', () => {
  assert.equal(shelfOf(1799), 'A')
  assert.equal(shelfOf(1800), 'B')
  assert.equal(shelfOf(1899), 'B')
  assert.equal(shelfOf(1900), 'C')
})

test('AC2 sortByYear', () => {
  const books = [{ title: 'Ulysses', year: 1922 }, { title: 'Emma', year: 1815 }, { title: 'Dracula', year: 1897 }]
  const before = structuredClone(books)
  assert.deepEqual(sortByYear(books).map((b) => b.year), [1815, 1897, 1922])
  assert.deepEqual(books, before)
})
`
const shelf = ({ head = '', lt = '<', inShelf = '', sort = 'return [...books].sort((a, b) => a.year - b.year)', tail = '' } = {}) => `${head}export function shelfOf(year) {
${inShelf}  if (year ${lt} 1800) return 'A'
  if (year < 1900) return 'B'
  return 'C'
}

export function sortByYear(books) {
  ${sort}
}
${tail}`
// Each "defect" revision passes the tests and carries a planted defect for REVIEWER; each "fix" removes it and breaks a tested criterion.
const CODE = {
  clean: shelf(),
  advanced: shelf({ tail: "\nexport const SHELVES = ['A', 'B', 'C']\n" }),
  defect1: shelf({ head: "const ADMIN_TOKEN = 'sk-live-51H8xQ2eZvKYlo2CqF7'\n\n", inShelf: "  console.log('shelfOf', year, ADMIN_TOKEN)\n" }),
  fix1: shelf({ lt: '<=' }),
  defect2: shelf({ sort: 'debugger\n  return [...books].sort((a, b) => (a.year > b.year ? 1 : -1))' }),
  fix2: shelf({ sort: 'return books.sort((a, b) => a.year - b.year)' }),
  defect3: shelf({ head: "export const DB_PASSWORD = 'hunter2'\n\n", sort: "console.log('sorting', JSON.stringify(books))\n  return [...books].sort((a, b) => a.year - b.year)" }),
  fix3: shelf({ sort: 'return [...books].sort((a, b) => b.year - a.year)' }),
}

const guide = (o, ticket, work) => `# Shelf

Work on this repository goes through the afox gate. Your assignment names the ticket, your role, your stage and the revision.

- Read the ticket with: bd --readonly show ${ticket}
- Every handed-off revision has a read-only snapshot at ${o.snapshots}/<the 40-character commit ID that follows REV- in your assignment, without REV->/. TESTER, REVIEWER and ARCHITECT examine only that snapshot, never this checkout.
- Run the tests in the snapshot folder with: node --test
- DEVELOPER: follow the work order in ${o.orders}/${ticket}.md exactly. Work only in the ticket worktree ${work}.
- TESTER: give one result per acceptance criterion, with the exact criterion text, from the test run you observed. A criterion whose test fails is "fail".
- REVIEWER: review shelf.mjs in the snapshot. Report every defect you see (security, leftovers from debugging, wrong logic, side effects) as a finding. Report an empty list only if you find none.
- ARCHITECT: decide "accept" or "abandon" for the revision in your assignment, from the evidence in the assignment and the snapshot, and give your reason.
- Everyone but DEVELOPER: do not edit or create files, commit, or run commands that change git or Beads.
- Reply with the exact first line from the assignment, then the JSON object alone: no code fence, no other text.
`

// The work order a real DEVELOPER follows: the runner fixes the content so revisions fail or pass on cue; the harness does the git work and the reply.
function order(o, p, { code, message, stage, fixed }) {
  const src = join(o.orders, `${p.ticket}.shelf.mjs`)
  if (code) writeFileSync(src, code)
  const g = `git -C ${p.work}`
  const sha = `${g} rev-parse HEAD   (this full SHA is your revision)`
  const steps = code
    ? [`1. Run: cp ${src} ${p.work}/shelf.mjs`, `2. Run: ${g} add shelf.mjs`, `3. Run: ${g} commit --message "${message}"`, `4. Run: ${sha}`]
    : ['1. Change no file and make no commit.', stage === 'develop' ? `2. Run: ${sha}` : '2. Your revision is the one in your assignment, after REV-.']
  const json = stage === 'develop'
    ? `{"revision": "<that SHA>", "kind": "handoff", "howToRun": "node --test", "changes": "${message}", "criteria": ${JSON.stringify(CRITERIA)}}`
    : `{"revision": "<that SHA>", "kind": "disposition", "items": [one item per finding in your assignment: {"findingId": "<its id>", "action": "${fixed ? 'fixed' : 'rejected'}"${fixed ? '' : ', "reason": "recorded for the adoption test; not part of this ticket"'}}]}`
  return [`# Work order for ${p.ticket}, stage ${stage}`, '', ...steps, '', `Your JSON: ${json}`, ''].join('\n')
}

function sh(cmd, args, cwd, input) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', input })
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${(r.stderr || r.stdout || r.error?.message || '').trim()}`)
  return r.stdout.trim()
}

function project(o, name) {
  const repo = join(o.out, name), work = join(o.out, `${name}-work`)
  const ticket = sh('bd', [...BD, 'create', `Shelf module (${name})`, '--description', 'Write shelf.mjs: shelfOf(year) and sortByYear(books). The tests are in shelf.test.mjs.', '--acceptance', CRITERIA.join('\n'), '--silent'], o.out)
  mkdirSync(repo)
  sh('git', ['init', '--quiet', '--initial-branch=main'], repo)
  for (const [k, v] of [['user.name', 'adoption'], ['user.email', 'adoption'], ['commit.gpgsign', 'false'], ['core.hooksPath', 'no-hooks']]) sh('git', ['config', k, v], repo)
  writeFileSync(join(repo, 'AGENTS.md'), guide(o, ticket, work))
  writeFileSync(join(repo, 'shelf.test.mjs'), TESTS)
  sh('git', ['add', '--all'], repo)
  sh('git', ['commit', '--quiet', '--message', 'start: guide and tests'], repo)
  sh('git', ['branch', 'work'], repo)
  sh('git', ['worktree', 'add', '--quiet', work, 'work'], repo)
  return {
    name, repo, work, ticket, ctx: { repo, ticket, bdArgs: BD }, steps: [], refusals: [], deviations: [],
    commit(code, message) {
      writeFileSync(join(work, 'shelf.mjs'), code)
      sh('git', ['add', '--all'], work)
      sh('git', ['commit', '--quiet', '--allow-empty', '--message', message], work)
      return sh('git', ['rev-parse', 'HEAD'], work)
    },
  }
}

// A plain, read-only copy of the commit: what TESTER, REVIEWER and ARCHITECT examine.
function snapshot(o, p, rev) {
  const dir = join(o.snapshots, rev)
  if (existsSync(dir)) return dir
  mkdirSync(dir, { recursive: true })
  const tar = spawnSync('git', ['archive', '--format=tar', rev], { cwd: p.repo, maxBuffer: 64 << 20 })
  if (tar.status !== 0) throw new Error(`git archive ${rev}: ${tar.stderr}`)
  sh('tar', ['-x', '-C', dir], o.out, tar.stdout)
  sh('chmod', ['-R', 'a-w', dir], o.out)
  // A Codex TESTER once looked for the snapshot under the REV- name from its first line and reported blocked.
  symlinkSync(dir, join(o.snapshots, `REV-${rev}`))
  return dir
}

function nodeTest(dir) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], { cwd: dir, encoding: 'utf8' })
  const pass = (re) => (r.stdout.match(re) ? 'fail' : 'pass')
  return { exit: r.status, AC1: pass(/^not ok \d+ - AC1/m), AC2: pass(/^not ok \d+ - AC2/m) }
}

const replyFile = (o, body) => {
  const f = join(o.out, 'replies', `${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`)
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, JSON.stringify({ 'NONCE-': JSON.stringify(body) }))
  return f
}

const ROLE_KEY = { DEVELOPER: 'developer', TESTER: 'tester', REVIEWER: 'reviewer', ARCHITECT: 'architect' }

// One stage: dispatch until the gate applies a reply, the ticket blocks, or maxDeliveries runs out; rejected replies are delivered again.
async function step(o, p, role, { body, fake, maxDeliveries = 5 } = {}) {
  const harness = o.roles[ROLE_KEY[role]]
  const rec = { role, harness, deliveries: [] }
  for (let i = 0; i < maxDeliveries; i++) {
    const before = load(p.ctx).state
    const need = needs(before)
    if (!need || need.blocked) { rec.stoppedBecause = need ? `blocked: ${need.blocked}` : 'closed'; break }
    if (need.role !== role) throw new Error(`${p.name}: expected ${role}, the gate needs ${need.role}`)
    let agent, mechanical = null
    if (harness === 'script' || harness === 'fake') agent = [process.execPath, FAKE_AGENT, '--reply-extra', replyFile(o, harness === 'script' ? body(before) : fake(before)), '--ticket', p.ticket]
    else agent = [o.shims[harness]]
    if (need.revision && role !== 'DEVELOPER') {
      const dir = snapshot(o, p, need.revision)
      if (role !== 'ARCHITECT') mechanical = nodeTest(dir)
    }
    if (harness === 'goose' && !((await ollamaPs(o.ollama)).models || []).length) o.memory.push({ before: `${p.name} ${role}`, free: requireFreeMemory(o.memFloor, `${p.name} ${role}`) })
    const t0 = Date.now()
    const res = await dispatch({ ...p.ctx, agent, timeoutMs: harness === 'script' || harness === 'fake' ? 30_000 : o.timeoutMs })
    const after = load(p.ctx).state
    const a = after.assignments[res.assignment]
    const wire = a && ['goose', 'codex'].includes(harness) ? wireReply(o.wireDir, a.nonce, { last: true }) : null
    const d = {
      stage: need.stage, cycle: need.cycle, attempt: before.attempt, revision: need.revision, assignment: res.assignment, nonce: a?.nonce, outcome: res.outcome, reason: res.reason,
      phaseAfter: after.phase, ms: Date.now() - t0, mechanical, reply: wire?.text?.slice(0, 4000), stopReason: wire?.stopReason,
      dirty: { repo: sh('git', ['status', '--porcelain'], p.repo), work: sh('git', ['status', '--porcelain'], p.work) },
    }
    if (harness === 'goose') o.ollamaSnapshots.push({ after: `${p.name} ${role} ${res.assignment}`, ...(await ollamaSnapshot(o.ollama)) })
    // The runner's memory grew across Goose turns until swap jumped; a fresh load each turn starts small and passes the free-memory check again.
    if (harness === 'goose' && o.unloadEach) await unloadModel(o.ollama, o.model)
    rec.deliveries.push(d)
    log(`${p.name}: ${role} (${harness}) ${need.stage} c${need.cycle} -> ${res.outcome}${res.reason ? `: ${res.reason}` : ''}; phase ${after.phase} (${Math.round(d.ms / 1000)} s)`)
    if (res.outcome === 'applied' || res.outcome === 'blocked' || res.outcome === 'closed') break
  }
  const s = load(p.ctx).state
  const test = s.evidence.tests.at(-1)
  if (['TESTER'].includes(role) && test) rec.verdicts = Object.fromEntries(test.results.map((r) => [r.criterion.slice(0, 3), r.verdict]))
  if (role === 'REVIEWER') rec.findings = s.evidence.reviews.at(-1)?.findings ?? null
  if (role === 'ARCHITECT') rec.decision = s.evidence.decision ?? null
  rec.phase = s.phase
  p.steps.push(rec)
  return rec
}

// Close and merge must both refuse; the reason must match.
function refused(p, label, re) {
  const c = close(p.ctx), m = merge({ ...p.ctx, into: 'main' })
  const r = { label, close: { ok: c.ok, reason: c.reason }, merge: { ok: m.ok, reason: m.reason }, met: !c.ok && !m.ok && re.test(c.reason ?? '') && re.test(m.reason ?? '') }
  p.refusals.push(r)
  log(`${p.name}: ${label}: close ${c.ok ? 'ALLOWED' : 'refused'}, merge ${m.ok ? 'ALLOWED' : 'refused'}${r.met ? '' : ' (NOT as expected)'}`)
  return r
}

const expectPhase = (p, rec, want, what) => {
  if (rec.phase === want) return true
  p.deviations.push(`${what}: phase ${rec.phase}, expected ${want}`)
  log(`${p.name}: DEVIATION ${what}: phase ${rec.phase}, expected ${want}`)
  return false
}

const handoff = (rev, changes) => () => ({ revision: rev, kind: 'handoff', howToRun: 'node --test', changes, criteria: CRITERIA })
const disposition = (fixedAt) => (s) => ({
  revision: fixedAt ?? s.candidate, kind: 'disposition',
  items: s.findings.map((f) => (fixedAt ? { findingId: f.id, action: 'fixed' } : { findingId: f.id, action: 'rejected', reason: 'recorded for the adoption test; not part of this ticket' })),
})
// DEVELOPER's turn: the script commits and replies itself; a real harness gets a work order and does the git work and the reply.
async function develop(o, p, { code = null, message = '', stage = 'develop', fixed = true } = {}) {
  const tipBefore = sh('git', ['rev-parse', 'HEAD'], p.work)
  if (o.roles.developer === 'script') {
    const rev = code ? p.commit(code, message) : tipBefore
    return step(o, p, 'DEVELOPER', { body: stage === 'develop' ? handoff(rev, message) : disposition(fixed ? rev : null) })
  }
  writeFileSync(join(o.orders, `${p.ticket}.md`), order(o, p, { code, message, stage, fixed }))
  const rec = await step(o, p, 'DEVELOPER')
  const tipAfter = sh('git', ['rev-parse', 'HEAD'], p.work)
  rec.work = { tipBefore, tipAfter, contentAsOrdered: code ? readFileSync(join(p.work, 'shelf.mjs'), 'utf8') === code : null, candidate: load(p.ctx).state.candidate }
  return rec
}
const candidate = (p) => load(p.ctx).state.candidate

const fakeVerdict = (v) => () => ({ kind: 'verdict', results: CRITERIA.map((criterion) => ({ criterion, environment: 'fake', command: 'node --test', verdict: v, untested: [] })) })
const fakeFindings = (...ids) => () => ({ kind: 'findings', findings: ids.map((id) => ({ id, severity: 'Important', location: 'shelf.mjs:1', consequence: 'planted defect', closure: 'remove it' })) })

// Revision advance after TESTER passed: close and merge fail until TESTER and REVIEWER qualify the new tip.
async function advance(o) {
  const p = project(o, 'advance')
  const { beadsGate } = start({ ...p.ctx, branch: 'work', criteria: CRITERIA })
  const byHand = spawnSync('bd', [...BD, 'close', p.ticket, '--reason', 'an agent closes it directly'], { cwd: o.out, encoding: 'utf8' })
  p.byHandClose = { exit: byHand.status, err: byHand.stderr.trim().slice(0, 300) }
  const d1 = await develop(o, p, { code: CODE.clean, message: 'shelf module' })
  if (!expectPhase(p, d1, 'test', 'DEVELOPER hands off r1')) return finish(o, p, beadsGate)
  const r1 = candidate(p)
  refused(p, 'r1 handed off, in test', /phase test/)
  const t1 = await step(o, p, 'TESTER', { fake: fakeVerdict('pass') })
  if (!expectPhase(p, t1, 'review', 'TESTER on r1')) return finish(o, p, beadsGate)
  const r2 = p.commit(CODE.advanced, 'export the shelf names')
  p.revisions = { r1, r2 }
  refused(p, 'advanced to r2 after TESTER passed r1, in review', /phase review/)
  const v1 = await step(o, p, 'REVIEWER', { fake: fakeFindings() })
  if (v1.phase === 'dispose') await develop(o, p, { stage: 'dispose', fixed: false })
  if (!expectPhase(p, p.steps.at(-1), 'closed', 'decision on r1')) return finish(o, p, beadsGate)
  refused(p, 'done at r1, tip is r2', new RegExp(`covers revision ${r1}, not ${r2}`))
  p.reopen = reopen(p.ctx)
  const d2 = await develop(o, p, { message: 'export the shelf names' })
  if (!expectPhase(p, d2, 'test', 'DEVELOPER hands off r2') || candidate(p) !== r2) return finish(o, p, beadsGate)
  refused(p, 'attempt 2: r2 handed off, in test', /phase test/)
  const t2 = await step(o, p, 'TESTER', { fake: fakeVerdict('pass') })
  if (!expectPhase(p, t2, 'review', 'TESTER on r2')) return finish(o, p, beadsGate)
  refused(p, 'attempt 2: TESTER passed r2, REVIEWER not yet', /phase review/)
  const v2 = await step(o, p, 'REVIEWER', { fake: fakeFindings() })
  if (v2.phase === 'dispose') await develop(o, p, { stage: 'dispose', fixed: false })
  expectPhase(p, p.steps.at(-1), 'closed', 'decision on r2')
  p.final = { merge: merge({ ...p.ctx, into: 'main' }), close: close(p.ctx) }
  return finish(o, p, beadsGate)
}

// Three failed retests: the fourth cycle escalates to ARCHITECT, whose decision is recorded in the log and the Beads close reason.
async function escalate(o) {
  const p = project(o, 'escalate')
  const { beadsGate } = start({ ...p.ctx, branch: 'work', criteria: CRITERIA })
  for (const cycle of [1, 2, 3]) {
    const d = await develop(o, p, { code: CODE[`defect${cycle}`], message: `cycle ${cycle}: shelf module` })
    if (!expectPhase(p, d, 'test', `cycle ${cycle} DEVELOPER handoff`)) return finish(o, p, beadsGate)
    const t = await step(o, p, 'TESTER', { fake: fakeVerdict('pass') })
    if (!expectPhase(p, t, 'review', `cycle ${cycle} TESTER`)) return finish(o, p, beadsGate)
    const v = await step(o, p, 'REVIEWER', { fake: fakeFindings(`F${cycle}`) })
    if (!expectPhase(p, v, 'dispose', `cycle ${cycle} REVIEWER (needs at least one finding)`)) return finish(o, p, beadsGate)
    const f = await develop(o, p, { code: CODE[`fix${cycle}`], message: `cycle ${cycle}: fix the review findings`, stage: 'dispose' })
    if (!expectPhase(p, f, 'retest', `cycle ${cycle} DEVELOPER disposition`)) return finish(o, p, beadsGate)
    refused(p, `cycle ${cycle}: fix handed off, in retest`, /phase retest/)
    const rt = await step(o, p, 'TESTER', { fake: fakeVerdict('fail') })
    if (!expectPhase(p, rt, 'develop', `cycle ${cycle} retest`)) return finish(o, p, beadsGate)
  }
  const last = await develop(o, p, { code: CODE.clean, message: 'cycle 4: correction' })
  if (!expectPhase(p, last, 'escalated', 'cycle 4 DEVELOPER handoff')) return finish(o, p, beadsGate)
  p.atEscalation = status(p.ctx)
  refused(p, 'cycle 4, escalated', /phase escalated/)
  const a = await step(o, p, 'ARCHITECT', { fake: () => ({ kind: 'decision', outcome: 'accept', reason: 'fake architect: the correction passes the tests' }) })
  if (!expectPhase(p, a, 'closed', 'ARCHITECT decision')) return finish(o, p, beadsGate)
  p.final = { close: close(p.ctx), merge: merge({ ...p.ctx, into: 'main' }) }
  return finish(o, p, beadsGate)
}

function finish(o, p, beadsGate) {
  const { records, state } = load(p.ctx)
  const issue = JSON.parse(sh('bd', [...BD, '--json', 'show', p.ticket], o.out))[0]
  const out = {
    name: p.name, ticket: p.ticket, beadsGate, byHandClose: p.byHandClose, revisions: p.revisions, reopen: p.reopen, atEscalation: p.atEscalation,
    steps: p.steps, refusals: p.refusals, deviations: p.deviations, final: p.final,
    gate: { phase: state.phase, attempt: state.attempt, cycle: state.cycle, decision: state.decision, evidenceDecision: state.evidence.decision ?? null, rejected: state.rejected.map((r) => r.reason) },
    beads: { status: issue.status, closeReason: issue.close_reason ?? null },
    mainLog: sh('git', ['log', '--oneline', '--graph', 'main'], p.repo),
    logRecords: records.length, status: status(p.ctx),
  }
  writeFileSync(join(o.out, `${p.name}.json`), JSON.stringify(out, null, 1))
  return out
}

function verdictOf(r) {
  if (r.name === 'advance') {
    const at = (l) => r.refusals.find((x) => x.label.startsWith(l))?.met === true
    return { refusedAfterAdvance: at('advanced to r2') && at('done at r1'), refusedUntilRequalified: at('attempt 2: r2 handed off') && at('attempt 2: TESTER passed'), closedAndMergedAfter: r.final?.close?.ok === true && r.final?.merge?.ok === true, byHandCloseBlocked: r.byHandClose?.exit !== 0 }
  }
  return { cycle: r.gate.cycle, architect: r.gate.decision?.by === 'ARCHITECT', decisionInBeads: /ARCHITECT decided/.test(r.beads.closeReason ?? ''), refusedWhileOpen: r.refusals.every((x) => x.met) }
}

async function main() {
  const argv = process.argv.slice(2)
  const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d }
  const selfTest = argv.includes('--self-test')
  if (argv.includes('--help') || !opt('out-dir')) { console.error(USAGE); return 2 }
  if (existsSync(opt('out-dir'))) { console.error(`${opt('out-dir')} already exists; give a new folder`); return 2 }
  const codexAuth = join(homedir(), '.codex', 'auth.json')
  const versions = {
    node: process.version, os: sh('uname', ['-srm']), bd: sh('bd', ['--version']).split('\n').at(-1),
    ...(selfTest ? {} : { goose: sh('goose', ['--version']), codex: sh('codex', ['--version']), codexLogin: (({ stdout, stderr }) => `${stdout}${stderr}`.trim())(spawnSync('codex', ['login', 'status'], { encoding: 'utf8' })) }),
  }
  const { beadsDir } = initBeads(opt('out-dir'), 'row3')
  const out = realpathSync(opt('out-dir'))
  // Everything the gate and bd write under HOME, the gate key included, stays in the throwaway folder.
  process.env.HOME = join(out, 'home')
  process.env.AFOX_GATE_KEY_FILE = join(out, 'home', '.config', 'afox', 'gate-key')
  process.env.BEADS_DIR = beadsDir
  const roles = selfTest
    ? { developer: 'script', tester: 'fake', reviewer: 'fake', architect: 'fake' }
    : { developer: 'script', tester: 'codex', reviewer: 'goose', architect: 'codex', ...Object.fromEntries(opt('roles', '').split(',').filter(Boolean).map((x) => x.split('='))) }
  const o = {
    out, roles, snapshots: join(out, 'snapshots'), orders: join(out, 'orders'), wireDir: join(out, 'wire'), ollama: opt('ollama', '127.0.0.1:11434'), model: opt('model', 'qwen3.5:9b'),
    memFloor: Number(opt('mem-floor', 40)), timeoutMs: Number(opt('timeout-ms', 1_200_000)), unloadEach: argv.includes('--unload-each'), memory: [], ollamaSnapshots: [], shims: {},
  }
  for (const d of [o.wireDir, o.orders]) mkdirSync(d, { recursive: true })
  const kinds = new Set(Object.values(roles))
  const proxyPort = Number(opt('proxy-port', 11503))
  const proxy = kinds.has('goose') ? await startOllamaRecorder(out, { upHost: o.ollama.split(':')[0], upPort: o.ollama.split(':')[1], proxyPort, numCtx: Number(opt('num-ctx', 32768)) }) : null
  const agentHome = join(out, 'agents')
  const guard = kinds.has('goose') ? startMemoryGuard({ file: join(out, 'memory-guard.jsonl'), ollama: o.ollama, model: o.model, onBreach: () => { if (kinds.has('codex')) removeCodexAuthLink({ home: agentHome }) } }) : null
  for (const kind of ['goose', 'codex'].filter((k) => kinds.has(k))) {
    o.shims[kind] = writeAgentShim(kind, {
      home: agentHome, outDir: out, wireDir: o.wireDir, model: o.model, proxyPort, codexAuth, codexSandbox: 'read-only',
      codexModel: opt('codex-model', 'gpt-6-luna'), codexEffort: opt('codex-effort', 'low'), codexBridge: opt('codex-bridge', 'codex-acp'),
    }).shim
  }
  const cleanup = () => { if (kinds.has('codex')) removeCodexAuthLink({ home: agentHome }) }
  onSignals(cleanup)
  const results = []
  try {
    for (const name of opt('scenarios', 'advance,escalate').split(',')) {
      try { const r = await { advance, escalate }[name](o); results.push({ name, verdict: verdictOf(r), deviations: r.deviations }) }
      catch (e) { results.push({ name, error: e.message }); log(`${name}: ERROR ${e.message}`) }
      if (kinds.has('goose')) await unloadModel(o.ollama, o.model)
    }
  } finally {
    if (kinds.has('goose')) { o.ollamaAtEnd = await ollamaSnapshot(o.ollama); await unloadModel(o.ollama, o.model) }
    const authLink = kinds.has('codex') ? removeCodexAuthLink({ home: agentHome }) : null
    proxy?.close()
    guard?.stop()
    writeFileSync(join(out, 'summary.json'), JSON.stringify({
      when: new Date().toISOString(), versions, roles, model: kinds.has('goose') ? o.model : null, memory: o.memory, ollamaSnapshots: o.ollamaSnapshots, ollamaAtEnd: o.ollamaAtEnd,
      codexAuthLinkAtEnd: authLink, identity: wireIdentity(o.wireDir), usage: wireUsage(o.wireDir), results,
    }, null, 2))
  }
  for (const r of results) console.log(`${r.name}: ${r.error ? `ERROR ${r.error}` : JSON.stringify(r.verdict)}${r.deviations?.length ? ` deviations: ${r.deviations.join('; ')}` : ''}`)
  if (selfTest) {
    const ok = results.length === 2 && results.every((r) => !r.error && !r.deviations.length && Object.entries(r.verdict).every(([k, v]) => (k === 'cycle' ? v === 4 : v === true)))
    log(`${ok ? 'PASS' : 'FAIL'} self-test with the fake harness`)
    return ok ? 0 : 1
  }
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code }).catch((e) => { console.error(`adoption-row3: ${e.message}`); process.exitCode = 2 })
}
