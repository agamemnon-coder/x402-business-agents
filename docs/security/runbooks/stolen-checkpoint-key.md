# Runbook: the checkpoint key is stolen

**Signs:** the runner's checkpoint key file (`PURSER_CHECKPOINT_KEY_FILE`) was on a lost or compromised machine, in a
backup or a chat; `npm run verify-audit` reports `rewritten`, `rotated_out_key`, `unknown_key` or `replay`; checkpoints
appear that nobody's runner wrote. Owner of the response: the CFO (stop) and the owner (rotation). Drill:
`npm run gameday -- stolen-checkpoint-key` ([src/gameday/stolenCheckpointKey.ts](../../../src/gameday/stolenCheckpointKey.ts)).

| Step | Who | Target | What |
|---|---|---|---|
| 1. Stop the money | CFO | 15 minutes | Pull the emergency stop: a policy change `freeze on`, signed with the passkey ([docs/runbook.md, The emergency stop](../../runbook.md#the-emergency-stop)). Every agent spend and every create at the bank is refused while it is on. |
| 2. Rotate | owner | 1 hour | On the runner, with the old key still loaded, write a checkpoint that names the new key (`rotate_to`); from then on a checkpoint signed by the old key is refused as `rotated_out_key`. Install the new key file (mode 0600, outside the repository); split it ([recovery-keys.md](../recovery-keys.md)). |
| 3. Check history | owner | 1 hour | `npm run verify-audit` against the anchored heads (Alta testnet) and the last checkpoint you trust: a checkpoint the thief signed before the rotation is caught by the ledger itself (`rewritten`: the head it signed is not the ledger's row) and by the on-chain anchor. |
| 4. Lift the stop | CFO | when 2 and 3 are clean | A second passkey-signed policy change, `freeze off`. |

What the drill checks: the forged checkpoint over a rewritten history is reported (`rewritten`); the CFO's signed stop
is on and an agent spend and a payout create are refused; after the rotation, the stolen key's checkpoint is refused
(`rotated_out_key`) and its earlier fork is refused as a replay.

What it does not cover: a thief who rewrites history *and* the ledger copy you compare against before you notice (the
on-chain anchors are the outside reference); a thief who also holds the CFO's passkey (then see
[lost-passkey.md](lost-passkey.md)).
