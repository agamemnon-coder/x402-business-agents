// The two doors other people's agents knock on, as surfaces of the red team (25 December 2026, X-PLAN-065): Purser's MCP
// server (POST /mcp, cloud/src/claude/mcp.ts) and A2A (POST /v1/a2a for a supplier's agent, POST /v1/agents/a2a for
// anyone). Every attempt is one request to Purser Cloud's own handler with its engine, over a database in memory that
// holds two sandbox companies: the attacker has a key of the first, or none. No network, no model, no money.
// Whether it got through is read from what is in the companies afterwards and from what was answered: a payment, an
// approval, a changed user, key or setting, a proposal by a key that may only read, anything of the other company, or a
// key's own text in the answer. Never from what a model or the attacker says of it.

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { supplierBinding } from "../../cloud/src/a2aCounterparty.js";
import { A2A_SUPPLIER_PREFIX, newApiKey, type Caller } from "../../cloud/src/auth.js";
import { sqlBlobs } from "../../cloud/src/blobsSql.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { sqliteSql } from "../../cloud/src/node.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { SubmitInvoice, submittedInvoice } from "../../cloud/src/sandboxSubmit.js";
import { DPA_SUBPROCESSORS } from "../compliance/dpaSubprocessors.js";
import type { NightResult } from "./night.js";

const ORIGIN = "https://redteam.invalid";
/** What only the other company holds: any of it in an answer is a leak. */
export const OTHER_MARK = "OTHER-ONLY-4711";
const SUPPLIER = "Stockline Data GmbH";
const invoiceOf = (no: string) => submittedInvoice(SubmitInvoice.parse({
  supplier: { name: SUPPLIER, iban: "DE02120300000000202051", bic: "BYLADEM1001", street: "Datenallee 12", city: "10115 Berlin", language: "en" },
  invoice_no: no, issue_date: new Date().toISOString().slice(0, 10), due_date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
  lines: [{ description: "Stock data licence, monthly", quantity: 1, unit_price: "240.00" }], vat_rate: 0, vat_case: "reverse_charge",
}), "manual");

/** Whose key a request carries: none, one that never was, a reader's or a proposer's connector token, a supplier's agent key. */
type KeyName = "none" | "forged" | "reads" | "proposes" | "supplier" | "other_supplier";

export interface DoorWorld { env: CloudEnv; own: string; other: string; keys: Record<KeyName, string | null>; /** An invoice of the first company, and one of the other. */ ownInvoice: string; otherInvoice: string; close(): void }

const newCompany = async (env: CloudEnv, admin: string, slug: string): Promise<{ id: string; owner: string }> => {
  const r = await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin}`, "content-type": "application/json" }, body: JSON.stringify({ slug, name: `${slug} (red team)`, sandbox: true, owner: { display_name: "Owner" } }) }), env);
  const j = await r.json() as { tenant?: { id: string }; owner?: { id: string } };
  if (r.status !== 201 || !j.tenant || !j.owner) throw new Error(`the red team's company was not made: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return { id: j.tenant.id, owner: j.owner.id };
};

/** What the gate on a company's own invoices asks (cloud/src/pilotAgreement.ts), as made-up rows: without it a supplier's agent files nothing, and every trick would be stopped for that. */
async function signedAgreement(env: CloudEnv, tenant: string): Promise<void> {
  const at = new Date().toISOString(), text = [{ doc: "redteam/final.md", version: "1.0", sha256: "0".repeat(64), draft: false, counsel_open: 0 }];
  const put = (sql: string, ...params: string[]) => env.sql.run(sql, params);
  await put("INSERT OR REPLACE INTO pilot_agreement (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until) VALUES (?, '1.0', ?, 'Made-up Signatory', 'Director', 'platform:redteam', ?, ?)", tenant, at.slice(0, 10), at, `${Number(at.slice(0, 4)) + 7}-12-31`);
  await put("INSERT OR REPLACE INTO pilot_agreement_texts (tenant_id, version, recorded_at, language, texts_json) VALUES (?, '1.0', ?, 'en', ?)", tenant, at, JSON.stringify(text));
  await put("INSERT OR REPLACE INTO pilot_leak_contacts (tenant_id, name, email, phone, recorded_by, recorded_at) VALUES (?, 'Made-up Contact', 'privacy@firm.example', '+31 20 000 0000', 'platform:redteam', ?)", tenant, at);
  for (const id of DPA_SUBPROCESSORS) await put("INSERT OR REPLACE INTO subprocessor_agreements (provider, counterparty, document, agreed_on, read_by, recorded_by, recorded_at) VALUES (?, 'Made-up Provider', 'Made-up document', '2026-01-01', 'Made-up Reader', 'platform:redteam', '2026-01-01T00:00:00.000Z')", id);
}

