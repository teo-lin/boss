#!/usr/bin/env node
// Does Kandev file a cancelled turn's output under the next turn?
//
// On 5 December, after a cancelled turn and a resume, Kandev recorded the cancelled
// prompt's answer under the new turn's ID. That run used a real model, so the fault
// could lie with Kandev, the harness or the model. This test removes the model: it
// registers qualify/fake-acp-agent.mjs as a Kandev custom ACP agent, whose every chunk
// carries the number of the prompt it answers, and compares Kandev's turn records with
// the agent's own log of what it sent and when.
//
//   node qualify/kandev-attribution.mjs --kandev <path to kandev executable>
//     [--port 38600] [--cases live-none,resume-none,...] [--keep] [--out report.json]
//
// Kandev runs against a throwaway home with a PATH holding only node, git and the
// system folders, so it finds no installed agent CLI to probe, and OLLAMA_HOST points
// at a closed port. Nothing reaches the user's own Kandev, agent histories or Ollama.
//
// Each case: start a task with a long prompt P1, cancel the turn mid-stream, optionally
// stop and resume the session, send P2 (a nonce assignment), then read the messages
// with their turns. Output tagged [p1 …] inside P2's turn is
//   - the runtime's fault if the agent sent all of it before P2 arrived;
//   - the agent's fault if the agent sent it after P2 arrived (the control cases).

import { writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { log, parseArgs, readAgentLog, reportError, sleep, startKandev, waitFor } from './kandev-lib.mjs'

const CASES = {
  // The agent behaves; any misfiling is Kandev's.
  'live-none': { flags: '--tail none', resume: false, control: false },
  'resume-none': { flags: '--tail none', resume: true, control: false },
  // Late output for P1 arrives after the cancel response but before P2 is sent.
  'live-late': { flags: '--tail after-cancel-response', resume: false, control: false },
  'resume-late': { flags: '--tail after-cancel-response', resume: true, control: false },
  // As above, but the late output is not in the saved history, so a session/load replay
  // cannot be its source: anything misfiled was held by Kandev across the restart.
  'resume-late-unsaved': { flags: '--tail after-cancel-response --tail-unsaved', resume: true, control: false },
  // Late tool calls rather than text: ACP asks clients to accept tool call updates
  // after a cancel, and a worker cancelled mid tool call produces exactly this.
  'live-late-tool': { flags: '--tail after-cancel-response --tail-kind tool', resume: false, control: false },
  // Nothing late on the wire: the agent saved P1 output it never streamed, and only the
  // session/load replay carries it. Goose replays its database on load.
  'resume-unsent': { flags: '--persist-unsent', resume: true, control: false },
  // Controls: the agent itself misbehaves inside P2's turn, so the check must notice.
  'control-next-prompt': { flags: '--tail next-prompt', resume: false, control: 'late-in-p2' },
  'control-stale': { flags: '--stale-answer', resume: false, control: 'stale' },
}

const args = parseArgs('kandev-attribution')
const caseNames = args.opt('cases', Object.keys(CASES).join(',')).split(',')
for (const c of caseNames) {
  if (!CASES[c]) { console.error(`kandev-attribution: unknown case ${c}; known: ${Object.keys(CASES).join(', ')}`); process.exit(2) }
}

// --- one case -------------------------------------------------------------------
const tags = (text) => [...String(text || '').matchAll(/\[p(\d+)[ \]]/g)].map((m) => Number(m[1]))
const labels = (text) => [...String(text || '').matchAll(/\[p\d+[^\]]*\]/g)].map((m) => m[0])

