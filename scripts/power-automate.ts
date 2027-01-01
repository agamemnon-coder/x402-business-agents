// npm run power-automate: writes the connector for Microsoft Power Automate (integrations/power-automate/), from the route
// table (cloud/src/app.ts ROUTES) and the shapes those routes answer in (cloud/src/flow.ts). Two files, as Microsoft's own
// commands take them (learn.microsoft.com/en-us/connectors/custom-connectors/paconn-cli):
//
//   apiDefinition.swagger.json   what it can do, as OpenAPI 2.0, the only version a custom connector takes
//   apiProperties.json           the key it asks for, and how the two triggers keep their place
//
//   npm run power-automate                                                writes the files in the repository
//   npm run power-automate -- --host purser.example.com --out <folder>    the same with your own Purser's address in it
//
// It calls nobody and holds no key. The guide: docs/integrations/power-automate.md. test/power-automate-connector.test.ts
// fails when the files and the code disagree, or when anything but these four operations is in them.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ROUTES } from "../cloud/src/app.js";
import { FLOW_KEY_ROUTES } from "../cloud/src/auth.js";
import { FlowEvents, FlowFile, FlowHandedIn, FlowOpen } from "../cloud/src/flow.js";

export const CONNECTOR_DIR = "integrations/power-automate";
export const DEFINITION_FILE = "apiDefinition.swagger.json", PROPERTIES_FILE = "apiProperties.json";
/** Goes up with every change of what the connector can do. */
export const CONNECTOR_VERSION = "1.0.0";
/** Not a real address: whoever adds the connector puts their own Purser's there (the guide, step 2). */
export const HOST = "your-purser.example.com";
/** Microsoft takes a definition under 1 MB (its page of 31 October 2026). */
export const MAX_BYTES = 1_000_000;

type Json = Record<string, unknown>;
type Method = "GET" | "POST";
interface Operation { method: Method; path: string; id: string; summary: string; description: string; trigger?: string; body?: z.ZodType; answer: z.ZodType }

/** All it can do, by hand and in this order. What is not here is not in the connector. */
export const OPERATIONS: readonly Operation[] = [
  { method: "GET", path: "/v1/flow/waiting", id: "WhenPaymentWaits", summary: "When a payment waits for a signature", trigger: "Hand in an invoice in Purser and put it up for payment.",
    description: "Starts your flow once for each payment that begins to wait for a signature. It tells you; the signature itself is given in Purser, with a passkey.", answer: FlowEvents },
  { method: "GET", path: "/v1/flow/held", id: "WhenInvoiceHeld", summary: "When an invoice is held", trigger: "Hand in an invoice whose sum is wrong, or from a supplier you never paid.",
    description: "Starts your flow once for each invoice that Purser stops for a person, with the reason in one sentence. Also once for one that may have been paid already (State: unsure). A flow cannot release it.", answer: FlowEvents },
  { method: "GET", path: "/v1/flow/open", id: "ListOpenInvoices", summary: "List what is open",
    description: "Gives every invoice that is open now: what waits for a signature, what is held, what is ready, what is on its way, and what somebody uploads at your own bank.", answer: FlowOpen },
  { method: "POST", path: "/v1/flow/documents", id: "HandInFile", summary: "Hand in an invoice",
    description: "Hands one file to Purser. Purser checks it as any other, and holds it until a person looked at it, for a flow does not say who sent it. The same file twice comes in once. Did it come by mail? Let a rule in your mailbox redirect the mail to your address at Purser instead: if you forward it yourself, Purser sees you as the sender.", body: FlowFile, answer: FlowHandedIn },
];

export class ConnectorRefused extends Error {}

/** A shape of ours (JSON Schema) as OpenAPI 2.0 with Microsoft's words: a title is x-ms-summary there. */
function schemaOf(raw: unknown): Json {
  const s = raw as Json & { type?: string; properties?: Record<string, unknown>; items?: unknown };
  const known = new Set(["type", "title", "description", "enum", "properties", "required", "items", "additionalProperties", "minLength", "maxLength", "minimum", "maximum"]);
  const strange = Object.keys(s).filter((k) => !known.has(k));
  if (strange.length || typeof s.type !== "string") throw new ConnectorRefused(`no way to say this in OpenAPI 2.0: ${strange.join(", ") || JSON.stringify(s).slice(0, 80)}`);
  return {
    type: s.type, ...(s.title ? { "x-ms-summary": s.title } : {}), ...(s.description ? { description: s.description } : {}), ...(s.enum ? { enum: s.enum } : {}),
    ...(s.properties ? { properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, schemaOf(v)])) } : {}), ...(s.required ? { required: s.required } : {}),
    ...(s.items ? { items: schemaOf(s.items) } : {}),
  };
}
const shape = (x: z.ZodType, io: "input" | "output"): Json & { properties: Record<string, Json> } => {
  const j = z.toJSONSchema(x, { io }) as Json;
  delete j.$schema;
  return schemaOf(j) as Json & { properties: Record<string, Json> };
};

