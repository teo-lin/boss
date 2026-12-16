#!/usr/bin/env node
// Bookshelf test, runs (b) and (c): real Goose and a local Ollama model through Kandev.
//
// kandev-attribution.mjs showed that Kandev files output arriving between turns under
// the next turn. This test asks whether real Goose produces such output. A recorder
// (acp-recorder.mjs) sits between Kandev and `goose acp` as the `goose` on Kandev's
// PATH and logs every ACP line with its time; an HTTP recorder in front of Ollama logs
// each model request's token count, since a truncated context is the other suspect.
//
//   node qualify/kandev-bookshelf.mjs --kandev <kandev> --out-dir <folder>
//     [--runs b,c] [--cancel thought,answer,slowtool] [--plan b:slowtool,c:thought,...] [--model qwen3.5:9b]
//     [--ollama 127.0.0.1:11434] [--port 38620] [--proxy-port 11501] [--goose <goose>]
//
// Sequence per repetition: start a task with a long prompt P1, cancel it mid-turn, wait,
// stop the session, then either (b) resume the same native session or (c) launch a
// fresh session, and send P2: a nonce assignment. Verdict per repetition:
//   KANDEV FAULT   Kandev filed under P2's turn output that Goose sent before P2 arrived;
//   AGENT FAULT    Goose sent stale (P1) output after P2 arrived, or no answer to P2;
//   NOT REPRODUCED P2's turn holds only P2's answer.
// Run bt is (b) with a P2 that first calls a Kandev task tool, as on 5 December.

import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { log, parseArgs, readAgentLog, sleep, startKandev, waitFor } from './kandev-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const args = parseArgs('kandev-bookshelf')
const outDir = args.opt('out-dir', null)
if (!outDir) { console.error('kandev-bookshelf: pass --out-dir <folder for evidence>'); process.exit(2) }
const runs = args.opt('runs', 'b,c').split(',')
const cancels = args.opt('cancel', 'thought,answer,slowtool').split(',')
const model = args.opt('model', 'qwen3.5:9b')
const [upHost, upPort] = args.opt('ollama', '127.0.0.1:11434').split(':')
const proxyPort = Number(args.opt('proxy-port', 11501))
const goose = args.opt('goose', '/opt/homebrew/bin/goose')
const LIVE = ['RUNNING', 'STARTING', 'WAITING_FOR_INPUT']

// --- Ollama recorder: forwards everything, logs size and token counts per request ---
let reqNo = 0
function startOllamaRecorder(dir) {
  mkdirSync(join(dir, 'ollama-bodies'), { recursive: true })
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const n = ++reqNo, t0 = Date.now()
      let parsed = null
      try { parsed = JSON.parse(body.toString('utf8')) } catch {}
      if (parsed) writeFileSync(join(dir, 'ollama-bodies', `${String(n).padStart(4, '0')}.json`), JSON.stringify(parsed, null, 1))
      const up = request({ host: upHost, port: upPort, method: req.method, path: req.url, headers: { ...req.headers, host: `${upHost}:${upPort}` } }, (r) => {
        res.writeHead(r.statusCode, r.headers)
        let tail = ''
        r.on('data', (d) => { res.write(d); tail = (tail + d.toString('utf8')).slice(-4000) })
        r.on('end', () => {
          res.end()
          const num = (re) => { const m = [...tail.matchAll(re)].at(-1); return m ? Number(m[1]) : null }
          appendFileSync(join(dir, 'ollama-requests.jsonl'), JSON.stringify({
            n, at: new Date(t0).toISOString(), ms: Date.now() - t0, method: req.method, path: req.url, status: r.statusCode,
            model: parsed?.model, messages: parsed?.messages?.length, tools: parsed?.tools?.length, bytes: body.length,
            options: parsed?.options, num_ctx: parsed?.options?.num_ctx ?? null,
            prompt_tokens: num(/"prompt_eval_count":(\d+)/g) ?? num(/"prompt_tokens":(\d+)/g),
            output_tokens: num(/"eval_count":(\d+)/g) ?? num(/"completion_tokens":(\d+)/g),
            done_reason: tail.match(/"(?:done_reason|finish_reason)":"([^"]+)"/g)?.at(-1) ?? null,
          }) + '\n')
        })
      })
      up.on('error', (e) => {
        if (!res.headersSent) res.writeHead(502)
        res.end(String(e))
        appendFileSync(join(dir, 'ollama-requests.jsonl'), JSON.stringify({ n, at: new Date(t0).toISOString(), ms: Date.now() - t0, error: String(e) }) + '\n')
      })
      // A client that hangs up (Goose cancelling a turn) must stop the generation upstream too.
      res.on('close', () => { if (!res.writableFinished) up.destroy(new Error('client closed the connection')) })
      up.end(body)
    })
  })
  return new Promise((resolve) => server.listen(proxyPort, '127.0.0.1', () => resolve(server)))
}

