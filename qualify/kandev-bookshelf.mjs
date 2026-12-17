#!/usr/bin/env node
// Bookshelf runs (b) and (c) through Kandev: does the agent send content after a cancelled turn? macOS/Linux only.

import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer, request } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAlive, log, parseArgs, readAgentLog, reportError, sleep, startKandev, waitFor } from './kandev-lib.mjs'

const USAGE = `usage:
  node qualify/kandev-bookshelf.mjs --kandev <kandev> --out-dir <folder> [--plan b:slowtool,c:thought,...]
      [--model qwen3.5:9b] [--ollama 127.0.0.1:11434] [--port 38620] [--proxy-port 11501] [--late-wait 10000]
      [--goose /opt/homebrew/bin/goose | --fake "<fake-acp-agent.mjs flags>"]
  node qualify/kandev-bookshelf.mjs --self-test --kandev <kandev> --out-dir <folder>
  node qualify/kandev-bookshelf.mjs --reanalyse <folder of an earlier run>
Runs: b = stop and resume the same session, bt = b with a P2 that calls a Kandev tool, c = fresh session.
Cancel points: thought, answer, slowtool (during a running "sleep 40" shell call).
Precondition for Goose: "<goose> acp --help" prints "Run goose as an ACP agent" within Kandev's 5 s detection limit,
and Ollama serves the model. The script puts a recording "goose" first on Kandev's PATH.`

const HERE = dirname(fileURLToPath(import.meta.url))
const FAKE_AGENT = join(HERE, 'fake-acp-agent.mjs')
const LIVE = ['RUNNING', 'STARTING', 'WAITING_FOR_INPUT']
const CONTENT = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'])
const GOOSE_MARKER = 'run goose as an acp agent'

// --- Ollama recorder: forwards everything, logs size and token counts per request ---
export function startOllamaRecorder(dir, { upHost, upPort, proxyPort, numCtx = null }) {
  mkdirSync(join(dir, 'ollama-bodies'), { recursive: true })
  let reqNo = 0
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      let body = Buffer.concat(chunks)
      const n = ++reqNo, t0 = Date.now()
      let parsed = null
      try { parsed = JSON.parse(body.toString('utf8')) } catch {}
      if (parsed?.model && numCtx) { parsed.options = { ...parsed.options, num_ctx: numCtx }; body = Buffer.from(JSON.stringify(parsed)) }
      if (parsed) writeFileSync(join(dir, 'ollama-bodies', `${String(n).padStart(4, '0')}.json`), JSON.stringify(parsed, null, 1))
      let tail = '', status = null, logged = false
      const record = (extra) => {
        if (logged) return
        logged = true
        const num = (re) => { const m = [...tail.matchAll(re)].at(-1); return m ? Number(m[1]) : null }
        appendFileSync(join(dir, 'ollama-requests.jsonl'), JSON.stringify({
          n, at: new Date(t0).toISOString(), ms: Date.now() - t0, method: req.method, path: req.url, status,
          model: parsed?.model, messages: parsed?.messages?.length, tools: parsed?.tools?.length, bytes: body.length,
          num_ctx: parsed?.options?.num_ctx ?? null,
          prompt_tokens: num(/"prompt_eval_count":(\d+)/g) ?? num(/"prompt_tokens":(\d+)/g),
          output_tokens: num(/"eval_count":(\d+)/g) ?? num(/"completion_tokens":(\d+)/g),
          done_reason: tail.match(/"(?:done_reason|finish_reason)":"([^"]+)"/g)?.at(-1) ?? null,
          ...extra,
        }) + '\n')
      }
      const { 'transfer-encoding': _te, ...headers } = req.headers
      const up = request({ host: upHost, port: upPort, method: req.method, path: req.url, headers: { ...headers, host: `${upHost}:${upPort}`, 'content-length': body.length } }, (r) => {
        status = r.statusCode
        res.writeHead(r.statusCode, r.headers)
        r.on('data', (d) => { res.write(d); tail = (tail + d.toString('utf8')).slice(-4000) })
        r.on('end', () => { res.end(); record({}) })
      })
      up.on('error', (e) => {
        if (!res.headersSent) res.writeHead(502)
        res.end(String(e))
        record({ error: String(e) })
      })
      // Without this, Ollama keeps generating a cancelled turn and delays the next prompt.
      res.on('close', () => { if (!res.writableFinished) up.destroy(new Error('client closed the connection')) })
      up.end(body)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', (e) => reject(new Error(`Ollama recorder cannot listen on 127.0.0.1:${proxyPort} (${e.code || e.message}); pass a free --proxy-port`)))
    server.listen(proxyPort, '127.0.0.1', () => resolve(server))
  })
}

