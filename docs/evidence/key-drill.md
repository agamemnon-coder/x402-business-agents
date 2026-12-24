# The key drill

**Passed on 2026-12-24**, on keys made for the run and thrown away. Made by `npm run drill:keys -- record`
([src/ops/keyDrill.ts](../../src/ops/keyDrill.ts)); no key, share or value is in it. For a machine:
[key-drill.json](key-drill.json).

| Step | Result |
|---|---|
| what the company gave is stored sealed, not readable in the table, and opens with the key | pass |
| with another key it does not open | pass |
| a new key is set, the old one kept beside it: everything still opens | pass |
| after the daily job the old key is taken away: everything opens with the new one alone | pass |
| the old key alone opens nothing any more | pass |
| the new key is split in three shares: one share gives nothing back | pass |
| a damaged share is refused | pass |
| the key is lost and two of the three shares bring it back: everything opens again | pass |

Not shown by this drill:

- When any real key was set or last replaced: those days are not written down yet (docs/security/key-management.md, "When each was last set").
- A rotation on the hosted service.
- The other keys: each has its own rotation steps and tests (docs/security/key-rotation.md).
