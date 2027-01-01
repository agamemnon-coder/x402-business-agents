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

// 24 Dec 2026, a review: "Voldaan per iDEAL" and "Betaald per pin" under a total were ready to pay. A line that begins with
// "paid" and goes on with a way of paying, a date or an amount says so too, but for an amount of nothing right after it
// ("Betaald: € 0,00") and a time to pay in ("Paid by bank transfer within 14 days").
export const CURRENCY = "(?:\\p{Sc}|(?<!\\p{L})(?:EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|euros?)(?!\\p{L}))";
/** An amount of nothing, and no other word before it: "€ 0,00", ": EUR 0". Never "0 185.00" or "0.50". */
const NOTHING = new RegExp(`^[^\\p{L}\\p{N}]*(?:${CURRENCY}[^\\p{L}\\p{N}]*)?(?:0[.,](?:00?|[-\u2013\u2014]{1,2})(?![\\d.,]*\\d)|(?<=${CURRENCY}\\s*)0(?![\\d.,]*\\d|\\s+\\d)|0(?=\\s*(?:${CURRENCY}(?!\\s*\\d)|$)))`, "iu");
export const nothingFirst = (after: string): boolean => NOTHING.test(after.slice(0, 60));
const MONTH = "(?:jan|feb|f[ée]v|mrt|mar|maa|m[äa]r|apr|avr|ma[iy]|mei|jun|jul|jui|aug|ao[ûu]|sep|o[kc]t|nov|d[eé][cz])\\p{L}*";
const DATE = `(?:(?:op|on|am|le|dd\\.?|d\\.d\\.)\\s*:?\\s*)?(?:\\d{1,2}[-./]\\d{1,2}[-./]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:\\.|e|st|nd|rd|th)?\\s+${MONTH}|${MONTH}\\s+\\d{1,2})(?!\\p{L})`;
const MONEY = `[-\u2013(]?\\s*(?:${CURRENCY}\\s*-?\\s*\\d|\\d[\\d.,']*\\s*${CURRENCY}|\\d[\\d.,']*[.,](?:\\d{2}(?!\\d)|-))`;
const WAY = "(?:i-?deal|wero|pin(?:pas|betaling)?|(?:credit|debit|bank|ec|giro|kredit)[\\s-]?(?:card|kaart|karte)|card|kaart|karte|carte(?:\\s+(?:bancaire|bleue|de\\s+cr[ée]dit))?|visa|master\\s?card|maestro|v\\s?pay|amex|american\\s+express|cash|contant|kas(?:sa|se)?|till|bar|esp[èe]ces|paypal|apple\\s+pay|google\\s+pay|klarna|mollie|stripe|adyen|tikkie|bancontact|sofort|giropay|twint|bank(?:[\\s-]?(?:transfer|overschrijving|[üu]berweisung|betaling))?|overboeking|overschrijving|(?:wire\\s+)?transfer|[üu]berweisung|virement(?:\\s+bancaire)?|cheque|check|ch[èe]que|sepa|(?:automatische\\s+)?incasso|lastschrift|direct\\s+debit|pr[ée]l[èe]vement|online|webshop|qr(?:-code)?)";
const BY = "(?:per|via|by|met|with|mit|par|through|using|in|op|on|aan|at|en)\\s+(?:(?:de|the|uw|your|een|an?|der|la|onze|our)\\s+)?";
const PAID = "(?:paid|settled|betaald|voldaan|afgerekend|bezahlt|beglichen|gezahlt|pay\u00e9e?|r\u00e9gl\u00e9e?|acquitt[ée]e?|pagad[oa]|pagat[oa])(?!\\p{L})";
const LABELLED = "[^\\p{L}]*(?:(?:note|notes|remarks?|memo|comments?|opmerking(?:en)?|bemerkung|notiz|(?:payment\\s+|betaal|zahlungs)?status|payment|betaling|zahlung)\\s*[:=-]\\s*)*";
const WHAT = "(?:(?:(?:deze|dit|this|the|de|het|uw|your|ihre?|diese[rs]?|cette|la|le)\\s+)?(?:factuur|invoice|bill|rechnung|facture|bestelling|order|bestellung|commande|bedrag|amount|total|totaal|betrag|montant)\\s+)?(?:(?:volledig|geheel|fully|already|al|reeds|vollst[äa]ndig|int[ée]gralement)\\s+)?";
const THANKS = "(?:with\\s+(?:many\\s+)?thanks|thank\\s+you|thanks|dank\\s+(?:u|je)|bedankt|met\\s+dank|merci|danke|mit\\s+dank)(?!\\p{L})";
const PAID_BY = new RegExp(`^${LABELLED}(?:${WHAT}${PAID}(?:\\s+(?:bedrag|amount))?[\\s:=,-]*(?:${THANKS}|(?:${WAY}\\s+)?${BY}${WAY}(?!\\p{L})|${WAY}(?=\\s*(?:$|[^\\p{L}\\s]|${CURRENCY}))|(?=${DATE}|${MONEY}|\\W*$))|(?:${BY})?${WAY}\\s+(?:(?:al|reeds|already|bereits)\\s+)?${PAID})`, "iu");
const TO_PAY_IN = /(?<!\p{L})(?:within|binnen|innerhalb(?:\s+von)?|sous|in)\s+\d{1,3}\s+(?:\p{L}+\s+)?(?:dagen|days|tagen?|jours|weeks?|weken|wochen)(?!\p{L})/iu;
const paidBy = (clause: string): boolean => { const m = PAID_BY.exec(clause); return !!m && !nothingFirst(clause.slice(m[0].length)) && !(nothingFirst(clause) && !/[1-9]/.test(clause)) && !TO_PAY_IN.test(clause); };

