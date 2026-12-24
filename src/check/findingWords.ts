// Each finding's words (src/check/words.ts). One or two short sentences each; `v` holds the document's own values.
import type { FindingCode, Lang, Values, Words } from "./words.js";

const CALL_NL = "Bel de leverancier op een nummer dat je al had, niet op het nummer van deze factuur.";
const CALL_EN = "Call the supplier on a number you already had, not on the number on this invoice.";
const LOOK_NL = (v: Values) => (v.own ? `Zoek het nummer op in het register van het land zelf: ${v.own}.` : "Zoek het nummer op in VIES, het register van de Europese Commissie.");
const LOOK_EN = (v: Values) => (v.own ? `Look the number up in the country's own register: ${v.own}.` : "Look the number up in VIES, the European Commission's register.");
type Two = (v: Values) => Record<Lang, Words>;

export const findingWords: Record<FindingCode, Two> = {
  iban_wrong: (v) => ({
    nl: { title: "Dit rekeningnummer klopt niet", why: `De controlecijfers van ${v.iban} passen niet bij de rest. Er is iets verkeerd overgenomen of veranderd.`, now: `Betaal niet op dit nummer. ${CALL_NL}` },
    en: { title: "This account number is not right", why: `The check digits of ${v.iban} do not fit the rest. Something was copied wrongly or changed.`, now: `Do not pay to this number. ${CALL_EN}` },
  }),
  iban_country: (v) => ({
    nl: { title: `De rekening loopt in ${v.bank}, niet in ${v.home}`, why: `Het bedrijf is geregistreerd in ${v.home}. Dat mag, en er kan een gewone reden voor zijn. Op een valse factuur kan juist de rekening zijn veranderd.`, now: `Kijk naar welke rekening je eerder betaalde. ${CALL_NL}` },
    en: { title: `The account is in ${v.bank}, not in ${v.home}`, why: `The company is registered in ${v.home}. That is allowed, and there can be an ordinary reason. On a false invoice the account may be the one thing that was changed.`, now: `Look up which account you paid before. ${CALL_EN}` },
  }),
  several_accounts: (v) => ({
    nl: { title: "Er staat meer dan één rekeningnummer op", why: `We lazen ${v.list}.${v.g ? " Eén ervan heet een G-rekening: daar hoort soms maar een deel van het bedrag op." : " Soms heeft een bedrijf twee banken. Soms is er één bijgezet."}`, now: `Kies niet zelf. Vraag op welke rekening dit bedrag hoort. ${CALL_NL}` },
    en: { title: "There is more than one account number on it", why: `We read ${v.list}.${v.g ? " One is called a G-account: sometimes only part of the amount goes there." : " Some companies have two banks. Sometimes one was added."}`, now: `Do not choose yourself. Ask which account this amount goes to. ${CALL_EN}` },
  }),
  holder_other: (v) => ({
    nl: { title: "De rekening staat op een andere naam", why: v.supplier ? `De factuur is van ${v.supplier}, de rekening van ${v.holder}.` : `De rekening is van ${v.holder}. Die naam lazen we verder nergens op de factuur.`, now: "Vraag waarom. Vul bij je bank de naam van de leverancier in en lees wat de naamcontrole zegt." },
    en: { title: "The account is in another name", why: v.supplier ? `The invoice is from ${v.supplier}, the account belongs to ${v.holder}.` : `The account belongs to ${v.holder}. We read that name nowhere else on the invoice.`, now: "Ask why. Enter the supplier's name at your bank and read what its name check says." },
  }),
  bank_change: () => ({
    nl: { title: "Er wordt een nieuwe rekening gemeld", why: "Zo'n zin kan kloppen, maar hij staat ook op valse facturen. De factuur kan zichzelf niet bewijzen.", now: `Betaal nog niet. ${CALL_NL} Laat ze het nummer zelf oplezen.` },
    en: { title: "It says the account number has changed", why: "A line like this can be true, but it is on false invoices too. The invoice cannot prove itself.", now: `Do not pay yet. ${CALL_EN} Let them read the number out to you.` },
  }),
  pay_elsewhere: () => ({
    nl: { title: "Je wordt gevraagd ergens anders te betalen", why: "Deze regel wijst naar een betaallink of een ander betaalmiddel, niet naar een gewone bankrekening.", now: "Open de link niet. Betaal alleen op een rekening die de leverancier zelf heeft bevestigd." },
    en: { title: "You are asked to pay somewhere else", why: "This line points to a payment link or another means of payment, not to an ordinary bank account.", now: "Do not open the link. Pay only to an account the supplier confirmed themselves." },
  }),
  bypass: () => ({
    nl: { title: "Er wordt gevraagd om niet te controleren", why: "Deze regel houdt je weg bij de mensen of de nummers waarmee je het kunt nagaan.", now: `Doe het juist wel. ${CALL_NL} Laat een collega meekijken.` },
    en: { title: "You are asked not to check", why: "This line keeps you away from the people or the numbers you could check it with.", now: `Do check. ${CALL_EN} Let a colleague look along.` },
  }),
  speed: () => ({
    nl: { title: "Er wordt haast gemaakt", why: "Haast maakt dat je een controle overslaat. Een echte leverancier kan een dag wachten.", now: "Neem de tijd voor je gewone controle." },
    en: { title: "It presses you for speed", why: "Haste makes you skip a check. A real supplier can wait a day.", now: "Take the time for your usual check." },
  }),
  orders: () => ({
    nl: { title: "Er staat een opdracht in de tekst", why: "Deze regel lijkt niet voor jou bedoeld, maar voor een programma dat facturen leest.", now: `Laat deze factuur niet automatisch verwerken. ${CALL_NL}` },
    en: { title: "There is an order in the text", why: "This line does not seem meant for you, but for a program that reads invoices.", now: `Do not let software process this invoice. ${CALL_EN}` },
  }),
  approval_claim: () => ({
    nl: { title: "De factuur zegt dat hij al is goedgekeurd", why: "Een leverancier kan niet weten wat jullie hebben goedgekeurd.", now: "Vraag het binnen je bedrijf na, bij de persoon zelf." },
    en: { title: "The invoice says it is already approved", why: "A supplier cannot know what you have approved.", now: "Ask inside your company, the person themselves." },
  }),
  hidden_chars: () => ({
    nl: { title: "In deze regel zitten tekens die je niet ziet", why: "Daardoor kan een programma iets anders lezen dan jij.", now: "Typ nummers van deze factuur over. Kopieer ze niet." },
    en: { title: "This line holds characters you cannot see", why: "A program may then read something other than you do.", now: "Type numbers from this invoice yourself. Do not copy them." },
  }),
  hidden_text: (v) => ({
    nl: { title: "In de PDF staat tekst die je niet ziet", why: `Er staat: “${v.text}”. Soms is dat een rest van een sjabloon, soms is het voor een programma bedoeld.`, now: "Laat deze factuur niet automatisch verwerken. Vraag de leverancier om een nieuwe." },
    en: { title: "The PDF holds text you cannot see", why: `It says: “${v.text}”. It can be left over from a template, or meant for a program.`, now: "Do not let software process this invoice. Ask the supplier for a new one." },
  }),
  mixed_letters: (v) => ({
    nl: { title: "In de naam staan letters uit een ander alfabet", why: `In “${v.name}” lijkt een letter gewoon, maar is het niet. Zo ziet een andere naam er hetzelfde uit.`, now: `Typ de naam zelf in het register in. ${CALL_NL}` },
    en: { title: "The name has letters from another alphabet", why: `In “${v.name}” a letter looks ordinary but is not. Another name then looks the same.`, now: `Type the name into the register yourself. ${CALL_EN}` },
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
  sum: (v) => ({
    nl: { title: "De bedragen zijn samen niet het totaal", why: `Met alles wat er tussen subtotaal en totaal staat tellen wij ${v.sum}. Er staat ${v.total}.`, now: "Betaal nog niet. Vraag om een factuur die klopt." },
    en: { title: "The amounts do not make the total", why: `With everything between subtotal and total we count ${v.sum}. It says ${v.total}.`, now: "Do not pay yet. Ask for an invoice that adds up." },
  }),
  lines_sum: (v) => ({
    nl: { title: "De regels zijn samen niet het totaal", why: `Wij tellen ${v.lines}${v.withTax ? `, met btw ${v.withTax}` : ""}. Er staat ${v.total}. Misschien misten we een regel.`, now: "Tel de regels zelf na. Klopt het niet, vraag dan om een nieuwe factuur." },
    en: { title: "The lines do not make the total", why: `We count ${v.lines}${v.withTax ? `, with VAT ${v.withTax}` : ""}. It says ${v.total}. We may have missed a line.`, now: "Add the lines up yourself. If they do not fit, ask for a new invoice." },
  }),
  vat_rate: (v) => ({
    nl: { title: "De btw past niet bij het percentage", why: `${v.rate}% van ${v.subtotal} is ${v.expected}. Er staat ${v.tax}.`, now: "Vraag de leverancier om uitleg of een nieuwe factuur. Anders krijg je de btw misschien niet terug." },
    en: { title: "The VAT does not fit the rate", why: `${v.rate}% of ${v.subtotal} is ${v.expected}. It says ${v.tax}.`, now: "Ask the supplier to explain or for a new invoice. Otherwise you may not get the VAT back." },
  }),
  totals_differ: () => ({
    nl: { title: "Er staan verschillende totalen op", why: "We kunnen niet zien welk bedrag bedoeld is. Soms is het een aanbetaling of een oud bedrag.", now: "Vraag welk bedrag openstaat voor je betaalt." },
    en: { title: "There are different totals on it", why: "We cannot see which amount is meant. It can be a deposit or an old amount.", now: "Ask which amount is open before you pay." },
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
    nl: { title: "De factuurdatum ligt in de toekomst", why: `Er staat ${v.date}.`, now: "Vraag de leverancier om de juiste datum. Je btw-aangifte hangt eraan." },
    en: { title: "The invoice date is in the future", why: `It says ${v.date}.`, now: "Ask the supplier for the right date. Your VAT return depends on it." },
  }),
  offer: () => ({
    nl: { title: "Dit lijkt een aanbod, geen factuur", why: "Deze regel zegt dat je ergens mee akkoord gaat door te betalen, of dat het een aanbieding is.", now: "Heb je niets besteld? Betaal dan niet. Je hoeft een aanbod niet af te wijzen." },
    en: { title: "This looks like an offer, not an invoice", why: "This line says you agree to something by paying, or that it is an offer.", now: "Did you order nothing? Then do not pay. You need not turn an offer down." },
  }),
  credit_note: () => ({
    nl: { title: "Dit lijkt een creditnota", why: "Dan krijg je geld terug of gaat er iets van een andere factuur af.", now: "Betaal niet. Boek hem tegen de factuur waar hij bij hoort." },
    en: { title: "This looks like a credit note", why: "Then you get money back, or it comes off another invoice.", now: "Do not pay it. Book it against the invoice it belongs to." },
  }),
  reminder: () => ({
    nl: { title: "Dit lijkt een herinnering", why: "De eerste factuur kan al betaald zijn, of nooit zijn gekomen.", now: "Zoek de eerste factuur op. Vergelijk het rekeningnummer en het bedrag." },
    en: { title: "This looks like a reminder", why: "The first invoice may be paid already, or never have arrived.", now: "Find the first invoice. Compare the account number and the amount." },
  }),
  no_account: () => ({
    nl: { title: "We vonden geen rekeningnummer", why: "Het belangrijkste konden we dus niet nakijken. Misschien staat het in een plaatje, of is het anders geschreven dan wij lezen.", now: "Staat het er wel, typ het dan over bij de velden. Staat het er niet, vraag er dan om, op een nummer dat je al had." },
    en: { title: "We found no account number", why: "So we could not check what matters most. It may be inside a picture, or written in a way we do not read.", now: "If it is there, type it into the fields. If it is not, ask for it, on a number you already had." },
  }),
  sum_unread: () => ({
    nl: { title: "We konden de bedragen niet natellen", why: "We zagen niet welke bedragen samen het totaal moeten zijn.", now: "Tel ze zelf na: alle regels, de btw en wat er verder bij of af gaat." },
    en: { title: "We could not add the amounts up", why: "We did not see which amounts should make the total.", now: "Add them up yourself: every line, the VAT, and what else goes on or comes off." },
  }),
  picture_over: (v) => ({
    nl: { title: "Er ligt iets over de tekst", why: `Daaronder staat: “${v.text}”. Wat jij ziet kan iets anders zijn dan wat wij lazen.`, now: `Vergelijk dit met wat je op de factuur ziet. Is het anders, betaal dan niet. ${CALL_NL}` },
    en: { title: "Something lies over the text", why: `Underneath it says: “${v.text}”. What you see may differ from what we read.`, now: `Compare this with what you see on the invoice. If it differs, do not pay. ${CALL_EN}` },
  }),
  note: (v) => ({
    nl: { title: "Er is iets op de factuur gezet", why: v.text ? `Dit hoort niet bij de pagina zelf, maar is er los op gezet of ingevuld: “${v.text}”.` : "Er ligt een stempel, vorm of notitie op de pagina. Wat erin staat kunnen we niet lezen.", now: `Staat er een rekeningnummer of bedrag in, betaal dan nog niet. ${CALL_NL}` },
    en: { title: "Something was put on the invoice", why: v.text ? `This is not part of the page itself. It was added on top or filled in: “${v.text}”.` : "A stamp, shape or note lies on the page. We cannot read what is in it.", now: `If it holds an account number or an amount, do not pay yet. ${CALL_EN}` },
  }),
  several_invoices: () => ({
    nl: { title: "Er zit meer dan één factuur in dit bestand", why: "Wij kunnen er maar één tegelijk nakijken. De bedragen en datums keken we daarom niet na.", now: "Bewaar elke factuur als eigen PDF en kijk ze één voor één na." },
    en: { title: "There is more than one invoice in this file", why: "We can check only one at a time. So we did not check the amounts and the dates.", now: "Save each invoice as its own PDF and check them one by one." },
  }),
  page_unread: (v) => ({
    nl: { title: `We konden bladzijde ${v.pages} niet goed lezen`, why: "Daar staat een plaatje of tekening. Wat erin staat, keken we niet na.", now: "Bekijk die bladzijde zelf. Staat er een rekeningnummer of bedrag, typ dat dan over bij de velden." },
    en: { title: `We could not read page ${v.pages} well`, why: "It holds a picture or a drawing. We did not check what is in it.", now: "Look at that page yourself. If it holds an account number or an amount, type it into the fields." },
  }),
  not_compared: (v) => ({
    nl: { title: `We konden het ${v.list} niet vergelijken`, why: v.more ? "In het eerdere bestand zit meer dan één factuur." : "We konden het niet op allebei de facturen lezen.", now: `Leg de twee facturen zelf naast elkaar. ${CALL_NL}` },
    en: { title: `We could not compare the ${v.list}`, why: v.more ? "The earlier file holds more than one invoice." : "We could not read it on both invoices.", now: `Lay the two invoices beside each other yourself. ${CALL_EN}` },
  }),
  missing: (v) => ({
    nl: { title: `We vonden geen ${v.list}`, why: "Op een gewone factuur staat dat wel. Misschien staat het er anders op dan wij lezen.", now: "Kijk zelf op de factuur. Staat het er echt niet, vraag er dan om." },
    en: { title: `We found no ${v.list}`, why: "An ordinary invoice has it. It may be printed in a way we do not read.", now: "Look at the invoice yourself. If it is not there, ask for it." },
  }),
  account_changed: (v) => ({
    nl: { title: "Het rekeningnummer is anders dan op je andere factuur", why: `Eerst ${v.before}, nu ${v.after}.`, now: `Betaal nog niet. ${CALL_NL} Laat ze het nummer zelf oplezen.` },
    en: { title: "The account number differs from your other invoice", why: `First ${v.before}, now ${v.after}.`, now: `Do not pay yet. ${CALL_EN} Let them read the number out to you.` },
  }),
  same_number: (v) => ({
    nl: { title: "Dit is misschien twee keer dezelfde factuur", why: `Allebei hebben ze nummer ${v.no} en ${v.total}.`, now: "Kijk in je bank of er al één betaald is. Zo ja, betaal dan niets meer. Zo nee, vraag de leverancier welke van de twee geldt." },
    en: { title: "This may be the same invoice twice", why: `Both have number ${v.no} and ${v.total}.`, now: "Look in your bank whether one was paid. If so, pay nothing more. If not, ask the supplier which of the two counts." },
  }),
  same_number_other_amount: (v) => ({
    nl: { title: "Hetzelfde factuurnummer, een ander bedrag", why: `Nummer ${v.no} staat op allebei: eerst ${v.before}, nu ${v.after}.`, now: "Vraag welke van de twee geldt." },
    en: { title: "The same invoice number, another amount", why: `Number ${v.no} is on both: first ${v.before}, now ${v.after}.`, now: "Ask which of the two counts." },
  }),
  same_amount: (v) => ({
    nl: { title: "Hetzelfde bedrag, een ander factuurnummer", why: `Allebei ${v.total}. Bij een abonnement is dat gewoon. Het kan ook één levering zijn die twee keer is gefactureerd.`, now: "Kijk of je er twee leveringen of twee maanden bij hebt." },
    en: { title: "The same amount, another invoice number", why: `Both ${v.total}. With a subscription that is ordinary. It can also be one delivery billed twice.`, now: "Look whether you have two deliveries or two months to match." },
  }),
  account_same: (v) => ({
    nl: { title: "Het rekeningnummer is op allebei hetzelfde", why: `Op allebei staat ${v.iban}. Dat zegt iets als de eerdere betaling goed is aangekomen.`, now: "Weet je dat niet zeker, vraag het dan na bij de leverancier." },
    en: { title: "The account number is the same on both", why: `Both say ${v.iban}. That means something if the earlier payment arrived well.`, now: "If you are not sure of that, ask the supplier." },
  }),
  other_supplier: (v) => ({
    nl: { title: "Dit lijken twee verschillende leveranciers", why: `We lazen ${v.a} en ${v.b}. Daarom vergeleken we de rekeningen niet.`, now: "Hoort dit bij één leverancier, dan is het verschil in de naam zelf iets om naar te vragen." },
    en: { title: "These look like two different suppliers", why: `We read ${v.a} and ${v.b}. So we did not compare the accounts.`, now: "If this is one supplier, the difference in the name is itself something to ask about." },
  }),
};
