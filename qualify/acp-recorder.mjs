#!/usr/bin/env node
// Usage: acp-recorder.mjs <agent executable> <log folder> [agent args...]; logs each ACP line as fake-acp-agent.mjs --log does. ACP_RECORD=1 records an agent started without an "acp" argument.

import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [real, logDir, ...args] = process.argv.slice(2)
const record = (process.env.ACP_RECORD === '1' || args.includes('acp')) && !args.includes('--help') && !args.includes('--version')

if (!record) {
  const child = spawn(real, args, { stdio: 'inherit' })
  child.on('close', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
} else {
  mkdirSync(logDir, { recursive: true })
  const logFile = join(logDir, `agent-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.log`)
  const write = (dir, line) => appendFileSync(logFile, `${new Date().toISOString()} ${dir} ${line}\n`)
  write('meta', JSON.stringify({ real, args, cwd: process.cwd(), pid: process.pid }))
  const child = spawn(real, args, { stdio: ['pipe', 'pipe', 'inherit'] })
  write('meta', JSON.stringify({ childPid: child.pid }))

  const tap = (dir) => {
    let buf = ''
    const fn = (chunk) => {
      buf += chunk.toString('utf8')
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (line) write(dir, line)
      }
    }
    fn.flush = () => { if (buf.trim()) write(`${dir}-partial`, buf.trim()); buf = '' }
    return fn
  }
  const tapIn = tap('in'), tapOut = tap('out')
  process.stdin.on('data', (d) => { tapIn(d); child.stdin.write(d) })
  process.stdin.on('end', () => { tapIn.flush(); write('meta', '{"stdin":"closed"}'); child.stdin.end() })
  child.stdin.on('error', (e) => write('meta', JSON.stringify({ stdinError: e.message })))
  child.stdout.on('data', (d) => { tapOut(d); process.stdout.write(d) })
  // 'close' waits for the child's stdout to end, so output sent just before exit is still logged.
  child.on('close', (code, signal) => {
    tapOut.flush()
    write('meta', JSON.stringify({ exit: code, signal }))
    const done = () => process.exit(code ?? 1)
    if (process.stdout.writableNeedDrain) process.stdout.once('drain', done)
    else process.stdout.write('', done)
  })
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => { write('meta', JSON.stringify({ received: sig })); child.kill(sig) })
  }
}
