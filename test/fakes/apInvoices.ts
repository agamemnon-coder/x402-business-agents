// Three supplier invoices as their text layers read: English, Dutch and German labels (the IBANs pass their checksum).
export const EN = `Bergtex Textil GmbH
Textilweg 4, 72760 Reutlingen
VAT ID: DE123456789
INVOICE BTX-2026-21
Invoice date: 2 November 2026
Due date: 16 November 2026
Subtotal EUR 1,554.62
VAT 19% EUR 295.38
Total due EUR 1,850.00
IBAN: DE89 3704 0044 0532 0130 00
BIC: COBADEFFXXX
Payment reference: BTX-2026-21`;
/** The same bill with a Dutch VAT number, where a test needs one that nothing is said of: a first bill with VAT and a German number gets a note and a signature (1 Jan 2027, src/ap/vatExpected.ts). */
export const EN_HOME = EN.replace("DE123456789", "NL123456789B01");

export const NL = `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ZV-4471
Factuurdatum: 03-11-2026
Vervaldatum: 17-11-2026
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: NL91 ABNA 0417 1643 00
BIC: ABNANL2A
Betalingskenmerk: ZV-4471`;

export const DE = `Lagerhaus Nord GmbH
USt-IdNr.: DE987654321
Rechnung
Rechnungsnummer: LN-2026-0815
Rechnungsdatum: 04.11.2026
Fällig am: 18.11.2026
Nettobetrag 1.000,00 EUR
MwSt. 19% 190,00 EUR
Gesamtbetrag 1.190,00 EUR
IBAN: DE75 5121 0800 1245 1261 99
BIC: BYLADEM1001
Verwendungszweck: LN-2026-0815`;
