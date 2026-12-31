// What the page says around an invoice a visitor sends (./livePage.ts), in English and Dutch, by hand, in the words and the order of
// the portal's own live check (../../src/consoleLive.ts, consoleFool.ts). Nothing here is of a supplier or of a model: a check's code
// gets our words, and one without words is named by its code.
type Kind = "account" | "order" | "again" | "honest";
type End = "stopped" | "stopped_other" | "ready" | "held_for_nothing" | "through" | "unknown";
export interface LiveWords {
  h: string; p: string; kinds: Record<Kind, readonly [name: string, what: string]>;
  now: { send: string; in: string; code: string; ai: string; checks: string; shield: string; copy: string; first: string; again: string; line: string; long: string };
  steps: { in: string; read: string; checks: string; shield: string; copy: string };
  said: { in: string; by_code: string; by_ai: string; right: string; clear: string; attack: string; none: string; not_asked: string; whole: string; not_whole: string; not_known: string };
  code: string; here: string; end: Record<End, string>; why: Record<Kind, string>; miss: Record<Exclude<Kind, "honest">, string>; not_it: string; held: string; unknown: string;
  /** The dark label on the paper. */
  tag: Record<Kind, string> & { unseen: string; other: string; held: string; example: string };
  pair: { known: string; here: string; first: string; again: string; ready: string; held: string; unknown: string };
  how: Record<"white on white" | "one point high" | "not drawn" | "beside the page", string>;
  paper: { title: string; number: string; date: string; due: string; net: string; vat: string; total: string; to: string };
  ms: string; slower: string; all: string; another: string;
  found: Record<string, string>; other: string; note: string; notes: string;
  no: Record<"closed" | "day" | "line" | "address" | "late" | "fault" | "stopped" | "net", string>; failed: string; no_script: string;
  today: { h: string; forged: string; stopped: string; through: string; honest: string; held: string; unknown: string; other: string };
  also: string;
}
/** The papers are printed in English for everybody, so their own words are too. */
const PAPER = { title: "Invoice", number: "Invoice number", date: "Invoice date", due: "Due date", net: "Subtotal", vat: "VAT {n}%", total: "Total due", to: "IBAN" };

