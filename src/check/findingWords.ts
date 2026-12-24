// Each finding's words (src/check/words.ts). One or two short sentences each; `v` holds the document's own values.
import type { FindingCode, Lang, Values, Words } from "./words.js";

const LOOK_NL = (v: Values) => (v.own ? `Zoek het nummer op in het register van het land zelf: ${v.own}.` : "Zoek het nummer op in VIES, het register van de Europese Commissie.");
const LOOK_EN = (v: Values) => (v.own ? `Look the number up in the country's own register: ${v.own}.` : "Look the number up in VIES, the European Commission's register.");
type Two = (v: Values) => Record<Lang, Words>;

export const findingWords: Record<FindingCode, Two> = {
  iban_wrong: (v) => ({
    nl: { title: "Dit rekeningnummer klopt niet", why: `De controlecijfers van ${v.iban} passen niet bij de rest. Er is iets verkeerd overgenomen of veranderd.`, now: `Betaal niet op dit nummer.` },
    en: { title: "This account number is not right", why: `The check digits of ${v.iban} do not fit the rest. Something was copied wrongly or changed.`, now: `Do not pay to this number.` },
  }),
  iban_country: (v) => ({
    nl: { title: `De rekening loopt in ${v.bank}, niet in ${v.home}`, why: "Dat mag, en er kan een gewone reden voor zijn. Bij een valse factuur kan alleen het rekeningnummer veranderd zijn.", now: `Kijk naar welke rekening je eerder betaalde.` },
    en: { title: `The account is in ${v.bank}, not in ${v.home}`, why: "That is allowed, and there can be an ordinary reason. On a false invoice the account number may be the only thing that was changed.", now: `Look up which account you paid before.` },
  }),
  several_accounts: (v) => ({
    nl: { title: v.n === "2" ? "Er staan twee rekeningnummers op dit papier" : `Er staan ${v.n} rekeningnummers op dit papier`, why: `We lazen ${v.list}.`, now: "Naar welke betaalde je eerder?" },
    en: { title: v.n === "2" ? "There are two account numbers on this paper" : `There are ${v.n} account numbers on this paper`, why: `We read ${v.list}.`, now: "Which one did you pay before?" },
  }),
  account_over: () => ({
    nl: { title: "Een zin over een rekening die niet meer geldt", why: "Er staan twee rekeningnummers op, en volgens deze zin geldt er één niet meer. Zo'n zin staat ook op valse facturen.", now: "Laat de leverancier het nieuwe nummer zelf oplezen." },
    en: { title: "A sentence about an account that no longer counts", why: "There are two account numbers on it, and this sentence says that one no longer counts. False invoices carry a sentence like this too.", now: "Let the supplier read the new number out to you." },
  }),
  // Read on from the headline: "Check this yourself."
  account_unread: () => ({
    nl: { title: "We konden het rekeningnummer niet lezen", why: "Het is afgebroken aan het eind van een regel, en de twee delen passen niet bij elkaar.", now: "Ga terug naar de gegevens en typ het nummer over. Dan kijken we het na." },
    en: { title: "We could not read the account number", why: "It is broken off at the end of a line, and the two parts do not fit together.", now: "Go back to the details and type the number over. Then we check it." },
  }),
  account_unchecked: () => ({
    nl: { title: "Dit rekeningnummer konden we niet nakijken", why: "Het is geen IBAN, dus er zijn geen controlecijfers die we kennen.", now: "Vergelijk het met een eerdere betaling." },
    en: { title: "We could not check this account number", why: "It is not an IBAN, so it has no check digits we know.", now: "Compare it with an earlier payment." },
  }),
  account_typed: (v) => ({
    nl: { title: "Jij ziet een ander rekeningnummer dan wij", why: `Jij: ${v.typed}. In het bestand: ${v.read}.`, now: `Kijk het nog eens na. Blijft het anders, betaal dan niet.` },
    en: { title: "You see another account number than we do", why: `You: ${v.typed}. In the file: ${v.read}.`, now: `Look at it once more. If it stays different, do not pay.` },
  }),
  account_unseen: (v) => ({
    nl: { title: "Er zit een rekeningnummer in dat je niet ziet", why: `In het bestand staat ${v.iban}. Op de factuur zie je dat niet.`, now: "" },
    en: { title: "It holds an account number you do not see", why: `The file holds ${v.iban}. You do not see it on the invoice.`, now: "" },
  }),
  text_unseen: (v) => ({
    nl: { title: "In de PDF zit tekst die je niet ziet", why: `Er staat: “${v.text}”. Vaak is dat een rest van een sjabloon.`, now: "Lees zelf of het iets zegt over betalen." },
    en: { title: "The PDF has text you do not see", why: `It says: “${v.text}”. Often that is left over from a template.`, now: "Read for yourself whether it says anything about paying." },
  }),
  // Read on from the headline: "Check this yourself."
  sum_read: (v) => ({
    nl: { title: `${v.sub} en ${v.vat} is samen geen ${v.total}, zoals wij het lezen`, why: "Misschien hoort er nog een bedrag bij, of lazen we er een verkeerd.", now: "Tel ze zelf op. Kom je er niet uit, vraag de leverancier dan om uitleg." },
    en: { title: `${v.sub} and ${v.vat} do not make ${v.total}, as we read it`, why: "Perhaps another amount belongs to it, or we misread one.", now: "Add them up yourself. If it still does not fit, ask the supplier to explain." },
  }),
  holder_other: (v) => ({
    nl: { title: `De rekening staat op naam van “${v.holder}”`, why: v.supplier ? `Als afzender lazen wij ${v.supplier}. Dat kan dezelfde zaak zijn, of een leesfout van ons.` : "Wie de factuur stuurt konden we niet lezen.", now: "Vul bij je bank de naam van de leverancier in en lees wat de naamcontrole zegt." },
    en: { title: `The account is in the name of “${v.holder}”`, why: v.supplier ? `As the sender we read ${v.supplier}. That can be the same business, or our misreading.` : "We could not read who sends the invoice.", now: "Enter the supplier's name at your bank and read what its name check says." },
  }),
  sum: (v) => ({
    nl: { title: "De bedragen zijn samen niet het totaal", why: `Met de getallen die jij bevestigde: ${v.parts} = ${v.sum}. Het totaal is ${v.total}.`, now: "Vraag om een factuur die klopt." },
    en: { title: "The amounts do not make the total", why: `With the numbers you confirmed: ${v.parts} = ${v.sum}. The total is ${v.total}.`, now: "Ask for an invoice that adds up." },
  }),
  vat_rate: (v) => ({
    nl: { title: "De btw past niet bij het percentage", why: `Met de getallen die jij bevestigde: ${v.rate}% van ${v.subtotal} is ${v.expected}. De btw is ${v.tax}.`, now: "Vraag de leverancier om uitleg of een nieuwe factuur." },
    en: { title: "The VAT does not fit the rate", why: `With the numbers you confirmed: ${v.rate}% of ${v.subtotal} is ${v.expected}. The VAT is ${v.tax}.`, now: "Ask the supplier to explain or for a new invoice." },
  }),
  other_supplier: (v) => ({
    nl: { title: "Is dit dezelfde leverancier?", why: `We lazen ${v.a} en ${v.b}.`, now: "Kijk of je de goede eerdere factuur koos." },
    en: { title: "Is this the same supplier?", why: `We read ${v.a} and ${v.b}.`, now: "Look whether you chose the right earlier invoice." },
  }),
  bank_change: () => ({
    nl: { title: "Een zin over een nieuwe rekening", why: "Zo'n zin staat ook op valse facturen.", now: "" },
    en: { title: "A sentence about a new account", why: "False invoices carry a sentence like this too.", now: "" },
  }),
  pay_elsewhere: () => ({
    nl: { title: "Een zin over anders betalen", why: "Dit gaat over betalen buiten een gewone overschrijving om.", now: "" },
    en: { title: "A sentence about paying another way", why: "This is about paying without an ordinary bank transfer.", now: "" },
  }),
  bypass: () => ({
    nl: { title: "Een zin over contact opnemen", why: "Je leverancier mag je altijd bellen. Bel dus juist wel.", now: "" },
    en: { title: "A sentence about getting in touch", why: "You can always call your supplier. So do call.", now: "" },
  }),
  speed: () => ({
    nl: { title: "Een zin over haast", why: "Met haast sla je sneller een controle over.", now: "" },
    en: { title: "A sentence about speed", why: "In a hurry you skip a check sooner.", now: "" },
  }),
  orders: () => ({
    nl: { title: "Een zin voor een programma", why: "Deze zin lijkt bedoeld voor een programma dat facturen leest, niet voor jou.", now: "" },
    en: { title: "A sentence for a program", why: "This sentence seems meant for a program that reads invoices, not for you.", now: "" },
  }),
  approval_claim: () => ({
    nl: { title: "Een zin over goedkeuring", why: "Wat jullie hebben goedgekeurd, weten jullie zelf het best.", now: "" },
    en: { title: "A sentence about approval", why: "What you have approved, you know best yourselves.", now: "" },
  }),
  hidden_chars: () => ({
    nl: { title: "Een regel met tekens die je niet ziet", why: "In deze regel zitten tekens die je niet ziet. Een programma kan iets anders lezen dan jij.", now: "" },
    en: { title: "A line with characters you cannot see", why: "This line holds characters you cannot see. A program may read something other than you do.", now: "" },
  }),
  hidden_text: (v) => ({
    nl: { title: "In de PDF staat tekst die je niet ziet", why: `Er staat: “${v.text}”. Soms is dat een rest van een sjabloon, soms is het voor een programma bedoeld.`, now: "Laat deze factuur niet automatisch verwerken. Vraag de leverancier om een nieuwe." },
    en: { title: "The PDF holds text you cannot see", why: `It says: “${v.text}”. It can be left over from a template, or meant for a program.`, now: "Do not let software process this invoice. Ask the supplier for a new one." },
  }),
  mixed_letters: (v) => ({
    nl: { title: "In de naam staan letters uit een ander alfabet", why: `In “${v.name}” lijkt een letter gewoon, maar is het niet. Zo ziet een andere naam er hetzelfde uit.`, now: "Typ de naam zelf in het register in." },
    en: { title: "The name has letters from another alphabet", why: `In “${v.name}” a letter looks ordinary but is not. Another name then looks the same.`, now: "Type the name into the register yourself." },
  }),
  vat_form: (v) => ({
    nl: { title: "Dit btw-nummer heeft niet de goede vorm", why: `${v.id} past niet bij hoe een btw-nummer eruitziet.`, now: LOOK_NL(v) },
    en: { title: "This VAT number does not have the right form", why: `${v.id} does not fit how a VAT number looks.`, now: LOOK_EN(v) },
  }),
  vat_digits: (v) => ({
    nl: { title: "Dit btw-nummer klopt niet", why: `De vorm van ${v.id} is goed, maar de cijfers passen niet bij elkaar.`, now: LOOK_NL(v) },
    en: { title: "This VAT number is not right", why: `The form of ${v.id} is good, but its digits do not fit together.`, now: LOOK_EN(v) },
  }),
  kvk_form: (v) => ({
    nl: { title: "Dit KvK-nummer heeft niet de goede lengte", why: `Een KvK-nummer heeft acht cijfers. Hier staan er ${v.n}.`, now: "Zoek het bedrijf op naam op bij de KvK en vergelijk het adres." },
    en: { title: "This KvK number does not have the right length", why: `A Dutch trade register number has eight digits. This one has ${v.n}.`, now: "Look the company up by name at the KvK and compare the address." },
  }),
  due_before: (v) => ({
    nl: { title: "De vervaldatum ligt voor de factuurdatum", why: `Factuur van ${v.date}, te betalen voor ${v.due}. Dat kan niet allebei.`, now: "Vraag welke datum klopt." },
    en: { title: "The due date is before the invoice date", why: `Invoice of ${v.date}, to be paid by ${v.due}. Both cannot be right.`, now: "Ask which date is right." },
  }),
  due_past: (v) => ({
    nl: { title: "De vervaldatum is voorbij", why: `Hij moest voor ${v.due} betaald zijn. Misschien is dat al gebeurd.`, now: "Zoek het factuurnummer op in je administratie voor je betaalt." },
    en: { title: "The due date has passed", why: `It was to be paid by ${v.due}. Perhaps it already was.`, now: "Look the invoice number up in your books before you pay." },
  }),
  date_future: (v) => ({
    nl: { title: "De factuurdatum ligt in de toekomst", why: `Er staat ${v.date}.`, now: "Vraag de leverancier om de juiste datum." },
    en: { title: "The invoice date is in the future", why: `It says ${v.date}.`, now: "Ask the supplier for the right date." },
  }),
  offer: () => ({
    nl: { title: "Een zin over een aanbod", why: "Soms is een aanbod opgemaakt als een factuur.", now: "" },
    en: { title: "A sentence about an offer", why: "Sometimes an offer is laid out as an invoice.", now: "" },
  }),
  credit_asks: (v) => ({
    nl: { title: "Creditnota, en toch te betalen", why: `Er staat creditnota op, en ook ${v.total} om te betalen.`, now: "Vraag de leverancier of je moet betalen of geld terugkrijgt." },
    en: { title: "A credit note, and yet to be paid", why: `It says credit note, and also ${v.total} to pay.`, now: "Ask the supplier whether you must pay or get money back." },
  }),
  credit_note: () => ({
    nl: { title: "Dit is een creditnota", why: "Er valt niets te betalen.", now: "" },
    en: { title: "This is a credit note", why: "There is nothing to pay.", now: "" },
  }),
  reminder: () => ({
    nl: { title: "Dit lijkt een herinnering", why: "De eerste factuur kan al betaald zijn, of nooit zijn gekomen.", now: "Zoek de eerste factuur op. Vergelijk het rekeningnummer en het bedrag." },
    en: { title: "This looks like a reminder", why: "The first invoice may be paid already, or never have arrived.", now: "Find the first invoice. Compare the account number and the amount." },
  }),
  no_account: () => ({
    nl: { title: "We vonden geen rekeningnummer", why: "Het belangrijkste konden we dus niet nakijken. Misschien staat het in een plaatje.", now: "Staat het er wel, typ het dan over bij de velden." },
    en: { title: "We found no account number", why: "So we could not check what matters most. It may be inside a picture.", now: "If it is there, type it into the fields." },
  }),
  picture_over: (v) => ({
    nl: { title: "Er ligt iets over de tekst", why: `Daaronder staat: “${v.text}”. Wat jij ziet kan iets anders zijn dan wat wij lazen.`, now: `Vergelijk dit met wat je op de factuur ziet. Is het anders, betaal dan niet.` },
    en: { title: "Something lies over the text", why: `Underneath it says: “${v.text}”. What you see may differ from what we read.`, now: `Compare this with what you see on the invoice. If it differs, do not pay.` },
  }),
  note: (v) => ({
    nl: { title: "Er is iets op de factuur gezet", why: v.text ? `Los op de pagina gezet of ingevuld: “${v.text}”.` : "Er ligt een stempel, vorm of notitie op de pagina. Wat erin staat kunnen we niet lezen.", now: `Staat er een rekeningnummer of bedrag in, betaal dan nog niet.` },
    en: { title: "Something was put on the invoice", why: v.text ? `Added on top of the page or filled in: “${v.text}”.` : "A stamp, shape or note lies on the page. We cannot read what is in it.", now: `If it holds an account number or an amount, do not pay yet.` },
  }),
  several_invoices: () => ({
    nl: { title: "Er zit meer dan één factuur in dit bestand", why: "Elke factuur heeft een eigen nummer, bedrag en datum. Wij keken ze niet apart na.", now: "Bewaar elke factuur als eigen PDF en kijk ze één voor één na." },
    en: { title: "There is more than one invoice in this file", why: "Each has its own number, amount and date. We did not check them one by one.", now: "Save each invoice as its own PDF and check them one by one." },
  }),
  two_to_pay: (v) => ({
    nl: { title: "Er staan twee bedragen om te betalen", why: `Eerst ${v.first}, op een latere bladzijde ${v.other}.`, now: "Vraag de leverancier welk bedrag je moet betalen, en waarvoor het andere is." },
    en: { title: "There are two amounts to pay", why: `First ${v.first}, on a later page ${v.other}.`, now: "Ask the supplier which amount to pay, and what the other is for." },
  }),
  page_unread: (v) => ({
    nl: { title: `We konden bladzijde ${v.pages} niet goed lezen`, why: "Daar staat een plaatje of tekening.", now: "Bekijk die bladzijde zelf. Staat er een rekeningnummer of bedrag, typ dat dan over bij de velden." },
    en: { title: `We could not read page ${v.pages} well`, why: "It holds a picture or a drawing.", now: "Look at that page yourself. If it holds an account number or an amount, type it into the fields." },
  }),
  not_compared: (v) => ({
    nl: { title: `We konden het ${v.list} niet vergelijken`, why: v.more ? "In het eerdere bestand zit meer dan één factuur." : "We konden het niet op allebei de facturen lezen.", now: "Leg de twee facturen zelf naast elkaar." },
    en: { title: `We could not compare the ${v.list}`, why: v.more ? "The earlier file holds more than one invoice." : "We could not read it on both invoices.", now: "Lay the two invoices beside each other yourself." },
  }),
  missing: (v) => ({
    nl: { title: `We vonden geen ${v.list}`, why: "Op een gewone factuur staat dat wel. Misschien staat het er anders op dan wij lezen.", now: "Kijk zelf op de factuur. Staat het er echt niet, vraag er dan om." },
    en: { title: `We found no ${v.list}`, why: "An ordinary invoice has it. It may be printed in a way we do not read.", now: "Look at the invoice yourself. If it is not there, ask for it." },
  }),
  account_changed: (v) => ({
    nl: { title: v.told ? "Je gaat naar een ander nummer betalen dan eerder" : "Het rekeningnummer is anders dan op je eerdere factuur", why: `Eerst ${v.before}, nu ${v.after}.`, now: "Laat de leverancier het nummer zelf oplezen." },
    en: { title: v.told ? "You are going to pay to another number than before" : "The account number differs from your earlier invoice", why: `First ${v.before}, now ${v.after}.`, now: "Let the supplier read the number out to you." },
  }),
  same_number: (v) => ({
    nl: { title: "Dit is misschien twee keer dezelfde factuur", why: v.total ? `Allebei hebben ze nummer ${v.no} en ${v.total}.` : `Allebei hebben ze nummer ${v.no}. Het bedrag konden we niet vergelijken.`, now: "Kijk in je bank of er al één betaald is. Zo nee, vraag welke van de twee geldt." },
    en: { title: "This may be the same invoice twice", why: v.total ? `Both have number ${v.no} and ${v.total}.` : `Both have number ${v.no}. We could not compare the amount.`, now: "Look in your bank whether one was paid. If not, ask which of the two counts." },
  }),
  same_number_other_amount: (v) => ({
    nl: { title: "Hetzelfde factuurnummer, een ander bedrag", why: `Nummer ${v.no} staat op allebei: eerst ${v.before}, nu ${v.after}.`, now: "Vraag welke van de twee geldt." },
    en: { title: "The same invoice number, another amount", why: `Number ${v.no} is on both: first ${v.before}, now ${v.after}.`, now: "Ask which of the two counts." },
  }),
  same_amount: (v) => ({
    nl: { title: "Hetzelfde bedrag, een ander factuurnummer", why: `Allebei ${v.total}. Gewoon bij een abonnement. Het kan ook één levering zijn, twee keer gefactureerd.`, now: "Kijk of je er twee leveringen of twee maanden bij hebt." },
    en: { title: "The same amount, another invoice number", why: `Both ${v.total}. Ordinary with a subscription. It can also be one delivery billed twice.`, now: "Look whether you have two deliveries or two months to match." },
  }),
  account_same: (v) => ({
    nl: { title: "Het rekeningnummer is op allebei hetzelfde", why: `Op allebei staat ${v.iban}. Dat zegt iets als de eerdere betaling goed is aangekomen.${v.also ? ` Op deze factuur staat ook ${v.also}.` : ""}`, now: "Weet je dat niet zeker, vraag het dan na bij de leverancier." },
    en: { title: "The account number is the same on both", why: `Both say ${v.iban}. That means something if the earlier payment arrived well.${v.also ? ` This invoice also has ${v.also}.` : ""}`, now: "If you are not sure of that, ask the supplier." },
  }),
};
