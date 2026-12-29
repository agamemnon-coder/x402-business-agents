// What is new in the portal, for the people who use it (22 Dec 2026): the page #/whats-new and one line on Home after an
// update read this and nothing else (./consoleNews.ts). The newest release first.
//
// How to add one: a new entry on top, with the day it goes live and at most five items. An item is one short, plain
// sentence about what a finance person can now do or see, in English and in Dutch, with the page where they see it.
// - Only what is live in production. Something that is built but switched off is not news.
// - No figure and no claim that no record shows. Payments are test money until a page of this portal says otherwise.
// test/whats-new.test.ts holds every entry to the parts a test can see.

export interface NewsItem {
  en: string;
  nl: string;
  /** A page of the portal (#/…). A link to a setting is left out for whoever may not see that setting. */
  href?: `#/${string}`;
}
export interface Release {
  /** The day it went live, YYYY-MM-DD: also what a browser remembers as seen. */
  date: string;
  items: readonly NewsItem[];
}

export const NEWS_MAX = 5;

export const NEWS: readonly Release[] = [
  {
    date: "2026-12-29",
    items: [
      { en: "A pilot now starts with a thank-you, Face ID and three things to try, in any order.", nl: "Een pilot begint nu met een dank je wel, Face ID en drie dingen om te proberen, in elke volgorde.", href: "#/welcome" },
      { en: "Try to fool Purser: pick a trap, and see whether it is found.", nl: "Probeer Purser te foppen: kies een valstrik en kijk of hij wordt gevonden.", href: "#/fool" },
      { en: "Let Purser pay its own small practice invoices without a signature.", nl: "Laat Purser zijn eigen kleine oefenfacturen betalen zonder handtekening.", href: "#/sandbox" },
    ],
  },
  {
    date: "2026-12-24",
    items: [
      { en: "Start a pilot with only your key: a welcome page takes you from the first invoice to what it saved you.", nl: "Begin een pilot met alleen je sleutel: een welkomstpagina brengt je van de eerste factuur tot wat het je bespaarde.", href: "#/welcome" },
      { en: "Correct a field that was misread on an invoice, and every check runs again.", nl: "Verbeter een veld dat verkeerd van een factuur is gelezen, en elke controle draait opnieuw.", href: "#/invoices" },
      { en: "Make a payment file for your own bank, for now as a test that you do not upload.", nl: "Maak een betaalbestand voor je eigen bank, voorlopig als test die je niet uploadt.", href: "#/settings?at=own-bank" },
      { en: "Invoice files that come in are encrypted with a key of your own company.", nl: "Factuurbestanden die binnenkomen worden versleuteld met een eigen sleutel van je bedrijf.", href: "#/settings?at=security" },
      { en: "An invoice on hold shows what you can do, such as refuse it, or check it and carry on.", nl: "Een tegengehouden factuur laat zien wat je kunt doen, zoals niet betalen, of nakijken en doorgaan.", href: "#/invoices?f=held" },
    ],
  },
];
