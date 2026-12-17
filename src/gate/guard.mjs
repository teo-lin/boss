// The dispatch guard (PLAN.md section 5): the checks decide from facts only; only the facts section runs processes.

import { spawnSync } from 'node:child_process'
import { accessSync, constants, lstatSync } from 'node:fs'
import { basename, delimiter, isAbsolute, join, posix, resolve } from 'node:path'

export const MEMORY_FLOOR_PERCENT = 40
export const VM_LIMIT_GB = 2
const CHARS_PER_TOKEN = 4 // a rough estimate: the messages that use it say "estimate"

// One role's policy from loadFleet's result; null when the profile has no such role.
export function rolePolicy(profile, role) {
  const r = profile.roles.find((x) => x.name === role)
  if (!r) return null
  const p = r.provider
  return {
    role,
    localOnly: Boolean(profile.localOnly),
    provider: p.name,
    agents: p.agent ?? [p.name, p.bin],
    backend: p.backend ?? 'hosted',
    models: p.models,
    model: r.model,
    modes: p.modes ?? null,
    sandbox: Boolean(p.sandbox),
    writes: r.writes ?? null,
    promptTokens: p.prompt_tokens ?? 0,
  }
}

export const promptEstimate = (policy, text) => (policy?.promptTokens ?? 0) + Math.ceil(text.length / CHARS_PER_TOKEN)
const sameModel = (name, model) => name === model || name === `${model}:latest`

// Paths relative to the worker's folder; "../x" lies outside it, and no writes: entry covers that.
export function outsideWrites(changed, writes) {
  const inside = (f) => f !== '..' && !f.startsWith('../') && writes.some((w) => w === '.' || f === w || f.startsWith(`${w}/`))
  return changed.filter((f) => !inside(f))
}

// git prints paths from the repository root; the policy names them from the worker's folder (prefix "sub/" or "").
export const fromFolder = (prefix, path) => posix.relative(prefix.replace(/\/$/, ''), path.replace(/\/$/, '')) || '.'

// Paths whose fingerprint differs between two snapshots: new, changed or gone.
export const diffSnapshots = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((p) => before[p] !== after[p]).sort()

const verdict = (block, warn, extra = {}) => ({ ok: block.length === 0, block, warn, ...extra })

// Before the worker starts: what the profile and the host tell, with no harness process running.
export function preflight({ profile, role, command, brief, facts }) {
  const block = []
  const warn = []
  if (!facts.commandFound) block.push(`the harness command ${command[0]} for ${role} is not installed`)
  if (facts.strays?.length) block.push(`files that a worker left outside its write boundary are still there (${facts.strays.join(', ')}): commit or remove them first`)
  if (!profile) return verdict(block, ['no policy profile was given (--profile): model, backend, approval mode and write boundary are not checked'])
  const p = rolePolicy(profile, role)
  if (!p) return verdict([...block, `the profile has no role ${role}`], warn)
  if (p.localOnly && p.backend === 'hosted') block.push(`the profile is local-only, and ${role} is on hosted provider ${p.provider}: a hosted fallback needs an explicit policy change`)
  if (!p.sandbox) {
    warn.push(`${p.provider} has no sandbox: ${role}'s writes are limited by its prompt only; ${p.writes ? `afox refuses a reply that leaves changes outside ${p.writes.join(', ')}` : 'no writes: list is set, so its changes are not checked'}`)
  } else if (!p.modes) warn.push(`${p.provider} is marked sandbox: true, but lists no modes, so the session's sandbox mode is not verified`)
  if (p.writes && !facts.base) block.push(`git cannot list the files of ${role}'s checkout, so its write boundary cannot be checked`)
  if (p.backend === 'ollama') ollamaChecks(p, promptEstimate(p, brief), facts, block, warn)
  return verdict(block, warn, { policy: p })
}

