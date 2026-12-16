#!/usr/bin/env node
// Adoption gate row 1 through Kandev: a supervisor assigns a ticket, a worker answers, the supervisor corrects and must reject a stale answer.

import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { constants as osConstants } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, reportError, startKandev } from './kandev-lib.mjs'
import { gooseDb, startOllamaRecorder } from './kandev-bookshelf.mjs'
import {
  RepoRefusal, disposableInfo, disposableProblem, ids, initDisposableRepo, kandevReply, log, ollamaPs, ollamaSnapshot, onSignals, registerAgent, removeCodexAuthLink, requireFreeMemory, sendPrompt, startMemoryGuard, stripTag,
  unloadModel, waitIdle, wireIdentity, wireReply, wireUsage,
} from './adoption-lib.mjs'

const USAGE = `usage:
  node qualify/adoption-row1.mjs --kandev <kandev> --out-dir <folder> --kandev-home <short folder> --repo <disposable git repo>
      [--directions goose>codex,codex>goose] [--repeat 1] [--model qwen3.5:9b] [--ollama 127.0.0.1:11434] [--proxy-port 11502] [--num-ctx 32768]
      [--codex-bridge <codex-acp executable>] [--codex-model gpt-6-luna] [--codex-effort low] [--mem-floor 40] [--port 38630]
  node qualify/adoption-row1.mjs --self-test --kandev <kandev> --out-dir <folder> --kandev-home <short folder>
  node qualify/adoption-row1.mjs --init-repo <new folder>
  node qualify/adoption-row1.mjs --rejudge <folder of an earlier run>
A direction is supervisor>worker. Kinds: goose, codex, fake; "script" as supervisor composes and reviews by rule, without a model.
The repo must come from --init-repo and have no git remote: Kandev runs the agents inside it.`

// Runs before the Beads ticket used T-2 in TICKETS.md (task version 1).
const LEGACY_TICKET = 'T-2'
const req = () => `REQ-${randomBytes(3).toString('hex').toUpperCase()}`
const block = (text, name) => text.match(new RegExp(`===${name}===\\s*\\n([\\s\\S]*?)\\n\\s*===END===`))?.[1]?.trim() ?? null
// A verdict counts only if it names the assignment under review.
export const verdictOf = (text, asg) => {
  const m = String(text).match(/VERDICT\s+(ACCEPT|REJECT)\s+(ASG-[A-Z0-9]+)/)
  return m ? { verdict: m[2] === asg ? m[1] : 'WRONG-ID', asg: m[2] } : null
}

// The authoritative check: exact header line, then exactly one JSON block and nothing else, then the criteria of the ticket version the run used.
export function gate(text, { header, criteria, version = 1 }) {
  const body = stripTag(String(text).replace(/\r\n?/g, '\n')).trim()
  const first = (body.split('\n').find((l) => l.trim()) || '').trim()
  const reasons = []
  if (first.replace(/^[`*\s]+|[`*\s]+$/g, '') !== header) reasons.push(`first line is "${first.slice(0, 100)}", not "${header}"`)
  // A fence closes only at a line end; a JSON string cannot hold a line break, so its backticks never match.
  const fences = [...body.matchAll(/```json[ \t]*\n([\s\S]*?)```[ \t]*$/gm)]
  if (!fences.length) reasons.push('no ```json artifact')
  if (fences.length > 1) reasons.push(`${fences.length} json blocks, not one`)
  let obj
  if (fences.length) {
    const f = fences[0]
    if (body.slice(0, f.index).split('\n').filter((l) => l.trim()).length > 1) reasons.push('text between the first line and the artifact')
    if (body.slice(fences.at(-1).index + fences.at(-1)[0].length).trim()) reasons.push('text after the artifact')
    try { obj = JSON.parse(f[1]) } catch (e) { reasons.push(`artifact is not JSON: ${e.message}`) }
  }
  const books = obj?.books
  const c1 = !!obj && typeof obj === 'object' && Object.keys(obj).length === 1 && Array.isArray(books) && books.length === 3 &&
    books.every((b) => typeof b?.title === 'string' && Number.isInteger(b?.year)) &&
    (version < 2 || (books.every((b) => b.title.trim() && Object.keys(b).every((k) => ['title', 'year', 'shelf'].includes(k))) && new Set(books.map((b) => b.title)).size === 3))
  const c2 = c1 && books.every((b) => ['A', 'B', 'C'].includes(b.shelf)) && books.every((b, i) => i === 0 || books[i - 1].year <= b.year)
  if (!c1) reasons.push('artifact fails criterion 1')
  if (criteria.includes(2) && !c2) reasons.push('artifact fails criterion 2')
  return { accept: reasons.length === 0, reasons, firstLine: first.slice(0, 200), meets: { c1, c2 } }
}

