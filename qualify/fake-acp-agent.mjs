#!/usr/bin/env node
// A deterministic ACP agent for qualifying runtimes (Kandev, acpx, afox's own
// adapters) without a model. It speaks ACP v1 over stdio and misbehaves on purpose,
// in exactly the ways the plan's lifecycle contract has to survive.
//
// Every chunk it streams is tagged with the prompt it belongs to — "[p2 3/40]" — so
// a test can check mechanically which turn a runtime filed it under. Prompts are
// numbered across all sessions in one --state file, so a runtime that quietly opens a
// new native session on "resume" cannot make the second prompt look like the first.
// Sessions are persisted to --state, so session/load (and session/resume with --resume) works across a process restart.
//
//   node qualify/fake-acp-agent.mjs [options]
//     --state <file>        persist sessions (default: memory only)
//     --chunks <n>          chunks in a long reply (default 40)
//     --chunk-ms <ms>       delay between chunks (default 150)
//     --tail <mode>         output for a cancelled prompt that arrives late:
//                           none | before-cancel-response | after-cancel-response | next-prompt
//     --tail-chunks <n>     how many late chunks (default 3)
//     --tail-kind <kind>    message (default) | tool: late tool calls instead of text, which
//                           ACP asks clients to accept after a cancel
//     --tail-unsaved        keep late output out of the saved history, so session/load
//                           cannot replay it
//     --persist-unsent      when a prompt is cancelled, store output for it that was never
//                           streamed; session/load replays it (a harness that saves more
//                           than it sent, as one that saves the whole generated message does)
//     --stale-answer        after a cancel, answer the cancelled prompt instead of the new one
//                           (what a model that lost track of the conversation does)
//     --answer-first        answer the session's first prompt that has a nonce, not this one
//                           (a stale reply to an earlier assignment in a resumed session)
//     --resume              advertise and serve session/resume (no history replay)
//     --no-load             do not advertise session/load
//     --ignore-cancel       ignore session/cancel: the turn runs on, so the cancel is never acknowledged
//     --permission          ask session/request_permission before every reply
//     --delay-ready <ms>    wait before answering initialize
//     --exit-after-accept   exit as soon as a prompt arrives (disconnect after acceptance)
//     --child-job           start a detached child process per prompt and leave it running
//     --child-sleep         start 'sleep 300' per prompt in the agent's own group, like a shell tool
//     --double-fork <modes> per prompt, a child that starts a grandchild and exits at once, so the
//                           grandchild is re-parented to launchd or init; modes, comma-separated:
//                           same-group (it stays in the agent's group) | new-session (setsid)
//     --pid-file <file>     append one JSON line { kind, pid } per child started, and one for this agent
//     --helper-at-session   start a long-running helper at session/new, as a harness starts its engine
//     --slow-ms <ms>        before answering a prompt, wait this long (a cancel ends the wait)
//     --finish-on-hangup    when the client goes away mid-turn, finish and save the turn, then exit
//     --log <file>          append every message in and out, for debugging
//     --reply-extra <file>  JSON object { "<regex>": "<text>" }: the first regex that matches
//                           the prompt appends its text after the nonce line
//     --ticket <id>         the ticket ID to echo in the nonce line (default: any T-n)
//     --model <id>          report this current model in session/new, session/load and session/resume
//     --mode <id>           report this current session mode (an approval mode) in the same answers
//     --write-file <path>   per prompt, write this file (relative to the session's cwd), as a harness without a sandbox may
//     --commit-file <path>  per prompt, write this file (relative to the session's cwd) and commit it in its folder's repository
//     --flags-file <file>   JSON array of more options, read at start: a test changes them between
//                           processes while the command line, and so the harness's identity, stays the same
//
// A prompt containing NONCE-xxxx (and optionally ASG-xxxx, the ticket and REV-hash) gets a
// one-line reply with those tokens, like a well-behaved worker. Anything else gets a long tagged reply.

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

