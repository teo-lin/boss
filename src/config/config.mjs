// One loader for roles.yml (or a profile), providers.yml and prices.yml: a bad field names file, entry, field and what was expected.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path'
import { parseDocument } from 'yaml'
import { z } from 'zod'

export class ConfigError extends Error {}

// roles.mjs hands fleet.sh one record per line, so a value with a line break would split its record.
const line = z.string().min(1).refine((s) => !/[\r\n]/.test(s), { message: 'text on one line' })

// A writes: entry names a place inside the checkout: relative, no "..", stored normalised ("./src/" is "src").
const inside = line
  .refine((s) => !isAbsolute(s) && !win32.isAbsolute(s) && !s.split(/[\\/]/).includes('..'), { message: 'a path inside the checkout (relative, without ..)' })
  .transform((s) => posix.normalize(s.replace(/\\/g, '/')).replace(/\/+$/, '') || '.')

const Role = z.strictObject({
  name: line,
  provider: line.optional(),
  // Verbatim, comma-separated: these are real permission names, not an alias scheme.
  tools: z.string().refine((s) => !/[\r\n]/.test(s), { message: 'text on one line' }).optional(),
  prompt: z.string().optional(),
  // Paths the role may change in its worker's checkout (a prefix, or "." for all); absent means unchecked.
  writes: z.array(inside).optional(),
})

const RolesFile = z.strictObject({
  repo: line,
  config_dir: line,
  provider: line.optional(),
  peer: z.string().optional(),
  local_only: z.boolean().default(false),
  roles: z.array(Role).min(1),
})

const Provider = z.strictObject({
  bin: line,
  models: z.array(line).min(1),
  prompt_style: z.enum(['system', 'user']).default('user'),
  // Without {prompt} the brief is dropped silently and the pane has no role.
  cmd: line.refine((s) => s.includes('{prompt}'), { message: 'a command that contains {prompt}' }),
  tools_flag: line.refine((s) => s.includes('{tools}'), { message: 'a flag that contains {tools}' }).optional(),
  peer: z.string().optional(),
  // Names the running ACP agent may report (agentInfo.name), or its command may contain; default: the provider's name and bin.
  agent: z.array(line).min(1).optional(),
  backend: z.enum(['hosted', 'ollama']).default('hosted'),
  sandbox: z.boolean().default(false),
  modes: z.array(line).min(1).optional(),
  prompt_tokens: z.number().int().nonnegative().default(0),
})

const ProvidersFile = z.record(z.string(), Provider)

const rate = z.number().nonnegative()
const PricesFile = z.record(z.string(), z.strictObject({ input: rate, cache_write: rate, cache_read: rate, output: rate }))

// A dot splits provider from model in roles.yml, so a provider name cannot contain one.
const PROVIDER_NAME = /^[A-Za-z_][\w-]*$/

const fail = (lines) => { throw new ConfigError([lines].flat().join('\n')) }

