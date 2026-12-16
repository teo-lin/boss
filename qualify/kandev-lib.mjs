// Shared plumbing for the Kandev qualification tests: an isolated Kandev process, its
// HTTP and WebSocket APIs, and registration of qualify/fake-acp-agent.mjs as a custom
// ACP agent.
//
// Isolation: a throwaway home, and a PATH holding only node, git and the system
// folders, so Kandev finds no installed agent CLI to probe. OLLAMA_HOST points at a
// closed port and GOOSE_PATH_ROOT into the home. Nothing reaches the user's own Kandev,
// agent histories or Ollama.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WIN = process.platform === 'win32'
export const AGENT = join(dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs').replaceAll('\\', '/')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)

export function parseArgs(name) {
  const argv = process.argv.slice(2)
  const opt = (key, dflt) => { const i = argv.indexOf(`--${key}`); return i >= 0 ? argv[i + 1] : dflt }
  const kandev = opt('kandev', process.env.KANDEV_BIN)
  if (!kandev || !existsSync(kandev)) {
    console.error(`${name}: pass --kandev <path to the kandev executable> (or set KANDEV_BIN)`)
    process.exit(2)
  }
  return { kandev, port: Number(opt('port', 38600)), keep: argv.includes('--keep'), out: opt('out', null), opt }
}

export async function waitFor(what, fn, { timeout = 30000, every = 200 } = {}) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last } catch (e) { last = e }
    await sleep(every)
  }
  throw new Error(`timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`)
}

// The fake agent's --log: one line per JSON-RPC message, "<iso time> <in|out|...> <json>".
export function readAgentLog(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
    const sp1 = line.indexOf(' '), sp2 = line.indexOf(' ', sp1 + 1)
    let msg = null
    try { msg = JSON.parse(line.slice(sp2 + 1)) } catch {}
    const stamp = line.slice(0, sp1)
    return { t: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(stamp) ? Date.parse(stamp) : NaN, dir: line.slice(sp1 + 1, sp2), msg, ...(msg ? {} : { raw: line.slice(sp2 + 1, sp2 + 201) }) }
  })
}

export function isAlive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

function findOnPath(name) {
  for (const d of (process.env.PATH || process.env.Path || '').split(delimiter)) {
    if (d && existsSync(join(d, WIN ? `${name}.exe` : name))) return d
  }
  return null
}