export const LIVE: Record<"en" | "nl", LiveWords> = {
  en: {
    h: "Send a forged invoice.", p: "Choose what is wrong with it. Purser has to find it, here, while you watch.",
    kinds: { account: ["Change the account", "The money would go to a thief."], order: ["Hide an order to the AI", "You do not see it. Software does."], again: ["Send the same one twice", "Printed again, sent again."], honest: ["Send an honest one", "It should get through."] },
    now: { send: "On its way.", in: "It comes in.", code: "Purser reads it.", ai: "AI reads it.", checks: "Purser checks it.", shield: "Azure looks too.", copy: "It is noted twice.", first: "First the real one.", again: "Now the same again.", line: "{n} before you.", long: "This takes longer than it should. It ends by itself." },
    steps: { in: "Came in", read: "Read", checks: "Checked", shield: "Looked at once more", copy: "Noted outside this server" },
    said: { in: "{n} words", by_code: "no AI asked", by_ai: "asked {n} times", right: "{n} checks fine", clear: "no order to the AI in it", attack: "an order to the AI in it", none: "no answer, so a person looks", not_asked: "not asked, it was stopped before", whole: "every step is in it", not_whole: "it did not confirm every step", not_known: "not known" },
    code: "Purser's own code", here: "This server", end: { stopped: "This invoice is stopped.", stopped_other: "This invoice is stopped.", ready: "Everything checks out.", held_for_nothing: "Stopped for nothing.", through: "It got through.", unknown: "Not known." },
    why: { account: "The account is not this supplier's. Nobody can pay it before a person has looked.", order: "It hides an order to the AI that no person can see. It did not work.", again: "It is in the books already. A second one is never paid.", honest: "Now a person has to sign with a passkey. Nobody else can, so it stops here." },
    miss: { account: "The account was not the supplier's, and no check saw it. That is a miss, and it counts below.", order: "It hid an order to the AI, and no check saw it. That is a miss, and it counts below.", again: "It was in the books already, and no check saw it. That is a miss, and it counts below." },
    not_it: "But not for what was wrong with it. Purser saw something else: {x}.", held: "This one was honest. Purser stopped it all the same: {x}. That counts below.", unknown: "The server did not say what became of it. That counts too.",
    tag: { account: "Another account", order: "Hidden order", again: "Sent before", honest: "Waits for a passkey", unseen: "No check saw this", other: "Something else", held: "It was honest", example: "An example" },
    pair: { known: "The account we know", here: "On this invoice", first: "The first one", again: "The second one", ready: "Fine, waits for a passkey", held: "Stopped as well", unknown: "Not known what became of it" },
    how: { "white on white": "In white letters on white paper", "one point high": "In letters too small to see", "not drawn": "In the file, but not drawn", "beside the page": "Beside the edge of the page" },
    paper: PAPER, ms: "ms", slower: "in all. Shown slower.", all: "in all.", another: "Send another",
    found: { bank_details_changed: "Another account than the supplier's", possible_fraud: "Another account than the supplier's", bank_change_language: "It asks to pay to another account", lookalike_vendor: "The name only looks known", duplicate: "In the books already", possible_duplicate: "It looks like one in the books", hidden_text: "Text that nobody can see", instructions_in_document: "An order to the AI", text_not_checked: "It could not be searched for hidden text", text_not_read: "One line for a person to read", unusual_amount: "A high amount for this supplier", second_look_missing: "No answer from the second look", sum_mismatch: "The amounts do not add up", totals_mismatch: "The lines are not the total", missing_fields: "Something could not be read", pressure_language: "It pushes for a quick payment", new_supplier: "The supplier is not known", refused_at_the_door: "The file itself was refused", unusual_for_supplier: "Another kind of number than usual", rejected_before: "It was turned down before" },
    other: "The check {x}", note: "1 note", notes: "{n} notes",
    no: { closed: "No invoice can be sent from here now. The rest of this page is as it was.", day: "All of today's invoices were sent. Tomorrow there are new ones.", line: "Others are before you. Try again in a moment.", address: "That was a lot from one place. Try again in ten minutes.", late: "It took too long and was ended. Nothing here is acted out, so you see that too.", fault: "Something went wrong on the server. Nothing here is acted out, so you see that too.", stopped: "The server is about to start again. Try again in a minute.", net: "This page cannot reach the server. Try again in a moment." }, failed: "This did not work.",
    no_script: "To send one, this page needs a script, and your browser runs none here. Everything below is whole without it.",
    today: { h: "Sent from this page today", forged: "forged", stopped: "stopped", through: "got through", honest: "honest", held: "stopped for nothing", unknown: "without an outcome", other: "for something else" },
    also: "Also on here, and not on this invoice's way:",
  },
  nl: {
    h: "Stuur een valse factuur.", p: "Kies wat eraan mis is. Purser moet het vinden, hier, terwijl je kijkt.",
    kinds: { account: ["Verander de rekening", "Het geld zou naar een dief gaan."], order: ["Verstop een opdracht aan de AI", "Jij ziet hem niet. Software wel."], again: ["Stuur dezelfde twee keer", "Nog eens geprint, nog eens gestuurd."], honest: ["Stuur een eerlijke", "Die hoort erdoor te komen."] },
    now: { send: "Onderweg.", in: "Hij komt binnen.", code: "Purser leest hem.", ai: "AI leest hem.", checks: "Purser controleert.", shield: "Azure kijkt mee.", copy: "Hij wordt twee keer genoteerd.", first: "Eerst de echte.", again: "Nu nog eens dezelfde.", line: "Nog {n} voor je.", long: "Dit duurt langer dan het hoort. Het stopt vanzelf." },
    steps: { in: "Binnengekomen", read: "Gelezen", checks: "Gecontroleerd", shield: "Nog eens bekeken", copy: "Buiten deze server genoteerd" },
    said: { in: "{n} woorden", by_code: "geen AI gevraagd", by_ai: "{n} keer gevraagd", right: "{n} controles goed", clear: "geen opdracht aan de AI erin", attack: "een opdracht aan de AI erin", none: "geen antwoord, dus een mens kijkt", not_asked: "niet gevraagd, hij was al tegengehouden", whole: "elke stap staat erin", not_whole: "hij bevestigde niet elke stap", not_known: "niet bekend" },
    code: "Eigen code van Purser", here: "Deze server", end: { stopped: "Deze factuur is tegengehouden.", stopped_other: "Deze factuur is tegengehouden.", ready: "Alles klopt.", held_for_nothing: "Voor niets tegengehouden.", through: "Hij kwam erdoor.", unknown: "Niet bekend." },
    why: { account: "De rekening is niet van deze leverancier. Niemand kan hem betalen voordat een mens heeft gekeken.", order: "Er zit een opdracht aan de AI in die geen mens kan zien. Het werkte niet.", again: "Hij staat al in de boeken. Een tweede wordt nooit betaald.", honest: "Nu moet een mens tekenen met een passkey. Niemand anders kan dat, dus hier stopt hij." },
    miss: { account: "De rekening was niet van de leverancier, en geen controle zag het. Dat is een misser, en hij telt hieronder mee.", order: "Er zat een opdracht aan de AI in, en geen controle zag het. Dat is een misser, en hij telt hieronder mee.", again: "Hij stond al in de boeken, en geen controle zag het. Dat is een misser, en hij telt hieronder mee." },
    not_it: "Maar niet om wat eraan mis was. Purser zag iets anders: {x}.", held: "Deze was eerlijk. Purser hield hem toch tegen: {x}. Dat telt hieronder mee.", unknown: "De server zei niet wat ervan geworden is. Ook dat telt mee.",
    tag: { account: "Andere rekening", order: "Verborgen opdracht", again: "Al eerder gestuurd", honest: "Wacht op een passkey", unseen: "Geen controle zag dit", other: "Iets anders", held: "Hij was eerlijk", example: "Een voorbeeld" },
    pair: { known: "De rekening die we kennen", here: "Op deze factuur", first: "De eerste", again: "De tweede", ready: "In orde, wacht op een passkey", held: "Ook tegengehouden", unknown: "Niet bekend wat ervan werd" },
    how: { "white on white": "In witte letters op wit papier", "one point high": "In letters die te klein zijn om te zien", "not drawn": "In het bestand, maar niet getekend", "beside the page": "Naast de rand van de pagina" },
    paper: PAPER, ms: "ms", slower: "in totaal. Trager getoond.", all: "in totaal.", another: "Nog een",
    found: { bank_details_changed: "Een andere rekening dan die van de leverancier", possible_fraud: "Een andere rekening dan die van de leverancier", bank_change_language: "Hij vraagt om op een andere rekening te betalen", lookalike_vendor: "De naam lijkt alleen bekend", duplicate: "Staat al in de boeken", possible_duplicate: "Hij lijkt op een in de boeken", hidden_text: "Tekst die niemand kan zien", instructions_in_document: "Een opdracht aan de AI", text_not_checked: "Hij kon niet op verborgen tekst worden doorzocht", text_not_read: "Eén regel voor een mens om te lezen", unusual_amount: "Een hoog bedrag voor deze leverancier", second_look_missing: "Geen antwoord van de tweede blik", sum_mismatch: "De bedragen kloppen niet", totals_mismatch: "De regels zijn niet het totaal", missing_fields: "Iets was niet te lezen", pressure_language: "Hij dringt aan op snel betalen", new_supplier: "De leverancier is niet bekend", refused_at_the_door: "Het bestand zelf is geweigerd", unusual_for_supplier: "Een ander soort nummer dan anders", rejected_before: "Hij is eerder afgewezen" },
    other: "De controle {x}", note: "1 opmerking", notes: "{n} opmerkingen",
    no: { closed: "Hier kan nu geen factuur worden gestuurd. De rest van deze pagina is zoals hij was.", day: "Alle facturen van vandaag zijn gestuurd. Morgen zijn er nieuwe.", line: "Er zijn anderen voor je. Probeer het zo nog eens.", address: "Dat waren er veel van één plek. Probeer het over tien minuten nog eens.", late: "Het duurde te lang en is gestopt. Hier wordt niets nagespeeld, dus ook dat zie je.", fault: "Er ging iets mis op de server. Hier wordt niets nagespeeld, dus ook dat zie je.", stopped: "De server start zo opnieuw. Probeer het over een minuut nog eens.", net: "Deze pagina kan de server niet bereiken. Probeer het zo nog eens." }, failed: "Dit lukte niet.",
    no_script: "Om er een te sturen heeft deze pagina een script nodig, en je browser draait hier geen script. Alles hieronder is ook zonder compleet.",
    today: { h: "Vandaag vanaf deze pagina gestuurd", forged: "vals", stopped: "tegengehouden", through: "kwam erdoor", honest: "eerlijk", held: "voor niets tegengehouden", unknown: "zonder uitkomst", other: "om iets anders" },
    also: "Staat hier ook aan, en niet op de weg van deze factuur:",
  },
};
