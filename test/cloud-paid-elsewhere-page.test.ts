// The company's own invoice on the console's pages (24 Dec 2026; cloud/src/consolePaidElsewhere.ts): what Purser says of
// it and "I paid this at my own bank", run against a small stand-in for the page. Held here, refusals first: nothing but
// the answer "pay" stands with a green check or leaves the held list; the page sends only what a person chose; no words
// claim Purser paid a closed bill; Dutch has every sentence English has.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { CLOSABLE } from "../src/ap/paidElsewhere.js";
import { consolePage } from "../cloud/src/console.js";
import { OUTSIDE_JS, OUTSIDE_WORDS } from "../cloud/src/consolePaidElsewhere.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { FIX_JS } from "../cloud/src/consoleFix.js";
import { HOLDS_JS } from "../cloud/src/consoleHolds.js";
import { OWN_WORDS } from "../cloud/src/ownInvoice.js";
import { STAGE_JS } from "../cloud/src/consoleStage.js";
import { WAYS_JS, WAYS_WORDS } from "../cloud/src/consoleWays.js";
import { MAIL_LEFT_JS, MAIL_WORDS } from "../cloud/src/consoleMailLeft.js";

interface El { tag: string; kids: El[]; text: string; value: string; checked: boolean; hidden: boolean; type: string; id: string; dataset: Record<string, string>; onclick?: () => void }
interface Page {
  ouOpen(status: string): boolean; waysCard(v: object, o: object): El | null; outsideCard(v: object, o: object): El | null; draftCard(v: object, o: object): El | null; ownBillCard(v: object, o: object): El | null; ownSays(i: object): string | null; ownPay(i: object): boolean; ownChip(i: object): El | null; ownNext(i: object): string; ownFindings(i: object): { code: string }[];
  heldWhy(i: object): string; homeCount(m: object, items: object[]): { held: { id: string }[]; n: number };
}
const all = (e: El): El[] => [e, ...e.kids.flatMap(all)];
const words = (e: El): string => (e.text + e.kids.map(words).join(" ")).replace(/\s+/g, " ").trim();

