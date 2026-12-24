# Makes openapi-subset.json from AFAS's own published OpenAPI file (github.com/AFASSoftware/OASContent,
# OpenApiSpecs/profit/en/Mutaties.json, read 24 December 2026): field names, types and limits only, without the prose.
# Usage: python3 extract.py <path to Mutaties.json> > openapi-subset.json
import json
import sys

d = json.load(open(sys.argv[1], encoding="utf8"))
KEEP = ("type", "enum", "maxLength")
fields = lambda props: {k: {a: v[a] for a in KEEP if a in v} for k, v in props.items()}
head = d["components"]["schemas"]["FiEntries_POST"]["properties"]["FiEntryPar"]["properties"]["Element"]["properties"]
line = head["Objects"]["items"]["properties"]["FiEntries"]["properties"]["Element"]["items"]["properties"]["Fields"]["properties"]
rows = lambda n: fields(d["paths"][f"/connectors/{n}"]["get"]["responses"]["200"]["content"]["application/json"]["schema"]["properties"]["rows"]["items"]["properties"])
out = {
    "_source": {"file": "OpenApiSpecs/profit/en/Mutaties.json", "version": d["info"]["version"], "read": "2026-12-24"},
    "entry": fields(head["Fields"]["properties"]),
    "line": fields(line),
    "rows": {n: rows(n) for n in ("Profit_Accounts", "Profit_Creditor", "Profit_Creditor_Invoices", "Profit_Transactions")},
}
print(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
