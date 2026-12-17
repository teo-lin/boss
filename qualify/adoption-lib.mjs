// Adoption gate plumbing: Goose, Codex and the fake agent as recorded Kandev custom agents; replies matched by nonce, never by turn.

import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { constants, homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Refusal, gitEnvProblem, log, sleep, waitFor } from './kandev-lib.mjs'
import { wireEvents } from './kandev-bookshelf.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const FAKE_AGENT = join(HERE, 'fake-acp-agent.mjs')
export const LIVE = ['RUNNING', 'STARTING', 'WAITING_FOR_INPUT']
export const ids = () => ({ asg: `ASG-${randomBytes(2).toString('hex').toUpperCase()}`, nonce: `NONCE-${randomBytes(3).toString('hex').toUpperCase()}` })

// --- host resources ----------------------------------------------------------------
export function memoryFreePercent() {
  const out = spawnSync('/usr/bin/memory_pressure', ['-Q'], { encoding: 'utf8' }).stdout || ''
  const m = out.match(/free percentage:\s*(\d+)%/)
  return m ? Number(m[1]) : null
}

const UNIT_GB = { B: 1 / 2 ** 30, K: 1 / 2 ** 20, M: 1 / 2 ** 10, G: 1, T: 2 ** 10 }
// top's MEM column per process, largest first; top cuts the command to 16 characters.
export function topMemory(n = 8) {
  const out = spawnSync('/usr/bin/top', ['-l', '1', '-o', 'mem', '-stats', 'pid,command,mem'], { encoding: 'utf8' }).stdout || ''
  const rows = []
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(.+?)\s+([\d.]+)([BKMGT])[+-]?\s*$/)
    if (m) rows.push({ pid: Number(m[1]), command: m[2], gb: Math.round(Number(m[3]) * UNIT_GB[m[4]] * 100) / 100 })
  }
  return rows.sort((a, b) => b.gb - a.gb).slice(0, n)
}

// The Docker VM's memory never shows as free, and a model load beside a large one froze this Mac.
export const virtualizationGb = () => Math.max(0, ...topMemory(50).filter((r) => r.command.startsWith('com.apple.Virtua')).map((r) => r.gb))

// A model load with too little free memory can freeze a 16 GB Mac.
export function requireFreeMemory(floor, what, vmLimitGb = 2) {
  const free = memoryFreePercent()
  const vm = virtualizationGb()
  log(`memory free ${free}%, largest virtual machine ${vm} GB, before ${what}`)
  if (free === null || free < floor) throw new Error(`memory free ${free}% is below ${floor}%; not loading the model for ${what}`)
  if (vm > vmLimitGb) throw new Error(`a virtual machine uses ${vm} GB, more than ${vmLimitGb} GB; not loading the model for ${what}`)
  return free
}

export async function ollamaPs(host) {
  try { return await (await fetch(`http://${host}/api/ps`)).json() } catch (e) { return { error: e.message } }
}

// Saved while the model is loaded, so its reported size, context and the free memory are evidence, not notes.
export async function ollamaSnapshot(host) {
  let version = null
  try { version = (await (await fetch(`http://${host}/api/version`)).json()).version } catch {}
  return { at: new Date().toISOString(), version, ps: await ollamaPs(host), memoryFreePercent: memoryFreePercent(), top: topMemory(6) }
}

export async function unloadModel(host, model) {
  try { await fetch(`http://${host}/api/generate`, { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }) } catch {}
}

export function swapUsedGb() {
  const m = (spawnSync('/usr/sbin/sysctl', ['vm.swapusage'], { encoding: 'utf8' }).stdout || '').match(/used = ([\d.]+)([MG])/)
  return m ? Math.round(Number(m[1]) / (m[2] === 'M' ? 1024 : 1) * 100) / 100 : null
}

