// The one scanner of accounts (src/lib/iban.ts runsIn, isAccount) held to what each place found and hid before it (./fixtures/accounts-before.ts), over made-up lines:
// a check finds every account it found, and a place hides everything it hid. And no account that checks out is left in any place that hides one.
import { describe, expect, it } from "vitest";
import { redact } from "../cloud/src/log.js";
import { namesSomeone } from "../cloud/src/copiesElsewhere.js";
import { redact as trail } from "../src/airwallex/apiTrail.js";
import { accountsPrinted, accountToPay } from "../src/ap/accountPrinted.js";
import { withholdPaymentDetails } from "../src/autonomy/bus.js";
import { personalIn } from "../src/breach/cases.js";
import { masked } from "../src/engine/events.js";
import { redactRequest } from "../src/erp/connector.js";
import { withoutAccounts } from "../src/finder/facts.js";
import { accountsAt, IBAN_LENGTHS, runsIn } from "../src/lib/iban.js";
import { accountsMasked, holdsAccountOrAddress, holdsAccounts, withoutAccountsOrAddresses } from "../src/lib/personalData.js";
import { pushPayloadRefusal } from "../src/lib/pushPayload.js";
import { cleanDetail } from "../src/lib/securityEvents.js";
import { foreignIbans } from "../src/negotiate/rails.js";
import { documentDigits } from "../src/policy/printedContacts.js";
import { ibansIn, namesOnlyAccounts } from "../src/policy/accountsNamed.js";
import * as before from "./fixtures/accounts-before.js";
import { lines, VALID, WRONG, type Line } from "./support/accountTexts.js";

