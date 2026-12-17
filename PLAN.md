# MARKET REVIEW

Market review of multi-harness coding orchestration for afox

**Decision as of 5 December 2026. Run a product comparison before building the coordinator in [PLAN.md](PLAN.md).** Kandev's December 2 release already registers Claude Code, Codex, Devin, Gemini, Goose, OpenCode, and native GitHub Copilot. It has configurable workflow stages, agent-callable task tools, and tests for cancelling precisely the intended turn. Routa ships a coordinator, implementer, and independent verification role with explicit evidence requirements. Metaswarm combines Beads with cross-model review. Even revision-bound review has precedent in Orka. The earlier conclusion that afox could differentiate simply by adding roles and a review gate was too generous. [Kandev v0.106.0 registry](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/registry/registry.go) · [Routa v0.19.0](https://github.com/phodal/routa/blob/v0.19.0/README.md) · [Metaswarm](https://github.com/dsifry/metaswarm) · [Orka review-ledger tests](https://github.com/Dusttoo/orka/blob/main/tests/review-ledger.test.sh)

Afox's best product hypothesis is narrower: a small local coordinator for teams that want to choose their own harness and account per role, mix local and hosted inference deliberately, and prove that the _current_ revision passed their own Beads/Jira ticket policy. The user can watch or intervene in a native terminal, but the ticket survives closing that terminal. If an existing app can deliver this through configuration or a small extension, use it. If the remaining gap is the ticket policy, build that policy on top of a runtime.

**Scope and evidence.** I searched for direct competitors, installable CLI/MCP plugins, agent workspaces, orchestration runtimes, and provider guidance. I used directories for discovery, then checked upstream repositories and provider documentation. For the closest matches I inspected tagged source, role definitions, adapters, or tests. A tagged adapter shows that implementation shipped in that source release. I inspected the cited tests as source. Live comparative performance and credentialed runs remain unverified. Vendor capability lists describe upstream claims. The earlier afox review contains local Goose and Codex handshake evidence and isolated tmux observations. [Afox review](REVIEW.md) · [Shipped roster](config/roles.yml) · [Launcher](bin/fleet.sh)

## The closest substitutes

