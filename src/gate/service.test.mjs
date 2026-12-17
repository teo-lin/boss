// The gate service against the fake ACP agent, throwaway git repositories and a throwaway Beads database.
//   GATE_TEST_DIR=<scratch dir outside any git repository> node --test src/gate/service.test.mjs

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addReplayed, openWorker, startedAt } from './acp.mjs'
import { POLICY } from './gate.mjs'
import { anchor, brief, close, confirmAnchor, dispatch, ledger, load, logPath, logSession, merge, namedSession, ownerLive, parseReply, reap, record, reopen, replyIn, start, startWorker, stateOf, status } from './service.mjs'
import { loadFleet } from '../config/config.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FAKE = join(HERE, '..', '..', 'qualify', 'fake-acp-agent.mjs')
const SERVICE = join(HERE, 'service.mjs')
const BD = ['--sandbox']

mkdirSync(process.env.GATE_TEST_DIR || tmpdir(), { recursive: true })
const base = realpathSync(process.env.GATE_TEST_DIR || tmpdir())
// bd init writes and commits agent files into an enclosing git repository, so never run inside one.
if (spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: base }).status === 0) throw new Error(`refusing to run: ${base} is inside a git repository`)
const root = mkdtempSync(join(base, 'gate-service-'))
process.env.AFOX_GATE_KEY_FILE = join(root, 'gate-key')
process.env.HOME = join(root, 'home') // bd and git write under HOME; keep them in the throwaway folder
mkdirSync(process.env.HOME)
// After the HOME switch: a first bd run writes its machine id and config under HOME.
const hasBd = spawnSync('bd', ['--version']).status === 0
const skip = !hasBd && 'bd is not installed'

function sh(cmd, args, cwd, expectOk = true, env = process.env) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', env })
  if (expectOk) assert.equal(r.status, 0, `${cmd} ${args.join(' ')}: ${r.stderr}`)
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() }
}

const pause = (ms) => new Promise((res) => setTimeout(res, ms))
async function until(fn, ms, what) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await pause(100)) { const v = fn(); if (v) return v }
  throw new Error(`timed out waiting for ${what}`)
}
const exited = (child) => new Promise((res) => (child.exitCode !== null || child.signalCode !== null ? res() : child.once('exit', res)))
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

// A worker that ignores SIGTERM and stdin, with a child that ignores SIGTERM too; argv[2] gets the child's PID.
function stubborn(detached = false) {
  const script = join(root, detached ? 'stubborn-detached.cjs' : 'stubborn.cjs')
  writeFileSync(script, [
    "const { spawn } = require('node:child_process')",
    "process.on('SIGTERM', () => {})",
    `const c = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: 'ignore', detached: ${detached} })`,
    "require('node:fs').writeFileSync(process.argv[2], String(c.pid))",
    'setInterval(() => {}, 1000)',
  ].join('\n'))
  return script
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
const logged = (p, action) => load(ctx(p)).records.filter((r) => r.action === action)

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
  const pidFile = join(root, 'stubborn-child.pid')
  const t0 = Date.now()
  const r = await dispatch({ ...ctx(p), agent: [process.execPath, stubborn(), pidFile], timeoutMs: 1_000, killGraceMs: 500 })
  assert.equal(r.outcome, 'lost')
  assert.ok(Date.now() - t0 < 8_000, `took ${Date.now() - t0} ms`)
  const child = Number(await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8'), 10_000, 'the child PID file'))
  await until(() => !alive(child), 5_000, 'the child to stop')
})

test('a worker left running by a crashed afox is stopped by the next dispatch (POSIX)', { skip: skip || (process.platform === 'win32' && 'POSIX only') }, async () => {
  const p = project('leftover')
  begin(p)
  const r1 = p.commit()
  const helper = join(root, 'dispatch-helper.mjs')
  const agent = [process.execPath, stubborn(), join(root, 'leftover-child.pid')]
  writeFileSync(helper, `import { dispatch } from ${JSON.stringify(SERVICE)}\nawait dispatch({ ...${JSON.stringify(ctx(p))}, agent: ${JSON.stringify(agent)}, timeoutMs: 600000 })\n`)
  const crashing = spawn(process.execPath, [helper], { stdio: 'ignore' })
  const dir = dirname(logPath(p.repo, p.ticket))
  const name = await until(() => readdirSync(dir).find((n) => n.includes('.worker-')), 20_000, 'the worker PID file')
  const pid = JSON.parse(readFileSync(join(dir, name), 'utf8')).pid
  const child = Number(await until(() => existsSync(agent[2]) && readFileSync(agent[2], 'utf8'), 10_000, 'the child PID file'))
  crashing.kill('SIGKILL')
  await exited(crashing)
  assert.ok(alive(pid) && alive(child), 'the worker outlives the crash')

  const r = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.deepEqual(r.leftovers, [pid])
  assert.equal(r.outcome, 'applied', r.reason) // the open assignment is delivered again
  await until(() => !alive(pid) && !alive(child), 5_000, 'the leftover worker and its child to stop')
  assert.deepEqual(readdirSync(dir).filter((n) => n.includes('.worker-')), [])
})

// A dispatch in another process whose worker is the stubborn script; agent[2] gets the worker child's PID.
async function backgroundDispatch(p, agent) {
  const helper = join(root, `dispatch-helper-${p.ticket}.mjs`)
  writeFileSync(helper, `import { dispatch } from ${JSON.stringify(SERVICE)}\nawait dispatch({ ...${JSON.stringify(ctx(p))}, agent: ${JSON.stringify(agent)}, timeoutMs: 600000 })\n`)
  const proc = spawn(process.execPath, [helper], { stdio: 'ignore' })
  const dir = dirname(logPath(p.repo, p.ticket))
  const name = await until(() => readdirSync(dir).find((n) => n.includes('.worker-') && n.endsWith('.json')), 20_000, 'the worker PID file')
  const file = join(dir, name)
  const pid = JSON.parse(readFileSync(file, 'utf8')).pid
  const child = Number(await until(() => existsSync(agent[2]) && readFileSync(agent[2], 'utf8'), 10_000, 'the child PID file'))
  return { proc, pid, child, file }
}

test('a dispatch never stops the worker of another dispatch that is still running (POSIX)', { skip: skip || (process.platform === 'win32' && 'POSIX only') }, async () => {
  const p = project('two-dispatches')
  begin(p)
  const r1 = p.commit()
  const { proc, pid, child } = await backgroundDispatch(p, [process.execPath, stubborn(), join(root, 'two-dispatches-child.pid')])
  const r = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.deepEqual(r.leftovers, [])
  assert.equal(r.outcome, 'applied', r.reason)
  assert.ok(alive(pid) && alive(child), 'the running dispatch keeps its worker')
  proc.kill('SIGKILL')
  await exited(proc)
  assert.deepEqual(reap(ctx(p)).stopped, [pid]) // once its afox is gone, it is a leftover
  await until(() => !alive(pid) && !alive(child), 5_000, 'the worker and its child to stop')
})

// A worker file as dispatch writes it, signed with the gate key (as a forger with the key could too).
const signed = (w) => ({ ...w, hash: createHmac('sha256', readFileSync(process.env.AFOX_GATE_KEY_FILE, 'utf8').trim()).update(JSON.stringify(w)).digest('hex') })
const goneOwner = () => ({ pid: spawnSync(process.execPath, ['-e', '']).pid, started: 1000 })
const sleeper = () => spawn('sleep', ['600'], { stdio: 'ignore', detached: true })

test('reap stops a live recorded PID only if it has the recorded start value, so a reused PID is spared', { skip: skip || (process.platform === 'win32' && 'POSIX only') }, async () => {
  const p = project('reused')
  begin(p)
  const command = [process.execPath, '-e', 'setInterval(() => {}, 1000)']
  const proc = spawn(command[0], command.slice(1), { stdio: 'ignore', detached: true })
  const started = await until(() => startedAt(proc.pid), 5_000, 'the start value')
  const file = join(dirname(logPath(p.repo, p.ticket)), `${p.ticket}.worker-${proc.pid}.json`)
  const put = (s) => writeFileSync(file, JSON.stringify(signed({ pid: proc.pid, started: s, command, assignment: 'ASG-X', at: new Date().toISOString(), owner: goneOwner(), descendants: [] })))
  put(started - 1) // the recorded process started at another time: the PID now runs another one
  assert.deepEqual(reap(ctx(p)).stopped, [])
  assert.ok(alive(proc.pid), 'a process that reuses the PID is not stopped')
  put(started)
  assert.deepEqual(reap(ctx(p)).stopped, [proc.pid])
  await exited(proc)
})

test('reap never kills the group of a dead recorded PID, which may now hold anyone\'s processes; a recorded group member is stopped by PID (POSIX)', { skip: skip || (process.platform === 'win32' && 'POSIX only') }, async () => {
  const p = project('dead-leader')
  begin(p)
  const leader = spawn('sh', ['-c', 'sleep 600 >/dev/null 2>&1 & echo $!'], { stdio: ['ignore', 'pipe', 'ignore'], detached: true })
  let out = ''
  leader.stdout.on('data', (d) => { out += d })
  await exited(leader)
  const member = Number(await until(() => out.trim(), 5_000, 'the member PID'))
  const started = await until(() => startedAt(member), 5_000, 'the start value')
  assert.ok(!alive(leader.pid) && alive(member), 'the group outlives its leader')
  const file = join(dirname(logPath(p.repo, p.ticket)), `${p.ticket}.worker-${leader.pid}.json`)
  const put = (descendants) => writeFileSync(file, JSON.stringify(signed({ pid: leader.pid, started: 1000, command: ['sh', '-c', 'x'], assignment: 'ASG-X', at: new Date().toISOString(), owner: goneOwner(), descendants })))
  put([])
  assert.deepEqual(reap(ctx(p)).stopped, [])
  assert.ok(alive(member), 'a process in the dead PID\'s group is not stopped')
  put([{ pid: member, group: leader.pid, started, args: 'sleep 600' }])
  assert.deepEqual(reap(ctx(p)).stopped, [member])
  await until(() => !alive(member), 5_000, 'the recorded member to stop')
})

