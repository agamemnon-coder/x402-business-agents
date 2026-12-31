// What Purser says about its Teams app, in English and Dutch, in one place. SAYS: what a route answers a person in the console (the
// English; ./teamsCard.ts shows the Dutch of the very same sentence). ROWS: the tab and the messages (./teamsView.ts, ./teamsNotices.ts).
export const SAYS = {
  not_accepted: ["Microsoft did not accept this; nothing is tied, and you can try again", "Microsoft nam dit niet aan; er is niets gekoppeld en je kunt het opnieuw proberen"],
  who: ["Microsoft's answer does not show who signed in; nothing is tied", "Uit het antwoord van Microsoft blijkt niet wie er inlogde; er is niets gekoppeld"],
  no_state: ["This is not something you started here, or it took longer than ten minutes; start again", "Dit heb je hier niet gestart, of het duurde langer dan tien minuten; begin opnieuw"],
  no_key: ["This server has no key to keep this with; nothing is tied", "Deze server heeft geen sleutel om dit mee te bewaren; er is niets gekoppeld"],
  tied_elsewhere: ["This Teams account is tied to someone else in Purser. Untie it there first, or choose another account", "Dit Teams-account is in Purser aan iemand anders gekoppeld. Ontkoppel het daar eerst, of kies een ander account"],
  not_tied: ["Tie your Teams account first", "Koppel eerst je Teams-account"],
  no_notices: ["This server sends no messages in Teams", "Deze server stuurt geen berichten in Teams"],
  no_tie: ["There is no such account here", "Zo'n account is hier niet"],
  summary_quiet: ["The summary would come in your quiet hours; choose another time", "Het overzicht zou in je stille uren komen; kies een andere tijd"],
} as const satisfies Record<string, readonly [string, string]>;
type Says = keyof typeof SAYS;
/** The sentence as the API answers it. */
export const say = (k: Says): string => SAYS[k][0];

export type Lang = "en" | "nl";
/** What the server answers the pane beside a mail (./teamsOutlook.ts), English and Dutch. */
const PANE = {
  new: ["Purser has it", "Purser heeft hem"],
  there: ["This one was in Purser already, nothing was added", "Deze stond al in Purser, er is niets toegevoegd"],
  look: ["What the checks say stands in Purser.", "Wat de controles zeiden, staat in Purser."],
  role: ["In Purser an owner or whoever handles the invoices hands them in, and a CFO signs. Forward this mail to one of them.", "In Purser levert een eigenaar of wie de facturen doet ze aan, en een CFO tekent. Stuur deze mail door naar een van hen."],
  not_invoice: ["Purser cannot read this as an invoice, so nothing was taken in. It takes a PDF, or an e-invoice as XML.", "Purser kan dit niet als factuur lezen, dus er is niets ingelezen. Het neemt een pdf aan, of een e-factuur als XML."],
  large: ["This file is larger than 15 MB. Nothing was taken in.", "Dit bestand is groter dan 15 MB. Er is niets ingelezen."],
  quota: ["Your company's invoices for this month are used, so nothing was taken in. Purser says when the count starts again.", "De facturen van je bedrijf voor deze maand zijn op, dus er is niets ingelezen. In Purser staat wanneer de telling opnieuw begint."],
  full: ["There is no room for more files, so nothing was taken in. Look in Purser what to do.", "Er is geen ruimte voor meer bestanden, dus er is niets ingelezen. Kijk in Purser wat je kunt doen."],
  no_more: ["Purser takes in no invoice for your company now. Purser itself says why.", "Purser neemt nu geen factuur aan voor je bedrijf. In Purser zelf staat waarom."],
  busy: ["That were many files in one minute. Wait a minute and send this one again.", "Dat waren veel bestanden in één minuut. Wacht een minuut en stuur deze opnieuw."],
} as const satisfies Record<string, readonly [string, string]>;
export type PaneWord = keyof typeof PANE;
export const paneSay = (l: Lang, k: PaneWord): string => PANE[k][l === "nl" ? 1 : 0];

