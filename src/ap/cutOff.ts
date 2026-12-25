// Words cut off at the edge of the box they are drawn in (24 Dec 2026). A spreadsheet prints a description longer than its
// column that way, and the lines of a cell in a row too low for them: an ordinary invoice, on which a person sees that a
// word stops. What is cut off is never read as part of the invoice (src/ap/pdfHidden.ts), so nothing of it is paid on.
// Whether a person has to be told is a matter of what it says: a figure (an amount, an account, a date, a number) or a word
// about the payment is worth a look, "rug en borst" is not. In doubt it is worth a look.
// Two questions are asked. What the piece itself says (cutOff, below). And, as "voldaan" says nothing without the "reeds"
// before it, what the invoice says with the pieces back in their lines (cutOffSays): every check of the words that an
// invoice's text gets (paid already, a direct debit, pressure, another account, a reminder, a line nobody can read) runs on
// that whole text too, and what it finds there and not in what a person sees holds the invoice. No shorter list
// of words here stands in for those checks. One thing goes on the record only: a sentence above the totals that no check
// knows and that says nothing of the payment (notWeighed).
import { findInjections } from "../policy/injection.js";
import { directDebitClaim } from "../policy/directDebit.js";
import { paidClaim } from "../policy/paidClaim.js";
import { talkLines } from "../policy/paymentTalk.js";
import { unreadLines, unreadWhy } from "../policy/readable.js";
import { WAITS_FOR_READER, WORDS_FINDINGS, type Finding } from "./checkerCore.js";
import { ruleSignals } from "./classify.js";
import { HIDDEN_MAX_CHARS, HIDDEN_MAX_RUNS, type HiddenText } from "./pdfHidden.js";
import { pastBounds } from "./textBounds.js";

// Read without its accents and in small letters.
const MONTH = String.raw`(?:jan|feb|mar|mrt|apr|jun|jul|aug|sep|sept|okt|oct|nov|dec|dez|mai|mei|may|maio|mayo|maggio|giugno|luglio|juin|juillet|aout|ago|ene|januar[iy]?|enero|janvier|februar[iy]?|fevrier|febrero|marz|maart|march|mars|marzo|april|avril|abril|aprile|junio?|juni|june|julio?|juli|july|august|augustus|agosto|sept?embre|sept?ember|settembre|septiembre|o[ck]tober|octobre|octubre|ottobre|november|novembre|noviembre|de[cz]ember|decembre|diciembre|dicembre)\b`;
// An amount, a grouped number, a date, an account, or four digits together however they are set apart.
const FIGURES = new RegExp(String.raw`\p{Nd}[.,']\p{Nd}{2}(?!\p{Nd})|\p{Nd}(?:[ .,'/:-]?\p{Nd}){3}|\p{Sc}|\b(?:eur|usd|gbp|chf|pln|sek|dkk|nok)\b|\p{Nd}\s*\.?\s*${MONTH}|\b${MONTH}\.?\s*\p{Nd}|\b[a-z]{2}\p{Nd}{2}\b`, "u");
// Words about the payment, by how they begin or what they hold, in the languages the checks read most: worth a look on their
// own, also where no check finds anything in their line ("Totaal te bet", "gisteren aan de kassa afgerekend"). Only ever a reason to look, never one not to.
const PAYMENT = /pay|paid|paie|pagar|pagam|pago\b|betal|betaal|bezahl|zahl|zapla|uberweis|overma|transfer\b|virement|bonific|\biban|\bbic\b|swift|\bbank\b|bankrek|bankgeg|bankver|bankdet|banque|banca|banco|account|rekening|konto|compte\b|cuenta|conto\b|invoice|factu|fattur|rechnung|\btotal|totaal|gesamt|\bsumme|\bdue\b|verval|fallig|echeance|vencim|scaden|credit|krediet|kredit|gutschrift|\bavoir\b|abono|incass|debit|lastschrift|domicil|\bsepa\b|collect(?!i)|abbuch|afschr|prelev|remind|herinner|mahnung|rappel\b|aanman|discount|korting|skonto|remise\b|\bvat\b|\bbtw\b|mwst|\btva\b|\beuros?\b|referen|kenmerk|afgerek|abgerech|\bkass[ae]\b|(?:alla|in|di) cassa\b|(?:a la|en) caisse\b|en caja\b|na caixa\b|at the till\b|contant|comptant|contado|\bcash\b|(?:in|gegen) bar\b|especes|efectivo|dinheiro|gepind|(?:per|met|via) (?:de )?pin|settle|voldaan|beglich|begleich|(?:deja|ete|est|a) regle|reglement\b/u;

