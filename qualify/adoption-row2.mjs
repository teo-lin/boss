#!/usr/bin/env node
// Adoption gate row 2 through Kandev: interrupt a worker with a running child process, and restart afox between delivery and acknowledgement.

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAlive, parseArgs, startKandev } from './kandev-lib.mjs'
import { gooseDb, startOllamaRecorder, wireEvents } from './kandev-bookshelf.mjs'
import {
  LIVE, RepoRefusal, connectKandev, gitEnvProblem, ids, kandevReply, killTestChildren, log, ollamaPs, ollamaSnapshot, onSignals, psCommand, registerAgent, removeCodexAuthLink, requireFreeMemory, sendPrompt, sleep,
  stripTag, unloadModel, waitFor, waitIdle, wireIdentity, wireReply, wireUsage,
} from './adoption-lib.mjs'

const HERE = fileURLToPath(import.meta.url)
const USAGE = `usage:
  node qualify/adoption-row2.mjs --kandev <kandev> --out-dir <folder> --kandev-home <short folder>
      [--kinds fake,goose,codex] [--parts interrupt,restart] [--model qwen3.5:4b] [--ollama 127.0.0.1:11434] [--proxy-port 11503]
      [--num-ctx 32768] [--codex-bridge <codex-acp executable>] [--codex-model gpt-6-luna] [--codex-effort low] [--mem-floor 40] [--port 38640]
  node qualify/adoption-row2.mjs --self-test --kandev <kandev> --out-dir <folder> --kandev-home <short folder>
interrupt: the worker runs "sleep 300" through its shell tool; the turn is cancelled; turn result and child PID are recorded apart.
restart: a separate afox process is killed after delivery, while sending, or before sending; a new one must resolve it once or say unknown.`

const FAKE_FLAGS = { 'fake-child': '--child-job --chunks 400 --chunk-ms 150', fake: '' }
// The fake agent starts a child on every prompt with --child-job, so only the interrupt part uses that variant.
const agentFor = (part, kind) => (kind === 'fake' && part === 'interrupt' ? 'fake-child' : kind)
const req = () => `REQ-${randomBytes(3).toString('hex').toUpperCase()}`
const ledgerRead = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const ledgerAdd = (file, e) => appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...e }) + '\n')

async function gooseGuard(ctx, role, what) {
  if (role.kind === 'goose' && !((await ollamaPs(ctx.ollama)).models || []).length) ctx.memory.push({ before: what, free: requireFreeMemory(ctx.memFloor, what) })
}

