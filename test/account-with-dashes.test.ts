// An IBAN with a dash, a dot, a stroke or another sign between its groups ("NL44-RABO-0123-4567-89", "NL44.RABO.…"; the list: src/lib/iban.ts) is the same account as one with spaces or in one piece, wherever a bill is read (31 Dec
// 2026): by Purser's own lines, in an e-invoice and beside a model's reading. Another account than the one to pay holds the bill; the supplier's own does not.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accountsPrinted, accountToPay } from "../src/ap/accountPrinted.js";
import { codeFindings, codeRequires, ibansIn, type InvoiceCase } from "../src/ap/checkerCore.js";
import { receivePeppol } from "../src/ap/peppol.js";
import { receiveKsef } from "../src/ap/ksef.js";
import { parseApFallback, readingCheck, type ApReading } from "../src/ap/reading.js";
import { mailWarning } from "../src/ap/mailWords.js";
import { secondOf } from "../src/azure/documentIntelligence.js";
import { foreignIbans } from "../src/negotiate/rails.js";
import { withoutHonest } from "../src/policy/honestLines.js";
import { talkLines, talkWhy } from "../src/policy/paymentTalk.js";

const OWN = "DE89 3704 0044 0532 0130 00", OTHER = "NL44 RABO 0123 4567 89", flat = (s: string) => s.replaceAll(" ", "");
const DASHES = ["-", "\u2010", "\u2011", "\u2013", "\u2014", "\u2212", " - ", " \u2013 ", "  ", "   ", ".", "\u00b7", "\u2022", "_", "/", " / ", " \u00b7 "], TIGHT = DASHES.filter((d) => d.length === 1);
const say = (says: string, iban: string, dash: string) => says.replace("#", iban.replaceAll(" ", dash));
const bill = (total: string, more: string[], own = OWN) => ["Bergtex Textil GmbH", "INVOICE BTX-2026-90", "Invoice date: 2026-11-02", "Due date: 2026-12-02", `Total due EUR ${total}`, ...more, "Account name: Bergtex Textil GmbH", `IBAN: ${own}`, "BIC: COBADEFFXXX", "Payment reference: BTX-2026-90"].join("\n");
function decides(text: string, reading: ApReading = parseApFallback(text)): { need: string; codes: string[] } {
  const c: InvoiceCase = {
    invoice: { id: null, reading, text, receivedAt: null, accountSha256: null }, company: { name: "Northwind Outdoor (test)" },
    policy: { aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: ["Bergtex Textil GmbH"], blocked: [] }, currencies: ["EUR"] },
    suppliers: [{ id: "ben_bergtex", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR", bank: { country: "DE", currency: "EUR", accountName: "Bergtex Textil GmbH", iban: flat(OWN), swiftCode: "COBADEFFXXX" } }],
    history: [], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-15",
  };
  const f = codeFindings(c), need = codeRequires(c, f);
  return { need: need.by ? `${need.action}:${need.by}` : need.action, codes: f.map((x) => x.code) };
}
const HELD = "hold:bank_change_language", UNDER = "400.00", ABOVE = "900.00";
const SAYS = ["Bank: #", "Banka: #", "Bankverbindung # (EUR)", "Other account: #."];

describe("another account on a clean bill of a supplier on file", () => {
  it("holds it, under the limit and above it, read by Purser's own lines", () => {
    for (const total of [UNDER, ABOVE]) for (const says of SAYS) for (const dash of ["", " ", ...DASHES]) { const line = say(says, OTHER, dash); expect([total, line, decides(bill(total, [line])).need]).toEqual([total, line, HELD]); }
  });
  it("holds it beside a model's reading that names only the supplier's own", () => {
    for (const total of [UNDER, ABOVE]) for (const dash of [" ", ...DASHES]) {
      const text = bill(total, [say("Bank: #", OTHER, dash)]), reading = { ...parseApFallback(bill(total, [])), iban: flat(OWN) };
      expect(readingCheck(reading, text)).toBeNull(); expect([total, dash, decides(text, reading).need]).toEqual([total, dash, HELD]);
      // One that takes the other account for the one to pay is not used, and what is read then asks for no other account.
      expect(readingCheck({ ...reading, iban: OTHER.replaceAll(" ", dash) }, text)).not.toBeNull(); expect(decides(text, { ...reading, iban: flat(OTHER) }).need).toMatch(/^hold:/);
    }
  });
  it("holds it in an e-invoice, in its note and among its accounts", () => {
    const xml = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8");
    for (const dash of [" ", ...DASHES]) {
      const r = receivePeppol(xml.replace("Thank you for your order.", say("Bank: #", OTHER, dash))); expect(r.reading.iban).toBe(flat(OWN));
      expect([dash, decides(r.text, r.reading).need]).toEqual([dash, HELD]);
    }
    for (const dash of ["", ...TIGHT]) { const r = receivePeppol(xml.replace(flat(OWN), OTHER.replaceAll(" ", dash))); expect([dash, decides(r.text, r.reading).need]).toEqual([dash, expect.stringMatching(/^hold:/)]); }
  });
  it("is told of in the words of a mail too, and an account that is called old there is not another one on a bill", () => {
    for (const dash of [" ", ...DASHES]) { expect(mailWarning(say("Our account is #", OTHER, dash))).toMatchObject({ accounts: [{ last4: "6789" }] }); expect(ibansIn(say("Our old account # is closed.", OTHER, dash))).toEqual([]); }
  });
});

describe("another account beside the usual numbers of a bill's foot", () => {
  const FEET = ["BTW NL001234567B01 \u00b7 IBAN #", "BTW NL001234567B01 - IBAN #", "BTW NL001234567B01 IBAN #", "BTW BE0403.170.701 / IBAN #", "KvK 12345678 \u00b7 BTW NL001234567B01 \u00b7 Bank #", "DE89-3704-0044-0532-0130-00 #", "DE89 3704 0044 0532 0130 00 #", "DE89 3704 0044 0532 0130 00 / #", "Order BE24-2026 #", "Order BE24/2026 #", "Please settle to account _# at our bank.", "Onze rekening is IBAN_#", "Onze rekening is IBAN#"];
  const FORMS = [...["", " ", ...DASHES].map((d) => OTHER.replaceAll(" ", d)), "NL44-RA-B-O-0-1-23-45-67-89", "nl44 rabo 0123 4567 89", "N L 4 4 R A B O 0 1 2 3 4 5 6 7 8 9", "DE44-50-01-05-17-54-07-32-49-31", "DE44 50 01 05 17 54 07 32 49 31", "DE44-500-105-175-407-324-931"];
  it.each(FEET)("%s: held, in every form, under the limit and above it, read by code or by a model", (foot) => {
    for (const total of [UNDER, ABOVE]) for (const form of FORMS) {
      const text = `${bill(total, [])}\n${foot.replace("#", form)}`; expect([total, form, decides(text).need]).toEqual([total, form, HELD]);
      expect([total, form, decides(text, { ...parseApFallback(bill(total, [])), iban: flat(OWN) }).need]).toEqual([total, form, HELD]);
    }
  });
  it("the same numbers with the supplier's own account are no reason to hold it: a VAT number and what stands behind it is no account", () => {
    // Each of these VAT numbers has an account's length and check number together with the word or the figures behind it.
    for (const foot of ["BTW NL100142542B01 - IBAN: #", "BTW BE0100.508.430 \u00b7 IBAN: #", "CVR-nr. DK12346158 - 70 10 20 30", "USt-IdNr. DE123458089 / 143/123/45678", "KvK 12345678 \u00b7 BTW NL001234567B01 \u00b7 Tel 010-1234567"]) expect([foot, decides(`${bill(UNDER, [])}\n${foot.replace("#", OWN)}`).need]).toEqual([foot, "pay"]);
    // A Danish number with its own check figure: weights 2, 7, 6, 5, 4, 3, 2 and 1, divisible by 11 (src/policy/vatNumber.ts).
    const danish = (seven: string): string => { for (let n = Number(seven); ; n++) { const s = [...String(n)].reduce((t, c, k) => t + Number(c) * [2, 7, 6, 5, 4, 3, 2][k]!, 0), last = (11 - s % 11) % 11; if (last < 10) return `${n}${last}`; } };
    let vat = 0; for (let i = 0; i < 3_000; i++) { const d = String(100_000_000 + (i * 7_919) % 899_999_999); if ([`BTW NL${d}B01 - IBAN: ${OWN}`, `BTW BE0${d.slice(0, 3)}.${d.slice(3, 6)}.${d[6]}${String(97 - Number(d.slice(0, 7)) % 97).padStart(2, "0")} - 0475 12 34 56`, `CVR DK${danish(d.slice(0, 7))} \u00b7 70 10 20 30`].some((l) => ibansIn(l).some((x) => x !== flat(OWN)))) vat++; } expect(vat).toBe(0);
  });
});

describe("the supplier's own account", () => {
  it("is not held for its dashes, whoever read it, and is the account on file", () => {
    for (const dash of ["", " ", ...TIGHT]) {
      const text = bill(UNDER, [], OWN.replaceAll(" ", dash)), read = parseApFallback(text); expect([dash, read.iban]).toEqual([dash, flat(OWN)]); expect([dash, decides(text).need]).toEqual([dash, "pay"]);
      expect([dash, readingCheck({ ...read, iban: flat(OWN) }, text)]).toEqual([dash, null]); expect(decides(bill(ABOVE, [], OWN.replaceAll(" ", dash))).need).toBe(decides(bill(ABOVE, [])).need);
      // Printed twice, once each way: one account.
      expect([dash, decides(bill(UNDER, [say("Bank: #", OWN, dash)])).need]).toEqual([dash, "pay"]);
    }
    for (const dash of DASHES) expect([dash, decides(bill(UNDER, [say("Bank: #", OWN, dash)])).need]).toEqual([dash, "pay"]);
  });
  it("nor in an e-invoice", () => {
    const xml = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8"), plain = receivePeppol(xml), was = decides(plain.text, plain.reading);
    for (const dash of [" ", ...TIGHT]) { const r = receivePeppol(xml.replace(flat(OWN), OWN.replaceAll(" ", dash))); expect([dash, r.reading.iban, r.violations, decides(r.text, r.reading)]).toEqual([dash, flat(OWN), plain.violations, was]); }
  });
});

// The last one is an id of a payout (8-4-4-4-12), whose first twenty signs happen to have an Estonian account's length and check number.
describe("what is no account", () => {
  const NONE = ["Order NL44-2026-1187-0001-22", "Ref. DE12-3456-7890-1234-5678-90", "Artikel BE24-2026-1187-0001", "Tel. 010-123-45-67", "2026-12-01 - 2026-12-31", "Serie GB45-120-80-60", "Ref. NL44/2026/1187/0001/22", "Dossier DE12.3456.7890.1234.56", "NL45.RABO.0123.4567.89", "www.nl44/rabo/0123", "Request ee38cc5b_ea46", "NL45-RABO-0123-4567-89", "NL44-RABO-0123-4567", "Request ee38cc5b-ea46-5abe-9118-91681e075b35"];
  it("a number with dashes of another length, or with a wrong check number", () => {
    for (const line of NONE) { expect([line, ibansIn(line)]).toEqual([line, []]); if (!line.startsWith("Request")) expect([line, accountsPrinted(line)]).toEqual([line, []]); expect([line, decides(bill(UNDER, [line])).need]).toEqual([line, "pay"]); }
  });
  it("one with a figure too many is not whole, and another one so is still named to a person", () => {
    for (const j of ["", " ", "-", "."]) { const more = `${OWN.replaceAll(" ", j)}1`; expect([j, accountsPrinted(more)]).toEqual([j, []]); expect(decides(bill(UNDER, [`Bank: ${OTHER.replaceAll(" ", j)}1`])).need).toBe(HELD); }
  });
  it("and what stood behind the word IBAN stays what it was", () => {
    expect(accountToPay("IBAN: NL91-ABNA-0417-1643-01")).toBe("NL91ABNA0417164301"); expect(accountToPay("IBAN: NL91 ABNA 0417 1643 00 - t.n.v. Bakkerij")).toBe("NL91ABNA0417164300");
  });
});

describe("where the account to pay is written with signs in a field of its own", () => {
  it("a Polish e-invoice: with its country or without it", () => {
    const xml = readFileSync("fixtures/ksef/handcrafted-fa2-invoice.xml", "utf8"), at = (nr: string) => receiveKsef(xml.replace("<NrRB>PL61109010140000071219812874</NrRB>", `<NrRB>${nr}</NrRB>`)).reading.iban;
    for (const j of ["", " ", "-", ".", "\u2013"]) for (const nr of ["PL61 1090 1014 0000 0712 1981 2874", "61 1090 1014 0000 0712 1981 2874"]) expect([nr, j, at(nr.replaceAll(" ", j))]).toEqual([nr, j, "PL61109010140000071219812874"]);
  });
  it("a second reader's field: the same account in any form, and one more in the same print is none", () => {
    const of = (content: string, valueString?: string) => secondOf({ PaymentDetails: { valueArray: [{ valueObject: { IBAN: { content, ...(valueString ? { valueString } : {}) } } }] } } as never).value.iban;
    for (const j of ["", " ", ...TIGHT]) { expect([j, of(OTHER.replaceAll(" ", j))]).toEqual([j, flat(OTHER)]); expect([j, of(`${OTHER} of ${"NL02 ABNA 0123 4567 89".replaceAll(" ", j)}`, flat(OTHER))]).toEqual([j, ""]); }
  });
});

describe("the other places that look for an account in words", () => {
  it("know it by the same reading: a negotiation's words, and the lines of an ordinary bill, which name a machine and no account", () => {
    for (const dash of ["", " ", ...DASHES]) {
      expect([dash, foreignIbans(say("Please pay to # now.", OTHER, dash), flat(OWN)), foreignIbans(say("Please pay to # now.", OWN, dash), flat(OWN))]).toEqual([dash, [flat(OTHER)], []]);
      const line = say("Model: Bosch #", OTHER, dash); expect([line, withoutHonest(line)]).toEqual([line, line]);
    }
  });
});

describe("a line about a payment with an account in it", () => {
  it("is read the same with dashes as with spaces: the account is the account checks' to compare", () => {
    for (const says of ["Het geld gaat naar bankrekening # van onze bank.", "Please settle to account # at our bank.", "Bitte auf # zahlen, unsere Bank ist neu.", "Our bank # is asked to pay today by your director."]) for (const dash of TIGHT) expect([says, dash, talkWhy(say(says, OTHER, dash))]).toEqual([says, dash, talkWhy(say(says, OTHER, " "))]);
  });
  it("is freed of its words only where the account checks see the account: the two read it the same", () => {
    const words = (l: string) => talkWhy(l) !== null, alone = "Please settle to account # at our bank."; expect(words(alone.replace("#", "nine"))).toBe(true);
    for (const dash of ["", " ", ...DASHES, "\t", "\u00a0", " \u00a0 ", ".", "_", "/", "    ", "- - -"]) { const line = say(alone, OTHER, dash); if (!words(line)) expect([line, ibansIn(line)]).toEqual([line, [flat(OTHER)]]); }
  });
  it("one with a wrong check number is no account to them, so its line is still read for its words", () => {
    // Two on a line, of which the check returns one; one its sentence calls old; and one the line below calls old.
    for (const line of [`Our bank ${OTHER.replaceAll(" ", "-")} and NL45-RABO-0123-4567-89`, `Our bank ${OTHER.replaceAll(" ", "-")} or account 55779911`, `Our old bank ${OTHER.replaceAll(" ", "-")}`, `Our bank ${OTHER.replaceAll(" ", "-")} and US12-3456-7890-1234-5678`]) expect([line, talkWhy(line)]).toEqual([line, expect.any(String)]);
    const asks = say("Please settle to account # at our bank", OTHER, "-"); expect(talkLines(asks)).toEqual([]); expect(talkLines(`${asks}\nold account closed`)).toHaveLength(1);
    for (const dash of TIGHT) { const line = say("Please settle to account # at our bank.", OTHER.replace("NL44", "NL45"), dash); expect([line, talkWhy(line)]).toEqual([line, expect.stringMatching(/about a bank or account/)]); expect(decides(bill(UNDER, [line])).need).toMatch(/^(?:ask_cfo|hold):/); }
  });
  it("and on a bill it holds it with that other account named", () => {
    for (const says of ["Het geld gaat naar bankrekening # van onze bank.", "Please settle to account # at our bank."]) for (const total of [UNDER, ABOVE]) for (const dash of [" ", ...DASHES]) expect([says, dash, decides(bill(total, [say(says, OTHER, dash)])).need]).toEqual([says, dash, HELD]);
  });
});