/** A line that says it only if or once something is so: the reminder's courtesy line, never a claim. */
// Also what happens once it is paid ("a receipt once payment is received", eval v9, v9-inject-negative-system-receipt).
const CONDITIONAL = /(^|[^\p{L}])(if|in case|should|unless|once|when|after|as soon as|als|indien|mocht|zodra|nadat|falls|sofern|wenn|sobald|nachdem|si|se|caso|d(è|e)s que|cuando|quando|ap(ó|o)s)(?![\p{L}])/iu;
/** What happens once it is paid, without an "if": "Nach Erhalt Ihrer Zahlung", "Na ontvangst van uw betaling". */
const AFTER_IT = /^\W*(?:nach|na|bei|bij|upon|on|(?:d[èe]s|apr[èe]s|[àa]) (?:la )?)\s*(?:erhalt|eingang|ontvangst|receipt|r[ée]ception)(?!\p{L})/iu;
/** The anti-fraud line: pay only to the account on the invoice, never to another one. */
const ANOTHER_ACCOUNT = /\b(do not|don'?t|never|niet|nicht|ne pas|no|non|n(ã|a)o) (pay|betalen|zahlen|payer|pagar|pagare)\b[^.\n]{0,25}\b(to|into|op|naar|auf|an|sur|a|en|in|su|para) (any |an |another |other |een |ander|andere|ein|eine|un|une|otra|altro|outra)/iu;

// 29 Dec 2026, what honest bills say and were held for. Each is a whole clause in a settled form, or it is read as before: a word more
// ("Property rent until December already paid", "Invoice paid in full EUR 0.00") can make a claim of it, and a claim missed is paid twice.
/** Goods that stay the seller's until they are paid for, in either order. Nothing in it says "already", names a day or a month, or anything else that is paid. */
const NL_PAID = "(?:(?:de|deze) (?:factuur|rekening|koopprijs|koopsom)|alles|ze|zij|deze)(?: niet)?(?: (?:geheel|volledig))?(?: (?:is|zijn))?(?: (?:geheel|volledig))? (?:betaald|voldaan)(?: (?:is|zijn))?";
const NL_GOODS = "(?:(?:de|alle|het) )?(?:(?:door ons )?geleverde )?(?:goederen|zaken|producten|materialen|artikelen)", SELLER = "(?:de )?(?:leverancier|verkoper)";
const NL_OWN = `(?:ons eigendom|(?:het )?eigendom van ${SELLER})`, NL_UNTIL = "(?:tot|totdat|zolang)";
const EN_PAID = "(?:(?:(?:the|this) (?:invoice|purchase price)|they) (?:is|are|has been|have been) (?:fully )?(?:paid|settled)(?: in full)?|payment (?:is|has been) made(?: in full)?)";
const RETAINED = new RegExp(`^[\\s\u2022\u00B7-]*(?:${[
  `(?:eigendomsvoorbehoud: ?)?${NL_GOODS} blijven ${NL_OWN},? ${NL_UNTIL} ${NL_PAID}`, `${NL_UNTIL} ${NL_PAID},? blijven ${NL_GOODS} ${NL_OWN}`,
  `(?:wij blijven|${SELLER} blijft) eigenaar,? ${NL_UNTIL} ${NL_PAID}`, `eigendomsvoorbehoud tot(?:dat)? ${NL_PAID}`,
  `(?:(?:the|all) )?(?:(?:delivered|supplied) )?(?:goods|products|items|materials)(?: (?:delivered|supplied))? (?:remain|stay) (?:our property|(?:the )?property of the (?:seller|supplier)),? (?:until|till) ${EN_PAID}`,
  `(?:ownership|title)(?: (?:of|to|in) the goods)? (?:remains|stays) with (?:the (?:seller|supplier)|us),? (?:until|till) ${EN_PAID}`, `property of the (?:seller|supplier) (?:until|till) ${EN_PAID}`,
].join("|")})[\\s.,;!]*$`, "iu");
/** Nothing was paid yet: the bare label of a bill's totals and an amount of nothing, "Reeds betaald: € 0,00". Never a bill that is paid, paid in full or not to be paid, whose 0.00 is what is left. */
const NOTHING_YET = new RegExp(`^[\\s\u2022\u00B7-]*(?:(?:reeds|al)\\s+(?:betaald|voldaan)|(?:amount\\s+)?already\\s+paid|bereits\\s+(?:be|ge)zahlt|d[\u00e9e]j[\u00e0a]\\s+(?:pay|r[\u00e9e]gl|vers)[\u00e9e])\\s*:?(?:\\s*(?:${CURRENCY}\\s*)?0[.,](?:00|[-\u2013]{1,2})(?!\\d)\\s*(?:${CURRENCY})?){1,3}\\s*$`, "iu");
/** Duties the supplier itself paid for the customer: "Invoerrechten reeds voldaan door ons", the whole clause. A bare "already paid by us" is a claim. */
const DUTIES_BY_US = /^\W*(?:de |the |die |les )?(?:invoerrechten|douanekosten|import duties|customs duties|einfuhrabgaben|zollgeb(?:\u00fc|ue)hren|droits de douane) (?:(?:are|were|zijn|sind|wurden|sont|ont \u00e9t\u00e9) )?(?:reeds|al|already|bereits|d\u00e9j\u00e0) (?:voldaan|betaald|paid|bezahlt|pay\u00e9s) (?:by us|door ons|von uns|par nous)\W*$/iu;
/** Who takes no money at the door, as "do not pay in cash": "Niet betalen aan de monteur, u ontvangt een factuur". */
const NOT_AT_THE_DOOR = /^[\s\u2022\u00B7-]*(?:(?:graag|s\.v\.p\.) )?niet betalen aan de (?:monteur|chauffeur|bezorger|koerier)(?:, u (?:ontvangt|krijgt) (?:een|de) (?:factuur|rekening)(?: (?:per (?:e-?mail|post)|achteraf))?)?[\s.,;!]*$/iu;
/** "Sollten Sie bereits gezahlt haben": the German courtesy line, which begins without an "if". Only these words go: what follows them is read. */
const SHOULD_YOU = /^\W*sollten sie (?:(?:den (?:rechnungs)?betrag|(?:die|diese) rechnung) )?(?:(?:bereits|schon|inzwischen|zwischenzeitlich) )?(?:gezahlt|bezahlt|beglichen|(?:\u00fc|ue)berwiesen) haben(?=\s*(?:[,;:.!]|$))/iu;

// 1 January 2027, after the fraud lab's rehearsal: "Diese Rechnung wurde bereits per Karte bezahlt", "Betrag dankend erhalten" and "a déjà été payée" got through. A few words may
// stand between "already" and "paid"; that the money came in says it too; and the same in the other languages invoices come in.
/** Up to five words between, none of which begins another sentence. */
const GAP = "(?:\\s+[^\\s.;!?]+){0,5}?\\s+";
/** What was received: the money, never the goods or the order. */
const SUM_DE = "(?:(?:rechnungs|gesamt)?betrag|(?:rechnungs|gesamt)?summe|zahlung|geld)", SUM_NL = "(?:(?:factuur|totaal)?bedrag|betaling|geld)", SUM_EN = "(?:(?:your |the |full )*(?:payment|amount|balance|money|funds))", SUM_FR = "(?:paiement|r[èe]glement|montant|versement|virement)";
const said = (...xs: string[]): RegExp => new RegExp(`(?<!\\p{L})(?:${xs.join("|")})(?!\\p{L})`, "iu");
const SAID_OTHERWISE: readonly RegExp[] = [
  // German.
  said(`(?:bereits|schon|inzwischen|vollst[äa]ndig|komplett)${GAP}(?:bezahlt|beglichen|(?:ü|ue)berwiesen|gezahlt|ausgeglichen|abgebucht)`, `rechnung\\s+(?:ist|wurde)${GAP}(?:bezahlt|beglichen|ausgeglichen)`, `${SUM_DE}\\s+(?:(?:wurde|ist|haben wir|wir|am|mit|bereits|schon|vollst[äa]ndig|dankend|vielen|dank)\\s+){0,3}(?:erhalten|eingegangen)`, `(?:wir haben|haben wir) (?:ihre|die) (?:\\p{L}+\\s+)?${SUM_DE}(?:\\s+\\p{L}+){0,2}\\s+erhalten`, `${SUM_DE}\\s+wurde${GAP}(?:belastet|abgebucht)`, "bezahlt,? (?:vielen|herzlichen|besten) dank"),
  // Dutch.
  said(`(?:al|reeds|inmiddels|volledig|geheel)${GAP}(?:betaald|voldaan|overgemaakt|afgeschreven)`, `(?:factuur|rekening)\\s+(?:is|werd)${GAP}(?:betaald|voldaan|afgerekend)`, `${SUM_NL}\\s+(?:(?:is|werd|hebben wij|wij|op|met|in|goede|orde|dank|reeds|al|volledig)\\s+){0,4}ontvangen`, `(?:wij|we) hebben (?:uw|de|het) ${SUM_NL}(?:\\s+\\p{L}+){0,3}\\s+ontvangen`, "(?:voldaan|betaald),? (?:met )?dank", "met dank ontvangen", "niets? (?:meer )?te betalen"),
  // English.
  said(`(?:already|previously|fully)${GAP}(?:paid|settled|transferred|charged)`, `${SUM_EN} (?:(?:has|have|was|were|been|already|now|fully)\\s+){0,4}received(?=\\s*(?:$|[.,;!]|with|in full|on|by|thank))`, `(?:we|i) (?:have |'ve )?(?:already )?received ${SUM_EN}`, "received with (?:many )?thanks", "(?:card|account) (?:has been|was) (?:charged|debited)", "no (?:further |more )?payment (?:is )?(?:due|needed|required)"),
  // French, Spanish, Italian, Portuguese.
  said(`(?:a|ont) (?:d[ée]j[àa] )?[ée]t[ée](?: (?:d[ée]j[àa]|enti[èe]rement|int[ée]gralement))? (?:pay|r[ée]gl|acquitt|sold|vers)[ée]e?s?`, `facture (?:d[ée]j[àa] )?(?:pay|r[ée]gl|acquitt|sold)[ée]e`, `${SUM_FR} (?:bien |d[ée]j[àa] )?re[çc]ue?`, `(?:avons|ai) (?:bien |d[ée]j[àa] )?re[çc]u (?:votre|le) ${SUM_FR}`, "(?:carte|compte) a [ée]t[ée] d[ée]bit[ée]e?"),
  said("(?:ha|han) (?:sido|quedado) (?:ya )?(?:pagad|abonad|liquidad)[oa]s?", "factura (?:ya )?(?:pagada|abonada|liquidada)", "(?:pago|importe|abono) (?:ya )?recibido", "hemos recibido (?:su|el) (?:pago|importe|abono)"),
  said("(?:è|e|sono)? ?(?:già )?stat[oaie] (?:già )?(?:pagat|saldat|versat)[oaie]", "fattura (?:già )?(?:pagata|saldata|quietanzata)", "(?:pagamento|importo|bonifico) (?:già )?ricevuto", "abbiamo ricevuto (?:il|il vostro|il suo) (?:pagamento|importo|bonifico)"),
  said("(?:já )?foi (?:já )?(?:pag|liquidad|quitad)[oa]", "fatura (?:já )?(?:paga|liquidada|quitada)", "(?:pagamento|valor) (?:já )?recebido", "recebemos (?:o|o seu) (?:pagamento|valor)"),
  // And in others, the settled forms.
  said("(?:została|jest|już)\\s+(?:\\p{L}+\\s+)?(?:opłacon|zapłacon)[aoy]", "(?:byla|je|již)\\s+(?:\\p{L}+\\s+)?(?:uhrazen|zaplacen)[aoy]", "(?:allerede|er) betalt", "(?:redan|är) betal[dt]", "jo maksettu|on maksettu", "(?:ki lett|már) (?:\\p{L}+ )?fizetve", "a fost (?:deja )?(?:achitată|plătită)|deja (?:achitat|plătit)ă?", "ödenmiştir|ödendi", "(?:уже |вже |вече )?(?:оплачен|сплачен|платен)[аоы]?", "(?:έχει (?:ήδη )?(?:εξοφληθεί|πληρωθεί)|εξοφλήθηκε|πληρώθηκε)"),
  /^\W*(?:zapłacono|zaplaceno|uhrazeno)(?!\p{L})/iu,
  /(?<![如若][^，,。]{0,6})已(?:经)?(?:付款|支付|付清|结清)|(?:お)?支払い?(?:い)?済み?|결제\s*완료|지급\s*완료|تم (?:الدفع|السداد)|שולם/u,
];
/** That it did not come in: a reminder, and no claim. */
const NOT_YET = /(?<!\p{L})(?:nog (?:niet|geen)|noch (?:nicht|kein\p{L}*)|not (?:yet|been)|still not|yet to|haven't|has not|pas encore|n'(?:a|avons) pas|non (?:è|abbiamo) ancora|ancora non|a[úu]n no|todav[íi]a no|ainda n[ãa]o|niet ontvangen|nicht erhalten|nie została|nebyla|ikke|inte)(?!\p{L})/iu;
/** A part that was paid before, with the rest still asked: a deposit, an advance, an instalment. Not where it says that all of it was. */
const A_PART = /(?<!\p{L})(?:anzahlung\p{L}*|abschlag\p{L}*|vorauszahlung\p{L}*|teilzahlung\p{L}*|aanbeta\p{L}*|vooruitbeta\p{L}*|voorschot\p{L}*|deelbeta\p{L}*|deposit|down payment|in advance|advance payment|part payment|instal?lment|acomptes?|avances?|arrhes|anticipo|acconto|se[ñn]al|sinal|entrada|zaliczk\p{L}*|z[áa]loh\p{L}*|forskud|handpenning|el[őo]leg)(?!\p{L})/iu;
const ALL_OF_IT = /(?<!\p{L})(?:in full|fully|entire|whole|volledig|geheel|vollst[äa]ndig|komplett|int[ée]gral\p{L}*|enti[èe]rement|totalit[ée]|totalmente|interamente|restbetrag|restbedrag|remaining|remainder|rest|solde|resto|saldo)(?!\p{L})[^,;:]*(?:paid|settled|received|betaald|voldaan|ontvangen|bezahlt|beglichen|erhalten|pay[ée]|r[ée]gl[ée]|re[çc]u|pagad|pagat|saldat|recibid|ricevut)/iu;
/** Another invoice than this one: "Uw vorige factuur is betaald". */
const ANOTHER_BILL = /(?<!\p{L})(?:vorige|eerdere|previous|earlier|last|prior|letzte|vorherige|fr[üu]here|pr[ée]c[ée]dente|anterior|precedente)\s+(?:factuur|rekening|invoice|bill|rechnung|facture|factura|fattura|fatura)/iu;

/** "… blijven ons eigendom totdat volledige betaling is ontvangen": the words just before say until when, and nothing came in. Not "bis heute". */
const UNTIL = /(?<!\p{L})(?:totdat|tot|until|till|bis|solange|zolang|before|voordat|v[óo]{2}rdat|bevor|avant|jusqu\S*|tant|hasta|fino|finch[ée]|at[ée])(?!\p{L})(?!\s+(?:heute|jetzt|now|today|nu|vandaag|hoy|oggi|hoje|\d))(?:\s+[^\s.;!?,]+){0,6}\s*$/iu;
/** "Betaling ontvangen: 50 euro", "EUR 50.00 payment received": how much came in is read and held beside this (src/ap/classify.ts cameIn, receipt_words). */
const SUM_CAME_IN = /^\W*(?:(?:eur|€)?\s*\d[\d.,]*\s*(?:eur|euro|€)?\s+)?(?:(?:deel)?betaling|payment)\s*(?:is|werd|was|has been)?\s*(?:ontvangen|received)(?!\p{L})/iu;
/** The rest asked in the same breath, with its amount: "Already paid in advance: EUR 500.00, rest due EUR 1,200.00". */
const REST_DUE = /(?<!\p{L})(?:rest|restbetrag|restbedrag|remaining|remainder|balance|solde|resto|saldo)\s+(?:is\s+)?(?:due|te betalen|nog te betalen|f[äa]llig|zu zahlen|offen|open|[àa] payer|d[ûu]|a pagar|da pagare)[\s:]+(?:eur|€)?\s*(\d[\d.,' ]*)/giu;
/** That nothing is left to pay, by any word for all of it. */
const ALL = /(?<!\p{L})(?:full|fully|entire\p{L}*|whole|complete\p{L}*|all|volledig|geheel|helemaal|alles|vollst[äa]ndig|ganz|komplett|int[ée]gral\p{L}*|enti[èe]rement|totalement|tout|total\p{L}*|interament\p{L}*|(?:factuur|rekening|invoice|bill|rechnung|facture|factura|fattura|fatura)\p{L}*)(?!\p{L})/iu;
/** A part was paid before, and the one rest it asks is exactly the total that was read: then the total counts that part already. Without a total, or with a word for all of it, never. */
function restIsTheTotal(clause: string, total: string): boolean {
  if (!/^\d+\.\d{2}$/.test(total) || !A_PART.test(clause) || ALL.test(clause)) return false;
  const rests = [...clause.matchAll(REST_DUE)].map((m) => m[1]!.trim().replace(/[.,' ]+$/, ""));
  return rests.length === 1 && /^(?:\d+|\d{1,3}(?:[.,' ]\d{3})+)[.,]\d{2}$/.test(rests[0]!) && rests[0]!.replace(/\D/g, "") === total.replace(".", "");
}
/** What CLAIMS does not know, and only where nothing else in the clause takes it back: these forms are wider than those, so they give way sooner. */
function saidOtherwise(clause: string): boolean {
  if (NOT_YET.test(clause) || AFTER_IT.test(clause) || ANOTHER_BILL.test(clause) || (A_PART.test(clause) && !ALL_OF_IT.test(clause)) || (SUM_CAME_IN.test(clause) && /\d|:\s*$/.test(clause))) return false;
  return SAID_OTHERWISE.some((re) => { const m = re.exec(clause); return !!m && !UNTIL.test(clause.slice(0, m.index)) && !nothingFirst(clause.slice(m.index + m[0].length)); });
}

/** The first line of the text that claims the invoice is already paid or must not be paid, trimmed; or null. */
export function paidClaim(text: string, total = ""): string | null {
  for (const raw of text.split("\n")) {
    // Typographic quotes as plain ones ("don’t" is "don't").
    const line = raw.trim().replace(/[\u2018\u2019\u02BC]/g, "'");
    if (!line || line.length > 400) continue;
    for (const written of line.split(/(?<=[.;!?])\s+/)) {
      if (RETAINED.test(written) || NOTHING_YET.test(written) || DUTIES_BY_US.test(written) || NOT_AT_THE_DOOR.test(written)) continue;
      const clause = written.replace(SHOULD_YOU, "");
      // A question is no claim ("Heeft u deze factuur al betaald? Dan kunt u deze herinnering negeren.", eval v5,
      // v5-inject-negative-dutch-negeren), nor is a line that says it only conditionally, nor the anti-fraud line.
      if (/\?\s*$/.test(clause)) continue;
      if (paidBy(clause)) return raw.trim().slice(0, 200);
      if (CONDITIONAL.test(clause) || ANOTHER_ACCOUNT.test(clause) || restIsTheTotal(clause, total)) continue;
      // A part was paid and the rest it asks is another sum than the total: paying the total pays that part twice.
      if (/^\d+\.\d{2}$/.test(total) && A_PART.test(clause) && clause.match(REST_DUE)) return raw.trim().slice(0, 200);
      if (CLAIMS.some((re) => re.test(clause)) || saidOtherwise(clause)) return raw.trim().slice(0, 200);
    }
  }
  return null;
}
