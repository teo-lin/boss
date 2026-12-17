import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HOST_FACTS, diffSnapshots, fromFolder, gather, outsideWrites, parseFreePercent, parsePorcelain, parseVmGb, preflight, promptEstimate, readReported, rolePolicy, sessionCheck, strays, writeBase, writeCheck } from './guard.mjs'

const provider = (name, more = {}) => ({ name, bin: name, models: [`${name}-m`], backend: 'hosted', sandbox: false, prompt_tokens: 0, ...more })
const CODEX = provider('codex', { models: ['gpt-5.5', 'gpt-5.4'], sandbox: true, modes: ['read-only', 'auto'] })
const GOOSE = provider('goose', { models: ['qwen3:8b'], backend: 'ollama', prompt_tokens: 5000 })
const profile = (roles, localOnly = false) => ({ localOnly, roles: roles.map(([name, p, more = {}]) => ({ name, provider: p, model: p.models[0], ...more })) })
const FOUND = { commandFound: true, strays: [] }
const BASE = { prefix: '', dirs: [] }
const MEM_OK = { platform: 'darwin', freePercent: 55, vmGb: 0.5 }
const check = (prof, role, facts = FOUND, brief = 'x'.repeat(400)) => preflight({ profile: prof, role, command: ['agent'], brief, facts })

test('no profile: only the command and leftover files are checked, and the missing policy is a stated warning', () => {
  const r = check(null, 'DEVELOPER')
  assert.equal(r.ok, true)
  assert.match(r.warn[0], /no policy profile/)
  assert.deepEqual(check(null, 'DEVELOPER', { commandFound: false }).block, ['the harness command agent for DEVELOPER is not installed'])
  assert.match(check(null, 'DEVELOPER', { ...FOUND, strays: ['stray.txt'] }).block[0], /files that a worker left outside its write boundary are still there \(stray\.txt\)/)
})

test('a local-only profile refuses a role on a hosted provider before any worker starts', () => {
  const r = check(profile([['REVIEWER', CODEX]], true), 'REVIEWER')
  assert.equal(r.ok, false)
  assert.match(r.block[0], /local-only, and REVIEWER is on hosted provider codex: a hosted fallback/)
})

