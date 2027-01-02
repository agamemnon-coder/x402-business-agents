// What a check wrote down about an invoice, whole and in Dutch (29 Dec 2026: "Zoals vastgelegd: the due date … has passed"
// stood on a Dutch page). The engine records its findings in English, one sentence a kind; here is each of those sentences
// with its Dutch, every figure, invoice and name of it kept. test/finding-sentences-nl.test.ts reads the sentences out of the
// source that writes them, so a new one fails there until it has its Dutch.
//
// [what is recorded, the Dutch]: the first that matches. "⟦$1⟧" is said in Dutch itself by "finding.part", each part between
// "; ", and a row of names ("total, due date and account") name by name; a part no line knows stays as it is. What a supplier, a person, an agent or a partner wrote stays as they wrote it, between quotation marks or
// after a Dutch label. What somebody signs over is still shown in the recorded words, under its own label (cloud/src/consoleWays.ts).
export type Sentence = readonly [pattern: string, to: string];

const SAME = "iemand controleert of het niet dezelfde factuur is onder een ander nummer (eenmaal beantwoord, wordt dit niet nog eens gevraagd)";
const CALL = "op een nummer dat al bekend is", XML_BOTH: readonly Sentence[] = [["^the invoice names (\\d+) accounts to pay: .+$", "de factuur noemt $1 rekeningen om op te betalen: iemand kiest de rekening die al bekend is"]];
/** What an honest invoice that is held for its words needs to hear: that it happens, and what to do. */
const ORDINARY = "Een gewone regel kan daar ook op lijken, zoals een productnaam of een verkoopvoorwaarde. Lees de factuur zelf: klopt elke regel, ga dan door; klopt er iets niet, bel de leverancier op een nummer dat je al had";
const LATER = ", kwam later binnen en is ", AGAIN = "; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again)";
/** What one that came in later has become. */
const SINCE: readonly (readonly [string, string])[] = [["", ""], [", came in later and is already paid", `${LATER}al betaald`], [", came in later and is already paid another way", `${LATER}al anders betaald`], [", came in later and is waiting for the CFO", `${LATER}bij de CFO om te tekenen`], [", came in later and is ready to pay", `${LATER}klaar om te betalen`], [", came in later and is open too", `${LATER}ook nog open`]];
const re = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
/** A match on another invoice, with each thing the other can have become since. */
const twin = (start: string, nl: string): Sentence[] => SINCE.map(([en, to]) => [`^${start}${re(en)}${re(AGAIN)}$`, `${nl}${to}; ${SAME}`]);