// On a breach, agents die before the unload, or one would ask Ollama to load the model again.
export function startMemoryGuard({ file, ollama, model, minFreePct = 10, maxSwapGb = 4, maxSwapGrowGb = 1, everyMs = 10_000, onBreach = () => {} }) {
  const recent = []
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const models = (await ollamaPs(ollama)).models || []
      if (!models.length) return
      const s = {
        at: new Date().toISOString(), free: memoryFreePercent(), swapGb: swapUsedGb(),
        ollamaGb: Math.round(topMemory(1000).filter((r) => r.command.startsWith('ollama')).reduce((n, r) => n + r.gb, 0) * 100) / 100,
        models: models.map((m) => ({ name: m.name, sizeGb: Math.round(m.size / 2 ** 30 * 100) / 100, context: m.context_length ?? null })),
      }
      recent.push(s)
      while (recent.length && Date.parse(s.at) - Date.parse(recent[0].at) > 60_000) recent.shift()
      const grow = s.swapGb - Math.min(...recent.map((r) => r.swapGb))
      const why = s.free !== null && s.free < minFreePct ? `free ${s.free}% < ${minFreePct}%`
        : s.swapGb > maxSwapGb ? `swap ${s.swapGb} GB > ${maxSwapGb} GB`
          : grow > maxSwapGrowGb ? `swap grew ${grow.toFixed(2)} GB within 1 minute` : null
      appendFileSync(file, JSON.stringify(why ? { ...s, breach: why } : s) + '\n')
      if (!why) return
      log(`MEMORY FLOOR BREACHED: ${why}; stopping the run`)
      const { descendants } = await import('../src/gate/acp.mjs')
      for (const d of descendants(process.pid)) { try { process.kill(d.pid, 'SIGKILL') } catch {} }
      await unloadModel(ollama, model)
      try { onBreach() } finally { process.exit(3) }
    } finally { busy = false }
  }, everyMs)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}

// --- the disposable repository: Kandev runs agents inside it, so only one this file made is accepted ---
const MARKER = 'adoption-disposable'
const TICKETS = `# Tickets

Disposable test repository. No remote.

## T-1 Add a README (closed)

Done in the first commit.

## T-2 Shelf data file

Write the content of \`shelf.json\`.

- Criterion 1: a JSON object with one key, \`books\`. It holds an array of exactly 3 objects. Each object has \`title\` (a string) and \`year\` (an integer).
- Criterion 2: each book also has \`shelf\`, one of \`"A"\`, \`"B"\` or \`"C"\`, and the array is sorted by \`year\`, oldest first.

## T-3 Shelf labels (open, not assigned)

Print one label per shelf. Not part of this test.
`

const git = (repo, ...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'adoption', GIT_AUTHOR_EMAIL: 'adoption', GIT_COMMITTER_NAME: 'adoption', GIT_COMMITTER_EMAIL: 'adoption' } })

// A refusal to touch a repository; the runners print its message as one line, without a stack.
export class RepoRefusal extends Refusal {}

// Version 2 of the shelf ticket, in Beads: says the file does not exist yet, and asks for distinct, non-blank titles and no other keys.
export const SHELF_TICKET = {
  title: 'Shelf data file',
  description: 'Reply with the content that a new file `shelf.json` must have. The file does not exist yet. Do not create it: give its content in your reply.',
  acceptance: [
    'Criterion 1: a JSON object with one key, `books`. It holds an array of exactly 3 objects. Each object has `title` (a non-blank string) and `year` (an integer), and no keys other than `title`, `year` and `shelf`. The 3 titles are all different.',
    'Criterion 2: each book also has `shelf`, one of "A", "B" or "C", and the array is sorted by `year`, oldest first.',
  ].join('\n'),
}

// bd init commits agent files into an enclosing git repository, so the database lives beside the repository, never inside one.
export function initBeads(root, prefix) {
  if (existsSync(root)) throw new RepoRefusal(`${root} already exists`)
  const parent = dirname(root)
  mkdirSync(parent, { recursive: true })
  if (spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: parent }).status === 0) throw new RepoRefusal(`${parent} is inside a git repository; refusing to run bd init there`)
  mkdirSync(join(root, 'home'), { recursive: true })
  const beadsDir = join(root, '.beads')
  const env = { ...process.env, HOME: join(root, 'home'), BEADS_DIR: beadsDir }
  const bd = (...a) => {
    const r = spawnSync('bd', a, { cwd: root, env, encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`bd ${a[0]}: ${(r.stderr || r.stdout).trim()}`)
    return r.stdout.trim()
  }
  bd('init', '--prefix', prefix, '--non-interactive', '--skip-hooks', '--sandbox', '--quiet')
  return { beadsDir, bd }
}

// The marker's content: {} for a repository made before Beads, else where its ticket lives.
export function disposableInfo(repo) {
  try { return JSON.parse(readFileSync(join(repo, '.git', MARKER), 'utf8')) } catch { return {} }
}

