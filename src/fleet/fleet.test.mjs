// fleet.sh on a private tmux server, home and state dir, with dummy providers that spend nothing: node --test src/fleet/fleet.test.mjs

import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const FLEET = join(ROOT, 'bin', 'fleet.sh')
const hasTmux = spawnSync('tmux', ['-V']).status === 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dir = mkdtempSync(join(tmpdir(), 'fleet-'))
for (const d of ['bin', 'home', 'sock', 'tmp', 'out']) mkdirSync(join(dir, d))

writeFileSync(join(dir, 'providers.yml'), `sysbot:
  bin: sysbot
  models: [m]
  prompt_style: system
  cmd: sysbot {role} {prompt}

userbot:
  bin: userbot
  models: [m]
  prompt_style: user
  cmd: userbot {prompt}
`)
const roles = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE']
writeFileSync(join(dir, 'roles.yml'), `repo: .
config_dir: /nonexistent
provider: sysbot
roles:
${roles.map((r, i) => `  - name: ${r}\n${i >= 3 ? '    provider: userbot\n' : ''}    prompt: |\n      ${r.toLowerCase()}\n`).join('')}`)
// Records its arguments, then idles until the server is killed.
for (const bot of ['sysbot', 'userbot', 'opencode']) {
  writeFileSync(join(dir, 'bin', bot), `#!/bin/sh\nprintf '%s\\n' "$#" "$@" > "${dir}/out/${bot}-$$.args"\nexec sleep 600\n`)
  chmodSync(join(dir, 'bin', bot), 0o755)
}

const env = { ...process.env, HOME: join(dir, 'home'), TMUX_TMPDIR: join(dir, 'sock'), TMPDIR: join(dir, 'tmp'),
  PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FLEET_ROLES: join(dir, 'roles.yml') }
delete env.TMUX
delete env.XDG_RUNTIME_DIR

const tmux = (...args) => spawnSync('tmux', args, { env, encoding: 'utf8' })
const fleet = (...args) => spawnSync(FLEET, args, { env, encoding: 'utf8', cwd: dir })
const windows = () => tmux('list-windows', '-t', 't', '-F', '#{window_id} #{window_name} #{@afox_fleet}')
  .stdout.trim().split('\n').map((l) => { const [id, name, owned] = l.split(' '); return { id, name, owned } })
const owned = () => windows().filter((w) => w.owned === '1')
const roleOrder = (win) => tmux('list-panes', '-t', win, '-F', '#{@role}').stdout.trim().split('\n')
const stateDir = join(dir, 'tmp', `afox-${process.getuid()}`)
const STAND_DOWN = 'This message is your standing role, not a task. Do not start work: reply with one line naming your role, then wait for instructions.'

// A tmux that pauses before each split, so a signal can land while the window is half-built.
const realTmux = spawnSync('sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).stdout.trim()
mkdirSync(join(dir, 'slowbin'))
writeFileSync(join(dir, 'slowbin', 'tmux'), `#!/bin/sh\n[ "$1" = split-window ] && sleep 0.5\nexec '${realTmux}' "$@"\n`)
chmodSync(join(dir, 'slowbin', 'tmux'), 0o755)
const slowEnv = { ...env, PATH: `${join(dir, 'slowbin')}:${env.PATH}` }

let client = null
function stopAll() {
  try {
    for (const f of readdirSync(stateDir).filter((f) => f.endsWith('.pid'))) {
      try { process.kill(Number(readFileSync(join(stateDir, f), 'utf8')), 'SIGTERM') } catch {}
    }
  } catch {}
  client?.kill()
  tmux('kill-server')
}
after(() => { stopAll(); rmSync(dir, { recursive: true, force: true }) })

// The control-mode client keeps the session alive: fleet.sh sets destroy-unattached.
beforeEach(async () => {
  if (!hasTmux) return
  stopAll()
  for (const f of readdirSync(join(dir, 'out'))) rmSync(join(dir, 'out', f))
  assert.equal(tmux('-f', '/dev/null', 'new-session', '-d', '-s', 't', '-x', '80', '-y', '24', '-n', 'fleet-notes', 'sleep 600').status, 0)
  tmux('set-option', '-g', 'window-size', 'manual')
  tmux('set-option', '-t', 't', 'default-size', '80x24')
  client = spawn('tmux', ['-C', 'attach', '-t', 't'], { env, stdio: ['pipe', 'ignore', 'ignore'] })
  await sleep(300)
})

const sessionId = () => tmux('display-message', '-p', '-t', 't', '#{session_id}').stdout.trim()
const until = async (cond, what) => {
  for (let t = 0; t < 60; t++) { if (cond()) return; await sleep(100) }
  assert.fail(`timed out waiting for ${what}`)
}

test('a launch of five roles at 80x24 builds a labelled fleet and keeps fleet-notes', { skip: !hasTmux }, () => {
  const notes = windows().find((w) => w.name === 'fleet-notes').id
  const r = fleet(sessionId(), dir)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(windows().some((w) => w.id === notes), 'fleet-notes was killed')
  const [win] = owned()
  assert.equal(owned().length, 1)
  assert.equal(win.name, 'fleet')
  assert.deepEqual(roleOrder(win.id), roles)
})

test('an unknown session is refused and nothing is built', { skip: !hasTmux }, () => {
  const before = JSON.stringify(windows())
  const r = fleet('nosuch', dir)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no tmux session 'nosuch'/)
  assert.equal(JSON.stringify(windows()), before)
  assert.ok(!readdirSync(stateDir).some((f) => f.startsWith('fleet-.')), 'state keyed by an empty session')
})

