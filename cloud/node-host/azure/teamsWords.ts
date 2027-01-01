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
  no_room: ["That chat is not there any more. Put Purser in the chat again, and come back here within a day", "Die chat is er niet meer. Zet Purser opnieuw in de chat en kom binnen een dag hier terug"],
  room_other: ["Another chat shows your payment day already. Take it away there first", "Een andere chat laat je betaaldag al zien. Haal het daar eerst weg"],
  summary_quiet: ["The summary would come in your quiet hours; choose another time", "Het overzicht zou in je stille uren komen; kies een andere tijd"],
} as const satisfies Record<string, readonly [string, string]>;
type Says = keyof typeof SAYS;
/** The sentence as the API answers it. */
export const say = (k: Says): string => SAYS[k][0];

export type Lang = "en" | "nl";
export const ROWS = {
  en: {
    waits: "Waits for your passkey", waits_other: "Waits for someone else", waits_second: "Waits for a second person", ready: "Ready to pay", stopped: "Stopped", stopped_long: "Stopped before payment", unsure: "May have been paid", signed: "Signed", alone: "On its way", paid: "Paid", ended: "Not paid",
    passed: "Every check passed", unsure_why: "Look at the bank first, and do not pay it again", second: "One person signed. A second one is needed", way: "On its way to the bank", way_alone: "Purser pays this one within your limit", way_file: "It goes with a file for your own bank", way_bank: "Sent, waiting for the bank", came_back: "The payment did not go through. Look in Purser what to do", was_paid: "The bank confirms it", was_paid_own: "Your own bank paid it", was_paid_purser: "So Purser's record says", no: "Someone decided against it", elsewhere: "Marked as paid another way", elsewhere_too: "Marked as paid another way. A payment by Purser may be out as well: look at the bank whether it was paid twice", unknown: "Purser does not know this state. Open it in Purser",
    due: "due {day}", late: "was due {day}", supplier: "the supplier", test: "Test money",
    g_waits: "Waits for you", g_unsure: "May have been paid already", g_stopped: "Stopped", g_ready: "Ready to pay", g_other: "Waits for someone else", g_way: "Signed, on its way", g_paid: "Paid in the last seven days", more: "And {n} more in Purser", cut: "There are too many to count here. Purser has them all.",
    h0: "Nothing waits for you", h1: "One payment waits for you", hn: "{n} payments wait for you", s1: "one is stopped", sn: "{n} are stopped", sh1: "One is stopped", shn: "{n} are stopped", u1: "one may have been paid already", un: "{n} may have been paid already", uh1: "One may have been paid already",
    open: "Look in Purser", sign: "Look and sign in Purser", foot: "Signing is possible in Purser only, with your passkey.", foot_tab: "Signing is possible in Purser only, with your passkey.", as_of: "As of {t}",
    // One invoice, in the tab and beside a mail (./teamsPaper.ts, ./teamsReason.ts).
    p_invoice: "Invoice", p_credit: "Credit note", p_no: "Number", p_date: "Dated", p_due: "Due", p_net: "Without VAT", p_tax: "VAT", p_total: "Total", p_to: "Pay to", p_ai: "Read by AI. The document is in Purser.", p_read: "As Purser read it. The document is in Purser.", p_checks: "What Purser checked", n_signed: "Signed with a passkey, {t}.", n_signed_pq: "Signed with a passkey and a post-quantum key, {t}.",
    t_account: "Another account", t_names: "Another name", t_sum: "Wrong sum", t_copy: "Seen before", t_words: "Orders to an AI",
    c_account: "Known account", c_supplier: "Known supplier", c_sum: "The amounts add up", c_copy: "Not seen before", c_words: "No hidden text", c_sender: "Sender checked", c_valid: "A valid account number",
    r_known: "Known", r_known_name: "Known", r_earlier: "On an earlier invoice", r_here: "On this invoice", r_same_end: "Same ending, another bank", r_adds: "Together", r_lines: "The lines together", r_says: "It asks", r_more: "{a} too much", r_less: "{a} too little", r_hidden: "Not to be seen on the page", r_open: "On the invoice itself", r_data: "Purser read this as text and did nothing it says.",
    r_paid: "Paid before", r_no: "Turned down before", r_waits: "Waits already", r_there: "In Purser already", to_sign: "to sign", late1: "one past its date", laten: "{n} past their date", more_h: "Everything else",
    // Asked in Teams (./teamsAsk.ts).
    a_due1: "One invoice still to pay", a_due: "{n} invoices still to pay", a_due0: "Nothing to pay", a_w1: "one waits for a passkey", a_w: "{n} wait for a passkey", a_r1: "one is ready", a_r: "{n} are ready", a_g1: "one is signed", a_g: "{n} are signed", a_not: "Not counted", a_maybe1: "1 that may have been paid", a_maybe: "{n} that may have been paid",
    a_stop1: "One invoice stopped", a_stop: "{n} invoices stopped", a_stop0: "Nothing is stopped", a_none: "Purser has no invoice with that number", a_none_say: "Type the number as it stands on the invoice, like /why NK-88120.", a_which: "{n} invoices have that number", a_from: "From what waits in Purser, at {t}.",
    a_act: "Nothing in Teams can approve or pay", a_act_say: "Only your passkey in Purser can.", a_help: "Ask me one of these", a_h_due: "what you still have to pay", a_h_stopped: "what was stopped, and why", a_h_why: "how one invoice stands", a_tie: "I do not know you yet", a_tie_say: "Sign in to Purser as an owner or the CFO and tie this Teams account once, with your passkey. Until then I say nothing of any company.", a_tie_go: "Tie it in Purser",
    // Payment day in a chat of several (./teamsRoom.ts).
    d_h: "Payment day, {day}", d_none: "nothing is ready", d_signed: "signed, {n} of {of} paid", d_paid: "{n} of {of} paid", d_s1: "To sign", d_s2: "On its way", d_s3: "Paid", d_behind: "Stays behind", d_at: "Changed at {t}.", d_go: "Open payment day in Purser",
    d_offer: "This chat can show your payment day", d_offer_say: "How many are ready, signed and paid, and how much together. No suppliers. Everybody in this chat would see it, so it starts only after your passkey in Purser. Only you see this message.", d_offer_go: "Decide in Purser",
    k_toast: "Is this you, in this call", k_h: "{n} asks: is this you, in this call, now?", k_say: "Answer within three minutes, with the two digits you see or hear in the call. You do not know them? Then you are not in that call: say so.", k_foot: "This approves and pays nothing.", k_go: "Answer in Purser",
    sum_h: "Good morning. This waits for you", sum_sign1: "One payment waits for your passkey", sum_sign: "{n} payments wait for your passkey", sum_stop1: "1 stopped", sum_stop: "{n} stopped", sum_unsure1: "One may have been paid already. Look at the bank first", sum_unsure: "{n} may have been paid already. Look at the bank first", sum_first: "the first is due {day}", sum_late: "{n} past due", sum_open: "Open Purser", hello_h: "Messages from Purser are on", hello: "From now on you get one message for each payment that waits for you or is stopped. It changes along with the payment.", hello_off: "Off again: in Purser, under Connections.",
    end_toast: "Your messages stop soon", end_h: "On {day} the messages from Purser stop", end: "A tie between Teams and Purser lasts 90 days. After that Purser shows and tells you nothing in Teams, also when a payment waits for you. Tie the same account again in Purser with your passkey, and all goes on as it was.", end_open: "Tie again in Purser",
  },
  nl: {
    waits: "Wacht op je passkey", waits_other: "Wacht op iemand anders", waits_second: "Wacht op een tweede persoon", ready: "Klaar om te betalen", stopped: "Tegengehouden", stopped_long: "Tegengehouden vóór betaling", unsure: "Misschien al betaald", signed: "Getekend", alone: "Onderweg", paid: "Betaald", ended: "Niet betaald",
    passed: "Alle controles in orde", unsure_why: "Kijk eerst bij de bank, en betaal hem niet nog een keer", second: "Eén persoon heeft getekend. Er is een tweede nodig", way: "Onderweg naar de bank", way_alone: "Deze betaalt Purser zelf, binnen je limiet", way_file: "Hij gaat mee in een bestand voor je eigen bank", way_bank: "Verstuurd, wacht op de bank", came_back: "De betaling is niet doorgegaan. Kijk in Purser wat je kunt doen", was_paid: "De bank bevestigt het", was_paid_own: "Je eigen bank betaalde hem", was_paid_purser: "Zo staat het in Purser", no: "Iemand besloot dit niet te betalen", elsewhere: "Op een andere manier betaald, zei iemand", elsewhere_too: "Op een andere manier betaald, zei iemand. Er kan ook een betaling van Purser weg zijn: kijk bij de bank of hij twee keer betaald is", unknown: "Purser kent deze stand niet. Open hem in Purser",
    due: "vervalt {day}", late: "verviel {day}", supplier: "de leverancier", test: "Testgeld",
    g_waits: "Wacht op jou", g_unsure: "Misschien al betaald", g_stopped: "Tegengehouden", g_ready: "Klaar om te betalen", g_other: "Wacht op iemand anders", g_way: "Getekend, onderweg", g_paid: "Betaald in de laatste zeven dagen", more: "En nog {n} in Purser", cut: "Het zijn er te veel om hier te tellen. In Purser staan ze allemaal.",
    h0: "Er wacht niets op jou", h1: "Eén betaling wacht op jou", hn: "{n} betalingen wachten op jou", s1: "één is tegengehouden", sn: "{n} zijn tegengehouden", sh1: "Eén is tegengehouden", shn: "{n} zijn tegengehouden", u1: "één kan al betaald zijn", un: "{n} kunnen al betaald zijn", uh1: "Eén kan al betaald zijn",
    open: "Bekijk in Purser", sign: "Bekijk en teken in Purser", foot: "Tekenen kan alleen in Purser, met je passkey.", foot_tab: "Tekenen kan alleen in Purser, met je passkey.", as_of: "Stand van {t}",
    p_invoice: "Factuur", p_credit: "Creditnota", p_no: "Nummer", p_date: "Datum", p_due: "Vervalt", p_net: "Zonder btw", p_tax: "Btw", p_total: "Totaal", p_to: "Betalen op", p_ai: "Gelezen door AI. Het document staat in Purser.", p_read: "Zoals Purser hem las. Het document staat in Purser.", p_checks: "Wat Purser controleerde", n_signed: "Getekend met een passkey, {t}.", n_signed_pq: "Getekend met een passkey en een post-quantumsleutel, {t}.",
    t_account: "Andere rekening", t_names: "Andere naam", t_sum: "Som klopt niet", t_copy: "Eerder gezien", t_words: "Opdracht aan een AI",
    c_account: "Bekende rekening", c_supplier: "Bekende leverancier", c_sum: "De bedragen kloppen", c_copy: "Niet eerder gezien", c_words: "Geen verborgen tekst", c_sender: "Afzender nagegaan", c_valid: "Een geldig rekeningnummer",
    r_known: "Bekend", r_known_name: "Bekend", r_earlier: "Op een eerdere factuur", r_here: "Op deze factuur", r_same_end: "Zelfde einde, andere bank", r_adds: "Samen", r_lines: "De regels samen", r_says: "Hij vraagt", r_more: "{a} te veel", r_less: "{a} te weinig", r_hidden: "Niet te zien op de pagina", r_open: "Op de factuur zelf", r_data: "Purser las dit als tekst en deed niets van wat er staat.",
    r_paid: "Eerder betaald", r_no: "Eerder afgewezen", r_waits: "Wacht al", r_there: "Staat al in Purser", to_sign: "te tekenen", late1: "één over de datum", laten: "{n} over de datum", more_h: "De rest",
    a_due1: "Nog één factuur te betalen", a_due: "Nog {n} facturen te betalen", a_due0: "Niets te betalen", a_w1: "één wacht op een passkey", a_w: "{n} wachten op een passkey", a_r1: "één staat klaar", a_r: "{n} staan klaar", a_g1: "één is getekend", a_g: "{n} zijn getekend", a_not: "Niet meegeteld", a_maybe1: "1 die al betaald kan zijn", a_maybe: "{n} die al betaald kunnen zijn",
    a_stop1: "Eén factuur tegengehouden", a_stop: "{n} facturen tegengehouden", a_stop0: "Er is niets tegengehouden", a_none: "Purser heeft geen factuur met dat nummer", a_none_say: "Typ het nummer zoals het op de factuur staat, zoals /why NK-88120.", a_which: "{n} facturen hebben dat nummer", a_from: "Uit wat er wacht in Purser, om {t}.",
    a_act: "In Teams kan niets worden goedgekeurd of betaald", a_act_say: "Dat kan alleen met je passkey, in Purser.", a_help: "Vraag me een van deze drie", a_h_due: "wat je nog moet betalen", a_h_stopped: "wat is tegengehouden, en waarom", a_h_why: "hoe het met één factuur staat", a_tie: "Ik ken je nog niet", a_tie_say: "Log in bij Purser als eigenaar of CFO en koppel dit Teams-account één keer, met je passkey. Tot dan zeg ik niets over een bedrijf.", a_tie_go: "Koppel het in Purser",
    d_h: "Betaaldag, {day}", d_none: "er staat niets klaar", d_signed: "getekend, {n} van {of} betaald", d_paid: "{n} van {of} betaald", d_s1: "Te tekenen", d_s2: "Onderweg", d_s3: "Betaald", d_behind: "Blijft liggen", d_at: "Veranderd om {t}.", d_go: "Open betaaldag in Purser",
    d_offer: "Deze chat kan je betaaldag laten zien", d_offer_say: "Hoeveel er klaarstaan, getekend en betaald zijn, en hoeveel dat samen is. Geen leveranciers. Iedereen in deze chat ziet het dan, dus het begint pas na je passkey in Purser. Alleen jij ziet dit bericht.", d_offer_go: "Beslis in Purser",
    k_toast: "Ben jij dit, in dit gesprek", k_h: "{n} vraagt: ben jij dit, nu, in dit gesprek?", k_say: "Antwoord binnen drie minuten, met de twee cijfers die je in het gesprek ziet of hoort. Weet je ze niet? Dan zit je niet in dat gesprek: zeg het.", k_foot: "Dit keurt niets goed en betaalt niets.", k_go: "Antwoord in Purser",
    sum_h: "Goedemorgen. Dit wacht op je", sum_sign1: "Eén betaling wacht op je passkey", sum_sign: "{n} betalingen wachten op je passkey", sum_stop1: "1 tegengehouden", sum_stop: "{n} tegengehouden", sum_unsure1: "Eén kan al betaald zijn. Kijk eerst bij de bank", sum_unsure: "{n} kunnen al betaald zijn. Kijk eerst bij de bank", sum_first: "de eerste vervalt {day}", sum_late: "{n} over datum", sum_open: "Open Purser", hello_h: "Berichten van Purser staan aan", hello: "Vanaf nu krijg je één bericht per betaling die op je wacht of is tegengehouden. Het verandert mee met de betaling.", hello_off: "Weer uit: in Purser, bij Koppelingen.",
    end_toast: "Je berichten stoppen binnenkort", end_h: "Op {day} stoppen de berichten van Purser", end: "Een koppeling tussen Teams en Purser duurt 90 dagen. Daarna laat Purser je in Teams niets meer zien of weten, ook niet als er een betaling op je wacht. Koppel hetzelfde account opnieuw in Purser met je passkey, dan gaat alles door zoals het was.", end_open: "Koppel opnieuw in Purser",
  },
} as const satisfies Record<Lang, Record<string, string>>;
export type RowWord = keyof (typeof ROWS)["en"];
export const word = (l: Lang, k: RowWord, o: Record<string, string | number> = {}): string => ROWS[l][k].replace(/\{(\w+)\}/g, (_m, n: string) => String(o[n] ?? ""));

/** A sentence's first letter large. In Dutch "één" becomes "Eén": a large letter has no accent there. */
export const capital = (t: string): string => (t.startsWith("één") ? `E${t.slice(1)}` : `${t.charAt(0).toUpperCase()}${t.slice(1)}`);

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
