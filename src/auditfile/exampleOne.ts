// A made-up company's audit file for "Check your last year", in the 3.2 shape: suppliers with their account numbers,
// no word on what was open at the start. Every name and number is invented (bank code TEST does not exist). `planted`
// is what a good check names, `honest` what it must leave alone. No import: the page runs this source.

export interface Example {
  xaf: string;
  planted: { kind: string; about: string[]; note: string }[];
  honest: { about: string[]; note: string }[];
}

export function exampleOne(): Example {
  const iban = (n: number): string => {
    const bban = `TEST${String(8_200_000_000 + n * 137)}`;
    let r = 0;
    for (const c of `${bban}NL00`) for (const d of /\d/.test(c) ? c : String(c.charCodeAt(0) - 55)) r = (r * 10 + Number(d)) % 97;
    return `NL${String(98 - r).padStart(2, "0")}${bban}`;
  };
  const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const euros = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
  const day = (m: number, d: number) => `2025-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const suppliers: [id: string, name: string, accounts: number[], vat?: string][] = [
    ["C001", "Voorbeeld Kantoorhuur B.V.", [1001]], ["C002", "Testnet Telecom B.V.", [1002]], ["C003", "Denkbeeldig Leidingwerk B.V.", [1003]],
    ["C004", "Fictieve Verfhandel", [1004]], ["C005", "Schijnbaar Gereedschap B.V.", [1005]], ["C006", "Modelbouw Staal B.V.", [1006]],
    ["C007", "Papieren Pallets B.V.", [1007, 2007]], ["C008", "Niemandsland Transport", [1008]], ["C009", "Proefdruk Reclame", [1009]],
    ["C010", "Nergens Elektra B.V.", [1010], "NL000000101B01"], ["C011", "Nergens Electra", [1011]], ["C012", "Bedacht Schoonmaak", [1012]],
    ["C013", "Verzonnen Schoonmaakdiensten", [1012]], ["C014", "Leeg Adviesbureau", [1014]], ["C015", "Nul Meetapparatuur B.V.", [1015]],
    ["C016", "Achterdeur Montage", [1016]], ["C017", "Oefening Lease B.V.", [1017]], ["C018", "Zogenaamd Glas B.V.", [1018], "NL000000118B01"],
    ["C019", "Zogenaamd Gras B.V.", [1019], "NL000000119B01"], ["C020", "Eenmalig Taxi & Koerier", [1020]], ["C021", "Alsof Verhuur <b>B.V.</b>", [1021]],
    ["C022", "Naamloos Drukwerk", []],
  ];
  type Line = { acc: string; cents: number; sup?: string; inv?: string; text: string };
  const journals: Record<"INK" | "BNK", { nr: string; date: string; eff: string; doc: string; lines: Line[] }[]> = { INK: [], BNK: [] };
  /** A bill, or (cents below 0) a credit note, 21% VAT inside. */
  const bill = (sup: string, inv: string, date: string, cents: number, booked = date) => {
    const vat = Math.round((cents * 21) / 121), nr = `25${String(journals.INK.length + 1).padStart(4, "0")}`;
    journals.INK.push({ nr, date: booked, eff: date, doc: nr, lines: [{ acc: "1600", cents: -cents, sup, inv, text: "Inkoop" }, { acc: "4500", cents: cents - vat, text: "Inkoop" }, { acc: "1520", cents: vat, text: "Btw" }] });
  };
  /** Money out on one or more bills (cents below 0: money back). */
  const pay = (sup: string, date: string, ...parts: [inv: string, cents: number][]) => {
    const nr = `B${String(journals.BNK.length + 1).padStart(4, "0")}`;
    journals.BNK.push({ nr, date, eff: date, doc: nr, lines: [{ acc: "1100", cents: -parts.reduce((s, p) => s + p[1], 0), text: "Bank" }, ...parts.map(([inv, cents]) => ({ acc: "1600", cents, sup, inv, text: "Betaling" }))] });
  };
  const planted: Example["planted"] = [], honest: Example["honest"] = [];

  // The quiet bulk: three suppliers billed twice a month, paid a month later on their own number.
  let seed = 7;
  const some = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let m = 1; m <= 11; m++) for (const [i, s] of ["C003", "C004", "C005"].entries()) for (const d of [4, 18]) {
    const c = 12_000 + some(480_000), inv = `${["DL", "FV", "SG"][i]}25-${m * 40 + d + i * 3}`;
    bill(s, inv, day(m, d + i), c, day(m, d + i + 2));
    pay(s, day(m + 1, d + i), [inv, c]);
  }

  // Honest: what looks like a fault and is none.
  for (let m = 1; m <= 12; m++) { bill("C001", `H-25${String(m).padStart(2, "0")}`, day(m, 1), 302_500); pay("C001", day(m, 3), [`H-25${String(m).padStart(2, "0")}`, 302_500]); }
  honest.push({ about: ["C001"], note: "rent, the same amount every month" });
  for (let m = 1; m <= 12; m++) { bill("C002", "CONTRACT 88123", day(m, 5), 18_029); pay("C002", day(m, 20), ["", 18_029]); }
  honest.push({ about: ["C002"], note: "a subscription with a contract number for an invoice number" });
  bill("C006", "MS-7001", day(3, 10), 600_000);
  for (const m of [4, 5, 6]) pay("C006", day(m, 10), ["MS-7001", 200_000]);
  honest.push({ about: ["C006"], note: "one bill in three instalments" });
  bill("C008", "NT-310", day(5, 6), 84_700); bill("C008", "NT-C12", day(5, 9), -84_700); bill("C008", "NT-310", day(5, 6), 84_700, day(5, 12)); pay("C008", day(6, 4), ["NT-310", 84_700]);
  honest.push({ about: ["C008"], note: "credited and booked again" });
  bill("C009", "2025118", day(6, 2), 145_321); pay("C009", day(6, 30), ["2025118", 145_321]); pay("C009", day(7, 2), ["2025118", 145_321]); pay("C009", day(7, 14), ["2025118", -145_321]);
  honest.push({ about: ["C009"], note: "paid twice and sent back" });
  bill("C015", "NM-501", day(9, 9), 39_325); bill("C015", "NM-502", day(9, 9), 39_325); bill("C015", "NM-503", day(9, 16), 71_003); pay("C015", day(10, 1), ["", 149_653]);
  honest.push({ about: ["C015"], note: "two bills of one amount on one day, all paid in one payment" });
  pay("C017", day(1, 14), ["", 241_758]); bill("C017", "OL-1", day(6, 1), 90_000); pay("C017", day(6, 20), ["OL-1", 90_000]);
  honest.push({ about: ["C017"], note: "a January payment for a bill of last year" });
  for (const [s, n] of [["C018", "ZG-1"], ["C019", "GR-1"]] as const) { bill(s, n, day(4, 8), 53_111 + n.length + s.charCodeAt(3)); pay(s, day(5, 8), [n, 53_111 + n.length + s.charCodeAt(3)]); }
  honest.push({ about: ["C018", "C019"], note: "two firms, one letter apart, each with its own VAT number" });
  bill("C020", "88-1", day(8, 21), 12_345); pay("C020", day(8, 30), ["88-1", 12_345]);
  honest.push({ about: ["C020"], note: "used once, an ordinary amount" });

  // Planted: what the check should name.
  const plant = (kind: string, about: string[], note: string) => { planted.push({ kind, about, note }); };
  bill("C016", "AM 2025-0412", day(4, 22), 187_550); bill("C016", "AM20250412", day(4, 22), 187_550, day(5, 28)); pay("C016", day(5, 20), ["AM 2025-0412", 187_550]);
  plant("bill_twice", ["C016"], "the same number, typed without spaces, five weeks later");
  bill("C021", "61873", day(7, 7), 96_842); bill("C021", "61783", day(7, 7), 96_842, day(7, 21)); pay("C021", day(8, 7), ["61873", 96_842]);
  plant("bill_twice", ["C021"], "two digits swapped");
  bill("C022", "ND-77", day(2, 12), 64_130); pay("C022", day(3, 12), ["ND-77", 64_130]); pay("C022", day(3, 26), ["ND-77", 64_130]);
  plant("paid_twice", ["C022"], "the same number, two weeks apart");
  bill("C012", "S-1", day(3, 3), 45_678); pay("C012", day(4, 3), ["", 45_678]); pay("C012", day(4, 24), ["", 45_678]); bill("C013", "V-9", day(10, 3), 51_220); pay("C013", day(11, 3), ["V-9", 51_220]);
  plant("paid_twice", ["C012"], "no number on either payment");
  plant("shared_account", ["C012", "C013"], "two cleaners, one account");
  bill("C007", "PP-20", day(5, 5), 33_333); pay("C007", day(6, 5), ["PP-20", 33_333]);
  plant("supplier_accounts", ["C007"], "two accounts in the list");
  bill("C010", "NE-4", day(2, 2), 77_010); pay("C010", day(3, 2), ["NE-4", 77_010]); bill("C011", "NE-9", day(9, 2), 78_450); pay("C011", day(10, 2), ["NE-9", 78_450]);
  plant("alike_suppliers", ["C010", "C011"], "Elektra and Electra");
  bill("C014", "L-1", day(11, 11), 250_000); pay("C014", day(11, 25), ["L-1", 250_000]);
  plant("round_once", ["C014"], "one bill of 2,500.00");
  pay("C004", day(10, 28), ["", 318_209]);
  plant("payment_no_bill", ["C004"], "no bill of that amount");

  const lines = [...journals.INK, ...journals.BNK].flatMap((t) => t.lines);
  const total = euros(lines.reduce((s, l) => s + Math.max(l.cents, 0), 0));
  const journalXml = (id: "INK" | "BNK", desc: string, type: string) => `<journal><jrnID>${id}</jrnID><desc>${desc}</desc><jrnTp>${type}</jrnTp>${journals[id].map((t) =>
    `<transaction><nr>${t.nr}</nr><desc>${desc}</desc><periodNumber>${Number(t.date.slice(5, 7))}</periodNumber><trDt>${t.date}</trDt>${t.lines.map((l, i) =>
      `<trLine><nr>${i + 1}</nr><accID>${l.acc}</accID><docRef>${t.doc}</docRef><effDate>${t.eff}</effDate><desc>${l.text}</desc><amnt>${euros(Math.abs(l.cents))}</amnt><amntTp>${l.cents < 0 ? "C" : "D"}</amntTp>${l.sup ? `<custSupID>${l.sup}</custSupID>` : ""}${l.inv ? `<invRef>${x(l.inv)}</invRef>` : ""}</trLine>`).join("")}</transaction>`).join("\n")}</journal>`;
  const xaf = `<?xml version="1.0" encoding="UTF-8"?>
<auditfile xmlns="http://www.auditfiles.nl/XAF/3.2">
<header><fiscalYear>2025</fiscalYear><startDate>2025-01-01</startDate><endDate>2025-12-31</endDate><curCode>EUR</curCode><dateCreated>2026-01-15</dateCreated><softwareDesc>Voorbeeld</softwareDesc><softwareVersion>1</softwareVersion></header>
<company><companyName>Voorbeeld Installatie B.V.</companyName><taxRegistrationCountry>NL</taxRegistrationCountry><taxRegIdent>NL000000001B01</taxRegIdent>
<customersSuppliers>${suppliers.map(([id, name, acc, vat]) => `<customerSupplier><custSupID>${id}</custSupID><custSupName>${x(name)}</custSupName>${vat ? `<taxRegIdent>${vat}</taxRegIdent>` : ""}<custSupTp>S</custSupTp>${acc.map((a) => `<bankAccount><bankAccNr>${iban(a)}</bankAccNr></bankAccount>`).join("")}</customerSupplier>`).join("\n")}</customersSuppliers>
<generalLedger>${[["1100", "Bank", "B"], ["1520", "Te vorderen btw", "B"], ["1600", "Crediteuren", "B"], ["4500", "Inkopen", "P"]].map(([id, d, t]) => `<ledgerAccount><accID>${id}</accID><accDesc>${d}</accDesc><accTp>${t}</accTp></ledgerAccount>`).join("")}</generalLedger>
<transactions><linesCount>${lines.length}</linesCount><totalDebit>${total}</totalDebit><totalCredit>${total}</totalCredit>
${journalXml("INK", "Inkoopboek", "P")}
${journalXml("BNK", "Bankboek", "B")}
</transactions></company></auditfile>`;
  return { xaf, planted, honest };
}
