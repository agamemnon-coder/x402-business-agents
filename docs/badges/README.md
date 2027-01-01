# Badges from the records

Each JSON file here is a [shields.io endpoint badge](https://shields.io/badges/endpoint-badge). `npm run badges`
(`scripts/badges.ts`, rules in `src/proof/badges.ts`) computes it from one committed record, named in its `record`
field. Nothing is typed by hand, and nothing is run to make it. `test/badges.test.ts` fails while a file here differs
from its record.

| Badge | Record | What it counts |
|---|---|---|
| [tamper-matrix.json](tamper-matrix.json) | [tamper-matrix.json](../evidence/tamper-matrix.json) | changed copies of signed receipts and bundles refused, of all tried |
| [airwallex-endpoints.json](airwallex-endpoints.json) | [airwallex-api-coverage.json](../evidence/airwallex-api-coverage.json) | Airwallex endpoints the code calls that a committed sandbox run record holds, of all it calls |
| [chaos.json](chaos.json) | [chaos-money.json](../evidence/chaos-money.json) | invariant breaks across all chaos scenarios |
| [fuzz.json](fuzz.json) | [fuzzing.json](../evidence/fuzzing.json) | fuzz runs, and properties that failed (orange while any did) |
| [dafny.json](dafny.json) | [formal-proofs.json](../evidence/formal-proofs.json) | the Dafny verifier's summary for formal/dafny (red on any error); `npm run formal:dafny` fails while the record or this badge differs from what the verifier prints |
| [agents-nightly.json](agents-nightly.json) | [agents-nightly/latest.json](../runs/agents-nightly/latest.json) | the decisions the AI agents made in the latest nightly agent run and its wrong payments (red on any; the label says "stand-in, no model" when no model was asked; [agents-nightly.md](../runs/agents-nightly.md)); `npm run agents:night` writes it with the record |
| [coverage.json](coverage.json) | [coverage.json](../evidence/coverage.json) | statements and branches of the product's measured scope the test suite covers, in one coverage run whose commit the label names (`run` in the record; a separate run from the full-suite count in [test-summary.json](../assets/test-summary.json); [coverage.md](../evidence/coverage.md)); bright green only at 90% and 80% |

No mutation-score badge: the committed record, [mutation-testing.json](../evidence/mutation-testing.json), holds 16 groups measured apart, not one
score for the whole. The script writes a badge only from `docs/evidence/mutation.json`, a run over everything; there is none.

To show one, point shields at the raw file on `main`, for example:

```
https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fagamemnon-coder%2Fx402-business-agents%2Fmain%2Fdocs%2Fbadges%2Fchaos.json
```