/** The quiet link under a card, the page's own (cloud/src/consoleStage.ts). */
const ASIDE = /function sgAside\(.*/.exec(STAGE_JS)![0];

function page(nl: boolean, answer: (path: string, o: { body?: object }) => Promise<object>, kept: string[] = [], ways = false): Page {
  const el = (tag: string, _c?: string, kids?: unknown): El => {
    const e = { tag, kids: [] as El[], text: "", value: "", checked: false, hidden: false, disabled: false, type: "", dataset: {}, focus: () => undefined, setAttribute: () => undefined } as unknown as El & Record<string, unknown>;
    const add = (k: unknown): void => { if (k === null || k === undefined) return; if (Array.isArray(k)) k.forEach(add); else if (typeof k === "object") e.kids.push(k as El); else { const x = el("#text"); x.text = String(k); e.kids.push(x); } };
    Object.assign(e, { append: (...k: unknown[]) => add(k), after: (k: unknown) => add(k), remove: () => { e.gone = true; }, replaceChildren: (...k: unknown[]) => { e.kids = []; add(k); },
      querySelector: (q: string) => all(e).find((x) => x.tag === "input" && (!q.includes(":checked") || x.checked)) ?? null, querySelectorAll: () => all(e).filter((x) => x.tag === "input") });
    add(kids);
    return e;
  };
  class Expired extends Error {}
  const text = { NL: nl, el, ic: () => null, btn: (l: string) => el("button", "", l), fld: (l: string, x: unknown) => el("div", "", [l, x]), note: (s: string) => el("p", "", s), t: (k: string) => k, finding: (f: { detail?: string }) => f.detail ?? "", cap: (x: string) => x, nb: (s: string) => s, day: (d: string) => d, today: "2026-12-24", isCn: () => false,
    how: (k: string) => k, answerLost: () => false, hoKeep: (s: string) => { kept.push(s); }, Expired, api: answer, encodeURIComponent, document: { querySelector: () => null }, S: null };
  return runInNewContext(`${ways ? `${FIX_JS};${HOLDS_JS};${ASIDE};${WAYS_JS}` : ""};${OUTSIDE_JS};${TODAY_JS};({${ways ? "waysCard," : ""}outsideCard,draftCard,ownBillCard,ownSays,ownPay,ownChip,ownNext,ownFindings,heldWhy,homeCount,ouOpen})`, text) as Page;
}
const none = async () => ({});
const REAL = { code: "sandbox_real_iban", level: "block" }, FRESH = { code: "new_supplier", level: "wait" };
const own = (o: object | undefined, more: object[] = []) => ({ id: "AP-0009", status: "blocked", vendor: "Van Dijk Techniek B.V.", account_ending: "6789", findings: [REAL, FRESH, ...more], own: o, outside: { closed: null, can_close: true } });
const PAY = own({ say: "pay" }), CHECK = own({ say: "check", because: "other_account" }), HOLD = own({ say: "hold", code: "bank_details_changed" }, [{ code: "bank_details_changed", level: "review" }]);
const may = { may: true, moved: async () => undefined };

describe("the question whether it was paid another way", () => {
  it("stands only while the bill can still be closed that way: the page's own list is the engine's", () => {
    for (const s of ["blocked", "needs_review", "needs_vendor", "ready", "waiting_cfo", "paid", "paid_elsewhere", "rejected"] as const) expect(page(false, none).ouOpen(s), s).toBe(CLOSABLE.has(s));
  });
});

describe("only the answer 'pay' reads as fine", () => {
  const P = page(false, none);
  it("a check, a hold, an answer the page does not know, or none: no card to pay, and it stays among what is held", () => {
    for (const i of [CHECK, HOLD, own({ say: "yes" }), own(undefined), { ...PAY, status: "needs_review" }]) {
      expect(P.ownPay(i)).toBe(false);
      expect(P.ownBillCard(i, may)).toBeNull();
      expect(P.homeCount({ scopes: ["admin"] }, [i]).held).toHaveLength(1);
    }
    expect(P.homeCount({ scopes: ["admin"] }, [PAY]).held).toEqual([]);
  });
  it("says what to do about each, never the sandbox's own stop", () => {
    expect(P.ownNext(CHECK)).toBe("It is not the account on your supplier list. Call them on a number you already had.");
    expect(P.heldWhy(CHECK)).toBe("Check this account with the supplier first");
    expect(P.heldWhy(HOLD)).toBe("Bank account differs from the one on file");
    for (const i of [CHECK, HOLD]) expect(P.heldWhy(i) + P.ownNext(i)).not.toMatch(/pilot never pays|New supplier/);
  });
  it.each([["en", false], ["nl", true]] as const)("the invoice's own card gives the reason of a check and of a hold, never \"Purser does not know this supplier\" (%s)", (lang, nl) => {
    const Q = page(nl, none, [], true), hold = { clear: false, because: "new_supplier", next: "supplier", reasons: [] };
    const card = (i: object) => words(Q.waysCard({ ...i, hold }, { ...may, owner: true })!);
    for (const because of ["other_account", "not_listed", "last4_only", "no_account"] as const) expect(card(own({ say: "check", because })), because).toContain(OWN_WORDS[lang][because]);
    const LATE = own({ say: "hold", code: "overdue" }, [{ code: "overdue", level: "warn" }]), NOT = own({ say: "hold", code: "not_checked" });
    expect(card(LATE)).toContain(Q.heldWhy(LATE));
    expect(card(NOT)).toContain(nl ? "Nog niet vergeleken met je andere facturen. Betaal hem nog niet." : "Not checked against your other invoices yet. Do not pay it yet.");
    for (const i of [CHECK, LATE, NOT]) { expect(card(i)).not.toContain(WAYS_WORDS[lang].supplier); expect(card(i)).not.toContain(OWN_WORDS[lang].pay); }
    // Any other invoice of a supplier not on file keeps its sentence when something else is held too. With nothing else to
    // solve, the payment's card says what to do (test/new-supplier-way.test.ts) and this one is the quiet no under it.
    expect(card({ id: "AP-0001", status: "needs_vendor", findings: [FRESH, { code: "hidden_text", level: "review" }] })).toContain(WAYS_WORDS[lang].supplier);
    expect(card({ id: "AP-0001", status: "needs_vendor", findings: [FRESH] })).toBe(WAYS_WORDS[lang].stop);
    expect(Q.waysCard({ ...PAY, hold }, may)).toBeNull();
  });
  it.each([["en", false], ["nl", true]] as const)("a bill its supplier collects: the card says so and leads to the copy that says it (%s)", (lang, nl) => {
    const Q = page(nl, none, [], true), LATE = { code: "overdue", level: "warn" }, W = WAYS_WORDS[lang];
    const HELD = { ...own({ say: "hold", code: "direct_debit" }, [LATE]), hold: { clear: false, because: "new_supplier", next: "supplier", reasons: [] }, debit_hold: { notice: "N-0", says: "x", of: "AP-0010" } };
    const card = Q.waysCard(HELD, { ...may, owner: true })!;
    expect(words(card)).toContain(W.debit_of.replaceAll("{of}", "AP-0010"));
    expect(all(card).some((e) => e.dataset.act === "go_debit_of")).toBe(true);
    expect(Q.heldWhy(HELD)).toMatch(nl ? /schrijft dit zelf af/ : /collects this itself/);
    // Also beside another reason a person could answer: this one goes first.
    const TWO = { ...HELD, hold: { clear: true, because: null, next: null, reasons: [{ code: "possible_duplicate", detail: "x", of: "AP-0001" }] } };
    expect(words(Q.waysCard(TWO, { ...may, owner: true })!)).toContain(W.debit_of.replaceAll("{of}", "AP-0010"));
    expect(Q.ownBillCard(HELD, may)).toBeNull();
  });
  it.each([["en", false], ["nl", true]] as const)("a hold an owner can end: no word of a payment or a signature by Purser, and once ended the card says who looked (%s)", (lang, nl) => {
    const Q = page(nl, none, [], true), twin = { code: "possible_duplicate", level: "review" }, W = WAYS_WORDS[lang];
    const HELD = { ...own({ say: "hold", code: "possible_duplicate" }, [twin]), hold: { clear: true, because: null, next: null, reasons: [{ code: "possible_duplicate", detail: "x", of: "AP-0001" }] } };
    const card = Q.waysCard(HELD, { ...may, owner: true })!;
    expect(words(card)).toContain(W.own_clear);
    expect(all(card).some((e) => e.dataset.act === "clear_hold")).toBe(true);
    for (const k of ["own_clear", "own_fixed", "own_carry_done", "own_debit_done"] as const) expect(W[k], k).not.toMatch(/signature|handtekening/);
    const NOTES = [{ ...twin, level: "warn", cleared: true }, { code: "cleared_by_person", level: "warn" }], DONE = own({ say: "pay" }, NOTES);
    expect(Q.ownFindings(DONE)).toEqual([]);
    expect(words(Q.ownBillCard(DONE, may)!)).toContain(OUTSIDE_WORDS[lang].pay_sc.replace("{n}", "6789"));
    expect(words(Q.ownBillCard(PAY, may)!)).toContain(OUTSIDE_WORDS[lang].pay_s.replace("{n}", "6789"));
    // Something else still stands: that is the reason, not the one that was answered.
    expect(Q.heldWhy(own({ say: "hold", code: "overdue" }, [...NOTES, { code: "overdue", level: "warn" }]))).toBe(Q.heldWhy(own({ say: "hold", code: "overdue" }, [{ code: "overdue", level: "warn" }])));
  });
  it("on its page only what else was found is a finding, open or closed; any other invoice keeps them all", () => {
    const BAD = { code: "bank_details_changed", level: "block" }, codes = (o: object) => P.ownFindings(o).map((f) => f.code);
    for (const status of ["blocked", "paid_elsewhere"]) { expect(codes({ status, findings: [REAL, FRESH] })).toEqual([]); expect(codes({ status, findings: [REAL, BAD] })).toEqual(["bank_details_changed"]); }
    expect(codes({ status: "needs_vendor", findings: [FRESH] })).toEqual(["new_supplier"]);
  });
  it("one that a check really blocks keeps the red chip", () => {
    expect(P.ownChip(own({ say: "hold", code: "duplicate" }, [{ code: "duplicate", level: "block" }]))).toBeNull();
    expect(words(P.ownChip(PAY)!)).toBe("Checked");
    // One name for one state: what waits for a check is stopped, as in every list (26 Dec 2026).
    expect(words(P.ownChip(CHECK)!)).toBe("Stopped");
  });
});

describe("I paid this at my own bank", () => {
  it("is offered to nobody who may not handle invoices, and for no bill it does not fit", () => {
    const P = page(false, none);
    const open = { closed: null, can_close: true }, V = (outside: object | null) => ({ id: "AP-0001", status: "ready", vendor: "KPN B.V.", findings: [], outside });
    expect(P.outsideCard(V(open), { ...may, may: false })).toBeNull();
    expect(P.outsideCard(V(null), may)).toBeNull();
    expect(P.outsideCard(V({ ...open, can_close: false }), may)).toBeNull();
    expect(all(P.ownBillCard(PAY, { ...may, may: false })!).some((e) => e.tag === "button")).toBe(false);
    expect(P.outsideCard(PAY, may), "its own card has the form").toBeNull();
  });
  it("sends nothing until a way is chosen, then exactly what was chosen", async () => {
    const sent: [string, object | undefined][] = [], kept: string[] = [];
    const box = page(false, async (p, o) => { sent.push([p, o.body]); return {}; }, kept).outsideCard({ id: "AP-0001", status: "ready", vendor: "KPN B.V.", findings: [], outside: { closed: null, can_close: true } }, may)!;
    const go = all(box).find((e) => e.dataset.act === "paid_elsewhere")!;
    go.onclick!();
    expect(sent).toEqual([]);
    expect(words(box)).toContain("Choose how it was paid.");
    all(box).find((e) => e.type === "radio" && e.value === "card")!.checked = true;
    all(box).find((e) => e.type === "date")!.value = "2026-12-26";
    go.onclick!();
    expect(sent, "a day to come").toEqual([]);
    all(box).find((e) => e.type === "date")!.value = "2026-12-20";
    go.onclick!();
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(JSON.stringify(sent))).toEqual([["/v1/engine/invoices/AP-0001/paid-elsewhere", { how: "card", paid_on: "2026-12-20" }]]);
    expect(kept).toEqual(["AP-0001 is closed. Purser does not pay it."]);
  });
  it("stands ready on an own invoice that passed, and says it is not in the books until then", () => {
    for (const nl of [false, true]) {
      const box = page(nl, none).ownBillCard(PAY, may)!;
      expect(words(box)).toContain(nl ? "Betaal deze bij je eigen bank." : "Pay this one at your own bank.");
      expect(words(box)).toContain(nl ? "Hij staat in je boeken zodra je zegt dat hij betaald is." : "It is in your books once you say it is paid.");
      expect(all(box).find((e) => e.type === "radio" && e.checked)!.value).toBe("own_bank");
    }
  });
  it("a closed bill never reads as paid by Purser", () => {
    for (const nl of [false, true]) {
      const box = page(nl, none).outsideCard({ id: "AP-0001", status: "paid_elsewhere", findings: [], outside: { closed: { how: "direct_debit", paid_on: null, at: "2026-12-21T09:00:00Z" }, can_close: false } }, may)!;
      expect(words(box)).toContain(nl ? "Purser betaalt hem niet." : "Purser does not pay it.");
      expect(words(box)).toContain(nl ? "de dag is niet bekend" : "the day is not known");
    }
  });
});

