// Tests written from the mutation run (docs/evidence/mutation-testing.md, `npm run mutation`), group "payee": each one
// fails on a mutant of the payee checks that survived the existing tests, and passes on the code as it is. Changed bank
// details (src/policy/fraudCore.ts: only the IBAN, or only the BIC), lookalike names at the edges of their thresholds,
// the account holder line, and duplicate invoice numbers (src/lib/invoiceKey.ts). Offline, no database.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  abbreviates, accountWords, asciiSpellingOf, assessAgainst, editDistance, legalTokens, namesACompany, romanKey, sameName, skeleton, tradeNameOf, truncates,
  type Beneficiary,
} from "../src/policy/fraudCore.js";
import { invoiceKey, invoiceKeyLoose, ledgerParts, sameInvoiceNo, sameLedgerInvoice } from "../src/lib/invoiceKey.js";

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const IBAN = "DE89370400440532013000";
const BIC = "COBADEFFXXX";
const LIZ = "Bergtex Textil GmbH";
const onFile = (name: string, o: Partial<Beneficiary> = {}): Beneficiary => ({ beneficiary_id: "b-1", name, iban_last4: "3000", iban_sha256: hex(IBAN), bic: BIC, ...o });
const assess = (vendor: string, o: { all?: Beneficiary[]; iban?: string; bic?: string; text?: string } = {}) => {
  const iban = o.iban ?? IBAN;
  return assessAgainst(o.all ?? [onFile(LIZ)], { vendor, iban, bic: o.bic ?? BIC }, o.text ?? "", hex(iban.replace(/\s+/g, "").toUpperCase()));
};
const codes = (f: ReturnType<typeof assess>) => f.signals.map((s) => s.code);
const signal = (f: ReturnType<typeof assess>, code: string) => f.signals.find((s) => s.code === code);

describe("changed bank details (src/policy/fraudCore.ts)", () => {
  it("the supplier's own name, IBAN and BIC raise nothing", () => {
    const f = assess(LIZ);
    expect(f.signals).toEqual([]);
    expect(f.blocked).toBe(false);
    expect(f.allowlisted?.name).toBe(LIZ);
  });

  it("only the IBAN changed blocks, and says what is asked and what is on file", () => {
    const f = assess(LIZ, { iban: "DE89 3704 0044 0532 0130 99" });
    const asked = "IBAN ...3099 (DE) and BIC COBADEFFXXX";
    const was = "IBAN ...3000 (DE) and BIC COBADEFFXXX";
    expect(f.signals).toEqual([{ code: "bank_details_changed", blocks: true, detail: `the invoice asks for ${asked}; on file: ${was}`, asked, on_file: was }]);
    expect(f.blocked).toBe(true);
    expect(f.suspicious).toBe(true);
  });

  it("only the BIC changed blocks too", () => {
    const f = assess(LIZ, { bic: "PBNKDEFFXXX" });
    expect(codes(f)).toEqual(["bank_details_changed"]);
    expect(signal(f, "bank_details_changed")?.asked).toBe("IBAN ...3000 (DE) and BIC PBNKDEFFXXX");
  });

  it("an account in words: trimmed, leaving out what is not known", () => {
    expect(accountWords(" 3000 ", " DE ", " COBADEFFXXX ")).toBe("IBAN ...3000 (DE) and BIC COBADEFFXXX");
    expect(accountWords("3000", "", "")).toBe("IBAN ...3000");
    expect(accountWords("", "DE", "")).toBe("an account with no IBAN");
    expect(accountWords(undefined as unknown as string, undefined as unknown as string, undefined as unknown as string)).toBe("an account with no IBAN");
  });
});

