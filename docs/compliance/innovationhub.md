# One page for the InnovationHub of DNB and AFM

**A draft for the owner to read, change and send personally.** It asks one free question: which way of paying needs a
licence, so that Purser knows what it may start with. It says what Purser is on 22 December 2026 and gives no opinion on
the law; Purser's own reading is in [financial-regulation.md](financial-regulation.md). As a PDF of one page:
[innovationhub.pdf](innovationhub/innovationhub.pdf).

To send it: open the PDF on the phone, share it, and use the contact form or address on the InnovationHub's page at DNB or
AFM. When it is sent, write the day under
[Tasks without a date](regulatory-perimeter.md#tasks-without-a-date).

Made by `npm run innovationhub` ([scripts/innovationhub.ts](../../scripts/innovationhub.ts)); change it there.

---

## Vraag aan de InnovationHub: welke weg heeft een vergunning nodig?

- Purser is een eenmanszaak in Nederland (KvK 99470160) met één persoon.
- Purser leest inkoopfacturen en stelt betalingen voor. Boven een limiet tekent de financieel verantwoordelijke van het bedrijf elke betaling zelf, op de telefoon.
- Er is alleen testgeld: de testomgeving van Airwallex en een testnetwerk. Purser heeft geen klanten, geen vergunning en heeft nooit geld van een ander gehad.

Purser wil straks met echt geld werken. Er zijn drie wegen. Bij geen ervan staat er geld op een rekening van Purser.

### 1. Een betaalbestand

![1. Een betaalbestand: Purser maakt een SEPA-bestand, dan Het bedrijf uploadt het zelf, dan De eigen bank vraagt akkoord en betaalt](innovationhub/bestand.svg)

- **Wie heeft het geld:** De bank van het bedrijf. Nooit Purser.
- **Wie tekent:** De financieel verantwoordelijke, eerst in Purser en daarna bij de bank.
- **Wie verstuurt:** Het bedrijf zelf. Purser heeft geen verbinding met de bank.
- **Vandaag:** Gebouwd. Nog geen bank heeft een bestand ontvangen.

### 2. Een betaling via een koppeling

![2. Een betaling via een koppeling: Purser stuurt de getekende betaling, dan De koppeling met toestemming van het bedrijf, dan De eigen rekening bank of betaalinstelling betaalt](innovationhub/koppeling.svg)

- **Wie heeft het geld:** De bank of betaalinstelling van het bedrijf. Nooit Purser.
- **Wie tekent:** De financieel verantwoordelijke, in Purser. Of de bank daarna nog akkoord vraagt, hangt van de koppeling af.
- **Wie verstuurt:** Purser, met de toestemming die het bedrijf gaf.
- **Vandaag:** Gebouwd met Airwallex, alleen in de testomgeving. Met banken is er geen koppeling.

### 3. Alleen saldo en afschriften tonen

![3. Alleen saldo en afschriften tonen: De eigen rekening bank of betaalinstelling, dan De koppeling met toestemming van het bedrijf, dan Purser toont saldo en afschriften](innovationhub/saldo.svg)

- **Wie heeft het geld:** De bank of betaalinstelling van het bedrijf. Nooit Purser.
- **Wie tekent:** Niemand: er gaat geen geld weg.
- **Wie verstuurt:** Niemand. Purser leest alleen.
- **Vandaag:** Gebouwd met Airwallex, alleen in de testomgeving.

### De vragen

1. Is weg 1 een betaaldienst, als Purser alleen het bestand maakt?
2. Is weg 2 een betaalinitiatiedienst? Maakt het uit of een partij met vergunning de koppeling levert?
3. Is weg 3 een rekeninginformatiedienst, als Purser dit voor andere bedrijven doet?
4. Met welke weg kan een klein bedrijf als Purser het eerst beginnen, en wat is daarvoor nodig?

[naam van de eigenaar]<br>
Purser, KvK 99470160<br>
https://purseragent.com
