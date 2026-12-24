// npm run n8n:workflows: writes integrations/n8n/workflows/*.json, the workflows a person imports into n8n. Only n8n's
// own nodes; no key, no secret and no credential id inside: each credential is named, and the person picks their own
// after the import; both workflows come in switched off. Neither can approve or pay: the one files payments for the
// CFO's passkey, the other reads an invoice again when Purser says something changed.
//
// Node names, versions and parameters from n8n's own source, github.com/n8n-io/n8n, packages/nodes-base (master, read
// 24 Dec 2026): Webhook 2.1 (option rawBody: the raw bytes as binary "data"), Crypto 2 (action hmac, its secret in the
// credential "crypto", field Hmac Secret), Code 2, If and Filter 2.2, HTTP Request 4.2 (httpBearerAuth), Split Out 1,
// Schedule Trigger 1.2, Respond to Webhook 1.1, Sticky Note 1. Built, not tested live: nobody ran them in n8n yet.

import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const WORKFLOW_DIR = "integrations/n8n/workflows";
/** Where the person's own address goes; a name that never resolves (RFC 6761). */
const HOST = "https://cloud.example.invalid";

interface Node { id: string; name: string; type: string; typeVersion: number; position: [number, number]; parameters: Record<string, unknown>; credentials?: Record<string, { name: string }>; onError?: string; webhookId?: string }
export interface Workflow { name: string; nodes: Node[]; connections: Record<string, { main: { node: string; type: "main"; index: 0 }[][] }>; active: false; settings: Record<string, unknown>; pinData: Record<string, never> }

let n = 0;
const node = (name: string, type: string, typeVersion: number, at: [number, number], parameters: Record<string, unknown>, more: Partial<Node> = {}): Node =>
  ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, name, type: `n8n-nodes-base.${type}`, typeVersion, position: at, parameters, ...more });
/** a → [first output, second output]. */
const wire = (w: Record<string, string[][]>): Workflow["connections"] => Object.fromEntries(Object.entries(w).map(([from, outs]) => [from, { main: outs.map((o) => o.map((to) => ({ node: to, type: "main" as const, index: 0 as const }))) }]));
const KEY = { genericAuthType: "httpBearerAuth", authentication: "genericCredentialType" };
const keyNamed = (name: string) => ({ credentials: { httpBearerAuth: { name } } });
const when = (id: string, leftValue: string, type: string, operation: string) => ({ options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 }, combinator: "and", conditions: [{ id, leftValue, rightValue: "", operator: { type, operation, singleValue: true } }] });
const sticky = (at: [number, number], content: string, height: number) => node("Read this first", "stickyNote", 1, at, { content, height, width: 420 });

// The two Code steps use no module, so they run on n8n Cloud and self-hosted alike (n8n's Crypto node makes the HMAC).
const READ_RAW = String.raw`// The raw body, exactly as it came in, and the two parts of x-purser-signature.
const raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8');
const header = String($input.first().json.headers['x-purser-signature'] ?? '');
const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header);
return [{ json: { raw, t: m ? m[1] : '0', v1: m ? m[2] : '', signed: (m ? m[1] : '0') + '.' + raw } }];`;
const DECIDE = String.raw`// Purser's own signature (compared in constant time), at most five minutes old, and an event not handled before.
const { raw, t, v1, want } = $input.first().json;
let differs = v1.length === 64 && String(want).length === 64 ? 0 : 1;
for (let i = 0; i < 64; i++) differs |= (v1.charCodeAt(i) || 0) ^ (String(want).charCodeAt(i) || 0);
const no = (status) => [{ json: { ok: false, status } }];
if (differs !== 0) return no(400);
if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return no(400);
const event = JSON.parse(raw);
const seen = $getWorkflowStaticData('global').seen ?? {};
if (seen[event.id]) return no(200);
return [{ json: { ok: true, id: event.id, type: event.type, invoice_id: event.data?.invoice_id ?? '' } }];`;
const REMEMBER = String.raw`// Keep the event's id for three days, so that one Purser sends again is handled once.
const id = $('Is it Purser, new and recent?').first().json.id;
const store = $getWorkflowStaticData('global');
const now = Date.now();
store.seen = Object.fromEntries(Object.entries(store.seen ?? {}).filter(([, at]) => now - at < 3 * 86400000).slice(-5000));
store.seen[id] = now;
return $input.all();`;