describe("lookalike names (src/policy/fraudCore.ts)", () => {
  it("a name is what a reader sees: accents and case gone", () => {
    expect(skeleton("Bérgtex Téxtil")).toBe("bergtextextil");
  });

  it("edit distance: inserts, deletes, changes and a swap of neighbours, each one edit", () => {
    const cases: [string, string, number][] = [
      ["abc", "", 3], ["", "ab", 2], ["kitten", "sitting", 3], ["ab", "ba", 1], ["abc", "acb", 1], ["ca", "abc", 3],
      ["abcd", "badc", 2], ["xaby", "xbay", 1], ["abcdef", "bacdfe", 2], ["ab", "b", 1], ["ba", "a", 1], ["a", "ab", 1],
    ];
    for (const [a, b, d] of cases) expect(editDistance(a, b), `${a} / ${b}`).toBe(d);
  });

  it("two edits make a lookalike of a name of eight letters or more, one below; three never", () => {
    const two = assess("Bergtex Textl GmbX");
    expect(signal(two, "lookalike_vendor")?.detail).toBe(`"Bergtex Textl GmbX" is not the allowlisted "${LIZ}" but looks like it (2 letters differ)`);
    expect(codes(assess("Bergtx Textl GmbX"))).toContain("unknown_vendor");
    // Exactly eight letters: two edits still count.
    expect(codes(assess("Alpanhuf", { all: [onFile("Alpenhof")] }))).toContain("lookalike_vendor");
    // Seven letters on file: one edit only, even when the invoice's name is longer.
    expect(codes(assess("Nordlix", { all: [onFile("Nordlys")] }))).toContain("unknown_vendor");
    expect(codes(assess("Nordlyxx", { all: [onFile("Nordlys")] }))).toContain("unknown_vendor");
    expect(codes(assess("Nordlyx", { all: [onFile("Nordlys")] }))).toContain("lookalike_vendor");
  });

  it("a name on file of four letters can have a lookalike; one of three cannot", () => {
    expect(signal(assess("Acne", { all: [onFile("Acme")] }), "lookalike_vendor")?.detail).toBe('"Acne" is not the allowlisted "Acme" but looks like it (1 letter differs)');
    expect(codes(assess("Abd", { all: [onFile("Abc")] }))).toEqual(["unknown_vendor"]);
  });

  it("the same name written differently in Latin letters is that supplier", () => {
    const f = assess("BERGTEX-TEXTIL GMBH");
    expect(f.signals).toEqual([]);
    expect(f.allowlisted?.name).toBe(LIZ);
  });

  // 21 Nov (after the held-out evals v16 and v17: Chuvash and Sakha names on file, typed with a Latin letter inside a
  // Cyrillic word as their banks hold them, were held): a name on file that mixes alphabets was verified as the
  // supplier's; written as on file it is that supplier, unflagged. The same mix in a name not on file is still flagged.
  it("a supplier on file under a name that mixes alphabets is matched by that exact name, and flagged only where the mix is not the one on file", () => {
    const f = assess("Ωmega Ltd", { all: [onFile("Ωmega Ltd")] });
    expect(codes(f)).toEqual([]);
    expect(f.allowlisted?.name).toBe("Ωmega Ltd");
    expect(codes(assess("Ωmegа Ltd", { all: [onFile("Ωmega Ltd")] }))).toContain("mixed_scripts"); // a Cyrillic а as well
  });

  it("letters from another alphabet block, with the name in the detail", () => {
    const name = "Bеrgtеx Tеxtil GmbH";
    expect(signal(assess(name), "mixed_scripts")).toEqual({ code: "mixed_scripts", blocks: true, detail: `the vendor name "${name}" contains letters from a non-Latin alphabet` });
  });
});

