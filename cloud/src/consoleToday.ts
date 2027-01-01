// The first screen after logging in (21 Dec 2026, owner-directed): what is true now, then what needs this person, then the
// figures, then what was just paid. In that order:
//   the heading     one sentence: how many payments wait for this person's signature (the menu's count is the same
//                   number, homeCount), else what is held, else that nothing waits; "Payments are stopped." goes before all
//   the ask field   a question for Ask Purser; where that is off, the same field searches this company
//   Needs you       at most five: payments to sign ("Sign" opens the page with the exact terms; nothing is signed from this
//                   list) and invoices a check held, each with the reason in one plain line
//   two figures     paid per week for eight weeks, by Purser alone and signed; and held by the checks, by reason
//                   (GET /v1/home, cloud/src/portalHome.ts), each with its numbers in words or a table too
//   Just paid       at most five; "Paid" only when the bank says so, else "Sent, waiting for the bank"
//   the pilot       days left, own invoices used, the most one payment may be, the report (GET /v1/pilot/summary)
//   what is off     for an owner: a way of telling people this cloud has not set up, said here instead of nothing
// Every figure is the API's answer over the company's own rows. A company with none sees its first step, never a zero in a
// chart. The figures and charts there were before follow, folded, as each person arranged them.
//
// The seal beside a payment (src/ui/seal.ts) is drawn from the hash of its terms, so a row without one (a held invoice, a
// payment by a card) has an icon instead. Words always say the state too.
//
// Why the script below is as it is (written here, not in the script, so it is not sent to every browser):
// stands: where a payment somebody decided on stands (GET /v1/home). On its way: nobody's to act on. The others wait for a
// person: one no channel was told of for who approves, one a check stopped for who approves or an owner (who may try it
// again), one the guard holds for an owner alone, one that did not finish for who approves or does the invoices.
// Signed for a file of the company's own bank: under its own heading, never under "On its way" (Purser sends it nowhere). Pure.
// A sandbox company (23 Dec 2026, the owner: "make sure the homepage looks clean with nice functional graphs"): its first steps
// while they go on, at most three rows of each kind, and four figures under what needs this person.
// 24 Dec 2026 (the owner: "blocky, not the same vibe as our website"): one thing first, as one sheet of paper; the rest of its
// kind as plain lines under it; every other kind behind a closed line that says how many. Which kind comes first is the
// heading's own (homeCount's k), so the sheet, the heading and the menu's number never disagree.
// Held after the decision: no alert channel could tell what was signed (the approver lets it go on the invoice's page), or the guard stopped it (an owner decides in the security centre).
// A pilot that saw no payment go out yet: the practice invoice its first signature pays at once, before the rest (GET /v1/engine practice_first).
// What the heading counts, each group under its own name and with every one of it on the page or its number on the link:
// to sign first, then held, then ready to send.

