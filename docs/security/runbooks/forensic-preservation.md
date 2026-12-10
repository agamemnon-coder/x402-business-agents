# Runbook: preserving evidence after an incident (P20-026)

1. **Freeze, do not clean.** Pull the emergency stop if money could move; do not delete rows, rotate logs or redeploy
   over the evidence first.
2. **Copy the chains.** Export the audit log, the security log and the key log for the window, with their anchors
   (`npm run audit:report`; Purser Cloud export). They are hash-chained and anchored, so a copy proves itself.
3. **Hash and sign the copy.** SHA-256 of each file into a custody record: who copied, when, from where, the hashes.
4. **Keep the record of custody.** Every later handling (who opened it, why) appended to the custody record; the
   files themselves never edited.
5. **Outside copies.** Axiom (shipped logs, EU) and the witness hold copies Purser cannot change: note their ids.
6. **Redaction** for sharing uses the erasable fields (off-chain), so the chain still verifies after redaction.
