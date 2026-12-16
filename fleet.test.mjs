// fleet.sh on a private tmux server, home and state dir, with dummy providers that spend nothing.
//   node --test fleet.test.mjs

import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const FLEET = join(dirname(fileURLToPath(import.meta.url)), 'fleet.sh')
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
for (const bot of ['sysbot', 'userbot']) {
  writeFileSync(join(dir, 'bin', bot), `#!/bin/sh\nprintf '%s\\n' "$#" "$@" > "${dir}/out/${bot}-$$.args"\nexec sleep 600\n`)
  chmodSync(join(dir, 'bin', bot), 0o755)
}

const env = { ...process.env, HOME: join(dir, 'home'), TMUX_TMPDIR: join(dir, 'sock'), TMPDIR: join(dir, 'tmp'),
  PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FLEET_ROLES: join(dir, 'roles.yml') }
delete env.TMUX
delete env.XDG_RUNTIME_DIR

const tmux = (...args) => spawnSync('tmux', args, { env, encoding: 'utf8' })
const fleet = (...args) => spawnSync(FLEET, args, { env, encoding: 'utf8', cwd: dir })
const fleetAsync = (...args) => new Promise((resolve) => {
  const p = spawn(FLEET, args, { env, cwd: dir })
  let stderr = ''
  p.stderr.on('data', (d) => { stderr += d })
  p.on('close', (status) => resolve({ status, stderr }))
})
const windows = () => tmux('list-windows', '-t', 't', '-F', '#{window_id} #{window_name} #{@afox_fleet}')
  .stdout.trim().split('\n').map((l) => { const [id, name, owned] = l.split(' '); return { id, name, owned } })
const owned = () => windows().filter((w) => w.owned === '1')
const roleOrder = (win) => tmux('list-panes', '-t', win, '-F', '#{@role}').stdout.trim().split('\n')

let client = null
function stopAll() {
  const state = join(dir, 'tmp', `afox-${process.getuid()}`)
  try {
    for (const f of readdirSync(state).filter((f) => f.endsWith('.pid'))) {
      try { process.kill(Number(readFileSync(join(state, f), 'utf8')), 'SIGTERM') } catch {}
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

test('a launch of five roles at 80x24 builds a labelled fleet and keeps fleet-notes', { skip: !hasTmux }, () => {
  const notes = windows().find((w) => w.name === 'fleet-notes').id
  const r = fleet(sessionId(), dir)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(windows().some((w) => w.id === notes), 'fleet-notes was killed')
  const [win] = owned()
  assert.equal(owned().length, 1)
  assert.deepEqual(roleOrder(win.id), roles)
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

test('a relaunch replaces only the window afox owns', { skip: !hasTmux }, () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const [first] = owned()
  tmux('new-window', '-d', '-t', 't', '-n', 'fleet', 'sleep 600')
  assert.equal(fleet(sessionId(), dir).status, 0)
  assert.equal(owned().length, 1)
  assert.notEqual(owned()[0].id, first.id)
  assert.equal(windows().filter((w) => w.name === 'fleet' && w.owned !== '1').length, 1, "the user's own 'fleet' window was killed")
})

test('two launches at once leave one complete fleet, never a partial one', { skip: !hasTmux }, async () => {
  const sess = sessionId()
  const runs = await Promise.all([fleetAsync(sess, dir), fleetAsync(sess, dir)])
  assert.ok(runs.some((r) => r.status === 0), JSON.stringify(runs))
  for (const r of runs.filter((r) => r.status !== 0)) assert.match(r.stderr, /another fleet launch/)
  assert.equal(owned().length, 1, JSON.stringify(windows()))
  assert.deepEqual(roleOrder(owned()[0].id), roles)
})

test("a held pane's first assignment reaches the provider; a bare Enter keeps the brief", { skip: !hasTmux }, async () => {
  assert.equal(fleet(sessionId(), dir).status, 0)
  const pane = Object.fromEntries(tmux('list-panes', '-t', owned()[0].id, '-F', '#{@role} #{pane_id}')
    .stdout.trim().split('\n').map((l) => l.split(' ')))
  const nonce = `NONCE-${process.pid}-${Date.now()}`
  const assignment = `implement ${nonce} $(touch ${dir}/out/injected)`
  tmux('send-keys', '-t', pane.FOUR, '-l', assignment)
  tmux('send-keys', '-t', pane.FOUR, 'Enter')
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
  assert.deepEqual(four.slice(2, 4), ['', assignment])
  assert.deepEqual([five[0], five[2]], ['1', ''])
  assert.ok(!readdirSync(join(dir, 'out')).includes('injected'), 'the assignment ran as a command')
})