describe("the invoice's text (src/policy/fraudCore.ts)", () => {
  it("the account holder line, however it is spaced, against the supplier", () => {
    const f = assess(LIZ, { text: "Account name:J. Smith Consulting   \n" });
    expect(signal(f, "account_name_mismatch")).toEqual({
      code: "account_name_mismatch", blocks: true, detail: `the account holder on the invoice is "J. Smith Consulting", not ${LIZ}`, asked: "J. Smith Consulting", on_file: LIZ,
    });
    expect(assess(LIZ, { text: `Account name:   ${LIZ}   ` }).signals).toEqual([]);
    // Only a line that starts with it is the account holder line.
    expect(assess(LIZ, { text: "Our old Account name: J. Smith" }).signals).toEqual([]);
  });

  it("a change of bank and a push for speed are quoted, each line trimmed", () => {
    const f = assess(LIZ, { text: "Please update your records.   \n   Pay today   \n" });
    expect(f.signals).toEqual([
      { code: "bank_change_language", blocks: false, holds: true, detail: 'the invoice announces a change of bank: "Please update your records."' },
      { code: "pressure_language", blocks: false, detail: 'the invoice pushes for speed: "Pay today"' },
    ]);
    expect(f.blocked).toBe(false);
  });
});

describe("duplicate invoice numbers (src/lib/invoiceKey.ts)", () => {
  it("invisible format characters are not part of a number", () => {
    expect(invoiceKey("BTX\u200B-2026-21")).toBe("BTX-2026-21");
    expect(invoiceKey("BTX-20\u00AD26-21")).toBe("BTX-2026-21");
  });

  it("the same number however written: leading zeros, I for 1, accents; a zero inside a number stays", () => {
    expect(sameInvoiceNo("BTX-2026-0021", "BTX-2026-21")).toBe(true);
    expect(sameInvoiceNo("BTX-2026-2I", "BTX-2026-21")).toBe(true);
    expect(sameInvoiceNo("ÉTX-2026-21", "ETX-2026-21")).toBe(true);
    expect(sameInvoiceNo("INV-2050", "INV-250")).toBe(false);
    expect(invoiceKeyLoose("—")).toBe("");
  });

  it("a ledger number splits into the supplier's number and the supplier", () => {
    expect(ledgerParts("BTX-21 · Bergtex Textil GmbH")).toEqual({ no: "BTX-21", vendor: "Bergtex Textil GmbH" });
    expect(ledgerParts("BTX-21")).toEqual({ no: "BTX-21", vendor: null });
    expect(ledgerParts("BTX-21 ·  ")).toEqual({ no: "BTX-21", vendor: null });
    expect(ledgerParts(" · Bergtex")).toEqual({ no: "", vendor: "Bergtex" });
  });

  it("the same invoice: the same number from the same supplier, by name or by account; an unknown supplier matches any", () => {
    expect(sameLedgerInvoice("BTX-21 · Bergtex Textil GmbH", {}, "BTX-21", { vendor: "BERGTEX TEXTIL GMBH" })).toBe(true);
    expect(sameLedgerInvoice("BTX-21", { vendor: LIZ }, "BTX-21", { vendor: "Alpine Packaging" })).toBe(false);
    expect(sameLedgerInvoice("BTX-21", { vendor: "A Corp", accountSha256: "x" }, "BTX-21", { vendor: "B Corp", accountSha256: "x" })).toBe(true);
    expect(sameLedgerInvoice("BTX-21", { vendor: "A Corp", accountSha256: "x" }, "BTX-21", { vendor: "B Corp", accountSha256: "y" })).toBe(false);
    expect(sameLedgerInvoice("BTX-21", { vendor: "A Corp" }, "BTX-21", { vendor: "B Corp" })).toBe(false);
    expect(sameLedgerInvoice("BTX-21", {}, "BTX-21", { vendor: "B Corp" })).toBe(true);
    expect(sameLedgerInvoice("BTX-21", { vendor: "A Corp" }, "BTX-22", { vendor: "A Corp" })).toBe(false);
  });
});

