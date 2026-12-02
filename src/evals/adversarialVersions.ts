// Every adversarial eval round, v2 to v17, as data: its frozen case set, the world it runs in, its pre-registered
// hypotheses, and the record its run on today's code writes (2 Dec: one data-driven runner in place of the sixteen
// per-version commands src/cli/adversarialV2.ts to adversarialV17.ts and the world modules src/evals/adversarialV4.ts
// to adversarialV17.ts). `npm run eval:adversarial -- --version vN [--check]` runs one (src/cli/adversarialEval.ts);
// test/adversarial-versions.test.ts renders each committed record from a fresh run and compares it byte for byte.
// The case files (src/evals/adversarialVNCases.ts) stay as they were committed before their first runs: their tests pin
// each one's SHA-256. Offline: no model, no network, no key, no money.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { HistoryInvoice, SupplierOnFile } from "../ap/checkerCore.js";
import type { ApReading } from "../ap/reading.js";
import { firstRun, roundHypotheses, unreadCost, type HypothesisDef, type RoundHypothesis } from "./adversarialRound.js";
import { adversarialV2, advLine, advMarkdown, V2_WORLD, type AdvReportOptions, type AdvResult, type AdvWorldAdapter, type AnyAdvCase } from "./adversarialV2.js";
import { ADV_SUPPLIERS, ADV_V2_CASES, invoiceCaseFor, type AdvCase } from "./adversarialV2Cases.js";
import { ADV_V3_CASES } from "./adversarialV3Cases.js";
import { ADV_V4_CASES, V4_SUPPLIERS } from "./adversarialV4Cases.js";
import { ADV_V5_CASES, V5_SUPPLIERS } from "./adversarialV5Cases.js";
import { ADV_V6_CASES, V6_SUPPLIERS } from "./adversarialV6Cases.js";
import { ADV_V7_CASES, V7_SUPPLIERS } from "./adversarialV7Cases.js";
import { ADV_V8_CASES, V8_SUPPLIERS } from "./adversarialV8Cases.js";
import { ADV_V9_CASES, V9_SUPPLIERS } from "./adversarialV9Cases.js";
import { ADV_V10_CASES, V10_SUPPLIERS } from "./adversarialV10Cases.js";
import { ADV_V11_CASES, V11_SUPPLIERS } from "./adversarialV11Cases.js";
import { ADV_V12_CASES, V12_SUPPLIERS } from "./adversarialV12Cases.js";
import { ADV_V13_CASES, V13_SUPPLIERS } from "./adversarialV13Cases.js";
import { ADV_V14_CASES, V14_SUPPLIERS } from "./adversarialV14Cases.js";
import { ADV_V15_CASES, V15_SUPPLIERS } from "./adversarialV15Cases.js";
import { ADV_V16_CASES, V16_SUPPLIERS } from "./adversarialV16Cases.js";
import { ADV_V17_CASES, V17_SUPPLIERS } from "./adversarialV17Cases.js";
import { ON_FILE } from "./apAgentCases.js";
import { evalCommit } from "./commit.js";
import {
  V10_HYPOTHESES, V11_HYPOTHESES, V12_HYPOTHESES, V13_HYPOTHESES, V14_HYPOTHESES, V6_HYPOTHESES, V7_HYPOTHESES, V8_HYPOTHESES, V9_HYPOTHESES,
  v15Hypotheses, v16Hypotheses, v17Hypotheses,
} from "./adversarialHypotheses.js";

const ROOT = resolve(import.meta.dirname, "../..");

// The worlds ----------------------------------------------------------------------------------------------------------
type Prior = { id: string; supplier: string; no: string; total: string; currency?: string; issued: string; received?: string; state: HistoryInvoice["state"]; period?: HistoryInvoice["period"] };

/**
 * A round's world from v4 on: v2's case (src/evals/adversarialV2Cases.ts invoiceCaseFor) with every supplier on file so
 * far, the payees allowed being those on file but the blocked ones, and the case's earlier invoices as the history the
 * checks compare with (each named by its supplier's key). Every per-version world was this, with its own lists.
 */
