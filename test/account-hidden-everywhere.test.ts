// One table (31 Dec 2026): every way an IBAN is written, through every place that hides one, refuses to send one or finds one on a paper. They ask the one
// reader (src/lib/personalData.ts, src/lib/iban.ts), and beside it what each had of its own: an IBAN with a wrong check number stays hidden there as well.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { namesSomeone } from "../cloud/src/copiesElsewhere.js";
import { redact } from "../cloud/src/log.js";
import { OWN_FIND_JS } from "../cloud/src/ownRead.js";
import { redact as trail } from "../src/airwallex/apiTrail.js";
import { plainlyABill } from "../src/ap/billWords.js";
import { withholdPaymentDetails } from "../src/autonomy/bus.js";
import { personalIn } from "../src/breach/cases.js";
import { masked } from "../src/engine/events.js";
import { redactRequest } from "../src/erp/connector.js";
import { withoutAccounts } from "../src/finder/facts.js";
import { assertSafeBody } from "../src/hub/runs.js";
import { ibanValid } from "../src/lib/iban.js";
import { accountsMasked, accountsMaskedJson, withoutAccountsOrAddresses } from "../src/lib/personalData.js";
import { pushPayloadRefusal } from "../src/lib/pushPayload.js";
import { cleanDetail } from "../src/lib/securityEvents.js";
import { documentDigits, withoutIbans } from "../src/policy/printedContacts.js";

const JOINS: Record<string, string> = { "in one piece": "", spaces: " ", "two spaces": "  ", "a space that holds": "\u00a0", tabs: "\t", hyphens: "-", "hyphens that hold": "\u2011", "en dashes": "\u2013", minuses: "\u2212", "dashes with spaces": " - ", dots: ".", "middle dots": "\u00b7", bullets: "\u2022", underscores: "_", strokes: "/" };
/** Right ones: a bank code in letters, figures alone, letters among the figures, a short one. And two whose check number is wrong. */
const RIGHT = ["NL44 RABO 0123 4567 89", "DE89 3704 0044 0532 0130 00", "IT60 X054 2811 1010 0000 0123 456", "BE68 5390 0754 7034"], WRONG = ["NL45 RABO 0987 6501 23", "DE88 3704 0044 0532 0130 00"];
const flat = (s: string): string => s.replace(/[^A-Za-z0-9]/g, "");
/** What is left of a text in this place; a place that refuses it whole leaves nothing. */
type Place = (text: string) => string;
const run = { id: "w-1234567890/P-0001", agent: "support", amount: null, currency: null, check: "pass" as const, rule: "r", human: "waiting" as const };
const HIDES: Record<string, Place> = {
  "a log line of the cloud": redact,
  "a security event": (t) => String(cleanDetail({ note: t }).note),
  "a notice to a phone": (t) => (/reads as an IBAN/.test(pushPayloadRefusal(JSON.stringify({ type: "n", title: "Purser", body: t, url: "/" })) ?? "") ? "" : t),
  "the trail of calls": trail,
  "a request to the bookkeeping": (t) => String(redactRequest({ method: "POST", url: "https://books.test/x", headers: {}, body: JSON.stringify({ memo: t }) }).body),
  "what goes to the hub": (t) => { try { assertSafeBody({ mode: "dry-run", title: "Purser", runs: [{ ...run, what: t }] }); return t; } catch (e) { return /an IBAN/.test((e as Error).message) ? "" : t; } },
  "a note on a breach": (t) => (personalIn(t) === "iban" ? "" : t),
  "a proof others read": (t) => (namesSomeone(t) ? "" : t),
  "the audit log": (t) => JSON.stringify(accountsMaskedJson({ a: [t] })),
  "a payer's text": withoutAccountsOrAddresses,
  "a page's event": (t) => masked(t, 500)!,
  "what the Finder keeps": withoutAccounts,
};
/** These take a text's account for one only when it checks out: elsewhere a word would go. */
const ONLY_RIGHT: Record<string, Place> = {
  "one agent's message to another": (t) => withholdPaymentDetails(t).text,
  "a sentence about a call-back": (t) => withoutIbans(t),
};
const cases = (list: readonly string[]): [string, string, string][] => list.flatMap((iban) => Object.entries(JOINS).map(([how, j]): [string, string, string] => [iban, how, iban.replaceAll(" ", j)]));
/** No six signs of it in a row are left, but for its beginning and its end. */
const gone = (iban: string, left: string): boolean => { const a = flat(iban), l = flat(left); for (let i = 4; i + 6 <= a.length; i++) if (l.includes(a.slice(i, i + 6))) return false; return true; };