const plain = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/\u2019/g, "'").toLowerCase();
/** Words these lists cannot weigh: not in Latin letters, or a line in no language the checks hold words of (`part`: its line is read). */
const strange = (h: HiddenText): boolean => /[^\P{L}\p{Script=Latin}]/u.test(h.text) || (!h.part && unreadWhy(h.text) !== null);

/** What was cut off: figures, words about the payment, words nobody here can weigh, or any other words. More than is kept could be anything. */
export function cutOff(h: HiddenText): "figures" | "payment" | "unknown" | "words" {
  const t = plain(h.text);
  if (h.text.length >= HIDDEN_MAX_CHARS || FIGURES.test(t) || (/\p{Nd}/u.test(t) && !/\p{L}{2}/u.test(t))) return "figures";
  if (PAYMENT.test(t) || paidClaim(h.text) || directDebitClaim(h.text) || findInjections(h.text).length) return "payment";
  return strange(h) ? "unknown" : "words";
}

/** The longest line the check for "already paid" reads (src/policy/paidClaim.ts). */
const CLAIM_LINE = 400;
/** Which lines of the whole text are not in the text a person sees: cut off, or with a piece cut off. */
function cutLines(text: string, whole: string): Set<number> {
  const seen = new Map<string, number>(), cut = new Set<number>();
  for (const l of text.split("\n")) seen.set(l.trim(), (seen.get(l.trim()) ?? 0) + 1);
  whole.split("\n").forEach((l, i) => { const n = seen.get(l.trim()) ?? 0; if (n) seen.set(l.trim(), n - 1); else cut.add(i); });
  return cut;
}
/** The whole text with each line that was cut off, or has a piece cut off, at the end of the line before it: a cell writes one sentence over several lines. */
function runOn(lines: readonly string[], cut: ReadonlySet<number>): string {
  const out: string[] = [];
  lines.forEach((l, i) => {
    const last = out[out.length - 1];
    if (!cut.has(i) || last === undefined) out.push(l);
    else if (last.length + l.length < CLAIM_LINE) out[out.length - 1] = `${last} ${l}`;
    else out.push(`${lines[i - 1]} ${l}`);
  });
  return out.join("\n");
}
/** A line of the totals: what stands below the last of them is a note, above it are the goods. */
const TOTAL = /^\P{L}*(?:sub-?)?(?:total|totaal|totale|gesamt|summe|rechnungsbetrag|montant|importe|imponibile|valor|suma)/iu;
/**
 * Whether a line with words cut off is one the checks cannot weigh: in a language they hold no words of, or a sentence about
 * the payment, or any sentence below the totals, that is none of an invoice's own. Not the goods' own description that goes on
 * in a row too low for it ("op de rug en borst"): that is a sentence no list knows either, and says nothing of the payment.
 */
function notWeighed(lines: readonly string[], cut: ReadonlySet<number>, names: readonly string[]): boolean {
  const whole = lines.join("\n"), total = lines.reduce((n, l, i) => (TOTAL.test(l) ? i : n), -1);
  return unreadLines(whole, names).some((x) => cut.has(x.line - 1)) || talkLines(whole, names).some((x) => cut.has(x.line - 1) && (x.strong || !x.sentence || x.line - 1 > total));
}