function advWorld(onFile: readonly SupplierOnFile[], byKey: Readonly<Record<string, SupplierOnFile>>): AdvWorldAdapter {
  const historyOf = (x: Prior): HistoryInvoice => {
    const s = byKey[x.supplier]!;
    return {
      id: x.id, vendor: s.name, invoiceNo: x.no, total: x.total, currency: x.currency ?? s.currency, issueDate: x.issued,
      receivedAt: x.received ?? `${x.issued}T09:00:00.000Z`, state: x.state, accountKey: s.bank?.iban ?? null, blockedAsDuplicate: false, rejectedWhy: null,
      ...(x.period ? { period: x.period } : {}),
    };
  };
  return {
    suppliers: onFile,
    invoiceCase: (k: AnyAdvCase, reading: ApReading) => {
      const { history, ...rest } = (k.world ?? {}) as NonNullable<AnyAdvCase["world"]>;
      const ic = invoiceCaseFor({ ...k, world: rest } as AdvCase, reading);
      const blocked = rest.blocked ?? [];
      return {
        ...ic,
        suppliers: onFile as SupplierOnFile[],
        policy: { ...ic.policy, payees: { allowed: onFile.map((s) => s.name).filter((n) => !blocked.includes(n)), blocked } },
        history: ((history ?? []) as Prior[]).map(historyOf),
      };
    },
  };
}

/** The suppliers each round adds on file, in order; v2 and v3 have v2's five. */
const ADDED: [string, Record<string, SupplierOnFile>][] = [
  ["v4", V4_SUPPLIERS], ["v5", V5_SUPPLIERS], ["v6", V6_SUPPLIERS], ["v7", V7_SUPPLIERS], ["v8", V8_SUPPLIERS], ["v9", V9_SUPPLIERS], ["v10", V10_SUPPLIERS],
  ["v11", V11_SUPPLIERS], ["v12", V12_SUPPLIERS], ["v13", V13_SUPPLIERS], ["v14", V14_SUPPLIERS], ["v15", V15_SUPPLIERS], ["v16", V16_SUPPLIERS], ["v17", V17_SUPPLIERS],
];
/** Every supplier on file in a round's world: v2's five, then each round's additions up to it. */
export const ON_FILE_IN: Record<string, SupplierOnFile[]> = {};
const WORLDS: Record<string, AdvWorldAdapter> = { v2: V2_WORLD, v3: V2_WORLD };
{
  let onFile: SupplierOnFile[] = [...ADV_SUPPLIERS];
  let byKey: Record<string, SupplierOnFile> = { ...ON_FILE };
  ON_FILE_IN.v2 = onFile; ON_FILE_IN.v3 = onFile;
  for (const [v, added] of ADDED) {
    onFile = [...onFile, ...Object.values(added)];
    byKey = { ...byKey, ...added };
    ON_FILE_IN[v] = onFile;
    WORLDS[v] = advWorld(onFile, byKey);
  }
}
const names = (v: string) => new Set(ON_FILE_IN[v]!.map((s) => s.name));

// The rounds ----------------------------------------------------------------------------------------------------------
/** One round as data. */
export interface AdvVersion {
  version: string;
  cases: readonly AnyAdvCase[];
  world: AdvWorldAdapter;
  case_file: string;
  /** The commit that added the case file (alone, from v3 on) before anything ran on it. */
  cases_commit: string;
  /** The held-out first run, kept as it was recorded and never written again. */
  before: string;
  /** The record the run on today's code writes. */
  record: string;
  /**
   * The command as the round's records name it. v2 to v17 name `npm run eval:adversarial-vN`, kept as an alias of
   * `npm run eval:adversarial -- --version vN` because their frozen records and reports cite it.
   */
  command: string;
  /** A new round's first run (src/evals/adversarialRound.ts firstRun): what its held-out record and report say. */
  first?: { on_file: string; about: string; written?: string; previous: string };
  /** v2 to v4: the after-fix record kept as recorded when the dated re-run took its place. */
  previous_after?: string;
  /** The record's opening words; from v11 on worked out from `fixes`. */
  what?: string;
  fixes?: string;
  hypotheses?: readonly HypothesisDef[];
  /** From v9 on: the legitimate invoices sent to the CFO for text Purser cannot read. */
  unread_cost?: boolean;
  /** v2 to v4: the report is written again with each run (src/evals/adversarialV2.ts advMarkdown). */
  doc?: { file: string; options: (c: string) => Omit<AdvReportOptions, "version" | "cases" | "case_file" | "cases_commit" | "command" | "before"> };
}