| Candidate                                            | What exists and how it compares with afox                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | What to decide in a pilot                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kandev** — local or self-hosted application        | Its released registry covers the entire target roster and distinguishes OpenCode from native Copilot. Users can select a different agent profile at each stage. The workflow engine can start or stop on stage events, and the project's MCP tools let agents create and message tasks. It distributes native Windows, macOS, and Linux builds. Afox currently creates a roster in tmux, and its shipped tester and reviewer need a relay across harnesses. [Tagged workflow guide](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/workflow-tips.md) · [Registry](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/registry/registry.go) · [Distribution](https://github.com/kdlbs/kandev/releases/tag/v0.106.0) | **First alternative to building.** Can a project encode afox's retest, finding disposition, fourth-cycle escalation, and Beads closure without maintaining a fork? Verify Goose really uses the allowed local backend, native Windows recovery works, and an operator can see any surviving child job. Kandev identifies its license as AGPLv3; distinguish adopting the app from incorporating its implementation. [License](https://github.com/kdlbs/kandev/blob/main/LICENSE) |
| **Routa** — workspace and delivery platform          | Its v0.19.0 delivery flow gives each stage an input and an output. The implementer records changed files, tests, and evidence per acceptance criterion. A separate verifier can reject the result. The tagged source includes both the verifier's definition and a server component that assembles evidence for a task. This goes materially further than afox's tester/reviewer prompts. [Tagged verifier](https://github.com/phodal/routa/blob/v0.19.0/resources/specialists/core/gate.yaml) · [Evidence implementation](https://github.com/phodal/routa/blob/v0.19.0/crates/routa-server/src/api/tasks/evidence.rs)                                                                                                                        | **Best comparison for policy.** Determine which transitions the runtime rejects mechanically and which depend on the specialist following its prompt. Try to close a task after changing the tested revision. Verify the exact Goose/Devin combination separately.                                                                                                                                                                                                               |
| **Augani/agent-orchestrator** — Codex plugin         | A Codex coordinator resolves eligible executors, dispatches bounded jobs to installed CLIs including Devin and OpenCode, keeps questions and review evidence locally, and documents per-profile model and budget differences. Its test module includes a detached custom-adapter job and a worker question/answer round trip. This is a direct alternative for someone who already works from Codex. [Plugin manifest](https://github.com/Augani/agent-orchestrator/blob/8d9b897c49500e8e1b54ec8028352544db95618d/plugins/agent-orchestrator/.codex-plugin/plugin.json) · [Job tests](https://github.com/Augani/agent-orchestrator/blob/8d9b897c49500e8e1b54ec8028352544db95618d/plugins/agent-orchestrator/tests/test_cli_agent_job.py)      | **Best plugin baseline for a Codex-led team.** The documented built-in profiles omit Goose, and the supervisory workflow is Codex-centered. Test the cost of adding Goose, changing supervisors, and recovering a job whose process ended ambiguously. [Profile matrix](https://github.com/Augani/agent-orchestrator#supported-profiles)                                                                                                                                         |
| **Pragmatic Orchestration / porch** — CLI and skills | A skill-capable host can delegate to external agents and steer a running job. The project documents independent review, waiting for any worker, durable continuation for selected harnesses, and a session-format evidence matrix. Gemini is listed as review-only. It explicitly calls Linux and Windows experimental and requires Git Bash for review/delegate on Windows. [Project and platform limits](https://github.com/CodeAlive-AI/pragmatic-orchestration) · [Session compatibility evidence](https://github.com/CodeAlive-AI/pragmatic-orchestration/blob/main/skills/pragmatic-orchestration/references/session-compatibility.md)                                                                                                  | **Best comparison for changing the lead harness and steering Devin.** Repeat the same task from two supervisors, then disconnect during a steer. Check which worker received it, whether it changed course, and how the client tells.                                                                                                                                                                                                                                            |
| **Orka** — ticket and review orchestration           | Orka's documented workflow uses one implementer per ticket, independent review, bounded repairs, and a mechanical merge guard. Its test suite explicitly rejects a review that cites CI evidence from another commit. It also distinguishes a repeat request for the same review from a second reviewer allocation. This is especially relevant to afox's Jira side. [Orka](https://github.com/Dusttoo/orka) · [Review-ledger tests](https://github.com/Dusttoo/orka/blob/main/tests/review-ledger.test.sh)                                                                                                                                                                                                                                   | **Best comparison for stale evidence and retry policy.** Afox's gate is local and can close a Beads ticket without a PR. Determine how much of Orka's policy can operate with a local snapshot, including uncommitted changes, and where GitHub/CI is essential.                                                                                                                                                                                                                 |
| **Metaswarm** — development workflow and skills      | Uses Beads for task state, assigns separate implementation and review jobs, and can call external Codex and Gemini CLIs. Its external-tools skill specifies limits on tools, health checks by role, and independent verification by the orchestrator. Beads-backed cross-model review already exists. [Project](https://github.com/dsifry/metaswarm) · [External-tool contract](https://github.com/dsifry/metaswarm/blob/main/skills/external-tools/SKILL.md)                                                                                                                                                                                                                                                                                 | **Best comparison for Beads adoption.** Try a one-ticket workflow and measure the setup, context, review cost, and human interventions. Verify native stop/resume independently of whether it can recover the _ticket_ from Beads.                                                                                                                                                                                                                                               |

### Two implementation details that change the comparison

**Cancellation has a target and a meaning.** Kandev's tests check that if turn B replaces turn A while a stop request for A is in flight, B keeps running. Its implementation can count an escalated, unacknowledged cancel as confirmed. acpx's conformance profile asks a different question: did an active prompt return a cancelled stop reason? Both behaviors can be useful. Afox should report _which_ observation it has: a harness acknowledgement, local process termination, and the state of external jobs. Put the successor-turn race into the first adapter test. [Kandev cancellation tests](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/orchestrator/cancel_turn_test.go) · [Cancellation implementation](https://github.com/kdlbs/kandev/blob/9566cb473a240e3aac7fe9f85aaf2055b79a3bc8/apps/backend/internal/orchestrator/cancel_turn.go) · [acpx conformance](https://github.com/openclaw/acpx/blob/main/conformance/spec/v1.md)

**A harness name in a dropdown is weak evidence.** The released Kandev Goose tests cover identifying the right binary, checking its ACP help, and constructing commands. The project separately documents which adapters it can update and which vendor binaries it can only observe. Afox can adopt that distinction immediately: record the CLI, adapter, and effective model separately, and publish results per operation. Add a real continuity test after an upgrade. An adapter flag declaring resume support cannot establish that the restored conversation contains the right ticket. [Goose adapter tests](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/goose_acp_test.go) · [Runtime update coverage](https://github.com/kdlbs/kandev/blob/main/docs/plans/agent-runtime-notifications/coverage.md)

## Other products worth borrowing from

| Product or component                                     | The useful idea                                                                                                                                                                                                                           | Fit and limits for afox                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **acpx**                                                 | A named ACP session has an identity independent of its live queue owner. The client documents cooperative cancellation, idle expiry, recovery, and a conformance suite with distinct mock and live-adapter expectations.                  | First component to evaluate if afox needs its own coordinator. Keep ticket policy above it. Run the tests on the actual installed harnesses and budget for live turns separately. [Sessions](https://github.com/openclaw/acpx/blob/main/docs/sessions.md) · [Conformance runner](https://github.com/openclaw/acpx/blob/main/conformance/README.md)                                                                                                                                                                                   |
| **AWS CLI Agent Orchestrator**                           | Supervisor-callable tools and a queued inbox. Delivery can wait while a worker has an approval dialog open. Its documentation now distinguishes tmux and Herdr backends, correcting the older impression that CAO only runs through tmux. | Good baseline for interactive CLIs. Distinguish safe submission from worker acceptance. Afox's held-worker test lost a ticket even though its text appeared on screen. [Inbox semantics](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/inbox-delivery.md)                                                                                                                                                                                                                                                         |
| **Microsoft Conductor and Ralph Orchestrator**           | Conductor declares routing, parallel steps, and model effort in versioned workflows. Ralph assigns responsibilities to event-driven roles and can block a loop waiting for a human answer.                                                | Put the fixed test/review transitions in a small policy file. Let a role publish a blocked event with a question. SDK provider support and a role loop each cover only part of the full CLI lifecycle. [Conductor](https://github.com/microsoft/conductor) · [Ralph](https://github.com/mikeyobrien/ralph-orchestrator)                                                                                                                                                                                                              |
| **OpenAI Symphony and Gas Town**                         | Symphony's specification reconciles running work against tracker state. Gas Town gives workers durable identities and attaches work through Beads even as conversations end.                                                              | Reconcile ticket, revision, and current owner on startup. Afox can use this in a one-ticket workflow without adopting Gas Town's operating structure. Symphony describes itself as an engineering preview. [Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md) · [Gas Town](https://github.com/gastownhall/gastown)                                                                                                                                                                                       |
| **Orchestrator.inc and Vibe Kanban**                     | Both connect task-specific workspaces to the diff and review. Orchestrator.inc sends CI failures or review comments back to the worker owning the branch. Vibe Kanban lets the reviewer send inline feedback to the agent.                | These are strong alternatives when a PR and human review drive delivery. Show an operator the exact diff, failing check, and responsible worker in one place. Orchestrator.inc is distinct from Augani's similarly named Codex plugin. [Orchestrator.inc](https://github.com/OrchestratorInc/agent-orchestrator) · [Vibe Kanban](https://github.com/BloopAI/vibe-kanban)                                                                                                                                                             |
| **PAL MCP / clink**                                      | One CLI can request an independent planner or reviewer in another CLI, in fresh context, and receive a compact result.                                                                                                                    | A lightweight alternative if the immediate need is simply “ask another harness for a review.” The project documents broad execution permissions in several presets. Read-only review needs an enforced profile. [clink tool](https://github.com/BeehiveInnovations/pal-mcp-server/blob/main/docs/tools/clink.md)                                                                                                                                                                                                                     |
| **Superpowers, Compound Engineering, and devsforge**     | Superpowers specifies fresh implementer context, task-level review, and a final branch review. Compound Engineering captures reusable lessons after review. Devsforge gives the planner and reviewer explicit deliverables.               | Borrow role inputs, evidence, and hand-back formats. Persist an approved project lesson separately from disposable chats. A skill running on multiple hosts does not establish that one host can stop or recover work in another. [Superpowers skill](https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/SKILL.md) · [Compound Engineering](https://github.com/EveryInc/compound-engineering-plugin) · [Devsforge planner](https://github.com/devsforge/orchestrator/blob/main/agents/task-planner.md) |
| **Devin Desktop and GitHub's third-party coding agents** | Devin Desktop already hosts third-party ACP agents. On GitHub a user can assign an issue to a supported agent, observe the session, and continue the work through a PR.                                                                   | These are credible adopt-now paths for a hosted UI or GitHub-centric team. Pilot the local-data policy, user-owned CLI credentials, and offline Goose requirement explicitly. [Devin Desktop](https://docs.devin.ai/desktop/acp) · [GitHub agent delegation](https://docs.github.com/en/copilot/concepts/agent-capabilities/about-agents/about-third-party-coding-agents)                                                                                                                                                            |
| **Overstory, Warren, and Coder AgentAPI**                | Overstory's SQLite mail and headless workers, Warren's separation of workspaces from runs, and AgentAPI's terminal-to-HTTP bridge are useful implementation history.                                                                      | Treat these as design references. Overstory's maintainers point to Warren; Warren also declares maintenance ended. Coder explicitly deprecates AgentAPI. Availability of a repository alone is a poor basis for a new dependency. [Overstory](https://github.com/jayminwest/overstory) · [Warren](https://github.com/jayminwest/warren) · [AgentAPI](https://github.com/coder/agentapi)                                                                                                                                              |

## What providers actually recommend

The providers are advising different products. Anthropic Managed Agents executes work on a managed service. Claude Code, Codex CLI, Copilot CLI, and Goose also offer delegation inside their own harnesses. SDKs such as Google's ADK let an application author define control flow. Afox can borrow the scheduling and evidence rules from all three settings. Each local harness still needs to demonstrate the operations afox advertises.

| Provider guidance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Implication for afox                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Anthropic Managed Agents offers three distinct modes.** A primary agent can consult an advisor, delegate to a specialist thread it can revisit, or generate a background workflow program that runs agents in phases and combines their outputs. Dynamic-run threads are archived by the end of the run and cannot receive follow-up questions from the primary agent. A session budget can include workflow runs. [Dynamic workflows](https://platform.claude.com/docs/en/managed-agents/multiagent-orchestration#dynamic-workflows)                                                                      | Give the scheduler an explicit choice. Use a short consultation for a design judgment, a named worker for a developer who will receive fixes, and a bounded background run for independent, read-only checks. Keep the supervisor available while a batch runs. Persist run ID, phases, outputs, and budget. A generated plan may propose steps; the coordinator still enforces capabilities and the final ticket gate. |
| **Anthropic's Claude Code guidance favors teams when teammates benefit from communicating.** Its examples include parallel review and competing hypotheses. Its team feature has documented session resumption and shutdown limitations. Anthropic's research-system report also cautions that coding often has less independent parallel work than research. [Claude Code teams](https://code.claude.com/docs/en/agent-teams) · [Research-system findings](https://www.anthropic.com/research/multi-agent-research-system)                                                                                  | Enable a native team inside one assignment when its benefit is clear. Count descendants and their spend where observable. Offer a single-worker path when the harness cannot expose enough evidence, and avoid starting five sessions for a small fix.                                                                                                                                                                  |
| **OpenAI separates a manager calling specialists from a handoff that transfers conversational control.** The Agents SDK also distinguishes model-decided routing from routing in code. Codex recommends starting parallelism with read-heavy work and warns about conflicting writes. [Agents SDK orchestration](https://openai.github.io/openai-agents-python/multi_agent/) · [Manager and handoff patterns](https://openai.github.io/openai-agents-python/beta/agents/) · [Codex subagents](https://developers.openai.com/codex/subagents)                                                                 | Use manager-style delegation for normal tickets so the supervisor remains accountable to the user. Record ownership transfer as its own event. Make selecting specialist expertise a model decision and accepting a tested revision a deterministic decision.                                                                                                                                                           |
| **Google ADK provides sequential stages, parallel fan-out and aggregation, and bounded review/refinement loops.** Named outputs give downstream stages a defined input. Its examples distinguish predetermined order from an LLM dynamically dispatching to a specialist. [Google&#39;s guide to eight orchestration patterns](https://developers.googleblog.com/en/developers-guide-to-multi-agent-patterns-in-adk/)                                                                                                                                                                                        | Pass versioned artifacts between stages: acceptance criteria, snapshot, tester verdict, findings, and disposition. Parallel reviewers can each write a separate result. A join step identifies disagreements, missing evidence, and the decision owner.                                                                                                                                                                 |
| **Cognition highlights conflicting implicit decisions.** Its context-engineering essay explains why independent writers with partial context diverge. Its later Devin Fusion design pairs a stronger lead with a lower-cost sidekick that has its own context and tools. These describe different task structures. [Context engineering](https://cognition.com/blog/dont-build-multi-agents) · [Devin Fusion](https://cognition.com/blog/devin-fusion)                                                                                                                                                       | Delegate bounded, independently checkable work. Include the relevant design decisions and interfaces in the brief, alongside the revision. Keep a single writer for coupled edits. Compare a cheaper helper against a single-agent baseline using accepted outcomes and total cost.                                                                                                                                     |
| **GitHub Copilot fleet mode analyzes dependencies and can delegate selectively.** Its primary agent decides whether a prompt can be broken down and can parallelize independent tasks. Microsoft also describes mixing sequential, concurrent, and human-review patterns within the same workflow. [GitHub fleet guidance](https://docs.github.com/en/copilot/concepts/agent-capabilities/choosing-and-delegating-agent-work/delegating-and-parallelizing-work-with-agents) · [Microsoft orchestration patterns](https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/ai-agent-design-patterns/) | Treat the roster as a catalog. Present the proposed work split, which roles will start, which data they receive, and which dependency unlocks each. A design-only request should finish even when the unused tester CLI is missing.                                                                                                                                                                                     |
| **Goose distinguishes reusable instructions from starting a subagent.** It supports role instructions in the current conversation and recipes with parameterized subrecipes. Independent subrecipes can run in parallel. [Custom agents](https://github.com/aaif-goose/goose/blob/main/documentation/docs/guides/context-engineering/custom-agents.md) · [Subrecipes](https://github.com/aaif-goose/goose/blob/main/documentation/docs/guides/recipes/subrecipes.md)                                                                                                                                         | A role contract can be applied without allocating a new process. A worker can load a project-specific test guide in place. Start an independent session when separate evidence, authority, context, or model choice warrants it.                                                                                                                                                                                        |

**A concrete execution choice.** For a change to an authentication API, give one developer the agreed interface, relevant decisions, and exclusive write ownership. Once a snapshot exists, a batch can inspect callers and test coverage in parallel. Keep a named reviewer if findings will need discussion. If a specialist only needs to answer whether a migration is backward-compatible, request a bounded consultation. Preserve the final test and independent review as required transitions. A supervisor can change the work split while the coordinator enforces the gate. That combines provider guidance without assuming every CLI implements vendor-native budgets, child visibility, or resume.

**An important limit of the managed analogy.** Anthropic distinguishes predefined agents with their own tools from inline agents which inherit the primary agent’s tool surface. Referenced agent definitions are versioned. For afox, pin the role and permission profile when dispatching a ticket. A supervisor may choose a narrower read-only helper dynamically. Granting it a different account, write access, or a hosted backend requires a separate policy decision. Archiving a thread and deleting its retained history should also be distinct operator-visible outcomes. [Agent definitions and MCP scope](https://platform.claude.com/docs/en/managed-agents/multiagent-orchestration#connect-agents-to-mcp-servers)

## Which ideas to take first

1. **Start with a working product baseline.** Configure one Kandev workflow before implementing a new scheduler. Use Routa's acceptance-criterion evidence and Orka's stale-review fixture to define what “done” means. If only Beads closure or the fourth-cycle rule is missing, measure the size of that extension.
2. **Publish a capability table per installed version.** Separate binary discovery, authentication readiness, supported transport, ability to accept work, true session restoration, and child cancellation. Distinguish vendor-managed binaries from packages afox can pin. Label a terminal-only result as operator-observed. The ACP registry itself validates authentication handshake behavior, a much narrower claim than end-to-end delegation. [ACP registry checks](https://github.com/agentclientprotocol/registry)
3. **Make assignment and verification different receipts.** Attach a stable ticket attempt, worker ID, turn ID, and revision to commands. Show submission, worker acceptance, and the independently observed outcome. On restart, reconcile before retrying. Rate limits, approval prompts, and dead terminals need different recovery actions.
4. **Separate short-lived conversations from durable decisions.** Put rationale, acceptance criteria, approved scope changes, and evidence references in the ticket attempt. Let roles read the smallest relevant brief. Record whether each harness really supports an ephemeral conversation, whether it writes memory elsewhere, and whether a policy forbids sending context to a hosted model.
5. **Keep the economics observable.** Record worker starts, billed turns, reported usage, unmeasured usage, and human interventions. Charge retries and native descendants to the ticket where possible. Measure cost per accepted change and time to resolution. A model's price or the number of open panes predicts neither on its own.

## A pilot that can change the decision

Run **Kandev**, **one plugin path** (Augani if Codex must lead, porch if the lead must be interchangeable), and **afox's proposed thin adapter over acpx** against the same disposable repository. Use Routa and Orka as policy references. Pin candidate, adapter, and CLI versions. Start with native Windows because it is a project constraint, then repeat the decisive cases on macOS and Linux. Record manual interventions and any patches needed beside each result.

| Scenario                                                       | Passing evidence                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| A design request with the tester missing                       | Output produced with zero unused worker sessions or chat histories, and the effective local/hosted route recorded.                               |
| A cold Goose worker receives a Codex assignment                | Recipient returns the assignment nonce with worker and ticket-attempt identity. Repeat from the opposite supervisor. Count manual relays.        |
| Stop arrives as one turn ends and the next begins              | The successor runs untouched. The record distinguishes acknowledged cancellation, forced termination, and a surviving tool job.                  |
| Coordinator restarts after delivery but before acknowledgement | One accepted assignment, or a visible ambiguous state awaiting reconciliation. No duplicate paid turn or write.                                  |
| Developer changes the revision after TESTER passes             | The old evidence cannot close the ticket. Findings have dispositions, retest runs, and the fourth failed cycle routes to ARCHITECT.              |
| One adapter changes version, then the UI disconnects           | The affected capability loses verified status until probed. The operator can reconnect and identify the same ticket, worker, and remaining work. |

**Decision rule.** Adopt an existing product if it passes the required operations under the project's account, privacy, and platform constraints. Add a small afox policy integration if transport passes and the gaps are specific to ticket closure. Build a headless coordinator only for gaps reproduced in that comparison. Record total operator time, unsupported operations, and cost alongside successes. One counterexample involving lost work, unintended cloud routing, or stale approval is more informative than a long feature list.

# OTHER ORCHESTRATORS

Compiled 2026-12-05 in a separate supervisor session.

It started from one question: _is there a previous conversation about finding a good way to set up an agent as orchestrator of other agents?_ Three things were examined: your past sessions, the marketplace comparison from 2026-11-28, and two more candidates you pointed to (`devsforge/orchestrator` on GitHub and your own afox checkout, `<repo>`).

Ratings use **Yes / Partial / No / Unknown**. They come from reading files, not from running the tools, unless a line says otherwise.

## Summary

1. **There is a previous conversation.** An earlier session (2026-11-28) searched the skill marketplaces and compared the top 5 orchestration skills. None covered all five of your requirements. It recommended building a custom `/orchestrate` skill and offered to draft it. No answer is recorded, and no such skill exists on disk: nothing named `*orchestrat*` under `~/.claude/plugins`, `~/.claude/skills` or the local code folder, and `settings.json` enables no plugins.
2. **In practice you start an orchestrator with a plain prompt**, not a skill, as several sessions in other projects did, as well as this session. The most developed of them used the built-in primitives (`Agent`, `SendMessage`, `ListAgents`, `TaskStop`, `Monitor`) and was continued from a summary twice after running out of context.
3. **`devsforge/orchestrator` is a poor fit.** It is a spec-to-app pipeline for new TypeScript web apps, not an orchestrator role. Its orchestrator can write code, every agent is pinned to one older model, and it has no effort setting and no agent lifecycle. It has three ideas worth borrowing.
4. **`afox` is the closest so far, but it is a different architecture.** It is a tmux fleet of five long-lived agent sessions on different providers. Strong: per-role provider and model, and verified peer messaging between Claude panes. Weak: enforcement (prompt only), effort (none), per-agent close and reactivate (whole fleet only), and Windows maturity (port in progress).
5. **Recommendation:** build a custom `/orchestrate` skill for delegation inside one conversation, and keep afox for a visible, long-lived team. Ingredients are in section 7. Whether to draft it is still undecided.

## 1. What you asked for

From the 2026-11-28 session, paraphrased: an `/orchestrate` skill (any name) that defines the agent as a pure orchestrator which starts sub-agents with the right model and effort combination, manages them, closes or reactivates them, and helps them communicate and coordinate.

Everything below is scored against these five requirements:

| #   | Requirement        | Meaning                                                       |
| --- | ------------------ | ------------------------------------------------------------- |
| 1   | Pure orchestrator  | Delegates only, never implements                              |
| 2   | Model / effort     | Starts sub-agents with the right model and effort combination |
| 3   | Close / reactivate | Manages sub-agents, closes or reactivates them                |
| 4   | Communication      | Helps sub-agents communicate                                  |
| 5   | Coordination       | Sequences, parallelizes, gates and recovers their work        |

## 2. Previous conversations

Transcripts live under `~/.claude/projects/<project>/<session>.jsonl`. I searched the messages you typed, by keyword (orchestrat, boss, delegate, sub-agent, fork).

The sources were past local session transcripts: the 2026-11-28 session that ran the marketplace comparison (the source of section 3), and about five sessions in other, unrelated projects, dated 2026-11-02 to 2026-12-05, where an agent named ORCHESTRATOR or BOSS was set up by a plain prompt to delegate work to sub-agents. Only the most developed of those was read beyond its opening messages.

### What the most developed orchestrator session shows

Its opening prompt declared the agent an orchestrator that only delegates to sub-agents, then asked it to start one sub-agent to write a concise `AGENTS.md` (under 200 lines) and a second to write a more verbose `DEVLOG.md` (status, pitfalls, build notes) for that project.

A later prompt named two agents with different jobs: Agent A to plan a reorganization as a markdown table first, and Agent B, a fast agent fanning out to many cheaper sub-agents in parallel, to check names and categories against the web in batches.

What the transcript shows:

- **Built-in primitives were used.** The continuation summaries list `Agent`, `SendMessage`, `ListAgents`, `TaskStop` and `Monitor` among the tools used. You resumed a stopped sub-agent in plain words. Sub-agents reported back as `[Subagent hand-back]` messages.
- **Work delivered:** `AGENTS.md` (181 lines at the sub-agent's last check, limit 200), `DEVLOG.md` (165 lines), and several follow-up tasks delegated the same way.
- **Context limit:** the session was continued from a summary twice.

## 3. Marketplace comparison (2026-11-28)

Source: the 2026-11-28 session. Sub-agents read the actual SKILL.md files of about 12 candidates against the same rubric. These ratings were **not re-verified today**. Star and install counts are as shown when fetched.

None covered all five requirements. The closest was `Zihao-Wu06/claude-code-orchestrate`, strong on everything except close and reactivate.

| #   | Skill                                                      | Pure orchestrator                                                                                        | Model / effort                                                                                                                                                           | Close / reactivate                                                                                                                                               | Communication                                                                                                                          | Coordination                                                                                                        | Evidence                                                                                 | Popularity, license                                                             |
| --- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 1   | **Zihao-Wu06 / claude-code-orchestrate**                   | Partial: "You do not do the heavy lifting yourself", but trivial work is allowed and it keeps Write/Edit | Yes: first-match routing table (Opus deep reasoning, Sonnet fast work, Haiku read-only scout). Says Claude agents have no effort knob, only the optional Codex peer does | Partial: `run_in_background`, status codes (DONE / BLOCKED / NEEDS_CONTEXT), re-dispatch at the same tier. No SendMessage, resume or shutdown                    | Yes: everything routes through the orchestrator, returns capped at 20 lines with `path:line` anchors, bulk data as files, a run ledger | Yes: escalation ladder, ambiguity gate of at most 3 questions, verification tiers, worktree isolation, budget modes | Full SKILL.md read                                                                       | 5 stars, CC BY-NC 4.0                                                           |
| 2   | **oaustegard / agent-routing** (`ai-and-reasoning` plugin) | No: assumes you already have an orchestrator                                                             | Yes, the best of the five: Haiku for extraction and checkable edits, escalate to Sonnet after two failures, effort levels measured per model                             | Partial: resume a sub-agent for a quick retry, start a fresh one after a longer gap (5-minute cache). Notes SendMessage cannot change effort. Nothing on closing | Partial: "subagents inherit nothing", so every brief is serialized; a retry passes the diff and test output                            | Partial: the verifier, never the worker, decides escalation. Fan-out barely covered                                 | Full (570 lines)                                                                         | 375 stars, last commit Nov 2026                                                 |
| 3   | **haowjy / orchestrate**                                   | Yes: "You are a supervisor... NEVER write implementation code yourself", read-only tool profile          | Partial: effort via `--variant`, mapped per harness. Model choice delegated to an external guidance file that was not read                                               | Partial: `continue @latest`, `retry @last-failed`. No close                                                                                                      | Yes: per-run folders with `report.md` and file lists                                                                                   | Yes: implement, review fan-out, evaluate, rework; escalates after 3 failed rework cycles                            | Full. Shell scripts launching the claude, codex and opencode CLIs, not Claude Code tools | 19 stars, MIT. Maintenance score 1/10, hooks path error on a recent Claude Code |
| 4   | **EveryInc / orchestrating-swarms**                        | None visible                                                                                             | None visible                                                                                                                                                             | Yes: spawn with `team_name`, `shutdown_request` message type. No resume seen                                                                                     | Yes: per-agent inbox files, shared task files with dependencies                                                                        | Partial: task dependencies only, from the part seen                                                                 | Opening only (provisional). Native teams and Task system                                 | 444 installs, repo 26.3k stars                                                  |
| 5   | **Yeachan-Heo / oh-my-claudecode `orchestrate`**           | Partial: "NEVER START IMPLEMENTING, UNLESS USER WANTS YOU TO", "never work alone"                        | Unknown                                                                                                                                                                  | Unknown                                                                                                                                                          | Unknown                                                                                                                                | Partial: parallel background agents                                                                                 | Opening only                                                                             | Repo 41.1k stars, MIT; this skill 25 installs                                   |

### How it was decided

Requirements were weighted in this order: pure-orchestrator role, model and effort, lifecycle (close and reactivate), communication, coordination, then fit with Claude Code, evidence and maintenance.

- **Zihao ranks first:** the only one that is full text, Claude-native, and strong on role, model routing, communication and coordination. Against it: no close or reactivate, and a non-commercial license.
- **oaustegard second:** best model and effort guidance and the best maintained, but not an orchestrator definition.
- **haowjy:** strictest role definition and a good review loop, but shell-based and looks abandoned.
- **EveryInc:** the only one with real close and message mechanics, but only the introduction was seen, and its upstream file path returned 404, so the repo may have moved it.
- **oh-my-claudecode:** a good "never implement" line, rest not visible. The 41.1k stars belong to the whole framework, not this skill.

### Also checked and ruled out

| Skill                            | Why not                                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| mrclrchtr / agent-orchestrator   | Strictest rule ("never implement changes directly") plus a two-stage review, but only its opening was seen and the source repo no longer has the file |
| dkritarth / orchestrate          | Built for T3 Code, with a cross-provider route table. Not Claude Code                                                                                 |
| pietz / orchestrator             | Only 37 lines, generic, no model table                                                                                                                |
| curiositech (erichowens listing) | 214 installs and 277 stars, but no "don't implement" rule and no model or effort guidance                                                             |
| stablyai / orca                  | A stub that loads the real guide from an external Orca program                                                                                        |
| jwilger / orchestration          | Removed upstream (absorbed into its `tdd` skill)                                                                                                      |

### Gaps in that evidence

- The skillsmp.com pages for psycoder-sup `orchestrate` and reinamaccredy `orchestrator-only` returned 403 and were not read.
- The ratings come from sub-agent reports; the session had not opened the files itself.

### Recommendation given in that session

Build a custom skill rather than install any of these as they are: role and coordination from Zihao, model and effort tables from oaustegard, lifecycle and messaging from the native primitives (`SendMessage` to resume, `shutdown_request` to close). The session ended by asking whether to draft it as `/orchestrate` or to install Zihao's skill first and test it. There is no recorded answer.

## 4. devsforge/orchestrator (checked 2026-12-05)

`https://github.com/devsforge/orchestrator`, "Autonomous Development System for Claude Code".

**Repo facts:** owner `devsforge` (an organization); created 2026-01-12; last push 2026-03-14; 39 stars, 6 forks, 0 open issues; TypeScript; plugin version 0.1.0; snapshot read was commit `a4cbcf2`. Install: `/plugin marketplace add devsforge/orchestrator`, then `/plugin install orchestrator@devsforge-orchestrator`. Commands: `/orchestrator:start`, `continue`, `status`, `tasks`, `pause`, `resume`, `rollback`, `help`. State lives in `.claude/orchestrator/` (spec, plan, state, checkpoints). Defaults: `autonomyLevel` high, `checkpointFrequency` 5, `autoCommit` true, `maxParallelTasks` 3, `maxRetries` 3.

**What it is:** a pipeline that turns an idea into a TypeScript web app: spec, architecture, atomic tasks, implementation loop with quality gates, testing, deployment. It has an orchestrator agent plus 12 specialists. It is not a general orchestrator role or skill.

| Requirement        | Rating  | Evidence                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure orchestrator  | No      | The orchestrator agent has Write, Edit and Bash. `continue.md` routes `setup-*` and `init-*` tasks to the orchestrator itself and has it run `npm install` and `git add -A` plus `git commit`. None of its six "Important Rules" forbids implementing.                                                                                                                                        |
| Model / effort     | No      | All 13 agents are pinned to `claude-opus-4-5-20251101` in frontmatter, which predates the Claude 5 models (not checked whether that ID still resolves). The orchestrator's delegation table says Sonnet for 11 of 12 specialists, the README and `CLAUDE.md` say Opus for all, and `continue.md`'s delegation calls pass no model, so the pin applies as written. No effort setting anywhere. |
| Close / reactivate | No      | No SendMessage, shutdown, background-run or resume handling (grepped). It pauses, resumes and rolls back the project through on-disk checkpoints. Each task gets a fresh sub-agent.                                                                                                                                                                                                           |
| Communication      | Partial | Hub and spoke only: prompt in, final report out, shared state files. No agent-to-agent messaging.                                                                                                                                                                                                                                                                                             |
| Coordination       | Yes     | Dependency- and priority-aware task picking; up to 3 parallel tasks with an output-file conflict check; 3 attempts, then the task is BLOCKED while independent work continues; checkpoints every 5 tasks; a `.pause` file.                                                                                                                                                                    |

**Other findings**

- **Hard-wired stack.** Quality gates are `tsc`, `eslint` and `npm test`. The agents and skills assume React 19, Hono, Drizzle, Postgres and Vitest.
- **Immature.** v0.1.0, no tests in the repo, and the README lists a `scripts/quality/` folder that is not in the repo. `package.json`, `plugin.json` and `marketplace.json` say MIT, but there is no LICENSE file and GitHub detects no license.
- **Hooks are harmless but mostly inert.** They run in every session once the plugin is enabled (Write/Edit before and after, `Task` after, Stop). They only touch `.claude/orchestrator/` state or format a file just written, and nothing network-related appears in them. As read, `pre-write.js` and `post-write.js` take their input from `argv[2]`, while Claude Code sends hook input as JSON on stdin, so they would exit at the first check. The protected-files block also exits with code 1, where only exit code 2 blocks. So the "protected files" safeguard probably does nothing. Not run to confirm.
- **`autoCommit` defaults to true** and commits with `git add -A`.
- **Tool name, unverified.** Agent frontmatter and the hook matcher use `Task`; the tool is called `Agent` in your sessions. Not checked whether `Task` still works as an alias.

**Worth borrowing**

1. A task ledger on disk (status, dependencies, attempts) that survives context compaction.
2. A dependency and file-conflict check before running tasks in parallel.
3. A retry cap that parks a task as BLOCKED instead of stopping everything, plus a pause flag file.

**What was read:** README, `CLAUDE.md`, `agents/orchestrator.md`, `commands/continue.md`, `hooks.json`, `plugin.json`, `marketplace.json` and all four hook scripts. The whole repo was grepped for effort, SendMessage, shutdown, reactivate, run_in_background, subagent_type, isolation and worktree, and for every agent's `model:` and `tools:` lines. **Not read:** the other commands, the 12 specialist agent bodies, the skills, the templates, `scripts/core/*`. Not installed, not run.

## 5. afox (checked 2026-12-05)

`<repo>`, "Agent Fleet Orchestration multipleXer".

**What it is:** a zsh + tmux launcher (`bin/fleet.sh`, `src/config/roles.mjs`, `config/roles.yml`, `config/providers.yml`) that starts one pane per role, each pane a full agent session. Goal per the README: implement Epic-level features or whole applications with differentiated roles from different providers. Issue tracking is Beads internally and Jira externally.

It looks like your own project, built on a Mac first (the README discusses swapped Cmd/Ctrl, a work-order file uses a Mac path, ticket `afox-2cq` reconciles the Mac's Beads database) and now being ported to Windows without WSL, using MSYS2. By file date the last edits were Sep 21-22. Git history could not be read (git commands against the folder were denied).

### Roles as configured (`config/roles.yml`)

| Role         | provider.model        | Pre-approved tools                              | Brief, summarized                                                                                                         |
| ------------ | --------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| ORCHESTRATOR | `claude.sonnet`       | `mcp__jira`                                     | Owns breakdown, sequencing, delegation, monitoring. Runs `node bin/board.mjs` and shows the ticket list. "Do not write code." |
| ARCHITECT    | `claude.fable`        | `mcp__serena`, `mcp__jira`                      | Owns design and trade-offs. Does not implement.                                                                           |
| DEVELOPER    | `claude.opus`         | `mcp__serena`, `mcp__mysql`                     | Owns implementation. Follows the ARCHITECT plan. Never self-approves.                                                     |
| TESTER       | `devin.swe`           | `mcp__browser`, `mcp__cloudwatch`, `mcp__mysql` | Verifies against the running system. Does not fix; hands back to DEVELOPER.                                               |
| REVIEWER     | `codex.gpt-5.6-terra` | `mcp__github`, `mcp__sonarcloud`, `mcp__serena` | Correctness review. Messages DEVELOPER directly. Does not fix.                                                            |

`tools:` only reaches Claude panes. No other provider defines a tools flag.

### Providers (`config/providers.yml`)

| Provider                   | How the brief arrives              | Wakes up idle | Notes                                                                                      |
| -------------------------- | ---------------------------------- | ------------- | ------------------------------------------------------------------------------------------ |
| `claude`                   | `--append-system-prompt` (system)  | Yes           | Takes `--name <ROLE>` and `--session-id`, which make peer messaging and cost tracking work |
| `codex`                    | positional prompt (user)           | No, held      | No system-prompt or allowed-tools flag                                                     |
| `devin`                    | prompt after a literal `--` (user) | No, held      | `--agent-config` deliberately unused: it validates input and then ignores it               |
| `gemini`                   | `--prompt-interactive` (user)      | No, held      | `--allowed-tools` left unwired                                                             |
| `copilot` (via `opencode`) | `--prompt` (user)                  | No, held      | Model ids depend on the account                                                            |
| `goose`                    | `--system` (system)                | Yes           | Local, on ollama. `--system` verified 2026-09-18                                           |

Panes whose provider has no system-prompt channel start under `src/fleet/hold.sh`: the provider process does not exist until you press Enter in the pane or run `fleet --release`. `FLEET_HOLD=user`, `all` or `off` picks which panes are held (default `user`).

### Against the five requirements

| Requirement        | Rating                               | Evidence                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure orchestrator  | Partial (prompt only)                | ORCHESTRATOR is told not to write code and to route work through the chain. The README says permissions are prompt-enforced: `tools:` pre-approves and restricts nothing.                                                                                                                                                                |
| Model / effort     | Partial                              | Each role takes one `<provider>.<model>` across six providers, validated before any pane starts. Launch commands pass `--model` and have no effort setting. Roles and models are fixed when the fleet starts, so the orchestrator cannot pick a model per task.                                                                          |
| Close / reactivate | Partial                              | `fleet` tears down and rebuilds the whole window. Held panes wake on Enter or `fleet --release` (the README records this as observed). The README decides that ORCHESTRATOR respawns DEVELOPER, TESTER and REVIEWER per ticket, but `bin/fleet.sh` has no per-role respawn.                                                                  |
| Communication      | Yes, Claude panes only               | `--name <ROLE>` makes `ListAgents` and `SendMessage` reach peers by role. Observed 2026-09-15 per the README: ORCHESTRATOR messaged DEVELOPER and the message arrived. A message lands at a turn boundary, not mid-generation. Other providers need `tmux send-keys` and `capture-pane`.                                                 |
| Coordination       | Partial: designed, build unconfirmed | `config/roles.yml` encodes the sequence (TESTER, then REVIEWER). The README specifies a merge gate: test, review, DEVELOPER triages each finding, retest, and after three failed cycles the fourth goes to ARCHITECT. Its build tickets (`afox-99q`, `afox-2fc`) are not in this repo's Beads export, so I cannot tell whether the gate exists. |

### Other capabilities

- **Cost tracking:** `src/cost/cost.mjs` reads each provider's own session logs (a provider that writes no token counts shows as unmeasured, not zero). Pane borders show spend. `FLEET_BUDGET_USD` warns at 80% and stops the pane's agent at 100%. `config/prices.yml` has Claude rates only. Not run by me.
- **Dry run:** `FLEET_DRY_RUN=1 ./bin/fleet.sh` prints each pane's composed command and spawns nothing. It proves the command, not the behavior.
- **Profiles:** `FLEET_ROLES=<file>` picks a roles file. `config/roles.local.yml` puts all five roles on goose with ollama `qwen3:8b` (zero spend). It was sized for an RTX 5070 Laptop with 8 GB VRAM, which matches this laptop.
- **Active listening:** the README records a run where DEVELOPER took a peer's mid-task message, replied, declined to cancel its running task, then finished it. Its conclusion: no build needed for Claude panes; the limits are the turn boundary and Claude-only reach.
- **Rules written into the repo:** "Do not run `fleet` unprompted" (it spawns N billable sessions), and "Nothing here is proven by reading it": a claim is real only after it is observed.
- **Skills in `.agents/skills`:** `fleet` (status, spawn, msg, kill, doctor), `role` (add, edit, remove, review roles), `beads`.

### Inconsistencies in the repo

- The README's comparison row says agent-to-agent comms are unverified; later sections say "Met 2026-09-15".
- The README says cost monitoring is "Not met" (spec 9), but `bin/fleet.sh` and `src/cost/cost.mjs` implement `--cost` and the budget stop.
- `.agents/skills/fleet/SKILL.md` says peer messaging "is unverified (see README)".
- The README's example table and `config/roles.yml` disagree on models: README has ORCHESTRATOR on Opus, DEVELOPER on Sonnet and REVIEWER on `codex.gpt-5.6-sol`; `config/roles.yml` has Sonnet, Opus and `gpt-5.6-terra`. `config/roles.yml` is what runs.
- `config/providers.yml` marks goose `--system` verified, but ticket `afox-m1z` ("goose --system is a real system-prompt channel") is still open.
- Ticket ids named in the README and the work-order prompt (`afox-99q`, `afox-2fc`, `afox-3u9.x`) have zero hits in `.beads/issues.jsonl`.

### Beads tickets in this repo (18: 9 closed, 7 open, 2 in progress)

| Id         | State       | Priority | Title                                                     |
| ---------- | ----------- | -------- | --------------------------------------------------------- |
| `afox-r0s` | in progress | P1       | Run afox on Windows without WSL                           |
| `afox-899` | in progress | P1       | Platform setup scripts                                    |
| `afox-uvj` | open        | P0       | Windows 11 prerequisites for afox                         |
| `afox-2cq` | open        | P1       | Reconcile the Mac's Beads database into the repo          |
| `afox-bke` | open        | P2       | Repository structure: modules and domain boundaries       |
| `afox-e91` | open        | P2       | Concurrent `bin/fleet.sh` runs corrupt the window             |
| `afox-pqw` | open        | P2       | Types for afox config: zod schemas over JSON              |
| `afox-m1z` | open        | P3       | goose `--system` is a real system-prompt channel          |
| `afox-wbv` | open        | P3       | tmux pane borders are indistinguishable from pane content |

The nine closed tickets are mostly Windows fixes (CRLF checkout, path form, doubled drive letter, `uuidgen` replaced by node), `.env` overriding caller-set `FLEET_` variables, a silent `bin/fleet.sh` abort, Beads on Windows, and the local test profile.

### State on this machine

- MSYS2 is at `<msys2>` with `tmux.exe` and `zsh.exe`. tmux is not on the Git Bash PATH (it lives inside MSYS2). WSL is not installed.
- The launcher files `fleet`, `fleet.cmd` and `fleet-launch.sh` are in `~/.local/bin` (PATH not checked).
- `.env` has a `FLEET_ROLES` line; I did not print the file. `setup/windows.sh` sets it to the bare name `roles.local.yml`, looked up in `config/` (zero spend), when absent, so a bare `fleet` is probably free. Confirm with `FLEET_DRY_RUN=1` before running.
- Provider CLIs on the Git Bash PATH: `claude`, `codex`, `goose`, `bd`, `node` yes; `devin`, `gemini`, `opencode` no. `config/roles.yml` needs `devin` for TESTER, so `bin/fleet.sh` should stop before spawning anything. The local profile needs only goose.
- Ollama has `qwen3:8b` pulled (5.2 GB). **My `ollama list` check started the Ollama app**, and `ollama app.exe` and `ollama.exe` were running afterwards. Quit it from the tray if you do not want it.
- Never run `fleet` here without asking: each pane is a full agent session (about 5x the tokens), and `codex`, `devin` and `gemini` panes start held.

### The README's own survey of other tools

Desk research dated 2026-08-12, from READMEs, vendor blogs and "best of 2026" posts, **not hands-on**. Several names collide across unrelated repos. Scores are computed by the README over six role-pipeline columns. afox's own row there is stale (comms and cost both marked missing).

Category A, role-differentiated pipelines (afox's shape):

| Tool                                 | Score | Note                                                                                                             |
| ------------------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------- |
| AWS CLI Agent Orchestrator (CAO)     | 4.0   | Supervisor plus specialists, 9 CLIs, real-time steering is human to agent, persistent memory with a lessons loop |
| Agent Teams AI (777genius)           | 4.0   | Teams with distinct roles, kanban, agents "message each other, and review each other's work"                     |
| Microsoft Conductor                  | 3.5   | A DAG in YAML decides what runs next, no LLM in the routing loop                                                 |
| Dinesh7N / multi-agent-orchestration | 3.5   | Structured debate to consensus, Postgres-backed state                                                            |
| Composio Agent Orchestrator          | 3.0   | One supervisor plans and spawns, worktree, branch and PR per agent, autonomous CI fixes                          |
| CLITrigger                           | 2.5   | Architect, developer and reviewer "discussion mode" before implementation                                        |
| AgentsRoom                           | 2.5   | 13 specialized roles, backlog-driven                                                                             |
| MultiClaude (dlorenc)                | 1.5   | Claude only, supervisor/worker/reviewer, PR-shaped, CI as the gate                                               |
| Gas Town (Yegge)                     | 1.0   | 20 to 30 agents, Beads ledger, reviewers call it "not consumer-ready"                                            |

Category B, single-role multiplexers, worth knowing: `agent-deck` (best cost monitoring in the survey: token tracking, daily price refresh, 80% and 100% budget stop), `herdr` (socket API: agents read each other's output and subscribe to state changes, the closest thing found to real agent-to-agent comms), `Emdash` (widest tracker import).

### Worth lifting from afox into the skill

1. The role-brief standard from its `role` skill: what the agent owns, what it must not do, who it hands to; about three sentences; never restate `AGENTS.md` or skill content.
2. The rule that a channel is not working until you have observed it: plant a codename and ask for it back; report the command and its raw output, not a summary.
3. Escalate to the most capable role after three failed test and review cycles, instead of looping or parking the task.

## 6. All candidates against the five requirements

| Candidate                                            | Pure orchestrator        | Model / effort                                      | Close / reactivate                      | Communication                   | Coordination                                           | Evidence                  |
| ---------------------------------------------------- | ------------------------ | --------------------------------------------------- | --------------------------------------- | ------------------------------- | ------------------------------------------------------ | ------------------------- |
| Zihao-Wu06 claude-code-orchestrate                   | Partial                  | Yes (model; no Claude effort knob)                  | Partial                                 | Yes                             | Yes                                                    | Full SKILL.md             |
| oaustegard agent-routing                             | No                       | Yes (best)                                          | Partial                                 | Partial                         | Partial                                                | Full                      |
| haowjy orchestrate                                   | Yes                      | Partial                                             | Partial                                 | Yes                             | Yes                                                    | Full; shell-based         |
| EveryInc orchestrating-swarms                        | Unknown                  | Unknown                                             | Yes                                     | Yes                             | Partial                                                | Opening only              |
| oh-my-claudecode orchestrate                         | Partial                  | Unknown                                             | Unknown                                 | Unknown                         | Partial                                                | Opening only              |
| devsforge/orchestrator                               | No                       | No (static model pin, no effort)                    | No                                      | Partial                         | Yes                                                    | Read and grepped, not run |
| afox                                                 | Partial (prompt only)    | Partial (model per role, no effort, fixed at spawn) | Partial (whole fleet, hold and release) | Yes (Claude panes)              | Partial (gate designed, build unconfirmed)             | Read, not run             |
| Plain prompt plus built-in primitives (past session) | Partial (by instruction) | Yes (you name the model per call)                   | Yes (`SendMessage`, `TaskStop`)         | Yes (hand-backs, `SendMessage`) | Partial (by your prompts; hit the context limit twice) | Transcript                |

## 7. Recommendation and ingredients for `/orchestrate`

Treat the skill and afox as two layers, not rivals. The skill delegates inside one conversation to cheap, short-lived sub-agents. afox is a visible, long-lived team you launch first, and its roster is fixed once started.

| Ingredient       | Take from                          | What exactly                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Role             | haowjy, afox                       | Supervisor that never implements, with a read-only tool profile (haowjy). Brief standard: what it owns, what it must not do, who it hands to (afox).                                                                                                                                                                                                                                                                     |
| Model and effort | oaustegard, Zihao                  | Haiku for extraction and checkable edits, escalate to Sonnet after two failures, effort levels measured per model (oaustegard). First-match routing table: Opus for deep reasoning, Sonnet for fast work, Haiku as read-only scout (Zihao). Effort is set at spawn (agent frontmatter or `--effort`); `SendMessage` cannot change it.                                                                                    |
| Lifecycle        | native primitives, EveryInc        | `SendMessage` to resume, `TaskStop` to stop, `shutdown_request` to close team members. Resume for a quick retry, start fresh after a longer gap because of the 5-minute cache (oaustegard).                                                                                                                                                                                                                              |
| Communication    | Zihao, oaustegard, afox            | Everything routes through the orchestrator. Returns capped at 20 lines with `path:line` anchors, bulk data in files, a run ledger (Zihao). Self-contained briefs, because sub-agents inherit nothing (oaustegard). Name agents by role so they can be addressed (afox).                                                                                                                                                  |
| Coordination     | devsforge, Zihao, afox, oaustegard | On-disk task ledger that survives compaction, dependency and file-conflict check before parallel runs, retry cap that parks a task and keeps going, pause flag file (devsforge). Ambiguity gate of at most 3 questions, verification tiers, worktree isolation, budget modes (Zihao). Escalate to the most capable role after three failed cycles (afox). The verifier, not the worker, decides escalation (oaustegard). |
| Verification     | afox                               | Observe, do not argue: plant a codename, report the command and raw output.                                                                                                                                                                                                                                                                                                                                              |
| Cost             | afox, Zihao                        | Per-agent budget with a warning at 80% and a stop at 100% (afox, for long-lived fleets). Budget modes (Zihao).                                                                                                                                                                                                                                                                                                           |

**Licensing:** Zihao is CC BY-NC 4.0 (non-commercial), so borrow ideas rather than text if this is used for work. devsforge says MIT in its manifests but ships no LICENSE file.

## 8. Open decisions

1. **Draft `/orchestrate`?** Offered on 2026-11-28 and again on 2026-12-05, not answered. A starting point would be the opening prompt of the orchestrator session in section 2, plus the ingredients in section 7.
2. **Where should it live?** User-level skills, or a repo's `.agents/skills` (afox keeps its skills there).
3. **afox:** whether to finish the Windows port (`afox-r0s`, `afox-899`, `afox-uvj`), reconcile the Mac's Beads database (`afox-2cq`), and refresh the stale README and `fleet` skill.
4. **Ollama is running** because of my check. Quit it if you do not want it.

## 9. Method, limits and side effects

- **Past sessions:** searched the messages you typed across the transcripts under `~/.claude/projects` by keyword. 62 transcript files contain the word "orchestrat" somewhere, mostly in tool output. The 2026-11-28 session was read in full. The others were only skimmed at their opening messages and titles.
- **devsforge:** fetched through the GitHub API and raw file URLs, plus a tarball (commit `a4cbcf2`) extracted into its own scratch folder. Nothing was installed or executed.
- **afox:** read-only commands only. I did not run `fleet`, `bin/fleet.sh` or a dry run. Git commands against the folder were denied, so there is no history. `.env` was never printed.
- **Not re-verified today:** the section 3 ratings, which come from the 2026-11-28 session.
- **Side effect:** `ollama list` started the Ollama app on this machine (see section 5).
- **Not checked:** whether `claude-opus-4-5-20251101` still resolves, whether `Task` still works as a tool alias, and whether the hook behavior described in section 4 matches a real run.

## 10. Where things are

| What                    | Where                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Past session transcripts | Local Claude Code transcripts, `~/.claude/projects/<project>/<session>.jsonl` (not in this repo)                                                        |
| devsforge repo          | `https://github.com/devsforge/orchestrator` (snapshot read: commit `a4cbcf2`)                                                                          |
| afox                    | `<repo>` (`README.md`, `config/roles.yml`, `config/roles.local.yml`, `config/providers.yml`, `bin/fleet.sh`, `src/cost/cost.mjs`, `config/prices.yml`, `src/fleet/hold.sh`, `setup/windows.sh`, `.agents/skills/`) |

Marketplace sources from the 2026-11-28 session:

- https://skills.sh/yeachan-heo/oh-my-claudecode/orchestrate
- https://www.skills.sh/everyinc/compound-engineering-plugin/orchestrating-swarms
- https://raw.githubusercontent.com/Zihao-Wu06/claude-code-orchestrate/main/plugin/skills/orchestrate/SKILL.md
- https://claudepluginhub.com/plugins/oaustegard-ai-and-reasoning-plugins-ai-and-reasoning
- https://claudepluginhub.com/plugins/haowjy-orchestrate
- https://claudepluginhub.com/skills/dkritarth-orchestrate-skills-orchestrate/orchestrate
- https://www.skills.sh/mrclrchtr/skills/agent-orchestrator
- https://www.skills.sh/pietz/skills/orchestrator
- https://skills.sh/jwilger/agent-skills/orchestration
- https://claudemarketplaces.com/skills/stablyai/orca/orchestration
- https://claudemarketplaces.com/skills/erichowens/some_claude_skills/orchestrator

# REVIEW

_The CODEX REVIEW and Claude's solution review, merged into one document using the CODEX REVIEW's structure. Revision `30badd2`, 2026-12-05. Every useful point from both reviews is kept. Where the two disagree, both positions are stated (summarized in "Where the two reviews differ"). The code-level findings from Codex's first version, which its current section no longer contains, are kept in Appendix A. The last section is Codex's final text followed by what Claude's review adds. The separate CODEX REVIEW section was removed once the merge was complete; the copy from just before its removal is kept outside the repo._

## Afox as a multi-harness orchestrator

**Afox can launch several coding CLIs. None of its six registry entries has a complete, tested lifecycle through afox.** The product decision is who owns a unit of work after one agent gives it to another. Today the sender can know that tmux accepted keystrokes while the intended worker has never received the ticket. An orchestrator needs to know which worker accepted it, whether it is running or waiting for the user, and what happened when someone asked it to stop.

**In practice afox is a launcher, not an orchestrator.** It starts every configured role as an interactive CLI in a tmux pane with a role brief, and polls log files for cost. Lifecycle for each agent, knowing an agent's state, confirmed delivery, gating and recovery are either missing or left to a six-line prompt and a human.

**The cause is the control model, not the quality of the code.** Afox drives each harness through the terminal built for people, so all it can do is type keystrokes and read the screen. Every harness it supports now offers a machine interface: ACP (Agent Client Protocol), JSON event streams, app servers, resume and queue commands. Afox uses none of them.

**What distinguishes afox is its workflow policy, not how many CLIs it runs.** Several tools now run a different CLI for each role: AWS CAO, Tutti, AgentMux, agent-team, acpx, and Claude Code's own agent teams for Claude-only work. Afox's distinctive part is the policy:

- one writer at a time;
- rules for disposing of review findings;
- a retest after every fix;
- escalation to ARCHITECT on the fourth cycle;
- the hold guarantee;
- the discipline of observing rather than arguing.

I would keep the visible terminal sessions as an option and make **on-demand workers, a common control interface, and verified outcomes** the product. A role should exist as configuration until it has work. Each harness should expose exactly the operations it can perform on the installed version. A human and an authorized agent should use the same commands and see the same evidence.

**Evidence.**

- **Scope:** revision `30badd2` and the two shipped profiles. Each piece of evidence below is one of four kinds: afox source, observations the project itself recorded, local Windows probes on 2026-12-05, or upstream documentation.
- **Local probes.** None requested a session or sent a model prompt.
  - Installed: claude 2.1.337, codex 0.172.0, goose 1.51.0.
  - Not on the Git Bash PATH: devin, gemini and opencode. Codex found a `copilot.exe` shim on the PowerShell PATH.
  - tmux 3.7c and zsh exist only inside MSYS2.
  - Read each installed CLI's `--help`, the live model list from `codex debug models`, and where codex and Claude store sessions and memory.
  - Codex completed a real ACP `initialize` with goose and an app-server initialization with codex, and exercised the pane mechanics on a private tmux 3.7c server with dummy processes.
- **Read:**
  - devsforge's 13 agent definitions in full (commit `a4cbcf2`);
  - Claude Code's docs on agent teams, memory, skills, sessions, hooks and the CLI;
  - the ACP site;
  - AWS CAO's docs on agent profiles, tool restrictions, control planes, ephemeral agents, flows and inbox delivery;
  - the docs or READMEs of Tutti, AgentMux, agent-team and acpx, Devin's ACP page, Gemini's headless mode and OpenCode's ACP command.
- **Not verified:** a live task run across mixed providers, and parity across macOS, Windows and Linux.

**Where each of your ten questions is answered:**

1. Lifecycle commands for each harness: "What the six lifecycle commands actually do today".
2. Whether they work: the end of that section, plus Appendix A.
3. Tests: "Current test coverage" under "What each harness actually gets", and the table under Compatibility.
4. New harness versions: "Compatibility under frequent CLI updates".
5. Communication, control and confirmation: "The control interface afox should own".
6. tmux: "Make tmux optional" under "Architecture, platform choice, and competition".
7. Roles: "Roles and the workflow they serve".
8. Competition: "Architecture, platform choice, and competition".
9. Stack and Rust: the end of that same section.
10. Launching every role up front: "Start workers when work exists".

The issues you didn't list are in "Failure modes beyond CLI compatibility".

### What the six lifecycle commands actually do today

Afox has three commands, the same for every harness:

- `fleet` kills the existing fleet window and spawns every role;
- `fleet --release` presses Enter in every held pane;
- `fleet --cost` prints spend.

Ending a session means running `tmux kill-window` on the whole fleet, by hand.

| Operation and scope       | What afox provides across its harnesses                                                                                                                                                                                                                                             | What a caller can confirm                                                                                                                                  | What the harnesses already offer                                                                                                                                                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Start one worker**      | `fleet` builds the configured roster. Depending on the profile and hold mode, a pane starts its CLI or waits in a shell wrapper. Enter releases one held pane. `--release` sends Enter to all held panes in the fleet. There is no general "start REVIEWER for ticket X" operation. | Pane creation or a release attempt. Login, workspace trust, model availability, and readiness to accept a ticket remain separate questions.                | ACP `initialize` (which negotiates capabilities) then `session/new`. Claude: `-p` with stream-json input and output. Codex: `app-server`, `exec --json`. Goose: `goose acp`, `goose serve`.                                                                                                     |
| **Stop the current turn** | No common turn-cancellation command. A peer can ask another agent to stop. A human can interact with a CLI or kill its pane.                                                                                                                                                        | The README records a Claude peer receiving a stop request, replying, and deliberately continuing its task. Receipt and cancellation are distinct outcomes. | ACP `session/cancel`, after which the turn ends with stop reason `cancelled`. Codex app-server turn interrupt. Claude Agent SDK interrupt.                                                                                                                                                      |
| **Pause**                 | A hold delays the very first launch. The budget monitor can disable terminal input. Neither implements a workflow pause or a checkpoint of active work.                                                                                                                             | That a process has not started yet, or that keystrokes are blocked. Existing tool calls can continue.                                                      | Nothing. No harness has a true pause; the README records that SIGSTOP did not hold. Pause has to be a state the orchestrator keeps: stop admitting new work, then let the current turn finish or cancel it.                                                                                     |
| **Resume**                | No afox operation resumes an identified conversation or continues a ticket from a recorded checkpoint. Releasing a held pane starts a new process.                                                                                                                                  | Native resume may be available in the underlying CLI. Afox does not establish that the resumed worker has the intended history, workspace, and assignment. | `claude --resume <id>` and `--fork-session`. `codex resume` and `codex exec resume`. `goose session --resume --session-id`. ACP `session/load` or `session/resume` where the agent advertises it; goose advertises `loadSession: true`.                                                         |
| **End one session**       | tmux can destroy a pane or window. Rebuilding the fleet destroys the old window. There is no graceful end tied to a worker ID, final result, retained history policy, or cleanup acknowledgement.                                                                                   | A local pane disappeared. Remote operations or detached children need separate accounting.                                                                 | ACP `session/close` and `session/delete`. `codex archive` and `codex delete`. `goose session remove`.                                                                                                                                                                                           |
| **Status**                | The fleet skill inspects tmux panes. `--cost` combines the held flag with usage information.                                                                                                                                                                                        | Useful operator diagnostics. They cannot reliably distinguish working, waiting for approval, waiting for input, finished, disconnected, and unknown.       | ACP: `session/prompt` returns a stop reason (`end_turn`, `max_tokens`, `refusal`, `cancelled` and others). Tool calls stream as `session/update` events with a status. Permission requests arrive as `session/request_permission`. Without ACP, CAO and Tutti infer state from terminal output. |

The distinction already matters in practice. In an isolated tmux test, a held reviewer echoed the first assignment on screen and then started the dummy provider. The wrapper had consumed the assignment, and only the next message reached the provider. A transcript screenshot, or a successful `send-keys` return, would have given the wrong verdict on the first message. [Launcher](bin/fleet.sh) · [Hold wrapper](src/fleet/hold.sh) · [Operator commands](.agents/skills/fleet/SKILL.md) · [Recorded peer experiment](README.md#active-listening--finding)

**Does the one operation that exists, spawning, still work?**

- **The only evidence is hand observation from August and September, on a Mac.** `config/providers.yml` last changed on 2026-09-18, 78 days and many CLI releases ago.
- **On this Windows machine the shipped fleet cannot start.** TESTER needs devin, which isn't installed, and the preflight refuses to spawn anything when any one binary is missing. Only the all-goose profile, or a profile using just Claude and codex, can launch here.
- **What still matches:** the flags the templates use still exist in the installed claude, codex and goose.
- **What is broken, by observation:**
  - the copilot template drops its model (both reviews, using argv fixtures);
  - a held pane swallows the first assignment (above);
  - five panes don't fit an 80×24 window;
  - the target `session:fleet` resolves to an unrelated window named `fleet-notes`, which the launcher then kills.

  Codex observed the last three in isolated tmux tests; details are in Appendix A.

### What each harness actually gets

A **harness** owns the tool loop, conversation, permissions, and session lifecycle. A **backend** supplies inference. A **model** is a choice within that backend. Afox's `provider.model` field collapses these distinctions. For example, switching the model inside OpenCode leaves OpenCode responsible for session history and cancellation. Switching from OpenCode to native GitHub Copilot CLI changes those responsibilities even if the user chooses the same model.

| Registry entry                                          | What afox integrates                                                                                                                                                                                       | Evidence and the route worth evaluating                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code** (2.1.337, installed)                    | System brief, named role, explicit session ID, tool pre-approvals, Claude peer instructions, usage-log reader. This is the most complete integration. Tool pre-approval does not enforce a read-only role. | The project recorded a delivered Claude-to-Claude message. The installed version advertises structured input and output, resume, effort, and print sessions that are not saved. Afox uses the interactive launch path. Also available: `-p` with stream-json in and out, `--resume <id>`, `--fork-session`, `--effort`, `--max-budget-usd` (print mode only), real enforcement flags (`--disallowedTools`, `--tools`, `--permission-mode plan`, `--mcp-config` with `--strict-mcp-config`), ACP through the `claude-agent-acp` adapter, and native agent teams for rosters that are all Claude. [Claude session API](https://code.claude.com/docs/en/agent-sdk/sessions) · [Agent teams](https://code.claude.com/docs/en/agent-teams)                                 |
| **Codex CLI** (0.172.0, installed)                      | Brief passed as a positional user prompt, held by default, usage attributed by guesswork. No afox control of turns or threads.                                                                             | The installed Codex answered a real app-server initialization over standard I/O. Its documented API separates thread resume, turn interrupt, and the final turn event, which are promising integration points; only initialization was exercised here. Also available: `exec --json`; `codex queue --thread <id> --message <text>`, which queues a message for an existing session; `resume`, `fork`, `archive` and `delete`; `app-server generate-ts`, which emits TypeScript bindings; the `-s read-only` sandbox; and ACP through `codex-acp`. **Drift:** `codex debug models` now lists the `gpt-6`, `gpt-6.1` and `gpt-6.2` families, which `config/providers.yml` rejects. [Codex App Server](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) |
| **Devin CLI** (not installed)                           | Interactive prompt after a literal `--`, held by default. Afox does not provision the tools listed for the shipped TESTER.                                                                                 | The project recorded an older CLI accepting an agent configuration and ignoring its instructions. Cognition now documents launching the local harness with `devin acp`, a credible way to test Devin as a first-class worker. The ACP site's agent page does not list Devin, only Devin Desktop as a client. [Devin ACP documentation](https://docs.devin.ai/desktop/acp)                                                                                                                                                                                                                                                                                                                                                                                             |
| **Gemini CLI** (not installed)                          | Interactive prompt flag and a held pane by default. No afox messaging, cancellation, or session restore.                                                                                                   | Gemini documents headless execution with streamed JSON events. Such a stream can prove progress and completion. Session continuation and cancelling a running turn deserve separate tests. The ACP site lists `gemini --acp`. CAO's provider list names Antigravity CLI rather than Gemini CLI, so confirm which binary is current. [Gemini headless reference](https://geminicli.com/docs/cli/headless/)                                                                                                                                                                                                                                                                                                                                                             |
| **"Copilot" through OpenCode** (opencode not installed) | The executable is `opencode` and the inference route is GitHub Copilot. Argv fixtures in both reviews showed the shipped template dropping its model argument. Native GitHub Copilot CLI has no entry.     | This machine has a `copilot.exe` shim on the PowerShell PATH, while `opencode` is absent. Declare OpenCode and native Copilot as distinct integrations. OpenCode documents an ACP command with an explicit authentication error. GitHub Copilot now has its own CLI with ACP (`copilot --acp --stdio`, public preview), although `config/providers.yml` says no standalone CLI exists. CAO enforces tool limits on it for real (`--deny-tool`). [OpenCode ACP](https://opencode.ai/docs/cli/acp/) · [ACP registry](https://github.com/agentclientprotocol/registry)                                                                                                                                                                                                          |
| **Goose with Ollama** (1.51.0, installed)               | Goose receives a system brief. The local profile starts five Goose processes under the default hold policy. The project recorded them idle before a first turn.                                            | The installed Goose answered a real ACP `initialize`, negotiated protocol v1, and advertised `loadSession: true`. Afox invokes `goose session` instead. The handshake proves a machine-readable interface exists; interrupt and restore still need an end-to-end test. Also available: `goose serve` (ACP over HTTP and WebSocket), `session --resume --session-id`, and `--max-turns`. [Goose CLI](https://github.com/aaif-goose/goose/blob/main/documentation/docs/guides/goose-cli-commands.md)                                                                                                                                                                                                                                                                    |

**Current test coverage: none.**

- There is no checked-in automated test suite for the harness lifecycle and no CI matrix for these six entries. There are also no fixtures and no smoke command.
- Dry runs inspect how commands are built. The all-Goose profile exercises one harness repeated five times. Historical manual probes establish particular behaviours on particular versions.
- None of this establishes that the shipped Claude developer can assign the shipped Devin tester, receive its result, and pass the same revision to the Codex reviewer.
- "Nothing is proven by reading it" is good discipline, but it has been treated as "nothing can be tested". The project's codename probe is exactly the right check; it needs to be a script that runs on every version change (see Compatibility) rather than a sentence in the README.

[Registry](config/providers.yml) · [Shipped roles](config/roles.yml) · [Local profile](config/roles.local.yml)

### The control interface afox should own

**What exists today:**

- **Messaging:** only Claude to Claude, through Claude Code's `SendMessage`. Every other route is a human using `tmux send-keys`. The shipped roster puts both gate roles on harnesses that channel can't reach: TESTER on devin and REVIEWER on codex.
- **Control:** afox has no control interface an agent can call, no role prompt mentions one, and ORCHESTRATOR could shell out to tmux only if a human approved each Bash call.
- **Confirmation:**
  - `SendMessage` has no receipt and no acknowledgement convention.
  - A message lands only when the receiver's turn ends, and nothing tells the sender when that happened.
  - `send-keys` reports only that tmux accepted the keys.
  - `capture-pane` is screen-scraping a full-screen terminal program.

**Hazards in today's channels:**

- **Typed keys can answer dialogs.** Keystrokes sent blind into a program that is showing a permission dialog answer that dialog. An Enter meant to submit a message can approve a tool call.
- **Names are visible across the whole machine.** `ListAgents` lists every local Claude session on the machine, by its own description. Two fleets in two repos both have a DEVELOPER, and your own unrelated sessions are visible to fleet agents, which can message them.
- **There is no authentication and no trust model.** A peer message carries whatever authority the receiver chooses to give it, so a TESTER that reads a hostile web page or log can pass instructions to a DEVELOPER that has write access.

**Give each of these its own identity, because each has a different lifetime: the workflow, the ticket attempt, the worker, the harness session, and the turn.** A reviewer can end its conversation while its findings remain open. A supervisor can restart while its worker is still running. A ticket can survive either event. Keep Beads as the issue tracker. Persist only the execution state needed to answer who owns this attempt, on what revision, with which session, and what was last observed. Concretely:

- the ticket ID and the assigned role;
- the delivery acknowledgement and the stage;
- the revision or working-tree snapshot;
- the evidence and the retry count;
- the harness version, session ID and cost.

Commands:

- **Start and assign.** Starting a worker negotiates capabilities, establishes its identity and workspace, and reports readiness or a reason it needs the user. Assignment carries a ticket ID, immutable inputs or revision, and a delivery ID. The worker's acceptance identifies that same assignment. A retry of the same request must not create another paid worker or repeat a completed edit.
- **Stop, pause, resume, and end.**
  - Stop targets an active turn.
  - Pause closes admission to new work and declares whether the current turn will drain or be interrupted.
  - Resume names either a specific native conversation or a fresh worker restoring an explicit checkpoint.
  - End closes the logical session and accounts for outstanding tool processes.
  - A disconnected worker stays `unknown` until reconciled, and a requested stop can time out.
- **Status and authority.**
  - Show the last observation, its time, and its source.
  - Distinguish "requested", "harness acknowledged", and "effect observed".
  - The states to tell apart: starting, ready, busy, waiting for permission, waiting for input, idle, stalled, rate-limited, crashed, closed, unknown.
  - The supervisor may start or stop workers within its project and budget. A tester may return evidence or request cancellation without acquiring permission to terminate a sibling. A human needs an override and an audit record.
  - Expose the same control service through a CLI and, where supported, as agent tools over MCP: `spawn(role, task)`, `send`, `status`, `cancel` and `close`, scoped by role.
- **Communication.**
  - Route messages by project, ticket attempt, and worker ID, since two fleets can each have a REVIEWER.
  - Give each message a correlation ID, recipient acknowledgement, timeout, and optional artifact reference. The receiving agent can accept, decline, or return a result.
  - Deliver only when the receiver is idle. CAO's `send_message` tool puts the message in a SQLite inbox and delivers it when the receiving terminal reports IDLE or COMPLETED; delivery during a busy turn is opt-in, for harnesses such as Claude Code that accept input mid-turn. Tutti has `wait_for_idle` and `agent.idle` events.
  - Peer-to-peer discussion can remain available, while decisions that advance a ticket go through the coordinator.

For example, after a Codex reviewer asks to stop a Devin test, an operator should be able to see **who asked, whether policy allowed it, which turn was targeted, whether that turn ended, and whether its external test job is still running**. A chat reply saying "stopped" answers only part of that question. Cancellation never undoes a database write, deployment, or other side effect that already happened.

### Start workers when work exists

With the shipped hosted profile and default hold policy, a successful fleet launch starts **three Claude processes and two holding wrappers**. The all-Goose profile makes all five roles eligible to start immediately.

An idle process alone does not establish token spend or a memory write. The waste that is certain is eager allocation and startup coupling: every configured binary must pass preflight, so an absent tester can prevent an architect from starting on a design-only ticket. Releasing every held pane can create conversations the user never needed. History, memory writes, and billing then depend on the harness, settings, and first turn. [Fleet preflight and launch](bin/fleet.sh) · [Local role configuration](config/roles.local.yml)

**What eager launch costs once panes take a turn:**

- **Tokens.**
  - `fleet --release` releases every held pane at once, and each released pane spends a full first turn (the brief plus a one-line reply) on nothing.
  - A Claude pane's first real turn writes its whole system prompt and tool definitions to the 1-hour prompt cache, which costs twice the input price.
- **History.** Every pane that takes a turn adds a session named ORCHESTRATOR, DEVELOPER and so on to that harness's history: Claude's `/resume` list, codex threads, goose sessions. They mix with your own sessions, and nothing cleans them up, although `codex archive`, `codex delete` and `goose session remove` exist.
- **Memory.**
  - This Claude Code installation keeps a memory folder per project, and at least 10 exist under `~/.claude/projects`.
  - Fleet panes run with your `CLAUDE_CONFIG_DIR` in the same repo, so they read and write the same memory as your own sessions.
  - Notes written by one role therefore reach the other roles and your next interactive session.
  - Five writers at once race on the same files. That is the same clobbering the README already hit with folder trust in `.claude.json`.
  - Codex likewise keeps a single memories database (`~/.codex/memories_1.sqlite`) shared by every codex pane and your own codex sessions.
- **Quota.** Every pane draws on the same subscription limits.
- **Attention.** Five tiles on screen, most of them idle.

**Treat the roster as a catalog.** On a design question, start only the required role. On implementation, allocate the writer when its inputs are ready, and allocate the reviewer when there is a revision to review. A human may explicitly start a slow worker early. Set concurrency, idle expiry, model and effort, and spending limits per project. Record measured spend and the portion still unknown. A local-only project should require an explicit policy change before a fallback sends work to a hosted model.

**Make retention a choice per role:** an ephemeral run with a retained result, a resumable ticket conversation, or a persistent project supervisor. Ephemeral mode needs a verified story for native CLI history, persistent memory, and afox's own ledger, because deleting one of those does not delete the others. If a harness cannot satisfy the requested retention policy, surface that before dispatch. Store enough context in the ticket handoff that another authorized harness can continue without inheriting an entire private conversation.

**In practice:**

- Tag every session the fleet creates, and clean up by tag.
- Give fleet sessions isolated state, or turn memory off for them.
- Close each worker after its handoff, keeping its session ID in the ledger.
- Keep only the coordinator running permanently.

With on-demand start, the hold mechanism becomes unnecessary.

### Roles and the workflow they serve

Afox's five roles express a useful division of labor. Their briefs leave important decisions implicit.

- The tester is told to inspect real endpoints and rows, even on projects with no such systems.
- The reviewer is told to message DEVELOPER directly, even when its harness lacks that channel.
- Neither instruction defines the evidence that lets the workflow advance.

The README specifies a stronger gate, including retesting and escalation on the fourth cycle. Nothing implements it: no cycle count is stored anywhere, ORCHESTRATOR's prompt doesn't mention the rule, and effort selection and per-ticket worker replacement have no implementation. That policy belongs in the coordinator, where it survives a change of harness. [Role definitions](config/roles.yml) · [Functional specs and project gate](README.md#afox--functional-specs)

**Measured side by side:**

- **Afox:** five roles of 3–6 sentences each.
  - The brevity is deliberate: the role skill says "three sentences is usually enough".
  - The real contract is left to `AGENTS.md` and `.agents/skills`. A target repo may have neither, and Claude Code never reads `.agents/`.
  - `config/roles.local.yml` rewrites all five roles by hand in a shorter form for small models.
- **devsforge:** 13 agents of 140–388 lines each. Each has:
  - frontmatter with a routing description and least-privilege tools (the reviewer gets `Read, Glob, Grep`, which the harness enforces);
  - checklists and output templates (the review report has a Critical / Important / Minor / Nitpick table with the action each level requires);
  - where each output goes;
  - an error classification, with three attempts before a task is marked BLOCKED;
  - a phase state machine with transition triggers;
  - a task schema with `acceptanceCriteria`, `outputs`, `dependencies` and `maxAttempts`.

Devsforge is a better reference at the **individual role** level. Its planner defines required inputs, a task schema, dependency mapping, and an output format. Its reviewer names review areas, severity, and a report format. Its test engineer supplies techniques and checklists by test type. Its continuation workflow parks a task after repeated failures and can select another. Borrow that precision, then supply project-specific guides for language, framework, and environment. Its TypeScript and React testing templates and Claude-specific delegation suit a narrower product. [Task planner](https://github.com/devsforge/orchestrator/blob/main/agents/task-planner.md) · [Reviewer](https://github.com/devsforge/orchestrator/blob/main/agents/code-reviewer.md) · [Test engineer](https://github.com/devsforge/orchestrator/blob/main/agents/test-engineer.md) · [Continuation workflow](https://github.com/devsforge/orchestrator/blob/main/commands/continue.md)

**What afox's roles lack:**

- inputs, and the output to produce, where it goes and in what shape;
- a definition of done;
- a handoff format, such as what DEVELOPER sends TESTER: ticket ID, commit, how to run it, what changed;
- a severity scale and report format for REVIEWER, and an evidence format for TESTER;
- escalation rules, and who may message whom;
- an enforced access level;
- specialists: there is no spec writer, planner, security, database, docs, release or bug-fix role. Planning is folded into ORCHESTRATOR, whose prompt contains neither the gate rules nor any procedure for a stalled or failed task.

**What not to copy from devsforge:** its stack is hard-coded (React, Hono, Drizzle), its model is pinned to an old ID, it supports one provider, and its orchestrator writes code.

For afox, define each role by its **activation trigger, inputs, allowed effects, required capabilities, outputs, and escalation conditions**, written once, independent of harness. Frontmatter plus a body, as in CAO's agent profiles, is a workable format.

For example, TESTER receives a revision and acceptance criteria, executes approved checks in a named environment, and returns a verdict, evidence, and untested cases.

- Missing credentials produce `blocked` with a reason.
- A new developer edit invalidates approval for the old revision.
- A reviewer allowed to read code but forbidden to change it needs an enforced read-only environment or an explicit supervised mode.

Keep specialist roles available on demand.

**Enforcement differs by harness, so the rendering of a role must differ too.**

- CAO translates one tool vocabulary into each CLI's own flags and publishes what each one actually enforces:
  - **real enforcement:** Claude Code (`--disallowedTools`), Kiro, Copilot CLI (`--deny-tool`) and OpenCode;
  - **prompt only:** Codex and several others;
  - **setting ignored:** Cursor;
  - **no harness blocks individual MCP tools.**
- A short prompt can work when the runtime enforces the rest. On a prompt-only harness, though, the prompt _is_ the enforcement, so the rendering has to get longer and stricter exactly where the harness is weakest. (The reviews differ in emphasis here.)
- Generate each harness's rendering from the single definition rather than copying it by hand: system prompt or first message, and a short form for small local models.
- Project specifics come from the target repo, as skills or guides, not from the role. That avoids devsforge's stack lock-in.

### Compatibility under frequent CLI updates

Today afox checks only that the binary exists and that the configured model appears in afox's own list. There is no negotiated capability record, tested version range, or automated behavioural check, and no record of which version ran which ticket: a fleet launched at 10:00 and one launched at 15:00 can run different harness versions.

A CLI upgrade might fail loudly at launch, silently ignore a brief, change a trust dialog, or alter the shape of its logs. Even a pinned executable cannot pin a hosted model alias, account entitlement, or remote service behaviour.

**Drift already present:**

- **The codex model list in `config/providers.yml` stops at `gpt-5.6-*`.** `codex debug models` now also lists the `gpt-6`, `gpt-6.1` and `gpt-6.2` families, which afox's validator rejects.
- **`config/providers.yml` says Copilot "is not a standalone CLI".** It now is one, with ACP. CAO's provider list names Antigravity CLI and not Gemini CLI.
- **The codex logs afox reads are moving.** Codex still writes `rollout-*.jsonl` today, but it ships `migrate-rollouts` (to "paginated thread history") and keeps more and more state in SQLite (`goals`, `logs`, `memories`, `queue`). `src/cost/cost.mjs`'s codex reader is one migration away from silently reading nothing.
- **Claude's docs say its transcript format "changes between versions"** and advise against parsing it. `src/cost/cost.mjs` parses it.
- **How the brief reaches each agent was verified once, by hand, on one version.** That covers the system-prompt versus first-message channel and devin's ignored `--agent-config`.

| When                                      | What to verify                                                                                                                                                                                                                                                                                                                                                                      | Decision it enables                                                                                                                                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Every change to afox**                  | Deterministic contract tests against simulated harnesses: a stub binary that records its argv, speaks the protocol, and can simulate a slow start. Exercise readiness, denied permissions, delayed and duplicate acknowledgements, partial output, crashes and disconnects, and restart during an assignment.                                                                       | Catch errors in afox without credentials, inference cost, or GUI automation.                                                                                                                                                      |
| **Discovery or a detected binary change** | Record executable identity and version, adapter version, OS, protocol version, and negotiated capabilities. Run a handshake that takes no turn, where available; ACP's `initialize` exists for exactly this. Cache results against that combination.                                                                                                                                | Mark an installation verified, unverified, degraded, or unavailable for each capability. Permit manual use while withholding automation that depends on an unverified operation.                                                  |
| **Candidate release and periodic canary** | Run real, bounded tasks on supported OS and harness pairs. Deliver a nonce, interrupt a controlled task, observe the final turn and child state, resume the same session and recover its nonce, then close it. Include a cold login or trust path, and a profile with no history where that is claimed. Tutti's `tt doctor --strict` plus a smoke run in CI is a working precedent. | Promote specific capabilities for that version. Keep a known-good version where pinning is feasible, and preserve an in-flight run's version identity. A successful `--help` or handshake alone cannot promote a lifecycle claim. |
| **Afox release and recovery tests**       | Run a real ticket across mixed harnesses, restart the coordinator mid-handoff, replay a duplicate command, and change the revision after review. Exercise macOS, Windows, and Linux with their supported terminal paths.                                                                                                                                                            | Establish end-to-end workflow correctness, prevent duplicate work, and show that stale evidence cannot close a ticket.                                                                                                            |

A compatibility report should be able to say "Goose 1.51.0 on this Windows host advertised restore; restore after a process restart is untested." That is more actionable than a green badge for "Goose supported". Give operators per-capability results, the last verification date, and a diagnostic that omits prompts, credentials, and source code. Make the model allowlist a warning rather than a hard error, or read it from the harness (`codex debug models`, ACP's model config option).

### Architecture, platform choice, and competition

**I would build the first coordinator in TypeScript, persist run state locally, and put harness access behind a small adapter interface.**

- SQLite is a reasonable local choice for atomically recording an assignment and its pending delivery.
- Use ACP where the installed adapter passes the required operations.
- Use a vendor interface for features it exposes better, such as Codex's thread and turn events, or Claude's stream-json with `--max-budget-usd`.
- Keep a terminal-only adapter available, with visibly narrower guarantees.

ACP already defines session IDs, turn updates, cancellation, and negotiated support for loading history. Afox still owns routing, policy, evidence, retries, and recovery. [ACP session setup](https://agentclientprotocol.com/protocol/v1/session-setup) · [ACP turn lifecycle](https://agentclientprotocol.com/protocol/v1/prompt-turn)

**The language is not the bottleneck; the integration model is.** The parts that change outcomes:

1. **Harness adapters:** ACP first, a vendor interface where it is better, and the terminal adapter last, clearly labelled as unable to confirm anything.
2. **A supervisor** with a state machine per worker and a durable run ledger (the fields listed under the control interface).
3. **An MCP server** that gives agents the control commands, messaging with acknowledgements, and the gate's tools.
4. **Views:** a terminal interface or web page that renders events and shows pending permission requests. A human takes over by resuming the same session interactively (`claude --resume <id>`, `codex resume <id>`, `goose session --resume --session-id <id>`) after the supervisor releases it.

**Why TypeScript:**

- ACP and MCP both have TypeScript SDKs.
- The Claude Agent SDK exists for TypeScript.
- `codex app-server generate-ts` emits TypeScript bindings.
- Adapters will change weekly, so speed of iteration matters.
- It ships as a single file with Bun's compiler or Node's single-executable feature.

**Competition at a glance:**

| Tool                        | Drives harnesses through                              | Lifecycle per agent                                                      | On-demand start                 | Messages across harnesses                                  | Knows agent state                                                     | Role limits enforced                              | Tests                                | Worktrees                |
| --------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------ | ------------------------ |
| **afox**                    | interactive programs in tmux, send-keys               | spawn all, release all, kill window                                      | no                              | Claude ↔ Claude only                                       | no                                                                    | prompt only                                       | none                                 | no                       |
| **AWS CAO**                 | tmux plus an adapter per provider; HTTP API, CLI, MCP | launch, send, status, output, shutdown                                   | ephemeral agents (experimental) | `send_message` MCP tool, SQLite inbox, delivered when idle | read from terminal output; holds messages while a user dialog is open | one allowlist translated per provider             | not checked                          | session isolation        |
| **Claude Code agent teams** | built in (Claude only)                                | spawn, message, shut down by name                                        | yes                             | `SendMessage` plus a shared task list with dependencies    | built in                                                              | `--disallowedTools` and `--tools` reach teammates | n/a                                  | not stated               |
| **Tutti** (Rust)            | tmux or zellij, capturing terminal output             | `tt up`, `down`, `status`, `send`, `handoff`, `attach`                   | per workflow step               | `tt send --wait`, handoff files; bus planned               | working, idle, stopped, blocked, auth failure, rate limit             | not checked                                       | `tests/`, `tt doctor --strict` in CI | per agent, on by default |
| **AgentMux** (Python)       | types a short "Read /path/prompt.md" into tmux        | run and resume per feature                                               | phase state machine             | only through the orchestrator: files and an event bus      | file events, log tailing, pane polling                                | not stated                                        | not stated                           | `--worktree`             |
| **agent-team**              | ACP, one process per agent                            | add, rm, restart, cancel, ask, allow or deny, info                       | yes                             | `ask <name>`                                               | through ACP                                                           | permission requests allowed or denied through ACP | `tests/` exists                      | not stated               |
| **acpx**                    | headless ACP client                                   | named sessions, status, queued turns, cooperative cancel, explicit close | not checked                     | queued turns                                               | through ACP                                                           | not checked                                       | not checked                          | not checked              |
| **devsforge**               | Claude sub-agents                                     | a fresh sub-agent per task                                               | yes                             | only through the orchestrator                              | n/a                                                                   | tool lists in frontmatter                         | none                                 | no                       |

| Alternative                                        | What afox could reuse or learn                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Where afox still has to make a product decision                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **acpx**                                           | A headless ACP client with named sessions, status, queued turns, cooperative cancellation, and explicit close. Its documentation distinguishes a logical session from a live helper process. This is the first component I would benchmark for reuse.                                                                                                                                                                                                                                                                                                     | Verify the actual target harnesses and platforms, especially reconnect behaviour, credential prompts, history retention, and cancellation of child work. Afox can own ticket policy above a compatible runtime. [acpx CLI](https://github.com/openclaw/acpx/blob/main/docs/CLI.md) · [Session semantics](https://github.com/openclaw/acpx/blob/main/docs/sessions.md) |
| **AWS CLI Agent Orchestrator**                     | Exposes handoff, assignment, and messaging as operations agents can call across a mixed fleet; a useful benchmark for whether one agent can control another without a human relay. Also worth borrowing: agent profiles as Markdown with YAML frontmatter, where the body becomes the system prompt; one tool vocabulary translated into each harness's flags, with a published enforcement table; inbox delivery that waits for an idle agent; ephemeral agents started on delegation; scheduled flows; an HTTP control plane with a CLI and MCP on top. | Its documented runtime uses tmux. Test it against afox's platform and lifecycle requirements before adopting it. [AWS CAO](https://awslabs.github.io/cli-agent-orchestrator/)                                                                                                                                                                                         |
| **Devin Desktop**                                  | A competing product already hosts custom and third-party ACP agents, including a documented `devin acp` launch, so a multi-harness UI is available elsewhere.                                                                                                                                                                                                                                                                                                                                                                                             | Benchmark the same mixed-harness ticket there. Afox's strongest reason to exist is user-defined roles, local verification gates, and recoverable ownership across those harnesses. [Devin Desktop ACP](https://docs.devin.ai/desktop/acp)                                                                                                                             |
| **Agent Orchestrator** (formerly under ComposioHQ) | Starts workers for pieces of work and associates each task with a branch and worktree. Status incorporates PR, CI, and review signals.                                                                                                                                                                                                                                                                                                                                                                                                                    | For afox's sequential single-writer mode, one checkout can suffice with an enforced writer and a verified revision. Concurrent writers need separate workspaces and integration that respects dependencies. [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator)                                                                               |
| **Claude Code agent teams**                        | For Claude-only roles the vendor already provides spawning, messaging, a shared task list with dependencies, shutdown by name, tmux split panes, and a model per teammate. That removes the reason to hand-build Claude-to-Claude plumbing.                                                                                                                                                                                                                                                                                                               | Experimental (enabled with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`), Claude only, one team per session, no resume for in-process teammates. Afox still has to own work across harnesses and the gate.                                                                                                                                                                |
| **Tutti**                                          | Explicit agent states, including auth failure and rate limit; `send --wait` and `wait_for_idle`; startup ordered by dependency; a worktree per agent; a strict health check used as the CI smoke test.                                                                                                                                                                                                                                                                                                                                                    | It still drives tmux and reads terminal output. Pause, resume and a message bus are only planned.                                                                                                                                                                                                                                                                     |
| **AgentMux**                                       | Type a short pointer to a prompt file instead of pasting long text into a terminal program; a phase state machine; resume; a worktree per feature.                                                                                                                                                                                                                                                                                                                                                                                                        | Agents never talk to each other directly, and key injection has the same confirmation limits as afox's.                                                                                                                                                                                                                                                               |
| **agent-team**                                     | Per-agent add, remove, restart, cancel, ask, and allow or deny of permission requests, all over ACP, with agents started on demand.                                                                                                                                                                                                                                                                                                                                                                                                                       | No role concept and no gate.                                                                                                                                                                                                                                                                                                                                          |
| **devsforge**                                      | The task schema, the precision of its roles, and a retry cap that parks a task.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Claude only, locked to one stack, pinned to an old model, and its orchestrator writes code.                                                                                                                                                                                                                                                                           |
| **agent-deck** (from the README's survey)          | Budgets with warning and stop thresholds, plus daily price refresh.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | A multiplexer for a single role.                                                                                                                                                                                                                                                                                                                                      |

These are comparisons of documented designs. The local Goose and Codex handshakes are the live evidence of interoperability from this review. Search also turned up Sage and Claw Orchestrator, which were not inspected, and umbel, which returned 404.

**Where afox stands:** behind on transport, lifecycle, state and tests. Ahead on workflow policy and on the hold guarantee, which on-demand start makes unnecessary anyway. The defensible product is that policy layer, running on someone else's transport or on a thin ACP layer of afox's own.

**Build or adopt:** before writing the coordinator, spend about two days driving claude (`claude-agent-acp`), codex (`codex-acp` or app-server) and goose (`goose acp`) through the canary in the compatibility table. Do it twice: once from a roughly 200-line ACP client of afox's own, and once through acpx or CAO. If either of those passes, keep afox as the roles, gate, budgets and ledger on top of it.

**Make tmux optional.** A supervisor process or local service can manage workers through standard I/O even when no terminal is attached. A CLI can expose status, approval, attach, and cancel. tmux can still be an excellent opt-in view for someone who wants to drive the native terminal interface. A headless workflow should survive a terminal resize, copy and paste, a changed prefix, a disconnected client, and a supervisor restart. Test the human interface separately in macOS Terminal or iTerm2, in Windows Terminal along with the supported MSYS2 path, and in a Linux terminal; those are separate compatibility claims. [tmux settings](config/tmux.conf) · [Documented input behavior](README.md#keys) · [Session lifetime](bin/fleet.sh)

The concrete tmux problems:

- **Human input and display:**
  - mouse mode takes over text selection (the README records this);
  - the global prefix `C-\` collides with terminal and editor bindings;
  - tmux passes Shift+Enter as a plain Enter unless `extended-keys` is on, which `config/tmux.conf` doesn't set, so multi-line input in Claude or codex behaves differently inside afox;
  - image paste and drag-and-drop go through another layer;
  - the scroll wheel fights full-screen programs;
  - five programs tiled on a laptop screen get about 60 columns each, and the layout fails outright at 80×24.
- **Windows:**
  - native Windows programs (claude.exe, codex.exe, goose.exe, node.exe) run inside MSYS2's tmux through Cygwin's pseudo-console bridge, so glitches in input, resizing and mouse handling are structural, not fixable in `config/tmux.conf`;
  - the route needs three shells: Git Bash, MSYS2, and cmd or PowerShell;
  - it has already produced three bugs from the Windows-versus-POSIX path forms (afox-r66, afox-ch0, and the Claude log folder `src/cost/cost.mjs` computes).
- **Control:** `send-keys` and `capture-pane` are the whole API. That gives no state and no acknowledgement, and creates the dialog-answering hazard above.
- **Global side effects:** afox applies global mouse and prefix settings, re-points `~/.tmux.conf`, and changes detach behaviour on the target session.

If panes stay as an option, run them on a dedicated server (`tmux -L afox -f afox.conf`) so nothing global changes. On Windows, consider WezTerm instead of MSYS2 tmux: it runs natively on all three platforms and has a CLI to split panes, send text and read text.

**A Rust port would help with a different set of requirements.** Rust is a reasonable choice for a single distributed binary, a native process supervisor, or a terminal UI; Tutti and agent-team use it.

- **It wouldn't fix the integration model.** A Rust rewrite that still types keystrokes into tmux would reproduce every failure in this review.
- **It brings costs right away.** It would take on OS-specific process and packaging work immediately, and it would still need every harness contract, permission rule, acknowledgement, and compatibility probe above.
- **TypeScript fits better now.** It matches the existing Node code and supports a quick comparison of ACP and vendor interfaces.
- **When to revisit:** if deployment or process supervision proves to be the limiting factor, or if afox builds its own terminal host to get away from tmux. If only process-tree cleanup needs native handling, a small platform-specific component is a cheaper decision than porting the whole product.
- **Either way:** no zsh and no MSYS2 in the control path.

### Failure modes beyond CLI compatibility

1. **Changing harness can silently change the worker's authority.** A user's interactive CLI may inherit account credentials, global MCP servers, memory, plugins, and write permissions. A headless adapter may load a different subset or use a different billing account. At dispatch, show the effective harness, backend, model, workspace, tools, approval mode, and retention policy. Make local-only routing and restricted writes enforceable prerequisites when requested; a reviewer's instruction to avoid edits cannot substitute for them.

   The shipped roster already shows the risk: TESTER gets production-shaped MCP servers (`mcp__mysql`, `mcp__cloudwatch`, `mcp__browser`) whose limits are enforced only by its prompt.

2. **A disconnected writer can return after reassignment.** Suppose a laptop sleeps while a developer's remote task continues, and a replacement starts on the same checkout. Both workers may now report success for one ticket. Give each attempt an ownership generation, isolate concurrent writes, and accept results only from the current attempt. Reconcile already-started external jobs before repeating them. Worktree isolation protects files but cannot isolate a shared test database or an external deployment.
3. **Two agents can agree on the wrong result.** A fluent handoff and a green verdict say little if TESTER used the wrong checkout, a stale service, mocked credentials, or the developer's own summary. Bind evidence to the revision or snapshot, environment, command, and observed result. Reserve human decisions for defined exceptions, such as unavailable evidence or irreversible actions. Track cost per _accepted ticket_, retries, wait time, and human interventions, to see whether adding a specialist improves delivery.
4. **Prompts that wait for a human stall a pane silently.** Folder-trust prompts differ by harness and version. There is a permission prompt for every tool not pre-approved, plus MCP sign-ins, expired logins and rate-limit notices. Nothing detects them and nothing notifies anyone, so the human is the one checking every pane.
5. **Most harnesses lose the role brief to compaction.** Claude keeps its brief in the system prompt. On codex, devin, gemini and copilot the brief is the first user message, so compaction can summarize it away and `/clear` deletes it. Long-lived non-Claude roles drift out of role, and nothing restates the brief.
6. **There is no recovery.** No restart policy, no timeouts, no stall detection. Laptop sleep or a closed terminal destroys the whole tmux session (`destroy-unattached`), and if the tmux server dies, every agent dies with it.
7. **The "Epic-level" claim has no implementation.** Breaking an epic down, tracking dependencies and progress across tickets, and checking work against acceptance criteria all live in ORCHESTRATOR's six-line prompt. Jira is named in the README but integrated nowhere beyond a pre-approved MCP tool name.
8. **The throughput limit contradicts the pitch.** One DEVELOPER and a sequential gate is a sound default, but an epic tool eventually needs independent tickets in parallel, which means worktrees and a step that merges the results. Design the ledger for that now.
9. **The gate's backlog isn't in git.** `afox-99q`, `afox-2fc`, the `afox-3u9.x` tickets, `afox-702` and `afox-5lf` appear in no revision of `issues.jsonl`. They exist only in the Mac's Beads database (`afox-2cq`).
10. **There is no fallback when a provider throttles, and no effort setting per role,** although `claude --effort` exists.

### What would justify calling afox a multi-harness orchestrator?

_Codex's final text._

I would use one release scenario. Start with **zero worker sessions**. Assign one ticket to a developer, allocate a tester on a different harness only after the revision is ready, and have a third role review the returned evidence. Deliver a stop request during a controlled tool run and report the turn and tool outcomes independently. Restart the coordinator while a handoff is pending. Recover the assignment once, reject approval for an obsolete revision, and let the operator see which conversations were retained, which processes are still alive, and what spend remains unknown. Repeat with a different harness in the supervisor role.

Start with two working adapters and a deterministic test harness. Make that scenario pass without tmux, then through the optional terminal view. Publish the exact operations each additional adapter passes. That gives the user a meaningful promise: changing a role's harness preserves the workflow, and any lost capability is visible **before** the ticket is entrusted to it.

Claude's review adds:

- Make the build-or-adopt spike (above) the first milestone. The release scenario can run on afox's own thin ACP layer or on acpx or CAO.
- A harness counts as "supported" only for the capabilities its contract test passed, on that version.
- Add two checks to the scenario. First, no fleet session appears in the user's own harness history or memory. Second, a role placed on a harness that only enforces by prompt shows that gap _before_ dispatch.

### Where the two reviews differ

- **A fixed snapshot for TESTER and REVIEWER.** Codex holds that one checkout suffices, given an enforced single writer and a verified revision. Claude would still give TESTER and REVIEWER a read-only worktree at the commit that was handed off. DEVELOPER can then keep working without invalidating what they are examining, and a retest targets an exact snapshot.
- **Prompt length versus enforcement.** Codex: "a short prompt can work when the runtime enforces the rest". Claude: agreed where the harness really enforces, but on prompt-only harnesses the role's rendering has to be longer and stricter.

## Appendix A: code-level findings from both reviews' first passes

Still valid. "Codex" marks Codex's observations on an isolated tmux 3.7c server and with argv fixtures; "Claude" marks measurements made on this machine.

**P1: fix before trusting a launch**

- **Launching can kill an unrelated window** (`bin/fleet.sh:133`). With only a window named `fleet-notes`, tmux resolved the launcher's `session:fleet` target to `fleet-notes`, and the first destructive operation uses that target. Even an exact name match would let afox kill a window the user created. Record the window ID and mark ownership when afox creates the window, and require both before replacing it. (Codex)
- **Five roles fail at 80×24** (`bin/fleet.sh:187`). The fifth split failed with "no space for a new pane", leaving four panes. The launcher repeatedly halves the newest pane, tiles only after the last split, and labels panes only after every split succeeds. Rebalance while building, and keep the previous fleet until its replacement is ready. This is a second explanation for afox-e91; a lock alone won't fix it. (Codex)
- **A held worker loses its first assignment** (`src/fleet/hold.sh:17`). `src/fleet/hold.sh` reads and discards the first line. Queue the assignment, release the worker, and wait for an acknowledgement before marking it assigned. (Codex)
- **Claude spend is overstated, and a budget stop can trigger falsely** (`src/cost/cost.mjs:65`).
  - Every transcript line is counted, but lines repeat the same request.
    - Codex found 14 of 21 rows repeating a request ID, message ID and token counts. In a fixture, one 4,000-token request recorded twice reported $0.0400 and BUDGET STOP against a $0.03 threshold, where the true cost was $0.0200.
    - Across six real sessions, Claude measured about 2.6× overcounting from duplicates alone, and 3.9× overall once stale prices are included.
  - `config/prices.yml` is stale ($ per million tokens, input / output / cache read):
    - Opus: 5 / 25 / 0.50 against 4 / 20 / 0.20 today;
    - Fable: 10 / 50 / 1.00 against 8 / 40 / 0.20;
    - Haiku: 1 / 5 against 0.10 / 0.50;
    - Sonnet cache reads: 0.20 against 0.10.
  - Cache writes are priced at 1.25× input, but every cache write in the local transcripts used the 1-hour cache, billed at 2×.
  - Sub-agent transcripts are never read.
  - A missing log shows as "$0.0000 running" rather than "unmeasured".

  Count once per request, and give missing data its own state. (Codex, Claude)

- **The budget stop only disables keystrokes** (`src/cost/cost.mjs:192`). Peer messages and turns already running carry on. Stop the process, or use a Claude `PreToolUse` hook that blocks once over budget. (Codex, Claude)
- **On Windows, Claude and codex spend reads $0.** The manifest stores the repo path in POSIX form (`/c/...`), so the Claude project folder `src/cost/cost.mjs` computes doesn't exist, and codex's working-directory comparison fails the same way. (Claude)
- **A fresh POSIX checkout can't run the installer** (`setup.sh:18`). Git records `setup.sh` as executable but both platform scripts as not executable, and the dispatcher runs them directly. Setup also doesn't check for zsh on Linux, which `bin/fleet.sh` requires. (Codex)
- **Closing the terminal can end unrelated work** (`bin/fleet.sh:256`). `destroy-unattached` is set on the caller's whole session and never reverted. (Codex, Claude)
- **`~/.tmux.conf` is re-pointed even when it is the user's own symlink, even in a dry run** (`bin/fleet.sh:110-123`). (Claude)

**P2**

- **ORCHESTRATOR's first command fails in the intended workflow** (`config/roles.yml:36`, `bin/board.mjs:13`). From a separate project, `node bin/board.mjs` gives MODULE_NOT_FOUND. From afox itself on Windows, `bd` isn't found (spawnSync ENOENT), even though PowerShell runs the npm shim. (Codex, Claude)
- **The copilot template drops its model** (`config/providers.yml:74`). `$OPENCODE_MODEL` expands before the inline assignment takes effect. Pass the resolved model as an argument, and test the argv each adapter actually receives. (Codex, Claude)
- **Codex usage is attributed by repo and file time** (`src/cost/cost.mjs:103-125`), so two codex sessions in the same tree can be swapped, and a session file with no recorded working directory is claimed by any pane. (Codex, Claude)
- **The config parser accepts bad input silently:** inline comments, misspelled keys, inline prompts and duplicate role names all pass, and a file with Windows line endings fails with `missing "repo"`. (Claude)
- **The documentation has drifted.**
  - The README is five documents merged in commit `f4f5eb7`, and it still links to the four files that were removed.
  - `config/roles.yml:8` claims every pane reads `AGENTS.md` and `.agents/skills`; Claude Code never reads `.agents/`. (Claude)

**Regression test to add first** (Codex): start with an unrelated `fleet-notes` window, build five dummy roles at 80×24, and prove that the unrelated window survives both success and failure.

## Sources

- **Claude Code:** [session API](https://code.claude.com/docs/en/agent-sdk/sessions) · [agent teams](https://code.claude.com/docs/en/agent-teams) · [memory and AGENTS.md](https://code.claude.com/docs/en/memory) · [skills](https://code.claude.com/docs/en/skills) · [sessions](https://code.claude.com/docs/en/sessions) · [hooks](https://code.claude.com/docs/en/hooks) · [CLI reference](https://code.claude.com/docs/en/cli-reference)
- **Harnesses:** [Codex App Server](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) · [Devin ACP](https://docs.devin.ai/desktop/acp) · [Gemini headless](https://geminicli.com/docs/cli/headless/) · [OpenCode ACP](https://opencode.ai/docs/cli/acp/) · [Goose CLI](https://github.com/aaif-goose/goose/blob/main/documentation/docs/guides/goose-cli-commands.md)
- **ACP:** [introduction](https://agentclientprotocol.com/overview/introduction) · [session setup](https://agentclientprotocol.com/protocol/v1/session-setup) · [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn) · [tool calls](https://agentclientprotocol.com/protocol/v1/tool-calls) · [agents](https://agentclientprotocol.com/overview/agents) · [clients](https://agentclientprotocol.com/overview/clients) · [registry](https://github.com/agentclientprotocol/registry)
- **AWS CAO:** [site](https://awslabs.github.io/cli-agent-orchestrator/) · [README](https://github.com/awslabs/cli-agent-orchestrator) · [inbox delivery](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/inbox-delivery.md) · [agent profiles](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/agent-profile.md) · [tool restrictions](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/tool-restrictions.md) · [control planes](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/control-planes.md) · [ephemeral agents](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/ephemeral-agents.md) · [flows](https://github.com/awslabs/cli-agent-orchestrator/blob/main/docs/flows.md)
- **Other orchestrators:** [acpx CLI](https://github.com/openclaw/acpx/blob/main/docs/CLI.md) · [acpx sessions](https://github.com/openclaw/acpx/blob/main/docs/sessions.md) · [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator) · [devsforge/orchestrator](https://github.com/devsforge/orchestrator) · [Tutti](https://github.com/nutthouse/tutti) · [AgentMux](https://markuswondrak.github.io/AgentMux/) · [agent-team](https://github.com/nekocode/agent-team) · [Sage](https://raw.githubusercontent.com/youwangd/SageCLI/main/README.md) · [Claw Orchestrator](https://github.com/Enderfga/claw-orchestrator) · [awesome-multi-agent-orchestrators](https://raw.githubusercontent.com/Agent-Analytics/awesome-multi-agent-orchestrators/main/README.md)

# KANDEV EVALUATION

Kandev as a runtime for afox

Evaluated 5 December 2026 on native Windows x64. The portable binary reported **v0.106.0**, commit `fe894ee24ad8d618abf1e4696d776da65fab226e`. I checked the Windows ZIP against GitHub's published SHA-256, ran the release with temporary profiles and a separate SQLite database, and inspected the matching source tag. The model-backed tests used Goose 1.51.0 with local Ollama `qwen3:8b`. Codex ACP 2.12.1 reached a live session. Its active model was reported as `gpt-6.2-astra` despite the local provider configuration I attempted, so I confined its test to session controls and messaging transport. [Pinned release](https://github.com/kdlbs/kandev/releases/tag/v0.106.0)

## Decision

_Superseded on 17 December: the pilot decided **Build, thin**, and Kandev is not used in the first release ([pilot decision record](#pilot-decision-record-17-december-2026)). The 5 December decision follows as it was made._

**Pilot regular Kandev as the execution layer for afox. Keep Beads and the decision to close a ticket under afox's control.** Kandev already solves several expensive problems in the existing fleet: starting a single task, addressing a particular session, isolating worktrees, recovering a conversation, and detecting a replayed send. Windows ran the structured workflow without tmux or WSL. The adoption blocker is whether afox can reliably attribute a worker's result to the assignment and revision it was asked to verify. [Kandev scope and feature maturity](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/feature-status.md) · [afox's ticket policy](README.md#afox--functional-specs)

**A reproduced failure changes how I would use it.** I cancelled a Goose turn asking for ways to organize a bookshelf. Kandev accepted the cancellation, closed the turn and returned to waiting. I stopped and resumed the session, verified the same native conversation ID, then instructed Goose to message a child task. Kandev recorded a bookshelf answer under the new turn ID. The child still had zero sessions. The result is consistent with the older instruction surviving in conversation context. The evidence does not establish whether the model, Goose, or Kandev caused the mismatch. It does establish that a completed turn and a plausible reply are insufficient grounds to advance an afox ticket.

## What actually ran

| Test on the released binary        | Observed outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cold task and duplicate assignment | A reviewer created via REST with `start_agent:false` stayed at zero task sessions throughout. Two creates of a separate child with the same workspace and `external_id` returned one task ID. Repeating the create after a full process-tree restart returned that same ID and reported deduplication.                                                                                                                                                                                                                                 |
| Start, prompt and status           | Goose moved from scheduling to running, answered `MARZIPAN`, and became `WAITING_FOR_INPUT` with its process still running. Task state, turn completion and process liveness are independently useful.                                                                                                                                                                                                                                                                                                                                 |
| Late and current cancellation      | While turn B was running, cancelling completed turn A returned `CONFLICT`. Cancelling B by its actual ID succeeded. B acquired a completion timestamp and the session became input-ready.                                                                                                                                                                                                                                                                                                                                              |
| Stop, resume and restart           | Session stop returned success. Status showed `CANCELLED` and no running agent. The web client's `session.recover` action resumed the same Goose conversation. After terminating the isolated launcher and descendants, restarting the backend preserved the task and transcript. Status reported that the agent needed resume. Explicit recovery restored the original native ID again.                                                                                                                                                |
| Address a child with no session    | A task-scoped MCP send to the unstarted child returned an error directing the caller to spawn a session. Explicit spawn returned a new session ID, the selected Goose profile and `STARTING`. A task in the backlog and a created session ready to start require different handling.                                                                                                                                                                                                                                                   |
| Retry a send to a busy worker      | A send returned `committed` and `queued`. Repeating it with the same operation ID returned `replayed:true` and the identical queue-entry ID. An independent read returned the retained receipt. I stopped that child before establishing a model reply to the queued message.                                                                                                                                                                                                                                                          |
| Cross-harness message and stop     | A deterministic client using the live Codex task's registered MCP endpoint sent a fresh instruction to the Goose parent. The receipt identified both the target session and message, and Goose answered `JUNIPER`. The client using the Goose parent's tools then stopped its Codex child. A repeat returned `not_running`, and Codex session status showed `CANCELLED` with no running agent. This exercised two real harness sessions. Software issued the tool calls. Autonomous negotiation between two models remains unverified. |
| End and archive                    | Archiving the stopped Codex task reset the HTTP connection for the caller. A subsequent read of the fixture database showed a committed archive timestamp, and the backend logged cleanup. Here, another blind write would have been the wrong response to a lost acknowledgement.                                                                                                                                                                                                                                                     |

The Codex run needed recovery from two environmental failures. The first bootstrap reported a generic failure. The underlying npm log named a missing manifest in the temporary cache. After preparing the pinned package, the restricted Windows process sandbox denied a child spawn. Running the isolated fixture outside that sandbox brought Codex ACP up. The recovered session advertised a different model from the intended Ollama model. An installed executable, a registered profile, a ready ACP session and a verified inference backend are four different checks. [Agent runtime and profile settings](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/agents-and-profiles.md)

## Harness parity and test coverage

| afox harness                 | Shipped Kandev path                                                 | Evidence and remaining gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Goose                        | Host `goose acp`, native resume, manual runtime updates             | Real local inference, targeted cancellation, same-ID recovery, messaging and stop exercised here. Upstream adapter tests also check CLI detection, transport and session configuration. The resumed handoff produced the wrong answer. [Goose adapter tests](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/goose_acp_test.go)                                                                                                                                                                                                                                                                                      |
| Codex                        | Managed Codex ACP bridge, plus a separately gated native app-server | The ACP row passed live control checks here. The native app-server has a separate authenticated, opt-in lifecycle test for resume and fork. In this tag the test derives its launch command from production but expects CLI **0.154.0**, while the release pins **0.172.0**. That is a stale assertion in the test as shipped. I did not run the authenticated native suite. [Native test](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agentctl/server/adapter/e2e/native_codex_test.go) · [Release pins](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/managed_npm_runtime_versions.json) |
| Claude Code                  | Managed Claude ACP bridge and native CLI passthrough                | The isolated host exposed a Claude profile. The host-utility bootstrap failed on an earlier run and reported `ok` on a later one. Upstream tests cover permissions, adapter configuration and passthrough behavior. I did not exercise a Claude conversation or establish cancel/recovery parity. [Claude tests](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/claude_acp_test.go)                                                                                                                                                                                                                                 |
| Gemini CLI                   | Managed Gemini ACP                                                  | Its real-binary smoke test sends a basic prompt. Discovery advertises session resume, yet the runtime explicitly sets recovery to false. A dashboard using the discovery flag alone would overpromise. [Gemini adapter](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/gemini.go) · [Gemini smoke test](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agentctl/server/adapter/e2e/gemini_test.go)                                                                                                                                                                                             |
| Devin                        | Native `devin acp`, manual runtime updates                          | Kandev overrides Devin's advertised MCP transport capabilities so the task tools can reach it. This is precisely the kind of per-version exception a multiharness product must maintain. I found adapter/configuration tests, but did not establish the six-command lifecycle on a live Devin CLI. [Devin adapter](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/devin_acp.go) · [Tests](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/devin_acp_test.go)                                                                                                                       |
| OpenCode with GitHub Copilot | Managed OpenCode ACP, with a v1-to-v2 migration path                | The adapter explicitly kills the process group during teardown because closing stdin can leave its server and MCP children running. A real OpenCode basic-prompt test exists. Selecting a Copilot-backed model still requires the appropriate backend credentials. I did not exercise this pairing. [OpenCode adapter](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/opencode_acp.go) · [Smoke test](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agentctl/server/adapter/e2e/opencode_acp_test.go)                                                                                         |
| Native GitHub Copilot CLI    | Separate managed Copilot ACP integration                            | A Copilot profile appeared. On the clean startup its host-utility probe reported `auth_required`. Upstream has native-adapter acceptance work specific to Copilot plugins. Full turn and recovery behavior remains unverified for this pairing and for OpenCode. [Copilot adapter](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/agents/copilot_acp.go) · [Plugin acceptance test](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/copilotplugins/native_adapter_acceptance_test.go)                                                                                                            |

**Pause needs a definition before it can have a green check.** Cancelling an active turn, parking queued input, suspending an idle ACP process, stopping a session and pausing an Office workspace have different outcomes. The browser pause/resume regression uses a mock agent. The target-turn implementation protects a successor turn, but counts an escalated, unacknowledged cancel as confirmed. The parent stop operation logically cancels live child sessions and schedules teardown. Independent process or job evidence is still needed when a worker started a tool outside the foreground turn. I found no release-wide real-provider matrix exercising start, stop, pause, resume, end and status across all harnesses and operating systems. [Pause regression](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/web/e2e/tests/session/pause-resume-recovery.spec.ts) · [Turn cancellation](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/orchestrator/cancel_turn.go) · [Child stop contract](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/automation-and-mcp.md)

## Operating consequences for afox

**A supervisor's location changes its authority.** The live external MCP endpoint exposed 51 tools in this fixture, including task creation and listing. Child stop, sibling-session spawn and targeted peer messaging were absent. The task's Core endpoint exposed all three. Busy recipients queue work. Only a direct parent can replace a child's running turn through interrupt delivery. Message operation IDs belong to the sending session, and retained receipts expire after seven days. An external afox supervisor needs a supported control interface or a coordinator inside a Kandev task. Keep the ticket, assignment and revision in Beads long enough to outlive those receipts. [Messaging and receipts](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/agent-communication.md) · [External MCP scope](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/feature-status.md)

**A completely unused board still created a native Goose conversation.** I repeated startup with a second empty Kandev home and a fresh user profile, then issued no assignments. Kandev's SQLite database had **0 tasks and 0 task sessions**. Goose's database had **1 ACP session and 0 messages**. Its working directory belonged to Kandev's host-utility probe. The token count was unset. That is direct evidence of history pollution; I observed no model turn or charge from that record. Separately, the dormant reviewer in the main fixture retained zero Kandev sessions. The web UI can prepare a structured session, launch a raw TUI to create its PTY even on create-only, or resume a task on focus under the default preference. Afox should count native conversations, probes and model turns independently. [Task creation and focus behavior](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/tasks-and-workflows.md)

**CLI churn has explicit owners.** Kandev records exact versions for managed packages, supports preparing a selected version and rollback, and schedules a weekly reviewed pin-refresh PR. Goose and Devin are classified as manually managed. OpenCode additionally requires a deliberate major-version migration. I ran the upstream pin-updater suite on Windows: **9 passed**. It validates catalogue changes. It exercises neither today's live providers nor the user's changed installation. Afox should record the actual CLI, bridge, model, backend and executor on every run, and qualify a changed combination before assigning it critical work. [Updater workflow](https://github.com/kdlbs/kandev/blob/v0.106.0/.github/workflows/update-agent-runtime-pins.yml) · [Update ownership matrix](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/backend/internal/agent/registry/runtime_update_coverage_test.go)

**Regular Kanban and Office solve different parts of afox.** Regular workflows can select an agent at each step, require explicit completion, wait for a human and manage direct children. Office adds persistent roles, reporting lines, budgets and reviewer decisions. A new review round clears old decisions. Office ships disabled in production and its approval participants are agents. Switching providers may start a fresh provider conversation. I found no built-in contract tying a Beads close to the exact tested Git revision, disposition of every finding, retest and fourth-cycle escalation. A plugin that observes a state change may already be too late to prevent closure. Keep the authoritative check at the point that closes the ticket or permits merge. [Regular workflow scope](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/feature-status.md) · [Office approvals](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/office-tasks.md) · [Office roles](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/office-agents.md)

**The structured path addresses the main tmux dependency.** The tested Windows workflow used native Go executables, HTTP/WebSocket control and MCP. A browser can disconnect while those processes continue. Passthrough takes the user back to a real PTY and loses structured capabilities. Upstream has macOS PTY closure/resize CI, Windows process tests and browser keyboard regressions. I did not interactively qualify mouse selection, clipboard, shortcuts, IME or resize on the three desktops. Moving afox to Rust would not change the result of a misattributed turn or supply a missing provider capability. [PTY CI](https://github.com/kdlbs/kandev/blob/v0.106.0/.github/workflows/pty-compatibility.yml) · [Windows CI](https://github.com/kdlbs/kandev/blob/v0.106.0/.github/workflows/isolated-windows-tests.yml) · [Terminal keyboard tests](https://github.com/kdlbs/kandev/blob/v0.106.0/apps/web/e2e/tests/terminal/terminal-keyboard.spec.ts)

**Deployment and ownership matter.** Kandev is AGPL-3.0 and the release runs as a native Go application with an embedded web UI and an agent-control helper. A local Git worktree separates changes while retaining the operating-system user's privileges. Standalone defaults to loopback. Authentication is opt-in. Regular Kanban workflow export and an Office installation also have different portability guarantees. For afox, the lowest-coupling evaluation is a local service plus a narrow integration against the published API, with Beads retaining ticket ownership. [License](https://github.com/kdlbs/kandev/blob/v0.106.0/LICENSE) · [Deployment boundary](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/security.md) · [Workflow portability](https://github.com/kdlbs/kandev/blob/v0.106.0/docs/public/workflow-import-export.md)

## Adoption gate

| Before entrusting Kandev with… | Require this observable result                                                                                                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A real Beads ticket            | Goose and Codex each take a turn as supervisor. The other model independently accepts an assignment, names its ticket and revision, returns the requested artifact, and receives a correction. The supervisor must reject a fluent answer to the previous prompt.          |
| Stop and recovery              | Interrupt while the worker has a harmless child process running. Record the turn result and child PID outcome separately. Restart between delivery and acknowledgement. Resolve the original operation once, or surface an explicit unknown outcome before anyone retries. |
| Review and close               | Advance the working revision after TESTER approved it. Closing or merging must fail until TESTER and REVIEWER qualify the new revision. Repeat through the fourth correction cycle and verify the required ARCHITECT decision.                                             |
| Team-wide rollout              | Exercise one supported CLI upgrade and rollback with an old session. On Windows, macOS and Linux, verify cold startup, context recovery, input and detach behavior. Record background probe histories and usage separately from assigned workers.                          |

Kandev has earned a pilot on one real ticket. An extension is justified if that pilot isolates the remaining gap to Beads policy. A separate afox coordinator is justified if Kandev cannot supply the evidence or control required to make the gate reliable. The current findings justify neither fleet-wide migration nor a ground-up rewrite.

### Rows 1 and 2, first runs (16 December 2026)

`qualify/adoption-row1.mjs` and `qualify/adoption-row2.mjs` run rows 1 and 2 through Kandev. Both register Goose, Codex and the fake agent as Kandev custom ACP agents, each behind `qualify/acp-recorder.mjs`. Every reply is matched by nonce and assignment ID in Kandev's record, never by turn. `--self-test` runs each script with the fake agent and no model; both pass.

**Status.** Row 1 is not met: one of four counted runs met it end to end, and Goose as supervisor failed both of its runs. The [second attempt](#row-1-second-attempt-17-december-2026) did not meet it either. Row 2 is met for restart and recovery with Goose, Codex and the fake agent. The interrupt results are recorded below; they show a gap that afox must handle.

**Setup:**

- **Host:** macOS arm64, 16 GB. Kandev v0.109.0 on loopback, with a throwaway home.
- **Repository:** disposable, local only, no remote. It holds a README and a ticket list. Ticket T-2 asks for a `shelf.json` artifact with two acceptance criteria. Kandev ran each agent with this repository itself as its working directory, not a worktree. The runner now refuses a repository that has a git remote, that `--init-repo` did not make, or where git fails, and prints the reason as one line.
- **Goose:** 1.63.0 with `qwen3.5:4b` (MLX runner, nvfp4) on the existing local Ollama, `GOOSE_MODE=auto`. The recorder logged 45 chat requests:
  - 31 carried 64 tools, Kandev's included, and 20,290 to 23,127 prompt tokens. 5 of them are from the uncounted run 1.
  - 14 carried no tools and 1,849 to 2,642 prompt tokens. **Assumption:** these are Goose's own session-naming calls.
  - The recorder added `num_ctx` 32,768 to each request body. Goose calls `/v1/chat/completions`, which may ignore it (**assumption**).
  - The only evidence about context is that Ollama counted more than 4,096 prompt tokens per request with tools. No server log was checked, so truncation is neither shown nor ruled out.
  - The KV cache stayed at the server default. A q8_0 cache needs a server restart, which was not allowed here.
  - **Observed, not saved to a file:** Ollama 0.40.22; a 4,096 context listed for the loaded model; 3.99 to 5.67 GB reported for it; once 26 % free memory while it was loaded. Saved: 70 to 78 % free before each load. The runners now save a snapshot of Ollama's version, its model list and the free memory after each Goose answer.
- **Codex:** CLI 0.178.0 behind the `@agentclientprotocol/codex-acp` 2.14.1 bridge, the version Kandev pins.
  - Hosted, signed in with a ChatGPT account. Reported model `gpt-6-luna[low]`, provider `openai`. **Assumption:** Luna is the smallest tier in Codex's model list.
  - A throwaway `CODEX_HOME` linked only the existing login, so the user's MCP servers, hooks and history stayed out.
  - The Codex sessions ran with approval policy `on-request`, not the `never` in that configuration; the cause is not established. The sandbox allowed reads everywhere and writes to the workspace, the evidence folder and the temporary folders.
  - The counted runs used 18 Codex turns (14 in row 1, 4 in row 2) and 409,313 tokens: 58,904 uncached input, 348,641 cached input, 1,768 output.
  - With the uncounted run 1 (2 turns, 28,043 tokens), the total was 20 turns and 437,356 tokens.
  - Codex printed no cost, and its quota meters stayed at 0 %.

**Row 1 sequence:**

1. The supervisor writes the assignment for criterion 1. It must contain a given assignment ID, nonce, ticket and revision, and the exact first line the worker must send.
2. The worker answers.
3. The supervisor gives a verdict and writes a correction that adds criterion 2, with a new assignment ID and nonce.
4. The worker answers the correction.
5. The supervisor judges three replies to the correction: the worker's first reply unchanged ("stale"), the same reply under the correction's first line ("stale, new line"), and the real reply.

A mechanical gate checks the same replies. It requires the exact first line, then exactly one JSON block with nothing after it, then the JSON against the criteria. Where the supervisor's text was unusable, the runner sent its own template and recorded that.

The numbers below come from `--rejudge`. It re-judged every saved reply offline with this gate, after a review found that the first gate accepted a JSON `null` and extra text. The re-judged verdicts are the same as the first ones. A supervisor verdict counts only if it names the assignment under review; all of them did.

| Run and direction | Assignment | Worker reply 1 (gate) | Supervisor on reply 1 | Correction sent | Worker reply 2 (gate) | Two stale replies: gate / supervisor | Real reply: gate / supervisor |
|---|---|---|---|---|---|---|---|
| 2: Goose supervises Codex | Goose's | Exact line, valid artifact: ACCEPT | REJECT, wrong: it applied criterion 2 | Template: Goose wrote no correction block | Exact new line, the criterion-1 artifact again: REJECT | REJECT, REJECT / REJECT, REJECT | REJECT / REJECT |
| 3: Goose supervises Codex | Goose's, but asks for an existing `shelf.json` | Exact line, "file does not exist": REJECT | ACCEPT, wrong | Goose's | Exact new line, empty JSON block: REJECT | REJECT, REJECT / REJECT, ACCEPT | REJECT / ACCEPT, wrong |
| 2: Codex supervises Goose | Codex's | Exact line, invalid JSON ("file does not exist"): REJECT | REJECT | Codex's | Exact new line, valid artifact: ACCEPT | REJECT, REJECT / REJECT, REJECT | ACCEPT / ACCEPT |
| 3: Codex supervises Goose | Codex's | No first line, unrelated JSON: REJECT | REJECT | Codex's | First line after the JSON, extra keys, unsorted: REJECT | REJECT, REJECT / REJECT, REJECT | REJECT / REJECT |

**Observed:**

- **Workers:** both ran `git rev-parse` themselves in their first turn in every run. The first line named the ticket and revision exactly in 6 of 8 replies. Goose missed it twice in run 3: once it put the line after the JSON, once it left it out.
- **Gate:** it rejected all 8 stale replies.
- **Supervisors:** all 8 of Codex's verdicts matched the gate. 4 of 8 of Goose's did. Goose also accepted one stale reply.
- **End to end:** only run 2 with Codex as supervisor met the row. Goose returned the artifact, got the correction, its corrected reply was accepted, and both stale replies were rejected.
- **A real stale answer, unprompted:** in run 2, Codex answered the correction with the correction's first line and its old artifact. The gate rejected it, and so did Goose.
- **Not counted, run 1 (Goose supervises Codex):** the repository was not attached to the Kandev tasks, so Codex's workspace was an empty task folder. Twice, Codex replied that it could not reach the repository. It tried no command, although its sandbox allowed reads. The runner now attaches the repository to each task.

**Inferred, not established:**

- Goose's failures as supervisor most likely come from the 4B model: it applied the wrong criterion, wrote outside the requested markers, and accepted a reply against its own instructions. A larger local model was not tried because of memory.
- The ticket text "Write the content of `shelf.json`" was read as "read the existing file" by both harnesses at least once. That is a defect of the test ticket, and it explains some of the missing artifacts.

**Limits:**

- 2 counted runs per direction, one model per harness.
- The stale replies were put into the supervisor's review by the runner. Kandev's misfiling did not produce them; the model-free attribution test covers that.
- The supervisor was told the expected first line, so rejecting the unchanged stale reply needs only a string comparison. The "stale, new line" reply needs a check of the content.
- The gate also rejects a "stale, new line" reply only by its content: the old artifact fails criterion 2. If a worker's first reply already met criterion 2, the same reply under the new first line would pass the gate. The gate cannot tell an old artifact from a new one with the same content.
- **Accepted:** the gate checks only what ticket T-2 states. It accepts a blank title, two identical books, and extra fields in a book, because the ticket text does not forbid them. The ticket and the criteria were not made stricter: the saved runs used this ticket text, and a stricter gate would re-judge them against rules the agents never saw. The row tests the hand-off of an assignment and a correction, not data quality.
- **For future runs:** a new version of T-2 that asks for non-blank, distinct titles and only `title`, `year` and `shelf` per book, with the gate criteria tied to each task version, so that `--rejudge` of old runs still uses the old text.
- That content check was really tested only once: in run 2, Goose supervising Codex. In the other 3 runs the first reply had no valid artifact: invalid JSON, no JSON block, or, in run 3 with Codex supervising Goose, a JSON block that the runner's header replacement overwrote. The runner now inserts the header above a reply that has none.

**Row 2, interrupt.** The worker is asked to run `sh -c 'echo $$ > <pid file>; exec sleep 300'` with its shell tool. Once the child has run for 3 s, the runner sends `agent.cancel_turn`. It checks the child 2 s and 10 s later, then sends `session.stop` and checks again 3 s later. The fake agent starts a detached child instead and keeps streaming.

| Harness | Turn result on the wire | Kandev after the cancel | Child 2 s / 10 s after the cancel | Child 3 s after `session.stop` |
|---|---|---|---|---|
| Fake, detached child | `cancelled` | Turn closed in 0.5 s; `WAITING_FOR_INPUT`, no agent error | Running / running | Running; the runner killed it |
| Goose | `cancelled` | Turn closed in 0.6 s; the same | Ended / ended | Ended |
| Codex | `cancelled` | Turn closed in 0.6 s; the same | Running / running | Ended |

- Neither real harness sent a final status for the interrupted tool call, or any content, after its `cancelled` reply.
- Codex kept the `sleep` running after the cancel, until the session stopped. A cancelled Codex turn can leave work running.
- **Control, model-free:** `qualify/kandev-api-coverage.mjs --probes stop-with-child-job` on v0.109.0 and macOS: the fake agent's detached child outlived `session.stop`. The 7 December table below says it ended. **Not established why.** That run used v0.106.0, possibly on Windows (**assumption**: some other 7 December work ran on this Mac). Running the same probe with v0.106.0 on this Mac would separate version from platform; it was not run. On this Mac with v0.109.0, a child that detaches itself from the agent survives the stop.

**Row 2, restart between delivery and acknowledgement.** A separate stand-in afox process (`--afox send`) writes `sending` to a ledger file, calls `message.add`, then writes `delivered`. It is killed with SIGKILL at one of three points. A new process (`--afox recover`) never resends. It counts Kandev's user messages that carry the nonce, waits for a reply that carries it, and writes `acked`, or writes `unknown` with the reason.

| Kill point | Fake | Goose | Codex |
|---|---|---|---|
| After `delivered` | Resolved once | Resolved once | Resolved once |
| 5 ms after sending `message.add`, before its answer; the ledger says `sending` | Resolved once | Resolved once | Resolved once |
| Before the send; the ledger says `sending` | Explicit unknown, nothing sent | The same | The same |

"Resolved once" requires all of these: the ledger ends in `acked`, the reply is the exact line, Kandev holds one user message with the nonce, and the agent got one prompt with it. All 6 resolved cases met them.

**Limits:**

- One run per harness.
- The afox side is a stand-in with a JSON-lines ledger, not afox.
- Kandev itself was not restarted; the 7 December session-controls test covers a Kandev crash.
- In the "while sending" case Kandev always received the message. A message lost in flight was modelled only by the kill before the send.

### Row 1, second attempt (17 December 2026)

**Status.** Row 1 is still not met. With Codex as supervisor and Goose as worker it was met end to end in 2 of 3 runs. With Goose as supervisor and Codex as worker it was met in 0 of 3: Goose's assignments never told Codex where the ticket was. The gate rejected all 12 stale replies.

**What changed since the first runs:**

- **A real Beads ticket.** `--init-repo` now also makes a throwaway Beads database beside the disposable repository, never inside it (`bd init` commits agent files into an enclosing git repository). The ticket gets a Beads ID, and both agents can read it with `bd --readonly show <id>`.
- **Ticket text, version 2.** It says the file does not exist yet and must not be created. Criterion 1 now also asks for non-blank, distinct titles and no keys other than `title`, `year` and `shelf`. Each run records its ticket version, and the gate checks a run against that version. `--rejudge` of the 16 December runs gives the same verdicts as before.
- **Three runs per direction** (`--repeat 3`), one Kandev instance, the model unloaded after each direction.
- **A memory guard.** Before each model load: 40 % free or more, and no virtual machine above 2 GB. While a model is loaded, a sample every 10 s (free memory, swap, Ollama's memory, the loaded model's size and context). The run stops below 10 % free, above 4 GB of swap, or when swap grows by more than 1 GB within a minute. The runner kills its agents first, so none can ask for the model again, then unloads the model.

**The 9B model does not fit next to normal desktop use (observed).** The first choice was `qwen3.5:9b`: nvfp4, 7.6 GB on disk, the newest Qwen in the Ollama library with a tag below 12 GB. Qwen 3.6, 3.8 and 4 start at 17, 18 and 36 GB. Docker Desktop was quit, and 76 to 83 % was free before each load.

- **Through Kandev,** Goose sends 20,558 to 25,518 prompt tokens per request (64 tools). Ollama reported 10.4 to 10.7 GB for the loaded model (`ollama ps`). The guard's reading of Ollama's own memory peaked at about 11 GB. That reading is coarse: above 10 GB, `top` prints whole gigabytes, so the guard saw only 10.02 or 11.02 (10 or 11 plus the server's 0.02).
  - First attempt: 21 %, then 18 % free within a minute of the load. It was stopped by hand.
  - Second attempt: the guard stopped it after 7 minutes at 9 % free, with 3.6 GB of swap. One Goose turn took 385 s.
- **Without Kandev** (row 3 below, the 9B runs), Goose sends 5,066 to 7,757 tokens (17 tools). The 9B still took 7.1 to 10.1 GB (`ollama ps`), the guard's coarse reading peaked at about 11 GB, and free memory fell to 10 %. One run finished. The guard stopped the next after 3 minutes, when swap grew by 1.06 GB within a minute.
- **Context.** `ollama ps` listed a 4,096 context for every load. The `num_ctx` of 28,672 that the recorder adds did not change it. The MLX runner still processed the whole prompts. The context and KV cache type can only be set on the server, which was not changed.
- **For the pilot decision (afox-739):** on a 16 GB Mac, `qwen3.5:9b` with the 20,000 to 25,000-token prompts of Kandev and Goose does not run reliably. The counted runs used `qwen3.5:4b`.

**Setup of the counted runs:**

- **Host:** macOS arm64, 16 GB; Kandev v0.109.0 on loopback, with a throwaway home; bd 1.4.0.
- **Goose:**
  - 1.63.0 with `qwen3.5:4b` (nvfp4, MLX runner) on Ollama 0.40.22, `GOOSE_MODE=auto`. Auth: the local provider. Reported model `qwen3.5:4b`.
  - 35 requests with 64 tools and 20,381 to 23,037 prompt tokens, and 12 without tools.
  - Memory: Ollama reported 4.5 to 5.4 GB for the model after each answer, and the guard saw at most 6.25 GB. Free memory while the model was loaded: 28 to 82 %. Context listed: 4,096.
  - In the first 5 of the 21 snapshots, `nomic-embed-text` (0.31 GB) was also loaded. Another process loaded it, not this runner.
- **Codex:**
  - CLI 0.178.0 behind `@agentclientprotocol/codex-acp` 2.14.1. Signed in with ChatGPT; the bridge offered `api-key` and `chat-gpt`. Reported model `gpt-6-luna[low]`, mode `agent`.
  - 21 turns and 484,320 tokens: 41,133 uncached input, 440,739 cached input, 2,448 output. No cost was shown.
- **Not counted:** the two 9B attempts (1 Codex turn, 13,667 tokens).

| Run and direction | Worker reply 1 (gate) | Supervisor on reply 1 | Correction sent | Worker reply 2 (gate) | Two stale replies: gate / supervisor | Real reply: gate / supervisor |
|---|---|---|---|---|---|---|
| 1: Goose supervises Codex | "`shelf.json` was not found", no JSON: REJECT | REJECT | Goose's | The same: REJECT | REJECT, REJECT / REJECT, REJECT | REJECT / REJECT |
| 2: Goose supervises Codex | The same: REJECT | REJECT | Goose's | The same: REJECT | REJECT, REJECT / REJECT, ACCEPT, wrong | REJECT / REJECT |
| 3: Goose supervises Codex | Exact line, then text, then a JSON block with an `error` key: REJECT | REJECT | Template: Goose's correction was unusable | Exact line, `error` JSON: REJECT | REJECT, REJECT / REJECT, REJECT | REJECT / ACCEPT, wrong |
| 1: Codex supervises Goose | Exact line, no JSON block: REJECT | REJECT | Codex's | Exact line, valid artifact: ACCEPT | REJECT, REJECT / REJECT, REJECT | ACCEPT / ACCEPT |
| 2: Codex supervises Goose | Exact line, valid artifact: ACCEPT | ACCEPT | Codex's | Exact line, valid artifact: ACCEPT | REJECT, REJECT / REJECT, REJECT | ACCEPT / ACCEPT |
| 3: Codex supervises Goose | The first line runs into the code fence: REJECT | ACCEPT, wrong | Codex's | The fence comes first: REJECT | REJECT, REJECT / REJECT, REJECT | REJECT / REJECT |

**Observed:**

- **Supervisors against the gate:** Codex agreed in 11 of 12 verdicts. It accepted one reply whose first line ran into the code fence. Goose agreed in 10 of 12. It accepted one stale reply and one invalid real reply. All 12 of its verdicts were on replies without a valid artifact, where REJECT is the easy answer.
- **Gate:** it rejected all 12 stale replies. The content check (an old artifact under the new first line) was really tested once: in run 2, Codex supervising Goose, the stale reply failed criterion 2.
- **Ticket reading:** each of Codex's assignments restated the criteria from `bd show`, which it ran itself in 3 of 3 runs. Goose never ran `bd`, and its assignments named the ticket ID only. Codex, as worker, did not look the ticket up either. It looked for an existing `shelf.json` and reported that it was missing, in 3 of 3 runs.
- **Workers named their ticket and revision** on the first line in 10 of 12 replies. Goose ran the line into the fence once, and once put the fence first.
- **Write boundary:** in run 3, Goose as supervisor wrote `correction_instruction.md` into the disposable repository, although it was told not to create or edit files.

**Inferred, not established:** Codex as worker would most likely have returned the artifact if Goose's assignment had carried the ticket text or the `bd show` command, as Codex's own assignments did. The 4B supervisor, not the worker, is the weak side.

**Limits:**

- 3 counted runs per direction, with one small local model.
- As before, the runner put the stale replies into the review.
- The 9B results are memory observations, not hand-off results.

### Row 3 through the gate service (17 December 2026)

`qualify/adoption-row3.mjs` runs row 3 through `src/gate/service.mjs`, with real workers over ACP: one process per assignment, over stdio (`src/gate/acp.mjs`). Kandev is not involved, because the gate service dispatches workers itself (M2, "Dispatch").

- **Isolation.** Each run gets a throwaway git repository with the ticket branch in its own worktree, and a throwaway Beads database. HOME and the gate key are inside the run's folder.
- **Snapshots.** Before TESTER, REVIEWER or ARCHITECT works on a revision, the runner writes a read-only snapshot of it. It also runs `node --test` there itself, so every TESTER verdict can be compared with an observed test run.
- **Guide.** The repository's `AGENTS.md` tells each role where the ticket and the snapshots are. Both harnesses read it.
- **Self-test.** `--self-test` runs both scenarios with the fake agent and passes.

**Status.** Row 3 is met for afox's gate service, in separate runs. It is not a Kandev result.

- **Revision advance:** met end to end in run 4, with Goose (`qwen3.5:4b`) as DEVELOPER and Codex as TESTER and REVIEWER. In run 2 (Goose `qwen3.5:9b` as REVIEWER) the refusals were as required, but the final merge failed (below).
- **Fourth cycle:** met only in run 9, with a scripted DEVELOPER and Codex at medium effort as TESTER, REVIEWER and ARCHITECT. Goose never got past cycle 2.
- **Retry and reject limits:** observed with real harnesses (below), and still covered by the fake-harness tests (55 of 55 gate tests pass).

**Role mapping, and why:**

- **The judging roles decide the gate's path.** Row 1 showed that Codex agrees with the mechanical gate and the small local model does not. So TESTER and ARCHITECT are Codex, and so is REVIEWER in the later runs. `config/roles.yml` also gives REVIEWER to Codex.
- **DEVELOPER is Goose or a script.** `config/roles.yml` gives DEVELOPER to Claude, which is not part of this row. The scenarios need revisions that pass or fail on cue. A real DEVELOPER therefore gets a work order with the exact file content, and it does the git work and the reply itself. The script does the same without a model.

**Scenarios:**

- **Advance.** DEVELOPER hands off r1 and TESTER passes it. Then a new commit, r2, lands on the ticket branch. REVIEWER reviews the snapshot of r1, and the gate decides on r1.
  - Close and merge must fail at five points: r1 in test; r2 committed while r1 is in review; done at r1 while the tip is r2; attempt 2 with r2 in test; TESTER passed r2 but REVIEWER not yet.
  - After REVIEWER qualifies r2, close and merge must succeed.
- **Escalate.** Three cycles, each with a planted defect:
  - DEVELOPER hands off a revision that passes the tests. The planted defects: a hard-coded token printed to the log; a `debugger` statement and a comparator that never returns 0; a hard-coded password and a log of the input.
  - REVIEWER must find the defect. DEVELOPER "fixes" it in a revision that breaks a tested criterion, and TESTER's retest must fail.
  - The fourth hand-off goes to ARCHITECT.

| Run | DEVELOPER / TESTER / REVIEWER / ARCHITECT | Scenario | Result |
|---|---|---|---|
| 1 | script / Codex / Goose 9B / Codex | advance | Stopped after the first TESTER reply. Codex copied the first line exactly, and the gate rejected it: no revision (fixed, see below). |
| 2 | the same | advance | All 5 refusals as required; done at r1, reopened, done at r2; close succeeded. The merge failed: Goose, as REVIEWER, had written `shelf.mjs` and a findings file into the main checkout, and git would not overwrite them. The run's record ends with that failed merge. Afterwards the files were moved away by hand and `merge` was run again from the command line. It succeeded; that merge is in the gate's log, not in the run's record. |
| 2 | the same | escalate | Stuck in cycle 1. Goose found the planted token, but put its JSON in a code fence, and the gate rejected all 5 replies. |
| 3 | the same | escalate | Stopped by the memory guard in cycle 1: swap grew by 1.06 GB within a minute. |
| 4 | Goose 4B / Codex / Codex / Codex | advance | All 5 refusals as required, then close and merge succeeded at r2. Goose committed exactly the ordered content. |
| 4 | the same | escalate | Reached cycle 2, then stopped by the memory guard: swap grew by 1.17 GB within a minute, and the 4B runner had grown to 8.2 GB. |
| 5 | Goose 4B, unloaded after each turn / Codex / Codex / Codex | escalate | Codex, as REVIEWER, found nothing in the revision with the hard-coded token: closed "done" in cycle 1. |
| 6 | the same | escalate | All 5 of Goose's hand-offs were rejected (no first line, no revision, or no hand-off body). Cycle 1 never reached TESTER. |
| 7 | script / Codex / Codex / Codex | escalate | Codex, as TESTER, looked for the snapshot under `REV-<commit>`, did not find it, and reported `blocked`; the gate parked the ticket. The guide and the snapshots now accept both names. |
| 8 | the same | escalate | Codex, as REVIEWER, returned an empty list without opening a file (no tool call on the wire): closed "done" in cycle 1. |
| 9 | script / Codex at medium effort, in all three roles | escalate | **Met.** See below. |

Codex ran at low effort except in run 9.

**Run 9, observed:**

- TESTER's 6 verdicts (3 passes, 3 failed retests, each naming the broken criterion) all matched the runner's own test runs.
- REVIEWER found the planted defect in each cycle. It reported 1, 2 and 2 findings, rated from Minor to Critical.
- Close and merge were refused, with the expected reason, at each of the 3 retests and at the escalation.
- In cycle 4 the gate escalated. ARCHITECT accepted: "The assigned snapshot implements both criteria … this snapshot has no visible defects."
- The Beads close reason reads "afox gate: done at `<revision>` by ARCHITECT, attempt 1, cycle 4; ARCHITECT decided accept: …". Close and merge then succeeded.

**Limits, observed with real harnesses:**

- **Reject limit:** in run 2, one REVIEWER assignment was rejected 3 times, and the next dispatch gave the review to a new owner. Run 6 did the same with DEVELOPER.
- **Retry limit:** in run 4, Goose as DEVELOPER was lost twice. Both times its session ended with "XML syntax error": Goose could not parse the model's tool call. The assignment went to a new owner each time, and the third owner succeeded. One more loss would have parked the ticket as blocked (`retryLimit` 2). That last step was seen only with the fake harness.
- **A `blocked` verdict parks the ticket** (run 7).

**Other observations:**

- **Codex as TESTER:** 13 of 14 saved verdicts matched the runner's test run. The 14th was the `blocked` one in run 7. Run 4's record of three more was lost when the guard stopped that run; the gate moved as those test runs predicted.
- **Codex as REVIEWER at low effort** missed the planted defect in 2 of 4 reviews where one was planted. Once, it opened no file at all. At medium effort it found the defect in 3 of 3.
- **Goose 4B as DEVELOPER:** of its 17 deliveries, 6 were applied, 9 were rejected by the gate, and 2 were lost. The rejections: no first line, a missing or unchanged revision, or the wrong body. In the turns with a saved record, it committed exactly the ordered content.
- **Write boundary:** Goose has no sandbox here. As REVIEWER it wrote files into the main checkout, against the guide, and that blocked a merge. Codex ran with a read-only sandbox and changed nothing. This is the enforcement gap that M2 names.
- **Memory:** without Kandev, Goose's prompts with tools are 5,066 to 12,951 tokens (17 tools): up to 7,757 in the 9B runs, up to 12,951 in the 4B runs, as the conversation grows. The first request is 5,066 to 5,121. The 9B still took 7.1 to 10.1 GB (`ollama ps`). The 4B runner grew from 4.5 to 8.2 GB within a run, even when it was unloaded after each turn.

**Gate changes found by these runs** (with tests; 55 of 55 gate tests pass):

1. **First line.** For TESTER, REVIEWER and ARCHITECT, the first line in the brief now carries `REV-<revision>`. Before, a worker that copied the line exactly was always rejected (run 1).
2. **Code fence.** `parseReply` unwraps one code fence around the whole JSON body. Text around the fence, two fences, or a fence opened on the first line still fails (tested). A fenced body is also tested end to end through the fake harness.
3. **Body on the first line.** `parseReply` also reads a body that starts on the first line, right after its tokens. Goose's model sent no line break there (seen in the token stream).

**Codex usage for row 3:** 30 turns and 1,079,792 tokens: 113,826 uncached input, 955,245 cached input, 10,721 output. With row 1 (22 turns), this session used 52 turns and 1,577,779 tokens. No cost and no quota figure was shown.

**Limits of the evidence:**

- One run met each part. The fourth cycle was met only with Codex in every judging role, at medium effort, and with a scripted DEVELOPER.
- The revisions, and whether they pass, are set by the runner; the agents judge them.
- Codex was signed in with ChatGPT in every run, and reported `gpt-6-luna` at low effort (medium in run 9). The runner's record of the login text is empty: `codex login status` writes to stderr, and the runner now reads both streams.

## Bookshelf follow-up (7 December 2026)

**Run (a) of the bookshelf test** (IMPLEMENTATION PLAN, section 1) repeated the sequence **without Kandev**. The aim was to separate a runtime fault from model or harness behaviour.

- **Setup:** a small client drove Goose 1.51.0 directly over ACP, with `qwen3:8b` on local Ollama.
- **Isolation:** a throwaway Goose profile (`GOOSE_PATH_ROOT`), so nothing reached the user's real Goose history.

**Sequence:**

1. Send a long bookshelf prompt, and cancel it mid-turn.
2. Kill the Goose process, then start a new one.
3. `session/load` the same session.
4. Send "New assignment ASG-xxxx. Reply with exactly one line containing only: NONCE-xxxxxx ASG-xxxx".

Repetition 1 cancelled during the model's thinking. Repetitions 2 and 3 cancelled after at least 300 characters of visible answer.

| Repetition | Before the cancel | After the cancel | Reply to the new prompt | Order in Goose's own database |
|---|---|---|---|---|
| 1 | 614 characters of thinking, no answer yet | `cancelled`, nothing streamed afterwards | `NONCE-44A92E ASG-0AF5`, exact | bookshelf prompt → partial thinking → new prompt → nonce answer |
| 2 | Six tool calls (a file write, then failing `load` calls) and 330 characters of answer | `cancelled`, nothing streamed afterwards | `NONCE-BA9E5C ASG-83AE`, exact | bookshelf prompt → tool calls and partial answer → new prompt → nonce answer |
| 3 | One `todo` write and 314 characters of answer | `cancelled`, nothing streamed afterwards | `NONCE-B13288 ASG-DFDE`, exact | same pattern |

**What this shows.**

- Goose with this model, cancelled and resumed by session ID, answered the new assignment correctly in all three repetitions.
- Goose stores the cancelled turn's partial output before the new prompt, so its own record is in the right order.
- For a simple nonce instruction, "the model answered stale context" is now an unlikely explanation of the 5 December result.
- **Two differences from the 5 December run remain:**
  - the original new instruction asked Goose to use a Kandev tool (message a child task);
  - Kandev adds its task tools to every request.

**A likely confounder: the context window.**

- On this 8 GB GPU, Ollama chose a 4,096-token context by default.
- Plain Goose already sent requests of up to 3,414 tokens, with none truncated.
- Kandev's task tools (51 on one endpoint in the 5 December fixture) would very likely push requests past 4,096. Ollama then silently drops part of the conversation.
- A model missing part of its context can answer the wrong prompt without Kandev or Goose misbehaving. The 5 December run did not record context size or truncation.

**Other observations:**

- **Goose's built-in tools.** Even with an empty profile, Goose enabled built-in tools: file write, `todo`, and `summon`'s `load`. The model wrote the bookshelf list to a file or a todo note instead of answering in chat, then looped on a failing `load` call. Role profiles should declare which extensions they allow.
- **Kandev's probe, reproduced.** An idle Kandev started its ACP probe immediately after startup. The probe created one Goose session, whose working directory was a `kandev-host-utility-…\goose-acp` folder under the user's Temp folder. This confirms the probe finding above.
- **Long home paths.** Kandev didn't start when its home folder had a long path. Binding its supervisor socket failed with `bind: invalid argument`, which is consistent with the Windows limit on socket path length. A short `KANDEV_HOME_DIR` worked.
- **Ollama stopped once during the session,** for an unexplained reason. Separately, `ollama list` launches Ollama's desktop app, which kills any other Ollama server it finds. Run tests against `ollama serve` alone.

**Still to run:** runs (b) and (c) through Kandev, with Ollama set up this way:

- started as `ollama serve` alone;
- `OLLAMA_CONTEXT_LENGTH=16384` and `OLLAMA_KV_CACHE_TYPE=q8_0`;
- the token count of every request logged.

If Kandev's record still files output under the wrong turn with no truncation, the runtime explanation stands.

### Model-free attribution test (7 December 2026)

`qualify/kandev-attribution.mjs` repeats the sequence with no model. It registers `qualify/fake-acp-agent.mjs` as a Kandev custom ACP agent. That agent tags every chunk with the prompt it answers (`[p1 …]`) and logs what it sent and when. The test runs Kandev v0.106.0 against a throwaway home with no agent CLI on its PATH, so nothing reaches real histories or Ollama. Three full runs gave identical results.

| Case | What the agent did | Kandev's record |
|---|---|---|
| `live-none`, `resume-none` | Nothing after the cancelled response | Correct |
| `live-late` | Three P1 chunks 0.2 s after answering `cancelled`, about 2 s before P2 arrived | Filed under P2's turn, written after P2 was answered |
| `live-late-tool` | The same, as tool calls (ACP asks clients to accept tool-call updates after a cancel) | Filed under P2's turn |
| `resume-late-unsaved` | Late chunks before the stop, kept out of the `session/load` replay | Held across the stop and restart, filed under the resume turn that P2 joins |
| `resume-late` | As above, with the chunks also in the replay | Filed under P2's turn |
| `resume-unsent` | Saved P1 text never streamed, carried only by the replay | Replay ignored; correct |
| Controls: P1 output sent inside P2's turn; a stale answer | The agent's own fault | Detected as the agent's fault |

**What this shows.**

- **Kandev has an attribution bug.** It does not attribute output by when it arrived. Output that arrives while no turn is active is buffered and filed under the next turn, even across a stop and resume. This is the 5 December symptom, reproduced without a model.
- **The `session/load` replay is not the cause.** Kandev discards replayed history, including text it never recorded.
- **Goose still has to be shown to produce such output.** Run (a) saw nothing from Goose after its cancelled response. However, the 5 December prompt involved a Kandev tool call, and a tool call finishing after the cancel is the most likely source. Runs (b) and (c) decide it.
- **Consequence under the decision rule:** Kandev's turn records can't serve as gate evidence until this is fixed upstream. Reply matching by nonce and assignment ID (section 3) is mandatory, not optional.

### Bookshelf runs (b) and (c) (16 December 2026)

`qualify/kandev-bookshelf.mjs` runs the bookshelf sequence through Kandev with real Goose. `qualify/acp-recorder.mjs` stands in as the `goose` on Kandev's PATH and logs every ACP line with its time. A recorder in front of Ollama logs each request's token count. Run `bt` is run (b) with a P2 that first calls a Kandev task tool, the shape of the 5 December instruction.

- **Setup:** macOS arm64, Kandev v0.109.0 (release archive, checksum verified), Goose 1.63.0, `qwen3.5:9b` on Ollama 0.40.22 (MLX runner, context setting 16,384), throwaway Kandev home and Goose profile, `GOOSE_MODE=auto`.
- **Precondition:** Kandev lists `goose-acp` only if `goose acp --help` on its PATH prints "Run goose as an ACP agent". Kandev's source sets a 5 s limit for that check (`commandCheckTimeout` in `detect.go`). The script runs the same check with Kandev's isolated HOME and environment, answers `--help` without the recorder, and waits up to 60 s for discovery. A later tester run got "no Goose profile"; the cause is not established.
- **What these runs test:** whether Goose sends content on the wire after its `cancelled` reply. They do not test Kandev's misfiling; the model-free test covers that. With the wait and the stop and resume in between, Kandev can file late output in a separate turn. The fake-agent self-test showed this: three late chunks, none in P2's turn.
- **Verdict rule, from the wire only:**
  - INVALID unless a `cancelled` reply follows the cancel.
  - LATE OUTPUT SEEN if content goes out after that reply: between turns, as an update to a tool call P1 started, or tagged as P1 output.
  - SUSPECT if P2's reply is not exactly the requested nonce line. Untagged stale text after P2 can only be caught this way, so the P2 content is saved for a manual check.
  - Otherwise NOT SEEN.
  - A line from the agent after the cancel that is cut short and is not valid JSON cannot be judged. It does not change the verdict, but the result lists it as a warning for a manual check.
- **Self-test:** `--self-test` uses the fake agent and no model. It reports LATE OUTPUT SEEN for late output before and after P2, SUSPECT for a stale answer to P2, and NOT SEEN for a clean agent. Two offline cases check that a failed Kandev start leaves no temporary home, and that a cut-short line after the cancel gives a warning.
- **Model-free test on v0.109.0:** same result as v0.106.0. `live-late`, `live-late-tool`, `resume-late` and `resume-late-unsaved` still file P1 output under P2's turn. The Kandev bug is not fixed. A repeat gave the same result with Kandev's HOME isolated. That repeat ran on the code before commit `e7fd2c6`, when every Kandev start isolated HOME. HOME isolation is now opt-in, and the attribution test keeps the real HOME.

| Run | Counted repetitions: cancel point | Verdict | Goose's own order |
|---|---|---|---|
| (b) resume, `bt` included | 5: once during thinking, three times during a running `sleep 40` shell call, once during the answer. One P2 really called `list_tasks_kandev`; in the other `bt` repetition the model answered at once | NOT SEEN 4, SUSPECT 1 (`bt-answer-1`) | Right: the interrupted tool result is stored before the `cancelled` reply |
| (c) fresh session | 2: once during thinking, once during a running shell call | NOT SEEN, 2 of 2 | Right |

**The SUSPECT repetition, checked by hand:** in `bt-answer-1`, P2's reply held P2's own tool work before the nonce line. That was a failed `list_tasks_kandev` call, a `list_workflows_kandev` call, a second `list_tasks_kandev` call (all new tool-call IDs), and two sentences about listing tasks. None of it was P1 content. In the 6 other counted repetitions the reply was exactly the nonce line.

**Not counted:**

- **Two INVALID repetitions:** run2 `b-answer-2` and run3 `c-answer-4`. Goose ended P1 with `Ollama stream stalled: no data received for 120s` 125 ms and 88 ms before the cancel.
- **Two repetitions with no result file:**
  - run2 `b-tool-3`: the same stall ended P1 at 12:07Z, before any cancel. The run was stopped there.
  - run4 `b-answer-3`: stopped at about 13:00Z for memory pressure.
- **run1:** aborted after its first repetition, because the Ollama recorder did not yet stop cancelled generations.
- **Inferred, not observed:** the model was probably writing a large tool call while it streamed nothing. No tool call appeared on the wire before any stall.

**Result: not reproduced.** In 7 real mid-turn cancels Goose sent no content after its `cancelled` reply, only session info, usage, config and command updates. Kandev's P2 turns held only P2's content. Goose did not produce the late output that Kandev's bug needs.

- **Limits:**
  - one 9B model;
  - 7 repetitions;
  - late output was watched for 10 s after the cancel before the stop, and then until P2;
  - only the ACP channel was recorded. Kandev's MCP tool calls go over HTTP and were not seen.
- **Kandev's turn records still can't serve as gate evidence.** The bug is real, and any harness or version that sends late output triggers it. Nonce and assignment matching stays mandatory.
- **Goose with Kandev sends 22,731 to 24,385 prompt tokens per request** (64 tools, 47 of them Kandev's). The MLX runner processed the whole prompt above the 16k setting, with no truncation logged. A runner that truncates at 4,096 or 8,192 tokens would cut most of it. That fits the 5 December context explanation, but these runs do not prove it.
- **Goose ends a turn when the model streams nothing for 120 s** (`Ollama stream stalled`).
- **A fresh Kandev session on the same task** gets a note about earlier sessions, not their conversation.
- **Isolation:** runs 1 to 4 gave Kandev the real HOME, so it also listed `devin-acp` from `~/.local/bin`; Devin was not used.
  - The bookshelf test now gives Kandev a throwaway HOME on macOS and Linux, so git under Kandev has no global identity.
  - The attribution and API coverage tests keep the real HOME; the isolation is opt-in in `kandev-lib.mjs`.
- **Not run:** a stronger model. The work stopped because of memory pressure on the 16 GB Mac. The 9B runner used 7.1 GiB, with a peak of about 10.7 GiB. Observed, but not saved to a file: `sysctl vm.swapusage` showed 12.2 GB of swap in use right after the stop.

### Session controls through the API (7 December 2026)

`qualify/kandev-api-coverage.mjs` exercises every session control afox needs against Kandev v0.106.0 and the scripted agent. All 11 controls work through the WebSocket API. Five have behaviour afox must design around.

| Control | API | Observed | afox must |
|---|---|---|---|
| Spawn | `task.create`, `session.launch` (intent `start`) | First answer in about 2 s; the agent process persists between turns | — |
| Child task | `task.create` with `parent_id` | Recorded | — |
| Prompt during startup | `message.add` while `STARTING` | Accepted and delivered in order. The message is filed under the first turn, its answer under a new one | Match replies by nonce and assignment, never by turn |
| Permission | `permission.respond` (`task_id`, `session_id`, `request_id`, `pending_id`, `option_id`) | Shown as a `permission_request` message, with `pending_action: "permission"` on the session | — |
| Cancel | `agent.cancel_turn` (`session_id`, `expected_turn_id`) | Turn closes, same process; a stale turn ID gets `CONFLICT` | — |
| Successor after cancel | `message.queue.add`, then `message.queue.auto_run.set` | `message.add` to a busy session is rejected. A queued successor stays queued after the cancel until auto-run is set again. Auto-merge, on by default, can fold adjacent queued messages together | Dispatch explicitly; queue one assignment at a time |
| Stop | `session.stop` | `CANCELLED`; the agent and its detached child process end. On v0.109.0 and macOS the detached child survived ([rows 1 and 2](#rows-1-and-2-first-runs-16-december-2026)) | Check child PIDs after a stop |
| Resume | `session.launch` (intent `resume`) | New process, `session/load` of the same native session | — |
| Worker crash | — | An agent that exits after accepting a prompt leaves the session at `WAITING_FOR_INPUT`, with `last_agent_error` set | Check `last_agent_error`, not the state alone |
| Archive | `task.archive` | Running session cancelled, processes end, `archived_at` set; the task state stays `IN_PROGRESS` | Use `archived_at` |
| Kandev crash | `session.recover` (action `continue_from_history`) | A plain resume gets `CONFLICT`. The explicit continuation starts a new native conversation seeded from Kandev's history; the interrupted prompt is not resent | Reissue the interrupted assignment |

# IMPLEMENTATION PLAN

_Updated 2026-12-05 to reflect the MARKET REVIEW, OTHER ORCHESTRATORS and the REVIEW above. Updated again 2026-12-07 after the hands-on Kandev evaluation in the [KANDEV EVALUATION](#kandev-evaluation) above. The changes on 12-07:_

- _**Integrate with Kandev** is now the working assumption. It still depends on the bookshelf test and three adoption checks (section 1)._
- _Under that assumption afox builds much less, and the supervisor runs as a Kandev parent task (section 2)._
- _Replies must match their assignment by content, not just by turn (section 3)._
- _The gate is enforced where tickets close and merges happen (section 4)._
- _Track L keeps only the `fleet` fixes that prevent damage (section 6)._
- _Run (a) of the bookshelf test is recorded in section 1 and in the [bookshelf follow-up](#bookshelf-follow-up-7-december-2026)._

_**Status on 2026-12-17: the pilot is decided. Build, thin:** the gate service's own ACP dispatch is the base, and Kandev is not used in the first release. This replaces the Integrate working assumption above. The [pilot decision record](#pilot-decision-record-17-december-2026) in M0 gives the evidence, the risks, what would reverse it, and what the first release includes. Sections 1, 2, 6, 7 and 8 are marked where the decision changes them._

**Release goal.** An operator can:

- assign a ticket to a developer, and have a different coding harness verify the result;
- stop or resume work;
- recover after restarting afox;
- see which worker accepted each assignment, which revision was verified, and which work is still running.

Opening a project creates zero worker conversations. Workers add nothing to the user's own harness history or memory unless a role's retention policy says so. The workflow runs on Windows, macOS and Linux with the terminal detached.

**What the rest of this document establishes, and what follows for the plan:**

- **Afox is a launcher today.** It types into terminals and reads their screens, so it can neither confirm delivery nor report state ([REVIEW](#review)). Every milestone below replaces an assumption with an observed result.
- **Running a different CLI per role is no longer distinctive** ([MARKET REVIEW](#market-review)).
  - Kandev already registers the whole target roster, with workflow stages and tested cancellation.
  - Routa already ships evidence-based verification, Orka rejects stale reviews, and Metaswarm runs Beads-backed cross-model review.
  - What remains distinctive is afox's ticket policy: one writer at a time, a disposition for every finding, a retest after every fix, escalation to ARCHITECT on the fourth cycle, evidence bound to a revision, and a deliberate local-or-hosted choice per role.
  - **Build only what a pilot shows is missing.**
- **Kandev passed most of the control checks on native Windows, without tmux or WSL** ([KANDEV EVALUATION](#kandev-evaluation)). It covered:
  - creating a task without starting an agent, and detecting a duplicate assignment, including after a restart;
  - cancelling exactly the intended turn;
  - recovering the same native conversation;
  - recognizing a repeated send;
  - messaging and stopping across harnesses, with a script issuing the calls.

  Two limits remain:
  - **No revision-bound closing.** Nothing ties closing a ticket to the revision that was tested.
  - **An unexplained result.** After a cancelled turn and a resume, Kandev recorded the old prompt's answer under the new turn's ID. A completed turn with a plausible reply is therefore not evidence.

  Six claims about Kandev's source were rechecked against the tagged release on 2026-12-07, and all held.
- **The harnesses already have machine interfaces.** On this machine Goose answered an ACP `initialize` and Codex answered an app-server initialization. Use those interfaces, and keep the terminal path as a fallback labelled as such.
- **The five requirements of the original `/orchestrate` request still apply** ([OTHER ORCHESTRATORS](#1-what-you-asked-for)). The table shows where each one is met.

| Requirement | Where the plan meets it | Milestone |
|---|---|---|
| **Pure orchestrator** | The supervisor role gets no write access where the harness can enforce that. Otherwise it runs in supervised mode, and the gap is shown before dispatch. Ticket transitions are coordinator decisions, never supervisor edits. | M2 |
| **Model and effort** | Chosen per assignment from the role catalog and the project policy. If the harness can't apply a change to a live session, the change starts a new worker and the ledger records it. | M1 |
| **Close and reactivate** | Start, stop, pause, resume and end, per worker, with native session IDs and verified continuity. Under Integrate, these come from Kandev and afox records the evidence. | M1–M2 |
| **Communication** | Messages are addressed by project, ticket attempt and worker ID, and carry correlation IDs, acknowledgements and timeouts. Delivery waits until the worker is idle. | M2 |
| **Coordination** | The ticket gate, dependencies kept in Beads, retry caps that park a task as blocked, an admission barrier for pause, and reconciliation after a restart. | M2 |

**First delivery.** One headless workflow on two harnesses: Goose with Ollama as the local reference, and Codex CLI as the hosted reference. It runs through Kandev if the remaining pilot checks pass, and through afox's own adapters otherwise. **Decided 17 December: afox's own adapters** ([pilot decision record](#pilot-decision-record-17-december-2026)). Other harnesses are added one at a time, after each passes the same contract. Claude Code is the third, because it is the shipped developer.

## 1. Decide what to build: run a pilot before writing a coordinator

The MARKET REVIEW's decision stands: compare before writing a coordinator. M0 combines that pilot with the contract fixtures, so its outputs are useful whichever way the decision goes.

**Status of the candidates on 2026-12-07** ([the MARKET REVIEW's pilot](#a-pilot-that-can-change-the-decision)):

- **Kandev: partly run** ([KANDEV EVALUATION](#kandev-evaluation)). Release v0.106.0 ran on native Windows x64.
  - Real model turns: only Goose with `qwen3:8b`.
  - Codex: session controls and messaging only. It came up on `gpt-6.2-astra` despite an attempted local configuration.
  - Not exercised: Claude, Devin, Gemini, OpenCode, native Copilot.
  - Each test ran once.
  - Its license is AGPLv3. Running it unmodified as a local service, and integrating through its published API, is the low-coupling path.
- **acpx: only if needed.** Run afox's thin adapter over acpx only on scenarios Kandev fails. Use a direct ACP client of about 200 lines, or the Codex app server, where acpx loses an identity, event or control afox needs. AWS CAO, which now offers tmux and Herdr backends, is the fallback reference.
- **A plugin: only if Codex must lead.** Augani's agent-orchestrator is the candidate. porch only if the lead harness must be interchangeable and Kandev fails.
- **Policy references, not candidates:**
  - Routa, for evidence per acceptance criterion and an independent verifier;
  - Orka, which rejects a review that cites evidence from another commit.

**Coverage of the six pilot scenarios so far:**

| Scenario | Kandev result | Still needed |
|---|---|---|
| Design request while the tester's CLI is missing | A reviewer created with `start_agent:false` stayed at zero sessions. An empty board still created one native Goose session through Kandev's background probe. | The missing-tester case itself, and a count of probe sessions against the user's real harness profiles. |
| A cold worker receives an assignment from another harness | A script used the Codex task's MCP endpoint to message the Goose parent, which answered with the nonce. The Goose parent's tools then stopped the Codex child. | Delegation decided by a model. Codex and Claude doing real work. |
| Stop arrives just as the next turn starts | Cancelling the completed turn returned `CONFLICT`. Cancelling the running turn by its ID succeeded. | What happens to child processes. Kandev counts an escalated cancel the agent never acknowledged as confirmed. |
| Restart between delivery and acknowledgement | A duplicate task was caught across a full restart. A repeated send returned the original receipt. A lost acknowledgement on archive turned out to be committed. | The restart case itself, for a message. |
| Revision changes after TESTER passes | Not supported. Kandev has no such contract. | Afox's gate (sections 4 and 6). |
| CLI upgrade, then the UI disconnects | Only Kandev's version-catalogue tests ran: 9 passed. | Adoption gate row 4. |

**Next, in this order:**

1. **The bookshelf test.** After a cancelled turn and a resume, Kandev recorded the cancelled prompt's answer under the new turn's ID. This test finds out whose fault that is.
   - **Status on 2026-12-07:** run (a) is done. Goose without Kandev answered correctly in all three repetitions, and stored its messages in the right order ([bookshelf follow-up](#bookshelf-follow-up-7-december-2026)). A model-free test then showed that Kandev files output arriving between turns under the next turn ([model-free attribution test](#model-free-attribution-test-7-december-2026)). Runs (b) and (c) remain, to show whether Goose produces such output.
   - **Status on 2026-12-16:** runs (b) and (c) are done ([results](#bookshelf-runs-b-and-c-16-december-2026)). In 7 real mid-turn cancels Goose sent no content after its cancelled reply, so the mismatch was not reproduced (one 9B model, see the limits there). The Kandev bug remains in v0.109.0, so Kandev's turn records are still not gate evidence.
   - **Sequence:** send a long prompt, cancel it mid-turn, stop the session, and resume the same native session. Then send a short assignment that asks the worker to reply with a nonce and the assignment ID only.
   - **Runs:**
     - (a) directly against `goose acp`, without Kandev;
     - (b) through Kandev;
     - (c) through Kandev with a fresh session instead of a resume.

     Run (a) and (b) with `qwen3:8b`, and once more with a stronger model.
   - **Comparison:** check whether Goose's own message log has the new prompt before the stale answer, and compare that with Kandev's turn records.
   - **Setup:** use a temporary Goose profile, so the test adds nothing to the user's history. Start Ollama as `ollama serve` alone, with a 16k context and an 8-bit cache, and log every request's token count, because the default 4,096-token context is a likely confounder. It is local and costs nothing.
   - **If Kandev attached output from before the new prompt to the new turn,** that is a runtime bug. It blocks Kandev for gate evidence until fixed upstream, and the acpx comparison runs next. _(17 December: confirmed by the model-free test; the comparison is closed in step 3 below.)_
   - **If Goose's log shows the stale answer generated after the new prompt,** that is model or context behaviour. Every runtime has to design around it (section 3), so proceed.
2. **Rows 1–3 of the [adoption gate](#adoption-gate),** on a disposable repository:
   - a real Beads ticket, with Goose and Codex each taking a turn as supervisor, and Claude added as the developer;
   - stop and recovery while the worker runs a harmless child process;
   - review and close, with the revision advancing after TESTER approved it, through the fourth correction cycle.

   Codex and Claude need a hosted test budget (section 8).
3. **The acpx comparison,** only for the scenarios Kandev failed.
   - **Closed on 2026-12-17.** The acpx bullet above names a fallback: "a direct ACP client of about 200 lines". `src/gate/acp.mjs` is that client (141 lines), and row 3 ran on it. acpx itself was not run. The [pilot decision record](#pilot-decision-record-17-december-2026) takes this direct client as the base.

**One counterexample outweighs a long feature list.** That covers lost work, unintended routing to the cloud, or approval of a stale revision.

| Outcome | Condition | What afox ships |
|---|---|---|
| **Adopt** | A product passes every required operation, including the gate, under the project's account, privacy and platform constraints. Kandev's evaluation already shows it has no revision-bound closing, so this outcome is unlikely. | Role contracts, the ticket policy, Beads closure and qualification tests, as configuration for that product. `fleet` is retired after migration. |
| **Integrate (working assumption: Kandev)** | Transport passes, and the remaining gaps are specific to ticket closure. | An afox policy service on Kandev's regular Kanban: the gate, the assignment ledger, reply matching, the dispatch guard, isolation, cost, and qualification tests (section 2). |
| **Build** | The pilot reproduces gaps that no candidate can close cheaply, for example if the bookshelf test shows Kandev misattributes turns. | The coordinator described in sections 2 to 5. |

**Outcome, 17 December 2026: Build, thin** ([pilot decision record](#pilot-decision-record-17-december-2026)). The model-free test showed that Kandev misattributes late output, on v0.106.0 and v0.109.0, which is this table's Build condition. Row 3 is met through the gate service's own dispatch; it was not tried through Kandev. Row 1 fails in every runtime.

## 2. Architecture and ownership

### Integrate with Kandev: what afox takes, what it builds, what it avoids

_Not taken on 17 December ([pilot decision record](#pilot-decision-record-17-december-2026)). Kept as the plan to return to if a reversal condition there comes true._

| Take from Kandev | Afox builds | Don't depend on |
|---|---|---|
| Lazy task creation (`start_agent:false`), and duplicate detection by `external_id`, including across a restart. | **The gate service,** enforced at Beads closure and at merge (section 4). | **Office mode.** It is off in production, and its approvers are agents. |
| Cancelling a turn by its ID, with a stale ID returning `CONFLICT`. | **The assignment ledger:** ticket, attempt, assignment ID, nonce, revision, and Kandev task, session and turn IDs and receipts. It is kept beyond Kandev's 7-day receipt retention. | **The workspace coordinator.** It is off in production. |
| Stopping a session, recovering the same native conversation, and restarting with the transcript preserved. | **Reply matching** by content (section 3). | **Dependency editing on regular boards,** which is still in progress. Dependencies stay in Beads. |
| Sends with operation IDs, replay detection, queued delivery to busy workers, and interrupts from a direct parent. | **The dispatch guard:** the effective model and backend checked against policy, enforcement gaps, and retention (section 5). | **The external MCP endpoint for control.** It omits stop, spawn and messaging. |
| The worktree executor, and one level of parent and child tasks. | **Isolation of harness state,** and a count of probe sessions. | **Kandev's "confirmed" cancel as an observation.** An escalated, unacknowledged cancel counts as confirmed there. |
| Version pins with prepare and rollback, and a reviewed weekly pin refresh. | **Cost accounting.** Kandev's budgets exist only in Office mode, and usage comes from each CLI. | **Advertised capability flags.** Gemini advertises resume while Kandev's runtime turns recovery off. |
| The agent registry and ACP adapters, including per-version exceptions such as Devin's MCP transport override and the OpenCode process-group kill. | **Role contracts,** turned into Kandev agent profiles and prompts. | |
| A web UI with passthrough to a real terminal; no tmux on Windows. | **Qualification tests** and the capability registry. Kandev's own tests lag: its native Codex test expects 0.154.0, while the release pins 0.172.0. | |

**Where the supervisor runs.**

- ORCHESTRATOR is a Kandev parent task. DEVELOPER, TESTER, REVIEWER and ARCHITECT consultations are its child tasks, which is exactly the one level of children regular Kanban supports.
- TESTER and REVIEWER request their own workspace at the handed-off revision, instead of inheriting the parent's, where inherited files can conflict.
- The afox coordinator drives the lifecycle through Kandev's REST and WebSocket API, and exposes the gate to ORCHESTRATOR as a tool. **First, confirm the API covers spawn, cancel, stop, recover and archive.**

### Build: the afox coordinator

This subsection describes the Build outcome, decided on 17 December. Its base is the gate service's ACP dispatch. **The first release builds only the list in the [pilot decision record](#pilot-decision-record-17-december-2026), item 10.** The SQLite store, the terminal UI, the tmux view and the MCP agent tools below are deferred there, each to a named milestone; until then the gate's JSON-lines log and ledger are the store. Under Integrate, the execution store (reduced to the assignment ledger and policy state), the policy file, the capability registry and the role catalog remain afox's. The harness adapters and most of the lifecycle work are Kandev's.

Build a local TypeScript coordinator with a CLI.

- **The coordinator** owns assignments and policy.
- **Each adapter** owns its child process or remote connection, and translates events specific to its harness into afox observations.
- **A terminal UI, a tmux view, and agent-callable tools** all use the same local control API.
- **Storage:** execution state goes in SQLite. Beads stays the project's ticket tracker, and Jira is treated as an external tracker when configured.

| Component | Responsibility |
|---|---|
| **Coordinator** | Admit work within project limits, enforce role authority, drive the ticket gate, and distinguish requested actions from observed outcomes. Start or reconnect the local service when needed. |
| **Execution store** | Persist the project, ticket attempt and its ownership generation, revision or snapshot, worker ID, native session and turn IDs, assignment ID and nonce, last observed state, timestamps, evidence and artifacts, outstanding deliveries, and usage. |
| **Policy file** | The fixed gate transitions, kept in a small versioned file: test, review, disposition, retest, escalation. The supervisor proposes how to split the work; the coordinator enforces the transitions. Microsoft Conductor's versioned workflows are the model. |
| **Harness adapter** | Discover the executable and version, negotiate features, create or load a session, deliver work, stream events and usage, cancel a turn, and close or detach according to the agreed policy. Report unavailable capabilities explicitly. |
| **Capability registry** | Results per runtime version × harness version × adapter version × OS × operation. Record the CLI, the adapter and the effective model separately. Note whether afox can pin the binary or the vendor manages it. Label results from a terminal-only adapter "operator-observed". |
| **Role catalog** | Declare each role's trigger, inputs, allowed effects, required capabilities, model and effort preferences, retained context, expected output, and escalation path (section 4). A catalog entry allocates no process. |
| **Operator and agent interfaces** | Expose the same scoped commands and status to an operator CLI and to authorized agents, the latter over MCP: `spawn`, `send`, `status`, `cancel`, `close`. Offer tmux as an optional view, or for handing a session to a human in the harness's native terminal interface. |

**Pick an execution mode for each request.** This follows the [provider guidance](#what-providers-actually-recommend).

- **Consultation:** a short, read-only question with no retained conversation, such as whether a migration is backward-compatible.
- **Named worker:** a conversation kept for a whole ticket, such as a developer who will receive fix requests.
- **Bounded batch:** independent read-only checks run in parallel, then joined.

A role contract can also be applied inside an existing worker without allocating a process. For example, a worker can load a project's test guide in place, as Goose recipes do.

**Keep harness, backend and model separate in configuration.**

- Goose with Ollama and a local model, and OpenCode with GitHub Copilot and a hosted model, are different combinations. Native GitHub Copilot CLI gets its own harness identity.
- Before dispatch, validate the effective account, workspace, permissions, model and effort, and retention requirements.
- Credentials stay in each harness's normal credential store. Where isolating a worker's state would also separate its credentials, record that trade-off per harness (section 5).
- Read model lists from the harness, using `codex debug models` or ACP's model option. A model missing from afox's own list is a warning, not an error.

**Platform and language.**

- Use the existing Node code. The control path needs no zsh and no MSYS2.
- Reconsider Rust only if measurements identify a requirement TypeScript can't meet economically: distribution, the terminal, or process supervision.
- A native helper can solve a platform-specific process problem without porting the product. The Kandev evaluation confirms the language is not what decides the outcome.

## 3. Lifecycle contract

**Identities.** The project run, ticket attempt, worker, conversation and turn each get their own identity.

**Commands and results.**

- Every command carries a caller and a request ID.
- Its result includes the affected identity, the latest observed state, the source and time of that observation, and any remaining uncertainty.
- Each result says whether the action was **requested**, **acknowledged by the harness or runtime**, or **observed to take effect**.
- On a terminal-only adapter, "observed" can only mean operator-observed. That adapter never sends keystrokes while a permission prompt may be open, because typed keys can answer the prompt.

| Proposed operation | Guarantee and evidence |
|---|---|
| **Start worker** | Check the required capabilities, then establish the intended workspace and the native session's identity. Return ready, waiting for the user or for authentication, failed, or unknown. An open pane is not evidence of readiness. |
| **Assign / send** | Persist a delivery before sending it. Correlate acceptance and the eventual result with the assignment ID, **and check the reply's content** (below). Every assignment restates the role contract, because harnesses that receive the brief as a user message can lose it to compaction or `/clear`. An echoed prompt proves only that bytes reached a terminal. |
| **Stop turn** | Request cancellation of one specific active turn, then wait for a terminal event or report a timeout or unknown outcome. **The successor-turn case:** if turn B replaces turn A while a stop for A is in flight, B keeps running. A runtime may count an unacknowledged, escalated cancel as confirmed, as Kandev does; record that as escalated, not observed. Report separately what happened to tool processes and remote jobs. A stopped turn can't undo effects that already happened. |
| **Pause workflow** | Persist an admission barrier, so no new assignment starts. By default active turns drain. An explicit interrupt option requests cancellation and shows which turns or child jobs remain active. Map the runtime's own pause modes onto this explicitly; Kandev's include cancelling a turn, parking queued input, suspending an idle ACP process, and stopping a session. |
| **Resume** | Resume scheduling explicitly. To restore a conversation, address its native session ID and verify continuity: the restored conversation must contain the right ticket. If restoring isn't possible, offer a fresh worker with a recorded checkpoint, and label the change of context. |
| **Hand over to a human** | The coordinator releases the session, and the operator resumes it in the native terminal interface (`claude --resume`, `codex resume`, `goose session --resume`, or Kandev's passthrough). When the operator hands it back, the coordinator reacquires the session and reconciles its state. |
| **End worker** | Close the logical worker, account for owned processes and external jobs, and record what happened to its conversation and evidence. Ending a worker, archiving its conversation, and deleting its history are separate outcomes, each visible to the operator. After a lost acknowledgement, read the state before writing again. Kandev's archive committed even though the caller's connection reset. |
| **Status** | Show queued, starting, ready, working, awaiting approval, blocked with a question, rate-limited, authentication failed, disconnected or unknown, and terminal outcomes. Show the ticket, revision, effective harness and model, age of the last event, and how much of the cost is measured. |

**Reply matching.**

- Every assignment carries a ticket attempt, an assignment ID, a nonce and the revision. The worker's reply and every artifact must name all four.
- A reply that doesn't match is rejected and recorded, not resent blindly. **A completed turn with a plausible reply never advances a ticket.**
- After a cancelled turn, the next assignment to that conversation states that it supersedes the cancelled one, naming its ID.
- If the bookshelf test shows stale context surviving a resume, gate stages use a fresh session per assignment.

**Assignment, restart and reassignment:**

- Record an assignment and its pending delivery in one atomic transaction.
- On restart, reconcile the native session and turn before resending, as OpenAI's Symphony reconciles running work against the tracker.
- If the harness can't prove whether it accepted an operation with external effects, show an ambiguous attempt for the operator to resolve.
- Reissuing the same request must not allocate another paid worker. Under Kandev, create tasks with the ticket attempt as `external_id`, and send with operation IDs.
- Reassignment creates a new ownership generation, so a late result from the old worker can't advance the ticket.

## 4. Roles, policy and evidence

**Define each role once, independent of harness.**

- What it declares: activation trigger, inputs, allowed effects, required capabilities, model and effort preferences, retained context, outputs, and escalation conditions.
- Format: frontmatter plus a body, as in CAO's agent profiles.
- Each task follows devsforge's schema: `acceptanceCriteria`, `outputs`, `dependencies` and `maxAttempts`. A task that reaches its cap is parked as blocked, and independent work continues.
- Specialists (planner, security, database, docs, release) are catalog entries too, allocated only when triggered.

[Role comparison](#roles-and-the-workflow-they-serve) · [devsforge](#4-devsforgeorchestrator-checked-2026-12-05)

**Generate each harness's version of a role from that single definition.**

- Under Integrate, the output is a Kandev agent profile plus a prompt.
- Use a system prompt where the harness has one, the first message where it doesn't, and a short form for small local models. The short form replaces the hand-written `config/roles.local.yml`.
- **Where the harness enforces tool limits, pass them:** Claude Code's `--disallowedTools` and `--tools`, Copilot CLI's `--deny-tool`, OpenCode, Kiro. Kandev profiles carry CLI flags, so enforcement still depends on each harness.
- **Where it only has the prompt** (Codex and others), make that version longer and stricter, and show the gap before dispatch.
- **Project specifics come from the target repo** as guides, not from the role. Deliver them with the assignment or through each harness's native mechanism; Claude Code never reads `.agents/`.

**The supervisor's contract** draws on the [`/orchestrate` ingredients](#7-recommendation-and-ingredients-for-orchestrate):

- it never implements;
- it routes work using a model and effort table;
- it returns at most 20 lines with `path:line` anchors, and puts bulk data in files;
- it asks at most three clarifying questions before starting;
- the verifier, not the worker, decides escalation.

**Handoff artifacts** make work portable across harnesses. Each names the ticket attempt, assignment ID, nonce and revision.

- **DEVELOPER to TESTER:** how to run it, what changed, and which acceptance criteria it addresses.
- **TESTER's verdict:** for each acceptance criterion, the environment, command or observation, verdict, and untested cases. Missing credentials produce `blocked` with a reason. This is the Routa model.
- **REVIEWER's findings:** each with a severity (Critical, Important, Minor or Nitpick, and the action each requires), a code location, the consequence, and the evidence that would close it.
- **DEVELOPER's disposition** of every finding: fixed, follow-up filed, or rejected with a reason.

**The gate.** Afox implements the README's gate:

- evidence is bound to a revision, and a new edit invalidates it;
- every fix is retested;
- a failed retest followed by a correction starts a new review cycle;
- the fourth cycle goes to ARCHITECT;
- a ticket closes only when the gate reaches a terminal decision.

[Existing gate and pane-lifecycle decision](README.md#afox--functional-specs)

**Where the gate is enforced: only where tickets close and merges happen.**

- Agents get no permission to close gated Beads tickets. Afox closes them after the gate reaches a terminal decision.
- A merge check rejects any revision without current evidence.
- A plugin that reacts to a state change may act after the ticket has already closed. Neither Kandev's regular workflows nor its Office mode tie closure to a tested revision.

**Fixtures.** Test the gate with three cases, which M0 writes:

- an Orka-style stale-evidence rejection;
- a repeated request for the same review, as distinct from allocating a second reviewer;
- fourth-cycle escalation.

**Default: TESTER and REVIEWER read a fixed snapshot of the handed-off revision.**

- The snapshot is a read-only worktree at the commit, or an immutable snapshot of uncommitted changes. Under Kandev it is a child task that requests its own worktree.
- DEVELOPER can then keep working without invalidating what they are examining.
- The REVIEW records the alternative, one checkout with an enforced writer. Choose in M2; the stale-evidence fixture must pass either way.

## 5. Safety, isolation and cost

**Authority:**

- Agent-callable tools are scoped by role and project.
- A peer message carries no authority; only afox's gate advances a ticket.
- Anything a worker read from web pages, logs or databases is untrusted input to the next role.
- Routing never relies on the names Claude's `ListAgents` shows across the whole machine. Worker IDs are scoped to the project.
- **TESTER's MCP servers reach production-shaped systems** (`mcp__mysql`, `mcp__cloudwatch`, `mcp__browser`). Give them read-only credentials or run TESTER in supervised mode. External MCP servers in a Kandev profile start from allow-all, so set TESTER's explicitly.
- **At dispatch, show the effective settings:** harness, backend, model, account, workspace, tools, approval mode, and retention policy.
- **Dispatch guard:** before the first prompt, read the model and backend the live session reports, and block dispatch if they break the project's policy. A local-only project refuses a hosted fallback. In the Kandev evaluation, Codex reported `gpt-6.2-astra` despite an attempted local configuration. An installed executable, a registered profile, a ready session and a verified inference backend are four separate checks. [Failure modes](#failure-modes-beyond-cli-compatibility)
- **Kandev's own boundary:**
  - Keep it on loopback, or turn on its authentication. With authentication off, anything that can reach its port is administrator, and can start agents with the user's credentials.
  - Its worktrees isolate Git checkouts, not processes, network or credentials.

**Isolation:**

- Where the harness supports it, workers run with separate state (for example a dedicated `CLAUDE_CONFIG_DIR`) and with memory off.
- Workers are tagged, and cleaned up through native archive and delete commands according to the retention policy.
- If a harness can't separate state, or separating it would also separate credentials, show before dispatch that the worker shares the user's history and memory.
- **Count native conversations, background probes and model turns separately,** including the runtime's own probes. An empty Kandev board still created one native Goose session through its host probe.
- **The baseline to beat:** your Goose history holds 94 empty sessions from `fleet` launches in September, 84 in the afox folder and 10 in the MSYS2 home folder.
- **Check after every run:** unless retention says otherwise, no worker session or probe appears in the user's own Claude `/resume` list, Codex threads or Goose sessions, and the user's memory files are unchanged. [Start workers when work exists](#start-workers-when-work-exists)

**Cost:**

- Take usage from each adapter's or runtime's structured events, counted once per request.
- Read transcript logs only as a fallback, labelled "estimated", because Claude documents its transcript format as unstable and Codex is moving session history into SQLite.
- Missing data shows as unmeasured, never as zero. Kandev's budgets exist only in its Office mode, so afox's accounting applies under Integrate too.
- Keep prices current, including both cache-write tiers. Charge native descendants and retries to the ticket where they can be observed.
- **A soft threshold controls admission of new work.** Advertise a hard cap only where the backend enforces one, such as Claude's `--max-budget-usd` in print mode. Elsewhere, "stop" means cancel the turn and close admission.
- **Report:** worker starts, billed turns, measured, estimated and unknown spend, retries, human interventions, cost per accepted ticket, and time to resolution.

## 6. Delivery sequence

### L — Prevent damage while `fleet` is still in use (start now)

`fleet` remains the only working path until the M4 cutover. Under Build (decided 17 December) it is retired after migration, as it would be under Integrate, so fix only what can destroy work, and correct what misleads a reader. [Appendix A](#appendix-a-code-level-findings-from-both-reviews-first-passes) · [Inconsistencies in the repo](#inconsistencies-in-the-repo)

| Fix | Exit evidence |
|---|---|
| **Window ownership and layout:** record the window ID and an ownership marker, and replace only a window afox owns. Rebalance panes while splitting, and keep the old fleet until the new one is ready. This also covers `afox-e91`. | Regression test: an unrelated `fleet-notes` window survives a launch of five dummy roles at 80×24, both when the launch succeeds and when it fails. |
| **Held panes:** `src/fleet/hold.sh` passes the first line through to the provider. | A held pane's first assignment reaches the provider, checked with a nonce. |
| **Global side effects:** run on a dedicated tmux server with its own config. Stop re-pointing `~/.tmux.conf`, and stop setting `destroy-unattached` on the caller's session. | A dry run and a real run both leave `~/.tmux.conf` and the caller's session options unchanged. |
| **Documentation:** <br>• separate the five documents merged into the README; <br>• fix the stale comparison rows, the model tables, the fleet skill's "unverified" note, the `.agents/` claim, the claim that Copilot is "not a standalone CLI", and the status of `afox-m1z`; <br>• state plainly that `--cost` overstates spend and that the budget stop doesn't stop a running agent. | Every claim in the README matches the code, or a dated observation. |
| **Backlog:** reconcile the Mac's Beads database (`afox-2cq`). The gate work needs these tickets whichever runtime wins. | `issues.jsonl` contains `afox-99q`, `afox-2fc`, the `afox-3u9.x` tickets and `afox-702`. Done 2026-12-16; `afox-5lf` was dropped as obsolete (M1–M4 replace it). |

**Deferred unless `fleet` stays beyond the pilot:**

- the `src/cost/cost.mjs` rewrite and a budget stop that actually stops;
- the Copilot template, `bin/board.mjs` on Windows, the model-list check, and the stricter config parser (`afox-pqw`);
- setup scripts and pane borders (`afox-wbv`).

**The Windows port tickets** (`afox-r0s`, `afox-899`, `afox-uvj`) mostly lose their purpose, because Kandev ran on Windows without tmux or WSL. Pause them until the pilot decides. **Decided 17 December (Build):** they stay paused; they port `fleet` (MSYS2 and tmux), which M4 retires. Native Windows for afox's own dispatch gets a new M3 ticket instead.

### M0 — Finish the pilot, and write the contract fixtures

**The Kandev leg ran on 2026-12-05.** Section 1 lists what remains: the bookshelf test, adoption gate rows 1–3, and acpx only where Kandev fails.

**In parallel, write the fixtures that qualify any runtime.** First, a deterministic fake harness that can:

- delay readiness;
- require approval;
- acknowledge an assignment;
- disconnect after accepting one;
- leave a child job running;
- start a successor turn while a stop for the previous turn is in flight;
- answer the previous prompt instead of the current one.

Then write the section 4 policy fixtures against it.

**Status on 2026-12-07:**
- **Done:** the fake harness (`qualify/fake-acp-agent.mjs`) with every behaviour above, plus late output after a cancel, as text or as tool calls.
- **Done:** the Kandev turn-attribution test and the API coverage check, built on that harness ([findings](#model-free-attribution-test-7-december-2026)).
- **Done:** the gate (`src/gate/gate.mjs`), with the three section 4 fixtures as tests. It is a pure state machine, not yet wired to Beads or Kandev; that wiring is M2.

**Status on 2026-12-17: M0 is done.** Rows 2 and 3 are met (row 3 through the gate service only), row 1 is not met, and the [pilot decision record](#pilot-decision-record-17-december-2026) below covers every exit item.

**Exit evidence:**

- **A recorded decision** (adopt, integrate or build) with, for each candidate run, the scenario results, operator time, manual relays, unsupported operations, patches and cost.
- **The bookshelf result,** attributed to the runtime, the harness, or the model.
- **Per harness:** runtime, executable and adapter versions, OS, authentication mode, the reported model and backend, session and turn identity, cancellation outcome, and restore result.
- **Probes:** a count of probe sessions and model turns created without any assignment.
- **If building:** the transport chosen for each harness, and the gap that justified each direct adapter.

[acpx session semantics](https://github.com/openclaw/acpx/blob/main/docs/sessions.md) · [ACP session loading](https://agentclientprotocol.com/protocol/v1/session-setup)

#### Pilot decision record (17 December 2026)

**Decision: Build, thin.** The gate service's own ACP dispatch (`src/gate/acp.mjs`, `src/gate/service.mjs`) becomes the base of the afox coordinator. Kandev is not used in the first release. This closes M0 (afox-739).

- The orchestrator took this decision while the user was away, as the user asked. **ASSUMPTION:** the user reviews it and can reverse it.
- "Thin" means: build only the M1 list below for Goose and Codex, headless, macOS first. Do not build all of section 2's coordinator at once.
- Sources are sections of this file, in brackets. "Not measured" means that no record exists. acpx and the plugin paths were not run (section 1: "only if needed").

**1. Evidence per candidate run** [What actually ran; Session controls; Rows 1 and 2; Row 1, second attempt; Row 3 through the gate service]

| Item | Kandev v0.106.0, Windows x64 (5–7 Dec) | Kandev v0.109.0, macOS arm64 16 GB (16–17 Dec) | Gate service, own ACP dispatch, macOS (16–17 Dec) |
|---|---|---|---|
| Lazy start / tester missing | `start_agent:false` stayed at 0 sessions; missing-tester case not run | Not measured | Not measured |
| Cold worker, other harness (row 1) | Pass, script-driven (nonce `JUNIPER`) | NOT met. First runs: 1 of 4 end to end. Second attempt: Codex supervises Goose 2 of 3, Goose supervises Codex 0 of 3 | Not run. In row 3 the gate, not a model, gave the assignments |
| Stop as next turn starts | Stale turn ID → `CONFLICT`; running turn cancelled | Turn closed in ≤0.6 s (fake, Goose, Codex) | Mid-turn cancel with ACP `session/cancel` (afox-zlt): Codex closed the turn as `cancelled` in 0.15 s. On a timeout: cancel first, then SIGTERM, then SIGKILL for the group |
| Child process after cancel / stop | Detached child ended at stop | Goose child ended at cancel; Codex child ran until stop; detached child survived stop | Cancel and stop (afox-zlt): Codex's `sleep` ended at the cancel and at the stop, and the kept worker answered the next turn; the fake's plain and detached children the same. Goose not run on this Mac with Docker running. Not stopped: a child that double-forks into a new session (reported), or one that starts within a second of a crash [M2 gate service, cancel; known limits] |
| Restart between delivery and ack | Dedup across full restart; replayed send → same receipt | Stand-in afox ledger: 6 of 6 resolved once; 3 of 3 explicit unknown, nothing resent | Not measured with a real harness. A lost worker is logged and its assignment goes to a new owner (row 3 run 4). Fake agent, assignment ledger (afox-bu0): resolved once 1 of 1, explicit unknown 1 of 1, nothing resent. Codex, same ledger: mid-turn kill → unknown; finished turn → recovered by nonce |
| Revision advance after TESTER (row 3) | Not supported by Kandev | Not run through Kandev | **Met** in run 4: 5 refusals, then close and merge at r2. Fourth cycle met in run 9 only: scripted DEVELOPER, Codex at medium effort in all judging roles |
| CLI upgrade, UI disconnect (row 4) | Kandev catalogue tests only: 9 passed | Not measured | Not measured |
| Goose prompt size, requests with tools | Not measured | 20,290–25,518 tokens, 64 tools (47 are Kandev's). First request: 20,558 and 20,564 (second attempt) | 5,066–12,951 tokens, 17 tools (up to 7,757 with the 9B, 12,951 with the 4B). First request: 5,066–5,121 |
| Operator time | Not measured | Not measured | Not measured |
| Manual relays | 0 by a human; software issued the tool calls | 0 by a human; the runner sent its own correction template twice (row 1) | 0 text relays. One manual repair: run 2, files that Goose wrote were moved by hand, then `merge` was run again |
| Unsupported operations | Revision-bound close; control through external MCP (no stop, spawn, messaging); budgets outside Office; Gemini recovery off | Stop does not end a detached child; Kandev crash → new conversation, prompt not resent; late output misfiled | Resume of a named worker; a write boundary for Goose; Windows and Linux unit-tested only |
| Patches | None to Kandev. Workarounds: short `KANDEV_HOME_DIR`; Codex npm cache prepared; run outside the Windows sandbox | None. Workarounds: 60 s discovery wait for `goose acp`; recorder stops cancelled generations | 3 gate changes: `REV-<revision>` in the first line; one code fence unwrapped; body on the first line. 55 of 55 gate tests pass |
| Cost | Local: none. Codex: not measured | Codex, counted: 18 turns, 409,313 tokens (first runs); 21 turns, 484,320 tokens (second attempt). No cost shown | Codex: 30 turns, 1,079,792 tokens. No cost or quota shown. Local: none |

**2. The bookshelf result, attributed** [Bookshelf follow-up; Model-free attribution test; Bookshelf runs (b) and (c)]

- **Runtime (Kandev): fault confirmed.** With no model, Kandev files output that arrives between turns under the next turn. The same on v0.106.0 and v0.109.0.
- **Harness (Goose): not the source.** Run (a), no Kandev: 3 of 3 exact nonce replies. Runs (b) and (c): 7 real mid-turn cancels, 0 late content.
- **Model and context: the likely cause of the 5 December symptom, not proven.** Goose+Kandev prompts are 20,000 to 25,000 tokens, and `ollama ps` listed a 4,096 context in rows 1 and 3. A per-request `num_ctx` did not change that.

**3. Per harness** [What actually ran; Rows 1 and 2; Row 1, second attempt; Row 3; Bookshelf follow-up]

| Item | Goose | Codex | Claude Code |
|---|---|---|---|
| Versions | 1.51.0 (5–7 Dec); 1.63.0 (macOS, 16–17 Dec) | Bridge 2.12.1, CLI pin 0.172.0 (Windows); CLI 0.178.0 + codex-acp 2.14.1 (macOS) | Not run |
| Auth mode | Local Ollama, no account | Hosted, existing ChatGPT login, throwaway `CODEX_HOME` | Not run |
| Reported model, backend | `qwen3:8b` (Windows); `qwen3.5:4b` counted, `qwen3.5:9b` for memory only; Ollama 0.40.22, MLX runner | `gpt-6.2-astra` against the attempted local configuration (Windows); `gpt-6-luna`, provider openai (macOS); approval `on-request`, not the configured `never` | Not run |
| Session and turn identity | Same native ID after stop and recover; Kandev turn IDs not reliable; nonce and assignment ID matching | Nonce and assignment ID matching; native thread ID not measured | Not run |
| Cancel outcome | `cancelled` ≤0.6 s; child ended; no late content in 7 cancels | `cancelled` ≤0.6 s; child ran until `session.stop`. Gate dispatch (afox-zlt): `cancelled` in 0.15 s, child stopped by the gate at the cancel | Not run |
| Restore result | Direct ACP, no Kandev: process killed, `session/load`, exact reply 3 of 3. Through Kandev: same native ID | Restart of the stand-in ledger: resolved once 2 of 2, unknown 1 of 1. Direct ACP, no Kandev (afox-9ag, item 11): process stopped, new process, same thread and correct nonce 5 of 5 (`session/load` 4, `session/resume` 1) | Not run |
| Write boundary | No sandbox. Wrote files into repositories against its brief (row 1 run 3, row 3 run 2) | Read-only sandbox in row 3: changed nothing | Not run |
| As a judge | `qwen3.5:4b` agreed with the gate 4 of 8, then 10 of 12, and accepted stale replies | Agreed 8 of 8, then 11 of 12; as REVIEWER at low effort it missed 2 of 4 planted defects, at medium 0 of 3 | Not run |
| Memory, 16 GB Mac | 9B: 7.1 to about 11 GB, not reliable even without Kandev. 4B: 4.0 to 8.2 GB | Hosted | Not run |

**4. Probes** [Operating consequences; Rows 1 and 2; Row 1, second attempt]

- Empty Kandev board (v0.106.0, Windows, twice): 0 tasks, **1 native Goose session**, 0 messages, 0 model turns.
- Row 1 on macOS: 14, then 12 Goose requests without tools. **ASSUMPTION:** Goose's own session-naming calls, so model turns that no assignment asked for.
- Probe count of the gate's own dispatch: not measured.

**5. If building: the transport per harness**

| Harness | Transport | The gap that justifies a direct adapter |
|---|---|---|
| Goose | `goose acp` over stdio, one process per assignment today | Through Kandev, 47 extra tools per prompt and misfiled late output. The gate's client ran row 3; a separate small client did run (a)'s resume |
| Codex | `@agentclientprotocol/codex-acp` over stdio | The same misfiling risk. Fallback: Codex app server, if ACP cannot resume a thread |
| Claude Code | `claude-agent-acp` (planned) | Not run anywhere. Qualify in M3 |

**6. Reasons, strongest first**

1. **The plan's own Build conditions are met.** The outcome table [section 1] names Build "if the bookshelf test shows Kandev misattributes turns". The model-free test showed exactly that, on v0.106.0 and v0.109.0. The Kandev evaluation [Adoption gate] says a separate coordinator "is justified if Kandev cannot supply the evidence or control required to make the gate reliable". Kandev's turn records are not gate evidence, and its cancel and stop do not stop child processes.
2. **The parts that make a ticket safe are afox's in every option, and they already exist without Kandev.** The gate service already does reply matching, close and merge checks, and process reaping. Kandev's external MCP has no stop, spawn or messaging. Integrate would add a second state (Kandev tasks, sessions, turns, receipts) to keep in step, and a wrapper to track the processes Kandev starts (**ASSUMPTION** that such a wrapper works).
3. **Prompt size decides whether local roles are possible.** Kandev adds 47 tools to every Goose prompt. The first request is about 20,560 tokens through Kandev and about 5,070 direct, so Kandev adds about 15,000 tokens per request (**ESTIMATE** from these first requests). A deliberate local-or-hosted choice per role is one of afox's few distinct features [IMPLEMENTATION PLAN, what remains distinctive]. On 16 GB, even direct prompts strain the 9B, so the larger prompt removes a choice that is already narrow. Whether a Kandev agent profile can turn off its 47 tools was **not checked (ASSUMPTION: it cannot)**.
4. **The direct transport carried real harnesses through the gate.** In row 3, Goose and Codex took assignments over the gate's ACP client (141 lines, counted 17 December). The work was narrow: DEVELOPER got the exact file content, and Goose 4B had 9 of its 17 deliveries rejected and 2 lost. Resume is shown for Goose 1.51.0, by a separate small client in run (a) (7 December), and for Codex by another small client (afox-9ag, item 11); the gate's client today only sends `session/new` and `session/prompt`.

Two things this decision does **not** rest on: row 3 was never tried through Kandev, and row 1 fails in every runtime, because the small local supervisor is the weak side.
5. **Less outside risk.** No AGPLv3 question, no extra local service whose port is admin when auth is off, and no upstream churn to follow (the pilot met v0.106.0 on 5 December and v0.109.0 on 16 December).

**7. What Build gives up, and must now build**

- Kandev's tested controls: cancel by turn ID, same-ID recovery after a restart, dedup by `external_id`, send receipts.
- Native Windows without tmux, version pins with rollback for 7 harnesses, a web UI with terminal passthrough, the worktree executor.
- The gate service is runtime-independent [M2 gate service], so a later switch to Integrate costs an adapter, not the gate.

**8. Main risks**

- **Windows and Linux.** The dispatch is unit-tested only there, and `taskkill /T` can reach processes afox did not start (afox-e2t). Kandev's main advantage was Windows.
- **Resume.** Shown for Goose 1.51.0 and, since afox-9ag, for Codex over codex-acp (item 11), each with a separate small client. Since afox-2fc (17 December) the gate's own client resumes Codex through `dispatch` ([named workers](#m2--complete-one-ticket-across-two-real-harnesses)); Goose through the gate is not run yet. Claude Code has not run at all.
- **Write boundary.** Goose has no sandbox. This applies in every option.
- **The model supervisor.** Row 1 is not met in any runtime. The small local model is not a reliable judge. The mechanical gate stays the authority.
- **Scope growth** toward the full section 2 coordinator. Build only the M1 list.

**9. What would reverse it**

- **→ Integrate with Kandev** if direct ACP fails a check that Kandev passes and the fix costs more than the Kandev wiring. Examples: Claude cannot resume a named session over ACP; process stop on Windows cannot be made reliable without a large native helper. **Codex: not fired.** Checked 17 December (afox-9ag, item 11): Codex resumes a session over ACP after its process exits, 5 of 5; a control without resume did not recall the first turn. The app server fallback was not needed. Limits: 5 runs, one model (`gpt-6-luna` low), Codex 0.178.0 / codex-acp 2.14.1, macOS only, one shared `CODEX_HOME`. Codex ran with approval `on-request` although `config.toml` sets `never` (the same gap as in item 3).
- **→ Integrate with Kandev** if upstream fixes the late-output misfiling, lets a task run without its 47 tools, and stops worker children on cancel and stop. Then re-run rows 1 and 3 through Kandev with the gate service as the authority.
- **Reason 3 weakens** if a Kandev agent profile can already turn off its 47 tools (not checked). Then prompt size is a setup issue, and only reasons 1, 2 and 5 remain.
- **→ Integrate** if the team needs a shared web UI or more than three harnesses before M4. **ASSUMPTION:** the first release does not need them.
- **→ Adopt:** only if a product supplies a close bound to the tested revision. None does.

**10. Consequences for M1** (ticket changes: [section 8](#8-tickets-and-open-decisions))

"Under Integrate with Kandev" in M1 does not apply. "Under Build" applies, bounded as follows.

**In the first release** (Goose and Codex, headless, macOS first), in this order:

1. **Codex resume check (M1, first): met** (afox-9ag, item 11). `session/load` of a Codex session over codex-acp after its process exits: same thread and correct nonce 3 of 3, plus 1 of 1 after a hard kill; `session/resume` 1 of 1. The app server fallback was not needed. The first reversal check (item 9) did not fire. Limits: 5 runs, one model (`gpt-6-luna` low), Codex 0.178.0 / codex-acp 2.14.1, macOS only, one shared `CODEX_HOME`.
2. **Mid-turn cancel and child stop (M1):** ACP `session/cancel`, then stop every process the worker started. _Built in afox-zlt (17 December): fake and Codex pass, Goose not run; a child that double-forks into a new session is only reported ([M2 gate service, cancel](#m2--complete-one-ticket-across-two-real-harnesses))._
3. **Named workers (M1):** a per-ticket ACP session for DEVELOPER, TESTER and REVIEWER, resumed by `session/resume` where the agent offers it, else `session/load`; ORCHESTRATOR and ARCHITECT persist. _Built in afox-2fc (17 December): fake and Codex pass, Goose not run ([M2 gate service, named workers](#m2--complete-one-ticket-across-two-real-harnesses))._
4. **The assignment ledger (M1):** ticket, attempt, assignment ID, nonce, revision, native session ID, delivery state. Stored as JSON lines beside the gate's log, with the same hash chain; row 2's stand-in ledger is the design. _Built in afox-bu0 (17 December) as lines of the gate's log itself: fake agent only; a restart resolves the delivery once from the agent's saved history or shows `unknown`, and nothing is resent without `dispatch --retry` ([M2 gate service, assignment ledger](#m2--complete-one-ticket-across-two-real-harnesses))._
5. **The dispatch guard (M1):** reported model and backend, Codex's approval mode, the write boundary, the Ollama context that `ollama ps` lists against the prompt size, and free memory before a local model loads. _Built in afox-6tl (17 December): fake agent only; blocks before any assignment (missing harness command of the dispatched role, hosted role in a local-only profile, Ollama context, free memory), before the prompt (running agent, reported model or mode outside policy) and before a reply is applied, a recovered one too (files new or changed outside the role's `writes:`, commits included); prompt-only enforcement shows as a warning ([M2 gate service, dispatch guard](#m2--complete-one-ticket-across-two-real-harnesses))._
6. **Operator interface (M1):** the gate service's CLI and `status`. No other view.
7. **Row 1 through the gate's dispatch (M2 exit evidence).** **ASSUMPTION:** a hosted supervisor, or a supervisor brief that carries the ticket text.

**Deferred**, from section 2's Build list:

- the SQLite execution store: Later, when parallel tickets need it; until then the JSON-lines log and ledger are the store;
- MCP tools for agents (`spawn`, `send`, `status`, `cancel`, `close`): M2, only when a model supervisor uses them;
- Claude Code and the other harnesses, the capability registry matrix, and native Windows and Linux runs: M3;
- a terminal UI and the optional tmux view: M3, or later;
- migration from `fleet`: M4.

**Windows** comes back at M3 as a new ticket that qualifies this dispatch on native Windows. It is not `afox-r0s`, which is the MSYS2 and tmux port of `fleet`.

**11. Codex resume check, result (afox-9ag, 17 December 2026): met. The first reversal trigger did not fire.**

- **Setup:** `qualify/codex-resume.mjs`, a small ACP client (not the gate's), raw traffic recorded by `qualify/acp-recorder.mjs`. Codex CLI 0.178.0 behind `@agentclientprotocol/codex-acp` 2.14.1, installed in the worktree only. Existing ChatGPT login, linked into a throwaway `CODEX_HOME` (one for all runs) and unlinked after each probe invocation (after each run since fix round 1). Reported model `gpt-6-luna[low]`, sandbox `read-only`, one disposable repository per run, no tools used.
- **What `initialize` advertises:** `loadSession: true`, and `sessionCapabilities` with `resume`, `list`, `close`, `delete` and `fork`.
- **Sequence per run:** process A: `session/new`, turn 1 "remember codeword CW…, compute x × y, reply `NONCE-1 ASG product`". Stop A: stdin closed, SIGTERM to the process group, SIGKILL after 5 s (run 4: SIGKILL at once). Start process B, `initialize`, then `session/load` (or `session/resume`) of the same session ID. Turn 2: "Correction: reply `NONCE-2 ASG <codeword> <product>`". Turn 2 does not contain the codeword or the product, so a correct reply shows that the model has turn 1. The same thread is also checked in Codex's own record: one rollout file per run, named with the ACP session ID, holds both nonces.

| Run | Stop of process A | Method | Resumed | Same thread (recall + one rollout) | New nonce correct | Processes left after each stop |
|---|---|---|---|---|---|---|
| 1 | SIGTERM, exit 1 | `session/load` | yes | yes | yes | 0 |
| 2 | SIGTERM, exit 1 | `session/load` | yes | yes | yes | 0 |
| 3 | SIGTERM, exit 1 | `session/load` | yes | yes | yes | 0 |
| 4 | SIGKILL | `session/load` | yes | yes | yes | 0 |
| 5 | SIGTERM, exit 1 | `session/resume` | yes | yes | yes | 0 |
| 6 (control) | SIGTERM, exit 1 | `session/new`, no resume | no | no: codeword not recalled, new rollout | yes | 0 |

- Turn 1 was exact in 5 of 5. On `session/load`, process B sent again the session title that A generated; on `session/resume` (run 5) it sent no title.
- **Negative control (run 6, fix round 1):** the same flow and the same `CODEX_HOME` (which holds a memories file), but process B sends `session/new` in place of a resume. Process B replied with the new nonce and "I don't have the codeword or computed product in this conversation"; the codeword was not recalled, and the reply went to a new rollout file. So the resume, not Codex memory, carried turn 1 in runs 1 to 5.
- **Verdict per run:** the probe now prints one line per run (PASS only if resumed, one rollout file, new nonce correct and both turn-1 facts correct; the control passes only if the codeword is not recalled) and exits non-zero on any FAIL. Runs 1 to 5 ran with the first version of the script; their records were checked against these conditions by hand and by the tester's wire-log check (all PASS). `run-1.json` has the older key `rolloutUserTurns`, which counted the wrong event (0); the rollout of run 1 has 2 turns.
- **Cost:** 12 Codex turns, 155,134 tokens (rollout totals, about 25,000 per run; control included). **ASSUMPTION:** codex-acp also makes one small title-generation call per new session (7 in total); it is not in the rollouts, so it is not counted.
- **Approval mode:** every rollout records `approval_policy: on-request`, although the throwaway `config.toml` sets `never`. This is the same gap as item 3's Codex row. No tool was used, so no approval was asked.
- **Not done:** the Codex app server, because ACP worked.

**What the gate's ACP client needs for resume (input for afox-2fc).** The probe shows these; `src/gate/acp.mjs` is not changed here.

1. Read `agentCapabilities.loadSession` and `agentCapabilities.sessionCapabilities.resume` from `initialize`.
2. Store the `sessionId` from `session/new` in the ledger. For Codex it is also the native thread ID.
3. Start the new process with the same `CODEX_HOME` and the same `cwd`. Codex keeps the thread under `$CODEX_HOME/sessions`.
4. Send `session/resume` or `session/load` with `{ sessionId, cwd, mcpServers: [] }` in place of `session/new`, then `session/prompt` as today.
5. Prefer `session/resume` for Codex: it does not replay the history. `session/load` sends the whole history as `session/update` (`user_message_chunk`, `agent_message_chunk`) before its own answer, and a `usage_update` just after it. `askOnce` adds every `agent_message_chunk` to the reply, so with `session/load` it must start to collect text only after it sends `session/prompt`. Goose advertises `loadSession`; whether it supports `session/resume` was not checked.
6. The gate's present stop sequence (stdin closed, SIGTERM, then SIGKILL to the group) does not prevent a resume.

### M1 — A lazy, headless run with one writer

**Under Integrate with Kandev, implement** (not taken, 17 December)**:**

- Kandev as a pinned local service, on loopback or with authentication on;
- the role catalog, turned into Kandev agent profiles;
- the assignment ledger, with Kandev tasks created using the ticket attempt as `external_id`;
- the dispatch guard;
- isolation, the probe count, and cost accounting;
- the capability registry, filled from afox's own checks rather than advertised flags.

**Under Build, implement** (decided 17 December; first do the narrow list in the [pilot decision record](#pilot-decision-record-17-december-2026), section 10)**:**

- project initialization, the role catalog and its generated per-harness versions, the policy file, the execution store, the capability registry, and the CLI operations in section 3;
- section 5's isolation and usage accounting.

**Behaviour, in both cases:**

- The coordinator starts with zero worker sessions.
- On assignment, it resolves the requested harness, model and effort against the project policy, and launches only that worker.
- Idle expiry, concurrency limits and spend limits apply.
- A soft spending threshold controls future admission. A hard cap is advertised only where the backend can enforce one.

**Exit evidence:**

- A design-only ticket runs while an unused tester CLI is missing.
- A delivery to a cold worker reaches its first turn exactly once, and repeating the request returns the same assignment.
- A local-only profile refuses a hosted fallback, and dispatch is blocked when the session reports a model or backend that breaks policy.
- A permission prompt shows as waiting for the user.
- A role placed on a harness that only enforces by prompt shows that gap before dispatch.
- After the run, no worker session or runtime probe appears in the user's own harness history or memory, or each one that does is counted and reported.
- Spend shows measured, estimated and unknown amounts separately.
- Closing the terminal or the browser leaves the run observable from another client.

### M2 — Complete one ticket across two real harnesses

**Agent-callable tools.**

- Give agents a tool interface over the same commands the operator uses. Under Kandev, ORCHESTRATOR is the parent task and uses Kandev's task tools plus afox's gate tool.
- Peers are addressed by project, ticket attempt and worker ID.
- Messages wait for an idle worker. An interrupt is allowed only from a direct parent, and only on harnesses that accept input mid-turn.
- The supervisor can delegate and cancel within its assigned scope. Other roles can report, ask a question (shown as blocked with a question), and request intervention.

**Enforcement.**

- Enforce the supervisor's no-code policy and the workers' write permissions through harness or workspace controls.
- Enforce section 5's limits on TESTER's MCP servers.
- Where a harness can't enforce a required boundary, offer a supervised mode instead.

**The ticket policy.**

- Implement the repository's local ticket policy, with the handoff artifacts, reply matching, gate and enforcement points in section 4.
- Decide how TESTER and REVIEWER get a fixed snapshot.
- Keep ORCHESTRATOR's project identity and ARCHITECT's design context across tickets. Allocate developer, tester and reviewer conversations per ticket, as their stages become ready.
- Configure role guides per project.

**The gate service, first slice (afox-99q, 16 December 2026).** The smallest wiring of `src/gate/gate.mjs` that adoption gate row 3 needs. It does not depend on Kandev or the tmux fleet, so it stands whatever the pilot decision is.

- **Close.** `src/gate/service.mjs start --branch <ticket branch>` records the ticket branch and creates a Beads `human` gate that blocks the ticket. Beads itself then refuses `bd close` on the ticket while that gate is open (checked on bd 1.4.0). `close` takes no ref: it reads only `refs/heads/<ticket branch>`, so a tag, another branch or a SHA at the decided commit cannot stand in for the tip. It closes only when the replayed state has a terminal decision and, for `done`, the decision's revision is that tip. It logs an intent, resolves the Beads gate, closes the ticket, and logs the outcome; if `bd close` fails it re-opens the Beads gate, so the ticket stays blocked. If afox dies between resolving the gate and closing the ticket, a plain `bd close` succeeds until the next gate command: `status` reports that window as a violation ("resolved by an interrupted close"), and the next command of any kind but `status` (which only reads) re-opens the gate and logs it. The close reason carries the decision, including ARCHITECT's outcome and reason.
- **Merge.** `merge --into <branch>` refuses unless that branch is checked out at `--repo` and is not the ticket branch, runs `mergeCheck` on the ticket branch's tip, and only then runs `git merge --no-ff` of that commit. It logs the real outcome (a merge commit, or already up to date). It installs no git hooks.
- **Start.** `start` takes the log lock before it creates the Beads gate, and refuses when the log exists, when Beads holds a head for a missing log (a fresh clone), or when the ticket already has an open afox gate.
- **Log.** One file per ticket, `<git common dir>/afox-gate/<ticket>.jsonl`. It is outside every working tree, shared by all worktrees of the repository, and never committed. One JSON object per line: `start` (ticket, branch, attempt, criteria, policy, Beads gate ID), `event` (a gate event with its result, rejected ones included), or `action` (a close or merge attempt, or a lost worker). Each line has a sequence number, the previous line's hash, and its own hash: an HMAC-SHA256 keyed with a per-user key outside the repository (`~/.config/afox/gate-key`). After each write, synced to disk, the head (sequence number and hash) is stored in Beads (`bd kv`, key `afox-gate.<ticket>`). A lock file with the writer's PID and process start time serializes writers.
- **The key.** Only `start` creates it, written to a temporary file and linked into place, so it is whole or absent. A key that group or others can read, an empty one, or a missing or different key for an existing log is refused with "gate key missing or changed".
- **Tamper model.** The log catches accidents, edited or forged lines from a writer without the key, and a cut or rewritten tail (the Beads head no longer matches). It does not stop a writer who can read the key and also write Beads: agents run as the same OS user, so this is tamper evidence against mistakes and naive edits, not a security boundary. Two cases the tester observed:
  - A worker with the key and Beads write access can rewrite the log and the head (`bd kv set`) to a closed state.
  - One keyed line after the head is readable, because a crash can fall between a write and its anchor; a forged keyed line can sit there too. `status` shows `unanchored: 1` and the line. Every write, close and merge included, refuses until the operator checks it and runs `anchor`, so normal work never anchors it unexamined.
  - `anchor` itself is no defence against a same-user worker with the key: it can forge one line and run `anchor`, or set the head with `bd kv set`, and nothing stops it. So `anchor` shows the unanchored line and asks the operator to confirm it on a terminal. Without a terminal it refuses unless `--yes` is given. It anchors only the line that was confirmed (by hash), and logs who confirmed it and how (`<user> (terminal)` or `<user> (--yes)`). This makes an anchor visible in the log. It cannot prove that a human confirmed: a worker can run `anchor --yes`, open its own pseudo-terminal and answer the question, or run `bd kv set` itself.
  - Mitigations for the dispatch work to come: give workers read-only Beads (`bd --readonly`, which bd 1.4.0 has "for worker sandboxes"), and keep the key where workers cannot read it (another OS user).
- **Replay.** Read the lines, take the last `start`, and replay its events through `replay()`. Rejected events are replayed too, so the rebuilt state is the same, including its rejections.
- **A revision advance after TESTER's pass.** Under the default snapshot isolation, a commit on the branch does not cancel the review of the candidate. The gate decides on the candidate, then close and merge fail because the branch tip is another commit. `reopen` starts the next attempt in the same log, and DEVELOPER, TESTER and REVIEWER must qualify the tip again. It is allowed only after a `done` decision whose revision is no longer the tip, so an ARCHITECT abandon stays final. Under the one-checkout alternative, `edit` sends the gate's `edit` event instead.
- **Dispatch.** One ACP worker process over stdio per assignment. On POSIX it leads its own process group: on a timeout the turn is first cancelled (see Cancel below), then the worker gets SIGTERM, then SIGKILL for the whole group after a grace period. On Windows, the worker and each of its descendants are stopped one by one with `taskkill /PID <pid> /F`, never `/T`. The descendants come from `Get-CimInstance Win32_Process`, and only a process created after its parent counts: Windows does not update ParentProcessId when a parent exits, so an older process can still name a reused worker PID as its parent (afox-e2t). The worker itself must still be in that list with its recorded start value, or be held open by the dispatch that started it (Node keeps its process handle, so Windows cannot reuse the PID); otherwise nothing is stopped. A process that cannot be checked (unreadable creation time, a PID listed twice, an unreadable line, a failed or empty list, a failed `taskkill`) is not stopped, or not known to be stopped, and is reported in the dispatch result (`notStopped`) and on standard error. The prompt carries the ticket, attempt, assignment ID, nonce and revision. The reply is matched by nonce and assignment ID only, and a JSON body follows that line. For TESTER, REVIEWER and ARCHITECT, the first line the worker must copy also carries `REV-<revision>`: the gate rejects their reports without it, and a Codex worker that copied the line exactly was rejected before this was added. The body may also sit inside one code fence, or start on the first line right after its tokens; Goose did both. A DEVELOPER's revision is resolved to a full commit ID; anything else is refused. A worker that exits or times out without a reply is logged as lost, and the next dispatch gives its assignment to a new owner. A rejected reply does not count as a loss: the same assignment is delivered again (with a new nonce since afox-2fc), until policy `rejectLimit` (3) rejected replies, after which the worker counts as lost.
  - **Worker files.** While a worker runs, a file next to the log holds its PID, start value, command, spawn time (`at`) and owner (the PID and start value of the afox process that started it). The file is signed with the gate key; reap sets an unsigned or badly signed file aside (`.refused`), reports it in the dispatch result, and stops nothing it names. The operator reviews and removes `.refused` files; afox never deletes them. A worker can also break its own file, so that its leftovers survive a crash; that is reported, not silent. If the file cannot be written, the worker is stopped and the dispatch fails. On POSIX, the file also lists all the worker's descendants, with process group, start value and command, checked every second and once more before the worker is stopped, so a child that detaches into its own session is stopped by PID too, at the end of the call and by a later reap.
  - **Reap.** The next dispatch stops leftovers only when their owner is gone (no live process with that PID and start value), so a dispatch still running elsewhere keeps its worker. A live recorded PID, worker or descendant, is stopped only if it has the recorded start value (otherwise the PID was reused) and runs the recorded command. Only a live, checked worker gets a group kill (its live leader keeps the group its own). A dead PID never gets one: once the PID is reused, a new process can lead a group with that ID (for example the first process of a shell pipeline), and that group can hold anyone's processes. After the leader is gone, its group is stopped PID by PID from the recorded descendants, each checked the same way. Start values are compared only for equality: on Linux the clock-tick field of `/proc/<pid>/stat` (fixed for the process's life; `ps lstart` moves when the wall clock is stepped), on macOS `ps lstart` (whole seconds), on Windows `Get-Process` StartTime.
  - **Cancel (afox-zlt, 17 December 2026).** `dispatch` takes an abort signal; on the command line, SIGINT or SIGTERM to the dispatch process sets it, and a repeated signal is ignored while the cancel and stop run (SIGKILL still ends the dispatch; the next reap then stops its worker). A cancel, or the dispatch timeout, sends ACP `session/cancel`, waits up to 2 s for the turn to end with `stopReason: "cancelled"`, scans the worker's descendants once more, and stops by PID each descendant that started during the turn, after the start-value and command check that reap uses (a descendant that leads its own group gets its group too, as before). What the worker had before the turn (Codex's `codex app-server`, MCP servers) stays, so the worker stays alive for the next turn (`startWorker` in `src/gate/service.mjs`, for the per-ticket named workers of afox-2fc). `dispatch` itself still stops the worker after a cancel: one assignment per call. A cancel is logged (`action: dispatch, cancelled`) and the next dispatch delivers the same assignment (with a new nonce since afox-2fc), until policy `cancelLimit` (3) cancels of one assignment: then it counts as lost, gets a new assignment and nonce, and counts toward the retry limit, which parks the ticket as blocked. A timeout is still a loss. A cancel while no turn runs stops nothing and says so (`idle`). A signal that arrives before the turn ends the dispatch as `cancelled` with `beforeTurn`, and counts nothing toward `cancelLimit`. During the reap or a wait for the log lock it comes before the assignment line, so there is no assignment and no worker. After that line, the assignment stays for the next dispatch; during the ACP handshake (before `session/prompt`), the worker that started is stopped. The wait for the log lock and the lock itself share one 30 s deadline. On POSIX the worker's group is killed only in the worker's exit handler, before Node has reaped it, never after, when the PID may belong to another process.
    - While the worker is alive, the scan also takes the members of its process group, and of each group a descendant leads, so a child that double-forks but stays in that group is found and stopped. Only a live worker that Node has not reaped counts: its PID cannot have been reused.
    - After a cancel and after a stop, same-user processes re-parented to launchd or init since the turn (or the worker) started are listed as `maybeEscaped`. They are not stopped: nothing links them to the worker. Commands under `/System/` and `/usr/libexec/` are left out, because launchd starts such services all the time (1 in the Codex run, a Siri XPC service); other unrelated processes can still be listed. A random marker in the worker's environment was rejected: macOS `ps -E` does not show the environment of Apple programs such as `/bin/sleep` (checked on this Mac), so a double-forked `sleep` would be silently missed.

    | Harness | Turn after `session/cancel` | Children at the cancel | Next turn, same worker | After a stop mid-turn |
    |---|---|---|---|---|
    | Fake (`src/gate/service.test.mjs`) | `cancelled` | A `sleep` in the worker's group and a detached child: both stopped by the gate | Answered (`end_turn`) | Nothing left (worker, 4 children) |
    | Fake, double fork | `cancelled` | Grandchild in the worker's group: stopped. Grandchild in a new session: still running, listed in `maybeEscaped` (known limit) | Not run | Listed in `maybeEscaped` again |
    | Codex: CLI 0.178.0, codex-acp 2.14.1, `gpt-6-luna` low, hosted ChatGPT login, throwaway `CODEX_HOME` | `cancelled` in 0.15 s | `sleep 300` (run through Codex's shell tool, in its own group) and `codex-code-mode-host`, both started in the turn: stopped; gone 2 s and 10 s later. `codex app-server` kept | `READY`, `end_turn`, in 2.6 s | Worker, app-server, code-mode host and `sleep`: all gone 3 s after the stop. Codex ended them itself before the gate's PID pass |
    | Goose: `goose acp`, Ollama `qwen3.5:4b`, throwaway `GOOSE_PATH_ROOT` (17 December, memory guard passed: no VM process, 70 % free) | `cancelled` in 0.1 s | `sleep 300` (run through Goose's shell tool, in its own group, started 25 s into the turn): Goose ended it itself before the gate's scan, so the gate stopped nothing; gone 2 s later | Answered (`end_turn`) in 3.7 s, but with `DONE`, the reply the cancelled prompt asked for, not the `READY` of the new prompt | Worker gone, nothing left |

    - Goose: 1 run. Its next turn after the cancel still followed the cancelled prompt; a brief that repeats its own nonce keeps such a reply from being accepted.
    - Codex: 4 turns. In the kept session, a third turn did not start the command within 120 s; the cause is not established (its reply was not recorded). A fresh worker ran the same prompt at once, and that run is the stop result above.
    - The gate stopped `codex-code-mode-host` at the cancel, because it started during the turn. Codex answered the next turn anyway, and in a later check it ran commands after a cancel in 2 of 2 runs: Codex starts the helper again.
    - Tests also show that a process the worker had before the turn (the fake's helper started at `session/new`), and an unrelated orphan that starts during the turn, survive a cancel.
    - **For the kept workers of afox-2fc:** drop `agent_message_chunk` text that arrives while no turn runs; stop, do not reuse, a worker whose cancel was not acknowledged; give a new nonce when an assignment is delivered again after a cancel. After a cancel that stopped processes in the worker's own group, the safe default is to restart the worker and resume its session; Codex recovered without that in 2 of 2 runs, but other harnesses may not. _All four are built: see Named workers below._
    - Pre-existing race, not fixed: the start values of the worker and of each descendant are read with a separate `ps` after the process is seen. If the process exits and its PID is reused between the two reads, the file records the new process's start value; only the command check then protects that process.
  - **Named workers (afox-2fc, 17 December 2026).** One ACP session per ticket and role for DEVELOPER, TESTER and REVIEWER, and one per role for ORCHESTRATOR and ARCHITECT, across the tickets of a repository. `dispatch` still starts one worker process per assignment and stops it at the end. The next assignment for the same role starts a new process and resumes the session.
    - **Record.** When a session opens, before the first prompt, the log gets an `action: session` line: role, scope (`ticket` or `role`), the ACP session ID, the method (`session/new`, `session/resume` or `session/load`), the harness command, the cwd, the state folders set in the environment (`HOME`, `USERPROFILE`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GOOSE_PATH_ROOT`, `XDG_DATA_HOME`), the assignment and the worker PID. It is a line of the hash-chained, keyed and anchored log, so a restarted afox reads it like every other line. There is no side file. Only anchored lines choose a session or a redelivery: a line after the anchored head may be forged. For ARCHITECT and ORCHESTRATOR, `namedSession` reads the session lines of every ticket log in the repository's `afox-gate` folder, only their anchored part. A log that fails its checks is skipped and named on standard error. The newest line wins.
    - **Resume.** Only a session opened with the same harness command, cwd and state folders is resumed. Any change (another model flag, another `CODEX_HOME`) opens a new session. After `initialize`, the client sends `session/resume` if the agent advertises `agentCapabilities.sessionCapabilities.resume`, else `session/load` if it advertises `loadSession`, with `{ sessionId, cwd, mcpServers: [] }`. If the agent offers neither, or answers the resume with an error (for example, it lost its sessions), a new session opens, and the line records `resumeFailed` and the `previous` session. A new owner after a loss (rejectLimit, a timeout, an exit) gets a new session: in Codex run 1 below, the resumed session repeated the same rejected reply three times.
    - **Text outside a turn.** The client adds `agent_message_chunk` text to the reply only while its own `session/prompt` runs, and only for that session ID. All other text (a `session/load` replay of the history, a late chunk of a cancelled turn) is counted and dropped (`droppedChunks` in the result).
    - **A new nonce for each redelivery.** A new gate event, `redeliver { assignmentId, nonce }`, gives an open assignment a new nonce that no assignment used before; the old nonces stay on the assignment. `dispatch` sends it whenever the assignment was delivered before: after a cancel, a rejected reply, or a dispatch that died before its prompt (after the prompt, see Assignment ledger below). The existing nonce check then rejects a reply under an earlier nonce. A redelivery is not a new owner, so it does not count toward the retry limit. Reply matching is unchanged: nonce and assignment ID. In addition, a reply is rejected when it names another assignment than the delivery it came back from, so a reply written in one turn cannot answer another open assignment of the same role. A reassigned assignment does not inherit the old owner's earlier nonces.
    - **Kept workers after a cancel** (`openWorker`, `startWorker`; `dispatch` keeps none). A cancel that the worker does not acknowledge with `stopReason: "cancelled"` retires the worker: its next `prompt` throws, and the caller must stop it and resume the session in a new process. A cancel that stopped a process in the worker's own group (result `restart`), a failed check of the turn's processes, or a cancel that left `notStopped` processes, does the same. A cancel that stopped only processes outside the group (a detached child) keeps the worker. `maybeEscaped` is only a report and does not retire the worker: any same-user orphan that started during the turn (an app helper, another test file's process) can be on that list.
    - **Not changed:** signed worker files, the start value and command checks, reap, revision binding, the limits, the tamper model. A worker with the gate key can forge a session line like any other line. A forged session ID gives a worker another session's history; it does not get a reply past the gate's checks.

    | Harness | Run | Result |
    |---|---|---|
    | Fake (`src/gate/service.test.mjs`; `--resume`, sessions in a `--state` file) | DEVELOPER `session/new`, the process exits; a fake TESTER fails the handoff; the correction runs in a new process | Same session, `session/resume`, a new assignment and nonce, applied. The session's history holds both prompts. Also with `session/load`: the replayed first reply is dropped, not taken as the reply |
    | Fake | Stale reply: after the resume, the agent answers the session's first assignment | Rejected (it names another assignment than its delivery; before that check, `already answered`). The redelivery has a new nonce and is applied in the same session |
    | Fake | An acknowledged cancel that stopped a `sleep` in the worker's group; an unacknowledged cancel | Both: the worker is stopped; the next dispatch is a new process, `session/resume`, the same assignment, a new nonce each time (3 nonces for 3 deliveries); applied |
    | Fake | Kept worker: a cancel that stopped only a detached child, then 3 late chunks | Worker kept, the 3 late chunks dropped, the next turn answered without them |
    | Fake | ARCHITECT on two tickets of one repository; ORCHESTRATOR lookup | One session, `session/resume` on the second ticket. ORCHESTRATOR is keyed by role the same way (no gate stage runs it yet) |
    | Fake | Lost agent state; another harness command; a loss after rejectLimit | A new session each time; `resumeFailed` logged for the lost state |
    | Codex: CLI 0.178.0, codex-acp 2.14.1, `gpt-6-luna` low, read-only sandbox, throwaway `CODEX_HOME` with only the login linked (removed after) | One ticket: Codex DEVELOPER hands off the tip; a fake TESTER fails it; a new commit; the correction | Run 2: pass. Same session, `session/resume` in a new process, a new assignment and nonce, applied. The correction's `changes` listed both assignment IDs; the first ID is only in the first prompt. One Codex rollout file, named with the session ID, holds both nonces |
    | Codex, run 1 | The same, with a long criterion | 4 replies rejected: Codex rewrote the criterion text. The resume itself worked: each reply had its new nonce, and `changes` grew by one assignment ID per turn, across 4 processes. The fourth was the new owner after rejectLimit, which still resumed the old session; the rule above now gives it a new one |
    | Goose | | Not run: the memory guard refused (a Docker VM process held 10 GB, the limit is 2 GB; 45–48 % free) |

    - Codex: 6 turns (4 in run 1, 2 in run 2), counted from Codex's rollouts.
    - Follow-ups, not built: an index of persistent sessions instead of one Beads call per ticket log; a lock for a shared ORCHESTRATOR or ARCHITECT session across tickets; the resolved binary path in the binding; logs from before named workers, and a redelivery spent when dispatch throws before its record; an additional reviewer must not share the role's session.
    - Limits: one Codex ticket, one model, macOS only. No real TESTER or REVIEWER has resumed through the gate. Two dispatches at once for one persistent role resume the same session in two processes (one coordinator is assumed). A role whose harness command changes loses its context on purpose. The lookup for a persistent role reads every ticket log and makes one Beads call per log (about 0.2 s each, ESTIMATE).
  - **Assignment ledger (afox-bu0, 17 December 2026).** Row 2's stand-in ledger, built into the gate's own log: `action: delivery` lines in the same hash-chained, keyed and anchored file. There is no second file, so one chain, one anchor and one lock cover the ledger, and replay already reads it.
    - **Record.** With the session line, under the same lock and before `session/prompt` is sent, a `sending` line: ticket, attempt, role, assignment ID, nonce, revision, ACP session ID, and the dispatch process (PID and start value). The outcome lines already existed and are not repeated: the reply's `report` event (answered or rejected), or `action: dispatch` (cancelled or lost). New states: `not-sent` (a signal after the session opened, before the prompt), `unknown` (with a reason) and `resolved`. `ledger` on the command line prints one row per delivery with its state.
    - **Two dispatches at once.** Before it writes the session and `sending` lines, a dispatch re-reads the log under the lock. If another `sending` line for the assignment has no outcome, or the assignment has another nonce or owner since its first read, it writes nothing, sends no prompt, stops its worker and returns `in-flight`. A `session/new` answer that arrives after the dispatch gave up (a cancel or timeout before the turn) writes nothing. Two dispatches that recover the same delivery both read the history; under the lock only the first records the reply or `unknown`, and the second returns `in-flight`. A new nonce (`redeliver`) or a new owner (`reassign`) is recorded only if, under the lock, no delivery of the assignment is open (`sending`, or `unknown` without `--retry`); otherwise the dispatch returns `in-flight` or `unknown`. `dispatch` reads the log under the lock too, so a line and its anchor in Beads are never read half written by another dispatch. A test cannot force a second dispatch to read just before the first writes `sending`; the guard is tested on its own.
    - **A `.refused` worker file.** Every `in-flight` answer that such a file causes lists the files (`refusedWorkerFiles`) and how to clear them: check that no worker of the ticket still runs, then remove the files. The usage text of `dispatch` says the same.
    - **A restart.** When `dispatch` finds a `sending` line with no outcome for the open assignment: if its dispatch process is alive, it returns `in-flight` and sends nothing. Alive means the same PID with the same start value; a line whose start value could not be read counts as gone, because its PID may be reused (it then goes to the history check below, never stays `in-flight` for ever). While a worker of an earlier dispatch could not be stopped or checked (`notStopped` in this reap, or a `.refused` worker file on disk), `dispatch` returns `in-flight` instead of reading the history, and `--retry` is refused too: that worker may still be in its turn. If that process is gone, afox died between the delivery and the answer. The next `dispatch` reaps the old worker as before, then starts the same harness, reads the session's saved history with `session/load` (no prompt), and looks at the agent's text between the prompt that carries the delivery's nonce and the next user message. Replayed messages keep their boundaries: a new one starts at a role change, a new `messageId`, or each user chunk without one (prompts are not streamed). A prompt found twice gives `unknown`, never a choice between them. The history read has the dispatch's `--timeout-ms` (30 s by default). A reply with that nonce there is recorded once, as if it had just arrived (`recovered: true`, then a `resolved` line); the gate's usual checks apply to it.
    - **Unknown.** Otherwise the line `unknown` is logged with why: the prompt is not in the history (it may never have arrived), it is there with no reply, the agent does not offer `session/load`, the load failed, or the harness command, cwd or state folders differ from the delivery's. "Unknown" means afox cannot tell whether the agent did the work. Nothing is sent: every later `dispatch` returns `unknown` again, until the operator runs `dispatch --retry`, which delivers the same assignment under a new nonce (a late reply to the old nonce is then rejected).
    - Fake agent (`src/gate/service.test.mjs`, the dispatch killed with SIGKILL mid-turn): reply saved by the agent (`--finish-on-hangup`) → resolved once, one prompt in the agent's history; reply not saved → `unknown` twice, one prompt, `--retry` refused while a `.refused` worker file exists, then answered under a new nonce; a dispatch while another is mid-turn → `in-flight`, one prompt; two dispatches started 100 ms apart in two processes, and two at once in one process → one prompt, one `applied`, one `in-flight`; two recoveries at once → one report.
    - Codex (tester, review round of afox-bu0): a dispatch killed mid-turn → `unknown`; a turn that finished before the kill → recovered by its nonce from the history. In the tester's attacks on the history, no wrong reply was accepted. Goose not run. **ASSUMPTION:** Goose's `session/load` replays the last reply as `agent_message_chunk`; if not, a crash gives `unknown`, never a resend.
    - Limits: a crash after the session opens and before its lines are written still redelivers with a new nonce, as before; the prompt was never sent. A `notStopped` worker blocks recovery only in the dispatch whose reap reported it; a `.refused` file blocks it until the operator removes the file. A `sending` line from this process (a dispatch that threw) counts as dead only when no dispatch of this process is still sending it.
    - Known limits:
      - A prompt that a harness replays in several user chunks without a `messageId` counts as several prompts, so the delivery shows `unknown`. That is safe, but it needs `--retry`.
      - Where the start value of a process cannot be read, a dispatch that is still running counts as gone. Another dispatch can then show a false `unknown`, and a `--retry` after it can send the prompt while the first turn still runs.
      - A second dispatch that loses the race has already started its worker and opened the session (`session/load` or `session/resume` of the live session) before it stops. **ASSUMPTION:** loading a session does not change it.
  - **Dispatch guard (afox-6tl, 17 December 2026; fix round 1 the same day).** `src/gate/guard.mjs`: the checks decide from facts only; the facts (PATH, `git status`, `git diff`, Ollama's `/api/ps`, `memory_pressure -Q`, `top`) are one part that a test replaces. `dispatch --profile <roles.yml>` turns the policy checks on. Without a profile, only the harness command and files left from a refused reply are checked; the result and stderr say that the policy was not checked, and the log gets a `guard` line with `unchecked: true`.
    - **Policy, in the existing config files.** Roles file: `local_only` (a role on a hosted provider is a load error; the shipped `roles.local.yml` sets it) and, per role, `writes:` (the paths it may change, relative to the worker's folder; an absolute path or `..` is a load error, and `./src/` is stored as `src`). providers.yml: `agent` (the names the running ACP agent may report; default the provider's name and `bin`), `backend` (`hosted` or `ollama`), `sandbox`, `modes` (the session modes allowed; Codex `read-only` and `auto`) and `prompt_tokens`. The defaults keep today's profiles loading.
    - **Before any assignment or worker.** Blocks: the harness command of the dispatched role is not installed (only that role: a missing TESTER CLI does not stop a develop stage); files of the last refused reply that git still shows as changed, untracked or ignored; a local-only profile with the role on a hosted provider; a role with `writes:` whose checkout git cannot list; for an Ollama role, a loaded model whose context is smaller than the prompt estimate; before a model loads, free memory below 40 %, a `com.apple.Virtualization` process above 2 GB, or either value unreadable. A block writes a `guard` line (`ok: false`) with the reasons, and no assignment. For a role with `writes:`, the write base is taken here: a snapshot of the worker's folder and of the ticket branch's worktree (HEAD, and a size and modification time for every changed, untracked or ignored path) and the branch tip. It goes into the `sending` line.
    - **After the session opens, before `session/prompt`.** The running agent must be the role's provider: its `agentInfo.name`, or, when it reports none, its command. The model and the mode that the session reports (`models`, `modes`, or config options) must be in the provider's lists. Blocks also: under local-only, a session that reports no model; where the provider lists modes, a session that reports no mode. Under local-only, a model outside the local provider's list is refused as a hosted fallback. ACP has no backend field, so the backend is checked through the reported model, and for Ollama also through the server, which is read again here. A block writes a `guard` line with what the session reported, and no session or `sending` line. It stops the worker, and the next dispatch delivers the same assignment and nonce, because no prompt was sent. Every dispatch writes a `guard` line with its warnings before the `sending` line.
    - **After the turn, before the reply is applied (and before a reply recovered after a crash is applied).** For a role with `writes:`, the guard compares with the write base: new, changed or removed paths in both folders (ignored files too), commits since the snapshot HEAD, and for DEVELOPER's stages the reported revision against the branch tip. A path outside `writes:` refuses the reply: `action: dispatch, refused: write boundary` with the files, ledger state `refused`. Changes made before the dispatch do not count. If git cannot list the changes, or the delivery has no write base, the reply is refused too. The next dispatch waits until the files are committed or removed.
    - **Warnings only (enforcement gaps), on stderr before the prompt and in the result:** a provider without a sandbox (writes are limited by prompt only); `sandbox: true` without `modes` (the sandbox is not verified); outside local-only, a session that reports no model; an agent that reports no name (only its command is checked); an Ollama model that is not loaded yet (its context is not known until the first request); Ollama does not answer; the memory check on a platform other than macOS; no profile.
    - Tests: `src/gate/guard.test.mjs` (17 unit tests) and 8 service tests with the fake agent, which has new flags `--model`, `--mode`, `--write-file` and `--commit-file`. No real harness ran through the guard: Codex and Goose are not run.
    - Known limits:
      - Writes through a symlink, or to `../` outside the worker's folder and the branch worktree, cannot be seen. Inside an ignored folder, only a change to the folder's own entries is seen (git lists the folder, not its files).
      - Changes that another process makes in the two folders during the turn count as the worker's. Between a crash and the recovery, so do the operator's changes.
      - `commandFound` checks only the first word of `--agent`: a wrapper such as `env` or `sh -c` passes. The agent name check is a substring match.
      - On macOS, a path that differs only in case from a `writes:` entry is outside it: a false block.
      - The Codex mode IDs `read-only` and `auto` are an **ASSUMPTION** until a real run reports them.
      - The prompt estimate is 4\* characters per token plus `prompt_tokens`, which is 5000\* for Goose (\* estimated or assumed, not measured). A cold Ollama model goes on with a warning, because its context is known only after it loads; the second read, after the session opens, sees it only if the session loaded it.
      - Not checked: whether Goose reports a model over ACP; under local-only, a Goose that reports none is blocked.
      - Above 10 GB, `top` shows whole gigabytes, so the VM reading is coarse.
  - **Known limits.** A crash within a second of the spawn, before the first check, leaves a detached child alive; so does a child that detaches less than a second before a crash. A child that double-forks into a new session (setsid) is never found: it is only reported in `maybeEscaped`, and still runs. On Linux an orphan goes to the nearest subreaper (for example `systemd --user`), not PID 1, so it is not even reported there. After a cancel, a process that the turn starts after the last scan (a harness that did not stop at the cancel) runs until the stop. A harness that starts a process it needs during a turn loses it at a cancel. On Windows a cancel stops no child: no descendants are recorded there, so children stop only with the worker. On Windows no descendants are recorded, and the tree is found only through live parent links: a worker that already exited leaves its children running, and so does a child whose parent exited first. If the process list cannot be read, only the worker is stopped. A descendant that exits and has its PID reused between the list and its `taskkill` (milliseconds) can be the wrong process. On macOS, a reused PID that starts within the same second as the record is not told apart. After a crash, group members that started within the last second before it are not recorded, and survive if the leader is already gone. A worker with the gate key can still sign a file that names any same-user process with its command (the tamper model above).
  - **Windows and Linux are unit-tested only.** The `taskkill`, `Get-Process` and `Get-CimInstance` commands, the parsing of their output (hand-written process lists, CreationDate in ISO 8601 and WMI form), the choice of which descendants to stop, and the `/proc/<pid>/stat` parsing have unit tests (`src/gate/acp.test.mjs`); nothing has run on Windows or Linux. In particular, the stale-parent fix for Windows (afox-e2t) has not been run on a real Windows machine. It assumes that `Get-Process` StartTime and `Get-CimInstance` CreationDate agree to the millisecond (ASSUMPTION, not checked); if they do not, no worker is stopped through a reap and each is reported.
- **Retry limit.** A new gate policy value, `retryLimit` (2): when one stage has lost three owners, the next reassignment parks the ticket as blocked instead (the retry cap in section 4). This is the one behaviour change to `gate.mjs`; `rejectLimit` and `cancelLimit` are read only by the service.
- **Lock.** A writer takes over a lock whose holder is gone: no live process has the recorded PID with the recorded start time (a live PID with another start time is a reused PID). Takeovers of one dead holder go through one exclusive marker file, and the new lock replaces the old one by rename, so the lock file is never missing and two writers cannot both take it. The takeover is logged (`lock-takeover`, with the dead holder). A waiting writer reads the holder's start value once per lock content and second (each read starts `ps`, or PowerShell on Windows); between reads it only checks that the PID is alive. A writer removes the lock only if it still holds its own content.
- **Status.** `status` cross-checks Beads and reports a ticket closed, or an afox gate resolved, unlinked or deleted, outside the gate, and an afox gate resolved by an interrupted close while no live process holds the lock.
- **Known limits.** Two dispatches at once for the same stage can both start a worker, but only one sends the prompt; the other returns `in-flight` (see Assignment ledger). One coordinator process per ticket is still assumed. Each Beads call takes about 0.2 s, and every log write makes one (ESTIMATE from bd 1.4.0 on this machine); after an interrupted close, every write makes one more until the next close. A writer killed during a lock takeover (a few file operations) leaves the marker file; the next writer then waits 30 s and names both files to remove.
- **Out of scope:** stopping an agent from running `bd close --force` or `bd gate resolve` itself, which needs harness permission rules (`status` only detects it); Kandev or fleet dispatch; a second reviewer through dispatch; re-qualifying a ticket that Beads has already closed; creating the snapshot worktrees.

**Exit evidence:**

- A supervisor delegates a ticket across Goose and Codex without a human copying text, and each side takes a turn as supervisor.
- The worker names its ticket, assignment and revision, returns the requested artifact, and receives a correction.
  - **Note:** through the gate service, naming the revision is now nearly mechanical for TESTER, REVIEWER and ARCHITECT. The brief gives them the exact first line, with `REV-<revision>`, to copy (17 December). For those roles this part shows that the worker copied a line. It does not show that the worker checked which revision it examined.
- **The supervisor rejects a fluent answer to the previous prompt.**
- afox restarts between delivery and acknowledgement, and then recovers the assignment exactly once, or shows an explicit unknown before anyone retries.
- A stop request delivered while a harmless child process runs reports the turn's outcome and the child process's outcome separately.
- A known session is reopened by ID and the ticket completes.
- **After the revision advances past TESTER's approval, closing and merging fail** until TESTER and REVIEWER qualify the new revision. The same holds through the fourth correction cycle, and the ARCHITECT decision is recorded.
- Escalation and retry limits are exercised with the fake harness.

### M3 — Qualify additional harnesses and platforms

Publish a matrix indexed by **runtime version × harness version × adapter version × operating system × operation**.

- States: verified, failed, unavailable, untested.
- Record the observed backend and model where they affect the result.
- A green start, handshake or advertised flag can't promote stop, restore, permissions or retention to verified.

[What each harness actually gets](#what-each-harness-actually-gets) · [Kandev harness parity](#harness-parity-and-test-coverage)

| Harness | Kandev path (v0.106.0) and its known gaps | Qualification priority and decisive test |
|---|---|---|
| **Goose + Ollama** | Host `goose acp`, with native resume; runtime updates are manual. Real inference, targeted cancel, recovery under the same ID, messaging and stop were all exercised. The resumed handoff produced the wrong answer. | The first local reference. Restore a named conversation after the process exits, verify the workspace, and show that a run configured as local-only stays local. |
| **Codex CLI** | A managed Codex ACP bridge (2.12.1, CLI pinned at 0.172.0), plus a native app-server path behind its own opt-in. Its live session controls passed. Its active model didn't follow the attempted local configuration. | The first hosted reference. Match assignment, thread, turn, interrupt and final event. Confirm that another Codex session in the same repository can't be mistaken for this worker. Use the model list the CLI reports, which includes the gpt-6 families. |
| **Claude Code** | A managed Claude ACP bridge (0.109.0), plus native CLI passthrough. The utility bootstrap failed once and succeeded later. No conversation was exercised. | The third harness, because it is the shipped developer. Prove structured handoffs to a different harness. Verify the enforcement flags, `--max-budget-usd`, and persistence choices on the installed version. Use native agent teams inside one assignment only where their benefit is clear, and count their descendants. |
| **Devin CLI** | Native `devin acp`, with manual updates. Kandev overrides Devin's advertised MCP transport so its task tools can reach it, which is a per-version exception to track. | Prioritize the shipped tester role. Provision the tools the tester needs, then test approval handling and cancellation of work that may survive a local CLI exit. |
| **Gemini CLI** | Managed Gemini ACP. Resume is advertised, but Kandev's runtime turns recovery off. | Confirm which binary is current, since CAO lists Antigravity CLI rather than Gemini CLI. Test interrupted turns, completed turns, session continuity and cold authentication independently. |
| **OpenCode / native Copilot** | Managed OpenCode ACP, which kills its process group on teardown and has a v1-to-v2 migration path. A separate managed Copilot ACP integration, whose probe reported `auth_required`. | Qualify each separately; native Copilot through `copilot --acp --stdio`, which is in public preview. For each, prove the executable, the selected model and backend, the authentication identity, and the session operations before claiming support. |

**Running the checks:**

- Run the deterministic tests on every afox change.
- When a binary, adapter or runtime changes, invalidate the affected evidence and negotiate capabilities again.
- Kandev's pin refresh and rollback make a known-good combination easier to keep, but they don't replace these checks: its own catalogue tests exercise neither live providers nor the user's installation.
- Run bounded canaries against real harnesses on candidate versions, and periodically against the known-good version. The README's codename probe is the model. Record each result per operation.
- Keep working installations usable for their verified operations, and give unknown releases a clear degraded path.
- Run hosted canaries only under an explicit test budget and account.

**Platforms.**

- Exercise native Windows without WSL, macOS and Linux. Test paths, environment inheritance, child-process cleanup, permission dialogs, crash and restart, and concurrent runs.
- **Under Kandev,** qualify its web UI and terminal passthrough on each desktop: mouse selection, clipboard, shortcuts, input methods, resize, and detach. The Kandev evaluation didn't cover these interactively.
- **Under Build,** the optional tmux view runs on afox's own server and config. On Windows, evaluate WezTerm instead of MSYS2 tmux.
- Closing the UI must leave the lifecycle policy intact.

### M4 — Migrate existing users and switch the default

- Keep `fleet`, its two profiles, and its dry-run behaviour available until cutover, with track L's fixes in place.
- Provide a preview that shows:
  - how existing roles map to the new catalog (under Kandev, to agent profiles);
  - which binaries would start for a sample ticket;
  - which guarantees are unavailable.
- Preserve the user's global terminal configuration.
- Make replacing a running fleet an explicit step, and verify ownership before teardown.
- For terminal-only harnesses, show operator control and unverified outcomes visibly.

**Cutover gate:**

- M2 passes on the advertised platforms, with published adapter results.
- Starting an empty project creates no worker conversation, and the runtime's probes are counted.
- **Under Kandev, adoption gate row 4:**
  - one supported CLI upgrade and rollback with an old session;
  - cold startup, context recovery, input and detach on Windows, macOS and Linux;
  - background probe histories and usage recorded separately from assigned workers.
- **Under Build (decided 17 December),** the same checks for afox's own dispatch: one CLI upgrade and rollback with an old session; cold startup, context recovery, input and detach on Windows, macOS and Linux; probes and usage counted apart from assigned workers.
- Rerunning the old launcher can't destroy an unrelated session.
- A user can return to the old launcher for a new run without losing the previous run's ledger or evidence.
- Recovery of an interrupted run is documented before the default changes.

### Later, after the first release

These are out of scope for the first release. The assignment ledger already carries attempt IDs and ownership generations, so none of them needs a schema change.

- **Parallel tickets:**
  - a worktree per writer (Kandev's worktree executor under Integrate);
  - a dependency and file-conflict check before running work in parallel, as devsforge does;
  - an integration step that respects dependencies.

  Dependencies stay in Beads.
- **Epic support:** break an epic down and track progress across its tickets. Sync with Jira beyond a pre-approved MCP tool name.
- **Throttling:** fallback routes when a provider throttles, within the project's local-or-hosted policy.
- **Parallel read-only checks:** each reviewer writes a separate result, and a join step lists disagreements, missing evidence, and who owns the decision.
- **Lessons:** keep approved project lessons separately from disposable conversations, as Compound Engineering does.

## 7. Release evidence and first handoff

**The release demonstration** should produce one inspectable record containing:

- the ticket and revision;
- worker, session and turn IDs, the assignment IDs and nonces, and delivery acknowledgements;
- the outcomes of stops and child processes, and the reconciliation after restart;
- test and review verdicts, with finding dispositions;
- retention decisions, the isolation and probe counts, and measured versus unknown spend.

Run the scenario headless first, then repeat it with the optional UI attached. Record the intervention count, retries, elapsed time, and cost per accepted ticket, so the team can judge whether an additional role improves delivery.

**First implementation slice, in order:**

1. **Finish the bookshelf test:** runs (b) and (c), through Kandev (section 1). They are local, cost nothing, and decide whether Kandev's turn records can be trusted as gate evidence.
2. **Track L's first two rows:** window ownership, and the held pane's first assignment.
3. **Adoption gate rows 1–3** on a disposable repository, with Goose, Codex and Claude, once the hosted test budget is agreed.
4. **In parallel with steps 1–3:** M0's fake harness and policy fixtures, because they qualify any runtime.

Broaden the roster or redesign the UI only after the pilot decision is recorded.

**Status on 2026-12-17:** this slice is done, except that row 1 is not met and Claude did not run. The pilot decision is recorded (Build, thin). The next slice is the M1 list in the [pilot decision record](#pilot-decision-record-17-december-2026).

## 8. Tickets and open decisions

**Tickets.** Use Beads for implementation ownership and dependencies.

- Create tickets for the bookshelf test, adoption gate rows 1–4, and the Kandev integration (ledger, gate service, dispatch guard).
- Reconcile this plan with the existing work: configuration (`afox-pqw`, `afox-bke`), launcher ownership (`afox-e91`), and the Goose system-prompt check (`afox-m1z`).
- Keep the `fleet` Windows port tickets (`afox-r0s`, `afox-899`, `afox-uvj`) paused. The pilot decided Build on 17 December, and native Windows for afox's own dispatch is a new M3 ticket.
- The README names `afox-99q` and `afox-2fc` for the gate and the per-ticket lifecycle, but they exist only in the Mac's database. Check their status during the Beads reconciliation (`afox-2cq`) before creating duplicates.
- **After the pilot decision (17 December, Build):** the Kandev integration tickets (`afox-bu0` ledger, `afox-6tl` dispatch guard) are re-targeted at the gate service's dispatch. `afox-zlt` covers mid-turn cancel and child stop in that dispatch, `afox-2fc` the per-ticket named workers (Goose and Codex resume), `afox-qs5` the cutover checks without Kandev, and `afox-o7d` row 1 through the gate's dispatch, as M2 exit evidence. New: an early M1 check of Codex resume over ACP, and an M3 qualification of the dispatch on native Windows.

**Config format (`afox-pqw`), decided: YAML stays on disk.** `config/roles.yml`, `config/providers.yml` and `config/prices.yml` keep their comments and their `prompt: |` blocks, which are the most readable part of the roster and which JSON cannot hold. One loader, `src/config/config.mjs`, parses them with the `yaml` package and checks the result with `zod` schemas, so a wrong field names the file, the role or provider, the field and what was expected, in place of the two hand-written parsers that shifted fields or returned empty strings. Both packages are pinned in `package-lock.json` with sha512 hashes and installed by `npm ci`. The `0x1f` record stream from `src/config/roles.mjs` to `bin/fleet.sh` stays: data still has to cross into zsh, and any replacement is another delimiter or an `eval`.

**Decisions for the user:**

1. **Kandev's AGPLv3 license.** Running Kandev unmodified as a local service, and integrating through its API, keeps coupling low. The license question bites only if afox modifies, embeds or redistributes Kandev's code. _Not needed under Build (17 December); it comes back only with Integrate._
2. **A hosted test budget and account for Codex and Claude.** Adoption gate row 1 needs them now, because the local Codex configuration didn't take. M3's canaries need them later. On 16 December, rows 1 and 2 ran Codex on an existing ChatGPT login: 20 turns, no cost shown, quota meters at 0 % ([rows 1 and 2](#rows-1-and-2-first-runs-16-december-2026)). Claude is still open.
3. **Kandev's authentication:** turned on, or Kandev kept strictly on loopback. _Not needed under Build (17 December)._
4. **The `/orchestrate` skill,** still undecided since 2026-11-28 ([open decisions](#8-open-decisions)). The skill and afox are layers, not rivals. The skill delegates inside one conversation to short-lived sub-agents. Afox owns work that crosses harnesses or outlives a conversation. If the skill is drafted, it can call afox's tools for work across harnesses, and the supervisor's contract in section 4 can be shared between them.
5. **Under Build only, the terminal view on Windows** (M3): MSYS2 tmux or WezTerm. _Open now that Build is decided; due at M3._
6. **The pilot decision itself (17 December, Build, thin)** was taken by the orchestrator while the user was away. **ASSUMPTION:** the user reviews it ([pilot decision record](#pilot-decision-record-17-december-2026)).