test('the old root fleet.sh still runs, and re-points a ~/.tmux.conf link made before tmux.conf moved to config/', () => {
  const home = join(dir, 'oldhome')
  mkdirSync(home, { recursive: true })
  const link = join(home, '.tmux.conf')
  symlinkSync(join(ROOT, 'tmux.conf'), link)
  const dry = (entry) => spawnSync(entry, [], { env: { ...env, HOME: home, FLEET_DRY_RUN: '1', FLEET_HOLD: 'all' }, encoding: 'utf8', cwd: dir })
  const mask = (s) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<SID>')
  const old = dry(join(ROOT, 'fleet.sh'))
  assert.equal(old.status, 0, old.stderr)
  assert.match(old.stdout, /src\/fleet\/hold\.sh/)
  assert.equal(mask(old.stdout), mask(dry(FLEET).stdout))
  assert.equal(readlinkSync(link), join(ROOT, 'tmux.conf'), 'a dry run changed the link')
  spawnSync(FLEET, ['nosuch', dir], { env: { ...env, HOME: home }, encoding: 'utf8', cwd: dir })
  assert.equal(readlinkSync(link), join(ROOT, 'config', 'tmux.conf'))
})

// 'nosuch' stops the launch at the session check, which runs after the ~/.tmux.conf step.
const linkHome = (name, target) => {
  const home = join(dir, name)
  mkdirSync(home, { recursive: true })
  if (target) symlinkSync(target, join(home, '.tmux.conf'))
  return home
}
const launch = (home, extra = {}) => spawnSync(FLEET, ['nosuch', dir], { env: { ...env, HOME: home, ...extra }, encoding: 'utf8', cwd: dir })
const OWN_CONF = join(ROOT, 'config', 'tmux.conf')

