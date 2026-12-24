# Makes openapi-subset.json from Visma eAccounting's own OpenAPI file (https://eaccountingapi.vismaonline.com/openapi/v2.json,
# read 24 December 2026): only the shapes the connector uses, names, types and limits, without the prose.
# Usage: python3 extract.py <path to v2.json> > openapi-subset.json
import json
import sys

d = json.load(open(sys.argv[1], encoding="utf8"))
KEEP = {"type", "required", "properties", "items", "enum", "maxLength", "format", "nullable"}


def shape(s, props=False):
    if isinstance(s, list):
        return [shape(x) for x in s]
    if not isinstance(s, dict):
        return s
    if "$ref" in s:
        return shape(d["components"]["schemas"][s["$ref"].split("/")[-1]])
    if props:
        return {k: shape(v) for k, v in s.items()}
    return {k: shape(v, props=(k == "properties")) for k, v in s.items() if k in KEEP}


names = ["AccountApi", "VatCodeApi", "BankAccountApi", "SupplierApi", "SupplierInvoiceDraftApi", "SupplierInvoiceApi", "InvoicePaymentApi", "VoucherDraftApi", "VoucherApi", "AttachmentUploadApi"]
out = {"_source": {"url": "https://eaccountingapi.vismaonline.com/openapi/v2.json", "openapi": d["openapi"], "read": "2026-12-24"}, "schemas": {n: shape(d["components"]["schemas"][n]) for n in names}}
print(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
