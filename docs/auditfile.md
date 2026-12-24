# Check your last year: the Dutch audit file (XAF)

A company chooses the audit file of its own bookkeeping and sees which bookings to look at again. **Not live**: the page
is `auditCheckPage(lang)` in `src/redesign/auditCheck.ts`, with no route and no link. It pays nothing, changes nothing
and promises nothing.

| Part | Where |
| --- | --- |
| Reader: the file in, typed facts out | `src/auditfile/read.ts` |
| Check: facts in, "look at this" out, in Dutch and English | `src/auditfile/check.ts` |
| Two made-up companies for "try it" | `src/auditfile/exampleOne.ts`, `exampleTwo.ts` |
| A third, kept unseen until the check was written | `test/fixtures/auditfile/exampleHold.ts` |
| Tests | `test/auditfile.test.ts`, `test/browser/audit-check.check.ts` |

## The file stays on the computer

The reader and the check run in the visitor's browser. Nothing is sent, stored or logged. The page's policy has
`connect-src 'none'` and `form-action 'none'`, and the browser check fails on any request after the file is chosen.
When the page is served: use `auditCheckCsp(html)` and leave out the site's page-view counter.

The reader and the check import nothing, so the page can run the tested source itself. That is why their fields are
parsed by hand and not with zod: an amount becomes whole cents or is refused, a date must exist, a name is only text.
A doctype, an own entity, too much depth or size, or an unfinished file is refused with a plain sentence.

## Versions read