test('a forged worker file cannot make reap stop an unrelated process: unsigned or badly signed files are refused, and descendants need their command', { skip: skip || (process.platform === 'win32' && 'POSIX only') }, async () => {
  const p = project('forged-worker')
  begin(p)
  const victim = sleeper()
  const started = await until(() => startedAt(victim.pid), 5_000, 'the start value')
  const dir = dirname(logPath(p.repo, p.ticket))
  const forged = { pid: victim.pid, started, command: ['sleep', '600'], assignment: 'ASG-X', at: new Date().toISOString(), owner: goneOwner(), descendants: [{ pid: victim.pid, started, args: 'sleep 600' }] }
  writeFileSync(join(dir, `${p.ticket}.worker-1.json`), JSON.stringify(forged))
  writeFileSync(join(dir, `${p.ticket}.worker-2.json`), JSON.stringify({ ...forged, hash: createHmac('sha256', 'a guessed key').update(JSON.stringify(forged)).digest('hex') }))
  const r = await dispatch({ ...ctx(p), agent: worker('unused'), timeoutMs: 10_000 })
  assert.deepEqual(r.leftovers, [])
  assert.deepEqual(r.refusedWorkerFiles.map((f) => f.reason).sort(), ['badly signed (forged, or another gate key)', 'unsigned'])
  assert.ok(existsSync(join(dir, `${p.ticket}.worker-1.json.refused`)))
  assert.ok(alive(victim.pid), 'the unrelated process still runs')

  // Signed, but the descendant's recorded command is not what that PID runs.
  const worker2 = sleeper()
  await until(() => startedAt(worker2.pid), 5_000, 'the start value')
  writeFileSync(join(dir, `${p.ticket}.worker-3.json`), JSON.stringify(signed({ pid: worker2.pid, started: startedAt(worker2.pid), command: ['sleep', '600'], assignment: 'ASG-X', at: new Date().toISOString(), owner: goneOwner(), descendants: [{ pid: victim.pid, started, args: 'something else' }] })))
  assert.deepEqual(reap(ctx(p)).stopped, [worker2.pid])
  assert.ok(alive(victim.pid), 'a descendant entry with another command is not stopped')
  await exited(worker2)
  victim.kill('SIGKILL')
  await exited(victim)
})

test('a writer waiting on a live lock reads the holder\'s start time about once a second, not every 50 ms (POSIX ps)', { skip: skip || (process.platform !== 'darwin' && 'ps start times are read on macOS only') }, async () => {
  const p = project('lock-wait')
  begin(p)
  const holder = sleeper()
  const lockFile = `${logPath(p.repo, p.ticket)}.lock`
  writeFileSync(lockFile, `${holder.pid} ${await until(() => startedAt(holder.pid), 5_000, 'the start value')}`)
  const shim = join(root, 'ps-shim')
  const calls = join(root, 'ps-calls')
  mkdirSync(shim, { recursive: true })
  writeFileSync(join(shim, 'ps'), `#!/bin/sh\necho "$*" >> "${calls}"\nexec /bin/ps "$@"\n`, { mode: 0o755 })
  const writer = spawn(process.execPath, [SERVICE, 'unblock', '--repo', p.repo, '--ticket', p.ticket, '--bd-arg', '--sandbox'], { env: { ...process.env, PATH: `${shim}:${process.env.PATH}` }, stdio: 'ignore' })
  await pause(3_000)
  rmSync(lockFile) // the holder lets go
  await exited(writer)
  const reads = readFileSync(calls, 'utf8').split('\n').filter((l) => l.includes('lstart')).length
  assert.ok(reads <= 6, `${reads} start-time reads in about 3 s`)
  holder.kill('SIGKILL')
  await exited(holder)
})

test('if the worker PID file cannot be written, the worker is stopped and dispatch fails (POSIX)', { skip: skip || (process.platform === 'win32' && 'POSIX permissions') }, async () => {
  const p = project('no-pid-file')
  begin(p)
  assert.equal(record(ctx(p), { type: 'assign', role: 'DEVELOPER', requestId: 'r-1', assignmentId: 'ASG-W1', nonce: 'NONCE-W1' }).ok, true)
  const dir = dirname(logPath(p.repo, p.ticket))
  const marker = join(root, 'no-pid-file-child.pid')
  chmodSync(dir, 0o555)
  try {
    await assert.rejects(dispatch({ ...ctx(p), agent: [process.execPath, stubborn(), marker], timeoutMs: 10_000 }), /EACCES/)
  } finally {
    chmodSync(dir, 0o755)
  }
  const workers = () => sh('ps', ['-A', '-o', 'args='], root).out.split('\n').filter((l) => l.includes(marker))
  await until(() => workers().length === 0, 5_000, 'no worker left running')
})

test('a child that detaches from the worker\'s process group is recorded and stopped: after a crash, and after a timeout (POSIX)', { skip: skip || (process.platform === 'win32' && 'POSIX only') }, async () => {
  const p = project('detached')
  begin(p)
  const r1 = p.commit()
  const { proc, pid, child, file } = await backgroundDispatch(p, [process.execPath, stubborn(true), join(root, 'detached-child.pid')])
  await until(() => JSON.parse(readFileSync(file, 'utf8')).descendants?.some((d) => d.pid === child), 10_000, 'the detached child in the worker file')
  proc.kill('SIGKILL')
  await exited(proc)
  const r = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.deepEqual(r.leftovers.sort(), [pid, child].sort())
  await until(() => !alive(pid) && !alive(child), 5_000, 'the leftover worker and its detached child to stop')

  const q = project('detached-timeout')
  begin(q)
  const childFile = join(root, 'detached-timeout-child.pid')
  const lost = await dispatch({ ...ctx(q), agent: [process.execPath, stubborn(true), childFile], timeoutMs: 3_000, killGraceMs: 500 })
  assert.equal(lost.outcome, 'lost')
  const orphan = Number(readFileSync(childFile, 'utf8'))
  await until(() => !alive(orphan), 5_000, 'the detached child to stop with its worker')
})

// --- cancel (afox-zlt) ----------------------------------------------------------------
const noted = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const pidOf = (file, kind) => noted(file).find((n) => n.kind === kind)?.pid
// Live per ps, zombies left out: what a user would see still running.
const live = (pids) => sh('ps', ['-o', 'pid=,stat=', '-p', pids.join(',')], root, false).out.split('\n').map((l) => l.trim().split(/\s+/)).filter(([, st]) => st && !st.startsWith('Z')).map(([pid]) => Number(pid))
const SLOW = ['--chunks', '600', '--chunk-ms', '100']
// A process of the test, not of any worker, re-parented to launchd or init in a new session; returns its PID.
function orphan() {
  const code = "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { detached: true, stdio: 'ignore' }); process.stdout.write(String(c.pid), () => process.exit(0))"
  return Number(sh(process.execPath, ['-e', code], root).out)
}
const posixOnly = { skip: skip || (process.platform === 'win32' && 'POSIX only') }