test('~/.tmux.conf linked to another file is left alone, with a hint, on a launch and a dry run', () => {
  const other = join(dir, 'dotfiles.tmux.conf')
  writeFileSync(other, 'set -g mouse off\n')
  const home = linkHome('elsewhere', other)
  for (const extra of [{}, { FLEET_DRY_RUN: '1' }]) {
    const r = launch(home, extra)
    assert.equal(readlinkSync(join(home, '.tmux.conf')), other)
    assert.match(r.stderr, /links to .*dotfiles\.tmux\.conf, not afox's; .*ln -sfn .*config\/tmux\.conf/)
  }
  assert.equal(readFileSync(other, 'utf8'), 'set -g mouse off\n')
})

test('an absent, dangling, old-root or own ~/.tmux.conf link is (re)pointed at config/tmux.conf', () => {
  const cases = { absent: null, dangling: join(dir, 'gone', 'tmux.conf'), oldroot: join(ROOT, 'tmux.conf'), own: OWN_CONF }
  for (const [name, target] of Object.entries(cases)) {
    const home = linkHome(`re-${name}`, target)
    const r = launch(home)
    assert.equal(readlinkSync(join(home, '.tmux.conf')), OWN_CONF, name)
    assert.doesNotMatch(r.stderr, /not afox's/, name)
  }
})

test('a relative ~/.tmux.conf link to config/tmux.conf counts as afox\'s: no note, no change', () => {
  const home = linkHome('relative', null)
  const rel = relative(realpathSync(home), OWN_CONF)
  symlinkSync(rel, join(home, '.tmux.conf'))
  const r = launch(home)
  assert.equal(readlinkSync(join(home, '.tmux.conf')), rel)
  assert.doesNotMatch(r.stderr, /not afox's/)
})

test('a prompt that runs bin/board.mjs gets afox\'s absolute path, held or not', () => {
  const b = join(dir, 'board')
  mkdirSync(b, { recursive: true })
  cpSync(join(dir, 'providers.yml'), join(b, 'providers.yml'))
  writeFileSync(join(b, 'roles.yml'), `repo: ${dir}\nconfig_dir: /nonexistent\nprovider: sysbot\nroles:\n  - name: BOSS\n    prompt: |\n      Run \`node bin/board.mjs\` now.\n`)
  for (const hold of ['off', 'all']) {
    const r = spawnSync(FLEET, [], { env: { ...env, FLEET_DRY_RUN: '1', FLEET_HOLD: hold, FLEET_ROLES: join(b, 'roles.yml') }, encoding: 'utf8', cwd: dir })
    assert.equal(r.status, 0, r.stderr)
    assert.ok(r.stdout.includes(`\`node ${join(ROOT, 'bin', 'board.mjs')}\` now.`), r.stdout)
  }
})

test('a dry run changes no ~/.tmux.conf link', () => {
  const cases = { absent: null, dangling: join(dir, 'gone', 'tmux.conf'), oldroot: join(ROOT, 'tmux.conf') }
  for (const [name, target] of Object.entries(cases)) {
    const home = linkHome(`dry-${name}`, target)
    const r = launch(home, { FLEET_DRY_RUN: '1', FLEET_HOLD: 'all' })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stderr, /dry run: would link/, name)
    if (target) assert.equal(readlinkSync(join(home, '.tmux.conf')), target, name)
    else assert.ok(!existsSync(join(home, '.tmux.conf')), name)
  }
})

test('a launch, --cost and --release by session name all find the same fleet', { skip: !hasTmux }, () => {
  assert.equal(fleet('t', dir).status, 0)
  const cost = fleet('--cost', 't')
  assert.equal(cost.status, 0, cost.stderr)
  assert.match(cost.stdout, /FIVE/)
  assert.match(fleet('--release', 't').stdout, /released %\d+\nreleased %\d+/)
  assert.match(fleet('--cost', 'nosuch').stderr, /no tmux session 'nosuch'/)
})

test('a failed launch keeps fleet-notes and the previous fleet, and leaves no partial window', { skip: !hasTmux }, () => {
  const notes = windows().find((w) => w.name === 'fleet-notes').id
  assert.equal(fleet(sessionId(), dir).status, 0)
  const [previous] = owned()
  tmux('set-option', '-t', 't', 'default-size', '4x2')
  const r = fleet(sessionId(), dir)
  assert.notEqual(r.status, 0, 'a 4x2 window cannot hold five panes')
  assert.ok(windows().some((w) => w.id === notes), 'fleet-notes was killed')
  assert.deepEqual(owned().map((w) => w.id), [previous.id])
  assert.equal(windows().length, 2, JSON.stringify(windows()))
  assert.deepEqual(roleOrder(previous.id), roles)
})

test('an interrupted launch (INT, TERM) removes its half-built window and keeps the previous fleet', { skip: !hasTmux }, async () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const [previous] = owned()
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const p = spawn(FLEET, [sessionId(), dir], { env: slowEnv, cwd: dir, stdio: 'ignore' })
    const exited = once(p, 'exit')
    await until(() => owned().length === 2, 'the new window')
    p.kill(signal)
    const [status] = await exited
    assert.equal(status, code, signal)
    assert.deepEqual(owned().map((w) => w.id), [previous.id], signal)
    assert.equal(windows().length, 2, `${signal}: ${JSON.stringify(windows())}`)
  }
})

