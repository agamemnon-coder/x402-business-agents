# Sanctions screening against the official lists

Sanctions law binds everyone in the EU, licensed or not (Sanctiewet 1977; Regulations (EU) No 269/2014 and 833/2014).
Since 21 December 2026 Purser screens every payee, on every rail, against the official EU consolidated list, and pilot
customers and their signatories before a pilot starts ([pilot KYB](../pilot/kyb.md)). Test money only, as everywhere in
this build.

## The list

`npm run sanctions:update` downloads the EU's consolidated list of persons, groups and entities subject to EU financial
sanctions (the Financial Sanctions Files, XML 1.1), and with `--un` and `--ofac` the UN Security Council list and OFAC's
SDN list:

| List | Official file | Page |
|---|---|---|
| EU (required) | <https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw> | [data.europa.eu](https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions) |
| UN (`--un`) | <https://scsanctions.un.org/resources/xml/en/consolidated.xml> | [UN Security Council](https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list) |
| OFAC SDN (`--ofac`) | <https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV> | [OFAC](https://ofac.treasury.gov/specially-designated-nationals-and-blocked-persons-list-sdn-human-readable-lists) |

Each file is checked before anything is written ([src/compliance/sanctions/list.ts](../../src/compliance/sanctions/list.ts)):
its size within bounds, the publisher's format (the strict XML parser: no DTD, no entities), every entry through a zod
schema, a floor of entries the list always has, and a generation date no older than 60 days. A file that fails is
refused and the dataset in place stays in force.

What is kept, in [docs/evidence/sanctions/sanctions-list.json](../evidence/sanctions/sanctions-list.json): names, list
ids, entry type and countries (and OFAC's EVM addresses for the Alta rail). Nothing else of the official files: no date
of birth, no address, no remark. Its record, [docs/evidence/sanctions/record.json](../evidence/sanctions/record.json),
says when it was fetched, from which URL, each file's SHA-256 and size, the dataset's SHA-256 and the counts. The runner
loads the dataset only when it matches its record.

**Owner action:** run `npm run sanctions:update` before the pilot and at least weekly after (the EU updates its list
several times a month), and commit the two files. `npm run sanctions:check` says how old the committed list is.

## How a name is compared

Names are normalised the same way on both sides
([src/compliance/sanctions/normalise.ts](../../src/compliance/sanctions/normalise.ts)): case, diacritics, punctuation,
Cyrillic transliterated, legal-form tokens (B.V., GmbH, Ltd, LLC, OOO and others) dropped, word order ignored. Then
([src/compliance/sanctions/match.ts](../../src/compliance/sanctions/match.ts)):

- **exact**: the same name after normalisation. **Refused**, with a `sanctions.refused` event.
- **potential**: every token of a listed name matched by a different token of the payee's name (Jaro-Winkler), the
  weighted score at or above the CFO policy's `sanctions.match_threshold` (0.88 by default). **Held for a person**, with
  the listed names and ids in the reason (`sanctions.held`): never paid alone, never blocked silently.
- **clear**: nothing close.

## Where it is asked

[src/compliance/sanctions/gate.ts](../../src/compliance/sanctions/gate.ts), at every point a payment can be filed,
approved or sent, whatever the rail (Airwallex, bank file, the MCP firewall, a batch's lines, Alta, the agents' cards and
the Visa TAP rail):

| Point | Exact hit | Potential hit | Stale or missing list |
|---|---|---|---|
| Filing (`createProposal`) | Not filed | Filed, the reason first in its explanation | Filed |
| Within the limit to pay alone (`approveWithinLimit`) | Not approved | To a person | With `sanctions.stale_hold` "all": to a person |
| Before execution (`beginExecution`) | Refused, recorded | Runs only on a person's approval, never on code's | Held above the limit to pay alone (default), or every payment |
| An agent's own card or Alta payment (`reserveSpend`) | Refused | Held for a person | With "all": held |

A list older than `sanctions.max_age_days` (7 by default) is stale; a runner that cannot load its list counts it as
missing. Either raises the `sanctions_list_stale` warning on `/health` and the status page. Each of the three settings
is CFO policy: a looser value (a higher threshold, more days, holding less) is signed with the passkey.

Tests: [test/sanctions-screening.test.ts](../../test/sanctions-screening.test.ts) (a fixture list, never the network):
an exact hit refused at filing and before execution, a potential hit held and never paid alone, no hit passes, a stale
or missing list warns and holds above the limit, malformed files refused at ingestion, the committed dataset matching
its record.

## Not covered

- Ownership and control: a company owned or controlled by a listed person is not on the list under its own name.
  Counsel's question C7 in the regulatory perimeter stays open.
- A name only in another script (Arabic, Chinese) is screened by the Latin spellings the lists give beside it.