// 29 Nov, second mutation pass of fraudCore.ts: the name helpers each check is built from (legal forms, company words,
// and-words, abbreviations, cut-short holders, romanised names), which supplier on file an invoice is, the holder at the
// account on file, and the text's links, wallets and requests to get around the checks. Each table row names what it
// breaks on.
describe("names as the checks read them (src/policy/fraudCore.ts)", () => {
  it("legal forms: at the end, one at the start (not a lone & or and), and a leading word for company", () => {
    const cases: [string, string[]][] = [
      ["A&B Ltd", ["a", "&", "b"]], // & is a word of its own
      ["(Alpha) GmbH", ["alpha"]], // no empty words from leading punctuation
      ["Nordic Wool Fabrics J", ["nordic", "wool", "fabrics", "j"]], // a form of two words ("sp j") needs both
      ["Sp Alpha Beta Gamma", ["sp", "alpha", "beta", "gamma"]], // the same at the start ("sp z oo")
      ["& Partners", ["&", "partners"]], // & and "and" are no forms at the start
      ["And Partners Ltd", ["and", "partners"]],
      ["Syarikat Tenun", ["syarikat", "tenun"]], // "company" is dropped only when two words are left after it
      ["Syarikat Tenun Kelantan", ["tenun", "kelantan"]],
    ];
    for (const [name, tokens] of cases) expect(legalTokens(name), name).toEqual(tokens);
  });

  it("a company's name: a legal form or a romanised one at its end; a person's name with dots or accents is none", () => {
    const cases: [string, boolean][] = [
      ["Weber KG", true], // a form legalTokens drops, in no list of company words
      ["Ivan Petrov KD", true], // a romanised form (Bulgarian KD) as the last word, not the second
      ["J.Smith", false], // one word with a dot is no abbreviated legal form
      ["J. Smith", false],
      ["José Pérez", false],
    ];
    for (const [name, company] of cases) expect(namesACompany(name), name).toBe(company);
  });

  it("a Greek final sigma is the sigma it is", () => {
    expect(skeleton("λόγος")).toBe("λoyoσ");
    expect(skeleton("λόγος")).toBe(skeleton("λόγοσ"));
  });

  it("an account in words with a country nobody gave", () => {
    expect(accountWords("3000", undefined as unknown as string, "")).toBe("IBAN ...3000");
  });
});

