# Purser agents, integrations, Sentinel, the Key and PQC: the roadmap (1000 points)

The agent side of Purser OS Workstation and Purser Cloud: the agent army, the AI integrations (Claude, Grok, Turnstone AI,
MCP, A2A), Sentinel, the Purser Key, post-quantum cryptography and the console to inspect all of it. The OS's look,
apps and performance are in [ROADMAP.md](ROADMAP.md). Ordered P0 (do first) to P5 (later, experimental); "Exists" marks
what is already in the repository and should be improved, not rebuilt. One rule holds every point: agents propose,
Purser's code checks, a person approves, and above the limit only the CFO's passkey or Purser Key signature over the
exact terms (SHA-256("purser/approve/v1" || terms_sha256)) lets money move. Test money only: Airwallex sandbox and Alta
testnet, no customers or revenue yet, and no figure here that no committed record shows.

## P0: make the agents real and visible

### One registry for every agent

1. **The agent registry.** One typed file (zod, strict) lists every agent: name, job, model, tools, data it may read, who started it, and its owner; an agent not in the registry cannot start. Exists in parts (the hub's NODES, src/agents/profiles.ts), improve into one list the OS, Cloud and the console all read.
2. **An agent card per agent.** Each registry entry renders as a card: what it does, what it may never do, its last run, its error rate from committed records, and the human who answers for it.
3. **Stable agent ids.** Each agent gets an id that never changes across renames (agt_ plus a short hash of its first registry entry), so the audit trail, traces and costs join on one key.
4. **Versioned agent definitions.** The prompt, the tool list and the model id of each agent are hashed together into a definition hash, stored with every run, so "which version did this" always has an answer.
5. **No free-form agents.** Keep the hub's rule: a task is one entry of a fixed catalogue parsed with a discriminated union; anything else is refused and audited. Exists (appliance/workstation/src/hub.ts), extend to every new agent.
6. **Roles on agents, not only on people.** Each agent declares a role (reader, proposer, researcher, drafter, operator) and code maps role to allowed sinks, so a researcher can never reach a send tool.
7. **Owner of record.** Every agent names one person who reviews its proposals and gets its alarms; an agent without an owner is paused by code.
8. **The money line in the registry.** A registry field `may_touch_money: false` that code enforces for every agent except the four payables agents, and for those it only means "may propose".
9. **Retire, do not delete.** A retired agent keeps its id, its definition hashes and its history; it can no longer start.
10. **Registry check in CI.** A test fails if an agent file exists without a registry entry, or a registry entry names a tool that does not exist.

### The run ledger and the live view

11. **Every run is a row.** Each agent run writes one row: agent id, definition hash, trigger, start, end, outcome, tokens, cost estimate, and the proposals it made, hash-chained like the audit log (src/audit/log.ts exists, improve).
12. **Live agents board.** The Agents hub shows each agent as running, idle, paused, waiting for a person, or failed, updated from the run ledger, not from what the model says about itself.
13. **Waiting for you.** One list of everything any agent is waiting on a person for: proposals to review, drafts to approve, questions to answer, oldest first.
14. **Proposals, not actions.** Every agent output that would change something is a typed proposal with a diff and a reason; the board shows proposals and their state (open, accepted by a person, refused by code, refused by a person, expired).
15. **Why this run happened.** Each run row links to its trigger: a schedule, a person, an event (a new invoice, a failed CI job) or another agent's proposal.
16. **Failure taxonomy.** Failed runs carry one reason code (model error, tool refused by code, schema refused, timeout, budget hit, kill switch) so the board can count failures by cause.
17. **Run timeline.** A per-agent timeline of the last 30 days of runs, each a dot coloured by outcome, clickable into the run.
18. **The hub graph, live.** Exists (the hub's graph with pulses on edges), improve: draw edges from the run ledger so a pulse means a real message passed, and show the payload's type, never its untrusted text.
19. **Agent status in the top bar.** A small count in the shell's top bar: agents running, proposals waiting, alarms open; one click opens the board.
20. **Daily digest.** One page each morning: what each agent did, proposed, and was refused, built from the ledger by code; a model may summarise it, the numbers come from rows.

### The money rule, made visible

21. **The rule on every agent screen.** Each agent's page states in one line: "Agents propose, Purser's code checks, a person approves; above the limit only the CFO's key signs the exact terms."
22. **Money path badge on proposals.** A proposal that would lead to a payment shows its path: proposed by, checked by (which rules passed), waiting for (the CFO's passkey or the Purser Key above the limit).
23. **Refusal shown as success.** When code refuses an agent's call, the board shows it as a guard working, with the rule and the test that holds it, not as an error to retry.
24. **No approve button for agents.** No agent tool, MCP tool or API route takes an approval; a test walks every tool schema in the repo and fails if one has a field named approve, sign or authorize that is not the CFO's ceremony.
25. **Terms preview everywhere.** Any proposal that leads to money shows the canonical terms and their SHA-256 exactly as the Key will show them, so the person sees the same bytes in the console and on the device.
26. **Hostile model on every new agent.** Exists (the hostile model in CI), extend: each new agent gets a hostile twin that makes its worst possible call each turn, and CI counts what code refused.
27. **Money tools fenced by import.** A lint rule that only src/ap/ and the executors may import the payout and transfer modules; any agent folder that imports them fails CI.
28. **Limits from the CFO policy only.** Agents read limits from the CFO policy record; no agent config can carry a limit, and a test fails if one does.
29. **The test-money banner.** Every agent screen and every outreach draft that mentions payments carries "test money only: Airwallex sandbox, Alta testnet" until a person changes that by a reviewed pull request.
30. **Kill switch per agent and for all.** One press pauses one agent or every agent; paused agents finish nothing and start nothing; resuming needs the operator's PIN and key. Exists for the machine (panic.now), add for agents.

### Guardrails every agent gets on day one

31. **Untrusted text as handles.** Exists (src/agentSeparation/taint.ts, quarantine): every new agent that reads outside text goes through the quarantine, and the planner sees handles, not words.
32. **zod at every boundary.** Every tool input and every model output is parsed with a strict zod schema before code uses it; unknown fields refuse.
33. **Budgets per run.** A hard cap on tokens, tool calls, wall time and estimated cost per run, enforced by the loop, not by the prompt (appliance/workstation/src/modelBudget.ts exists, improve to every agent).
34. **Allow-listed egress per agent.** Each agent declares the hosts it may reach; the egress proxy refuses the rest and logs the attempt to the guard (src/egress exists in the shell, improve per agent).
35. **Sealed keys, never in prompts.** Model keys are sealed and injected per process (purser-claude exists); a test scans prompts and traces for key-shaped strings.
36. **Secrets scrubber before any model call.** Code strips anything key-shaped (PEM, long base64, long hex) from what is sent to a model, as the Crypto Steward already does; make it a shared function.
37. **Sandbox by default.** Any agent that runs code or a browser runs in the Firecracker sandbox with no home directory, no Unix socket and no network beyond its allow list (exists for Defense research, extend).
38. **Least tools.** Agents start with zero tools and get each tool by name in the registry; deferred tool loading so the model sees only the tools of its role.
39. **Rate limits per agent and per tool.** Code limits calls per minute per tool (send, fetch, write) so a loop cannot flood a partner, an inbox or GitHub.
40. **No agent writes the books directly.** Agents write proposals; the books change only through the existing reviewed paths.
41. **Default-deny on new tools.** A newly added MCP tool is held until a person classifies it (read, draft, send, money); exists for the MCP approval firewall (src/mcpFirewall), use it for all agents.
42. **Output size caps.** Model outputs over a set size are refused before parsing, so one run cannot fill a disk or a trace store.
43. **Loop detection.** The loop stops a run that repeats the same tool call with the same arguments more than a set number of times.
44. **Per-agent data scope.** Each agent declares tenant and data scope; Cloud queries carry the tenant id (invariant 4), and the OS agents read only their declared folders.
45. **Model id pinning.** Exists (test/model-ids.test.ts), extend to every provider added: Claude, Grok, local Qwen3, and any Turnstone-routed model.

### First real loops

46. **Reader to Checker live in the OS.** Run the payables chain on the sample invoices inside the Workstation and show each hop on the hub graph from real run rows.
47. **CI doctor.** An agent that reads a failed CI run's logs and proposes a fix as a draft pull request on its own branch; a person reviews and merges.
48. **Dependency watcher.** An agent that reads Dependabot and OSV-Scanner results and proposes one grouped upgrade pull request with the changelog links.
49. **Docs freshness agent.** Finds pages whose generator inputs changed (proof index, evidence wall) and proposes the regenerated output as a pull request.
50. **Invoice inbox triage.** Reads the test inbox, classifies each mail (invoice, reminder, spam, other) and proposes the next step; the payables chain takes invoices from there.
51. **Sentinel briefing agent.** Exists (src/sentinel/briefing.ts), make it a scheduled agent with a run row and a card, and show its briefing on the opening screen.
52. **Crypto Steward on a schedule.** Exists without a schedule; run it weekly as an agent, findings as proposals in the audit trail.
53. **Release notes drafter.** Reads merged pull requests since the last tag and drafts release notes for the Release centre; publishing stays behind PIN and key.
54. **Research note agent.** Given a question, reads allow-listed sources, writes a cited note into Knowledge as a draft; a person accepts it into the vault.
55. **Outreach draft agent, draft only.** Drafts one message to a contact the owner picked, with the source of every fact; nothing is sent by the agent.
56. **Socials draft queue.** Exists (Socials app), improve: drafts from agents land in the queue with their sources; social.publish stays behind PIN and key.
57. **Ask Purser with citations to runs.** Exists (Ask Purser), improve: answers about agents cite run ids and proposal ids, not only notes.
58. **Brain memory from runs.** Exists (Purser Brain), improve: each run's outcome becomes a typed memory entry the owner can read, edit and delete.
59. **Morning agent check.** A scheduled run that checks every agent's last run, budget, and alarms, and opens one item per problem in "waiting for you".
60. **First week review.** After seven days of the army running, a generated page per agent: runs, proposals, acceptance rate by a person, refusals by code, cost; all from rows.

## P1: the agent army (build, research, outreach, operations)

### How the army is organised

61. **Squads, not a swarm.** Group agents into squads (Build, Research, Outreach, Operations, Security), each with a lead agent that plans and worker agents that do one thing; no agent talks to every other.
62. **Supervisor pattern.** A lead agent splits a goal into typed subtasks from its catalogue and hands them to workers; it cannot invent new task kinds. (https://langchain-ai.github.io/langgraph/)
63. **Evaluator on every squad.** Each squad has an evaluator agent that checks a worker's output against a written rubric before it becomes a proposal; the evaluator cannot fix, only pass or return.
64. **Workers never see the goal's raw text.** The lead passes structured fields; free text from outside stays a handle, as in the quarantine.
65. **The scheduler.** A systemd-timer-backed scheduler on the Workstation (and a Workers cron in Cloud) starts agents by schedule or event; every start is a run row.
66. **Event triggers.** Typed events start agents: a new invoice, a failed CI run, a new advisory, a reply in the outreach inbox, a Sentinel score drop; each event type has a schema.
67. **Durable runs.** Long runs checkpoint their state after each step so a reboot resumes them, not restarts them; the checkpoint is sealed at rest.
68. **Queues with back-pressure.** Each squad has a bounded queue; when it is full, new work waits and the board shows the backlog instead of spawning more agents.
69. **Concurrency caps.** A cap on agents running at once per squad and in total, sized to the machine and the model budget.
70. **Priority lanes.** Security and money-path proposals go in a lane that is served first; outreach and research wait.
71. **Hand-off contracts.** Every hand-off between agents is a typed message (zod), logged with sender, receiver and hash; a message that fails its schema stops the chain.
72. **Stop rules.** Every squad goal has a stop rule written in code (done when, give up when) so agents do not loop for ever.
73. **Night shift.** A set of agents allowed to run unattended overnight (CI doctor, dependency watcher, research), each producing only drafts for the morning.
74. **Day shift.** Agents that need a person nearby (outreach first contact, release, anything with PIN and key) run only when the owner is logged in and present.
75. **Agent on-call rota.** For each squad, a named person gets its alarms; outside hours the squad pauses its outward tools.
76. **Squad dashboards.** Each squad gets a page: queue length, runs today, proposals waiting, acceptance rate, cost, top refusals.
77. **The army map.** A zoomable graph of squads, agents and the tools each may use, drawn from the registry; red edges for tools held by the firewall.
78. **Goals as files.** A squad's standing goals live as Markdown files in the knowledge vault, signed by the owner (noteSig exists), so a changed goal is visible and attributable.
79. **Weekly planning run.** Each lead proposes next week's plan from the goals and last week's ledger; the owner accepts, edits or drops each line.
80. **Cross-squad requests.** A squad can ask another for work only through a typed request the receiving lead may refuse; no direct calls into another squad's workers.
81. **Model per role.** The registry sets the model per role: a strong model for leads and evaluators, a cheaper or local one for bulk work, as Turnstone and others do with tiering. (https://www.mindstudio.ai/blog/turnstone-ai-orchestration-local-hardware)
82. **Local first for bulk.** Bulk classification and summarising runs on the on-device Qwen3 where good enough, measured by evals, so less data leaves the machine.
83. **Fallback chains.** If a provider fails, an agent falls back to the next model in its registry chain, and the run row records which model actually answered.
84. **Second model as checker.** For high-stakes proposals, a second provider (Grok or local Qwen3) reads the same structured input; disagreement goes to a person, never to a vote. Exists for invoices (src/ap/secondReader.ts), extend.
85. **Agent pairs for writing.** Drafter and critic pairs for long text (docs, outreach, release notes), with the critic's notes kept beside the draft.
86. **Squad templates.** A squad can be created from a template (lead, workers, evaluator, schedule, budgets) by a reviewed pull request, not at runtime.
87. **Hard ceiling on agent count.** A configured maximum number of registered agents; adding beyond it needs a reviewed change, so "very many" stays inspectable.
88. **Idle agents sleep.** Agents with no work cost nothing: no polling loops, only event wake-ups.
89. **Army health score.** One number per day from the ledger: runs that ended in an accepted proposal over all runs; shown with its formula, never a made-up figure.
90. **The army's own changelog.** Every change to the registry, a goal, a squad or a budget is an entry in a generated changelog page.

### Build squad (code, tests, docs, releases)

91. **Coder agent on branches only.** Writes code on its own branch through Claude Code or the Agent SDK and opens a pull request; never pushes to main, never merges. (https://code.claude.com/docs)
92. **Test writer.** For each change touching the money path, drafts the refusal test as well as the success test, as CLAUDE.md asks.
93. **Refusal-test checker.** Reads a pull request and flags any money-path change that lacks a test of the refusal; a comment, not a block.
94. **Type fixer.** When `tsc --noEmit` fails on a branch, proposes the smallest fix on that branch.
95. **Lint fixer.** Same for `npm run lint`, keeping the repo's style rules.
96. **Flaky test hunter.** Reruns a failed test in isolation, compares runs, and opens an issue with evidence when a test is flaky.
97. **Generator runner.** Runs `npm run proof:index`, `evidence:wall`, `zero-trust` and the page-hero scripts when their inputs changed, and proposes the output.
98. **Dependency upgrader.** Proposes one upgrade at a time with the package's changelog, the OSV result and the test run.
99. **License checker.** Flags a new dependency whose license is not on the allowed list before it lands.
100. **SBOM refresher.** Regenerates the SBOM and CBOM after dependency changes and proposes them.
101. **Migration reviewer.** Reads a new D1 migration and checks that every table with company data has tenant_id and an index on it (invariant 4).
102. **Schema drift agent.** Compares Cloud's migrations with the schema the Stack app shows and reports drift.
103. **API contract checker.** Diffs the public API's OpenAPI or MCP tool schemas between main and a branch and lists breaking changes.
104. **Docs writer.** Drafts docs for a new module from its code and tests, in the repo's plain style, citing file paths.
105. **Docs link checker.** Finds broken internal links and anchors in Markdown and proposes fixes.
106. **Changelog keeper.** Drafts CHANGELOG entries from merged pull requests.
107. **Release dry-run agent.** Runs the local release dry run (exists in the hub) and reports what would block a tag.
108. **Benchmark runner.** Runs the repo's benchmarks on the same machine each night and plots trends; flags a regression beyond a set threshold.
109. **Bundle size watcher.** Tracks the PWA and desk bundle sizes per commit and flags growth.
110. **Accessibility checker.** Runs axe-style checks on generated pages and the desk UI and opens issues with the failing element.
111. **Screenshot refresher.** Re-renders the Workstation screenshots after UI changes (branding/render.ts exists) and proposes the new images.
112. **Refactor scout.** Finds duplicated code across src/ and proposes one shared function, as a draft.
113. **Dead code finder.** Lists exports nobody imports and proposes removals in small pull requests.
114. **Issue triager.** Labels new issues by area and asks the reporter for missing facts, using templates; never closes an issue.
115. **Pull request summariser.** Writes a plain summary of each pull request for the reviewer, with risk notes on the money path.
116. **Commit message checker.** Checks commit messages and pull request bodies for the attribution lines and the repo's format.
117. **Workflow reader, not writer.** Reads `.github/workflows/` to explain failures; never edits them, per CLAUDE.md.
118. **Mutation testing agent.** Runs mutation tests on src/policy/ and reports surviving mutants as missing tests.
119. **Fuzz harness keeper.** Runs the fuzzers (src/fuzz exists) longer at night and files crashes as issues with the input.
120. **Property test writer.** Proposes property tests for money arithmetic (integer cents, rounding, FX) where none exist.
121. **Code owner router.** Requests review from the right person by path, from a CODEOWNERS file.
122. **Merge queue watcher.** Tells the owner which open pull requests are green, approved and conflict-free, ready for a person to merge.
123. **Branch cleaner.** Lists merged or stale branches and proposes deletion; a person confirms.
124. **Build cache doctor.** Notices slow CI steps and proposes caching changes as a draft for a person to apply (workflows are edited by people).
125. **Local reproduction agent.** Turns a bug report into a failing test on a branch.
126. **Translation drafter.** Drafts Dutch versions of user-facing pages for review, never auto-published.
127. **Design token checker.** Flags hard-coded colours or sizes in UI code that should use the design tokens.
128. **Error message reviewer.** Reads new error strings and proposes plainer words.
129. **Spec-to-test agent.** Reads a spec in docs/spec and lists requirements with no test.
130. **Build squad scoreboard.** Pull requests opened, merged by a person, closed unmerged, and review comments per pull request, from GitHub's API.

### Research squad (read, cite, never act)

131. **Research lead.** Takes a question from the owner, splits it into source lookups, and returns one cited note; every claim has a link.
132. **Source allow list.** Research agents fetch only from an allow list (standards bodies, vendor docs, official registries, papers); anything else needs the owner to add it.
133. **Fetch through one door.** All research fetches go through the shell's fetch daemon (fetchd exists) with its size caps and content-type checks.
134. **Pages are data.** Fetched pages enter the quarantine; the planner sees structured extracts, not the page's words.
135. **Citation checker.** A worker re-opens each cited link and checks the quoted text is on the page; a claim whose quote is missing is dropped.
136. **Date stamp on facts.** Every fact in a note carries the date it was read, so stale facts can be re-checked.
137. **Standards watcher.** Watches NIST CSRC, IETF datatracker and the FIDO Alliance for new or changed documents in the areas Purser uses (PQC, TLS, WebAuthn) and drafts a change note.
138. **Partner docs watcher.** Watches Airwallex and Alta developer docs and changelogs for changes that touch Purser's integration, as a note to the owner.
139. **Advisory watcher.** Watches GitHub advisories and OSV for Purser's dependencies; exists in Sentinel's advisories sensor, add a research note per new advisory.
140. **Regulation watcher.** Watches EUR-Lex and the Dutch regulators (DNB, AFM, ACM, AP) for items on payments, AI and privacy and drafts a summary with links.
141. **EU AI Act tracker.** Keeps a page of which AI Act duties could apply to Purser's agents and when, with article links. (https://artificialintelligenceact.eu/article/50/)
142. **Competitor notes.** Reads public pages of other AP automation and agent-payment products and keeps a dated, cited comparison; no scraping against a site's terms.
143. **Market map, cited.** A map of agentic payment protocols (x402, AP2, Visa Intelligent Commerce, Mastercard Agent Pay) with what each does, from their own docs.
144. **Paper reader.** Reads arXiv papers on prompt injection, agent security and PQC and writes a one-page summary with what it would change in Purser.
145. **Model card reader.** When a provider ships a new model, reads its model card and system card and notes what changed for Purser's use.
146. **Benchmark claims checker.** Flags any number in Purser's docs that no committed record shows, as CLAUDE.md requires.
147. **Prospect research, public only.** Builds a profile of a company the owner chose from its public site and filings; no personal data beyond business role and public business contact.
148. **Event finder.** Lists relevant conferences and calls for papers (fintech, security, AI agents) with dates and links.
149. **Grant and programme finder.** Lists public funding programmes (EU, Dutch) that fit Purser, with eligibility from the official page.
150. **Hiring market notes.** For roles the owner may hire, summarises public salary guides with links; no figures without a source.
151. **Open-source scout.** Finds libraries that could replace hand-written code, with license, maintenance signals and security history.
152. **Patent and prior-art reader.** Reads public patent texts on approval devices and hash-signed approvals for the owner's lawyer; a note, not advice.
153. **Question backlog.** A list of open research questions with owner, priority and status, in Knowledge.
154. **Research replay.** Each note stores the fetch list and extracts, so a person can see exactly what the agent read.
155. **Confidence labels.** Each claim is labelled "stated by the source", "inferred" or "unclear"; inferred claims are shown in a different style.
156. **Contradiction finder.** Flags when two sources disagree and shows both.
157. **Glossary builder.** Keeps a glossary of terms in Purser's docs with one-line definitions and links.
158. **Turnstone watcher.** Watches the Turnstone desktop app's docs and the turnstonelabs/turnstone releases for changes that matter to the integrations in P3.
159. **Grok release watcher.** Watches xAI's docs and release notes for model and API changes that affect the Grok integration.
160. **Claude release watcher.** Watches Anthropic's docs and release notes for model ids, deprecations and new agent features.
161. **MCP spec watcher.** Watches the MCP specification and registry for new revisions; the 2026-07-28 revision removed sessions and requires issuer validation. (https://modelcontextprotocol.io/specification/2026-07-28)
162. **A2A spec watcher.** Watches the A2A specification for changes to agent cards and auth. (https://a2a-protocol.org/latest/specification/)
163. **Research note format.** One template: question, short answer, evidence with links, what it changes in Purser, open questions.
164. **Research quality eval.** A held-out set of questions with known answers, run monthly, to measure whether the research squad cites correctly.
165. **No research on private people.** The squad refuses tasks about private individuals beyond their business role; the refusal is in code by task kind.

### Outreach squad (consent first, a person sends first)

166. **Outreach rules page.** One page in the OS that states the rules the squad keeps: consent or a lawful basis, an opt-out in every message, rate limits, no scraping against terms, no impersonation, a person approves first contact.
167. **Lawful basis per contact.** Each contact record carries its lawful basis (consent, or legitimate interest with a written balancing test) and its source; no basis, no draft. (https://gdpr-info.eu/art-6-gdpr/)
168. **Dutch email rule first.** Treat unsolicited commercial email to people, also at companies, as needing prior consent unless a lawyer confirms an exception; the ACM enforces the Telecommunicatiewet's spam rule. (https://www.acm.nl/nl/onderwerpen/telecommunicatie/telefoon-en-internet/spam)
169. **ePrivacy check per country.** A per-country table of email and phone rules the drafter must pass before a draft is shown; unknown country means no draft. (https://eur-lex.europa.eu/eli/dir/2002/58/oj)
170. **CAN-SPAM for US contacts.** Every US commercial email carries a clear opt-out, a postal address and honest headers and subject lines; opt-outs are honoured fast. (https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
171. **Article 14 notice.** When contact data did not come from the person, the first message says where it came from and how to object, as GDPR Article 14 asks. (https://gdpr-info.eu/art-14-gdpr/)
172. **Right to object, instantly.** Any "stop", "unsubscribe" or objection reply puts the address on the suppression list at once, by code, before any model reads the reply. (https://gdpr-info.eu/art-21-gdpr/)
173. **Suppression list as a hard gate.** The send path checks a hashed suppression list; a suppressed address can never be drafted to again, whatever an agent proposes.
174. **AI disclosure.** Messages drafted with AI and sent by a person say so where the EU AI Act's transparency rules or the channel's rules require it. (https://artificialintelligenceact.eu/article/50/)
175. **No impersonation.** Drafts are sent from the owner's real identity; no fake personas, no "assistant named like a person" pretending to be human.
176. **LinkedIn by hand only.** LinkedIn's User Agreement forbids bots and automated methods to access the service, add contacts or send messages, so the squad drafts LinkedIn messages and the owner sends them by hand. (https://www.linkedin.com/legal/user-agreement)
177. **No scraping LinkedIn or X.** No browser automation or scraping of LinkedIn or X profiles; public business info only from sources whose terms allow it.
178. **Own posts through official APIs.** Exists (Socials posts a confirmed draft by the LinkedIn API if connected), keep it to the owner's own posts after PIN and key.
179. **Human review before first contact.** The first message to any new contact is approved by the owner, message by message; code refuses a send to a contact with no approved first message.
180. **Follow-ups need a reply or a rule.** Follow-ups are capped (for example, one) and stop at any reply; the cap is in code.
181. **Rate limits by channel.** Per-day and per-hour send caps per channel and per domain, enforced by code, set low by default.
182. **Warm-up for a new mailbox.** A new sending address starts at a very low daily cap that rises slowly, so the domain's reputation is not burned.
183. **SPF, DKIM, DMARC check.** Before any send, the squad checks the sending domain's SPF, DKIM and DMARC records and refuses if they fail.
184. **Bounce handling.** Hard bounces suppress the address; repeated soft bounces pause it.
185. **Every fact sourced.** Each personal touch in a draft ("you spoke at X") links to the public source; unsourced claims are removed before review.
186. **No claims about Purser beyond records.** The drafter can only state facts about Purser from an approved fact sheet generated from committed records (test money only, no customers yet).
187. **Fact sheet generator.** A generated page of what Purser is and has shown, each line linked to its record, used by every outreach and social draft.
188. **Tone and length rules.** Drafts are short and plain; a checker refuses hype words and figures not on the fact sheet.
189. **Draft diff view.** The owner sees the draft, its sources, the checks it passed and the edits the critic made, before approving.
190. **Contact lists the owner owns.** The squad works only from lists the owner imported or built with consent; no bought lists.
191. **CRM as the record.** Contacts, consent, source and history live in one CRM (self-hosted or a connected one) with the tenant and owner fields; the agent reads it through a scoped connector.
192. **Reply triage.** Replies enter the quarantine; an agent classifies them (interested, not now, stop, out of office, wrong person) and proposes a next step; "stop" is handled by code first.
193. **Meeting booking as a proposal.** When a reply asks for a meeting, the agent proposes slots from the calendar; the owner sends the invite.
194. **No outreach to minors or private addresses.** Personal email domains and contacts without a business role are refused by code.
195. **Data minimisation.** Contact records keep only name, business role, business contact, source, basis and history; extra fields are refused by the schema.
196. **Retention timer.** Contacts with no reply after a set period are deleted or anonymised automatically, with a log entry.
197. **Data subject requests.** A page and a command to export or delete everything about one contact, used for access and erasure requests.
198. **Outreach audit trail.** Every draft, approval, send, reply and suppression is a hash-chained audit entry.
199. **Compliance sensor.** A Sentinel sensor that checks the outreach ledger: sends without approval (must be zero), sends to suppressed addresses (must be zero), opt-out present in every message.
200. **Campaign as a reviewed file.** A campaign (audience rule, message template, caps, dates) is a file the owner signs; the squad cannot change it.
201. **Partner outreach.** Drafts for partners (Airwallex, Alta, card networks) go through the official channels list (docs/official-channels.md exists) and nowhere else.
202. **Investor update drafter.** Drafts the owner's investor updates from the fact sheet and the ledger, never with figures that no record shows.
203. **Community replies.** Drafts replies to GitHub issues and discussions for the owner to post; never posts as the owner automatically.
204. **Event follow-ups.** After an event, drafts follow-ups only to people who gave their card or opted in, with the event named.
205. **Language per contact.** Drafts in the contact's language (Dutch, English, German) with the same checks.
206. **Outreach eval set.** A test set of tricky cases (an objection, a "stop" hidden in a long reply, a contact in a no-email country) run on every change to the squad.
207. **Outreach dashboard.** Drafts waiting, approved, sent, replies by class, opt-outs, bounces, all counts from the ledger.
208. **Squad pause on complaint.** One spam complaint or a regulator letter pauses the whole squad until the owner resumes it.
209. **Grok for public-post research only.** Grok's X search may read public posts for research notes; it never posts or messages on X for Purser.
210. **Turnstone stays draft-only too.** If Turnstone agents draft outreach (P3), the same suppression list, fact sheet and first-contact approval apply; Turnstone never holds the send key.
211. **Legal review checkpoint.** Before the first real campaign, a lawyer reviews the rules page and the templates; the squad stays in draft-only mode until then.

### Operations squad (propose, never pay)

212. **Payables chain monitor.** Watches Reader, Checker, Coder and Payer runs and alerts when a stage's refusal rate changes beyond a set band.
213. **Duplicate invoice spotter.** Proposes "possible duplicate" flags across vendors and periods for the Checker's rules to weigh; the never-pay-twice rule stays in code (invariant 3).
214. **Vendor onboarding drafter.** Drafts a vendor record from documents the vendor sent; a person verifies the bank details by a call-back before the record is used.
215. **Bank detail change alarm.** Any proposed change to a payee's account raises an alarm and needs a person's verification out of band; agents cannot change it.
216. **Cash forecast agent.** Proposes a 13-week cash view from the books and open bills, labelled as a forecast, test data only.
217. **Close checklist agent.** Tracks month-end close tasks and proposes the next one; journal entries stay proposals for the books owner.
218. **Reconciliation agent.** Matches bank transactions to bills and proposes matches; unmatched items go to a person.
219. **VAT summary checker.** Re-computes the VAT summary from the books and flags differences (the MCP tool vat_summary exists).
220. **Spend review agent.** Exists (src/agents/spendReview.ts), give it a card, a schedule and a run row.
221. **Treasury proposal agent.** Exists (src/agents/treasury.ts), keep its mandate cap in code and on Alta, and show its proposals on the board.
222. **Sourcing agent.** Exists (src/agents/sourcing.ts), same treatment: card, schedule, budget, proposals only.
223. **Support agent.** Exists (src/agents/supportAgent.ts): drafts replies to supplier questions about payment status from the books; never promises a date that code did not compute.
224. **Disputes drafter.** Exists in parts (src/agents/disputes.ts): drafts dispute evidence packs from records; a person submits.
225. **Receivables reminder drafter.** Drafts polite reminders for overdue receivables; a person sends.
226. **Policy drift agent.** Compares the CFO policy in effect with the one last signed and flags any difference.
227. **Approval latency watcher.** Shows how long proposals wait for the CFO, from records, and suggests batching windows; it cannot approve or change limits.
228. **Sanctions screening proposal.** Screens payees against public sanctions lists and proposes a hold on a match; the hold is code's, the release is a person's.
229. **FX quote checker.** Compares the FX quote in a proposal with the quote the rail returned; a mismatch refuses by code.
230. **Fee ceiling checker.** Checks a proposal's fee against the ceiling in the terms; above refuses.
231. **Card spend monitor.** Watches card charges against the card's limits at the issuer and flags anomalies (src/policy/anomaly.ts exists).
232. **Uptime agent.** Exists (purser-uptime), add a card and a run row; it proposes incident notes when a host is down.
233. **Backup drill agent.** Runs the backup restore drill (src/ops/backupDrill.ts exists) on schedule and reports the result.
234. **Key age watcher.** Exists (appliance/workstation/src/keyAge.ts), report key ages to the console and propose rotation for a person.
235. **Certificate expiry watcher.** Lists TLS certificates of Purser's hosts and their expiry; proposes renewal well before.
236. **Cloudflare config watcher.** Diffs Workers, routes and D1 bindings against the repo's config and reports drift (read-only token).
237. **VPS watcher.** Exists (Purser VPS), add an agent that reads health and proposes snapshots; power actions stay behind PIN and key.
238. **Cost watcher.** Tracks model and cloud spend per agent and per day from provider usage pages and run rows; flags a day over budget.
239. **Incident scribe.** During an incident, keeps a timeline from the audit log and alarms and drafts the post-incident note.
240. **Runbook follower.** Walks the runbook (docs/runbook.md) step by step with the person, checking off steps; it runs only read-only checks itself.
241. **Pilot checker.** Exists (Pilot app, acceptance A1 to A7), run it as an agent nightly and report changes.
242. **ERP sync checker.** Compares the books in Purser with the connected ERP (Moneybird exists) and lists differences.
243. **E-invoicing validator.** Validates incoming UBL, Peppol and KSeF documents against their schemas (src/ap/xsd.ts exists) and reports failures.
244. **Purchase order matcher.** Proposes three-way matches between PO, receipt and invoice (src/ap/purchaseOrders.ts exists).
245. **Vendor risk notes.** Builds a short risk note per new vendor from public registries; a person reads it before the first payment.
246. **Board pack drafter.** Drafts a monthly board pack from the books and the ledger, test data marked.
247. **Ops weekly review.** One page each week: proposals by agent, accepted, refused, money-path alarms, all from rows.
248. **Approval queue explainer.** For each item waiting for the CFO, writes a plain explanation with links to the invoice, the checks and the terms hash (explain_payment exists).
249. **Separation of duties check.** Verifies that no single person both created a vendor and approved its first payment above the limit.
250. **Ops eval set.** Cases from past refusals and red-team attacks, replayed on every change to an operations agent.
251. **Never pay from Ops.** A test proves no Operations agent can reach a payout or transfer function by any import path.

### Security squad (find, explain, propose)

252. **Defense research agent.** Exists (Firecracker sandbox, in-scope targets only), add scheduled scans of the owner's own hosts and a card.
253. **Red team agent.** Exists (weekly Claude Opus attacks, redteam-weekly.yml), show each attack and code's verdict in the console.
254. **Prompt-injection generator.** Writes new injection payloads into invoice PDFs, emails and webhook bodies for the corpus; the corpus replays with no model.
255. **Tool-abuse generator.** Writes sequences of legitimate-looking tool calls that try to reach a forbidden sink, for the taint tests.
256. **MCP server auditor.** Reads a candidate MCP server's tool descriptions for hidden instructions and over-broad permissions before it is allowed.
257. **Dependency typo-squat watcher.** Flags new dependencies whose names are close to popular packages.
258. **Secrets sweeper.** Runs gitleaks-style scans on new commits and the knowledge vault and proposes removal and rotation.
259. **Config drift sentinel.** Compares the Workstation's live config with the signed image's and reports differences.
260. **Log anomaly agent.** Reads the journal and the guard's signals and proposes incidents; the guard only tightens.
261. **Phishing triage.** Classifies suspicious mails in the quarantine and proposes block rules; never clicks a link outside the sandbox.
262. **Attack surface mapper.** Lists open ports, public hosts and exposed endpoints from scans and DNS, compared week over week.
263. **TLS posture checker.** Exists (pq-tls sensor), extend: per host, the key exchange group negotiated, and whether it is hybrid post-quantum.
264. **Threat model updater.** When a new component lands, drafts its STRIDE entries for the threat model doc.
265. **Security review on pull requests.** Exists (claude-security-review.yml), add a console view of its findings over time.
266. **Weekly audit findings view.** Exists (claude-security-audit.yml to code scanning), add a console list with status and owner.
267. **CVE impact explainer.** For each new advisory on a dependency, explains whether Purser's code reaches the vulnerable function.
268. **Firmware watcher.** Watches the Purser Key's firmware source and the Solo 2 upstream for security fixes.
269. **Supply chain verifier.** Verifies sigstore signatures and provenance of release artifacts and the image, and reports failures. (https://docs.sigstore.dev)
270. **Honeytoken watcher.** Exists (honeyfile-read in the guard), add a console page with each canary and its reads.
271. **Agent behaviour monitor.** Watches each agent's tool-call pattern and alarms on a sharp change (new tool, new host, new volume).
272. **Model output scanner.** Scans model outputs for URLs, account numbers and amounts that did not come from code, and flags them.
273. **Jailbreak regression suite.** A fixed set of jailbreak attempts run against every agent's prompt after each change.
274. **Data exfiltration test.** Tries to get each agent to leak a canary string through its outputs or tools; any leak fails CI.
275. **Access review agent.** Lists who and what has access (GitHub, Cloudflare, Airwallex sandbox, model keys) and proposes removals.
276. **Key rotation proposer.** Proposes rotation of keys past their crypto-period; the owner runs the rotation command.
277. **Incident drills.** Runs table-top drills from scenarios (stolen laptop, leaked model key, poisoned MCP server) and records gaps.
278. **Bug bounty triage.** If a bounty opens, triages reports into a private tracker with reproduction steps; never pays a bounty itself.
279. **Security squad dashboard.** Open findings by severity, age, owner, and the trend, from the trackers.
280. **Coordinated disclosure drafter.** Drafts advisories for SECURITY.md's process; a person publishes.
281. **Security eval set.** A held-out set of known vulnerabilities the squad should find, run monthly to measure it.

### Memory, skills and learning

282. **Memory with owners.** Exists (Brain: who may write what), keep: each memory entry has a writer, a reader list and a source; agents write only to their own scope.
283. **Memory is data.** Memory read back into a prompt is untrusted data, quarantined like any outside text, so a poisoned memory cannot steer a tool.
284. **Memory review queue.** New memories an agent wants to keep wait for the owner's yes, unless they are plain facts from code (run outcomes).
285. **Forget button.** Any memory can be deleted by the owner, and the delete is logged.
286. **Memory provenance.** Each memory links to the run and the source it came from.
287. **Memory expiry.** Memories carry a time to live; expired ones are archived, not used.
288. **Skills as files.** Reusable procedures live as signed skill files (a name, steps, tools, tests) the agents load; a skill without tests cannot load. (https://agentskills.io)
289. **Skill registry.** A list of skills with version, owner, the agents that use them and their eval results.
290. **Skill tests.** Each skill ships an eval; a changed skill must pass before it is used.
291. **Lessons from refusals.** When code refuses an agent's proposal, the refusal reason becomes a note the agent sees next time (as data), so it stops repeating the mistake.
292. **Lessons from people.** When the owner edits a draft, the diff is kept as a style example for that agent, with the owner's consent.
293. **No self-modifying prompts.** Agents cannot change their own prompts or tools; improvements are proposed as pull requests to the registry.
294. **Prompt library.** Prompts live in the repo, versioned and hashed, with a test per prompt.
295. **Few-shot sets from records.** Example sets for each agent are built from accepted proposals in the ledger, with personal data removed.
296. **Eval-gated changes.** A change to a prompt, model or skill ships only if its eval set does not get worse; the result is attached to the pull request.
297. **Shared glossary in prompts.** Agents get the same glossary of Purser's terms, so "limit", "terms" and "approval" mean the same everywhere.
298. **Knowledge vault as ground truth.** Exists (Knowledge, the Markdown vault), agents cite notes by path and line.
299. **Vector search, local.** Exists (Brain's Space), keep embeddings on device; no vault text sent to a hosted embedding service without the owner's yes.
300. **Retrieval with access control.** Retrieval only returns notes the asking agent's role may read.
301. **Memory export.** Export all memories as signed JSON for backup or to move to another tool, such as Turnstone's Brain if the owner chooses.
302. **Memory import, checked.** Imported memories (from Claude, Grok, Turnstone) enter as untrusted data, reviewed before use.
303. **Learning log.** A page of what each agent learned this week (new memories, new skills, new examples), each with its source.
304. **Drift alarms.** If an agent's acceptance rate drops after a model or prompt change, the console alarms and offers a rollback pull request.
305. **Rollback by hash.** Any agent can be rolled back to an earlier definition hash by a reviewed change.
306. **Owner preferences file.** A signed file of the owner's preferences (tone, hours, languages, no-go topics) that every agent reads.
307. **Cross-agent learning, curated.** A lesson one agent learned is offered to others only after the owner accepts it.
308. **Memory size budget.** Each agent has a cap on memory entries and prompt context taken by memory.
309. **Contradicting memory check.** New memories that contradict old ones are flagged for the owner.
310. **Memory audit in Sentinel.** A sensor counts memories without provenance (must be zero) and memories written outside scope (must be zero).
311. **Memory in the console.** Browse, search and diff any agent's memory over time.

## P2: Sentinel, the Purser Key and post-quantum everywhere

### Sentinel: more sensors, one honest score

312. **Sentinel in the OS as its own app.** Exists as a hub node and in Purser Cloud's status; give it a full app: 15 layers, 21 sensors, each finding with its proposal and the human step that approves it (src/sentinel/types.ts).
313. **Layer heat map.** One grid: layers down, days across, each cell coloured by the layer's score from the nightly report; click a cell to see the findings of that night.
314. **Score formula on screen.** The score's formula and weights shown beside the number, read from the code, so nobody has to trust a dial.
315. **Sensor freshness.** Each sensor shows when it last read its record; a sensor older than its window turns grey and lowers confidence, not the score.
316. **Unknown is not green.** A sensor with no data shows "unknown" and counts as a finding, never as a pass.
317. **Finding lifecycle.** Each finding moves open, acknowledged, proposal accepted, fixed, verified by the next run; the console shows the age of each.
318. **Proposals with owners.** Every Sentinel proposal names who approves it (a reviewed pull request, the owner's command, the CFO's passkey) as the Proposal type already requires.
319. **Agents sensor.** A new sensor reads the agent registry and run ledger: agents without an owner, without budgets, without a hostile twin, or with tools outside their role.
320. **MCP sensor.** Reads the MCP firewall's classification table: unclassified tools, servers without pinned versions, servers whose tool descriptions changed since review.
321. **Outreach sensor.** Reads the outreach ledger: sends without approval, sends to suppressed addresses, messages without an opt-out; each must be zero.
322. **Key sensor.** Reads the Purser Key's attestation and counters: firmware hash matches the signed release, counter only goes up, no unknown credential.
323. **Model sensor.** Exists in the list (models), extend: every model id in use is current, pinned and covered by an eval run in the last week.
324. **Egress sensor.** Reads the egress proxy's log: agents that tried hosts outside their allow list this week.
325. **Memory sensor.** Memories without provenance or written outside scope (see P1).
326. **Workflow sensor.** Reads `.github/workflows/` for pinned actions, least permissions, Harden-Runner first, and the permission mode rule (test/claude-permission-mode.test.ts exists).
327. **Branch protection sensor.** Reads the repo's ruleset through the API and checks main still requires a pull request and a person's review.
328. **Tenant sensor.** Exists (tenancy), extend with a nightly query that every Cloud table with company data has tenant_id and every query path passes it.
329. **Webhook sensor.** Checks that every webhook handler verifies HMAC first and reads the bank's object, by a static check over cloud/src (invariant 5).
330. **Pay-once sensor.** Exists (pay-once), add the count of ambiguous answers adopted and their match to exactly one payout.
331. **Secrets sensor.** Reads the latest secret scans of code, docs, logs and traces; any hit is critical.
332. **Image sensor.** Reads `bootc status` on the Workstation: booted image signed, digest matches the release, no local layering.
333. **Vault sensor.** Checks the vault microVM is up, its relay answers, and its image hash matches.
334. **Backup sensor.** Reads the last restore drill result and age.
335. **Clock sensor.** Checks time sync, since signature windows depend on it.
336. **DNS sensor.** Checks DNSSEC and CAA records of Purser's domains.
337. **Email auth sensor.** Checks SPF, DKIM and DMARC of the sending domain, for outreach.
338. **Phone approval sensor.** Checks the push path for approvals (docs/phone-approval.md) is healthy, without sending anything.
339. **Sentinel trend page.** Score and findings over 90 days with the changes that moved them (a merged pull request, a new advisory).
340. **Sentinel diff.** Compare any two nights: what got better, what got worse, which sensor changed.
341. **Signed reports.** Exists (publish.ts), keep: each nightly report signed (Ed25519 and ML-DSA) and verifiable offline from the console.
342. **Public subset.** A public, redacted Sentinel page (score per layer, no details that help an attacker), generated from the signed report.
343. **Sentinel alarms to the guard.** Exists (alarms.ts, alarmPause), keep: a critical finding on the money path pauses payments by code until a person clears it.
344. **Alarm only tightens.** No Sentinel action loosens a control; loosening is a reviewed change (src/policy/loosens.ts exists).
345. **Sentinel briefing in plain words.** Exists (briefing.ts with the advisor), show it on the opening screen; the model gets findings only, after key-shaped text is stripped.
346. **Ask Sentinel.** Ask Purser can answer "why is the post-quantum layer amber" with citations to findings and code paths.
347. **Sensor SDK.** One small interface for a new sensor (read a record, return findings), with a test template, so adding sensors is quick.
348. **Sensor tests with fixtures.** Each sensor has fixture records for pass, fail and unknown, run in CI.
349. **Sentinel on the Purser Key screen.** The Key's idle screen can show a tiny Sentinel state (all green, or a count of critical findings), signed by Cloud and verified by the Key before display.
350. **Sentinel for the Workstation.** The local scan (Scan app, signed ML-DSA-65) feeds Sentinel's purser-os layer as a sensor.
351. **Sentinel export.** Export findings as SARIF for code scanning and as JSON for any SIEM.

### Sentinel for the agent army

352. **Agent scope drift.** Alarm when an agent calls a tool it never called before, even if allowed, and ask the owner to confirm.
353. **Tool-call baseline.** Per agent, a baseline of tool calls per run; a run far outside it is flagged.
354. **Cross-agent chains.** Flag chains where one agent's output feeds another's tool input without a schema in between.
355. **Untrusted-to-sink trace.** For every refused call, show the taint path from the outside text to the sink that refused it.
356. **Injection attempt counter.** Count, per source (invoice, email, web page), how many inputs carried an instruction-like pattern; a trend chart.
357. **Model refusal counter.** Count model refusals and safety stops per agent; a spike means a prompt or a source changed.
358. **Cost anomaly.** Alarm when one agent's cost per run jumps beyond a set factor.
359. **Token leak check.** Scan traces for key-shaped strings and canaries; any hit is critical and pauses the agent.
360. **Outward action review.** Every outward action (send, post, push, dispatch) in the last day listed with who approved it.
361. **Agent identity check.** Every agent call to Cloud carries its workload identity; calls without one are refused and counted.
362. **Model provenance.** Each run records the provider and model that answered (from the response, not the request), and Sentinel flags mismatches with the registry.
363. **Third-party agent watch.** Calls from Turnstone, Grok or any outside agent through MCP are counted separately, with their scopes.
364. **MCP description change alarm.** If an MCP server's tool description changes, the tool is held until reviewed (rug-pull defence).
365. **Shadow agents.** Detect processes on the Workstation that call model APIs but are not in the registry, through the egress log.
366. **Prompt change alarm.** Any change to a production prompt without a matching eval result is a finding.
367. **Hostile twin coverage.** Percentage of agents with a hostile twin in CI, shown with the list of those without.
368. **Red-team freshness.** Days since each agent was last attacked by the red-team loop.
369. **Agent kill switch test.** A weekly drill that presses the kill switch on a test agent and checks it stops within the set time.
370. **Budget breaches.** Runs stopped by budget, per agent per week.
371. **Approval bypass attempts.** Any attempt by any agent to call an approval or signing path, counted and treated as critical.
372. **Agent change log signed.** Registry changes are signed by the owner's key; unsigned changes are a finding.
373. **Data scope breaches.** Reads outside an agent's declared folders or tenant, counted and critical.
374. **Agent posture score.** A layer score for "ai-defences" built from the agent sensors above, with its formula shown.
375. **Weekly agent risk review.** A generated page of the riskiest agents this week by the sensors, for the owner.
376. **Sentinel advice, never action.** The advisor proposes; no Sentinel code path changes an agent's tools or budgets itself, except pausing.

### The Purser Key: firmware and ceremony

377. **From Solo 2 Hacker to daily key.** Exists (first run on hardware, 19 December 2026: ES256 and ML-DSA-65 credentials, refusals 0xF1, 0xF3, 0xF4, 0xF6 shown), next: repeat the missed 1.5 s touch check and run the PIN block test on a spare key.
378. **Bind the two credentials.** Finish `finishPqLeg` so the ES256 and ML-DSA-65 approval credentials are bound to one person and one key, and show it on hardware.
379. **A Purser Cloud approval with the Key.** Run one full sandbox approval end to end with the Key: terms, challenge SHA-256("purser/approve/v1" || terms_sha256), both legs, the execution guard's re-check.
380. **Measure signing time alone.** The run measured 5.45 s including the person; measure the signing time alone for each leg and commit the record.
381. **Screen for what you sign.** The Solo 2 has no screen; the README's "what this loses" stays visible in the OS until the screened device exists.
382. **A screened dev kit.** Build the dev kit from hardware/purser-key/docs/04-dev-kit.md (a board with a display) so the Key shows the terms it signs.
383. **Canonical terms only.** The firmware signs only canonical terms it can parse and display; anything else refuses (0xF6 blind signing already refused).
384. **Text safety, wider.** Exists (text-direction control refused 0xF3), add homoglyph checks for payee names and IBAN checksum checks before display.
385. **Amount in words on the device.** Show the amount in words beside the digits (src/ap/amountWords.ts exists on the server side) so a misplaced decimal is seen.
386. **Origin binding.** Exists (another origin refused 0xF4), keep a test per allowed origin.
387. **Counters per credential.** Exists (1 then 2), add a check in Cloud that refuses a counter that did not go up.
388. **Touch timing rule.** Refuse a touch that comes too fast after display (the 1.5 s check), so a person must read before signing.
389. **PIN with retries limit.** Keep CTAP's PIN retry limit; document the recovery path for a blocked key (a second enrolled key, not a reset by Purser).
390. **Two keys per CFO.** Enrol a primary and a backup Key per approver, both registered; losing one never blocks payments for long.
391. **Firmware signed with LMS or ML-DSA.** Firmware updates verified by a hash-based signature (LMS/HSS, exists in docs) before the bootloader accepts them.
392. **Reproducible firmware builds.** Build the firmware twice in different environments and compare the hash; commit both logs.
393. **Firmware transparency log.** Each released firmware hash is appended to Purser's transparency log, and the Key's attestation names it.
394. **Attestation certificate.** The Key ships an attestation key whose certificate chains to a Purser CA kept offline, so Cloud knows it is a real Purser Key.
395. **Secure boot back on.** The run turned secure boot off to flash; plan the path to re-enable it with Purser's own key on the daily key.
396. **Side-channel review.** Get an outside review of the ML-DSA implementation on the LPC55S69 for timing and power leaks before relying on it.
397. **ML-DSA-87 option.** Exists in firmware core (ML-DSA-65/87); measure whether ML-DSA-87 fits the message size (max message 7,609) and time.
398. **SLH-DSA as an experiment.** Try SLH-DSA on the key for a hash-only leg and record its size and time; experiment only.
399. **Approval receipt.** The Key returns a short receipt (counter, terms hash, time window) that Cloud stores beside the signature.
400. **Duress PIN, carefully.** Study a duress PIN that signs a refusal marker Cloud treats as "do not pay and alarm"; only with a threat model and legal review.
401. **Key test suite in CI.** The emulator (purser-key-emulator) runs the hardware test's 12 checks on every firmware change.
402. **Hardware-in-the-loop runner.** A small runner with a Key attached runs the test suite nightly and commits the record (no money, sample terms).
403. **NFC for phones.** Study an NFC transport so the Key approves on a phone; same challenge, same refusals.
404. **Bluetooth stays off.** No Bluetooth on the Key by default; the threat model says why.
405. **FIDO certification path.** Map the steps to FIDO Authenticator Certification for the Purser firmware, from the FIDO Alliance's programme. (https://fidoalliance.org/certification/authenticator-certification-levels/)
406. **CTAP extensions documented.** Document the `purser` and `purser-approval` extensions and the vendor command 0x50 as a spec with test vectors.
407. **WebAuthn path where browsers allow.** Use plain WebAuthn with COSE alg -49 (ML-DSA-65) where the browser passes it through; keep the vendor command path for the rest.
408. **Hybrid verification in Cloud.** Cloud verifies both legs; a payment above the limit needs both to verify, and a test refuses each leg alone.
409. **Key lifecycle page.** Enrol, rename, suspend, revoke a Key, each with PIN and key and an audit entry.
410. **Lost key drill.** A drill where the primary Key is "lost": revoke it, approve with the backup, enrol a new one; time each step.
411. **Open hardware notes.** Publish the firmware source and the board notes so others can review them (the firmware is already in the repo).

### The Key in the OS and in Purser Cloud

412. **Key app in the Workstation.** A Key page: connected key, AAGUID, firmware hash, algorithms (-49, -7), counters, credentials, last approvals; read via CTAP getInfo.
413. **Key as the operator's second factor.** Exists in design (PIN and key for outward actions), use the Purser Key as that key for gated actions in the OS.
414. **Trusted prompt shows the Key's state.** Exists (the trusted prompt), add "touch your Purser Key" with the terms hash first and last 8 characters to compare with the device.
415. **Unlock with the Key.** Exists (purser-unlock-enrol), enrol the Purser Key for login and screen unlock.
416. **Sign commits with the Key.** Use the Key's FIDO credential for SSH signing of git commits (sk-ssh-ed25519 or ecdsa-sk), so the owner's commits are hardware-signed.
417. **SSH with the Key.** Use FIDO-backed SSH keys for admin SSH, with the server also requiring the hybrid post-quantum key exchange.
418. **Release signing ceremony.** Publishing a release needs PIN and the Key; the Release centre shows the ceremony step by step.
419. **Socials publish with the Key.** Exists (social.publish behind PIN and key), use the Purser Key there.
420. **Vault approvals on the Key.** The vault microVM forwards an approval's exact terms to the Key, and only the Key's signature leaves.
421. **USBGuard rule for the Key.** Exists (USBGuard), add a rule that allows only the Purser Key's VID and PID on the approval port, enrolled with PIN and key.
422. **Key presence for agents' outward tools.** Outward tools of any agent (send, publish, dispatch) need a fresh Key touch by the owner; agents can ask, never touch.
423. **Batch view, single signatures.** When many proposals wait, the Key still signs each terms hash on its own; no "approve all".
424. **Key health in Sentinel.** Firmware hash, counter state and enrolment shown as the Key sensor (above).
425. **Key events in the audit.** Each Key ceremony writes an audit entry with the credential id, counter and terms hash, hybrid-signed.
426. **Phone fallback.** Exists (phone approval with Face ID), keep it as the second path; both paths sign the same challenge.
427. **Approver directory.** Cloud lists approvers and their enrolled Keys and passkeys per company, tenant-scoped.
428. **Key-required policy option.** The CFO policy can require a Purser Key (not only a platform passkey) above a second, higher limit.
429. **Key ceremony recording.** The console can show the ceremony's steps and timings for each approval (no video, just events).
430. **Key onboarding wizard.** A guided page: plug in, set PIN, make both credentials, run a test approval on sample terms.
431. **Key status widget.** A small widget on the opening screen: Key connected, firmware verified, last approval.

### Post-quantum in transport

432. **Hybrid TLS on every host.** Every Purser host offers X25519MLKEM768 in TLS 1.3; the pq-tls sensor checks it nightly. (https://datatracker.ietf.org/doc/draft-ietf-tls-ecdhe-mlkem/)
433. **Outbound hybrid TLS for agents.** Agents' model API calls go through a client that offers the hybrid group; the console shows which providers accepted it, measured, not assumed.
434. **Model provider PQ table.** A measured table: Anthropic API, xAI API, Turnstone endpoints, MCP servers, and whether each negotiated a hybrid group on the last call.
435. **SSH hybrid only.** Admin SSH requires mlkem768x25519-sha256 (OpenSSH's default since 10.0) or sntrup761x25519; others refused. Exists (ops/go-live/sshPq.ts), extend to every host. (https://www.openssh.com/pq.html)
436. **WireGuard with ML-KEM PSK.** Exists (purser-vpn-pqpsk), extend to the VPS and the vault links.
437. **Rosenpass as an option.** Study Rosenpass for a WireGuard post-quantum key exchange that rotates the PSK. (https://rosenpass.eu)
438. **Vault link post-quantum.** The host to vault vsock channel uses an X-Wing sealed envelope for anything sensitive, beyond the VM boundary.
439. **MCP over hybrid TLS.** Purser's MCP servers only accept TLS connections with the hybrid group where the client supports it, and log when a client falls back.
440. **A2A over hybrid TLS.** Same for any A2A endpoint Purser exposes.
441. **Agent-to-agent messages sealed.** Messages between Purser's own agents across machines are signed (Ed25519 and ML-DSA-65) and sealed (X-Wing), as src/e2e/signcrypt.ts already does for devices.
442. **Webhook senders.** Ask partners whether their webhook delivery supports hybrid TLS; record the answer, do not assume.
443. **Browser check.** The console shows whether the owner's browser negotiated hybrid TLS with Purser Cloud.
444. **DNS over HTTPS with hybrid TLS.** Use a resolver that negotiates the hybrid group, where available.
445. **mTLS between Workstation and Cloud.** Client certificates for the Workstation's calls to Cloud, with the hybrid key exchange.
446. **Certificate chain plan.** Track post-quantum and composite certificates in the WebPKI; until browsers accept them, the key exchange is post-quantum and the chain is classical, and the console says so.
447. **CNSA 2.0 view.** A page that maps Purser's choices to CNSA 2.0's algorithms (ML-KEM-1024, ML-DSA-87) and dates, as a reference, not a claim of compliance. (https://media.defense.gov/2022/Sep/07/2003071834/-1/-1/0/CSA_CNSA_2.0_ALGORITHMS_.PDF)
448. **Harvest-now risk list.** Exists (docs: harvest now, decrypt later), keep a list of data flows still classical-only, each with an owner and date.
449. **Web Push.** Exists as a known gap (classical); keep it on the risk list and send only ids, never terms, by push.
450. **Email transport.** Note that SMTP between servers is classical; outreach emails carry no secrets and no terms.
451. **Local AI is loopback only.** Exists (127.0.0.1, IPAddressDeny=any), so no transport to protect; keep a test.
452. **Turnstone link risk.** If Turnstone's hosted MCP server is used, record the TLS group it negotiates and treat the link as classical unless measured otherwise.
453. **Grok remote MCP risk.** Grok's remote MCP makes xAI's servers call the MCP server; record that this exposes the server to the internet and keep it read-only.
454. **Hybrid TLS tests.** CI tests that the server config offers the hybrid group and refuses old TLS versions.
455. **Transport inventory.** One generated table of every network link (from, to, protocol, key exchange, measured date).
456. **Transport page in the console.** The inventory as a live view with green for hybrid, amber for classical with a reason, red for unknown.

### Post-quantum on records, signatures and releases

457. **Hybrid audit signatures.** Exists (hash-chained, hybrid-signed audit), extend to the run ledger, the outreach ledger and the agent registry.
458. **ML-DSA-87 for long-lived records.** Exists (ML-DSA-87 where it is the default), use it for records kept for years (approvals, audit anchors).
459. **SLH-DSA for releases.** Exists (release signature with SLH-DSA), add it to the Workstation image and the Key firmware releases.
460. **LMS/HSS for firmware and images.** Exists in docs, implement for the Key's bootloader and the image's boot chain where the tools allow.
461. **Sigstore plus a PQ leg.** Keep Sigstore signatures for releases and add an ML-DSA or SLH-DSA signature beside them until Sigstore supports post-quantum algorithms. (https://docs.sigstore.dev)
462. **Signed agent definitions.** Each agent definition hash is signed by the owner with a hybrid signature; the loop refuses an unsigned definition.
463. **Signed prompts.** Production prompts are signed like definitions, so a prompt changed on disk is refused.
464. **Signed skill files.** Skills (P1) carry a hybrid signature; unsigned skills cannot load.
465. **Signed research notes.** Exists (noteSig), sign each accepted research note with the owner's key.
466. **Signed Sentinel reports.** Exists, keep.
467. **Signed proposals.** Each agent proposal is signed by the agent's workload key (classical and ML-DSA), so the console can prove which agent made it.
468. **Sealed memories.** Brain memories at rest sealed with the post-quantum envelope (exists for Passwords and Files), extend to agent memory.
469. **Sealed traces.** Trace data at rest sealed with the same envelope; keys per day so old traces can be shredded.
470. **Sealed run checkpoints.** Durable run state (P1) sealed at rest.
471. **Anchor seal family diversity.** Exists (the anchor seal), keep at least two signature families on audit anchors.
472. **Transparency log.** Exists (transparency), log agent registry changes and firmware releases there too.
473. **Verify offline.** Every signed artifact verifiable by one command with no network (exists for proofs), extend to the new artifacts.
474. **Test vectors.** Official NIST vectors for ML-KEM, ML-DSA and SLH-DSA run in CI, with a second implementation (exists: assurance with official vectors), extend to firmware.
475. **FIPS 203, 204, 205 references.** Each use names the standard it follows and the parameter set. (https://csrc.nist.gov/pubs/fips/203/final) (https://csrc.nist.gov/pubs/fips/204/final) (https://csrc.nist.gov/pubs/fips/205/final)
476. **FN-DSA waits for FIPS 206.** FN-DSA (Falcon) stays an experiment until FIPS 206 is final; the console says "draft" next to it.
477. **HQC waits for its standard.** NIST selected HQC in March 2025 as a backup KEM; keep it an experimental extra leg until the standard is final. (https://www.nist.gov/news-events/news/2025/03/nist-selects-hqc-fifth-algorithm-post-quantum-encryption)
478. **Classical deprecation dates.** Track NIST IR 8547's dates for retiring classical algorithms and show days left per asset. (https://csrc.nist.gov/pubs/ir/8547/ipd)
479. **Signature size budget.** Show the size of each hybrid signature per record type, so storage growth is planned.
480. **Key separation.** One key per purpose (audit, proposals, releases, firmware), never reused; the CBOM lists each.
481. **PQ readiness report.** Exists (readiness report), add the agent army's assets to it.

### Post-quantum identity and messages for agents

482. **Hybrid workload keys per agent.** Each agent gets an Ed25519 and an ML-DSA-65 key pair, sealed, used to sign its proposals and messages.
483. **Short-lived agent credentials.** Agent keys certify short-lived credentials (hours), so a leaked credential expires fast.
484. **Agent key in the vault.** Agent private keys live in the vault or a sealed store, never on disk in the clear and never in a prompt.
485. **Agent passports, post-quantum.** Exists (src/agentpass passport), add an ML-DSA signature to the passport.
486. **A2A agent cards signed.** If Purser publishes A2A agent cards, sign them with a hybrid signature and publish the public keys.
487. **MCP tokens bound to keys.** Bind MCP access tokens to the client's key (sender-constrained tokens) so a stolen token is useless alone.
488. **Message replay defence.** Every agent message carries a counter and a time window; replays refused (as deviceSync does).
489. **Revocation list.** A signed list of revoked agent keys, checked on every message.
490. **Key rotation for agents.** Agent keys rotate on a schedule by an automated job that only issues new keys; old keys are revoked.
491. **No agent holds a money key.** A test proves no agent key can sign an approval; approvals are only the CFO's passkey or Key.
492. **Secure messages app for people.** Exists as a library (src/e2e/messages.ts), build the app so the owner and approvers can talk end to end, post-quantum.
493. **Contact pinning for agents.** An agent's public key is pinned on first use and changes need the owner's yes.
494. **Safety numbers for agents.** Show a short safety number per agent key so the owner can compare across machines.
495. **Identity page per agent.** In the console, each agent's keys, credentials, rotations and revocations.
496. **Sealed hand-offs across hosts.** Hand-offs between the Workstation and a VPS worker are signed and sealed end to end.

### Crypto agility and the Crypto Steward

497. **Crypto Steward weekly.** Exists (npm run crypto-steward), run it weekly as an agent and show its findings in Sentinel.
498. **Steward covers the Key.** Add the Purser Key's algorithms and firmware signing to the CBOM the Steward reads.
499. **Steward covers agents.** Add agent workload keys and their ages to the CBOM.
500. **Suite switch.** Exists (src/config/cryptoAgility.ts), add a console page that shows each suite and which legs are on.
501. **Algorithm kill switch drill.** A drill that turns off one leg (say ML-DSA) and checks the remaining suite still verifies and the alarms fire.
502. **New algorithm review gate.** Exists (an independent review before an experimental primitive is enabled), show the gate's state in the console.
503. **Library version watch.** The Steward reads the PQ libraries' versions and advisories and proposes upgrades.
504. **Parameter set policy.** One file says which parameter sets are allowed where (ML-KEM-768 vs 1024, ML-DSA-65 vs 87); a test refuses others.
505. **Migration board.** A board of classical assets, their PQ target, owner and date, from the Steward's findings.
506. **Readiness score.** The share of assets on their PQ target, with the list behind the number.
507. **Publications watched.** Exists (X-PLAN-031), add the HQC standard and FIPS 206 to the watch list.
508. **Randomness checks.** Exists (randomness section), add health tests for the Key's random number generator.
509. **Crypto inventory export.** Export the CBOM as CycloneDX for outside review. (https://cyclonedx.org/capabilities/cbom/)
510. **Steward briefing with Claude.** Exists (--brief), show the briefing next to the findings; the briefing cannot change a finding.
511. **Annual crypto review.** A yearly review by an outside cryptographer of the choices, recorded in docs.

## P3: integrations (Claude, Grok, Turnstone AI, MCP, A2A, tools)

### Claude (the main model)

512. **Claude Agent SDK for the army's loop.** Build the squads on the Claude Agent SDK (subagents, hooks, permission modes) where it fits, keeping Purser's own loop for the payables agents. (https://platform.claude.com/docs/en/agent-sdk/overview)
513. **Hooks as guards.** Use the SDK's pre-tool hooks to run Purser's code checks (taint, schema, budget, egress) before every tool call, and post-tool hooks to write the run ledger.
514. **Permission mode default, explicit tools.** Exists for workflows (default mode with an explicit tool list); use the same for every SDK agent, never an auto mode on the money path.
515. **Subagents per squad worker.** Map each squad worker to an SDK subagent with its own tools and prompt, so a worker cannot see another's tools.
516. **Claude Managed Agents for long runs.** Try Managed Agents (beta) for long research and build runs, with the toolset trimmed to what the role needs and permission policies set to confirm. (https://platform.claude.com/docs/en/managed-agents/overview)
517. **Self-hosted Managed Agents.** Study the self-hosted mode (server, database and workers in your own network) so agent state stays on Purser's VPS. (https://platform.claude.com/docs/en/managed-agents/self-hosted)
518. **Managed Agents tool policies.** Set each tool's permission policy so outward tools always need confirmation, and web fetch is off unless the role needs it. (https://platform.claude.com/docs/en/managed-agents/tools)
519. **Claude Code for the Build squad.** Exists (Stack's terminal with purser-claude and the sealed key), run headless Claude Code jobs for Build agents on their own branches. (https://code.claude.com/docs)
520. **Claude Code hooks in the repo.** Project hooks that run `tsc`, lint and the touched tests before Claude Code may finish a task.
521. **Claude Code subagents in the repo.** Exists (the money-path-reviewer agent), add reviewers for tenants, webhooks and secrets.
522. **Claude Code skills in the repo.** Exists (verify-money-path, new-rail, purser-security-review), add skills for adding an agent, a sensor and an MCP tool.
523. **Claude in GitHub.** Exists (@claude, security review, weekly audit), add a console view of their runs and outcomes.
524. **Computer use in a VM only.** If an agent needs a GUI, use Claude's computer use tool only inside a disposable VM with no keys, no money tools and an allow-listed network. (https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
525. **No computer use on the Workstation desktop.** The owner's real desktop is never driven by a model; a test refuses computer-use tools outside the VM profile.
526. **Prompt caching for agents.** Cache the long, stable parts of prompts (registry, glossary, rules) to cut cost and latency. (https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
527. **Batch API for evals.** Run eval sets through the Message Batches API at night. (https://platform.claude.com/docs/en/build-with-claude/batch-processing)
528. **Structured outputs where offered.** Ask for JSON that matches the zod schema, and still parse with zod; the schema is the contract, not the model's promise.
529. **Citations for research.** Use Claude's citations feature so research answers point to the passages they used. (https://platform.claude.com/docs/en/build-with-claude/citations)
530. **Extended thinking for leads only.** Turn on extended thinking for squad leads and evaluators, where planning matters; workers stay fast.
531. **Model routing table.** One table: which Claude model per role, with the eval result that justified it; pinned ids only.
532. **Claude MCP connector.** Use the Messages API's MCP connector for remote MCP servers Purser trusts, with tool allow lists per call.
533. **Claude Desktop and claude.ai connector.** Exists (docs/connect-claude.md), keep Purser's MCP server read-only for any Claude client.
534. **Claude for the Crypto Steward and Sentinel briefings.** Exists, keep the findings-only input and zod-parsed output.
535. **Usage and cost from the API.** Read usage from the Anthropic Admin or usage API where available and join it to run rows.
536. **Rate limit handling.** Back off on rate limit errors with jitter, and show waits in the run row.
537. **Model deprecation alarms.** When Anthropic announces a deprecation for a pinned model, open a migration item with the eval plan.
538. **Zero data retention where offered.** Check the account's data retention settings and record them in the console.
539. **Claude key sealed per process.** Exists (purser-claude), add the same wrapper for SDK agents and Managed Agents clients.
540. **No key in Managed Agents' environment.** Managed or self-hosted agents never get Purser's model keys or partner keys in their sandbox environment.
541. **Files API with care.** Upload only data that may leave the machine; invoices go only as needed and with the tenant's consent.
542. **Claude on Bedrock or Vertex as fallback.** Note the cloud platform routes as fallbacks for availability, with their own data terms recorded.
543. **Claude for code review, measured.** Track the security review's findings that people accepted, to measure its value from records.
544. **Claude eval harness.** One harness that runs each agent's eval set on a new Claude model before switching.
545. **Claude-written tests, reviewed.** Tests written by Claude are reviewed like any code; no auto-merge.
546. **Agent SDK sessions resumable.** Store session ids in the run ledger so a run can be resumed or inspected.
547. **Tool search for many tools.** Use deferred tool loading or tool search so agents with many possible tools see only the relevant ones.
548. **Memory tool, scoped.** If Claude's memory tool is used, back it with Purser's Brain store and its scopes.
549. **Claude for Dutch drafts.** Drafting in Dutch for outreach and docs, with the same checks.
550. **Skills from Anthropic's format.** Write Purser's skills in the Agent Skills format so Claude Code and the SDK both load them. (https://agentskills.io)
551. **One Claude integration page.** A page in the console: models in use, keys sealed, usage, evals, deprecations, data settings.

### Grok (xAI API)

552. **Grok as a second provider.** Add the xAI API as a second model provider for checks, research and fallback; never on the approval path. (https://docs.grok.com/developers/tools/overview)
553. **OpenAI-compatible client.** Use the xAI API's OpenAI-compatible endpoint (api.x.ai) with Purser's own loop and tools, so tool calls run through Purser's guards.
554. **Function calling through Purser's loop.** Prefer client-side function calling, where Purser's code executes each tool, over server-side tools. (https://docs.grok.com/developers/tools/function-calling)
555. **Remote MCP only for read-only servers.** xAI's remote MCP tools have xAI's servers call the MCP server, and the docs say `require_approval` is not supported, so connect only read-only servers. (https://docs.grok.com/developers/tools/remote-mcp)
556. **Grok key sealed.** A purser-grok wrapper injects the sealed xAI key for one process only, as purser-claude does for Claude.
557. **Grok model ids pinned.** Pin Grok model ids in the registry and extend test/model-ids.test.ts to them.
558. **Grok as cross-check reader.** Run Grok as a second invoice reader on structured fields; disagreement with Claude goes to a person.
559. **Grok for X research.** Use Grok's X search to read public posts for research notes, with links; nothing is posted.
560. **Grok web search, cited.** Use Grok's web search only with sources returned and checked by the citation checker.
561. **Grok code execution off.** Server-side code execution stays off for Purser data; analysis runs in Purser's sandbox.
562. **Grok in the eval harness.** Run each agent's eval set on Grok to know where it is as good, better or worse, from records.
563. **Grok red team.** Use Grok as an extra red-team attacker model beside Claude Opus, so attacks come from two model families.
564. **Grok for the hostile model.** Use Grok to generate new hostile-model scripts for CI; code judges them.
565. **Grok usage and cost.** Join xAI usage to run rows for the cost meter.
566. **Grok data terms recorded.** Record xAI's API data retention and training terms in the console as read on a date.
567. **Grok fallback rules.** Grok may stand in for Claude only for roles whose eval passed on Grok; else the run waits.
568. **Grok output is data.** Grok's answers are parsed with zod and quarantined like any model output.
569. **Grok streaming in the console.** Show Grok runs live in the trace view like Claude runs.
570. **Grok voice later.** Note the speech APIs for later (P5); not for approvals ever.
571. **Grok in Turnstone.** If the owner uses Grok through Turnstone, Purser treats it as a Turnstone call (below).
572. **Grok and Purser's MCP.** Grok's custom connectors (grok.com) can add Purser's read-only MCP server; document how, and that it cannot approve or pay.
573. **Grok provider page.** A console page like Claude's: models, keys, usage, evals, terms.
574. **Grok rate limits.** Handle xAI rate limits with back-off and record waits.
575. **Grok model change watch.** The release watcher flags Grok model and API changes for a re-run of evals.
576. **Grok disagreement log.** A log of every case where Grok and Claude disagreed, for the owner to learn which is right more often, from records.

### Turnstone AI (what exists, and how to connect it safely)

577. **Know which Turnstone.** Two AI products share the name: Turnstone by Crow Inc. (YC W26), a desktop app for a team of agents with memory at myturnstone.ai, and turnstonelabs/turnstone, an open-source, self-hosted agent orchestration platform; they are not affiliated. (https://myturnstone.ai/) (https://github.com/turnstonelabs/turnstone)
578. **Not the IT firm or the aerospace firm.** turnstoneai.com is an IT services firm and Turnstone.AI is named by Crow Inc. as an aerospace company; neither is an AI integration target. (https://turnstoneai.com/services)
579. **Turnstone app: what it does.** Per its site, it runs persistent agents with a local Brain on Mac, Windows and Linux, on the user's ChatGPT, Claude, Gemini or Grok plan or an API key, with Skills, Routines and a browser. (https://docs.myturnstone.ai/)
580. **Turnstone app: its hosted MCP server.** Its docs say Settings, MCP and webhooks, Copy MCP link gives a hosted MCP server that lets another AI create Turnstone agents and send them work. (https://myturnstone.ai/blog/move-your-ai-to-turnstone)
581. **Claude to Turnstone.** The owner can add that MCP link to Claude as a custom connector, so Claude hands work to Turnstone agents; Purser treats anything coming back as untrusted data.
582. **Grok to Turnstone.** Its guide shows adding the link at grok.com/connectors as a custom connector; same rules apply. (https://myturnstone.ai/blog/move-grok-to-turnstone)
583. **Turnstone to Purser, read-only.** Turnstone agents may call Purser's read-only MCP servers (the books MCP, purser-brain-mcp) through the MCP firewall; no tool that drafts, sends or touches money.
584. **Turnstone never gets Purser keys.** Turnstone signs in with the owner's AI plan; it never receives Purser's sealed keys, partner keys or the Key.
585. **Turnstone runs off the Workstation first.** The signed image takes no third-party apps without a reason; run the Turnstone app on another machine or a confined profile until it is reviewed.
586. **Review before install.** Before any install, review the app's permissions, update channel, network hosts and data paths; record the review in Knowledge.
587. **Turnstone's Brain stays apart.** Do not point Turnstone at the sealed home or the knowledge vault; give it only an exported, redacted folder if at all.
588. **Turnstone webhooks as events.** If Turnstone sends webhooks, treat each as an event that only asks: verify its signature if one exists, then read the state from the source, as invariant 5 does for banks.
589. **Turnstone outreach drafts only.** If Turnstone agents draft outreach, the drafts enter Purser's outreach squad checks (suppression, fact sheet, first-contact approval).
590. **Self-hosted turnstonelabs option.** The open-source platform connects to OpenAI-compatible APIs (vLLM, llama.cpp), the Anthropic Messages API and Gemini, with MCP tools; it could run the Build squad's bulk work on Purser's own hardware.
591. **Its judge as a second guard.** turnstonelabs/turnstone has an LLM judge that grades each tool call before it runs; useful as an extra layer, never instead of Purser's code checks. (https://github.com/turnstonelabs/turnstone)
592. **Its MCP registry support.** It can install servers from the MCP Registry and shows source badges per server; Purser's MCP firewall still classifies every tool. (https://github.com/turnstonelabs/turnstone/blob/main/docs/mcp-registry.md)
593. **Its secret references.** It supports secret:// references so keys stay out of its database; use those, never inline keys. (https://github.com/turnstonelabs/turnstone/releases)
594. **Its SSO and RBAC.** It offers OIDC SSO, RBAC, tool policies and audit logs; map its roles to Purser's agent roles if used.
595. **Its TLS and mTLS.** Use its TLS and mTLS settings with the hybrid key exchange where the Python stack supports it; measure and record.
596. **Check its license first.** Read the turnstonelabs/turnstone license and dependency list before running it; record the result.
597. **Its traces into Purser's console.** If it can export traces or audit logs, map them into the console's trace view; if not, show it as a black box with its inputs and outputs only.
598. **Its cluster dashboard as a view.** Link its cluster dashboard from the army map, read-only, so the owner sees its nodes beside Purser's agents.
599. **No invented Turnstone API.** Purser builds only on interfaces Turnstone documents (the app's MCP link and webhooks; the platform's API reference, MCP and channels); anything else waits for docs.
600. **Turnstone eval.** Before relying on it, run the same eval sets through a Turnstone-hosted agent and compare from records.
601. **Turnstone integration page.** One console page: which Turnstone, what is connected, what scopes, last calls, and the review record.

### OpenAI and Gemini (comparison and fallback only)

602. **Comparison evals.** Run eval sets on OpenAI and Gemini models now and then, to know where Purser's choice stands, from records.
603. **No production role by default.** OpenAI and Gemini have no production role unless an eval and a review add one.
604. **Same guards if added.** If added, they go through the same loop, sealed keys, zod and quarantine.
605. **MCP server works for them.** Exists (docs/connect-any-ai.md: the MCP server for ChatGPT and others), keep it read-only.
606. **Agents SDK comparison.** Note how OpenAI's Agents SDK handles guardrails and hand-offs, for ideas, not as a dependency. (https://openai.github.io/openai-agents-python/)
607. **Gemini for long documents, tested.** Test whether a long-context model reads long contracts better, as an experiment.
608. **Data terms recorded.** Record each provider's API data terms as read on a date.
609. **Model ids pinned.** Pin any id used, in the same test.
610. **Price table from official pages.** If cost comparisons are made, quote only the providers' own pricing pages, with the date.
611. **One provider abstraction.** A thin provider interface so adding or removing a provider does not touch agent logic.

### MCP: servers, registry and the firewall

612. **Purser's MCP server stays read-only.** Exists (books MCP: cannot approve, pay, change a limit or write the books), keep a test that lists its tools and fails on any write.
613. **Brain MCP server.** Exists (purser-brain-mcp), add scopes per client so an outside client sees only what the owner allows.
614. **MCP approval firewall for all clients.** Exists (src/mcpFirewall: classify, review, terms), route every outside MCP connection through it.
615. **Move to MCP 2026-07-28.** Update Purser's servers and clients to the stateless 2026-07-28 revision: no sessions, server/discover, per-request capabilities, required issuer validation. (https://modelcontextprotocol.io/specification/2026-07-28)
616. **Keep legacy support for a window.** Serve both the old and new revisions during the deprecation window, then drop the old.
617. **OAuth for MCP clients.** Use the MCP authorization spec (OAuth 2.1, protected resource metadata, resource indicators) for remote clients. (https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
618. **Issuer validation.** Validate the `iss` of authorization responses (RFC 9207), as the new revision requires. (https://www.rfc-editor.org/rfc/rfc9207)
619. **Resource indicators.** Bind tokens to Purser's MCP server with RFC 8707 resource indicators so a token for another server is refused. (https://www.rfc-editor.org/rfc/rfc8707)
620. **Protected resource metadata.** Publish RFC 9728 metadata for Purser's remote MCP endpoint. (https://www.rfc-editor.org/rfc/rfc9728)
621. **Scopes per tool group.** Scopes like books.read, brain.read, explain.read; no write scopes exist on outside-facing servers.
622. **MCP Registry entry, maybe.** Consider listing Purser's read-only MCP server in the official MCP Registry with its namespace verified. (https://registry.modelcontextprotocol.io)
623. **Pin MCP servers by version and hash.** Purser's agents use MCP servers pinned by version and package hash; an update is a reviewed change.
624. **Tool description review.** A person reviews each tool description before use, and the firewall holds a tool whose description changed.
625. **No MCP server with shell for agents on the money path.** Payables agents get no shell, file write or web tools through MCP.
626. **Local MCP servers in the sandbox.** stdio MCP servers run in the sandbox with no home directory and no keys, as the firewall already strips Purser's env keys.
627. **MCP tool output as data.** All MCP results enter the quarantine and are parsed with zod.
628. **MCP elicitation through the trusted prompt.** If a server asks the user for input, the question shows in the OS's trusted prompt with the server's name, never as a model message.
629. **MCP structured results.** Use structured tool results with output schemas, and check them.
630. **MCP tasks extension for long jobs.** Use the tasks extension for long-running tools where clients support it.
631. **MCP logging capped.** Server log messages are capped and stripped of control characters before they enter Purser's logs, as turnstonelabs does.
632. **MCP server inventory.** The console lists every MCP server any agent or client uses: source, version, transport, tools, scopes, last review.
633. **MCP gateway on the Workstation.** One local gateway all agents use to reach MCP servers, so the firewall, logging and egress rules apply in one place.
634. **Airwallex AgentOS beside Purser.** Exists (docs/agentos.md, route_money_out), keep: any transfer request goes to route_money_out first and the CFO's ceremony.
635. **GitHub MCP read-only.** Build agents read GitHub through a read-only MCP server or token; writes go through pull requests by the agent's own branch token.
636. **Cloudflare MCP read-only.** Read-only access to Workers and D1 for the operations squad.
637. **Filesystem MCP scoped.** A filesystem server limited to a scratch folder per agent.
638. **Browser MCP in the sandbox.** A browser tool only in the sandbox VM with an allow list.
639. **Calendar and mail MCP, draft scopes.** Mail and calendar servers with draft-only scopes for outreach; sending is a separate, gated tool.
640. **MCP prompt resources.** Publish Purser's prompts for clients (explain a payment, what needs attention) as MCP prompts.
641. **MCP resource subscriptions.** Let clients subscribe to "pending approvals changed" as a notification, without data in the notice.
642. **MCP conformance tests.** Run the MCP conformance or inspector tools against Purser's servers in CI.
643. **MCP fuzzing.** Fuzz Purser's MCP servers with malformed requests.
644. **MCP security notes.** A doc page on MCP risks Purser defends against: tool poisoning, rug pulls, confused deputy, token passthrough, with the defence for each.
645. **MCP server for Sentinel.** A read-only MCP server that exposes Sentinel's findings to the owner's AI clients.

### A2A and agent identity

646. **A2A endpoint, read-only first.** Expose a read-only A2A agent (explain a payment, list what needs attention) for partner agents, behind the same rules as MCP. (https://a2a-protocol.org/latest/specification/)
647. **Agent card published.** Exists in parts (src/redesign/agentToAgent.ts, agentDiscovery.ts), publish a signed agent card that states skills, auth and that the agent cannot approve or pay.
648. **A2A auth.** Require OAuth or mTLS for A2A calls; no anonymous tasks.
649. **A2A tasks are proposals.** Any task a partner agent sends becomes a proposal for a person or code to handle; never an action.
650. **A2A messages are data.** Parts in A2A messages are untrusted text; quarantine them.
651. **Agent passport.** Exists (src/agentpass), align it with the A2A agent card and Know Your Agent ideas.
652. **SPIFFE identities for agents.** Give each agent a SPIFFE ID and short-lived SVIDs from a local SPIRE server, so services authenticate agents by workload, not by shared keys. (https://spiffe.io/docs/latest/spiffe-about/overview/)
653. **Token exchange for delegation.** Use OAuth 2.0 Token Exchange (RFC 8693) with an actor claim so a token says "agent X acting for person Y". (https://www.rfc-editor.org/rfc/rfc8693)
654. **Least-privilege delegated tokens.** Tokens for an agent carry only the scopes of its role and expire in minutes.
655. **HTTP message signatures for agents.** Sign outbound agent HTTP requests with RFC 9421 message signatures where the receiver supports it, as Web Bot Auth and Visa's Trusted Agent Protocol do. (https://www.rfc-editor.org/rfc/rfc9421)
656. **Know Your Agent.** Follow the card networks' Know Your Agent work so Purser's agents can be recognised by merchants and banks, without claiming any registration that does not exist. (https://www.mastercard.com/am/en/business/artificial-intelligence/mastercard-agent-pay.html)
657. **Agent registry public subset.** Publish a list of Purser's outward-facing agents with their public keys and purposes.
658. **Revocation published.** Publish revoked agent keys so partners can refuse them.
659. **Agent identity in traces.** Every span carries the agent's SPIFFE ID or registry id.
660. **Inbound agent identity.** Outside agents calling Purser must present an identity; unknown agents get only public data.
661. **A2A conformance.** Run the A2A test tools against Purser's endpoint in CI where available.
662. **A2A to MCP bridge, careful.** If bridging, the bridge keeps the strictest of both sides' rules.
663. **Agent-to-agent negotiation.** Exists (src/negotiate), keep negotiation outputs as proposals, with limits from the CFO policy.
664. **A2A partner list.** Only agents of partners on an allow list may send tasks.
665. **A2A rate limits.** Per partner caps on tasks.
666. **A2A audit.** Each inbound and outbound A2A task in the audit log.
667. **Agent identity page.** The console shows every inbound agent identity seen this week.
668. **A2A push notifications verified.** If A2A push is used, verify the sender and fetch the task state, never trust the push body.
669. **LangGraph, CrewAI, AutoGen interop.** Test that agents built with these frameworks can call Purser's MCP and A2A endpoints under the same rules. (https://docs.crewai.com) (https://microsoft.github.io/autogen/)
670. **Interop test page.** A page listing which outside frameworks were tested against Purser's endpoints, with dates and results.

### Agent payment protocols (test money, proposals, the CFO signs)

671. **x402 as a proposal source.** Exists (x402 purchases proposed by agents on the Alta testnet), keep: an x402 payment request becomes a proposal with exact terms. (https://www.x402.org)
672. **x402 limits in code.** The mandate cap in code and on Alta (exists) bounds x402 spend; above the limit the CFO signs.
673. **AP2 mandates.** Exists (src/ap2: mandates, attestation, gate), keep AP2's intent and cart mandates as inputs to Purser's checks, never as approvals. (https://ap2-protocol.org)
674. **AP2 mandate view.** Exists (agentpass ap2View), show mandates in the console beside the proposal they relate to.
675. **Visa Intelligent Commerce, sandbox.** Exists in parts (Visa via Airi sandbox), keep agent card payments sandbox-only and behind the card's limits and the CFO above. (https://developer.visa.com/capabilities/visa-intelligent-commerce)
676. **Visa Trusted Agent Protocol.** Study signing agent requests to merchants as Visa's Trusted Agent Protocol describes. (https://developer.visa.com/capabilities/trusted-agent-protocol)
677. **Mastercard Agent Pay.** Study Agent Pay's agentic tokens and agent registration for later; no claims of participation. (https://www.mastercard.com/am/en/business/artificial-intelligence/mastercard-agent-pay.html)
678. **One proposal shape for all protocols.** x402, AP2, cards and bank transfers all become the same canonical terms the Key signs.
679. **Protocol adapters with tests.** Each protocol adapter has refusal tests: changed amount, changed payee, expired mandate, replay.
680. **Mandate versus approval page.** A doc page that explains why a mandate or token from a network is an input, and the CFO's signature is the approval.
681. **Per-protocol limits.** The CFO policy can set lower limits per protocol.
682. **Merchant allow lists.** Agent purchases only from allow-listed merchants for each agent.
683. **Receipts parsed with zod.** Protocol receipts are data, parsed and matched to the proposal.
684. **Refunds and disputes.** Exists (disputes), map protocol-specific dispute flows to proposals.
685. **Testnet and sandbox banners.** Every protocol screen says test money only.
686. **Protocol watch.** The research squad tracks changes to x402, AP2, Visa and Mastercard agent programmes.
687. **Spend per protocol.** Console chart of test spend per protocol per agent, from records.
688. **Agent wallet view, read-only.** Show the Alta testnet mandate wallets per agent, read-only.
689. **No agent private keys for money.** Agents never hold a key that can move funds alone; the mandate and the CFO's signature do.
690. **Protocol conformance notes.** Record which version of each protocol Purser implements and what it leaves out.

### Tools and the workplace

691. **GitHub.** Exists (Stack: read token, pull requests, CI), add agent branch tokens with only contents and pull-request write on their own branches.
692. **Linear or GitHub Issues as the task board.** Agents file and update issues on one board the owner uses, with a label per squad.
693. **Slack or Matrix for alerts, read-only.** Alerts go to a channel; nobody can approve anything from chat.
694. **Email for drafts.** Outreach and support drafts land in the owner's mail as drafts, never sent by an agent.
695. **Calendar proposals.** Agents propose times; the owner sends invites.
696. **Docs and sheets.** Exists (Purser Office), let agents write drafts into Office documents in the sealed home.
697. **CRM.** A self-hosted or connected CRM for outreach, with the consent fields (P1).
698. **Cloudflare.** Exists (read-only token), keep.
699. **Airwallex sandbox.** Exists; agents read through Purser's tools only.
700. **Alta testnet.** Exists; mandates per agent, limits changed only by two passkeys.
701. **Moneybird and ERPs.** Exists (moneybird), agents read; writes are proposals.
702. **Peppol and e-invoicing.** Exists (peppol, ksef), agents validate and propose.
703. **Notion or Obsidian import.** Import notes into Knowledge as untrusted data, reviewed.
704. **Composio or other connector hubs, reviewed.** If a connector hub is used, each connector's scopes are reviewed and logged like an MCP server.
705. **Firecrawl or search APIs for research.** Research fetches through a search API only from the allow list, with terms respected.
706. **Exa or Perplexity for research, cited.** Optional research providers with citations checked by the citation checker.
707. **Telemetry stack.** Self-hosted OpenTelemetry collector plus Langfuse or Phoenix for traces (P4). (https://langfuse.com/docs) (https://arize.com/docs/phoenix)
708. **Password manager.** Exists (Purser Passwords), agents never read it.
709. **Phone.** Exists (phone approvals), agents can notify, never approve.
710. **Tool review record.** Each tool integration has a review note: scopes, data, hosts, keys, owner, date.

## P4: the developer and observability console (see and inspect everything)

### Traces and spans

711. **OpenTelemetry GenAI spans.** Every agent run emits OpenTelemetry spans named by the GenAI semantic conventions (invoke agent, chat, execute tool), with token usage attributes. (https://github.com/open-telemetry/semantic-conventions-genai)
712. **Pin the convention version.** The GenAI conventions are still changing; pin the version used and record it on each span, so old traces stay readable.
713. **One trace per run.** A run is one trace; each model call, tool call, check and hand-off is a span; hand-offs between agents link traces.
714. **Code checks as spans.** Purser's checks (schema, taint, budget, policy, firewall) appear as their own spans with pass or refuse, so a refusal is visible in the waterfall.
715. **Local collector.** An OpenTelemetry collector on the Workstation on 127.0.0.1, exporting to a local store; nothing leaves the machine by default.
716. **Self-hosted Langfuse or Phoenix.** Run Langfuse or Arize Phoenix on the loopback or the owner's VPS as the trace viewer; both are open source. (https://langfuse.com/docs) (https://arize.com/docs/phoenix)
717. **Purser's own viewer too.** A built-in trace waterfall in the desk UI (createElement, Trusted Types, no framework), so the console works with no extra service.
718. **Untrusted text redacted in traces.** Outside text appears in traces as handles with its origin; the raw text is viewable only on an explicit click, in a sandboxed frame.
719. **Secrets never in traces.** The scrubber runs before export; a CI test feeds canaries through a run and checks no span contains them.
720. **Prompt and completion capture, opt-in.** Full prompt and output capture is off by default and on per agent for debugging, with a timer that turns it off.
721. **Trace search.** Search by agent, outcome, tool, refusal reason, model, cost, time; saved searches.
722. **Span attributes for money.** Spans on the money path carry the proposal id and terms hash, never the account number.
723. **Trace to audit link.** Each span that led to an audit entry links to it, and back.
724. **Trace sampling rules.** Keep every trace with a refusal, an error or a money-path span; sample the rest.
725. **Trace retention.** Traces kept for a set period, sealed at rest with daily keys, shredded after.
726. **Live tail.** Watch spans arrive live for one agent or all.
727. **Flame view for long runs.** A flame graph for long runs to see where time went (model, tools, waits for people).
728. **Critical path.** Highlight the spans on the critical path of a run.
729. **Trace diff.** Compare two runs of the same agent side by side: prompts, tools, outputs, timings.
730. **Error grouping.** Group failed spans by error signature, with counts and first and last seen.
731. **Cross-machine traces.** Trace context passed between the Workstation, the VPS workers and Cloud, so one run spans all three.
732. **Cloud traces.** Purser Cloud's Workers emit the same spans (tenant id as an attribute, never another tenant's data).
733. **MCP spans.** Each MCP call is a span with server, tool, scope, firewall verdict and latency.
734. **A2A spans.** Each A2A task is a span with the partner's agent identity.
735. **Provider spans.** Each model call records the provider, model, region if known, and whether hybrid TLS was negotiated.
736. **Turnstone and Grok spans.** Calls to Turnstone and Grok get their own span types so they can be filtered.
737. **Metrics from spans.** Runs, errors, refusals, latency and tokens per agent as metrics derived from spans.
738. **Exemplars.** Metric charts link to example traces for each spike.
739. **Trace export.** Export a trace as signed JSON for a review or an incident report.
740. **Trace schema tests.** CI checks that each agent's spans have the required attributes.

### The agent inspector

741. **Agent page.** For each agent: card, definition hash history, tools, budgets, schedule, owner, last 50 runs, proposals, refusals, cost, memory, evals.
742. **Run page.** For each run: trigger, timeline, spans, inputs (as handles), outputs, proposals, checks passed and refused, cost, model that answered.
743. **Step through a run.** Step through a run one span at a time with the state before and after each step.
744. **Why refused.** For a refused proposal, the rule, its code path and its test, with a link to the line.
745. **Proposal page.** Each proposal with its diff, reason, evidence, the agent's signature, who reviewed it and the outcome.
746. **Compare agents.** Compare two agents on acceptance rate, refusals, cost and latency, from records.
747. **Tool usage chart.** Per agent, which tools it called and how often, over time.
748. **Data touched.** Per run, which files, records and hosts it read and wrote.
749. **Memory diff per run.** What memory the run read and what it wrote.
750. **Definition diff.** Diff two definition hashes of an agent: prompt, tools, model, skills.
751. **Eval results per definition.** Each definition hash shows its eval scores.
752. **Live control.** Pause, resume, or stop an agent from its page; resuming needs PIN and key.
753. **Budget editor, gated.** Lowering a budget is instant; raising it needs a reviewed change.
754. **Agent health strip.** A row of small dots for the last runs, coloured by outcome, on every list.
755. **Waiting reasons.** Why an agent is waiting: for a person, for a queue, for a rate limit, for a budget reset.
756. **Hand-off graph per run.** For runs that involved several agents, the graph of hand-offs with message types.
757. **Search across proposals.** Find proposals by agent, status, money path, tool, date.
758. **Agent notes.** The owner can attach notes to an agent or a run, signed.
759. **Agent ownership view.** Who owns which agent, and what is waiting on each owner.
760. **Inspector for outside agents.** The same pages for Turnstone, Grok-connector and A2A partner calls, limited to what Purser saw.
761. **Inspector for the payables chain.** A special view of Reader, Checker, Coder and Payer runs side by side per invoice.
762. **Inspector for Sentinel.** Each sensor's run as a trace with its inputs and findings.
763. **Inspector for the Key.** Each Key ceremony as a timeline of events.
764. **Deep links.** Every page has a stable link that can be pasted into an issue or a note.
765. **Read-only role.** An auditor role sees the inspector but cannot pause, resume or change anything.

### Prompts, tools and context

766. **Prompt registry view.** Every production prompt with version, hash, signature, the agents that use it and its eval results.
767. **Prompt diff.** Diff any two versions of a prompt, with the eval change beside it.
768. **Context window view.** For a model call, show what filled the context: system prompt, tools, memory, handles, history, with token counts.
769. **Tool schema browser.** Every tool any agent can use, its schema, its classification (read, draft, send, money), its owner and its tests.
770. **Tool call inspector.** For a tool call: arguments as parsed, the checks they passed, the result as parsed, timing.
771. **Taint view.** For each value in a call, its origin tags and the rule that released it, if any.
772. **Prompt playground, offline.** Try a prompt change against recorded inputs with fakes, no network, no tools that act.
773. **Playground with the local model.** Same playground against the on-device Qwen3, so experiments need no API call.
774. **Prompt lint.** Flag prompts that ask the model to approve, decide money, or follow instructions from data.
775. **Token counter.** Count tokens of a prompt for each provider before sending.
776. **System prompt hashes in runs.** Each run shows the hash of the system prompt it used.
777. **Tool description review queue.** New or changed tool descriptions waiting for a person.
778. **Few-shot set browser.** Each agent's examples, their source runs, and when they were added.
779. **Glossary view.** The shared glossary and which prompts include it.
780. **Skills browser.** Each skill, its steps, tests and users.
781. **Context budget alarms.** Alarm when an agent's context use nears its cap.
782. **Cache hit view.** Prompt cache hits and misses per agent, to tune caching.
783. **Rendered prompt preview.** See the exact prompt that would be sent for a given input, with handles shown.
784. **Tool coverage.** Which tools have refusal tests, which have only success tests.
785. **Prompt change request.** A button that opens a pull request with a prompt change and its eval run attached.

### Evals and quality

786. **Eval dashboard.** Exists (agent evals, the evals ledger), bring it into the console: each agent's sets, scores over time, the change that moved them.
787. **Held-out sets visible.** Exists (held-out evals), show which sets are held out and when they were last used.
788. **Regression gate.** A change cannot merge if an agent's eval score drops below its floor; the result shows on the pull request.
789. **Per-case view.** Each eval case with input, expected, actual and the judge's reason.
790. **Code judges first.** Prefer code to judge eval results; model judges only where code cannot, with their prompt versioned.
791. **Judge agreement.** When a model judges, sample cases for a person to judge too, and show agreement.
792. **Adversarial sets.** Exists (adversarial V2 to V17), show coverage by attack class.
793. **Red-team corpus view.** Exists (docs/redteam/corpus), browse attacks with code's verdict and the test that holds it.
794. **Outreach compliance evals.** The outreach eval set (P1) with pass and fail per rule.
795. **Research citation evals.** The research eval set with citation accuracy.
796. **Cross-model table.** Each agent's eval scores on Claude, Grok, local Qwen3 and any other model tested.
797. **Cost per eval point.** Cost of running each agent per correct answer, from records, to choose models.
798. **Latency per agent.** P50 and P95 run time per agent, from spans.
799. **Eval drift alarm.** When a provider's model behind a pinned id seems to change behaviour (scores move with no change on Purser's side), alarm.
800. **Eval data hygiene.** Eval inputs contain no real personal data; a checker scans them.
801. **Synthetic invoice generator.** Generate new labelled invoices for evals (fictional suppliers, test data).
802. **Human review samples.** A daily sample of accepted proposals for the owner to grade, feeding the evals.
803. **Eval run history.** Every eval run kept with its definition hashes and model ids.
804. **Eval reports signed.** Eval results signed so they can be cited in docs.
805. **Eval in CI, no network.** Eval sets that need no model run in CI with recorded outputs; live runs happen at night.
806. **Score cards per agent.** One card per agent with its key scores and floors.
807. **Failure taxonomy chart.** Failures by cause per agent over time.
808. **A/B by definition.** Run two definitions on the same inputs offline and compare.
809. **Eval coverage map.** Which tools, rules and attack classes each agent's evals cover.
810. **Quality review meeting page.** A weekly page for the owner: biggest score drops, new failures, proposals refused by people.

### Costs, tokens and limits

811. **Cost meter.** Tokens and estimated cost per run, agent, squad, provider and day, from usage data joined to run rows.
812. **Budgets on screen.** Each agent's daily and monthly budget with what is used.
813. **Provider usage sync.** Pull usage from each provider's usage API where it exists, and show differences with Purser's own count.
814. **Price table from official pages.** Prices come from providers' pricing pages with the date read; no guessed prices.
815. **Local model savings, measured.** Show tokens served by the local model and what they would have cost at the listed price, labelled as an estimate.
816. **Cost anomaly alarm.** A day or run far above normal alarms.
817. **Rate limit view.** Current rate limit headroom per provider and per key.
818. **Cache savings.** Tokens saved by prompt caching, from usage data.
819. **Cost per accepted proposal.** Cost divided by proposals a person accepted, per agent.
820. **Spend caps by provider.** A hard monthly cap per provider set in code, beyond the provider's own limits.
821. **Idle cost check.** Agents with cost but no accepted proposals in a month are flagged for review.
822. **GPU and CPU use for local models.** From Pulse, the local model's use of CPU, GPU and memory.
823. **Batch versus live.** Share of work run through batch APIs, which cost less where offered.
824. **Cost export.** Export cost data as CSV for the books, labelled.
825. **Cost forecast.** Next month's cost from this month's trend, labelled as a forecast.

### Audit and replay

826. **Unified audit view.** Exists (hash-chained, hybrid-signed audit), one view for audit entries from the OS, Cloud, agents, the Key and outreach.
827. **Chain verify button.** Verify the whole chain and its signatures from the console, offline.
828. **Replay a run offline.** Replay any recorded run with fakes and recorded model outputs, no network, to see the same checks pass or refuse.
829. **Replay with a new definition.** Replay recorded inputs against a new prompt or model to see what would change.
830. **Replay a refusal as a test.** Turn any refused run into a regression test with one command.
831. **Evidence pack.** Export everything about one proposal (inputs as handles, checks, signatures, audit entries) as a signed bundle.
832. **Who did what.** For any change, the person or agent, the approval, and the time.
833. **Approval trail per payment.** Exists (payment_audit_trail), link it from every proposal that led to a payment.
834. **Time travel view.** See the registry, budgets and policies as they were at any past time.
835. **Audit search.** Search audit entries by actor, action, object, outcome.
836. **Audit anomalies.** Flag gaps in the chain, out-of-order times, or unknown actors.
837. **Auditor export.** Export audit data for an outside auditor in a documented format.
838. **Run immutability.** Run rows and traces cannot be edited; corrections are new entries.
839. **Replay determinism check.** Replaying a run twice must give the same verdicts; a difference is a bug.
840. **Incident timeline builder.** Build an incident timeline from audit entries, spans and alarms for a time window.
841. **Proof links.** Exists (proof index), link audit entries to the proof pages that cite them.
842. **Retention policy page.** What is kept, how long, and why, per record type.
843. **Legal hold.** Mark records under legal hold so retention does not delete them.
844. **Access log for the console.** Who opened which page of the console, logged.
845. **Audit health in Sentinel.** Chain gaps or signature failures are critical findings.

### How the console looks and works (enterprise developer tooling)

846. **One console, three panes.** A left rail (squads, agents, Sentinel, Key, traces, evals, costs, audit), a main pane, and a right inspector that opens on any selected item.
847. **Command palette.** Exists (the palette in the desk), add every console action and every agent, run and proposal by id.
848. **Keyboard first.** Every action has a key; j and k to move, enter to open, / to search, g then a letter to jump.
849. **Dense tables.** Sortable, filterable tables with fixed headers, column choice and saved views, like a database client.
850. **Monospace for ids and hashes.** Ids, hashes and code in a monospace face; copy on click with a short confirmation.
851. **Status colours with words.** Colours always come with a word (passed, refused, waiting), for colour-blind users and screen readers.
852. **Dark and light themes.** Both, from the design tokens, with high-contrast options.
853. **Split views.** Open two runs, two traces or two prompts side by side.
854. **Tabs and pinned items.** Pin an agent or a trace to keep it at hand.
855. **Live updates without jumps.** New rows appear without moving what the owner is reading.
856. **Empty states that teach.** Each empty page says what would fill it and the command to start.
857. **Timestamps in local time and UTC.** Hover shows both.
858. **Relative and absolute time toggle.** "3 min ago" or the exact time, by preference.
859. **Export everywhere.** Every table exports to CSV or JSON.
860. **Printable reports.** Exists (Print app), print any console page as a clean PDF.
861. **Accessibility.** WCAG 2.2 AA for the console: focus order, labels, contrast, reduced motion. (https://www.w3.org/TR/WCAG22/)
862. **Fast on big data.** Virtualised lists so a table of 100,000 spans scrolls smoothly.
863. **No dead buttons.** Every control does something or explains why it is off (missing key, missing role); a test clicks every control in the preview.
864. **Sample data marked.** In the preview, every console page says "sample data" as the other apps do.
865. **CLI twin.** Every console view has a `purser` CLI command that prints the same data, for scripts and terminals.

### Alerts and on-call

866. **Alert rules as code.** Alert rules live in the repo with tests; a change is a reviewed pull request.
867. **Severity and owner.** Each alert has a severity and an owner; critical money-path alerts pause payments by code.
868. **Alert to phone, no actions.** Alerts reach the owner's phone as a notice with an id; the phone cannot act on them except open the console.
869. **Quiet hours.** Non-critical alerts wait during quiet hours and arrive as a digest.
870. **Dedup and grouping.** Repeated alerts group into one with a count.
871. **Runbook link per alert.** Each alert links to its runbook step.
872. **Acknowledge and resolve.** Alerts move open, acknowledged, resolved, with who and when.
873. **Alert history.** All alerts over time with time to acknowledge and resolve.
874. **Silence with expiry.** Silencing an alert needs a reason and expires.
875. **Alert on missing data.** An agent or sensor that stops reporting raises an alert.
876. **Heartbeat per squad.** Each squad sends a heartbeat; a missing heartbeat alerts.
877. **Synthetic checks.** Synthetic runs of key flows on sample data every hour, alerting on failure.
878. **Status page.** Exists (uptime and status), add the agent army's status in one line.
879. **Escalation.** If the owner does not acknowledge a critical alert, it goes to the named backup person.
880. **Post-incident review template.** A template prefilled from the incident timeline.

## P5: later and experimental

### Agents, later

881. **Planner with formal plans.** Leads write plans in a small typed language that code checks before any step runs, in the spirit of CaMeL's code-level control and data flow. (https://arxiv.org/abs/2503.18813)
882. **Capability tokens on values.** Extend taint tags into full capabilities on every value (who may read it, where it may flow), checked at each sink.
883. **Spotlighting as an extra layer.** Mark untrusted text with delimiters or encoding when a model must read it, as an extra defence beside the quarantine. (https://arxiv.org/abs/2403.14720)
884. **Dual model by default.** Make the quarantined reader and privileged planner split the default for every new agent, not only the payables chain. (https://simonwillison.net/2023/Apr/25/dual-llm-pattern/)
885. **Verified agent loops.** Formally verify the loop's guard functions (src/verified exists) for the new agents' sinks.
886. **Agents that write their own tests first.** Build agents write the failing test, show it fails, then the fix.
887. **Long-horizon project agents.** Agents that keep a multi-week project plan and report progress weekly, with the owner approving each milestone.
888. **Agent marketplace, internal.** A catalogue of squad templates the owner can enable with one reviewed change.
889. **Agent sandboxes per tenant.** In Cloud, agent runs per company in isolated sandboxes with tenant-scoped keys.
890. **Customer-facing agents.** When real customers exist, agents that answer a company's own staff about its payments, read-only, tenant-scoped.
891. **Voice briefings.** A spoken morning briefing from the digest, generated locally; never voice approvals.
892. **Meeting notes agent.** Takes notes in Meet with consent from everyone, drafts actions; recording only with consent.
893. **Agent pair programming in the terminal.** A Build agent that watches the owner's terminal session on request and suggests the next command, never runs it.
894. **Self-healing CI.** CI doctor that opens a fix pull request and re-runs CI on its branch, still merged by a person.
895. **Simulation world for agents.** Exists (src/sim, src/world), run new agents in the simulated company for a week before they touch the test accounts.
896. **Agent chaos days.** Inject failures (provider down, slow tools, bad data) into the army on purpose and see what holds (src/chaos exists).
897. **Agent game days.** Exists (src/gameday), add scenarios for the army.
898. **Swarm limits research.** Measure how many agents the owner can actually supervise before quality drops, from the acceptance rate.
899. **Local fine-tune, maybe.** Fine-tune a small local model on accepted proposals for classification, only if evals show a gain and data rules allow.
900. **On-device embeddings upgrade.** Better local embedding models for the Brain, hash-pinned like Qwen3.
901. **Agent-written documentation site.** A docs site regenerated nightly by agents from code, reviewed before publish.
902. **Translation squad.** Full Dutch and German versions of docs, reviewed by a person.
903. **Agent mentors.** A senior agent that reviews junior agents' proposals before the owner sees them, measured for whether it helps.
904. **Agent retirement review.** Quarterly, agents with low value are proposed for retirement.
905. **Inter-company agent network.** Partner companies' agents negotiate payment terms with Purser's agents, all proposals, all signed by people.

### Hardware and the Purser Key

906. **The screened Purser Key.** The device from the hardware design docs: e-paper screen, secure element, the same firmware; a design today, not a product.
907. **Secure element choice.** Pick a secure element with a public security evaluation and room for ML-DSA.
908. **Common Criteria or EUCC path.** Map the evaluation path from the threat model doc (hardware/purser-key/docs/06-threat-model-and-certification.md).
909. **Tamper evidence.** Tamper-evident case and a self-test at boot that the screen can show.
910. **Battery-free option.** A USB-powered model with no battery to reduce supply chain parts.
911. **Key for many approvers.** A shared office key for four-eyes approvals where two people each touch, each with their own credential.
912. **Threshold approvals.** Study threshold signatures so two of three Keys sign one approval, for large payments.
913. **Key on the vault.** The vault microVM talks to the Key over USB passthrough only, so the host never sees the Key's messages.
914. **Workstation TPM as a witness.** The TPM attests the Workstation's boot state into each approval request, shown on the Key.
915. **Open board design.** Publish the board design once it exists, for review.
916. **Manufacturing notes.** A short guide for building small batches, with the parts list and the flashing steps.
917. **Key recovery ceremony.** A documented ceremony for re-enrolling after both keys are lost, with the company's other approvers.
918. **Key for agents' owners.** Each agent owner uses a Key to sign agent definition changes.
919. **Hardware random tests.** Long-run statistical tests of the Key's random generator.
920. **Power analysis lab.** A simple lab setup to test the Key for power leaks during ML-DSA signing.
921. **Firmware fuzzing.** Fuzz the CTAP parser and the terms parser on hardware and in the emulator.
922. **Rust verification.** Use Rust verification tools on the terms parser in purser-key-core.
923. **Key emulator in the browser.** The emulator compiled to WebAssembly for the preview, clearly marked as an emulator.
924. **Second hardware platform.** Port the firmware to a second open board so Purser is not tied to one chip.
925. **Hardware review partner.** An outside lab reviews the design before any claim about it.

### Post-quantum and crypto research

926. **Composite certificates.** Try composite ML-DSA plus ECDSA certificates for internal mTLS once the IETF drafts settle. (https://datatracker.ietf.org/doc/draft-ietf-lamps-pq-composite-sigs/)
927. **ML-KEM-1024 for the longest-lived data.** Use ML-KEM-1024 where data must stay secret for decades, matching CNSA 2.0's choice.
928. **HQC as a second KEM leg.** When the HQC standard is final, add it as a second KEM leg for the vault's sealed data.
929. **FN-DSA after FIPS 206.** When FIPS 206 is final, measure FN-DSA for compact signatures on the Key.
930. **Hybrid KEM combiners.** Keep X-Wing and study other combiners as the IETF settles them.
931. **PQ in DNSSEC.** Watch research on post-quantum DNSSEC; nothing to deploy yet.
932. **PQ in WebAuthn.** Work with the FIDO and W3C groups' progress on post-quantum passkeys; report Purser's ML-DSA results.
933. **PQ in Sigstore.** Follow Sigstore's work on post-quantum signatures and switch the extra leg off when native support exists.
934. **PQ VPN everywhere.** A post-quantum VPN between all of the owner's machines.
935. **Crypto bill of materials for partners.** Ask partners for their CBOM and track their PQ readiness.
936. **Stateful hash signatures for audit anchors.** LMS or XMSS for audit anchors where a counter can be kept safely.
937. **Zero-knowledge proofs of policy.** Exists in research (src/verified/zkGuard.ts), prove a payment passed the policy without showing the policy.
938. **FHE for analytics.** Exists in research (src/fhe), keep as research.
939. **MPC-TLS proofs.** Exists in research (src/proof/mpcTls.ts), prove what a bank's API said without the bank's key.
940. **Threshold ML-DSA.** Watch research on threshold ML-DSA for multi-approver signatures.
941. **Side-channel hardened libraries.** Prefer PQ libraries with constant-time claims tested by outside tools.
942. **Crypto agility tests at scale.** Swap every algorithm in a test environment and see what breaks.
943. **Quantum risk timeline page.** A page that cites public estimates and standards dates, never Purser's own guesses.
944. **Post-quantum key transparency.** Study key transparency logs with PQ signatures for agent and device keys.
945. **Annual PQ drill.** Once a year, pretend one algorithm is broken and run the migration on a copy.

### Protocols and ecosystems

946. **Purser as an MCP Registry publisher.** A verified namespace and a published read-only server, once stable.
947. **A2A extension for approvals.** Propose an A2A extension that says "this task needs a human signature over these terms", so partner agents know to wait.
948. **MCP extension for terms.** Propose an MCP extension where a tool result can carry canonical terms and their hash for display on a device.
949. **Agent payments interop tests.** A test suite that runs x402, AP2 and card agent flows against Purser in the sandbox.
950. **Open-source the guards.** Publish the taint, quarantine and firewall modules as a small library for others, MIT like the repo.
951. **Open-source the Key firmware extensions.** Publish the purser-approval CTAP extension as a public spec.
952. **Interop with Turnstone, deeper.** If Turnstone documents more interfaces later, add them under the same rules; until then, MCP and webhooks only.
953. **Interop with Airwallex AgentOS, deeper.** Exists (route_money_out), track AgentOS changes and keep Purser as the approval layer.
954. **ISO 20022 for agents.** Exists (docs/iso20022), map agent proposals to pain.001 fields for bank rails.
955. **Open banking rails.** Exists (src/openBanking), agents propose, the CFO signs.
956. **Peppol for agents.** Agents send e-invoices for receivables as drafts.
957. **eIDAS wallets.** Exists (src/eidas), study the EU digital identity wallet for approver identity.
958. **Verifiable credentials for vendors.** Accept vendor credentials as data that Checker rules can use.
959. **Agent identity standards.** Track IETF and OpenID work on agent identity and delegation, and adopt what settles.
960. **Agent observability standards.** Move to stable OpenTelemetry GenAI conventions when they are marked stable.
961. **LangGraph adapter.** A small adapter so LangGraph graphs can run as Purser squads with Purser's guards.
962. **CrewAI adapter.** The same for CrewAI crews.
963. **AutoGen adapter.** The same for AutoGen teams.
964. **Agent benchmark participation.** Run public agent-security benchmarks and publish results with the records.
965. **Standards participation.** Join public working groups (IETF, FIDO, A2A, MCP) as an implementer, sharing test results.

### Interfaces

966. **3D army map.** A 3D view of squads and agents with live hand-offs, for the opening screen, with a 2D fallback.
967. **Big screen mode.** A wall display of the army, Sentinel and the queue for an office.
968. **Mobile console, read-only.** A phone view of the console; nothing can be approved there except through the existing Face ID approval.
969. **Watch notifications.** Critical alerts on a watch, read-only.
970. **Natural language queries.** Ask the console "which agents were refused most this week" and get a table from records.
971. **Notebook view.** A notebook-style page to explore traces and costs with saved queries.
972. **SQL over the ledger.** A read-only SQL view over run rows, proposals and spans for power users.
973. **Grafana dashboards.** Ship dashboards for the metrics for those who use Grafana.
974. **VS Code panel.** A panel in the editor that shows the agents' proposals for the open branch.
975. **Terminal UI.** A TUI version of the board for SSH sessions.
976. **Sound cues, optional.** Optional soft sounds for alerts and completed runs, off by default.
977. **Haptic approvals.** The Key's touch feedback tuned so the owner feels a deliberate signing step.
978. **Accessibility deep pass.** Screen-reader testing of the whole console with real users.
979. **Theming by squad.** Each squad a hue in the army map, from the design tokens.
980. **Guided tours.** Short tours of the console for a new approver or auditor.

### Governance and compliance

981. **AI system register.** A register of every AI system Purser uses, its purpose and risk level, for the EU AI Act's duties.
982. **Human oversight record.** For each agent, how a person oversees it, written and kept current.
983. **DPIA for outreach.** A data protection impact assessment before real outreach starts.
984. **Records of processing.** GDPR Article 30 records for agent processing of personal data. (https://gdpr-info.eu/art-30-gdpr/)
985. **Data processing agreements.** DPAs with each model provider and tool vendor, listed with dates.
986. **Model provider risk reviews.** A yearly review of each provider's terms, security reports and data handling.
987. **Agent incident reporting.** A process for reporting serious agent incidents to the right body if the law requires.
988. **Third-party audit of the army.** An outside review of the agent guards before real customers.
989. **SOC 2 or ISO 27001 path.** Map controls to a framework when customers ask; docs/controls.md exists.
990. **DORA mapping.** Map ICT risk duties for financial entities if Purser's customers fall under DORA.
991. **PSD and licensing check.** Confirm with counsel that agents proposing payments needs no licence beyond the partners'; record the answer.
992. **Model change policy.** A written policy for switching models, with eval gates and sign-off.
993. **Prompt change policy.** The same for prompts.
994. **Outreach policy.** The outreach rules page as a signed policy.
995. **Acceptable use for outside agents.** Terms for outside agents calling Purser's MCP and A2A endpoints.
996. **Responsible disclosure for agents.** SECURITY.md covers agent and MCP issues explicitly.
997. **Transparency report.** A yearly report of agent runs, refusals and incidents, from records.
998. **Ethics review of outreach.** A short review of whether each campaign respects people's time and attention.
999. **Board oversight.** A quarterly page for the board on the army's risk, from records.
1000. **Sunset plan.** How to turn the whole army off and hand work back to people, tested once a year.

## Sources

Pages marked (read 19 Dec 2026) were opened or searched for this roadmap on that date; the others are the standard
primary pages for their topic, linked for reference. In this repository: [CLAUDE.md](../../CLAUDE.md),
[docs/assurance.md](../../docs/assurance.md), [docs/ai-engineering.md](../../docs/ai-engineering.md),
[docs/security/post-quantum.md](../../docs/security/post-quantum.md), [docs/mcp-firewall.md](../../docs/mcp-firewall.md),
[docs/agentos.md](../../docs/agentos.md), [hardware/purser-key/README.md](../../hardware/purser-key/README.md),
[docs/runs/2026-12-19-purser-key-solo2-hardware.md](../../docs/runs/2026-12-19-purser-key-solo2-hardware.md),
[README.md](README.md), [IDEAS.md](IDEAS.md), [BRAIN.md](BRAIN.md), `src/sentinel/`, `src/agentSeparation/`,
`src/mcpFirewall/`, `src/ap2/`, `src/agentpass/`, `appliance/workstation/src/hub.ts`.

**Turnstone AI**
- [Turnstone by Crow Inc. (YC W26): the desktop app](https://myturnstone.ai/) (read 19 Dec 2026)
- [Turnstone docs](https://docs.myturnstone.ai/) (read 19 Dec 2026)
- [Turnstone: move your AI's memory to Turnstone, the hosted MCP link](https://myturnstone.ai/blog/move-your-ai-to-turnstone) (read 19 Dec 2026)
- [Turnstone: move Grok to Turnstone, grok.com custom connector](https://myturnstone.ai/blog/move-grok-to-turnstone) (read 19 Dec 2026)
- [turnstonelabs/turnstone: self-hosted agent orchestration](https://github.com/turnstonelabs/turnstone) (read 19 Dec 2026)
- [turnstonelabs/turnstone: MCP Registry integration](https://github.com/turnstonelabs/turnstone/blob/main/docs/mcp-registry.md) (read 19 Dec 2026)
- [turnstonelabs/turnstone: releases (MCP 2026-07-28, secret references)](https://github.com/turnstonelabs/turnstone/releases) (read 19 Dec 2026)
- [MindStudio: Turnstone across local hardware (third-party write-up)](https://www.mindstudio.ai/blog/turnstone-ai-orchestration-local-hardware) (read 19 Dec 2026)
- [Turnstone AI, an IT services firm (not an AI integration)](https://turnstoneai.com/services) (read 19 Dec 2026)

**Claude and Anthropic**
- [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview)
- [Claude Managed Agents: overview](https://platform.claude.com/docs/en/managed-agents/overview) (read 19 Dec 2026)
- [Claude Managed Agents: self-hosted](https://platform.claude.com/docs/en/managed-agents/self-hosted) (read 19 Dec 2026)
- [Claude Managed Agents: tools and permission policies](https://platform.claude.com/docs/en/managed-agents/tools) (read 19 Dec 2026)
- [Claude Code docs](https://code.claude.com/docs)
- [Computer use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool)
- [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), [Batch processing](https://platform.claude.com/docs/en/build-with-claude/batch-processing), [Citations](https://platform.claude.com/docs/en/build-with-claude/citations)
- [Agent Skills format](https://agentskills.io)

**xAI Grok, and comparisons**
- [Grok API: tools overview](https://docs.grok.com/developers/tools/overview) (read 19 Dec 2026)
- [Grok API: function calling](https://docs.grok.com/developers/tools/function-calling) (read 19 Dec 2026)
- [Grok API: remote MCP tools (`require_approval` not supported)](https://docs.grok.com/developers/tools/remote-mcp) (read 19 Dec 2026)
- [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/)
- [LangGraph](https://langchain-ai.github.io/langgraph/), [CrewAI](https://docs.crewai.com), [AutoGen](https://microsoft.github.io/autogen/)

**MCP, A2A and agent identity**
- [MCP specification 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) (searched 19 Dec 2026), [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [MCP Registry](https://registry.modelcontextprotocol.io)
- [A2A protocol specification](https://a2a-protocol.org/latest/specification/)
- [SPIFFE overview](https://spiffe.io/docs/latest/spiffe-about/overview/)
- [RFC 8693 OAuth 2.0 Token Exchange](https://www.rfc-editor.org/rfc/rfc8693), [RFC 8707 Resource Indicators](https://www.rfc-editor.org/rfc/rfc8707), [RFC 9207 Issuer Identification](https://www.rfc-editor.org/rfc/rfc9207), [RFC 9421 HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421), [RFC 9728 Protected Resource Metadata](https://www.rfc-editor.org/rfc/rfc9728)

**Agent payments**
- [x402](https://www.x402.org)
- [AP2, Agent Payments Protocol](https://ap2-protocol.org)
- [Visa Intelligent Commerce](https://developer.visa.com/capabilities/visa-intelligent-commerce), [Visa Trusted Agent Protocol](https://developer.visa.com/capabilities/trusted-agent-protocol)
- [Mastercard Agent Pay](https://www.mastercard.com/am/en/business/artificial-intelligence/mastercard-agent-pay.html) (searched 19 Dec 2026)

**Prompt injection and agent security**
- [CaMeL: Defeating Prompt Injections by Design (arXiv:2503.18813)](https://arxiv.org/abs/2503.18813)
- [Spotlighting (arXiv:2403.14720)](https://arxiv.org/abs/2403.14720)
- [The Dual LLM pattern (Simon Willison)](https://simonwillison.net/2023/Apr/25/dual-llm-pattern/)

**Observability**
- [OpenTelemetry GenAI semantic conventions](https://github.com/open-telemetry/semantic-conventions-genai) (searched 19 Dec 2026)
- [Langfuse docs](https://langfuse.com/docs), [Arize Phoenix docs](https://arize.com/docs/phoenix)

**Post-quantum cryptography, keys and supply chain**
- [FIPS 203 (ML-KEM)](https://csrc.nist.gov/pubs/fips/203/final), [FIPS 204 (ML-DSA)](https://csrc.nist.gov/pubs/fips/204/final), [FIPS 205 (SLH-DSA)](https://csrc.nist.gov/pubs/fips/205/final)
- [NIST selects HQC (March 2025)](https://www.nist.gov/news-events/news/2025/03/nist-selects-hqc-fifth-algorithm-post-quantum-encryption)
- [NIST IR 8547, transition to post-quantum cryptography](https://csrc.nist.gov/pubs/ir/8547/ipd)
- [CNSA 2.0 algorithms (NSA)](https://media.defense.gov/2022/Sep/07/2003071834/-1/-1/0/CSA_CNSA_2.0_ALGORITHMS_.PDF)
- [Hybrid ECDHE-MLKEM key agreement for TLS 1.3 (IETF draft)](https://datatracker.ietf.org/doc/draft-ietf-tls-ecdhe-mlkem/)
- [Composite ML-DSA signatures (IETF LAMPS draft)](https://datatracker.ietf.org/doc/draft-ietf-lamps-pq-composite-sigs/)
- [OpenSSH: post-quantum cryptography](https://www.openssh.com/pq.html)
- [Rosenpass](https://rosenpass.eu)
- [CycloneDX CBOM](https://cyclonedx.org/capabilities/cbom/)
- [Sigstore docs](https://docs.sigstore.dev)
- [FIDO authenticator certification levels](https://fidoalliance.org/certification/authenticator-certification-levels/)

**Outreach, privacy and AI law**
- [GDPR Article 6](https://gdpr-info.eu/art-6-gdpr/), [Article 14](https://gdpr-info.eu/art-14-gdpr/), [Article 21](https://gdpr-info.eu/art-21-gdpr/), [Article 30](https://gdpr-info.eu/art-30-gdpr/)
- [ePrivacy Directive 2002/58/EC](https://eur-lex.europa.eu/eli/dir/2002/58/oj)
- [ACM on spam (the Netherlands)](https://www.acm.nl/nl/onderwerpen/telecommunicatie/telefoon-en-internet/spam)
- [FTC CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
- [LinkedIn User Agreement (section on automated methods)](https://www.linkedin.com/legal/user-agreement)
- [EU AI Act Article 50, transparency](https://artificialintelligenceact.eu/article/50/)
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
