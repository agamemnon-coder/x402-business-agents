# AI provenance: what ran, signed by the agent that ran it

**Status, 4 Dec 2026.** Built and tested on the runner: every AI output that shapes a payment (the Reader's reading of
the invoice, the Checker's decision, the Payer's proposal) is recorded as a provenance record signed with that agent's
own hybrid identity key, chained, written into the audit chain and carried in the proof bundle; a verifier checks a
payment's full AI provenance (`npm run verify-ai-provenance`). Code: `src/provenance/ai.ts` (recording),
`src/provenance/aiRecords.ts` (the record, the chain, the reads), `src/provenance/aiPins.ts` (the pinned config),
`src/provenance/aiVerify.ts` (the checks), `src/cli/verifyAiProvenance.ts`. Tests: `test/ai-provenance.test.ts`.
Test money only.

**Provenance proves what ran. It does not make a model's output trustworthy.** A record shows which agent, which model,
which prompt and which document produced an output, and that nobody changed the record since. It says nothing about
whether the output is right. A model that read a forged invoice faithfully, or that was misled by text inside it, leaves
a perfectly valid record. Code still decides (invariant 6): the reading passes `readingCheck` or is not used; the
Checker's decision goes through `enforce`, where any finding of code's own checks that stops payment holds the invoice
whatever the model said; the Payer's proposal goes through `enforceProposal`; and above the limit the CFO's passkey signs
the exact terms. Nothing in this page changes any of those decisions, and the verifier never approves anything.

## The record

One record per AI step, signed with the agent's hybrid identity key ([agent-identity.md](agent-identity.md#hybrid-keys-ed25519--ml-dsa)):
Ed25519 and ML-DSA-65, each over `context ‖ 0x00 ‖ JCS(envelope)`, ML-DSA with the context as its FIPS 204 context
string, and both must verify. The context is `purser.ai-provenance/v1`, a new context of the existing construction
(`AGENT_CONTEXT.provenance`), not a new signature format: a leg signed as a request, an offer or a rotation never
verifies as a provenance record, and the reverse.

| Field | What it names |
|---|---|
| `agent`, `key_id`, `suite`, `tenant` | Which agent (`reader`, `checker`, `payer`), its key (whose `aik2_` id binds both halves, the company and the agent), the company |
| `step`, `invoice_id` | Which AI step, for which invoice |
| `model` | The model that answered, as the API named it |
| `template` | `{ id, sha256 }`: the template's id and the SHA-256 of its text (the system prompt, and the reader's fixed instruction) |
| `prompt_sha256` | SHA-256 of the exact prompt sent (the template filled with this case) |
| `input_sha256` | SHA-256 of the untrusted document as stored (`ap_documents`) |
| `output_sha256` | SHA-256 of the output's JCS (the reading, the decision, the proposal); the output itself stays in its own row |
| `run_id` | The agent run's id in its `agent.run` row |
| `at`, `seq`, `prev_sha256` | When; the record's place in the company's provenance chain, each naming the hash of the one before |

Each record is also written into the hash-chained audit log as `ai.provenance`, with its hash, so the audit chain
covers it, and a payment's proof bundle carries its records and the public keys that signed them (`ai_provenance`),
under Purser's countersignature like the rest of the file.

**When a record is written.** The Reader: when Claude's reading is used (it passed `readingCheck`); a reading the
parser made is no AI step. The Checker and the Payer: when their decision row says Claude decided (`source: claude`);
code's fallback is no AI step. The agent's key is the one the runner holds, else a new hybrid key issued for it (its
public halves in the ledger, like any principal's). A step whose record cannot be signed with a hybrid key (no ML-DSA in
the runtime, no stored document to trace it to) is not recorded, and that is audited (`ai.provenance_unsigned`):
recording never changes what the step decided, and never throws into the payables code. The verifier then refuses that
step as unrecorded.

**The pinned config** (`aiProvenancePins`): for each step, the agent whose key must sign it, the model the code
configures (`MODELS.act` for the Reader, `CHECKER_MODEL`, `PAYER_MODEL`), and the template's id and hash worked out from
the same constants the agents send. A record that names another model or another template than this commit's code is
refused.

## The verifier

