# Proof obligations: which change re-runs which proof (P19-020)

| Source | Proof or model it must keep green | Run |
|---|---|---|
| `src/lib/money.ts`, `src/policy/limits*` | Dafny money and limit lemmas (`formal/`) | `npm run formal` |
| `src/lib/terms.ts`, `src/lib/canonicalJson.ts` | Dafny RFC 8785 canonicalisation; property tests `test/canonical-json.test.ts` | formal + vitest |
| `src/policy/approvals.ts`, `src/policy/signedApproval.ts`, `src/passkey/*` | TLA+ approval model incl. no-downgrade (`formal/ApprovalMut_*`) | TLC |
| `src/payouts/requestId.ts` | property tests `test/property-request-id.test.ts` (no Dafny proof yet, P19-012) | vitest |
| `src/executors/*` | mutation-testing records (`docs/evidence/mutation-testing.md`) | `npm run mutation` |

A PR touching a source in the left column names in its description which right-column check it ran.
