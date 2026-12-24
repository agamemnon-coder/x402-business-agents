# Twinfield: your journal entries as a file

**Label: format export.** A file with the 13 columns of Twinfield's own template "Journaalposten (memoriaal)" (help pages,
read 24 December 2026). Nobody has imported one yet, and Purser does not call Twinfield: its interface asks a paid
subscription and a certification ([why a file](books.md#why-three-packages-get-a-file)).

`GET /v1/export/csv/twinfield/journals?daybook=MEMO&from=2026-12-01&to=2026-12-31`

## Connect

1. In Purser, open Books, choose Twinfield and give the code of your general journal (often `MEMO`).
2. In Twinfield, upload the file under Bestandsbeheer.
3. Choose Importeren, then the template Journaalposten (memoriaal), then Verwerken. Mistakes are in its log file.

## What to check

- The accounts are Purser's numbers: they must exist in Twinfield, or change them in the file.
- Lines on the creditors account need your supplier's code in `Rel/KPL`. Purser does not know it and leaves it empty.
- `Btwcode` is empty: VAT stands on its own line. Check that your VAT return picks it up.
- Days are written year-month-day; Twinfield does not document the form it wants in a CSV. If it refuses them, open the
  file in Excel and save it as a workbook.
- An entry in two currencies is left out, and Purser says how many. `Nummer` is Purser's entry number.
- Import a period once: whether Twinfield refuses the same entry twice is not documented.

**To sign up for:** nothing.