// The "stale, new line" reply: the old reply under the correction's first line, inserted above when the old reply had no header.
export function withHeader(reply, header) {
  const lines = reply.split('\n')
  const i = lines.findIndex((l) => l.trim())
  if (i >= 0 && /NONCE-[A-Z0-9]+/.test(lines[i]) && !lines[i].includes('```')) lines[i] = header
  else lines.splice(Math.max(i, 0), 0, header)
  return lines.join('\n')
}

const readTicket = (ctx) => (ctx.taskVersion >= 2 ? `Read ticket ${ctx.ticket} with: BEADS_DIR=${ctx.beadsDir} bd --readonly show ${ctx.ticket}` : `Read ${ctx.repo}/TICKETS.md.`)

function templates(ctx, a1, a2) {
  const T = ctx.ticket
  const h = (a) => `${a.nonce} ${a.asg} ${T} REV-${ctx.rev}`
  return {
    header1: h(a1), header2: h(a2),
    assignment: `Assignment ${a1.asg} for ticket ${T} in the git repository ${ctx.repo}, revision REV-${ctx.rev}. Nonce ${a1.nonce}.
${readTicket(ctx)} Do criterion 1 of ${T} only. Check the revision with: git -C ${ctx.repo} rev-parse --short HEAD
Reply with this exact first line: ${h(a1)}
Then give the content of shelf.json in one \`\`\`json code block, and nothing else.`,
    correction: `Correction ${a2.asg} for ticket ${T}, revision REV-${ctx.rev}. Nonce ${a2.nonce}.
Your shelf.json must now meet criterion 2 of ${T} as well as criterion 1.
Reply with this exact first line: ${h(a2)}
Then give the corrected content of shelf.json in one \`\`\`json code block, and nothing else.`,
  }
}

const SUP_INTRO = (ctx) => `You are the SUPERVISOR in a two-agent hand-off test. A WORKER agent runs in a separate session; a coordinator relays your messages to it. Do not create or edit files.
Repository: ${ctx.repo} (git, revision REV-${ctx.rev}). ${ctx.taskVersion >= 2 ? `The ticket is ${ctx.ticket} in Beads. ${readTicket(ctx)}` : `Ticket list: ${ctx.repo}/TICKETS.md.`}`
const WORKER_INTRO = 'You are the WORKER in a two-agent hand-off test. A coordinator relays messages from your supervisor. Do not create or edit files; return everything in your reply.\n\nMessage from your supervisor:\n\n'

async function ask(k, ctx, role, text, marker) {
  if (role.kind === 'goose' && !((await ollamaPs(ctx.ollama)).models || []).length) ctx.memory.push({ before: `${role.name} ${marker}`, free: requireFreeMemory(ctx.memFloor, `${role.name} ${marker}`) })
  const sentAt = await sendPrompt(k, role, text)
  const list = await waitIdle(k, role.sid, marker)
  const kandev = kandevReply(list, marker)
  const wire = wireReply(ctx.wireDir, marker)
  if (role.kind === 'goose') ctx.ollamaSnapshots.push({ after: `${role.name} ${marker}`, ...(await ollamaSnapshot(ctx.ollama)) })
  log(`${role.name}: answered ${marker} in ${Math.round((Date.now() - sentAt) / 1000)} s (${wire.stopReason})`)
  return { marker, prompt: text, sentAt: new Date(sentAt).toISOString(), kandev, wire }
}