test('a cancel ends the turn as cancelled, stops the children it started (a detached one too), keeps what the worker had before the turn; one that stopped a process in the worker\'s own group retires the worker; a stop leaves nothing (POSIX)', posixOnly, async () => {
  const p = project('cancel')
  begin(p)
  const file = join(root, 'cancel-children.jsonl')
  const w = startWorker(ctx(p), { agent: [process.execPath, FAKE, '--helper-at-session', '--child-sleep', '--child-job', '--pid-file', file, ...SLOW] })
  let stranger
  try {
    const turn = w.prompt('a long task', { timeoutMs: 60_000 })
    await until(() => pidOf(file, 'sleep') && pidOf(file, 'detached'), 10_000, 'the two children')
    stranger = orphan() // not the worker's: it must survive the cancel
    const kids = [pidOf(file, 'sleep'), pidOf(file, 'detached')]
    const helper = pidOf(file, 'helper')
    assert.equal(live([...kids, helper]).length, 3)
    const c = await w.cancel()
    assert.equal(c.stopReason, 'cancelled')
    assert.equal(c.acknowledged, true)
    assert.deepEqual(c.stopped.sort(), kids.sort())
    assert.equal((await turn).stopReason, 'cancelled')
    await until(() => live(kids).length === 0, 5_000, 'both children to stop')
    assert.deepEqual(live([w.pid, helper, stranger]).sort(), [w.pid, helper, stranger].sort(), 'the worker, its pre-turn helper and the stranger are kept')
    assert.match(c.restart, /own group \(\d+\)/) // the sleep ran in the worker's group
    assert.equal(c.reusable, false)
    assert.equal(w.reusable(), false)
    await assert.rejects(w.prompt('NONCE-NEXT1 answer this one', { timeoutMs: 10_000 }), /must not take another turn: the cancel stopped processes in the worker's own group/)

    const all = noted(file).map((n) => n.pid)
    assert.equal(all.length, 4) // the agent, its helper, and the turn's two children
    await w.stop()
    await until(() => live(all).length === 0, 5_000, 'no process left after the stop')
    assert.deepEqual(live([stranger]), [stranger])
    assert.deepEqual(readdirSync(dirname(logPath(p.repo, p.ticket))).filter((n) => n.includes('.worker-')), [])
  } finally {
    await w.stop()
    if (stranger) try { process.kill(stranger, 'SIGKILL') } catch {}
  }
})

test('a cancel that stopped nothing in the worker\'s group keeps the worker for the next turn; late chunks of the cancelled turn, between turns, are dropped (POSIX)', posixOnly, async () => {
  const p = project('cancel-keep')
  begin(p)
  const file = join(root, 'cancel-keep.jsonl')
  const w = startWorker(ctx(p), { agent: [process.execPath, FAKE, '--helper-at-session', '--child-job', '--tail', 'after-cancel-response', '--tail-chunks', '3', '--pid-file', file, ...SLOW] })
  try {
    const turn = w.prompt('a long task', { timeoutMs: 60_000 })
    await until(() => pidOf(file, 'detached'), 10_000, 'the detached child')
    const c = await w.cancel()
    assert.equal(c.acknowledged, true)
    assert.deepEqual(c.stopped, [pidOf(file, 'detached')])
    assert.equal(c.restart, undefined)
    assert.equal(c.reusable, true)
    await turn
    await until(() => w.dropped() >= 3, 5_000, 'the late chunks of the cancelled turn')
    const next = await w.prompt('NONCE-NEXT1 answer this one', { timeoutMs: 10_000 })
    assert.equal(next.stopReason, 'end_turn')
    assert.match(next.text, /NONCE-NEXT1/)
    assert.doesNotMatch(next.text, /tail/)
    const idle = await w.cancel() // the turn has ended: a cancel now stops nothing
    assert.equal(idle.stopped, undefined)
    assert.ok(idle.idle)
    const second = noted(file).filter((n) => n.kind === 'detached').slice(1).map((n) => n.pid)
    assert.equal(live(second).length, 1)
    const all = noted(file).map((n) => n.pid)
    await w.stop()
    await until(() => live(all).length === 0, 5_000, 'no process left after the stop')
  } finally {
    await w.stop()
  }
})

test('a cancel the worker does not acknowledge retires it: no further turn on that process (POSIX)', posixOnly, async () => {
  const p = project('cancel-unacked')
  begin(p)
  const w = startWorker(ctx(p), { agent: [process.execPath, FAKE, '--ignore-cancel', '--slow-ms', '60000'], cancelGraceMs: 500 })
  try {
    const turn = w.prompt('NONCE-SLOW1 a slow task', { timeoutMs: 60_000 })
    await pause(500)
    const c = await w.cancel()
    assert.equal(c.acknowledged, false)
    assert.equal(c.reusable, false)
    assert.match(c.retired, /not acknowledged/)
    await assert.rejects(w.prompt('NONCE-NEXT2 answer this one'), /must not take another turn/)
    await w.stop()
    assert.ok((await turn).lost)
  } finally {
    await w.stop()
  }
})

test('SIGINT or SIGTERM to a command-line dispatch cancels the turn, a repeat is ignored, nothing is left; the cancelLimit-th cancel hands the work to a new assignment (POSIX)', posixOnly, async () => {
  const p = project('cli-cancel')
  begin(p)
  const r1 = p.commit()
  let first
  for (const sig of ['SIGINT', 'SIGTERM']) {
    const file = join(root, `cli-cancel-${sig}.jsonl`)
    const agent = [process.execPath, FAKE, '--child-sleep', '--child-job', '--slow-ms', '60000', '--pid-file', file]
    const proc = spawn(process.execPath, [SERVICE, 'dispatch', '--repo', p.repo, '--ticket', p.ticket, '--bd-arg', '--sandbox', '--agent', JSON.stringify(agent), '--timeout-ms', '60000'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    proc.stdout.on('data', (d) => { out += d })
    await until(() => pidOf(file, 'sleep') && pidOf(file, 'detached'), 20_000, 'the two children')
    proc.kill(sig)
    await pause(50)
    proc.kill(sig)
    await exited(proc)
    assert.equal(proc.exitCode, 1, out)
    const r = JSON.parse(out)
    assert.equal(r.outcome, 'cancelled')
    assert.equal(r.cancel.acknowledged, true)
    first ??= r.assignment
    assert.equal(r.assignment, first)
    await until(() => live(noted(file).map((n) => n.pid)).length === 0, 5_000, 'the worker and its children to stop')
  }
  const stop = new AbortController()
  const file = join(root, 'cli-cancel-third.jsonl')
  const third = dispatch({ ...ctx(p), agent: [process.execPath, FAKE, '--slow-ms', '60000', '--pid-file', file], timeoutMs: 60_000, signal: stop.signal })
  await until(() => pidOf(file, 'agent'), 20_000, 'the worker')
  await pause(500)
  stop.abort()
  assert.equal((await third).outcome, 'cancelled')
  const after = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(after.outcome, 'applied', after.reason)
  assert.notEqual(after.assignment, first) // POLICY.cancelLimit (3) cancels: the assignment is spent
})

test('a double-forked child in the worker\'s group is found and stopped at a cancel; one in a new session escapes, a known limit, and is reported (POSIX)', posixOnly, async () => {
  const p = project('double-fork')
  begin(p)
  const file = join(root, 'double-fork-children.jsonl')
  const w = startWorker(ctx(p), { agent: [process.execPath, FAKE, '--double-fork', 'same-group,new-session', '--pid-file', file, ...SLOW] })
  let escaped
  try {
    const turn = w.prompt('a long task', { timeoutMs: 60_000 })
    await until(() => pidOf(file, 'double-fork same-group') && pidOf(file, 'double-fork new-session'), 10_000, 'the two grandchildren')
    const grouped = pidOf(file, 'double-fork same-group')
    escaped = pidOf(file, 'double-fork new-session')
    const c = await w.cancel()
    assert.equal(c.stopReason, 'cancelled')
    assert.deepEqual(c.stopped, [grouped])
    assert.ok(c.maybeEscaped?.some((o) => o.pid === escaped), JSON.stringify(c))
    assert.equal(c.reusable, false)
    await turn
    await until(() => live([grouped]).length === 0, 5_000, 'the same-group grandchild to stop')
    assert.deepEqual(live([escaped]), [escaped], 'the new-session grandchild escapes (known limit)')
    const end = await w.stop()
    assert.ok(end.maybeEscaped?.some((o) => o.pid === escaped), JSON.stringify(end))
  } finally {
    await w.stop()
    if (escaped) try { process.kill(escaped, 'SIGKILL') } catch {}
  }
})

test('a cancel that leaves only a maybeEscaped process keeps the worker: the list is a report, as any new orphan of the user can be on it (POSIX)', posixOnly, async () => {
  const p = project('escaped-keep')
  begin(p)
  const file = join(root, 'escaped-keep.jsonl')
  const w = startWorker(ctx(p), { agent: [process.execPath, FAKE, '--double-fork', 'new-session', '--pid-file', file, ...SLOW] })
  try {
    const turn = w.prompt('a long task', { timeoutMs: 60_000 })
    const escaped = await until(() => pidOf(file, 'double-fork new-session'), 10_000, 'the new-session grandchild')
    const c = await w.cancel()
    assert.equal(c.acknowledged, true)
    assert.ok(c.maybeEscaped?.some((o) => o.pid === escaped), JSON.stringify(c))
    assert.equal(c.restart, undefined)
    assert.equal(c.reusable, true, JSON.stringify(c))
    await turn
    const next = await w.prompt('NONCE-NEXT2 answer this one', { timeoutMs: 10_000 })
    assert.match(next.text, /NONCE-NEXT2/)
  } finally {
    await w.stop()
    for (const n of noted(file).filter((n) => n.kind === 'double-fork new-session')) try { process.kill(n.pid, 'SIGKILL') } catch {}
  }
})

test('a cancel that left notStopped processes, with no maybeEscaped, retires the worker', { skip }, async () => {
  const w = openWorker({ command: [process.execPath, FAKE, '--slow-ms', '60000'], cwd: root, afterCancel: () => ({ stopped: [], notStopped: [{ pid: 1, problem: 'not stopped' }] }) })
  try {
    const turn = w.prompt('a long task', { timeoutMs: 60_000 })
    await pause(1_000)
    const c = await w.cancel()
    assert.equal(c.acknowledged, true)
    assert.equal(c.maybeEscaped, undefined)
    assert.equal(c.reusable, false)
    assert.match(c.retired, /could not stop/)
    await turn
    await assert.rejects(w.prompt('NONCE-NEXT3 answer this one', { timeoutMs: 10_000 }), /must not take another turn/)
  } finally {
    await w.stop()
  }
})

test('a signal during the ACP handshake ends the dispatch before the turn: the worker is stopped, and no cancel is logged or counted (POSIX)', posixOnly, async () => {
  const p = project('cancel-handshake')
  begin(p)
  const r1 = p.commit()
  const file = join(root, 'cancel-handshake.jsonl')
  const stop = new AbortController()
  const running = dispatch({ ...ctx(p), agent: [process.execPath, FAKE, '--delay-ready', '30000', '--pid-file', file], timeoutMs: 60_000, signal: stop.signal })
  await until(() => pidOf(file, 'agent'), 20_000, 'the worker')
  stop.abort()
  const r = await running
  assert.equal(r.outcome, 'cancelled')
  assert.equal(r.beforeTurn, true)
  assert.ok(r.assignment)
  assert.equal(r.cancel, undefined)
  await until(() => live([pidOf(file, 'agent')]).length === 0, 5_000, 'the worker to stop')
  assert.equal(logged(p, 'dispatch').length, 0)
  const again = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(again.outcome, 'applied', again.reason)
  assert.equal(again.assignment, r.assignment)
})

test('a signal before the turn, during the lock wait, creates no assignment and starts no worker, so it is no cancel (POSIX)', posixOnly, async () => {
  const p = project('cancel-before-turn')
  begin(p)
  const holder = sleeper()
  const lockFile = `${logPath(p.repo, p.ticket)}.lock`
  writeFileSync(lockFile, `${holder.pid} ${await until(() => startedAt(holder.pid), 5_000, 'the start value')}`)
  const file = join(root, 'cancel-before-turn.jsonl')
  const agent = [process.execPath, FAKE, '--slow-ms', '60000', '--pid-file', file]
  const proc = spawn(process.execPath, [SERVICE, 'dispatch', '--repo', p.repo, '--ticket', p.ticket, '--bd-arg', '--sandbox', '--agent', JSON.stringify(agent), '--timeout-ms', '60000'], { stdio: ['ignore', 'pipe', 'ignore'] })
  let out = ''
  proc.stdout.on('data', (d) => { out += d })
  try {
    await pause(1_500)
    proc.kill('SIGINT')
    await pause(500)
    rmSync(lockFile) // the holder lets go
    await exited(proc)
  } finally {
    holder.kill('SIGKILL')
    await exited(holder)
  }
  const r = JSON.parse(out)
  assert.equal(r.outcome, 'cancelled')
  assert.equal(r.beforeTurn, true)
  assert.equal(r.assignment, undefined)
  assert.equal(proc.exitCode, 1)
  assert.equal(existsSync(file), false, 'no worker started')
  assert.deepEqual(Object.keys(load(ctx(p)).state.assignments), [])
  assert.equal(logged(p, 'dispatch').length, 0)
})

test('a dispatch cancelled by its signal, or by its timeout: session/cancel first, nothing the worker started survives; only the timeout counts as lost (POSIX)', posixOnly, async () => {
  const p = project('dispatch-cancel')
  begin(p)
  const r1 = p.commit()
  const file = join(root, 'dispatch-cancel.jsonl')
  const stop = new AbortController()
  const running = dispatch({ ...ctx(p), agent: [process.execPath, FAKE, '--child-sleep', '--child-job', '--slow-ms', '60000', '--pid-file', file], timeoutMs: 60_000, signal: stop.signal })
  await until(() => pidOf(file, 'sleep') && pidOf(file, 'detached'), 20_000, 'the two children')
  stop.abort()
  const r = await running
  assert.equal(r.outcome, 'cancelled')
  assert.equal(r.cancel.stopReason, 'cancelled')
  assert.equal(r.cancel.acknowledged, true)
  assert.equal(r.notStopped, undefined)
  await until(() => live(noted(file).map((n) => n.pid)).length === 0, 5_000, 'the worker and its children to stop')
  assert.equal(logged(p, 'dispatch').filter((a) => a.cancelled && a.assignment === r.assignment).length, 1)
  const again = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(again.outcome, 'applied', again.reason)
  assert.equal(again.assignment, r.assignment) // a cancel is not a loss: the same assignment is delivered again

  const q = project('dispatch-timeout')
  begin(q)
  const qfile = join(root, 'dispatch-timeout.jsonl')
  const lost = await dispatch({ ...ctx(q), agent: [process.execPath, FAKE, '--child-sleep', '--child-job', '--slow-ms', '60000', '--pid-file', qfile], timeoutMs: 4_000 })
  assert.equal(lost.outcome, 'lost')
  assert.equal(lost.cancel.acknowledged, true)
  assert.deepEqual(lost.cancel.stopped.sort(), [pidOf(qfile, 'sleep'), pidOf(qfile, 'detached')].sort())
  await until(() => live(noted(qfile).map((n) => n.pid)).length === 0, 5_000, 'the worker and its children to stop')
})

test('a worker whose replies are always malformed is lost after rejectLimit, so the retry limit still blocks', { skip }, async () => {
  const p = project('malformed')
  begin(p, { ...POLICY, rejectLimit: 2, retryLimit: 1 })
  const outcomes = []
  for (let i = 0; i < 5; i++) {
    if (i === 4) writeFileSync(join(dirname(logPath(p.repo, p.ticket)), `${p.ticket}.worker-1.json`), '{"pid": 1}') // reported even by the blocking dispatch
    outcomes.push((await dispatch({ ...ctx(p), agent: worker('always malformed'), timeoutMs: 10_000 })))
  }
  assert.deepEqual(outcomes.map((o) => o.outcome), ['rejected', 'rejected', 'rejected', 'rejected', 'blocked'])
  assert.equal(outcomes[0].assignment, outcomes[1].assignment)
  assert.notEqual(outcomes[1].assignment, outcomes[2].assignment)
  assert.match(outcomes[4].reason, /retry limit: develop lost 2 owners/)
  assert.deepEqual(outcomes[4].leftovers, [])
  assert.equal(outcomes[4].refusedWorkerFiles[0].reason, 'unsigned')
})

// afox dies inside close, between resolving the Beads gate and closing the ticket, and leaves its lock behind.
async function crashClose(p, beadsGate) {
  const shim = join(root, 'shim')
  const realBd = sh('which', ['bd'], root).out
  mkdirSync(shim, { recursive: true })
  writeFileSync(join(shim, 'bd'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = close ] && exec sleep 600; done\nexec "${realBd}" "$@"\n`, { mode: 0o755 })
  const helper = join(root, `close-helper-${p.ticket}.mjs`)
  writeFileSync(helper, `import { close } from ${JSON.stringify(SERVICE)}\nclose(${JSON.stringify(ctx(p))})\n`)
  const crashing = spawn(process.execPath, [helper], { env: { ...process.env, PATH: `${shim}:${process.env.PATH}` }, stdio: 'ignore', detached: true })
  await until(() => issue(beadsGate).status === 'closed', 30_000, 'the interrupted close to resolve the gate')
  process.kill(-crashing.pid, 'SIGKILL')
  await exited(crashing)
  assert.ok(existsSync(`${logPath(p.repo, p.ticket)}.lock`), 'the dead close leaves its lock')
  return crashing.pid
}

test('a close interrupted after resolving the Beads gate: status reports it, and the next close takes the stale lock and re-opens the gate', { skip: skip || (process.platform === 'win32' && 'POSIX shell shim') }, async () => {
  const p = project('interrupted')
  const { beadsGate } = begin(p)
  await step(p, handoff(p.commit()), 'test')
  await step(p, verdict('pass'), 'review')
  await step(p, findings(), 'closed')
  const dead = await crashClose(p, beadsGate)
  assert.match(status(ctx(p)).violation, new RegExp(`afox gate ${beadsGate} was resolved by an interrupted close`))

  p.commit() // the branch moves before anyone retries
  const c = close(ctx(p))
  assert.equal(c.ok, false)
  assert.match(c.reason, new RegExp(`covers revision .*; the afox gate ${beadsGate}, resolved by an interrupted close, was re-opened`))
  assert.equal(issue(beadsGate).status, 'open')
  assert.equal(beads(['close', p.ticket], false).ok, false)
  assert.equal(status(ctx(p)).violation, null)
  assert.equal(logged(p, 'lock-takeover')[0].from.pid, dead)
  assert.equal(logged(p, 'reopen-gate')[0].gate, beadsGate)
  assert.ok(!existsSync(`${logPath(p.repo, p.ticket)}.lock`))
})

test('after an interrupted close, any next gate command re-opens the Beads gate, not only close', { skip: skip || (process.platform === 'win32' && 'POSIX shell shim') }, async () => {
  const p = project('interrupted-any')
  const { beadsGate } = begin(p)
  await step(p, handoff(p.commit()), 'test')
  await step(p, verdict('pass'), 'review')
  await step(p, findings(), 'closed')

  await crashClose(p, beadsGate)
  assert.equal((await dispatch({ ...ctx(p), agent: worker('unused'), timeoutMs: 10_000 })).outcome, 'closed')
  assert.equal(issue(beadsGate).status, 'open')
  assert.equal(beads(['close', p.ticket], false).ok, false)

  await crashClose(p, beadsGate)
  assert.equal(merge({ ...ctx(p), into: 'main' }).ok, true) // merge needs no close
  assert.equal(issue(beadsGate).status, 'open')
  assert.equal(logged(p, 'reopen-gate').length, 2)
  assert.equal(logged(p, 'lock-takeover').length, 2)
  assert.equal(close(ctx(p)).ok, true)
  assert.equal(issue(p.ticket).status, 'closed')
})

test('a lock whose holder is gone, or whose PID now runs another process, is taken over and logged', { skip }, async () => {
  const p = project('stale-lock')
  begin(p)
  const lockFile = `${logPath(p.repo, p.ticket)}.lock`
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  writeFileSync(lockFile, String(gone)) // the old format: a PID only
  record(ctx(p), { type: 'unblock' })
  writeFileSync(lockFile, `${process.pid} 1000`) // a live PID that started at another time: a reused PID
  record(ctx(p), { type: 'unblock' })
  assert.deepEqual(logged(p, 'lock-takeover').map((r) => r.from), [{ pid: gone, started: null }, { pid: process.pid, started: 1000 }])
  assert.ok(!existsSync(lockFile))
})

test('the gate key: refused when others can read it, empty, missing or changed', { skip }, async () => {
  const p = project('keys')
  begin(p)
  const cliStatus = (keyFile) => sh(process.execPath, [SERVICE, 'status', '--repo', p.repo, '--ticket', p.ticket, '--bd-arg', '--sandbox'], root, false, { ...process.env, AFOX_GATE_KEY_FILE: keyFile })
  const keyFile = process.env.AFOX_GATE_KEY_FILE
  assert.equal(cliStatus(keyFile).ok, true)
  chmodSync(keyFile, 0o640)
  assert.match(cliStatus(keyFile).err, /readable by group or others/)
  chmodSync(keyFile, 0o600)
  assert.match(cliStatus(join(root, 'no-such-key')).err, /gate key missing or changed: there is no key/)
  const other = join(root, 'other-key')
  writeFileSync(other, 'ab'.repeat(32), { mode: 0o600 })
  assert.match(cliStatus(other).err, /broken at line 1: gate key missing or changed/)
  const empty = join(root, 'empty-key')
  writeFileSync(empty, '', { mode: 0o600 })
  assert.match(cliStatus(empty).err, /empty or malformed/)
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
  assert.throws(() => load(ctx(p)), new RegExp(`broken at line ${lines.length}$`)) // (a) an edited last line
  const sha = (k) => createHmac('sha256', k).update(JSON.stringify(flipped)).digest('hex')
  put([...lines.slice(0, -1), JSON.stringify({ ...flipped, hash: sha('a guessed key') })])
  assert.throws(() => load(ctx(p)), new RegExp(`broken at line ${lines.length}$`)) // a chain rebuilt without the key
  put([...lines.slice(0, -1), JSON.stringify({ ...flipped, hash: sha(readFileSync(process.env.AFOX_GATE_KEY_FILE, 'utf8').trim()) })])
  assert.throws(() => load(ctx(p)), /does not match the head anchored in Beads/) // a writer with the key, but not Beads
  put(lines.slice(0, -1))
  assert.throws(() => load(ctx(p)), /does not match the head anchored in Beads/) // (c) the last record cut
  put(lines)
  assert.deepEqual(load(ctx(p)).state, live.state)

  // One keyed line after the head (the crash window) is readable, but blocks every write until anchored.
  const extra = { seq: lines.length, prev: JSON.parse(lines.at(-1)).hash, at: new Date().toISOString(), kind: 'action', action: 'note' }
  appendFileSync(file, JSON.stringify({ ...extra, hash: createHmac('sha256', readFileSync(process.env.AFOX_GATE_KEY_FILE, 'utf8').trim()).update(JSON.stringify(extra)).digest('hex') }) + '\n')
  const st = status(ctx(p))
  assert.equal(st.unanchored, 1)
  assert.equal(st.unanchoredLine.action, 'note')
  assert.throws(() => close(ctx(p)), /1 line after the head anchored in Beads/)
  assert.throws(() => merge({ ...ctx(p), into: 'main' }), /1 line after the head anchored in Beads/)
  assert.throws(() => record(ctx(p), { type: 'unblock' }), /1 line after the head anchored in Beads/)
  assert.throws(() => anchor(ctx(p)), /needs the hash of the checked line and who confirmed it/)
  assert.equal(status(ctx(p)).unanchored, 1)
  assert.equal(anchor(ctx(p), { hash: st.unanchoredLine.hash, confirmedBy: 'gate test' }).seq, lines.length)
  assert.equal(status(ctx(p)).unanchored, 0)
  assert.match(close(ctx(p)).reason, /phase test/)
})

test('anchor shows the unanchored line and needs the operator: a terminal answer, or --yes; who confirmed is logged', { skip }, async () => {
  const p = project('anchor')
  begin(p)
  const file = logPath(p.repo, p.ticket)
  const forge = (action) => {
    const prev = JSON.parse(readFileSync(file, 'utf8').trimEnd().split('\n').at(-1))
    const line = { seq: prev.seq + 1, prev: prev.hash, at: new Date().toISOString(), kind: 'action', action }
    appendFileSync(file, JSON.stringify({ ...line, hash: createHmac('sha256', readFileSync(process.env.AFOX_GATE_KEY_FILE, 'utf8').trim()).update(JSON.stringify(line)).digest('hex') }) + '\n')
  }
  const cli = (...flags) => sh(process.execPath, [SERVICE, 'anchor', '--repo', p.repo, '--ticket', p.ticket, '--bd-arg', '--sandbox', ...flags], root, false)
  forge('forged-1')
  const noTty = cli()
  assert.equal(noTty.ok, false)
  assert.match(noTty.err, /on a terminal; without one, check the line with status and pass --yes/)
  assert.equal(status(ctx(p)).unanchored, 1)

  let asked = ''
  const no = await confirmAnchor(ctx(p), { tty: true, ask: async (q) => { asked = q; return 'n' } })
  assert.equal(no.ok, false)
  assert.match(asked, /"action": "forged-1"[\s\S]*Anchor it\? \[y\/N\]/)
  assert.equal(status(ctx(p)).unanchored, 1)
  const yes = await confirmAnchor(ctx(p), { tty: true, ask: async () => 'y' })
  assert.equal(yes.ok, true)
  assert.match(logged(p, 'anchor').at(-1).confirmedBy, /\(terminal\)$/)

  forge('forged-2')
  const withYes = cli('--yes')
  assert.equal(withYes.ok, true, withYes.err)
  assert.match(logged(p, 'anchor').at(-1).confirmedBy, /\(--yes\)$/)
  assert.equal(status(ctx(p)).unanchored, 0)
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

test('a reviewing stage\'s brief puts its revision in the first line, so a worker that copies only that line is accepted', () => {
  const s = { ticket: 'gt-1', attempt: 1, cycle: 1, criteria: ['AC1'], findings: [], evidence: {} }
  const line = (stage) => brief(s, { id: 'ASG-1', nonce: 'NONCE-1', role: 'TESTER', stage, revision: 'abc123' }).split('\n').find((l) => l.startsWith('Reply with')).split(': ')[1]
  for (const stage of ['test', 'retest', 'review', 'settle']) assert.equal(line(stage), 'NONCE-1 ASG-1 REV-abc123')
  assert.equal(parseReply(`${line('test')}\n{"kind": "verdict", "results": []}`, s).revision, 'abc123')
  assert.equal(line('dispose'), 'NONCE-1 ASG-1') // DEVELOPER names its new revision in the body
})

test('a reply body in one json code fence is read; a fence with text around it, or two fences, is not', () => {
  const s = { ticket: 'gt-1', attempt: 1 }
  const head = 'NONCE-1 ASG-1 REV-abc123'
  assert.deepEqual(parseReply(`${head}\n\n\`\`\`json\n{"kind": "findings", "findings": []}\n\`\`\`\n`, s).body, { kind: 'findings', findings: [] })
  assert.deepEqual(parseReply(`${head}\n\`\`\`\n{"kind": "findings", "findings": []}\n\`\`\``, s).body, { kind: 'findings', findings: [] })
  assert.deepEqual(parseReply(`${head}\nHere it is:\n\`\`\`json\n{"kind": "findings", "findings": []}\n\`\`\``, s).body, {})
  assert.deepEqual(parseReply(`${head}\n\`\`\`json\n{"kind": "findings"}\n\`\`\`\n\`\`\`json\n{}\n\`\`\``, s).body, {})
})

test('a body that starts on the first line, right after its tokens, is read', () => {
  const r = parseReply('NONCE-1 ASG-1 REV-abc123{"kind": "findings", "findings": []}', { ticket: 'gt-1', attempt: 1 })
  assert.deepEqual([r.nonce, r.assignmentId, r.revision, r.body], ['NONCE-1', 'ASG-1', 'abc123', { kind: 'findings', findings: [] }])
})

test('a fenced reply through the fake harness is applied, end to end', { skip }, async () => {
  const p = project('fenced')
  begin(p)
  const r1 = p.commit()
  const file = join(root, 'reply-fenced.json')
  writeFileSync(file, JSON.stringify({ 'NONCE-': '```json\n' + JSON.stringify(handoff(r1)) + '\n```' }))
  const r = await dispatch({ ...ctx(p), agent: [process.execPath, FAKE, '--reply-extra', file], timeoutMs: 10_000 })
  assert.equal(r.outcome, 'applied', r.reason)
  assert.equal(r.phase, 'test')
  assert.equal(load(ctx(p)).state.candidate, r1)
})

test('a fence opened on the first line fails closed: the body is not read, so the report is rejected', () => {
  const s = { ticket: 'gt-1', attempt: 1 }
  const r = parseReply('NONCE-1 ASG-1 REV-abc123 ```json\n{"kind": "findings", "findings": []}\n```', s)
  assert.deepEqual([r.nonce, r.assignmentId, r.revision, r.body], ['NONCE-1', 'ASG-1', 'abc123', {}])
})

// Named workers: one fake harness per role, fixed command line; its replies and behaviour come from files the test rewrites.
function harness(name, ...always) {
  const state = join(root, `${name}-state.json`)
  const replyFile = join(root, `${name}-reply.json`)
  const flagsFile = join(root, `${name}-flags.json`)
  const agent = [process.execPath, FAKE, '--state', state, '--reply-extra', replyFile, '--flags-file', flagsFile, ...always]
  return {
    state,
    next(body, ...flags) {
      writeFileSync(replyFile, JSON.stringify({ 'NONCE-': JSON.stringify(body) }))
      writeFileSync(flagsFile, JSON.stringify(flags))
      return agent
    },
    prompts: (sessionId) => JSON.parse(readFileSync(state, 'utf8')).sessions[sessionId].history.filter((h) => h.role === 'user').map((h) => h.text),
  }
}
const sessions = (p) => logged(p, 'session')

for (const [how, flags, method] of [['session/resume', ['--resume'], 'session/resume'], ['session/load, whose replayed history is not taken as the reply', [], 'session/load']]) {
  test(`a correction resumes DEVELOPER's session in a new process (${how}) and is answered with the new nonce; TESTER has its own session`, { skip }, async () => {
    const p = project(`named-${method.slice(8)}`)
    begin(p)
    const dev = harness(`named-${method.slice(8)}-dev`, ...flags)
    const tester = harness(`named-${method.slice(8)}-tester`, ...flags)
    const first = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
    assert.equal(first.outcome, 'applied', first.reason)
    assert.equal(first.session.method, 'session/new')
    const t = await dispatch({ ...ctx(p), agent: tester.next(verdict('fail')), timeoutMs: 10_000 })
    assert.equal(t.phase, 'develop')
    assert.equal(t.session.method, 'session/new')
    assert.notEqual(t.session.id, first.session.id)

    const correction = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
    assert.equal(correction.outcome, 'applied', correction.reason)
    assert.equal(correction.session.id, first.session.id)
    assert.equal(correction.session.method, method)
    assert.notEqual(correction.assignment, first.assignment)
    assert.notEqual(correction.nonce, first.nonce)
    if (method === 'session/load') assert.ok(correction.session.droppedChunks >= 1, 'the replay streams the first reply, which must be dropped')
    else assert.equal(correction.session.droppedChunks, undefined)
    const asked = dev.prompts(first.session.id)
    assert.equal(asked.length, 2)
    assert.match(asked[0], new RegExp(first.nonce))
    assert.match(asked[1], new RegExp(correction.nonce))

    const dev2 = sessions(p).filter((r) => r.role === 'DEVELOPER')
    assert.deepEqual(dev2.map((r) => [r.sessionId, r.method, r.scope]), [[first.session.id, 'session/new', 'ticket'], [first.session.id, method, 'ticket']])
    assert.notEqual(dev2[0].pid, dev2[1].pid)
    assert.deepEqual(dev2[1].harness, dev2[0].harness)
    assert.equal(dev2[1].cwd, p.repo)
    assert.equal(dev2[1].home.HOME, process.env.HOME)
  })
}

test('a stale reply to an earlier assignment in the resumed session is rejected; the redelivery has a new nonce and is answered in the same session', { skip }, async () => {
  const p = project('named-stale')
  begin(p)
  const dev = harness('named-stale-dev', '--resume')
  const tester = harness('named-stale-tester', '--resume')
  const first = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
  await dispatch({ ...ctx(p), agent: tester.next(verdict('fail')), timeoutMs: 10_000 })
  const r2 = p.commit()
  const stale = await dispatch({ ...ctx(p), agent: dev.next(handoff(r2), '--answer-first'), timeoutMs: 10_000 })
  assert.equal(stale.outcome, 'rejected')
  assert.match(stale.reason, new RegExp(`the reply names assignment ${first.assignment}, but it came back from the delivery of ${stale.assignment}`))
  assert.equal(stale.session.id, first.session.id)
  const again = await dispatch({ ...ctx(p), agent: dev.next(handoff(r2)), timeoutMs: 10_000 })
  assert.equal(again.outcome, 'applied', again.reason)
  assert.equal(again.assignment, stale.assignment)
  assert.notEqual(again.nonce, stale.nonce)
  assert.equal(again.session.id, first.session.id)
  assert.equal(dev.prompts(first.session.id).length, 3)
  const { records } = load(ctx(p))
  assert.equal(records.filter((r) => r.kind === 'event' && r.event.type === 'redeliver' && r.event.assignmentId === stale.assignment).length, 1)
})

test('another harness command starts a new session; a resume that fails opens a new one and logs why', { skip }, async () => {
  const p = project('named-switch')
  begin(p)
  const dev = harness('named-switch-dev', '--resume')
  const tester = harness('named-switch-tester', '--resume')
  const first = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
  await dispatch({ ...ctx(p), agent: tester.next(verdict('fail')), timeoutMs: 10_000 })
  rmSync(dev.state) // the harness lost its sessions
  const lostState = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
  assert.equal(lostState.outcome, 'applied', lostState.reason)
  assert.equal(lostState.session.method, 'session/new')
  assert.match(lostState.session.resumeFailed, /session\/resume failed: unknown session/)
  assert.notEqual(lostState.session.id, first.session.id)
  assert.equal(sessions(p).at(-1).previous, first.session.id)

  await dispatch({ ...ctx(p), agent: tester.next(verdict('fail')), timeoutMs: 10_000 })
  const other = await dispatch({ ...ctx(p), agent: worker(handoff(p.commit())), timeoutMs: 10_000 })
  assert.equal(other.session.method, 'session/new')
  assert.equal(other.session.resumeFailed, undefined)
  assert.notEqual(other.session.id, lostState.session.id)
})

test('after an acknowledged cancel that stopped a process in the worker\'s group, and after an unacknowledged one, the next dispatch starts a new process, resumes the session and gives a new nonce (POSIX)', posixOnly, async () => {
  const p = project('named-cancel')
  begin(p)
  const dev = harness('named-cancel-dev', '--resume')
  const pids = join(root, 'named-cancel-pids.jsonl')
  const r1 = p.commit()
  const cancelled = []
  for (const flags of [['--child-sleep', '--slow-ms', '60000'], ['--ignore-cancel', '--slow-ms', '60000']]) {
    const stop = new AbortController()
    const before = noted(pids).length
    const running = dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--pid-file', pids, ...flags), timeoutMs: 60_000, cancelGraceMs: 500, signal: stop.signal })
    await until(() => noted(pids).slice(before).some((n) => n.kind === (flags[0] === '--child-sleep' ? 'sleep' : 'agent')), 20_000, 'the worker')
    await pause(500)
    stop.abort()
    const r = await running
    assert.equal(r.outcome, 'cancelled')
    if (flags[0] === '--child-sleep') {
      assert.equal(r.cancel.acknowledged, true)
      assert.match(r.cancel.restart, /own group/)
    } else {
      assert.equal(r.cancel.acknowledged, false)
      assert.match(r.cancel.retired, /not acknowledged/)
    }
    assert.equal(r.cancel.reusable, false)
    await until(() => live(noted(pids).map((n) => n.pid)).length === 0, 5_000, 'the worker and its children to stop')
    cancelled.push(r)
  }
  const next = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--pid-file', pids), timeoutMs: 10_000 })
  assert.equal(next.outcome, 'applied', next.reason)
  const all = [...cancelled, next]
  assert.equal(new Set(all.map((r) => r.assignment)).size, 1) // a cancel is not a loss: the same assignment
  assert.equal(new Set(all.map((r) => r.nonce)).size, 3) // but each delivery after a cancel has a new nonce
  assert.equal(new Set(all.map((r) => r.session.id)).size, 1)
  assert.deepEqual(all.map((r) => r.session.method), ['session/new', 'session/resume', 'session/resume'])
  const agents = noted(pids).filter((n) => n.kind === 'agent').map((n) => n.pid)
  assert.equal(new Set(agents).size, 3) // a new process each time
  assert.deepEqual(dev.prompts(next.session.id).map((t) => t.match(/NONCE-[A-Z0-9]+/)[0]), all.map((r) => r.nonce))
})

test('ARCHITECT keeps one session across tickets, keyed by role only; ORCHESTRATOR is keyed the same way', { skip }, async () => {
  const architect = harness('named-architect', '--resume')
  const decided = []
  const shared = project('named-arch')
  for (const name of ['a', 'b']) {
    const p = { ...shared, ticket: beads(['q', `gate test named-arch-${name}`]).out } // two tickets of one repository
    begin(p, { ...POLICY, escalateAtCycle: 2 })
    direct(p, 'DEVELOPER', 'r1', handoff('r1'))
    direct(p, 'TESTER', 'r1', verdict('pass'))
    direct(p, 'REVIEWER', 'r1', findings('F1'))
    direct(p, 'DEVELOPER', 'r2', fixed('r2', 'F1'))
    direct(p, 'TESTER', 'r2', verdict('fail'))
    assert.equal(direct(p, 'DEVELOPER', 'r3', handoff('r3')).phase, 'escalated')
    const r = await dispatch({ ...ctx(p), agent: architect.next({ revision: 'r3', kind: 'decision', outcome: 'accept', reason: 'good enough' }), timeoutMs: 10_000 })
    assert.equal(r.outcome, 'applied', r.reason)
    assert.equal(r.phase, 'closed')
    assert.equal(sessions(p).at(-1).scope, 'role')
    decided.push({ p, r })
  }
  const [a, b] = decided
  assert.equal(a.r.session.method, 'session/new')
  assert.equal(b.r.session.method, 'session/resume')
  assert.equal(b.r.session.id, a.r.session.id)
  assert.equal(architect.prompts(a.r.session.id).length, 2)

  const orchestrator = harness('named-orchestrator', '--resume').next({})
  assert.equal(namedSession(ctx(a.p), 'ORCHESTRATOR', { agent: orchestrator }).resume, null)
  logSession(ctx(a.p), 'ORCHESTRATOR', namedSession(ctx(a.p), 'ORCHESTRATOR', { agent: orchestrator }), { sessionId: 'fake-orchestrator-1', method: 'session/new' })
  const inB = namedSession(ctx(b.p), 'ORCHESTRATOR', { agent: orchestrator })
  assert.equal(inB.scope, 'role')
  assert.deepEqual(inB.resume, { sessionId: 'fake-orchestrator-1' })
  assert.equal(namedSession(ctx(b.p), 'DEVELOPER', { agent: orchestrator }).scope, 'ticket')
})

test('rejected replies are delivered again in the same session; after rejectLimit the new owner gets a new session, which later deliveries resume', { skip }, async () => {
  const p = project('named-reassign')
  begin(p)
  const dev = harness('named-reassign-dev', '--resume')
  const seen = []
  for (let i = 0; i < POLICY.rejectLimit; i++) {
    const r = await dispatch({ ...ctx(p), agent: dev.next({ kind: 'not a handoff' }), timeoutMs: 10_000 })
    assert.equal(r.outcome, 'rejected')
    seen.push(r)
  }
  assert.equal(new Set(seen.map((r) => r.session.id)).size, 1)
  assert.equal(new Set(seen.map((r) => r.nonce)).size, POLICY.rejectLimit)
  const fresh = await dispatch({ ...ctx(p), agent: dev.next({ kind: 'not a handoff' }), timeoutMs: 10_000 })
  assert.notEqual(fresh.assignment, seen[0].assignment)
  assert.equal(fresh.session.method, 'session/new')
  assert.notEqual(fresh.session.id, seen[0].session.id)
  const after = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
  assert.equal(after.outcome, 'applied', after.reason)
  assert.equal(after.session.id, fresh.session.id)
  assert.equal(after.session.method, 'session/resume')
})

test('a forged session line after the anchored head is never resumed, and blocks the dispatch', { skip }, async () => {
  const p = project('named-forged')
  begin(p)
  const dev = harness('named-forged-dev', '--resume')
  const first = await dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 })
  await dispatch({ ...ctx(p), agent: harness('named-forged-tester', '--resume').next(verdict('fail')), timeoutMs: 10_000 })
  const file = logPath(p.repo, p.ticket)
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n')
  const real = JSON.parse(lines.findLast((l) => l.includes('"action":"session"') && l.includes('"DEVELOPER"')))
  const { seq, prev, at, hash, ...rest } = real
  const extra = { seq: lines.length, prev: JSON.parse(lines.at(-1)).hash, at: new Date().toISOString(), ...rest, sessionId: 'fake-forged' }
  appendFileSync(file, JSON.stringify({ ...extra, hash: createHmac('sha256', readFileSync(process.env.AFOX_GATE_KEY_FILE, 'utf8').trim()).update(JSON.stringify(extra)).digest('hex') }) + '\n')
  assert.equal(load(ctx(p)).unanchored, 1)
  assert.deepEqual(namedSession(ctx(p), 'DEVELOPER', { agent: dev.next(handoff('x')) }).resume, { sessionId: first.session.id })
  await assert.rejects(dispatch({ ...ctx(p), agent: dev.next(handoff(p.commit())), timeoutMs: 10_000 }), /1 line after the head anchored in Beads/)
  assert.equal(JSON.parse(readFileSync(dev.state, 'utf8')).sessions['fake-forged'], undefined)
})