/** Purser's webhook, checked, then the invoice read again with the person's own key. */
export function eventWorkflow(): Workflow {
  n = 100;
  return {
    name: "Purser: check an event, then read the invoice", active: false, pinData: {}, settings: { executionOrder: "v1" },
    nodes: [
      sticky([-460, -120], `## Purser: check an event, then read the invoice\n1. Credentials: a **Crypto** credential "Purser webhook secret" (Hmac Secret: the secret Purser shows once) and a **Bearer Auth** credential "Purser read key" (a key with the read scope).\n2. In "Read the invoice again", replace ${HOST} with your Purser Cloud's address.\n3. Publish the workflow and give Purser the Webhook node's production URL.\n\nAn event only asks you to look. It approves nothing.`, 320),
      node("Purser sends an event", "webhook", 2.1, [0, 0], { httpMethod: "POST", path: "purser-events", responseMode: "responseNode", options: { rawBody: true } }, { webhookId: "00000000-0000-4000-8000-0000000000aa" }),
      node("Read the raw body", "code", 2, [220, 0], { jsCode: READ_RAW }),
      node("Compute the signature", "crypto", 2, [440, 0], { action: "hmac", type: "SHA256", value: "={{ $json.signed }}", dataPropertyName: "want", encoding: "hex" }, { credentials: { crypto: { name: "Purser webhook secret" } } }),
      node("Is it Purser, new and recent?", "code", 2, [660, 0], { jsCode: DECIDE }),
      node("Take it?", "if", 2.2, [880, 0], { conditions: when("take", "={{ $json.ok }}", "boolean", "true"), options: {} }),
      node("About an invoice?", "if", 2.2, [1100, -100], { conditions: when("invoice", "={{ $json.invoice_id }}", "string", "notEmpty"), options: {} }),
      node("Read the invoice again", "httpRequest", 4.2, [1320, -200], { method: "GET", url: `=${HOST}/v1/invoices/{{ encodeURIComponent($json.invoice_id) }}`, ...KEY, options: {} }, keyNamed("Purser read key")),
      node("Remember this event", "code", 2, [1540, -100], { jsCode: REMEMBER }),
      node("Answer 200", "respondToWebhook", 1.1, [1760, -100], { respondWith: "text", responseBody: "ok", options: { responseCode: 200 } }),
      node("Answer no", "respondToWebhook", 1.1, [1100, 140], { respondWith: "text", responseBody: "={{ $json.status === 200 ? 'seen' : 'refused' }}", options: { responseCode: "={{ $json.status }}" } }),
    ],
    connections: wire({
      "Purser sends an event": [["Read the raw body"]], "Read the raw body": [["Compute the signature"]], "Compute the signature": [["Is it Purser, new and recent?"]],
      "Is it Purser, new and recent?": [["Take it?"]], "Take it?": [["About an invoice?"], ["Answer no"]],
      "About an invoice?": [["Read the invoice again"], ["Remember this event"]], "Read the invoice again": [["Remember this event"]], "Remember this event": [["Answer 200"]],
    }),
  };
}

/** Every weekday morning: the invoices that can be paid and have no proposal yet, each filed for the CFO. */
export function proposeWorkflow(): Workflow {
  n = 200;
  return {
    name: "Purser: propose the invoices that are ready", active: false, pinData: {}, settings: { executionOrder: "v1" },
    nodes: [
      sticky([-460, -120], `## Purser: propose the invoices that are ready\n1. Credential: **Bearer Auth**, "Purser propose key" (a key with the scopes read and propose).\n2. In both HTTP Request nodes, replace ${HOST} with your Purser Cloud's address.\n3. Run it once by hand, then publish it.\n\nEach payment waits for the CFO, who signs it with a passkey in Purser Cloud. Nothing here can approve.`, 300),
      node("Every weekday at 9", "scheduleTrigger", 1.2, [0, 0], { rule: { interval: [{ field: "cronExpression", expression: "0 9 * * 1-5" }] } }),
      node("List the invoices", "httpRequest", 4.2, [220, 0], { method: "GET", url: `${HOST}/v1/engine/invoices`, ...KEY, options: {} }, keyNamed("Purser propose key")),
      node("One by one", "splitOut", 1, [440, 0], { fieldToSplitOut: "items", options: {} }),
      node("Ready, and not proposed yet", "filter", 2.2, [660, 0], { conditions: { ...when("payable", "={{ $json.payable }}", "boolean", "true"), conditions: [...when("payable", "={{ $json.payable }}", "boolean", "true").conditions, ...when("proposal", "={{ $json.proposal }}", "object", "notExists").conditions] }, options: {} }),
      // Purser answers 409 with its reason when it will not file one: the others still go on.
      node("Propose it to the CFO", "httpRequest", 4.2, [880, 0], { method: "POST", url: `=${HOST}/v1/engine/invoices/{{ encodeURIComponent($json.id) }}/pay`, ...KEY, options: {} }, { ...keyNamed("Purser propose key"), onError: "continueRegularOutput" }),
    ],
    connections: wire({ "Every weekday at 9": [["List the invoices"]], "List the invoices": [["One by one"]], "One by one": [["Ready, and not proposed yet"]], "Ready, and not proposed yet": [["Propose it to the CFO"]] }),
  };
}

export const WORKFLOWS: Record<string, () => Workflow> = { "purser-check-event.json": eventWorkflow, "purser-propose-ready.json": proposeWorkflow };
export const workflowText = (w: Workflow): string => `${JSON.stringify(w, null, 2)}\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(WORKFLOW_DIR, { recursive: true });
  for (const [file, make] of Object.entries(WORKFLOWS)) writeFileSync(`${WORKFLOW_DIR}/${file}`, workflowText(make()));
  console.log(`wrote ${Object.keys(WORKFLOWS).length} workflows in ${WORKFLOW_DIR}`);
}
