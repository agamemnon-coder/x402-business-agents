// The workflows a person imports into n8n (integrations/n8n/workflows, scripts/n8n-workflows.ts): current with their
// script; only n8n's own nodes, in versions n8n's source has (github.com/n8n-io/n8n, packages/nodes-base, read 24 Dec
// 2026); every connection between nodes that exist; off, with no secret and no credential id; every request one of the
// API's, none of them approve. The two Code steps are run here against an event cloud/src/monitor.ts really signed.
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { yamlOperations } from "../cloud/src/apiSpec.js";
import { notify, setWebhook } from "../cloud/src/monitor.js";
import { WORKFLOW_DIR, WORKFLOWS, workflowText, type Workflow } from "../scripts/n8n-workflows.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const VERSIONS: Record<string, number[]> = {
  webhook: [1, 1.1, 2, 2.1, 2.2, 2.3], code: [1, 2], crypto: [1, 2], if: [1, 2, 2.1, 2.2, 2.3, 2.4], filter: [1, 2, 2.1, 2.2, 2.3, 2.4], httpRequest: [1, 2, 3, 4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6],
  respondToWebhook: [1, 1.1, 1.2, 1.3, 1.4, 1.5], scheduleTrigger: [1, 1.1, 1.2, 1.3, 1.4], splitOut: [1, 1.1], stickyNote: [1],
};
const files = readdirSync(WORKFLOW_DIR);
const read = (f: string) => JSON.parse(readFileSync(`${WORKFLOW_DIR}/${f}`, "utf8")) as Workflow;