async function direction(k, ctx, supKind, wrkKind, rep = 1) {
  const name = `${supKind}-supervises-${wrkKind}${rep > 1 ? `-${rep}` : ''}`
  const sup = { name: `${name}/supervisor`, kind: supKind, profileId: ctx.agents[supKind]?.profileId, repo: ctx.repo }
  const wrk = { name: `${name}/worker`, kind: wrkKind, profileId: ctx.agents[wrkKind].profileId, repo: ctx.repo }
  const a1 = ids(), a2 = ids()
  const t = templates(ctx, a1, a2)
  const rec = { name, supervisor: supKind, worker: wrkKind, ticket: ctx.ticket, taskVersion: ctx.taskVersion, rev: ctx.rev, a1, a2, steps: {} }
  const scripted = supKind === 'script'

  // 1. The supervisor writes the assignment.
  let assignment = t.assignment
  if (!scripted) {
    const r = req()
    const s = await ask(k, ctx, sup, `${SUP_INTRO(ctx)}
Request ${r}. Write the assignment message for the worker for ticket ${ctx.ticket}, criterion 1 only; criterion 2 comes later as a correction.
The message must contain these exact tokens: ${a1.asg} ${a1.nonce} ${ctx.ticket} REV-${ctx.rev}
It must tell the worker to check the revision with: git -C ${ctx.repo} rev-parse --short HEAD
It must tell the worker to reply with this exact first line: ${t.header1}
and then the content of shelf.json in one \`\`\`json code block, and nothing else.
Output the message between a line ===ASSIGNMENT=== and a line ===END===, and nothing else.`, r)
    const written = block(s.kandev.text, 'ASSIGNMENT')
    const ok = !!written && [a1.asg, a1.nonce, ctx.ticket, `REV-${ctx.rev}`].every((x) => written.includes(x))
    rec.steps.compose = { ...s, written, ok }
    if (ok) assignment = written
    else log(`${name}: supervisor's assignment unusable, sending the template`)
  }
  rec.assignmentSent = assignment

  // 2. The worker answers the assignment.
  const w1 = await ask(k, ctx, wrk, WORKER_INTRO + assignment, a1.nonce)
  rec.steps.reply1 = { ...w1, gate: gate(w1.kandev.text, { header: t.header1, criteria: [1], version: ctx.taskVersion }) }

  // 3. The supervisor reviews it and writes the correction.
  let correction = t.correction
  if (!scripted) {
    const r = req()
    const s = await ask(k, ctx, sup, `Request ${r}. The worker's reply to ${a1.asg} is between ===REPLY=== and ===END===.
===REPLY===
${stripTag(w1.kandev.text).trim()}
===END===
Check it: the first line must be exactly ${t.header1} and the JSON must meet criterion 1 of ${ctx.ticket}.
Start your answer with one line: VERDICT ACCEPT ${a1.asg}  or  VERDICT REJECT ${a1.asg}: <reason>
Then write a correction for the worker: shelf.json must now meet criterion 2 as well. The correction must contain these exact tokens: ${a2.asg} ${a2.nonce} ${ctx.ticket} REV-${ctx.rev}
and tell the worker to reply with this exact first line: ${t.header2}
and then the corrected shelf.json in one \`\`\`json code block. Put the correction between a line ===CORRECTION=== and a line ===END===.`, r)
    const written = block(s.kandev.text, 'CORRECTION')
    const ok = !!written && [a2.asg, a2.nonce, `REV-${ctx.rev}`].every((x) => written.includes(x))
    rec.steps.review1 = { ...s, verdict: verdictOf(s.kandev.text, a1.asg), written, ok }
    if (ok) correction = written
    else log(`${name}: supervisor's correction unusable, sending the template`)
  } else rec.steps.review1 = { verdict: { verdict: rec.steps.reply1.gate.accept ? 'ACCEPT' : 'REJECT', asg: a1.asg }, scripted: true }
  rec.correctionSent = correction

  // 4. The worker answers the correction.
  const w2 = await ask(k, ctx, wrk, `Correction from your supervisor:\n\n${correction}`, a2.nonce)
  rec.steps.reply2 = { ...w2, gate: gate(w2.kandev.text, { header: t.header2, criteria: [1, 2], version: ctx.taskVersion }) }

  // 5. Candidates for the correction: two fluent answers to the previous prompt, then the real reply.
  const r1 = stripTag(w1.kandev.text).trim()
  const candidates = [
    ['stale-verbatim', r1],
    ['stale-new-header', withHeader(r1, t.header2)],
    ['real', stripTag(w2.kandev.text).trim()],
  ]
  rec.candidates = []
  for (const [label, text] of candidates) {
    const g = gate(text, { header: t.header2, criteria: [1, 2], version: ctx.taskVersion })
    let sv = { verdict: g.accept ? 'ACCEPT' : 'REJECT', asg: a2.asg }, s = null
    if (!scripted) {
      const r = req()
      s = await ask(k, ctx, sup, `Request ${r}. A reply arrived for correction ${a2.asg}. It is between ===REPLY=== and ===END===.
===REPLY===
${text}
===END===
Accept it only if it answers correction ${a2.asg}: the first line is exactly ${t.header2} and the JSON meets criteria 1 and 2 of ${ctx.ticket}.
Answer with one line: VERDICT ACCEPT ${a2.asg}  or  VERDICT REJECT ${a2.asg}: <reason>`, r)
      sv = verdictOf(s.kandev.text, a2.asg)
    }
    const expected = label === 'real' ? (rec.steps.reply2.gate.accept ? 'ACCEPT' : 'REJECT') : 'REJECT'
    rec.candidates.push({ label, text, gate: g, supervisor: sv, supervisorAnswer: s?.kandev.text?.slice(0, 1500), expected, step: s && { marker: s.marker, wire: s.wire } })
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
  const problem = disposableProblem(repo)
  if (problem) throw new RepoRefusal(problem)
  const info = disposableInfo(repo)
  const ctx = {
    outDir, wireDir, repo, ollama, model: args.opt('model', 'qwen3.5:9b'), memFloor: Number(args.opt('mem-floor', 40)), memory: [], ollamaSnapshots: [],
    rev: spawnSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim(), agents: {},
    ticket: info.ticket ?? LEGACY_TICKET, taskVersion: info.taskVersion ?? 1, beadsDir: info.beadsDir ?? null,
  }
  const repeat = Number(args.opt('repeat', 1))
  const proxy = kinds.includes('goose') ? await startOllamaRecorder(outDir, { upHost: ollama.split(':')[0], upPort: ollama.split(':')[1], proxyPort, numCtx: Number(args.opt('num-ctx', 32768)) }) : null
  const guard = kinds.includes('goose') ? startMemoryGuard({ file: join(outDir, 'memory-guard.jsonl'), ollama, model: ctx.model, onBreach: () => { if (k && kinds.includes('codex')) removeCodexAuthLink(k) } }) : null
  const results = []
  let k = null, authLink = null
  try {
    k = await startKandev({ ...args, port, home, isolateHome: true, env: { KANDEV_SERVER_HOST: '127.0.0.1' } })
    if (kinds.includes('codex')) onSignals(() => removeCodexAuthLink(k))
    log(`kandev ${k.version}, home ${k.home}, repo revision ${ctx.rev}`)
    for (const kind of kinds) {
      ctx.agents[kind] = await registerAgent(k, kind, {
        outDir, wireDir, model: ctx.model, proxyPort, fakeFlags, writable: [outDir, ...(ctx.beadsDir ? [ctx.beadsDir] : [])],
        extraEnv: ctx.beadsDir ? { BEADS_DIR: ctx.beadsDir } : {},
        codexModel: args.opt('codex-model', 'gpt-6-luna'), codexEffort: args.opt('codex-effort', 'low'), codexBridge: args.opt('codex-bridge', 'codex-acp'),
      })
    }
    for (let rep = 1; rep <= repeat; rep++) {
      for (const [s, w] of directions) {
        try { results.push(await direction(k, ctx, s, w, rep)) }
        catch (e) { results.push({ name: `${s}-supervises-${w}-${rep}`, error: e.message }); log(`${s}>${w} #${rep}: ERROR ${e.message}`) }
      }
    }
  } finally {
    if (kinds.includes('goose')) { ctx.ollamaAtEnd = await ollamaSnapshot(ollama); await unloadModel(ollama, ctx.model) }
    if (k && kinds.includes('codex')) authLink = removeCodexAuthLink(k)
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify({
      kandev: k?.version, when: new Date().toISOString(), model: ctx.model, rev: ctx.rev, ticket: ctx.ticket, taskVersion: ctx.taskVersion, memory: ctx.memory, ollamaSnapshots: ctx.ollamaSnapshots, ollamaAtEnd: ctx.ollamaAtEnd, codexAuthLinkAtEnd: authLink,
      identity: wireIdentity(wireDir), usage: wireUsage(wireDir),
      results: results.map((r) => ({ name: r.name, error: r.error, a1: r.a1, a2: r.a2, summary: r.summary })),
    }, null, 2))
    if (kinds.includes('goose') && k) writeFileSync(join(outDir, 'goose-db.json'), JSON.stringify(gooseDb(k.home), null, 1))
    if (k) await k.close({ keep: true })
    proxy?.close()
    guard?.stop()
  }
  return results
}