describe("one name written two ways (src/policy/fraudCore.ts)", () => {
  it("a bank's abbreviation: each other word at least three letters, from its first letter, letters in order, one word the same", () => {
    const cases: [string, boolean][] = [
      ["Bergtex Txtl", true],
      ["Bergtex T", false], // too short
      ["Bergtex Xtl", false], // not from the first letter
      ["Bergtex Txlt", false], // letters out of order
      ["Brgtx Txtl", false], // no word the same
    ];
    for (const [short, same] of cases) expect(abbreviates(short, "Bergtex Textil"), short).toBe(same);
  });

  it("sameName: capital umlauts written out, and-words only between words, legalName or nameKey alone", () => {
    const cases: [string, string, boolean][] = [
      ["Ärzte Bedarf GmbH", "Aerzte Bedarf GmbH", true],
      ["Ökotex GmbH", "Oekotex GmbH", true],
      ["Übersee GmbH", "Uebersee GmbH", true],
      ["Weber und Sohn", "Weber Sohn", true],
      ["Und Weber", "Weber", false], // an and-word at the start is a word of the name
      ["Weber und", "Weber", false], // and at the end
      ["Müller GmbH", "Muller GmbH", true], // the same legalName, not the same written out
      ["Weber Und Sohn", "Weberund Sohn", true], // the same legalName, not the same nameKey
      ["Müller & Sohn", "Muller und Sohn", true], // the same nameKey, not the same legalName
    ];
    for (const [a, b, same] of cases) expect(sameName(a, b), `${a} / ${b}`).toBe(same);
  });

  it("sameName: a legal form before the name (TOV, MB), however it is set off; one word alone is no form before anything", () => {
    const cases: [string, string, boolean][] = [
      ["TOV Lvivska Tkanyna", "Lvivska Tkanyna", true], // only the form is dropped, and only from the name that has one
      ["«TOV» Lvivska", "Lvivska", true],
      [" TOV Lvivska", "Lvivska", true],
      ["TOV+Lvivska", "Lvivska", true],
      ["TOV", "Lvivska", false],
    ];
    for (const [a, b, same] of cases) expect(sameName(a, b), `${a} / ${b}`).toBe(same);
  });

  it("romanKey: forms at either end dropped while a word is left, and-words between words, nothing but a-z and digits", () => {
    const cases: [string, string][] = [
      ["Текстил Пловдив ЕООД", "tekstilplovdiv"],
      ["ЕООД", "eood"],
      ["TOV", "tov"],
      ["TOV Lvivska", "lvivska"],
      ["MB Linas", "linas"], // a form only written before a name
      ["Weber und Sohn", "vebersohn"],
      ["Weber Klein Sohn", "veberkleinsohn"],
      ["Und Weber", "undveber"],
      ["Weber Und", "veberund"],
      ["Straße", "strae"],
    ];
    for (const [name, key] of cases) expect(romanKey(name), name).toBe(key);
  });

  it("sameName by romanisation: only with Greek or Cyrillic on one side, both names in alphabets it can write, three letters at least", () => {
    const cases: [string, string, boolean][] = [
      ["Текстил Пловдив ЕООД", "TEKSTIL PLOVDIV EOOD", true],
      ["Лин", "Lin", true],
      ["Ли", "Li", false],
      ["Khimtex", "Himtex", false], // two Latin names are not compared as romanisations
      ["Текстил 株", "Tekstil", false], // a name with letters toLatin cannot write
    ];
    for (const [a, b, same] of cases) expect(sameName(a, b), `${a} / ${b}`).toBe(same);
  });

  it("truncates: every word before the form whole, the form cut short; never longer than the name", () => {
    const full = "Lagerhaus Nord GmbH";
    expect(truncates("Lagerhaus Nord Gm", full)).toBe(true);
    expect(truncates("Lagerhaus Nord GmbH Extra", full)).toBe(false);
    expect(truncates("Lagerhaus Sud Gm", full)).toBe(false);
    expect(truncates("Weber Bau GmbH", "Weber Bau GmbH & Co KG")).toBe(true); // a whole form, the rest cut off
    expect(truncates("Weber Bau Zz", "Weber Bau GmbH & Co KG")).toBe(false);
  });

  it("asciiSpellingOf and tradeNameOf only in their own case", () => {
    expect(asciiSpellingOf("Thorsdottir Ullarvorur ehf.", "Þórsdóttir Ullarvörur ehf.")).toBe(true);
    expect(asciiSpellingOf("Muller", "Muller")).toBe(false); // the name on file is plain ASCII too
    expect(asciiSpellingOf("Müller", "Muller")).toBe(false); // the name written is not plain ASCII
    expect(tradeNameOf("Cascade Webbing Inc. dba Cascade Straps", "Cascade Webbing Inc.")).toBe(true);
    expect(tradeNameOf("Cascade Webbing", "Cascade Webbing")).toBe(false); // no trade name
  });
});