function pathItem(o: Operation): Json {
  const answer = shape(o.answer, "output"), parameters: Json[] = [];
  if (o.trigger) {
    // Its own place in Purser's log: the connector keeps it, and nobody has to see it.
    parameters.push({ name: "after", in: "query", required: false, type: "string", "x-ms-summary": "After", description: "How far Purser read the last time.", "x-ms-visibility": "internal" });
    answer.properties.cursor!["x-ms-visibility"] = "internal";
  }
  if (o.body) {
    const body = shape(o.body, "input");
    Object.assign(body.properties.content!, { format: "byte" });
    for (const p of Object.values(body.properties)) p["x-ms-visibility"] = "important";
    parameters.push({ name: "body", in: "body", required: true, schema: body });
  }
  return {
    operationId: o.id, summary: o.summary, description: o.description, "x-ms-visibility": "important",
    ...(o.trigger ? { "x-ms-trigger": "batch", "x-ms-trigger-metadata": { mode: "polling", kind: "query" }, "x-ms-trigger-hint": o.trigger } : {}),
    parameters,
    responses: {
      200: { description: "What Purser answered", schema: answer },
      default: { description: "Purser refused, and says why", schema: { type: "object", properties: { error: { type: "string", "x-ms-summary": "Why", description: "Why, in one sentence." }, code: { type: "string", "x-ms-summary": "Code", description: "The same for a program." } } } },
    },
  };
}

/** Purser's address: a name, and nothing before or after it. */
function hostOf(raw: string): string {
  if (raw.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(raw)) throw new ConnectorRefused("the host is a name like purser.example.com: no https, no slash, no port");
  return raw;
}

export function definition(host = HOST): Json {
  const paths: Json = {};
  for (const o of OPERATIONS) {
    const op = `${o.method} ${o.path}`;
    if (!ROUTES.some((r) => r.method === o.method && r.path === o.path)) throw new ConnectorRefused(`${op} is no route of Purser`);
    if (!FLOW_KEY_ROUTES.has(op)) throw new ConnectorRefused(`${op} is not for a flow key`);
    if (paths[o.path]) throw new ConnectorRefused(`${o.path} is in it twice`);
    paths[o.path] = { [o.method.toLowerCase()]: pathItem(o) };
  }
  return {
    swagger: "2.0",
    info: { title: "Purser", version: CONNECTOR_VERSION, description: "Purser checks your supplier invoices. Your flow hears when a payment waits for a signature or an invoice is held, lists what is open and hands in a file. It can never approve, sign or pay. Test money only." },
    host: hostOf(host), basePath: "/", schemes: ["https"], consumes: ["application/json"], produces: ["application/json"],
    securityDefinitions: { api_key: { type: "apiKey", in: "header", name: "Authorization" } }, security: [{ api_key: [] }],
    paths,
  };
}

/** The key, and what Microsoft calls a polling trigger: ask again with the `cursor` of the last answer as `after`, and start the flow for `items`. */
export function properties(): Json {
  return {
    properties: {
      connectionParameters: { api_key: { type: "securestring", uiDefinition: {
        displayName: "Purser's key, with the word Bearer before it", description: "Bearer, a space, and the key an owner made in Purser for Power Automate.", tooltip: "In Purser: Settings, API keys, for Power Automate. Purser shows it once, with Bearer already before it.",
        constraints: { tabIndex: 2, clearText: false, required: "true" } } } },
      iconBrandColor: "#0B1C2C", capabilities: [],
      policyTemplateInstances: OPERATIONS.filter((o) => o.trigger).map((o) => ({ templateId: "pollingtrigger", title: `Keeps the place of ${o.id}`, type: "PollingTrigger", parameters: {
        "x-ms-apimTemplateParameter.triggerConfig": { after: "@{triggerBody().cursor}" }, "x-ms-apimTemplateParameter.triggerDataPath": "@triggerBody().items", "x-ms-apimTemplate-operationName": [o.id] } })),
    },
  };
}

const pretty = (x: unknown): string => `${JSON.stringify(x, null, 2)}\n`;
/** The two files, by name. */
export function connectorFiles(host = HOST): Record<string, string> {
  const files = { [DEFINITION_FILE]: pretty(definition(host)), [PROPERTIES_FILE]: pretty(properties()) };
  if (Buffer.byteLength(files[DEFINITION_FILE]!) >= MAX_BYTES) throw new ConnectorRefused("the definition is larger than Microsoft takes");
  return files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k: string): string | undefined => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const host = arg("--host"), out = arg("--out");
  try {
    if (host && !out) throw new ConnectorRefused("give --out <folder> with --host: the files in the repository name no real address");
    const dir = out ?? CONNECTOR_DIR;
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(connectorFiles(host))) { writeFileSync(join(dir, name), text); console.log(`wrote ${join(dir, name)}`); }
  } catch (e) {
    if (!(e instanceof ConnectorRefused)) throw e;
    console.error(e.message); process.exitCode = 1;
  }
}
