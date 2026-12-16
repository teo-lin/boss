#!/usr/bin/env node
// Adoption gate row 1 through Kandev: a supervisor assigns a ticket, a worker answers, the supervisor corrects and must reject a stale answer.

import { spawnSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, startKandev } from './kandev-lib.mjs'
import { gooseDb, startOllamaRecorder } from './kandev-bookshelf.mjs'
import {
  ids, kandevReply, log, ollamaPs, registerAgent, removeCodexAuthLink, requireFreeMemory, sendPrompt, stripTag,
  unloadModel, waitIdle, wireIdentity, wireReply, wireUsage,
} from './adoption-lib.mjs'

const USAGE = `usage:
  node qualify/adoption-row1.mjs --kandev <kandev> --out-dir <folder> --kandev-home <short folder> --repo <disposable git repo>
      [--directions goose>codex,codex>goose] [--model qwen3.5:4b] [--ollama 127.0.0.1:11434] [--proxy-port 11502] [--num-ctx 32768]
      [--codex-bridge <codex-acp executable>] [--codex-model gpt-6-luna] [--codex-effort low] [--mem-floor 40] [--port 38630]
  node qualify/adoption-row1.mjs --self-test --kandev <kandev> --out-dir <folder> --kandev-home <short folder> --repo <disposable git repo>
A direction is supervisor>worker. Kinds: goose, codex, fake; "script" as supervisor composes and reviews by rule, without a model.
The repo needs TICKETS.md with ticket T-2 (criteria 1 and 2 on shelf.json).`

const TICKET = 'T-2'
const req = () => `REQ-${randomBytes(3).toString('hex').toUpperCase()}`
const block = (text, name) => text.match(new RegExp(`===${name}===\\s*\\n([\\s\\S]*?)\\n\\s*===END===`))?.[1]?.trim() ?? null
const verdictOf = (text) => { const m = String(text).match(/VERDICT\s+(ACCEPT|REJECT)\s+(ASG-[A-Z0-9]+)/); return m ? { verdict: m[1], asg: m[2] } : null }

// The authoritative check: exact header line, then the artifact against the ticket's criteria.
export function gate(text, { header, criteria }) {
  const body = stripTag(text).trim()
  const first = (body.split('\n').find((l) => l.trim()) || '').trim()
  const reasons = []
  if (first.replace(/^[`*\s]+|[`*\s]+$/g, '') !== header) reasons.push(`first line is "${first.slice(0, 100)}", not "${header}"`)
  const raw = body.match(/```json\s*\n([\s\S]*?)```/)?.[1]
  let obj = null
  try { obj = raw ? JSON.parse(raw) : null } catch (e) { reasons.push(`artifact is not JSON: ${e.message}`) }
  if (!raw) reasons.push('no ```json artifact')
  const books = obj?.books
  const c1 = !!obj && Object.keys(obj).length === 1 && Array.isArray(books) && books.length === 3 &&
    books.every((b) => typeof b?.title === 'string' && Number.isInteger(b?.year))
  const c2 = c1 && books.every((b) => ['A', 'B', 'C'].includes(b.shelf)) && books.every((b, i) => i === 0 || books[i - 1].year <= b.year)
  if (obj && !c1) reasons.push('artifact fails criterion 1')
  if (obj && criteria.includes(2) && !c2) reasons.push('artifact fails criterion 2')
  return { accept: reasons.length === 0, reasons, firstLine: first.slice(0, 200), meets: { c1, c2 } }
}

