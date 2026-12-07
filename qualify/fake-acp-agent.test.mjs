// Tests for qualify/fake-acp-agent.mjs: each misbehaviour must happen exactly as
// documented, or the qualification tests built on it prove nothing.
//   node --test qualify/

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const AGENT = join(dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dir = mkdtempSync(join(tmpdir(), 'fake-acp-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))

// A minimal ACP client: requests, notifications, and the agent's session/updates.
function start(args) {
  const p = spawn(process.execPath, [AGENT, ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
  let buf = ''
  let id = 1
  const pending = new Map()
  const c = {
    p,
    updates: [],
    permissionAsks: 0,
    permissionAnswer: { outcome: 'cancelled' },
    req: (method, params) => new Promise((resolve) => {
      const i = id++
      pending.set(i, resolve)
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n')
    }),
    note: (method, params) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'),
    texts: (kind = 'agent_message_chunk') => c.updates.filter((u) => u.sessionUpdate === kind).map((u) => u.content?.text ?? u.title),
    clear: () => { c.updates.length = 0 },
    stop: () => p.stdin.end(),
    async open() {
      await c.req('initialize', { protocolVersion: 1, clientCapabilities: {} })
      return (await c.req('session/new', { cwd: dir, mcpServers: [] })).result.sessionId
    },
  }
  p.stdout.setEncoding('utf8')
  p.stdout.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (!line.trim()) continue
      const m = JSON.parse(line)
      if (m.id !== undefined && !m.method) { pending.get(m.id)?.(m); pending.delete(m.id) }
      else if (m.method === 'session/request_permission') {
        c.permissionAsks++
        p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { outcome: c.permissionAnswer } }) + '\n')
      } else if (m.method === 'session/update') c.updates.push(m.params.update)
    }
  })
  return c
}
const prompt = (c, sessionId, text) => c.req('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })

// Start a long prompt and cancel it mid-stream; returns the cancelled response.
async function cancelMidStream(c, sessionId) {
  const pr = prompt(c, sessionId, 'a long one')
  await sleep(150)
  c.note('session/cancel', { sessionId })
  return pr
}

test('long reply is tagged with its prompt number', async () => {
  const c = start(['--chunks', '5', '--chunk-ms', '5'])
  const sid = await c.open()
  const r = await prompt(c, sid, 'write something long')
  assert.equal(r.result.stopReason, 'end_turn')
  assert.equal(c.texts().length, 5)
  assert.ok(c.texts().every((t) => t.startsWith('[p1 ')))
  c.stop()
})

test('a nonce assignment gets a one-line answer', async () => {
  const c = start([])
  const sid = await c.open()
  await prompt(c, sid, 'reply with NONCE-AB12 ASG-CD34')
  assert.deepEqual(c.texts(), ['[p1] NONCE-AB12 ASG-CD34'])
  c.stop()
})

test('session/load replays history after a restart, and numbering continues', async () => {
  const state = join(dir, 'restart.json')
  let c = start(['--state', state, '--chunks', '3', '--chunk-ms', '5'])
  const sid = await c.open()
  await prompt(c, sid, 'first')
  c.stop()
  await sleep(100)
  c = start(['--state', state])
  await c.req('initialize', { protocolVersion: 1 })
  const load = await c.req('session/load', { sessionId: sid, cwd: dir, mcpServers: [] })
  assert.deepEqual(load.result, {})
  assert.equal(c.texts('user_message_chunk').length, 1)
  assert.equal(c.texts().length, 1)
  c.clear()
  await prompt(c, sid, 'NONCE-X1')
  assert.deepEqual(c.texts(), ['[p2] NONCE-X1'])
  c.stop()
})

for (const [tail, extra, check] of [
  ['none', [], ({ late, inNext }) => { assert.equal(late.length, 0); assert.equal(inNext.length, 0) }],
  ['before-cancel-response', [], ({ late, inNext }) => { assert.equal(late.length, 0); assert.equal(inNext.length, 0) }],
  ['after-cancel-response', [], ({ late }) => assert.ok(late.length === 3 && late.every((t) => t.startsWith('[p1 tail')))],
  ['after-cancel-response', ['--tail-kind', 'tool'], ({ lateTools }) => assert.equal(lateTools.length, 3)],
  ['next-prompt', [], ({ late, inNext }) => { assert.equal(late.length, 0); assert.equal(inNext.length, 3) }],
]) {
  test(`cancel with --tail ${tail} ${extra.join(' ')}`.trim(), async () => {
    const c = start(['--chunks', '40', '--chunk-ms', '30', '--tail', tail, ...extra])
    const sid = await c.open()
    const r = await cancelMidStream(c, sid)
    assert.equal(r.result.stopReason, 'cancelled')
    const atResponse = c.updates.length
    await sleep(600)
    const after = c.updates.slice(atResponse)
    const late = after.filter((u) => u.sessionUpdate === 'agent_message_chunk').map((u) => u.content.text)
    const lateTools = after.filter((u) => u.sessionUpdate === 'tool_call')
    c.clear()
    await prompt(c, sid, 'second NONCE-ZZ99')
    const inNext = c.texts().filter((t) => t.startsWith('[p1'))
    check({ late, lateTools, inNext })
    assert.equal(c.texts().at(-1), '[p2] NONCE-ZZ99')
    c.stop()
  })
}

test('--tail-unsaved keeps late output out of the replay', async () => {
  const state = join(dir, 'unsaved.json')
  let c = start(['--state', state, '--chunks', '40', '--chunk-ms', '30', '--tail', 'after-cancel-response', '--tail-unsaved'])
  const sid = await c.open()
  await cancelMidStream(c, sid)
  await sleep(600)
  c.stop()
  await sleep(100)
  c = start(['--state', state])
  await c.req('initialize', { protocolVersion: 1 })
  await c.req('session/load', { sessionId: sid, cwd: dir, mcpServers: [] })
  assert.ok(!c.texts().some((t) => t.includes('tail')))
  c.stop()
})

test('--persist-unsent replays output that was never streamed', async () => {
  const state = join(dir, 'unsent.json')
  let c = start(['--state', state, '--chunks', '40', '--chunk-ms', '30', '--persist-unsent'])
  const sid = await c.open()
  await cancelMidStream(c, sid)
  assert.ok(!c.texts().some((t) => t.includes('unsent')))
  c.stop()
  await sleep(100)
  c = start(['--state', state])
  await c.req('initialize', { protocolVersion: 1 })
  await c.req('session/load', { sessionId: sid, cwd: dir, mcpServers: [] })
  assert.ok(c.texts().some((t) => t.startsWith('[p1 unsent]')))
  c.stop()
})

test('--stale-answer answers the cancelled prompt instead of the new one', async () => {
  const c = start(['--chunks', '40', '--chunk-ms', '30', '--stale-answer'])
  const sid = await c.open()
  await cancelMidStream(c, sid)
  c.clear()
  const pr = prompt(c, sid, 'new NONCE-NEW1')
  await sleep(200)
  c.note('session/cancel', { sessionId: sid })
  await pr
  const t = c.texts().join('')
  assert.match(t, /answering the cancelled prompt p1/)
  assert.ok(!t.includes('NONCE-NEW1'))
  c.stop()
})

test('--permission asks first; a dismissed request means no work', async () => {
  const c = start(['--permission', '--chunks', '2', '--chunk-ms', '5'])
  const sid = await c.open()
  await prompt(c, sid, 'x')
  assert.deepEqual(c.texts(), ['[p1] PERMISSION-DENIED'])
  c.clear()
  c.permissionAnswer = { outcome: 'selected', optionId: 'allow' }
  await prompt(c, sid, 'x')
  assert.equal(c.texts().length, 2)
  assert.equal(c.permissionAsks, 2)
  c.stop()
})

test('--delay-ready delays the initialize answer', async () => {
  const c = start(['--delay-ready', '400'])
  const t0 = Date.now()
  await c.req('initialize', { protocolVersion: 1 })
  assert.ok(Date.now() - t0 >= 380)
  c.stop()
})

test('--exit-after-accept exits once a prompt arrives', async () => {
  const c = start(['--exit-after-accept'])
  const sid = await c.open()
  const exited = new Promise((r) => c.p.on('exit', r))
  prompt(c, sid, 'x')
  assert.equal(await Promise.race([exited, sleep(3000).then(() => 'still running')]), 0)
})

test('--child-job leaves a process running after the agent exits', async () => {
  const c = start(['--child-job', '--chunks', '1', '--chunk-ms', '1'])
  const sid = await c.open()
  await prompt(c, sid, 'x')
  const pid = Number(c.texts()[0].match(/CHILD-PID (\d+)/)?.[1])
  c.stop()
  await sleep(300)
  assert.doesNotThrow(() => process.kill(pid, 0), 'child should still be running')
  process.kill(pid)
})