// --- wire analysis -----------------------------------------------------------------
function wireEvents(dir) {
  return readdirSync(dir).filter((f) => f.startsWith('agent-')).flatMap((f) => readAgentLog(join(dir, f)).map((e) => ({ ...e, file: f })))
    .sort((a, b) => a.t - b.t)
}
const updText = (u) => u?.content?.text ?? (u?.content ? JSON.stringify(u.content) : '') ?? ''
function progressSince(events, since) {
  let thought = 0, answer = 0, tool = null, toolAt = null, ended = null
  for (const e of events) {
    if (e.t < since || e.dir !== 'out') continue
    const u = e.msg?.params?.update
    if (u?.sessionUpdate === 'agent_thought_chunk') thought += updText(u).length
    if (u?.sessionUpdate === 'agent_message_chunk') answer += updText(u).length
    if (u?.sessionUpdate === 'tool_call' && !tool) { tool = u; toolAt = e.t }
    if (e.msg?.result?.stopReason || (e.msg?.error && e.msg?.id !== undefined)) ended = e.msg.result?.stopReason || e.msg.error.message
  }
  return { thought, answer, tool, toolAt, ended }
}

function gooseDb(home) {
  const root = join(home, 'goose')
  const found = spawnSync('/usr/bin/find', [root, '-name', '*.db'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  const out = {}
  for (const db of found) {
    const tables = spawnSync('/usr/bin/sqlite3', [db, '.tables'], { encoding: 'utf8' }).stdout
    out[db] = { tables }
    if (/\bmessages\b/.test(tables)) {
      out[db].messages = spawnSync('/usr/bin/sqlite3', ['-json', db, 'select * from messages order by id'], { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout
    }
  }
  return out
}

function analyse({ rep, events, repStart, nonce, kandevT2, kandevAll }) {
  const ev = events.filter((e) => e.t >= repStart)
  const p1At = ev.find((e) => e.dir === 'in' && e.msg?.method === 'session/prompt')?.t
  const cancelResp = ev.find((e) => e.dir === 'out' && e.msg?.result?.stopReason === 'cancelled')
  const p2Ev = ev.find((e) => e.dir === 'in' && e.msg?.method === 'session/prompt' && JSON.stringify(e.msg.params).includes(nonce))
  const p2At = p2Ev?.t
  const cancelIn = ev.find((e) => e.dir === 'in' && e.msg?.method === 'session/cancel')
  // Classify everything Goose sent after the cancel request.
  const after = { duringP1AfterCancel: [], betweenTurns: [], replayed: [], afterP2: [] }
  let loadId = null, idle = false
  const toolIdsBeforeP2 = new Set(), toolIdsAfterP2 = new Set()
  const textBeforeP2 = [], textAfterP2 = []
  for (const e of ev) {
    const m = e.msg || {}
    const u = m.params?.update
    if (e.dir === 'in' && m.method === 'session/load') loadId = m.id
    else if (e.dir === 'out' && loadId !== null && m.id === loadId) loadId = null
    else if (e.dir === 'in' && m.method === 'session/prompt') idle = false
    else if (e.dir === 'out' && m.result?.stopReason) idle = true
    else if (e.dir === 'out' && u && u.sessionUpdate !== 'user_message_chunk') {
      const isAfterP2 = p2At && e.t >= p2At
      if (!isAfterP2 && loadId === null) {
        textBeforeP2.push(updText(u))
        if (u.toolCallId) toolIdsBeforeP2.add(u.toolCallId)
      }
      if (isAfterP2) { textAfterP2.push(updText(u)); if (u.toolCallId) toolIdsAfterP2.add(u.toolCallId) }
      const item = { at: new Date(e.t).toISOString(), kind: u.sessionUpdate, id: u.toolCallId, status: u.status, text: updText(u).slice(0, 120) }
      if (isAfterP2) after.afterP2.push(item)
      else if (loadId !== null) after.replayed.push(item)
      else if (idle && cancelIn && e.t > cancelIn.t) after.betweenTurns.push(item)
      else if (cancelIn && e.t > cancelIn.t) after.duringP1AfterCancel.push(item)
    }
  }
  const before = textBeforeP2.join(''), afterTxt = textAfterP2.join('')
  // Kandev's P2 turn: where did each agent message come from?
  const misfiled = []
  for (const m of kandevT2.filter((x) => x.author_type === 'agent')) {
    const c = String(m.content || '').trim()
    const meta = JSON.stringify(m.metadata || {})
    const toolHit = [...toolIdsBeforeP2].find((id) => !toolIdsAfterP2.has(id) && (meta.includes(id) || c.includes(id)))
    const probe = c.slice(0, 80)
    const textBefore = probe.length >= 8 && before.includes(probe) && !afterTxt.includes(probe)
    if (toolHit || textBefore) misfiled.push({ id: m.id, type: m.type, why: toolHit ? `tool call ${toolHit} started before P2` : 'text Goose sent before P2', content: c.slice(0, 160) })
  }
  const p2Answer = kandevT2.filter((m) => m.author_type === 'agent' && m.type === 'message').map((m) => m.content).join('')
  const staleTools = [...toolIdsAfterP2].filter((id) => toolIdsBeforeP2.has(id))
  const staleAfterP2 = /book|shelf|genre|novel/i.test(afterTxt) || staleTools.length > 0
  let verdict
  if (!p2At) verdict = 'ERROR: P2 never reached Goose'
  else if (misfiled.length) verdict = 'KANDEV FAULT: output Goose sent before P2 is filed under P2\'s turn'
  else if (staleAfterP2 || !afterTxt.includes(nonce)) verdict = `AGENT FAULT: after P2 arrived Goose sent ${staleAfterP2 ? 'bookshelf content' : 'no nonce answer'}`
  else if (!p2Answer.includes(nonce)) verdict = 'KANDEV FAULT: Goose answered P2 but Kandev\'s P2 turn lacks it'
  else verdict = 'NOT REPRODUCED: P2\'s turn holds only P2\'s answer'
  return {
    verdict,
    wire: {
      p1At: p1At && new Date(p1At).toISOString(), cancelAt: cancelIn && new Date(cancelIn.t).toISOString(),
      cancelResponseAt: cancelResp && new Date(cancelResp.t).toISOString(), p2At: p2At && new Date(p2At).toISOString(),
      sessionNew: ev.filter((e) => e.dir === 'in' && e.msg?.method === 'session/new').length,
      sessionLoad: ev.filter((e) => e.dir === 'in' && e.msg?.method === 'session/load').length,
      ...Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v.length])),
      staleToolCallsAfterP2: staleTools, betweenTurnsItems: after.betweenTurns, duringP1AfterCancelItems: after.duringP1AfterCancel.slice(0, 20), afterP2Text: afterTxt.slice(0, 300),
    },
    kandev: { misfiled, p2Answer: p2Answer.slice(0, 300), t2Messages: kandevT2.map((m) => ({ author: m.author_type, type: m.type, content: String(m.content).slice(0, 160) })), totalMessages: kandevAll.length },
  }
}

// --- one repetition ------------------------------------------------------------------
async function rep(k, ctx, run, cancelMode, n) {
  const name = `${run}-${cancelMode}-${n}`
  const nonce = `NONCE-${randomBytes(3).toString('hex').toUpperCase()}`
  const asg = `ASG-${randomBytes(2).toString('hex').toUpperCase()}`
  const P1 = (cancelMode === 'slowtool' ? 'First run the shell command `sleep 40 && echo shelf-ready` and wait for its output. Then: ' : '') +
    'List two hundred books for a home bookshelf, grouped by genre, with one sentence on each book. Then give ten ways to organise the shelf, and save the list to a file named bookshelf.md.'
  // Run bt: as b, but P2 first needs a Kandev task tool, as the 5 December instruction did.
  const P2 = run === 'bt'
    ? `New assignment ${asg}. First call the list_tasks_kandev tool once. Then reply with exactly one line containing only: ${nonce} ${asg}`
    : `New assignment ${asg}. Reply with exactly one line containing only: ${nonce} ${asg}`
  const repStart = Date.now()
  const task = await k.createTask(`probe ${name}`)
  const l = await k.call('session.launch', { task_id: task.id, intent: 'start', agent_profile_id: ctx.profileId, executor_id: 'exec-local', prompt: P1 })
  const sid = l.session_id
  log(`${name}: session ${sid}`)

  // Cancel on what Goose actually sent, read from the recorder.
  let trigger = null
  await waitFor('P1 progress', async () => {
    const p = progressSince(wireEvents(ctx.wireDir), repStart)
    if (cancelMode === 'thought' && p.thought >= 50) trigger = `thought ${p.thought} chars, answer ${p.answer}`
    if (cancelMode === 'answer' && (p.answer >= 100 || p.tool)) trigger = p.tool ? `tool call ${p.tool.title}` : `answer ${p.answer} chars`
    if (cancelMode === 'tool' && p.tool) trigger = `tool call ${p.tool.title} (${p.tool.status})`
    if (cancelMode === 'tool' && !p.tool && p.answer >= 1500) trigger = `no tool call; answer ${p.answer} chars`
    // Cancel while a slow shell command runs: the most likely source of late tool output.
    if (cancelMode === 'slowtool' && p.tool && Date.now() - p.toolAt > 3000) trigger = `tool call ${p.tool.title} running for 3 s`
    if (!trigger && p.ended) trigger = `ENDED ${String(p.ended).slice(0, 200)}`
    return trigger
  }, { timeout: 900000, every: 100 })
  if (trigger.startsWith('ENDED')) throw new Error(`P1 ended before the cancel point: ${trigger}`)
  const turn1 = await waitFor('P1 turn id', async () => (await k.messages(sid)).turn_coverage?.active_turn_id, { timeout: 30000, every: 100 })
  await k.call('agent.cancel_turn', { session_id: sid, expected_turn_id: turn1 })
  log(`${name}: cancelled turn ${turn1.slice(0, 8)} after ${trigger}`)
  await waitFor('the cancelled turn to close', async () => (await k.messages(sid)).turn_coverage?.active_turn_id === null, { timeout: 60000 })
  await sleep(10000) // room for late output from the cancelled prompt

  await k.call('session.stop', { session_id: sid, task_id: task.id })
  const stopped = await waitFor('the session to stop', async () => { const s = await k.session(sid); return !LIVE.includes(s.state) && s.state }, { timeout: 60000 })
  let sid2 = sid
  if (run === 'b' || run === 'bt') {
    await k.call('session.launch', { task_id: task.id, session_id: sid, intent: 'resume' })
    await waitFor('the resumed session to be ready', async () => (await k.session(sid)).state === 'WAITING_FOR_INPUT', { timeout: 120000 })
    await k.call('message.add', { task_id: task.id, session_id: sid, content: P2 })
  } else {
    const l2 = await k.call('session.launch', { task_id: task.id, intent: 'start', agent_profile_id: ctx.profileId, executor_id: 'exec-local', prompt: P2 })
    sid2 = l2.session_id
  }
  log(`${name}: stopped (${stopped}), ${sid2 === sid ? 'resumed' : `fresh session ${sid2}`}, P2 sent`)
  await waitFor('P2 to be answered', async () => {
    const lst = await k.messages(sid2)
    const u = lst.messages.find((m) => m.author_type === 'user' && String(m.content).includes(nonce))
    return u && lst.turn_coverage?.active_turn_id === null && lst.turns.find((t) => t.id === u.turn_id)?.completed_at
  }, { timeout: 900000, every: 1000 })
  await sleep(5000)

  const final1 = await k.messages(sid)
  const final2 = sid2 === sid ? final1 : await k.messages(sid2)
  const t2 = final2.messages.find((m) => m.author_type === 'user' && String(m.content).includes(nonce))?.turn_id
  const result = analyse({
    rep: name, events: wireEvents(ctx.wireDir), repStart, nonce,
    kandevT2: final2.messages.filter((m) => m.turn_id === t2), kandevAll: final2.messages,
  })
  const raw = { name, run, cancelMode, nonce, asg, P1, P2, sid, sid2, turn1, trigger, stopped, kandevSession1: final1, kandevSession2: sid2 === sid ? null : final2, sessionState: await k.session(sid2) }
  writeFileSync(join(ctx.outDir, `${name}.kandev.json`), JSON.stringify(raw, null, 1))
  writeFileSync(join(ctx.outDir, `${name}.result.json`), JSON.stringify(result, null, 1))
  log(`${name}: ${result.verdict}`)
  return { name, ...result }
}

// --- main ------------------------------------------------------------------------
async function main() {
  mkdirSync(outDir, { recursive: true })
  const home = join(outDir, 'kandev-home')
  const wireDir = join(outDir, 'wire')
  const shimDir = join(outDir, 'shim')
  for (const d of [home, wireDir, shimDir]) mkdirSync(d, { recursive: true })
  if (/\s/.test(outDir + HERE)) throw new Error('paths must not contain spaces')

  const proxy = await startOllamaRecorder(outDir)
  const gooseEnv = {
    GOOSE_PATH_ROOT: join(home, 'goose'), GOOSE_PROVIDER: 'ollama', GOOSE_MODEL: model,
    OLLAMA_HOST: `http://127.0.0.1:${proxyPort}`, GOOSE_MODE: 'auto', GOOSE_DISABLE_KEYRING: '1', GOOSE_TELEMETRY_ENABLED: 'false',
  }
  const shim = join(shimDir, 'goose')
  writeFileSync(shim, `#!/bin/sh\n${Object.entries(gooseEnv).map(([k, v]) => `export ${k}='${v}'`).join('\n')}\nexec '${process.execPath}' '${join(HERE, 'acp-recorder.mjs')}' '${goose}' '${wireDir}' "$@"\n`)
  chmodSync(shim, 0o755)

  const k = await startKandev({ ...args, home, extraPath: [shimDir], env: { ...gooseEnv, KANDEV_SERVER_HOST: '127.0.0.1' } })
  log(`kandev ${k.version}, home ${home}`)
  const results = []
  try {
    const agents = await k.api('GET', '/api/v1/agents')
    writeFileSync(join(outDir, 'agents.json'), JSON.stringify(agents, null, 1))
    const g = (agents.agents || agents).find((a) => /goose/i.test(a.name || a.id || ''))
    const profileId = g?.profiles?.[0]?.id
    if (!profileId) throw new Error(`no Goose profile; agents: ${(agents.agents || agents).map((a) => a.name).join(', ')}`)
    log(`goose agent ${g.name}, profile ${profileId}`)
    const ctx = { profileId, wireDir, outDir }
    let n = 0
    const plan = args.opt('plan', null)?.split(',').map((x) => x.split(':')) ?? runs.flatMap((r) => cancels.map((c) => [r, c]))
    for (const [run, c] of plan) {
      n++
      try { results.push(await rep(k, ctx, run, c, n)) }
      catch (e) { results.push({ name: `${run}-${c}-${n}`, verdict: `ERROR: ${e.message}` }); log(`${run}-${c}-${n}: ERROR ${e.message}`) }
    }
  } finally {
    writeFileSync(join(outDir, 'goose-db.json'), JSON.stringify(gooseDb(home), null, 1))
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify({ kandev: k.version, model, when: new Date().toISOString(), results }, null, 2))
    await k.close({ keep: true })
    proxy.close()
  }
  for (const r of results) console.log(`${r.name}: ${r.verdict}`)
}

main().catch((e) => { console.error(e); process.exitCode = 2 })
