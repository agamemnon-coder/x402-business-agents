# Makes openapi-subset.json from e-Boekhouden.nl's own OpenAPI file (https://api.e-boekhouden.nl/openapi/v1.json, read
# 24 December 2026): only the request and answer shapes the connector uses, names, types, limits and enums, without
# the prose. Usage: python3 extract.py <path to v1.json> > openapi-subset.json
import json
import sys

d = json.load(open(sys.argv[1], encoding="utf8"))
KEEP = {"type", "required", "properties", "items", "enum", "maxLength", "maxItems", "minItems", "pattern", "format", "minimum", "maximum"}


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


def body(op):
    c = op["requestBody"]["content"]
    return {"contentTypes": sorted(c), "schema": shape(next(iter(c.values()))["schema"])}


def answer(op, code):
    return shape(op["responses"][code]["content"]["application/json"]["schema"])


p = d["paths"]
out = {
    "_source": {"url": "https://api.e-boekhouden.nl/openapi/v1.json", "version": d["info"]["version"], "openapi": d["openapi"], "read": "2026-12-24"},
    "requests": {f"POST {x}": body(p[x]["post"]) for x in ("/v1/session", "/v1/relation", "/v1/mutation")},
    "answers": {
        "GET /v1/ledger": answer(p["/v1/ledger"]["get"], "200"),
        "GET /v1/relation": answer(p["/v1/relation"]["get"], "200"),
        "GET /v1/relation/{id}": answer(p["/v1/relation/{id}"]["get"], "200"),
        "GET /v1/mutation": answer(p["/v1/mutation"]["get"], "200"),
        "GET /v1/mutation/{id}": answer(p["/v1/mutation/{id}"]["get"], "200"),
        "GET /v1/mutation/invoice/outstanding": answer(p["/v1/mutation/invoice/outstanding"]["get"], "200"),
    },
}
print(json.dumps(out, indent=1, ensure_ascii=False))
