# Erasable text beside the audit chain (crypto-shredding)

The runner's audit log is hash-chained and kept seven years with the books ([retention](../compliance/retention.md)):
the database refuses an edit or a delete of a row, and a changed byte breaks the chain. Until 2 December 2026 an
agent's own words (the model's answer, up to 1,200 characters) and a person's own message were written into those rows,
so they could only be kept or deleted with the whole chain. This page says what changed, what did not, and how to check
it. Test data only.

## What it does

Since 2 December 2026, a new audit row keeps these fields **beside** the chain, not in it:

| Event | Field | Whose words |
|---|---|---|
| `agent.run` | `said` | the agent's (the model's) final answer ([src/agents/loop.ts](../../src/agents/loop.ts)) |
| `agent.run` | `replay_prompt` | the first user turn as sent, for `npm run replay-decision` (the Support agent's names the customer); its SHA-256 stays on the chain (`request.prompt_sha256`), and replay says `[erased]` once it is erased |
| `card.decline_met` | `said` | the agent's ([src/agents/declineAgent.ts](../../src/agents/declineAgent.ts)) |
| `dispute.settled_by_agent` | `said` | the Support agent's ([src/agents/supportAgent.ts](../../src/agents/supportAgent.ts), [src/agents/disputeDecision.ts](../../src/agents/disputeDecision.ts)) |
| `agent.message` | `text` | one agent to another ([src/autonomy/bus.ts](../../src/autonomy/bus.ts)) |
| `ask.received` | `message` | the person who asked Purser ([src/agents/askPurser.ts](../../src/agents/askPurser.ts)) |
| `ask.replied` | `reply` | Purser's reply, which may repeat it |

How ([src/audit/seal.ts](../../src/audit/seal.ts), called by `audit()` in [src/audit/log.ts](../../src/audit/log.ts)):

1. The field is redacted and masked as before (no secret, no full account number), then sealed with AES-256-GCM under
   a random 256-bit key: a key of its own record (`rec:<random>`), or of a subject (`person:<id>`, an opaque id, never a
   name) so that everything about that subject is erased together. The key id is bound into the encryption.
2. The sealed bytes (nonce, ciphertext, tag) go to the table `audit_blobs`, the key to `audit_blob_keys`, in the same
   transaction as the row: the blob exists if and only if its row does.
3. The row carries `{"erasable": "<SHA-256 of the sealed bytes>"}` in the field's place, and the chain hashes the row as
   always. The hash is of the ciphertext, not of the text, so it cannot be used to confirm a guess of what was said.

**Erasure** is crypto-shredding: `npm run audit:erase -- --blob <sha256> --by <who asked> --reason <why>` (one text) or
`--key person:<id>` (everything sealed under that subject's key) deletes the key and the blobs, overwriting the freed
pages where SQLite allows (`secure_delete`, then a WAL checkpoint), and appends an `audit.text_erased` row naming the
hashes, who asked and why ([src/audit/erasable.ts](../../src/audit/erasable.ts) `eraseAuditText`). No chain row is
touched, so:

- the chain verifies as before (`verifyAuditChain`, `npm run verify-log`, `npm run verify`, the audit pack, the signed
  checkpoints and receipts all hash the rows as stored, references included);
- the check before money moves (`auditChainRefusal`, [src/audit/intact.ts](../../src/audit/intact.ts)) reads the chain
  only, so an erasure never stops a payment, and a tampered chain still stops every one;
- pages read the text through `readablePayload` and show `[erased]` once it is erased (the dashboard, the agents' traces
  and conversation), `[unreadable]` if a blob was changed or lost.

**Verification** ([src/audit/erasable.ts](../../src/audit/erasable.ts) `verifyErasables`): `npm run verify` prints one
line for the text beside the chain, `npm run verify-log` one per blob. Each blob a row points to is:

| Status | Meaning | Fails the check |
|---|---|---|
| `intact` | its bytes hash to the reference and open under its key | no |
| `erased` | the blob or its key is gone and an `audit.text_erased` row on the chain names its hash | no |
| `tampered` | its bytes do not hash to the reference, or do not open under its key | yes |
| `missing` | gone with no erasure on the chain | yes |

An export (`npm run audit:export`, the audit pack, the sync to Purser Cloud) carries the rows as stored: the reference,
not the text. `npm run verify-log -- --jsonl` notes how many rows point to text an export does not carry.

Tests: [test/audit-erasable.test.ts](../../test/audit-erasable.test.ts) writes, reads back, erases one record and one
subject, checks the chain still verifies and money is not stopped, that the verifier reports `erased`, and that a changed
blob, a blob deleted without an erasure and a changed reference in the chain are each still caught.

## What it does not do

- **Rows written before 2 December 2026 stay as they are.** Their text is on the chain; rewriting history would break
  the chain and the checkpoints that sign it, so it is not done. They are still kept or deleted whole
  ([retention](../compliance/retention.md#how-records-leave)).
- **Other free text stays on the chain**: the short reasons an agent gives in a decision row (`ap.checker_decided`,
  `ap.payer_proposed`, `controller.proposed`, `price_rise.*` and others), the Checker's reason a second time in the row
  that says it ended (`ap.checker_word_ended`), the input an agent gave a tool and the tool's text (`agent.tool`), and
  suppliers' names in payment and invoice rows. Those are the evidence of a money decision kept with the books (GDPR
  Art. 17(3)(b)); moving them off the chain would need each money-path reader checked, and is not done. A supplier's
  contact name was not found in any audit row.
- **Copies made before the erasure.** The keys live in the same SQLite file as the blobs. A backup or copy of the
  ledger taken before an erasure holds the key and the blob until that copy is deleted on its own schedule; keeping the
  keys in a separate key store, so that destroying one key reaches every copy, is planned, not built.
- **Other tables.** `agent_messages` and `dispute_decisions` keep their own copy of the words outside the chain; they
  are ordinary rows, deletable as such, and `audit:erase` does not touch them.
- **Purser Cloud.** Its engine runs the same code over the same schema in a Durable Object per company
  ([cloud/src/engine/hostWorker.ts](../../cloud/src/engine/hostWorker.ts)), so it seals the same fields; no Purser
  Cloud route erases them yet (planned). The rows a runner syncs to Purser Cloud carry the reference only.