// --- the assignment ledger ------------------------------------------------------------
const deliveries = (p) => ledger(load(ctx(p)).records)
const safely = (fn) => () => { try { return fn() } catch { return null } } // a file read while it is written
const history = (h) => Object.entries(JSON.parse(readFileSync(h.state, 'utf8')).sessions).flatMap(([id, x]) => x.history.map((m) => ({ ...m, session: id })))
const asked = (h, nonce) => history(h).filter((m) => m.role === 'user' && (!nonce || m.text.includes(nonce)))
const cliDispatch = (p, agent, ...more) => spawn(process.execPath, [SERVICE, 'dispatch', '--repo', p.repo, '--ticket', p.ticket, '--bd-arg', '--sandbox', '--agent', JSON.stringify(agent), '--timeout-ms', '60000', ...more], { stdio: ['ignore', 'pipe', 'pipe'] })

// A command-line dispatch killed with SIGKILL once its prompt is in the agent's saved history: afox dies between delivery and answer.
async function crashMidTurn(p, agent, h) {
  const proc = cliDispatch(p, agent)
  await until(safely(() => asked(h).length === 1), 20_000, 'the prompt in the agent history')
  proc.kill('SIGKILL')
  await exited(proc)
  const rows = deliveries(p)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].state, 'sending')
  return rows[0]
}