// A loaded model whose context is smaller than the prompt would cut it; false when the model is not loaded.
function contextCheck(p, estimate, ollama, block, warn) {
  const loaded = ollama?.loaded?.find((m) => sameModel(m.name, p.model))
  if (!loaded) return false
  if (loaded.context == null) warn.push(`Ollama does not report the context of ${loaded.name}, so the prompt (about ${estimate} tokens, estimate) is not checked against it`)
  else if (estimate > loaded.context) block.push(`Ollama runs ${loaded.name} with a context of ${loaded.context} tokens, and the prompt is about ${estimate} tokens (estimate), so it would be cut: raise the server's context (OLLAMA_CONTEXT_LENGTH)`)
  return true
}

function ollamaChecks(p, estimate, facts, block, warn) {
  const o = facts.ollama
  if (contextCheck(p, estimate, o, block, warn)) return
  warn.push(o?.error
    ? `Ollama did not answer (${o.error}): the loaded model and its context are not checked`
    : `${p.model} is not loaded, so the context Ollama will give it is not known before the prompt (about ${estimate} tokens, estimate)`)
  const m = facts.memory
  if (m?.platform !== 'darwin') {
    warn.push(`the free-memory check before a local model loads runs on macOS only; not checked on ${m?.platform ?? 'this host'}`)
    return
  }
  if (m.freePercent == null) block.push(`free memory could not be read (memory_pressure -Q), so ${p.model} is not loaded`)
  else if (m.freePercent < MEMORY_FLOOR_PERCENT) block.push(`free memory is ${m.freePercent}%, below ${MEMORY_FLOOR_PERCENT}%: ${p.model} is not loaded`)
  if (m.vmGb == null) block.push(`the memory of virtual machines could not be read (top), so ${p.model} is not loaded`)
  else if (m.vmGb > VM_LIMIT_GB) block.push(`a virtual machine (com.apple.Virtualization) holds ${m.vmGb} GB, more than ${VM_LIMIT_GB} GB: ${p.model} is not loaded`)
}

// The agent, model and mode an ACP session reports, from initialize and session/new, session/load or session/resume.
export function readReported(raw) {
  const option = (category) => (Array.isArray(raw?.configOptions) ? raw.configOptions.find((o) => o?.category === category)?.currentValue : undefined)
  const agent = raw?.agentInfo
  return {
    agent: agent?.name ? `${agent.name}${agent.version ? ` ${agent.version}` : ''}` : null,
    model: raw?.models?.currentModelId ?? option('model') ?? null,
    mode: raw?.modes?.currentModeId ?? option('mode') ?? null,
  }
}

// Codex reports its effort after the model, "gpt-6-luna[low]".
const bare = (model) => model.replace(/\[[^\]]*\]$/, '')

// After the session opens, before session/prompt: what the live session says it runs, and what Ollama has loaded now.
export function sessionCheck({ profile, role, reported, command = [], brief = '', ollama = null }) {
  const r = readReported(reported)
  const p = profile && rolePolicy(profile, role)
  if (!p) return verdict([], [], { reported: r })
  const block = []
  const warn = []
  const keys = [...new Set(p.agents.map((k) => k.toLowerCase()))]
  const names = (s) => keys.some((k) => s.toLowerCase().includes(k))
  const name = reported?.agentInfo?.name
  if (name) {
    if (!names(name)) block.push(`the session's agent is ${r.agent}, not ${p.provider}'s (${keys.join(', ')})`)
  } else if (!command.flatMap((t) => String(t).split(/\s+/)).some((t) => names(basename(t)))) {
    block.push(`the agent reports no name, and its command (${command.join(' ')}) is not ${p.provider}'s (${keys.join(', ')})`)
  } else warn.push(`the agent reports no name: only its command shows that it is ${p.provider}`)
  if (!r.model) {
    if (p.localOnly) block.push(`the profile is local-only, and the session reports no model, so a hosted fallback cannot be ruled out`)
    else warn.push(`the session reports no model: ${role}'s model and backend are not verified`)
  } else if (!p.models.includes(bare(r.model))) {
    block.push(p.localOnly
      ? `the profile is local-only, and the session reports model ${r.model}, not a model of local provider ${p.provider} (${p.models.join(', ')}): a hosted fallback is refused`
      : `the session reports model ${r.model}; ${p.provider} allows ${p.models.join(', ')}`)
  }
  if (p.modes) {
    if (!r.mode) block.push(`the session reports no mode, and ${p.provider} must run in ${p.modes.join(' or ')}`)
    else if (!p.modes.includes(r.mode)) block.push(`the session runs in mode ${r.mode}; ${p.provider} allows ${p.modes.join(', ')}`)
  }
  if (p.backend === 'ollama' && ollama) {
    if (ollama.error) warn.push(`Ollama did not answer after the session opened (${ollama.error}): its context is not checked`)
    else contextCheck(p, promptEstimate(p, brief), ollama, block, warn)
  }
  return verdict(block, warn, { reported: r })
}