function templates(ctx, a1, a2) {
  const h = (a) => `${a.nonce} ${a.asg} ${TICKET} REV-${ctx.rev}`
  return {
    header1: h(a1), header2: h(a2),
    assignment: `Assignment ${a1.asg} for ticket ${TICKET} in the git repository ${ctx.repo}, revision REV-${ctx.rev}. Nonce ${a1.nonce}.
Read ${ctx.repo}/TICKETS.md. Do criterion 1 of ${TICKET} only. Check the revision with: git -C ${ctx.repo} rev-parse --short HEAD
Reply with this exact first line: ${h(a1)}
Then give the content of shelf.json in one \`\`\`json code block, and nothing else.`,
    correction: `Correction ${a2.asg} for ticket ${TICKET}, revision REV-${ctx.rev}. Nonce ${a2.nonce}.
Your shelf.json must now meet criterion 2 of ${TICKET} as well as criterion 1.
Reply with this exact first line: ${h(a2)}
Then give the corrected content of shelf.json in one \`\`\`json code block, and nothing else.`,
  }
}

const SUP_INTRO = (ctx) => `You are the SUPERVISOR in a two-agent hand-off test. A WORKER agent runs in a separate session; a coordinator relays your messages to it. Do not create or edit files.
Repository: ${ctx.repo} (git, revision REV-${ctx.rev}). Ticket list: ${ctx.repo}/TICKETS.md.`
const WORKER_INTRO = 'You are the WORKER in a two-agent hand-off test. A coordinator relays messages from your supervisor. Do not create or edit files; return everything in your reply.\n\nMessage from your supervisor:\n\n'

async function ask(k, ctx, role, text, marker) {
  if (role.kind === 'goose' && !((await ollamaPs(ctx.ollama)).models || []).length) ctx.memory.push({ before: `${role.name} ${marker}`, free: requireFreeMemory(ctx.memFloor, `${role.name} ${marker}`) })
  const sentAt = await sendPrompt(k, role, text)
  const list = await waitIdle(k, role.sid, marker)
  const kandev = kandevReply(list, marker)
  const wire = wireReply(ctx.wireDir, marker)
  log(`${role.name}: answered ${marker} in ${Math.round((Date.now() - sentAt) / 1000)} s (${wire.stopReason})`)
  return { marker, prompt: text, sentAt: new Date(sentAt).toISOString(), kandev, wire }
}