describe("this draft was deleted at the bank", () => {
  const V = (drafts?: string[], outside: object = { closed: null, can_close: false }) => ({ id: "AP-0001", status: "waiting_cfo", vendor: "KPN B.V.", findings: [], outside: { ...outside, ...(drafts ? { drafts } : {}) } }), owner = { ...may, owner: true };
  it("is offered to an owner only, and only where such a batch holds the bill back", () => {
    const P = page(false, none);
    expect(P.draftCard(V(["btr_1"]), may), "a clerk").toBeNull(); expect(P.draftCard(V(), owner)).toBeNull(); expect(P.draftCard({ id: "AP-0001", status: "ready", findings: [] }, owner)).toBeNull();
    expect(P.draftCard(V(["btr_1"], { closed: { how: "card", paid_on: null, at: "2026-12-21T09:00:00Z" }, can_close: false }), owner), "a closed one too").not.toBeNull();
  });
  it("warns to look in the bank first, in both languages, sends exactly that batch, and says the bank's refusal as it is", async () => {
    for (const nl of [false, true]) {
      const sent: [string, object | undefined][] = [], kept: string[] = [], box = page(nl, async (p, o) => { sent.push([p, o.body]); return {}; }, kept).draftCard(V(["btr_1"]), owner)!, go = all(box).find((e) => e.dataset.act === "draft_deleted")!;
      expect(words(box)).toMatch(nl ? /batch btr_1.*Kijk eerst bij je bank/ : /batch btr_1.*Look in your bank first/); expect(words(go)).toBe(nl ? "Dit concept is bij de bank verwijderd" : "This draft was deleted at the bank"); expect(sent).toEqual([]);
      go.onclick!(); await new Promise((r) => setTimeout(r, 0)); expect(JSON.parse(JSON.stringify(sent))).toEqual([["/v1/engine/invoices/AP-0001/draft-deleted", { batch_id: "btr_1" }]]); expect(kept[0]).toMatch(nl ? /Er is niets betaald/ : /Nothing was paid/);
      const no = page(nl, async () => { throw new Error("Airwallex still has batch btr_1 (DRAFTING), so it was not deleted. Nothing was changed"); }).draftCard(V(["btr_1", "btr_2"]), owner)!, two = all(no).filter((e) => e.dataset.act === "draft_deleted");
      expect(two.map((b) => b.dataset.batch)).toEqual(["btr_1", "btr_2"]); two[1]!.onclick!(); await new Promise((r) => setTimeout(r, 0)); expect(words(no)).toContain("Airwallex still has batch btr_1");
    }
  });
});

