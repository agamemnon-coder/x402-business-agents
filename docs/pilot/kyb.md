# The business identity check of a pilot customer

Before a company becomes a pilot, the platform owner records a minimal business identity check (KYB-lite), and Purser
Cloud refuses to make a company a pilot without one ([cloud/src/pilot.ts](../../cloud/src/pilot.ts) `setCompanyMode`,
[cloud/src/pilotKyb.ts](../../cloud/src/pilotKyb.ts)). It is what the regulatory perimeter's owner actions ask before
the first pilot agreement (rows 4 and 5): not a customer due diligence in the Wwft's sense, since Purser is no obliged
entity, but what a partner bank will ask, and the sanctions check that binds everyone in the EU.

## The steps

1. **Read the register.** The KvK extract (legal form, registered address, who may sign) or, outside the Netherlands,
   its country's register; the VAT number in VIES.
2. **Screen the company and the signatory** against the official list on your own machine, after
   `npm run sanctions:update` (the list may be at most seven days old):

   ```sh
   npm run sanctions:screen -- --company "Acme B.V." --signatory "Jan Jansen"
   ```

   It prints the screening as JSON, bound to exactly these two names (their SHA-256 as screening reads them) and to the
   list's version and SHA-256. Nothing is sent anywhere.
3. **Record the check** with the platform key (`POST /v1/admin/tenants/{id}/kyb`, or `kyb` in the body when the company
   is made with `pilot: true`):

   | Field | What |
   |---|---|
   | `company_name`, `registration_number`, `country` | As the register shows them (country as ISO alpha-2, e.g. `NL`) |
   | `signatory_name`, `signatory_email` | The person who signs; **only the e-mail's domain is kept** |
   | `company_domain` | The company's own domain; the signatory's e-mail domain must be it (or a subdomain) |
   | `screening` | The JSON from step 2 |
   | `potential_hit_review` | Only for a potential hit: why this is not the listed party (at least 20 characters) |
   | `domain_mismatch_reason` | Only when the signatory's domain is not the company's (free mail never matches) |
   | `confirmed: true` | Your checkbox: you read the register extract, matched the signatory and read the screening |

   In the console, the platform page's "Make the company" form asks for exactly these fields once "Pilot company" is
   ticked ([cloud/src/consoleKyb.ts](../../cloud/src/consoleKyb.ts)): it shows the command of step 2 for the two names
   typed, takes the printed JSON, and sends nothing until the checkbox is ticked. The API decides, as below.
4. **Switch the pilot on** (`POST /v1/admin/tenants/{id}/pilot` with `pilot: true`), or make the company with
   `pilot: true` and `kyb` in one request.

## What is refused

| Refused | Code |
|---|---|
| A company established in Russia or Belarus (Regulation (EU) No 833/2014 Art. 5n; 765/2006) | `kyb_country` (403) |
| An exact hit on the official list for the company or the signatory | `kyb_sanctions_hit` (403) |
| A potential hit without `potential_hit_review` | `kyb_review_missing` |
| A screening of other names, of another list than the deployment's, of a list older than seven days when screened, or older than 24 hours | `kyb_screening` |
| Purser Cloud holds no sanctions list (upload it: `POST /v1/admin/sanctions`), or another list than the screening's that is not newer (its own renews itself every day), or a newer one that finds a listed name the screening does not name; or a stated result that says less than Purser Cloud's own screening of the two names finds (it screens them again; an exact hit there is `kyb_sanctions_hit`) | `kyb_screening` |
| A signatory off the company's domain without `domain_mismatch_reason` | `kyb_domain_mismatch` |
| A pilot switched on (or a company made a pilot) without a completed check | `pilot_kyb` |

## What is kept, and how long

Only what the check needs (GDPR minimisation): the company's name, registration number, country, the signatory's name,
the e-mail domain and whether it matched, the screening (result, list version and SHA-256, the listed names and ids of
any hit), the owner's words for a potential hit or a domain mismatch, who confirmed it and when. Kept until 31 December
of the seventh year after the check, with the pilot agreement, then deleted by the daily job (`pruneKyb`;
[retention](../privacy/retention.md)). It stays when the company is purged, for that period (`KEPT_PAST_PURGE` in
[cloud/src/privacy.ts](../../cloud/src/privacy.ts)).

**Encrypted** (since 24 December): the names, the registration number, the country, the domains, the screening and the
owner's words are AES-256-GCM under a data key of Purser itself, not of the company, whose keys are deleted with it
([cloud/src/sealedContent.ts](../../cloud/src/sealedContent.ts)). A record that does not open is no completed check: the pilot
is not switched on (`kyb_does_not_open`).

**In the company's export** (since 21 December; `EXPORT_EXTRA_COLUMNS` in
[cloud/src/privacy.ts](../../cloud/src/privacy.ts)): only what the company supplied, its name, registration number,
country, domain, the signatory's name and e-mail domain. Purser's own compliance notes stay out: the screening, the
owner's words for a potential hit or a domain mismatch, whether the domain matched, and who confirmed it when. That is
the engineering team's default, not legal advice: the owner may decide otherwise after legal advice (for example on a
signatory's access request under GDPR Art. 15, weighed against the confidentiality an anti-money-laundering check may
ask), and then changes that list.

The screening is run where the list is, on the owner's machine, because Purser Cloud's Worker does not carry the list;
Purser Cloud checks that the record is of these names, of the deployed list, fresh, and refuses an exact hit. How the
screening compares names: [docs/security/sanctions-screening.md](../security/sanctions-screening.md).

Tests: [test/pilot-kyb.test.ts](../../test/pilot-kyb.test.ts).
