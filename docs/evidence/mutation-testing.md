<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Mutation testing

**Whether the tests catch small bugs planted in the code that moves money, group by group, with every mutant left explained.**

[![Mutation tests: 4,502 of 4,502 caught](https://img.shields.io/badge/mutation_tests-4%2C502_of_4%2C502_caught-15803d?style=flat-square&labelColor=1f2937)](#results-29-and-30-november)&nbsp;[![Stryker's score over all groups: 83.9% before, 95.0% after](https://img.shields.io/badge/Stryker_score-83.9%25_%E2%86%92_95.0%25-15803d?style=flat-square&labelColor=1f2937)](#results-29-and-30-november)&nbsp;[![16 groups, each measured before and after, in mutation-testing.json](https://img.shields.io/badge/groups-16%2C_before_and_after-2563eb?style=flat-square&labelColor=1f2937)](mutation-testing.json)&nbsp;[![Left: 102 equivalent and 30 unreachable, each with its reason](https://img.shields.io/badge/left%2C_each_with_its_reason-102_equivalent_%C2%B7_30_unreachable-2563eb?style=flat-square&labelColor=1f2937)](../../scripts/mutation-survivors.json)&nbsp;[![Real defects found: 1, fixed in #511](https://img.shields.io/badge/real_defects_found-1%2C_fixed_in_%23511-d97706?style=flat-square&labelColor=1f2937)](#results-29-and-30-november)

[Settings](#settings) · [Results, 29–30 Nov](#results-29-and-30-november) · [Results, 20 Nov](#results-20-november) · [Earlier runs](#earlier-runs-19-november-narrow-test-lists-before-their-new-tests) · [Reproduce](#reproduce)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/evidence-mutation-testing-dark.svg"><img src="../assets/pages/evidence-mutation-testing-light.svg" alt="Mutation testing: plant one small bug, run the group's tests, 4,634 mutants each classified; every behaviour change caught, 4,502 of 4,502 (animated)" width="100%"></picture>

Do the tests catch bugs in the code that moves money, or do they only run it? A mutation run answers that. It plants one
small bug at a time (a condition dropped, `<` made `<=`, a check forced to pass, a string emptied) and runs the
related tests. A mutant is **killed** when a test fails, and it **survived** when every test still passes. Offline: no
network and no key. Test money only.

**Status: complete (29 and 30 November 2026). Every mutant that can change what the code does is caught: 4,502 of
4,502.**

- **4,404 by the run itself and 98 more by a named test**, each of the 98 proven by applying the mutant at its exact
  location and seeing that test fail.
- **132 left that no test can catch**: 102 equivalent (the mutant changes nothing the code does) and 30 unreachable (no
  caller gets there), each listed with its reason in `scripts/mutation-survivors.json`.
- **Stryker's own score over all sixteen groups: 83.9% → 95.0%.** It counts the 98 as survived because they were
  tested after the run, or sit in module-level constants its vitest runner does not switch on per mutant (below).
- **One real defect found**, fixed in #511.
- Every group was measured before and after its new tests, on the owner's machine, each against every test file that
  reaches its modules. Machine-readable record: [mutation-testing.json](mutation-testing.json), written by
  `npm run mutation -- --record` from the completed runs' reports.

## Settings

- **Stryker** `@stryker-mutator/core` 10.1.1 with `@stryker-mutator/vitest-runner` 10.1.1, on the repository's vitest
  5.1.0. Default mutators, coverage per test, concurrency 2, incremental mode, `ignoreStatic`, 20 s added to each
  mutant's measured test time (times 1.5) before it counts as timed out, 90 minutes allowed for the first, unmutated run.
- **Tests per group**: every test file that imports a module of the group, plus the group's own mutation-kills file.
  A mutation-kills file written for one group does not count for another group's run (they import each other's modules
  to set a payment up).
- **Order** (`vitest.mutation.config.ts`): a file that failed in the last run first, then the fastest. Vitest's own order
  runs the slowest file first, so a mutant one quick test kills waited for minutes. The order changes run time, never which
  mutants are killed: a survivor still runs every test that covers it.
- **Timed out** counts as detected, as Stryker counts it. On this loaded machine a timeout is weaker evidence than a
  kill, so timeouts are listed on their own below.

Score = (killed + timed out) / (killed + timed out + survived + no coverage).

## Results, 29 and 30 November

Before: the owner's runs of 29 November (each group's test list as it then stood). After: one incremental run of every
group on 29 and 30 November, after the new tests (#510, #511). A mutant counts only where its group's part covers its line
today: an incremental run keeps its baseline's results for other lines, and the parts of `approvals.ts` and
`invoicePayment.ts` were fixed line numbers before 29 November, so those groups' before-runs measured a smaller part.

| Group | Mutants before | Score before | Mutants after | Score after |
|---|---|---|---|---|
| terms | 64 | 98.4% | 64 | **98.4%** |
| approval-decide | 268 | 84.3% | 315 | **96.2%** |
| approval-alone | 111 | 80.2% | 170 | **92.9%** |
| approval-guard | 130 | 73.8% | 272 | **87.5%** |
| passkey | 653 | 87.9% | 653 | **98.0%** |
| hashfirst | 71 | 95.8% | 71 | **95.8%** |
| executor-checks | 243 | 76.5% | 290 | **90.3%** |
| executor-payout | 168 | 87.5% | 271 | **84.9%** |
| executor-fee | 60 | 83.3% | 143 | **82.5%** |
| saga | 95 | 91.6% | 95 | **96.8%** |
| available | 196 | 95.4% | 196 | **98.0%** |
| holds | 287 | 78.4% | 287 | **99.3%** |
| floor | 94 | 98.9% | 94 | **100.0%** |
| recovery | 257 | 58.4% | 257 | **98.1%** |
| verifier | 409 | 98.8% | 409 | **98.8%** |
| payee | 1,032 | 79.9% | 1,047 | **96.0%** |
| **All** | **4,138** | **83.9%** | **4,634** | **95.0%** |

The 230 mutants the after-run counts as not detected, each classified (none is a defect let through):

- **102 equivalent**: the mutant cannot change what the code does (for example `"utf8"` made `""`, which Node reads as
  UTF-8 too).
- **30 unreachable**: no caller reaches the mutated branch (for example a fallback behind a CHECK constraint that allows
  no other value).
- **98 killed by a test, proven by hand**: the mutant applied at its exact location makes the named test fail. 38 of them
  by tests written after the run (#511 and the last PR); the other 60 sit in module-level constants (a regex, a set of
  refusal codes, a request builder) that Stryker's vitest runner does not switch on per mutant, or where its per-test
  coverage did not credit the test, so a run still reports them as survived.

What the runs showed:

- **One real defect** (`src/policy/fraudCore.ts`, fixed in #511): a supplier name with a legal form behind a symbol
  ("+TOV Lvivska") made `sameName` call itself until the stack overflowed, so the fraud check before a payment threw
  instead of answering. It failed closed, but one crafted name stopped the check for that invoice.
- **Test lists that missed their tests**: payee ran 12 of the 26 test files that reach `fraudCore.ts` (79.9% with all
  of them, 48.8% with the 12); recovery's tests reach `follow.ts` without importing it.
- **Code outside every group**: the end of `invoicePayment.ts` and of `approvals.ts` fell outside the fixed line numbers;
  the parts now follow named lines (#508), and their mutants were tested for the first time.

## Results, 20 November

### hashfirst: `src/policy/hashFirst.ts` (complete)

Command: `MUTATION_INCREMENTAL=1 npm run mutation -- --group hashfirst --no-proof`

Test files (every importer): `test/execution-signature.test.ts`, `test/zero-trust.test.ts`; after: plus
`test/mutation-kills-hashfirst.test.ts`.

| Run | Mutants | Killed | Timed out | Survived | No coverage | Score |
|---|---|---|---|---|---|---|
| Before (09:45 to 10:15) | 68 | 32 | 25 | 8 | 3 | 83.8% |
| After (11:35 to 11:37, incremental) | 68 | 65 | 0 | 3 | 0 | **95.6%** |

What the survivors showed: no test asked `signedHashRefusal` about a proposal that does not exist or has no approval,
or one whose approval row is a rejection beside a forged APPROVED status (the mutant then threw a TypeError instead of
answering); and no test read the refusal `hashFirst` records before any outside call (its actor, its reason cut at 400
characters, `at: before any outside call`). `test/mutation-kills-hashfirst.test.ts` pins those, every status that may
or may not run (APPROVED, FAILED, EXECUTING only for a restart's resume), each one-sided change of terms, stored hash or
approved hash, and that a resume is not held to the signature check again.

Left after the new tests, classified (no real defect found):

- line 26, the `catch` block emptied: **equivalent**. `recomputed` stays undefined, which matches no hash, so unreadable
  terms are refused either way.
- line 29, `recomputed !== null` made `true`: **equivalent**. It is null only after that catch, and null never equals a
  stored hash.
- line 41, `p.status === "EXECUTING"` made `true` (so a proposal in the `resuming` set would run in any status):
  **unreachable**. `resumeInterrupted` (src/policy/saga.ts) only ever adds EXECUTING actions to that set, and
  `beginExecution` checks the status again inside its lock.

The 25 timeouts before were mutants that let a refused proposal through `hashFirst` into the zero-trust depth test, whose
run then went past its limit; the after-run re-ran those the new tests cover.

## Earlier runs (19 November, narrow test lists, before their new tests)

The receipt verifier (`src/try/receipt.ts`) 82.9%, the bank-detail and lookalike check (`src/policy/fraudCore.ts`)
74.1%, the duplicate-invoice check (`src/lib/invoiceKey.ts`) 63.6%, the executor's checks (lines 61 to 105 and 183 to
191, six test files) 42.1%, available balance (two test files) 15.3%. The proof-bundle verifier's harness
(`scripts/mutation-proof-verifier.ts`, 51 fixed mutations of `PROOF_VERIFY_JS`): 15 of 51 killed before, **50 of 51**
after `test/mutation-kills-verifier.test.ts`; the one left is equivalent (`checks.length > 0` made `>= 0`: the format
check always runs first). Those figures are kept in the record under `earlier` and `proof_verifier`.

## Reproduce

```
npm run mutation -- --group hashfirst --no-proof     # one group; MUTATION_INCREMENTAL=1 re-tests only what changed
npm run mutation -- --no-stryker                     # the proof-verifier harness only
npm run mutation -- --record                         # the record, from reports/mutation/<group>.before.json and .after.json
```

Stryker is not a dependency of the repository: `scripts/mutation.ts` installs it once into its own folder
(`STRYKER_PREFIX`), never into node_modules, and points it at the repository's vitest. It runs in place and restores
every file it changes; stopping it with Ctrl-C restores them too. Do not run two groups at once in one checkout.
