// The dispatch guard (PLAN.md section 5): the checks decide from facts only; only the facts section runs processes.

import { spawnSync } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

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

// A path is inside when it is an allowed entry or lies under one; "." allows the whole checkout.
export function outsideWrites(changed, writes) {
  const inside = (f) => writes.some((w) => {
    const d = w.replace(/\/+$/, '')
    return d === '.' || f === d || f.startsWith(`${d}/`)
  })
  return changed.filter((f) => !inside(f))
}

const verdict = (block, warn, extra = {}) => ({ ok: block.length === 0, block, warn, ...extra })

// Before the worker starts: what the profile and the host tell, with no harness process running.
export function preflight({ profile, role, command, brief, facts }) {
  const block = []
  const warn = []
  if (!facts.commandFound) block.push(`the harness command ${command[0]} for ${role} is not installed`)
  if (!profile) return verdict(block, ['no policy profile was given (--profile): model, backend, approval mode and write boundary are not checked'])
  const p = rolePolicy(profile, role)
  if (!p) return verdict([...block, `the profile has no role ${role}`], warn)
  if (p.localOnly && p.backend === 'hosted') block.push(`the profile is local-only, and ${role} is on hosted provider ${p.provider}: a hosted fallback needs an explicit policy change`)
  if (!p.sandbox) {
    warn.push(`${p.provider} has no sandbox: ${role}'s writes are limited by its prompt only; ${p.writes ? `afox refuses a reply that leaves changes outside ${p.writes.join(', ')} in its checkout` : 'no writes: list is set, so its changes are not checked'}`)
  }
  if (p.writes) {
    if (!facts.changed) warn.push(`the worker's folder is not a git checkout: ${role}'s write boundary is not checked`)
    else {
      const out = outsideWrites(facts.changed, p.writes)
      if (out.length) block.push(`the checkout already has changes outside ${role}'s write boundary (${out.join(', ')}), which would count as the worker's: commit or remove them first`)
    }
  }
  if (p.backend === 'ollama') ollamaChecks(p, promptEstimate(p, brief), facts, block, warn)
  return verdict(block, warn, { policy: p })
}

function ollamaChecks(p, estimate, facts, block, warn) {
  const o = facts.ollama
  const loaded = o?.loaded?.find((m) => sameModel(m.name, p.model))
  if (loaded) {
    if (loaded.context == null) warn.push(`Ollama does not report the context of ${loaded.name}, so the prompt (about ${estimate} tokens, estimate) is not checked against it`)
    else if (estimate > loaded.context) block.push(`Ollama runs ${loaded.name} with a context of ${loaded.context} tokens, and the prompt is about ${estimate} tokens (estimate), so it would be cut: raise the server's context (OLLAMA_CONTEXT_LENGTH)`)
    return
  }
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
  if (m.vmGb > VM_LIMIT_GB) block.push(`a virtual machine (com.apple.Virtualization) holds ${m.vmGb} GB, more than ${VM_LIMIT_GB} GB: ${p.model} is not loaded`)
}

// The model and mode an ACP session reports, from session/new, session/load or session/resume.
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

// After the session opens, before session/prompt: what the live session says it runs.
export function sessionCheck({ profile, role, reported }) {
  const r = readReported(reported)
  const p = profile && rolePolicy(profile, role)
  if (!p) return verdict([], [], { reported: r })
  const block = []
  const warn = []
  if (!r.model) warn.push(`the session reports no model: ${role}'s model and backend are not verified`)
  else if (!p.models.includes(bare(r.model))) {
    block.push(p.localOnly
      ? `the profile is local-only, and the session reports model ${r.model}, not a model of local provider ${p.provider} (${p.models.join(', ')}): a hosted fallback is refused`
      : `the session reports model ${r.model}; ${p.provider} allows ${p.models.join(', ')}`)
  }
  if (p.modes) {
    if (!r.mode) warn.push(`the session reports no mode: ${p.provider}'s approval mode (${p.modes.join(', ')}) is not verified`)
    else if (!p.modes.includes(r.mode)) block.push(`the session runs in mode ${r.mode}; ${p.provider} allows ${p.modes.join(', ')}`)
  }
  return verdict(block, warn, { reported: r })
}

// --- facts: the only part that runs processes or reads the host ---------------------
export function parseFreePercent(text) {
  const m = /free percentage:\s*(\d+)%/.exec(text ?? '')
  return m ? Number(m[1]) : null
}

const UNIT_GB = { B: 1 / 2 ** 30, K: 1 / 2 ** 20, M: 1 / 2 ** 10, G: 1, T: 2 ** 10 }
// The largest com.apple.Virtualization process in `top -l 1 -stats pid,command,mem`; top cuts the command to 16 characters.
export function parseVmGb(text) {
  let gb = 0
  for (const line of (text ?? '').split('\n')) {
    const m = /^\s*\d+\s+(.+?)\s+([\d.]+)([BKMGT])[+-]?\s*$/.exec(line)
    if (m && m[1].startsWith('com.apple.Virtua')) gb = Math.max(gb, Math.round(Number(m[2]) * UNIT_GB[m[3]] * 100) / 100)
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

function changedFiles(cwd) {
  const r = spawnSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd, encoding: 'utf8' })
  return r.status === 0 ? parsePorcelain(r.stdout) : null
}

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

export const HOST_FACTS = Object.freeze({ commandFound, changedFiles, memory, ollama })

// Only the facts this role's policy needs: no top, memory_pressure or Ollama call for a hosted role.
export async function gather({ profile, role, command, cwd }, facts = HOST_FACTS) {
  const p = profile && rolePolicy(profile, role)
  const out = { commandFound: facts.commandFound(command[0], cwd) }
  if (p?.writes) out.changed = facts.changedFiles(cwd)
  if (p?.backend === 'ollama') {
    out.ollama = await facts.ollama()
    if (!out.ollama.loaded?.some((m) => sameModel(m.name, p.model))) out.memory = facts.memory()
  }
  return out
}
