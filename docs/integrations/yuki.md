# Yuki (now Nmbrs Accounting): your journal entries as a file

**Label: format export.** A file with the columns of Yuki's "Financieel importbestand" (help pages, read 24 December 2026).
Nobody has imported one yet, and Purser does not call Yuki. Yuki does give its customers an interface; a connector is
left to build ([why a file](books.md#why-three-packages-get-a-file)).

`GET /v1/export/csv/yuki/journals?from=2026-12-01&to=2026-12-31`

## Connect

1. In Purser, open Books and choose Yuki.
2. Give the file to your bookkeeper: only a back office or external accountant role can import it.
3. In Yuki they open Financials, Import and choose the file.

## What to check

- **It counts at once**: Yuki books a file it recognises. The back office can delete the file with its entries.
- The accounts are Purser's numbers: they must exist in Yuki, or change them in the file.
- VAT stands on its own line with its account. Check that your VAT return picks it up.
- Entries not wholly in euros are left out, and Purser says how many: the file has no currency column.
- Each line says `Purser <number>`. Import a period once.
- A supplier's own UBL invoice can go to Yuki by e-mail or upload; it waits there under "To be handled".

**To sign up for:** nothing.