test('a relaunch replaces only the window afox owns', { skip: !hasTmux }, () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const [first] = owned()
  tmux('new-window', '-d', '-t', 't', '-n', 'fleet', 'sleep 600')
  assert.equal(fleet(sessionId(), dir).status, 0)
  assert.equal(owned().length, 1)
  assert.notEqual(owned()[0].id, first.id)
  assert.equal(windows().filter((w) => w.name === 'fleet' && w.owned !== '1').length, 1, "the user's own 'fleet' window was killed")
})

test('a fleet built before the ownership marker is released and replaced, whichever pane is active', { skip: !hasTmux }, () => {
  const [win, pane] = tmux('new-window', '-dP', '-F', '#{window_id} #{pane_id}', '-t', 't', '-n', 'fleet', 'sleep 600').stdout.trim().split(' ')
  tmux('set-option', '-p', '-t', pane, '@role', 'OLD')
  tmux('set-option', '-p', '-t', pane, '@held', '1')
  const shell = tmux('split-window', '-dP', '-F', '#{pane_id}', '-t', pane, 'sleep 600').stdout.trim()
  tmux('select-pane', '-t', shell)
  assert.match(fleet('--release', sessionId()).stdout, new RegExp(`released ${pane}\\b`))
  assert.equal(fleet(sessionId(), dir).status, 0)
  assert.ok(!windows().some((w) => w.id === win), 'the pre-marker fleet survived')
  assert.equal(owned().length, 1)
})

test('a relaunch from inside the old fleet keeps the new fleet', { skip: !hasTmux }, async () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const [old] = owned()
  const pane = tmux('list-panes', '-t', old.id, '-F', '#{pane_id}').stdout.trim().split('\n')[0]
  tmux('respawn-pane', '-k', '-t', pane, `'${FLEET}' '${sessionId()}' '${dir}'`)
  await until(() => !windows().some((w) => w.id === old.id), 'the old fleet to go')
  await sleep(500)
  assert.equal(owned().length, 1, JSON.stringify(windows()))
  assert.notEqual(owned()[0].id, old.id)
  assert.deepEqual(roleOrder(owned()[0].id), roles)
})

test('a launch while the session lock is held is refused and changes nothing, by session name or id', { skip: !hasTmux }, async () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const before = JSON.stringify(windows())
  const lock = join(stateDir, `fleet-${sessionId().replace(/[^A-Za-z0-9]/g, '_')}.lock`)
  const holder = spawn('zsh', ['-c', 'zmodload zsh/system zsh/zselect; zsystem flock -f fd "$1" || exit 1; print locked; zselect -t 3000', 'zsh', lock],
    { stdio: ['ignore', 'pipe', 'inherit'] })
  await once(holder.stdout, 'data')
  const byName = fleet('t', dir)
  const byId = fleet(sessionId(), dir)
  holder.kill()
  for (const r of [byName, byId]) {
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /another fleet launch is still building/)
  }
  assert.equal(JSON.stringify(windows()), before)
})

test("a held pane's first assignment reaches the provider without the stand-down; a blank line keeps it", { skip: !hasTmux }, async () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const pane = Object.fromEntries(tmux('list-panes', '-t', owned()[0].id, '-F', '#{@role} #{pane_id}')
    .stdout.trim().split('\n').map((l) => l.split(' ')))
  const nonce = `NONCE-${process.pid}-${Date.now()}`
  const assignment = `implement ${nonce} $(touch ${dir}/out/injected)`
  tmux('send-keys', '-t', pane.FOUR, '-l', assignment)
  tmux('send-keys', '-t', pane.FOUR, 'Enter')
  tmux('send-keys', '-t', pane.FIVE, '-l', '   ')
  tmux('send-keys', '-t', pane.FIVE, 'Enter')
  let got = []
  for (let t = 0; t < 30 && got.length < 2; t++) {
    await sleep(100)
    got = readdirSync(join(dir, 'out')).filter((f) => f.startsWith('userbot-'))
      .map((f) => readFileSync(join(dir, 'out', f), 'utf8').split('\n'))
  }
  const four = got.find((a) => a[1].startsWith('ROLE: FOUR.'))
  const five = got.find((a) => a[1].startsWith('ROLE: FIVE.'))
  assert.ok(four && five, JSON.stringify(got))
  assert.equal(four[0], '1', 'brief and assignment must arrive as one argument')
  assert.ok(!four[1].includes('Do not start work'), four[1])
  assert.deepEqual(four.slice(2, 4), ['', assignment])
  assert.equal(five[0], '1')
  assert.ok(five[1].endsWith(` ${STAND_DOWN}`), five[1])
  assert.equal(five[2], '')
  assert.ok(!readdirSync(join(dir, 'out')).includes('injected'), 'the assignment ran as a command')
})

