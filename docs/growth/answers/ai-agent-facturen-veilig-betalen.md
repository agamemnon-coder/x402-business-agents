---
slug: ai-agent-facturen-veilig-betalen
lang: nl
published: 2026-12-21
updated: 2026-12-24
description: Laat de agent lezen en voorstellen, laat code controleren, en laat de CFO boven de limiet tekenen met een passkey. Met code en testverslagen.
---

# Hoe laat je een AI-agent veilig facturen betalen?

**Kort antwoord:** laat de agent lezen en voorstellen, maar nooit goedkeuren. Code controleert elk voorstel tegen de
regels van de CFO; boven de limiet tekent de CFO met een passkey (Face ID) voor precies die betaling:
dit bedrag, naar deze rekening, voor deze factuur. De opdracht gaat alleen naar de bank als alles nog precies klopt met
die handtekening. Verandert er daarna één cent, dan wordt er niets betaald. Zo werkt Purser, alleen met testgeld.

Wat de wet vraagt en wat je je bank vraagt, staat in [mag een AI-agent facturen
betalen](mag-ai-agent-facturen-betalen.md).

## De vier stappen

1. **De agents lezen en stellen voor.** Claude-agents lezen de factuur ([`src/ap/read.ts`](../../../src/ap/read.ts)),
   stellen voor om die te betalen, aan de CFO voor te leggen, vast te houden of af te wijzen
   ([`src/ap/checkerAgent.ts`](../../../src/ap/checkerAgent.ts)), kiezen per regel de grootboekrekening
   ([`src/ap/coderAgent.ts`](../../../src/ap/coderAgent.ts)) en stellen voor hoe en wanneer er betaald wordt
   ([`src/ap/payerAgent.ts`](../../../src/ap/payerAgent.ts)).
2. **Code controleert.** Voordat er iets getekend of afgeschreven wordt, controleert
   [`reserveSpend`](../../../src/policy/holds.ts) wie de agent is, de stops en limieten van de CFO, het mandaat, en
   of er niet te veel betalingen kort na elkaar komen. Bij een weigering wordt er niets getekend.
3. **De CFO tekent de exacte voorwaarden.** Boven de limiet worden de voorwaarden gehasht
   ([`termsHash`](../../../src/lib/terms.ts), SHA-256) en tekent de passkey van de CFO SHA-256("purser/approve/v1" || die
   hash) ([`src/lib/challengeDomain.ts`](../../../src/lib/challengeDomain.ts)). Geen model, agent, tool of API kan goedkeuren.
4. **De uitvoerder controleert opnieuw.** Elke betaling begint met [`beginExecution`](../../../src/policy/approvals.ts):
   de opgeslagen voorwaarden worden opnieuw gehasht. Komen ze niet overeen met de getekende hash, of is de goedkeuring verlopen, dan gebeurt er niets.

## Wat verder moet kloppen

- **Nooit twee keer betalen.** De betaalregel wordt vastgelegd voordat de bank wordt aangeroepen, en het request-id
  volgt uit de sleutel van het bedrijf en de factuur ([`payoutRequestId`](../../../src/payouts/requestId.ts)).
- **Factuurtekst is data, geen opdracht.** Tekst van leveranciers en uitvoer van het model worden eerst met zod
  gecontroleerd ([fraude en prompt injection](../../fraud-and-injection.md)).
- **Dubbele facturen en gewijzigde bankgegevens worden tegengehouden.** Een al betaalde factuur wordt geweigerd, en een
  nieuw rekeningnummer blijft geblokkeerd tot een mens de bevestiging van de leverancier vastlegt en de CFO de wijziging
  goedkeurt ([docs/assurance.md](../../assurance.md)).

## Is dit live?

Nee. Er gaat geen echt geld om: Purser draait op de sandbox van Airwallex en het testnet van Alta, en heeft nog geen
klanten ([bedrijfsmodel](../../business/model.md)). Probeer het met testgeld op
[purseragent.com/try](https://purseragent.com/try). Purser is gebouwd in Nederland
([record van de prijsuitreiking](../../evidence/airwallex-hackathon-2026.json)).