describe("the words and the page", () => {
  it("Dutch has every sentence, with the same blanks", () => {
    const blanks = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    for (const w of [OUTSIDE_WORDS, MAIL_WORDS]) {
      expect(Object.keys(w.nl)).toEqual(Object.keys(w.en));
      for (const [k, v] of Object.entries(w.en)) expect(blanks((w.nl as Record<string, string>)[k]!), k).toEqual(blanks(v));
      expect(JSON.stringify(w)).not.toMatch(/—|–/);
    }
  });
  it("the console has the cards, and its script still parses", () => {
    const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "in.test", engine: true });
    for (const s of ["function outsideCard", "function ownBillCard", "function draftCard", "details.outside", "function mailCard"]) expect(html).toContain(s);
  });
});

describe("a mail that brought no invoice, in words", () => {
  const P = (nl: boolean, S: object | null = null) => runInNewContext(`const agClosed=(m)=>m.own_invoices!=='open';${MAIL_LEFT_JS};({mlMay,mlSays,mlWhy})`, { NL: nl, S, el: () => null }) as { mlMay(m: object): boolean; mlSays(x: object): string; mlWhy(w: string): string };
  it("is shown to the people who handle invoices, and to nobody while the agreement is not on record", () => {
    const me = { kind: "session", inbox: "a@in.test", own_invoices: "open", scopes: ["read", "ap"] };
    expect(P(false).mlMay(me)).toBe(true);
    // A pilot key's first look, before its passkey: it is not even asked (the answer would be 403, and a refusal in the log).
    expect(P(false, { via: "starter" }).mlMay(me)).toBe(false);
    for (const x of [{ scopes: ["read"] }, { kind: "key" }, { via: "google" }, { demo: true }, { inbox: null }, { own_invoices: "agreement_missing" }, { own_invoices: "transfer_record_missing" }]) expect(P(false).mlMay({ ...me, ...x }), JSON.stringify(x)).toBe(false);
  });
  it("every reason has its words, and one the page does not know is still said", () => {
    for (const w of ["no_file", "not_pdf", "too_large", "photo", "not_invoice", "email", "unsafe", "too_many", "other", "quota", "gone", "failed"]) for (const nl of [false, true]) expect(P(nl).mlWhy(w), w).not.toMatch(/^w_/);
    expect(P(false).mlWhy("something new")).toBe("The file could not be read.");
    expect(P(false).mlSays({ state: "partly", files_left: 1 })).toBe("The invoice came in. One file did not.");
    expect(P(true).mlSays({ state: "partly", files_left: 3 })).toBe("De factuur is binnen. 3 bestanden niet.");
  });
});