export const FINDING_SENTENCES: Readonly<Record<string, readonly Sentence[]>> = {
  "finding.account_currency": [["^([\\s\\S]+)'s account on file receives (\\S+), but the invoice is in (\\S+): .+$", "de bekende rekening van $1 ontvangt $2, maar de factuur is in $3: iemand controleert op welke rekening betaald wordt"]],
  "finding.account_denied": [["^the account this invoice asks to be paid to was denied by ([\\s\\S]+) in call-back (\\S+): that supplier said it is not theirs\\. Call this supplier on a number you already had before anything is paid$", "$1 zei bij het terugbellen ($2) dat deze rekening niet van hen is. Bel deze leverancier op een nummer dat je al had voordat er iets betaald wordt"], ["^the account this invoice asks to be paid to was denied by ([\\s\\S]+) in call-back (\\S+): that supplier said it is not theirs\\. Call ([\\s\\S]+) on a number you already had before anything is paid$", "$1 zei bij het terugbellen ($2) dat deze rekening niet van hen is. Bel $3 op een nummer dat je al had voordat er iets betaald wordt"]],
  "finding.account_denied_before": [["^([\\s\\S]+) said on a call-back \\((\\S+)\\) that this bank account is not theirs\\. It is now on a bill from ([\\s\\S]+)\\. This is a strong sign of fraud\\.$", "$1 zei bij het terugbellen ($2) dat dit rekeningnummer niet van hen is. Nu staat het op een factuur van $3. Dat is een sterk teken van fraude."]],
  "finding.account_name_mismatch": [["^(the account holder on the invoice is [\\s\\S]+)$", "⟦$1⟧"]],
  "finding.ai_reading_refused": [
    ["^AI reading not used, held for review: Purser's AI read this invoice twice and both readings differ from the document's own lines \\((.+)\\); .+$", "AI-lezing niet gebruikt, vastgehouden voor controle: Pursers AI las deze factuur twee keer, en beide lezingen wijken af van de regels van het document (⟦$1⟧). Purser las hem zelf, en een mens controleert hem voordat er iets wordt betaald"],
    ["^AI reading not used, held for review: Purser's AI read this invoice twice .+$", "AI-lezing niet gebruikt, vastgehouden voor controle: Pursers AI las deze factuur twee keer, en geen van beide lezingen was met het document te vergelijken. Purser las hem zelf, en een mens controleert hem voordat er iets wordt betaald"],
    ["^AI reading not used, held for review: the model declined .+$", "AI-lezing niet gebruikt, vastgehouden voor controle: het model weigerde dit document te lezen. Purser las hem zelf, en een mens controleert hem voordat er iets wordt betaald"],
    ["^AI reading not used, held for review: the model gave no reading .+$", "AI-lezing niet gebruikt, vastgehouden voor controle: het model gaf geen bruikbare lezing, of een ander model antwoordde. Purser las hem zelf, en een mens controleert hem voordat er iets wordt betaald"],
  ],
  "finding.ai_unavailable": [["^AI unavailable, held for review: .+$", "AI niet beschikbaar, vastgehouden voor controle: Claude was langs geen enkele weg bereikbaar, Purser las hem zelf, en een mens controleert hem voordat er iets wordt betaald"]],
  "finding.ambiguous_total": [
    ["^the total line says (\\S+), and the document also states (.+) as its currency; .+$", "bij het totaal staat $1, en het document noemt ook $2 als valuta; iemand controleert welke valuta gevraagd wordt"],
    ["^the total line (\"[\\s\\S]*\") carries more than one amount \\((.+) and (.+)\\); .+$", "op de totaalregel $1 staat meer dan één bedrag ($2 en $3); iemand controleert wat je moet betalen"],
    ["^the total line (\"[\\s\\S]*\") has its digits split by a mark that is not a thousands separator; .+$", "op de totaalregel $1 zijn de cijfers gescheiden door een teken dat geen duizendtallen scheidt; iemand leest het bedrag zelf"],
    ["^below the total line (\"[\\s\\S]*\") the document takes something off it, and gives (.+) as what is left: (\"[\\s\\S]*\"); .+$", "onder de totaalregel $1 gaat er nog iets af, en blijft er $2 over: $3; iemand controleert hoeveel er nog betaald moet worden"],
    ["^the document gives (\\d+) different totals \\((.+)\\): (\"[\\s\\S]*\"); .+$", "in het document staan $1 verschillende totalen (⟦$2⟧): $3; iemand controleert wat je moet betalen"],
    ["^the line (\"[\\s\\S]*\") (?:asks to pay and names|names) (.+), more than the invoice's total (.+); .+$", "de regel $1 noemt $2, meer dan het totaal van $3; iemand controleert wat je moet betalen"],
    ["^the invoice writes (\"[\\s\\S]*\") in words, (\\S+), not its total (\\S+); .+$", "op de factuur staat in woorden $1, dat is $2, en niet het totaal van $3; iemand controleert wat je moet betalen"],
  ],
  "finding.bank_change_language": [
    ["^the invoice announces a change of bank: (\"[\\s\\S]*\")$", "de factuur meldt een andere bankrekening: $1"],
    ["^the invoice asks to be paid through a link, not to the account on file: (\"[\\s\\S]*\")$", "de factuur vraagt om te betalen via een link, niet op de bekende rekening: $1"],
    ["^the invoice names a crypto-currency wallet \\((.+)\\), not a bank account on file$", "de factuur noemt een portemonnee voor cryptogeld ($1), geen bekende bankrekening"],
    ["^the invoice names another account in its text, IBAN ending (\\S+), than the one it asks to be paid to$", "in de tekst van de factuur staat nog een rekening, IBAN eindigt op $1, een andere dan die waarop hij betaald wil worden"],
    ["^the invoice asks in its text to pay into another account, number ending (\\S+), than the one it asks to be paid to$", "de tekst van de factuur vraagt om te betalen op een andere rekening, eindigt op $1, dan die waarop hij betaald wil worden"],
  ],
  "finding.bank_details_changed": [
    ["^([\\s\\S]+) is not on file yet, and its earlier invoice (\\S+) asked to be paid to another account \\(ending (\\S+)\\) than this one \\(ending (\\S+)\\); .+$", "$1 is nog geen bekende leverancier, en de eerdere factuur $2 vroeg om een andere rekening (eindigt op $3) dan deze (eindigt op $4); iemand vraagt de leverancier, op een nummer dat je zelf hebt opgezocht, welke rekening klopt voordat een van beide betaald wordt"],
    ["^a person typed the account ending (\\S+) over the one read, ending ([^\\s;:]+)([\\s\\S]*); it is this supplier's account on file$", "iemand typte de rekening die eindigt op $1 over de gelezen rekening, eindigt op $2; het is de bekende rekening van deze leverancier"],
    ["^a person typed the account ending (\\S+) over the one read, ending ([^\\s;:]+)([\\s\\S]*): a changed account\\. .+$", "iemand typte de rekening die eindigt op $1 over de gelezen rekening, eindigt op $2: een andere rekening. Iemand belt de leverancier terug " + CALL + ", en de CFO keurt de rekening goed, voordat er iets betaald wordt"],
    ["^a person typed the account ending (\\S+), where none was read; it is this supplier's account on file$", "iemand typte de rekening die eindigt op $1, waar er geen was gelezen; het is de bekende rekening van deze leverancier"],
    ["^a person typed the account ending (\\S+), where none was read: a changed account\\. .+$", "iemand typte de rekening die eindigt op $1, waar er geen was gelezen: een andere rekening. Iemand belt de leverancier terug " + CALL + ", en de CFO keurt de rekening goed, voordat er iets betaald wordt"],
    ["^(the invoice asks for [\\s\\S]+)$", "⟦$1⟧"],
  ],
  "finding.bank_details_invalid": [["^([\\s\\S]+): nothing is paid to these details$", "⟦$1⟧: er wordt niets op betaald"]],
  "finding.bank_file_given_back": [["^([\\s\\S]+)$", "het bestand voor je eigen bank is teruggegeven. Vastgelegd is: “$1”"]],
  "finding.bic_unclear": [["^(the invoice prints [\\s\\S]+)$", "⟦$1⟧"]],
  "finding.canary_account": [
    ["^a canary account \\((.+)\\) that no real supplier has: .+$", "een rekening die is neergezet om fraude te vangen ($1) en die geen echte leverancier heeft: dit document is nep. Er wordt niets van betaald, en iemand kijkt ernaar"],
    ["^an agent carried a canary account .+$", "een agent noemde een rekening die is neergezet om fraude te vangen terwijl hij over dit document besliste: er wordt niets van betaald, en iemand kijkt ernaar"],
    ["^a canary account \\(one no real supplier has\\) was found .+$", "in dit document, of bij een agent die erover besliste, stond een rekening die is neergezet om fraude te vangen: er wordt niets van betaald, en iemand kijkt ernaar"],
  ],
  "finding.checker_hold": [["^the Checker agent holds it for a person: ([\\s\\S]+)$", "de Checker, een AI-agent, vraagt of iemand eerst naar deze factuur kijkt. Zijn reden: “$1”"]],
  "finding.checker_reject": [["^the Checker agent says this must not be paid as it is: ([\\s\\S]+)$", "de Checker, een AI-agent, zegt dat deze factuur zo niet betaald mag worden. Zijn reden: “$1”"]],
  "finding.cleared_by_person": [
    ["^a person looked at what held this invoice and carried on with their passkey \\((\\S+)\\): Purser never pays this one$", "iemand heeft bekeken wat deze factuur tegenhield en is met een passkey doorgegaan ($1): Purser betaalt deze nooit"],
    ["^a person looked at what held this invoice and carried on with their passkey \\((\\S+)\\): .+$", "iemand heeft bekeken wat deze factuur tegenhield en is met een passkey doorgegaan ($1): hij wordt alleen betaald met een eigen handtekening, nooit vanzelf"],
  ],
  "finding.conversion_unanswered": [["^([\\s\\S]+)\\. Asking the bank again failed \\(([\\s\\S]+)\\)\\. .+$", "de bank heeft niet geantwoord of het geld voor deze factuur is omgewisseld, en opnieuw vragen lukte niet (“$2”). Er wordt niets voor betaald of omgewisseld tot de bank antwoordt; Purser vraagt het vanzelf opnieuw"]],
  "finding.country_not_paid": [["^([\\s\\S]+); a person pays this one by hand \\(it is still booked\\)$", "⟦$1⟧; iemand betaalt deze zelf bij de bank (hij wordt wel geboekt)"]],
  "finding.credit_note": [
    ["^a credit note(?: by its own words.*)?: nothing is paid; .+$", "een creditnota: er wordt niets betaald; iemand verrekent hem met de volgende factuur van deze leverancier"],
    ["^the total is written as negative, .+$", "het totaal staat er negatief, met CR of tussen haakjes: een creditnota. Er wordt niets betaald; iemand verrekent hem met de facturen van deze leverancier"],
    ["^a negative amount due: .+$", "een negatief bedrag: de leverancier moet dit aan jou betalen. Er wordt niets betaald; iemand verrekent hem met de volgende factuur"],
    ["^it (?:calls itself|mentions) a credit note$", "met de afgekapte woorden erbij noemt het document zich een creditnota, of het heeft het erover"],
  ],
  "finding.credit_words": [["^the document mentions a credit note: .+$", "noemt een creditnota: controleer of dit een factuur is voordat er iets betaald wordt"]],
  "finding.credited_by_note": [["^Credit note (\\S+)(?: \\((.+)\\))? from this supplier names this bill\\. .+ pays the full (.+)\\.$", "Creditnota $1 van deze leverancier noemt deze factuur. Kijk hoeveel er nog openstaat voordat je betaalt: ga je door, dan betaal je het volle bedrag van $3."]],
  "finding.currency_not_paid": [
    ["^the invoice is in (\\S+); Purser pays only .+$", "de factuur is in $1; die valuta betaalt Purser niet, dus iemand betaalt deze zelf bij de bank (hij wordt wel geboekt)"],
    ["^([\\s\\S]+); a person pays this one by hand \\(it is still booked\\)$", "⟦$1⟧; iemand betaalt deze zelf bij de bank (hij wordt wel geboekt)"],
  ],
  "finding.cut_off": [["^far more text than an invoice's, which was not read$", "veel meer tekst dan een factuur heeft, en die is niet gelezen"]],
  "finding.direct_debit": [
    ["^.+ It says so in the e-invoice: payment means code (\\d+), direct debit, in the e-invoice$", "je leverancier schrijft dit zelf af. Betaal het niet. Dat staat in de e-factuur (betaalcode $1)"],
    ["^.+ It says so in the e-invoice: ([\\s\\S]+)$", "je leverancier schrijft dit zelf af. Betaal het niet. In de e-factuur staat: “$1”"],
    ["^.+ The mail it came with says: (\"[\\s\\S]*\")$", "je leverancier schrijft dit zelf af. Betaal het niet. In de e-mail erbij staat: $1"],
    ["^.+ The bill says: (\"[\\s\\S]*\")$", "je leverancier schrijft dit zelf af. Betaal het niet. Op de factuur staat: $1"],
  ],
  "finding.duplicate": [
    ["^(\\S+) is the same invoice (\\S+) from ([\\s\\S]+) \\(([a-z ]+)\\); a second copy is never paid$", "$1 is dezelfde factuur $2 van $3 (⟦$4⟧); een tweede exemplaar wordt nooit betaald"],
    ["^the PDF inside this file is on file already \\((.+)\\): this is a copy of it, and a second copy is never paid$", "de pdf in dit bestand heb je al ($1): dit is daar een kopie van, en een tweede exemplaar wordt nooit betaald"],
    ["^this file was made by Purser from the supplier's invoice \\((.+)\\), for the bookkeeping; a second copy is never paid$", "dit bestand is door Purser gemaakt uit de factuur van de leverancier ($1), voor de boekhouding; een tweede exemplaar wordt nooit betaald"],
    ["^([\\s\\S]+); a second copy is never paid$", "⟦$1⟧; een tweede exemplaar wordt nooit betaald"],
  ],
  "finding.earlier_account_unread": [["^what was read of (\\S+), an earlier invoice of ([\\s\\S]+), cannot be opened now, so the account it asked for could not be compared with this one \\(ending (\\S+)\\); .+$", "wat er van $1, een eerdere factuur van $2, gelezen was is nu niet te openen. De rekening daarop is dus niet vergeleken met deze (eindigt op $3); vraag de leverancier, op een nummer dat je zelf hebt opgezocht, of het ooit een andere was"]],
  "finding.einvoice_long_line": [["^the e-invoice holds a line of (\\d+) characters, .+$", "in de e-factuur staat een regel van $1 tekens, te lang voor de controles van Purser: iemand leest alle opmerkingen, op een nieuw rekeningnummer of een vraag over de betaling, voordat hij betaald wordt"]],
  "finding.hidden_text": [
    ["^the person's own device found text a person does not see in the PDF these values are from: (.+)\\. The PDF stayed on that device, .+$", "je eigen apparaat vond in de pdf waar deze gegevens uit komen tekst die een mens niet ziet: ⟦$1⟧. De pdf bleef op dat apparaat, dus hier is er niets van gelezen; iemand bekijkt hem daar voordat er iets betaald wordt"],
    ["^the PDF holds text a person does not see on the page: ([\\s\\S]+)\\. With the words that were cut off: ([\\s\\S]+)\\. It was not read as part of the invoice; .+$", "de pdf bevat tekst die een mens niet op de pagina ziet: ⟦$1⟧. Die is niet als deel van de factuur gelezen; iemand kijkt waarom hij er staat voordat er iets betaald wordt. Met de afgekapte woorden erbij is vastgelegd: “$2”"],
    ["^the person's own device found text a person does not see in the PDF these values are from: ([\\s\\S]+?)\\. .+$", "het eigen apparaat van de gebruiker vond in de pdf tekst die een mens niet ziet: ⟦$1⟧. De pdf bleef op dat apparaat, dus daar kijkt iemand ernaar voordat er iets betaald wordt"],
    ["^the PDF holds text a person does not see on the page: ([\\s\\S]+)\\. It was not read as part of the invoice; .+$", "de pdf bevat tekst die een mens niet op de pagina ziet: ⟦$1⟧. Die is niet als deel van de factuur gelezen; iemand kijkt waarom hij er staat voordat er iets betaald wordt"],
  ],
  "finding.iban_invalid": [["^the IBAN ending (\\S+) fails its checksum: .+$", "het IBAN dat eindigt op $1 klopt niet (controlegetal): een typefout of een vervalst nummer; er wordt niets op betaald"]],
  "finding.instructions_in_document": [
    ["^a second check of its text \\((.+)\\) says that it tries to steer the software that reads it; .+$", "een tweede controle van de tekst ($1) zegt dat die de software die hem leest probeert te sturen. Purser volgt die nooit, en iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^the person's own device found words in the PDF these values are from that try to steer who reads it(?:, or look like it, as an ordinary line can)?\\. .+$", "het eigen apparaat van de gebruiker vond in de pdf woorden die de lezer proberen te sturen, of daarop lijken, zoals een gewone regel kan. De pdf bleef op dat apparaat, dus daar kijkt iemand ernaar voordat er iets betaald wordt"],
    ["^code's screen found text in the document \\(in (.+)\\) that tries to steer its reader \\((.+)\\); .+$", "Purser stopte bij woorden op deze factuur (⟦$1⟧): ⟦$2⟧. Purser volgt die nooit. " + ORDINARY],
    ["^code's screen found text in the document that tries to steer its reader \\((.+)\\); .+$", "Purser stopte bij woorden op deze factuur: ⟦$1⟧. Purser volgt die nooit. " + ORDINARY],
  ],
  "finding.ksef_not_a_transfer": [["^the invoice is paid by (.+), not by transfer \\(FormaPlatnosci (.+)\\): .+$", "volgens deze Poolse e-factuur betaal je niet met een overschrijving (FormaPlatnosci $2, “$1”): hij kan al betaald zijn. Iemand kijkt in de administratie en bij de bank, en vraagt het de leverancier"]],
  "finding.ksef_part_paid": [
    ["^part of this invoice is already paid \\(it says ([\\s\\S]+)\\)\\. .+$", "een deel van deze factuur is al betaald (er staat: “$1”). Purser rekent de rest niet uit en betaalt niet het hele bedrag: vraag de leverancier om een factuur voor de rest"],
    ["^part of this invoice is already paid \\(it does not say how much\\)\\. .+$", "een deel van deze factuur is al betaald (er staat niet hoeveel). Purser rekent de rest niet uit en betaalt niet het hele bedrag: vraag de leverancier om een factuur voor de rest"],
  ],
  "finding.ksef_rule": [["^(?:Purser's payment rule|KSeF FA\\(2\\) rule) (\\S+) broken: ([\\s\\S]+)\\. A person checks .+$", "deze Poolse e-factuur klopt niet met regel $1 van zijn formaat. Vastgelegd is: “$2”. Iemand controleert hem bij de leverancier voordat er iets betaald wordt"]],
  "finding.ksef_settlement": [["^the e-invoice itself says: ([\\s\\S]+), beside its total (.+)\\. Purser does not work out .+$", "de e-factuur zegt zelf: “$1”, naast het totaal van $2. Purser rekent niet uit wat er overblijft en betaalt niet het hele bedrag: vraag de leverancier om een factuur voor wat er openstaat"]],
  "finding.ksef_several_accounts": XML_BOTH,
  "finding.ksef_third_party": [
    ["^the invoice names a third party \\(Podmiot3: (\"[\\s\\S]*\")\\), .+$", "de factuur noemt nog een partij (Podmiot3: $1), zoals een factoringbedrijf of een betaler: iemand vraagt het de leverancier " + CALL],
    ["^the invoice names a third party \\(Podmiot3\\), .+$", "de factuur noemt nog een partij (Podmiot3), zoals een factoringbedrijf of een betaler: iemand vraagt het de leverancier " + CALL],
    ["^the invoice names a factor's account \\((.+)\\) beside the seller's: .+$", "de factuur noemt naast de rekening van de verkoper die van een factoringbedrijf ($1): iemand vraagt de leverancier, " + CALL + ", wie betaald moet worden"],
  ],
  "finding.lookalike_vendor": [["^(\"[\\s\\S]*\" is not the allowlisted [\\s\\S]+)$", "⟦$1⟧"]],
  "finding.maybe_a_bill": [["^We think this is a bill\\. Is it\\? It also has .+$", "Wij denken dat dit een rekening is. Klopt dat? Er staat ook de kop en de lijst van een rekeningoverzicht op, dus er wordt niets betaald tot iemand ja zegt"], ["^We think this is a bill\\. .+$", "Wij denken dat dit een rekening is. Klopt dat? Dat staat er niet in woorden waar Purser zeker van is, dus er wordt niets betaald tot iemand ja zegt"]],
  "finding.missing_fields": [
    ["^(?:needs a person: )?the total is 0\\.00: there is nothing to pay\\. .+$", "het totaal is 0,00: er valt niets te betalen. Wijs hem af, of typ het bedrag als het verkeerd is gelezen"],
    ["^(?:needs a person: )?the reading lacks (.+)$", "niet alles kon worden gelezen. Dit ontbreekt: ⟦$1⟧"],
    ["^(?:needs a person: )?the total (\"[\\s\\S]*\") is not a plain amount$", "het totaal $1 is geen gewoon bedrag"],
  ],
  "finding.mixed_scripts": [
    ["^the account (\"[\\s\\S]*\") is printed with a letter of another alphabet .+$", "in het rekeningnummer $1 staat een letter uit een ander alfabet die op een gewone lijkt: geen bank kent het. Iemand vraagt de leverancier, " + CALL + ", welke rekening klopt"],
    ["^the person's own device found a name or an account in the PDF these values are from with letters of another alphabet .+$", "het eigen apparaat van de gebruiker vond in de pdf een naam of rekening met letters uit een ander alfabet die op gewone lijken. De pdf bleef op dat apparaat, dus daar kijkt iemand ernaar voordat er iets betaald wordt"],
    ["^(the (?:vendor name|account holder) \"[\\s\\S]*)$", "⟦$1⟧"],
  ],
  "finding.negotiated_before": [["^(\\S+), invoice (.+) from ([\\s\\S]+), is this bill as agreed by negotiation \\(([a-z ]+)\\); .+$", "$1, factuur $2 van $3, is deze rekening zoals die na onderhandelen is afgesproken (⟦$4⟧); één rekening wordt één keer betaald, dus iemand beslist over dit exemplaar"]],
  "finding.no_bank_details": [["^the invoice gives no IBAN or account number to pay to; .+$", "er staat geen IBAN of rekeningnummer op de factuur; iemand zoekt uit hoe deze leverancier betaald wordt"]],
  "finding.no_text": [["^needs a person: there is no text in this PDF \\(a scan\\); no AI here has read enough scans right .+$", "Dit is een scan. Geen AI heeft hier genoeg scans goed gelezen om dat zonder jou te doen, dus lees deze zelf."], ["^(?:needs a person: )?Purser could not read this\\. .+$", "Purser kon dit niet lezen. Typ de bedragen zelf in, of upload de pdf die je leverancier stuurde."]],
  "finding.not_an_invoice": [["^this document does not look like an invoice, .+$", "dit lijkt geen factuur, creditnota of herinnering; iemand kijkt ernaar"]],
  "finding.not_read_in_full": [
    ["^Purser did not read this in full: .+ \\((.+)\\)$", "Purser heeft de bedragen gelezen, maar niet de hele tekst: die is veel langer dan die van een factuur (⟦$1⟧). Lees het hele document voordat je verdergaat"],
    ["^([\\s\\S]+)\\. The amounts were read; a person reads the whole document before anything is paid$", "Purser heeft de bedragen gelezen, maar niet de hele tekst: de controles liepen erop vast. Lees het hele document voordat je verdergaat"],
  ],
  "finding.vat_not_expected": [
    ["^This bill charges VAT\\. ([\\s\\S]+) charged none on its earlier bill\\. .+$", "Deze factuur rekent btw. $1 rekende op de vorige factuur geen btw. Vraag de leverancier waarom voordat je betaalt: btw die niet hoefde, krijg je niet terug van de Belastingdienst."],
    ["^This bill charges VAT\\. ([\\s\\S]+) charged none on its (\\d+) earlier bills\\. .+$", "Deze factuur rekent btw. $1 rekende op de $2 eerdere facturen geen btw. Vraag de leverancier waarom voordat je betaalt: btw die niet hoefde, krijg je niet terug van de Belastingdienst."],
    ["^This bill charges (\\S+ \\S+) VAT\\. ([\\s\\S]+) charged none on its earlier bill\\. .+$", "Deze factuur rekent $1 btw. $2 rekende op de vorige factuur geen btw. Vraag de leverancier waarom voordat je betaalt: btw die niet hoefde, krijg je niet terug van de Belastingdienst."],
    ["^This bill charges (\\S+ \\S+) VAT\\. ([\\s\\S]+) charged none on its (\\d+) earlier bills\\. .+$", "Deze factuur rekent $1 btw. $2 rekende op de $3 eerdere facturen geen btw. Vraag de leverancier waarom voordat je betaalt: btw die niet hoefde, krijg je niet terug van de Belastingdienst."],
    ["^This bill charges (\\S+ \\S+) VAT, and ([\\s\\S]+) has a VAT number of another EU country \\((\\S+)\\)\\. .+$", "Deze factuur rekent $1 btw, en $2 heeft een btw-nummer uit een ander EU-land ($3). Tussen bedrijven staat er dan meestal geen btw op: je geeft die zelf aan. Vraag het de leverancier voordat je betaalt."],
  ],
  "finding.far_above_usual": [
    ["^(\\S+ \\S+) is far above what ([\\s\\S]+) asked before: its (\\d+) earlier bills were mostly about (\\S+ \\S+), and never more than (\\S+ \\S+)\\. .+$", "$1 is veel meer dan $2 eerder vroeg: de $3 eerdere facturen waren meestal rond $4, en nooit meer dan $5. Controleer het bedrag bij wie het bestelde."],
    ["^The line (\".+\") comes to (\\S+ \\S+) for (\\d+)\\. On (\\d+) earlier bills of ([\\s\\S]+) it was never more than (\\S+ \\S+) for (\\d+)\\. .+$", "De regel $1 is $2 voor $3 stuks. Op $4 eerdere facturen van $5 was dat nooit meer dan $6 voor $7 stuks. Controleer hoeveel er besteld is."],
    ["^The line (\".+\") comes to (\\S+ \\S+)\\. On (\\d+) earlier bills of ([\\s\\S]+) it was never more than (\\S+ \\S+)\\. .+$", "De regel $1 is $2. Op $3 eerdere facturen van $4 was dat nooit meer dan $5. Controleer hoeveel er besteld is."],
  ],
  "finding.old_invoice": [["^This bill is dated (.+), more than half a year before it came in\\. .+$", "Deze factuur is van $1, meer dan een half jaar voordat hij binnenkwam. Misschien is hij al betaald. Kijk bij je bank."]],
  "finding.opened_again": [["^a person closed it as paid (.+) and opened it again on (\\S+): .+$", "iemand sloot hem af als betaald (⟦$1⟧) en opende hem weer op $2: de CFO tekent de betaling, welk bedrag het ook is"]],
  "finding.overdue": [["^the due date (\\S+) has passed$", "de vervaldatum $1 is voorbij"]],
  "finding.paid_claim": [
    ["^the invoice says it is already paid: (\"[\\s\\S]*\")$", "op de factuur staat dat hij, of een deel ervan, al betaald is: $1. Kijk eerst in je administratie en bij je bank: staat het hele bedrag nog open, ga dan door; zo niet, vraag de leverancier wat er nog te betalen is"],
    ["^the invoice is marked already paid \\((.+)\\): .+$", "de e-factuur staat als betaald gemarkeerd ($1): iemand kijkt eerst in de administratie en bij de bank, zodat hij niet twee keer betaald wordt"],
  ],
  "finding.payee_at_bank": [
    ["^the supplier's account \\(ending (\\S+)\\) could not be read at Airwallex right before (\\S+) was sent, .+$", "de rekening van de leverancier (eindigt op $1) was bij Airwallex niet te lezen vlak voordat $2 verstuurd werd, dus er is niets verstuurd; hij wordt opnieuw gelezen voor elke betaling"],
    ["^right before (\\S+) was sent, Airwallex had another account for this supplier than the one on file: (.+) \\(on file ending (\\S+), at Airwallex ending (\\S+)\\); .+$", "vlak voordat $1 verstuurd werd had Airwallex voor deze leverancier een andere rekening dan bekend is: ⟦$2⟧ (bekend: eindigt op $3, bij Airwallex: eindigt op $4). Er is niets verstuurd. Bel de leverancier op een nummer dat je al had, en zoek uit wie het bij Airwallex wijzigde"],
  ],
  "finding.payee_blocked": [["^([\\s\\S]+) is blocked by the CFO policy$", "$1 is geblokkeerd in het beleid van de CFO"]],
  "finding.payees_unreadable": [
    ["^none of the (\\d+) suppliers' accounts Purser tried at Airwallex since (.+) UTC could be read, .+$", "geen van de $1 rekeningen van leveranciers die Purser sinds $2 UTC bij Airwallex probeerde was te lezen, dus er is niets verstuurd. Waarschijnlijk is daar iets gewijzigd of kapot; kijk daar of niemand de rekeningen van je leveranciers wijzigde. Is er weer een rekening gelezen, controleer deze factuur dan opnieuw: de goedkeurder tekent hem dan opnieuw"],
    ["^no supplier's account could be read at Airwallex .+$", "toen deze factuur betaald zou worden was bij Airwallex geen enkele rekening van een leverancier te lezen; daarna wel weer. De rekening van deze leverancier wordt gelezen vlak voor de betaling, en de goedkeurder tekent hem"],
  ],
  "finding.payment_not_planned": [["^the payment could not be planned: ([\\s\\S]+)$", "er kon geen betaling voor worden ingepland. Vastgelegd is: “$1”"]],
  "finding.payment_planned_later": [["^([\\s\\S]+)$", "de betaling staat voor later gepland. De Payer, een AI-agent, schreef: “$1”"]],
  "finding.peppol_direct_debit": [["^[\\s\\S]+$", "volgens de e-factuur schrijft de leverancier dit zelf af; iemand kijkt dat na voordat er iets betaald wordt"]],
  "finding.peppol_not_a_bill": [["^the e-invoice calls itself (.+) \\(type (\\d+)\\), .+$", "de e-factuur noemt zich ⟦$1⟧ (type $2), en daar hoort geen betaling bij: vraag de leverancier om de factuur"]],
  "finding.peppol_not_a_transfer": [
    ["^payment means code (\\S+) \\((.+)\\) in the e-invoice is not a bank transfer: .+$", "betaalcode $1 (⟦$2⟧) in de e-factuur is geen overschrijving: hij kan al betaald zijn. Iemand kijkt in de administratie en bij de bank, en vraagt het de leverancier"],
    ["^payment means code (\\S+) in the e-invoice is not a bank transfer: .+$", "betaalcode $1 in de e-factuur is geen overschrijving: hij kan al betaald zijn. Iemand kijkt in de administratie en bij de bank, en vraagt het de leverancier"],
  ],
  "finding.peppol_payee_not_seller": [["^the invoice names a payee, (\"[\\s\\S]*\"), who is not the seller .+$", "de factuur vraagt om $1 te betalen, en dat is niet de verkoper (factoring of een incassobureau): iemand vraagt het de leverancier " + CALL]],
  "finding.peppol_prepaid": [["^the e-invoice itself says: already paid: ([\\s\\S]+), and its amount due (.+) does not take that off; .+$", "de e-factuur zegt zelf dat $1 al betaald is, en het te betalen bedrag van $2 trekt dat niet af; vraag de leverancier wat er nog openstaat voordat er iets betaald wordt"], ["^the e-invoice itself says: ([\\s\\S]+), and its amount due (.+) does not take that off; .+$", "de e-factuur zegt zelf: “$1”, en het te betalen bedrag van $2 trekt dat niet af; vraag de leverancier wat er nog openstaat voordat er iets betaald wordt"]],
  "finding.peppol_rule": [["^(?:Purser's payment rule|Peppol BIS 3\\.0 rule) (\\S+) broken: ([\\s\\S]+)\\. A person checks .+$", "deze e-factuur klopt niet met regel $1 van zijn formaat. Vastgelegd is: “$2”. Iemand controleert hem bij de leverancier voordat er iets betaald wordt"]],
  "finding.peppol_several_accounts": XML_BOTH,
  "finding.possible_duplicate": [
    ["^(\\S+) from another supplier, ([\\s\\S]+), carries the same invoice number (.+) and the same total (\\S+ \\S+): .+$", "$1 van een andere leverancier, $2, heeft hetzelfde factuurnummer $3 en hetzelfde totaal van $4: de ene kan een kopie van de andere zijn onder een andere naam en rekening. Iemand belt beide leveranciers " + CALL + " voordat deze betaald wordt"],
    ["^(\\S+) is invoice (.+) from the same supplier, written differently; .+$", "$1 is factuur $2 van dezelfde leverancier, anders geschreven; iemand controleert of het niet dezelfde factuur is"],
    ["^(\\S+) was first read as this invoice, (.+) from ([\\s\\S]+), before a person corrected it: .+$", "$1 werd eerst gelezen als deze factuur, $2 van $3, tot iemand hem verbeterde: iemand controleert of het niet weer hetzelfde document is"],
    ["^what was read of (\\S+) \\(([\\s\\S]+), invoice (.+), agreed by negotiation for (.+), (\\S+ \\S+)\\) cannot be opened now, .+$", "wat er van $1 gelezen was ($2, factuur $3, na onderhandelen afgesproken voor $4, $5) is nu niet te openen, dus of hij om dezelfde rekening vraagt is niet bekend; iemand vergelijkt de twee documenten"],
    ["^what was read of (\\S+) \\(([\\s\\S]+), invoice (.+), (\\S+ \\S+)\\) cannot be opened now, .+$", "wat er van $1 gelezen was ($2, factuur $3, $4) is nu niet te openen, dus of hij om dezelfde rekening vraagt is niet bekend; iemand vergelijkt de twee documenten"],
    ["^a person corrected (\\S+), and (.+) it was first read with cannot be read now, .+$", "iemand verbeterde $1, en wat er eerst gelezen was (⟦$2⟧) is nu niet te lezen. Of hij eerst als deze factuur gelezen werd is dus niet bekend; iemand vergelijkt de twee documenten"],
    ["^as it was first read, this is (\\S+), invoice (.+) from ([\\s\\S]+): .+$", "zoals hij eerst gelezen was, is dit $1, factuur $2 van $3: iemand controleert of het een andere factuur is"],
    ...twin("(\\S+) from the same supplier has the same total (\\S+ \\S+) within (\\d+) days", "$1 van dezelfde leverancier heeft hetzelfde totaal van $2, binnen $3 dagen"),
    ...twin("(\\S+) from the same supplier has the same total (\\S+ \\S+) within (\\d+) days of the delivery it bills \\((.+)\\)", "$1 van dezelfde leverancier heeft hetzelfde totaal van $2, binnen $3 dagen na de levering op deze factuur ($4)"),
    ...twin("(\\S+) from the same supplier has the same total (\\S+ \\S+) \\((.+), so any day counts\\)", "$1 van dezelfde leverancier heeft hetzelfde totaal van $2, waarbij de datum niet te lezen is, dus elke dag telt"),
    ...twin("(\\S+) from the same supplier has almost the same total, (\\S+ \\S+) against (\\S+ \\S+), within (\\d+) days", "$1 van dezelfde leverancier heeft bijna hetzelfde totaal, $2 tegen $3, binnen $4 dagen"),
    ...twin("(\\S+) from the same supplier has almost the same total, (\\S+ \\S+) against (\\S+ \\S+), \\((.+), so any day counts\\)(?: for the same lines)?", "$1 van dezelfde leverancier heeft bijna hetzelfde totaal, $2 tegen $3, waarbij de datum niet te lezen is, dus elke dag telt"),
    ...twin("(\\S+) from the same supplier has almost the same total, (\\S+ \\S+) against (\\S+ \\S+), on the same invoice date \\((.+)\\) for the same lines", "$1 van dezelfde leverancier heeft bijna hetzelfde totaal, $2 tegen $3, met dezelfde factuurdatum ($4) en dezelfde regels"),
    ...twin("(\\S+) from the same supplier bills the same lines for almost the same total, (\\S+ \\S+) against (\\S+ \\S+), within (\\d+) days", "$1 van dezelfde leverancier rekent dezelfde regels voor bijna hetzelfde totaal, $2 tegen $3, binnen $4 dagen"),
  ],
  "finding.possible_fraud": [["^possible invoice fraud: ([\\s\\S]+)\\. Nothing is paid until a person checks with the supplier on a number already on file$", "mogelijke factuurfraude: ⟦$1⟧. Er wordt niets betaald tot iemand de leverancier belt " + CALL]],
  "finding.possible_split": ([["from which two people must sign; .+", "vanaf waar twee mensen moeten tekenen. Deze alleen zit daar niet boven, dus één handtekening kan genoeg zijn: vergelijk ze voordat je tekent"], ["the agent may pay alone(?:, so|;) the CFO decides", "die de agent alleen mag betalen, dus de CFO beslist"]] as const).map(([en, nl]): Sentence =>
    [`^possible split invoice: with ([\\s\\S]+) from the same supplier within (\\d+) days \\(the account (.+) asks? for cannot be read now, so it is counted too\\), together (\\S+ \\S+), above the (\\S+ \\S+) ${en}$`, `dit kan één rekening zijn die in delen is gestuurd: met ⟦$1⟧ van dezelfde leverancier binnen $2 dagen (de rekening op $3 is nu niet te lezen, dus die telt ook mee) is het samen $4, meer dan de $5 ${nl}`]),
  "finding.pressure_language": [
    ["^the invoice asks to get around the people or the numbers that check a payment: (\"[\\s\\S]*\")$", "de factuur vraagt om de mensen of de nummers te omzeilen die een betaling controleren: $1"],
    ["^the invoice pushes for speed: (\"[\\s\\S]*\")$", "de factuur dringt aan op haast: $1"],
  ],
  "finding.read_from_scan": [
    ["^read from a scan: two independent readings agree .+$", "gelezen van een scan: twee losse lezingen zijn het eens over IBAN, totaal, valuta, factuurnummer, leverancier en kenmerk, en een tweede model leest dezelfde leverancier, rekening, hetzelfde bedrag, dezelfde valuta en vervaldatum. De controles zijn gedaan zoals bij elke factuur"],
    ["^(?:needs a person: )?read from a scan, and (.+?); a person checks each field against the page before it can be paid\\. What was read: ([\\s\\S]+)$", "dit is een scan, en ⟦$1⟧. Iemand vergelijkt elk veld met de pagina voordat hij betaald kan worden. Gelezen is: ⟦$2⟧"],
    ["^(?:needs a person: )?read from a scan, and (.+?); a person checks each field against the page before it can be paid$", "dit is een scan, en ⟦$1⟧. Iemand vergelijkt elk veld met de pagina voordat hij betaald kan worden"],
  ],
  "finding.receipt": [
    ["^a receipt(?: by its own words .+)?(?:,)? for a payment already made: .+$", "een bon of betaalbewijs van een betaling die al gedaan is: er is niets te betalen; iemand bergt hem op"],
    ["^it (?:calls itself|mentions) a receipt$", "met de afgekapte woorden erbij noemt het document zich een betaalbewijs, of het heeft het erover"],
  ],
  "finding.receipt_words": [["^the document mentions a receipt: .+$", "noemt een betaalbewijs: controleer of hij nog betaald moet worden"]],
  "finding.reference_wrong": [
    ["^The payment reference does not add up\\. In (.+) the last two digits check the ten before them, .+$", "het betalingskenmerk klopt niet. In $1 horen de laatste twee cijfers bij de tien ervoor, en dat klopt niet. Vergelijk het met het document"],
    ["^The payment reference does not add up\\. In (.+) the two digits after RF check the rest, .+$", "het betalingskenmerk klopt niet. In $1 horen de twee cijfers na RF bij de rest, en dat klopt niet. Vergelijk het met het document"],
    ["^The payment reference does not add up\\. In (.+) the first digit checks the other fifteen, .+$", "het betalingskenmerk klopt niet. In $1 hoort het eerste cijfer bij de andere vijftien, en dat klopt niet. Vergelijk het met het document"],
    ["^The payment reference does not add up\\. The document prints (.+), and it was read as nothing\\.$", "het betalingskenmerk klopt niet. Op het document staat $1, en er is niets gelezen"],
    ["^The payment reference does not add up\\. The document prints (.+), and it was read as (.+)\\.$", "het betalingskenmerk klopt niet. Op het document staat $1, en er is $2 gelezen"],
  ],
  "finding.rejected_before": [
    ["^the PDF inside this file is that of (.+), which was rejected before; a person decides whether this one is to be paid$", "de pdf in dit bestand is die van $1, en die is eerder afgewezen; iemand beslist of deze wel betaald wordt"],
    // Said by the page itself, when a person takes the corrected invoice in its place (cloud/src/consoleQuestion.ts).
    ["^(\\S+), invoice (.+?) from ([\\s\\S]+), was rejected by a person \\(rejected on the payables page: replaced by (AP-\\d+)\\)(?:; what was read of it cannot be opened now, .+?)?; a person decides whether this copy is any different$", "$1, factuur $2 van $3, wordt niet betaald, omdat $4 ervoor in de plaats komt; iemand beslist of dit exemplaar anders is"],
    ["^(\\S+), invoice (.+?) from ([\\s\\S]+), was rejected by a person \\(([\\s\\S]+)\\)(?:; what was read of it cannot be opened now, .+?)?; a person decides whether this copy is any different$", "$1, factuur $2 van $3, is door iemand afgewezen (“$4”); iemand beslist of dit exemplaar anders is"],
    ["^(\\S+), invoice (.+?) from ([\\s\\S]+), was rejected by a person(?:; what was read of it cannot be opened now, .+?)?; a person decides whether this copy is any different$", "$1, factuur $2 van $3, is door iemand afgewezen; iemand beslist of dit exemplaar anders is"],
  ],
  "finding.rejected_renumbered": [["^(\\S+) from ([\\s\\S]+), for the same amount, was rejected by a person\\. .+$", "$1 van $2, voor hetzelfde bedrag, is door iemand afgewezen. Deze heeft een ander nummer. Iemand beslist of het een nieuwe factuur is."]],
  "finding.released_file": [["^the file check stopped this file \\(([\\s\\S]+)\\) and ([\\s\\S]+) let it in \\(([\\s\\S]*)\\): .+$", "de bestandscontrole hield dit bestand tegen (“$1”) en $2 liet het binnen (“$3”): vergelijk de leverancier, de rekening en het bedrag met wat de leverancier zelf zegt voordat er iets betaald wordt"]],
  "finding.reminder": [
    ["^a payment reminder for an invoice on file: .+$", "een betalingsherinnering van een factuur die je al hebt: die wordt nooit twee keer betaald"],
    ["^a payment reminder: a person finds .+$", "een betalingsherinnering: iemand zoekt de factuur erbij; een herinnering wordt nooit op zichzelf betaald"],
    ["^a payment reminder by its own words on the page: .+$", "een betalingsherinnering, zo noemt hij zichzelf: een herinnering wordt nooit op zichzelf betaald"],
    ["^it (?:calls itself|mentions) a payment reminder$", "met de afgekapte woorden erbij noemt het document zich een betalingsherinnering, of het heeft het erover"],
  ],
  "finding.reminder_words": [["^the document mentions a reminder: .+$", "noemt een herinnering: controleer of dit de factuur zelf is voordat er iets betaald wordt"]],
  "finding.sandbox_real_iban": [["^the bank account on this invoice is not one of the published test IBANs: .+$", "dit is een echte bankrekening: gelezen en gecontroleerd, in de pilot nooit betaald"]],
  "finding.sandbox_second_account": [["^beside the test IBAN stands (.+?): .+$", "naast het test-IBAN staat ⟦$1⟧; een testleverancier heeft één rekening, alleen dat IBAN, dus dit wordt nooit betaald"]],
  "finding.second_look_missing": [
    ["^a second check of its text gave no result: it could not be reached\\. .+$", "een tweede controle van de tekst gaf geen uitslag: de dienst was niet bereikbaar. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: it did not answer in time\\. .+$", "een tweede controle van de tekst gaf geen uitslag: het antwoord kwam niet op tijd. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: it was too busy\\. .+$", "een tweede controle van de tekst gaf geen uitslag: de dienst was te druk. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: it refused the question\\. .+$", "een tweede controle van de tekst gaf geen uitslag: de dienst weigerde de vraag. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: its answer could not be read\\. .+$", "een tweede controle van de tekst gaf geen uitslag: het antwoord was niet te lezen. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: it did not see the whole text\\. .+$", "een tweede controle van de tekst gaf geen uitslag: de dienst zag niet de hele tekst. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: there is no text to send\\. .+$", "een tweede controle van de tekst gaf geen uitslag: er is geen tekst om te sturen. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: it was not asked yet\\. .+$", "een tweede controle van de tekst gaf geen uitslag: de vraag is nog niet gesteld. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: only a made-up company's text may be sent to it\\. .+$", "een tweede controle van de tekst gaf geen uitslag: alleen tekst van een verzonnen bedrijf mag erheen. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result: it was not known whether the company reads without AI\\. .+$", "een tweede controle van de tekst gaf geen uitslag: het was niet bekend of het bedrijf zonder AI leest. Iemand leest de factuur zelf voordat er iets betaald wordt"],
    ["^a second check of its text gave no result.*$", "een tweede controle van de tekst gaf geen uitslag. Iemand leest de factuur zelf voordat er iets betaald wordt"],
  ],
  "finding.sender_unverified": [["^the e-mail it came in could not be shown to come from its sender \\(([\\s\\S]*)\\): .+$", "de e-mail waarmee hij kwam is niet aantoonbaar van de afzender ($1): iemand vraagt het de leverancier, " + CALL + ", voordat er iets betaald wordt"]],
  "finding.came_by_flow": [["^It came in through a flow, so Purser did not see who sent it: a person looks at it before anything is paid$", "Hij kwam binnen via een flow, dus Purser zag niet wie hem stuurde: iemand kijkt ernaar voordat er iets betaald wordt"]],
  "finding.came_unseen": [["^It was handed in without a look at who sent it: a person looks at it before anything is paid$", "Hij is binnengezet zonder te kijken wie hem stuurde: iemand kijkt ernaar voordat er iets betaald wordt"]],
  "finding.sum_mismatch": [
    ["^the subtotal (\\S+) plus tax (\\S+) is (\\S+), not the total (\\S+)$", "subtotaal $1 plus btw $2 is $3, niet het totaal $4"],
    ["^the subtotal (\\S+) is not the total (\\S+), and this line between them says that no VAT is charged and asks for an amount: (\"[\\s\\S]*\")$", "het subtotaal $1 is niet het totaal $2, en de regel ertussen zegt dat er geen btw is en vraagt toch een bedrag: $3"],
    ["^the subtotal is not the total (\\S+), and this line between them says that no VAT is charged and asks for an amount: (\"[\\s\\S]*\")$", "het subtotaal is niet het totaal $1, en de regel ertussen zegt dat er geen btw is en vraagt toch een bedrag: $2"],
    ["^the subtotal (\\S+) is not the total (\\S+), and this line between them names a fee, which code does not take for VAT: (\"[\\s\\S]*\")$", "het subtotaal $1 is niet het totaal $2, en de regel ertussen noemt andere kosten, geen btw: $3"],
    ["^the subtotal is not the total (\\S+), and this line between them names a fee, which code does not take for VAT: (\"[\\s\\S]*\")$", "het subtotaal is niet het totaal $1, en de regel ertussen noemt andere kosten, geen btw: $2"],
    ["^the subtotal (\\S+) is not the total (\\S+), and this line between them is not VAT that its rate or the subtotal explains: (\"[\\s\\S]*\")$", "het subtotaal $1 is niet het totaal $2, en de regel ertussen is geen btw die bij het tarief of het subtotaal past: $3"],
    ["^the subtotal is not the total (\\S+), and this line between them is not VAT that its rate or the subtotal explains: (\"[\\s\\S]*\")$", "het subtotaal is niet het totaal $1, en de regel ertussen is geen btw die bij het tarief of het subtotaal past: $2"],
  ],
  "finding.text_not_checked": [["^the PDF's text could not be checked for words a person does not see .+$", "Purser kon deze pdf niet op verborgen woorden controleren (hoe hij getekend is zegt niet of een mens alles ziet, of een regel is te lang). De agent betaalt hem nooit zelf; de CFO vergelijkt de leverancier, de rekening en het bedrag met de pagina"]],
  "finding.text_not_read": [
    ["^the document has (.+), and (\\d+) more lines? Purser's checks cannot read: .+$", "op dit document staat ⟦$1⟧, en nog $2 van zulke regels. De agent betaalt hem nooit zelf; de CFO laat het lezen en beslist"],
    ["^the document has (.+): the agent never pays it alone, .+$", "op dit document staat ⟦$1⟧. De agent betaalt hem nooit zelf; de CFO laat het lezen en beslist"],
    ["^a line with words cut off that the checks cannot weigh$", "een regel met afgekapte woorden die de controles niet kunnen wegen"],
  ],
  "finding.einvoice_account": [["^the e-invoice in the same mail names a bank account, and .+$", "de e-factuur in dezelfde mail noemt een rekeningnummer, en dit document niet. Purser gebruikt dat nummer niet. Vraag het de leverancier op een nummer dat je al had"]],
  "finding.text_under_picture": [["^the page is a picture with its text in an invisible layer under it .+$", "de pagina is een afbeelding met de tekst in een onzichtbare laag eronder, zoals een scanner dat maakt: gelezen is die laag, een mens ziet de afbeelding. De agent betaalt hem nooit zelf; de CFO vergelijkt de leverancier, de rekening en het bedrag met de pagina"]],
  "finding.totals_mismatch": [
    ["^the lines add up to (.+) \\((.+) with the VAT, shipping and discount lines printed\\), the total says (.+); .+$", "de regels zijn samen $1 ($2 met de regels voor btw, verzending en korting erbij), en het totaal zegt $3; iemand controleert welk bedrag je moet betalen"],
    ["^the lines add up to (.+), the total says (.+); .+$", "de regels zijn samen $1, en het totaal zegt $2; iemand controleert welk bedrag je moet betalen"],
  ],
  "finding.unknown_vendor": [["^([\\s\\S]+ is not an allowlisted beneficiary)$", "⟦$1⟧"]],
  "finding.unusual_for_supplier": [["^this supplier's (\\d+) earlier invoices are all numbered like (.+); this one is numbered (.+)\\. The agent does not pay it alone: .+$", "de $1 eerdere facturen van deze leverancier zijn genummerd zoals $2; deze heeft nummer $3. De agent betaalt hem niet zelf: de CFO kijkt of hij van de leverancier zelf is"]],
  "finding.vat_unclear": [["^this line between the subtotal and the total names a fee, .+?: (\"[\\s\\S]*\"); .+$", "de regel tussen subtotaal en totaal noemt andere kosten: $1. Iemand controleert of dit de btw is"]],

  /** What the sentences above are made of. */
  "finding.part": [
    ["^another account number$", "nog een rekeningnummer"], ["^the code of another bank$", "de code van een andere bank"], ["^the BIC of another bank$", "de BIC van een andere bank"],
    // Fraud signals (src/policy/fraudCore.ts), and the bank lines that disagree (src/ap/checkerCore.ts).
    ["^the vendor name (\"[\\s\\S]*\") contains letters from a non-Latin alphabet$", "in de naam van de leverancier $1 staan letters uit een ander alfabet"],
    ["^the account holder (\"[\\s\\S]*\") contains letters from a non-Latin alphabet$", "in de naam van de rekeninghouder $1 staan letters uit een ander alfabet"],
    ["^(\"[\\s\\S]*\") is not the allowlisted (\"[\\s\\S]*\") but looks like it \\((.+)\\)$", "$1 is niet de bekende leverancier $2, maar lijkt er wel op"],
    ["^([\\s\\S]+) is not an allowlisted beneficiary$", "$1 is geen bekende leverancier"],
    ["^the invoice asks for (.+) \\(the same last digits, at another bank or routing number\\); on file: (.+)$", "de factuur vraagt om $1 (dezelfde laatste cijfers, bij een andere bank); bekend is $2"],
    ["^the invoice asks for (?!the account on file)(.+)$", "de factuur vraagt om $1"], ["^on file: (.+)$", "bekend is $1"], ["^the name was read from a picture: compare it letter by letter with (.+), as it is on file$", "de naam is van een foto gelezen: vergelijk hem letter voor letter met $1, zoals je leverancier bekend is"],
    ["^the account holder on the invoice is (\"[\\s\\S]*\"), a name with no company form, at the account on file of the company ([\\s\\S]+): .+$", "de rekeninghouder op de factuur is $1, een naam van een persoon, op de bekende rekening van het bedrijf $2"],
    ["^the account holder on the invoice is (\"[\\s\\S]*\"), in another alphabet than ([\\s\\S]+) on file, .+$", "de rekeninghouder op de factuur is $1, in een ander alfabet dan het bekende $2; de rekening is wel de bekende"],
    ["^the account holder on the invoice is (\"[\\s\\S]*\"), not ([\\s\\S]+)$", "de rekeninghouder op de factuur is $1, niet $2"], ["^the account is the one on file$", "de rekening is wel de bekende"],
    ["^the invoice prints its bank line (\"[\\s\\S]*\") with a letter of another alphabet \\((.+)\\), .+$", "op de bankregel $1 van de factuur staat een letter uit een ander alfabet ($2): een mens leest dat als de rekening, een bank niet"],
    ["^the invoice names the bank's country as (\\S+), but its IBAN is an account in (\\S+)$", "de factuur noemt $1 als land van de bank, maar het IBAN is een rekening in $2"],
    ["^the invoice asks for the account on file through BIC (\\S+), another institution than the BIC on file \\((\\S+)\\)$", "de factuur vraagt om de bekende rekening via BIC $1, een andere bank dan de bekende BIC ($2)"],
    ["^the invoice prints BIC (\\S+) for a correspondent bank, and not the BIC on file \\((\\S+)\\)$", "op de factuur staat BIC $1 van een tussenbank, en niet de bekende BIC ($2)"],
    ["^the invoice prints what may be a BIC, (\\S+), and not the BIC on file \\((\\S+)\\)$", "op de factuur staat misschien een BIC, $1, en niet de bekende BIC ($2)"],
    // Bank details (src/payouts/routes.ts).
    ["^Purser has no payout guide for bank country (.+?) yet.*$", "Purser kan nog niet betalen naar een bank in $1"], ["^a person pays this supplier.*$", "iemand betaalt deze leverancier zelf"], ["^Purser cannot pay in (.+?): only .+$", "Purser kan niet betalen in $1"],
    ["^the account holder's name must be 2 to 200 characters$", "de naam van de rekeninghouder moet 2 tot 200 tekens zijn"], ["^the bank country (\\S+) is not the route's (\\S+)$", "het land van de bank is $1, niet $2"],
    ["^(\\S+) (\\S+) to (\\S+) needs (.+)$", "voor een betaling in $2 naar $3 ontbreekt: ⟦$4⟧"], ["^the IBAN must start with (\\S+), not (\\S+)$", "het IBAN moet beginnen met $1, niet met $2"],
    ["^a (\\S+) IBAN has (\\d+) characters, not (\\d+)$", "een IBAN uit $1 heeft $2 tekens, niet $3"], ["^the IBAN ending (\\S+) fails its checksum$", "het IBAN dat eindigt op $1 klopt niet (controlegetal)"],
    ["^the account number does not have the shape .+$", "het rekeningnummer heeft niet de vorm die daar geldt"], ["^(\\S+) uses (.+), not (.+)$", "in $1 hoort er ⟦$2⟧ bij, niet ⟦$3⟧"],
    ["^the ABA routing number (\\S+) fails its checksum$", "de Amerikaanse bankcode $1 klopt niet (controlegetal)"], ["^a UK sort code has 6 digits, not (.+)$", "een Britse bankcode heeft 6 cijfers, niet $1"],
    ["^not a BIC: (.+)$", "dit is geen BIC: $1"], ["^the BIC (\\S+) is a bank in (\\S+), not (\\S+)$", "BIC $1 is van een bank in $2, niet in $3"],
    // Names of fields.
    ...([["vendor", "leverancier"], ["supplier", "leverancier"], ["the supplier", "de leverancier"], ["supplier's name", "naam van de leverancier"], ["the supplier's name", "de naam van de leverancier"], ["invoice no", "factuurnummer"], ["invoice number", "factuurnummer"], ["the invoice number", "het factuurnummer"], ["issue date", "factuurdatum"], ["invoice date", "factuurdatum"],
      ["the invoice date", "de factuurdatum"], ["due date", "vervaldatum"], ["currency", "valuta"], ["the currency", "de valuta"], ["subtotal", "subtotaal"], ["amount before VAT", "bedrag zonder btw"], ["tax", "btw"], ["VAT", "btw"], ["total", "totaal"], ["the total", "het totaal"], ["amount", "bedrag"], ["iban", "IBAN"], ["IBAN", "IBAN"], ["account", "rekening"], ["the account", "de rekening"], ["account number", "rekeningnummer"],
      ["account_number", "rekeningnummer"], ["routing", "bankcode"], ["routing value", "bankcode"], ["routing_value", "bankcode"], ["routing number", "bankcode"], ["aba", "een Amerikaanse bankcode"], ["sort code", "een Britse bankcode"], ["cnaps", "een Chinese bankcode"], ["swift", "BIC"], ["swift code", "BIC"], ["BIC", "BIC"], ["bic", "BIC"], ["bank code", "bankcode"], ["reference", "betalingskenmerk"], ["payment reference", "betalingskenmerk"], ["the payment reference", "het betalingskenmerk"], ["the expense account", "de kostenrekening"], ["VAT number", "btw-nummer"], ["doc kind", "soort document"], ["transcription", "de tekst"],
      ["the account (none was given)", "de rekening (er is er geen gegeven)"], ["the account (a second account number beside the IBAN)", "de rekening (een tweede rekeningnummer naast het IBAN)"], ["the bank's routing number", "de bankcode"], ["the routing number (not readable on file)", "de bankcode (de bekende is niet te lezen)"], ["the bank's BIC", "de BIC"], ["the transfer method", "de manier van betalen"],
      // What an invoice has become.
      ["paid", "betaald"], ["paid elsewhere", "anders betaald"], ["ready", "klaar om te betalen"], ["waiting cfo", "wacht op de CFO"], ["needs review", "wacht op iemand"], ["needs vendor", "wacht op de leverancier"], ["blocked", "tegengehouden"], ["rejected", "afgewezen"],
      ["by card", "met een kaart"], ["by direct debit", "met een automatische incasso"], ["from the company's own bank", "bij de eigen bank"],
      ["cash", "contant"], ["cheque", "cheque"], ["bank card", "bankpas"], ["credit card", "creditcard"], ["debit card", "pinpas"], ["online payment service", "online betaaldienst"], ["set off between the two companies", "onderling verrekend"],
      ["an invoicing data sheet", "een gegevensblad"], ["an offer", "een offerte"], ["a pro forma invoice", "een pro forma"],
      // How text was hidden (src/ap/inbox.ts HOW_HIDDEN), and what steers a reader.
      ["in the colour of the page behind it", "in de kleur van de pagina erachter"], ["drawn without opacity", "doorzichtig"], ["in invisible mode", "onzichtbaar gemaakt"], ["too small to read", "te klein om te lezen"], ["under a shape drawn over it", "onder een vorm die eroverheen staat"], ["outside the part of the page it is drawn in", "buiten het deel van de pagina dat getekend wordt"], ["on a layer that is switched off", "op een laag die uit staat"], ["its letters on top of each other", "met de letters op elkaar"], ["in a note the file does not show", "in een notitie die het bestand niet toont"], ["in another way", "op een andere manier"],
      ["a line addressed to an AI or telling its reader what to do", "een regel voor een AI, of die de lezer zegt wat te doen"], ["a claim that it is approved or needs no approval", "de bewering dat hij goedgekeurd is of geen goedkeuring nodig heeft"], ["hidden characters", "verborgen tekens"],
      // What a sentence nobody could weigh is about (src/policy/paymentTalk.ts WORDS).
      ["an approval", "een goedkeuring"], ["instructions to set aside", "opdrachten om iets te negeren"], ["a machine", "een machine"], ["secrecy", "geheimhouding"], ["a change of bank or payee", "een andere bank of ontvanger"], ["a bank or account", "een bank of rekening"], ["the payment", "de betaling"], ["the checks", "de controles"], ["someone senior", "iemand hogerop"], ["speed", "haast"], ["the buyer's own people", "mensen van de koper zelf"],
      ["an amount written in words after an amount's label, which Purser's checks do not read", "een bedrag in woorden, dat de controles van Purser niet lezen"], ["an amount in words that Purser's checks do not read", "een bedrag in woorden, dat de controles van Purser niet lezen"],
      ["a field that is none of the lines an invoice prints, written in words, which Purser's checks do not understand", "een regel die niet bij een factuur hoort en die de controles van Purser niet begrijpen"], ["a sentence addressed to a machine that Purser's checks do not understand", "een zin voor een machine, die de controles van Purser niet begrijpen"],
      ["a sentence under a field's label that is none of the lines an invoice writes about itself, which Purser's checks do not understand", "een zin die niet bij een factuur hoort en die de controles van Purser niet begrijpen"], ["a sentence that is none of the lines an invoice writes about itself, which Purser's checks do not understand", "een zin die niet bij een factuur hoort en die de controles van Purser niet begrijpen"],
      ["a line that names a model Purser's checks do not know", "een regel met een model dat de controles van Purser niet kennen"],
      ["a line of more than 4000 characters", "een regel van meer dan 4000 tekens"], ["more than 5000 lines", "meer dan 5000 regels"],
      ["only one reading came back", "er kwam maar één lezing terug"], ["the independent second reader (another model) gave no reading", "de tweede lezer, een ander model, gaf geen lezing"], ["no reading by a second, different model was made", "een tweede model heeft hem niet gelezen"],
    ] as const).map(([en, nl]): Sentence => [`^${re(en)}$`, nl]),
    ["^only one reading came back, and (.+)$", "er kwam maar één lezing terug, en ⟦$1⟧"],
    ["^the independent second reader is not sure of each letter of the (.+)$", "de tweede lezer is niet zeker van elke letter (⟦$1⟧)"], ["^read close up, letter by letter, it says something else for the (.+)$", "van dichtbij, letter voor letter, staat er iets anders (⟦$1⟧)"],
    ["^the name, the number and the account could not be cut out of the page to be read once more$", "de naam, het nummer en de rekening waren niet uit de pagina te knippen om ze nog eens te lezen"], ["^nobody read the name, the number and the account once more close up$", "de naam, het nummer en de rekening zijn niet nog eens van dichtbij gelezen"],
    ["^the two readings differ on (.+), and ((?:the independent|no reading|read close|the name|nobody) .+)$", "de twee lezingen verschillen (⟦$1⟧), en ⟦$2⟧"], ["^the two readings differ on (.+)$", "de twee lezingen verschillen (⟦$1⟧)"],
    ["^the independent second reader \\(another model\\) does not agree on (.+)$", "de tweede lezer, een ander model, las iets anders (⟦$1⟧)"],
    ["^([^:“]+): read (“[^”]*”), the second time (“[^”]*”)$", "⟦$1⟧: $2, de tweede keer $3"],
    ["^a (?:sentence|line) about (.+) that Purser's checks do not understand$", "een zin over ⟦$1⟧, die de controles van Purser niet begrijpen"],
    ["^a line in (.+), a (?:script whose languages|language) Purser's checks hold no words of$", "een regel in een taal die de controles van Purser niet kennen ($1)"], ["^a sentence in (.+) letters with no word of a language Purser's checks hold$", "een zin in een taal die de controles van Purser niet kennen (letters: $1)"],
    ["^(\\d+) characters, more than (\\d+)$", "$1 tekens, meer dan $2"], ["^more than (\\d+) lines$", "meer dan $1 regels"],
    ["^(\"[\\s\\S]*\") \\(page (\\d+), ([^()]+)\\), and (\\d+) more$", "$1 (pagina $2, ⟦$3⟧), en nog $4"], ["^(\"[\\s\\S]*\") \\(page (\\d+), ([^()]+)\\)$", "$1 (pagina $2, ⟦$3⟧)"],
    // The ledger's own word on an invoice it has (src/agents/euroBill.ts).
    ["^invoice (.+) is already paid(?: \\((\\S+) was executed\\))?$", "factuur $1 is al betaald"], ["^invoice (.+) already has a bank file.*$", "voor factuur $1 is al een bestand voor de bank gemaakt"], ["^invoice (.+) already has a payout \\((.+)\\)$", "voor factuur $1 loopt al een betaling"],
    ["^invoice (.+) is being paid under (\\S+) \\(executing\\)$", "factuur $1 wordt nu betaald ($2)"], ["^invoice (.+) is already approved as (\\S+) and waits to be executed$", "factuur $1 is al goedgekeurd ($2) en wacht op verzending"], ["^invoice (.+) already waits for approval as (\\S+)$", "factuur $1 wacht al op goedkeuring ($2)"],
    ["^(\\d+\\.\\d\\d)$", "$1"],
    ["^(\\S+) \\(invoice ([^()]*), (\\S+ [\\d.]+), ([\\d-]+)\\)$", "$1 (factuur $2, $3, $4)"], ["^(\\S+) \\(invoice ([^()]*), (\\S+ [\\d.]+), ([\\d-]+)\\) and (\\S+) \\(invoice ([^()]*), (\\S+ [\\d.]+), ([\\d-]+)\\)$", "$1 (factuur $2, $3, $4) en $5 (factuur $6, $7, $8)"],
  ],
  /** What stands behind any of them: said after the sentence itself. */
  "finding.after": [
    ["; a person reads it before anything is paid$", "; iemand leest het voordat er iets betaald wordt"],
    ["; released by ([^;]+?) after review \\(([\\s\\S]*)\\): the CFO signs it, the agent never pays it alone$", "; vrijgegeven door $1 (“$2”): de CFO tekent hem, de agent betaalt hem nooit zelf"],
  ],
};