test('a delivery\'s turn in a replayed history: no prompt, a prompt without a reply, a reply; a reply under an earlier nonce does not count', () => {
  const user = (text) => ({ role: 'user', text })
  const agent = (text) => ({ role: 'agent', text })
  assert.deepEqual(replyIn([user('NONCE-A ASG-1'), agent('NONCE-A ASG-1\n{}')], 'NONCE-B'), { prompts: 0, reply: null })
  assert.deepEqual(replyIn([user('NONCE-B ASG-1'), agent('thinking')], 'NONCE-B'), { prompts: 1, reply: null })
  assert.deepEqual(replyIn([user('NONCE-B ASG-1'), agent('NONCE-B ASG-1\n{}'), user('next')], 'NONCE-B'), { prompts: 1, reply: 'NONCE-B ASG-1\n{}' })
  assert.deepEqual(replyIn([user('NONCE-A ASG-1'), agent('NONCE-A ASG-1'), user('NONCE-B ASG-1'), agent('NONCE-A ASG-1')], 'NONCE-B'), { prompts: 1, reply: null })
  const line = (r) => ({ kind: 'action', ...r })
  const sending = (assignment, nonce) => line({ action: 'delivery', state: 'sending', ticket: 'T-1', attempt: 1, role: 'DEVELOPER', assignment, nonce, revision: null, sessionId: 's' })
  const rows = ledger([
    sending('ASG-1', 'NONCE-1'), { kind: 'event', ok: true, event: { type: 'report', delivery: 'ASG-1' } },
    sending('ASG-2', 'NONCE-2'), line({ action: 'dispatch', cancelled: true, assignment: 'ASG-2' }),
    sending('ASG-2', 'NONCE-3'), line({ action: 'delivery', state: 'not-sent', assignment: 'ASG-2', nonce: 'NONCE-3' }),
    sending('ASG-2', 'NONCE-4'), line({ action: 'delivery', state: 'unknown', assignment: 'ASG-2', nonce: 'NONCE-4', reason: 'r' }),
    sending('ASG-3', 'NONCE-5'),
  ])
  assert.deepEqual(rows.map((r) => [r.nonce, r.state]), [['NONCE-1', 'answered'], ['NONCE-2', 'cancelled'], ['NONCE-3', 'not-sent'], ['NONCE-4', 'unknown'], ['NONCE-5', 'sending']])
  assert.equal(rows[3].reason, 'r')
})