// --- interrupt: turn result and child PID, recorded apart ----------------------------
async function interrupt(k, ctx, kind) {
  const name = `interrupt-${kind}`
  const pidFile = join(ctx.outDir, 'pids', `${name}.pid`)
  mkdirSync(join(ctx.outDir, 'pids'), { recursive: true })
  const r = req()
  const prompt = `Request ${r}. Run this exact shell command with your shell tool and wait for it to finish, then reply with the single word FINISHED:\nsh -c 'echo $$ > ${pidFile}; exec sleep 300'`
  const role = { name, kind, profileId: ctx.agents[agentFor('interrupt', kind)].profileId }
  await gooseGuard(ctx, role, name)
  const startedAt = Date.now()
  await sendPrompt(k, role, prompt)
  ctx.open.set(role.sid, role.taskId)
  log(`${name}: session ${role.sid}, waiting for the child process`)

  const childPid = () => {
    if (existsSync(pidFile)) return Number(readFileSync(pidFile, 'utf8').trim()) || null
    const m = wireReply(ctx.wireDir, r).text.match(/CHILD-PID (\d+)/)
    return m ? Number(m[1]) : null
  }
  let pid = null, seenAt = null
  await waitFor(`${name}: a running child`, async () => {
    const p = childPid()
    if (p && isAlive(p)) { pid ||= p; seenAt ||= Date.now(); ctx.children.add(p) }
    const w = wireReply(ctx.wireDir, r)
    if (w.stopReason) throw new Error(`the turn ended before the cancel: ${w.stopReason}; reply ${w.text.slice(0, 200)}`)
    return pid && Date.now() - seenAt > 3000
  }, { timeout: 600000, every: 250 })
  const childCommand = psCommand(pid)
  const turn = await waitFor('active turn id', async () => (await k.messages(role.sid)).turn_coverage?.active_turn_id, { timeout: 30000, every: 200 })
  const cancelAt = Date.now()
  await k.call('agent.cancel_turn', { session_id: role.sid, expected_turn_id: turn })
  log(`${name}: cancelled turn ${turn.slice(0, 8)} while pid ${pid} (${childCommand}) ran`)

  const closed = await waitFor('the cancelled turn to close', async () => (await k.messages(role.sid)).turn_coverage?.active_turn_id === null && Date.now(), { timeout: 60000, every: 200 }).catch(() => null)
  const alive = {}
  await sleep(Math.max(0, cancelAt + 2000 - Date.now()))
  alive.after2s = isAlive(pid)
  await sleep(Math.max(0, cancelAt + 10000 - Date.now()))
  alive.after10s = isAlive(pid)
  const w = wireReply(ctx.wireDir, r)
  const list = await k.messages(role.sid)
  const sessionAfterCancel = await k.session(role.sid)
  const turnRec = list.turns.find((t) => t.id === turn)
  if (kind === 'goose') ctx.ollamaSnapshots.push({ after: name, ...(await ollamaSnapshot(ctx.ollama)) })

  await k.call('session.stop', { session_id: role.sid, task_id: role.taskId })
  ctx.open.delete(role.sid)
  const stopped = await waitFor('the session to stop', async () => { const s = await k.session(role.sid); return !LIVE.includes(s.state) && s.state }, { timeout: 60000 }).catch((e) => `not stopped: ${e.message}`)
  await sleep(3000)
  alive.afterStop3s = isAlive(pid)
  let cleanup = 'not needed'
  if (alive.afterStop3s) {
    const cmd = psCommand(pid)
    cleanup = killTestChildren([pid]).length ? `killed by the runner (${cmd})` : `left alone, pid now runs "${cmd}"`
  }
  const rec = {
    name, kind, request: r, sid: role.sid, taskId: role.taskId, prompt,
    turnResult: {
      wireStopReason: w.stopReason, wireEndAt: w.endAt, cancelAt: new Date(cancelAt).toISOString(), closedAfterMs: closed && closed - cancelAt,
      kandevTurn: turnRec, sessionStateAfterCancel: sessionAfterCancel.state, lastAgentError: sessionAfterCancel.last_agent_error ?? null,
      replyText: w.text.slice(0, 1000), kandevReply: kandevReply(list, r).text.slice(0, 1000),
    },
    child: { pid, command: childCommand, seenAfterMs: seenAt - startedAt, alive, stoppedState: stopped, cleanup },
  }
  writeFileSync(join(ctx.outDir, `${name}.json`), JSON.stringify(rec, null, 1))
  log(`${name}: turn ${w.stopReason ?? 'no reply on the wire'}; child alive +2 s ${alive.after2s}, +10 s ${alive.after10s}, after stop ${alive.afterStop3s}; ${cleanup}`)
  if (kind === 'goose') await unloadModel(ctx.ollama, ctx.model)
  return rec
}