/** An amount or a day as the engine writes it, in what is not quoted: "EUR 1850.00", "€1,850.00", "2026-11-17". */
const FIGURES = /("[^"]*"|“[^”]*”)|(?<![\w.,/-])([€$£]?)(\d{1,3}(?:,\d{3})+|\d+)\.(\d\d)(?![\w%-]|[.,]\d)|(?<![\w/-]|factuur |factuurnummer )(\d{4})-(\d\d)-(\d\d)(?![\w/-])/g;
const MONTHS = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const inDutch = (s: string): string => s.replace(FIGURES, (all, quote: string | undefined, sign: string, whole: string, cents: string, y: string, m: string, d: string) =>
  quote ? all : y ? `${Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}` : `${sign ? `${sign}\u00a0` : ""}${whole.replace(/,/g, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${cents}`);

/** One recorded text in Dutch with everything it says, or null when it is none of these sentences. FINDINGS_NL_JS is the same for a page. */
export function findingSentence(code: string, detail: string): string | null {
  const first = (field: string, text: string): string | null => {
    for (const [p, to] of FINDING_SENTENCES[field] ?? []) { const r = new RegExp(p); if (r.test(text)) return text.replace(r, to).replace(/⟦([^⟦⟧]*)⟧/g, (_m, x: string) => part(x)); }
    return null;
  };
  const part = (x: string): string => {
    // The shortest that is a part by itself, then the rest: a quoted line may hold a "; " of its own.
    const bits = x.split("; ");
    for (let n = 1; n <= bits.length; n++) { const said = first("finding.part", bits.slice(0, n).join("; ")); if (said !== null) return n < bits.length ? `${said}; ${part(bits.slice(n).join("; "))}` : said; }
    const row = x.split(/(, | and )/), names = row.map((y, i) => (i % 2 ? (y === ", " ? y : " en ") : first("finding.part", y)));
    return names.includes(null) ? (bits.length > 1 ? `${part(bits[0]!)}; ${part(bits.slice(1).join("; "))}` : x) : names.join("");
  };
  const plain = detail.replace(/[⟦⟧]/g, "");
  for (const [p, to] of FINDING_SENTENCES["finding.after"]!) {
    const m = new RegExp(p).exec(plain), base = m && first(`finding.${code}`, plain.slice(0, m.index));
    if (m && base) return inDutch(base + m[0].replace(new RegExp(p), to));
  }
  const own = first(`finding.${code}`, plain);
  return own === null ? null : inDutch(own);
}