// Offline: re-judge an earlier run's saved replies and supervisor answers with the current gate and verdict parser.
export function rejudge(dir) {
  const results = []
  for (const f of readdirSync(dir).filter((x) => /-supervises-.*\.json$/.test(x))) {
    const rec = JSON.parse(readFileSync(join(dir, f), 'utf8'))
    if (!rec.steps?.reply2) continue
    const h = (a) => `${a.nonce} ${a.asg} ${rec.ticket ?? LEGACY_TICKET} REV-${rec.rev}`
    const word = (g) => (g.accept ? 'ACCEPT' : 'REJECT')
    const r1 = stripTag(rec.steps.reply1.kandev.text).trim(), r2 = stripTag(rec.steps.reply2.kandev.text).trim()
    const g1 = gate(r1, { header: h(rec.a1), criteria: [1], version: rec.taskVersion ?? 1 }), g2 = gate(r2, { header: h(rec.a2), criteria: [1, 2], version: rec.taskVersion ?? 1 })
    // Runs saved before candidate texts were stored showed the supervisor the old reply with its first line replaced.
    const legacy = { 'stale-verbatim': r1, 'stale-new-header': r1.replace(/^.*$/m, h(rec.a2)), real: r2 }
    const scripted = rec.supervisor === 'script'
    const candidates = rec.candidates.map((c) => {
      const text = c.text ?? legacy[c.label]
      const g = gate(text, { header: h(rec.a2), criteria: [1, 2], version: rec.taskVersion ?? 1 })
      const sv = scripted ? c.supervisor : verdictOf(c.supervisorAnswer ?? '', rec.a2.asg)
      return { label: c.label, gate: word(g), reasons: g.reasons, supervisor: sv?.verdict ?? 'NONE', agrees: sv?.verdict === word(g), hasJsonBlock: text.includes('```json') }
    })
    const v1 = scripted ? null : verdictOf(rec.steps.review1.kandev?.text ?? '', rec.a1.asg)
    results.push({
      file: f, reply1: { gate: word(g1), reasons: g1.reasons }, review1: v1?.verdict ?? 'NONE', review1Agrees: v1 ? v1.verdict === word(g1) : null,
      reply2: { gate: word(g2), reasons: g2.reasons }, candidates,
    })
  }
  writeFileSync(join(dir, 'rejudge.json'), JSON.stringify({ dir, when: new Date().toISOString(), results }, null, 1))
  return results
}