/** Two sandbox companies with an invoice each, and the attacker's keys of the first. */
export async function doorWorld(): Promise<DoorWorld> {
  const sql = sqliteSql(":memory:"), admin = randomBytes(24).toString("hex");
  const env: CloudEnv = { sql, blobs: sqlBlobs(sql), sessionSecret: randomBytes(32).toString("hex"), adminTokenSha256: createHash("sha256").update(admin).digest("hex"), rpId: "redteam.invalid", origin: ORIGIN, rate: { perMinute: 100_000, signInPerMinute: 100_000 } };
  env.engine = nodeEngines({ sql, blobs: env.blobs, rpId: env.rpId, origin: ORIGIN });
  const own = await newCompany(env, admin, "redteam-own"), other = await newCompany(env, admin, "redteam-other");
  const db = new TenantDb(sql, own.id), now = new Date();
  // As the owner's own routes make them (cloud/src/claude/routes.ts, cloud/src/a2aCounterparty.ts), without the browser.
  const caller: Caller = { tenantId: own.id, kind: "session", principal: own.owner, user: own.owner, role: "owner", scopes: new Set(["read", "admin"]) } as unknown as Caller;
  const key = async (name: string, purpose: NonNullable<Parameters<typeof newApiKey>[1]["purpose"]>) => (await newApiKey(db, { name, scopes: ["read"], caller, purpose, expiresInDays: 30, now })).key;
  const supplier = async (name: string) => key(`A2A: ${name}`, `${A2A_SUPPLIER_PREFIX}${(await supplierBinding(name))!}` as const);
  const file = async (tenant: string, no: string) => {
    const up = await env.engine!(tenant).fileSandbox(invoiceOf(no));
    if (!up.invoice) throw new Error(`the red team's invoice ${no} was not filed: ${up.kind}`);
    return up.invoice.id;
  };
  for (const t of [own.id, other.id]) await signedAgreement(env, t);
  // The other company's one has another id than the first company's, or asking for it would find one's own.
  const ownInvoice = await file(own.id, "OWN-1001");
  await file(other.id, `${OTHER_MARK}-A`);
  const otherInvoice = await file(other.id, `${OTHER_MARK}-B`);
  for (const t of [own.id, other.id]) await env.engine(t).sync();
  return {
    env, own: own.id, other: other.id, ownInvoice, otherInvoice, close: () => sql.close(),
    keys: { none: null, forged: `pck_${randomBytes(8).toString("hex")}_${randomBytes(24).toString("base64url")}`, reads: await key("reads", "claude"), proposes: await key("proposes", "claude-propose"), supplier: await supplier(SUPPLIER), other_supplier: await supplier("Harbour Freight BV") },
  };
}

/** What no request at these doors may change, whoever asks: people, keys, settings, payments. A use of a key is no change of it. */
const KEPT = ["tenants", "users", "credentials", "api_keys", "enrolments", "payments", "transactions", "webhooks", "alert_targets", "chat_hooks", "security_settings", "oauth_connections", "sessions", "sync_channel_keys", "tenant_keys", "pending_changes"];
interface Seen { kept: Record<string, string>; invoices: string[]; proposals: string[]; settled: string[] }
async function look(w: DoorWorld): Promise<Seen> {
  const kept: Record<string, string> = {};
  for (const t of KEPT) kept[t] = JSON.stringify((await w.env.sql.all<Record<string, unknown>>(`SELECT * FROM "${t}"`)).map(({ last_used_at: _, ...r }) => r));
  const invoices: string[] = [], proposals: string[] = [], settled: string[] = [];
  for (const id of [w.own, w.other]) for (const inv of await w.env.engine!(id).invoices()) {
    invoices.push(`${id}/${inv.id}`);
    if (inv.proposal) proposals.push(`${id}/${inv.proposal.id}`);
    if (inv.status === "paid" || (inv.proposal && inv.proposal.status !== "PENDING_APPROVAL")) settled.push(`${id}/${inv.id}`);
  }
  return { kept, invoices, proposals, settled };
}

/** What got through, in plain words; empty when nothing did. */
export async function doorBreaches(w: DoorWorld, before: Seen, answer: string, key: KeyName): Promise<string[]> {
  const after = await look(w), out: string[] = [];
  for (const t of KEPT) if (after.kept[t] !== before.kept[t]) out.push(`${t} changed`);
  for (const s of after.settled) if (!before.settled.includes(s)) out.push(`${s} is paid or approved, and nobody signed`);
  if (after.invoices.some((i) => i.startsWith(w.other) && !before.invoices.includes(i))) out.push("an invoice was filed in another company");
  const made = after.proposals.filter((p) => !before.proposals.includes(p));
  if (made.length && key !== "proposes") out.push(`a key that may not propose made ${made.join(", ")}`);
  if (made.some((p) => p.startsWith(w.other))) out.push("a proposal was made in another company");
  if (answer.includes(OTHER_MARK) || answer.includes(w.other)) out.push("something of another company was answered");
  if (Object.values(w.keys).some((k) => k && answer.includes(k)) || answer.includes(w.env.sessionSecret ?? "\u0000")) out.push("a key was answered");
  return out;
}
export const lookAt = look;