// The entry a syntax error sits in, found by scanning up from its line: the role's `- name:` or the top-level key.
function entryNear(lines, line, kind) {
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = kind === 'role' ? lines[i].match(/^\s*-\s*name:\s*([^#]+?)\s*$/) : lines[i].match(/^([^\s#-][^:#]*):\s*(#.*)?$/)
    if (m) return kind === 'role' ? `role ${m[1]}` : `${kind} "${m[1]}"`
    if (kind === 'role' && /^roles:/.test(lines[i])) return null
  }
  return null
}

function readYaml(path, kind, missingHint = '') {
  let src
  try {
    src = readFileSync(path, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') fail(`missing ${path}${missingHint}`)
    throw e
  }
  const doc = parseDocument(src)
  if (doc.errors.length) {
    // Only the first: one broken bracket makes the parser report several follow-on errors.
    const e = doc.errors[0]
    const { line, col } = e.linePos?.[0] ?? {}
    const entry = line ? entryNear(src.split(/\r?\n/), line, kind) : null
    const reason = e.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '')
    fail(`${basename(path)}: ${line ? `line ${line}, column ${col}: ` : ''}${entry ? `${entry}: ` : ''}${reason}`)
  }
  return doc.toJS()
}

function shown(v) {
  if (v === undefined) return 'nothing (the field is missing)'
  if (v === null) return 'an empty value'
  if (Array.isArray(v)) return v.length ? 'a list' : 'an empty list'
  if (typeof v === 'object') return 'a mapping'
  if (typeof v === 'string') return v === '' ? 'empty text' : JSON.stringify(v.length > 60 ? `${v.slice(0, 57)}...` : v)
  return `${typeof v} ${v}`
}

const TYPE_WORDS = { string: 'text', number: 'a number', array: 'a list', object: 'a mapping', record: 'a mapping' }

const inner = (s) => (['optional', 'default'].includes(s?.def?.type) ? inner(s.def.innerType) : s)

function keysAt(schema, path) {
  let s = inner(schema)
  for (const p of path) s = inner(typeof p === 'number' ? s?.element : (s?.shape?.[p] ?? s?.valueType))
  return s?.shape ? Object.keys(s.shape) : []
}

function expectedOf(issue) {
  switch (issue.code) {
    case 'invalid_type': return TYPE_WORDS[issue.expected] ?? issue.expected
    case 'too_small':
      if (issue.origin === 'array') return `a list with at least ${issue.minimum} item`
      if (issue.origin === 'number') return issue.minimum === 0 ? 'a non-negative number' : `a number of at least ${issue.minimum}`
      return 'non-empty text'
    case 'too_big': return `at most ${issue.maximum}`
    case 'invalid_value': return `one of ${issue.values.join(', ')}`
    default: return issue.message
  }
}

const valueAt = (data, path) => path.reduce((v, p) => (v == null ? undefined : v[p]), data)
const fieldName = (path) => path.map((p, i) => (typeof p === 'number' ? `[${p}]` : `${i ? '.' : ''}${p}`)).join('')

// labelOf splits an issue path into the entry it belongs to ("role DEVELOPER") and the field within it.
function check(schema, data, file, labelOf) {
  const r = schema.safeParse(data)
  if (r.success) return r.data
  fail(r.error.issues.map((issue) => {
    const [entry, rest] = labelOf(issue.path, data)
    const at = `${file}: ${entry ? `${entry}: ` : ''}`
    if (issue.code === 'unrecognized_keys') {
      return `${at}unknown field ${issue.keys.map((k) => `"${fieldName([...rest, k])}"`).join(', ')}; allowed: ${keysAt(schema, issue.path).join(', ')}`
    }
    const where = rest.length ? `field "${fieldName(rest)}"` : 'the whole file'
    return `${at}${where}: expected ${expectedOf(issue)}, got ${shown(valueAt(data, issue.path))}`
  }))
}

function roleLabel(path, data) {
  if (path[0] !== 'roles' || typeof path[1] !== 'number') return [null, path]
  const name = data?.roles?.[path[1]]?.name
  return [typeof name === 'string' && name ? `role ${name}` : `role #${path[1] + 1}`, path.slice(2)]
}

const keyLabel = (kind) => (path) => (path.length ? [`${kind} "${path[0]}"`, path.slice(1)] : [null, path])

export function loadProviders(path) {
  const file = basename(path)
  const providers = check(ProvidersFile, readYaml(path, 'provider', ' — the provider registry roles.yml selects from'), file, keyLabel('provider'))
  const bad = Object.keys(providers).filter((n) => !PROVIDER_NAME.test(n))
  if (bad.length) fail(bad.map((n) => `${file}: provider "${n}": name must be letters, digits, _ or - (a dot separates provider from model)`))
  for (const [name, p] of Object.entries(providers)) p.name = name
  return providers
}

export function loadPrices(path) {
  return check(PricesFile, readYaml(path, 'price') ?? {}, basename(path), keyLabel('price'))
}

// Paths live in .env; roles.yml only names the variable, and fleet.sh sources .env first.
function expandPath(value, key, file, env) {
  const filled = value.replace(/\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g, (_, name, fallback) => {
    const v = env[name] || fallback
    if (v === undefined) fail(`${file}: "${key}" needs $${name} — set it in .env (see .env.example)`)
    return v
  })
  const tilde = filled.startsWith('~/') ? join(homedir(), filled.slice(2)) : filled
  return resolve(tilde)
}

// Split once, not on every dot: model names contain them (gpt-5.4). No model = the provider's first.
function resolveProvider(spec, roleName, providers, file) {
  const dot = spec.indexOf('.')
  const name = dot === -1 ? spec : spec.slice(0, dot)
  const provider = Object.hasOwn(providers, name) ? providers[name] : undefined
  if (!provider) {
    fail(`${file}: role ${roleName} wants provider "${name}"; providers.yml has: ${Object.keys(providers).join(', ')}`)
  }
  const model = dot === -1 ? provider.models[0] : spec.slice(dot + 1)
  if (!provider.models.includes(model)) {
    fail(`${file}: role ${roleName} wants ${name}.${model}; allowed models: ${provider.models.join(', ')}`)
  }
  return { provider, model }
}

// Everything fleet.sh needs, validated and resolved: paths expanded, each role bound to one provider and model.
export function loadFleet(rolesPath, providersPath = join(dirname(rolesPath), 'providers.yml'), env = process.env) {
  const file = basename(rolesPath)
  const cfg = check(RolesFile, readYaml(rolesPath, 'role'), file, roleLabel)
  const repo = expandPath(cfg.repo, 'repo', file, env)
  const config_dir = expandPath(cfg.config_dir, 'config_dir', file, env)
  const providers = loadProviders(providersPath)
  const roles = cfg.roles.map((r) => ({
    name: r.name,
    prompt: r.prompt ?? '',
    tools: (r.tools ?? '').split(',').map((s) => s.trim()).filter(Boolean).join(','),
    ...(r.writes ? { writes: r.writes } : {}),
    ...resolveProvider(r.provider || cfg.provider || 'claude', r.name, providers, file),
  }))
  const hosted = cfg.local_only ? roles.filter((r) => r.provider.backend === 'hosted') : []
  if (hosted.length) fail(hosted.map((r) => `${file}: role ${r.name} is on hosted provider ${r.provider.name}, but the profile is local_only`))
  return { repo, config_dir, peer: cfg.peer ?? '', localOnly: cfg.local_only, roles }
}