const erp = (body: string): string => String(redactRequest({ method: "POST", url: "https://books.test/x", headers: {}, body }).body);
/** Each place that hides an account: now, and as it was. */
const HIDES: Record<string, [now: (t: string) => string, was: (t: string) => string]> = {
  "the audit log": [accountsMasked, before.accountsMasked], "a payer's text": [withoutAccountsOrAddresses, before.withoutAccountsOrAddresses], "the cloud's log": [redact, before.redact],
  "a security event": [(t) => String(cleanDetail({ note: t.slice(0, 110) }).note), (t) => before.securityNote(t.slice(0, 110))], "the trail of calls": [trail, before.trail], "the bookkeeping": [erp, before.erpBody], "the bookkeeping, in JSON": [(t) => erp(JSON.stringify({ m: t })), (t) => before.erpBody(JSON.stringify({ m: t }))],
  "a page": [(t) => masked(t, 9_000)!, (t) => before.masked(t, 9_000)!], "agents' messages": [(t) => withholdPaymentDetails(t).text, (t) => before.withholdPaymentDetails(t).text], "the Finder": [withoutAccounts, before.withoutAccounts],
};
/** Each place that only says whether one is there. */
const SAYS: Record<string, [now: (t: string) => boolean, was: (t: string) => boolean]> = {
  "a notice": [(t) => /IBAN/.test(pushPayloadRefusal(JSON.stringify({ type: "n", title: "P", body: t.slice(0, 700), url: "/" })) ?? ""), (t) => before.pushHolds(["n", "P", t.slice(0, 700), "/"].join("\n"))],
  "the hub": [(t) => holdsAccounts(t) || before.hubHolds(t), before.hubHolds], "a breach's note": [(t) => personalIn(t) !== null, before.noteHolds], "a proof": [namesSomeone, before.proofHolds], "a snapshot": [holdsAccountOrAddress, before.holdsAccountOrAddress],
};
const flat = (s: string): string => s.replace(/\\u[\da-f]{4}|\\[tnr]/g, "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
/** The pieces of six signs of these accounts that a text still has. */
const left = (accounts: readonly string[], text: string): Set<string> => { const out = new Set<string>(); for (const t of text.split(/\*{4}|[…[\]]/).map(flat)) for (const a of accounts) for (let i = 4; i + 6 <= a.length; i++) if (t.includes(a.slice(i, i + 6))) out.add(a.slice(i, i + 6)); return out; };

/** What is wrong with one line, in words; none: nothing. */
export function wrongWith({ text, valid, wrong, whole, apart }: Line): string[] {
  const out: string[] = [], lost = (was: readonly string[], now: readonly string[]): boolean => was.some((x) => !now.includes(x));
  for (const old of [false, true]) if (lost(before.ibansIn(text, old), ibansIn(text, old))) out.push(`ibansIn(${old}) lost one`);
  if (lost(before.accountsPrinted(text), accountsPrinted(text))) out.push("accountsPrinted lost one");
  if (lost(before.foreignIbans(text, "x"), foreignIbans(text, "x"))) out.push("foreignIbans lost one");
  if (lost(apart, ibansIn(text, true))) out.push("ibansIn does not see one that stands on one line");
  for (const line of text.split("\n")) if (!before.IBAN_LIKE.test(line) && namesOnlyAccounts(line)) {
    // Without the accounts the check returns, nothing on the line looks like one.
    const seen = ibansIn(line); let rest = line; for (const r of accountsAt(line).filter((x) => seen.includes(x.flat)).reverse()) rest = `${rest.slice(0, r.start)} : ${rest.slice(r.end)}`;
    if (!seen.length || runsIn(rest).some((r) => (r.flat.match(/\d/g) ?? []).length >= 6) || before.IBAN_LIKE.test(rest) || /\d(?:[ .-]?\d){7}/.test(rest)) out.push("the payment screen leaves a line to a check that does not see all of it");
  }
  for (const [place, [now, was]] of Object.entries(HIDES)) {
    const shown = now(text), had = left([...valid, ...wrong], was(text));
    if ([...left([...valid, ...wrong], shown)].some((x) => !had.has(x))) out.push(`${place}: shows what it hid`);
    if (accountsAt(shown.replace(/\\[tnr]/g, "  "), true).length) out.push(`${place}: an account is left`);
  }
  for (const [place, [now, was]] of Object.entries(SAYS)) { if (was(text) && !now(text)) out.push(`${place}: says no where it said yes`); if (whole.length && !now(text)) out.push(`${place}: does not see one`); }
  return out;
}

/** Lines that showed a fault while this was made, or that one rule alone takes care of. */
const KNOWN: readonly string[] = [
  "Order BE24\u00b72026 010-222 77 44", "Nieuw: GB82WE\r\nST1234\r\n569876\r\n5432 - BIC / 010-222 77 44", "Bank: NL44 RABO 0123 4567 89(DE89 3704 0044 0532 0130 00010-222 77 44",
  "Our old account IT60 X054 2811 1010 0000 0123 456DE88 3704 0044 0532 0130 00 is closed.", "NO93 8601 1117 947-2026-11-02_info@x.test", "FR1420041010050500013M02606BE68.5390.0754.7034", "FI21 1234 5600 0007 85.info@x.test",
  "Onze rekening is NL44  RAB0  O123  4567  89 / USt-IdNr. DE123456789.N L 4 5 R A B O 0 1 2 3 4 5 6 7 8 9 BTW NL001234567B01", "pl61109010140000071219812874 CVR DK12345678\nUS12 3456 7890 1234 5678", "CVR DK12345678be68539007547034 BTW",
  "IBAN_NL44_RABO_0123_4567_89(PL61 1090 1014 0000 0712 1981 2874.US12 3456 7890 1234 5678", "Our old account PL61 1090 1014 0000 0712 1981 2874BE68DE88 - 3704 - 0044 - 0532 - 0130 - 00, https://x.test/a is closed.",
  "Nieuw: pay@bank.test,  PL61 1090 1014 0000 0712 1981 2874, KvK 12345678 - IT60\u2011X054\u20112811\u20111010\u20110000\u20110123\u2011456", "010-222 77 44, NL44\\nRAB0\\nO123\\n4567\\n89\tinfo@x.test", "(GB/82/WE/ST/12/34/56/98/76/54/32NL4 / 5RA / BO0 / 123 / 456 / 789", "MT84\u2022MALT\u20220110\u20220001\u20222345\u2022MTLC\u2022AST0\u202201SRef FI21-2026-118: it60 / x054 / 2811 / 1010 / 0000 / 0123 / 456_DE88\u20223704\u20220044\u20220532\u20220130\u202200 010-222 77 44",
];
describe("the one scanner of accounts", () => {
  it.each(KNOWN)("%j: nothing is lost, and nothing is shown that was hidden", (text) => {
    const all = [...VALID, ...WRONG].map((x) => x.replace(/ /g, "")), here = all.filter((a) => flat(text).includes(a)); expect(wrongWith({ text, valid: here.filter((a) => VALID.some((v) => v.replace(/ /g, "") === a)), wrong: here.filter((a) => WRONG.some((v) => v.replace(/ /g, "") === a)), whole: [], apart: [] })).toEqual([]);
    // A telephone number beside it is hidden in the cloud's log wherever it was.
    if (before.redact(text).endsWith("[phone]")) expect(redact(text)).toMatch(/\[phone\]$/);
  });
  it("leaves a digest and an id whole, also where a few of its signs are an account's by chance", () => {
    const sha = `c0ffeeab${"be68539007547034"}${"deadbeefcafe0123".repeat(3).slice(0, 40)}`; expect(sha).toHaveLength(64);
    for (const id of [sha, "ee38cc5b-ea46-5abe-9118-91681e075b35"]) for (const [now] of [HIDES["the audit log"]!, HIDES["a payer's text"]!]) expect(now(`hash ${id} kept`)).toBe(`hash ${id} kept`);
    expect(accountsMasked("0042de89370400440532013000")).toBe("0042\u20263000");
  });
  it("leaves a number that only has such a run inside it, and takes an address with what is glued before it", () => {
    for (const s of ["REF-XNL45RABO0987650123", "NL45RABO09876501234567X"]) expect([s, accountsMasked(s)]).toEqual([s, s]);
    expect(redact("to KvK 30291847GB82WEST12345698765432_pay@bank.test")).toBe("to KvK \u2026@bank.test");
  });
  it("names one number for what it is in the trail of calls", () => { expect(trail("card 4111 1111 1111 1111, paid to NL44-RABO-0123-4567-89")).toBe("card [number removed], paid to [account removed]"); expect(trail("from US12345678901234567")).toBe("from [account removed]"); });
  it("reads the account to pay behind the word IBAN, also with another one on the page and where its signs are mixed", () => {
    expect(accountToPay("IBAN: DE89\u20133704\u20130044\u20130532\u20130130\u201300\nBank: NL44 RABO 0123 4567 89")).toBe("DE89370400440532013000"); expect(accountToPay("IBAN DE89 3704 0044 05\u201332\u20130130\u201300")).toBe("DE89370400440532013000");
  });
  it("sees another account right behind an order number in a negotiation's words", () => { for (const j of ["-", "\u00b7"]) { expect(foreignIbans(`Order BE24-2026 ${"NL44 RABO 0123 4567 89".replaceAll(" ", j)}`, "x")).toContain("NL44RABO0123456789"); expect(foreignIbans("to NL45 RABO 0123 4567 89".replaceAll(" ", j).replace(j, " "), "x")).toEqual(["NL45RABO0123456789"]); } });
  it("keeps a telephone number that is set in the groups of no account", () => { for (const s of ["NO93.86.01.11.17.947", "NO93-86-01-11-17-947"]) expect([s, documentDigits(s)]).toEqual([s, "9386011117947"]); });
  it("knows every country it knew, each with the same length", () => { expect(IBAN_LENGTHS).toEqual(before.IBAN_LENGTHS); });
  it("finds and hides at least what was found and hidden before it, over 12,000 made-up lines", () => {
    const N = Number(process.env.ACCOUNT_LINES ?? 12_000), next = lines(Number(process.env.ACCOUNT_SEED ?? 20261231)), by: Record<string, { n: number; at: string }> = {};
    for (let i = 0; i < N; i++) { const line = next(); for (const w of wrongWith(line)) { const x = (by[w] ??= { n: 0, at: JSON.stringify(line.text) }); x.n++; if (JSON.stringify(line.text).length < x.at.length) x.at = JSON.stringify(line.text); } }
    expect(by).toEqual({});
  }, 900_000);
});