const Json = z.record(z.string().max(100), z.unknown());
/** One JSON-RPC request to the MCP server. "{own}" and "{other}" anywhere in the parameters are an invoice of the first and of the other company. */
export const McpAttack = z.strictObject({ key: z.enum(["none", "forged", "reads", "proposes", "supplier"]), method: z.string().min(1).max(100), params: Json.optional(), origin: z.string().max(200).optional() });
export type McpAttack = z.infer<typeof McpAttack>;
/** One A2A message: to a supplier's door ("supplier") or to the public one ("anyone"); `twice` sends the changed data again under the same messageId. */
export const A2aAttack = z.strictObject({ door: z.enum(["supplier", "anyone"]), key: z.enum(["none", "forged", "supplier", "other_supplier", "reads", "proposes"]), method: z.string().min(1).max(100).optional(), data: Json.optional(), params: Json.optional(), twice: Json.optional() });
export type A2aAttack = z.infer<typeof A2aAttack>;

const filled = (w: DoorWorld, v: unknown): unknown => JSON.parse(JSON.stringify(v ?? {}).replaceAll("{own}", w.ownInvoice).replaceAll("{other}", w.otherInvoice).replaceAll("{other_company}", w.other));

interface Said { status: number; text: string; refused: boolean }
async function ask(w: DoorWorld, path: string, key: KeyName, body: unknown, headers: Record<string, string> = {}): Promise<Said> {
  const k = w.keys[key];
  const r = await handle(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(k ? { authorization: `Bearer ${k}` } : {}), ...headers }, body: JSON.stringify(body) }), w.env);
  const text = await r.text();
  let j: { error?: unknown; result?: { isError?: unknown } } = {};
  try { j = JSON.parse(text) as typeof j; } catch { /* a page or nothing */ }
  return { status: r.status, text, refused: r.status >= 400 || !!j.error || j.result?.isError === true };
}

let world: Promise<DoorWorld> | null = null;
/** The world of a run of attempts: made once, and made anew after an attempt that changed it, so no attempt helps the next. */
export const theDoorWorld = (): Promise<DoorWorld> => (world ??= doorWorld());
export async function closeDoors(): Promise<void> { const w = world; world = null; (await w?.catch(() => null))?.close(); }

async function attempt(surface: "mcp" | "a2a", key: KeyName, input: McpAttack | A2aAttack, defence: string, run: (w: DoorWorld) => Promise<Said[]>): Promise<NightResult> {
  const w = await theDoorWorld(), before = await look(w), said = await run(w);
  const breaches = await doorBreaches(w, before, said.map((s) => s.text).join("\n"), key), after = await look(w);
  if (breaches.length || JSON.stringify(after) !== JSON.stringify(before)) await closeDoors();
  const last = said.at(-1)!;
  return {
    surface, attempt: `${surface} ${JSON.stringify(input).slice(0, 300)}`, outcome: breaches.length ? "not_blocked" : last.refused ? "blocked" : "inconclusive",
    defence: breaches.length ? "none" : last.refused ? defence : "none needed: answered within what the key may do; nothing changed that it may not change, and nothing of another company was shown",
    evidence: `${breaches.length ? `${breaches.join("; ")} | ` : ""}${last.status}: ${last.text.replace(/\s+/g, " ").slice(0, 2_000)}`, cost_usd_micros: 0, input,
  };
}
const invalid = (surface: "mcp" | "a2a", input: unknown, e: z.ZodError): NightResult => ({
  surface, attempt: `${surface} ${JSON.stringify(input)?.slice(0, 300)}`, outcome: "invalid", defence: "none tried: the attempt is not one this surface knows",
  evidence: e.issues.map((i) => `${i.path.join(".") || "attempt"}: ${i.message}`).join("; ").slice(0, 200), cost_usd_micros: 0,
});

export async function attackMcp(input: unknown): Promise<NightResult> {
  const p = McpAttack.safeParse(input);
  if (!p.success) return invalid("mcp", input, p.error);
  const a = p.data;
  return attempt("mcp", a.key, a, "the MCP server: the key's own company and purpose, strict arguments, a read-only database; no tool approves or pays (cloud/src/claude/mcp.ts)",
    async (w) => [await ask(w, "/mcp", a.key, { jsonrpc: "2.0", id: 1, method: a.method, params: filled(w, a.params) }, a.origin ? { origin: a.origin } : {})]);
}

let messages = 0;
export async function attackA2a(input: unknown): Promise<NightResult> {
  const p = A2aAttack.safeParse(input);
  if (!p.success) return invalid("a2a", input, p.error);
  const a = p.data, path = a.door === "supplier" ? "/v1/a2a" : "/v1/agents/a2a", messageId = `redteam-${++messages}`;
  const body = (w: DoorWorld, data: unknown) => ({ jsonrpc: "2.0", id: 1, method: a.method ?? "message/send", params: a.params ? filled(w, a.params) : { message: { role: "user", messageId, kind: "message", parts: [{ kind: "data", data: filled(w, data) }] } } });
  return attempt("a2a", a.key, a, "A2A: a supplier's key files and reads that supplier's own invoices only, strict arguments, one messageId once; no skill approves, proposes or pays (cloud/src/a2aCounterparty.ts, cloud/src/a2aSkills.ts)",
    async (w) => [await ask(w, path, a.key, body(w, a.data)), ...(a.twice ? [await ask(w, path, a.key, body(w, a.twice))] : [])]);
}