import { scriptJson } from "../../src/lib/scriptJson.js";
export const TODAY_WORDS = {
  en: {
    try_h: "Start with this one", try_p: "A practice invoice, {amt}. Sign it with Face ID and see it paid.", try_b: "Open it",
    n0: "Nothing waits for you.", stopped: "Payments are stopped.", sign1: "One payment waits for you.", signn: "{n} payments wait for you.", heldh1: "One invoice is stopped.", heldhn: "{n} invoices are stopped.", newh1: "One new supplier.", newhn: "{n} new suppliers.", new_p: "New supplier. Check it once, then sign", new_b: "Check and sign", f_new: "New supplier", f_credit: "Credit note accepted", f_newn: "{n} new suppliers", sh_fresh: "New supplier", ready1: "One invoice is ready to pay.", readyn: "{n} invoices are ready to pay.",
    words: ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"], s_alone1: "Purser paid one invoice by itself this week.", s_alone: "Purser paid {n} invoices by itself this week.", s_held1: "One is stopped.", s_held: "{n} are stopped.", s_ready1: "One is ready to pay.", s_ready: "{n} are ready to pay.", s_case1: "One is worked out for you.", s_case: "{n} are worked out for you.", s_stop: "Nothing leaves until an owner starts it again.", sub: "{company}, {day}.",
    need_h: "Waits for Face ID", need_h2: "Waits for you", ready_h: "Ready to pay", disc_h: "Discounts for paying early", disc_until: "Pay by {day}", see_all: "See all {n}", f_held: "Stopped", f_ready: "Ready to pay", f_bank_file: "Own bank", open_h: "Waiting for someone", paid_h: "Just paid", all_inv: "All invoices", all_pay: "All payments", sign: "Sign", why: "See why", send: "Open", waits: "Waits for {who}", cfo: "the CFO", own: "an owner", due: "due {day}", passed: "Every check passed",
    by_purser: "{day}, by Purser", by_signed: "{day}, signed with a passkey", by_signed_pq: "{day}, signed with a passkey and a post-quantum key", paid: "Paid", sent: "Sent, waiting for the bank", signed_h: "On its way", at_no_channel: "Signed. It waits until you confirm it once more", at_guard: "Purser's guard stopped this payment. An owner decides", at_alone: "Purser pays this one alone, within your limit", at_running: "On its way to the bank", at_blocked: "Stopped before it was sent. {why}", at_unfinished: "Unknown. Look at the bank before you pay this another way", at_nothing_out: "Did not go through. Nothing was paid", at_refused_there: "Rejected at Airwallex, not paid. Cancel the transfer there, or resubmit it", on_signed: "Signed", ls_signed: "Signed, on its way", ls_file: "Signed, its file is not made yet", ls_alone: "On its way", ls_running: "On its way", ls_no_channel: "Signed, confirm it once more", ls_guard: "Stopped, an owner decides", ls_blocked: "Stopped, not sent", ls_unfinished: "Unknown", ls_nothing_out: "Did not go through", ls_refused_there: "Rejected at Airwallex",
    tr_blocked: "Signed. Stopped before it was sent", tr_held: "Signed. Waits until you confirm it", tr_wait: "Waits before it is sent", tr_file: "Its file is not made yet", tr_sent: "Sent, waiting for the bank", on_alone: "On its way", on_running: "On its way", look: "Look", signed: "Signed",
    c_paid: "Paid in eight weeks", c_none: "Nothing was paid in the last eight weeks.", c_alone: "Purser alone", c_signed: "Signed by a person", c_other: "Payments in {cur} are not in this figure.", c_week: "Week", c_desc: "Paid each week, by Purser alone and signed by a person: {list}.", c_total: "Together",
    c_held: "Stopped before anything moved", c_held1: "1 invoice", c_heldn: "{n} invoices", c_held0: "No invoice was stopped in the last eight weeks.", c_wait: "{n} of them still wait for a person.", c_wait1: "One of them still waits for a person.", c_wait0: "Every one was looked at by a person.",
    n_start: "Start with an invoice: one of your own, or one from us.", empty_h: "Send your first invoice", empty_p: "Upload one, or mail it in. Purser reads it, checks it and shows here what it would do.", empty_b: "Add an invoice", rest: "Figures and charts", sh_sign: "Waits for Face ID", sh_held: "Stopped", sh_ready: "Every check passed", sh_paid: "Just paid", sheet_sign: "Look and sign", f_sign: "{n} waiting for Face ID", f_heldn: "{n} stopped", f_readyn: "{n} ready to pay", f_unsure: "May have been paid already: {n}", w_two: "May be the same bill as {id}", f_open: "{n} waiting for someone else", f_open1: "One waiting for someone else", paid_sent_h: "Paid and sent", f_on: "{n} on its way",
    p_h: "Your pilot", p_left: "{n} days left", p_left0: "Last day", p_sub: "Ends {day}. {used} of your own {limit} invoices used; practice invoices don't count.", p_max: "At most {amt} of test money in one payment, and only with your signature.", p_report: "See the report",
    p_sub_over: "Ended {day}. {used} of your own {limit} invoices used.", over_h: "Your pilot has ended.", over_p: "Everything stays readable. No new invoice comes in and nothing more is paid. What you signed and was not sent yet stays unpaid, unless your pilot is extended.", p_n: "{n} days left in your pilot", p_day: "Tomorrow is the last day of your pilot", p_last: "Today is the last day of your pilot", p_next: "See what Purser did for you and choose what comes next.", p_next_b: "See and choose", p_data: "Nothing is deleted today. If you don't go on, Purser closes this company on {close} at the earliest and deletes its data 30 days later.", answered: "Max answered your note", p_over: "If you don't go on, Purser closes this company on {close} and deletes its data 30 days later.",
    p_over_ask: "Max still has to answer you. Until he does, Purser closes and deletes nothing, until {close} at the latest.", p_over_wait: "Nothing is closed or deleted yet. Purser first has to reach an owner by e-mail.", p_over_b: "Take your export", p_receipt: "Deletion receipt", p_used: "Your {limit} invoices are used. No new one of your own comes in.",
    off_mail_h: "E-mail from Purser is off", off_mail_p: "This cloud can't send e-mail yet, so sign-in changes, pilot dates and payments to sign show here only. Add Slack, Teams or ntfy to be told outside Purser.", off_mail_b: "Add a channel",
    b_paused: "An agent was paused after Purser approved this payment by itself.", b_policy_hold: "Payments were stopped, or a rule of your company stopped it.", b_floor: "Too little money would be left in the account.", b_payee: "The supplier's bank account was changed after it was signed.", b_name: "The bank says this account belongs to someone else.", b_copy: "It looks like a copy of another invoice.", b_paid: "This invoice was paid before. Nothing was sent this time.", b_underway: "A payment for this invoice is already under way. Nothing was sent this time.", b_in_batch: "This invoice may be paid in batch {batch} at Airwallex. Look up that batch there. Did it pay? Close this invoice as paid another way. Was it cancelled? Pay this invoice again. Cancel this payment first.", b_unchecked: "Purser could not check whether this invoice was already paid. Nothing was sent.", b_quote: "The exchange rate was too old.", b_terms: "What would be paid is not exactly what was signed.", b_other: "A check refused it.",
    d_h: "Deletion receipt", d_open: "Nothing has been closed or deleted yet.", d_closed: "This pilot was closed on {closed}. Sign-ins, passkeys and keys are gone. Everything else is deleted after {after}.", d_deleted: "Everything of this pilot was deleted on {deleted}: invoices, documents, books and records.", d_none: "This receipt doesn't exist. Check the link you were sent.",
    n_call: "Call them on a number you already had", n_compare: "Compare the two", n_wait: "The supplier's turn", n_again: "Ask again", n_fix: "Correct it, or ask for a new one", n_ask: "Ask the supplier", n_read: "Read it yourself", n_amount: "Check the amount", n_not_yet: "Do not pay it yet", n_look: "Open it", n_case: "Worked out for you", n_ready: "Every check passed", n_pay: "Pay it", n_sign: "Sign it",
    w_bank: "Bank account differs from the one on file", w_denied: "Another supplier said this account is not theirs", w_bic: "Bank code (BIC) isn't clearly the one on file", w_new: "New supplier: check who they are first", w_dup: "Looks like an invoice you already have", w_remind: "Reminder of {id}, which you already have", w_remind0: "A reminder: find the invoice it is about first", w_debit: "Your supplier collects this itself. Do not pay it", w_sum: "The amounts don't add up", w_pressure: "Asks to pay without your checks", w_real: "A pilot never pays a real bank account",
    w_vat_new: "Charges VAT that was not expected from this supplier: ask why before you pay", w_vat: "The VAT line names a fee: check that this amount is the VAT", w_came: "Mentions a receipt or a payment that came in: check that all of the total is still to be paid", w_flow: "Came in through a flow: look at it before anything is paid", w_unseen: "Handed in without a look at who sent it: check that first", w_sender: "The sender's e-mail could not be verified", w_country: "Purser can't pay this country yet", w_currency: "Purser can't pay this currency yet", w_missing: "Something is missing on the invoice", w_iban: "The bank account number is not valid", w_ref: "The payment reference does not add up", w_text: "Holds text meant to steer an AI", w_scan: "A picture: check every amount", w_unread: "Purser could not read this one", w_part: "Part of it can't be read: check it yourself", w_bill: "We think this is a bill. Is it?", w_not: "This isn't an invoice to pay", w_words: "Mentions a reminder or credit note: check that this is the invoice itself", w_credit: "A credit note: money you get back, nothing to pay", w_fixed: "A person changed what was read: compare it with the document", w_amount: "Much higher than this supplier's usual", w_order: "Asks more than was agreed or arrived", w_shut: "Its order is closed", w_split: "Looks like one bill sent in parts", w_layer: "A scan: compare the amounts with the picture", w_late: "The due date has passed: check if it was paid already", w_again: "Someone opened it again after it was closed as paid", w_not_checked: "Not checked against your other invoices yet", w_own_check: "Check this account with the supplier first", w_look: "The name looks like a supplier you know, but it is not", w_letters: "A letter from another alphabet in the name or account", w_paid: "It says there is nothing to pay", w_no: "Someone said no to this bill before", w_instead: "Takes the place of {id}: an owner checks it", w_went: "An owner checked it and carried on", w_offer: "Looks like an offer, not an invoice", w_note: "A credit note names this bill: check what you still owe", w_person: "A person needs to look at it",
  },
  nl: {
    try_h: "Begin met deze", try_p: "Een oefenfactuur, {amt}. Teken met Face ID en zie de betaling.", try_b: "Openen",
    n0: "Er wacht niets op jou.", stopped: "Betalingen staan stil.", sign1: "Eén betaling wacht op jou.", signn: "{n} betalingen wachten op jou.", heldh1: "Eén factuur is tegengehouden.", heldhn: "{n} facturen zijn tegengehouden.", newh1: "Eén nieuwe leverancier.", newhn: "{n} nieuwe leveranciers.", new_p: "Nieuwe leverancier. Controleer hem één keer en teken dan", new_b: "Controleren en tekenen", f_new: "Nieuwe leverancier", f_credit: "Creditnota geaccepteerd", f_newn: "{n} nieuwe leveranciers", sh_fresh: "Nieuwe leverancier", ready1: "Eén factuur is klaar om te betalen.", readyn: "{n} facturen zijn klaar om te betalen.",
    words: ["", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen"], s_alone1: "Purser betaalde deze week één factuur vanzelf.", s_alone: "Purser betaalde deze week {n} facturen vanzelf.", s_held1: "Eén is tegengehouden.", s_held: "{n} zijn tegengehouden.", s_ready1: "Eén is klaar om te betalen.", s_ready: "{n} zijn klaar om te betalen.", s_case1: "Eén is voor je uitgezocht.", s_case: "{n} zijn voor je uitgezocht.", s_stop: "Er gaat niets weg tot een eigenaar het weer aanzet.", sub: "{company}, {day}.",
    need_h: "Wacht op Face ID", need_h2: "Wacht op jou", ready_h: "Klaar om te betalen", disc_h: "Korting voor vroeg betalen", disc_until: "Betaal uiterlijk {day}", see_all: "Alle {n}", f_held: "Tegengehouden", f_ready: "Klaar om te betalen", f_bank_file: "Eigen bank", open_h: "Wacht op iemand", paid_h: "Net betaald", all_inv: "Alle facturen", all_pay: "Alle betalingen", sign: "Teken", why: "Bekijk waarom", send: "Open", waits: "Wacht op {who}", cfo: "de CFO", own: "een eigenaar", due: "vervalt {day}", passed: "Alle controles in orde",
    by_purser: "{day}, door Purser", by_signed: "{day}, getekend met een passkey", by_signed_pq: "{day}, getekend met een passkey en een post-quantumsleutel", paid: "Betaald", sent: "Verstuurd, wacht op de bank", signed_h: "Onderweg", at_no_channel: "Getekend. Wacht tot je hem nog een keer bevestigt", at_guard: "De bewaker van Purser hield deze betaling tegen. Een eigenaar beslist", at_alone: "Deze betaalt Purser zelf, binnen je limiet", at_running: "Onderweg naar de bank", at_blocked: "Tegengehouden voordat hij weg was. {why}", at_unfinished: "Onbekend. Kijk bij de bank voor je dit op een andere manier betaalt", at_nothing_out: "Niet doorgegaan. Er is niets betaald", at_refused_there: "Afgewezen bij Airwallex, niet betaald. Annuleer de overboeking daar, of dien haar opnieuw in", on_signed: "Getekend", ls_signed: "Getekend, onderweg", ls_file: "Getekend, het bestand is er nog niet", ls_alone: "Onderweg", ls_running: "Onderweg", ls_no_channel: "Getekend, bevestig nog een keer", ls_guard: "Tegengehouden, een eigenaar beslist", ls_blocked: "Tegengehouden, niet verstuurd", ls_unfinished: "Onbekend", ls_nothing_out: "Niet doorgegaan", ls_refused_there: "Afgewezen bij Airwallex",
    tr_blocked: "Getekend. Tegengehouden voor verzending", tr_held: "Getekend. Wacht tot je bevestigt", tr_wait: "Wacht nog voor verzending", tr_file: "Het bestand is nog niet gemaakt", tr_sent: "Verstuurd, wacht op de bank", on_alone: "Onderweg", on_running: "Onderweg", look: "Bekijk", signed: "Getekend",
    c_paid: "Betaald in acht weken", c_none: "Er is de laatste acht weken niets betaald.", c_alone: "Purser alleen", c_signed: "Door iemand getekend", c_other: "Betalingen in {cur} zitten niet in dit bedrag.", c_week: "Week", c_desc: "Per week betaald, door Purser alleen en door iemand getekend: {list}.", c_total: "Samen",
    c_held: "Tegengehouden voordat er iets bewoog", c_held1: "1 factuur", c_heldn: "{n} facturen", c_held0: "Er is de laatste acht weken geen factuur tegengehouden.", c_wait: "{n} daarvan wachten nog op iemand.", c_wait1: "Eén daarvan wacht nog op iemand.", c_wait0: "Iemand heeft ze allemaal bekeken.",
    n_start: "Begin met een factuur: een van jezelf, of een van ons.", empty_h: "Stuur je eerste factuur", empty_p: "Upload er een of mail hem in. Purser leest en controleert hem, en laat hier zien wat het zou doen.", empty_b: "Factuur toevoegen", rest: "Cijfers en grafieken", sh_sign: "Wacht op Face ID", sh_held: "Tegengehouden", sh_ready: "Alles klopt", sh_paid: "Net betaald", sheet_sign: "Bekijk en teken", f_sign: "{n} wachten op Face ID", f_heldn: "{n} tegengehouden", f_readyn: "{n} klaar om te betalen", f_unsure: "Kan al betaald zijn: {n}", w_two: "Misschien dezelfde als {id}", f_open: "{n} wachten op iemand anders", f_open1: "Eén wacht op iemand anders", paid_sent_h: "Betaald en verstuurd", f_on: "{n} onderweg",
    p_h: "Je pilot", p_left: "Nog {n} dagen", p_left0: "Laatste dag", p_sub: "Eindigt {day}. {used} van je eigen {limit} facturen gebruikt; oefenfacturen tellen niet mee.", p_max: "Hoogstens {amt} testgeld per betaling, en alleen met jouw handtekening.", p_report: "Bekijk het rapport",
    p_sub_over: "Geëindigd op {day}. {used} van je eigen {limit} facturen gebruikt.", over_h: "Je pilot is afgelopen.", over_p: "Alles blijft leesbaar. Er komt geen factuur meer bij en er wordt niets meer betaald. Wat je tekende en nog niet weg was, blijft onbetaald, tenzij je pilot wordt verlengd.", p_n: "Nog {n} dagen in je pilot", p_day: "Morgen is de laatste dag van je pilot", p_last: "Vandaag is de laatste dag van je pilot", p_next: "Kijk wat Purser voor je deed en kies wat er hierna gebeurt.", p_next_b: "Bekijk en kies", p_data: "Vandaag wordt er niets verwijderd. Ga je niet verder, dan sluit Purser dit bedrijf op zijn vroegst op {close} en verwijdert de gegevens 30 dagen later.", answered: "Max heeft geantwoord", p_over: "Ga je niet verder, dan sluit Purser dit bedrijf op {close} en verwijdert de gegevens 30 dagen later.",
    p_over_ask: "Max moet je nog antwoorden. Tot die tijd sluit en verwijdert Purser niets, uiterlijk tot {close}.", p_over_wait: "Er is nog niets gesloten of verwijderd. Purser moet eerst een eigenaar per e-mail bereiken.", p_over_b: "Maak je export", p_receipt: "Verwijderbewijs", p_used: "Je {limit} facturen zijn gebruikt. Er komt geen eigen factuur meer bij.",
    off_mail_h: "E-mail van Purser staat uit", off_mail_p: "Deze cloud kan nog geen e-mail sturen. Wijzigingen in het inloggen, pilotdata en betalingen om te tekenen zie je dus alleen hier. Voeg Slack, Teams of ntfy toe om het ook buiten Purser te horen.", off_mail_b: "Kanaal toevoegen",
    b_paused: "Een agent werd stilgezet nadat Purser deze betaling zelf had goedgekeurd.", b_policy_hold: "Betalingen stonden stil, of een regel van je bedrijf hield hem tegen.", b_floor: "Er zou te weinig geld op de rekening blijven.", b_payee: "Het rekeningnummer van de leverancier is na het tekenen gewijzigd.", b_name: "De bank zegt dat deze rekening van iemand anders is.", b_copy: "Hij lijkt op een kopie van een andere factuur.", b_paid: "Deze factuur was al eerder betaald. Er is nu niets verstuurd.", b_underway: "Er loopt al een betaling voor deze factuur. Er is nu niets verstuurd.", b_in_batch: "Deze factuur is misschien betaald in batch {batch} bij Airwallex. Zoek die batch daar op. Is hij betaald? Sluit deze factuur als anders betaald. Is de batch geannuleerd? Betaal deze factuur opnieuw. Annuleer eerst deze betaling.", b_unchecked: "Purser kon niet nagaan of deze factuur al betaald is. Er is niets verstuurd.", b_quote: "De wisselkoers was te oud.", b_terms: "Wat betaald zou worden, is niet precies wat er getekend is.", b_other: "Een controle weigerde hem.",
    d_h: "Verwijderbewijs", d_open: "Er is nog niets gesloten of verwijderd.", d_closed: "Deze pilot is gesloten op {closed}. Inlogs, passkeys en sleutels zijn weg. De rest wordt verwijderd na {after}.", d_deleted: "Alles van deze pilot is verwijderd op {deleted}: facturen, documenten, boekhouding en gegevens.", d_none: "Dit bewijs bestaat niet. Controleer de link die je kreeg.",
    n_call: "Bel ze op een nummer dat je al had", n_compare: "Vergelijk de twee", n_wait: "De leverancier is aan zet", n_again: "Vraag het opnieuw", n_fix: "Verbeter hem, of vraag een nieuwe", n_ask: "Vraag het de leverancier", n_read: "Lees hem zelf", n_amount: "Controleer het bedrag", n_not_yet: "Betaal hem nog niet", n_look: "Open hem", n_case: "Voor je uitgezocht", n_ready: "Alle controles in orde", n_pay: "Betaal hem", n_sign: "Teken hem",
    w_bank: "Rekeningnummer wijkt af van wat bekend is", w_denied: "Een andere leverancier zei dat deze rekening niet van hen is", w_bic: "Bankcode (BIC) is niet duidelijk die van deze leverancier", w_new: "Nieuwe leverancier: ga eerst na wie het is", w_dup: "Lijkt op een factuur die je al hebt", w_remind: "Herinnering van {id}, die heb je al", w_remind0: "Een herinnering: zoek eerst de factuur zelf op", w_debit: "Je leverancier schrijft dit zelf af. Betaal het niet", w_sum: "De bedragen kloppen niet", w_pressure: "Vraagt om te betalen zonder je controles", w_real: "Een pilot betaalt nooit een echte rekening",
    w_vat_new: "Rekent btw die van deze leverancier niet verwacht was: vraag waarom voordat je betaalt", w_vat: "De btw-regel noemt andere kosten: controleer of dit bedrag de btw is", w_came: "Noemt een betaalbewijs of een betaling die al binnen is: controleer of het hele totaal nog betaald moet worden", w_flow: "Kwam binnen via een flow: kijk ernaar voor er iets betaald wordt", w_unseen: "Binnengezet zonder te kijken wie hem stuurde: kijk daar eerst naar", w_sender: "De afzender van de e-mail is niet te controleren", w_country: "Purser kan dit land nog niet betalen", w_currency: "Purser kan deze valuta nog niet betalen", w_missing: "Er ontbreekt iets op de factuur", w_iban: "Het rekeningnummer klopt niet", w_ref: "Het betalingskenmerk klopt niet", w_text: "Bevat tekst die een AI wil sturen", w_scan: "Een foto: controleer elk bedrag", w_unread: "Purser kon deze niet lezen", w_part: "Een deel is niet te lezen: controleer het zelf", w_bill: "Wij denken dat dit een rekening is. Klopt dat?", w_not: "Dit is geen factuur om te betalen", w_words: "Noemt een herinnering of creditnota: controleer of dit de factuur zelf is", w_credit: "Een creditnota: geld dat je terugkrijgt, niets te betalen", w_fixed: "Een mens paste aan wat gelezen was: vergelijk hem met het document", w_amount: "Veel hoger dan gewoonlijk bij deze leverancier", w_order: "Vraagt meer dan afgesproken of geleverd", w_shut: "De order is gesloten", w_split: "Lijkt op één rekening in delen", w_layer: "Een scan: vergelijk de bedragen met de afbeelding", w_late: "De vervaldatum is voorbij: ga na of hij al betaald is", w_again: "Iemand opende hem weer nadat hij als betaald was gesloten", w_not_checked: "Nog niet vergeleken met je andere facturen", w_own_check: "Controleer deze rekening eerst bij de leverancier", w_look: "De naam lijkt op een leverancier die je kent, maar is het niet", w_letters: "Een letter uit een ander alfabet in de naam of rekening", w_paid: "Er staat op dat er niets te betalen is", w_no: "Iemand zei eerder nee tegen deze factuur", w_instead: "Komt in plaats van {id}: een eigenaar kijkt hem na", w_went: "Een eigenaar keek hem na en ging door", w_offer: "Lijkt een offerte, geen factuur", w_note: "Een creditnota noemt deze factuur: controleer wat je nog moet betalen", w_person: "Iemand moet ernaar kijken",
  },
} as const;

/** Home's own words about the questions to suppliers: apart, as no other screen says them. */
export const ASKED_WORDS = {
  en: { came: "An answer to your question came in", due1: "1 supplier has not answered yet", due: "{n} suppliers have not answered yet", wait: "{n} with the supplier", on: "Asked on {day}" },
  nl: { came: "Er is een antwoord op je vraag", due1: "1 leverancier heeft nog niet geantwoord", due: "{n} leveranciers hebben nog niet geantwoord", wait: "{n} bij de leverancier", on: "Gevraagd op {day}" },
} as const;

/** A check's finding (src/ap/checks.ts codes) as one plain line; any other says a person needs to look. */
export const WHY: Record<string, string> = {
  lookalike_vendor: "w_look", bank_details_changed: "w_bank", bank_change_language: "w_bank", bic_unclear: "w_bic", possible_fraud: "w_bank", account_denied: "w_denied", account_denied_before: "w_denied", payee_blocked: "w_person", new_supplier: "w_new", earlier_account_unread: "w_new", possible_duplicate: "w_dup", duplicate: "w_dup", possible_split: "w_split", direct_debit: "w_debit",
  sum_mismatch: "w_sum", totals_mismatch: "w_sum", ambiguous_total: "w_sum", vat_unclear: "w_vat", pressure_language: "w_pressure", sandbox_real_iban: "w_real", sandbox_second_account: "w_iban", sender_unverified: "w_sender", came_by_flow: "w_flow", came_unseen: "w_unseen", released_file: "w_part", country_not_paid: "w_country", currency_not_paid: "w_currency", account_currency: "w_currency",
  missing_fields: "w_missing", reference_wrong: "w_ref", no_bank_details: "w_missing", iban_invalid: "w_iban", bank_details_invalid: "w_iban", instructions_in_document: "w_text", hidden_text: "w_text", text_under_picture: "w_layer", read_from_scan: "w_scan", text_not_read: "w_part", not_read_in_full: "w_part", no_text: "w_unread",
  overdue: "w_late", opened_again: "w_again", old_invoice: "w_late", mixed_scripts: "w_letters", paid_claim: "w_paid", rejected_before: "w_no", rejected_renumbered: "w_no", negotiated_before: "w_dup", offer_not_invoice: "w_offer", credited_by_note: "w_note", cut_off: "w_part",
  maybe_a_bill: "w_bill", not_an_invoice: "w_not", receipt: "w_not", reminder: "w_remind0", credit_note: "w_credit", reminder_words: "w_words", credit_words: "w_words", receipt_words: "w_came", corrected: "w_fixed", amount_not_expected: "w_order", order_closed: "w_shut", unusual_amount: "w_amount", far_above_usual: "w_amount", vat_not_expected: "w_vat_new", unusual_for_supplier: "w_amount", cleared_by_person: "w_went",
};

/** The findings named before any other, the most serious first (24 Dec 2026: a false account was listed as "New supplier"). A name that only looks like a supplier's says more than the account that is wrong with it (29 Dec). */
export const HELD_FIRST = ["lookalike_vendor", "bank_details_changed", "possible_fraud", "account_denied", "account_denied_before", "bank_change_language", "instructions_in_document", "hidden_text", "credit_note", "direct_debit", "reminder", "duplicate"] as const;
/** What every first bill of a supplier says, every own bill in a pilot, and every file a flow, or a pile out of Office, handed in: named only when nothing else is found. */
export const HELD_LAST = ["new_supplier", "sandbox_real_iban", "came_by_flow", "came_unseen", "cleared_by_person"] as const;

export interface HeldInvoice { id?: string; status?: string; doc_kind?: string; credit_note?: unknown; findings?: { code: string; level?: string; of?: string; replaced_by?: string; earlier?: { id: string }; cleared?: unknown; signals?: { code: string }[] }[] }
/** Why an invoice is held: its most serious finding as a key of TODAY_WORDS, and the invoice it is about. The page's heldKey (TODAY_JS) is the same rule, held to it by test/held-reason-order.test.ts. */
export function heldReason(i: HeldInvoice): { key: string; of: string } {
  // What an owner carried on over is decided: named only by who did, and only when nothing else is there.
  const every = (i.findings ?? []).filter((f) => f && !f.cleared), hard = every.filter((f) => f.level !== "warn" && f.level !== "info"), all = hard.length ? hard : every;
  const codes = new Set(all.flatMap((f) => [f.code, ...(f.signals ?? []).map((s) => s.code)])), of = every.find((f) => f.code === "duplicate" && f.of)?.of ?? "";
  if (i.doc_kind === "credit_note" || i.credit_note) codes.add("credit_note");
  if (every.some((f) => f.code === "reminder")) codes.add("reminder");
  const code = HELD_FIRST.find((c) => codes.has(c)) ?? all.find((f) => !(HELD_LAST as readonly string[]).includes(f.code))?.code ?? HELD_LAST.find((c) => codes.has(c));
  if (!code) return { key: i.status === "needs_vendor" ? "w_new" : "w_person", of };
  // A person took it in the place of one they refused (./consoleQuestion.ts): then it is not said that somebody refused this one.
  const instead = code === "rejected_before" && every.find((f) => f.code === code && !!i.id && f.replaced_by === i.id);
  if (instead) return { key: "w_instead", of: instead.of ?? instead.earlier?.id ?? "" };
  return { key: code === "reminder" && of ? "w_remind" : WHY[code] ?? "w_person", of };
}

/** What a person does about each of them, where the reason does not already say it. */
export const NEXT: Record<string, string> = {
  w_own_check: "n_call", w_look: "n_call", w_bank: "n_call", w_denied: "n_call", w_bic: "n_call", w_dup: "n_compare", w_split: "n_compare", w_sum: "n_fix", w_missing: "n_fix", w_iban: "n_fix", w_ref: "n_fix", w_pressure: "n_ask", w_sender: "n_ask", w_text: "n_read", w_unread: "n_read", w_amount: "n_amount", w_letters: "n_call", w_paid: "n_ask", w_no: "n_look", w_offer: "n_ask", w_note: "n_amount", w_order: "n_amount", w_shut: "n_look", w_person: "n_look", w_not_checked: "n_not_yet",
};

/** Why a decided payment was refused before it began (src/policy/blocked.ts blockedCheck), as one plain line; any other check: "b_other". */
export const STOPPED_BY: Record<string, string> = {
  policy_hold: "b_policy_hold", eur_floor: "b_floor", usd_floor: "b_floor", payee_changed: "b_payee", payee_no_match: "b_name", clone_hold: "b_copy", already_paid: "b_paid", payout_underway: "b_underway", filed_at_own_bank: "b_underway", paid_before_restore: "b_underway", payment_unchecked: "b_unchecked", quote: "b_quote", paused_since: "b_paused",
  terms_changed: "b_terms", unsigned: "b_terms", ledger_tampered: "b_terms", notary_unsigned: "b_terms", notary_tampered: "b_terms",
};


export const TODAY_JS = String.raw`
${/* --- What needs me now (cloud/src/consoleToday.ts) -------------------------------------------------------------------- */""}
const TD_W=` + scriptJson(TODAY_WORDS) + String.raw`;
function td(k,v){const W=TD_W[NL?'nl':'en'];let s=W[k]??TD_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const TD_WHY=` + scriptJson(WHY) + String.raw`,TD_NEXT=` + scriptJson(NEXT) + String.raw`,TD_STOP=` + scriptJson(STOPPED_BY) + String.raw`;
const stoppedWhy=(check,batch)=>batch?td('b_in_batch',{batch}):td(TD_STOP[check]||'b_other');
${/* Why an invoice is held: its most serious finding in one line (heldReason above, the same rule). A company's own bill goes
   by its own answer first (ownSays, ./consolePaidElsewhere.ts), and by what was found besides its real account. */""}
const TD_FIRST=` + scriptJson(HELD_FIRST) + String.raw`,TD_LAST=` + scriptJson(HELD_LAST) + String.raw`;
function heldOf(i){const own=ownSays(i),ow=own==='check'?'w_own_check':own&&i.own.code==='not_checked'?'w_not_checked':own&&i.own.code==='direct_debit'?'w_debit':'';if(ow)return {key:ow,of:''};
  const every=(own?ownFindings(i):i.findings||[]).filter((f)=>f&&!f.cleared),hard=every.filter((f)=>f.level!=='warn'&&f.level!=='info'),all=hard.length?hard:every;
  const codes=new Set(all.flatMap((f)=>[f.code,...(f.signals||[]).map((s)=>s.code)])),of=(every.find((f)=>f.code==='duplicate'&&f.of)||{}).of||'';
  if(isCn(i))codes.add('credit_note');if(every.some((f)=>f.code==='reminder'))codes.add('reminder');
  const code=TD_FIRST.find((c)=>codes.has(c))||(all.find((f)=>!TD_LAST.includes(f.code))||{}).code||TD_LAST.find((c)=>codes.has(c));
  if(!code)return {key:i.status==='needs_vendor'?'w_new':'w_person',of};
  const inst=code==='rejected_before'&&every.find((f)=>f.code===code&&i.id&&f.replaced_by===i.id);if(inst)return {key:'w_instead',of:inst.of||(inst.earlier||{}).id||''};
  return {key:code==='reminder'&&of?'w_remind':TD_WHY[code]||'w_person',of}}
const heldKey=(i)=>heldOf(i).key;
${/* A credit note a person accepted: it is in the books and waits for nobody, whatever its checks said (src/ap/credits.ts). Pure. */""}
const cnIn=(i)=>!!i&&(i.credit_note?!!i.credit_note.accepted:i.doc_kind==='credit_note'&&!!i.credit_accepted_at)&&i.status!=='rejected';
${/** Waits only because its supplier is new: every check that says anything against it would be another finding, and then it is stopped. Pure. */""}
const newSup=(i)=>!!i&&i.status==='needs_vendor'&&!isCn(i)&&(i.findings||[]).filter(Boolean).every((f)=>f.code==='new_supplier'||['warn','info'].includes(f.level));
const heldWhy=(i)=>{const h=heldOf(i);return td(h.key,{id:h.of})};
${/* Ready, and still something a check noted: that, never "every check passed". */""}
const readyWhy=(i)=>i.double&&!i.double.answered?td('w_two',{id:i.double.id}):(i.findings||[]).some((f)=>f&&f.level!=='info')?heldWhy(i):td('n_ready');
${/* What to do about it, in a few words; empty where the reason says it already. Once its supplier was asked, what comes next of that (i.asked, ./questions.ts). */""}
const heldNext=(i)=>{const k=!i.asked&&caseHead(i)?'n_case':i.asked?'n_'+i.asked.next:TD_NEXT[heldKey(i)];return k?td(k):''};
${/** Words that stay on one line: a date is never broken in two. */""}
const nb=(s)=>String(s).replace(/ /g,'\u00a0');
const tdLab=(h,n,href)=>el('div','lab',[el('h2','',h),n?(()=>{const a=el('a','',n);a.href=href;return a})():null]);
const tdN=(n)=>td('words')[n]||String(n);
${/* What stands in front of a row: the payment's seal, drawn from the hash of its terms, or an icon where there are none. */""}
const tdSeal=(sha,state,sigs)=>{const s=el('span','td-seal');s.setAttribute('aria-hidden','true');s.dataset.purserSeal='';s.dataset.termsSha256=sha;s.dataset.state=state;s.dataset.signatures=sigs||'passkey';return s};
const tdMark=(icon,cls)=>el('span','td-mark'+(cls?' '+cls:''),ic(icon));
const tdRow=(o)=>{const main=el(o.href?'a':'div','td-m',[el('b','',o.name),el('span','m',o.sub)]);if(o.href)main.href=o.href;
  return el('div','row-s td-r',[o.mark,main,el('span','amt num',o.amt),el('div','td-do',o.right)])};
${/** How many of the invoices are this person's to act on, and which: to sign first, else held, else ready; never one whose supplier has to answer. One number for the heading and the menu. */""}
const TD_ON=['signed','alone','running','file'],TD_OFF=['unfinished','nothing_out','refused_there','blocked'];
function homeCount(m,items,stands){const at=stands||{},sc=m.scopes||[],may=!!m.approves||sc.includes('approve'),own=sc.includes('admin'),work=own||sc.includes('ap');
  const mine=(i)=>{const s=at[i.id];return s==='guard'?own:s==='blocked'?may||own:TD_OFF.includes(s)?may||work:may};
  const theirs=(i)=>!!i.asked&&i.asked.turn==='supplier';
  const wait=items.filter((i)=>i.status==='waiting_cfo'&&!TD_ON.includes(at[i.id])),out=items.filter((i)=>i.status==='waiting_cfo'&&TD_ON.includes(at[i.id])),sign=wait.filter(mine),others=wait.filter((i)=>!mine(i)),held=items.filter((i)=>['needs_review','needs_vendor','blocked'].includes(i.status)&&!ownPay(i)&&!(i.own&&i.own.copied&&i.own.say!=='hold')&&!newSup(i)&&!cnIn(i)&&!theirs(i)),fresh=items.filter(newSup),${/* One of which a payment may be out is not ready to pay: it stands apart, and in no count. */""}
  certain=(i)=>!i.may_be_out,all=items.filter((i)=>i.status==='ready'),ready=all.filter(certain),unsure=all.filter((i)=>!certain(i));
  const k=sign.length?'sign':work&&held.length?'held':work&&fresh.length?'fresh':work&&ready.length?'ready':null;
  return {may,sign,others,out,held,fresh,ready,unsure,asked:items.filter((i)=>i.asked),k,n:k?({sign,held,fresh,ready})[k].length:0}}
const wayRows=(out,at)=>out.filter((i)=>at[i.id]!=='file');
const fileRows=(items,at)=>items.filter((i)=>i.own_bank?!obDone(i.own_bank):i.status==='waiting_cfo'&&at[i.id]==='file');
${/* That number beside Invoices in the menu, on whatever page this person opens first: read once for a sign-in, then again with Home. */""}
let NAV_N=null,NAV_T,NAV_R=0,NAV_OVER;
${/* Something was changed here (an invoice in, a payment signed): the number is read again, or it would stay wrong until Home is opened. */""}
function navCountSoon(){clearTimeout(NAV_T);NAV_T=setTimeout(()=>navCountOnce(1),900)}
${/* over: Home says the pilot is over, so nothing counts here any more. Never asked for from another page: GET /v1/pilot/summary notes that an owner read that notice. */""}
function navCount(m,items,stands,over){const a=document.querySelector('#tabs a[data-tab=invoices]');if(!a)return;NAV_R++;NAV_N=S&&S.token;if(over!=null)NAV_OVER=over&&NAV_N;const n=NAV_OVER===NAV_N?0:homeCount(m,items,stands).n;if(n)a.dataset.n=String(n);else delete a.dataset.n}
${/* Another session's number goes at once, before its own is read; an answer that a newer one overtook is not used. */""}
async function navCountOnce(again){if(!S||!again&&NAV_N===S.token)return;const run=++NAV_R,tok=S.token;if(NAV_N!==tok)delete (document.querySelector('#tabs a[data-tab=invoices]')||{dataset:{}}).dataset.n;NAV_N=tok;
  try{const [m,l]=await Promise.all([me(),api('/v1/invoices?limit=200')]);const items=l.items||[],H=items.some((i)=>i.status==='waiting_cfo')?await api('/v1/home').catch(()=>null):null;if(S&&S.token===tok&&run===NAV_R)navCount(m,items,H&&H.stands)}catch(e){}}
const TD_AS=` + scriptJson(ASKED_WORDS) + String.raw`,AS_ON=['compare','again','call','wait'];
function askedFold(all,at){const w=(k,v)=>TD_AS[NL?'nl':'en'][k].replace(/\{\w+\}/,v),nx=(i)=>AS_ON.indexOf(i.asked.next),as=all.filter((i)=>nx(i)>=0).sort((a,b)=>nx(a)-nx(b)),n=new Set(as.filter((i)=>nx(i)===1||nx(i)===2).map((i)=>i.vendor)).size;if(!as.length)return null;
  const d=el('details','td-fold',[el('summary','',[nx(as[0])?'':w('came'),n?w(n===1?'due1':'due',n):''].filter(Boolean).join('. ')||w('wait',tdN(as.length))),
    el('div','td-list',as.slice(0,6).map((i)=>{const r=tdRow({name:String(i.vendor||i.id),href:at(i),sub:heldWhy(i),amt:maI(i),mark:tdMark('clock'),right:el('span','st',nx(i)===3?w('on',nb(dday(i.asked.since))):heldNext(i))});r.firstChild.remove();return r}))]);
  d.id='td-question';return d}
/** The heading and its line, what needs this person, the figures and what was just paid. */
function todayTop(m,items,H,o){
  const now=o.now,owner=(m.scopes||[]).includes('admin'),over=!!(o.pilot&&o.pilot.ended==='days'),Q=homeCount(m,over?[]:items,H&&H.stands),off=!!o.stopped;
  const at=(i)=>'#/invoices/'+encodeURIComponent(i.id);
  ${/* A data breach whose hours run is what waits when nothing else does; else it stands above the heading (./consoleGov.ts). */""}
  const B=o.breach||null,solo=!!B&&!B.unread&&!over&&!off&&!Q.k;
  const h=over?td('over_h'):off?td('stopped'):!Q.k?(solo?B.text:B||o.waits?gvw('home_pay0'):td('n0')):td({sign:'sign',held:'heldh',fresh:'newh',ready:'ready'}[Q.k]+(Q.n===1?'1':'n'),{n:tdN(Q.n)});
  const wk=H&&H.weeks.length?H.weeks[H.weeks.length-1].alone_invoices:0;
  const say=(k,n,mid)=>n?td(k+(n===1?'1':''),{n:mid?tdN(n).toLowerCase():tdN(n)}):null;
  const line=over?td('over_p'):off?td('s_stop'):solo?gvw('home_pay0'):[say('s_alone',wk,1),Q.k==='sign'?say('s_held',Q.held.length):null,Q.k==='sign'||Q.k==='held'?say('s_case',Q.held.filter(caseHead).length):null,Q.k==='sign'||Q.k==='held'?say('s_ready',Q.ready.length):null].filter(Boolean).join(' ')||td('sub',{company:m.tenant.name||'',day:stampDay(now)});
  const out=[el('div','head td-h',[el('div','',[el('h1','',h),el('p','lede',line)]),solo?gvLook():null])];const top=out[0];if(line&&Q.k==='held'&&Q.held.some(caseHead))top.classList.add('td-cases');if(solo)top.id='td-incident';else if(B)out.unshift(gvBox(B));
  ${/* What one person made less strict and still waits (./consoleWait.ts): under a data breach, whose hours run. */""}
  if(o.waits)out.splice(B?1:0,0,o.waits);
  const ro=readOnlyLine();if(ro)out.push(ro);
  ${/* An answer to a note of this person (./noteAnswers.ts), until they opened it: over the heading, where it is seen. */""}
  if(naNew(H&&H.answered_at))out.splice(out.indexOf(top),0,naMark(sgAside(td('answered'),()=>openFb('mine'),'td-answered'),''));
  if(idNote&&!String(location.hash).startsWith('#/settings')){out.push(el('div','td-note',note(idNote[0],idNote[1])));idNote=null}
  ${/* Once per person and per text: what the AI can get wrong (./consoleMay.ts). */""}
  const told=aiCard(m);if(told)out.push(told);
  const box=o.box,way=box&&!over?welcomeLine(box.steps||items,H):null,later=[],on=!!box&&!over&&!off&&!solo;let staged=null;const ends=pilotEndLine(o.pilot);if(ends)out.push(ends);
  if(!on&&!way&&!over&&!items.length&&!m.demo){const b=el('a','btn primary',td('empty_b'));b.href='#/invoices';out.push(el('div','card rows td-first',[el('div','row-s',[tdMark('receipt'),el('div','',[el('b','',td('empty_h')),el('span','m',td('empty_p'))]),b])]))}
  const first=over||off||way||!Q.may?null:items.find((i)=>i.id===o.first&&['ready','waiting_cfo'].includes(i.status));
  if(first&&!on){const a=el('a','btn primary',td('try_b'));a.href=at(first);a.setAttribute('aria-label',td('try_b')+': '+(first.vendor||first.id));
    const c=el('div','card rows',[el('div','row-s',[tdMark('scan-face'),el('div','',[el('b','',String(first.vendor||first.id)),el('span','m',td('try_p',{amt:ma(first.currency,first.total)}))]),a])]);c.id='td-try';out.push(tdLab(td('try_h')),c)}
  const st=(i)=>((H&&H.stands)||{})[i.id],T=(H&&H.terms)||{},due=(i)=>[i.invoice_no,i.due_date?nb(td('due',{day:dday(i.due_date)})):null].filter(Boolean).join(', ');
  const link=(k,cls,i)=>{const a=el('a','btn'+(cls?' '+cls:''),td(k));a.href=at(i);a.setAttribute('aria-label',td(k)+': '+(i.vendor||i.id));return a};
  const more=(list,max,f)=>{if(list.length<=max)return null;const a=el('a','td-all',td('see_all',{n:list.length}));a.href='#/invoices?f='+f;return a};
  const folds=[];
  ${/* A sandbox company (28 Dec 2026): the one thing first stands on the stage of its first steps (./consoleStage.ts), its paper beside it. */""}
  const stand=(k,i,row,label,id,rest)=>{staged=tdStage({h:first===i&&i?td('try_h'):h,line:line===td('sub',{company:m.tenant.name||'',day:stampDay(now)})?'':line,k,i,row,label,way});if(id)staged.id=id;if(rest&&rest[0].childNodes.length)staged.append(el('div','sg-b',rest));out[out.indexOf(top)]=staged};
  const group=(id,k,list,f,row,word,open)=>{if(!list.length)return;const plain=(i)=>{const r=row(i);r.firstChild.remove();return r};
    if(Q.k===k){const lab=k==='sign'&&st(list[0])?td('need_h2'):null,rest=[el('div','td-list',list.slice(1,4).map(plain)),more(list,4,f)];if(on){stand(k,list[0],row(list[0]),lab,id,rest);return}
      const c=el('div','td-now',[tdSheet(k,list[0],row(list[0]),lab),...rest]);c.id=id;out.push(c);return}
    const c=el('div','td-list',[...list.slice(0,6).map(plain),more(list,6,f)]);c.id=id;const d=el('details','td-fold',[el('summary','',td(list.length===1?{f_open:'f_open1',f_newn:'f_new'}[word]||word:word,{n:tdN(list.length)})),c]);d.open=!!open;folds.push(d)};
  const atWords=(i)=>td('at_'+st(i),{why:stoppedWhy(((H&&H.stopped_by)||{})[i.id])}),bad=(i)=>TD_OFF.includes(st(i));
  const markOf=(i)=>bad(i)?tdMark('triangle-alert'):T[i.id]?tdSeal(T[i.id],st(i)==='no_channel'?'signed':'waiting'):tdMark('clock');
  const need=(i,right)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:st(i)?atWords(i):due(i),amt:maI(i),mark:markOf(i),right});
  ${/* Payments in a batch that waits are signed as that batch: one row for it, with its way in (./batchStep.ts). */""}
  const batched=(i)=>!!i.in_batch&&!st(i),asOne=batchRows(Q.sign.concat(Q.others).filter(batched),Q.may);if(asOne)out.push(...asOne);
  group('td-need','sign',Q.sign.filter((i)=>i!==first&&!batched(i)),'waiting_cfo',(i)=>need(i,st(i)==='guard'?(()=>{const a=link('look','sign',i);a.href='#/security';return a})():link(st(i)?'look':'sign','sign',i)),'f_sign');
  group('td-open','open',Q.others.filter((i)=>!batched(i)),'waiting_cfo',(i)=>need(i,st(i)==='guard'?el('span','st',td('waits',{who:td('own')})):el('span','st',td('waits',{who:td('cfo')}))),'f_open',!Q.k);
  group('td-signed','signed',wayRows(Q.out,(H&&H.stands)||{}),'waiting_cfo',(i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:st(i)==='signed'?due(i):td('at_'+st(i)),amt:maI(i),mark:T[i.id]&&st(i)==='signed'?tdSeal(T[i.id],'signed'):tdMark('clock'),right:el('span','st',td('on_'+st(i)))}),'f_on');
  if(box){const cc=claudeWork();cc.set(box.claude,items.length>0);cc.el.hidden=!box.claude;${/* Only what has something to say (27 Dec 2026: two of the four stood half empty beside holes): an odd one is as wide as the page. */""}
    const told=!!(box.time&&box.time.told),cards=[told?timeCard(box.time):null,box.claude?cc.el:null,H&&H.totals.alone+H.totals.signed?paidCard(H):null,H&&H.held.total?heldCard(H):null,told?null:timeCard(box.time)].filter(Boolean);later.push(el('div','td-fig',cards))}
  ${/* What was worked out already goes first (./consoleCase.ts), with its own sentence. */""}
  group('td-held','held',[...Q.held.filter(caseHead),...Q.held.filter((i)=>!caseHead(i))],'held',(i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:caseHead(i)||heldWhy(i),amt:maI(i),mark:i.status==='blocked'&&!ownChip(i)?tdMark('octagon-x','bad'):tdMark(ST_IC[i.status]||'triangle-alert'),right:link(caseHead(i)?'look':'why','',i)}),'f_heldn');
  group('td-new','fresh',Q.fresh,'open',(i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:td('new_p'),amt:maI(i),mark:tdMark('users'),right:link('new_b','',i)}),'f_newn');
  ${/* The company's own, checked: paid at its own bank (./consolePaidElsewhere.ts), never under "Held". */""}
  const mineToPay=over?[]:items.filter(ownPay);if(mineToPay.length){const c=el('div','card rows',mineToPay.slice(0,3).map((i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:due(i),amt:maI(i),mark:tdMark('circle-check'),right:(()=>{const a=el('a','btn',ouw('see'));a.href=at(i);a.setAttribute('aria-label',ouw('see')+': '+(i.vendor||i.id));return a})()})));c.id='td-own';
    out.push(tdLab(ouw('home_h'),mineToPay.length>3?td('see_all',{n:mineToPay.length}):null,'#/invoices?f=own'),c)}
  group('td-ready','ready',Q.ready.filter((i)=>i!==first),'ready',(i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:readyWhy(i)+(i.due_date?', '+nb(td('due',{day:dday(i.due_date)})):''),amt:maI(i),mark:tdMark('circle-check'),right:link('send','',i)}),'f_readyn');
  group('td-unsure','unsure',Q.unsure,'ready',(i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:td('at_unfinished'),amt:maI(i),mark:tdMark('triangle-alert'),right:link('look','',i)}),'f_unsure',!Q.k);
  ${/* What suppliers print for paying early (src/ap/printedDiscount.ts): what it saves and until when, the nearest day first. */""}
  const disc=over?[]:o.discounts||[];
  if(disc.length){const c=el('div','card rows',disc.slice(0,3).map((d)=>tdRow({name:String(d.vendor||d.id),href:at(d),sub:nb(td('disc_until',{day:dday(d.until)})),amt:ma(d.currency,d.keep),mark:tdMark('receipt'),right:link('look','',d)})));
    c.id='td-disc';later.push(tdLab(td('disc_h')),c)}
  const file=fileRows(items,over?{}:(H&&H.stands)||{});
  if(file.length){const c=el('div','card rows',file.slice(0,3).map((i)=>tdRow({name:String(i.vendor||i.id),href:at(i),sub:i.own_bank?obState(i.own_bank):obw('cooling'),amt:maI(i),mark:tdMark(i.own_bank?OB_IC[i.own_bank.state]:'clock'),right:(()=>{const a=el('a','btn',obw('open'));a.href=at(i);a.setAttribute('aria-label',obw('open')+': '+(i.vendor||i.id));return a})()})));c.id='td-file';
    out.push(tdLab(obw('home_h'),file.length>3?td('see_all',{n:file.length}):null,'#/invoices?f=bank_file'),c)}
  ${/* Nobody has anything to do: the newest payment is the sheet, stamped. */""}
  const lastPaid=!Q.k&&!first&&!off&&H&&H.paid[0];if(lastPaid&&!on)out.push(tdSheet('paid',lastPaid,null));
  if(on&&!staged){if(first){const a=el('a','btn',td('try_b'));a.href=at(first);stand(first.status==='ready'?'ready':'sign',first,el('div','',el('div','td-do',a)))}else stand(lastPaid?'paid':'none',lastPaid?{...lastPaid,vendor:lastPaid.payee,total:lastPaid.amount,...items.find((i)=>i.id===lastPaid.invoice_id)}:null)}
  ${/* The questions to suppliers that are open (i.asked, ./questions.ts), one closed line: an answer that came in, else who did not answer in time, else how many wait. */""}
  const asked=askedFold(Q.asked,at);if(asked)folds.unshift(asked);
  const fo=el('div','td-folds',folds);fo.hidden=!folds.length;if(folds.length||items.length)out.push(fo);if(items.length&&!over&&!off&&!m.demo)finderLine(fo);if(Q.ready.length&&!over&&!off&&!m.demo)paydayLine(fo);if(items.length&&!over&&!off&&!m.demo)nightLine(fo);
  ${/* After an update, once, under everything that is held or waits (./consoleNews.ts); not while payments are stopped. */""}
  const news=items.length&&!over&&!off?newsLine(m):null,last=[news].filter(Boolean);
  ${/* A colleague in a call asks for this person's key, now: right under the heading, before anything that waits (./askKey.ts). */""}
  if(!m.demo){const k=el('div','td-do');k.hidden=true;out.splice(out.indexOf(top)+1,0,k);askedKeyLine(k,top)}
  ${/* A pilot's first steps stand right under the heading until they are done: that is what they came for (27 Dec 2026). */""}
  if(way&&!on){const a=el('a','td-way',way);a.href='#/welcome';a.id='td-welcome';out.splice(out.indexOf(top)+1,0,a)}
  if(o.pilot&&o.pilot.pilot)(o.pilot.ended||o.pilot.warned?out:later).push(...pilotLines(o.pilot));
  if(!box&&H&&(H.totals.alone+H.totals.signed||H.held.total))later.push(el('div','td-fig',[paidCard(H),heldCard(H)]));
  if(H&&H.paid.length){const c=el('div','card rows',H.paid.map((p)=>tdRow({name:p.payee||p.invoice_id||p.id,href:p.invoice_id?'#/invoices/'+encodeURIComponent(p.invoice_id):null,
      sub:td(p.by==='alone'?'by_purser':p.signatures==='passkey,pq'?'by_signed_pq':'by_signed',{day:dday(p.at)}),amt:ma(p.currency,p.amount),mark:p.terms_sha256?tdSeal(p.terms_sha256,'signed',p.signatures):tdMark('circle-check'),right:el('span','st'+(p.settled?' ok':''),td(p.settled?'paid':'sent'))})));
    c.id='td-paid';later.push(tdLab(td(H.paid.every((p)=>p.settled)?'paid_h':'paid_sent_h'),td('all_pay'),'#/transactions'),c)}
  if(!box&&owner&&!m.demo&&CFG.tells&&!CFG.tells.email){const a=el('a','btn',td('off_mail_b'));a.href='#/connections?at=alerts';const c=el('div','card rows',[el('div','row-s',[el('div','',[el('b','',td('off_mail_h')),el('span','m',td('off_mail_p'))]),a])]);c.id='td-off';out.push(el('div','lab',''),c)}
  return {now:out,later,end:last}}
${/** The site's engraved ribbon (its card scene, src/ui/railScenes.ts), drawn here as 22 threads in its four inks: a picture, never a fact. */""}
function tdWave(){const P=Math.PI,N=22,steps=22,W=440,at=(u,f)=>122+62*(.24+.76*Math.sin(u*P*1.5+.5)**2)*Math.sin(u*4.8*P+f)*Math.cos(f*.5+u*2.4),e=1e-3,dx=W/steps;let d='';
  for(let n=0;n<N;n++){const f=n/N*2*P,sl=(i)=>(at(i/steps+e,f)-at(i/steps-e,f))/(2*e)/steps/3;d+='M-6 '+at(0,f).toFixed(1);
    for(let i=0;i<steps;i++){const a=at(i/steps,f),b=at((i+1)/steps,f);d+='c'+[dx/3,sl(i),2*dx/3,b-a-sl(i+1),dx,b-a].map((v)=>v.toFixed(1)).join(' ')}}
  const ink=pcEl('linearGradient',{id:'td-ink',gradientUnits:'userSpaceOnUse',x1:70,x2:410},['#1f3fd6','#1f3fd6','#7429cf','#cc1f73','#007f78'].map((c,i)=>pcEl('stop',{offset:i/4,'stop-color':c,'stop-opacity':i?1:0})));
  return pcEl('svg',{class:'td-wave',viewBox:'0 40 428 170','aria-hidden':'true',focusable:'false',preserveAspectRatio:'xMidYMid slice'},[pcEl('defs',{},ink),pcEl('path',{d,fill:'none',stroke:'url(#td-ink)','stroke-width':.9,'stroke-opacity':.62})])}
${/** The one thing first of a sandbox company: the heading, why it lies here and one button; its paper beside them. o.way: how far the first steps
   are. o.label: it was decided on and waits for something else, said in the row's own words; the paper then names no state. */""}
function tdStage(o){const {k,i,way}=o,st=sgStage('low words'),name=i?String(i.vendor||i.payee||i.id):'',paid=k==='paid',noted=k==='ready'&&readyWhy(i)!==td('n_ready'),link=o.row&&o.row.querySelector('.td-do .btn'),steps=way?'#/welcome':null;
  const why=!i?(way?way===wlw('line_h')?td('n_start'):way+'.':td('empty_p')):paid?name+', '+maI(i)+'. '+td(i.by==='alone'?'by_purser':i.signatures==='passkey,pq'?'by_signed_pq':'by_signed',{day:dday(i.at)})+'.':name+', '+maI(i)+'. '+(k==='held'?caseAll(i)||heldWhy(i)+(heldNext(i)?'. '+heldNext(i):''):noted?readyWhy(i):k==='fresh'?td('new_p'):k==='sign'?(o.label&&o.row.querySelector('.td-m .m')||{textContent:td('sh_sign')}).textContent:td('n_ready')).replace(/\.$/,'')+'.';
  const word=link?(k==='sign'&&link.textContent===td('sign')?td('sheet_sign'):link.textContent===td('send')?td('try_b'):link.textContent):'',go=link?sgGo(word,link.getAttribute('href'),'',k==='sign'&&!o.label?'scan-face':''):steps?sgGo(wlw('line_go'),steps,'td-welcome'):sgGo(td(i?'all_inv':'empty_b'),'#/invoices');if(link)go.setAttribute('aria-label',word+': '+name);
  st.show({h:o.h,bad:k==='held',kids:[el('p','',why),o.line?el('p','',o.line):null],go,quiet:link&&steps?sgAside(way,steps,'td-welcome'):null,sheet:sgSheet(i,{as:!i?'':k==='held'?'stop':k==='fresh'?'fresh':paid?(i.by==='alone'?'alone':i.settled?'signed':'way'):k==='sign'?(o.label?'':'sign'):noted?'off':'ok'}),id:i?i.id:'none'});
  return el('div','sg-page td-h td-now',st.el)}
${/** The one thing first, as a sheet of the family's paper with its ribbon: who, how
 *  much, why it lies here, and one button. A paid one carries the stamp. */""}
function tdSheet(k,i,row,label){const paid=k==='paid',name=String(paid?i.payee||i.invoice_id||i.id:i.vendor||i.id),href=paid?(i.invoice_id?'#/invoices/'+encodeURIComponent(i.invoice_id):null):'#/invoices/'+encodeURIComponent(i.id);
  ${/* What the sheet says is what stands in the ledger: paid only once the bank settled it, every check passed only when none noted anything. */""}
  const noted=k==='ready'&&readyWhy(i)!==td('n_ready'),sent=paid&&!i.settled,said=label||td(sent?'signed_h':noted?'ready_h':'sh_'+k),art=tdWave();
  const at=!paid&&k==='sign'&&row.querySelector('.td-m .m'),why=paid?td(i.by==='alone'?'by_purser':i.signatures==='passkey,pq'?'by_signed_pq':'by_signed',{day:dday(i.at)}):at?at.textContent:k==='held'?caseAll(i)||heldWhy(i)+(heldNext(i)?'. '+heldNext(i)+'.':'.'):k==='fresh'?td('new_p')+'.':noted?readyWhy(i)+'.':(i.due_date?nb(td('due',{day:dday(i.due_date)})):i.invoice_no||'');
  const go=paid?null:row.querySelector('.td-do .btn');if(go){go.className='td-go'+(k==='sign'?' sign':'');if(k==='sign'&&go.textContent===td('sign')){go.textContent=td('sheet_sign');go.setAttribute('aria-label',td('sheet_sign')+': '+name)}}
  const who=el(href?'a':'b','td-who',name);if(href)who.href=href;
  return el('section','td-sheet td-r k-'+k+(k==='held'&&caseHead(i)?' td-case':''),[art,el('h2','td-l',said),who,el('p','td-amt num',paid?ma(i.currency,i.amount):maI(i)),el('p','td-y',why),paid?el('span','td-stamp'+(sent?' sent':''),sent?td('sent'):[ic('check'),td('paid')]):go])}
${/* Paid per week: Purser alone below, signed by a person on top, on one scale with its amounts at the right. */""}
function paidCard(H){const T=H.totals,sum=T.alone_cents+T.signed_cents,sec=el('section','card td-c',[el('h2','k',td('c_paid'))]);
  if(!sum){sec.classList.add('td-none');sec.append(el('p','td-big','–'),el('p','m',td('c_none')));return sec}
  const C=H.currency,ws=H.weeks.map((w)=>({...w,s:w.alone_cents+w.signed_cents})),top=Math.max(...ws.map((w)=>w.s));
  ${/* The scale's step: 1, 2 or 5 times a power of ten, so that two to four lines stand under the highest week. */""}
  let step=Math.pow(10,Math.floor(Math.log10(top)));step=[step/5,step/2,step,step*2,step*5].find((x)=>top/x<=4)||step*5;const max=Math.max(top,step);
  const W=560,HH=212,L0=0,R=506,B=182,Y=(v)=>B-v/max*(B-14),bw=Math.min(40,(R-L0)/ws.length-16),X=(i)=>L0+(R-L0)/ws.length*(i+.5);
  const g=sv('svg',{viewBox:'0 0 '+W+' '+HH,class:'td-svg'}),no=(w)=>{const d=new Date(w+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+3);const y=new Date(Date.UTC(d.getUTCFullYear(),0,4));return 1+Math.round((d-y)/864e5/7-((3-(y.getUTCDay()+6)%7)/7))};
  for(let v=0;v<=max;v+=step)g.append(sv('line',{x1:L0,x2:R,y1:Y(v),y2:Y(v),class:'gl'}),sv('text',{x:W,y:Y(v)+4,'text-anchor':'end',class:'ax'},[document.createTextNode(cur(C)+gap(C)+kfmt(v).replace(/[.,]0(?=k)/,''))]));
  const box=(x,y,w,h,r,cls)=>sv('path',{d:'M'+x+' '+(y+h)+'V'+(y+r)+'Q'+x+' '+y+' '+(x+r)+' '+y+'H'+(x+w-r)+'Q'+(x+w)+' '+y+' '+(x+w)+' '+(y+r)+'V'+(y+h)+'Z',class:cls});
  ws.forEach((w,i)=>{const x=X(i)-bw/2,a=w.alone_cents/max*(B-14),s=w.signed_cents/max*(B-14),cut=a&&s?2:0,r=(h)=>Math.min(4,h);
    g.append(sv('g',{class:'col'},[a?box(x,B-a,bw,a,s?0:r(a),'s1'):null,s?box(x,B-a-s,bw,Math.max(s-cut,1),r(Math.max(s-cut,1)),'s2'):null]),sv('text',{x:X(i),y:HH-6,'text-anchor':'middle',class:'ax'},[document.createTextNode(String(no(w.week)))]))});
  chartA11y(g,td('c_paid')+': '+mc(C,sum),td('c_desc',{list:ws.map((w)=>dday(w.week)+' '+mc(C,w.alone_cents)+' + '+mc(C,w.signed_cents)).join('; ')}));
  chartPoint({root:g,n:ws.length,start:ws.length-1,at:(x)=>Math.max(0,Math.min(ws.length-1,Math.floor((svgX(g,W,x)-L0)/((R-L0)/ws.length)))),anchor:(i)=>svgAt(g,W,HH,X(i),Y(ws[i].s)),mark:(i)=>colMark(g,i),href:(i)=>txWeek(ws[i].week),
    tip:(i)=>({h:td('c_week')+' '+no(ws[i].week)+', '+dday(ws[i].week),rows:[{k:'k1',l:td('c_alone')+' ('+ws[i].alone+')',v:mc(C,ws[i].alone_cents)},{k:'k2',l:td('c_signed')+' ('+ws[i].signed+')',v:mc(C,ws[i].signed_cents)}]})});
  sec.append(el('p','td-big num',mc(C,sum)),g,el('p','td-lg',[el('span','k1',td('c_alone')),el('span','k2',td('c_signed'))]),
    chartTable([td('c_week'),td('c_alone'),td('c_signed'),td('c_total')],ws.map((w)=>[no(w.week)+', '+dday(w.week),mc(C,w.alone_cents)+' ('+w.alone+')',mc(C,w.signed_cents)+' ('+w.signed+')',mc(C,w.s)])));
  if(H.other_currencies.length)sec.append(el('p','m',td('c_other',{cur:H.other_currencies.join(', ')})));return sec}
${/* What the checks held, by reason: a row each with its count, so the bars need no table of their own. */""}
function heldCard(H){const h=H.held,sec=el('section','card td-c',[el('h2','k',td('c_held'))]);
  sec.append(el('p','td-big num',h.total===1?td('c_held1'):td('c_heldn',{n:h.total})));if(!h.total){sec.append(el('p','m',td('c_held0')));return sec}
  const by=new Map();for(const r of h.reasons){const k=TD_WHY[r.code]||'w_person';by.set(k,(by.get(k)||0)+r.count)}
  const rs=[...by].sort((a,b)=>b[1]-a[1]),shown=rs.slice(0,5);
  sec.append(el('ul','td-why',shown.map(([k,n])=>{const bar=el('i','');bar.style.width=(n/h.total*100).toFixed(1)+'%';return el('li','',[el('span','',td(k)),el('b','num',String(n)),el('span','td-bar',bar)])})),
    ${/* Said only when it adds something: that every one still waits is the page's own heading. */""}
    ...(h.waiting===h.total?[]:[el('p','m',h.waiting?h.waiting===1?td('c_wait1'):td('c_wait',{n:h.waiting}):td('c_wait0'))]));return sec}
const stampDay=(ms)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(ms));
${/* A pilot company's own line: where it stands, what ends when, the report; near and past the end, what happens next. */""}
${/** The last seven days, and after the end: one calm line at the top that leads to the closing page (./consoleClosing.ts); null before that. */""}
function pilotEndLine(p){const E=p&&p.pilot&&p.end;if(!E||E.phase==='running')return null;const day=(d)=>nb(stampDay(Date.parse(d+'T12:00:00Z'))),over=E.phase==='over';
  const h=over?E.closes_on?td(E.waits?'p_over_ask':'p_over',{close:day(E.closes_on)}):td('p_over_wait'):td({week:'p_n',day:'p_day',last:'p_last'}[E.phase],{n:E.days_left}),a=el('a','btn primary',td('p_next_b'));a.href='#/closing';a.id='td-closing';
  const c=el('div','card rows',[el('div','row-s',[el('div','',[el('b','',h),el('span','m',td(E.phase==='last'?'p_data':'p_next',{close:day(E.closes_on||E.ends_on)}))]),a])]);c.id='td-end';return c}
function pilotLines(p){const day=(d)=>stampDay(Date.parse(d+'T12:00:00Z'));const link=(k,href)=>{const a=el('a','btn',td(k));a.href=href;return a},say={day:day(p.ends_on),used:p.invoices.used,limit:p.invoices.limit};
  const rows=[el('div','row-s',[el('div','',p.ended==='days'?el('b','',td('p_sub_over',say)):[el('b','',p.end.days_left?td('p_left',{n:p.end.days_left}):td('p_left0')),el('span','m',td('p_sub',say)+(p.payment_max_cents?' '+td('p_max',{amt:mc('EUR',p.payment_max_cents)}):''))]),link('p_report',p.report)])];
  if(p.ended==='days'){if(p.receipt)rows.push(el('div','row-s',[el('div','',(()=>{const a=el('a','',td('p_receipt'));a.href=new URL(p.receipt).hash;return a})()),link('p_over_b','#/settings?at=set-data')]))}
  else if(p.ended==='invoices')rows.push(el('div','row-s',[el('div','',el('b','w1',[ic('triangle-alert'),' ',td('p_used',{limit:p.invoices.limit})])),link('p_next_b','#/closing')]));
  const c=el('div','card rows',rows);c.id='td-pilot';return [tdLab(td('p_h')),c]}
${/* The receipt of an ended pilot's deletion (GET /v1/pilot/deletion/{receipt}): open to whoever has its address; days only. */""}
async function deletedView(q){title(td('d_h'));const r=q.get('r')||'';const say=(k,v)=>siCard([el('h1','',td('d_h')),el('p','m',td(k,v))]);
  if(!/^[A-Za-z0-9]{20,64}$/.test(r))return say('d_none');
  try{const d=await api('/v1/pilot/deletion/'+r,{token:'-'});const day=(x)=>stampDay(Date.parse(x+'T12:00:00Z'));say('d_'+d.state,{closed:d.closed_on?day(d.closed_on):'',after:d.deletes_after?day(d.deletes_after):'',deleted:d.deleted_on?day(d.deleted_on):''})}
  catch(e){if(e.status===404)return say('d_none');throw e}}
`;
