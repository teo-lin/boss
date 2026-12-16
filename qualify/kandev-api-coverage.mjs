#!/usr/bin/env node
// Which session controls does Kandev's API actually give afox, and how do they behave?
//
// afox's coordinator has to spawn workers, cancel a turn, stop a session, recover it
// (after a stop, after a worker crash, after Kandev itself dies) and archive finished
// work, all without a human at the board. Kandev documents these operations; this
// probes each one against a scripted agent (qualify/fake-acp-agent.mjs), so the answer
// rests on observed behaviour rather than on the docs.
//
//   node qualify/kandev-api-coverage.mjs --kandev <path to kandev executable>
//     [--port 38600] [--probes spawn,cancel,...] [--keep] [--out report.json]
//
// Each probe reports whether the control works, what was observed, and any concern:
// behaviour afox has to design around even though the control works. Exit code 0 when
// every probe ran and its control works; concerns alone do not fail the run.
// Isolation as in kandev-lib.mjs: nothing reaches the user's own Kandev or agents.

import { writeFileSync } from 'node:fs'
import { isAlive, log, parseArgs, readAgentLog, reportError, sleep, startKandev, waitFor } from './kandev-lib.mjs'

const LIVE = ['RUNNING', 'STARTING', 'WAITING_FOR_INPUT']

// --- helpers --------------------------------------------------------------------
const launch = (k, task, agent, prompt) =>
  k.call('session.launch', { task_id: task.id, intent: 'start', agent_profile_id: agent.profileId, executor_id: 'exec-local', prompt })

const agentPids = (file) => readAgentLog(file).filter((e) => e.dir === 'start').map((e) => e.msg?.pid)
const childPids = (file) => [...JSON.stringify(readAgentLog(file)).matchAll(/CHILD-PID (\d+)/g)].map((m) => Number(m[1]))
const promptsSeen = (file) => readAgentLog(file).filter((e) => e.dir === 'in' && e.msg?.method === 'session/prompt').map((e) => JSON.stringify(e.msg.params.prompt))
const killIfAlive = (pid) => { if (isAlive(pid)) try { process.kill(pid) } catch {} }

// The session's active turn, once the long reply is visibly streaming.
const streaming = (k, sid) => waitFor('the reply to stream', async () => {
  const l = await k.messages(sid)
  return l.messages.some((m) => m.author_type === 'agent' && m.type === 'message' && /\/\d+\]/.test(m.content)) && l.turn_coverage?.active_turn_id
})

const answered = (k, sid, nonce, timeout = 30000) => waitFor(`an answer containing ${nonce}`, async () => {
  const l = await k.messages(sid)
  return l.turn_coverage?.active_turn_id === null && l.messages.some((m) => m.author_type === 'agent' && m.type === 'message' && String(m.content).includes(nonce))
}, { timeout }).then(() => true, () => false)

const settled = (k, sid) => waitFor('the session to leave its live states', async () => {
  const s = await k.session(sid)
  return !LIVE.includes(s.state) && s.state
})