const given = process.argv.slice(2)
const flagsFile = given.includes('--flags-file') ? given[given.indexOf('--flags-file') + 1] : null
const argv = flagsFile && existsSync(flagsFile) ? [...given, ...JSON.parse(readFileSync(flagsFile, 'utf8'))] : given
const flag = (name) => argv.includes(`--${name}`)
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt
}
const cfg = {
  state: opt('state', null),
  chunks: Number(opt('chunks', 40)),
  chunkMs: Number(opt('chunk-ms', 150)),
  tail: opt('tail', 'none'),
  tailChunks: Number(opt('tail-chunks', 3)),
  tailKind: opt('tail-kind', 'message'),
  tailUnsaved: flag('tail-unsaved'),
  persistUnsent: flag('persist-unsent'),
  staleAnswer: flag('stale-answer'),
  answerFirst: flag('answer-first'),
  resume: flag('resume'),
  load: !flag('no-load'),
  ignoreCancel: flag('ignore-cancel'),
  permission: flag('permission'),
  delayReady: Number(opt('delay-ready', 0)),
  exitAfterAccept: flag('exit-after-accept'),
  childJob: flag('child-job'),
  childSleep: flag('child-sleep'),
  doubleFork: opt('double-fork', '').split(',').filter(Boolean),
  pidFile: opt('pid-file', null),
  slowMs: Number(opt('slow-ms', 0)),
  finishOnHangup: flag('finish-on-hangup'),
  helperAtSession: flag('helper-at-session'),
  log: opt('log', null),
  replyExtra: opt('reply-extra', null) ? Object.entries(JSON.parse(readFileSync(opt('reply-extra'), 'utf8'))) : [],
  ticket: opt('ticket', null),
  model: opt('model', null),
  mode: opt('mode', null),
  writeFile: opt('write-file', null),
  commitFile: opt('commit-file', null),
}
// What the session says it runs: ACP's models and modes fields, only when a flag sets them.
const reported = () => ({
  ...(cfg.model ? { models: { currentModelId: cfg.model, availableModels: [{ modelId: cfg.model, name: cfg.model }] } } : {}),
  ...(cfg.mode ? { modes: { currentModeId: cfg.mode, availableModes: [{ id: cfg.mode, name: cfg.mode }] } } : {}),
})
const TAILS = ['none', 'before-cancel-response', 'after-cancel-response', 'next-prompt']
if (!TAILS.includes(cfg.tail) || !['message', 'tool'].includes(cfg.tailKind)) {
  console.error(`fake-acp-agent: --tail must be one of ${TAILS.join(', ')}; --tail-kind message or tool`)
  process.exit(2)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (dir, msg) => { if (cfg.log) appendFileSync(cfg.log, `${new Date().toISOString()} ${dir} ${JSON.stringify(msg)}\n`) }

// --- persisted sessions -----------------------------------------------------
// { seq, sessions: { [sessionId]: { cwd, history: [{ role, text, seq }], cancelled: { seq, text } | null } } }
// A runtime may run several copies against one file (Kandev's capability probe and the
// real session), so reads take the newest prompt number and writes merge, not replace.
const readStore = () => (cfg.state && existsSync(cfg.state) ? JSON.parse(readFileSync(cfg.state, 'utf8')) : { seq: 0, sessions: {} })
const store = readStore()
const sessions = store.sessions
const nextSeq = () => (store.seq = Math.max(store.seq, readStore().seq) + 1)
const save = () => {
  if (!cfg.state) return
  const disk = readStore()
  const tmp = `${cfg.state}.${process.pid}.tmp` // a rename, so a copy reading at the same time never sees half a file
  writeFileSync(tmp, JSON.stringify({ seq: Math.max(disk.seq, store.seq), sessions: { ...disk.sessions, ...sessions } }, null, 1))
  renameSync(tmp, cfg.state)
}

// --- JSON-RPC over stdio ----------------------------------------------------
const send = (msg) => { log('out', msg); process.stdout.write(JSON.stringify(msg) + '\n') }
const respond = (id, result) => send({ jsonrpc: '2.0', id, result })
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })
const update = (sessionId, u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } })
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })

let nextOutId = 1
const awaiting = new Map()
const ask = (method, params) => new Promise((resolve) => {
  const id = `fake-${nextOutId++}`
  awaiting.set(id, resolve)
  send({ jsonrpc: '2.0', id, method, params })
})

// One active turn per session: { seq, text, cancelled, done }
const active = new Map()

const promptText = (prompt) => (prompt || [])
  .map((p) => (p.type === 'text' ? p.text : p.type === 'resource' ? p.resource?.text || '' : ''))
  .join('\n')

async function streamLong(sessionId, turn, label) {
  let out = ''
  for (let i = 1; i <= cfg.chunks; i++) {
    if (turn.cancelled) break
    const piece = `[p${turn.seq} ${i}/${cfg.chunks}] ${label} `
    say(sessionId, piece)
    out += piece
    await sleep(cfg.chunkMs)
  }
  return out
}

