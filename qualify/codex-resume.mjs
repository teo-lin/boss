#!/usr/bin/env node
// Usage: codex-resume.mjs --out <absolute dir> [--runs 3] [--first 1] [--bridge <codex-acp>] [--model gpt-6-luna] [--effort low] [--stop term|kill] [--method load|resume|control]; control = session/new, must NOT recall turn 1.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import { descendants } from '../src/gate/acp.mjs'
import { ids, initDisposableRepo, removeCodexAuthLink, writeAgentShim } from './adoption-lib.mjs'

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt }
const out = opt('out')
if (!out || !isAbsolute(out)) { console.error('--out <absolute dir> is required'); process.exit(2) }
const runs = Number(opt('runs', '3')), first = Number(opt('first', '1'))
const bridge = opt('bridge', 'codex-acp'), model = opt('model', 'gpt-6-luna'), effort = opt('effort', 'low')
const stopMode = opt('stop', 'term'), want = opt('method', 'load')
const TURN_MS = 240_000
const codexHome = join(out, 'codex-home')
const live = new Set()

function client(shim, cwd, wireName) {
  const p = spawn(shim, [], { cwd, stdio: ['pipe', 'pipe', 'ignore'], detached: true })
  live.add(p)
  p.on('exit', () => live.delete(p))
  const pending = new Map(), updates = []
  let buf = '', id = 0
  const write = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  p.stdout.setEncoding('utf8')
  p.stdout.on('data', (d) => {
    buf += d
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      let m
      try { m = JSON.parse(buf.slice(0, i)) } catch { m = null }
      buf = buf.slice(i + 1)
      if (!m) continue
      if (m.id !== undefined && !m.method) { pending.get(m.id)?.(m); pending.delete(m.id) }
      else if (m.method === 'session/request_permission') {
        const no = m.params?.options?.find((o) => String(o.kind).startsWith('reject')) // unattended: decline, never grant
        write({ id: m.id, result: { outcome: no ? { outcome: 'selected', optionId: no.optionId } : { outcome: 'cancelled' } } })
      } else if (m.id !== undefined) write({ id: m.id, error: { code: -32601, message: 'not supported by this probe' } })
      else if (m.method === 'session/update') updates.push({ at: Date.now(), update: m.params?.update, sessionId: m.params?.sessionId })
    }
  })
  const req = (method, params, ms = 60_000) => new Promise((res) => {
    const i = ++id
    const t = setTimeout(() => { pending.delete(i); res({ error: { message: `no answer to ${method} within ${ms} ms` } }) }, ms)
    pending.set(i, (m) => { clearTimeout(t); res(m) })
    write({ id: i, method, params })
  })
  // Ends the bridge like the gate does: stdin closed, SIGTERM to the group, SIGKILL after a grace.
  const stop = async (mode) => {
    const tree = descendants(p.pid)
    const exited = new Promise((r) => (p.exitCode !== null || p.signalCode !== null) ? r() : p.once('exit', r))
    if (mode === 'kill') { try { process.kill(-p.pid, 'SIGKILL') } catch {} }
    else {
      p.stdin.end()
      try { process.kill(-p.pid, 'SIGTERM') } catch {}
      const t = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL') } catch {} }, 5_000)
      await exited
      clearTimeout(t)
    }
    await exited
    await new Promise((r) => setTimeout(r, 500))
    const alive = tree.filter((c) => { try { process.kill(c.pid, 0); return true } catch { return false } })
    return { pid: p.pid, exit: p.exitCode ?? p.signalCode, treeBefore: tree.length, aliveAfter: alive.map((c) => c.args.slice(0, 80)) }
  }
  return { p, req, updates, stop, wireName }
}

const textSince = (updates, from, kind = 'agent_message_chunk') => updates.slice(from).filter((u) => u.update?.sessionUpdate === kind).map((u) => u.update.content?.text ?? '').join('')

// Codex's own record: the rollout files under CODEX_HOME that name a marker, and token totals per file.
function rollouts() {
  const files = []
  const walk = (d) => { if (!existsSync(d)) return; for (const n of readdirSync(d)) { const f = join(d, n); statSync(f).isDirectory() ? walk(f) : n.endsWith('.jsonl') && files.push(f) } }
  walk(join(codexHome, 'sessions'))
  return files.map((f) => {
    const text = readFileSync(f, 'utf8')
    let tokens = 0, turns = 0
    for (const line of text.split('\n')) {
      let e
      try { e = JSON.parse(line) } catch { continue }
      const pl = e.payload
      if (pl?.type === 'token_count' && pl.info?.total_token_usage) tokens = Math.max(tokens, pl.info.total_token_usage.total_tokens ?? 0)
      if (e.type === 'event_msg' && pl?.type === 'task_started') turns++
    }
    return { file: f, text, tokens, turns }
  })
}