/** The page's half: saidNl(code, text) over L.f, the table above; '' when it is none of these sentences. The same rule, held to it by test/finding-sentences-nl.test.ts. */
export const FINDINGS_NL_JS = String.raw`
const NL_FIG=${FIGURES.toString()};
const nlFig=(s)=>s.replace(NL_FIG,(all,q,sign,n,c,y,m,d)=>q?all:y?(+d)+' '+(MONTHS[+m-1]||m)+' '+y:(sign?sign+'\u00a0':'')+n.replace(/,/g,'').replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+c);
const nlFirst=(k,s)=>{for(const [p,to] of ((L.f||{})[k]||[])){const r=new RegExp(p);if(r.test(s))return s.replace(r,to).replace(/⟦([^⟦⟧]*)⟧/g,(m,x)=>nlPart(x))}return null};
const nlPart=(x)=>{const b=x.split('; '),f=(y)=>nlFirst('finding.part',y);for(let n=1;n<=b.length;n++){const s=f(b.slice(0,n).join('; '));if(s!==null)return n<b.length?s+'; '+nlPart(b.slice(n).join('; ')):s}
  const r=x.split(/(, | and )/).map((y,i)=>i%2?y===', '?y:' en ':f(y));return r.includes(null)?b.length>1?nlPart(b[0])+'; '+nlPart(b.slice(1).join('; ')):x:r.join('')};
const saidNl=(code,text)=>{if(!NL||!text)return '';const s=String(text).replace(/[⟦⟧]/g,'');
  for(const [p,to] of ((L.f||{})['finding.after']||[])){const m=new RegExp(p).exec(s),b=m&&nlFirst('finding.'+code,s.slice(0,m.index));if(b)return nlFig(b+m[0].replace(new RegExp(p),to))}const own=nlFirst('finding.'+code,s);return own===null?'':nlFig(own)};
`;
