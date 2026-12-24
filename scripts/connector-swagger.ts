// The API as a Power Automate, Power Apps or Logic Apps custom connector takes it: openapi/purser.connector.swagger.json,
// written by `npm run openapi` from the same route table as openapi/purser.yaml (test/connector-swagger.test.ts holds it
// current). Microsoft takes OpenAPI 2.0 only, under 1 MB, and uses the top security definition
// (learn.microsoft.com/en-us/connectors/custom-connectors/define-openapi-definition); x-ms-summary, x-ms-visibility and
// x-ms-capabilities testConnection are its own fields (…/custom-connectors/openapi-extensions). Both read 24 Dec 2026.
//
// Six operations and no more: who am I, list and read invoices, what can be proposed, propose, read a proposal. No
// approve, no setting, no key. The key is an API key in the Authorization header, so a person types "Bearer", a space
// and the key (…/custom-connectors/define-blank says the same for bearer APIs). Built, not tested live.

import { openApi } from "../cloud/src/app.js";

export const CONNECTOR_FILE = "openapi/purser.connector.swagger.json";
type J = Record<string, unknown>;

/** The operations in it, with the words a person picks from. */
export const CONNECTOR_OPERATIONS: Record<string, { summary: string; description: string }> = {
  "GET /v1/me": { summary: "Test the connection", description: "The company this key belongs to, and what the key may do." },
  "GET /v1/invoices": { summary: "List invoices", description: "The company's supplier invoices, one page at a time." },
  "GET /v1/invoices/{id}": { summary: "Get an invoice", description: "One supplier invoice, with its earlier versions." },
  "GET /v1/engine/invoices": { summary: "List invoices that can be proposed", description: "Each open invoice, whether a payment can be proposed now, and its proposal if there is one." },
  "POST /v1/engine/invoices/{id}/pay": { summary: "Propose a payment", description: "Files the invoice's payment for the CFO, who approves it with a passkey in Purser Cloud. This pays nothing. Answers 409 with the reason when Purser will not file it." },
  "GET /v1/engine/proposals/{id}": { summary: "Get a proposal", description: "Where a proposed payment stands: PENDING_APPROVAL, APPROVED, EXECUTED, FAILED, REJECTED or EXPIRED." },
};
const TITLES: Record<string, string> = { id: "ID", due_from: "Due From", due_to: "Due To", invoice_no: "Invoice Number", vendor: "Supplier", terms_sha256: "Terms Hash", next_cursor: "Next Cursor" };
const title = (k: string) => TITLES[k] ?? k.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** A 3.1 schema as 2.0 has it: "this or null" becomes x-nullable; anything 2.0 cannot say stops the script. */
function down(s: J, name = ""): J {
  if (typeof s.$ref === "string") return { $ref: s.$ref.replace("#/components/schemas/", "#/definitions/") };
  if (Array.isArray(s.anyOf)) {
    const real = (s.anyOf as J[]).filter((x) => x.type !== "null");
    if (real.length !== 1) throw new Error(`OpenAPI 2.0 has no anyOf (${name})`);
    const one = down(real[0]!, name);
    // Beside a $ref, 2.0 reads nothing else.
    return one.$ref ? one : { ...one, "x-nullable": true, ...(s.description ? { description: s.description } : {}) };
  }
  const out: J = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "properties") out.properties = Object.fromEntries(Object.entries(v as Record<string, J>).map(([p, x]) => { const d = down(x, `${name}.${p}`); return [p, d.$ref ? d : { "x-ms-summary": title(p), ...d }]; }));
    else if (k === "prefixItems") {
      // A pair of texts (a proposal's facts: a label and its value): 2.0 has lists of one kind only.
      if (!(v as J[]).every((x) => x.type === "string")) throw new Error(`OpenAPI 2.0 has no tuples (${name})`);
      out.items = { type: "string" };
    } else if (k === "items" && s.prefixItems) continue;
    else if (k === "items") out.items = down(v as J, `${name}[]`);
    else if (k === "allOf") out.allOf = (v as J[]).map((x) => down(x, name));
    else if (["type", "required", "description", "enum", "pattern", "minimum", "maximum", "additionalProperties", "format", "minLength", "maxLength", "minItems", "maxItems"].includes(k)) out[k] = v;
    else throw new Error(`OpenAPI 2.0 does not take ${k} (${name})`);
  }
  return out;
}

export function connectorSwagger(): J {
  const doc = openApi("https://cloud.example.invalid", { publicOnly: true }) as unknown as { info: J; paths: Record<string, Record<string, J>>; components: { schemas: Record<string, J> } };
  const paths: Record<string, J> = {}, used = new Set<string>();
  const take = (s: J): J => { const d = down(s); for (const m of JSON.stringify(d).matchAll(/#\/definitions\/(\w+)/g)) use(m[1]!); return d; };
  const definitions: Record<string, J> = {};
  function use(name: string): void { if (used.has(name)) return; used.add(name); definitions[name] = take(doc.components.schemas[name]!); }
  for (const [key, words] of Object.entries(CONNECTOR_OPERATIONS)) {
    const [method, path] = key.split(" ") as [string, string];
    const op = doc.paths[path]?.[method.toLowerCase()];
    if (!op) throw new Error(`${key} is not in the API`);
    const answer = (op.responses as Record<string, { description: string; content: Record<string, { schema: J }> }>)["200"]!;
    use("Error");
    // Header parameters (Idempotency-Key) and the optional body are left out: the answers are the same without them.
    const parameters = ((op.parameters ?? []) as J[]).filter((p) => p.in !== "header").map((p) => ({ name: p.name, in: p.in, required: p.required === true,
      "x-ms-summary": p.name === "id" ? (path.includes("proposals") ? "Proposal ID" : "Invoice ID") : title(p.name as string), description: p.description ?? (path.includes("proposals") ? "Like P-0009" : "Like AP-0004"),
      ...(p.required ? { "x-ms-visibility": "important" } : {}), ...down(p.schema as J, p.name as string), ...(p.in === "path" ? { "x-ms-url-encoding": "single" } : {}) }));
    (paths[path] ??= {})[method.toLowerCase()] = { operationId: op.operationId, summary: words.summary, description: words.description, parameters,
      responses: { "200": { description: answer.description, schema: take(answer.content["application/json"]!.schema) }, default: { description: "Refused: error says why, for a person", schema: { $ref: "#/definitions/Error" } } } };
  }
  return {
    swagger: "2.0",
    info: { title: "Purser", version: doc.info.version, description: "Read a company's supplier invoices and propose their payment. The CFO approves each payment with a passkey in Purser Cloud; nothing here can. Test money only until a company goes live." },
    // The person puts their own Purser Cloud's host here in the wizard's General page.
    host: "cloud.example.invalid", basePath: "/", schemes: ["https"], consumes: ["application/json"], produces: ["application/json"],
    securityDefinitions: { api_key: { type: "apiKey", in: "header", name: "Authorization", description: "Bearer, a space, and a Purser API key with the scopes read and propose" } },
    security: [{ api_key: [] }],
    "x-ms-capabilities": { testConnection: { operationId: "getMe" } },
    paths, definitions: Object.fromEntries(Object.entries(definitions).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

export const connectorText = (): string => `${JSON.stringify(connectorSwagger(), null, 2)}\n`;