test('a cold delivery reaches its first turn exactly once; a dispatch while it is in flight, and a repeated request, return the same assignment and send nothing', posixOnly, async () => {
  const p = project('ledger-cold')
  begin(p)
  const r1 = p.commit()
  const dev = harness('ledger-cold-dev')
  const proc = cliDispatch(p, dev.next(handoff(r1), '--slow-ms', '4000'))
  let out = ''
  proc.stdout.on('data', (d) => { out += d })
  await until(safely(() => asked(dev).length === 1), 20_000, 'the prompt in the agent history')
  const [row] = deliveries(p)
  const again = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(again.outcome, 'in-flight')
  assert.equal(again.assignment, row.assignment)
  assert.equal(again.nonce, row.nonce)
  await exited(proc)
  assert.equal(JSON.parse(out).outcome, 'applied', out)
  assert.equal(asked(dev).length, 1, 'one prompt in all: the second dispatch sent nothing')
  assert.equal(asked(dev, row.nonce).length, 1)
  assert.equal(Object.keys(JSON.parse(readFileSync(dev.state, 'utf8')).sessions).length, 1)
  const rows = deliveries(p)
  assert.deepEqual(rows.map((r) => [r.assignment, r.nonce, r.state, r.role, r.attempt, r.ticket]), [[row.assignment, row.nonce, 'answered', 'DEVELOPER', 1, p.ticket]])
  assert.equal(rows[0].sessionId, sessions(p)[0].sessionId)

  const req = { type: 'assign', role: 'TESTER', requestId: 'ledger-same', assignmentId: 'ASG-L1', nonce: 'NONCE-L1' }
  const first = record(ctx(p), req)
  const repeat = record(ctx(p), { ...req, assignmentId: 'ASG-L2', nonce: 'NONCE-L2' })
  assert.equal(first.assignment.id, 'ASG-L1')
  assert.equal(repeat.repeated, true)
  assert.equal(repeat.assignment.id, 'ASG-L1')
  assert.equal(repeat.assignment.nonce, 'NONCE-L1')
  assert.deepEqual(Object.keys(load(ctx(p)).state.assignments).filter((id) => id.startsWith('ASG-L')), ['ASG-L1'])
})