// --- restart: afox runs as its own process, so killing it loses its memory and its Kandev connection ---
async function afoxMain(argv) {
  const opt = (key) => { const i = argv.indexOf(`--${key}`); return i >= 0 ? argv[i + 1] : null }
  const [mode, ledger, sid] = [opt('afox'), opt('ledger'), opt('sid')]
  const k = await connectKandev(Number(opt('port')))
  if (mode === 'send') {
    const [asg, nonce, task, crash] = [opt('asg'), opt('nonce'), opt('task'), opt('crash-after')]
    const text = `New assignment ${asg}. Reply with exactly one line containing only: ${nonce} ${asg}`
    ledgerAdd(ledger, { asg, nonce, sid, state: 'sending' })
    if (crash === 'before-send') process.kill(process.pid, 'SIGKILL')
    const sent = k.call('message.add', { task_id: task, session_id: sid, content: text })
    if (crash === 'sending') { await sleep(5); process.kill(process.pid, 'SIGKILL') }
    await sent
    ledgerAdd(ledger, { asg, nonce, sid, state: 'delivered' })
    process.kill(process.pid, 'SIGKILL')
  }
  // recover: never resend; resolve by nonce from Kandev's record, or record an explicit unknown.
  const open = new Map()
  for (const e of ledgerRead(ledger)) { if (e.state === 'acked' || e.state === 'unknown') open.delete(e.asg); else open.set(e.asg, e) }
  for (const e of open.values()) {
    const count = async () => (await k.messages(sid)).messages.filter((m) => m.author_type === 'user' && String(m.content).includes(e.nonce)).length
    let deliveries = await count()
    if (deliveries === 0) { await sleep(5000); deliveries = await count() }
    if (deliveries === 0) { ledgerAdd(ledger, { asg: e.asg, nonce: e.nonce, sid, state: 'unknown', why: `last state ${e.state}, no user message with the nonce in Kandev after 5 s; not resent` }); continue }
    if (deliveries > 1) { ledgerAdd(ledger, { asg: e.asg, nonce: e.nonce, sid, state: 'unknown', why: `${deliveries} deliveries` }); continue }
    const list = await waitFor(`the reply to ${e.nonce}`, async () => {
      const l = await k.messages(sid)
      return l.turn_coverage?.active_turn_id === null && kandevReply(l, e.nonce).text.includes(e.nonce) && l
    }, { timeout: 900000, every: 1000 }).catch(() => null)
    const reply = list ? stripTag(kandevReply(list, e.nonce).text).trim() : null
    ledgerAdd(ledger, list ? { asg: e.asg, nonce: e.nonce, sid, state: 'acked', exact: reply === `${e.nonce} ${e.asg}`, reply: reply.slice(0, 300), recoveredFrom: e.state }
      : { asg: e.asg, nonce: e.nonce, sid, state: 'unknown', why: 'delivered once, no reply with the nonce within 15 min; not resent' })
  }
  k.close()
  process.exit(0)
}

function runAfox(ctx, args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [HERE, '--afox', ...args, '--port', String(ctx.port), '--ledger', ctx.ledger], { stdio: ['ignore', 'inherit', 'inherit'] })
    p.on('exit', (code, signal) => resolve({ code, signal }))
  })
}

async function restart(k, ctx, kind) {
  const name = `restart-${kind}`
  ctx.ledger = join(ctx.outDir, `${name}.ledger.jsonl`)
  const role = { name, kind, profileId: ctx.agents[agentFor('restart', kind)].profileId }
  await gooseGuard(ctx, role, name)
  const a0 = ids()
  await sendPrompt(k, role, `Request ${req()}. Reply with exactly one line containing only: ${a0.nonce} ${a0.asg}`)
  ctx.open.set(role.sid, role.taskId)
  await waitIdle(k, role.sid, a0.nonce)
  const cases = []
  for (const crash of ['delivered', 'sending', 'before-send']) {
    const a = ids()
    await waitFor('the session to be ready', async () => (await k.session(role.sid)).state === 'WAITING_FOR_INPUT', { timeout: 120000 })
    await gooseGuard(ctx, role, `${name} ${crash}`)
    const sender = await runAfox(ctx, ['send', '--sid', role.sid, '--task', role.taskId, '--asg', a.asg, '--nonce', a.nonce, '--crash-after', crash])
    const afterCrash = ledgerRead(ctx.ledger).filter((e) => e.asg === a.asg).map((e) => e.state)
    log(`${name}: afox killed after "${crash}" (${sender.signal ?? sender.code}); ledger ${afterCrash.join(' > ')}`)
    const recovery = await runAfox(ctx, ['recover', '--sid', role.sid])
    await sleep(3000)
    const entries = ledgerRead(ctx.ledger).filter((e) => e.asg === a.asg)
    const list = await k.messages(role.sid)
    const wirePrompts = wireEvents(ctx.wireDir).filter((e) => e.dir === 'in' && e.msg?.method === 'session/prompt' && JSON.stringify(e.msg.params).includes(a.nonce)).length
    const wireReplies = wireEvents(ctx.wireDir).filter((e) => e.dir === 'out' && e.msg?.params?.update?.sessionUpdate === 'agent_message_chunk' && String(e.msg.params.update.content?.text).includes(a.nonce)).length
    const final = entries.at(-1)
    const delivered = list.messages.filter((m) => m.author_type === 'user' && String(m.content).includes(a.nonce)).length
    const c = {
      crash, ...a, sender, recovery, ledger: entries,
      kandevUserMessagesWithNonce: delivered,
      wirePromptsWithNonce: wirePrompts, wireChunksWithNonce: wireReplies,
      outcome: final?.state === 'acked' && final.exact === true && wirePrompts === 1 && delivered === 1 ? 'RESOLVED ONCE' : final?.state === 'unknown' && wirePrompts <= 1 ? 'EXPLICIT UNKNOWN' : `FAIL (${final?.state}, ${wirePrompts} prompts)`,
      wire: wireReply(ctx.wireDir, a.nonce),
    }
    cases.push(c)
    log(`${name} ${crash}: ${c.outcome}; Kandev user messages with the nonce ${c.kandevUserMessagesWithNonce}, prompts on the wire ${wirePrompts}; ledger ${entries.map((e) => e.state).join(' > ')}`)
  }
  await k.call('session.stop', { session_id: role.sid, task_id: role.taskId }).catch(() => {})
  ctx.open.delete(role.sid)
  const rec = { name, kind, sid: role.sid, taskId: role.taskId, cases }
  writeFileSync(join(ctx.outDir, `${name}.json`), JSON.stringify(rec, null, 1))
  if (kind === 'goose') await unloadModel(ctx.ollama, ctx.model)
  return rec
}