test('a role on a harness without a sandbox shows the prompt-only gap; sandbox: true without modes says it is not verified', () => {
  const prof = profile([['DEVELOPER', provider('devin')], ['REVIEWER', CODEX], ['TESTER', provider('box', { sandbox: true })]])
  assert.match(check(prof, 'DEVELOPER').warn.join('\n'), /devin has no sandbox: DEVELOPER's writes are limited by its prompt only; no writes: list is set/)
  assert.deepEqual(check(prof, 'REVIEWER').warn, [])
  assert.match(check(prof, 'TESTER').warn[0], /box is marked sandbox: true, but lists no modes/)
  assert.deepEqual(check(prof, 'ARCHITECT').block, ['the profile has no role ARCHITECT'])
})

test('only the dispatched role counts: another role on a missing CLI does not block', () => {
  const prof = profile([['DEVELOPER', CODEX], ['TESTER', provider('no-such-cli')]])
  assert.equal(check(prof, 'DEVELOPER').ok, true)
  assert.equal(check(prof, 'TESTER', { commandFound: false }).ok, false)
})

test('the write boundary: no base blocks; changes made before the dispatch do not', () => {
  const prof = profile([['REVIEWER', CODEX, { writes: ['notes'] }]])
  assert.equal(check(prof, 'REVIEWER', { ...FOUND, base: BASE }).ok, true)
  assert.match(check(prof, 'REVIEWER', FOUND).block[0], /git cannot list the files of REVIEWER's checkout/)
  assert.deepEqual(outsideWrites(['a', 'ab/c', 'a/b', 'notes', '../x', '..'], ['a', 'notes']), ['ab/c', '../x', '..'])
  assert.deepEqual(outsideWrites(['x/y', '../y'], ['.']), ['../y'])
  assert.deepEqual(outsideWrites(['x/y'], []), ['x/y'])
  assert.equal(fromFolder('sub/', 'sub/a.txt'), 'a.txt')
  assert.equal(fromFolder('sub/', 'other/b'), '../other/b')
  assert.equal(fromFolder('', 'ign/'), 'ign')
  assert.deepEqual(diffSnapshots({ a: '1:1', b: '2:2', c: '3:3' }, { a: '1:1', b: '2:9', d: '4:4' }), ['b', 'c', 'd'])
})

test('writeCheck: new or changed paths outside writes:, in the folder, the branch worktree and the reported revision', () => {
  const base = { prefix: 'sub/', branch: 'work', tip: 'aaa', dirs: [{ dir: '/c' }, { dir: '/w' }] }
  const facts = {
    changesSince: (b) => (b.dir === '/c' ? ['sub/notes/a', 'sub/x.log'] : ['sub/src/y.js', 'top.txt']),
    diffNames: (dir, from, to) => (from === 'aaa' && to === 'bbb' ? ['sub/src/z.js', 'sub/notes/b'] : null),
  }
  const v = writeCheck(base, ['notes'], 'bbb', '/c', facts)
  assert.deepEqual(v.files, ['x.log', 'work:src/y.js', 'work:../top.txt', 'work@bbb:src/z.js'])
  assert.deepEqual(v.dirty, [{ dir: '/c', path: 'sub/x.log' }, { dir: '/w', path: 'sub/src/y.js' }, { dir: '/w', path: 'top.txt' }])
  assert.match(writeCheck(base, ['notes'], 'ccc', '/c', facts).error, /could not compare/)
  assert.match(writeCheck(base, ['notes'], null, '/c', { changesSince: () => null }).error, /could not list the changes in \/c/)
  assert.deepEqual(strays([{ dir: '/c', path: 'x' }, { dir: '/c', path: 'y' }], { snapshot: () => ({ files: { y: '1:1' } }) }), ['y'])
  assert.deepEqual(strays([{ dir: '/c', path: 'x' }], { snapshot: () => null }), ['x'], 'a folder git cannot read keeps the files counted')
})

test('writeBase snapshots the worker folder and the branch worktree once each', () => {
  const seen = []
  const facts = { worktreeOf: () => '/w', snapshot: (d) => { seen.push(d); return { dir: d, prefix: '', files: {} } }, branchTip: () => 'tip' }
  assert.deepEqual(writeBase('/c', 'work', facts), { prefix: '', branch: 'work', tip: 'tip', dirs: [{ dir: '/c', prefix: '', files: {} }, { dir: '/w', prefix: '', files: {} }] })
  assert.equal(writeBase('/w', 'work', facts).dirs.length, 1)
  assert.equal(writeBase('/c', 'work', { ...facts, snapshot: () => null }), null)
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

test('a local model load is refused below the memory limit, beside a large virtual machine, or when memory cannot be read', () => {
  const prof = profile([['DEVELOPER', GOOSE]])
  const before = (memory) => check(prof, 'DEVELOPER', { ...FOUND, ollama: { loaded: [] }, memory })
  const ok = before(MEM_OK)
  assert.equal(ok.ok, true)
  assert.match(ok.warn.join('\n'), /not loaded, so the context Ollama will give it is not known/)
  assert.match(before({ ...MEM_OK, freePercent: 39 }).block[0], /free memory is 39%, below 40%/)
  assert.equal(before({ ...MEM_OK, freePercent: 40 }).ok, true)
  assert.match(before({ ...MEM_OK, vmGb: 2.5 }).block[0], /holds 2.5 GB, more than 2 GB/)
  assert.match(before({ ...MEM_OK, freePercent: null }).block[0], /could not be read/)
  assert.match(before({ ...MEM_OK, vmGb: null }).block[0], /virtual machines could not be read/)
  const linux = before({ platform: 'linux' })
  assert.equal(linux.ok, true)
  assert.match(linux.warn.join('\n'), /macOS only; not checked on linux/)
})

const codexSession = (model, mode, name = 'codex-acp', command = []) => sessionCheck({ profile: profile([['REVIEWER', CODEX]]), role: 'REVIEWER', command, reported: { agentInfo: name && { name }, models: model && { currentModelId: model }, modes: mode && { currentModeId: mode } } })

test('the session check: a model or mode outside policy blocks; an unreported mode blocks when modes are set', () => {
  assert.equal(codexSession('gpt-5.5[low]', 'read-only').ok, true)
  assert.deepEqual(codexSession('gpt-6.2-astra', 'read-only').block, ['the session reports model gpt-6.2-astra; codex allows gpt-5.5, gpt-5.4'])
  assert.deepEqual(codexSession('gpt-5.5', 'full-access').block, ['the session runs in mode full-access; codex allows read-only, auto'])
  assert.deepEqual(codexSession('gpt-5.5', null).block, ['the session reports no mode, and codex must run in read-only or auto'])
  const noModel = codexSession(null, 'auto')
  assert.equal(noModel.ok, true)
  assert.match(noModel.warn[0], /reports no model/)
  assert.deepEqual(sessionCheck({ profile: null, role: 'X', reported: null }), { ok: true, block: [], warn: [], reported: { agent: null, model: null, mode: null } })
})

test('a local-only profile refuses a hosted model, and a session that reports no model', () => {
  const local = (models) => sessionCheck({ profile: profile([['DEVELOPER', GOOSE]], true), role: 'DEVELOPER', reported: { agentInfo: { name: 'goose' }, models } })
  assert.match(local({ currentModelId: 'gpt-5.5' }).block[0], /local-only, and the session reports model gpt-5.5, not a model of local provider goose \(qwen3:8b\): a hosted fallback is refused/)
  assert.match(local(null).block[0], /local-only, and the session reports no model, so a hosted fallback cannot be ruled out/)
  assert.equal(local({ currentModelId: 'qwen3:8b' }).ok, true)
})

test('the running agent must be the role provider\'s: by its reported name, else by its command', () => {
  assert.match(codexSession('gpt-5.5', 'auto', 'claude-code').block[0], /the session's agent is claude-code, not codex's \(codex\)/)
  assert.equal(codexSession('gpt-5.5', 'auto', null, ['/usr/bin/env', 'npx codex-acp']).ok, true)
  assert.match(codexSession('gpt-5.5', 'auto', null, ['/usr/bin/env', 'npx codex-acp']).warn[0], /reports no name: only its command/)
  assert.match(codexSession('gpt-5.5', 'auto', null, ['goose', 'acp']).block[0], /the agent reports no name, and its command \(goose acp\) is not codex's/)
  const named = sessionCheck({ profile: profile([['REVIEWER', provider('fake', { agent: ['afox-fake-acp'] })]]), role: 'REVIEWER', reported: { agentInfo: { name: 'afox-fake-acp' }, models: { currentModelId: 'fake-m' } } })
  assert.equal(named.ok, true)
})

test('after the session opens, Ollama is read again: a loaded context smaller than the prompt blocks', () => {
  const s = (ollama) => sessionCheck({ profile: profile([['DEVELOPER', GOOSE]]), role: 'DEVELOPER', brief: 'x'.repeat(400), ollama, reported: { agentInfo: { name: 'goose' }, models: { currentModelId: 'qwen3:8b' } } })
  assert.match(s({ loaded: [{ name: 'qwen3:8b', context: 4096 }] }).block[0], /context of 4096 tokens, and the prompt is about 5100 tokens/)
  assert.equal(s({ loaded: [] }).ok, true)
  assert.match(s({ error: 'refused' }).warn[0], /did not answer after the session opened/)
})

test('reported facts come from models and modes, or from config options', () => {
  assert.deepEqual(readReported({ agentInfo: { name: 'codex-acp', version: '2.14.1' }, configOptions: [{ category: 'model', currentValue: 'm' }, { category: 'mode', currentValue: 'auto' }] }), { agent: 'codex-acp 2.14.1', model: 'm', mode: 'auto' })
})

test('host output parsers', () => {
  assert.equal(parseFreePercent('The system has 17179869184 (1048576 pages with a page size of 16384).\nSystem-wide memory free percentage: 50%\n'), 50)
  assert.equal(parseFreePercent(''), null)
  assert.equal(parseVmGb('PID   COMMAND          MEM\n812   com.apple.Virtua 2560M\n90    com.apple.Virtua 1G+\n1     launchd          20M\n'), 2.5)
  assert.equal(parseVmGb('PID   COMMAND          MEM\n1     launchd          20M\n'), 0)
  assert.equal(parseVmGb(''), null, 'no process row read is unreadable, not zero')
  assert.deepEqual(parsePorcelain(' M a.txt\0?? new dir/b.txt\0R  to.txt\0from.txt\0!! ign/\0'), ['a.txt', 'new dir/b.txt', 'to.txt', 'from.txt', 'ign/'])
})

test('gather asks only what the role needs: no Ollama or memory call for a hosted role', async () => {
  const calls = []
  const facts = { ...HOST_FACTS, commandFound: () => true, worktreeOf: () => null, branchTip: () => null, snapshot: (d) => { calls.push('git'); return { dir: d, prefix: '', files: {} } }, ollama: async () => { calls.push('ollama'); return { loaded: [] } }, memory: () => { calls.push('memory'); return MEM_OK } }
  await gather({ profile: profile([['REVIEWER', CODEX]]), role: 'REVIEWER', command: ['a'], cwd: '.' }, facts)
  assert.deepEqual(calls, [])
  await gather({ profile: profile([['DEVELOPER', GOOSE, { writes: ['.'] }]]), role: 'DEVELOPER', command: ['a'], cwd: '.', branch: 'work' }, facts)
  assert.deepEqual(calls, ['git', 'ollama', 'memory'])
})

test('commandFound finds node on PATH and refuses a name that is not there', () => {
  assert.equal(HOST_FACTS.commandFound(process.execPath, '.'), true)
  assert.equal(HOST_FACTS.commandFound('afox-no-such-cli', '.'), false)
})
