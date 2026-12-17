import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HOST_FACTS, gather, outsideWrites, parseFreePercent, parsePorcelain, parseVmGb, preflight, promptEstimate, readReported, rolePolicy, sessionCheck } from './guard.mjs'

const provider = (name, more = {}) => ({ name, bin: name, models: [`${name}-m`], backend: 'hosted', sandbox: false, prompt_tokens: 0, ...more })
const CODEX = provider('codex', { models: ['gpt-5.5', 'gpt-5.4'], sandbox: true, modes: ['read-only', 'auto'] })
const GOOSE = provider('goose', { models: ['qwen3:8b'], backend: 'ollama', prompt_tokens: 5000 })
const profile = (roles, localOnly = false) => ({ localOnly, roles: roles.map(([name, p, more = {}]) => ({ name, provider: p, model: p.models[0], ...more })) })
const FOUND = { commandFound: true }
const MEM_OK = { platform: 'darwin', freePercent: 55, vmGb: 0.5 }
const check = (prof, role, facts = FOUND, brief = 'x'.repeat(400)) => preflight({ profile: prof, role, command: ['agent'], brief, facts })

test('no profile: only the command is checked, and the missing policy is a stated warning', () => {
  const r = check(null, 'DEVELOPER')
  assert.equal(r.ok, true)
  assert.match(r.warn[0], /no policy profile/)
  assert.deepEqual(check(null, 'DEVELOPER', { commandFound: false }).block, ['the harness command agent for DEVELOPER is not installed'])
})

test('a local-only profile refuses a role on a hosted provider before any worker starts', () => {
  const r = check(profile([['REVIEWER', CODEX]], true), 'REVIEWER')
  assert.equal(r.ok, false)
  assert.match(r.block[0], /local-only, and REVIEWER is on hosted provider codex: a hosted fallback/)
})

