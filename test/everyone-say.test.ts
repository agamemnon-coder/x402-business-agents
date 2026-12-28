// The words a person hears before a payment is signed (cloud/src/everyone.ts SAY_JS): from the signed terms alone, with
// amounts, accounts and times written the way a voice reads them right. The page's own code is run here as it is.
import { describe, expect, it } from "vitest";
import { SAY_JS } from "../cloud/src/everyone.js";

type Line = { see: string; say: string };
const S = new Function(`${SAY_JS}\nreturn { sayAmount, sayAccount, sayTerms, pickVoice };`)() as {
  sayAmount: (cur: string, value: string, lang: "en" | "nl") => string | null;
  sayAccount: (raw: string, lang: "en" | "nl") => Line | null;
  sayTerms: (t: Record<string, unknown>, lang: "en" | "nl", more?: { due?: string; file?: { state: string; account?: string }[] | null }) => Line[];
  pickVoice: (voices: { lang: string; localService: boolean; default?: boolean; name: string }[], lang: string) => { name: string } | null;
};
const TERMS = { kind: "invoice_payment", amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", invoice_no: "BER-2026-1 · Bergtex Textil GmbH", vendor: "Bergtex Textil GmbH", expires_at: "2026-12-24T16:27:37Z", test_money: true };
const heard = (ls: Line[]) => ls.map((l) => l.say).join(" ");

describe("an amount as a voice reads it", () => {
  it("names the currency after the number, and cents only when there are any", () => {
    expect(S.sayAmount("EUR", "1850.00", "en")).toBe("1,850 euros");
    expect(S.sayAmount("EUR", "1234.56", "en")).toBe("1,234 euros and 56 cents");
    expect(S.sayAmount("EUR", "1.01", "en")).toBe("1 euro and 1 cent");
    expect(S.sayAmount("GBP", "12.05", "en")).toBe("12 pounds and 5 pence");
    expect(S.sayAmount("USD", "1000000.00", "en")).toBe("1,000,000 US dollars");
    expect(S.sayAmount("EUR", "1234.56", "nl")).toBe("1234 euro en 56 cent");
    expect(S.sayAmount("CHF", "10.50", "nl")).toBe("10,50 CHF");
  });
  it("reads nothing that is not a plain decimal amount", () => {
    for (const v of ["1,850.00", "1.850,00", "1850", "", "1850.0", "-1.00"]) expect(S.sayAmount("EUR", v, "en"), v).toBeNull();
  });
});

describe("an account as a voice reads it", () => {
  it("a whole account in groups of four, sign by sign", () => {
    expect(S.sayAccount("DE89370400440532013000", "en")).toEqual({ see: "Account: DE89 3704 0044 0532 0130 00.", say: "Account: D E 8 9, 3 7 0 4, 0 0 4 4, 0 5 3 2, 0 1 3 0, 0 0." });
  });
  it("only the last four when no more than that is signed, and it says so", () => {
    expect(S.sayAccount("3000", "en")).toEqual({ see: "The account ends in 3000.", say: "The account ends in 3 0 0 0." });
    expect(S.sayAccount("IBAN …3000", "nl")).toEqual({ see: "De rekening eindigt op 3000.", say: "De rekening eindigt op 3 0 0 0." });
  });
});

describe("what a person is about to sign", () => {
  it("names the amount, the payee, the account, the invoice, the date and the test money, in that order", () => {
    const s = heard(S.sayTerms(TERMS, "en", { due: "2027-01-09", file: [] }));
    const at = ["You pay 1,850 euros.", "To Bergtex Textil GmbH.", "The account ends in 3 0 0 0.", "For invoice BER-2026-1.", "The invoice asks for payment by 9 January 2027.", "You can sign until", "This is test money. No real money moves."].map((x) => s.indexOf(x));
    expect(at.every((x) => x >= 0), s).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("the whole number on file beside the signed last four, named as on file", () => {
    const s = heard(S.sayTerms(TERMS, "en", { file: [{ state: "match", account: "DE89370400440532013000" }] }));
    expect(s).toContain("The account ends in 3 0 0 0. On file for this supplier: D E 8 9, 3 7 0 4, 0 0 4 4, 0 5 3 2, 0 1 3 0, 0 0. For invoice");
    expect(heard(S.sayTerms(TERMS, "nl", { file: [{ state: "match", account: "DE89370400440532013000" }] }))).toContain("De rekening eindigt op 3 0 0 0. Bekend van deze leverancier: D E 8 9, 3 7 0 4,");
  });
  it("another account on file is said so, and its number is not, whatever the server calls it", () => {
    for (const file of [[{ state: "differs" }], [{ state: "match", account: "NL91ABNA0417164300" }], [{ state: "match" }]]) {
      const s = heard(S.sayTerms(TERMS, "en", { file }));
      expect(s).toContain("The account ends in 3 0 0 0. Careful: this is not the account on file for this supplier.");
      expect(s).not.toMatch(/4 3 0 0|account we know/);
    }
  });
  it("an account without an IBAN: its last four, its bank, and the whole number on file", () => {
    const { iban_last4: _, ...rest } = TERMS;
    const s = heard(S.sayTerms({ ...rest, account: "account \u20266789, ABA 021000021 (US)" }, "en", { file: [{ state: "match", account: "000123456789" }] }));
    expect(s).toContain("The account ends in 6 7 8 9, ABA 0 2 1 0 0 0 0 2 1 (US). On file for this supplier: 0 0 0 1, 2 3 4 5, 6 7 8 9.");
    expect(S.sayAccount("IBAN DE89\u20263000", "en")!.say).toBe("The account ends in 3 0 0 0.");
  });
  it("no answer about the account on file: it says so, and never that the account is known", () => {
    for (const more of [{}, { file: null }, { file: undefined }]) {
      const s = heard(S.sayTerms(TERMS, "en", more));
      expect(s).toContain("The account ends in 3 0 0 0. The number on file could not be read."); expect(s).not.toMatch(/we know/);
    }
    expect(heard(S.sayTerms({ kind: "payment_batch", count: "1", totals: { EUR: "10.00" }, lines: [{ terms: { ...TERMS, amount: "10.00" } }] }, "nl"))).toContain("Het bekende nummer kon niet worden gelezen.");
    // Terms that pay no supplier on file: nothing about one.
    expect(heard(S.sayTerms(TERMS, "en", { file: [] }))).not.toMatch(/on file|we know/);
  });
  it("a short US account number is said whole, and never as another account", () => {
    const { iban_last4: _, ...rest } = TERMS;
    for (const [n, said] of [["1234", "1 2 3 4"], ["123", "1 2 3"], ["7", "7"]] as const) {
      const at = { ...rest, account: `account \u2026${n}, ABA 021000021 (US)` };
      expect(heard(S.sayTerms(at, "en", { file: [{ state: "match", account: n }] })), n).toContain(`The account ends in ${said}, ABA 0 2 1 0 0 0 0 2 1 (US). On file for this supplier: ${said}.`);
      // A longer number that only ends the same is another one: the terms would show its last four.
      if (n.length < 4) expect(heard(S.sayTerms(at, "en", { file: [{ state: "match", account: "9" + n }] })), n).toContain("Careful: this is not the account on file");
    }
  });
  it("no whole number on file is said so", () => {
    expect(heard(S.sayTerms(TERMS, "en", { file: [{ state: "none" }] }))).toContain("The account ends in 3 0 0 0. The full number is not on file.");
  });
  it("a batch of one payment says one payment", () => {
    const one = { kind: "payment_batch", count: "1", totals: { EUR: "10.00" }, lines: [{ terms: { ...TERMS, amount: "10.00" } }] };
    expect(heard(S.sayTerms(one, "en"))).toMatch(/^You sign 1 payment\./); expect(heard(S.sayTerms(one, "nl"))).toMatch(/^Je tekent 1 betaling\./);
  });
  it("a batch: each payment with its own account on file", () => {
    const s = heard(S.sayTerms({ kind: "payment_batch", count: "2", totals: { EUR: "30.00" }, lines: [{ terms: { ...TERMS, amount: "10.00" } }, { terms: { ...TERMS, amount: "20.00" } }] }, "en", { file: [{ state: "match", account: "DE89370400440532013000" }, { state: "differs" }] }));
    expect(s).toMatch(/Payment 1\..*ends in 3 0 0 0\. On file for this supplier: D E 8 9.*Payment 2\..*ends in 3 0 0 0\. Careful/);
  });
  it("the same in Dutch", () => {
    const s = heard(S.sayTerms(TERMS, "nl", { due: "2027-01-09" }));
    for (const x of ["Je betaalt 1850 euro.", "Aan Bergtex Textil GmbH.", "De rekening eindigt op 3 0 0 0.", "Voor factuur BER-2026-1.", "De factuur vraagt betaling voor of op 9 januari 2027.", "Je kunt tekenen tot", "Dit is testgeld. Er gaat geen echt geld weg."]) expect(s).toContain(x);
    expect(s).not.toMatch(/\b(the|You|account)\b/);
  });
  it("never says test money when the terms do not", () => {
    expect(heard(S.sayTerms({ ...TERMS, test_money: false }, "en"))).not.toMatch(/test money/i);
  });
  it("a batch: how many payments, the total, and each payment", () => {
    const s = heard(S.sayTerms({ kind: "payment_batch", count: "2", totals: { EUR: "30.00" }, test_money: true, lines: [{ terms: { ...TERMS, amount: "10.00" } }, { terms: { ...TERMS, amount: "20.00", beneficiary_name: "Stockline Data GmbH", iban_last4: "1234" } }] }, "en"));
    for (const x of ["You sign 2 payments at once.", "Together 30 euros.", "Payment 1. 10 euros to Bergtex Textil GmbH. The account ends in 3 0 0 0.", "Payment 2. 20 euros to Stockline Data GmbH. The account ends in 1 2 3 4."]) expect(s).toContain(x);
  });
  it("shows a hidden or reordering character in a name instead of passing over it", () => {
    expect(heard(S.sayTerms({ ...TERMS, beneficiary_name: "Berg\u202Etex" }, "en"))).toContain("U+202E");
  });
  it("a bank file for the company's own bank: its creditor", () => {
    const s = heard(S.sayTerms({ kind: "bank_file_payment", amount: "5.00", currency: "EUR", creditor: { name: "Stockline", iban_last4: "9876" } }, "en"));
    expect(s).toContain("To Stockline."); expect(s).toContain("9 8 7 6");
  });
  it("says nothing at all rather than half of a payment", () => {
    expect(S.sayTerms({ ...TERMS, amount: "1,850.00" }, "en")).toEqual([]);
    expect(S.sayTerms({ kind: "policy_change" }, "en")).toEqual([]);
  });
});

describe("the voice that reads it", () => {
  it("is one that runs on the device; a voice that sends the text away is never taken", () => {
    const far = { name: "far", lang: "en-GB", localService: false, default: true }, near = { name: "near", lang: "en-US", localService: true };
    expect(S.pickVoice([far, near], "en")?.name).toBe("near");
    expect(S.pickVoice([far], "en")).toBeNull();
    expect(S.pickVoice([near], "nl")).toBeNull();
    expect(S.pickVoice([{ name: "nl", lang: "nl_NL", localService: true }], "nl")?.name).toBe("nl");
  });
});
