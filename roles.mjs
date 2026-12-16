#!/usr/bin/env node
// For fleet.sh, one line per record: CFG key value, or ROLE name prompt tools cmd tools_flag bin provider.model prompt_style stand_down.

import { ConfigError, loadFleet } from './config.mjs'

// A brief sent as a user turn reads as "do this now"; without this line the pane starts working at spawn.
const STAND_DOWN =
  'This message is your standing role, not a task. Do not start work: reply with one line naming your role, then wait for instructions.'

const file = process.argv[2]
if (!file) {
  console.error('usage: roles.mjs <roles.yml> [providers.yml]')
  process.exit(2)
}

// Exit 2 tells fleet.sh the reason is already on stderr.
let fleet
try {
  fleet = loadFleet(file, process.argv[3] || undefined)
} catch (e) {
  if (!(e instanceof ConfigError)) throw e
  console.error(e.message)
  process.exit(2)
}

// Fields split on US, not tab: zsh's `read` collapses runs of IFS whitespace, so an empty field would shift every later one.
const US = '\x1f'
const out = []
out.push(['CFG', 'repo', fleet.repo].join(US))
out.push(['CFG', 'config_dir', fleet.config_dir].join(US))
for (const r of fleet.roles) {
  const { provider, model } = r
  // tools_flag absent means `tools:` cannot reach this provider, so do not promise the role a pre-approved list.
  const owned = r.tools && provider.tools_flag ? `Tools pre-approved for you: ${r.tools}.` : ''
  const full = [`ROLE: ${r.name}.`, r.prompt, owned, fleet.peer, provider.peer || '']
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  // Only {model} is inlined here: fleet.sh shell-quotes {prompt} {tools} {config_dir}, which may hold spaces or `;`.
  const fill = (s) => s.replaceAll('{model}', model)
  out.push(
    [
      'ROLE',
      r.name,
      full,
      r.tools,
      fill(provider.cmd),
      provider.tools_flag ? fill(provider.tools_flag) : '',
      provider.bin,
      `${provider.name}.${model}`,
      provider.prompt_style,
      provider.prompt_style === 'user' ? STAND_DOWN : '',
    ]
      // A US anywhere in a value would split it into two fields downstream.
      .map((f) => f.replaceAll(US, ' '))
      .join(US),
  )
}
process.stdout.write(out.join('\n') + '\n')
