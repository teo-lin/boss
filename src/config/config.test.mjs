// config.mjs against the shipped files and against malformed ones: node --test src/config/config.test.mjs

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ConfigError, loadFleet, loadPrices } from './config.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SHIPPED = join(HERE, '..', '..', 'config')
const root = mkdtempSync(join(tmpdir(), 'config-'))
after(() => rmSync(root, { recursive: true, force: true }))

const PROVIDERS = `bot:
  bin: bot
  models: [m, m2]
  prompt_style: system
  cmd: bot --model {model} {prompt}
  tools_flag: --tools {tools}
`
const ROLES = `repo: .
config_dir: /cfg
provider: bot
roles:
  - name: DEV
    prompt: |
      dev
`

let n = 0
function files({ roles = ROLES, providers = PROVIDERS } = {}) {
  const d = join(root, String(n++))
  mkdirSync(d)
  writeFileSync(join(d, 'roles.yml'), roles)
  writeFileSync(join(d, 'providers.yml'), providers)
  return join(d, 'roles.yml')
}

function fails(opts, pattern) {
  assert.throws(() => loadFleet(files(opts), undefined, {}), (e) => {
    assert.ok(e instanceof ConfigError, e.stack)
    assert.match(e.message, pattern)
    return true
  })
}

test('the shipped roles.yml and providers.yml load and resolve every role', () => {
  const f = loadFleet(join(SHIPPED, 'roles.yml'), undefined, { CLAUDE_CONFIG_DIR: '/c' })
  assert.equal(f.config_dir, '/c')
  assert.deepEqual(f.roles.map((r) => `${r.name}=${r.provider.name}.${r.model}`),
    ['ORCHESTRATOR=claude.sonnet', 'ARCHITECT=claude.fable', 'DEVELOPER=claude.opus', 'TESTER=devin.swe', 'REVIEWER=codex.gpt-5.6-terra'])
  assert.equal(f.roles[1].tools, 'mcp__serena,mcp__jira')
  assert.match(f.peer, /^You are one of several peer agent sessions/)
  assert.equal(f.roles[3].provider.prompt_style, 'user')
})

test('the shipped local profile loads, and its model with a colon survives', () => {
  const f = loadFleet(join(SHIPPED, 'roles.local.yml'), undefined, {})
  assert.deepEqual([...new Set(f.roles.map((r) => `${r.provider.name}.${r.model}`))], ['goose.qwen3:8b'])
})

test('the shipped prices.yml loads as numbers', () => {
  const p = loadPrices(join(SHIPPED, 'prices.yml'))
  assert.deepEqual(p['claude.opus'], { input: 5, cache_write: 6.25, cache_read: 0.5, output: 25 })
})

test('a comment after a block scalar does not join the text', () => {
  const f = loadFleet(files({ roles: ROLES.replace('roles:', 'peer: |\n  be brief\n# not part of peer\nroles:') }), undefined, {})
  assert.equal(f.peer, 'be brief\n')
})

test('Windows line endings load the same roles', () => {
  const f = loadFleet(files({ roles: ROLES.replaceAll('\n', '\r\n'), providers: PROVIDERS.replaceAll('\n', '\r\n') }), undefined, {})
  assert.deepEqual(f.roles.map((r) => [r.name, r.prompt.trim(), r.provider.cmd]), [['DEV', 'dev', 'bot --model {model} {prompt}']])
})

test('a role field of the wrong type names the role and the field', () => {
  fails({ roles: ROLES.replace('    prompt', '    provider: 5\n    prompt') },
    /^roles\.yml: role DEV: field "provider": expected text, got number 5$/m)
})