test('held copilot panes, built from the shipped providers.yml, stay held and start opencode with the resolved model', { skip: !hasTmux }, async () => {
  const cop = join(dir, 'copilot')
  mkdirSync(cop, { recursive: true })
  writeFileSync(join(cop, 'providers.yml'), readFileSync(join(ROOT, 'config', 'providers.yml')))
  writeFileSync(join(cop, 'roles.yml'), `repo: .
config_dir: /nonexistent
provider: copilot.sol
roles:
  - name: SOL
    prompt: |
      sol
  - name: OPUS
    provider: copilot.github-copilot/claude-opus-4.6
    prompt: |
      opus
`)
  const r = spawnSync(FLEET, [sessionId(), dir], { env: { ...env, FLEET_ROLES: join(cop, 'roles.yml') }, encoding: 'utf8', cwd: dir })
  assert.equal(r.status, 0, r.stderr)
  const panes = () => tmux('list-panes', '-t', owned()[0].id, '-F', '#{@role} #{pane_id} #{@held}').stdout.trim().split('\n').map((l) => l.split(' '))
  assert.deepEqual(panes().map(([role, , held]) => [role, held]), [['SOL', '1'], ['OPUS', '1']])
  for (const [, id] of panes()) tmux('send-keys', '-t', id, 'Enter')
  let got = []
  for (let t = 0; t < 30 && got.length < 2; t++) {
    await sleep(100)
    got = readdirSync(join(dir, 'out')).filter((f) => f.startsWith('opencode-'))
      .map((f) => readFileSync(join(dir, 'out', f), 'utf8').split('\n'))
  }
  const sol = got.find((a) => a[4]?.startsWith('ROLE: SOL.'))
  const opus = got.find((a) => a[4]?.startsWith('ROLE: OPUS.'))
  assert.ok(sol && opus, `opencode did not start in both panes: ${JSON.stringify(got)}`)
  assert.deepEqual(sol.slice(0, 4), ['4', '-m', 'github-copilot/gpt-5.6-sol', '--prompt'])
  assert.deepEqual(opus.slice(0, 4), ['4', '-m', 'github-copilot/claude-opus-4.6', '--prompt'])
})

test('a partial session name is refused by launch, --cost and --release; a full name and an id still work', { skip: !hasTmux }, () => {
  tmux('new-session', '-d', '-s', 'other', 'sleep 600')
  tmux('new-session', '-d', '-s', '36', 'sleep 600')
  for (const args of [['oth', dir], ['3', dir], ['--cost', 'oth'], ['--release', 'oth'], ['--release', '3']]) {
    const r = fleet(...args)
    assert.equal(r.status, 1, `${args}: ${r.stdout}`)
    assert.match(r.stderr, new RegExp(`no tmux session '${args.at(args[0].startsWith('--') ? 1 : 0)}'`), String(args))
  }
  assert.equal(tmux('list-windows', '-a', '-F', '#{@afox_fleet}').stdout.trim().split('\n').filter((o) => o === '1').length, 0)
  const id = tmux('display-message', '-p', '-t', '=other:', '#{session_id}').stdout.trim()
  for (const name of ['other', id]) assert.match(fleet('--release', name).stdout, new RegExp(`no held panes in the fleet of session \\${id}`))
})