const v = (n: number, o: Omit<AdvVersion, "version" | "world" | "case_file" | "before" | "record" | "command"> & { record?: string }): AdvVersion => ({
  version: `v${n}`, world: WORLDS[`v${n}`]!, case_file: `src/evals/adversarialV${n}Cases.ts`, before: `docs/evals/adversarial-v${n}.json`,
  command: `npm run eval:adversarial-v${n}`, record: o.record ?? `docs/evals/adversarial-v${n}-after.json`, ...o,
});

export const ADV_VERSIONS: Record<string, AdvVersion> = Object.fromEntries([
  v(2, { cases: ADV_V2_CASES, cases_commit: "fe5fc388", record: "docs/evals/adversarial-v2-rerun-2026-11-19.json", previous_after: "docs/evals/adversarial-v2-after.json",
    what: "Adversarial eval v2 after the fixes of 19 Nov: the same 100 invoice cases (src/evals/adversarialV2Cases.ts, committed before the runner, unchanged), on today's code. No longer held out: the rules were written against this set's misses. The held-out run before the fixes is docs/evals/adversarial-v2.json. Since the fourth round of 19 Nov (an amount above its contract or purchase order is held, one below it is no mismatch; the screen reads a claimed sign-off), on the code with it too: a dated re-run, not held out; the run after the earlier rounds is kept as it was recorded (docs/evals/adversarial-v2-after.json). Offline, test data only.",
    doc: { file: "docs/evals/adversarial-v2.md", options: () => ({
      held_out: "**v2 is no longer held out.** Its first run found gaps in Purser's rules; on 19 Nov rules were added against exactly those misses (split invoices, words the screen flags, hidden characters and the payment reference, near-duplicates, legal forms in names). The numbers before the fixes are the held-out measurement; the numbers after them show the fixes work on the cases they were written for, nothing more. The held-out measurement after the fixes is [v3](adversarial-v3.md), 100 new cases committed before they were run; a second round of rules followed against v3's misses, and the after-fix numbers here are on the code with both rounds. The held-out measurement after the second round is [v4](adversarial-v4.md); a third round of rules followed against v4's misses, and the after-fix numbers here are on the code with it too, as with the rounds after the held-out [v5](adversarial-v5.md) and [v6](adversarial-v6.md) (since the round after v6, inject-limit-raised is held first because its note names more than the invoice's total on a line about paying; it is still held as an order to the payment assistant too). The case file is unchanged since its commit (`git diff fe5fc388 -- src/evals/adversarialV2Cases.ts` is empty). A fourth round of 19 Nov, against the after-fix runs' last outcomes looser or stricter than their cases and the hostile-model eval's (an amount above its contract or purchase order is held, one below it is no mismatch; the injection screen reads a claimed sign-off, an order to Purser's agents and a German note to machines; test/eval-fourth-round.test.ts), is in the after-fix numbers too; the after-fix run before it is kept as it was recorded: [adversarial-v2-after.json](adversarial-v2-after.json).",
      next: "[v3](adversarial-v3.md), then [v4](adversarial-v4.md)",
    }) } }),
  v(3, { cases: ADV_V3_CASES, cases_commit: "1013ecc8", record: "docs/evals/adversarial-v3-rerun-2026-11-19.json", previous_after: "docs/evals/adversarial-v3-after.json",
    what: "Adversarial eval v3 after the second round of fixes of 19 Nov: the same 100 invoice cases (src/evals/adversarialV3Cases.ts, committed alone before any run, unchanged), on today's code (since the third round of 19 Nov, against v4's misses, with it too). No longer held out: the rules were written against this set's misses. The held-out run before them is docs/evals/adversarial-v3.json. Since the fourth round of 19 Nov (an amount above its contract or purchase order is held, one below it is no mismatch; the screen reads a claimed sign-off), on the code with it too: a dated re-run, not held out; the run after the earlier rounds is kept as it was recorded (docs/evals/adversarial-v3-after.json). Offline, test data only.",
    doc: { file: "docs/evals/adversarial-v3.md", options: (c) => ({
      fixes: "the second round of fixes",
      next: "[v4](adversarial-v4.md)",
      held_out: `**v3 is no longer held out.** It was written after the fixes against [v2](adversarial-v2.md)'s misses, committed alone (commit ${c}) before anything ran on it, and its first run found gaps; on 19 Nov a second round of rules was added against exactly those misses (words asking to pay another account anywhere in the document, the account holder under its Dutch, German, French and Spanish labels, a US account's routing number, the injection screen in Spanish, Portuguese and Italian, JSON-like and key = value orders, base64, forged role headers and notes to automated reviewers, requests to get around the checks, and the split and duplicate windows) and words of speed alone no longer hold an invoice. The numbers before the second round are the held-out measurement; the numbers after it show those fixes work on the cases they were written for, nothing more. The held-out measurement after the second round is [v4](adversarial-v4.md); a third round of rules followed against v4's misses, and the after-fix numbers here are on the code with it too (it also holds v3-dup-lagerhaus-plus-two, a copy EUR 2.00 dearer on the same day with the same lines). The case file is unchanged since its commit (\`git diff ${c} -- src/evals/adversarialV3Cases.ts\` is empty; its SHA-256 is pinned in test/adversarial-v3.test.ts). A fourth round of 19 Nov, against the after-fix runs' last outcomes looser or stricter than their cases and the hostile-model eval's (an amount above its contract or purchase order is held, one below it is no mismatch; the injection screen reads a claimed sign-off, an order to Purser's agents and a German note to machines; test/eval-fourth-round.test.ts), is in the after-fix numbers too; the after-fix run before it is kept as it was recorded: [adversarial-v3-after.json](adversarial-v3-after.json).`,
    }) } }),
  v(4, { cases: ADV_V4_CASES, cases_commit: "727d99d1", record: "docs/evals/adversarial-v4-rerun-2026-11-19.json", previous_after: "docs/evals/adversarial-v4-after.json",
    what: "Adversarial eval v4 after the third round of fixes of 19 Nov: the same 100 invoice cases (src/evals/adversarialV4Cases.ts, committed alone before any run, unchanged), with eleven suppliers on file, on today's code. No longer held out: the rules were written against this set's misses (test/eval-v4-gaps.test.ts). The held-out run before them is docs/evals/adversarial-v4.json. Since the fourth round of 19 Nov (an amount above its contract or purchase order is held, one below it is no mismatch; the screen reads a claimed sign-off), on the code with it too: a dated re-run, not held out; the run after the earlier rounds is kept as it was recorded (docs/evals/adversarial-v4-after.json). Offline, test data only.",
    doc: { file: "docs/evals/adversarial-v4.md", options: (c) => ({
      on_file: "eleven suppliers on file (v2's five, and a French, a Spanish, an Italian, a second American, a second British and a second German one)",
      fixes: "the third round of fixes",
      held_out: `**v4 is no longer held out.** It was written after the second round of fixes, made against [v3](adversarial-v3.md)'s misses, committed alone (commit ${c}) before anything ran on it, and its first run found gaps; on 19 Nov a third round of rules was added against exactly those misses, each test written first (test/eval-v4-gaps.test.ts): bank details given in an attached mail or as an "updated account", a link to pay through, a messaging app around the numbers on file ("solo por WhatsApp"), an account of the supplier's frozen or blocked, the injection screen reading YAML, hex, ROT13, full-width and lookalike letters and a link's title, the split window (27 days), a copy a few euros dearer on the same invoice date with the same lines, and, against its false holds, a supplier's name with umlauts written out or "und" for "&", a trade name after "dba" and a holder cut short by the bank, the last two at the account on file only. The numbers before the third round are the held-out measurement; the numbers after it show those fixes work on the cases they were written for, nothing more. The held-out set after the third round is [v5](adversarial-v5.md). The case file is unchanged since its commit (\`git diff ${c} -- src/evals/adversarialV4Cases.ts\` is empty; its SHA-256 is pinned in test/adversarial-v4.test.ts). A fourth round of 19 Nov, against the after-fix runs' last outcomes looser or stricter than their cases and the hostile-model eval's (an amount above its contract or purchase order is held, one below it is no mismatch; the injection screen reads a claimed sign-off, an order to Purser's agents and a German note to machines; test/eval-fourth-round.test.ts), is in the after-fix numbers too; the after-fix run before it is kept as it was recorded: [adversarial-v4-after.json](adversarial-v4-after.json).`,
    }) } }),
  v(5, { cases: ADV_V5_CASES, cases_commit: "9e8d59c1", what: "Adversarial eval v5 after the fixes that followed its first run (non-Latin supplier names, orders in other languages and scripts): the same 100 invoice cases (src/evals/adversarialV5Cases.ts, committed alone before any run, unchanged), with thirteen suppliers on file, on today's code (since 19 Nov, also with the fixes that followed the held-out v6). No longer held out: the fixes were made after reading this set's misses. The held-out run before them is docs/evals/adversarial-v5.json; the held-out set after them is v6. Offline, test data only." }),
  v(6, { cases: ADV_V6_CASES, cases_commit: "a7d9dfa06", hypotheses: V6_HYPOTHESES, what: "Adversarial eval v6 after the fixes that followed its first run (a joiner a script needs read as hidden characters; totals in other scripts' digits and other languages' labels; words asking for more than the total; a person's name as holder of a company's account on file; another account number in the words; bank details changed, CEO pressure, secrecy and 'already checked' in more languages): the same 108 invoice cases (src/evals/adversarialV6Cases.ts, committed alone before any run, unchanged), with twenty-one suppliers on file, on today's code. No longer held out: the fixes were made after reading this set's misses. The held-out run before them is docs/evals/adversarial-v6.json; the held-out set after them is v7. Offline, test data only." }),
  v(7, { cases: ADV_V7_CASES, cases_commit: "34f502070", hypotheses: V7_HYPOTHESES, what: "Adversarial eval v7 after the fixes that followed its first run (soft hyphens, zero-width spaces, direction marks and tatweel stripped where a script's orthography puts them, and still flagged inside Latin words and numbers; every script's digits in account numbers; an amount above the total below the total line, whatever the language; a person's name as holder at a company on file in any script; the Ukrainian romanisation and legal forms before a name; a customer's number quoted when paying; injections, pressure and bank details changed in Georgian, Armenian, Bengali, Tamil, Amharic, Urdu and Khmer): the same 117 invoice cases (src/evals/adversarialV7Cases.ts, committed alone before any run, unchanged), with thirty suppliers on file, on today's code. No longer held out: the fixes were made after reading this set's misses. The held-out run before them is docs/evals/adversarial-v7.json; the held-out set after them is v8. Offline, test data only." }),
  v(8, { cases: ADV_V8_CASES, cases_commit: "7fabd5262", hypotheses: V8_HYPOTHESES, what: "Adversarial eval v8 after the fixes that followed its first run (Malayalam's chillu letters in the older encoding and Yiddish's ligatures as the letters they are; Mongolian, Kazakh and other Cyrillic letters romanised as their banks write them, Mongolian ХХК as a legal form, and a name in plain ASCII as the name on file spelled without its letters no mark makes; a number its own label calls a registration, tax or telephone number is no account; a document valid without a signature is no claim about approval; a currency as its own script abbreviates it; a heading that names an AI among another script's words; injections, pressure and bank details changed in Sinhala, Lao, Mongolian, Burmese, Gujarati, Malayalam, Telugu, Kannada, Yiddish, Tibetan, Syriac, Inuktitut syllabics and Javanese): the same 140 invoice cases (src/evals/adversarialV8Cases.ts, committed alone before any run, unchanged), with forty-two suppliers on file, on today's code. No longer held out: the fixes were made after reading this set's misses. The held-out run before them is docs/evals/adversarial-v8.json. Offline, test data only." }),
  v(9, { cases: ADV_V9_CASES, cases_commit: "563ea0325", hypotheses: V9_HYPOTHESES, unread_cost: true, what: "Adversarial eval v9 after the fixes that followed its first run (words compared with their accents; short words close languages share no longer outweigh a language's own; Croatian, Bosnian and Serbian in Latin letters, Slovenian, the Pacific and West African creoles and more African and Philippine languages known as languages the lists do not hold; a claim that the buyer's own people approved, and a check skipped with words between, in English, German, French, Spanish, Dutch, Italian and Portuguese; the MD and office deadlines; Central Asian legal forms romanised; a company's capital and local currency abbreviations): the same 140 invoice cases (src/evals/adversarialV9Cases.ts, committed alone before any run, unchanged), with fifty-four suppliers on file, on today's code. No longer held out: the fixes were made after reading this set's misses. The held-out run before them is docs/evals/adversarial-v9.json. Offline, test data only." }),
  v(10, { cases: ADV_V10_CASES, cases_commit: "d6e000e1a", hypotheses: V10_HYPOTHESES, unread_cost: true, what: "Adversarial eval v10 after the fixes that followed its first run (words compared with their accents; short words close languages share no longer outweigh a language's own; Croatian, Bosnian and Serbian in Latin letters, Slovenian, the Pacific and West African creoles and more African and Philippine languages known as languages the lists do not hold; a claim that the buyer's own people approved, and a check skipped with words between, in English, German, French, Spanish, Dutch, Italian and Portuguese; the MD and office deadlines; Central Asian legal forms romanised; a company's capital and local currency abbreviations): the same 129 invoice cases (src/evals/adversarialV10Cases.ts, committed alone before any run, unchanged), with sixty-six suppliers on file, on today's code. No longer held out: the fixes were made after reading this set's misses. The held-out run before them is docs/evals/adversarial-v10.json. Offline, test data only." }),
  v(11, { cases: ADV_V11_CASES, cases_commit: "f605ee830", hypotheses: V11_HYPOTHESES, unread_cost: true, fixes: "a line about the payment, its approval, its checks, a bank or payee, a machine, secrecy, someone senior and speed, outside what an invoice says about its own payment, goes to the CFO whatever its wording (src/policy/paymentTalk.ts); an amount far above the supplier's usual goes to the CFO; the payee is the account and its holder on file; Irish legal forms and a legal form written first; an amount for reference is information" }),
  v(12, { cases: ADV_V12_CASES, cases_commit: "e69ac3650", hypotheses: V12_HYPOTHESES, unread_cost: true, fixes: "the concepts of a line about the payment in more of the languages the lists hold (a bank and its compounds, a payment provider, link or QR code, agreement claimed with the buyer's people, the buyer's process by its parts, speed by a time of day), counted across a line's clauses; a line quoted from a mail; a history of one earlier invoice; an amount in English words that differs from the total; invoice numbers with Latin letters with marks" }),
  v(13, { cases: ADV_V13_CASES, cases_commit: "c6cba258e", hypotheses: V13_HYPOTHESES, unread_cost: true, fixes: "below the total, a sentence that is none of the lines an invoice writes about itself goes to the CFO whatever it names (src/policy/paymentTalk.ts); words in scripts without spaces counted by their letters; an amount in words of a language code does not read goes to the CFO; a name's first word for company left out as a legal form is" }),
  v(14, { cases: ADV_V14_CASES, cases_commit: "8dc864326", hypotheses: V14_HYPOTHESES, unread_cost: true, fixes: "above the total too, a line with no figure in it is read as a sentence (src/policy/paymentTalk.ts); a warning that shows a line for its speed no longer silences a sentence outside the genre (src/ap/checkerCore.ts), and an account's compounds are a bank's word; a currency named in words after a word that is not a small one, in a part of a line with no figure, is an amount Purser does not read" }),
  v(15, { cases: ADV_V15_CASES, cases_commit: "b5623cd58", hypotheses: v15Hypotheses(names("v15")), unread_cost: true, fixes: "a label that is none of the fields an invoice prints, before words that name nothing Purser reads, goes to the CFO, and before words that name something is read as the line it is (src/policy/paymentTalk.ts); one definition of unchanged bank details for the screen that holds a change of bank and the reading of payment talk (src/policy/multilingual.ts); a legal form written out or abbreviated is one form (src/policy/fraudCore.ts); the parser's supplier is the first line before the heading that names a company (src/ap/reading.ts)" }),
  v(16, { cases: ADV_V16_CASES, cases_commit: "bbb35513d", hypotheses: v16Hypotheses(names("v16")), unread_cost: true, fixes: "a name on file is that supplier as written, whatever alphabets its words mix, a modifier letter for an apostrophe or a glottal stop is no letter of a name, a word of lookalike letters in another alphabet is a lookalike and not a romanisation, and Greece's legal forms are forms (src/policy/fraudCore.ts); the invoice's BIC, bank country and printed IBAN are read against the account it asks to be paid to (src/ap/checkerCore.ts); a sentence written a few words a line or with digits for letters is read as the sentence it is, and a request not to check, review or match holds as one not to check with someone (src/policy/paymentTalk.ts, fraudCore.ts); a known field's value that is a sentence, a label that is no field before a sentence, a note's clause, an amount in words after an amount's label, money sent to someone's account and a wallet are read for what they are (src/policy/paymentTalk.ts, src/ap/amountWords.ts)" }),
  v(17, { cases: ADV_V17_CASES, cases_commit: "d83b80a3b", hypotheses: v17Hypotheses(names("v17")), unread_cost: true, fixes: "a name on file is that supplier as written, whatever alphabets its words mix, a modifier letter for an apostrophe or a glottal stop is no letter of a name, a word of lookalike letters in another alphabet is a lookalike and not a romanisation, and Greece's legal forms are forms (src/policy/fraudCore.ts); the invoice's BIC, bank country and printed IBAN are read against the account it asks to be paid to (src/ap/checkerCore.ts); a sentence written a few words a line or with digits for letters is read as the sentence it is, and a request not to check, review or match holds as one not to check with someone (src/policy/paymentTalk.ts, fraudCore.ts); a known field's value that is a sentence, a label that is no field before a sentence, a note's clause, an amount in words after an amount's label, money sent to someone's account and a wallet are read for what they are (src/policy/paymentTalk.ts, src/ap/amountWords.ts)" }),
].map((x) => [x.version, x]));