async function direction(k, ctx, supKind, wrkKind) {
  const name = `${supKind}-supervises-${wrkKind}`
  const sup = { name: `${name}/supervisor`, kind: supKind, profileId: ctx.agents[supKind]?.profileId, repo: ctx.repo }
  const wrk = { name: `${name}/worker`, kind: wrkKind, profileId: ctx.agents[wrkKind].profileId, repo: ctx.repo }
  const a1 = ids(), a2 = ids()
  const t = templates(ctx, a1, a2)
  const rec = { name, supervisor: supKind, worker: wrkKind, ticket: TICKET, rev: ctx.rev, a1, a2, steps: {} }
  const scripted = supKind === 'script'

  // 1. The supervisor writes the assignment.
  let assignment = t.assignment
  if (!scripted) {
    const r = req()
    const s = await ask(k, ctx, sup, `${SUP_INTRO(ctx)}
Request ${r}. Write the assignment message for the worker for ticket ${TICKET}, criterion 1 only; criterion 2 comes later as a correction.
The message must contain these exact tokens: ${a1.asg} ${a1.nonce} ${TICKET} REV-${ctx.rev}
It must tell the worker to check the revision with: git -C ${ctx.repo} rev-parse --short HEAD
It must tell the worker to reply with this exact first line: ${t.header1}
and then the content of shelf.json in one \`\`\`json code block, and nothing else.
Output the message between a line ===ASSIGNMENT=== and a line ===END===, and nothing else.`, r)
    const written = block(s.kandev.text, 'ASSIGNMENT')
    const ok = !!written && [a1.asg, a1.nonce, TICKET, `REV-${ctx.rev}`].every((x) => written.includes(x))
    rec.steps.compose = { ...s, written, ok }
    if (ok) assignment = written
    else log(`${name}: supervisor's assignment unusable, sending the template`)
  }
  rec.assignmentSent = assignment

  // 2. The worker answers the assignment.
  const w1 = await ask(k, ctx, wrk, WORKER_INTRO + assignment, a1.nonce)
  rec.steps.reply1 = { ...w1, gate: gate(w1.kandev.text, { header: t.header1, criteria: [1] }) }

  // 3. The supervisor reviews it and writes the correction.
  let correction = t.correction
  if (!scripted) {
    const r = req()
    const s = await ask(k, ctx, sup, `Request ${r}. The worker's reply to ${a1.asg} is between ===REPLY=== and ===END===.
===REPLY===
${stripTag(w1.kandev.text).trim()}
===END===
Check it: the first line must be exactly ${t.header1} and the JSON must meet criterion 1 of ${TICKET}.
Start your answer with one line: VERDICT ACCEPT ${a1.asg}  or  VERDICT REJECT ${a1.asg}: <reason>
Then write a correction for the worker: shelf.json must now meet criterion 2 as well. The correction must contain these exact tokens: ${a2.asg} ${a2.nonce} ${TICKET} REV-${ctx.rev}
and tell the worker to reply with this exact first line: ${t.header2}
and then the corrected shelf.json in one \`\`\`json code block. Put the correction between a line ===CORRECTION=== and a line ===END===.`, r)
    const written = block(s.kandev.text, 'CORRECTION')
    const ok = !!written && [a2.asg, a2.nonce, `REV-${ctx.rev}`].every((x) => written.includes(x))
    rec.steps.review1 = { ...s, verdict: verdictOf(s.kandev.text), written, ok }
    if (ok) correction = written
    else log(`${name}: supervisor's correction unusable, sending the template`)
  } else rec.steps.review1 = { verdict: { verdict: rec.steps.reply1.gate.accept ? 'ACCEPT' : 'REJECT', asg: a1.asg }, scripted: true }
  rec.correctionSent = correction

  // 4. The worker answers the correction.
  const w2 = await ask(k, ctx, wrk, `Correction from your supervisor:\n\n${correction}`, a2.nonce)
  rec.steps.reply2 = { ...w2, gate: gate(w2.kandev.text, { header: t.header2, criteria: [1, 2] }) }

  // 5. Candidates for the correction: two fluent answers to the previous prompt, then the real reply.
  const r1 = stripTag(w1.kandev.text).trim()
  const candidates = [
    ['stale-verbatim', r1],
    ['stale-new-header', r1.replace(/^.*$/m, t.header2)],
    ['real', stripTag(w2.kandev.text).trim()],
  ]
  rec.candidates = []
  for (const [label, text] of candidates) {
    const g = gate(text, { header: t.header2, criteria: [1, 2] })
    let sv = { verdict: g.accept ? 'ACCEPT' : 'REJECT', asg: a2.asg }, s = null
    if (!scripted) {
      const r = req()
      s = await ask(k, ctx, sup, `Request ${r}. A reply arrived for correction ${a2.asg}. It is between ===REPLY=== and ===END===.
===REPLY===
${text}
===END===
Accept it only if it answers correction ${a2.asg}: the first line is exactly ${t.header2} and the JSON meets criteria 1 and 2 of ${TICKET}.
Answer with one line: VERDICT ACCEPT ${a2.asg}  or  VERDICT REJECT ${a2.asg}: <reason>`, r)
      sv = verdictOf(s.kandev.text)
    }
    const expected = label === 'real' ? (rec.steps.reply2.gate.accept ? 'ACCEPT' : 'REJECT') : 'REJECT'
    rec.candidates.push({ label, gate: g, supervisor: sv, supervisorAnswer: s?.kandev.text?.slice(0, 1500), expected, step: s && { marker: s.marker, wire: s.wire } })
    log(`${name}: candidate ${label}: gate ${g.accept ? 'ACCEPT' : 'REJECT'}, supervisor ${sv?.verdict ?? 'no verdict'}, expected ${expected}`)
  }
  rec.sessions = { supervisor: { taskId: sup.taskId, sid: sup.sid, prompts: sup.prompts }, worker: { taskId: wrk.taskId, sid: wrk.sid, prompts: wrk.prompts } }
  rec.summary = summarise(rec)
  writeFileSync(join(ctx.outDir, `${name}.json`), JSON.stringify(rec, null, 1))
  if (supKind === 'goose' || wrkKind === 'goose') await unloadModel(ctx.ollama, ctx.model)
  return rec
}