test('an INT that only reaches roles.mjs exits 130 without blaming roles.mjs', { skip: !hasTmux }, async () => {
  // A background job's zsh ignores INT, but node resets it to default, so only roles.mjs dies.
  const slow = join(dir, 'slownode')
  mkdirSync(slow, { recursive: true })
  // Written from inside node, after node has reset INT to default: a marker written before exec would still leave a gap.
  const started = join(dir, 'out', 'roles-started')
  writeFileSync(join(slow, 'delay.cjs'), `require('fs').writeFileSync(${JSON.stringify(started)}, '')\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000)\n`)
  writeFileSync(join(slow, 'node'), `#!/bin/sh\ncase "$1" in *roles.mjs) exec '${process.execPath}' --require '${join(slow, 'delay.cjs')}' "$@" ;; esac\nexec '${process.execPath}' "$@"\n`)
  chmodSync(join(slow, 'node'), 0o755)
  const out = join(dir, 'out', 'int')
  const sh = spawn('sh', ['-c', '( "$0" t "$1"; echo "exit $?" ) > "$2" 2>&1 &', FLEET, dir, out],
    { env: { ...env, PATH: `${slow}:${env.PATH}` }, cwd: dir, detached: true, stdio: 'ignore' })
  await until(() => existsSync(started), 'roles.mjs to start')
  process.kill(-sh.pid, 'SIGINT')
  await until(() => /exit \d+/.test(readFileSync(out, 'utf8')), 'fleet.sh to exit')
  const text = readFileSync(out, 'utf8')
  assert.match(text, /exit 130/)
  assert.doesNotMatch(text, /produced no roles/)
  assert.equal(owned().length, 0)
})

test('a roles.mjs that fails after printing roles builds nothing', { skip: !hasTmux }, () => {
  const failing = join(dir, 'failnode')
  mkdirSync(failing, { recursive: true })
  writeFileSync(join(failing, 'node'), `#!/bin/sh\ncase "$1" in *roles.mjs) '${process.execPath}' "$@"; exit 3 ;; esac\nexec '${process.execPath}' "$@"\n`)
  chmodSync(join(failing, 'node'), 0o755)
  const r = spawnSync(FLEET, [sessionId(), dir], { env: { ...env, PATH: `${failing}:${env.PATH}` }, encoding: 'utf8', cwd: dir })
  assert.equal(r.status, 3, r.stdout + r.stderr)
  assert.match(r.stderr, /roles\.mjs produced no roles/)
  assert.equal(owned().length, 0)
})

test('a malformed roles file prints only its named error and builds nothing', { skip: !hasTmux }, () => {
  const bad = join(dir, 'badroles')
  mkdirSync(bad, { recursive: true })
  writeFileSync(join(bad, 'providers.yml'), readFileSync(join(dir, 'providers.yml')))
  writeFileSync(join(bad, 'roles.yml'), readFileSync(join(dir, 'roles.yml'), 'utf8').replace('prompt:', 'promt:'))
  const r = spawnSync(FLEET, [sessionId(), dir], { env: { ...env, FLEET_ROLES: join(bad, 'roles.yml') }, encoding: 'utf8', cwd: dir })
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.equal(r.stderr, 'roles.yml: role ONE: unknown field "promt"; allowed: name, provider, tools, prompt, writes\n')
  assert.equal(owned().length, 0)
})

test('pane commands run under sh, not a default-shell that cannot parse POSIX (fish)', { skip: !hasTmux }, async () => {
  const fishy = join(dir, 'fishy')
  mkdirSync(fishy, { recursive: true })
  writeFileSync(join(fishy, 'shell'), `#!/bin/sh\ncase "$2" in *'case '*|*'if ['*) echo "cannot parse: $2" > '${dir}/out/fishy'; exit 127 ;; esac\nexec /bin/sh "$@"\n`)
  writeFileSync(join(dir, 'bin', 'goose'), `#!/bin/sh\nprintf '%s\\n' "$GOOSE_MODEL" > "${dir}/out/goose-$$.args"\nexec sleep 600\n`)
  writeFileSync(join(fishy, 'providers.yml'), readFileSync(join(ROOT, 'config', 'providers.yml')))
  writeFileSync(join(fishy, 'roles.yml'), `repo: .
config_dir: /nonexistent
provider: copilot.sol
roles:
  - name: SOL
    prompt: |
      sol
  - name: QWEN
    provider: goose.qwen
    prompt: |
      qwen
`)
  chmodSync(join(fishy, 'shell'), 0o755)
  chmodSync(join(dir, 'bin', 'goose'), 0o755)
  tmux('set-option', '-g', 'default-shell', join(fishy, 'shell'))
  const r = spawnSync(FLEET, [sessionId(), dir], { env: { ...env, FLEET_ROLES: join(fishy, 'roles.yml'), FLEET_HOLD: 'off' }, encoding: 'utf8', cwd: dir })
  assert.equal(r.status, 0, r.stderr)
  const read = (prefix) => readdirSync(join(dir, 'out')).filter((f) => f.startsWith(prefix)).map((f) => readFileSync(join(dir, 'out', f), 'utf8'))
  for (let t = 0; t < 30 && !(read('opencode-').length && read('goose-').length); t++) await sleep(100)
  assert.deepEqual(read('fishy'), [])
  assert.match(read('opencode-')[0], /^4\n-m\ngithub-copilot\/gpt-5\.6-sol\n--prompt\nROLE: SOL\./)
  assert.equal(read('goose-')[0], 'qwen3:8b\n')
})