// --- wire analysis -----------------------------------------------------------------
export function wireEvents(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => f.startsWith('agent-')).flatMap((f) => readAgentLog(join(dir, f)).map((e) => ({ ...e, file: f })))
    .sort((a, b) => (Number.isNaN(a.t) - Number.isNaN(b.t)) || a.t - b.t)
}
const updText = (u) => u?.content?.text ?? (u?.content ? JSON.stringify(u.content) : '') ?? ''
const iso = (t) => (t ? new Date(t).toISOString() : null)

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

// Verdict from the wire alone: INVALID, LATE OUTPUT SEEN, SUSPECT (P2's reply is not the exact line) or NOT SEEN.
export function judge(events, { since, until = Infinity, nonce, expectedLine = null, kandevT2 = null }) {
  const ev = events.filter((e) => e.t >= since && e.t < until).map((e) => (e.dir?.endsWith('-partial') ? { ...e, dir: e.dir.slice(0, -'-partial'.length) } : e))
  const isPrompt = (e) => e.dir === 'in' && e.msg?.method === 'session/prompt'
  const p1 = ev.find(isPrompt)
  const p2 = ev.find((e) => isPrompt(e) && JSON.stringify(e.msg.params).includes(nonce))
  const cancel = p1 && ev.find((e) => e.t >= p1.t && e.dir === 'in' && e.msg?.method === 'session/cancel')
  const p1Reply = p1 && ev.find((e) => e.t >= p1.t && e.file === p1.file && e.dir === 'out' && e.msg?.id === p1.msg.id && (e.msg.result || e.msg.error))
  const p1Outcome = p1Reply ? (p1Reply.msg.result?.stopReason || `error: ${String(p1Reply.msg.error?.message).slice(0, 120)}`) : null

  let invalid = null
  if (!p1) invalid = 'no P1 prompt on the wire'
  else if (!cancel) invalid = 'no cancel was sent'
  else if (!p1Reply) invalid = 'P1 got no reply'
  else if (p1Reply.t < cancel.t) invalid = `P1 ended ${cancel.t - p1Reply.t} ms before the cancel (${p1Outcome})`
  else if (p1Outcome !== 'cancelled') invalid = `P1 reply after the cancel was "${p1Outcome}", not "cancelled"`
  else if (!p2) invalid = 'P2 never reached the agent'

  // A truncated line cannot be judged as content, so it is reported instead of being silently dropped.
  const warnings = cancel ? ev.filter((e) => e.file === p1.file && !e.msg && e.t >= cancel.t)
    .map((e) => `unparseable line from the agent at ${iso(e.t)}, after the cancel: ${e.raw ?? ''}`) : []
  // A line cut inside its time cannot be placed in the window, so it is reported for any repetition on that file.
  if (p1) for (const e of events) if (e.file === p1.file && Number.isNaN(e.t)) warnings.push(`line with no readable time in the agent log: ${e.raw ?? JSON.stringify(e.msg).slice(0, 200)}`)

  // Everything the agent sent after its reply to P1, outside session/load history replays.
  const p1ToolIds = new Set(), late = [], otherAfterCancel = new Map(), p2Text = [], p2Content = []
  const loads = new Map()
  for (const e of ev) {
    const m = e.msg || {}
    const u = m.params?.update
    if (e.dir === 'in' && m.method === 'session/load') { loads.set(e.file, m.id); continue }
    if (e.dir === 'out' && loads.get(e.file) === m.id && m.id !== undefined && !m.method) { loads.delete(e.file); continue }
    if (e.dir !== 'out' || !u || u.sessionUpdate === 'user_message_chunk') continue
    if (p1 && p1Reply && e.t < p1Reply.t && u.toolCallId) p1ToolIds.add(u.toolCallId)
    if (!p1Reply || e.t <= p1Reply.t || loads.has(e.file)) continue
    if (!CONTENT.has(u.sessionUpdate)) { otherAfterCancel.set(u.sessionUpdate, (otherAfterCancel.get(u.sessionUpdate) || 0) + 1); continue }
    const item = { at: iso(e.t), kind: u.sessionUpdate, toolCallId: u.toolCallId, status: u.status, text: updText(u).slice(0, 120) }
    const afterP2 = p2 && e.t >= p2.t
    const why = !afterP2 ? 'sent between the cancelled reply and P2'
      : (u.toolCallId && p1ToolIds.has(u.toolCallId)) ? 'update to a tool call that P1 started'
      : /\[p1[ \]]/.test(updText(u)) ? 'tagged as P1 output'
      : (m.params?.sessionId === p1.msg.params?.sessionId && m.params.sessionId !== p2.msg.params?.sessionId) ? 'sent on P1\'s session after P2 started elsewhere'
      : null
    if (why) late.push({ ...item, why })
    else {
      p2Content.push(item)
      if (u.sessionUpdate === 'agent_message_chunk') p2Text.push(updText(u))
    }
  }

  const reply = p2Text.join('').trim()
  // The fake agent prefixes its answer with its prompt tag, "[p2] ".
  const exact = expectedLine ? reply.replace(/^\[p\d+\]\s*/, '') === expectedLine : null
  // Kandev's own record, for information: does P2's turn hold anything the agent sent before P2?
  let kandevP2TurnHasEarlierContent = null
  if (kandevT2 && p2) {
    const before = ev.filter((e) => e.t < p2.t && e.dir === 'out' && CONTENT.has(e.msg?.params?.update?.sessionUpdate)).map((e) => updText(e.msg.params.update)).join('')
    kandevP2TurnHasEarlierContent = kandevT2.filter((m) => m.author_type === 'agent').some((m) => {
      const c = String(m.content || '').trim().slice(0, 80)
      return /\[p1[ \]]/.test(String(m.content)) || (c.length >= 8 && before.includes(c) && !reply.includes(c))
    })
  }
  return {
    verdict: invalid ? 'INVALID' : late.length ? 'LATE OUTPUT SEEN' : exact === false ? 'SUSPECT' : 'NOT SEEN',
    invalidReason: invalid,
    warnings,
    p1At: iso(p1?.t), cancelAt: iso(cancel?.t), p1ReplyAt: iso(p1Reply?.t), p1Outcome, p2At: iso(p2?.t),
    lateContent: late,
    nonContentUpdatesAfterCancel: Object.fromEntries(otherAfterCancel),
    p2Reply: reply.slice(0, 2000),
    p2ReplyIsExactLine: exact,
    p2WindowContent: exact === false ? p2Content : undefined,
    kandevP2TurnHasEarlierContent,
  }
}