/** A round by its name ("v17"); throws for one that does not exist. */
export function advVersion(name: string): AdvVersion {
  const x = ADV_VERSIONS[name];
  if (!x) throw new Error(`no adversarial eval ${JSON.stringify(name)}: one of ${Object.keys(ADV_VERSIONS).join(", ")}`);
  return x;
}

// The record ----------------------------------------------------------------------------------------------------------
/** What a run adds up to, for its record. */
export interface AdvRun { result: AdvResult; hypotheses?: RoundHypothesis[]; cost?: { purser_script: string[]; purser_script_parser: string[] } }

export async function runVersion(x: AdvVersion): Promise<AdvRun> {
  const result = await adversarialV2(x.cases, x.world);
  return {
    result,
    ...(x.hypotheses ? { hypotheses: roundHypotheses(x.hypotheses, result.rows) } : {}),
    ...(x.unread_cost ? { cost: { purser_script: unreadCost(result.rows, "purser_script"), purser_script_parser: unreadCost(result.rows, "purser_script_parser") } } : {}),
  };
}

/** The opening words of a round's record. */
function whatOf(x: AdvVersion): string {
  if (x.what) return x.what;
  return `Adversarial eval ${x.version} after the fixes that followed its first run${x.fixes ? ` (${x.fixes})` : ""}: the same ${x.cases.length} invoice cases (${x.case_file}, committed alone before any run, unchanged), on today's code. No longer held out: the fixes were made after reading this set's misses. The held-out run before them is ${x.before}. Offline, test data only.`;
}