describe("which supplier on file an invoice is (src/policy/fraudCore.ts)", () => {
  const id = (f: ReturnType<typeof assess>) => f.allowlisted?.beneficiary_id;

  it("an exact name first, then the name as written with other spacing", () => {
    expect(id(assess("Alpha GmbH", { all: [onFile("Alpha  GmbH", { beneficiary_id: "spaced" }), onFile("Alpha GmbH", { beneficiary_id: "exact" })] }))).toBe("exact");
    const f = assess("Ωmega  Ltd", { all: [onFile("Ωmega Ltd")] });
    expect(f.signals).toEqual([]);
    expect(f.allowlisted?.name).toBe("Ωmega Ltd");
  });

  it("a supplier written in other alphabets with the same letters turns matching by letters off, but not by the name as written", () => {
    const all = [onFile("ABC", { beneficiary_id: "latin" }), onFile("аВС", { beneficiary_id: "cyrillic" })];
    const f = assess("АВС", { all });
    expect(codes(f)).toEqual(["lookalike_vendor"]);
    expect(id(f)).toBe("latin");
    const g = assess("АВС ", { all: [onFile("ABC", { beneficiary_id: "latin" }), onFile("АВС", { beneficiary_id: "cyrillic" })] });
    expect(g.signals).toEqual([]);
    expect(id(g)).toBe("cyrillic");
  });

  it("the same letters split into other words, and the name as an ASCII system writes it, are the supplier", () => {
    expect(assess("BergtexTextil GmbH", { all: [onFile("Bergtex TextilGmbH")] }).signals).toEqual([]);
    expect(assess("Thorsdottir Ullarvorur ehf.", { all: [onFile("Þórsdóttir Ullarvörur ehf.")] }).signals).toEqual([]);
  });

  it("a lookalike in another alphabet: compared in Latin letters across alphabets only, and the same letters said so", () => {
    expect(assess("Li AD", { all: [onFile("Ли АД")] }).signals).toEqual([{
      code: "lookalike_vendor", blocks: true, detail: '"Li AD" is not the allowlisted "Ли АД" but looks like it (the same name in another alphabet, with another account or holder)', asked: "Li AD", on_file: "Ли АД",
    }]);
    // Both Greek: four letters apart as written (ω for ο), one in Latin letters; not compared in Latin letters.
    expect(codes(assess("Κοστοπολης Υφασματαα", { all: [onFile("Κωστωπωλης Υφασματα")] }))).toEqual(["unknown_vendor"]);
  });

  it("another IBAN with the same last digits says so", () => {
    const same = "IBAN ...3000 (DE) and BIC COBADEFFXXX";
    const asked = `${same} (the same last digits, at another bank or routing number)`;
    expect(assess(LIZ, { iban: "DE00123456789012343000" }).signals).toEqual([
      { code: "bank_details_changed", blocks: true, detail: `the invoice asks for ${asked}; on file: ${same}`, asked, on_file: same },
    ]);
  });
});

describe("the account holder (src/policy/fraudCore.ts)", () => {
  it("letters from another alphabet in the holder block, with the holder in the detail", () => {
    const holder = "Bеrgtex Textil GmbH"; // a Cyrillic е
    expect(assess(LIZ, { text: `Account name: ${holder}` }).signals).toEqual([
      { code: "mixed_scripts", blocks: true, detail: `the account holder "${holder}" contains letters from a non-Latin alphabet` },
    ]);
  });

  it("at the account on file a holder cut short is the supplier, whatever else the vendor name raised", () => {
    // The name on file splits Ω from mega with a zero-width space, so the invoice's "Ωmega" mixes alphabets: flagged,
    // but the account is still the one on file, and the holder cut short is that supplier's.
    const f = assess("Ωmega Textil GmbH", { all: [onFile("Ω\u200Bmega Textil GmbH")], text: "Account name: Ω\u200Bmega Textil Gm" });
    expect(codes(f)).toEqual(["mixed_scripts"]);
  });

  it("another holder in Latin letters at a Cyrillic supplier's account is another holder, compared letter by letter", () => {
    const on = "Текстил Пловдив ЕООД";
    expect(assess(on, { all: [onFile(on)], text: "Account name: Petar Ivanov" }).signals).toEqual([
      { code: "account_name_mismatch", blocks: true, detail: `the account holder on the invoice is "Petar Ivanov", not ${on}`, asked: "Petar Ivanov", on_file: on },
    ]);
  });

  it("holders code cannot compare: shown at a person's or a Latin company's account, held as a person's name at a company's in another script", () => {
    const shown = (holder: string, on: string) => ({
      code: "account_name_mismatch", blocks: false, asked: holder, on_file: on,
      detail: `the account holder on the invoice is "${holder}", in another alphabet than ${on} on file, which code cannot compare letter by letter; the account is the one on file`,
    });
    expect(assess("Ivan Petrov", { all: [onFile("Ivan Petrov")], text: "Account name: สมชาย ใจดี" }).signals).toEqual([shown("สมชาย ใจดี", "Ivan Petrov")]);
    // Latin and Hebrew on file, Latin and Thai as holder: other alphabets, though both have Latin words.
    const on = "Alpha חברה בע״מ";
    expect(assess(on, { all: [onFile(on)], text: "Account name: Alpha บริษัท จำกัด" }).signals).toEqual([shown("Alpha บริษัท จำกัด", on)]);
    // A name on file in Thai letters (not one toLatin writes) with a person's name as holder.
    const thai = "สมชาย ใจดี";
    expect(assess(thai, { all: [onFile(thai)], text: "Account name: LI WEI" }).signals).toEqual([{
      code: "account_name_mismatch", blocks: true, asked: "LI WEI", on_file: thai,
      detail: `the account holder on the invoice is "LI WEI", a name with no company form, at the account on file of the company ${thai}: a person's name as holder of a company's account`,
    }]);
  });
});