async function oneRun(n) {
  const runDir = join(out, `run-${n}`)
  const repo = initDisposableRepo(join(runDir, 'repo'))
  const wireDir = join(runDir, 'wire')
  const { shim } = writeAgentShim('codex', { home: out, outDir: runDir, wireDir, codexModel: model, codexEffort: effort, codexBridge: bridge, codexSandbox: 'read-only' })
  const { asg, nonce: n1 } = ids()
  const n2 = `NONCE-${randomBytes(3).toString('hex').toUpperCase()}`
  const codeword = `CW${randomBytes(3).toString('hex').toUpperCase()}`
  const [x, y] = [11 + randomBytes(1)[0] % 80, 11 + randomBytes(1)[0] % 80]
  const product = String(x * y)
  const r = { run: n, asg, n1, n2, codeword, product }

  const a = client(shim, repo, 'A')
  const initA = await a.req('initialize', { protocolVersion: 1, clientCapabilities: {} })
  r.agentInfo = initA.result?.agentInfo
  r.capsA = { loadSession: initA.result?.agentCapabilities?.loadSession, sessionCapabilities: initA.result?.agentCapabilities?.sessionCapabilities }
  const s = await a.req('session/new', { cwd: repo, mcpServers: [] })
  if (s.error) { r.error = `session/new: ${s.error.message}`; r.stopA = await a.stop('term'); return r }
  r.sessionId = s.result.sessionId
  r.model = s.result.models?.currentModelId ?? s.result.configOptions?.find?.((o) => o.category === 'model')?.currentValue
  const p1 = `Task ${asg}. Remember this codeword for later: ${codeword}. Compute ${x} * ${y}. Do not run tools or read files. Reply with exactly one line containing only: ${n1} ${asg} <the product>`
  const from1 = a.updates.length
  const t1 = await a.req('session/prompt', { sessionId: r.sessionId, prompt: [{ type: 'text', text: p1 }] }, TURN_MS)
  r.reply1 = textSince(a.updates, from1).trim()
  r.stop1 = t1.result?.stopReason ?? `error: ${t1.error?.message}`
  r.reply1ok = r.reply1 === `${n1} ${asg} ${product}`
  r.stopA = await a.stop(stopMode)

  const b = client(shim, repo, 'B')
  const initB = await b.req('initialize', { protocolVersion: 1, clientCapabilities: {} })
  const caps = initB.result?.agentCapabilities ?? {}
  r.method = want === 'control' ? 'session/new' : want === 'resume' ? (caps.sessionCapabilities?.resume ? 'session/resume' : null) : caps.loadSession ? 'session/load' : caps.sessionCapabilities?.resume ? 'session/resume' : null
  if (!r.method) { r.error = 'the agent advertises no load or resume'; r.stopB = await b.stop('term'); return r }
  const fromLoad = b.updates.length
  const loaded = want === 'control'
    ? await b.req('session/new', { cwd: repo, mcpServers: [] })
    : await b.req(r.method, { sessionId: r.sessionId, cwd: repo, mcpServers: [] }, 120_000)
  r.loadError = loaded.error?.message ?? null
  const replay = textSince(b.updates, fromLoad, 'user_message_chunk') + '\n' + textSince(b.updates, fromLoad)
  r.replayHasFirstTurn = replay.includes(n1) && replay.includes(codeword)
  r.resumed = want !== 'control' && !loaded.error
  if (loaded.error) { r.stopB = await b.stop('term'); return r }
  const sessionB = want === 'control' ? loaded.result.sessionId : r.sessionId
  r.sessionChanged = sessionB !== r.sessionId
  const p2 = `Correction to task ${asg}: the nonce changed. Do not run tools or read files. Reply with exactly one line containing only: ${n2} ${asg} <the codeword from my first message in this task> <the product you computed>`
  const from2 = b.updates.length
  const t2 = await b.req('session/prompt', { sessionId: sessionB, prompt: [{ type: 'text', text: p2 }] }, TURN_MS)
  r.reply2 = textSince(b.updates, from2).trim()
  r.stop2 = t2.result?.stopReason ?? `error: ${t2.error?.message}`
  r.nonceCorrect = r.reply2.split(/\s+/)[0] === n2
  r.firstTurnFacts = r.reply2 === `${n2} ${asg} ${codeword} ${product}`
  r.codewordRecalled = r.reply2.includes(codeword)
  r.stopB = await b.stop('term')

  const rec = rollouts()
  const withN2 = rec.filter((f) => f.text.includes(n2))
  r.rolloutsWithEitherNonce = rec.filter((f) => f.text.includes(n1) || f.text.includes(n2)).length
  r.sameRolloutFile = withN2.length === 1 && withN2[0].text.includes(n1) && withN2[0].file.includes(r.sessionId)
  r.rolloutTurns = withN2[0]?.turns ?? null
  return r
}

const verdict = (r) => want === 'control'
  ? !r.error && !r.loadError && r.sessionChanged && r.nonceCorrect && !r.codewordRecalled && !r.sameRolloutFile
  : !!(r.resumed && r.sameRolloutFile && r.nonceCorrect && r.firstTurnFacts)

// rmSync with force also removes a dangling link, which existsSync would report as missing.
const unlinkAuth = () => console.log(`auth link removed (was ${removeCodexAuthLink({ home: out })})`)

function cleanup() {
  for (const p of live) { try { process.kill(-p.pid, 'SIGKILL') } catch {} }
  unlinkAuth()
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { cleanup(); process.exit(1) })

mkdirSync(out, { recursive: true })
let failed = 0
try {
  for (let n = first; n < first + runs; n++) {
    let r
    try { r = await oneRun(n) } finally { unlinkAuth() }
    r.verdict = verdict(r) ? 'PASS' : 'FAIL'
    if (r.verdict === 'FAIL') failed++
    writeFileSync(join(out, `run-${n}.json`), JSON.stringify(r, null, 2) + '\n')
    console.log(JSON.stringify({ run: n, verdict: r.verdict, method: r.method, resumed: r.resumed, sameRollout: r.sameRolloutFile, nonce: r.nonceCorrect, firstTurnFacts: r.firstTurnFacts, codewordRecalled: r.codewordRecalled, reply1ok: r.reply1ok, error: r.error ?? r.loadError ?? null }))
  }
} finally {
  cleanup()
}
const all = rollouts()
console.log(JSON.stringify({ rolloutFiles: all.length, turns: all.reduce((s, f) => s + f.turns, 0), tokens: all.reduce((s, f) => s + f.tokens, 0), note: 'turns and tokens from Codex rollouts; title generation is not in them' }))
process.exitCode = failed ? 1 : 0
