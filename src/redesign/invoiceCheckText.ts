// The words of the free invoice check's two pages (/nl/factuur-check and /check, src/redesign/invoiceCheckPage.ts), each a true
// sentence about what the check does. The findings' own words are in src/check/findingWords.ts.
import { LIMITS, type Refusal } from "../check/read.js";
import { DIGIT_COUNTRIES } from "../check/ids.js";
import type { Counted } from "../check/check.js";
import { NOTHING, type Lang } from "../check/words.js";
import type { TYPED } from "../check/typed.js";

type Field = (typeof TYPED)[number];
export interface CheckText {
  title: string; description: string; h1: string; lead: string; photos: string; legal: string; pick: string; type: string; drop: string; example: string; exampleMark: string; privacy: string; noScript: string; busy: string;
  first: (n: number) => string; why: string; also: string; nothing: string; ahead: string; phone: string; counted: string; unseen: string; seen: string; unsummed: string; unrated: string; counts: Record<Counted, string>; rest: string; little: string; littleTyped: string; littleToo: string; older: string; layered: string; ask: { h: string; supplier: string; iban: string; which: string; another: string; total: string; open: string; subtotal: string; tax: string; rate: string; other: string; yes: string; skip: string; unread: string; choose: string; was: string; wasWhich: string; wasChoose: string }; chosen: string; back: string; compare: string; compareWith: string; compareWhy: string; again: string; print: string; checkedOn: string; lineOf: string; skipped: string; hiddenLines: string;
  form: { h: string; p: string; go: string; labels: Record<Field, string>; hints: Partial<Record<Field, string>>; wrong: string };
  refusals: Record<Refusal | "no_worker", string>;
  call: { h: string; p: string; print: string; rows: string[]; prefilled: Record<"supplier" | "no" | "total" | "iban", string>; rule: string };
  blind: { h: string; items: string[] }; how: { h: string; p: string[]; list: string[]; listHead: string }; paid: { h: string; p: string; report: string }; look: { h: string; vies: string; kvk: string };
  faq: { h: string; items: [string, string][] }; more: { p: string; a: string; pilot: string };
}
const MB = LIMITS.bytes / 1024 / 1024;

