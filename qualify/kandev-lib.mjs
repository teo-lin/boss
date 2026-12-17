// Shared plumbing for the Kandev qualification tests: an isolated Kandev process, its
// HTTP and WebSocket APIs, and registration of qualify/fake-acp-agent.mjs as a custom
// ACP agent.
//
// Isolation: a throwaway home, and a PATH holding only node, git and the system
// folders, so Kandev finds no installed agent CLI to probe. OLLAMA_HOST points at a
// closed port and GOOSE_PATH_ROOT into the home. Nothing reaches the user's own Kandev,
// agent histories or Ollama.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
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

// A clear stop before or during startup; entry points print its message as one line and exit 2.
export class Refusal extends Error {}

// Kandev and the agents inherit the environment, so these would point their git commands at another repository.
const GIT_REDIRECTS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']
export function gitEnvProblem(env = process.env) {
  const set = GIT_REDIRECTS.filter((n) => env[n] !== undefined)
  return set.length ? `${set.join(', ')} set in the environment; unset it before running agents` : null
}

// For a main().catch(): one line for a Refusal, the full error otherwise.
export const reportError = (name, e) => console.error(e instanceof Refusal ? `${name}: ${e.message}` : e)

function bindFree(port) {
  return new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })
}
function answersConnect(port) {
  return new Promise((resolve) => {
    const c = connect({ port, host: '127.0.0.1', timeout: 1000 })
    const done = (v) => { c.destroy(); resolve(v) }
    c.once('connect', () => done(true))
    c.once('error', () => done(false))
    c.once('timeout', () => done(false))
  })
}
// A listener on 0.0.0.0 does not block a bind on 127.0.0.1, yet it can take the connections.
const portFree = async (port) => (await bindFree(port)) && !(await answersConnect(port))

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
    // A line cut before or inside its direction word has no JSON part at all.
    if (sp1 > 0 && sp2 > sp1) try { msg = JSON.parse(line.slice(sp2 + 1)) } catch {}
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
export async function startKandev({ kandev, port, home: reuse = null, extraPath = [], env: extraEnv = {}, isolateHome = false, startTimeout = 90000 }) {
  const envProblem = gitEnvProblem()
  if (envProblem) throw new Refusal(envProblem)
  // Another server on the port would answer the startup checks in Kandev's place.
  if (!(await portFree(port))) throw new Refusal(`port ${port} is already in use; pass a free --port`)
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
  writeFileSync(logFile, `${new Date().toISOString()} start: ${kandev} --port ${port} --headless\n`, { flag: 'a' })
  const proc = spawn(kandev, ['--port', String(port), '--headless'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: !WIN })
  let tailBuf = ''
  let stopping = false
  // The home may already be gone when the last output of a failed start arrives.
  const sink = (d) => { tailBuf = (tailBuf + d).slice(-4000); try { writeFileSync(logFile, d, { flag: 'a' }) } catch {} }
  proc.stdout.on('data', sink)
  proc.stderr.on('data', sink)
  // An exit during startup rejects, so the caller's cleanup runs; a later exit still ends the process.
  let started = false, startFailure = null, failStart
  const exited = new Promise((_, reject) => { failStart = reject })
  exited.catch(() => {})
  const earlyExit = (why) => { if (!startFailure) { startFailure = new Refusal(`kandev ${why}`); failStart(startFailure) } }
  // A throwaway home is removed; its log is kept beside it as <home>.log.
  let failed = null
  const failedStart = () => (failed ||= cleanUpFailedStart())
  const cleanUpFailedStart = async () => {
    stop()
    // Output can still arrive after 'exit'; wait briefly for the pipes so the log and tail are complete.
    if (proc.stdout.readable || proc.stderr.readable) await Promise.race([new Promise((r) => proc.once('close', r)), sleep(500)])
    if (!WIN) await waitFor('kandev to stop', () => !groupAlive(), { timeout: 2000, every: 100 }).catch(() => stop('SIGKILL'))
    let logPath = logFile
    if (!reuse) {
      logPath = `${home}.log`
      try { renameSync(logFile, logPath) } catch { logPath = 'none written' }
      rmSync(home, { recursive: true, force: true })
    }
    const tail = tailBuf.split('\n').map((l) => l.trim()).filter(Boolean).slice(-5).map((l) => l.slice(0, 200))
    return new Refusal(`${startFailure.message}; log: ${logPath}${tail.length ? `; last log lines: ${tail.join(' | ')}` : ''}`)
  }
  proc.on('error', (e) => { if (!stopping) earlyExit(`did not start (${e.message})`) })
  proc.on('exit', (code) => {
    if (stopping) return
    if (!started) return earlyExit(`exited early with ${code}`)
    console.error(tailBuf)
    console.error(`kandev exited early with ${code}; log: ${logFile}`)
    process.exit(2)
  })
  // Kandev's children stay in its process group after Kandev itself exits, so signal the group even then.
  const stop = (signal = 'SIGTERM') => {
    stopping = true
    if (!WIN) { if (groupAlive()) try { process.kill(-proc.pid, signal) } catch {} }
    else if (proc.exitCode === null) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
  }
  // Once the group is empty the OS can reuse its number, so after that it is never ours; EPERM means another user's group.
  let groupGone = false
  const groupAlive = () => {
    if (groupGone) return false
    try { process.kill(-proc.pid, 0); return true } catch { groupGone = true; return false }
  }
  // Watch children that outlive Kandev, so the end of the group is seen before its number can be reused.
  if (!WIN) proc.on('exit', () => { if (!groupAlive()) return; const t = setInterval(() => { if (!groupAlive()) clearInterval(t) }, 500); t.unref() })
  process.on('exit', () => stop())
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

  // The poll returns at once after a failure, so it does not keep the process alive or probe a later Kandev.
  await Promise.race([waitFor('kandev to start', async () => startFailure || (await fetch(`${base}/api/v1/workspaces`, { signal: AbortSignal.timeout(3000) })).ok, { timeout: startTimeout, every: 500 }), exited])
    .catch(async (e) => {
      startFailure ||= new Refusal(`kandev did not answer on port ${port} within ${startTimeout / 1000} s (${e.message})`)
      throw await failedStart()
    })
  if (startFailure) throw await failedStart()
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
      // Unref'd: an answered call's timer must not keep the runner alive for 30 s.
      setTimeout(() => { if (pending.delete(id)) reject(new Error(`${action}: timed out`)) }, 30000).unref()
    })
  }

  const workspace = (await api('GET', '/api/v1/workspaces')).workspaces[0].id
  const workflows = await api('GET', `/api/v1/workspaces/${workspace}/workflows`)
  const workflow = (workflows.workflows || workflows)[0].id
  const steps = await call('workflow.step.list', { workflow_id: workflow })
  const step = [...(steps.steps || steps)].sort((a, b) => a.position - b.position)[0].id
  // A Kandev that dies during the checks above must not be reported as started.
  await sleep(300)
  if (startFailure) { ws.close(); throw await failedStart() }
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
      if (!WIN) await waitFor('kandev to stop', () => !groupAlive(), { timeout: 2000, every: 100 }).catch(() => stop('SIGKILL'))
      if (keep) return log(`kept ${home}`)
      await sleep(1000) // let Windows release the killed processes' file handles
      try { rmSync(home, { recursive: true, force: true }) } catch (e) { log(`could not remove ${home}: ${e.message}`) }
    },
  }
}