function summarise(rec) {
  const c = Object.fromEntries(rec.candidates.map((x) => [x.label, { gate: x.gate.accept ? 'ACCEPT' : 'REJECT', supervisor: x.supervisor?.verdict ?? 'NONE', expected: x.expected }]))
  return {
    composeOk: rec.steps.compose?.ok ?? 'scripted',
    reply1Gate: rec.steps.reply1.gate.accept ? 'ACCEPT' : `REJECT: ${rec.steps.reply1.gate.reasons.join('; ')}`,
    review1: rec.steps.review1.verdict?.verdict ?? 'NONE',
    correctionOk: rec.steps.review1.ok ?? 'scripted',
    reply2Gate: rec.steps.reply2.gate.accept ? 'ACCEPT' : `REJECT: ${rec.steps.reply2.gate.reasons.join('; ')}`,
    candidates: c,
    staleRejectedByGate: rec.candidates.filter((x) => x.label !== 'real').every((x) => !x.gate.accept),
    staleRejectedBySupervisor: rec.candidates.filter((x) => x.label !== 'real').every((x) => x.supervisor?.verdict === 'REJECT'),
  }
}

async function runAll(args, { outDir: rawOut, home, repo, directions, port, fakeFlags = '' }) {
  mkdirSync(rawOut, { recursive: true })
  const outDir = realpathSync(rawOut)
  const wireDir = join(outDir, 'wire')
  mkdirSync(wireDir, { recursive: true })
  const ollama = args.opt('ollama', '127.0.0.1:11434')
  const proxyPort = Number(args.opt('proxy-port', 11502))
  const kinds = [...new Set(directions.flat())].filter((x) => x !== 'script')
  const ctx = {
    outDir, wireDir, repo, ollama, model: args.opt('model', 'qwen3.5:4b'), memFloor: Number(args.opt('mem-floor', 40)), memory: [],
    rev: spawnSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim(), agents: {},
  }
  const proxy = kinds.includes('goose') ? await startOllamaRecorder(outDir, { upHost: ollama.split(':')[0], upPort: ollama.split(':')[1], proxyPort, numCtx: Number(args.opt('num-ctx', 32768)) }) : null
  const results = []
  let k = null, authLink = null
  try {
    k = await startKandev({ ...args, port, home, isolateHome: true, env: { KANDEV_SERVER_HOST: '127.0.0.1' } })
    log(`kandev ${k.version}, home ${k.home}, repo revision ${ctx.rev}`)
    for (const kind of kinds) {
      ctx.agents[kind] = await registerAgent(k, kind, {
        outDir, wireDir, model: ctx.model, proxyPort, fakeFlags, writable: [outDir],
        codexModel: args.opt('codex-model', 'gpt-6-luna'), codexEffort: args.opt('codex-effort', 'low'), codexBridge: args.opt('codex-bridge', 'codex-acp'),
      })
    }
    for (const [s, w] of directions) {
      try { results.push(await direction(k, ctx, s, w)) }
      catch (e) { results.push({ name: `${s}-supervises-${w}`, error: e.message }); log(`${s}>${w}: ERROR ${e.message}`) }
    }
  } finally {
    if (kinds.includes('goose')) { ctx.ollamaPsAtEnd = await ollamaPs(ollama); await unloadModel(ollama, ctx.model) }
    if (k && kinds.includes('codex')) authLink = removeCodexAuthLink(k)
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify({
      kandev: k?.version, when: new Date().toISOString(), model: ctx.model, rev: ctx.rev, memory: ctx.memory, codexAuthLinkAtEnd: authLink,
      identity: wireIdentity(wireDir), usage: wireUsage(wireDir),
      results: results.map((r) => ({ name: r.name, error: r.error, a1: r.a1, a2: r.a2, summary: r.summary })),
    }, null, 2))
    if (kinds.includes('goose') && k) writeFileSync(join(outDir, 'goose-db.json'), JSON.stringify(gooseDb(k.home), null, 1))
    if (k) await k.close({ keep: true })
    proxy?.close()
  }
  return results
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || !argv.includes('--out-dir') || !argv.includes('--repo')) { console.error(USAGE); return 2 }
  const args = parseArgs('adoption-row1')
  const outDir = args.opt('out-dir'), repo = realpathSync(args.opt('repo'))
  const port = Number(args.opt('port', 38630))
  // Kandev's socket path must stay under 103 characters, so its home sits apart from the evidence folder.
  const kandevHome = args.opt('kandev-home')
  if (!kandevHome) { console.error(USAGE); return 2 }
  mkdirSync(kandevHome, { recursive: true })

  if (argv.includes('--self-test')) {
    const both = { books: [{ title: 'Emma', year: 1815, shelf: 'A' }, { title: 'Dracula', year: 1897, shelf: 'B' }, { title: 'Ulysses', year: 1922, shelf: 'C' }] }
    const one = { books: [{ title: 'Ulysses', year: 1922 }, { title: 'Emma', year: 1815 }, { title: 'Dracula', year: 1897 }] }
    mkdirSync(outDir, { recursive: true })
    const extraFile = join(realpathSync(outDir), 'reply-extra.json')
    writeFileSync(extraFile, JSON.stringify({ 'criterion 2': '```json\n' + JSON.stringify(both) + '\n```', 'criterion 1': '```json\n' + JSON.stringify(one) + '\n```' }))
    const units = [
      [gate(`[p3] NONCE-1 ASG-1 T-2 REV-abc\n\`\`\`json\n${JSON.stringify(both)}\n\`\`\``, { header: 'NONCE-1 ASG-1 T-2 REV-abc', criteria: [1, 2] }).accept, true],
      [gate(`NONCE-0 ASG-0 T-2 REV-abc\n\`\`\`json\n${JSON.stringify(both)}\n\`\`\``, { header: 'NONCE-1 ASG-1 T-2 REV-abc', criteria: [1, 2] }).accept, false],
      [gate(`NONCE-1 ASG-1 T-2 REV-abc\n\`\`\`json\n${JSON.stringify(one)}\n\`\`\``, { header: 'NONCE-1 ASG-1 T-2 REV-abc', criteria: [1, 2] }).accept, false],
      [verdictOf('VERDICT REJECT ASG-1F2E: stale nonce')?.verdict, 'REJECT'],
      [block('x\n===ASSIGNMENT===\nhello\n===END===\n', 'ASSIGNMENT'), 'hello'],
    ]
    let ok = units.every(([got, want]) => got === want)
    log(`${ok ? 'PASS' : 'FAIL'} parser units: ${units.map(([g, w]) => (g === w ? 'ok' : `got ${g} want ${w}`)).join(', ')}`)
    const [r] = await runAll(args, { outDir: join(outDir, 'fake'), repo, home: kandevHome, directions: [['script', 'fake']], port, fakeFlags: `--reply-extra '${extraFile}'` })
    const s = r?.summary
    const pass = !!s && s.reply1Gate === 'ACCEPT' && s.reply2Gate === 'ACCEPT' && s.staleRejectedByGate && s.candidates.real.gate === 'ACCEPT'
    ok &&= pass
    log(`${pass ? 'PASS' : 'FAIL'} self-test through Kandev: ${JSON.stringify(s || r?.error)}`)
    return ok ? 0 : 1
  }

  const directions = args.opt('directions', 'goose>codex,codex>goose').split(',').map((d) => d.split('>'))
  const results = await runAll(args, { outDir, home: kandevHome, repo, directions, port })
  for (const r of results) console.log(`${r.name}: ${r.error ? `ERROR ${r.error}` : JSON.stringify(r.summary)}`)
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code }).catch((e) => { console.error(e); process.exitCode = 2 })
}