test('a role on a harness without a sandbox shows the prompt-only gap; a sandboxed one does not', () => {
  const prof = profile([['DEVELOPER', provider('devin')], ['REVIEWER', CODEX]])
  assert.match(check(prof, 'DEVELOPER').warn.join('\n'), /devin has no sandbox: DEVELOPER's writes are limited by its prompt only; no writes: list is set/)
  assert.deepEqual(check(prof, 'REVIEWER').warn, [])
  assert.deepEqual(check(prof, 'TESTER').block, ['the profile has no role TESTER'])
})

test('only the dispatched role counts: another role on a missing CLI does not block', () => {
  const prof = profile([['DEVELOPER', CODEX], ['TESTER', provider('no-such-cli')]])
  assert.equal(check(prof, 'DEVELOPER').ok, true)
  assert.equal(check(prof, 'TESTER', { commandFound: false }).ok, false)
})

test('the write boundary: changes outside the allowed set already in the checkout block, inside ones do not', () => {
  const prof = profile([['REVIEWER', GOOSE, { writes: ['notes/'] }]])
  const facts = (changed) => ({ ...FOUND, changed, ollama: { loaded: [] }, memory: MEM_OK })
  assert.equal(check(prof, 'REVIEWER', facts(['notes/a.md'])).ok, true)
  assert.match(check(prof, 'REVIEWER', facts(['notes/a.md', 'src/x.js'])).block[0], /already has changes outside REVIEWER's write boundary \(src\/x\.js\)/)
  assert.match(check(prof, 'REVIEWER', facts(null)).warn.join('\n'), /not a git checkout/)
  assert.deepEqual(outsideWrites(['a', 'ab/c', 'a/b', 'notes'], ['a/', 'notes']), ['ab/c'])
  assert.deepEqual(outsideWrites(['x/y'], ['.']), [])
  assert.deepEqual(outsideWrites(['x/y'], []), ['x/y'])
})

test('Ollama: a loaded model whose context is smaller than the prompt blocks, with the real numbers', () => {
  const prof = profile([['DEVELOPER', GOOSE]])
  const loaded = (context) => ({ ...FOUND, ollama: { loaded: [{ name: 'qwen3:8b', context }] } })
  const r = check(prof, 'DEVELOPER', loaded(4096))
  assert.equal(promptEstimate(rolePolicy(prof, 'DEVELOPER'), 'x'.repeat(400)), 5100)
  assert.match(r.block[0], /context of 4096 tokens, and the prompt is about 5100 tokens \(estimate\)/)
  assert.equal(check(prof, 'DEVELOPER', loaded(32768)).ok, true)
  assert.match(check(prof, 'DEVELOPER', loaded(null)).warn.join('\n'), /does not report the context/)
})

test('a local model load is refused below the memory limit, or beside a large virtual machine', () => {
  const prof = profile([['DEVELOPER', GOOSE]])
  const before = (memory) => check(prof, 'DEVELOPER', { ...FOUND, ollama: { loaded: [] }, memory })
  const ok = before(MEM_OK)
  assert.equal(ok.ok, true)
  assert.match(ok.warn.join('\n'), /not loaded, so the context Ollama will give it is not known/)
  assert.match(before({ ...MEM_OK, freePercent: 39 }).block[0], /free memory is 39%, below 40%/)
  assert.equal(before({ ...MEM_OK, freePercent: 40 }).ok, true)
  assert.match(before({ ...MEM_OK, vmGb: 2.5 }).block[0], /holds 2.5 GB, more than 2 GB/)
  assert.match(before({ ...MEM_OK, freePercent: null }).block[0], /could not be read/)
  const linux = before({ platform: 'linux' })
  assert.equal(linux.ok, true)
  assert.match(linux.warn.join('\n'), /macOS only; not checked on linux/)
})

test('the session check: a model or mode outside policy blocks; an unreported one is a gap', () => {
  const prof = profile([['REVIEWER', CODEX]])
  const s = (models, modes) => sessionCheck({ profile: prof, role: 'REVIEWER', reported: { models: models && { currentModelId: models }, modes: modes && { currentModeId: modes } } })
  assert.equal(s('gpt-5.5[low]', 'read-only').ok, true)
  assert.deepEqual(s('gpt-6.2-astra', 'read-only').block, ['the session reports model gpt-6.2-astra; codex allows gpt-5.5, gpt-5.4'])
  assert.deepEqual(s('gpt-5.5', 'full-access').block, ['the session runs in mode full-access; codex allows read-only, auto'])
  assert.deepEqual(s(null, null).warn.length, 2)
  assert.equal(s(null, null).ok, true)
  const local = sessionCheck({ profile: profile([['DEVELOPER', GOOSE]], true), role: 'DEVELOPER', reported: { models: { currentModelId: 'gpt-5.5' } } })
  assert.match(local.block[0], /local-only, and the session reports model gpt-5.5, not a model of local provider goose \(qwen3:8b\): a hosted fallback is refused/)
  assert.deepEqual(sessionCheck({ profile: null, role: 'X', reported: null }), { ok: true, block: [], warn: [], reported: { agent: null, model: null, mode: null } })
})

test('reported facts come from models and modes, or from config options', () => {
  assert.deepEqual(readReported({ agentInfo: { name: 'codex-acp', version: '2.14.1' }, configOptions: [{ category: 'model', currentValue: 'm' }, { category: 'mode', currentValue: 'auto' }] }), { agent: 'codex-acp 2.14.1', model: 'm', mode: 'auto' })
})

test('host output parsers', () => {
  assert.equal(parseFreePercent('The system has 17179869184 (1048576 pages with a page size of 16384).\nSystem-wide memory free percentage: 50%\n'), 50)
  assert.equal(parseFreePercent(''), null)
  assert.equal(parseVmGb('PID   COMMAND          MEM\n812   com.apple.Virtua 2560M\n90    com.apple.Virtua 1G+\n1     launchd          20M\n'), 2.5)
  assert.equal(parseVmGb(''), 0)
  assert.deepEqual(parsePorcelain(' M a.txt\0?? new dir/b.txt\0R  to.txt\0from.txt\0'), ['a.txt', 'new dir/b.txt', 'to.txt', 'from.txt'])
})

test('gather asks only what the role needs: no Ollama or memory call for a hosted role', async () => {
  const calls = []
  const facts = { ...HOST_FACTS, commandFound: () => true, changedFiles: () => { calls.push('git'); return [] }, ollama: async () => { calls.push('ollama'); return { loaded: [] } }, memory: () => { calls.push('memory'); return MEM_OK } }
  await gather({ profile: profile([['REVIEWER', CODEX]]), role: 'REVIEWER', command: ['a'], cwd: '.' }, facts)
  assert.deepEqual(calls, [])
  await gather({ profile: profile([['DEVELOPER', GOOSE, { writes: ['.'] }]]), role: 'DEVELOPER', command: ['a'], cwd: '.' }, facts)
  assert.deepEqual(calls, ['git', 'ollama', 'memory'])
})

test('commandFound finds node on PATH and refuses a name that is not there', () => {
  assert.equal(HOST_FACTS.commandFound(process.execPath, '.'), true)
  assert.equal(HOST_FACTS.commandFound('afox-no-such-cli', '.'), false)
})