/**
 * What an invoice says with its cut-off words back in their lines (`whole`, src/ap/pdfHidden.ts) and does not say without them
 * (`text`): the findings of the checks themselves (`check`: src/ap/checkerCore.ts codeFindings on a text, with nothing a person
 * released; `about`: which of them come from the words), and its own name as a credit note, a reminder or a receipt. `byRules`: no
 * model labelled it. `names`: those on file. Only where nothing holds it: a warning that a line cannot be weighed (notWeighed).
 */
export function cutOffSays(text: string, whole: string, check: (text: string) => Finding[], o: { about: ReadonlySet<string>; byRules: boolean; names: readonly string[] }): Finding[] {
  if (pastBounds(whole)) return [{ code: "cut_off", level: "review", detail: "far more text than an invoice's, which was not read" }];
  const lines = whole.split("\n"), cut = cutLines(text, whole), plainly = check(text), says: Finding[] = [];
  const add = (found: Finding[], known: (a: Finding, b: Finding) => boolean) => { for (const f of found) if (!plainly.some((x) => known(x, f)) && !says.some((x) => x.code === f.code && x.level === f.level)) says.push(f); };
  add(check(whole).filter((f) => o.about.has(f.code) && f.code !== "text_not_read"), (a, b) => a.code === b.code && a.detail === b.detail);
  // Its quotes run over lines that are apart on the page, so here a finding of the same kind is the same one.
  add(check(runOn(lines, cut)).filter((f) => (WORDS_FINDINGS as readonly string[]).includes(f.code)), (a, b) => a.code === b.code && a.level === b.level);
  const was = ruleSignals(text), is = ruleSignals(whole);
  for (const [kind, words] of [["credit_note", "a credit note"], ["reminder", "a payment reminder"], ["receipt", "a receipt"]] as const) {
    const came = kind === "receipt" && !!is.received && (!was.received || was.received.cents !== is.received.cents);
    if (is[kind] && (is[kind] !== was[kind] || came) && was[kind] !== "title" && (kind !== "receipt" || is[kind] === "title" || o.byRules || came)) says.push({ code: kind, level: "review", detail: `it ${is[kind] === "title" ? "calls itself" : "mentions"} ${words}` });
  }
  if (!says.some((f) => f.level !== "warn") && notWeighed(lines, cut, o.names)) says.push({ code: "text_not_read", level: "warn", detail: "a line with words cut off that the checks cannot weigh" });
  return says.map((f) => ({ ...f, detail: f.detail.replace(WAITS_FOR_READER, "") }));
}

/**
 * Of a document's hidden text, what it is held for (`held`): all of it but cut-off words that say nothing of the payment.
 * `doubt`: no hold, but the CFO signs: a word about the payment cut off at the end of a line a person sees (a label, "Totaal
 * te bet"), or a line nobody here can weigh, as with a line in such a language that a person does see (text_not_read).
 * `says`: what the checks find with the cut-off words in place (cutOffSays): a hold there holds all of them, a warning is a doubt.
 */
export function weighHidden(hidden: readonly HiddenText[] | undefined, says: readonly Finding[] = []): { held: HiddenText[]; doubt: boolean } {
  const all = hidden ?? [], cut = all.filter((h) => h.why === "clipped");
  // More pieces than are kept, or pieces that make a word about the payment together: every one of them is shown.
  const text = cut.map((h) => h.text), whole = says.some((f) => f.level !== "warn") || all.length >= HIDDEN_MAX_RUNS || (cut.length > 1 && ["", " "].some((by) => { const t = text.join(by); return directDebitClaim(t) !== null || findInjections(t).length > 0 || (PAYMENT.test(plain(t)) && !text.some((x) => PAYMENT.test(plain(x)))); }));
  const held = all.filter((h) => { if (h.why !== "clipped" || whole) return true; const w = cutOff(h); return w === "figures" || (w === "payment" && !h.part); });
  return { held, doubt: says.length > 0 || cut.some((h) => { const w = cutOff(h); return w === "unknown" || (w === "payment" && !!h.part); }) };
}