export const ROWS = {
  en: {
    waits: "Waits for your passkey", waits_other: "Waits for someone else", waits_second: "Waits for a second person", ready: "Ready to pay", stopped: "Stopped", signed: "Signed", alone: "On its way", paid: "Paid", ended: "Not paid",
    passed: "Every check passed", second: "One person signed. A second one is needed", way: "On its way to the bank", way_alone: "Purser pays this one within your limit", way_file: "It goes with a file for your own bank", way_bank: "Sent, waiting for the bank", came_back: "The payment did not go through. Look in Purser what to do", was_paid: "The bank confirms it", was_paid_purser: "So Purser's record says", no: "Someone decided against it", elsewhere: "Marked as paid another way", unknown: "Purser does not know this state. Open it in Purser",
    due: "due {day}", late: "was due {day}", supplier: "the supplier", test: "Test money",
    g_waits: "Waits for you", g_stopped: "Stopped", g_ready: "Ready to pay", g_other: "Waits for someone else", g_way: "Signed, on its way", g_paid: "Paid in the last seven days", more: "And {n} more in Purser", cut: "There are too many to count here. Purser has them all.",
    h0: "Nothing waits for you", h1: "One payment waits for you", hn: "{n} payments wait for you", s1: "one is stopped", sn: "{n} are stopped", sh1: "One is stopped", shn: "{n} are stopped",
    open: "Look in Purser", sign: "Look and sign in Purser", foot: "Signing is possible in Purser only, with your passkey.", foot_tab: "Signing is possible in Purser only, with your passkey.", as_of: "As of {t}",
    // One invoice, in the tab and beside a mail (./teamsPaper.ts, ./teamsReason.ts).
    p_invoice: "Invoice", p_credit: "Credit note", p_no: "Number", p_date: "Dated", p_due: "Due", p_net: "Without VAT", p_tax: "VAT", p_total: "Total", p_to: "Pay to", p_ai: "Read by AI. The document is in Purser.", p_read: "As Purser read it. The document is in Purser.", p_checks: "What Purser checked", n_signed: "Signed with a passkey, {t}.", n_signed_pq: "Signed with a passkey and a post-quantum key, {t}.",
    t_account: "Another account", t_names: "Another name", t_sum: "Wrong sum", t_copy: "Seen before", t_words: "Orders to an AI",
    c_account: "Known account", c_supplier: "Known supplier", c_sum: "The amounts add up", c_copy: "Not seen before", c_words: "No hidden text", c_sender: "Sender checked", c_valid: "A valid account number",
    r_known: "The account we know", r_known_name: "The supplier we know", r_earlier: "On an earlier invoice", r_here: "On this invoice", r_same_end: "Same ending, another bank", r_adds: "What it adds up to", r_lines: "The lines together", r_says: "What the invoice asks", r_more: "{a} too much", r_less: "{a} too little", r_hidden: "Not to be seen on the page", r_open: "On the invoice itself", r_data: "Purser read this as text and did nothing it says.",
    r_paid: "Paid before", r_no: "Turned down before", r_waits: "Waits already", r_there: "In Purser already", to_sign: "to sign", late1: "one past its date", laten: "{n} past their date", more_h: "Everything else",
    sum_h: "Good morning. This waits for you", sum_sign1: "One payment waits for your passkey", sum_sign: "{n} payments wait for your passkey", sum_stop1: "One is stopped", sum_stop: "{n} are stopped", sum_first: "The first is due {day}", sum_late: "{n} past the due date", sum_open: "Open Purser", hello_h: "Messages from Purser are on", hello: "From now on you get one message for each payment that waits for you or is stopped. It changes along with the payment.", hello_off: "Off again: in Purser, under Connections.",
    end_toast: "Your messages stop soon", end_h: "On {day} the messages from Purser stop", end: "A tie between Teams and Purser lasts 90 days. After that Purser shows and tells you nothing in Teams, also when a payment waits for you. Tie the same account again in Purser with your passkey, and all goes on as it was.", end_open: "Tie again in Purser",
  },
  nl: {
    waits: "Wacht op je passkey", waits_other: "Wacht op iemand anders", waits_second: "Wacht op een tweede persoon", ready: "Klaar om te betalen", stopped: "Tegengehouden", signed: "Getekend", alone: "Onderweg", paid: "Betaald", ended: "Niet betaald",
    passed: "Alle controles in orde", second: "Eén persoon heeft getekend. Er is een tweede nodig", way: "Onderweg naar de bank", way_alone: "Deze betaalt Purser zelf, binnen je limiet", way_file: "Hij gaat mee in een bestand voor je eigen bank", way_bank: "Verstuurd, wacht op de bank", came_back: "De betaling is niet doorgegaan. Kijk in Purser wat je kunt doen", was_paid: "De bank bevestigt het", was_paid_purser: "Zo staat het in Purser", no: "Iemand besloot dit niet te betalen", elsewhere: "Op een andere manier betaald, zei iemand", unknown: "Purser kent deze stand niet. Open hem in Purser",
    due: "vervalt {day}", late: "verviel {day}", supplier: "de leverancier", test: "Testgeld",
    g_waits: "Wacht op jou", g_stopped: "Tegengehouden", g_ready: "Klaar om te betalen", g_other: "Wacht op iemand anders", g_way: "Getekend, onderweg", g_paid: "Betaald in de laatste zeven dagen", more: "En nog {n} in Purser", cut: "Het zijn er te veel om hier te tellen. In Purser staan ze allemaal.",
    h0: "Er wacht niets op jou", h1: "Eén betaling wacht op jou", hn: "{n} betalingen wachten op jou", s1: "één is tegengehouden", sn: "{n} zijn tegengehouden", sh1: "Eén is tegengehouden", shn: "{n} zijn tegengehouden",
    open: "Bekijk in Purser", sign: "Bekijk en teken in Purser", foot: "Tekenen kan alleen in Purser, met je passkey.", foot_tab: "Tekenen kan alleen in Purser, met je passkey.", as_of: "Stand van {t}",
    p_invoice: "Factuur", p_credit: "Creditnota", p_no: "Nummer", p_date: "Datum", p_due: "Vervalt", p_net: "Zonder btw", p_tax: "Btw", p_total: "Totaal", p_to: "Betalen op", p_ai: "Gelezen door AI. Het document staat in Purser.", p_read: "Zoals Purser hem las. Het document staat in Purser.", p_checks: "Wat Purser controleerde", n_signed: "Getekend met een passkey, {t}.", n_signed_pq: "Getekend met een passkey en een post-quantumsleutel, {t}.",
    t_account: "Andere rekening", t_names: "Andere naam", t_sum: "Som klopt niet", t_copy: "Eerder gezien", t_words: "Opdracht aan een AI",
    c_account: "Bekende rekening", c_supplier: "Bekende leverancier", c_sum: "De bedragen kloppen", c_copy: "Niet eerder gezien", c_words: "Geen verborgen tekst", c_sender: "Afzender nagegaan", c_valid: "Een geldig rekeningnummer",
    r_known: "De rekening die we kennen", r_known_name: "De leverancier die we kennen", r_earlier: "Op een eerdere factuur", r_here: "Op deze factuur", r_same_end: "Zelfde einde, andere bank", r_adds: "Zoveel is het samen", r_lines: "De regels samen", r_says: "Dit vraagt de factuur", r_more: "{a} te veel", r_less: "{a} te weinig", r_hidden: "Niet te zien op de pagina", r_open: "Op de factuur zelf", r_data: "Purser las dit als tekst en deed niets van wat er staat.",
    r_paid: "Eerder betaald", r_no: "Eerder afgewezen", r_waits: "Wacht al", r_there: "Staat al in Purser", to_sign: "te tekenen", late1: "één over de datum", laten: "{n} over de datum", more_h: "De rest",
    sum_h: "Goedemorgen. Dit wacht op je", sum_sign1: "Eén betaling wacht op je passkey", sum_sign: "{n} betalingen wachten op je passkey", sum_stop1: "Eén is tegengehouden", sum_stop: "{n} zijn tegengehouden", sum_first: "De eerste vervalt {day}", sum_late: "{n} over de vervaldatum", sum_open: "Open Purser", hello_h: "Berichten van Purser staan aan", hello: "Vanaf nu krijg je één bericht per betaling die op je wacht of is tegengehouden. Het verandert mee met de betaling.", hello_off: "Weer uit: in Purser, bij Koppelingen.",
    end_toast: "Je berichten stoppen binnenkort", end_h: "Op {day} stoppen de berichten van Purser", end: "Een koppeling tussen Teams en Purser duurt 90 dagen. Daarna laat Purser je in Teams niets meer zien of weten, ook niet als er een betaling op je wacht. Koppel hetzelfde account opnieuw in Purser met je passkey, dan gaat alles door zoals het was.", end_open: "Koppel opnieuw in Purser",
  },
} as const satisfies Record<Lang, Record<string, string>>;
export type RowWord = keyof (typeof ROWS)["en"];
export const word = (l: Lang, k: RowWord, o: Record<string, string | number> = {}): string => ROWS[l][k].replace(/\{(\w+)\}/g, (_m, n: string) => String(o[n] ?? ""));

/** 1309.00 as people here read it, from the string: € 1.309,00 or EUR 1,309.00. Anything that is no amount: a dash. */
export function money(amount: string, currency: string, l: Lang): string {
  const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m || !/^[A-Z]{3}$/.test(currency)) return "-";
  const whole = m[2]!.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, l === "nl" ? "." : ","), cents = (m[3] ?? "").padEnd(2, "0");
  return `${l === "nl" && currency === "EUR" ? "€" : currency}\u00a0${m[1]}${whole}${l === "nl" ? "," : "."}${cents}`;
}
/** 2026-11-16 as "16 november" ("16 November"), with the year when it is another one than `now`'s. */
export function dayWords(day: string, now: string, l: Lang): string {
  return new Intl.DateTimeFormat(l === "nl" ? "nl-NL" : "en-GB", { timeZone: "UTC", day: "numeric", month: "long", ...(day.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }) }).format(new Date(`${day}T12:00:00Z`));
}
/** The clock in Amsterdam, as 07:30 (../../src/localDay.ts has the day). */
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const localClock = (at: Date): string => CLOCK.format(at);