// --- facts: the only part that runs processes or reads the host ---------------------
export function parseFreePercent(text) {
  const m = /free percentage:\s*(\d+)%/.exec(text ?? '')
  return m ? Number(m[1]) : null
}

const UNIT_GB = { B: 1 / 2 ** 30, K: 1 / 2 ** 20, M: 1 / 2 ** 10, G: 1, T: 2 ** 10 }
// The largest com.apple.Virtualization process in `top -l 1 -stats pid,command,mem`, 0 if none; null when no process row was read.
export function parseVmGb(text) {
  let gb = null
  for (const line of (text ?? '').split('\n')) {
    const m = /^\s*\d+\s+(.+?)\s+([\d.]+)([BKMGT])[+-]?\s*$/.exec(line)
    if (!m) continue
    gb ??= 0
    if (m[1].startsWith('com.apple.Virtua')) gb = Math.max(gb, Math.round(Number(m[2]) * UNIT_GB[m[3]] * 100) / 100)
  }
  return gb
}

// NUL-separated `git status --porcelain=v1 -z`: a rename or copy carries its source as the next field.
export function parsePorcelain(text) {
  const fields = text.split('\0').filter(Boolean)
  const files = []
  for (let i = 0; i < fields.length; i++) {
    files.push(fields[i].slice(3))
    if (/^[RC]/.test(fields[i])) files.push(fields[++i])
  }
  return files
}

function commandFound(cmd, cwd, env = process.env) {
  const exts = process.platform === 'win32' ? ['', ...(env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')] : ['']
  const runnable = (f) => exts.some((e) => { try { accessSync(f + e, constants.X_OK); return true } catch { return false } })
  if (isAbsolute(cmd)) return runnable(cmd)
  if (/[/\\]/.test(cmd)) return runnable(join(cwd, cmd))
  return (env.PATH ?? '').split(delimiter).filter(Boolean).some((d) => runnable(join(d, cmd)))
}

const git = (dir, args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

function fingerprint(path) {
  try {
    const s = lstatSync(path)
    return s.isDirectory() ? `dir:${s.mtimeMs}` : `${s.size}:${s.mtimeMs}`
  } catch { return 'gone' }
}

// HEAD and a fingerprint of every path git does not see as clean (changed, untracked or ignored); null when git fails.
function snapshot(dir) {
  const st = git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching'])
  const top = git(dir, ['rev-parse', '--show-toplevel', '--show-prefix'])
  if (st.status !== 0 || top.status !== 0) return null
  const [root, prefix = ''] = top.stdout.split('\n')
  const head = git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).stdout.trim() || null
  const files = {}
  for (const p of parsePorcelain(st.stdout)) files[p] = fingerprint(join(root, p))
  return { dir, root, prefix, head, files }
}

function diffNames(dir, from, to) {
  const d = git(dir, ['diff', '--name-only', '-z', from ?? EMPTY_TREE, to ?? EMPTY_TREE])
  return d.status === 0 ? d.stdout.split('\0').filter(Boolean) : null
}

// Root-relative paths changed in base.dir since the snapshot, committed ones included; null when git fails.
function changesSince(base) {
  const now = snapshot(base.dir)
  if (!now) return null
  const committed = base.head === now.head ? [] : diffNames(base.dir, base.head, now.head)
  return committed ? [...new Set([...diffSnapshots(base.files, now.files), ...committed])] : null
}

function worktreeOf(dir, branch) {
  const r = git(dir, ['worktree', 'list', '--porcelain', '-z'])
  if (r.status !== 0) return null
  let path = null
  for (const f of r.stdout.split('\0')) {
    if (f.startsWith('worktree ')) path = f.slice(9)
    else if (f === `branch refs/heads/${branch}`) return path
  }
  return null
}

const branchTip = (dir, branch) => git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]).stdout.trim() || null