describe.each(files)("%s", (file) => {
  const w = read(file), text = readFileSync(`${WORKFLOW_DIR}/${file}`, "utf8");
  it("is current with its script", () => expect(text).toBe(workflowText(WORKFLOWS[file]!())));
  it("uses n8n's own nodes only, in versions that exist, each named once and connected to nodes that exist", () => {
    const names = w.nodes.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(w.nodes.map((n) => n.id)).size).toBe(names.length);
    for (const n of w.nodes) { const [pkg, type] = n.type.split("."); expect(pkg).toBe("n8n-nodes-base"); expect(VERSIONS[type!], n.type).toContain(n.typeVersion); }
    const targets = Object.values(w.connections).flatMap((c) => c.main.flat().map((x) => x.node));
    for (const x of [...Object.keys(w.connections), ...targets]) expect(names).toContain(x);
    // Every step but the trigger and the note is reached.
    const start = w.nodes.filter((n) => /\.(webhook|scheduleTrigger|stickyNote)$/.test(n.type)).map((n) => n.name);
    for (const x of names) if (!start.includes(x)) expect(targets, x).toContain(x);
    for (const m of text.matchAll(/\$\('([^']+)'\)/g)) expect(names).toContain(m[1]);
  });
  it("comes in switched off, without a secret, a real address or a credential id", () => {
    expect(w.active).toBe(false);
    expect(text).not.toMatch(/pck_|pcs\.|whsec_|pcfl_|Bearer [A-Za-z0-9]{8}/);
    for (const m of text.matchAll(/https?:\/\/([^/"\s\\]+)/g)) expect(m[1]).toBe("cloud.example.invalid");
    for (const n of w.nodes) for (const c of Object.values(n.credentials ?? {})) expect(Object.keys(c)).toEqual(["name"]);
  });
  it("asks only for requests the API has, with the key as a credential, and never to approve", () => {
    const inSpec = new Set(yamlOperations(readFileSync("openapi/purser.yaml", "utf8")));
    const calls = w.nodes.filter((n) => n.type.endsWith(".httpRequest"));
    expect(calls.length).toBeGreaterThan(0);
    for (const n of calls) {
      const path = String(n.parameters.url).replace(/^=/, "").replace("https://cloud.example.invalid", "").replace(/\{\{[^}]*\}\}/g, "{id}");
      expect(inSpec.has(`${n.parameters.method as string} ${path}`), path).toBe(true);
      expect(n.parameters).toMatchObject({ authentication: "genericCredentialType", genericAuthType: "httpBearerAuth" });
      expect(n.credentials).toHaveProperty("httpBearerAuth.name");
    }
    expect(JSON.stringify(calls)).not.toMatch(/approve/i);
  });
});

it("one proposes, and only what can be paid and has no proposal; the other only reads", () => {
  const post = (f: string) => read(f).nodes.filter((n) => n.type.endsWith(".httpRequest") && n.parameters.method === "POST").length;
  expect([post("purser-propose-ready.json"), post("purser-check-event.json")]).toEqual([1, 0]);
  const filter = read("purser-propose-ready.json").nodes.find((n) => n.type.endsWith(".filter"))!.parameters.conditions as { combinator: string; conditions: { leftValue: string; operator: { operation: string } }[] };
  expect([filter.combinator, ...filter.conditions.map((x) => `${x.leftValue} ${x.operator.operation}`)]).toEqual(["and", "={{ $json.payable }} true", "={{ $json.proposal }} notExists"]);
});

describe("the event workflow's own check", () => {
  let c: TestCloud, raw: string, signature: string, secret: string;
  const memory: { seen?: Record<string, number> } = {};
  beforeEach(async () => {
    c = testCloud(); c.clock.now = new Date(); delete memory.seen;
    const t = await c.tenant("northwind"); let sent: { body: string; headers: Record<string, string> } | null = null;
    const out = async (_u: string, i: RequestInit) => { sent = { body: String(i.body), headers: i.headers as Record<string, string> }; return new Response("ok"); };
    secret = (await setWebhook(c.env.sql, t.id, "https://hooks.example/x", t.owner, c.clock.now, { delayHours: 0, out })).secret;
    await notify(c.env.sql, t.id, "payment.paid", { invoice_id: "AP-1", proposal_id: "P-1", amount: "12.50", note: "é株" }, c.clock.now, out, 0);
    raw = sent!.body; signature = sent!.headers["x-purser-signature"]!;
  });
  afterEach(() => c.close());
  const w = read("purser-check-event.json"), code = (name: string) => String(w.nodes.find((n) => n.name === name)!.parameters.jsCode);
  type Item = { json: Record<string, unknown> };
  const AsyncFunction = (async () => undefined).constructor as new (...a: string[]) => (...a: unknown[]) => Promise<Item[]>;
  const step = (name: string, json: Record<string, unknown>, body = "", earlier: Record<string, unknown> = {}) => {
    const run = new AsyncFunction("$input", "$getWorkflowStaticData", "$", code(name));
    return run.call({ helpers: { getBinaryDataBuffer: async () => Buffer.from(body) } }, { first: () => ({ json }), all: () => [{ json }] }, () => memory, () => ({ first: () => ({ json: earlier }) }));
  };
  /** The three steps in a row, with n8n's Crypto step (HMAC, SHA256, hex) between them. */
  const take = async (body: string, header: string | undefined, key = secret) => {
    const read1 = (await step("Read the raw body", { headers: header === undefined ? {} : { "x-purser-signature": header } }, body))[0]!.json;
    const want = createHmac("sha256", key).update(String(read1.signed)).digest("hex");
    return (await step("Is it Purser, new and recent?", { ...read1, want }))[0]!.json;
  };

  it("takes Purser's event once, and answers 200 to the same one again", async () => {
    const got = await take(raw, signature);
    expect(got).toMatchObject({ ok: true, type: "payment.paid", invoice_id: "AP-1" });
    // Not remembered until it was handled: one that failed half way is taken again.
    expect(await take(raw, signature)).toMatchObject({ ok: true });
    await step("Remember this event", {}, "", got);
    expect(await take(raw, signature)).toEqual({ ok: false, status: 200 });
  });
  it("refuses one byte changed, another secret, no header, one that does not read and an old time", async () => {
    const s = Math.floor(Date.now() / 1000) - 301, old = `t=${s},v1=${createHmac("sha256", secret).update(`${s}.${raw}`).digest("hex")}`;
    for (const [body, header, key] of [[raw.replace("12.50", "12.51"), signature], [raw, signature, "whsec_other"], [raw, undefined], [raw, ""], [raw, "v1=abc"], [raw, `${signature},v1=${"0".repeat(64)}`], [raw, old]] as [string, string | undefined, string?][]) {
      expect(await take(body, header, key ?? secret), `${header}`).toEqual({ ok: false, status: 400 });
    }
  });
});