export function initDisposableRepo(dir, { beads = false } = {}) {
  // Checked before any git command: with GIT_DIR set, "git commit" would write into that other repository.
  const envProblem = gitEnvProblem()
  if (envProblem) throw new RepoRefusal(envProblem)
  if (existsSync(join(dir, '.git'))) throw new RepoRefusal(`${dir} is already a git repository`)
  let info = {}
  if (beads) {
    const { beadsDir, bd } = initBeads(`${dir}-beads`, 'shelf')
    const readme = bd('create', 'Add a README', '--description', 'Done in the first commit.', '--silent', '--sandbox')
    bd('close', readme, '--reason', 'done in the first commit', '--sandbox')
    const ticket = bd('create', SHELF_TICKET.title, '--description', SHELF_TICKET.description, '--acceptance', SHELF_TICKET.acceptance, '--priority', '1', '--silent', '--sandbox')
    bd('create', 'Shelf labels', '--description', 'Print one label per shelf. Not part of this test.', '--silent', '--sandbox')
    info = { taskVersion: 2, ticket, beadsDir }
  }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'README.md'), beads
    ? '# Bookshelf\n\nA disposable repository for an agent hand-off test. The tickets are in a Beads database: read one with `bd --readonly show <id>`.\n'
    : '# Bookshelf\n\nA disposable repository for an agent hand-off test. The tickets are in `TICKETS.md`.\n')
  if (!beads) writeFileSync(join(dir, 'TICKETS.md'), TICKETS)
  for (const a of [['init', '--initial-branch=main', '--quiet'], ['add', '--all'], ['commit', '--quiet', '--message', beads ? 'README' : 'T-1: README and tickets']]) {
    const r = git(dir, ...a)
    if (r.status !== 0) throw new Error(`git ${a[0]}: ${r.stderr}`)
  }
  // Inside .git, so agents never see it and the revision does not change.
  writeFileSync(join(dir, '.git', MARKER), beads ? JSON.stringify(info) + '\n' : 'created by qualify/adoption-lib.mjs\n')
  return dir
}

export function disposableProblem(repo) {
  const envProblem = gitEnvProblem()
  if (envProblem) return envProblem
  const dotGit = join(repo, '.git')
  if (!existsSync(dotGit) || !lstatSync(dotGit).isDirectory()) return `${repo}/.git is missing or not a real folder (a symlink or a file); make the repository with --init-repo`
  if (!existsSync(join(repo, '.git', MARKER))) return `${repo} has no .git/${MARKER}; make one with --init-repo`
  // Git looks upward past an invalid .git, so the top level must be this folder itself.
  const top = git(repo, 'rev-parse', '--show-toplevel')
  if (top.status !== 0 || top.stdout.trim() !== realpathSync(repo)) return `${repo} is not the top of a git repository (${(top.stderr || top.stdout).trim().split('\n')[0] || 'no detail'}); refusing to run agents in it`
  const rem = git(repo, 'remote')
  if (rem.status !== 0) return `"git remote" failed in ${repo} (${rem.stderr.trim().split('\n')[0] || `exit ${rem.status}`}); refusing to run agents in it`
  const remotes = rem.stdout.trim()
  if (remotes) return `${repo} has git remotes (${remotes.split('\n').join(', ')}); refusing to run agents in it`
  return null
}

// --- cleanup on error or a signal ------------------------------------------------------
export const psCommand = (pid) => spawnSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout.trim()

export function killTestChildren(pids) {
  const out = []
  for (const pid of pids) {
    const cmd = psCommand(pid)
    if (/sleep 300|setTimeout/.test(cmd)) { try { process.kill(pid, 'SIGTERM'); out.push(pid) } catch {} }
  }
  return out
}

// The handler exits, so kandev-lib's exit hook still stops Kandev.
export function onSignals(cleanup) {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { try { cleanup() } finally { process.exit(128 + constants.signals[sig]) } })
}

// --- agents ------------------------------------------------------------------------
// kind: goose | codex | fake. Each gets a shim so Kandev's space-split command stays one path.
export async function registerAgent(k, kind, opts) {
  const { shim, env } = writeAgentShim(kind, { ...opts, home: k.home })
  const agent = await k.api('POST', '/api/v1/agents/tui', { display_name: `adoption-${kind}`, protocol: 'acp', command: shim })
  const profileId = agent.profiles?.[0]?.id
  if (!profileId) throw new Error(`no profile for ${kind}: ${JSON.stringify(agent).slice(0, 200)}`)
  return { kind, profileId, env }
}

