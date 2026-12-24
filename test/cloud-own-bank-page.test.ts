// What the portal says about a bill paid from the company's own bank (22 Dec 2026): the pages' own pure functions, run on
// made-up answers, in English and Dutch. A file that was made is never called paid or sent; only the bank's own line says
// it was booked, and then it is the bank that says so. The engine and its refusals: test/cloud-own-bank.test.ts; the
// pages themselves, with real passkey ceremonies: test/browser/own-bank.check.ts.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { NL_EXACT } from "../cloud/src/consoleNl.js";
import { OWN_BANK_JS, OWN_BANK_PAGE_WORDS } from "../cloud/src/consoleOwnBank.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { HELD_JS } from "../cloud/src/consoleHeld.js";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { publicEvent } from "../src/engine/events.js";
import { RECON_FLAGS, RECON_OUTCOMES } from "../src/payouts/statementRecon.js";
import { OWN_BANK_WORDS, ownBankWords, type OwnBankStateName } from "../src/lib/ownBankWords.js";
import { consolePage } from "../cloud/src/console.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";

interface Own { state: OwnBankStateName; on?: string | null; flag?: string | null; reopened?: true; reopens?: true; in_books?: true; lines?: { key: string; flag: string; amount: string; currency: string; on: string | null }[] }
interface Page {
  obState(o: Own): string; obSays(o: Own): [string, boolean?][]; payState(i: object, p: object | null): string;
  happenedOf(i: object, evs: object[], x: object | null): { b: string; s: string; bad: boolean; no?: boolean }[]; trailOf(i: object, entries: object[] | null): [string, string, string, string][];
}
const load = (nl: boolean): Page => runInNewContext(
  `${I18N_JS};const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({signed:'a passkey'});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-22';
   ${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${PAYMENT_JS};${UI_JS};({obState,obSays,payState,happenedOf,trailOf})`,
  { L: { lang: nl ? "nl" : "en", m: MESSAGES[nl ? "nl" : "en"], data: {} }, Intl, Date, setTimeout, document: { addEventListener: () => undefined }, addEventListener: () => undefined, el: () => ({}), ic: () => ({}) }) as Page;
const EN = load(false), NL = load(true);
const inv = (o: object = {}) => ({ id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "BER-1", currency: "EUR", total: "491.81", status: "waiting_cfo", proposal_id: "P-1", findings: [], ...o });
const STATES: Own[] = [{ state: "filed" }, { state: "pending" }, { state: "booked", on: "2026-12-03" }, { state: "returned", on: "2026-12-04" }, { state: "check", flag: "amount_mismatch" }, { state: "unpaid" }];
/** An owner recorded that the bank paid it: the only sentence that says paid, and it says whose word it is. */
const CONFIRMED: Own = { state: "confirmed" };
/** "paid" said as a fact, not as "not paid". */
const PAID = /(?<!not )(?<!nothing )\bpaid\b(?! from)|(?<!niet )\bbetaald\b/i;

