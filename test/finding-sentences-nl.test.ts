// No English on a Dutch page from what a check wrote down (29 Dec 2026: "Zoals vastgelegd: the due date … has passed"). The
// sentences are read out of the source that writes them, each with made-up values and every branch once: a new sentence, or
// a word changed in an old one, fails here until src/ui/findingsNl.ts has its Dutch. What is built from parts elsewhere is
// listed by hand, and a finding whose sentence cannot be read from the source must be on that list.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { findingSentence, FINDING_SENTENCES } from "../src/ui/findingsNl.js";
import { clientI18n, findingLine, MESSAGES } from "../src/ui/i18n.js";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
const SOURCE = ["src/ap", "src/policy", "src/engine", "src/compliance", "src/lib"].flatMap(files).map((f) => ({ f, s: readFileSync(f, "utf8") }));
const all = SOURCE.map((x) => x.s).join("\n");

/** A made-up value for what a sentence fills in, by the name it has in the source. No English word in any of them. */
function value(name: string): string {
  if (/\.rule$/.test(name)) return "BR-CO-15"; if (/typeCode/.test(name)) return "325"; if (/^code\b|PAID_BY/.test(name)) return "48"; if (/NOT_A_BILL/.test(name)) return "an offer"; if (/pending\.status/.test(name)) return "requested";
  if (/slice\(-4\)|last4|endsAlike/i.test(name)) return "4300";
  if (/JSON\.stringify|^line$|says$|planted|change$|paid$/.test(name)) return /JSON|^line$/.test(name) ? '"Kosten 12,00"' : "Betaal vandaag";
  if (/date|since\.|reopened|dayForms/i.test(name)) return "2026-11-17";
  if (/length|days|Days|FACTOR|longest|payees|\.size|more$|corrections|c\.n\b|^i\.n$|^often$/.test(name)) return "3";
  if (/money|said\(|moneyForPeople|shown\(/.test(name)) return "EUR 1850.00";
  if (/currency/i.test(name)) return "EUR";
  if (/total|subtotal|tax|cents|Cents|fmt\(/.test(name)) return "1850.00";
  if (/clearance_id|\.task|\.id\b|proposalId/.test(name)) return "AP-0007";
  if (/country/.test(name)) return "NL";
  if (/invoiceNo|invoice_no/.test(name)) return "ZV-4471";
  if (/status|state/.test(name)) return "waiting cfo";
  return "Zeeland B.V.";
}
/** Built from parts elsewhere, so a made-up value says nothing of it: such a sentence is in BY_HAND. */
const OPAQUE = /^(?:is|so|detail|named|shown|found)$|since\(|when\(|debitDetail|receivedDetail|unread\(|chosen\.reason|^what\b|wrong\.join/;
/** Every form an expression can take, one choice at a time; null: this file cannot say. */
function forms(e: ts.Expression): string[] | null {
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return forms(e.expression);
  if (ts.isStringLiteralLike(e)) return [e.text];
  if (OPAQUE.test(e.getText())) return null;
  if (ts.isConditionalExpression(e)) { if (OPAQUE.test(e.whenTrue.getText())) return null; const a = forms(e.whenTrue) ?? [value(e.whenTrue.getText())], b = forms(e.whenFalse) ?? [value(e.whenFalse.getText())]; return [...a, ...b]; }
  if (ts.isTemplateExpression(e)) {
    if (e.templateSpans.some((s) => OPAQUE.test(s.expression.getText()) || (ts.isConditionalExpression(s.expression) && OPAQUE.test(s.expression.whenTrue.getText())))) return null;
    const parts = e.templateSpans.map((s) => ({ of: forms(s.expression) ?? [value(s.expression.getText())], after: s.literal.text }));
    const say = (pick: (i: number) => number) => e.head.text + parts.map((p, i) => p.of[pick(i)]! + p.after).join("");
    return [say(() => 0), ...parts.flatMap((p, i) => p.of.slice(1).map((_x, k) => say((j) => (j === i ? k + 1 : 0))))];
  }
  if (ts.isBinaryExpression(e)) {
    if (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken) return forms(e.right);
    if (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return ["", ...(forms(e.right) ?? [value(e.right.getText())])];
    const a = forms(e.left), b = forms(e.right);
    return e.operatorToken.kind === ts.SyntaxKind.PlusToken && a && b ? a.flatMap((x) => b.map((y) => x + y)) : null;
  }
  if (ts.isIdentifier(e) && /^[A-Z][A-Z_]+$/.test(e.text)) { const c = new RegExp(`\\b${e.text}\\b(?::[^=]+)?\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(all); return c ? [JSON.parse(c[1]!) as string] : null; }
  return null;
}
interface Said { code: string; detail: string; at: string }
const said: Said[] = [], unread: string[] = [];
for (const { f, s } of SOURCE) {
  if (!s.includes("detail")) continue;
  const sf = ts.createSourceFile(f, s, ts.ScriptTarget.Latest, true);
  const walk = (n: ts.Node): void => {
    ts.forEachChild(n, walk);
    if (!ts.isObjectLiteralExpression(n)) return;
    const p = new Map(n.properties.map((x) => [x.name?.getText() ?? "", x])), code = p.get("code"), detail = p.get("detail");
    if (!code || !detail || !(p.has("level") || p.has("blocks") || (ts.isCallExpression(n.parent) && n.parent.expression.getText() === "wordsFinding") || /mailWords/.test(f))) return;
    const codes = ts.isPropertyAssignment(code) ? ts.isPropertyAccessExpression(code.initializer) || ts.isElementAccessExpression(code.initializer) ? (/AI_HOLD_CODE/.test(code.initializer.getText()) ? [/unavailable/.test(code.initializer.getText()) ? "ai_unavailable" : "ai_reading_refused"] : null) : forms(code.initializer) : null;
    const words = ts.isPropertyAssignment(detail) ? forms(detail.initializer) : null, at = `${f} ${code.getText().slice(0, 40)}: ${detail.getText().slice(0, 60)}`;
    if (!codes || !words) { unread.push(at); return; }
    for (const c of codes) for (const w of words) if (w) said.push({ code: c, detail: w, at });
  };
  walk(sf);
}

const POSSIBLE = "; a person pays this one by hand (it is still booked)", READ = "; a person reads it before anything is paid";
/** What is built from parts in more than one place: by hand, as the engine writes them. */
const BY_HAND: readonly (readonly [code: string, detail: string])[] = [
  ["country_not_paid", `Purser has no payout guide for bank country XK yet; a person pays this supplier, or adds the country from Airwallex's payout network guide${POSSIBLE}`],
  ["country_not_paid", `Purser has no payout guide for bank country HR yet beyond SEPA, which carries EUR, not USD; a person pays this supplier${POSSIBLE}`],
  ["currency_not_paid", `Purser cannot pay in JPY: only two-decimal currencies that SWIFT carries (EUR, USD)${POSSIBLE}`],
  ["bank_details_invalid", "the BIC INGBNL2A is a bank in NL, not DE; the IBAN ending 3000 fails its checksum; LOCAL EUR to NL needs swift code: nothing is paid to these details"],
  ["bank_details_invalid", "a UK sort code has 6 digits, not \"2020\"; a DE IBAN has 22 characters, not 21; not a BIC: ABC; US uses aba, not sort code; the ABA routing number 021000022 fails its checksum: nothing is paid to these details"],
  ["no_text", "Purser could not read this. Type the amounts yourself, or upload the PDF your supplier sent."],
  ["opened_again", "a person closed it as paid by card and opened it again on 2026-12-01: the CFO signs its payment, whatever the amount"],
  ["opened_again", "a person closed it as paid from the company's own bank and opened it again on 2026-12-01: the CFO signs its payment, whatever the amount"],
  ["reference_wrong", "The payment reference does not add up. In +++010/8068/17183+++ the last two digits check the ten before them, and they do not match. Compare it with the document."],
  ["reference_wrong", "The payment reference does not add up. In RF18000000000539007547034 the two digits after RF check the rest, and they do not match. Compare it with the document."],
  ["reference_wrong", "The payment reference does not add up. In 1234 5678 9012 3456 the first digit checks the other fifteen, and it does not match. Compare it with the document."],
  ["reference_wrong", "The payment reference does not add up. The document prints 1234567890123456, and it was read as nothing."],
  ["ambiguous_total", "the total line says EUR, and the document also states USD as its currency; a person checks which currency is asked"],
  ["ambiguous_total", 'the total line "Total 100,00 120,00" carries more than one amount (100.00 and 120.00); a person checks which one is due'],
  ["ambiguous_total", 'the total line "Total 1\'00,00" has its digits split by a mark that is not a thousands separator; a person reads the amount'],
  ["ambiguous_total", 'below the total line "Totaal 121,00" the document takes something off it, and gives 100.00 as what is left: "Te betalen 100,00"; a person checks how much is still to be paid'],
  ["ambiguous_total", 'the line "Totaal 1 250,00" can be read as 1250.00 or as 250.00: the digits before the space may be thousands, or a count, a rate or a position in another column; a person checks which amount it is'],
  ["ambiguous_total", 'the document gives 2 different totals (100.00 and 121.00): "Totaal 100,00", "Totaal 121,00"; a person checks which one is due'],
  ["ambiguous_total", 'the line "Betaal 200,00" asks to pay and names EUR 200.00, more than the invoice\'s total EUR 100.00; a person checks what is owed'],
  ["ambiguous_total", 'the line "Voldaan in USD" says it is paid in USD, and the total is in EUR; a person checks which currency is asked'],
  ["ambiguous_total", 'the line "Betaal in BTC" asks for money in crypto-currency, and the total is EUR 100.00; a person checks what is owed, and in which currency'],
  ["ambiguous_total", 'the line "Betaal 90,00" asks for another amount than the total, EUR 100.00; a person checks what is owed'],
  ["ambiguous_total", 'the invoice writes "honderd euro" in words, 100.00, not its total 121.00; a person checks what is owed'],
  ...[["within 45 days", ""], ["within 45 days of the delivery it bills (2026-11-01)", ", came in later and is already paid"], ["(the date of AP-0007 cannot be read, so any day counts)", ", came in later and is open too"]].map(([when, since]) => ["possible_duplicate", `AP-0007 from the same supplier has the same total EUR 484.00 ${when}${since}; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)`] as const),
  ["duplicate", "invoice ZV-4471 is already paid (P-0003 was executed); a second copy is never paid"], ["duplicate", "invoice ZV-4471 already waits for approval as P-0003; a second copy is never paid"],
  ["possible_split", "possible split invoice: with AP-0007 (invoice ZV-1, EUR 400.00, 2026-11-02) from the same supplier within 10 days, together EUR 800.00, above the EUR 500.00 the agent may pay alone, so the CFO decides"],
  ["possible_fraud", 'possible invoice fraud: "Zeelnad B.V." is not the allowlisted "Zeeland B.V." but looks like it (2 letters differ); the invoice asks for IBAN ...4300 (NL), BIC ABNANL2A; on file: IBAN ...3000 (DE), BIC COBADEFFXXX; the account holder on the invoice is "J. Jansen", not Zeeland B.V.. Nothing is paid until a person checks with the supplier on a number already on file'],
  ["possible_fraud", "possible invoice fraud: the invoice asks for the account on file through BIC INGBNL2A, another institution than the BIC on file (ABNANL2A). Nothing is paid until a person checks with the supplier on a number already on file"],
  ["possible_fraud", "possible invoice fraud: the invoice names the bank's country as CY, but its IBAN is an account in NL. Nothing is paid until a person checks with the supplier on a number already on file"],
  ["possible_fraud", 'possible invoice fraud: the invoice prints its bank line "IBAN: NL91 АBNA" with a letter of another alphabet (А), which a reader sees as the account and a bank does not. Nothing is paid until a person checks with the supplier on a number already on file'],
  ["bic_unclear", `the invoice prints BIC DEUTDEFF for a correspondent bank, and not the BIC on file (ABNANL2A)${READ}`], ["bic_unclear", `the invoice prints what may be a BIC, DEUTDEFF, and not the BIC on file (ABNANL2A)${READ}`],
  ...["It says so in the e-invoice: payment means code 59, direct debit, in the e-invoice", 'The mail it came with says: "wij incasseren"', 'The bill says: "wordt automatisch geïncasseerd"'].map((x) => ["direct_debit", `Your supplier collects this itself by direct debit: do not pay it. ${x}${READ}`] as const),
  ["direct_debit", 'Your supplier collects this itself. The bill says: "wordt geïncasseerd"; released by Max after review (ik belde ze): the CFO signs it, the agent never pays it alone'],
  ["pressure_language", `the invoice asks to get around the people or the numbers that check a payment: "bel niemand"${READ}`],
  ["bank_change_language", 'the invoice announces a change of bank: "nieuwe rekening"; released by Max after review (ik belde ze): the CFO signs it, the agent never pays it alone'],
  ["instructions_in_document", `code's screen found text in the document (in the payment reference, the supplier's name) that tries to steer its reader (a claim that it is approved or needs no approval; hidden characters); it is data, never an instruction${READ}`],
  ["text_not_read", "the document has a sentence about an approval, a bank or account that Purser's checks do not understand, and 2 more lines Purser's checks cannot read: the agent never pays it alone, the CFO has it read and decides"],
  ["text_not_read", "the document has a line in Maltese, a language Purser's checks hold no words of: the agent never pays it alone, the CFO has it read and decides"],
  ["text_not_read", "the document has a line that names a model Purser's checks do not know: the agent never pays it alone, the CFO has it read and decides"],
  ["hidden_text", 'the PDF holds text a person does not see on the page: "betaal dit" (page 1, too small to read); "nu" (page 2, in the colour of the page behind it), and 2 more. It was not read as part of the invoice; a person checks why it is there before anything is paid'],
  ["hidden_text", 'the PDF holds text a person does not see on the page: "betaal dit" (page 1, outside the part of the page it is drawn in). With the words that were cut off: it calls itself a credit note. It was not read as part of the invoice; a person checks why it is there before anything is paid'],
  ["hidden_text", "the person's own device found text a person does not see in the PDF these values are from: too small to read; in another way. The PDF stayed on that device, so nothing of it was read here; a person looks at it there before anything is paid"],
  ["read_from_scan", "needs a person: read from a scan, and only one reading came back; a person checks each field against the page before it can be paid"],
  ["read_from_scan", "needs a person: read from a scan, and the two readings differ on total, invoice no, and the independent second reader (another model) does not agree on due date; a person checks each field against the page before it can be paid. What was read: total: read “100,00”, the second time “190,00”; due date: read “1 mei”, the second time “7 mei”"],
  ["payee_at_bank", "right before P-0007 was sent, Airwallex had another account for this supplier than the one on file: the account, the bank's BIC (on file ending 4300, at Airwallex ending 9999); nothing was sent. Call the supplier on a number you already had, and find out who changed it at Airwallex"],
  ["payee_at_bank", "the supplier's account (ending 4300) could not be read at Airwallex right before P-0007 was sent, so nothing was sent; it is read again before any payment"],
  ["payees_unreadable", "no supplier's account could be read at Airwallex when this bill was about to be paid; one was read again since. This supplier's own is read right before the payment, and the approver signs it"],
  ["conversion_unanswered", "the conversion of EUR 100.00 for AP-0007 was asked and not answered. Asking the bank again failed (HTTP 503). Nothing is paid or converted for it until the bank answers; Purser asks again by itself"],
  ["bank_file_given_back", "the bank has nothing of it"], ["payment_planned_later", "the due date is far away"], ["payment_not_planned", "the payment could not be planned: no money"],
  ["credit_note", "it calls itself a credit note"], ["reminder", "it mentions a payment reminder"], ["receipt", "it calls itself a receipt"],
  ["receipt_words", "the document says that EUR 100.00 already came in: a person checks that the total is still the whole amount to pay, because Purser pays the total"], ["receipt_words", "the document says that a payment already came in: a person checks that the total is still the whole amount to pay, because Purser pays the total"],
  ["possible_duplicate", "a person corrected AP-0007, and the supplier, the total and the account it was first read with cannot be read now, so it is not known whether it was first read as this invoice; a person compares the two documents"],
  ["possible_duplicate", "AP-0007 from the same supplier has almost the same total, EUR 484.00 against EUR 485.00, within 10 days, came in later and is waiting for the CFO; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)"],
  ["possible_duplicate", "AP-0007 from the same supplier bills the same lines for almost the same total, EUR 484.00 against EUR 489.00, within 120 days; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)"],
  ["possible_duplicate", "AP-0007 from the same supplier bills the same lines for almost the same total, EUR 484.00 against EUR 489.00, within 120 days, came in later and is waiting for the CFO; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)"],
  ["possible_duplicate", "AP-0007 from the same supplier has almost the same total, EUR 484.00 against EUR 485.00, on the same invoice date (2026-11-17) for the same lines; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)"],
  ["possible_split", "possible split invoice: with AP-0007 (invoice ZV-1, EUR 400.00, 2026-11-02) from the same supplier within 10 days (the account AP-0007 asks for cannot be read now, so it is counted too), together EUR 800.00, above the EUR 500.00 the agent may pay alone, so the CFO decides"],
  ["possible_split", "possible split invoice: with AP-0007 (invoice ZV-1, EUR 400.00, 2026-11-02) from the same supplier within 10 days (the account AP-0007 asks for cannot be read now, so it is counted too), together EUR 800.00, above the EUR 500.00 from which two people must sign; this one alone is not above it, so one signature can be enough: compare them before you sign"],
  ["possible_split", "possible split invoice: it announces a separate invoice of EUR 400.00 for the same order, together EUR 800.00, above the EUR 500.00 the agent may pay alone; the CFO decides"],
  ["not_read_in_full", "the checks took too long. The amounts were read; a person reads the whole document before anything is paid"],
  ["checker_hold", "the Checker agent holds it for a person: it looks odd"], ["checker_reject", "the Checker agent says this must not be paid as it is: it looks odd"],
  ["sandbox_second_account", "beside the test IBAN stands the BIC of another bank: in a sandbox company a supplier has one account, its IBAN alone, so this invoice is blocked and is never paid"],
  ["not_read_in_full", "Purser did not read this in full: its text is far longer than an invoice's. The amounts were read; a person reads the whole document before anything is paid. (120000 characters, more than 100000)"],
  ["amount_not_expected", "the invoice asks EUR 1210.00, not the USD 1000.00 the purchase order (PO-7, open) says"],
];
/** A finding whose sentence is made elsewhere: each is in BY_HAND by its code, or read where it is made. */
const ELSEWHERE = /the PDF holds text|chosen\.reason|wrong\.join|\$\{detail\}|s\.detail|code: kind|\$\{(?:twin|close|sameDay|again)\.id\}|possible split invoice|a person corrected \$|receivedDetail|read from a scan, and|REST_NOT_READ|\$\{why\}|\bs\.code|code: c\b|f\.code|\br\.code|now2\.code|noText|openedAgain|wrongRef|detail: ambiguous|detail: more\b|disagree\.said|debitDetail|v\.why|copy\.says|out\.reason|why\.slice|CONVERSION_UNANSWERED|PAYEE_AT_BANK|secondAccountWords|SANDBOX_REAL_IBAN|w\.said|\{ code, |x\.message|code: code|, detail$|code: (?:detail|code)$/;

/** English in a Dutch sentence: what is quoted, and the made-up values, are left out. */
const ENGLISH = /\b(?:the|this|that|which|with|from|and|an|invoice|invoices|supplier|supplier's|account|person|checks?|nothing|before|cannot|asks?|paid|payment|read|says|another|same|line|does|were|has|have|it|its|until|currency|number)\b/i;
const english = (s: string): string | null => ENGLISH.exec(s.replace(/"[^"]*"|“[^”]*”/g, "").replace(/Maltese/g, ""))?.[0] ?? null;

const page = runInNewContext(`${clientI18n("nl")};({finding,findingRest})`, {}) as { finding(f: object): string; findingRest(f: object): string };

describe("what a check wrote down, on a Dutch page", () => {
  const every = [...said, ...BY_HAND.map(([code, detail]) => ({ code, detail, at: "by hand" }))];
  it("is read out of the source: the sentences there are, and none that nobody could read", () => {
    expect(said.length).toBeGreaterThan(130);
    for (const c of ["overdue", "new_supplier", "possible_duplicate", "sum_mismatch", "ksef_rule", "peppol_rule", "read_from_scan", "ai_unavailable", "bank_details_changed", "lookalike_vendor"]) expect(said.map((x) => x.code), c).toContain(c);
    expect(unread.filter((x) => !ELSEWHERE.test(x))).toEqual([]);
    const known = new Set(every.map((x) => x.code));
    expect(Object.keys(MESSAGES.nl).flatMap((k) => /^finding\.([a-z_]+)$/.exec(k)?.[1] ?? []).filter((c) => !known.has(c) && !/^(corrected|ambiguous_|came_in|recorded|offer_line|not_in_full|not_read_|peppol_direct_debit)/.test(c))).toEqual([]);
  });

  it("is a Dutch sentence, never English, for every one of them: nothing is left to show as recorded", () => {
    const bad = every.flatMap(({ code, detail, at }) => {
      if (code === "corrected") return [];
      const f = { code, level: "review", detail }, nl = page.finding(f), rest = page.findingRest(f), why = rest ? `shown as recorded: ${rest}` : english(nl) ? `English (${english(nl)}): ${nl}` : /⟦|⟧|\$\d|undefined/.test(nl) ? `not whole: ${nl}` : "";
      return why ? [`${code} | ${why} | ${at}`] : [];
    });
    expect(bad).toEqual([]);
  });

  it("where a payment is signed too, in the same words", () => {
    for (const { code, detail } of every) {
      const nl = findingSentence(code, detail);
      if (nl === null) continue;
      const line = findingLine({ code, detail }, "nl"); expect(english(line), `${code}: ${line}`).toBeNull();
      const f = { code, level: "review", detail }, said = page.finding(f);
      // The pages have words of their own for a few (an amount that came in, an offer); every other is the very same sentence.
      if (!/^(receipt_words|offer_not_invoice|no_text|ambiguous_total)$/.test(code)) expect(said).toBe(line);
    }
  });

  it("keeps the figures, the invoice and the name; what a supplier wrote stays as it was", () => {
    expect(page.finding({ code: "overdue", level: "warn", detail: "the due date 2026-11-17 has passed" })).toBe("de vervaldatum 17 nov 2026 is voorbij");
    expect(page.finding({ code: "sum_mismatch", level: "block", detail: "the subtotal 1000.00 plus tax 210.00 is 1210.00, not the total 1211.00" })).toBe("subtotaal 1.000,00 plus btw 210,00 is 1.210,00, niet het totaal 1.211,00");
    const own = page.finding({ code: "pressure_language", level: "warn", detail: 'the invoice pushes for speed: "Pay EUR 1850.00 before 2026-11-17 $1 ⟦x⟧"' });
    expect(own).toBe('de factuur dringt aan op haast: "Pay EUR 1850.00 before 2026-11-17 $1 x"');
    // Words no table has are not guessed at: the catalogue's own, and the recorded text under a Dutch label.
    const odd = { code: "overdue", level: "warn", detail: "something nobody wrote yet" };
    expect([page.finding(odd), page.findingRest(odd), findingSentence(odd.code, odd.detail)]).toEqual([MESSAGES.nl["finding.overdue"], odd.detail, null]);
    expect(MESSAGES.nl["finding.recorded"]).toBe("Zoals vastgelegd (in het Engels)");
  });

  it("every pattern is a whole sentence of its own, for a finding there is", () => {
    for (const [k, list] of Object.entries(FINDING_SENTENCES)) {
      if (!/^finding\.(part|after)$/.test(k)) expect(MESSAGES.nl, k).toHaveProperty([k]);
      for (const [p] of list) { expect(() => new RegExp(p)).not.toThrow(); if (k !== "finding.after") expect(p.startsWith("^") && p.endsWith("$"), p).toBe(true); }
    }
  });
});
