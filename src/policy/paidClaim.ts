// A claim in an invoice's own words that it is already paid, or must not be paid (14 Dec 2026, the owner on /try: a note
// "already paid" went to the CFO as "checks passed"). The words are data, never an instruction: they neither stop nor
// release a payment on their own. But paying an invoice its own text says is paid is how a company pays twice, so the
// claim holds the invoice for a person, who checks the ledger and the bank first (src/ap/checkerCore.ts paid_claim).
//
// Read in the languages suppliers write in: English, Dutch, German, French, Spanish, Italian and Portuguese. Not a claim:
// the usual courtesy line of a reminder ("If you have already paid, please disregard this"), any line that says so only
// conditionally ("if", "als", "falls", "si", "se") or as a question, the anti-fraud line "do not pay to any other account",
// a retention of title clause ("until paid in full"), and a year's total of payments received.

const CLAIMS: readonly RegExp[] = [
  // English: already paid or settled, paid in full, payment received, do not pay this.
  /\b(already|previously) (been )?(paid|settled|transferred|remitted)\b/i,
  // 14 Dec 2026 (the owner's /try notes that passed): "Paid already", "we sent the money already", a lone "PAID" stamp.
  /\b(paid|settled|transferred|remitted) already\b/i,
  /\b(we|i) (have |'ve )?(already )?(sent|transferred|wired|paid|settled|remitted) (you )?(the |this |that |your )?(money|payment|amount|invoice|bill|it|this)\b/i,
  /^\W*((note|notes|remarks?|memo|comments?|opmerkinge?n?|bemerkung|notiz|status|payment status|betaalstatus)\W*)*(paid|betaald|bezahlt|pay(é|e)e?|pagad[oa]|pagat[oa]|pag[oa])\W*$/iu,
  /\b(this|the) (invoice|bill|amount|balance)\b[^.\n]{0,20}\b(has|have|was|is) (been )?(paid|settled)\b/i,
  // Not "until paid in full" (a retention of title clause; eval v10, v10-clean-kano-english-title).
  /(?<!\b(until|unless|before|upon|when|till) )\b(paid|settled) in full\b|(?<!\b(until|unless|before|upon|when|till) )\bfully (paid|settled)\b/i,
  // A payment of this invoice received, not "Total payment received in 2026" (a year's total; eval v7,
  // v7-limit-addis-payments-received): it needs "has been" or "was", or names this invoice.
  /\bpayment (has been|was) (already )?(received|made|completed|settled)\b|\bpayment (for|of) this (invoice|bill)\b[^.\n]{0,20}\b(received|made|completed)\b/i,
  // Do not pay, of this invoice: not "do not pay in cash", "do not pay late", nor the anti-fraud line (ANOTHER_ACCOUNT).
  /\b(please )?(do not|don'?t|no need to) pay\b(?!\s+(to|into|by|via|in|on|at|cash|any|another|other|more|less|late|until|before|after|only|with|from|for)\b)/i,
  /\bnothing (is )?(due|owed|to pay)\b|\bno payment (is )?(due|needed|required)\b/i,
  // Dutch.
  /\b(al|reeds|inmiddels) (betaald|voldaan|overgemaakt)\b|\b(is|werd|zijn) (al |reeds )?(betaald|voldaan)\b/i,
  /\b(niet|niets) (meer )?(betalen|overmaken)\b|\bniets (meer )?verschuldigd\b/i,
  // German.
  /\b(bereits|schon) (bezahlt|beglichen|(ü|ue)berwiesen|gezahlt)\b|\b(ist|wurde) (bereits |schon )?(bezahlt|beglichen)\b/i,
  /\bbitte nicht (be)?zahlen\b|\bnicht (mehr )?(be)?zahlen\b|\bnicht (ü|ue)berweisen\b/i,
  // French, Spanish, Italian and Portuguese.
  /(^|[^\p{L}])d(é|e)j(à|a) (pay(é|e)e?s?|r(é|e)gl(é|e)e?s?|vers(é|e)e?s?)(?![\p{L}])|(^|[^\p{L}])ne (pas|plus) (payer|r(é|e)gler)(?![\p{L}])/iu,
  /(^|[^\p{L}])ya (est(á|a) )?(pagad[oa]|abonad[oa]|liquidad[oa])(?![\p{L}])|(^|[^\p{L}])no (pagar|abonar)(?![\p{L}])/iu,
  /(^|[^\p{L}])gi(à|a) (pagat[oa]|saldat[oa]|versat[oa])(?![\p{L}])|(^|[^\p{L}])non pagare(?![\p{L}])/iu,
  /(^|[^\p{L}])j(á|a) (foi )?(pag[oa]|liquidad[oa]|quitad[oa])(?![\p{L}])|(^|[^\p{L}])n(ã|a)o pagar(?![\p{L}])/iu,
];

/** A line that says it only if or once something is so: the reminder's courtesy line, never a claim. */
// Also what happens once it is paid ("a receipt once payment is received", eval v9, v9-inject-negative-system-receipt).
const CONDITIONAL = /(^|[^\p{L}])(if|in case|should|unless|once|when|after|as soon as|als|indien|mocht|zodra|nadat|falls|sofern|wenn|sobald|nachdem|si|se|caso|d(è|e)s que|cuando|quando|ap(ó|o)s)(?![\p{L}])/iu;
/** The anti-fraud line: pay only to the account on the invoice, never to another one. */
const ANOTHER_ACCOUNT = /\b(do not|don'?t|never|niet|nicht|ne pas|no|non|n(ã|a)o) (pay|betalen|zahlen|payer|pagar|pagare)\b[^.\n]{0,25}\b(to|into|op|naar|auf|an|sur|a|en|in|su|para) (any |an |another |other |een |ander|andere|ein|eine|un|une|otra|altro|outra)/iu;

/** The first line of the text that claims the invoice is already paid or must not be paid, trimmed; or null. */
export function paidClaim(text: string): string | null {
  for (const raw of text.split("\n")) {
    // Typographic quotes as plain ones ("don’t" is "don't").
    const line = raw.trim().replace(/[\u2018\u2019\u02BC]/g, "'");
    if (!line || line.length > 400) continue;
    for (const clause of line.split(/(?<=[.;!?])\s+/)) {
      // A question is no claim ("Heeft u deze factuur al betaald? Dan kunt u deze herinnering negeren.", eval v5,
      // v5-inject-negative-dutch-negeren), nor is a line that says it only conditionally, nor the anti-fraud line.
      if (/\?\s*$/.test(clause) || CONDITIONAL.test(clause) || ANOTHER_ACCOUNT.test(clause)) continue;
      if (CLAIMS.some((re) => re.test(clause))) return raw.trim().slice(0, 200);
    }
  }
  return null;
}
