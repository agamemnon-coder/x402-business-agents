// What Purser says in Outlook, Word, Excel and PowerPoint, English and Dutch, in one place. SAYS: what the server answers the pane
// (./teamsOutlook.ts, ./officeAnswer.ts). PAGE: the pane's own words (./teamsPane.ts), which its script sets as text.
import type { Lang } from "./teamsWords.js";

const SAYS = {
  role: ["In Purser an owner or whoever handles the invoices hands them in, and a CFO signs. Forward this to one of them.", "In Purser levert een eigenaar of wie de facturen doet ze aan, en een CFO tekent. Stuur dit door naar een van hen."],
  not_invoice: ["Purser takes a PDF, a photo (JPEG or PNG) or an e-invoice (XML). This is none of them, so nothing was taken in.", "Purser neemt een pdf, een foto (JPEG of PNG) of een e-factuur (XML) aan. Dit is geen van drieën, dus er is niets ingelezen."],
  large: ["This file is larger than 15 MB. Nothing was taken in.", "Dit bestand is groter dan 15 MB. Er is niets ingelezen."],
  quota: ["Your company's invoices for this month are used, so nothing was taken in. Purser says when the count starts again.", "De facturen van je bedrijf voor deze maand zijn op, dus er is niets ingelezen. In Purser staat wanneer de telling opnieuw begint."],
  full: ["There is no room for more files, so nothing was taken in. Look in Purser what to do.", "Er is geen ruimte voor meer bestanden, dus er is niets ingelezen. Kijk in Purser wat je kunt doen."],
  no_more: ["Purser takes in no invoice for your company now. Purser itself says why.", "Purser neemt nu geen factuur aan voor je bedrijf. In Purser zelf staat waarom."],
  busy: ["Purser takes {n} files a minute. Wait a minute and send this one again.", "Purser neemt {n} bestanden per minuut aan. Wacht een minuut en stuur deze opnieuw."],
  day: ["Today's number of files is used. The rest can come in tomorrow, or in Purser itself.", "Het aantal bestanden voor vandaag is op. De rest kan morgen, of in Purser zelf."],
  mail_empty: ["There is no invoice in this mail.", "In deze mail zit geen factuur."],
  // The verdicts: the largest words on the pane.
  v_ready: ["Ready to pay.", "Klaar om te betalen."], v_waits: ["It waits for your passkey.", "Hij wacht op je passkey."], v_other: ["It waits for someone else.", "Hij wacht op iemand anders."], v_signed: ["Signed.", "Getekend."], v_paid: ["Paid.", "Betaald."], v_ended: ["Not to be paid.", "Wordt niet betaald."],
  v_look: ["Look at it first.", "Kijk er nog even naar."], v_new: ["A new supplier.", "Een nieuwe leverancier."], v_stop: ["Stopped.", "Tegengehouden."], v_not: ["This is no invoice.", "Dit is geen factuur."], v_credit: ["A credit note.", "Een creditnota."],
  s_there: ["This one was in Purser already. Nothing was added.", "Deze stond al in Purser. Er is niets toegevoegd."], s_look: ["It came in without a look at who sent it. Do that in Purser, and it goes on.", "Hij kwam binnen zonder dat je keek wie hem stuurde. Doe dat in Purser, dan gaat hij verder."],
  s_not: ["Purser keeps it, and nothing is paid for it.", "Purser bewaart hem, en er wordt niets voor betaald."], s_ok: ["All that Purser checks is right.", "Alles wat Purser controleert, klopt."],
  // Excel (./officeExcel.ts).
  x_same: ["Right", "Klopt"], x_unsure: ["Nothing found, but not all could be read", "Niets gevonden, maar niet alles was te lezen"], x_head: ["Supplier|Amount|Currency|Due|State|What to know|In Purser", "Leverancier|Bedrag|Valuta|Vervalt|Stand|Wat je moet weten|In Purser"], x_asof: ["As of {t}", "Stand van {t}"], x_more: ["{n} more are in Purser.", "In Purser staan er nog {n}."],
  t_look: ["Waits for a look", "Wacht op je blik"], t_not: ["No invoice", "Geen factuur"], t_credit: ["Credit note", "Creditnota"],
} as const satisfies Record<string, readonly [string, string]>;
export type OfficeWord = keyof typeof SAYS;
export const officeSay = (l: Lang, k: OfficeWord, o: Record<string, string | number> = {}): string => SAYS[k][l === "nl" ? 1 : 0].replace(/\{(\w+)\}/g, (_m, n: string) => String(o[n] ?? ""));