test('afox killed between delivery and answer, the reply not saved: the next dispatch reads the history, shows unknown and sends nothing, again on a repeat; only --retry delivers again, under a new nonce', posixOnly, async () => {
  const p = project('ledger-unknown')
  begin(p)
  const r1 = p.commit()
  const dev = harness('ledger-unknown-dev')
  const d = await crashMidTurn(p, dev.next(handoff(r1), '--slow-ms', '60000'), dev)
  const r = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(r.outcome, 'unknown', r.reason)
  assert.equal(r.nonce, d.nonce)
  assert.match(r.reason, /no reply with/)
  const repeat = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(repeat.outcome, 'unknown')
  assert.equal(asked(dev).length, 1, 'nothing was resent')
  assert.deepEqual(deliveries(p).map((x) => x.state), ['unknown'])

  const refusedFile = `${logPath(p.repo, p.ticket).slice(0, -'.jsonl'.length)}.worker-1.json.refused` // a worker afox could not check
  writeFileSync(refusedFile, '{}')
  const held = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000, retry: true })
  assert.equal(held.outcome, 'in-flight')
  assert.match(held.reason, /could not be stopped or checked/)
  assert.deepEqual(held.refusedWorkerFiles, [refusedFile])
  const guarded = record(ctx(p), { type: 'redeliver', assignmentId: d.assignment, nonce: 'NONCE-GUARD' }, () => 'held')
  assert.deepEqual([guarded.ok, guarded.stopped], [false, 'held'])
  assert.equal(load(ctx(p)).records.filter((x) => x.kind === 'event' && x.event.nonce === 'NONCE-GUARD').length, 0, 'a stopped record writes nothing')
  assert.equal(asked(dev).length, 1, 'no retry while a worker may still run')
  rmSync(refusedFile)

  const proc = cliDispatch(p, dev.next(handoff(r1)), '--retry')
  let out = ''
  proc.stdout.on('data', (x) => { out += x })
  await exited(proc)
  const retried = JSON.parse(out)
  assert.equal(retried.outcome, 'applied', out)
  assert.equal(retried.assignment, d.assignment)
  assert.notEqual(retried.nonce, d.nonce)
  assert.equal(asked(dev, d.nonce).length, 1)
  assert.equal(asked(dev, retried.nonce).length, 1)
  assert.deepEqual(deliveries(p).map((x) => [x.nonce, x.state]), [[d.nonce, 'unknown'], [retried.nonce, 'answered']])
})

test('afox killed between delivery and answer, the reply saved by the agent: the next dispatch resolves it once from the history, with no new prompt', posixOnly, async () => {
  const p = project('ledger-resolved')
  begin(p)
  const r1 = p.commit()
  const dev = harness('ledger-resolved-dev')
  const d = await crashMidTurn(p, dev.next(handoff(r1), '--slow-ms', '2000', '--finish-on-hangup'), dev)
  await until(safely(() => history(dev).some((m) => m.role === 'assistant' && m.text.includes(d.nonce))), 10_000, 'the reply in the agent history')
  const r = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(r.outcome, 'applied', r.reason)
  assert.equal(r.recovered, true)
  assert.equal(r.prompts, 1)
  assert.equal(r.assignment, d.assignment)
  assert.equal(r.phase, 'test')
  assert.equal(asked(dev).length, 1, 'no new prompt')
  assert.deepEqual(deliveries(p).map((x) => [x.nonce, x.state]), [[d.nonce, 'resolved']])

  const t = await dispatch({ ...ctx(p), agent: harness('ledger-resolved-tester').next(verdict('pass')), timeoutMs: 10_000 })
  assert.equal(t.outcome, 'applied', t.reason)
  assert.equal(asked(dev).length, 1, 'resolved once: the next dispatch went to the next stage')
  assert.deepEqual(deliveries(p).map((x) => x.state), ['resolved', 'answered'])
})

test('a replayed history keeps message boundaries: two prompts in a row stay two; a reply after a later prompt is not the delivery\'s', () => {
  const chunk = (text, messageId) => ({ content: { type: 'text', text }, ...(messageId ? { messageId } : {}) })
  const m = []
  addReplayed(m, 'user', chunk('NONCE-B ASG-1 first'))
  addReplayed(m, 'user', chunk('NONCE-B ASG-1 again'))
  addReplayed(m, 'agent', chunk('NONCE-B '))
  addReplayed(m, 'agent', chunk('ASG-1'))
  addReplayed(m, 'agent', chunk('one', 'm1'))
  addReplayed(m, 'agent', chunk(' more', 'm1'))
  addReplayed(m, 'agent', chunk('two', 'm2'))
  assert.deepEqual(m.map((x) => [x.role, x.text]), [['user', 'NONCE-B ASG-1 first'], ['user', 'NONCE-B ASG-1 again'], ['agent', 'NONCE-B ASG-1'], ['agent', 'one more'], ['agent', 'two']])
  assert.deepEqual(replyIn(m, 'NONCE-B'), { prompts: 2, reply: null })
  const user = (text) => ({ role: 'user', text })
  const agent = (text) => ({ role: 'agent', text })
  assert.deepEqual(replyIn([user('NONCE-B ASG-1'), user('later prompt'), agent('NONCE-B ASG-1\n{}')], 'NONCE-B'), { prompts: 1, reply: null })
})

test('a sending line\'s owner: a PID without its start value never counts as alive; a dead one is gone', () => {
  assert.equal(ownerLive({ pid: process.ppid, started: null }, 'NONCE-X'), false)
  assert.equal(ownerLive({ pid: process.ppid, started: startedAt(process.ppid) }, 'NONCE-X'), true)
  assert.equal(ownerLive({ pid: spawnSync(process.execPath, ['-e', '']).pid, started: 1 }, 'NONCE-X'), false)
  assert.equal(ownerLive({ pid: process.pid, started: startedAt(process.pid) }, 'NONCE-X'), false) // this process sends no such nonce now
})

test('two dispatches started together, in two processes and in one: exactly one prompt reaches the agent, the other returns in-flight', posixOnly, async () => {
  for (const gap of [0, 30, 100]) {
    const p = project(`ledger-race-${gap}`)
    begin(p)
    const r1 = p.commit()
    const dev = harness(`ledger-race-${gap}-dev`)
    const agent = dev.next(handoff(r1), '--slow-ms', '3000')
    const outs = ['', '']
    const errs = ['', '']
    const procs = [cliDispatch(p, agent)]
    await pause(gap)
    procs.push(cliDispatch(p, agent))
    procs.forEach((proc, i) => { proc.stdout.on('data', (d) => { outs[i] += d }); proc.stderr?.on('data', (d) => { errs[i] += d }) })
    await Promise.all(procs.map(exited))
    assert.deepEqual(outs.map((o) => JSON.parse(o || '{}').outcome).sort(), ['applied', 'in-flight'], `${gap} ms: ${outs.join('\n')} ${errs.join('\n')}`)
    assert.equal(asked(dev).length, 1, 'one prompt on the wire')
    assert.deepEqual(deliveries(p).map((x) => x.state), ['answered'])
  }

  const q = project('ledger-race-here')
  begin(q)
  const q1 = q.commit()
  const dev2 = harness('ledger-race-here-dev')
  const both = await Promise.all([0, 1].map(() => dispatch({ ...ctx(q), agent: dev2.next(handoff(q1), '--slow-ms', '1000'), timeoutMs: 20_000 })))
  assert.deepEqual(both.map((r) => r.outcome).sort(), ['applied', 'in-flight'], JSON.stringify(both))
  assert.equal(both[0].assignment, both[1].assignment)
  assert.equal(asked(dev2).length, 1, 'one prompt on the wire')
  assert.deepEqual(deliveries(q).map((x) => x.state), ['answered'])
})

test('two dispatches that recover the same delivery at once: one records the reply, the other records nothing', posixOnly, async () => {
  const p = project('ledger-two-recover')
  begin(p)
  const r1 = p.commit()
  const dev = harness('ledger-two-recover-dev')
  const d = await crashMidTurn(p, dev.next(handoff(r1), '--slow-ms', '2000', '--finish-on-hangup'), dev)
  await until(safely(() => history(dev).some((m) => m.role === 'assistant' && m.text.includes(d.nonce))), 10_000, 'the reply in the agent history')
  const both = await Promise.all([0, 1].map(() => dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000 })))
  assert.deepEqual(both.map((r) => r.outcome).sort(), ['applied', 'in-flight'], JSON.stringify(both))
  const reports = load(ctx(p)).records.filter((r) => r.kind === 'event' && r.event.type === 'report' && r.event.delivery === d.assignment)
  assert.equal(reports.length, 1)
  assert.deepEqual(deliveries(p).map((x) => x.state), ['resolved'])
  assert.equal(asked(dev).length, 1)
})

// --- the dispatch guard: profiles from real roles and providers files -----------------
const GUARD_PROVIDERS = `fake:
  bin: node
  models: [fake-model]
  cmd: fake {prompt}
  agent: [afox-fake-acp]
  sandbox: true
  modes: [read-only]
open:
  bin: node
  models: [fake-model]
  cmd: open {prompt}
  agent: [afox-fake-acp]
codexlike:
  bin: codex
  models: [fake-model]
  cmd: codex {prompt}
local:
  bin: node
  models: [qwen3:8b]
  cmd: local {prompt}
  agent: [afox-fake-acp]
  backend: ollama
  prompt_tokens: 5000
missing:
  bin: afox-no-such-tester-cli
  models: [m]
  cmd: missing {prompt}
`
let profiles = 0
function guardProfile(head, roles) {
  const dir = join(root, `profile-${++profiles}`)
  mkdirSync(dir)
  writeFileSync(join(dir, 'providers.yml'), GUARD_PROVIDERS)
  writeFileSync(join(dir, 'roles.yml'), `repo: .\nconfig_dir: /cfg\n${head}roles:\n${roles.map(([name, provider, more = '']) => `  - name: ${name}\n    provider: ${provider}\n${more}`).join('')}`)
  return Object.assign(loadFleet(join(dir, 'roles.yml'), undefined, {}), { file: join(dir, 'roles.yml') })
}
const LOADED = (context) => ({ ollama: async () => ({ loaded: [{ name: 'qwen3:8b', context }] }), memory: () => { throw new Error('no memory check for a loaded model') } })
const noPrompt = (h) => assert.equal(existsSync(h.state) ? asked(h).length : 0, 0, 'no prompt on the wire')

