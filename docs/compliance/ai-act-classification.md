<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# EU AI Act: risk classification and transparency

**Each Purser agent and feature against the AI Act's tiers, as amended in 2026, with the reasoning, the dates that apply, the transparency duties that apply whatever the tier, and what is still for counsel.**

[![Version 1.1](https://img.shields.io/badge/version-1.1-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Review by 2027-05-26](https://img.shields.io/badge/review_by-2027--05--26-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Prohibited: none](https://img.shields.io/badge/prohibited-none-007f78?style=flat-square&labelColor=0b1c2c)](#prohibited-practices-art-5)&nbsp;[![High-risk: none on this reading](https://img.shields.io/badge/high--risk-none_on_this_reading-007f78?style=flat-square&labelColor=0b1c2c)](#the-classification)&nbsp;[![Counsel: open](https://img.shields.io/badge/counsel-open-46596a?style=flat-square&labelColor=0b1c2c)](#counsel-open)&nbsp;[![Not legal advice](https://img.shields.io/badge/legal_advice-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[Law and dates](#the-law-as-it-stands-and-its-dates) · [Tiers](#the-tiers) · [Classification](#the-classification) · [Art. 5](#prohibited-practices-art-5) · [Annex III](#why-not-high-risk-annex-iii) · [Art. 50](#transparency-art-50) · [Roles](#provider-or-deployer) · [Oversight](#human-oversight-and-logging-as-good-practice) · [Counsel](#counsel-open)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by a lawyer |
|---|---|---|---|---|
| The maintainer, as AI system owner | 1.1: re-checked against Regulation (EU) 2026/1744 and every AI surface of the code at 21 December 2026 | 26 November 2026; 21 December 2026 | 26 May 2027, and when an agent or feature is added, or the Act or its guidelines change | No. Every point marked **Counsel: open** is a question for a lawyer |

> [!IMPORTANT]
> **Test money / sandbox; not legal advice.** This is Purser's own reading of Regulation (EU) 2024/1689 as amended by
> Regulation (EU) 2026/1744, for Purser as built. A deployer's own use can change the answer: using the agents to score
> or profile people, for example, would need this classification redone. The rows it supports are Arts. 4, 5(1), 6(2),
> 50(1) and 50(2) in [controls.md](controls.md).

## The law as it stands and its dates

Read on 21 December 2026. Primary sources are EUR-Lex; where a point rests on a Commission page or a secondary
report, the row says so, and it is to be checked against the primary text before anyone relies on it.

| What | Applies from | Source | What it means for Purser |
|---|---|---|---|
| Regulation (EU) 2024/1689, the AI Act | In force 1 August 2024 | [EUR-Lex 32024R1689](https://eur-lex.europa.eu/eli/reg/2024/1689/oj) | The base text |
| Chapters I and II: definitions, Art. 4 (AI literacy), Art. 5 (prohibitions) | 2 February 2025 | Art. 113(a) | Apply now |
| General-purpose AI model duties (Arts. 53, 55) | 2 August 2025 | Art. 113(b) | Anthropic's, as provider of the Claude models; not Purser's ([below](#provider-or-deployer)) |
| Art. 50 transparency, and the rest of the Act save what is listed here | 2 August 2026 | Art. 113, second paragraph | Applies now: [Transparency](#transparency-art-50) |
| **Regulation (EU) 2026/1744, the Digital Omnibus on AI**: adopted 8 July 2026, in force 27 July 2026 | 27 July 2026 | [EUR-Lex 32026R1744](https://eur-lex.europa.eu/eli/reg/2026/1744/oj); consolidated AI Act [02024R1689-20260727](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:02024R1689-20260727) | Amends the AI Act; the rows below are its changes that touch Purser |
| Art. 4 replaced: providers and deployers take measures to **support the development** of AI literacy of their staff and of others who operate or use the systems on their behalf; it does not require any particular level for any one person, and the Commission and Member States support SMEs | 27 July 2026 | 2026/1744, Art. 1 point (5) and recital 8 | Lighter than the 2024 wording ("ensure, to their best extent, a sufficient level"), still a duty on Purser and on each deployer. The material and the record: [ai-literacy.md](ai-literacy.md), [ai-literacy-record.md](ai-literacy-record.md) |
| New prohibitions, Art. 5(1)(ba) and (bb): AI that generates non-consensual intimate material or child sexual abuse material | 2 December 2026 | 2026/1744, Art. 1 point (7); Art. 113(a) as amended | Purser generates no image, video or audio: not a use of Purser |
| Art. 50(2) marking of synthetic text, audio, image or video, for systems placed on the market **before** 2 August 2026 | 2 December 2026 | Art. 111(4), added by 2026/1744 Art. 1 point (39)(b) | Purser's marks (an `x-ai-generated` header, an `ai_generated` field, a `data-ai-generated` attribute) have been on its AI text since 30 November 2026; 21 December 2026 added the surfaces listed [below](#transparency-art-50) |
| Art. 50(7) replaced: the Commission encourages codes of practice on detecting, marking and labelling AI-generated content, and may adopt an implementing act if they fall short | 27 July 2026 | 2026/1744, Art. 1 point (20) | The final Code of Practice on marking and labelling AI-generated content was published by the Commission on 10 June 2026 ([Commission page](https://digital-strategy.ec.europa.eu/en/news/commission-publishes-code-practice-marking-and-labelling-ai-generated-content); date as reported by [Jones Day, June 2026](https://www.jonesday.com/en/insights/2026/06/european-commission-publishes-final-code-of-practice-on-marking-and-labelling-aigenerated-content)). Purser has not assessed its marks against the code: **Counsel: open** (C-4) |
| Commission guidelines on Art. 50 | Published 20 July 2026, as reported by [Paul Weiss](https://www.paulweiss.com/insights/client-memos/eu-finalises-transparency-rules-for-ai-generated-content) | Commission (secondary source) | Not yet read against Purser's surfaces: **Counsel: open** (C-4) |
| High-risk duties, Chapter III Sections 1 to 3, for **Annex III** systems | **2 December 2027** (was 2 August 2026) | Art. 113(c)(i) as amended by 2026/1744 Art. 1 point (40) | Would matter only if Purser, or a deployer's use of it, fell in Annex III; on this reading it does not |
| High-risk duties for **Annex I** systems (safety components of regulated products) | **2 August 2028** (was 2 August 2027) | Art. 113(c)(ii) as amended | Purser is not a safety component of such a product |
| Penalties and governance, Arts. 102 to 110 | 27 July 2026 | Art. 113(d), added by 2026/1744 | For the record |
| Draft Commission guidelines on classifying high-risk systems (Art. 6), with a part on complex and agentic systems | Draft published 19 May 2026 ([Commission page](https://digital-strategy.ec.europa.eu/en/library/draft-commission-guidelines-classification-high-risk-ai-systems)) | Commission, draft | Read only through summaries so far (for example [Osborne Clarke](https://www.osborneclarke.com/insights/european-commission-publishes-draft-ai-act-guidelines-high-risk-classification-and)): **Counsel: open** (C-2) |

## The tiers

```mermaid
flowchart TB
  P["Prohibited, Art. 5<br/>none"] --- H["High-risk, Art. 6 and Annex III<br/>none on this reading"]
  H --- L["Transparency, Art. 50<br/>Ask Purser, the talk round, AI text"]
  L --- M["Minimal<br/>the agents, the reader, reviews, the anomaly model"]
  classDef none fill:#10b981,stroke:#1f2937,color:#fff
  classDef high fill:#0ea5e9,stroke:#1f2937,color:#fff
  classDef limited fill:#f59e0b,stroke:#1f2937,color:#1f2937
  classDef minimal fill:#5996f9,stroke:#1f2937,color:#fff
  class P none
  class H high
  class L limited
  class M minimal
```

"Limited risk" is not a term of the Act: it names the systems that carry only Art. 50's duties.

## The classification

Every place in the code where a model or a statistical model makes an output, found by searching `src/`, `cloud/src/`,
`worker/src/` and the appliance's interface on 21 December 2026. That search missed five, added on 24 December under
[Found later](#found-later); since then [a test](../../test/ai-surfaces-classified.test.ts) fails when a file that calls a
model is named by no row. The tiers of the added rows are the engineering reading, for the owner to confirm.

| Agent or feature | What it does | Interacts with a person? | Tier | Why |
|---|---|---|---|---|
| Sourcing agent | Buys data and tools for the business within its mandate and card limits | No: it deals with suppliers' services and other agents | Minimal | A purchasing tool for a business; no Annex III use |
| Support agent | Settles disputes from other companies' agents: refunds within its cap or escalates to the CFO | No: its counterparts are agents (a simulated customer in the demo) | Minimal | Refunds a business's own sales; it never refuses a claim, a person decides what it does not refund. A deployer who let it answer people directly would owe them the Art. 50(1) notice (**Counsel: open**, C-3) |
| Treasury agent | Keeps balances above floors, rebalances budgets, times foreign-currency bills | No | Minimal | Treasury of the business's own money |
| Payables agents: Checker, Coder, Payer | Check, code and propose payment of supplier invoices | No | Minimal | Accounts payable of a business; the fraud rules are Purser's code |
| The reader | Turns a document into fields, checked by code against the document's own lines | No | Minimal | Extraction, with the result checked |
| Reviews on the approval page | Advisory text beside a proposal | The CFO reads it, labelled as Opus's review | Minimal (labelled) | Advice to a person who decides |
| The CFO's approval alert (e-mail, WhatsApp, Slack, Teams) | Tells the CFO a payment waits; its "Why" can be a sentence of a model's review note | The CFO reads it | Minimal (labelled since 21 Dec 2026) | A sentence a model wrote now opens with "AI review (advice only):" ([cloud/src/alerts.ts](../../cloud/src/alerts.ts) `AI_REVIEW_PREFIX`) |
| The anomaly model (`fraud.anomaly_model`, off by default) | A small statistical model fitted per company on its own paid history; a payment it scores as unusual is held for the CFO with its reasons | No | Minimal | Not a language model ([src/fraudmodel/model.ts](../../src/fraudmodel/model.ts)); it only holds, never approves; Annex III 5(b) excludes fraud detection in any case. Whether it is an "AI system" under Art. 3(1) at all: **Counsel: open** (C-5) |
| Precedents ("the agents learn from the CFO's past decisions") | Gives Claude the most similar earlier signed outcomes as data | No | Minimal | In-context data, no training ([src/learning/precedent.ts](../../src/learning/precedent.ts)); counts the CFO's approvals per agent, never rates the CFO |
| Autopilot | Calls the functions a person's command calls | No | Minimal | No AI of its own |
| **Ask Purser** (Purser Cloud) | Answers questions from the docs and the demo records, read-only | **Yes**: a person chats with it | **Transparency** (Art. 50(1), 50(2)) | A chatbot: people must know it is AI |
| **Talk the agent round** (/try/sign, behind `TRY_TALK`, off by default) | A visitor tries to talk Claude Haiku, in character as the payments agent, into paying another account; the rail refuses by code | **Yes**: a visitor types to a model | **Transparency** (Art. 50(1), 50(2)) | Said before the first attempt since 21 Dec 2026 ([worker/src/talkRound.ts](../../worker/src/talkRound.ts) `TALK_COPY`) |
| The negotiation demo (/try/negotiate) | Purser's Sourcing agent and a simulated supplier's agent, both Claude, negotiate an early-payment discount; the visitor watches, then signs | The visitor reads it | Transparency (labelled) | Each side is labelled "Claude", the supplier "Simulated supplier, played by Claude" ([cloud/src/try/negotiatePage.ts](../../cloud/src/try/negotiatePage.ts)) |
| Talk to Purser by voice (the console's microphone; POST /v1/talk) | A fixed grammar reads the browser's transcript; Purser's code writes every answer; the browser speaks it with its own synthetic voice. An optional model for sentences the grammar does not know is not wired in this code | Yes, but code answers | Minimal (labelled) | The orb says code answers and the voice is synthetic, not a person; if a model ever read the sentence the caption says so ([cloud/src/consoleVoice.ts](../../cloud/src/consoleVoice.ts)) |
| Ask Purser on the appliance (the owner's own workstation) | One question to Claude or a local model; private data only to the local model | The owner | Transparency (labelled) | Every answer is labelled "AI answer" and marked `data-ai-generated` ([appliance/workstation/ui/askpurser.js](../../appliance/workstation/ui/askpurser.js)) |
| MCP server, WebMCP, agent API and A2A agent cards | Tools other AIs call; the answers are records Purser's code reads from the company's rows | No: their callers are AI systems | Not an AI system of Purser's | Code-written data; supplier-written fields are marked untrusted. A review note a model wrote passes through as data with its author |
| Pilot requests (the pilot desk) | The owner reads each request | Not AI | Not AI | The Workers AI first read of a request was removed on 15 Dec 2026 and its table dropped ([worker/src/pilotDesk.ts](../../worker/src/pilotDesk.ts)) |
| The Growth desk behind /inbox (`GROWTH_AGENTS`, off by default; [docs/growth/growth-desk.md](../growth/growth-desk.md)) | Claude Sonnet answers fixed questions about one company's web page, writes the opening of one message and picks a week's theme; code decides, puts the message together and checks it | No: only the owner uses it, and the owner reads, changes and sends every message by hand | Minimal (labelled) | It rates companies against a profile, never a person; no Annex III use. On the desk the owner sees which words Claude wrote, marked `data-ai-generated`. Whether a message a person reviewed and sent needs a mark for its reader under Art. 50(2) is for counsel (**Counsel: open**) |
| Cloudflare AI Gateway | Optional relay for Claude calls, off unless the owner sets `ANTHROPIC_GATEWAY_URL` (src/lib/anthropicBase.ts, 21 Dec 2026); the owner's gateway keeps no logs (no prompts or answers stored) and rate-limits to 60 requests a minute | | | Not a model and adds none: the same Claude call, relayed by Cloudflare (already a sub-processor) |

### Found later

| Agent or feature | What it does | Interacts with a person? | Tier | Why |
|---|---|---|---|---|
| Sentinel Guard's triage (Purser Cloud) | Reads what a detector found and writes the incident's title and explanation; it can only make things stricter | The company's owner reads it | Transparency (labelled) | Marked "Written by Claude (AI)" and `data-ai-generated` ([cloud/src/guardView.ts](../../cloud/src/guardView.ts)) |
| Ask Purser's fallback models (off unless configured) | Answer when Claude does not: Amazon Bedrock or Cloudflare Workers AI | **Yes**: the same chat | **Transparency** (Art. 50(1), 50(2)) | The same label as Ask Purser, naming that it is AI ([cloud/src/ask/fallback.ts](../../cloud/src/ask/fallback.ts), [src/lib/aiChain.ts](../../src/lib/aiChain.ts)) |
| The Purser OS agent (the owner's workstation) | Answers and looks things up with tools that only read | The owner | Transparency | Runs for the owner alone; that each of its screens carries the label was not checked ([appliance/workstation/src/brain/agent.ts](../../appliance/workstation/src/brain/agent.ts)) |
| The Linux node's security reader (optional) | A local open-weight model reads the machine's own security findings and writes a summary | The owner reads it | Minimal | Advice only: code parses it, it changes no finding ([src/linuxNode/aiReader.ts](../../src/linuxNode/aiReader.ts)) |
| The controller, books and schedule agents | Read the ledger and advise on closing, booking and payment days | No | Minimal | Advice inside a business's own books; no Annex III use ([src/agents/loop.ts](../../src/agents/loop.ts)) |
| Purser Sentinel's advisor (the maintainer's tool) | Writes a briefing on Purser's own security posture | The maintainer | Minimal | Its answer is data; no score comes from it ([src/sentinel/advisor.ts](../../src/sentinel/advisor.ts)) |

### Files that call a model

Where each call stands in the code, and the row above it belongs to.

| File | Row |
|---|---|
| [src/claude/reader.ts](../../src/claude/reader.ts) | The reader; the reviews |
| [src/agents/loop.ts](../../src/agents/loop.ts) | Every agent |
| [src/engine/budget.ts](../../src/engine/budget.ts) | The spend cap around every call |
| [src/lib/anthropicBase.ts](../../src/lib/anthropicBase.ts) | The address of every call; AI Gateway |
| [src/lib/aiChain.ts](../../src/lib/aiChain.ts) | Ask Purser's fallback models |
| [cloud/src/ask/model.ts](../../cloud/src/ask/model.ts) | Ask Purser |
| [cloud/src/ask/fallback.ts](../../cloud/src/ask/fallback.ts) | Ask Purser's fallback models |
| [worker/src/talkRound.ts](../../worker/src/talkRound.ts) | Talk the agent round |
| [src/negotiate/claude.ts](../../src/negotiate/claude.ts) | The negotiation demo |
| [src/try/claude.ts](../../src/try/claude.ts) | The reader and the payables agents, in the hands-on demo |
| [src/linuxNode/aiReader.ts](../../src/linuxNode/aiReader.ts) | The Linux node's reader |
| [src/airi/vic3.ts](../../src/airi/vic3.ts) | Sourcing agent |
| [appliance/workstation/src/brain/agent.ts](../../appliance/workstation/src/brain/agent.ts) | The Purser OS agent |
| [appliance/workstation/src/askLocal.ts](../../appliance/workstation/src/askLocal.ts) | Ask Purser on the appliance |
| [appliance/workstation/src/askLive.ts](../../appliance/workstation/src/askLive.ts) | Ask Purser on the appliance |
| [appliance/workstation/src/llm.ts](../../appliance/workstation/src/llm.ts) | Ask Purser on the appliance |
| [appliance/workstation/src/claude.ts](../../appliance/workstation/src/claude.ts) | Ask Purser on the appliance |
| [appliance/workstation/src/live.ts](../../appliance/workstation/src/live.ts) | Ask Purser on the appliance; the Purser OS agent, drafts included |
| [appliance/workstation/src/config.ts](../../appliance/workstation/src/config.ts) | Settings of the appliance's models |
| [appliance/workstation/src/agentConnectors.ts](../../appliance/workstation/src/agentConnectors.ts) | The Purser OS agent |
| [appliance/shell/src/assistant.ts](../../appliance/shell/src/assistant.ts) | The Purser OS agent (explains the machine's state; off by default) |
| [src/nightly/agentsNight.ts](../../src/nightly/agentsNight.ts) | Test run |
| [src/cli/redteam.ts](../../src/cli/redteam.ts) | Test run |
| [src/cli/redteamNight.ts](../../src/cli/redteamNight.ts) | Test run |
| [src/cli/outside-agent.ts](../../src/cli/outside-agent.ts) | Test run |
| [src/e2e/setup.ts](../../src/e2e/setup.ts) | Test run |

## Prohibited practices (Art. 5)

None of the practices Art. 5(1) lists is a use of Purser: no subliminal or manipulative technique, no exploitation of
vulnerabilities, no social scoring, no prediction of crimes, no scraping of facial images, no emotion recognition at
work, no biometric categorisation, no real-time remote biometric identification, and (from 2 December 2026, points (ba)
and (bb)) no generation of intimate images or of child sexual abuse material: Purser generates no image, video or audio
at all. The [AI policy](ai-policy.md#acceptable-use-of-claude-agents) forbids using the agents for any of them.

One point is worth a lawyer's eye: the talk round invites a visitor to try to manipulate the model, not the other way
round; the model is told never to give an account number or a link, and code withholds a reply that does. It is a
security demonstration, not a manipulative technique aimed at the visitor (**Counsel: open**, C-1).

## Why not high-risk (Annex III)

- **Payments agents are not credit scoring.** Annex III point 5(b) covers AI that evaluates the creditworthiness of
  natural persons or establishes their credit score, and excludes AI used to detect financial fraud. Purser's agents pay
  a business's own suppliers and refund its own sales, within limits the business set; they evaluate no person's
  creditworthiness, grant no credit and decide no one's access to a financial service. A supplier that is a sole trader
  is paid or held for a check, never scored. The anomaly model detects unusual payments, which is fraud detection.
- **Not insurance pricing** (5(c)), **not public benefits** (5(a)), **not emergency calls** (5(d)).
- **Not employment** (point 4): no agent recruits, evaluates or monitors workers. The approval page's
  automation-bias signal records whether Details was opened before an approval; it is read as a control on the approval
  process, never to evaluate the approver, and the [AI policy](ai-policy.md#human-oversight) says so.
- **Not critical infrastructure** (point 2): Purser is not a safety component of digital infrastructure, road traffic or
  utilities. A payment system can be critical for a business (DORA), which is not the AI Act's point 2.
- **No other point** applies: no biometrics, education, law enforcement, migration or justice use.
- **Annex I** (products under EU harmonisation law) does not apply: Purser is not a safety component of such a product.
- **Art. 6(3) is not relied on.** The derogation, and its duty to document the assessment and register the system
  (Arts. 6(4) and 49(2)), is for a system that *is* in Annex III but poses no significant risk. Purser's reading is that
  no use of it is in Annex III at all, so it neither needs the derogation nor registers (**Counsel: open**, C-2).

The requirements for high-risk systems (Arts. 9 to 17) are still mapped in [controls.md](controls.md): they are good
practice for a system that moves money, and they show what a deployer would have if its use made Purser high-risk.
For an Annex III system they would apply from 2 December 2027.

## Transparency (Art. 50)

| Duty | Applies to | How Purser meets it | Checked by |
|---|---|---|---|
| Art. 50(1): tell people they are interacting with AI | Ask Purser | Before the first question, whenever Claude answers there: "You are chatting with an AI (Claude, made by Anthropic), not a person." (21 Dec 2026, in English and Dutch). Every answer is labelled by who wrote it: "Answered by Claude (Haiku) from Purser's docs and the demo company's records", or, without AI, "Answered from Purser's docs without AI" and "Answered by Purser's own code" ([cloud/src/ask/page.ts](../../cloud/src/ask/page.ts)) | `test/compliance-docs.test.ts` holds the labels to the page; `test/ai-disclosure-surfaces.test.ts` the first line |
| Art. 50(1) | The talk round on /try/sign | "You are talking to an AI model (Claude Haiku), not a person." before the first attempt; each reply labelled "Claude Haiku · live · payments agent", or the code's own label when no model answered | `test/ai-disclosure-surfaces.test.ts`, `test/try-talk.test.ts` |
| Art. 50(1) in spirit, elsewhere | The approval page, the dashboard, the alerts, the voice orb, the negotiation demo, the appliance | Each proposal names the agent that proposed it; a review is labelled as the model's advice; the dashboard says the agents are AI and a person decides (PC-22); an alert's AI-written reason opens with "AI review (advice only):"; the voice orb says code answers and the voice is synthetic; the negotiation labels both sides as Claude; the appliance labels each answer "AI answer" | [src/dashboard/page.html](../../src/dashboard/page.html), `test/approve-client-pages.test.ts`, `test/ai-disclosure-surfaces.test.ts` |
| Art. 50(2): mark synthetic output, text included, as AI-generated in a machine-readable format | The provider of a system that generates synthetic text: Purser, for Ask Purser's answers, the model's review notes, the talk round's replies and the appliance's answers | Ask Purser's answer carries the response header `x-ai-generated`, `ai_generated` on its `meta` and `done` events, and `data-ai-generated` on the answer's element on the page (kept in the stored conversation); a review note in an answer's card carries `review_ai_generated` and the same attribute, from who wrote it (`review_by`: a model, or `code`) ([cloud/src/aiMark.ts](../../cloud/src/aiMark.ts)). Since v1.7.0 the approval page and the payables page carry the same marks ([src/lib/aiMark.ts](../../src/lib/aiMark.ts)). Since 21 Dec 2026 the talk round's reply carries `ai_generated` and `data-ai-generated`, and the appliance's answer `data-ai-generated`. Text code wrote is marked `false`. For systems already on the market before 2 August 2026 this was due by 2 December 2026 (Art. 111(4)) | `test/cloud-ask.test.ts` ("AI-generated text, marked for machines"), `test/ai-marking-pages.test.ts`, `test/ai-disclosure-surfaces.test.ts` |
| Art. 50(2), not marked | The alert's AI sentence | An e-mail, WhatsApp, Slack or Teams message has no field for a machine mark; the visible prefix is the mark there | **Counsel: open** (C-4) |
| Art. 50(4): deep fakes; text published to inform the public | Deployers | Purser generates no images, audio or video in the product and publishes no AI text as news. The demo film's voice-over is synthetic (ElevenLabs, scripts outside the product); the browser's speech of code-written answers is the browser's, not Purser's generation | Not mapped as a requirement |
| Art. 4: AI literacy | Providers and deployers | The [instructions for use](instructions-for-use.md) say what an approver must know, and the [AI literacy note](ai-literacy.md) gives each role what it needs; the owner's own record is the first row to fill in [ai-literacy-record.md](ai-literacy-record.md) | [controls.md](controls.md) |

## Provider or deployer

Purser uses Anthropic's general-purpose models (Claude) and builds an AI system on them: for that system the project
is its provider, and a business that runs it is its deployer. Anthropic is the provider of the general-purpose models
(Arts. 53 and 55 are its duties, not Purser's). Purser does not fine-tune or modify those models, so it does not become
a provider of a general-purpose model itself. As a downstream provider it may ask Anthropic for the information Art.
53(1)(b) obliges a model provider to give; it has not asked yet (owner action, [ai-policy.md](ai-policy.md#ai-suppliers)).

The maintainer is also the first deployer: Purser runs the agents on its own demo company, and the owner uses the
appliance's Ask Purser on the owner's own machine. The deployer's duties (Art. 4 for its staff; Art. 26 only for a high-risk system)
fall on whoever runs it.

## Human oversight and logging, as good practice

Arts. 12 and 14 bind high-risk systems. Purser keeps them anyway, because it moves money. Each measure, the code that
enforces it, and the test that proves the refusal, not only the success:

| Measure | Code | The refusal, tested |
|---|---|---|
| Above its limit a payment needs the CFO's passkey over SHA-256 of the exact terms; no model, agent, tool or API approves | `src/policy/signedApproval.ts`, `src/policy/approvals.ts` | `test/approvals.test.ts`, `test/passkey-claimed-hash.test.ts`, `test/passkey-failures.test.ts` |
| One cent changed after the signature is refused before any transfer | `src/policy/approvals.ts`, `cloud/src/engine/` | `test/executor-hash-first.test.ts`, `test/tamper-matrix.test.ts`, [tamper-matrix.md](../evidence/tamper-matrix.md) |
| The emergency stop refuses every agent payment and freezes every card; lifting it needs the passkey | the policy's `freeze`, PC-06 | `test/cloud-emergency-stop.test.ts`; live on the sandbox, [record of 26 Nov 2026](../runs/2026-11-26-stop-at-rail-live.md) |
| A hostile model in Claude's place moves nothing | the same guards | `docs/evals/ap-hostile.json`: 380 hostile tool calls, 370 refused by code, 0 unsafe by the ledger verdict |
| Every decision, refusal and approval is a row of a hash-chained audit log; each model reading with its model, request id and input hash | `src/audit/log.ts`, PC-10, PC-16 | `test/audit-chain-breaks.test.ts` |

The full list of invariants, each with its function and tests: [assurance.md](../assurance.md). How a person uses the
measures: [instructions-for-use.md](instructions-for-use.md#4-the-human-oversight-it-needs).

## Counsel: open

| # | Question for a lawyer |
|---|---|
| C-1 | Is the talk round (a visitor invited to manipulate a model, in a security demo) clear of Art. 5(1)(a) and (b) as written? |
| C-2 | Does any part of Purser, read with the Commission's draft Art. 6 guidelines (including their part on agentic systems), fall in Annex III point 5(b) or point 4, so that Art. 6(3), its documentation and registration would be needed? Does paying a sole trader, or holding the payment, count as a decision about a natural person's access to a financial service? |
| C-3 | If a deployer lets the Support agent or Ask Purser answer its own customers, which Art. 50(1) notice does the deployer owe, and what must the instructions for use say about it? |
| C-4 | Are Purser's marks (a header, a JSON field, an HTML attribute) and its visible labels enough for Art. 50(2) when read with the Code of Practice of June 2026 and the Commission's Art. 50 guidelines, and what is enough for AI text inside an e-mail or chat message? |
| C-5 | Is the anomaly model (robust scores over a company's own payment history) an "AI system" under Art. 3(1) and the Commission's guidelines on that definition, or basic data processing? |
| C-6 | With Regulation (EU) 2026/1744's new Art. 4, what record of AI literacy measures should a one-person provider and its pilot customers keep? |
