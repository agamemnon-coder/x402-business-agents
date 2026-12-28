// One name for one state (26 Dec 2026): the Invoices list, its filters, Home, Welcome and an invoice's own page call a
// stopped invoice "Stopped", one that waits for a signature "Waits for Face ID" and one that may be paid "Ready to pay";
// Home and Welcome count the same payments. By the page's own functions, in both languages.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { OUTSIDE_WORDS } from "../cloud/src/consolePaidElsewhere.js";
import { PAYMENT_WORDS } from "../cloud/src/consolePayment.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { STAGE_WORDS } from "../cloud/src/consoleStage.js";
import { WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { textOf, type FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

const ORIGIN = "https://app.example", html = consolePage("n", { origin: ORIGIN, rpId: "app.example", engine: true } as never);
const page = <F>(expose: string, lang: "en" | "nl") => runPage<F>(html, expose, { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang } });
const NAMES = { en: { stopped: "Stopped", waits: "Waits for Face ID", ready: "Ready to pay" }, nl: { stopped: "Tegengehouden", waits: "Wacht op Face ID", ready: "Klaar om te betalen" } } as const;
const inv = (id: string, status: string, o: object = {}) => ({ id, status, vendor: "Bergtex", currency: "EUR", total: "800.00", findings: [], practice: true, unsettled: [], ...o });

describe.each(["en", "nl"] as const)("one name for one state (%s)", (l) => {
  const n = NAMES[l], T = TODAY_WORDS[l], P = PAYMENT_WORDS[l], W = WELCOME_WORDS[l];

  it("in the list, in the filters, on Home, on Welcome and on the invoice's page", () => {
    const word = page<(s: string, w?: string) => string>("stWord", l);
    for (const s of ["blocked", "needs_review", "needs_vendor"]) expect(word(s, "words of the server"), s).toBe(n.stopped);
    expect(word("waiting_cfo", "Waits for the CFO's Face ID")).toBe(n.waits);
    expect(word("ready")).toBe(n.ready);
    expect([T.f_held, T.sh_held, STAGE_WORDS[l].stop, OUTSIDE_WORDS[l].st_check, OUTSIDE_WORDS[l].st_hold]).toEqual(Array(5).fill(n.stopped));
    expect([MESSAGES[l]["filter.waiting_cfo"], T.sh_sign, T.need_h, W.r_sign]).toEqual(Array(4).fill(n.waits));
    expect([MESSAGES[l]["status.ready"], T.f_ready, T.ready_h, W.r_ready]).toEqual(Array(4).fill(n.ready));
    expect([P.held, P.blocked, P.waiting_cfo]).toEqual([`${n.stopped}. {why}.`, `${n.stopped}. {why}.`, `${n.waits}.`]);
    // The words these replaced are on none of the four.
    const all = JSON.stringify([T, W, P]);
    expect(all).not.toMatch(l === "en" ? /\b(Held|held for|are held|is held|to send for signing|Ready to send|Waits for your signature|Waits for your Face ID)\b/ : /vastgehouden|Vastgehouden|aangehouden|Geblokkeerd|te laten tekenen|Wacht op je handtekening|Wacht op jouw Face ID/);
  });

  it("Welcome's numbers are Home's: stopped, waiting for Face ID, paid; what is only ready is a row and in no number", () => {
    const items = [inv("AP-1", "waiting_cfo"), inv("AP-2", "waiting_cfo"), inv("AP-3", "waiting_cfo"), inv("AP-4", "ready"), inv("AP-5", "ready", { total: "90.00" }), inv("AP-6", "blocked"), inv("AP-7", "needs_review"), inv("AP-8", "paid", { total: "80.00" }), inv("AP-9", "paid")];
    const H = { stands: { "AP-3": "signed" }, paid: [{ invoice_id: "AP-8", by: "alone" }, { invoice_id: "AP-9", by: "signed" }] };
    const { home, lanes } = page<{ home: (m: object, i: object[], s: object) => { sign: object[]; held: object[]; ready: object[] }; lanes: () => { el: FakeElement; set: (i: object[], h: object, on: boolean) => void } }>("({home:homeCount,lanes:wlLanes})", l);
    const Q = home({ scopes: ["approve", "admin"] }, items, H.stands), box = lanes(); box.set(items, H, true);
    const lane = (k: string) => box.el.descendants().find((e) => e.id === `wl-lane-${k}`)!, number = (k: string) => textOf(lane(k).descendants().find((e) => e.tagName === "b" && e.className === "num"));
    expect([Q.held.length, Q.sign.length, Q.ready.length]).toEqual([2, 2, 2]);
    expect([number("stop"), number("sign"), number("pays")]).toEqual(l === "en" ? ["2", "2 waiting", "1 paid"] : ["2", "2 wachten", "1 betaald"]);
    expect(textOf(lane("sign"))).toContain(n.ready);
    expect(textOf(lane("pays"))).toContain(n.ready);
  });
});

describe("a batch that waits, on Home", () => {
  it("says how many payments, to whom and how much together, never a bare number of its own", () => {
    const rows = page<(l: object[], may: boolean) => FakeElement[]>("batchRows", "en")([{ ...inv("AP-1", "waiting_cfo"), in_batch: "P-0010" }, { ...inv("AP-2", "waiting_cfo", { vendor: "Stockline", total: "240.50" }), in_batch: "P-0010" }], true);
    const text = rows.map(textOf).join(" ");
    expect(text).toMatch(/2 payments.*Bergtex, Stockline.*€1,040\.50/);
    expect(text).not.toContain("P-0010");
  });
});

describe("Dutch amounts in Purser's own sentences", () => {
  it("a decimal comma and a point for thousands, and nothing else changed", () => {
    const nx = page<(s: string) => string>("nx", "nl"), en = page<(s: string) => string>("nx", "en");
    expect(nx("Something of EUR 1850.00, then 38.00 EUR and USD 1,250.40")).toBe("Something of EUR 1.850,00, then 38,00 EUR and USD 1.250,40");
    expect(nx("At most EUR 1,000 a payment, $25,000.00 and 5,000 EUR a day.")).toBe("At most EUR 1.000 a payment, $25.000,00 and 5.000 EUR a day.");
    expect(nx("terms v1.10, 1.0850, P-0007 and 10.20.30.40 stay")).toBe("terms v1.10, 1.0850, P-0007 and 10.20.30.40 stay");
    expect(en("EUR 1850.00")).toBe("EUR 1850.00");
  });
});

describe("who decided, for a person", () => {
  it("never a virtual test passkey or a key's id: the demo's payments are its CFO's", () => {
    for (const [l, who] of [["en", "The CFO of this demo"], ["nl", "De CFO van deze demo"]] as const) {
      const said = page<(s: string) => string>("whoSaid", l);
      expect(said("awx-1 virtual test passkey (passkey mLySmEc_)")).toBe(who);
      expect(said("Sam (passkey LkUDDsD-)")).toBe("Sam");
      expect(said("Purser's code")).toBe("Purser's code");
    }
  });
});

describe("the call about a changed account, on the invoice's page", () => {
  const held = (reasons: object[], o: object = {}) => ({ id: "AP-1", status: "blocked", vendor: "Bergtex", findings: [], hold: { clear: false, next: "callback", because: "x", filed: false, reasons }, ...o });
  const Q = 'the invoice announces a change of bank: "Unsere Bankverbindung hat sich geändert"';
  const card = (v: object, call: FakeElement | null) => page<(v: object, o: object) => FakeElement>("waysCard", "en")(v, { may: true, owner: true, call });
  const links = (e: FakeElement) => e.descendants().filter((x) => x.href === "#/callbacks").length;

  it("one way to it: the form stands in the card and the link beside it goes; without a form the link stays", () => {
    const make = page<(t: string, c: string) => FakeElement>("el", "en"), at = make("div", "bill-call-at") as FakeElement & { got?: () => void };
    const v = held([{ code: "bank_details_changed", detail: "another account", of: null }]), box = card(v, at);
    expect(links(box)).toBe(1);
    at.got!();
    expect(links(box)).toBe(0);
    expect(box.descendants()).toContain(at);
    expect(links(card(v, null))).toBe(1);
  });

  it("a sentence quoted from the bill and again from its mail is shown once; where a person signs over the reasons, each stands", () => {
    const twice = [{ code: "bank_change_language", detail: Q, of: null }, { code: "bank_change_language", detail: Q.replace("the invoice", "the e-mail it came in"), of: null }];
    const count = (e: FakeElement) => textOf(e).split("Unsere Bankverbindung").length - 1;
    expect(count(card(held(twice), null))).toBe(1);
    expect(count(card(held(twice, { hold: { clear: true, next: null, because: null, filed: false, reasons: twice } }), null))).toBeGreaterThan(1);
  });
});