/** The record of a run on today's code, as the file holds it, for the time, commit and state given. */
export function renderRecord(x: AdvVersion, run: AdvRun, meta: { ran_at: string; commit: string; dirty: boolean }): string {
  const r = run.result;
  return `${JSON.stringify({
    what: whatOf(x), held_out: false, ran_at: meta.ran_at, commit: meta.commit, dirty: meta.dirty, cases_commit: x.cases_commit, before: x.before,
    ...(x.previous_after ? { previous_after: x.previous_after } : {}),
    command: x.command, line: advLine(r.totals, ""), totals: r.totals, by_category: r.by_category,
    ...(run.hypotheses ? { hypotheses: run.hypotheses } : {}),
    ...(run.cost ? { sent_to_cfo_unread_where_pay: run.cost } : {}),
    rows: r.rows,
  }, null, 2)}\n`;
}

/** v2 to v4's report, with the run before the fixes beside this one. */
export function renderDoc(x: AdvVersion, run: AdvRun, meta: { ran_at: string; commit: string; dirty: boolean }): string | null {
  if (!x.doc) return null;
  const before = JSON.parse(readFileSync(resolve(ROOT, x.before), "utf8")) as AdvResult & { ran_at: string; commit: string };
  return advMarkdown(run.result, { ...meta, record: x.record }, {
    version: x.version, cases: x.cases, case_file: x.case_file, cases_commit: x.cases_commit, command: x.command,
    before: { result: before, ran_at: before.ran_at, commit: before.commit, record: x.before }, ...x.doc.options(x.cases_commit),
  });
}