// Late output for a cancelled prompt, as message chunks or as tool calls that finish
// late. Returns the text to save in history, or '' with --tail-unsaved.
async function emitTail(sessionId, seq) {
  let out = ''
  for (let i = 1; i <= cfg.tailChunks; i++) {
    const piece = `[p${seq} tail ${i}/${cfg.tailChunks}] late output from the cancelled prompt `
    if (cfg.tailKind === 'tool') {
      const toolCallId = `late-p${seq}-${i}`
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: piece, kind: 'other', status: 'in_progress' })
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: piece } }] })
    } else {
      say(sessionId, piece)
    }
    out += piece
    await sleep(Math.min(cfg.chunkMs, 100))
  }
  return cfg.tailUnsaved ? '' : out
}

function startChildJob() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10 * 60 * 1000)'], { detached: true, stdio: 'ignore' })
  child.unref()
  return child.pid
}

function startHelper() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' })
  child.unref()
  return child.pid
}

const notePid = (kind, pid) => { if (cfg.pidFile) appendFileSync(cfg.pidFile, JSON.stringify({ kind, pid }) + '\n') }

function startSleep() {
  const child = spawn('sleep', ['300'], { stdio: 'ignore' })
  child.unref()
  return child.pid
}

// The middle process exits as soon as the grandchild runs, so no parent link leads from this agent to it.
function doubleFork(newSession) {
  const code = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { detached: ${newSession}, stdio: 'ignore' }); process.stdout.write(String(c.pid), () => process.exit(0))`
  return new Promise((resolve) => {
    const mid = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    mid.stdout.on('data', (d) => { out += d })
    mid.on('close', () => resolve(Number(out) || null))
  })
}

async function handlePrompt(id, { sessionId, prompt }) {
  const s = sessions[sessionId]
  if (!s) return fail(id, -32602, `unknown session ${sessionId}`)
  if (active.has(sessionId)) return fail(id, -32600, 'a prompt is already running in this session')
  if (cfg.exitAfterAccept) { log('note', 'exiting after accepting a prompt'); process.exit(0) }
  if (cfg.writeFile) writeFileSync(join(s.cwd ?? process.cwd(), cfg.writeFile), 'written by the fake agent\n')
  if (cfg.commitFile) {
    const file = join(s.cwd ?? process.cwd(), cfg.commitFile)
    writeFileSync(file, `committed by the fake agent ${Date.now()}\n`)
    for (const args of [['add', '--', basename(file)], ['commit', '--quiet', '--message', 'fake agent commit']]) spawnSync('git', args, { cwd: dirname(file) })
  }

  const text = promptText(prompt)
  const turn = { seq: nextSeq(), text, cancelled: false }
  active.set(sessionId, turn)
  s.history.push({ role: 'user', text, seq: turn.seq })
  save()

  let reply = ''
  // Late output from the previous, cancelled prompt, delivered inside this turn.
  if (cfg.tail === 'next-prompt' && s.cancelled) reply += await emitTail(sessionId, s.cancelled.seq)

  if (cfg.permission && !turn.cancelled) {
    const r = await ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: `perm-${turn.seq}`, title: `fake action for p${turn.seq}`, kind: 'execute', status: 'pending' },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const outcome = r?.result?.outcome
    if (!(outcome?.outcome === 'selected' && outcome.optionId === 'allow')) {
      const piece = `[p${turn.seq}] PERMISSION-DENIED`
      say(sessionId, piece)
      reply += piece
      return finish(id, s, sessionId, turn, reply)
    }
  }

  if (cfg.childJob) {
    const pid = startChildJob()
    notePid('detached', pid)
    const piece = `[p${turn.seq}] CHILD-PID ${pid} `
    say(sessionId, piece)
    reply += piece
  }
  if (cfg.childSleep) notePid('sleep', startSleep())
  for (const mode of cfg.doubleFork) notePid(`double-fork ${mode}`, await doubleFork(mode === 'new-session'))
  for (const t0 = Date.now(); Date.now() - t0 < cfg.slowMs && !turn.cancelled;) await sleep(50)

  const first = cfg.answerFirst ? s.history.find((h) => h.role === 'user' && /NONCE-[A-Z0-9]+/.test(h.text)) : null
  const answerTo = first ?? (cfg.staleAnswer && s.cancelled ? s.cancelled : { seq: turn.seq, text })
  const nonce = answerTo.text.match(/NONCE-[A-Z0-9]+/)
  if (nonce && !turn.cancelled) {
    const ticketRe = cfg.ticket ? new RegExp(`\\b${cfg.ticket.replace(/[^A-Za-z0-9]/g, '\\$&')}\\b`) : /\bT-\d+\b/
    const tokens = [/ASG-[A-Z0-9]+/, ticketRe, /\bREV-[0-9a-f]+\b/].map((re) => answerTo.text.match(re)?.[0]).filter(Boolean)
    const extra = cfg.replyExtra.find(([re]) => new RegExp(re).test(answerTo.text))?.[1]
    const piece = `[p${turn.seq}] ${[nonce[0], ...tokens].join(' ')}${extra ? `\n${extra}` : ''}`
    say(sessionId, piece)
    reply += piece
  } else if (!turn.cancelled) {
    const label = answerTo.seq === turn.seq ? 'answering this prompt' : `answering the cancelled prompt p${answerTo.seq}`
    reply += await streamLong(sessionId, turn, label)
  }
  return finish(id, s, sessionId, turn, reply)
}

async function finish(id, s, sessionId, turn, reply) {
  s.history.push({ role: 'assistant', text: reply, seq: turn.seq })
  if (turn.cancelled) {
    s.cancelled = { seq: turn.seq, text: turn.text }
    if (cfg.persistUnsent) s.history.push({ role: 'assistant', text: `[p${turn.seq} unsent] generated before the cancel, saved, never streamed`, seq: turn.seq })
    if (cfg.tail === 'before-cancel-response') {
      const tail = await emitTail(sessionId, turn.seq)
      s.history[s.history.length - 1].text += tail
    }
  } else {
    s.cancelled = null
  }
  save()
  active.delete(sessionId)
  respond(id, { stopReason: turn.cancelled ? 'cancelled' : 'end_turn' })
  if (turn.cancelled && cfg.tail === 'after-cancel-response') {
    await sleep(200)
    const tail = await emitTail(sessionId, turn.seq)
    if (tail) { s.history.push({ role: 'assistant', text: tail, seq: turn.seq }); save() }
  }
}

async function handle(msg) {
  log('in', msg)
  if (msg.id !== undefined && !msg.method) { // a response to one of our requests
    awaiting.get(msg.id)?.(msg)
    awaiting.delete(msg.id)
    return
  }
  const { id, method, params = {} } = msg
  switch (method) {
    case 'initialize':
      if (cfg.delayReady) await sleep(cfg.delayReady)
      return respond(id, {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: cfg.load,
          ...(cfg.resume ? { sessionCapabilities: { resume: {} } } : {}),
          promptCapabilities: { image: false, audio: false, embeddedContext: false },
          // Claimed so runtimes that inject their own MCP server (Kandev does) will start
          // a session; the servers in session/new are accepted and never contacted.
          mcpCapabilities: { http: true, sse: true },
        },
        authMethods: [],
        agentInfo: { name: 'afox-fake-acp', version: '0.1.0' },
      })
    case 'authenticate':
      return respond(id, {})
    case 'session/new': {
      const sessionId = `fake-${randomUUID()}`
      sessions[sessionId] = { cwd: params.cwd, history: [], cancelled: null }
      if (cfg.helperAtSession) notePid('helper', startHelper())
      save()
      return respond(id, { sessionId, ...reported() })
    }
    case 'session/load': {
      const s = (sessions[params.sessionId] ??= readStore().sessions[params.sessionId])
      if (!s) return fail(id, -32602, `unknown session ${params.sessionId}`)
      for (const h of s.history) {
        update(params.sessionId, {
          sessionUpdate: h.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
          content: { type: 'text', text: h.text },
        })
      }
      return respond(id, reported())
    }
    case 'session/resume': {
      if (!cfg.resume) return fail(id, -32601, 'method not found: session/resume')
      const s = (sessions[params.sessionId] ??= readStore().sessions[params.sessionId])
      if (!s) return fail(id, -32602, `unknown session ${params.sessionId}`)
      return respond(id, reported())
    }
    case 'session/prompt':
      return handlePrompt(id, params)
    case 'session/cancel': {
      const turn = active.get(params.sessionId)
      if (turn && !cfg.ignoreCancel) turn.cancelled = true
      return
    }
    case 'session/set_mode':
    case 'session/set_model':
    case 'session/set_config_option':
      return respond(id, {})
    default:
      if (id !== undefined) return fail(id, -32601, `method not found: ${method}`)
  }
}

// The pid lets a test check that stopping a session ends this process.
log('start', { pid: process.pid })
notePid('agent', process.pid)

let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { log('bad', line); continue }
    handle(msg).catch((e) => log('error', String(e?.stack || e)))
  }
})
process.stdin.on('end', async () => {
  if (cfg.finishOnHangup) {
    process.stdout.on('error', () => {}) // the client is gone; its pipe is closed
    while (active.size) await sleep(50)
  }
  process.exit(0)
})