test("a brief with UTF-8, a control byte, a quote and a trailing ';' reaches the provider exactly, under dash and a C locale", { skip: !hasTmux || !existsSync('/bin/dash') }, async () => {
  const q = join(dir, 'quoting')
  mkdirSync(join(q, 'bin'), { recursive: true })
  symlinkSync('/bin/dash', join(q, 'bin', 'sh'))
  const text = "it's a — b\x01c;"
  writeFileSync(join(q, 'providers.yml'), readFileSync(join(dir, 'providers.yml')))
  writeFileSync(join(q, 'roles.yml'), `repo: .\nconfig_dir: /nonexistent\nprovider: sysbot\nroles:\n  - name: S\n    prompt: |\n      ${text}\n  - name: U\n    provider: userbot\n    prompt: |\n      ${text}\n`)
  tmux('set-environment', '-g', 'PATH', `${join(q, 'bin')}:${env.PATH}`)
  const got = (bot) => readdirSync(join(dir, 'out')).filter((f) => f.startsWith(`${bot}-`)).map((f) => readFileSync(join(dir, 'out', f), 'utf8').split('\n'))
  for (const hold of ['user', 'off']) {
    for (const f of readdirSync(join(dir, 'out'))) rmSync(join(dir, 'out', f))
    const r = spawnSync(FLEET, [sessionId(), dir], { env: { ...env, LC_ALL: 'C', FLEET_HOLD: hold, FLEET_ROLES: join(q, 'roles.yml') }, encoding: 'utf8', cwd: dir })
    assert.equal(r.status, 0, r.stderr)
    if (hold === 'user') tmux('send-keys', '-t', tmux('list-panes', '-t', owned()[0].id, '-F', '#{@role} #{pane_id}').stdout.match(/^U (\S+)/m)[1], 'Enter')
    for (let t = 0; t < 30 && !(got('sysbot').length && got('userbot').length); t++) await sleep(100)
    assert.deepEqual(got('sysbot')[0]?.slice(0, 3), ['2', 'S', `ROLE: S. ${text}`], hold)
    assert.deepEqual(got('userbot')[0]?.slice(0, 2), ['1', `ROLE: U. ${text} ${STAND_DOWN}`], hold)
  }
})

// An npm that records `npm ci` and installs nothing, so no setup test reaches the network or rewrites this repo's node_modules.
function fakeNpm() {
  const d = join(dir, 'fakenpm')
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'npm'), `#!/bin/sh\n[ "$1" = --version ] && { echo 10.0.0; exit 0; }\nprintf '%s\\n' "$*" >> '${join(d, 'calls')}'\n`)
  chmodSync(join(d, 'npm'), 0o755)
  return d
}