// Pass the home of an earlier instance to restart Kandev on the same data.
export async function startKandev({ kandev, port, home: reuse = null, extraPath = [], env: extraEnv = {}, isolateHome = false }) {
  // Kandev splits agent commands on spaces and refuses a home under a symlink (macOS /var).
  const home = reuse || mkdtempSync(join(realpathSync(tmpdir()), 'kq-')).replaceAll('\\', '/')
  if (/\s/.test(home + AGENT)) throw new Error(`paths must not contain spaces: ${home} ${AGENT}`)
  const socket = `${home}/supervisor/control.sock`
  // AF_UNIX allows 103 characters on macOS and 107 on Linux and Windows, so 103 is safe on all three.
  if (socket.length > 103) throw new Error(`Kandev's socket path is ${socket.length} characters, over the limit of 103: ${socket}; use a shorter home`)
  mkdirSync(`${home}/agents`, { recursive: true })

  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (k.toUpperCase() !== 'PATH') env[k] = v
  const sys = WIN ? [join(process.env.SystemRoot || 'C:/Windows', 'System32'), process.env.SystemRoot || 'C:/Windows'] : ['/usr/bin', '/bin']
  env.PATH = [...extraPath, dirname(process.execPath), findOnPath('git'), ...sys].filter(Boolean).join(delimiter)
  // Kandev's agent discovery also probes folders under HOME, such as ~/.local/bin; git then has no global identity.
  if (isolateHome && !WIN) { env.HOME = `${home}/user-home`; mkdirSync(env.HOME, { recursive: true }) }
  Object.assign(env, { KANDEV_HOME_DIR: home, OLLAMA_HOST: '127.0.0.1:9', GOOSE_PATH_ROOT: `${home}/goose` }, extraEnv)

  const logFile = `${home}/kandev.log`
  const proc = spawn(kandev, ['--port', String(port), '--headless'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: !WIN })
  let tailBuf = ''
  let stopping = false
  const sink = (d) => { tailBuf = (tailBuf + d).slice(-4000); writeFileSync(logFile, d, { flag: 'a' }) }
  proc.stdout.on('data', sink)
  proc.stderr.on('data', sink)
  // An exit during startup rejects, so the caller's cleanup runs; a later exit still ends the process.
  let started = false, startFailure = null, failStart
  const exited = new Promise((_, reject) => { failStart = reject })
  exited.catch(() => {})
  const earlyExit = (why) => { startFailure = new Error(`kandev ${why}; log: ${logFile}\n${tailBuf.trim().split('\n').slice(-5).join('\n')}`); failStart(startFailure) }
  proc.on('error', (e) => { if (!stopping) earlyExit(`did not start (${e.message})`) })
  proc.on('exit', (code) => {
    if (stopping) return
    if (!started) return earlyExit(`exited early with ${code}`)
    console.error(tailBuf)
    console.error(`kandev exited early with ${code}; log: ${logFile}`)
    process.exit(2)
  })
  const stop = () => {
    stopping = true
    if (proc.exitCode !== null) return
    if (WIN) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    else try { process.kill(-proc.pid, 'SIGTERM') } catch {}
  }
  process.on('exit', stop)
  if (!reuse) process.on('SIGINT', () => process.exit(130))

  const base = `http://127.0.0.1:${port}`
  let interlock = null
  async function api(method, path, body) {
    const headers = { 'Content-Type': 'application/json' }
    if (interlock) headers['X-Kandev-Interim-Settings-Interlock'] = interlock
    const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
    const text = await r.text()
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : null
  }

  await Promise.race([waitFor('kandev to start', async () => (await fetch(`${base}/api/v1/workspaces`)).ok, { timeout: 90000, every: 500 }), exited])
  // Settings writes, custom agent registration included, need the token the web page carries.
  interlock = (await (await fetch(`${base}/`)).text()).match(/"interimSettingsInterlockToken":"([^"]+)"/)?.[1]
  if (!interlock) throw new Error('no settings interlock token in the web page; Kandev changed how custom agents are registered')

  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = (e) => reject(new Error(`websocket: ${e.message || e.type}`)) })
  const pending = new Map()
  let nextId = 1
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if (m.type === 'error') {
      const err = new Error(`${p.action}: ${JSON.stringify(m.payload).slice(0, 300)}`)
      err.code = m.payload?.code
      err.payload = m.payload
      p.reject(err)
    } else p.resolve(m.payload)
  }
  function call(action, payload) {
    const id = `q-${nextId++}`
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, action })
      ws.send(JSON.stringify({ id, type: 'request', action, payload }))
      setTimeout(() => { if (pending.delete(id)) reject(new Error(`${action}: timed out`)) }, 30000)
    })
  }

  const workspace = (await api('GET', '/api/v1/workspaces')).workspaces[0].id
  const workflows = await api('GET', `/api/v1/workspaces/${workspace}/workflows`)
  const workflow = (workflows.workflows || workflows)[0].id
  const steps = await call('workflow.step.list', { workflow_id: workflow })
  const step = [...(steps.steps || steps)].sort((a, b) => a.position - b.position)[0].id
  // With a busy port, another server can answer the startup checks before this one exits.
  await sleep(300)
  if (startFailure) { ws.close(); throw startFailure }
  started = true

  return {
    home,
    version: spawnSync(kandev, ['--version'], { encoding: 'utf8' }).stdout?.trim() || 'unknown',
    api,
    call,
    messages: (sid) => api('GET', `/api/v1/task-sessions/${sid}/messages?include_turns=true&limit=500`),
    session: async (sid) => { const j = await api('GET', `/api/v1/task-sessions/${sid}`); return j.session || j },
    createTask: (title, extra = {}) => call('task.create', { workspace_id: workspace, workflow_id: workflow, workflow_step_id: step, title, description: 'qualification probe', ...extra }),
    // Register the fake agent with the given flags; it logs to <home>/agents/<name>.log.
    async registerFakeAgent(name, flags = '') {
      const agentLog = `${home}/agents/${name}.log`
      const command = `node ${AGENT} ${flags} --state ${home}/agents/${name}.json --log ${agentLog}`.replace(/\s+/g, ' ')
      const agent = await api('POST', '/api/v1/agents/tui', { display_name: `fake-${name}`, protocol: 'acp', command })
      const profileId = agent.profiles?.[0]?.id
      if (!profileId) throw new Error(`no profile in ${JSON.stringify(agent).slice(0, 200)}`)
      return { profileId, agentLog }
    },
    // Kill Kandev and everything it started, as a crash would, and keep the home.
    async kill() {
      ws.onclose = ws.onerror = null
      stop()
      await waitFor('kandev to exit', () => proc.exitCode !== null || proc.signalCode !== null, { timeout: 15000 })
    },
    async close({ keep }) {
      stop()
      ws.close()
      if (keep) return log(`kept ${home}`)
      await sleep(1000) // let Windows release the killed processes' file handles
      try { rmSync(home, { recursive: true, force: true }) } catch (e) { log(`could not remove ${home}: ${e.message}`) }
    },
  }
}
