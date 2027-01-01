// The one line a list gives a held invoice (pilot walk, 24 Dec 2026): a bill with a false account was called "New
// supplier", as every other bill was. The most serious finding is named, in the console and in Ask Purser alike.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { heldReason, HELD_FIRST, TODAY_JS, WHY, type HeldInvoice } from "../cloud/src/consoleToday.js";

const page = (nl: boolean) => runInNewContext(`const NL=${nl},isCn=(i)=>i.doc_kind==='credit_note';${OUTSIDE_JS};${TODAY_JS};({heldWhy,heldNext,heldKey})`) as { heldWhy(i: HeldInvoice): string; heldNext(i: HeldInvoice): string; heldKey(i: HeldInvoice): string };
const f = (code: string, level: string, more = {}) => ({ code, level, ...more });
const NEW = f("new_supplier", "wait"), REAL = f("sandbox_real_iban", "block");
const inv = (findings: HeldInvoice["findings"] & object[], doc_kind = "invoice"): HeldInvoice => ({ status: "blocked", doc_kind, findings });

const CASES: [string, HeldInvoice, string, RegExp][] = [
  ["a changed account, on a supplier not on file yet", inv([NEW, f("bank_details_changed", "review"), f("bank_change_language", "review"), REAL]), "w_bank", /^Rekeningnummer/],
  ["another account named in the words only", inv([NEW, f("bank_change_language", "review"), REAL]), "w_bank", /^Rekeningnummer/],
  ["a direct debit", inv([NEW, f("direct_debit", "review"), REAL]), "w_debit", /schrijft dit zelf af. Betaal het niet/],
  ["a second copy", inv([f("duplicate", "block", { of: "AP-0006" }), NEW, REAL]), "w_dup", /al hebt/],
  ["a reminder of a bill on file", inv([f("duplicate", "block", { of: "AP-0010" }), NEW, f("reminder", "warn"), REAL], "reminder"), "w_remind", /^Herinnering van AP-0010, die heb je al$/],
  ["a reminder of no bill on file", inv([NEW, f("reminder", "review"), REAL], "reminder"), "w_remind0", /^Een herinnering/],
  ["a reminder that asks for another account", inv([f("duplicate", "block", { of: "AP-1" }), f("bank_details_changed", "review"), f("reminder", "warn")], "reminder"), "w_bank", /^Rekeningnummer/],
  ["a credit note that lacks a number", inv([f("missing_fields", "review"), f("credit_note", "review"), NEW, REAL], "credit_note"), "w_credit", /creditnota/],
  ["a wrong sum on a new supplier's bill", inv([NEW, f("sum_mismatch", "review"), REAL]), "w_sum", /kloppen niet/],
  ["an account another supplier denied on the phone, on a new supplier's bill", inv([NEW, f("account_denied", "review"), REAL]), "w_denied", /^Een andere leverancier zei/],
  ["an account denied before, in the ledger", inv([NEW, f("sum_mismatch", "review"), f("account_denied_before", "review"), REAL]), "w_denied", /^Een andere leverancier zei/],
  ["a changed account that was denied too", inv([f("account_denied", "review"), f("bank_details_changed", "review")]), "w_bank", /^Rekeningnummer/],
  ["only a new supplier", inv([NEW, REAL]), "w_new", /^Nieuwe leverancier/],
  ["only the real account", inv([REAL]), "w_real", /echte rekening/],
  ["fraud said by its signal", inv([{ ...f("possible_fraud", "block"), signals: [{ code: "bank_details_changed" }] }, REAL]), "w_bank", /^Rekeningnummer/],
  ["one letter of the name changed, and so another account", inv([{ ...f("possible_fraud", "block"), signals: [{ code: "lookalike_vendor" }, { code: "bank_details_changed" }] }]), "w_look", /^De naam lijkt op een leverancier/],
  ["the corrected one a person took in place of the one they refused", { ...inv([f("rejected_before", "review", { of: "AP-1", replaced_by: "AP-3" })]), id: "AP-3" }, "w_instead", /^Komt in plaats van AP-1: een eigenaar kijkt hem na$/],
  ["a copy of one that was replaced by another", { ...inv([f("rejected_before", "review", { of: "AP-1", replaced_by: "AP-3" })]), id: "AP-4" }, "w_no", /^Iemand zei eerder nee/],
  ["a number of the supplier's own that says it", { ...inv([f("rejected_before", "review", { of: "AP-1", detail: "AP-1, invoice 55 (replaced by AP-3) from V, was rejected by a person (rejected on the payables page: wrong); a person decides whether this copy is any different" })]), id: "AP-3" }, "w_no", /^Iemand zei eerder nee/],
  ["what an owner carried on over, and nothing else", inv([f("rejected_before", "warn", { cleared: "HC-1" }), f("cleared_by_person", "warn")]), "w_went", /^Een eigenaar keek hem na/],
  ["carried on over, and an amount that is noted", inv([f("rejected_before", "warn", { cleared: "HC-1" }), f("unusual_amount", "warn"), f("cleared_by_person", "warn")]), "w_amount", /^Veel hoger/],
  ["carried on over, and held again for its account", inv([f("rejected_before", "warn", { cleared: "HC-1" }), f("bank_details_changed", "review"), f("cleared_by_person", "warn")]), "w_bank", /^Rekeningnummer/],
  ["no finding, a supplier to verify", { status: "needs_vendor", findings: [] }, "w_new", /^Nieuwe leverancier/],
];