describe("an account in each form it is written in", () => {
  it("is of four that check out and two that do not", () => { expect([...RIGHT, ...WRONG].map((x) => ibanValid(flat(x)))).toEqual([true, true, true, true, false, false]); });
  for (const [place, of] of Object.entries(HIDES)) it(`${place}: hidden, also with a wrong check number, and the words round it stay`, () => {
    const open = cases([...RIGHT, ...WRONG]).filter(([iban, , written]) => !gone(iban, of(`Please pay ${written}, thanks`))).map(([iban, how]) => `${iban} with ${how}`); expect(open).toEqual([]);
    for (const [, , written] of cases(RIGHT.slice(0, 1))) { const left = of(`Please pay ${written}, thanks`); if (left) { expect(left).toContain("Please pay "); expect(left).toContain(", thanks"); } }
    expect(of("Please pay by Friday, thanks")).toContain("Please pay by Friday, thanks");
  });
  for (const [place, of] of Object.entries(ONLY_RIGHT)) it(`${place}: hidden where it checks out`, () => {
    expect(cases(RIGHT).filter(([iban, , written]) => !gone(iban, of(`Please pay ${written}, thanks`))).map(([iban, how]) => `${iban} with ${how}`)).toEqual([]);
    expect(of("Please pay by Friday, thanks")).toBe("Please pay by Friday, thanks");
  });
  it("the number of a paper's own telephone: an account's figures are none of them, and a number beside it is", () => {
    for (const [iban, how, written] of cases(RIGHT)) expect([iban, how, documentDigits(`Rekening ${written}\nBel 010 123 45 67`)]).toEqual([iban, how, "0101234567"]);
    // One that runs on is a longer number, and is read whole.
    for (const j of [".", "-", "\u2013", "/", "_"]) expect([j, documentDigits(["NL44", "RABO", "0123", "4567", "891"].join(j))]).toEqual([j, "4401234567891"]);
    // Groups of four, or it is not printed as one: a telephone number set among the groups of an account is still read.
    for (const j of [" ", ".", "-", "/"]) expect(documentDigits(["DE45", "Call", "030", "5550", "1234", "Bob"].join(j))).toContain("0305550");
  });
  it("a person's own device finds it on the paper, and says its last four", () => {
    const find = runInNewContext(`${OWN_FIND_JS};({ownFind})`) as { ownFind(p: unknown[][]): Record<string, { v: unknown }> };
    const on = (...s: string[]) => find.ownFind([s.map((x, i) => ({ s: x, x0: .1, x1: .5, y0: .1 + i / 10, y1: .12 + i / 10, h: .012 }))]).iban?.v;
    for (const [iban, how, written] of cases(RIGHT)) expect([iban, how, on(`IBAN: ${written}`)]).toEqual([iban, how, flat(iban).slice(-4)]);
    for (const [, how, written] of cases(WRONG)) expect([how, on(`IBAN: ${written}`)]).toEqual([how, undefined]);
    // Two different ones: which is meant is the person's to say, in whatever form the second stands.
    for (const [, how, written] of cases([RIGHT[0]!])) expect([how, on(`IBAN: ${RIGHT[1]!}`, `Bank: ${written}`)]).toEqual([how, undefined]);
  });
  it("a heading with an account behind it is no bill's name", () => {
    const bill = (after: string) => plainlyABill(`Bank Zuid\nRekening ${after}\nDatum 1 december 2026\nTotaal te betalen € 100,00`, "Northwind B.V."); expect(bill("2026-118")).toBe(true);
    for (const [iban, how, written] of cases(RIGHT)) expect([iban, how, bill(written)]).toEqual([iban, how, false]);
  });
});

describe("what is no account stays as it is", () => {
  it("days, orders, sums, ids and words with the same signs", () => {
    for (const s of ["Delivered 2026-12-01 to 2026-12-31", "Order NL-2026/1187.01", "PO24-2026-1187-01", "EUR 1.853,00", "a.b_c/d-e", "docs/security/runbooks/prompt-injection.md", "2026-12-31T10:00:00.000Z", "NL44-RABO-0123"]) {
      for (const place of ["a log line of the cloud", "a security event", "the trail of calls", "the audit log", "a request to the bookkeeping"]) expect([place, HIDES[place]!(s)]).toEqual([place, expect.stringContaining(s)]);
      expect([s, accountsMasked(s), withoutIbans(s), withholdPaymentDetails(s).text]).toEqual([s, s, s, s]);
    }
  });
  it("and an id of a payout is not cut in the audit log", () => { const id = "ee38cc5b-ea46-5abe-9118-91681e075b35"; expect([accountsMasked(id), redact(id), trail(id)]).toEqual([id, id, id]); });
});
