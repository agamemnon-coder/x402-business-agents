// Two refusals about the books that must never be read as each other (24 Dec 2026). `ap.booking_refused` is an alarm: a
// PAID payout is not what the CFO signed, so it is not booked as paid (src/ap/pay.ts). `ap.booking_change_refused` is small:
// a person's change of a bill's booking was refused and nothing changed (src/ap/changeBooking.ts), often on a bill nobody
// paid yet. The bill's own page and the activity say each in its own words, in both languages.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OWN_BANK_JS } from "../cloud/src/consoleOwnBank.js";
import { PAYMENT_JS } from "../cloud/src/consolePayment.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { HELD_JS } from "../cloud/src/consoleHeld.js";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { publicEvent } from "../src/engine/events.js";
import { eventLine } from "../src/ui/engineEvents.js";
import { I18N_JS, MESSAGES } from "../src/ui/i18n.js";

interface Page { happenedOf(i: object, evs: object[], x: object | null): { b: string; s: string; bad: boolean }[] }
const load = (nl: boolean): Page => runInNewContext(
  `${I18N_JS};const toCents=(v)=>Math.round(Number(v)*100);const snWords=()=>({signed:'a passkey'});const ENG_ON=true,AWX_ON=false,ME=null,S=null;const today='2026-12-22';
   ${OWN_BANK_JS};${TODAY_JS};${HELD_JS};const nx=(s)=>s;${PAYMENT_JS};${UI_JS};({happenedOf})`,
  { L: { lang: nl ? "nl" : "en", m: MESSAGES[nl ? "nl" : "en"], data: {} }, Intl, Date, setTimeout, document: { addEventListener: () => undefined }, addEventListener: () => undefined, el: () => ({}), ic: () => ({}) }) as Page;
const event = (name: string, actor: string, payload: object) => publicEvent({ seq: 1, ts: "2026-12-22T10:00:00.000Z", actor, event: name, subject: "AP-0001", payload_json: JSON.stringify(payload) });
const CHANGE = event("ap.booking_change_refused", "human", { by: "u_1", why: "this is not 9% VAT: the VAT on this line is 21.00 on 100.00" });
const ALARM = event("ap.booking_refused", "system", { proposal_id: "P-0001", reason: "P-0001: the stored terms do not match the approved hash" });
const bill = { id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "BER-1", currency: "EUR", total: "121.00", status: "ready", findings: [], read_by: "parser" };

describe("a refused change of the booking is not the alarm about a payout", () => {
  it("on an unpaid bill's page nothing says paid, and nothing is a warning", () => {
    for (const nl of [false, true]) {
      const rows = load(nl).happenedOf(bill, [event("ap.received", "system", { status: "ready", read_by: "parser", total: "121.00", currency: "EUR" }), CHANGE], null);
      expect(rows.map((r) => r.b).join(" | ")).not.toMatch(/paid|betaald/i);
      expect(rows.filter((r) => r.bad)).toEqual([]);
    }
  });

  it("in the activity each keeps its own sentence: only the change says that nothing changed, only the alarm names the signature", () => {
    expect(eventLine(CHANGE, "en").text).toMatch(/change of the booking was refused/);
    expect(eventLine(CHANGE, "nl").text).toMatch(/wijziging van de boeking is geweigerd/);
    expect(eventLine(ALARM, "en").text).toMatch(/not what the CFO signed.*not booked/);
    expect(eventLine(ALARM, "nl").text).toMatch(/niet wat de CFO tekende.*niet geboekt/);
    expect(eventLine(ALARM, "en").text).not.toMatch(/Nothing changed/);
    // The reason, the person and the terms stay in the audit log.
    expect([CHANGE.fields, ALARM.fields]).toEqual([{}, {}]);
  });

  it("the alarm still shows on the bill's own page", () => {
    expect(load(false).happenedOf(bill, [ALARM], null)).toMatchObject([{ b: "Paid, but not booked", bad: true }]);
    expect(load(true).happenedOf(bill, [ALARM], null)).toMatchObject([{ b: "Betaald, maar niet geboekt", bad: true }]);
  });
});