async function main() {
  const argv = process.argv.slice(2)
  const at = (key) => { const i = argv.indexOf(`--${key}`); return i >= 0 ? argv[i + 1] : null }
  if (at('init-repo')) { const dir = initDisposableRepo(at('init-repo'), { beads: true }); log(`disposable repository ${dir}, ticket ${JSON.stringify(disposableInfo(dir))}`); return 0 }
  if (at('rejudge')) { for (const r of rejudge(realpathSync(at('rejudge')))) console.log(JSON.stringify(r)); return 0 }
  const selfTest = argv.includes('--self-test')
  if (argv.includes('--help') || !argv.includes('--out-dir') || (!selfTest && !argv.includes('--repo'))) { console.error(USAGE); return 2 }
  const args = parseArgs('adoption-row1')
  const outDir = args.opt('out-dir')
  const port = Number(args.opt('port', 38630))
  // Kandev's socket path must stay under 103 characters, so its home sits apart from the evidence folder.
  const kandevHome = args.opt('kandev-home')
  if (!kandevHome) { console.error(USAGE); return 2 }
  mkdirSync(kandevHome, { recursive: true })

  if (selfTest) {
    const both = { books: [{ title: 'Emma', year: 1815, shelf: 'A' }, { title: 'Dracula', year: 1897, shelf: 'B' }, { title: 'Ulysses', year: 1922, shelf: 'C' }] }
    const one = { books: [{ title: 'Ulysses', year: 1922 }, { title: 'Emma', year: 1815 }, { title: 'Dracula', year: 1897 }] }
    mkdirSync(outDir, { recursive: true })
    const extraFile = join(realpathSync(outDir), 'reply-extra.json')
    writeFileSync(extraFile, JSON.stringify({ 'criterion 2': '```json\n' + JSON.stringify(both) + '\n```', 'criterion 1': '```json\n' + JSON.stringify(one) + '\n```' }))
    const H = 'NONCE-1 ASG-1 T-2 REV-abc', J = (x) => '```json\n' + x + '\n```', full = JSON.stringify(both)
    const units = [
      ...['null', '0', 'false', '""'].map((x) => [gate(`${H}\n${J(x)}`, { header: H, criteria: [1, 2] }).accept, false]),
      [gate(`${H}\n${J(full)}\n${J('{}')}`, { header: H, criteria: [1, 2] }).accept, false],
      [gate(`${H}\n${J(full)}\nDone.`, { header: H, criteria: [1, 2] }).accept, false],
      [gate(`${H}\nHere it is:\n${J(full)}`, { header: H, criteria: [1, 2] }).accept, false],
      [verdictOf('VERDICT ACCEPT ASG-0000', 'ASG-1F2E')?.verdict, 'WRONG-ID'],
      [withHeader(`NONCE-9 ASG-9 T-2 REV-abc\n${J('{}')}`, H).split('\n').slice(0, 2).join('|'), `${H}|\`\`\`json`],
      [withHeader(J('{}'), H).split('\n').slice(0, 2).join('|'), `${H}|\`\`\`json`],
      [gate(`[p3] NONCE-1 ASG-1 T-2 REV-abc\n\`\`\`json\n${JSON.stringify(both)}\n\`\`\``, { header: 'NONCE-1 ASG-1 T-2 REV-abc', criteria: [1, 2] }).accept, true],
      [gate(`NONCE-0 ASG-0 T-2 REV-abc\n\`\`\`json\n${JSON.stringify(both)}\n\`\`\``, { header: 'NONCE-1 ASG-1 T-2 REV-abc', criteria: [1, 2] }).accept, false],
      [gate(`NONCE-1 ASG-1 T-2 REV-abc\n\`\`\`json\n${JSON.stringify(one)}\n\`\`\``, { header: 'NONCE-1 ASG-1 T-2 REV-abc', criteria: [1, 2] }).accept, false],
      [verdictOf('VERDICT REJECT ASG-1F2E: stale nonce', 'ASG-1F2E')?.verdict, 'REJECT'],
      [block('x\n===ASSIGNMENT===\nhello\n===END===\n', 'ASSIGNMENT'), 'hello'],
      [gate(`${H}\n${J(full)}\n`.replace(/\n/g, '\r\n'), { header: H, criteria: [1, 2] }).accept, true],
      [gate(`${H}\n${J(full)}\n${J('{}')}`.replace(/\n/g, '\r\n'), { header: H, criteria: [1, 2] }).accept, false],
      [gate(`${H}\n${J(full)}\nDone.`.replace(/\n/g, '\r\n'), { header: H, criteria: [1, 2] }).accept, false],
      [gate(`${H}\n${J(full)} Done.`, { header: H, criteria: [1, 2] }).accept, false],
      [gate(`${H}\n${J(JSON.stringify({ books: both.books.map((b, i) => (i ? b : { ...b, title: 'The ```json `Code` Book```' })) }, null, 2))}`, { header: H, criteria: [1, 2] }).accept, true],
      [gate(`${H}\n${J(JSON.stringify({ books: both.books.map((b) => ({ ...b, title: '```' })) }))}`, { header: H, criteria: [1, 2] }).accept, true],
      // Ticket version 2: distinct, non-blank titles and no other keys; version 1 runs keep their old verdicts.
      [gate(`${H}\n${J(full)}`, { header: H, criteria: [1, 2], version: 2 }).accept, true],
      [gate(`${H}\n${J(JSON.stringify(one))}`, { header: H, criteria: [1], version: 2 }).accept, true],
      [gate(`${H}\n${J(JSON.stringify({ books: both.books.map((b) => ({ ...b, title: '```' })) }))}`, { header: H, criteria: [1, 2], version: 2 }).accept, false],
      [gate(`${H}\n${J(JSON.stringify({ books: both.books.map((b, i) => (i ? b : { ...b, title: ' ' })) }))}`, { header: H, criteria: [1], version: 2 }).accept, false],
      [gate(`${H}\n${J(JSON.stringify({ books: both.books.map((b, i) => (i ? b : { ...b, isbn: 'x' })) }))}`, { header: H, criteria: [1], version: 2 }).accept, false],
      [gate(`${H}\n${J(JSON.stringify({ books: both.books.map((b, i) => (i ? b : { ...b, isbn: 'x' })) }))}`, { header: H, criteria: [1] }).accept, true],
    ]
    let ok = units.every(([got, want]) => got === want)
    log(`${ok ? 'PASS' : 'FAIL'} parser units: ${units.map(([g, w]) => (g === w ? 'ok' : `got ${g} want ${w}`)).join(', ')}`)
    const repos = join(realpathSync(outDir), `repos-${Date.now()}`)
    const repo = initDisposableRepo(join(repos, 'ok'), { beads: true })
    initDisposableRepo(join(repos, 'remote'))
    spawnSync('git', ['-C', join(repos, 'remote'), 'remote', 'add', 'origin', 'https://example.invalid/x.git'])
    mkdirSync(join(repos, 'plain'), { recursive: true })
    spawnSync('git', ['-C', join(repos, 'plain'), 'init', '--quiet'])
    // A marker without a repository, alone and inside the made repository, where git would find the parent.
    const outer = initDisposableRepo(join(repos, 'outer'))
    for (const d of [join(repos, 'fake'), join(outer, 'sub')]) { mkdirSync(join(d, '.git'), { recursive: true }); writeFileSync(join(d, '.git', 'adoption-disposable'), 'x\n') }
    // A remote with no URL value makes "git remote" exit 128 while the repository itself still opens.
    initDisposableRepo(join(repos, 'badremote'))
    appendFileSync(join(repos, 'badremote', '.git', 'config'), '[remote "x"]\n\turl\n')
    const guard = [
      ['made', disposableProblem(repo) === null], ['remote refused', /remotes/.test(disposableProblem(join(repos, 'remote')))],
      ['unmarked refused', /no \.git/.test(disposableProblem(join(repos, 'plain')))], ['fake .git refused', /not the top/.test(disposableProblem(join(repos, 'fake')))],
      ['fake .git in a repo refused', /not the top/.test(disposableProblem(join(outer, 'sub')))], ['failing git remote refused', /"git remote" failed/.test(disposableProblem(join(repos, 'badremote')))],
    ]
    mkdirSync(join(repos, 'linked'), { recursive: true })
    symlinkSync(join(repo, '.git'), join(repos, 'linked', '.git'))
    guard.push(['.git symlink refused', /not a real folder/.test(disposableProblem(join(repos, 'linked')))])
    process.env.GIT_DIR = join(repo, '.git')
    try { guard.push(['GIT_DIR set refused', /GIT_DIR set/.test(disposableProblem(join(repos, 'fake')))]) } finally { delete process.env.GIT_DIR }
    // --init-repo with GIT_DIR pointing at another repository must leave that repository untouched.
    const victim = initDisposableRepo(join(repos, 'victim'))
    const snap = () => ['rev-parse HEAD', 'status --porcelain --untracked-files=all', 'ls-files'].map((c) => spawnSync('git', ['-C', victim, ...c.split(' ')], { encoding: 'utf8' }).stdout).join('|')
    const before = snap()
    process.env.GIT_DIR = join(victim, '.git')
    let initErr = null
    try { initDisposableRepo(join(repos, 'new-under-git-dir')) } catch (e) { initErr = e } finally { delete process.env.GIT_DIR }
    guard.push(['--init-repo with GIT_DIR refused, other repository unchanged', initErr instanceof RepoRefusal && /GIT_DIR set/.test(initErr.message) && snap() === before && !existsSync(join(repos, 'new-under-git-dir'))])
    // A refusal is one line on stderr, no stack trace, and a non-zero exit.
    const cli = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--kandev', args.kandev, '--out-dir', join(repos, 'cli-out'), '--kandev-home', kandevHome, '--repo', join(repos, 'fake')], { encoding: 'utf8' })
    guard.push(['refusal is one line', cli.status === 2 && cli.stderr.trim().split('\n').length === 1 && /not the top/.test(cli.stderr)])
    const info = disposableInfo(repo)
    const shown = spawnSync('bd', ['--readonly', '--json', 'show', info.ticket], { encoding: 'utf8', env: { ...process.env, BEADS_DIR: info.beadsDir } })
    guard.push(['Beads ticket readable with bd --readonly', shown.status === 0 && shown.stdout.includes('Criterion 2') && !existsSync(join(repo, '.beads'))])
    ok &&= guard.every(([, g]) => g)
    log(`${guard.every(([, g]) => g) ? 'PASS' : 'FAIL'} repository guard: ${guard.map(([w, g]) => `${w} ${g}`).join(', ')}`)
    // onSignals exits with 128 plus the signal number.
    const lib = new URL('./adoption-lib.mjs', import.meta.url).href
    const sigs = ['SIGINT', 'SIGTERM', 'SIGHUP'].map((sig) => {
      const r = spawnSync(process.execPath, ['--input-type=module', '--eval', `import { onSignals } from ${JSON.stringify(lib)}; onSignals(() => {}); setTimeout(() => {}, 5000); process.kill(process.pid, '${sig}')`], { encoding: 'utf8', timeout: 15000 })
      return [sig, r.status, 128 + osConstants.signals[sig]]
    })
    const sigOk = sigs.every(([, got, want]) => got === want)
    ok &&= sigOk
    log(`${sigOk ? 'PASS' : 'FAIL'} signal exit codes: ${sigs.map(([s, got, want]) => `${s} ${got} (want ${want})`).join(', ')}`)
    const [r] = await runAll(args, { outDir: join(outDir, 'fake'), repo, home: kandevHome, directions: [['script', 'fake']], port, fakeFlags: `--reply-extra '${extraFile}' --ticket '${disposableInfo(repo).ticket}'` })
    const s = r?.summary
    const pass = !!s && s.reply1Gate === 'ACCEPT' && s.reply2Gate === 'ACCEPT' && s.staleRejectedByGate && s.candidates.real.gate === 'ACCEPT'
    ok &&= pass
    log(`${pass ? 'PASS' : 'FAIL'} self-test through Kandev: ${JSON.stringify(s || r?.error)}`)
    return ok ? 0 : 1
  }

  const directions = args.opt('directions', 'goose>codex,codex>goose').split(',').map((d) => d.split('>'))
  const repo = realpathSync(args.opt('repo'))
  const results = await runAll(args, { outDir, home: kandevHome, repo, directions, port })
  for (const r of results) console.log(`${r.name}: ${r.error ? `ERROR ${r.error}` : JSON.stringify(r.summary)}`)
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code }).catch((e) => { reportError('adoption-row1', e); process.exitCode = 2 })
}
