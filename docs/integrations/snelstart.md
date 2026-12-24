# SnelStart: your journal entries as a file

**Label: format export.** A file with the columns of SnelStart's own sample ("Boekingen importeren in SnelStart 12",
`kennisplein.snelstart.nl`, read 24 December 2026). Nobody has imported one yet, and Purser does not call SnelStart: its
interface opens only after a review ([why a file](books.md#why-three-packages-get-a-file)).

`GET /v1/export/csv/snelstart/journals?daybook=<number>&from=2026-12-01&to=2026-12-31`

## Connect

1. In Purser, open Books, choose SnelStart and give the number of your general journal (memoriaal).
2. Make a back-up in SnelStart 12 on your computer (package inKaart or higher; SnelStart Web cannot import entries).
3. In SnelStart, open Boekhouden, Importeren, choose the table Boekingen and the file.

## What to check

- The accounts are Purser's numbers: they must exist in SnelStart, or change them in the file.
- VAT stands on its own line with its account. Check that your VAT return picks it up.
- Entries not wholly in euros are left out, and Purser says how many: the file has no currency column.
- Each line says `Purser <number>` (Boekstuk). Import a period once: SnelStart does not refuse the same entry twice.
- A supplier's own UBL invoice can go straight into SnelStart 12: Dagboek inkoop, UBL inlezen.

**To sign up for:** nothing.