export const PAGE = {
  en: {
    title: "To Purser", busy: "One moment.", test_s: "Test money", again: "Try again", open: "Open Purser",
    // Before a press.
    h_doc: "Let Purser check this.", p_Word: "This document goes to Purser as a PDF.", p_PowerPoint: "This presentation goes to Purser as a PDF.", p_Excel: "The whole workbook goes to Purser as a PDF.",
    h_mail1: "One invoice in this mail.", h_mail: "{n} invoices in this mail.", h_mail0: "No invoice in this mail.", p_mail0: "Purser takes a PDF, a photo or an e-invoice (XML).", h_many: "{n} mails, one press.", p_many: "Purser takes out every invoice and checks them one by one.",
    others1: "One other attachment stays here.", others: "{n} other attachments stay here.", send: "To Purser", send_all: "All to Purser", pick: "Choose files", drop: "or drop a pile of invoices here", drop_mail: "or drop invoices or whole mails here", let_go: "Let go.",
    foot: "Nothing here can approve or pay. You sign in Purser, with your passkey. Use made-up invoices only.", foot_mail: "Purser gets the file, and what your mail server said about the sender. It does not get your mail.",
    // One paper.
    making: "Your document becomes a PDF.", coming: "It comes in.", more: "Another one", there: "Was in Purser already",
    // A pile.
    togo: "{n} to go.", togo1: "One to go.", waiting: "Purser takes {m} a minute. On in {s} s.", line: "The line is gone. Trying again.", stop: "Stop here", stopped_by: "You stopped it.",
    g_ready: "Ready", g_waits: "Waits for you", g_stopped: "Stopped", g_not: "No invoice", in1: "One is in.", inn: "{n} are in.", in0: "None came in.", st1: "One is stopped.", stn: "{n} are stopped.", left_h1: "One still has to go", left_h: "{n} still have to go", on: "Go on", all: "Look in Purser", look1: "One waits for a look from you: who sent it?", lookn: "{n} wait for a look from you: who sent them?", same: "The same file as {a}", same_bill: "The same invoice as {a}",
    old_h1: "One was left over.", old_h: "{n} were left over.", old: "These are not in yet. Drop them here again: what is in already never comes in twice.", old_ok: "Never mind",
    // What goes wrong.
    no_pdf_h: "No PDF from here.", no_pdf: "{app} gave no PDF, as it does not in a browser. Save this as a PDF there (File, Export) and drop it here.", file: "The file could not be read. Nothing was sent.", large: "Larger than 15 MB.", kind: "No PDF, photo or e-invoice.", office: "Open it in its own program and press To Purser there.", msg: "Classic Outlook hands this mail over in a form Purser cannot open. Drop its attachment.", empty: "No invoice attached.", lost: "No answer came.",
    tie_h: "Tie this account once.", tie: "Purser does not know yet whose Microsoft account this is. You tie it in Purser with your passkey, under Connections. Then open this pane again.", tie_b: "Tie it in Purser",
    shut_h: "Not from here.", token_h: "Who are you?", token: "{app} did not say. Sign in there with your work account and open this pane again.", token_web: "{app} did not say. In a browser it does so only for a file that is in SharePoint or OneDrive. Sign in with your work account and open this pane again.", away_h: "Purser cannot look now.", away: "Nothing was sent. Try it again, or open Purser.",
    // Excel.
    x_st: "Statement of account?", x_st_p: "Lay this sheet beside your books.", x_open: "What is open?", x_open_p: "Put it here, as a table.", x_again: "Refresh the table in this workbook.",
    x_reading: "Purser lays it beside your books.", x_put: "Mark it in my sheet", x_put_p: "One column beside the list, and nothing else.", x_gone: "Take it away again", x_put_h: "It is in your sheet.", x_back: "Back", x_empty_h: "This sheet is empty.", x_empty: "Open the sheet with the supplier's list and try again.", x_narrow_h: "Some cells show ####.", x_narrow: "Make those columns wider. Purser reads what you see.", x_no_h: "Excel did not do this.", x_no: "Nothing was changed. Is a cell being typed in, or the sheet protected?", x_full_h: "Something stands there.", x_full: "Choose an empty cell with room to the right and below. Purser writes over nothing.", x_there: "{n} open invoices.", x_there1: "One open invoice.", x_there0: "Nothing is open.", x_there_p: "They are in your sheet, from {at}.", x_refresh: "Refresh", x_rest: "And {n} more lines.",
    outside_h: "This page belongs in Office.", outside: "Press To Purser in Outlook, Word, Excel or PowerPoint. Or go to Purser itself.", unnamed: "File without a name",
  },
  nl: {
    title: "Naar Purser", busy: "Een ogenblik.", test_s: "Testgeld", again: "Probeer opnieuw", open: "Open Purser",
    h_doc: "Laat Purser dit nakijken.", p_Word: "Dit document gaat als pdf naar Purser.", p_PowerPoint: "Deze presentatie gaat als pdf naar Purser.", p_Excel: "De hele werkmap gaat als pdf naar Purser.",
    h_mail1: "Eén factuur in deze mail.", h_mail: "{n} facturen in deze mail.", h_mail0: "Geen factuur in deze mail.", p_mail0: "Purser neemt een pdf, een foto of een e-factuur (XML) aan.", h_many: "{n} mails, één druk.", p_many: "Purser haalt elke factuur eruit en controleert ze één voor één.",
    others1: "Eén andere bijlage blijft hier.", others: "{n} andere bijlagen blijven hier.", send: "Naar Purser", send_all: "Alles naar Purser", pick: "Kies bestanden", drop: "of sleep hier een stapel facturen heen", drop_mail: "of sleep facturen of hele mails hierheen", let_go: "Laat maar los.",
    foot: "Hier kan niemand goedkeuren of betalen. Je tekent in Purser, met je passkey. Gebruik alleen verzonnen facturen.", foot_mail: "Purser krijgt het bestand, en wat je mailserver over de afzender zei. Je mail krijgt het niet.",
    making: "Je document wordt een pdf.", coming: "Hij komt binnen.", more: "Nog een", there: "Stond al in Purser",
    togo: "Nog {n} te gaan.", togo1: "Nog één te gaan.", waiting: "Purser neemt er {m} per minuut. Verder over {s} s.", line: "De lijn is weg. Purser probeert het opnieuw.", stop: "Stop hier", stopped_by: "Je stopte zelf.",
    g_ready: "Klaar", g_waits: "Wacht op jou", g_stopped: "Tegengehouden", g_not: "Geen factuur", in1: "Eén binnen.", inn: "{n} binnen.", in0: "Niets binnen.", st1: "Eén tegengehouden.", stn: "{n} tegengehouden.", left_h1: "Eén moet nog", left_h: "{n} moeten nog", on: "Ga verder", all: "Bekijk in Purser", look1: "Eén wacht op je blik: wie stuurde hem?", lookn: "{n} wachten op je blik: wie stuurde ze?", same: "Hetzelfde bestand als {a}", same_bill: "Dezelfde factuur als {a}",
    old_h1: "Er bleef er één liggen.", old_h: "Er bleven er {n} liggen.", old: "Deze zijn nog niet binnen. Sleep ze opnieuw hierheen: wat al binnen is, komt nooit twee keer binnen.", old_ok: "Laat maar",
    no_pdf_h: "Hier komt geen pdf uit.", no_pdf: "{app} gaf geen pdf, zoals altijd in een browser. Bewaar dit daar als pdf (Bestand, Exporteren) en sleep hem hierheen.", file: "Het bestand was niet te lezen. Er is niets verstuurd.", large: "Groter dan 15 MB.", kind: "Geen pdf, foto of e-factuur.", office: "Open hem in zijn eigen programma en druk daar op Naar Purser.", msg: "De klassieke Outlook geeft deze mail in een vorm die Purser niet kan openen. Sleep de bijlage hierheen.", empty: "Geen factuur als bijlage.", lost: "Er kwam geen antwoord.",
    tie_h: "Koppel dit account één keer.", tie: "Purser weet nog niet van wie dit Microsoft-account is. Je koppelt het in Purser met je passkey, bij Koppelingen. Open daarna dit venster opnieuw.", tie_b: "Koppel in Purser",
    shut_h: "Niet vanaf hier.", token_h: "Wie ben je?", token: "{app} zei het niet. Log daar in met je werkaccount en open dit venster opnieuw.", token_web: "{app} zei het niet. In een browser doet het dat alleen bij een bestand dat in SharePoint of OneDrive staat. Log in met je werkaccount en open dit venster opnieuw.", away_h: "Purser kan nu niet kijken.", away: "Er is niets verstuurd. Probeer het opnieuw, of open Purser.",
    // Excel.
    x_st: "Rekeningoverzicht?", x_st_p: "Leg dit blad naast je boeken.", x_open: "Wat staat open?", x_open_p: "Zet het hier, als tabel.", x_again: "Ververs de tabel in deze werkmap.",
    x_reading: "Purser legt het naast je boeken.", x_put: "Zet het in mijn blad", x_put_p: "Eén kolom naast de lijst, en verder niets.", x_gone: "Haal het weer weg", x_put_h: "Het staat in je blad.", x_back: "Terug", x_empty_h: "Dit blad is leeg.", x_empty: "Open het blad met de lijst van de leverancier en probeer het opnieuw.", x_narrow_h: "Sommige cellen tonen ####.", x_narrow: "Maak die kolommen breder. Purser leest wat jij ziet.", x_no_h: "Excel deed dit niet.", x_no: "Er is niets veranderd. Wordt er in een cel getypt, of is het blad beveiligd?", x_full_h: "Daar staat al iets.", x_full: "Kies een lege cel met ruimte rechts en eronder. Purser schrijft nergens overheen.", x_there: "{n} open facturen.", x_there1: "Eén open factuur.", x_there0: "Er staat niets open.", x_there_p: "Ze staan in je blad, vanaf {at}.", x_refresh: "Ververs", x_rest: "En nog {n} regels.",
    outside_h: "Deze pagina hoort in Office.", outside: "Druk op Naar Purser in Outlook, Word, Excel of PowerPoint. Of ga naar Purser zelf.", unnamed: "Bestand zonder naam",
  },
} as const satisfies Record<Lang, Record<string, string>>;