describe("where a bank file stands, in one sentence", () => {
  it("no state is ever called paid or sent, in either language, on the page, in its head and in the trail", () => {
    for (const [P, w] of [[EN, "Sent"], [NL, "Verstuurd"]] as const) for (const o of STATES) {
      const own_bank = { on: null, flag: null, ...o };
      for (const s of [P.obState(own_bank), P.payState(inv({ own_bank }), { kind: "bank_file_payment", status: "EXECUTED" }), P.trailOf(inv({ own_bank }), [])[3]![3]]) {
        expect(s, o.state).not.toMatch(PAID);
        expect(s, o.state).not.toMatch(new RegExp(`^${w}`));
      }
    }
    expect(EN.obState({ state: "filed" })).toBe("File ready, not paid yet");
    expect(NL.obState({ state: "filed" })).toBe("Bestand klaar, nog niet betaald");
    expect(EN.obState({ state: "booked", on: "2026-12-03" })).toMatch(/^Your bank booked it on /);
    expect(NL.obState({ state: "booked", on: "2026-12-03" })).toMatch(/^Je bank boekte hem op /);
  });
  it("the paid step follows the books, and the words say whether they hold it", () => {
    for (const o of STATES) expect(EN.trailOf(inv({ own_bank: { on: null, flag: null, ...o } }), [])[3]![2], o.state).toBe("now");
    expect(EN.obSays({ state: "booked", on: "2026-12-03" })[0]![0]).toMatch(/books do not hold it yet, so this invoice still counts as open there/);
    expect(NL.obSays({ state: "booked", on: "2026-12-03" })[0]![0]).toMatch(/In Pursers boeken staat dat nog niet, dus daar is deze factuur nog open/);
    expect(EN.obSays({ state: "booked", on: "2026-12-03", in_books: true })[0]![0]).toMatch(/counts as paid in Purser's books/);
    expect(NL.obSays({ state: "booked", on: "2026-12-03", in_books: true })[0]![0]).toMatch(/In Pursers boeken telt deze factuur als betaald/);
    // What an owner recorded is not the bank's statement: the books never follow it, and the page says so.
    expect(EN.obSays(CONFIRMED)[0]![0]).toMatch(/books follow only your bank's own statement, so this invoice still counts as open/);
    expect(NL.obSays(CONFIRMED)[0]![0]).toMatch(/volgen alleen het afschrift van je bank zelf, dus daar staat deze factuur nog open/);
  });
  it("what an owner recorded of the bank reads as such: paid is never \"not paid yet\", and not paid warns before a second upload", () => {
    expect([EN.obState(CONFIRMED), NL.obState(CONFIRMED)]).toEqual(["Your bank paid it, an owner recorded", "Je bank heeft hem betaald, legde een eigenaar vast"]);
    for (const P of [EN, NL]) {
      const all = [P.obState(CONFIRMED), P.payState(inv({ own_bank: { on: null, flag: null, ...CONFIRMED } }), null), ...P.obSays(CONFIRMED).map((x) => x[0])].join(" ");
      expect(all).not.toMatch(/not paid yet|nog niet betaald|undefined/);
      // Not paid, with a line that still shows it: said as whose word it is, never "booked", and the file stays closed.
      const unpaid = [P.obState({ state: "unpaid" }), ...P.obSays({ state: "unpaid" }).map((x) => x[0])].join(" ");
      expect(unpaid).toMatch(/did not pay it, an owner recorded.*file stays closed|niet betaald, legde een eigenaar vast.*bestand blijft dicht/);
      expect(unpaid).not.toMatch(/booked it|geboekt|undefined/);
      expect(P.obSays({ state: "pending" })[0]![0]).toMatch(/If your bank dropped it, ask them\. Purser does not hand this file out again\.|Purser geeft dit bestand niet opnieuw\./);
      expect(P.obSays({ state: "filed", reopened: true })[0]).toEqual([expect.stringMatching(/may still hold the first file|kan het eerste bestand nog hebben liggen/), true]);
    }
  });
  it("two flagged lines are both on the page, each with its amount and day", () => {
    const line = (flag: string, amount: string) => ({ key: flag, flag, amount, currency: "EUR", on: "2026-12-03" });
    const said = EN.obSays({ state: "check", flag: "duplicate_booking", lines: [line("amount_mismatch", "1.00"), line("duplicate_booking", "2.00")] });
    expect(said.map((x) => x[1])).toEqual([true, true, undefined]);
    expect(said[0]![0]).toMatch(/1\.00 on .*2026: The amount on the statement is not the amount that was signed\.$/);
    expect(said[1]![0]).toMatch(/2\.00 on .*2026: This payment is in your statements more than once\..*same line read twice.*The bank paid it/);
  });
  it("a line from before the file never says it is another payment", () => {
    for (const w of [OWN_BANK_PAGE_WORDS.en.f_booked_before_file, OWN_BANK_PAGE_WORDS.nl.f_booked_before_file]) expect(w).toMatch(/may already have been made|misschien al gedaan/);
  });
  it("a file that is ready says it is a test file and not to upload it to a real bank", () => {
    expect(EN.obSays({ state: "filed" }).map((x) => x[0]).join(" ")).toMatch(/This is a test file.*Do not upload it to a real bank.*Until then this is not paid/);
    expect(NL.obSays({ state: "filed" }).map((x) => x[0]).join(" ")).toMatch(/Dit is een testbestand.*niet bij een echte bank/);
  });
  it("every way a line can differ from what was signed has its own words, as a warning", () => {
    const flags = [...RECON_FLAGS].filter((f) => f !== "unknown_end_to_end_id"); // that one names no payment of ours
    for (const flag of flags) for (const P of [EN, NL]) {
      const [first] = P.obSays({ state: "check", flag });
      expect(first![1], flag).toBe(true);
      expect(first![0], flag).not.toMatch(/^f_|h_check|undefined/);
    }
    expect(EN.obSays({ state: "check", flag: "amount_mismatch" })[0]![0]).toBe("The amount on the statement is not the amount that was signed.");
  });
  it("the trail's last step says since when the bill is in the books, or nothing: never an entry's own words or a count", () => {
    const acc = { source_key: "ap-accrual|AP-0001", posting_date: "2026-12-01" }, pay = { source_key: "pay|P-1", posting_date: "2026-12-05" };
    const last = (P: Page, i: object, es: object[] | null) => { const s = P.trailOf(inv(i), es); return [s.at(-1)![3], s.at(-1)![2]]; };
    expect(last(EN, {}, null)).toEqual(["", "todo"]);
    expect(last(EN, {}, [])).toEqual(["", "todo"]);
    expect(last(EN, {}, [acc])[0]).toMatch(/^In your books since 1 Dec/);
    expect(last(NL, {}, [acc])[0]).toMatch(/^In je boeken sinds 1 dec/);
    expect(last(EN, {}, [acc])[1]).toBe("todo"); // in the books is not paid
    expect(last(EN, { status: "paid", paid_at: "2026-12-05" }, [acc, pay])).toEqual([expect.stringMatching(/^In your books since 5 Dec/), "done"]);
    expect(last(EN, { status: "rejected" }, [acc])[0]).toBe("");
  });
  it("after a person's own passkey the card says they signed it; the key's id and the engine's words are in the fold", () => {
    const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
    expect(html).toContain("note(t('cs.eng.you_signed',{when:stamp(new Date().toISOString())}),'ok')");
    expect(html).toContain("...terms(p),print(p),el('p','fine',r.message)])");
    expect(html).not.toContain("note(r.message,'ok')");
    expect(MESSAGES.en["cs.eng.you_signed"]).toBe("You signed this payment, {when}.");
  });
  it("signed and still in the cancel window: no file yet, and nothing says it was sent", () => {
    const s = EN.payState(inv(), { kind: "bank_file_payment", status: "APPROVED" });
    expect(s).toBe("Signed. Its file is made when the cancel window ends.");
    expect(EN.payState(inv(), { kind: "bank_file_payment", status: "PENDING_APPROVAL" })).toMatch(/^Waits/);
  });
  it("the console and the engine say the same words", () => {
    for (const lang of ["en", "nl"] as const) expect(Object.keys(OWN_BANK_WORDS[lang])).toEqual(Object.keys(OWN_BANK_WORDS.en));
    expect(ownBankWords({ state: "booked", on: "3 Dec" }, "en")).toBe("Your bank booked it on 3 Dec");
    expect(ownBankWords({ state: "filed", on: null }, "nl")).toBe(NL.obState({ state: "filed" }));
    expect(Object.keys(OWN_BANK_PAGE_WORDS.nl)).toEqual(Object.keys(OWN_BANK_PAGE_WORDS.en));
  });
});

describe("what happened, from the engine's own events", () => {
  it("every way a statement line can end is on the events' allowlist, with the payment and the day and nothing else", () => {
    for (const o of RECON_OUTCOMES) expect(publicEvent({ seq: 1, ts: "2026-12-22T10:00:00Z", actor: "human", event: `bank_statement.${o}`, subject: "P-1", payload_json: JSON.stringify({ proposal_id: "P-1", booking_date: "2026-12-03", amount: "1.00", counterparty: "X", remittance: "free text" }) }), o)
      .toMatchObject({ subject: "P-1", fields: { proposal_id: "P-1", booking_date: "2026-12-03" } });
    expect(Object.keys(publicEvent({ seq: 1, ts: "2026-12-22T10:00:00Z", actor: "human", event: "bank_statement.booked", subject: "P-1", payload_json: JSON.stringify({ proposal_id: "P-1", amount: "1.00" }) }).fields)).toEqual(["proposal_id"]);
  });
  const ev = (event: string, fields: object = {}, ts = "2026-12-22T10:00:00Z") => ({ event, subject: "P-1", fields: { proposal_id: "P-1", ...fields }, ts });
  it("a file made, then the bank's line: neither reads as paid", () => {
    const rows = EN.happenedOf(inv({ own_bank: { state: "booked", on: "2026-12-03", flag: null } }), [ev("proposal.created"), ev("proposal.approved", { method: "passkey" }), ev("bank_file.filed"), ev("bank_statement.booked", { booking_date: "2026-12-03" })], { proposal: { id: "P-1", status: "EXECUTED", kind: "bank_file_payment" }, alone_limit: null });
    const said = rows.map((r) => r.b);
    expect(said).toContain("The test file was made, not paid yet");
    expect(said.at(-1)).toMatch(/^Your bank booked it on /);
    expect(said.join(" ")).not.toMatch(PAID);
    expect(rows.some((r) => r.bad)).toBe(false);
  });
  it("a line with another amount stands out, and says what differs", () => {
    const rows = EN.happenedOf(inv({ own_bank: { state: "check", on: null, flag: "amount_mismatch" } }), [ev("bank_file.filed"), ev("bank_statement.amount_mismatch")], null);
    expect(rows.at(-1)).toMatchObject({ bad: true, no: false, b: "Your bank statement shows something else than was signed", s: "The amount on the statement is not the amount that was signed." });
  });
});

it("every refusal of the own bank route has its Dutch, word for word as the engine writes it", () => {
  const src = readFileSync(new URL("../src/payouts/ownBank.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/lib/sepaAccount.ts", import.meta.url), "utf8") + readFileSync(new URL("../cloud/src/auth.ts", import.meta.url), "utf8");
  const said = Object.keys(NL_EXACT).filter((k) => /^(the account's name is missing|this is not a (valid IBAN|BIC)|Purser takes test IBANs only|your company's own bank account is not set|this bill was agreed by negotiation|the invoice asks to pay your company's own|this payment's exact terms hold)/.test(k));
  expect(said).toHaveLength(8);
  for (const k of said) expect(src.includes(k), k).toBe(true);
});