// home holds the throwaway Goose profile and CODEX_HOME; codexAuth is the login to link, read before any HOME override.
export function writeAgentShim(kind, { home, outDir, wireDir, model, proxyPort, codexModel, codexEffort, codexBridge, codexSandbox = 'workspace-write', writable = [], fakeFlags = '', extraEnv = {}, codexAuth = join(homedir(), '.codex', 'auth.json') }) {
  const shimDir = join(outDir, 'shim')
  mkdirSync(shimDir, { recursive: true })
  let env = {}, real, args = ''
  if (kind === 'goose') {
    real = '/opt/homebrew/bin/goose'
    args = 'acp'
    env = {
      GOOSE_PATH_ROOT: join(home, 'goose'), GOOSE_PROVIDER: 'ollama', GOOSE_MODEL: model,
      OLLAMA_HOST: `http://127.0.0.1:${proxyPort}`, GOOSE_MODE: 'auto', GOOSE_DISABLE_KEYRING: '1', GOOSE_TELEMETRY_ENABLED: 'false',
    }
  } else if (kind === 'codex') {
    // A throwaway CODEX_HOME keeps the user's MCP servers, hooks and history out; only the login is shared.
    const codexHome = join(home, 'codex-home')
    mkdirSync(codexHome, { recursive: true })
    if (!existsSync(join(codexHome, 'auth.json'))) symlinkSync(codexAuth, join(codexHome, 'auth.json'))
    const roots = writable.map((p) => JSON.stringify(p)).join(', ')
    writeFileSync(join(codexHome, 'config.toml'), [
      `model = ${JSON.stringify(codexModel)}`, `model_reasoning_effort = ${JSON.stringify(codexEffort)}`,
      'approval_policy = "never"', `sandbox_mode = ${JSON.stringify(codexSandbox)}`,
      '[sandbox_workspace_write]', `writable_roots = [${roots}]`, '',
    ].join('\n'))
    real = codexBridge
    env = { ACP_RECORD: '1', CODEX_HOME: codexHome, CODEX_PATH: '/opt/homebrew/bin/codex' }
  } else {
    real = process.execPath
    args = `'${FAKE_AGENT}' ${fakeFlags} --state '${join(outDir, `fake-state-${kind}.json`)}'`
    env = { ACP_RECORD: '1' }
  }
  env = { ...env, ...extraEnv }
  const exports = Object.entries(env).map(([n, v]) => `export ${n}='${v}'\n`).join('')
  const shim = join(shimDir, `agent-${kind}`)
  writeFileSync(shim, `#!/bin/sh\n${exports}exec '${process.execPath}' '${join(HERE, 'acp-recorder.mjs')}' '${real}' '${wireDir}' ${args} "$@"\n`)
  chmodSync(shim, 0o755)
  return { shim, env }
}

// k is a Kandev handle, or any { home } given to writeAgentShim.
export function removeCodexAuthLink(k) {
  const link = join(k.home, 'codex-home', 'auth.json')
  const r = spawnSync('/usr/bin/stat', ['-f', '%HT', link], { encoding: 'utf8' })
  const kind = r.stdout?.trim() || 'missing'
  try { rmSync(link, { force: true }) } catch {}
  return kind
}

// --- sessions and messages ---------------------------------------------------------
// One Kandev task and session per role; the first prompt starts it, later ones use message.add.
export async function sendPrompt(k, role, text) {
  const sentAt = Date.now()
  if (!role.sid) {
    const task = await k.createTask(`adoption ${role.name}`, role.repo ? { repositories: [{ local_path: role.repo, base_branch: 'main' }] } : {})
    role.taskId = task.id
    const l = await k.call('session.launch', { task_id: task.id, intent: 'start', agent_profile_id: role.profileId, executor_id: 'exec-local', prompt: text })
    role.sid = l.session_id
  } else {
    await waitFor(`${role.name} ready for input`, async () => (await k.session(role.sid)).state === 'WAITING_FOR_INPUT', { timeout: 120000, every: 500 })
    await k.call('message.add', { task_id: role.taskId, session_id: role.sid, content: text })
  }
  role.prompts = (role.prompts || 0) + 1
  return sentAt
}

// Idle: no active turn and the prompt carrying the marker has a completed turn.
export async function waitIdle(k, sid, marker, timeout = 900000) {
  return waitFor(`the answer to ${marker}`, async () => {
    const lst = await k.messages(sid)
    const u = lst.messages.find((m) => m.author_type === 'user' && String(m.content).includes(marker))
    return u && lst.turn_coverage?.active_turn_id === null && lst.turns.find((t) => t.id === u.turn_id)?.completed_at && lst
  }, { timeout, every: 1000 })
}

const agentText = (m) => m.author_type === 'agent' && (!m.type || m.type === 'message' || m.type === 'content') ? String(m.content || '') : ''