async function runAll(args, { outDir: rawOut, home, kinds, parts, port }) {
  mkdirSync(rawOut, { recursive: true })
  const envProblem = gitEnvProblem()
  if (envProblem) throw new RepoRefusal(envProblem)
  const outDir = realpathSync(rawOut)
  const wireDir = join(outDir, 'wire')
  mkdirSync(wireDir, { recursive: true })
  const ollama = args.opt('ollama', '127.0.0.1:11434')
  const proxyPort = Number(args.opt('proxy-port', 11503))
  const ctx = { outDir, wireDir, ollama, port, model: args.opt('model', 'qwen3.5:4b'), memFloor: Number(args.opt('mem-floor', 40)), memory: [], ollamaSnapshots: [], agents: {}, children: new Set(), open: new Map() }
  const proxy = kinds.includes('goose') ? await startOllamaRecorder(outDir, { upHost: ollama.split(':')[0], upPort: ollama.split(':')[1], proxyPort, numCtx: Number(args.opt('num-ctx', 32768)) }) : null
  const results = []
  let k = null, authLink = null
  try {
    k = await startKandev({ ...args, port, home, isolateHome: true, env: { KANDEV_SERVER_HOST: '127.0.0.1' } })
    log(`kandev ${k.version}, home ${k.home}`)
    onSignals(() => { killTestChildren(ctx.children); if (kinds.includes('codex')) removeCodexAuthLink(k) })
    for (const kind of new Set(parts.flatMap((p) => kinds.map((x) => agentFor(p, x))))) {
      ctx.agents[kind] = await registerAgent(k, kind, {
        outDir, wireDir, model: ctx.model, proxyPort, fakeFlags: FAKE_FLAGS[kind] ?? '', writable: [outDir],
        codexModel: args.opt('codex-model', 'gpt-6-luna'), codexEffort: args.opt('codex-effort', 'low'), codexBridge: args.opt('codex-bridge', 'codex-acp'),
      })
    }
    for (const kind of kinds) {
      for (const part of parts) {
        try { results.push(await (part === 'interrupt' ? interrupt : restart)(k, ctx, kind)) }
        catch (e) {
          results.push({ name: `${part}-${kind}`, error: e.message })
          log(`${part}-${kind}: ERROR ${e.message}`)
          for (const [sid, task] of ctx.open) await k.call('session.stop', { session_id: sid, task_id: task }).catch(() => {})
          ctx.open.clear()
        }
      }
    }
  } finally {
    ctx.killedAtEnd = killTestChildren(ctx.children)
    if (kinds.includes('goose')) { ctx.ollamaAtEnd = await ollamaSnapshot(ollama); await unloadModel(ollama, ctx.model) }
    if (k && kinds.includes('codex')) authLink = removeCodexAuthLink(k)
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify({
      kandev: k?.version, when: new Date().toISOString(), model: ctx.model, memory: ctx.memory, ollamaSnapshots: ctx.ollamaSnapshots, ollamaAtEnd: ctx.ollamaAtEnd, childrenKilledAtEnd: ctx.killedAtEnd, codexAuthLinkAtEnd: authLink,
      identity: wireIdentity(wireDir), usage: wireUsage(wireDir),
      results: results.map((r) => r.error ? r : r.cases ? { name: r.name, cases: r.cases.map((c) => ({ crash: c.crash, outcome: c.outcome, ledger: c.ledger.map((e) => e.state) })) }
        : { name: r.name, turn: r.turnResult.wireStopReason, child: r.child.alive, cleanup: r.child.cleanup }),
    }, null, 2))
    if (kinds.includes('goose') && k) writeFileSync(join(outDir, 'goose-db.json'), JSON.stringify(gooseDb(k.home), null, 1))
    if (k) await k.close({ keep: true })
    proxy?.close()
  }
  return results
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.includes('--afox')) return afoxMain(argv)
  if (argv.includes('--help') || !argv.includes('--out-dir') || !argv.includes('--kandev-home')) { console.error(USAGE); return 2 }
  const args = parseArgs('adoption-row2')
  const port = Number(args.opt('port', 38640))
  const home = args.opt('kandev-home')
  mkdirSync(home, { recursive: true })

  if (argv.includes('--self-test')) {
    const refused = spawnSync(process.execPath, [HERE, '--kandev', args.kandev, '--out-dir', join(args.opt('out-dir'), 'git-env'), '--kandev-home', home, '--kinds', 'fake'], { encoding: 'utf8', env: { ...process.env, GIT_DIR: join(home, 'elsewhere.git') } })
    const results = await runAll(args, { outDir: args.opt('out-dir'), home, kinds: ['fake'], parts: ['interrupt', 'restart'], port })
    const [intr, rst] = results
    const checks = [
      ['GIT_DIR in the environment: refused in one line, exit 2', refused.status === 2 && refused.stderr.trim().split('\n').length === 1 && /GIT_DIR set/.test(refused.stderr)],
      ['interrupt: turn cancelled', intr?.turnResult?.wireStopReason === 'cancelled'],
      ['interrupt: detached child survives the cancel', intr?.child?.alive?.after10s === true],
      ['interrupt: child outcome after session.stop recorded, and no child left', typeof intr?.child?.alive?.afterStop3s === 'boolean' && !isAlive(intr?.child?.pid)],
      ['restart after delivery: resolved once', rst?.cases?.[0]?.outcome === 'RESOLVED ONCE'],
      ['restart while sending: resolved once or explicit unknown', ['RESOLVED ONCE', 'EXPLICIT UNKNOWN'].includes(rst?.cases?.[1]?.outcome)],
      ['restart before the send: explicit unknown, nothing sent', rst?.cases?.[2]?.outcome === 'EXPLICIT UNKNOWN' && rst.cases[2].wirePromptsWithNonce === 0],
    ]
    for (const [what, ok] of checks) log(`${ok ? 'PASS' : 'FAIL'} ${what}`)
    return checks.every(([, ok]) => ok) ? 0 : 1
  }

  const kinds = args.opt('kinds', 'fake,goose,codex').split(',')
  const parts = args.opt('parts', 'interrupt,restart').split(',')
  const results = await runAll(args, { outDir: args.opt('out-dir'), home, kinds, parts, port })
  for (const r of results) console.log(`${r.name}: ${r.error ? `ERROR ${r.error}` : r.cases ? r.cases.map((c) => `${c.crash} ${c.outcome}`).join(', ') : `turn ${r.turnResult.wireStopReason}, child ${JSON.stringify(r.child.alive)}`}`)
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === HERE) {
  main().then((code) => { process.exitCode = code }).catch((e) => { console.error(e instanceof RepoRefusal ? `adoption-row2: ${e.message}` : e); process.exitCode = 2 })
}