test('a role without a name is named by its position', () => {
  fails({ roles: `${ROLES}  - prompt: |\n      x\n` }, /^roles\.yml: role #2: field "name": expected text, got nothing \(the field is missing\)$/m)
})

test('a misspelt role field is an error, not silently ignored', () => {
  fails({ roles: ROLES.replace('prompt:', 'promt:') },
    /^roles\.yml: role DEV: unknown field "promt"; allowed: name, provider, tools, prompt, writes$/m)
})

test('tools given as a list says text was expected', () => {
  fails({ roles: ROLES.replace('    prompt', '    tools: [a, b]\n    prompt') }, /role DEV: field "tools": expected text, got a list/)
})

test('a missing or empty top-level field is named', () => {
  fails({ roles: ROLES.replace('config_dir: /cfg\n', '') }, /^roles\.yml: field "config_dir": expected text, got nothing/m)
  fails({ roles: ROLES.replace(/roles:[^]*/, 'roles: []\n') }, /^roles\.yml: field "roles": expected a list with at least 1 item, got an empty list$/m)
  fails({ roles: '' }, /^roles\.yml: the whole file: expected a mapping, got an empty value$/m)
})

test('every bad field is reported at once', () => {
  assert.throws(() => loadFleet(files({ roles: ROLES.replace('repo: .', 'repo: [.]').replace('prompt:', 'tools: 1\n    prompt:') }), undefined, {}),
    (e) => /field "repo"/.test(e.message) && /role DEV: field "tools"/.test(e.message))
})

test('a provider missing cmd, or with a cmd that drops the prompt, is named', () => {
  fails({ providers: PROVIDERS.replace(/ {2}cmd:.*\n/, '') }, /^providers\.yml: provider "bot": field "cmd": expected text, got nothing/m)
  fails({ providers: PROVIDERS.replace('{prompt}', '') },
    /^providers\.yml: provider "bot": field "cmd": expected a command that contains \{prompt\}, got "bot --model \{model\}"$/m)
})

test('a bad prompt_style, model entry or tools_flag is named', () => {
  fails({ providers: PROVIDERS.replace('prompt_style: system', 'prompt_style: assistant') },
    /provider "bot": field "prompt_style": expected one of system, user, got "assistant"/)
  fails({ providers: PROVIDERS.replace('[m, m2]', '[m, 3.5]') }, /provider "bot": field "models\[1\]": expected text, got number 3\.5/)
  fails({ providers: PROVIDERS.replace('[m, m2]', '[]') }, /provider "bot": field "models": expected a list with at least 1 item/)
  fails({ providers: PROVIDERS.replace('--tools {tools}', '--tools') }, /provider "bot": field "tools_flag": expected a flag that contains \{tools\}/)
})

test('a multi-line cmd is refused: it would split the record fleet.sh reads', () => {
  fails({ providers: PROVIDERS.replace('cmd: bot', 'cmd: |\n    bot') }, /provider "bot": field "cmd": expected text on one line/)
})

test('a provider name with a dot is refused', () => {
  fails({ providers: `${PROVIDERS}a.b:\n  bin: x\n  models: [m]\n  cmd: x {prompt}\n` }, /provider "a\.b": name must be/)
})

test('unknown provider and model keep their messages', () => {
  fails({ roles: ROLES.replace('provider: bot', 'provider: nobot') }, /^roles\.yml: role DEV wants provider "nobot"; providers\.yml has: bot$/m)
  fails({ roles: ROLES.replace('provider: bot', 'provider: bot.m3') }, /^roles\.yml: role DEV wants bot\.m3; allowed models: m, m2$/m)
})

test('a provider called like an Object method is still unknown', () => {
  fails({ roles: ROLES.replace('provider: bot', 'provider: constructor') }, /wants provider "constructor"/)
})

test('a YAML syntax error or a duplicate key is one message with file, line, column and entry', () => {
  const one = (opts, load, message) => assert.throws(load(opts), (e) => { assert.equal(e.message, message); return true })
  const roles = (opts) => () => loadFleet(files(opts), undefined, {})
  assert.throws(roles({ roles: ROLES.replace('repo: .', 'repo: [.') }), (e) => /^roles\.yml: line \d+, column \d+: [^\n]+$/.test(e.message))
  one({ roles: ROLES.replace('    prompt', '    name: AGAIN\n    prompt') }, roles, 'roles.yml: line 6, column 5: role DEV: Map keys must be unique')
  one({ providers: PROVIDERS.replace('  bin: bot', '  bin: bot\n  bin: other') }, roles, 'providers.yml: line 3, column 3: provider "bot": Map keys must be unique')
})

test('an unset variable in a path is named', () => {
  fails({ roles: ROLES.replace('/cfg', '${AFOX_TEST_UNSET}') }, /^roles\.yml: "config_dir" needs \$AFOX_TEST_UNSET/m)
})

test('a missing providers.yml says what it is for', () => {
  const r = files()
  rmSync(join(dirname(r), 'providers.yml'))
  assert.throws(() => loadFleet(r, undefined, {}), /missing .*providers\.yml — the provider registry/)
})

test('a malformed price is named instead of turning spend into NaN', () => {
  const p = join(root, 'prices.yml')
  writeFileSync(p, 'claude.opus:\n  input: 5\n  cache_write: 6.25\n  cache_read: 0.5\n  output: 25 USD\n')
  assert.throws(() => loadPrices(p), { message: 'prices.yml: price "claude.opus": field "output": expected a number, got "25 USD"' })
  writeFileSync(p, 'claude.opus:\n  input: 5\n')
  assert.throws(() => loadPrices(p), /price "claude\.opus": field "cache_write": expected a number, got nothing/)
  writeFileSync(p, 'claude.opus:\n  input: -5\n  cache_write: 6.25\n  cache_read: 0.5\n  output: 25\n')
  assert.throws(() => loadPrices(p), { message: 'prices.yml: price "claude.opus": field "input": expected a non-negative number, got number -5' })
})

test('roles.mjs prints the named error and no records, and exits 2 so fleet.sh adds nothing', () => {
  const r = spawnSync(process.execPath, [join(HERE, 'roles.mjs'), files({ roles: ROLES.replace('prompt:', 'promt:') })], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /role DEV: unknown field "promt"/)
})

test('roles.mjs gives every record its ten fields when a provider has no tools_flag', () => {
  const roles = files({ roles: ROLES.replace('    prompt', '    tools: a, b\n    prompt'), providers: PROVIDERS.replace(/ {2}tools_flag:.*\n/, '') })
  const r = spawnSync(process.execPath, [join(HERE, 'roles.mjs'), roles], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const role = r.stdout.split('\n').find((l) => l.startsWith('ROLE')).split('\x1f')
  assert.deepEqual(role, ['ROLE', 'DEV', 'ROLE: DEV. dev', 'a,b', 'bot --model m {prompt}', '', 'bot', 'bot.m', 'system', ''])
})

test('guard fields: defaults keep a profile without them working, and the shipped files set them', () => {
  const f = loadFleet(files(), undefined, {})
  assert.equal(f.localOnly, false)
  assert.deepEqual([f.roles[0].provider.backend, f.roles[0].provider.sandbox, f.roles[0].provider.prompt_tokens, f.roles[0].writes], ['hosted', false, 0, undefined])
  const local = loadFleet(join(SHIPPED, 'roles.local.yml'), undefined, {})
  assert.equal(local.localOnly, true)
  assert.equal(local.roles[0].provider.backend, 'ollama')
  const shipped = loadFleet(join(SHIPPED, 'roles.yml'), undefined, { CLAUDE_CONFIG_DIR: '/c' })
  assert.deepEqual(shipped.roles.find((r) => r.name === 'REVIEWER').provider.modes, ['read-only', 'auto'])
})

test('a local-only profile refuses a role on a hosted provider, naming each one', () => {
  const providers = `${PROVIDERS}local:
  bin: local
  models: [l]
  cmd: local {prompt}
  backend: ollama
`
  const roles = ROLES.replace('provider: bot', 'provider: local\nlocal_only: true') + '  - name: REV\n    provider: bot\n'
  fails({ roles, providers }, /^roles\.yml: role REV is on hosted provider bot, but the profile is local_only$/m)
  const f = loadFleet(files({ roles: roles.replace(/ {2}- name: REV\n {4}provider: bot\n/, ''), providers }), undefined, {})
  assert.equal(f.localOnly, true)
})

test('writes and a bad backend are read and named', () => {
  const f = loadFleet(files({ roles: ROLES.replace('    prompt: |', '    writes: [src/, ./notes.md, ., a//b/./c]\n    prompt: |') }), undefined, {})
  assert.deepEqual(f.roles[0].writes, ['src', 'notes.md', '.', 'a/b/c'])
  for (const bad of ['../up', '/etc', 'src/../../x', 'C:\\\\x']) {
    fails({ roles: ROLES.replace('    prompt: |', `    writes: ['${bad}']\n    prompt: |`) }, /field "writes\[0\]": expected a path inside the checkout \(relative, without \.\.\)/)
  }
  fails({ providers: `${PROVIDERS}  backend: cloud\n` }, /^providers\.yml: provider "bot": field "backend": expected one of hosted, ollama, got "cloud"$/m)
})