// --- probes ---------------------------------------------------------------------
// Each takes ctx = { k, args } and returns { works, observed, concern? }.
const PROBES = {
  async spawn({ k }) {
    const a = await k.registerFakeAgent('spawn', '--chunks 3 --chunk-ms 20')
    const t = await k.createTask('spawn')
    const t0 = Date.now()
    const l = await launch(k, t, a, 'hello NONCE-SPAWN1')
    const ok = await answered(k, l.session_id, 'NONCE-SPAWN1')
    const pid = agentPids(a.agentLog).at(-1)
    return {
      works: ok,
      observed: `task.create + session.launch(intent start): first answer after ${Date.now() - t0} ms; the agent process stays up between turns (${isAlive(pid) ? 'running' : 'gone'})`,
    }
  },

  async 'prompt-during-startup'({ k }) {
    const a = await k.registerFakeAgent('startup', '--delay-ready 4000')
    const t = await k.createTask('startup')
    const l = await launch(k, t, a, 'first NONCE-START1')
    const state = (await k.session(l.session_id)).state
    let added
    try { await k.call('message.add', { task_id: t.id, session_id: l.session_id, content: 'second NONCE-START2' }); added = 'accepted' }
    catch (e) { added = `rejected (${e.code})` }
    const ok = await answered(k, l.session_id, 'NONCE-START2')
    const seen = promptsSeen(a.agentLog)
    const inOrder = seen.findIndex((p) => p.includes('START1')) < seen.findIndex((p) => p.includes('START2'))
    const ms = (await k.messages(l.session_id)).messages
    const turnOf = (author, type) => ms.find((m) => m.author_type === author && m.type === type && String(m.content).includes('NONCE-START2'))?.turn_id
    const split = turnOf('user', 'message') !== turnOf('agent', 'message')
    return {
      works: ok && inOrder,
      observed: `message.add while the session was ${state}: ${added}; delivered ${inOrder ? 'after' : 'before'} the first prompt; the second prompt is recorded under ${split ? 'the first turn, its answer under a new one' : 'the same turn as its answer'}`,
      concern: split ? 'a prompt queued during startup is filed under another turn than its answer: match replies by nonce and assignment, not by turn' : null,
    }
  },

  async 'child-task'({ k }) {
    const parent = await k.createTask('parent')
    const child = await k.createTask('child', { parent_id: parent.id })
    const got = await k.call('task.get', { id: child.id })
    return { works: got.parent_id === parent.id, observed: `task.create with parent_id: task.get reports parent_id ${got.parent_id === parent.id ? 'correctly' : `as ${got.parent_id}`}` }
  },

  async permission({ k }) {
    const a = await k.registerFakeAgent('perm', '--permission')
    const t = await k.createTask('perm')
    const l = await launch(k, t, a, 'act NONCE-PERM1')
    const req = await waitFor('a permission request', async () => (await k.messages(l.session_id)).messages.find((m) => m.type === 'permission_request'))
    const s = await k.session(l.session_id)
    const { pending_id, request_id } = req.metadata || {}
    await k.call('permission.respond', { task_id: t.id, session_id: l.session_id, request_id, pending_id, option_id: 'allow' })
    const ok = await answered(k, l.session_id, 'NONCE-PERM1')
    const looksIdle = s.state === 'WAITING_FOR_INPUT' && !s.pending_action
    return {
      works: ok,
      observed: `recorded as a permission_request message whose metadata carries request_id and pending_id; while it waited the session was ${s.state}, pending_action ${JSON.stringify(s.pending_action)}; permission.respond (task_id, session_id, request_id, pending_id, option_id) let the agent continue`,
      concern: looksIdle ? 'a worker blocked on a permission has the same session state as an idle one: read permission_request messages' : null,
    }
  },

  async cancel({ k }) {
    const a = await k.registerFakeAgent('cancel', '--chunks 100 --chunk-ms 100')
    const t = await k.createTask('cancel')
    const l = await launch(k, t, a, 'long one')
    const turn = await streaming(k, l.session_id)
    const pid = agentPids(a.agentLog).at(-1)
    const stale = await k.call('agent.cancel_turn', { session_id: l.session_id, expected_turn_id: '00000000-0000-0000-0000-000000000000' }).then(() => 'accepted', (e) => e.code)
    await k.call('agent.cancel_turn', { session_id: l.session_id, expected_turn_id: turn })
    await waitFor('the turn to close', async () => (await k.messages(l.session_id)).turn_coverage?.active_turn_id === null)
    const state = (await k.session(l.session_id)).state
    const gotCancel = readAgentLog(a.agentLog).some((e) => e.dir === 'in' && e.msg?.method === 'session/cancel')
    return {
      works: gotCancel && LIVE.includes(state),
      observed: `agent.cancel_turn (session_id, expected_turn_id): the agent got session/cancel, the turn closed, the session stayed ${state} with the same process (${isAlive(pid) ? 'running' : 'gone'}); a stale turn id was ${stale === 'CONFLICT' ? 'rejected with CONFLICT' : stale}`,
      concern: stale !== 'CONFLICT' ? 'a cancel naming a stale turn was not rejected' : null,
    }
  },

  async 'cancel-then-successor'({ k }) {
    const a = await k.registerFakeAgent('successor', '--chunks 100 --chunk-ms 100')
    const t = await k.createTask('successor')
    const l = await launch(k, t, a, 'long one')
    const turn = await streaming(k, l.session_id)
    // A successor cannot be sent straight to a busy session...
    const direct = await k.call('message.add', { task_id: t.id, session_id: l.session_id, content: 'next NONCE-SUCC1' })
      .then(() => 'accepted', (e) => `rejected (${e.code}: ${e.payload?.message || e.message})`)
    // ...so it is queued, and then the running turn is cancelled.
    const queue = { task_id: t.id, session_id: l.session_id, session_incarnation_id: (await k.session(l.session_id)).queue_incarnation_id }
    await k.call('message.queue.add', { ...queue, content: 'queued NONCE-SUCC2' })
    await k.call('agent.cancel_turn', { session_id: l.session_id, expected_turn_id: turn })
    const auto = await answered(k, l.session_id, 'NONCE-SUCC2', 8000)
    let manual = 'not needed'
    if (!auto) {
      try {
        const r = await k.call('message.queue.auto_run.set', { ...queue, enabled: true })
        manual = (await answered(k, l.session_id, 'NONCE-SUCC2', 15000)) ? `message.queue.auto_run.set (enabled) dispatched it (dispatched: ${r.dispatched})` : 'message.queue.auto_run.set did not dispatch it'
      } catch (e) { manual = `message.queue.auto_run.set failed (${e.code}: ${e.payload?.message || e.message})` }
    }
    const sent = auto || manual.includes('dispatched it')
    return {
      works: sent,
      observed: `message.add to a busy session: ${direct}; message.queue.add (task_id, session_id, session_incarnation_id) then cancel_turn: ${auto ? 'the queued successor ran' : `the queued successor stayed queued; ${manual}`}`,
      concern: !auto ? 'a cancel leaves the queued successor waiting: afox must dispatch it (message.queue.auto_run.set) and, with auto-merge on by default, queue one assignment at a time so two are never merged into one prompt' : null,
    }
  },

  async 'stop-with-child-job'({ k }) {
    const a = await k.registerFakeAgent('stop', '--chunks 200 --chunk-ms 100 --child-job')
    const t = await k.createTask('stop')
    const l = await launch(k, t, a, 'long one')
    await streaming(k, l.session_id)
    const pid = agentPids(a.agentLog).at(-1)
    const child = childPids(a.agentLog).at(-1)
    await k.call('session.stop', { session_id: l.session_id })
    const state = await settled(k, l.session_id)
    await sleep(2000)
    const agentAlive = isAlive(pid), childAlive = isAlive(child)
    killIfAlive(child)
    return {
      works: !agentAlive,
      observed: `session.stop (session_id) mid-turn: session ${state}; the agent process ${agentAlive ? 'is still running' : 'ended'}; its detached child process ${childAlive ? 'is still running' : 'ended'}`,
      concern: childAlive ? 'a detached child process outlives session.stop' : null,
    }
  },

  async resume({ k }) {
    const a = await k.registerFakeAgent('resume', '--chunks 3 --chunk-ms 20')
    const t = await k.createTask('resume')
    const l = await launch(k, t, a, 'first NONCE-RES1')
    await answered(k, l.session_id, 'NONCE-RES1')
    const native = (await k.session(l.session_id)).metadata?.acp?.session_id
    await k.call('session.stop', { session_id: l.session_id })
    const stopped = await settled(k, l.session_id)
    await k.call('session.launch', { task_id: t.id, session_id: l.session_id, intent: 'resume' })
    await waitFor('the resumed session', async () => (await k.session(l.session_id)).state === 'WAITING_FOR_INPUT', { timeout: 60000 })
    await k.call('message.add', { task_id: t.id, session_id: l.session_id, content: 'second NONCE-RES2' })
    const ok = await answered(k, l.session_id, 'NONCE-RES2')
    const loads = readAgentLog(a.agentLog).filter((e) => e.dir === 'in' && e.msg?.method === 'session/load' && e.msg.params?.sessionId === native).length
    return {
      works: ok && loads > 0,
      observed: `session.stop (→ ${stopped}) then session.launch (intent resume): a new agent process got session/load for the same native session ${loads} time(s), and the next prompt was answered`,
    }
  },

  async 'agent-crash'({ k }) {
    const a = await k.registerFakeAgent('crash', '--exit-after-accept')
    const t = await k.createTask('crash')
    const l = await launch(k, t, a, 'go NONCE-CRASH1')
    const s = await waitFor('Kandev to notice the agent exit', async () => {
      const x = await k.session(l.session_id)
      return (x.metadata?.last_agent_error || !LIVE.includes(x.state)) && x
    })
    const status = (await k.messages(l.session_id)).messages.filter((m) => m.type === 'status').map((m) => m.content).at(-1)
    const err = s.metadata?.last_agent_error?.message
    return {
      works: Boolean(err || !LIVE.includes(s.state)),
      observed: `the agent exited after accepting a prompt: session ${s.state}, last_agent_error "${err}", last status "${status}"`,
      concern: LIVE.includes(s.state) ? 'a lost prompt leaves the session in a live state; afox must check last_agent_error, not the state alone' : null,
    }
  },

  async archive({ k }) {
    const a = await k.registerFakeAgent('archive', '--chunks 200 --chunk-ms 100 --child-job')
    const t = await k.createTask('archive')
    const l = await launch(k, t, a, 'long one')
    await streaming(k, l.session_id)
    const pid = agentPids(a.agentLog).at(-1)
    const child = childPids(a.agentLog).at(-1)
    await k.call('task.archive', { id: t.id })
    const state = await settled(k, l.session_id)
    await sleep(2000)
    const got = await k.call('task.get', { id: t.id })
    const agentAlive = isAlive(pid), childAlive = isAlive(child)
    killIfAlive(child)
    return {
      works: Boolean(got.archived_at) && !agentAlive,
      observed: `task.archive (id) on a running task: archived_at ${got.archived_at ? 'set' : 'missing'}, task state ${got.state}, session ${state}; agent ${agentAlive ? 'still running' : 'ended'}, child ${childAlive ? 'still running' : 'ended'}`,
      concern: got.state === 'IN_PROGRESS' ? 'an archived task keeps its IN_PROGRESS state; use archived_at, not the state' : null,
    }
  },

  // Runs last: it kills Kandev and hands the next instance back through ctx.k.
  async 'kandev-restart'(ctx) {
    const { k, args } = ctx
    const a = await k.registerFakeAgent('restart', '--chunks 200 --chunk-ms 100')
    const t = await k.createTask('restart')
    const l = await launch(k, t, a, 'long one')
    await streaming(k, l.session_id)
    const pid = agentPids(a.agentLog).at(-1)
    await k.kill()
    await sleep(1000)
    const agentAlive = isAlive(pid)
    const k2 = await startKandev({ ...args, home: k.home })
    ctx.k = k2
    await sleep(3000)
    const after = (await k2.session(l.session_id)).state
    const before = readAgentLog(a.agentLog).length
    // A plain resume is refused when Kandev cannot prove what the dead agent received;
    // the documented way on is an explicit continuation from Kandev's saved history.
    let resume, path = 'session.launch (intent resume)'
    try { await k2.call('session.launch', { task_id: t.id, session_id: l.session_id, intent: 'resume' }); resume = 'accepted' }
    catch (e) { resume = `refused (${e.code}: ${e.payload?.message || e.message})` }
    if (resume !== 'accepted') {
      path = 'session.recover (action continue_from_history)'
      await k2.call('session.recover', { task_id: t.id, session_id: l.session_id, action: 'continue_from_history' })
    }
    await waitFor('the recovered session', async () => (await k2.session(l.session_id)).state === 'WAITING_FOR_INPUT', { timeout: 60000 })
    await k2.call('message.add', { task_id: t.id, session_id: l.session_id, content: 'after NONCE-KR1' })
    const ok = await answered(k2, l.session_id, 'NONCE-KR1')
    const later = readAgentLog(a.agentLog).slice(before)
    const native = later.some((e) => e.dir === 'in' && e.msg?.method === 'session/load') ? 'the same native conversation (session/load)' : 'a new native conversation (session/new)'
    const carried = later.some((e) => e.dir === 'in' && e.msg?.method === 'session/prompt' && JSON.stringify(e.msg.params).includes('long one'))
    return {
      works: ok,
      observed: `Kandev killed mid-turn with its process tree (the agent ${agentAlive ? 'survived' : 'died with it'}) and restarted on the same home: the session read ${after}; a plain resume was ${resume}; ${path} continued in ${native}${carried ? ', with the earlier prompt carried in the next prompt' : ''}; the next prompt was ${ok ? 'answered' : 'not answered'}`,
      concern: resume !== 'accepted' ? 'after a Kandev crash, recovery needs an explicit session.recover continue_from_history, and the interrupted prompt is not resent: afox must reissue the assignment' : null,
    }
  },
}