`npm run verify-ai-provenance -- <proposal id>` on the runner's ledger, or `-- --bundle <proof bundle> [--document
<file>]`. For the payment's invoice, it lists the AI steps the ledger shows (a Claude reading, a Claude decision, a
Claude proposal) and checks every record whose input is the invoice's document:

| Refusal | Code |
|---|---|
| An AI step the ledger shows has no record | `missing_record` |
| The record's model is not the pinned one for its step | `model_mismatch` |
| The template's hash is not this code's | `template_mismatch` |
| The input hash is not SHA-256 of the stored document, or not this payment's document | `input_hash_mismatch` |
| Signed by another agent's key, or the step named as another agent's | `wrong_agent` |
| Signed by a key of another company, or naming another company | `wrong_tenant` |
| A key the ledger does not know; a revoked key | `unknown_key`, `key_revoked` |
| Either signature does not verify (a changed field, a stripped or swapped ML-DSA leg); ML-DSA not loaded (never passed on Ed25519 alone) | `bad_signature`, `malformed`, `pq_unavailable` |
| The record is not in the company's chain, or the chain is out of order | `chain_broken` |
| The record is not in the audit chain | `not_in_audit` |

From a bundle, what the file cannot hold is printed NOT CHECKED, never a pass: the document (unless `--document` is
given; the bundle holds its hash, not its text), the company's whole chain and the audit rows. The bundle's own
signature is `npm run verify-bundle`'s check, and is what makes the keys it carries the company's.

## Ask Purser's answers (X-PLAN-064)

Every live answer of Ask Purser for a signed-in company is recorded in the company's security events (`ask.answer`).
The record holds the model, the SHA-256 of the prompt and tools it ran on, the SHA-256 of the question, and the
SHA-256 of exactly the words shown. The answer's done event carries the same `answer_sha256` and names the record. So
an answer quoted later (in an e-mail, a screenshot, a ticket) can be checked against what Purser recorded: hash the
words, compare. The record is written before the answer counts; if it cannot be written, the answer is taken back.
Tests: `test/ask-company.test.ts`.

Since 25 December `POST /v1/ask/company/check` does the comparing: a signed-in person, or a key that reads, sends the
words, and Purser says whether they are an answer of this company's record, on which model and prompt it was given, and
which signed checkpoint covers it ([`cloud/src/ask/check.ts`](../../cloud/src/ask/check.ts)). The checkpoints over a
company's security events are signed every day with Ed25519 and ML-DSA-65 (`cloud/src/securityCheckpoints.ts`), so a hash
changed later is found. Until the next checkpoint the record itself stands unsigned, and the check says so; the answer
carries a signature of its own (below). The public page's answers leave no record at all; only their own done event names the
hash.

Purser OS's answers (X-591-009, 12 December): every answer of the workstation's Ask and of Purser's agent carries a
record (`appliance/workstation/src/answerProvenance.ts`, `purser.ws-answer-provenance/v1`): the model asked, the model
each request was answered by (a different one is flagged, `model_matches: false`), the SHA-256 of each exact request
body, the SHA-256 of exactly the words shown, and the notes or tools it drew on by id and hash. The record is appended to
the workstation's hybrid-signed, hash-chained audit as an `ai.answer` line whose `params_sha256` is the record's own hash,
so quoted words are checked by hashing them (the words shown, after redaction) and finding that line. Tests:
`test/ws-answer-provenance.test.ts`, `test/os-answer-provenance.test.ts`.

## The AI bill of materials

`npm run ai-bom` writes [`ai-bom.json`](ai-bom.json) (X-591-016). It lists:

- every Claude model Purser may name, the evaluated ones and which role runs on which;
- the model behind Ask Purser;
- every other place a model is used, with its file and when it is on: Sentinel Guard's triage, the demos, the Growth desk, the two fallbacks, the workstation;
- the local open-weight models by the exact file: repository, commit, size and SHA-256;
- the SHA-256 of the evaluation manifest those were measured in;
- the recorded retirements;
- every AI package in the lockfiles (`@anthropic-ai/*`, `@modelcontextprotocol/sdk`), with its version, its registry URL and the registry's sha512 integrity.

`test/ai-bom.test.ts` holds the committed file to the code and the lockfiles, so a model or a package that changes without a new record fails CI.

The registry's signatures, since 12 December: `npm run ai-bom:signatures -- --write` (with the network) fetches the
registry's keys and each AI package version's signatures, verifies them (ECDSA P-256 over `name@version:integrity`, as
`npm audit signatures` does; `src/lib/npmSignature.ts`) and records the keys, the signatures and the result in
[`ai-bom-signatures.json`](ai-bom-signatures.json). `test/ai-bom-signatures.test.ts` verifies every recorded signature
again offline and fails when a package of the AI-BOM has no record at its version and integrity, so a bump needs a fresh
verification. The registry's provenance attestations (Sigstore) are not checked here.

## Threat model

**What it gives.** After the fact, anyone with the ledger (or the bundle and the document) can tell which agent's key,
model, template and input produced each AI output behind a payment, and that none of it was changed later:

- a **model swapped by configuration** (an old, unevaluated or attacker-chosen model id) is visible: the record names
  the model that answered, and it must be the pinned one (`model_mismatch`). The runtime already refuses an unlisted
  model before the call (`modelRefused`, `src/claude/models.ts`); this makes it checkable afterwards;
- a **prompt or template changed** outside a reviewed commit is visible (`template_mismatch`);
- **an output attributed to the wrong document** (a decision made on one invoice and filed against another), or a
  stored document **replaced after it was read**, is visible (`input_hash_mismatch`);
- a record **forged or edited** by someone who can write the ledger but does not hold the agent's private key does not
  verify (`bad_signature`); one **signed with another agent's or another company's key** is refused (`wrong_agent`,
  `wrong_tenant`); one **dropped** is missing (`missing_record`, and the audit chain and the provenance chain both
  name every record, `chain_broken`, `not_in_audit`);
- both halves are checked, so a quantum computer that breaks Ed25519 alone does not forge a record.

**What it does not give.**

- **Trustworthy output.** A valid record of a wrong answer is still a wrong answer. Prompt injection inside an invoice
  is recorded faithfully. Code's checks, the enforce step and the CFO's passkey decide; provenance only records.
- **Protection from the runner itself.** The agent keys live in the runner's process (as every agent identity key
  does). Whoever controls the runner's memory can sign a record for anything. The measured engine
  ([confidential-engine.md](confidential-engine.md)) is the answer to the host; the provenance keys are not yet held
  inside it.
- **What the model provider did.** The model id is what the API said answered; a provider that served another model
  under that name is not caught here. Anthropic's request ids are kept in the `agent.run` rows beside it.
- **The prompt's content.** Only hashes are kept in the record: the template's text is in the code at that commit, the
  case prompt is not stored, so `prompt_sha256` proves sameness when someone has the prompt, not what it said.
- **The cloud engine.** Purser Cloud's engine does not load the signing code (as for agent identity: Worker size), so
  it records no provenance; the verifier refuses an AI step made there as unrecorded. Scanned invoices
  (`claude-scan:`) are not recorded yet either, and are refused the same way (`reader.scan`).
- **The Coder** codes the books, not the payment; its output is not recorded here.

## Not done

- Recording in Purser Cloud's engine and for scanned invoices (above).
- The provenance keys inside the measured engine's confidential VM.
- A page on `/verify` for the `ai_provenance` part of a bundle (the command line checks it today).
- Storing the case prompts themselves (sealed), so a record's `prompt_sha256` can be opened to an auditor.

## An answer of Ask Purser, signed when it is given

Since 26 December each live answer to a signed-in company carries a signature of its own (`cloud/src/ask/audit.ts
signAnswer`): over the SHA-256 of the words, the record's id, the model, the prompt's SHA-256 and the time, with the
company's export key, Ed25519 and ML-DSA-65. The words are not in it. It goes along with the answer; `POST
/v1/ask/company/check` with `{ text, signed }` says whether this company's own key made it over exactly these words, beside
whether the words are on the company's record and which signed checkpoint covers them. In the pilot desk, "Did Purser say
this?" checks pasted words, also those of an answer Purser's code gave without a model (these are on the record with their
hash, and carry no signature of their own). Without the key the answer is given all the same, and marked unsigned. A yes says that the
answer was given, never that it is right.

## A source must hold what the sentence says

A sentence that cites a source is looked up in it by code, with no model (`cloud/src/ask/claims.ts`, since 26 December):
its figures, its names, whether it says yes or no the way the source does, and at least part of its main words. If one is
not there, the sentence goes; when nothing is left, Ask says that it does not know. The names are looked for in records
too; the other two only in the docs' passages, and only in the source's own language.

`docs/evals/ask-claims.json` holds sentences with a true source under them, good and false, and the score of each round.
On the round written after the check was finished it caught 10 of 12 false sentences and took none of 12 good ones away.
These are small, made-up sets: they say nothing of how often a live model writes such a sentence. A false sentence made of
the source's own words, or a strange name that begins the sentence, can pass. The answer shows its sources for that reason.