export const CHECK_TEXT: Record<Lang, CheckText> = {
  nl: {
    title: "Factuur controleren", description: "Twijfel je over een factuur? Controleer hem gratis in je browser: rekeningnummer, btw-nummer, optelling, vervaldatum en verborgen tekst. Het bestand blijft op je eigen apparaat.",
    h1: "Klopt deze factuur?", lead: "Leg hem hier neer. Je ziet binnen een paar tellen waar je naar moet kijken voor je betaalt.",
    photos: "Een PDF of e-factuur. Foto's en scans kunnen we niet lezen. Typ dan vier gegevens over: rekeningnummer, btw-nummer, factuurnummer en totaal.",
    legal: "Naar de privacypagina", pick: "Kies een factuur", type: "Of typ de gegevens over", drop: "Laat los om na te kijken", example: "Een verzonnen voorbeeld. De cijfers in de kantlijn horen bij wat we vonden.", exampleMark: "Voorbeeld",
    privacy: "Je factuur blijft op je eigen apparaat. Deze pagina stuurt hem nergens heen.",
    noScript: "Zonder JavaScript kan deze pagina je factuur niet lezen. Het terugbelformulier hieronder kun je wel afdrukken.", busy: "We lezen je factuur",
    first: (n) => `Betaal nog niet. Zoek eerst ${n === 1 ? "dit" : `deze ${n} dingen`} uit.`, why: "Waarom", also: "Kijk hier ook naar", nothing: NOTHING.nl, ahead: "Kijk dit zelf na.", phone: "Bel je leverancier op een nummer dat je al hebt.", counted: "Nagekeken:", unseen: "Dat is geen bewijs dat hij echt is. Een nieuw rekeningnummer kunnen we missen. Een eerdere factuur laat het zien.", seen: "Dat is geen bewijs dat hij echt is. Twijfel je? Bel je leverancier op een nummer dat je al hebt.", unsummed: "We hebben de bedragen niet nageteld.", unrated: "We rekenden niet na of de btw bij een tarief past.", counts: { iban: "rekeningnummer", country: "land van de rekening", vat: "btw-nummer", sum: "optelling", rate: "btw bij het tarief", dates: "datums" }, rest: "Laat de rest zien",
    little: "We konden dit niet als factuur lezen, dus we keken bijna niets na.", littleTyped: "Je vulde weinig in, dus we keken weinig na.", littleToo: "We konden maar een klein deel van deze factuur lezen. De rest keken we niet na.", older: "De eerdere factuur konden we er niet naast leggen. Wat hieronder staat gaat alleen over de eerste.",
    layered: "Deze PDF is een scan met tekst eronder. Wij lazen die tekst. Vergelijk hem met wat je ziet.",
    ask: { h: "Lazen we dit goed?", supplier: "Van wie is de factuur?", iban: "Rekeningnummer", which: "Naar welk rekeningnummer ga je betalen?", another: "Een ander nummer", total: "Totaal te betalen", open: "Tel de bedragen ook na", subtotal: "Subtotaal zonder btw", tax: "Btw", rate: "Btw-tarief in %, als er maar één is", other: "Extra kosten, of korting met een min", yes: "Ja, dat klopt", skip: "Sla deze vraag over", unread: "We konden het rekeningnummer niet lezen. Typ het hier over.", choose: "Kies eerst naar welk rekeningnummer je gaat betalen.", was: "Op je eerdere factuur staat deze rekening. Klopt dat?", wasWhich: "Naar welk rekeningnummer betaalde je die eerdere factuur?", wasChoose: "Vul eerst het rekeningnummer in, of sla dit over." }, chosen: "Je gaat betalen naar", back: "Terug naar de gegevens", compare: "Vergelijk met een eerdere factuur", compareWith: "Kies de eerdere factuur", compareWhy: "Kies een factuur van dezelfde leverancier die je al betaald hebt. We vergelijken het rekeningnummer, het factuurnummer en het bedrag.",
    again: "Kijk een andere factuur na", print: "Afdrukken", checkedOn: "Nagekeken op", lineOf: "Op de factuur:", skipped: "regels overgeslagen", hiddenLines: "Je factuur",
    form: { h: "Typ de gegevens over", p: "Vul in wat je hebt. Leeg laten mag.", go: "Kijk na", wrong: "Vul minstens een rekeningnummer, een btw-nummer of een totaal in.",
      labels: { supplier: "Leverancier", iban: "Rekeningnummer (IBAN)", holder: "Ten name van", vat: "Btw-nummer", kvk: "KvK-nummer", no: "Factuurnummer", date: "Factuurdatum", due: "Vervaldatum", subtotal: "Subtotaal zonder btw", tax: "Btw", rate: "Btw-tarief in %, als er maar één is", other: "Extra kosten, of korting met een min", total: "Totaal te betalen", words: "Opvallende zinnen op de factuur" },
      hints: { iban: "NL91 ABNA 0417 1643 00", vat: "NL123456782B01", kvk: "12345678", date: "24-12-2026", due: "23-01-2027", subtotal: "500,00", tax: "105,00", rate: "21", total: "605,00" } },
    refusals: {
      too_large: `Dit bestand is groter dan ${MB} MB. Zo groot is een factuur bijna nooit. Typ de gegevens over, dan kijken we daar naar.`,
      too_many_pages: `Deze PDF heeft meer dan ${LIMITS.pages} bladzijden. Bewaar alleen de factuur zelf als PDF en probeer die.`,
      too_big_inside: "Deze PDF pakt uit tot veel meer dan een factuur nodig heeft. We hebben hem niet geopend. Vraag de leverancier om een gewone PDF.",
      locked: "Er zit een wachtwoord op deze PDF. Open hem zelf, druk hem af als nieuwe PDF en probeer die. Of typ de gegevens over.",
      broken: "We kunnen dit bestand niet lezen. Het is misschien beschadigd. Typ de gegevens over, dan kijken we daar naar.",
      not_an_invoice_file: "Dit is geen PDF en geen e-factuur (XML). Bewaar de factuur als PDF, of typ de gegevens over.",
      photo: "Dit is een foto. We lezen geen tekst uit beeld. Typ de gegevens over, dan kijken we daar naar.",
      empty: "Dit bestand is leeg. Download het opnieuw, of typ de gegevens over.",
      scan: "Dit is een scan: een plaatje zonder tekst erin. We kunnen hem niet lezen. Typ de gegevens over, dan kijken we daar naar.",
      too_much_text: "Hier staat veel meer tekst in dan op een factuur. Bewaar alleen de factuur zelf als PDF en probeer die.",
      xml_refused: "Dit bestand is geen e-factuur die we kunnen lezen. We lezen UBL (Peppol) en KSeF. Heb je er een PDF van, probeer die dan.",
      too_slow: "Dit duurde te lang, dus we zijn gestopt. Typ de gegevens over, dan kijken we daar naar.",
      no_reader: "Ons deel dat PDF's leest is niet geladen. Dat ligt niet aan je bestand. Probeer het nog een keer, of typ de gegevens over.",
      no_worker: "Je browser laat deze controle niet toe. Probeer het in een andere browser, of gebruik het terugbelformulier hieronder.",
    },
    call: { h: "Bel terug, en schrijf op wie je sprak", p: "Dit is de controle die telt. Bel een nummer dat je al had: uit je eigen administratie, een oud contract of een eerdere factuur.", print: "Druk het formulier af",
      rows: ["Wie belde", "Datum en tijd", "Welk nummer is gebeld", "Waar komt dat nummer vandaan", "Wie bevestigde het (naam en functie)", "Welk rekeningnummer las die persoon op", "Wie keek er mee", "Handtekening"],
      prefilled: { supplier: "Leverancier", no: "Factuurnummer", total: "Bedrag", iban: "Rekeningnummer op de factuur" }, rule: "Bel nooit het nummer dat op deze factuur of in de e-mail erbij staat." },
    blind: { h: "Wat deze controle niet ziet", items: [
      "Een gehackte mailbox: een perfecte kopie, met alleen een ander rekeningnummer.",
      "Een nieuw rekeningnummer, als het oude er niet bij staat. Leg er een eerdere factuur naast.",
      "Van wie de rekening echt is. Dat weet alleen de bank.",
      "Of een nummer bij dit bedrijf hoort. We vragen het bij geen register na.",
      "Tekst in een plaatje, en niet elke manier om tekst te verbergen.",
      "Wat een zin bedoelt. Een zin over een nieuwe rekening, haast of niet bellen kunnen we missen of verkeerd begrijpen. Lees de factuur dus zelf.",
      "Of de regels samen het subtotaal zijn, en soms twee korte facturen op één bladzijde. Kijk dat zelf na.",
      "Of je dit hebt besteld, gekregen of al betaald." ] },
    how: { h: "Zo werkt deze controle", p: [
      "De factuurcontrole van Purser is gratis en werkt zonder account. Je kiest een PDF of een e-factuur (UBL), of je typt de gegevens over. Je browser leest het bestand zelf, vraagt of hij het goed las, en controleert het met vaste regels, zonder AI-model.",
      "Het bestand gaat niet naar Purser of iemand anders. De browser verbiedt deze pagina om verbinding te maken (connect-src 'none'). We zien niet welke factuur je nakijkt en niet wat eruit komt.",
      "De controle zegt nooit dat een factuur echt is. Ze telt en vergelijkt. Terugbellen op een nummer dat je al had blijft nodig." ],
      listHead: "Dit kijken we na", list: [
        "Rekeningnummer: kloppen de controlecijfers, uit welk land komt het, staat er meer dan één op, en op wiens naam.",
        `Btw-nummer en KvK-nummer: is de vorm goed. Bij btw-nummers uit ${DIGIT_COUNTRIES.length} landen, waaronder Nederland, België en Duitsland, ook de cijfers.`,
        "Bedragen, als jij ze bevestigt: zijn subtotaal en btw samen het totaal, en past de btw bij het tarief.", "Datums: ligt de vervaldatum na de factuurdatum, en is hij al voorbij.",
        "Tekst: verborgen tekst in de PDF, en een plaatje, vlak of notitie over de tekst. Zinnen die opvallen laten we zien, zonder oordeel.",
        "Soort: is het wel een factuur, of een aanbod, een herinnering of een creditnota.",
        "Met een eerdere factuur ernaast: is de rekening veranderd, en is dit dezelfde factuur nog een keer." ] },
    paid: { h: "Al betaald, en nu twijfel je?", p: "Bel meteen je bank, op het nummer op je bankpas of in je bankapp. Hoe eerder je belt, hoe meer kans dat het geld nog tegen te houden is. Bewaar de factuur en de e-mail.", report: "Meld het bij de Fraudehelpdesk" },
    look: { h: "Zelf opzoeken", vies: "Btw-nummer in VIES", kvk: "Bedrijf bij de KvK" },
    faq: { h: "Vragen", items: [
      ["Kan ik hiermee zien of een factuur echt is?", "Nee. Geen enkele controle van alleen het papier kan dat. Je ziet wat er niet klopt of wat opvalt. Of de factuur echt is, hoor je van de leverancier, op een nummer dat je al had."],
      ["Een leverancier heeft een nieuw rekeningnummer. Wat doe ik?", "Betaal nog niet. Bel de leverancier op een nummer uit je eigen administratie en laat het nieuwe nummer oplezen. Schrijf op wie het bevestigde."],
      ["Ik heb een factuur misschien dubbel. Hoe zie ik dat?", "Leg de eerdere factuur ernaast. We kijken of het factuurnummer en het bedrag hetzelfde zijn. Kijk ook in je bank of de eerste al betaald is."],
      ["Wordt mijn factuur ergens bewaard?", "Nee. Het bestand wordt in je eigen browser gelezen en niet verstuurd. Sluit je de pagina, dan is het weg."],
      ["Kan ik een foto of scan nakijken?", "Niet als bestand: we lezen geen tekst uit een plaatje. Je kunt de gegevens wel overtypen. Dan lopen dezelfde controles op rekeningnummer, btw-nummer, bedragen en datums."],
      ["Wat kost het?", "Niets. Je hebt geen account nodig en we vragen geen e-mailadres."],
      ["Wie maakt deze controle?", "Purser, software uit Nederland die leveranciersfacturen nakijkt en betalingen voorbereidt. Nog geen klanten, geen echt geld. Wie er juridisch achter zit, staat op de privacypagina."] ] },
    more: { p: "Purser is software die leveranciersfacturen leest en nakijkt voor er betaald wordt. De lijst controles is niet precies dezelfde als hier. Boven je limiet teken jij. Nu nog alleen met testgeld.", a: "Lees wat Purser doet", pilot: "Vraag een gratis pilot aan" },
  },
  en: {
    title: "Check an invoice", description: "Not sure about an invoice? Check it free in your browser: account number, VAT number, sums, due date and hidden text. The file stays on your own device.",
    h1: "Is this invoice right?", lead: "Put it down here. In a few seconds you see what to look at before you pay.",
    photos: "A PDF or e-invoice. We cannot read photos or scans. Type four fields instead: account number, VAT number, invoice number and total.",
    legal: "To the privacy page", pick: "Choose an invoice", type: "Or type the details", drop: "Let go to check it", example: "A made-up example. The numbers in the margin belong to what we found.", exampleMark: "Example",
    privacy: "Your invoice stays on your own device. This page sends it nowhere.",
    noScript: "Without JavaScript this page cannot read your invoice. You can still print the call-back form below.", busy: "Reading your invoice",
    first: (n) => `Do not pay yet. Sort out ${n === 1 ? "this" : `these ${n} things`} first.`, why: "Why", also: "Also look at this", nothing: NOTHING.en, ahead: "Check this yourself.", phone: "Call your supplier on a number you already have.", counted: "Checked:", unseen: "That is no proof that it is real. We can miss a new account number. An earlier invoice shows it.", seen: "That is no proof that it is real. In doubt? Call your supplier on a number you already have.", unsummed: "We did not add up the amounts.", unrated: "We did not check the VAT against a rate.", counts: { iban: "account number", country: "country of the account", vat: "VAT number", sum: "sum", rate: "VAT at its rate", dates: "dates" }, rest: "Show the rest",
    little: "We could not read this as an invoice, so we checked almost nothing.", littleTyped: "You filled in little, so we checked little.", littleToo: "We could read only a small part of this invoice. We did not check the rest.", older: "We could not lay the earlier invoice beside it. What stands below is about the first one only.",
    layered: "This PDF is a scan with text underneath. We read that text. Compare it with what you see.",
    ask: { h: "Did we read this right?", supplier: "Who is the invoice from?", iban: "Account number", which: "Which account are you going to pay to?", another: "Another number", total: "Total to pay", open: "Add up the amounts too", subtotal: "Subtotal without VAT", tax: "VAT", rate: "VAT rate in %, if there is only one", other: "Extra costs, or a discount with a minus", yes: "Yes, that is right", skip: "Skip this question", unread: "We could not read the account number. Type it over here.", choose: "First choose which account you are going to pay to.", was: "Your earlier invoice has this account. Is that right?", wasWhich: "Which account did you pay that earlier invoice to?", wasChoose: "Fill in the account number first, or skip this." }, chosen: "You are going to pay to", back: "Back to the details", compare: "Compare it with an earlier invoice", compareWith: "Choose the earlier invoice", compareWhy: "Choose an invoice from the same supplier that you already paid. We compare the account number, the invoice number and the amount.",
    again: "Check another invoice", print: "Print", checkedOn: "Checked on", lineOf: "On the invoice:", skipped: "lines left out", hiddenLines: "Your invoice",
    form: { h: "Type the details", p: "Fill in what you have. You may leave fields empty.", go: "Check it", wrong: "Fill in at least an account number, a VAT number or a total.",
      labels: { supplier: "Supplier", iban: "Account number (IBAN)", holder: "In the name of", vat: "VAT number", kvk: "Dutch trade register number (KvK)", no: "Invoice number", date: "Invoice date", due: "Due date", subtotal: "Subtotal without VAT", tax: "VAT", rate: "VAT rate in %, if there is only one", other: "Extra costs, or a discount with a minus", total: "Total to pay", words: "Sentences on the invoice that stand out" },
      hints: { iban: "NL91 ABNA 0417 1643 00", vat: "NL123456782B01", kvk: "12345678", date: "24-12-2026", due: "23-01-2027", subtotal: "500.00", tax: "105.00", rate: "21", total: "605.00" } },
    refusals: {
      too_large: `This file is larger than ${MB} MB. An invoice hardly ever is. Type the details and we look at those.`,
      too_many_pages: `This PDF has more than ${LIMITS.pages} pages. Save only the invoice itself as a PDF and try that.`,
      too_big_inside: "This PDF unpacks to far more than an invoice needs. We did not open it. Ask the supplier for an ordinary PDF.",
      locked: "This PDF has a password. Open it yourself, print it to a new PDF and try that. Or type the details.",
      broken: "We cannot read this file. It may be damaged. Type the details and we look at those.",
      not_an_invoice_file: "This is not a PDF and not an e-invoice (XML). Save the invoice as a PDF, or type the details.",
      photo: "This is a photo. We do not read text from a picture. Type the details and we look at those.",
      empty: "This file is empty. Download it again, or type the details.",
      scan: "This is a scan: a picture with no text in it. We cannot read it. Type the details and we look at those.",
      too_much_text: "This holds far more text than an invoice does. Save only the invoice itself as a PDF and try that.",
      xml_refused: "This file is not an e-invoice we can read. We read UBL (Peppol) and KSeF. If you have it as a PDF, try that.",
      too_slow: "This took too long, so we stopped. Type the details and we look at those.",
      no_reader: "Our part that reads PDFs did not load. That is not your file's fault. Try again, or type the details.",
      no_worker: "Your browser does not allow this check. Try another browser, or use the call-back form below.",
    },
    call: { h: "Call back, and write down who you spoke to", p: "This is the check that counts. Call a number you already had: from your own books, an old contract or an earlier invoice.", print: "Print the form",
      rows: ["Who called", "Date and time", "Which number was called", "Where that number came from", "Who confirmed it (name and role)", "Which account number that person read out", "Who looked along", "Signature"],
      prefilled: { supplier: "Supplier", no: "Invoice number", total: "Amount", iban: "Account number on the invoice" }, rule: "Never call the number on this invoice or in the e-mail it came with." },
    blind: { h: "What this check cannot see", items: [
      "A hacked mailbox: a perfect copy, with only another account number.",
      "A new account number, when the old one is not beside it. Lay an earlier invoice beside it.",
      "Whose account it really is. Only the bank knows.",
      "Whether a number belongs to this company. We ask no register.",
      "Text inside a picture, and not every way to hide text.",
      "What a sentence means. A sentence about a new account, pressure or not calling we can miss or take wrongly. So read the invoice yourself.",
      "Whether the lines make the subtotal, and at times two short invoices on one page. Look at those yourself.",
      "Whether you ordered this, received it or already paid it." ] },
    how: { h: "How this check works", p: [
      "Purser's invoice check is free and works without an account. You choose a PDF or an e-invoice (UBL), or type the details. Your browser reads the file itself, asks whether it read it right, and checks it with fixed rules, without an AI model.",
      "The file does not go to Purser or anyone else. The browser forbids this page to make a connection (connect-src 'none'). We do not see which invoice you check or what comes out.",
      "The check never says that an invoice is real. It counts and compares. Calling back on a number you already had stays necessary." ],
      listHead: "What we look at", list: [
        "Account number: do its check digits fit, which country is it from, is there more than one, and in whose name.",
        `VAT number and Dutch KvK number: is the form right. For VAT numbers from ${DIGIT_COUNTRIES.length} countries, the Netherlands, Belgium and Germany among them, the digits too.`,
        "Amounts, when you confirm them: do the subtotal and the VAT make the total, and does the VAT fit its rate.", "Dates: is the due date after the invoice date, and has it passed.",
        "Text: hidden text in the PDF, and a picture, shape or note over the text. Sentences that stand out we show, without a verdict.",
        "Kind: is it an invoice at all, or an offer, a reminder or a credit note.",
        "With an earlier invoice beside it: did the account change, and is this the same invoice again." ] },
    paid: { h: "Already paid, and now in doubt?", p: "Call your bank at once, on the number on your bank card or in your bank's app. The sooner you call, the better the chance the money can still be stopped. Keep the invoice and the e-mail.", report: "In the Netherlands, report it to the Fraudehelpdesk" },
    look: { h: "Look it up yourself", vies: "VAT number in VIES", kvk: "Dutch company at the KvK" },
    faq: { h: "Questions", items: [
      ["Can I see with this whether an invoice is real?", "No. No check of the paper alone can. You see what does not fit or stands out. Whether the invoice is real you hear from the supplier, on a number you already had."],
      ["A supplier has a new account number. What do I do?", "Do not pay yet. Call the supplier on a number from your own books and let them read the new number out. Write down who confirmed it."],
      ["I may have an invoice twice. How do I see that?", "Lay the earlier invoice beside it. We look whether the invoice number and the amount are the same. Also look in your bank whether the first was paid."],
      ["Is my invoice kept anywhere?", "No. The file is read in your own browser and not sent. When you close the page it is gone."],
      ["Can I check a photo or a scan?", "Not as a file: we do not read text from a picture. You can type the details. The same checks then run on the account number, VAT number, amounts and dates."],
      ["What does it cost?", "Nothing. You need no account and we ask for no e-mail address."],
      ["Who makes this check?", "Purser, software from the Netherlands that checks supplier invoices and prepares payments. No customers yet, no real money. Who is legally behind it: see the privacy page."] ] },
    more: { p: "Purser is software that reads and checks supplier invoices before anything is paid. Its list of checks is not exactly the one on this page. Above your limit, you sign. For now with test money only.", a: "Read what Purser does", pilot: "Ask for a free pilot" },
  },
};
