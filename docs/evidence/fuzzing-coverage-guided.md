<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Coverage-guided fuzzing with Jazzer.js

**Fifteen fuzz targets on the parsers an attacker reaches, the files, lists, messages and device evidence that arrive from outside, the encoders whose bytes are signed, the approval state machine and the Cloud API routes; the first runs (30 November 2026) found one real problem, a slow regular expression in the invoice reader, and two of our own oracles to correct; the round of 25 December found two readers that failed with the wrong error.**

[![fuzz](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/fuzz.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/fuzz.yml)&nbsp;[![Jazzer.js 4.0.0, libFuzzer](https://img.shields.io/badge/Jazzer.js-4.0.0_%C2%B7_libFuzzer-007f78?style=flat-square&labelColor=0b1c2c)](#how-it-runs)&nbsp;[![Findings: 1 open (a slow regular expression)](https://img.shields.io/badge/findings-1_open_%C2%B7_slow_regex-46596a?style=flat-square&labelColor=0b1c2c)](#findings)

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
| `proof-parsers` | What a verifier reads from outside, years later perhaps (P18-014, 12 Dec): an RFC 4998 evidence record (`src/ers/ers.ts` decode, encode back, verify), a signed note, checkpoint and cosigned head (`src/witness/tlog.ts`), a vkey, and a witness list chain (`src/witness/membership.ts`) | a decoder throwing anything but its own refusal; a record that does not survive encode and decode; a verifier that promises a verdict throwing; a head or a chain verified against keys or a pin no input can reach. Seeds and 2,000 fixed inputs in CI (`test/fuzz-p18-targets.test.ts`) |
| `approval-machine` | The approval state machine, `src/policy/approvals.ts` (P18-014, 12 Dec): two proposals of one in-memory ledger approved (right or wrong prefix), rejected, begun, finished, expired by the clock, their stored terms raised by a cent or their expiry column pushed out by a database writer, in the order the input says | an execution beginning on a proposal not APPROVED (or FAILED, retried), on terms not the ones approved, after the signed expiry, or twice under one approval; a status outside the machine; a step throwing anything but a refusal. Seeds and 300 fixed sequences in CI |
| `cloud-routes` | Purser Cloud's request handler, `cloud/src/app.ts` (P18-014, 12 Dec): any route of the route table, its parameters and body from the input, any method, as nobody, the company's key, the owner's session or the platform admin; an in-memory database, every outbound call a stand-in | a 5xx answer; a JSON error without its sentence; the handler throwing. Seeds and 400 fixed requests in CI |
| `bill-files` | The files a company is sent or puts in itself (P18-014, 25 Dec): an e-mail with attachments (`src/lib/eml.ts`), an e-invoice in UBL or KSeF (`src/ap/structured.ts`), a camt.053 statement (`src/payouts/camt053.ts`), the lists of past payments and purchase orders (`src/shadow/csv.ts`, `src/ap/purchaseOrders.ts`) | anything thrown but the reader's own refusal; a pass over 2 s; an amount that is no whole number of cents; an attachment larger than its e-mail; a statement read from a file with a DTD |
| `device-evidence` | What a machine hands over as proof of itself (P18-014, 25 Dec): TPM, TDX and SEV-SNP evidence, a boot event log, certificates and revocation lists as DER (`src/attest/`), a sealed envelope's frame, LMS and HSS signatures (`src/crypto/`) | anything thrown but the reader's own refusal; a pass over 2 s; an LMS or HSS signature that verifies under a key nobody has; an event log whose replay throws once it was read |
| `outside-answers` | What another server says (P18-014, 25 Dec): an e-mail's sender results (`src/lib/mailAuth.ts`), the signature headers of Visa's Trusted Agent Protocol (`src/visa/tapSig.ts`), an RFC 3161 time stamp (`src/eidas/tsa.ts`), a Roughtime answer (`src/time/roughtime.ts`) | anything thrown but the reader's own refusal; a pass over 2 s; a sender shown as proven without the trusted server's line; a stamp or answer accepted that nobody signed |
| `sanctions-lists` | The official sanctions lists as their publishers send them (P18-014, 26 Dec): the EU's and the UN's XML and OFAC's CSV (`src/compliance/sanctions/`), and the EU's file read in parts as Purser Cloud reads it (`euStream.ts`) against the same file whole | anything thrown but the reader's own refusal; a pass over 2 s; an entry that screening could never match, of another list, or with an address that is none; parts taken where the whole file is refused, or read as other entries |
| `agent-messages` | What another company's agent sends over A2A (P18-014, 26 Dec): the JSON-RPC envelope (`cloud/src/a2aEnvelope.ts`) and the skill's arguments (`cloud/src/a2aSkills.ts`) | anything thrown; a pass over 2 s; a request taken that is not JSON-RPC 2.0; a skill of the other address answered; an amount that is not whole cents above zero; a refusal that repeats what was sent |
| `forwarded-mail` | Mail sent on to a company's Purser address (P18-014, 26 Dec): whose address it is and Gmail's forwarding code (`cloud/src/mail.ts`), and Cloudflare's answers when the address is made (`cloud/src/mailRoute.ts`) | anything thrown; a pass over 2 s; an address given to a company of another domain; a code taken from a sender that is not Google; an address said to be routed that no answer carries; the token in what is said back or sent elsewhere |

Seeds ([fuzz/corpus/](../../fuzz/corpus/), written by [fuzz/seeds.ts](../../fuzz/seeds.ts)): the committed proposals'
canonical terms, the committed invoices, a real registration and assertion from the software passkey
(`src/redteam/authenticator.ts`), and small PDFs with each filter chain.

## How it runs

[fuzz/build.mjs](../../fuzz/build.mjs) bundles each target with the code it reaches into one CommonJS file (esbuild), so
Jazzer.js instruments Purser's code and the parsing libraries it uses; [fuzz/run.sh](../../fuzz/run.sh) runs each for a
fixed time from a copy of its seeds, 10 s per input before it is called a hang, 2 GB of memory (4 GB for `cloud-routes`), with Jazzer.js's bug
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

**12 December 2026, the second round (P18-014), 90 s each** (a Linux container, Node 22.23.5): `proof-parsers`
1,206,517 inputs, 13,258 a second, 733 edges, 456 MB; `approval-machine` 3,612 inputs (39 a second: each input opens a
ledger and runs its migrations), 898 edges, 1.6 GB; `cloud-routes` 3,616 requests (39 a second), 3,724 edges, 1.9 GB.
**One finding, fixed** (4 below); nothing in the approval machine or the routes. The build now writes each module's
own file URL in place of `import.meta.url` (`fuzz/build.mjs`), so a target may reach code that finds its files beside
it (the ledger's schema).

**26 December 2026, `cloud-routes` again, 300 s** (a Linux container, Node 22): 18,985 requests, 63 a second, 5,225
edges, 3.2 GB, no finding. Until this day one byte of the input chose the route, so only the first 256 of the 505 routes
were ever asked; two bytes choose it now. Loading the instrumented bundle of the whole Worker takes 3.0 GB before the
first request, so this target has 4 GB; without the fuzzer the same requests stay at 0.25 GB.

**11 December 2026, `jcs-canonical`, 120 s** (a Linux container, Node 22.23.5): 1,535,656 inputs, 12,691 a second, 75
edges, 307 MB, **no finding**. The oracle was checked by hand: the phone's encoder made to sort keys by code point
instead of UTF-16 code unit fails the committed seeds at once.

**25 December 2026, the third round (P18-014)** (a busy Linux container, Node 22.23.5): `bill-files` 175,087 and 208,686
inputs; `device-evidence` 1,773,771 after two repairs (5 below); `outside-answers` 459,490; `approval-machine` 2,224
after its repair (6 below). The last run of each had **no finding**. The three new targets then ran 90 s each in a plain
loop without Jazzer.js, with random changes to their seeds: 1,158,325, 611,873 and 1,824,197 inputs, no finding. The
seeds and changed seeds of each run in CI (`test/fuzz-p18-targets.test.ts`).

**26 December 2026, three new targets, 90 s each** (a busy Linux container, Node 22.23.5): `sanctions-lists` 543,353
inputs, 5,970 a second, 629 edges, 593 MB; `agent-messages` 671,283, 7,376 a second, 619 edges, 569 MB; `forwarded-mail`
878,343, 9,652 a second, 187 edges, 562 MB. **No finding**, nor in an earlier run of ten minutes each. Their seeds and
changed seeds run in CI too (`test/fuzz-p18-targets.test.ts`).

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

**4. Fixed, 12 Dec: the evidence record reader's refusal.** `proof-parsers` stopped within its first 2,000 fixed
inputs on a record whose DER length the reader does not accept: `decodeEvidenceRecord` threw the DER reader's plain
`Error` instead of its own `ErsError`. The verifier caught it (a "malformed" verdict), but a caller that catches only
`ErsError` would not. Every refusal of the decoder is now an `ErsError` (`src/ers/ers.ts`); the input is a test
(`test/fuzz-p18-targets.test.ts`).

**5. Fixed, 25 Dec: two readers that failed with the wrong error.** `device-evidence` found a certificate or revocation
list with an empty element inside, which gave a `TypeError` instead of `DerError` (`src/attest/der.ts`, in four places),
and a TPM public area that holds no valid key, which gave Node's `TypeError` instead of `Tpm2Error`
(`src/attest/tpm2.ts`). No wrong verdict came of either.

**6. Corrected, ours, 25 Dec: the approval machine approved nothing.** Since typed approvals ended on 22 December the
target `approval-machine` approved and executed nothing, and its CI test still passed. It approves again (a
typed approval is permitted in its in-memory test ledger only), and the test now fails when the target stops getting
there.

Nothing was found in the WebAuthn, CBOR, DER, PDF pre-check or approval-terms paths in these runs. A fuzzer that finds
nothing in a minute is not a proof; the nightly runs are ten times longer, every night.