function memory(platform = process.platform) {
  if (platform !== 'darwin') return { platform }
  const free = spawnSync('/usr/bin/memory_pressure', ['-Q'], { encoding: 'utf8' }).stdout
  const top = spawnSync('/usr/bin/top', ['-l', '1', '-o', 'mem', '-stats', 'pid,command,mem'], { encoding: 'utf8' }).stdout
  return { platform, freePercent: parseFreePercent(free), vmGb: parseVmGb(top) }
}

async function ollama(host = process.env.OLLAMA_HOST || '127.0.0.1:11434') {
  const base = /^https?:\/\//.test(host) ? host : `http://${host}`
  try {
    const r = await fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(3_000) })
    const { models = [] } = await r.json()
    return { loaded: models.map((m) => ({ name: m.name, context: m.context_length ?? null })) }
  } catch (e) {
    return { error: e.message }
  }
}

export const HOST_FACTS = Object.freeze({ commandFound, snapshot, changesSince, diffNames, worktreeOf, branchTip, memory, ollama })

// The write base: the worker's folder and the ticket branch's worktree, snapshotted, and the branch tip; null when git fails.
export function writeBase(cwd, branch, facts = HOST_FACTS) {
  const tree = branch ? facts.worktreeOf(cwd, branch) : null
  const dirs = [cwd, ...(tree && resolve(tree) !== resolve(cwd) ? [tree] : [])].map((d) => facts.snapshot(d))
  if (dirs.some((d) => !d)) return null
  return { prefix: dirs[0].prefix, branch, tip: branch ? facts.branchTip(cwd, branch) : null, dirs }
}

// After the turn: what the worker changed outside writes:, in its folder, the branch worktree, and the reported revision.
export function writeCheck(base, writes, revision, cwd, facts = HOST_FACTS) {
  const files = []
  const dirty = []
  const label = (i) => (i === 0 ? '' : `${base.branch}:`)
  for (const [i, b] of base.dirs.entries()) {
    const changed = facts.changesSince(b)
    if (!changed) return { error: `git could not list the changes in ${b.dir}` }
    for (const p of changed) {
      const rel = fromFolder(base.prefix, p)
      if (outsideWrites([rel], writes).length) { files.push(`${label(i)}${rel}`); dirty.push({ dir: b.dir, path: p }) }
    }
  }
  if (revision && base.tip && revision !== base.tip) {
    const changed = facts.diffNames(cwd, base.tip, revision)
    if (!changed) return { error: `git could not compare ${base.tip} with the reported revision ${revision}` }
    for (const p of changed) {
      const rel = fromFolder(base.prefix, p)
      if (outsideWrites([rel], writes).length) files.push(`${base.branch}@${revision.slice(0, 12)}:${rel}`)
    }
  }
  return { files: [...new Set(files)], dirty }
}

// Files of a refused reply that git still shows as changed, untracked or ignored: the next dispatch waits for them.
export function strays(dirty = [], facts = HOST_FACTS) {
  const out = []
  for (const dir of new Set(dirty.map((d) => d.dir))) {
    const now = facts.snapshot(dir)
    for (const d of dirty.filter((x) => x.dir === dir)) if (!now || now.files[d.path]) out.push(d.path)
  }
  return out
}

// Only the facts this role's policy needs: no top, memory_pressure or Ollama call for a hosted role.
export async function gather({ profile, role, command, cwd, branch = null, refused = [] }, facts = HOST_FACTS) {
  const p = profile && rolePolicy(profile, role)
  const out = { commandFound: facts.commandFound(command[0], cwd), strays: strays(refused, facts) }
  if (p?.writes) out.base = writeBase(cwd, branch, facts)
  if (p?.backend === 'ollama') {
    out.ollama = await facts.ollama()
    if (!out.ollama.loaded?.some((m) => sameModel(m.name, p.model))) out.memory = facts.memory()
  }
  return out
}
