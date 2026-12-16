#!/usr/bin/env node
// Stands between Kandev and a real ACP agent and logs every JSON-RPC line with its time,
// in the format of fake-acp-agent.mjs --log, so the same analysis gives ground truth.
//
//   node acp-recorder.mjs <real agent executable> <log folder> [agent args...]
//
// Only `acp` without --help is recorded; any other call (version or help probes) runs
// the real executable directly.

import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [real, logDir, ...args] = process.argv.slice(2)
const record = args[0] === 'acp' && !args.includes('--help')

if (!record) {
  const child = spawn(real, args, { stdio: 'inherit' })
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
} else {
  mkdirSync(logDir, { recursive: true })
  const logFile = join(logDir, `agent-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.log`)
  const write = (dir, line) => appendFileSync(logFile, `${new Date().toISOString()} ${dir} ${line}\n`)
  write('meta', JSON.stringify({ real, args, cwd: process.cwd(), pid: process.pid }))
  const child = spawn(real, args, { stdio: ['pipe', 'pipe', 'inherit'] })
  write('meta', JSON.stringify({ childPid: child.pid }))

  // Pass bytes through unchanged; log complete lines as they pass.
  const tap = (dir) => {
    let buf = ''
    return (chunk) => {
      buf += chunk.toString('utf8')
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (line) write(dir, line)
      }
    }
  }
  const tapIn = tap('in'), tapOut = tap('out')
  process.stdin.on('data', (d) => { tapIn(d); child.stdin.write(d) })
  process.stdin.on('end', () => { write('meta', '{"stdin":"closed"}'); child.stdin.end() })
  child.stdout.on('data', (d) => { tapOut(d); process.stdout.write(d) })
  child.on('exit', (code, signal) => {
    write('meta', JSON.stringify({ exit: code, signal }))
    process.exit(code ?? 1)
  })
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => { write('meta', JSON.stringify({ received: sig })); child.kill(sig) })
  }
}
