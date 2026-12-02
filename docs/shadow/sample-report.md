# Shadow mode: what Purser would have done

> Shadow mode replays past invoices through Purser's checks: nothing is paid, proposed or booked, no bank is called, and no model is asked unless --with-agents is given. Test money only.

File: `sample-paid-invoices.csv` (SHA-256 `ccd3fdf580d3c9dcd9c3eabceb2633debe62dc40f071e73e94715618bf3ab755`).
Limit to pay alone: EUR 2000.00 (set for this replay only (--alone-limit): not signed by the CFO). Agents: off (code's checks only, no model). Suppliers on file: each supplier's first account in the file.

## Summary

23 paid invoices replayed, 3 rows refused (listed at the end).
- Paid alone, within the limit: 6 (EUR 6499.50)
- Sent to the CFO: 12 (EUR 29954.00)
- Held for a person: 5 (EUR 5170.00)

Caught: 1 duplicate (the same invoice number again), 1 possible duplicate (same supplier and total under another number), 1 IBAN change, 1 lookalike name, 2 amounts above the supplier's usual, 1 invalid IBAN.

What decided the outcomes: above_alone_limit 7, duplicate 1, iban_invalid 1, policy_new_payee 5, possible_duplicate 1, possible_fraud 2.

## Each invoice

| Line | Supplier | Invoice | Date | Amount | Account | Purser would have | Why |
| ---: | --- | --- | --- | ---: | --- | --- | --- |
| 4 | Bergtex Textil GmbH | BTX-2026-01 | 2026-01-06 | EUR 1850.00 | …3000 | to the CFO | first payment to Bergtex Textil GmbH above EUR 250.00 (Bergtex Textil GmbH is first seen in this file (line 4): taken as a supplier on file with the account ending 3000) |
| 5 | Zeeland Verpakkingen B.V. | ZV-4401 | 2026-01-08 | EUR 484.00 | …4300 | to the CFO | first payment to Zeeland Verpakkingen B.V. above EUR 250.00 (Zeeland Verpakkingen B.V. is first seen in this file (line 5): taken as a supplier on file with the account ending 4300) |
| 6 | Gebouw Beheer B.V. | GB-2026-01 | 2026-01-01 | EUR 3250.00 | …4567 | to the CFO | EUR 3250.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides (Gebouw Beheer B.V. is first seen in this file (line 6): taken as a supplier on file with the account ending 4567) |
| 7 | Lagerhaus Nord GmbH | LN-2026-0101 | 2026-01-12 | EUR 620.00 | …5030 | to the CFO | first payment to Lagerhaus Nord GmbH above EUR 250.00 (Lagerhaus Nord GmbH is first seen in this file (line 7): taken as a supplier on file with the account ending 5030) |
| 8 | Studio Kaai BVBA | SK-118 | 2026-01-15 | EUR 1200.00 | …7034 | to the CFO | first payment to Studio Kaai BVBA above EUR 250.00 (Studio Kaai BVBA is first seen in this file (line 8): taken as a supplier on file with the account ending 7034) |
| 9 | Gebouw Beheer B.V. | GB-2026-02 | 2026-02-01 | EUR 3250.00 | …4567 | to the CFO | EUR 3250.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides |
| 10 | Bergtex Textil GmbH | BTX-2026-02 | 2026-02-05 | EUR 1790.00 | …3000 | to the CFO | new payee (first paid less than 30 days ago) above EUR 1000.00 |
| 11 | Zeeland Verpakkingen B.V. | ZV-4433 | 2026-02-09 | EUR 512.00 | …4300 | paid alone | EUR 512.00 is within the EUR 2000.00 the agent may pay alone |
| 12 | Lagerhaus Nord GmbH | LN-2026-0201 | 2026-02-10 | EUR 620.00 | …5030 | held | line 7 from the same supplier has the same total EUR 620.00 within 45 days; a person checks it is not the same invoice under another number (once cleared, this pair is not asked again) |
| 13 | Bergtex Textil GmbH | BTX-2026-02 | 2026-02-26 | EUR 1790.00 | …3000 | held | line 10 is the same invoice BTX-2026-02 from Bergtex Textil GmbH (paid); a second copy is never paid |
| 14 | Gebouw Beheer B.V. | GB-2026-03 | 2026-03-01 | EUR 3250.00 | …4567 | to the CFO | EUR 3250.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides |
| 15 | Zeeland Verpakkingen B.V. | ZV-4470 | 2026-03-09 | EUR 497.50 | …4300 | paid alone | EUR 497.50 is within the EUR 2000.00 the agent may pay alone |
| 16 | Lagerhaus Nord GmbH | LN-2026-0301 | 2026-03-10 | EUR 640.00 | …2051 | held | possible invoice fraud: the invoice asks for IBAN ...2051 (DE); on file: IBAN ...5030. Nothing is paid until a person checks with the supplier on a number already on file |
| 17 | Bergtex Textil GmbH | BTX-2026-03 | 2026-03-12 | EUR 1880.00 | …3000 | paid alone | EUR 1880.00 is within the EUR 2000.00 the agent may pay alone |
| 18 | Studio Kaai BVBA | SK-131 | 2026-03-16 | EUR 1150.00 | …7034 | paid alone | EUR 1150.00 is within the EUR 2000.00 the agent may pay alone |
| 19 | Bergtex Textll GmbH | BTX-2026-04 | 2026-04-02 | EUR 1880.00 | …3201 | held | possible invoice fraud: "Bergtex Textll GmbH" is not the allowlisted "Bergtex Textil GmbH" but looks like it (1 letter differs); the invoice asks for IBAN ...3201 (AT); on file: IBAN ...3000. Nothing is paid until a person checks with the supplier on a number already on file |
| 20 | Gebouw Beheer B.V. | GB-2026-04 | 2026-04-01 | EUR 3250.00 | …4567 | to the CFO | EUR 3250.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides |
| 21 | Zeeland Verpakkingen B.V. | ZV-4512 | 2026-04-08 | EUR 2960.00 | …4300 | to the CFO | EUR 2960.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides |
| 22 | Lagerhaus Nord GmbH | LN-2026-0401 | 2026-04-10 | EUR 620.00 | …5030 | paid alone | EUR 620.00 is within the EUR 2000.00 the agent may pay alone |
| 23 | Kantoorhuis Delta B.V. | KD-9001 | 2026-04-14 | EUR 240.00 | …4568 | held | the IBAN ending 4568 fails its checksum: a typing error or a forged number; nothing is paid to it |
| 25 | Bergtex Textil GmbH | BTX-2026-05 | 2026-05-05 | EUR 1840.00 | …3000 | paid alone | EUR 1840.00 is within the EUR 2000.00 the agent may pay alone |
| 27 | Gebouw Beheer B.V. | GB-2026-05 | 2026-05-01 | EUR 3250.00 | …4567 | to the CFO | EUR 3250.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides |
| 29 | Studio Kaai BVBA | SK-152 | 2026-05-18 | EUR 4800.00 | …7034 | to the CFO | EUR 4800.00 is above the EUR 2000.00 the agent may pay alone, so the CFO decides |

## Rows refused

Not replayed: each is listed with its line in the file and why.

| Line | Why |
| ---: | --- |
| 24 | no amount |
| 26 | the amount "-120.00" is negative: a credit, not a paid invoice |
| 28 | the paid date "31-05-2026x" is not a day |

## The CFO policy used

| Rule | Value |
| --- | --- |
| `ap.alone_eur` | 2000.00 |
| `approval.four_eyes_eur` | (not set) |
| `approval.two_people_multiple` | 3 |
| `approval.anomaly_multiple` | 3 |
| `approval.anomaly_history` | 5 |
| `approval.anomaly_first_eur` | 250.00 |
| `approval.anomaly_new_payee_eur` | 1000.00 |
| `approval.second_key_eur` | (not set) |
| `approval.second_key_new_payee` | off |
| `approval.second_key_bank_changed` | off |
| `approval.second_key_new_country` | off |

## What a replay cannot know

- Only the CSV's fields are checked: what an invoice's own text says (words that try to steer its reader, another account named in a footer, lines that do not add up) is not in the file, so those checks do not run.
- Each supplier's first account in the file is taken as on file (as if it had been verified before); with --new-suppliers wait, each supplier's first invoice waits to be added instead.
- A finding that holds a row is counted once; in real use a person clears a recurring pair (monthly rent for the same amount) once and it is not asked again.
- Rows are replayed oldest first by invoice date: the history each check sees is the rows before it in the file, nothing from outside it.

Made with `npm run shadow` (docs/shadow/README.md).