test('guard: a local-only profile refuses a session that reports a hosted model, and sends no prompt', { skip }, async () => {
  const p = project('guard-local')
  begin(p)
  const r1 = p.commit()
  const profile = guardProfile('local_only: true\n', [['DEVELOPER', 'local']])
  const dev = harness('guard-local-dev')
  const r = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'gpt-5.5'), timeoutMs: 10_000, profile, facts: LOADED(32768) })
  assert.equal(r.outcome, 'blocked', JSON.stringify(r))
  assert.match(r.reason, /local-only, and the session reports model gpt-5\.5, not a model of local provider local \(qwen3:8b\): a hosted fallback is refused/)
  noPrompt(dev)
  assert.deepEqual(logged(p, 'delivery'), [], 'no sending line')
  assert.deepEqual(logged(p, 'guard').map((g) => [g.ok, g.at, g.reported.model]), [[false, 'session', 'gpt-5.5']])
  const silent = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000, profile, facts: LOADED(32768) })
  assert.equal(silent.outcome, 'blocked')
  assert.match(silent.reason, /local-only, and the session reports no model, so a hosted fallback cannot be ruled out/)
  noPrompt(dev)
  const ok = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'qwen3:8b'), timeoutMs: 10_000, profile, facts: LOADED(32768) })
  assert.equal(ok.outcome, 'applied', ok.reason)
  assert.equal(ok.assignment, r.assignment, 'the blocked dispatch sent nothing, so the same assignment is delivered')
  assert.equal(ok.guard.reported.model, 'qwen3:8b')
})

test('guard: a session that reports a model or an approval mode outside policy is blocked before its prompt', { skip }, async () => {
  const p = project('guard-model')
  begin(p)
  const r1 = p.commit()
  const profile = guardProfile('', [['DEVELOPER', 'fake']])
  const dev = harness('guard-model-dev')
  const model = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'gpt-6.2-astra', '--mode', 'read-only'), timeoutMs: 10_000, profile })
  assert.equal(model.outcome, 'blocked')
  assert.equal(model.reason, 'the session reports model gpt-6.2-astra; fake allows fake-model')
  const mode = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'fake-model', '--mode', 'full-access'), timeoutMs: 10_000, profile })
  assert.equal(mode.outcome, 'blocked')
  assert.equal(mode.reason, 'the session runs in mode full-access; fake allows read-only')
  const noMode = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'fake-model'), timeoutMs: 10_000, profile })
  assert.equal(noMode.reason, 'the session reports no mode, and fake must run in read-only')
  const other = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'fake-model'), timeoutMs: 10_000, profile: guardProfile('', [['DEVELOPER', 'codexlike']]) })
  assert.equal(other.outcome, 'blocked')
  assert.match(other.reason, /the session's agent is afox-fake-acp 0\.1\.0, not codexlike's \(codexlike, codex\)/)
  noPrompt(dev)
  assert.deepEqual(logged(p, 'delivery'), [])
  const ok = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'fake-model', '--mode', 'read-only'), timeoutMs: 10_000, profile })
  assert.equal(ok.outcome, 'applied', ok.reason)
  assert.deepEqual(ok.guard, { warnings: [], reported: { agent: 'afox-fake-acp 0.1.0', model: 'fake-model', mode: 'read-only' } })
})

test('guard: a prompt-only enforcement gap is shown, and logged, before the prompt is sent', { skip }, async () => {
  const p = project('guard-gap')
  begin(p)
  const r1 = p.commit()
  const profile = guardProfile('', [['DEVELOPER', 'open']])
  const shown = []
  const r = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000, profile, onWarn: (w) => shown.push(w) })
  assert.equal(r.outcome, 'applied', r.reason)
  const gap = /^open has no sandbox: DEVELOPER's writes are limited by its prompt only/
  assert.match(shown[0], gap)
  assert.match(r.guard.warnings[0], gap)
  const [g] = logged(p, 'guard')
  const [sending] = logged(p, 'delivery')
  assert.match(g.warnings[0], gap)
  assert.ok(g.seq < sending.seq, 'the gap is logged before the sending line')
})

test('guard: a ticket at its develop stage runs while the unused TESTER CLI is missing; the TESTER dispatch is blocked before any assignment', { skip }, async () => {
  const p = project('guard-cli')
  begin(p)
  const r1 = p.commit()
  const profile = guardProfile('', [['DEVELOPER', 'fake'], ['TESTER', 'missing']])
  const r = await dispatch({ ...ctx(p), agent: worker(handoff(r1), '--model', 'fake-model', '--mode', 'read-only'), timeoutMs: 10_000, profile })
  assert.equal(r.outcome, 'applied', r.reason)
  assert.equal(r.phase, 'test')
  const t = await dispatch({ ...ctx(p), agent: ['afox-no-such-tester-cli', 'acp'], timeoutMs: 10_000, profile })
  assert.equal(t.outcome, 'blocked')
  assert.match(t.reason, /the harness command afox-no-such-tester-cli for TESTER is not installed/)
  assert.equal(load(ctx(p)).records.filter((x) => x.kind === 'event' && x.event.type === 'assign' && x.event.role === 'TESTER').length, 0, 'no assignment')
  assert.deepEqual(logged(p, 'guard').map((g) => [g.ok, g.at, g.role]), [[true, 'session', 'DEVELOPER'], [false, 'preflight', 'TESTER']])
})

test('guard: the write boundary: a new ignored file, a commit in the branch worktree and files left behind block; earlier changes do not', { skip }, async () => {
  const p = project('guard-writes')
  begin(p)
  const r1 = p.commit()
  writeFileSync(join(p.repo, '.git', 'info', 'exclude'), '*.log\n')
  writeFileSync(join(p.repo, 'mine.txt'), 'the operator\'s own change, made before the dispatch\n')
  const profile = guardProfile('', [['DEVELOPER', 'open', '    writes: [./notes/]\n']])
  assert.deepEqual(profile.roles[0].writes, ['notes'])
  const ignored = await dispatch({ ...ctx(p), agent: worker(handoff(r1), '--write-file', 'ignored.log'), timeoutMs: 10_000, profile })
  assert.equal(ignored.outcome, 'blocked', JSON.stringify(ignored))
  assert.deepEqual(ignored.files, ['ignored.log'])
  assert.equal(stateOf(load(ctx(p)).records).phase, 'develop', 'the handoff is not applied')
  assert.deepEqual(deliveries(p).map((x) => x.state), ['refused'])
  const again = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000, profile })
  assert.equal(again.outcome, 'blocked')
  assert.match(again.reason, /still there \(ignored\.log\)/)
  rmSync(join(p.repo, 'ignored.log'))
  const committed = await dispatch({ ...ctx(p), agent: worker(handoff(r1), '--commit-file', '../guard-writes-work/other.txt'), timeoutMs: 10_000, profile })
  assert.equal(committed.outcome, 'blocked', JSON.stringify(committed))
  assert.deepEqual(committed.files, ['work:other.txt'])
  const tip = sh('git', ['rev-parse', 'work'], p.repo).out
  const ok = await dispatch({ ...ctx(p), agent: worker(handoff(tip), '--write-file', 'notes'), timeoutMs: 10_000, profile })
  assert.equal(ok.outcome, 'applied', ok.reason)
})

test('guard: a reply recovered after a crash is write-checked before it is applied, and nothing is sent again', posixOnly, async () => {
  const p = project('guard-recover')
  begin(p)
  const r1 = p.commit()
  const profile = guardProfile('', [['DEVELOPER', 'open', '    writes: [notes]\n']])
  const dev = harness('guard-recover-dev')
  const proc = cliDispatch(p, dev.next(handoff(r1), '--slow-ms', '2000', '--finish-on-hangup', '--write-file', 'stray.txt'), '--profile', profile.file)
  await until(safely(() => asked(dev).length === 1), 20_000, 'the prompt in the agent history')
  proc.kill('SIGKILL')
  await exited(proc)
  const [d] = deliveries(p)
  assert.equal(d.state, 'sending')
  assert.ok(logged(p, 'delivery')[0].writeBase, 'the sending line carries the write base')
  await until(safely(() => history(dev).some((m) => m.role === 'assistant' && m.text.includes(d.nonce))), 10_000, 'the reply in the agent history')
  const r = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1)), timeoutMs: 10_000, profile })
  assert.equal(r.outcome, 'blocked', JSON.stringify(r))
  assert.equal(r.recovered, true)
  assert.deepEqual(r.files, ['stray.txt'])
  assert.deepEqual(deliveries(p).map((x) => x.state), ['refused'])
  assert.equal(asked(dev).length, 1, 'nothing is sent again')
})

test('guard: without a profile the dispatch runs, and the log says the policy was not checked', { skip }, async () => {
  const p = project('guard-none')
  begin(p)
  const r1 = p.commit()
  const r = await dispatch({ ...ctx(p), agent: worker(handoff(r1)), timeoutMs: 10_000 })
  assert.equal(r.outcome, 'applied', r.reason)
  const [g] = logged(p, 'guard')
  assert.equal(g.unchecked, true)
  assert.match(g.warnings[0], /no policy profile/)
})

test('guard: a local model load is refused below the memory limit, and a loaded model whose context is too small is refused with the real numbers', { skip }, async () => {
  const p = project('guard-memory')
  begin(p)
  const r1 = p.commit()
  const profile = guardProfile('local_only: true\n', [['DEVELOPER', 'local']])
  const dev = harness('guard-memory-dev')
  const low = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'qwen3:8b'), timeoutMs: 10_000, profile, facts: { ollama: async () => ({ loaded: [] }), memory: () => ({ platform: 'darwin', freePercent: 30, vmGb: 0 }) } })
  assert.equal(low.outcome, 'blocked')
  assert.match(low.reason, /free memory is 30%, below 40%: qwen3:8b is not loaded/)
  const small = await dispatch({ ...ctx(p), agent: dev.next(handoff(r1), '--model', 'qwen3:8b'), timeoutMs: 10_000, profile, facts: LOADED(4096) })
  assert.equal(small.outcome, 'blocked')
  assert.match(small.reason, /Ollama runs qwen3:8b with a context of 4096 tokens, and the prompt is about \d+ tokens \(estimate\)/)
  noPrompt(dev)
  assert.equal(load(ctx(p)).records.filter((x) => x.kind === 'event' && x.event.type === 'assign').length, 0, 'no assignment, no worker')
})
