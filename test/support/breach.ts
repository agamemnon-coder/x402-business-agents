// The breach desk in a test and in the drill (scripts/breach-drill.ts): a named platform admin with a passkey, and calls
// that carry its fresh step-up, as the desk's page makes them.
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../../cloud/src/adminPasskeys.js";
import { softPasskey } from "../../src/metal/softPasskey.js";
import { signInAssertion, type TestCloud } from "./cloud.js";

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export type Answer = { status: number; json: any; res: Response }; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function breachAdmin(c: TestCloud, id = "desk-2026q4") {
  const k = await newAdminKey({ id, scopes: ["tenants", "recovery", "read", "try"], days: 60, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const p = { pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) };
  const xy = { x: Buffer.from(p.pk.key.qx.slice(2), "hex").toString("base64url"), y: Buffer.from(p.pk.key.qy.slice(2), "hex").toString("base64url") };
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  const reg = await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, ...xy, assertion: signInAssertion(p, ch.json.challenge as string) } });
  if (reg.status !== 201) throw new Error(JSON.stringify(reg.json));
  const stepUp = async (): Promise<string> => {
    const s = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
    const r = await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: s.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, s.json.challenge as string) } });
    if (r.status !== 200) throw new Error(JSON.stringify(r.json));
    return r.json.step_up as string;
  };
  return { key: k.key, passkey: p, stepUp, call: async (method: "GET" | "POST", path: string, body?: unknown): Promise<Answer> => c.req(method, path, { key: k.key, headers: { [ADMIN_STEP_UP_HEADER]: await stepUp() }, ...(body === undefined ? {} : { body }) }) };
}

/** Made-up books for a company: suppliers, invoices with their files, people; the numbers a count must find. */
export async function madeUpBooks(c: TestCloud, tenant: string, o: { suppliers: number; invoices: number; people: number; from?: string }) {
  const sha = "a".repeat(64), day = (i: number) => new Date(Date.parse(o.from ?? "2026-03-01T09:00:00Z") + i * 86_400_000).toISOString();
  for (let i = 0; i < o.suppliers; i++) await c.env.sql.run("INSERT INTO vendors (tenant_id, id, name, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, 'active', ?, 1, ?, ?)", [tenant, `V-${i}`, `Made-up supplier ${i}`, day(0), JSON.stringify({ name: `Made-up supplier ${i}`, ...(i % 2 ? {} : { iban_last4: "0000" }) }), sha]);
  for (let i = 0; i < o.invoices; i++) {
    const doc = i.toString(16).padStart(64, "0");
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 'EUR', '10.00', 'open', ?, ?, ?, 1, '{}', ?)", [tenant, `AP-${i}`, `Made-up supplier ${i % o.suppliers}`, `F-${i}`, day(i).slice(0, 10), doc, day(i), day(i), sha]);
    await c.env.blobs.put(`t/${tenant}/docs/${doc}`, new TextEncoder().encode(`made-up invoice ${i}`));
  }
  for (let i = 0; i < o.people; i++) await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, email, role, created_at) VALUES (?, ?, ?, NULL, 'viewer', ?)", [tenant, `u-made-${i}`, `Made-up person ${i}`, day(0)]);
}

/** The pilot records' table of whom to call when data may have leaked, as migration 0085 makes it. */
export const LEAK_CONTACTS = "CREATE TABLE IF NOT EXISTS pilot_leak_contacts (tenant_id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL)";
