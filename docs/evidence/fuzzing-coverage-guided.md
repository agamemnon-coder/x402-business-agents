<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Coverage-guided fuzzing with Jazzer.js

**Six fuzz targets on the parsers an attacker reaches and the encoders whose bytes are signed; the first runs (30 November 2026) found one real problem, a slow regular expression in the invoice reader, and two of our own oracles to correct.**

[![fuzz](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/fuzz.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/fuzz.yml)&nbsp;[![Jazzer.js 4.0.0, libFuzzer](https://img.shields.io/badge/Jazzer.js-4.0.0_%C2%B7_libFuzzer-2563eb?style=flat-square&labelColor=0b1730)](#how-it-runs)&nbsp;[![Findings: 1 open (a slow regular expression)](https://img.shields.io/badge/findings-1_open_%C2%B7_slow_regex-b45309?style=flat-square&labelColor=0b1730)](#findings)

[Targets](#the-targets) · [How it runs](#how-it-runs) · [The runs](#the-runs-30-november-2026) · [Findings](#findings) · [fast-check properties](fuzzing.md)

</div>

The fast-check properties ([fuzzing.md](fuzzing.md), `npm run fuzz`) generate inputs from a shape we describe. This adds
the other kind: [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js), libFuzzer for Node.js, which
instruments the code, mutates bytes and keeps every input that reaches new code. Each target says what counts as a
finding (an exception other than the parser's own refusal, an accepted input that must be refused, a slow answer);
everything else is the parser working.

## The targets

| Target | Code it reaches | A finding is |
|---|---|---|
| `webauthn-worker` | The relay Worker's passkey sign-in check, `worker/src/webauthn.ts`: base64url, clientDataJSON (JSON), authenticator data, the DER signature (`derToRaw`) | `verifyAssertion` throwing, or accepting an assertion no key signed; `derToRaw` failing other than with its refusals (since #488 first `not canonical DER`), or returning other than 64 bytes |
| `webauthn-runner` | The runner's checks, `src/passkey/webauthn.ts` and `ledger.ts`: a registration's attestation object (CBOR) and clientDataJSON through `@simplewebauthn/server`, an approval's assertion, and the COSE key a registration carries (`spkiSha256OfCose`, CBOR) | a verifier throwing; an approval accepted; an enrolment accepted whose clientDataJSON or RP id hash does not match the window (checked independently); a non-Error thrown from the COSE parser |
| `invoice-text` | `parseApFallback` (`src/ap/reading.ts`, /try's reader and every fallback's) and `parseInvoiceFallback` (`src/claude/invoiceReading.ts`) | a throw from `parseApFallback`; an answer over 2 s; an answer that fails its own schema; a total not `dddd.dd`; an IBAN or invoice number not in the text (as the parser reads it); `parseInvoiceFallback` failing other than with its own refusals |
| `pdf-budget` | `checkDecodedSize` (`src/ap/pdfText.ts`): the main-thread pre-check that finds every stream and follows its filters (ASCIIHex, ASCII85, Flate four deep) against a budget before any PDF library sees the file | anything but its two refusals; a pass over 2 s |
| `approval-terms` | The phone's decoder, `src/approve/client.ts`: `checkOption` (parse, canonical form, hash) and, on terms it accepts, every builder of the approval screen (`describeTerms`, `firstScreenFacts`, `payablesFacts`, `whyYou`, `needsWords`, `outflowOf`, `badBatchLines`) | `checkOption` throwing, or a screen builder throwing on accepted terms (the CFO could not see what they sign) |
| `jcs-canonical` | The canonical JSON encoders whose output is hashed and signed: the server's `canonicalJson` (`src/lib/canonicalJson.ts`, profiles `json` and `no-numbers`), the phone's `canonicalize` (`src/approve/client.ts`), the notary's own (`notary/src/canonical.ts`) and metal-pay's `jcs`; differential (P18-014, 11 Dec) | two accepting encoders writing different text; the no-number encoders disagreeing on accepting; a text that is not canonical when read back; a non-Error thrown. Also run in CI over its seeds (`test/fuzz-jcs-canonical.test.ts`) |

Seeds ([fuzz/corpus/](../../fuzz/corpus/), written by [fuzz/seeds.ts](../../fuzz/seeds.ts)): the committed proposals'
canonical terms, the committed invoices, a real registration and assertion from the software passkey
(`src/redteam/authenticator.ts`), and small PDFs with each filter chain.

## How it runs

[fuzz/build.mjs](../../fuzz/build.mjs) bundles each target with the code it reaches into one CommonJS file (esbuild), so
Jazzer.js instruments Purser's code and the parsing libraries it uses; [fuzz/run.sh](../../fuzz/run.sh) runs each for a
fixed time from a copy of its seeds, 10 s per input before it is called a hang, 2 GB of memory, with Jazzer.js's bug
detectors on (command injection, path traversal, prototype pollution). The fuzzer has its own lockfile
([fuzz/package-lock.json](../../fuzz/package-lock.json), `@jazzer.js/core` 4.0.0), apart from the product's.

```sh
npm ci --prefix fuzz --ignore-scripts
fuzz/run.sh 60                 # every target, 60 s each
fuzz/run.sh 600 invoice-text   # one target, 10 minutes
```

[fuzz.yml](../../.github/workflows/fuzz.yml) runs every target for 60 s on a pull request that changes a fuzzed parser,
and for 10 minutes each every night; a finding fails the job and keeps the input as an artifact.

## The runs (30 November 2026)

On a Linux machine outside CI, Node 22.23.5, 60 s per target (the last full run; `webauthn-runner` also for 180 s):

| Target | Inputs run | Per second | Coverage (edges) | Peak memory | Result |
|---|---|---|---|---|---|
| `approval-terms` | 473,238 | 7,758 | 247 | 263 MB | no finding |
| `invoice-text` | 29,922 before the finding | 2,301 | | 390 MB | **finding**: an answer took 3.7 s (below) |
| `pdf-budget` | 351,519 | 5,762 | 74 | 262 MB | no finding |
| `webauthn-runner` | 390,816 (1,400,787 in 180 s) | 6,406 | 406 (410) | 733 MB (761 MB) | no finding |
| `webauthn-worker` | 369,712 | 6,060 | 67 | 270 MB | no finding |

**11 December 2026, `jcs-canonical`, 120 s** (a Linux container, Node 22.23.5): 1,535,656 inputs, 12,691 a second, 75
edges, 307 MB, **no finding**. The oracle was checked by hand: the phone's encoder made to sort keys by code point
instead of UTF-16 code unit fails the committed seeds at once.

## Findings

**1. Open: a regular expression that backtracks exponentially (invoice reader).** `parseApFallback` took 3.7 s under
the fuzzer on a 154-character text; outside the fuzzer the same text took 30 s, and each four more letters in one run of
the text multiply the time by about ten (measured: 2.5 s, then 67 s, for two longer variants). The cause is a pattern
in the company-name check the reader calls on the vendor line, which can split a long run of letters in exponentially
many ways when the match then fails. Anyone who can submit invoice text to a reader without a model (for example /try's
own invoice) can keep that reader busy. An equivalent pattern without the ambiguity (the same answer on 300,000 random
strings, linear time) has been given to the maintainer with the input; the code is not changed here. The fast-check
property `parser-total` (which also checks "under 2 s") had not generated such a text. Until the fix is merged the
nightly `invoice-text` run fails, as it should.

**2. Corrected, ours: `parseInvoiceFallback`'s refusals.** The first run stopped on `Error: not a date: ...`: the
reader refuses a due date it cannot read with a plain Error by design, and every caller catches it. The target now
accepts that refusal beside "invoice: no ...".

**3. Corrected, ours: the IBAN oracle.** The second run stopped on an IBAN read as `GB142TO6016...` from a text that
writes one digit in Telugu: the reader reads every script's digits as 0 to 9 (`src/policy/numerals.ts`, since the
adversarial eval of 19 November), so the IBAN is "in the text" only as the reader reads the text. The target now
compares with the text after the same normalisation. The fast-check property `parser-total` states the same rule
("an IBAN only as written") and would fail the same way on such a text; its generator has not produced one.

Nothing was found in the WebAuthn, CBOR, DER, PDF pre-check or approval-terms paths in these runs. A fuzzer that finds
nothing in a minute is not a proof; the nightly runs are ten times longer, every night.