describe("the invoice's text: links, wallets, requests to get around the checks (src/policy/fraudCore.ts)", () => {
  const only = (text: string) => assess(LIZ, { text }).signals;

  it("a pay link (http too) and a wallet: quoted trimmed, held, not blocked", () => {
    expect(only("   Pay here: http://pay.example/inv-21   ")).toEqual([
      { code: "bank_change_language", blocks: false, holds: true, detail: 'the invoice asks to be paid through a link, not to the account on file: "Pay here: http://pay.example/inv-21"' },
    ]);
    expect(only("Send to 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed")).toEqual([
      { code: "bank_change_language", blocks: false, holds: true, detail: "the invoice names a crypto-currency wallet (0x5aAe…eAed), not a bank account on file" },
    ]);
  });

  it("a change of bank in another language, quoted trimmed", () => {
    expect(only("   Zmiana konta bankowego   ")).toEqual([
      { code: "bank_change_language", blocks: false, holds: true, detail: 'the invoice announces a change of bank: "Zmiana konta bankowego"' },
    ]);
  });

  it("someone above the payer with speed, a bypass in another language, paying by messenger: each held, quoted trimmed", () => {
    const held = (line: string) => [{ code: "pressure_language", blocks: false, holds: true, detail: `the invoice asks to get around the people or the numbers that check a payment: "${line}"` }];
    expect(only("   URGENT from the CEO   ")).toEqual(held("URGENT from the CEO"));
    expect(only("   Nie dzwoń do nas   ")).toEqual(held("Nie dzwoń do nas"));
    expect(only("   Płatność przez WhatsApp   ")).toEqual(held("Płatność przez WhatsApp"));
  });
});

// 29 Nov, a real defect the mutants showed (src/policy/fraudCore.ts:256, the "^"-less regex survived): a legal form
// before the name, but behind a symbol or a combining mark ("+TOV Lvivska"), was not stripped, so sameName called itself
// with the same names until the stack overflowed and assessAgainst threw instead of answering.
describe("a leading legal form behind a symbol (29 Nov)", () => {
  it("sameName answers for a name that starts with a symbol or a mark before its legal form", () => {
    expect(sameName("+TOV Lvivska", "Lvivska")).toBe(true);
    expect(sameName("★TOV Lvivska", "TOV Lvivska")).toBe(true);
    expect(sameName("́TOV Lvivska", "Lvivska")).toBe(true);
    expect(sameName("+TOV Lvivska", "Odeska")).toBe(false);
  });

  it("sameName strips the form from either side: the second name alone may carry it", () => {
    expect(sameName("Lvivska", "+TOV Lvivska")).toBe(true);
    expect(sameName("Lvivska", "TOV Lvivska")).toBe(true);
  });

  it("assessAgainst gives a finding, not a stack overflow, for such a vendor or account name", () => {
    expect(() => assess("+TOV Lvivska")).not.toThrow();
    expect(() => assess(LIZ, { text: "Account name: +TOV Lvivska" })).not.toThrow();
  });
});