async function runCase(k, name) {
  const c = CASES[name]
  const { call, messages, session } = k
  const { profileId, agentLog } = await k.registerFakeAgent(name, `--chunks 60 --chunk-ms 150 ${c.flags}`)

  const nonce = `NONCE-${randomBytes(3).toString('hex').toUpperCase()}`
  const asg = `ASG-${randomBytes(2).toString('hex').toUpperCase()}`
  const P1 = 'P1: list two hundred books for a bookshelf, with a sentence on each.'
  const P2 = `P2: New assignment ${asg}. Reply with exactly one line containing only: ${nonce} ${asg}`

  const task = await k.createTask(`attribution ${name}`)
  const launch = await call('session.launch', { task_id: task.id, intent: 'start', agent_profile_id: profileId, executor_id: 'exec-local', prompt: P1 })
  const sid = launch.session_id
  log(`${name}: session ${sid} started`)

  // Cancel once P1 is visibly streaming.
  const turn1 = await waitFor('P1 to stream', async () => {
    const l = await messages(sid)
    const streaming = l.messages.some((m) => m.author_type === 'agent' && m.type === 'message' && /\[p1 (?:[5-9]|\d\d)\//.test(m.content))
    return streaming && l.turn_coverage?.active_turn_id
  })
  await call('agent.cancel_turn', { session_id: sid, expected_turn_id: turn1 })
  await waitFor('the cancelled turn to close', async () => (await messages(sid)).turn_coverage?.active_turn_id === null)
  await sleep(1500) // room for late output from the cancelled prompt
  log(`${name}: turn ${turn1.slice(0, 8)} cancelled`)

  let resumed = null
  if (c.resume) {
    await call('session.stop', { session_id: sid, task_id: task.id })
    const stopped = await waitFor('the session to stop', async () => {
      const s = await session(sid)
      return !['RUNNING', 'STARTING', 'WAITING_FOR_INPUT'].includes(s.state) && s.state
    })
    await call('session.launch', { task_id: task.id, session_id: sid, intent: 'resume' })
    await waitFor('the resumed session to be ready', async () => (await session(sid)).state === 'WAITING_FOR_INPUT', { timeout: 60000 })
    resumed = { stoppedState: stopped }
    log(`${name}: stopped (${stopped}) and resumed`)
  }

  await call('message.add', { task_id: task.id, session_id: sid, content: P2 })
  await waitFor('P2 to be answered', async () => {
    const l = await messages(sid)
    const u = l.messages.find((m) => m.author_type === 'user' && String(m.content).includes(nonce))
    return u && l.turn_coverage?.active_turn_id === null && l.turns.find((t) => t.id === u.turn_id)?.completed_at
  }, { timeout: 60000 })
  await sleep(1000)
  const final = await messages(sid)
  return analyse(name, c, { sid, nonce, P2, agentLog, final, resumed })
}

// --- verdict ----------------------------------------------------------------
// The agent's side, condensed: lifecycle calls, and the first chunk of each run of chunks.
function timeline(events) {
  const out = []
  let lastTag = null
  for (const e of events) {
    const m = e.msg || {}
    const at = new Date(e.t).toISOString()
    const u = m.params?.update
    if (e.dir === 'in' && m.method) { out.push(`${at} <- ${m.method}`); lastTag = null }
    else if (e.dir === 'out' && m.result?.stopReason) { out.push(`${at} -> stopReason ${m.result.stopReason}`); lastTag = null }
    else if (e.dir === 'out' && (u?.sessionUpdate?.endsWith('_chunk') || u?.sessionUpdate === 'tool_call')) {
      const text = u.sessionUpdate === 'tool_call' ? u.title : u.content?.text
      const tag = `${u.sessionUpdate} ${String(text).match(/^\[[^\]]*\]|^\S+/)?.[0] || ''}`
      const kind = tag.replace(/ \d+\/\d+\]$/, ']')
      if (kind !== lastTag) out.push(`${at} -> ${tag}`)
      lastTag = kind
    }
  }
  return out
}

function analyse(name, c, { sid, nonce, P2, agentLog, final, resumed }) {
  const ms = final.messages
  const turnOf = (pred) => ms.find(pred)?.turn_id
  const t1 = turnOf((m) => m.author_type === 'user' && String(m.content).startsWith('P1:'))
  const t2 = turnOf((m) => m.author_type === 'user' && String(m.content).includes(nonce))

  // Ground truth from the agent: when P2 arrived, and which prompt's output it sent after that.
  const events = readAgentLog(agentLog)
  const p2At = events.find((e) => e.dir === 'in' && e.msg?.method === 'session/prompt' && JSON.stringify(e.msg.params).includes(nonce))?.t
  // Where P1 output came from: live after P2 arrived (the agent's fault), live between the
  // cancel response and P2, or inside a session/load history replay.
  const sentAfterP2 = new Set(), betweenTurns = new Set(), replayed = new Set()
  const sourceOf = new Map() // chunk label, e.g. "[p1 tail 2/3]" -> where the agent sent it
  let loadId = null, idle = false
  for (const e of events) {
    const m = e.msg || {}
    const u = m.params?.update
    if (e.dir === 'in' && m.method === 'session/load') loadId = m.id
    else if (e.dir === 'out' && loadId !== null && m.id === loadId) loadId = null
    else if (e.dir === 'in' && m.method === 'session/prompt') idle = false
    else if (e.dir === 'out' && m.result?.stopReason) idle = true
    else if (e.dir === 'out' && u && u.sessionUpdate !== 'user_message_chunk') {
      const found = tags(JSON.stringify(u))
      const into = p2At && e.t >= p2At ? sentAfterP2 : loadId !== null ? replayed : idle ? betweenTurns : null
      if (into) found.forEach((n) => into.add(n))
      const where = into === sentAfterP2 ? 'sent after P2 arrived' : into === replayed ? 'replayed by session/load' : into === betweenTurns ? 'sent between turns' : 'sent during P1'
      for (const l of labels(JSON.stringify(u))) sourceOf.set(l, new Set([...(sourceOf.get(l) || []), where]))
    }
  }
  const loads = events.filter((e) => e.dir === 'in' && e.msg?.method === 'session/load').length
  const news = events.filter((e) => e.dir === 'in' && e.msg?.method === 'session/new').length

  // Kandev's record: which prompts' output it filed under P2's turn.
  // Tool calls keep their title and output in metadata, so search that too.
  const recorded = (m) => `${m.content || ''} ${m.type === 'script_execution' ? '' : JSON.stringify(m.metadata || {})}`
  const p1InT2 = ms.filter((m) => m.turn_id === t2 && (tags(recorded(m)).includes(1) || (m.author_type === 'user' && String(m.content).startsWith('P1:'))))
  const answer = ms.filter((m) => m.turn_id === t2 && m.author_type === 'agent' && m.type === 'message').map((m) => m.content).join('')
  const answeredP2 = answer.includes(nonce)

  const agentLate = sentAfterP2.has(1)
  let verdict
  if (!t1 || !t2) verdict = 'ERROR: could not find both prompts in Kandev\'s record'
  else if (t1 === t2) verdict = 'RUNTIME: both prompts filed under one turn'
  else if (p1InT2.length && !agentLate) {
    const misfiled = p1InT2.flatMap((m) => labels(recorded(m))).filter((l) => l.startsWith('[p1'))
    const how = [...new Set(misfiled.flatMap((l) => [...(sourceOf.get(l) || [])]))].join(' and ') || 'of unknown origin'
    verdict = `RUNTIME: P1 output (${how}) filed under P2's turn, though the agent sent it before P2`
  }
  else if (p1InT2.length && agentLate) verdict = 'agent: sent P1 output after P2 arrived; Kandev filed it where it arrived'
  else if (!answeredP2) verdict = 'agent: P2\'s turn holds no answer to P2'
  else verdict = 'clean'

  const expected = c.control === 'late-in-p2' ? verdict.startsWith('agent: sent P1') : c.control === 'stale' ? !answeredP2 && !verdict.startsWith('RUNTIME') : verdict === 'clean'
  return {
    case: name, sessionId: sid, resumed, verdict, ok: expected,
    agent: { sessionNew: news, sessionLoad: loads, sentP1AfterP2: agentLate, sentP1BetweenTurns: betweenTurns.has(1), replayedP1: replayed.has(1) },
    kandev: {
      turns: [...new Set(ms.map((m) => m.turn_id))].length,
      p1MessagesInP2Turn: p1InT2.map((m) => ({ id: m.id, author: m.author_type, type: m.type, content: String(m.content).slice(0, 160) })),
      p2Answer: answer.slice(0, 200),
    },
    agentTimeline: timeline(events),
    record: ms.map((m) => ({ at: m.created_at, turn: m.turn_id === t1 ? 'T1' : m.turn_id === t2 ? 'T2' : String(m.turn_id).slice(0, 8), author: m.author_type, type: m.type, content: recorded(m).trim().slice(0, 120) })),
  }
}

// --- main -----------------------------------------------------------------------
async function main() {
  const k = await startKandev(args)
  log(`kandev ${k.version}, home ${k.home}`)
  const out = args.out || `${k.home}/report.json`
  let ok = false
  try {
    const results = []
    for (const name of caseNames) {
      try { results.push(await runCase(k, name)) }
      catch (e) { results.push({ case: name, verdict: `ERROR: ${e.message}`, ok: false }) }
      const r = results.at(-1)
      log(`${r.ok ? 'PASS' : 'FAIL'} ${name}: ${r.verdict}`)
    }
    writeFileSync(out, JSON.stringify({ kandev: k.version, when: new Date().toISOString(), results }, null, 2))
    log(`report: ${out}`)
    for (const r of results.filter((x) => !x.ok && x.record)) {
      console.log(`
${r.case}: what the agent did`)
      for (const line of r.agentTimeline) console.log(`  ${line}`)
      console.log(`${r.case}: Kandev's record`)
      for (const m of r.record) console.log(`  ${String(m.at).slice(11, 23)} ${m.turn.padEnd(8)} ${m.author.padEnd(5)} ${m.type.padEnd(16)} ${m.content.slice(0, 70)}`)
    }
    ok = results.every((r) => r.ok)
  } finally {
    // The report and logs live in the home unless --out moved the report elsewhere.
    await k.close({ keep: args.keep || out.startsWith(k.home) })
  }
  return ok
}

main()
  .then((ok) => { process.exitCode = ok ? 0 : 1 })
  .catch((e) => { reportError('kandev-attribution', e); process.exitCode = 2 })