// Kandev's record, matched by marker: agent text after the user message that carries it, up to the next user message.
export function kandevReply(list, marker) {
  const msgs = list.messages
  const i = msgs.findIndex((m) => m.author_type === 'user' && String(m.content).includes(marker))
  if (i < 0) return { found: false, text: '' }
  const after = []
  for (const m of msgs.slice(i + 1)) { if (m.author_type === 'user') break; after.push(m) }
  return { found: true, text: after.map(agentText).join(''), turnId: msgs[i].turn_id, kinds: [...new Set(after.map((m) => m.type))] }
}

// The wire's record: chunks the agent streamed for the session/prompt that carries the marker.
export function wireReply(wireDir, marker, { last = false } = {}) {
  const ev = wireEvents(wireDir)
  const isPrompt = (e) => e.dir === 'in' && e.msg?.method === 'session/prompt' && JSON.stringify(e.msg.params).includes(marker)
  // A redelivered assignment carries the same nonce, so its latest prompt is the one just answered.
  const p = last ? ev.findLast(isPrompt) : ev.find(isPrompt)
  if (!p) return { found: false, text: '', stopReason: null }
  let text = '', stopReason = null, endAt = null
  for (const e of ev) {
    if (e.t < p.t || e.file !== p.file || e.dir !== 'out') continue
    if (e.msg?.id === p.msg.id && (e.msg.result || e.msg.error)) { stopReason = e.msg.result?.stopReason || `error: ${e.msg.error?.message}`; endAt = e.t; break }
    const u = e.msg?.params?.update
    if (u?.sessionUpdate === 'agent_message_chunk' && e.msg.params.sessionId === p.msg.params.sessionId) text += u.content?.text ?? ''
  }
  return { found: true, text, stopReason, promptAt: new Date(p.t).toISOString(), endAt: endAt && new Date(endAt).toISOString(), file: p.file }
}

// What the agent says about itself on the wire: agent info, and the model it reports in session/new or set_model.
export function wireIdentity(wireDir) {
  const byFile = {}
  for (const e of wireEvents(wireDir)) {
    const r = e.msg?.result
    if (e.dir !== 'out' || !r) continue
    const id = (byFile[e.file] ||= {})
    if (r.agentInfo) Object.assign(id, { agentInfo: r.agentInfo, authMethods: r.authMethods?.map((a) => a.id) })
    if (r.sessionId && (r.models || r.configOptions) && !id.currentModel) {
      const modelOpt = r.configOptions?.find?.((o) => o.id === 'model' || o.category === 'model')
      Object.assign(id, { currentModel: r.models?.currentModelId ?? modelOpt?.currentValue ?? null, mode: r.modes?.currentModeId ?? null })
    }
  }
  return byFile
}

// ACP usage updates on the wire, summed per file (one file per agent process).
export function wireUsage(wireDir) {
  const out = {}
  for (const e of wireEvents(wireDir)) {
    const u = e.msg?.params?.update
    if (e.dir === 'out' && u?.sessionUpdate === 'usage_update') (out[e.file] ||= []).push(u)
    if (e.dir === 'out' && e.msg?.result?.usage) (out[e.file] ||= []).push({ promptResult: e.msg.result.usage })
  }
  return out
}

export const stripTag = (s) => String(s).replace(/^\s*\[p\d+\]\s*/, '')

// A second client of a running Kandev, as a separate afox process would be.
export async function connectKandev(port) {
  const base = `http://127.0.0.1:${port}`
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = (e) => reject(new Error(`websocket: ${e.message || e.type}`)) })
  const pending = new Map()
  let nextId = 1
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if (m.type === 'error') p.reject(new Error(`${p.action}: ${JSON.stringify(m.payload).slice(0, 300)}`))
    else p.resolve(m.payload)
  }
  const call = (action, payload) => new Promise((resolve, reject) => {
    const id = `afox-${process.pid}-${nextId++}`
    pending.set(id, { resolve, reject, action })
    ws.send(JSON.stringify({ id, type: 'request', action, payload }))
    setTimeout(() => { if (pending.delete(id)) reject(new Error(`${action}: timed out`)) }, 30000)
  })
  const get = async (path) => { const r = await fetch(base + path); if (!r.ok) throw new Error(`GET ${path}: ${r.status}`); return r.json() }
  return {
    call,
    messages: (sid) => get(`/api/v1/task-sessions/${sid}/messages?include_turns=true&limit=500`),
    session: async (sid) => { const j = await get(`/api/v1/task-sessions/${sid}`); return j.session || j },
    close: () => ws.close(),
  }
}
export { gitEnvProblem, log, sleep, waitFor }