describe("why an invoice is held, in one line", () => {
  it.each(CASES)("%s", (_n, i, key, nl) => {
    expect(heldReason(i).key).toBe(key);
    expect(page(true).heldKey(i)).toBe(key);
    expect(page(true).heldWhy(i)).toMatch(nl);
    expect(page(false).heldWhy(i)).not.toMatch(/\{|undefined/);
  });

  // A company's own bill (cloud/src/ownInvoice.ts): its page goes by the answer first, never by the sandbox's own stop.
  it.each([
    [{ say: "check", because: "other_account" }, [NEW, REAL], "w_own_check"], [{ say: "hold", code: "not_checked" }, [NEW, REAL], "w_not_checked"],
    [{ say: "hold", code: "direct_debit" }, [NEW, REAL], "w_debit"], [{ say: "hold", code: "sum_mismatch" }, [REAL, NEW, f("sum_mismatch", "review")], "w_sum"],
  ])("an own bill's answer %o", (own, findings, key) => {
    const i = { ...inv(findings), own } as HeldInvoice;
    for (const nl of [true, false]) { expect(page(nl).heldKey(i)).toBe(key); expect(page(nl).heldWhy(i)).not.toMatch(/\{|undefined/); }
  });

  it("ranks only findings that have words of their own", () => {
    for (const c of HELD_FIRST) expect(WHY, c).toHaveProperty(c);
  });
});

describe("every hold says what it is", () => {
  it("a check of the invoice that stops it has a line of its own; \"a person needs to look\" is for the few named here", async () => {
    const { readdirSync, readFileSync } = await import("node:fs"), { WHY } = await import("../cloud/src/consoleToday.js"), codes = new Set<string>();
    for (const f of readdirSync("src/ap").filter((x) => x.endsWith(".ts"))) for (const m of readFileSync(`src/ap/${f}`, "utf8").matchAll(/code: "([a-z_]+)"(?: as const)?, level: "(?:review|block)"/g)) codes.add(m[1]!);
    expect(codes.size).toBeGreaterThan(30);
    // The rules of an e-invoice (Peppol, KSeF) are told in full on the invoice itself, and a blocked payee is a person's own decision.
    expect([...codes].filter((c) => !/^(peppol|ksef)_/.test(c) && (!WHY[c] || WHY[c] === "w_person"))).toEqual(["payee_blocked"]);
    expect(WHY.paid_claim).toBe("w_paid");
  });
});