Read on 24 December 2026 at the Belastingdienst's own site:
[XAF 4.0.3](https://odb.belastingdienst.nl/documentatie/xml-auditfile-financieel-xaf-4-0-3/) (guide of 6 February 2025,
test file of 10 April 2025), with its list of differences from 3.2. According to
[AFAS](https://help.afas.nl/content/EN/SE/Fin_AuditF.htm) the tax office takes only 4.0 from 1 January 2027. The reader
takes 3.x and 4.0 and refuses version 2.

## What an audit file does not hold

- No scans of bills: what the bill itself says cannot be checked.
- Version 4.0 has no account numbers in the supplier list. An account is there only when the package writes the other
  side's account on the bank line (`offsetBankAccNr`). Without it, a changed or shared account cannot be seen.
- Version 3.2 can have accounts per supplier, but not when they changed.
- Often it does not say which bills were open on the first day. Then early payments without a bill are not named.
- A difference between a bill and what was paid on it is not named.
- A payment booked straight to a cost account, not through creditors, is not seen.

The result page says which of these holds for the chosen file.

## What was measured

Planted faults in made-up companies. The first run on a file the check's writer had not seen is the figure that counts;
after it, the causes were repaired, and the later figure is no longer blind.

| Company | Planted | Honest cases | First run: found, missed, wrongly named | Now |
| --- | --- | --- | --- | --- |
| Small firm (3.2), by the check's writer | 9 | 9 | not blind | 9, 0, 0 |
| Larger firm (4.0), unseen | 18 | 22 | 13, 5, 1 | 18, 0, 0 |
| Caterer (4.0), unseen, after those repairs | 16 | 22 | 13, 3, 3 | 16, 0, 0 |

An independent review then broke it in more ways (a refund for two payments at once, a contract number on two bills, a
second subledger, very odd files); those are repaired, each with a test where it changes a result.

Honest books can still give a line to look at: a G-account beside the ordinary one, a factoring firm shared by two
suppliers, two bills without a number for one amount on one day, or two firms of one family.

So expect a miss and a wrong name now and then on real books. No real audit file has been read yet.

Speed on the build machine (Node 22, made-up file): 12.5 MB in 0.8 s, 25 MB in 1.4 s, 50 MB in 2.8 s, 100 MB in 6.2 s.
Twice the size takes about twice the time. A file may be 300 MB at most.

## Which packages export it

Read on 24 December 2026. "Read" is the package's own page; "search result" is only the snippet, the page did not open.

| Package | Version | Menu | Source |
| --- | --- | --- | --- |
| AFAS Profit | 4.0 or 3.2; Profit 10 only 4.0 | Financial / Management / Audit file / XML audit file | [read](https://help.afas.nl/content/EN/SE/Fin_AuditF.htm) |
| Business Central NL | 3.2 | Search for "Tax Authority - Audit File" | [read](https://learn.microsoft.com/en-us/dynamics365/business-central/localfunctionality/netherlands/how-to-create-an-audit-file-for-the-tax-authority) |
| e-Boekhouden.nl | 2.0 or 3.2 named | Beheer > Exporteren > Auditfile | [read](https://www.e-boekhouden.nl/boekhoudtermen/auditfile) |
| Exact Online | not found | Financieel > Aangiftes > Aanmaken auditfile | [search result](https://support.exact.com/portal/s/article/Auditfiles-aanmaken?language=nl_NL) |
| Informer | not said | not found | [read](https://www.informer.nl/boekhouden-wiki/wet-regelgeving/auditfile) |
| Jortt | 4.0.3 | Accounting bot > Create an audit file for me | [read](https://www.jortt.nl/en/bookkeeper/guide/audit-file/) |
| KING ERP | 3.2 | Diversen > Exporteren > Financiële gegevens exporteren > Auditfile exporteren in XML | [read](https://support.kingsoftware.nl/wp-content/uploads/2024/11/KING-Financieel-en-Factureren-naar-KING-Accountancy.pdf) |
| Minox | 3.1 | Taken > Audit file | [read](https://klanten.minox.nl/nl/wiki/taken-auditfile) |
| Moneybird | 4.0 | Instellingen > Boekhouding > Boekhouding exporteren | [read](https://helpcenter.moneybird.nl/nl/articles/207972-auditfile) |
| Odoo | not said | Reporting > General Ledger > gear > XAF | [read](https://www.odoo.com/documentation/18.0/applications/finance/fiscal_localizations/netherlands.html) |
| Rompslomp | not said | Instellingen > Exporteren > Huidig boekjaar exporteren als auditfile | [read](https://rompslomp.nl/support/boekhouding/auditfile) |
| SnelStart | 3.2 (Web), 3.1 or 3.2 (12) | Web: three books icon > Bestanden downloaden; Polaris: gear > Auditfile | [read](https://kennispleinweb.snelstart.nl/nl/bestanden-en-bijlagen-downloaden-in-snelstart-web) |
| Twinfield | 1.0 to 4.0 | Financiële professionals > Jaarafsluiting > Auditfiles | [read](https://taasupportportal.wolterskluwer.com/nl/nl-nl/artikel/jaarafsluiting--3041102) |
| Visma eAccounting | 4.0.3 | not confirmed | [search result](https://community.visma.com/t5/Nieuws-in-Visma-eAccounting/Update-Exportbestand-Auditfile-bijgewerkt-naar-versie-XAF-4-0/ba-p/769655) |
| Yuki | 3.2 | Financials > Export | [read](https://support.yuki.nl/en/support/solutions/articles/80000787772-export-financial-transactions) |

For Xero and QuickBooks Online nothing was found; that does not prove there is none.

## What differs per package

| Difference | Seen at | What the reader does |
| --- | --- | --- |
| Another namespace than the official one | several, and the official schema and guide disagree | goes by element names |
| Windows characters instead of UTF-8 | Business Central | reads the encoding the file names |
| No journal types; the opening balance is a journal `BEGINBALANS` | Business Central | goes by the journal's code and name |
| No invoice number, only a document number | Business Central | shows the document number; a retyped bill is then found less often |
| Suppliers only in the subledgers | possible in 3.2 | joins those lines to the bookings, once |
| Earlier versions of a supplier's card in the same file | possible in 3.2 | leaves them out |
| An account code of the package's own where an RGS code can stand | possible in 3.2 | goes by the account's name |
| One general creditor for every supplier | Jortt | compares nothing per supplier, and says so |
| A zip file | Minox, Odoo's community module, Twinfield (a choice), Moneybird above 500 MB | asks to unpack it first |
| Split in parts | possible for large files | refuses a later part, with a sentence |
| Only open items, or drafts included | Twinfield (choices) | cannot be seen in the file |
| `-100` on the credit side | importers disagree on its meaning | reads it as a debit of 100 |