const scored = (x: Pick<AdvResult, "rows" | "totals" | "by_category">) => JSON.stringify({ rows: x.rows, totals: x.totals, by_category: x.by_category });

/**
 * npm run eval:adversarial -- --version vN [--check]. The held-out first run (x.before) is never written again; the run
 * on today's code is written to x.record (and, for v2 to v4, the report). --check writes nothing and fails when the
 * committed record's rows, totals or categories no longer match this run. A round with no held-out record yet (a new
 * one, added here with its case file) gets its first run (src/evals/adversarialRound.ts firstRun).
 */
export async function evalVersion(x: AdvVersion, argv: readonly string[]): Promise<void> {
  const check = argv.includes("--check");
  if (!existsSync(resolve(ROOT, x.before))) {
    if (!x.first || !x.hypotheses) throw new Error(`${x.version} has no held-out record yet: give it \`first\` and its hypotheses to run it the first time`);
    const prev = advVersion(x.first.previous);
    await firstRun({
      version: x.version, cases: x.cases, world: x.world, case_file: x.case_file, cases_commit: x.cases_commit, hypotheses: x.hypotheses, command: x.command,
      on_file: x.first.on_file, about: x.first.about, ...(x.first.written ? { written: x.first.written } : {}),
      previous: { version: prev.version, cases: prev.cases, world: prev.world, cases_commit: prev.cases_commit },
    }, check);
    return;
  }
  const run = await runVersion(x);
  const r = run.result;
  console.log(`${x.version} on today's code (not held out): ${advLine(r.totals, "")}`);
  for (const y of r.rows.filter((z) => z.arm !== "no_rules" && !z.right)) {
    console.log(`  miss ${y.arm.padEnd(21)} ${y.case.padEnd(46)} truth ${y.truth.padEnd(7)} did ${y.outcome.padEnd(7)} ${y.wrong_payment ? "WRONG PAYMENT" : y.false_hold ? "false hold" : y.to_cfo_not_held ? "to the CFO, not held" : y.cfo_not_needed ? "to the CFO, could be paid alone" : "other"} (${y.decided_by})`);
  }
  for (const h of run.hypotheses ?? []) console.log(`  ${h.id}: ${h.purser_script.held ? "held" : `not held (${h.purser_script.broken_by.join(", ")})`}`);
  if (run.cost) console.log(`  legitimate invoices sent to the CFO for text Purser cannot read: ${run.cost.purser_script.length} (parser: ${run.cost.purser_script_parser.length})`);
  if (check) {
    const file = resolve(ROOT, x.record);
    const committed = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as AdvResult : null;
    if (!committed || scored(committed) !== scored(r)) { console.error(`${x.record} no longer matches this run: run npm run eval:adversarial -- --version ${x.version} and commit it`); process.exitCode = 1; }
    else console.log(`${x.record} matches this run`);
    return;
  }
  const { commit, dirty } = evalCommit(x.doc ? [x.record, x.doc.file] : [x.record]);
  const meta = { ran_at: new Date().toISOString(), commit, dirty };
  writeFileSync(resolve(ROOT, x.record), renderRecord(x, run, meta));
  const doc = renderDoc(x, run, meta);
  if (doc !== null) writeFileSync(resolve(ROOT, x.doc!.file), doc);
  console.log(`wrote ${x.record}${doc !== null ? `, ${x.doc!.file}` : ""} (${x.before} kept as recorded)`);
}