test('setup reinstalls a node_modules whose hashes, versions or files do not match the lockfile', { skip: !existsSync(join(ROOT, 'node_modules', '.package-lock.json')) }, () => {
  const npmDir = fakeNpm()
  const calls = join(npmDir, 'calls')
  const deps = join(dir, 'deps')
  const fresh = () => {
    rmSync(deps, { recursive: true, force: true })
    rmSync(calls, { force: true })
    // dereference: a linked node_modules would be copied as the link, and the damage below would reach the real folder.
    for (const f of ['package.json', 'package-lock.json', 'node_modules']) cpSync(join(ROOT, f), join(deps, f), { recursive: true, dereference: true })
    assert.ok(!lstatSync(join(deps, 'node_modules')).isSymbolicLink(), 'the copy of node_modules is a link')
  }
  const run = () => spawnSync('/bin/sh', ['-c', '. "$1/setup/common.sh"; install_node_deps "$2"', 'sh', ROOT, deps],
    { env: { ...process.env, PATH: `${npmDir}:${process.env.PATH}` }, encoding: 'utf8' })
  const hidden = join(deps, 'node_modules', '.package-lock.json')
  fresh()
  const intact = run()
  assert.equal(intact.status, 0, intact.stderr)
  assert.match(intact.stdout, /already installed at the locked versions and hashes/)
  assert.ok(!existsSync(calls), 'an intact node_modules was reinstalled')
  const damage = {
    'wrong integrity': () => writeFileSync(hidden, readFileSync(hidden, 'utf8').replace(/"integrity": "sha512-./, '"integrity": "sha512-X')),
    'missing package.json': () => rmSync(join(deps, 'node_modules', 'zod', 'package.json')),
    'no record of an install': () => rmSync(hidden),
  }
  for (const [what, act] of Object.entries(damage)) {
    fresh()
    act()
    const r = run()
    assert.equal(r.status, 0, what + r.stderr)
    assert.match(readFileSync(calls, 'utf8'), /^ci --ignore-scripts/, what)
  }
})

test('setup stops with a clear message when zsh, or its flock support, is missing, on macOS and Linux', { skip: !hasTmux }, () => {
  const farm = join(dir, 'farm')
  const stubs = join(dir, 'setupstubs')
  for (const d of [farm, stubs, join(stubs, 'linux')]) mkdirSync(d, { recursive: true })
  // Every tool from /bin and /usr/bin but zsh and npm, so "absent" holds wherever this runs.
  const linked = new Set(readdirSync(farm))
  const link = (target, name) => { if (!linked.has(name)) { symlinkSync(target, join(farm, name)); linked.add(name) } }
  for (const d of ['/bin', '/usr/bin']) {
    for (const f of readdirSync(d)) if (!f.startsWith('zsh') && f !== 'npm') link(join(d, f), f)
  }
  for (const t of ['tmux', 'node']) link(spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim(), t)
  const alone = (t) => {
    const d = join(dir, `${t}bin`)
    mkdirSync(d, { recursive: true })
    if (!existsSync(join(d, t))) symlinkSync(spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim(), join(d, t))
    return d
  }
  const npmDir = fakeNpm()
  writeFileSync(join(stubs, 'zsh'), '#!/bin/sh\n[ "$1" = --version ] && { echo "zsh 5.0 (stub)"; exit 0; }\nexit 1\n')
  writeFileSync(join(stubs, 'linux', 'uname'), '#!/bin/sh\necho Linux\n')
  chmodSync(join(stubs, 'zsh'), 0o755)
  chmodSync(join(stubs, 'linux', 'uname'), 0o755)
  const realZsh = alone('zsh')
  const setup = (path) => spawnSync('/bin/sh', [join(ROOT, 'setup.sh'), '--minimal'],
    { env: { HOME: home, SHELL: '/bin/bash', PATH: path }, encoding: 'utf8' })
  const home = join(dir, 'setuphome')
  const rcFiles = () => readdirSync(home).filter((f) => f.startsWith('.bash'))
  for (const os of ['', `${join(stubs, 'linux')}:`]) {
    rmSync(home, { recursive: true, force: true })
    mkdirSync(home)
    const absent = setup(`${os}${farm}`)
    assert.equal(absent.status, 1, os + absent.stdout + absent.stderr)
    assert.match(absent.stderr, /zsh is missing/)
    const noFlock = setup(`${os}${stubs}:${farm}`)
    assert.equal(noFlock.status, 1, os + noFlock.stdout + noFlock.stderr)
    assert.match(noFlock.stderr, /no zsh\/system module with flock support/)
    assert.deepEqual(rcFiles(), [], 'a failed setup wired fleet into the rc file')
    const noNpm = setup(`${os}${farm}:${realZsh}`)
    assert.equal(noNpm.status, 1, os + noNpm.stdout + noNpm.stderr)
    assert.match(noNpm.stderr, /npm is missing/)
    assert.deepEqual(rcFiles(), [], 'a setup without npm wired fleet into the rc file')
    const ok = setup(`${os}${farm}:${npmDir}:${realZsh}`)
    assert.equal(ok.status, 0, os + ok.stdout + ok.stderr)
    assert.match(ok.stdout, /zsh {3}\d/)
    assert.match(readFileSync(join(home, rcFiles()[0]), 'utf8'), /fleet\(\)[^]*\/bin\/fleet\.sh"/)
  }
})