// --- main -----------------------------------------------------------------------
const args = parseArgs('kandev-api-coverage')
const names = args.opt('probes', Object.keys(PROBES).join(',')).split(',')
for (const n of names) {
  if (!PROBES[n]) { console.error(`kandev-api-coverage: unknown probe ${n}; known: ${Object.keys(PROBES).join(', ')}`); process.exit(2) }
}

async function main() {
  const ctx = { k: await startKandev(args), args }
  log(`kandev ${ctx.k.version}, home ${ctx.k.home}`)
  const out = args.out || `${ctx.k.home}/coverage.json`
  const results = []
  try {
    for (const name of names) {
      let r
      try { r = await PROBES[name](ctx) } catch (e) { r = { works: false, observed: `ERROR: ${e.message}` } }
      results.push({ probe: name, ...r })
      log(`${r.works ? 'WORKS' : 'FAILS'} ${name}: ${r.observed}${r.concern ? `\n           concern: ${r.concern}` : ''}`)
    }
    writeFileSync(out, JSON.stringify({ kandev: ctx.k.version, when: new Date().toISOString(), results }, null, 2))
    log(`report: ${out}`)
  } finally {
    await ctx.k.close({ keep: args.keep || out.startsWith(ctx.k.home) })
  }
  return results.every((r) => r.works)
}

main()
  .then((ok) => { process.exitCode = ok ? 0 : 1 })
  .catch((e) => { reportError('kandev-api-coverage', e); process.exitCode = 2 })