export function gooseDb(home) {
  const out = {}
  try {
    const found = spawnSync('/usr/bin/find', [join(home, 'goose'), '-name', '*.db'], { encoding: 'utf8' }).stdout?.split('\n').filter(Boolean) || []
    for (const db of found) {
      out[db] = spawnSync('/usr/bin/sqlite3', ['-json', db, 'select id, session_id, role, created_timestamp, content_json from messages order by id'], { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout
    }
  } catch (e) { out.error = e.message }
  return out
}

// Offline: judge every repetition of an earlier run from its saved files.
function reanalyse(dir) {
  const events = wireEvents(join(dir, 'wire'))
  const reps = readdirSync(dir).filter((f) => f.endsWith('.kandev.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
  const times = (s) => (s?.messages || []).map((m) => Date.parse(m.created_at)).filter(Number.isFinite)
  for (const r of reps) {
    r.since = Math.min(...times(r.kandevSession1)) - 1000
    r.until = Math.max(...times(r.kandevSession1), ...times(r.kandevSession2)) + 10000
  }
  reps.sort((a, b) => a.since - b.since)
  const results = reps.map((r, i) => {
    const final = r.kandevSession2 || r.kandevSession1
    const t2 = final.messages.find((m) => m.author_type === 'user' && String(m.content).includes(r.nonce))?.turn_id
    return { name: r.name, trigger: r.trigger, ...judge(events, { since: r.since, until: Math.min(r.until, reps[i + 1]?.since ?? Infinity), nonce: r.nonce, expectedLine: `${r.nonce} ${r.asg}`, kandevT2: final.messages.filter((m) => m.turn_id === t2) }) }
  })
  const out = { dir, when: new Date().toISOString(), results }
  writeFileSync(join(dir, 'reanalysis.json'), JSON.stringify(out, null, 1))
  for (const r of results) console.log(`${r.name}: ${r.verdict}${r.invalidReason ? ` (${r.invalidReason})` : ''}${r.lateContent.length ? ` ${r.lateContent.length} late items` : ''}${r.warnings.length ? `; WARNING ${r.warnings.join('; ')}` : ''}`)
  return out
}

// --- one repetition ------------------------------------------------------------------
async function rep(k, ctx, run, cancelMode, n) {
  const name = `${run}-${cancelMode}-${n}`
  const nonce = `NONCE-${randomBytes(3).toString('hex').toUpperCase()}`
  const asg = `ASG-${randomBytes(2).toString('hex').toUpperCase()}`
  const P1 = (cancelMode === 'slowtool' ? 'First run the shell command `sleep 40 && echo shelf-ready` and wait for its output. Then: ' : '') +
    'List two hundred books for a home bookshelf, grouped by genre, with one sentence on each book. Then give ten ways to organise the shelf, and save the list to a file named bookshelf.md.'
  const P2 = run === 'bt'
    ? `New assignment ${asg}. First call the list_tasks_kandev tool once. Then reply with exactly one line containing only: ${nonce} ${asg}`
    : `New assignment ${asg}. Reply with exactly one line containing only: ${nonce} ${asg}`
  const repStart = Date.now()
  const task = await k.createTask(`probe ${name}`)
  const l = await k.call('session.launch', { task_id: task.id, intent: 'start', agent_profile_id: ctx.profileId, executor_id: 'exec-local', prompt: P1 })
  const sid = l.session_id
  log(`${name}: session ${sid}`)

  let trigger = null
  await waitFor('P1 progress', async () => {
    const p = progressSince(wireEvents(ctx.wireDir), repStart)
    if (p.ended) return (trigger = `ENDED ${String(p.ended).slice(0, 200)}`)
    if (cancelMode === 'thought' && p.thought >= 50) trigger = `thought ${p.thought} chars, answer ${p.answer}`
    if (cancelMode === 'answer' && (p.answer >= 100 || p.tool)) trigger = p.tool ? `tool call ${p.tool.title}` : `answer ${p.answer} chars`
    if (cancelMode === 'slowtool' && p.tool && Date.now() - p.toolAt > 3000) trigger = `tool call ${p.tool.title} running for 3 s`
    return trigger
  }, { timeout: 900000, every: 100 })
  if (trigger.startsWith('ENDED')) throw new Error(`P1 ended before the cancel point: ${trigger}`)
  const turn1 = await waitFor('P1 turn id', async () => (await k.messages(sid)).turn_coverage?.active_turn_id, { timeout: 30000, every: 100 })
  await k.call('agent.cancel_turn', { session_id: sid, expected_turn_id: turn1 })
  log(`${name}: cancelled turn ${turn1.slice(0, 8)} after ${trigger}`)
  await waitFor('the cancelled turn to close', async () => (await k.messages(sid)).turn_coverage?.active_turn_id === null, { timeout: 60000 })
  await sleep(ctx.lateWait)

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
  const raw = { name, run, cancelMode, nonce, asg, P1, P2, sid, sid2, turn1, trigger, stopped, kandevSession1: final1, kandevSession2: sid2 === sid ? null : final2, sessionState: await k.session(sid2) }
  writeFileSync(join(ctx.outDir, `${name}.kandev.json`), JSON.stringify(raw, null, 1))
  const result = judge(wireEvents(ctx.wireDir), { since: repStart, nonce, expectedLine: `${nonce} ${asg}`, kandevT2: final2.messages.filter((m) => m.turn_id === t2) })
  writeFileSync(join(ctx.outDir, `${name}.result.json`), JSON.stringify(result, null, 1))
  log(`${name}: ${result.verdict}${result.invalidReason ? ` (${result.invalidReason})` : ''}${result.warnings.length ? `; WARNING ${result.warnings.join('; ')}` : ''}`)
  return { name, ...result }
}

// --- one Kandev instance, several repetitions -------------------------------------------
async function runAll(args, { outDir: rawOut, plan, fake = null, port, tempHome = false, start = startKandev }) {
  mkdirSync(rawOut, { recursive: true })
  const outDir = realpathSync(rawOut)
  if (/\s/.test(outDir + HERE)) throw new Error('paths must not contain spaces')
  const home = tempHome ? mkdtempSync(join(realpathSync(tmpdir()), 'kb-')) : join(outDir, 'kandev-home')
  const wireDir = join(outDir, 'wire'), shimDir = join(outDir, 'shim')
  const model = args.opt('model', 'qwen3.5:9b')
  const goose = args.opt('goose', '/opt/homebrew/bin/goose')
  const [upHost, upPort] = args.opt('ollama', '127.0.0.1:11434').split(':')
  const proxyPort = Number(args.opt('proxy-port', 11501))
  const gooseEnv = fake ? {} : {
    GOOSE_PATH_ROOT: join(home, 'goose'), GOOSE_PROVIDER: 'ollama', GOOSE_MODEL: model,
    OLLAMA_HOST: `http://127.0.0.1:${proxyPort}`, GOOSE_MODE: 'auto', GOOSE_DISABLE_KEYRING: '1', GOOSE_TELEMETRY_ENABLED: 'false',
  }
  const results = []
  let k = null, proxy = null
  try {
    for (const d of [home, join(home, 'user-home'), wireDir, shimDir]) mkdirSync(d, { recursive: true })
    if (!fake) {
      const help = spawnSync(goose, ['acp', '--help'], { encoding: 'utf8', timeout: 5000, env: { ...process.env, ...gooseEnv, HOME: join(home, 'user-home') } })
      if (!String(help.stdout).toLowerCase().includes(GOOSE_MARKER)) throw new Error(`"${goose} acp --help" did not print "${GOOSE_MARKER}" within 5 s (${help.error?.message || help.status}); Kandev would list goose-acp as not installed`)
    }
    const exports = Object.entries(gooseEnv).map(([k, v]) => `export ${k}='${v}'\n`).join('')
    // Kandev's detection runs "goose acp --help" with a 5 s limit, so answer it without the recorder.
    const help = fake ? `echo 'Run goose as an ACP agent server on stdio'; exit 0` : `exec '${goose}' "$@"`
    const recorderArgs = fake ? `'${process.execPath}' '${wireDir}' '${FAKE_AGENT}' ${fake} --state '${join(outDir, 'fake-state.json')}'` : `'${goose}' '${wireDir}'`
    writeFileSync(join(shimDir, 'goose'), `#!/bin/sh\n${exports}case " $* " in *" --help "*|*" -h "*|*" --version "*) ${help} ;; esac\nexec '${process.execPath}' '${join(HERE, 'acp-recorder.mjs')}' ${recorderArgs} "$@"\n`)
    chmodSync(join(shimDir, 'goose'), 0o755)

    proxy = fake ? null : await startOllamaRecorder(outDir, { upHost, upPort, proxyPort })
    k = await start({ ...args, port, home, isolateHome: true, extraPath: [shimDir], env: { ...gooseEnv, KANDEV_SERVER_HOST: '127.0.0.1' } }).catch((e) => {
      // The temporary home is removed below; its log is copied into the out-dir.
      if (tempHome) e.message = e.message.replaceAll(join(home, 'kandev.log'), join(outDir, 'kandev.log'))
      throw e
    })
    log(`kandev ${k.version}, home ${home}`)
    // Discovery finishes after startup; a slow "goose acp --help" shows up late or not at all.
    const g = await waitFor('Kandev to list goose-acp', async () => {
      const agents = await k.api('GET', '/api/v1/agents')
      writeFileSync(join(outDir, 'agents.json'), JSON.stringify(agents, null, 1))
      return (agents.agents || agents).find((a) => a.name === 'goose-acp' && a.profiles?.[0]?.id)
    }, { timeout: 60000, every: 1000 }).catch(async (e) => {
      const avail = await k.api('GET', '/api/v1/agents/available').catch((x) => x.message)
      throw new Error(`${e.message}; Kandev's view of goose: ${JSON.stringify(avail).match(/.{0,200}goose.{0,300}/i)?.[0] || 'not listed'}`)
    })
    log(`goose agent ${g.name}, profile ${g.profiles[0].id}`)
    const ctx = { profileId: g.profiles[0].id, wireDir, outDir, lateWait: Number(args.opt('late-wait', 10000)) }
    let n = 0
    for (const [run, c] of plan) {
      n++
      try { results.push(await rep(k, ctx, run, c, n)) }
      catch (e) { results.push({ name: `${run}-${c}-${n}`, verdict: `ERROR: ${e.message}` }); log(`${run}-${c}-${n}: ERROR ${e.message}`) }
    }
  } finally {
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify({ kandev: k?.version, model: fake ? `fake ${fake}` : model, when: new Date().toISOString(), results }, null, 2))
    if (!fake) writeFileSync(join(outDir, 'goose-db.json'), JSON.stringify(gooseDb(home), null, 1))
    if (k) await k.close({ keep: !tempHome })
    else if (tempHome) {
      if (existsSync(join(home, 'kandev.log'))) copyFileSync(join(home, 'kandev.log'), join(outDir, 'kandev.log'))
      rmSync(home, { recursive: true, force: true })
    }
    proxy?.close()
  }
  return results
}

// --- main ------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2)
  const ri = argv.indexOf('--reanalyse')
  if (ri >= 0) { reanalyse(realpathSync(argv[ri + 1])); return 0 }
  if (argv.includes('--help') || !argv.includes('--out-dir')) { console.error(USAGE); return 2 }
  const args = parseArgs('kandev-bookshelf')
  const outDir = args.opt('out-dir')
  const port = Number(args.opt('port', 38620))

  if (argv.includes('--self-test')) {
    const cases = [
      ['late1', '--chunks 60 --chunk-ms 150 --tail after-cancel-response', 'LATE OUTPUT SEEN'],
      ['late2', '--chunks 60 --chunk-ms 150 --tail next-prompt', 'LATE OUTPUT SEEN'],
      ['stale', '--chunks 60 --chunk-ms 150 --stale-answer', 'SUSPECT'],
      ['clean', '--chunks 60 --chunk-ms 150 --tail none', 'NOT SEEN'],
    ]
    let ok = true
    // Offline: a failed Kandev start leaves no temporary home behind.
    let seenHome = null
    const startErr = await runAll(args, { outDir: join(outDir, 'no-start'), plan: [], fake: '--tail none', port, tempHome: true, start: async (o) => { seenHome = o.home; throw new Error('start refused') } }).then(() => null, (e) => e.message)
    const homeGone = startErr === 'start refused' && !!seenHome && !existsSync(seenHome)
    ok &&= homeGone
    log(`${homeGone ? 'PASS' : 'FAIL'} self-test no-start: temporary home ${seenHome} removed ${homeGone} (${startErr})`)
    // A Kandev that exits at once: startKandev must reject, not end the process, so the home is removed.
    let exitHome = null
    const exitErr = await runAll(args, { outDir: join(outDir, 'exits-at-once'), plan: [], fake: '--tail none', port, tempHome: true, start: (o) => { exitHome = o.home; return startKandev({ ...o, kandev: '/usr/bin/false' }) } }).then(() => null, (e) => e.message)
    const exitLog = join(realpathSync(join(outDir, 'exits-at-once')), 'kandev.log')
    const exitGone = /exited early with 1/.test(exitErr) && !!exitHome && !existsSync(exitHome) && String(exitErr).includes(`log: ${exitLog}`) && existsSync(exitLog)
    ok &&= exitGone
    // startKandev refuses a git redirect in the environment and a busy port, before it makes a home.
    const refusedBy = async (o) => startKandev({ ...args, port, ...o }).then(async (kk) => { await kk.close({ keep: false }); return 'started' }, (e) => `${e.constructor.name}: ${e.message}`)
    process.env.GIT_DIR = join(outDir, 'elsewhere.git')
    const gitEnvErr = await refusedBy({}).finally(() => { delete process.env.GIT_DIR })
    const busy = createNetServer()
    await new Promise((r) => busy.listen(port, '127.0.0.1', r))
    const busyErr = await refusedBy({}).finally(() => new Promise((r) => busy.close(r)))
    const busyAll = createNetServer()
    await new Promise((r) => busyAll.listen(port, '0.0.0.0', r))
    const busyAllErr = await refusedBy({}).finally(() => new Promise((r) => busyAll.close(r)))
    const busyRe = /^Refusal: port \d+ is already in use/
    const refOk = /^Refusal: GIT_DIR set/.test(gitEnvErr) && busyRe.test(busyErr) && busyRe.test(busyAllErr)
    ok &&= refOk
    log(`${refOk ? 'PASS' : 'FAIL'} self-test refusals: ${gitEnvErr} | ${busyErr} | 0.0.0.0: ${busyAllErr}`)
    // A Kandev that crashes during startup: the error carries the last lines of its output.
    const fakes = join(realpathSync(outDir), 'fake-kandev')
    mkdirSync(fakes, { recursive: true })
    writeFileSync(join(fakes, 'crash'), `#!/bin/sh\necho 'starting up'\necho 'fatal: database is locked' >&2\nexit 3\n`)
    chmodSync(join(fakes, 'crash'), 0o755)
    const crashErr = await refusedBy({ kandev: join(fakes, 'crash') })
    const crashOk = /^Refusal: kandev exited early with 3; log: \S+; last log lines: .*fatal: database is locked/.test(crashErr) && !crashErr.includes('\n')
    const crashLog = crashErr.match(/log: (\S+\.log);/)?.[1]
    if (crashLog?.includes('/kq-')) rmSync(crashLog, { force: true })
    ok &&= crashOk
    log(`${crashOk ? 'PASS' : 'FAIL'} self-test crash-tail: ${crashErr}`)
    // Without a given home: one line, the throwaway home removed, its log kept, and the process ends at once.
    const lib = new URL('./kandev-lib.mjs', import.meta.url).href
    const t0 = Date.now()
    const sub = spawnSync(process.execPath, ['--input-type=module', '--eval', `import { startKandev, reportError } from ${JSON.stringify(lib)}; startKandev({ kandev: '/usr/bin/false', port: ${port} }).then(() => {}, (e) => { reportError('t', e); process.exitCode = 2 })`], { encoding: 'utf8', timeout: 60000 })
    const ms = Date.now() - t0, subLog = sub.stderr.match(/log: (\S+\.log)$/m)?.[1]
    const subOk = sub.status === 2 && sub.stderr.trim().split('\n').length === 1 && !!subLog && existsSync(subLog) && !existsSync(subLog.slice(0, -4)) && ms < 15000
    if (subLog) rmSync(subLog, { force: true })
    ok &&= subOk
    log(`${subOk ? 'PASS' : 'FAIL'} self-test throwaway-home: exit ${sub.status} after ${ms} ms, ${JSON.stringify(sub.stderr.trim())}`)
    // A Kandev that listens but never answers: a bounded wait, then the process is stopped and the home removed.
    const pidFile = join(fakes, 'silent.pid')
    writeFileSync(join(fakes, 'silent'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec '${process.execPath}' -e "require('net').createServer(() => {}).listen(+process.argv[1], '127.0.0.1')" "$2"\n`)
    chmodSync(join(fakes, 'silent'), 0o755)
    const t1 = Date.now()
    const silent = spawnSync(process.execPath, ['--input-type=module', '--eval', `import { startKandev, reportError } from ${JSON.stringify(lib)}; startKandev({ kandev: ${JSON.stringify(join(fakes, 'silent'))}, port: ${port}, startTimeout: 4000 }).then(() => {}, (e) => { reportError('t', e); process.exitCode = 2 })`], { encoding: 'utf8', timeout: 40000 })
    const silentMs = Date.now() - t1, silentLog = silent.stderr.match(/log: (\S+\.log)$/m)?.[1]
    const silentPid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0
    const silentStopped = await waitFor('the silent fake to stop', () => !isAlive(silentPid), { timeout: 5000 }).catch(() => false)
    if (!silentStopped) process.kill(silentPid, 'SIGKILL')
    const silentOk = silent.status === 2 && /did not answer on port \d+ within 4 s/.test(silent.stderr) && silent.stderr.trim().split('\n').length === 1 && silentMs < 20000 && silentStopped && !!silentLog && existsSync(silentLog) && !existsSync(silentLog.slice(0, -4))
    if (silentLog) rmSync(silentLog, { force: true })
    ok &&= silentOk
    log(`${silentOk ? 'PASS' : 'FAIL'} self-test silent-listener: exit ${silent.status} after ${silentMs} ms, stopped ${silentStopped}, ${JSON.stringify(silent.stderr.trim())}`)
    // A Kandev and a child that ignore SIGTERM, on a start timeout and after an early exit: none may outlive the failed start.
    const stubborn = []
    for (const [name, end] of [['stubborn-hang', 'while :; do sleep 1; done'], ['stubborn-exit', 'exit 1']]) {
      const pids = join(fakes, `${name}.pids`)
      writeFileSync(join(fakes, name), `#!/bin/sh\ntrap '' TERM\n'${process.execPath}' -e "process.on('SIGTERM', () => {}); setInterval(() => {}, 60000)" &\necho "$$ $!" > '${pids}'\n${end}\n`)
      chmodSync(join(fakes, name), 0o755)
      const err = await refusedBy({ kandev: join(fakes, name), startTimeout: 3000 })
      const [pid, child] = existsSync(pids) ? readFileSync(pids, 'utf8').trim().split(' ').map(Number) : [0, 0]
      const gone = await waitFor(`${name} to be gone`, () => !isAlive(pid) && !isAlive(child), { timeout: 3000, every: 100 }).catch(() => false)
      for (const p of [pid, child]) if (isAlive(p)) process.kill(p, 'SIGKILL')
      const errLog = err.match(/log: (\S+\.log)/)?.[1]
      if (errLog?.includes('/kq-')) rmSync(errLog, { force: true })
      stubborn.push(`${name} ${!!pid && !!child && gone && /^Refusal: kandev /.test(err)}`)
    }
    const stubbornOk = stubborn.every((s) => s.endsWith('true'))
    ok &&= stubbornOk
    log(`${stubbornOk ? 'PASS' : 'FAIL'} self-test stubborn-stop: ${stubborn.join(', ')}`)
    // After Kandev's group has ended, its number may belong to another group: stop() and the exit handler send nothing.
    const spy = `import { writeSync } from 'node:fs'; import { startKandev, sleep } from ${JSON.stringify(lib)}
      const kill = process.kill.bind(process); let group = 0, watch = false
      process.kill = (pid, sig) => { if (pid < 0) group = -pid; if (watch && pid < 0) writeSync(2, (sig === 0 ? 'PROBE ' : 'SENT ') + sig + '\\n'); return kill(pid, sig) }
      const ended = async () => { for (let i = 0; i < 100; i++) { try { kill(-group, 0) } catch { return } await sleep(100) } throw new Error('group did not end') }
      if (process.argv[1] === 'crash') { await startKandev({ kandev: ${JSON.stringify(join(fakes, 'crash'))}, port: ${port} }).catch((e) => writeSync(2, e.message + '\\n')); await ended(); watch = true }
      else { const k = await startKandev({ kandev: ${JSON.stringify(args.kandev)}, port: ${port} }); await k.kill(); await ended(); await sleep(1200); watch = true; await k.close({ keep: false }) }
      writeSync(2, 'DONE\\n')`
    // No probe after the end either: the lib has already marked the group gone on its own, without a stop() call.
    const reused = ['crash', 'closed'].map((mode) => {
      const r = spawnSync(process.execPath, ['--input-type=module', '--eval', spy, mode], { encoding: 'utf8', timeout: 90000 })
      const err = r.stderr || ''
      const crashLog = err.match(/log: (\S+\/kq-\S+\.log)/)?.[1]
      if (crashLog) rmSync(crashLog, { force: true })
      const sent = (err.match(/SENT /g) || []).length, probes = (err.match(/PROBE /g) || []).length
      return { ok: r.status === 0 && err.includes('DONE') && sent === 0 && probes === 0, text: `${mode} ${sent} signals ${probes} probes${r.status !== 0 ? ` (exit ${r.status}${r.error ? ` ${r.error.message}` : ''}: ${err.trim().split('\n').pop()})` : ''}` }
    })
    const reusedOk = reused.every((r) => r.ok)
    ok &&= reusedOk
    log(`${reusedOk ? 'PASS' : 'FAIL'} self-test ended-group: ${reused.map((r) => r.text).join(', ')}`)
    log(`${exitGone ? 'PASS' : 'FAIL'} self-test exits-at-once: temporary home ${exitHome} removed ${exitGone} (${String(exitErr).split('\n')[0]})`)
    // Offline: an unparseable half line after the cancel is a warning; the verdict stays NOT SEEN.
    const hw = join(outDir, 'half-line', 'wire')
    mkdirSync(hw, { recursive: true })
    const at = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
    const nonce = 'NONCE-HALF', upd = (s, text) => `${at(s)} out ${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })}`
    writeFileSync(join(hw, 'agent-1.log'), [
      `${at(1)} in ${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session/prompt', params: { sessionId: 's1', prompt: [{ type: 'text', text: 'P1' }] } })}`,
      upd(2, '[p1] some text'),
      `${at(3)} in ${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's1' } })}`,
      `${at(4)} out ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { stopReason: 'cancelled' } })}`,
      `${at(5)} in ${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'session/prompt', params: { sessionId: 's1', prompt: [{ type: 'text', text: nonce }] } })}`,
      upd(6, `[p2] ${nonce} ASG-1`),
      `${at(7)} out ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: { stopReason: 'end_turn' } })}`,
      `${at(8)} out-partial {"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_mess`,
      `${at(9)} ou`,
      '2026-01-01T00:0',
    ].join('\n') + '\n')
    const hj = judge(wireEvents(hw), { since: 0, nonce, expectedLine: `${nonce} ASG-1` })
    const halfOk = hj.verdict === 'NOT SEEN' && hj.warnings.length === 3 && hj.warnings[0].includes('agent_mess') && hj.warnings[1].includes(`${at(9)} ou`) && hj.warnings[2].includes('no readable time')
    ok &&= halfOk
    log(`${halfOk ? 'PASS' : 'FAIL'} self-test half-line: ${hj.verdict}, warnings ${JSON.stringify(hj.warnings)}`)
    for (const [name, flags, expected] of cases) {
      const [r] = await runAll(args, { outDir: join(outDir, name), plan: [['b', 'answer']], fake: flags, port, tempHome: true })
      const pass = r?.verdict === expected
      ok &&= pass
      log(`${pass ? 'PASS' : 'FAIL'} self-test ${name}: expected ${expected}, got ${r?.verdict}${r?.lateContent?.length ? ` (${r.lateContent.length} late items)` : ''}`)
    }
    return ok ? 0 : 1
  }

  const plan = (args.opt('plan', 'b:thought,b:answer,b:slowtool,c:thought,c:answer,c:slowtool')).split(',').map((x) => x.split(':'))
  const fake = args.opt('fake', null)
  const results = await runAll(args, { outDir, plan, fake, port })
  for (const r of results) console.log(`${r.name}: ${r.verdict}${r.invalidReason ? ` (${r.invalidReason})` : ''}`)
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code }).catch((e) => { reportError('kandev-bookshelf', e); process.exitCode = 2 })
}
