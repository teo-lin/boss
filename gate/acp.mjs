// One assignment, one ACP worker process; resolves only after it exits, so no worker outlives a call.

import { spawn } from 'node:child_process'

export function askOnce({ command, cwd, prompt, timeoutMs = 120_000, killGraceMs = 2_000 }) {
  return new Promise((resolve) => {
    const [cmd, ...args] = command
    // Its own process group, so stopping the worker also stops the children it started.
    const p = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'], detached: true })
    const pending = new Map()
    let buf = ''
    let id = 0
    let text = ''
    let done = false
    const signal = (sig) => { try { process.kill(-p.pid, sig) } catch {} }

    const finish = (result) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (!p.pid || p.exitCode !== null || p.signalCode !== null) { signal('SIGKILL'); return resolve(result) }
      const hard = setTimeout(() => signal('SIGKILL'), killGraceMs)
      p.once('exit', () => { clearTimeout(hard); signal('SIGKILL'); resolve(result) })
      p.stdin.end()
      signal('SIGTERM')
    }
    const timer = setTimeout(() => finish({ lost: `no reply within ${timeoutMs} ms` }), timeoutMs)
    p.on('error', (e) => finish({ lost: e.message }))
    p.on('exit', (code, signal) => finish({ lost: `the worker exited (${signal ?? code}) before replying` }))
    p.stdin.on('error', () => {}) // a worker that already exited; the exit handler reports it

    const write = (msg) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
    const req = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); write({ id: i, method, params }) })

    p.stdout.setEncoding('utf8')
    p.stdout.on('data', (d) => {
      buf += d
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let m
        try { m = JSON.parse(line) } catch { continue }
        if (m.id !== undefined && !m.method) { pending.get(m.id)?.(m); pending.delete(m.id) }
        else if (m.method === 'session/request_permission') {
          const no = m.params?.options?.find((o) => String(o.kind).startsWith('reject')) // unattended: decline, never grant
          write({ id: m.id, result: { outcome: no ? { outcome: 'selected', optionId: no.optionId } : { outcome: 'cancelled' } } })
        }
        else if (m.method === 'session/update' && m.params?.update?.sessionUpdate === 'agent_message_chunk') text += m.params.update.content?.text ?? ''
      }
    })

    ;(async () => {
      const init = await req('initialize', { protocolVersion: 1, clientCapabilities: {} })
      if (init.error) return finish({ lost: `initialize failed: ${init.error.message}` })
      const s = await req('session/new', { cwd, mcpServers: [] })
      if (s.error) return finish({ lost: `session/new failed: ${s.error.message}` })
      const r = await req('session/prompt', { sessionId: s.result.sessionId, prompt: [{ type: 'text', text: prompt }] })
      if (r.error) return finish({ lost: `session/prompt failed: ${r.error.message}` })
      finish({ text, stopReason: r.result?.stopReason })
    })()
  })
}
