# Sanctions screening against the official lists

Sanctions law binds everyone in the EU, licensed or not (Sanctiewet 1977; Regulations (EU) No 269/2014 and 833/2014).
Since 21 December 2026 Purser screens the payee a payment names (the names its terms carry and the beneficiary's account
holder on file, and an Alta payment's EVM address) against the official EU consolidated list, wherever a payment is
filed, approved or sent, whatever the rail: in the runner, and in Purser Cloud's engine once the platform owner has
uploaded the list ([below](#in-purser-cloud)). Until then, or when the list is stale, payments above the limit to pay
alone are held (fail closed). Pilot customers and their signatories are screened before a pilot starts
([pilot KYB](../pilot/kyb.md)), and Purser Cloud screens their names again itself. Terms that name no payee (a policy
change, a sweep between the company's own accounts) are not screened. Test money only, as everywhere in this build.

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

**Owner action:** for a runner on your own machine, run `npm run sanctions:update` at least weekly (the EU updates its
list several times a month) and commit the two files; `npm run sanctions:check` says how old the committed list is.
Purser Cloud and the demo renew their list themselves since 24 December ([below](#it-renews-itself)).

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
| Filing (`createProposal`) | Not filed | Filed, the reason first in its explanation | Not filed where the last check would hold it (above the limit to pay alone, or every payment), in the same words: nobody is asked to sign it |
| Within the limit to pay alone (`approveWithinLimit`) | Not approved | To a person | With `sanctions.stale_hold` "all": to a person |
| Before execution (`beginExecution`) | Refused, recorded | Runs only on a person's approval, never on code's | Held above the limit to pay alone (default), or every payment |
| An agent's own card or Alta payment (`reserveSpend`) | Refused | Held for a person | With "all": held |

A list older than `sanctions.max_age_days` (7 by default) is stale; a runner that cannot load its list, and a Purser
Cloud engine with no list uploaded (or one whose stored parts do not check out), count it as missing. Either raises the `sanctions_list_stale` warning on `/health` and the status page. Each of the three settings
is CFO policy: a looser value (a higher threshold, more days, holding less) is signed with the passkey.

A payout whose answer was lost is not sent again blind: a restart's resume, and a FAILED proposal's re-run after an
ambiguous answer (with a payout row or money step that says it may have reached the bank), are let through the
execution guard only to look up their request id and adopt exactly that payout, which moves no money
(`sanctions.lookup_only` when the screen would have refused). A new send is screened once more immediately before the
create at the bank (`sanctionsCreateHold` in the executors' `refuseIfHeld`) and refused there for a hit, a close match
approved by code, or a stale or missing list above the limit
([test/sanctions-rerun.test.ts](../../test/sanctions-rerun.test.ts)).

Tests: [test/sanctions-screening.test.ts](../../test/sanctions-screening.test.ts) (a fixture list, never the network):
an exact hit refused at filing and before execution, a potential hit held and never paid alone, no hit passes, a stale
or missing list warns, refuses the filing and holds above the limit, malformed files refused at ingestion, the committed dataset matching
its record.

## In Purser Cloud

Purser Cloud's engine (a Durable Object per company) runs the same gates as a runner: the table above holds there too.
The list is not bundled with the Worker (1.9 MB would break the bundle's budget, `test/cloud-engine-bundle.test.ts`); it
ships beside the Worker as a static file and is kept in the cloud's D1
([cloud/src/sanctionsList.ts](../../cloud/src/sanctionsList.ts)):

- **Taken by itself after a deploy** (21 December 2026). The first engine action, business identity check or daily job
  finds no list, or an older one, and stores the deployment's own file (`/assets/sanctions-list.json`, written by
  `npm run cloud:pdfjs`, not served to anyone) through the same checks as an upload. It never replaces a list that is as
  new or newer. A file that fails a check changes nothing, so with no list payments stay held. Two versions running at once cannot put the older list back: the row
  changes only for a later one, in the same batch. Parts damaged in D1 are not repaired this way: upload the list.
- **Renewed by itself every day** (24 December 2026), from the EU's own file: [It renews itself](#it-renews-itself).
- **Upload** (`POST /v1/admin/sanctions`, the platform owner only: an admin key with every scope). The body is
  `docs/evidence/sanctions/sanctions-list.json` exactly as committed. Its SHA-256 must equal the dataset hash in
  `docs/evidence/sanctions/record.json`, which is bundled (a few hundred bytes): a tampered, older or other list is
  refused (409 `sanctions_list_mismatch`) and nothing is written. Then the schema (zod) and a cap of 8,000,000 bytes.
  Kept in parts of at most 500,000 characters (under D1's limit on one value), written with the row that names the list
  in force in one batch. A newer list that is whole stays (409 `sanctions_list_older`, 24 December 2026): the list
  renewed by itself is newer than the committed one, and putting that back would let a payee listed since be paid. A
  stored list whose parts are damaged is replaced, whatever its date.
- **In force** ([cloud/src/engine/sanctionsLoad.ts](../../cloud/src/engine/sanctionsLoad.ts)). Before every engine
  action (and the alarm's resume and reconciliation), the engine asks D1 which list is in force, at most every 5
  minutes. A new one is read, its parts joined and checked against its SHA-256 again, parsed and indexed in the
  isolate's memory (about 0.4 s of CPU and some 40 MB for the EU list, once per isolate and list). A screening is then a
  lookup in memory (about 20 to 50 ms of CPU), never a call to D1 inside a payment's write lock. Indexing by token prefix
  in D1 was not chosen: the gates are synchronous inside the ledger's lock, and a prefix index would miss close matches
  whose first letters differ, which the fuzzy match finds.
- **Missing or stale.** No list uploaded, or stored parts that do not match their SHA-256: the list counts as missing.
  A list older than `sanctions.max_age_days` is stale. Either way payments above the limit to pay alone are held, or
  every payment, by the CFO's `sanctions.stale_hold`; `/v1/health` carries `sanctions: { ok, status, version,
  updated_at, age_days, deployed, words, renewal }` (`ok: false` while missing or stale, or `unknown` when the database
  did not say, from which the owner's alarm concludes nothing; `deployed: false` when the list in D1 is
  not the one committed with the deployed code). A warning, not a 503. A test run of the real Worker
  (`ENGINE_TEST_DEFAULTS`, never set by a deployment) only warns.
- **One list, not one per company.** The list is public, the same for every customer, and holds no company's data.
  Nothing that reads or writes it touches a company's rows; each screening's result (`sanctions.refused`,
  `sanctions.held`) is written in that company's own ledger, by its own engine.
- **Pilot KYB.** `POST /v1/admin/tenants` with `pilot` and `POST /v1/admin/tenants/{id}/kyb` screen the company and the
  signatory again against the list Purser Cloud holds; a stated result that says less than this screening finds is
  refused, and with no list uploaded the check is refused.

Tests: [test/cloud-sanctions.test.ts](../../test/cloud-sanctions.test.ts) (the engine in its Durable Object in plain
Node, a fixture list in a D1 stand-in): no list held above the limit and warned; an exact hit refused at filing and
before execution; a close match held, never paid alone, paid on the passkey; no hit paid alone; a stale list held, and nothing new filed to sign; a
changed part refused; the upload's refusals (a byte changed, another list, a company's key, an admin key without every
scope, the wrong type, too large); one company's screening touching no other company's rows. The real Worker in local
workerd takes the committed list and refuses a changed one (`test/cloud-engine-workerd.test.ts`, `npm run test:d1`).

### It renews itself

Since 24 December 2026 the daily job of Purser Cloud (03:17 UTC) and of the demo fetches the EU's file, checks it and
stores it. Before that a list nobody updated, merged and deployed for 7 days held every payment above the limit, for
every company. Code: [cloud/src/sanctionsRenewal.ts](../../cloud/src/sanctionsRenewal.ts) (when, and how it went) and
[cloud/src/sanctionsFetch.ts](../../cloud/src/sanctionsFetch.ts) (the fetch and the checks).

- **From where.** The EU address in the table above, written in the code, over https. No redirect is followed. At most
  64,000,000 bytes and two minutes. No name, company or payment is sent.
- **Read in parts.** The file is 32.5 MB of XML. Read whole it takes 264 MB of memory; a Cloudflare Worker has 128 MB.
  So it is parsed half a megabyte at a time
  ([src/compliance/sanctions/euStream.ts](../../src/compliance/sanctions/euStream.ts)), with the same strict parser and
  the same checks. Measured on 24 December 2026 with the EU's real file: the same dataset byte for byte as
  `npm run sanctions:update` wrote that day, and about 5 s of CPU (in Node). In local workerd, the runtime Cloudflare
  Workers run on: with an engine's and the identity check's index of the list already in the same memory, two renewals in
  a row finished with the heap capped at 56 MB; heap and buffers together stayed under 60 MB. Not measured at
  Cloudflare itself, where the Worker's own code takes room too. Fetching the built file from this
  repository instead would be lighter, but then a person still has to update and merge it, which is what this ends.
- **Refused, and nothing changes:** a redirect or another host; a file too large, too small, broken or cut short; one
  the EU made more than 60 days ago; one older than the list in use; another file under the same date; one that misses
  more than 5% of the entries, or of the names, of the list in use, or of the list this deployment carries (a person
  merged that one, so small changes cannot add up). They are looked for one by one: a file with as many other names is
  refused too. Without the deployment's own list to compare with, nothing is renewed. A list that also holds UN or OFAC
  names is left to a person.
- **Its date** is the moment just before the fetch, as with `npm run sanctions:update`. The same file again counts as
  renewed: the EU still publishes it as its current list. A refused or failed fetch never moves the date.
- **No file, asked again (26 December 2026).** When the EU's site was down, too slow or busy, or the attempt did not
  finish, it is made again after three hours, at most eight in a day; a busy site that names a longer wait is given it, up
  to a day ([cloud/src/askAgain.ts](../../cloud/src/askAgain.ts)). A file that was read and refused waits for the next day.
- **The hold is as it was.** Without a renewal the list is stale after 7 days and payments above the limit wait.
- **A new name** counts from the engine's next look at the list, at most 5 minutes after the renewal, also for a payment
  that was signed before.
- **Who hears it.** The uptime monitor reads each list's real age from `GET /v1/health`: a message when the list is past
  day 3 and does not renew, another from day 5 ([runbook](../runbook.md#uptime-and-slo-alerts-added-5-december)). That
  monitor runs in the site's Worker (kit11), so it is told only once kit11 is deployed too.
- **What it trusts.** The EU's site and its certificate, instead of a person's look at the pull request. Someone who
  controls that site could take off up to 5% of the names on the list this deployment carries, and of the names added
  since then up to 5% of the list in use a day; or put names on (which stops payments, and pays nothing). A deploy with a
  list a person updated sets that measure again. If the EU itself takes off more than 5%, a person has to look.
- **Which list it was.** A company's ledger names the list of each screening by its SHA-256. A committed list is in git
  under that hash; a renewed one is in no commit, so each renewal is kept in Purser Cloud's D1 for eight years
  ([cloud/src/sanctionsHistory.ts](../../cloud/src/sanctionsHistory.ts), append-only): a row in `sanctions_renewals` (the
  list's SHA-256, the EU file's SHA-256 and date, when it was fetched, how many entries and names, how many are gone) and
  its entries in `sanctions_renewal_entries`. To make the exact list again: join the `piece`s of the row's
  `entries_sha256` in the order of `n`, decode them from base64, unzip them (gzip), and put the row's `head` before them.
  The SHA-256 of that text is the one in the ledger.

Tests: [test/sanctions-renewal.test.ts](../../test/sanctions-renewal.test.ts), with a made-up file and never the network.

### Owner steps, by hand

For a runner, or when the alarm says that the list does not renew itself.

`.github/workflows/sanctions-age.yml` looks at the list committed in this repository every morning and turns red from
day 5. That list serves a runner and a new deployment; Purser Cloud's own list can be newer.

After `npm run sanctions:update` and committing its two files, deploy that commit: each deployment takes the list by
itself. Uploading it by hand still works, for a deployment that did not (Purser Cloud, or the hands-on demo's
purser-try), from the repository root, with the session and the step-up of an admin whose key has every scope (both
from that admin's passkey sign-in; a key alone is refused on every deployment):

```sh
curl -sS -X POST "https://<cloud host>/v1/admin/sanctions" \
  -H "Authorization: Bearer $PURSER_ADMIN_SESSION" \
  -H "x-purser-admin-step-up: $PURSER_ADMIN_STEP_UP" \
  -H "Content-Type: application/json" \
  --data-binary @docs/evidence/sanctions/sanctions-list.json
curl -sS "https://<cloud host>/v1/health" | jq .sanctions   # status "fresh", deployed true
```

`--data-binary` sends the file's bytes unchanged (`-d` would strip its newlines and the SHA-256 would not match). A
`409 sanctions_list_mismatch` means the file is not the one committed with the deployed code: deploy first. A
`409 sanctions_list_older` means the list in use is newer and whole: nothing to repair. Until the
upload, the engines keep the previous list (stale after `sanctions.max_age_days`) or, on a new deployment, hold payments
above the limit to pay alone.

## Not covered

- Ownership and control: a company owned or controlled by a listed person is not on the list under its own name.
  Counsel's question C7 in the regulatory perimeter stays open.
- A payee name the check cannot read in full is never clear: it is held like a close match and a person decides. That is
  a name in Greek, Arabic or Chinese; one that mixes Latin and Cyrillic letters, in one word or word by word; one written
  only in Cyrillic letters that look like Latin ones; and one with any character that is no letter, digit, space or
  ordinary mark (an invisible one, a symbol). Listed names are compared by the Latin spellings the lists give.
