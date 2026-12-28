// What GET /v1/pq says is post-quantum for a company (cloud/src/pqStatus.ts), read from its records and its engine: that
// nothing is called hybrid unless both signatures or both secrets are in force. The approval leg switched on but not yet
// in force, some runner keys pinned and some not, a company's own KMS key, an export without a signature, a checkpoint
// that does not match, an engine that does not answer, and a record that does not read; never another company's rows.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import type { EngineApi, EngineStatus } from "../cloud/src/engine/api.js";
import { sqliteSql } from "../cloud/src/node.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { pqRoutes, pqStatus, type PqRow } from "../cloud/src/pqStatus.js";
import type { Sql } from "../cloud/src/store.js";
import { TenantDb } from "../cloud/src/tenant.js";

const NOW = new Date("2026-11-20T10:00:00Z"), ISO = NOW.toISOString();
const A = "t_pqbranches01", B = "t_pqbranches02", SECRET = Buffer.alloc(32, 24).toString("base64");
let sql: ReturnType<typeof sqliteSql>;

beforeEach(async () => {
  sql = sqliteSql(":memory:");
  await ensureSchema(sql);
  for (const id of [A, B]) await sql.run("INSERT INTO tenants (id, slug, name, created_at, language) VALUES (?, ?, 'X', ?, 'en')", [id, id.replace(/_/g, "-"), ISO]);
  useCloudPqSecret(null);
});
afterEach(() => { useCloudPqSecret(null); sql.close(); });

async function rows(o: { engine?: Partial<EngineApi> | null; tenant?: string; sql?: Sql } = {}): Promise<Record<PqRow["id"], PqRow>> {
  const t = o.tenant ?? A, s = o.sql ?? sql;
  const r = await pqStatus(s, new TenantDb(s, t), t, (o.engine ?? null) as EngineApi | null, NOW);
  expect(Object.values(r.counts).reduce((x, y) => x + y, 0)).toBe(r.rows.length);
  return Object.fromEntries(r.rows.map((x) => [x.id, x])) as Record<PqRow["id"], PqRow>;
}
const engine = (st: Record<string, unknown>, leg?: string): Partial<EngineApi> => ({
  status: async () => st as unknown as EngineStatus,
  securitySettings: async () => ({ groups: [{ settings: leg === undefined ? [] : [{ key: "approval.pq_required", value: leg }] }] }) as never,
});

describe("the approvals", () => {
  const key = { credential_id: "c1" };
  it("hybrid only when the leg is on and in force; on without a post-quantum key is still classical, and says so", async () => {
    const on = (await rows({ engine: engine({ passkeys: [key, key], require_hybrid: { enforced: true } }, "on") })).approvals;
    expect(on).toMatchObject({ state: "hybrid", count: 2 }); expect(on.now).toMatch(/2 approval keys/);
    for (const require_hybrid of [undefined, { enforced: false }]) {
      const wait = (await rows({ engine: engine({ passkeys: [key], require_hybrid }, "on") })).approvals;
      expect(wait).toMatchObject({ state: "classical", count: 1 }); expect(wait.now).toMatch(/ES256 alone for now.*none is bound yet\. 1 approval key\./);
    }
    // In force without the setting on is not claimed either; an older engine names one passkey.
    const off = (await rows({ engine: engine({ passkey: key, require_hybrid: { enforced: true } }, "off") })).approvals;
    expect(off).toMatchObject({ state: "classical", count: 1 }); expect(off.now).toMatch(/leg is off/);
  });
  it("no key enrolled is off, whatever the setting; an engine that does not answer is said, never guessed", async () => {
    expect((await rows({ engine: engine({}, "on") })).approvals).toMatchObject({ state: "off", count: 0, now: expect.stringMatching(/No approval passkey.*is required/) });
    expect((await rows({ engine: engine({ passkeys: [] }) })).approvals).toMatchObject({ state: "off", now: expect.stringMatching(/No approval passkey.*is off/) });
    const down = await rows({ engine: { status: async () => { throw new Error("secret detail of the failure"); } } });
    for (const id of ["approvals", "audit_checkpoints"] as const) { expect(down[id]).toMatchObject({ state: "off", now: expect.stringMatching(/^The engine did not answer/) }); expect(down[id].now).not.toContain("secret detail"); }
  });
});

describe("the runner's sync channel", () => {
  const syncKey = (id: string, o: { tenant?: string; scopes?: string; revoked?: string } = {}) => sql.run("INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_at, expires_at, revoked_at) VALUES (?, ?, 'k', ?, 'x', 'u', ?, '2027-01-01T00:00:00.000Z', ?)", [id, o.tenant ?? A, o.scopes ?? "read sync", ISO, o.revoked ?? null]);
  const pin = (id: string, tenant = A) => sql.run("INSERT INTO sync_channel_keys (tenant_id, key_id, pub_sha256, ed25519, ml_dsa_65, pinned_at, pinned_by) VALUES (?, ?, ?, 'e', 'm', ?, 'u')", [tenant, id, `p-${tenant}-${id}`, ISO]);
  it("counts the live sync keys that have a pinned runner key: none, some, all; required is hybrid", async () => {
    await syncKey("k_read", { scopes: "read" }); await syncKey("k_gone", { revoked: ISO }); await syncKey("k_b", { tenant: B });
    expect((await rows()).sync).toMatchObject({ state: "off", count: 0 });
    await syncKey("k_1");
    // The same key id pinned by another company does not count here.
    await pin("k_1", B);
    expect((await rows()).sync).toMatchObject({ state: "classical", count: 1, now: expect.stringMatching(/^0 of 1 sync key /) });
    await pin("k_1"); await syncKey("k_2");
    expect((await rows()).sync).toMatchObject({ state: "partial", count: 2, now: expect.stringMatching(/^1 of 2 sync keys .*the others send the bearer key alone/) });
    await pin("k_2");
    expect((await rows()).sync).toMatchObject({ state: "hybrid", count: 2 });
    await sql.run("DELETE FROM sync_channel_keys WHERE tenant_id = ? AND key_id = 'k_2'", [A]);
    await sql.run("INSERT INTO sync_channel_settings (tenant_id, id, required, updated_at, updated_by) VALUES (?, 'main', 1, ?, 'u')", [A, ISO]);
    expect((await rows()).sync).toMatchObject({ state: "hybrid", now: expect.stringMatching(/one without it is refused.*1 of 2 sync keys/) });
    expect((await rows({ tenant: B })).sync).toMatchObject({ state: "classical", count: 1 });
  });
});

describe("the data keys", () => {
  const dek = (id: string, version: number, wrapped: string) => sql.run("INSERT INTO tenant_deks (id, tenant_id, purpose, version, wrapped, kek_id, state, created_at) VALUES (?, ?, 'fields', ?, ?, 'kek', ?, ?)", [id, A, version, wrapped, version === 1 ? "retired" : "active", ISO]);
  it("some wrapped hybrid and some not is partial; none hybrid is classical, and says this cloud has no post-quantum key", async () => {
    await dek("d1", 1, "w1.x.y.z");
    expect((await rows()).data_keys).toMatchObject({ state: "classical", count: 1, now: expect.stringMatching(/^0 of 1 .*no post-quantum key/) });
    await dek("d2", 2, "w2.x.y.z");
    expect((await rows()).data_keys).toMatchObject({ state: "partial", count: 2, now: expect.stringMatching(/^1 of 2 .* 1 under AES-256-GCM alone/) });
    await sql.run("DELETE FROM tenant_deks WHERE id = 'd1'", []);
    expect((await rows()).data_keys).toMatchObject({ state: "hybrid", count: 1, now: expect.stringMatching(/^All 1 data key is wrapped hybrid/) });
  });
  it("a company's own KMS key is classical; a database without that table falls back, any other failure is not swallowed", async () => {
    const failing = (message: string): Sql => new Proxy(sql as Sql, { get: (t, k) => (k === "all" ? (q: string, p?: never) => (/FROM tenant_keys/.test(q) ? Promise.reject(new Error(message)) : t.all(q, p)) : Reflect.get(t, k) as unknown) });
    expect((await rows({ sql: failing("no such table: tenant_keys") })).data_keys).toMatchObject({ state: "off", count: 0 });
    await expect(rows({ sql: failing("the database is away") })).rejects.toThrow("the database is away");
    const cols = await sql.all<{ name: string; notnull: number; type: string }>("SELECT name, \"notnull\", type FROM pragma_table_info('tenant_keys')", []);
    for (const [provider, says] of [["aws-kms", /AWS KMS/], ["gcp-kms", /Google Cloud KMS/]] as const) {
      const set: Record<string, string> = { tenant_id: A, id: "main", mode: "byok", provider, kref: "kr_1" };
      const need = cols.filter((c) => c.name in set || c.notnull);
      await sql.run(`INSERT OR REPLACE INTO tenant_keys (${need.map((c) => c.name).join(", ")}) VALUES (${need.map(() => "?").join(", ")})`, need.map((c) => set[c.name] ?? (c.type === "INTEGER" ? 1 : c.name === "state" ? "active" : "x")));
      expect((await rows()).data_keys).toMatchObject({ state: "classical", key_id: "kr_1", now: expect.stringMatching(says) });
    }
  });
});

describe("exports and webhooks", () => {
  const staged = (id: string, at: string, detail: string) => sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'export.staged', 'u', ?)", [A, id, at, detail]);
  it("the newest export decides; a record that does not read, or a made-up scheme, is never called hybrid", async () => {
    expect((await rows()).exports).toMatchObject({ state: "off", count: 0, now: expect.stringMatching(/^No export yet/) });
    await staged("e1", "2026-11-01T00:00:00.000Z", JSON.stringify({ sig_scheme: "ed25519+ml-dsa-65", key_id: "0123456789abcdef" }));
    expect((await rows()).exports).toMatchObject({ state: "hybrid", key_id: "0123456789abcdef" });
    await staged("e2", "2026-11-02T00:00:00.000Z", "{not json");
    expect((await rows()).exports).toMatchObject({ state: "classical", key_id: null, now: expect.stringMatching(/carries no signature.*secret\)\.$/) });
    useCloudPqSecret(SECRET);
    await staged("e3", "2026-11-03T00:00:00.000Z", JSON.stringify({ sig_scheme: 5, key_id: "<b>" }));
    expect((await rows()).exports).toMatchObject({ state: "classical", key_id: null, now: expect.stringMatching(/the next one is signed/) });
    expect((await rows({ tenant: B })).exports).toMatchObject({ count: 0 });
  });
  it("a webhook is hybrid only where this cloud can sign the second header", async () => {
    const cols = await sql.all<{ name: string; notnull: number; type: string }>("SELECT name, \"notnull\", type FROM pragma_table_info('webhooks')", []);
    const set: Record<string, string> = { tenant_id: A, id: "main", url: "https://hook.example/x" };
    const need = cols.filter((c) => c.name in set || c.notnull);
    await sql.run(`INSERT INTO webhooks (${need.map((c) => c.name).join(", ")}) VALUES (${need.map(() => "?").join(", ")})`, need.map((c) => set[c.name] ?? (c.type === "INTEGER" ? 1 : "x")));
    expect((await rows()).webhooks).toMatchObject({ state: "classical", key_id: null });
    useCloudPqSecret(SECRET);
    const w = (await rows()).webhooks;
    expect(w).toMatchObject({ state: "hybrid", key_id: expect.any(String) }); expect(w.now).not.toContain("hook.example");
    expect((await rows({ tenant: B })).webhooks.state).toBe("off");
  });
});

describe("the engine's audit checkpoints", () => {
  const cp = (o: Record<string, unknown> | undefined) => engine({ audit_checkpoints: o });
  it("a mismatch or a break is broken, also when both signatures are there; one signature is classical; none is off", async () => {
    const at = async (o: Record<string, unknown> | undefined) => (await rows({ engine: cp(o) })).audit_checkpoints;
    expect(await at(undefined)).toMatchObject({ state: "off", now: "The audit log has no signed checkpoints here yet." });
    expect(await at({ state: "off", words: "Not on." })).toMatchObject({ state: "off", now: "The audit log has no signed checkpoints here yet." });
    expect(await at({ state: "broken", words: "Row 4 changed." })).toMatchObject({ state: "broken", now: "Row 4 changed." });
    expect(await at({ state: "mismatch", words: "W.", sig_scheme: "ed25519+ml-dsa-87", latest: { ts: ISO, n: 3 } })).toMatchObject({ state: "broken", count: 3, since: ISO });
    expect(await at({ state: "ok", words: "W.", sig_scheme: "ed25519+ml-dsa-87" })).toMatchObject({ state: "hybrid", count: 0, since: null, now: expect.stringMatching(/ML-DSA-87, both must verify\. W\./) });
    expect(await at({ state: "ok", words: "W.", sig_scheme: "ed25519+ml-dsa-65" })).toMatchObject({ state: "hybrid", now: expect.stringMatching(/ML-DSA-65, both/) });
    expect(await at({ state: "ok", words: "W.", sig_scheme: "ed25519" })).toMatchObject({ state: "classical", now: expect.stringMatching(/Ed25519 alone/) });
  });
  it("the cloud's own anchor is named only when its row has both signatures; a failing read is not taken for a missing table", async () => {
    const ok = cp({ state: "ok", words: "W.", sig_scheme: "ed25519" });
    const anchor = (answer: unknown): Sql => new Proxy(sql as Sql, { get: (t, k) => (k === "first" ? (q: string, p?: unknown[]) => { if (!/engine_checkpoint_anchor_sigs/.test(q)) return t.first(q, p as never); expect(p).toEqual([A]); return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); } : Reflect.get(t, k) as unknown) });
    expect((await rows({ engine: ok, sql: anchor({ sig: "s", pq_sig: "p", signer: "x" }) })).audit_checkpoints.now).toMatch(/the anchor in Purser Cloud's database is signed/);
    expect((await rows({ engine: ok, sql: anchor({ sig: "s", pq_sig: "", signer: "x" }) })).audit_checkpoints.now).not.toMatch(/the anchor/);
    expect((await rows({ engine: ok, sql: anchor(new Error("no such table: engine_checkpoint_anchor_sigs")) })).audit_checkpoints.now).not.toMatch(/the anchor/);
    await expect(rows({ engine: ok, sql: anchor(new Error("the database is away")) })).rejects.toThrow("the database is away");
  });
});

describe("the security-event checkpoints, and the route", () => {
  it("without the secret off; with it, events not covered yet are counted", async () => {
    expect((await rows()).security_checkpoints).toMatchObject({ state: "off", now: expect.stringMatching(/no signing secret/) });
    useCloudPqSecret(SECRET);
    expect((await rows()).security_checkpoints).toMatchObject({ state: "off", now: expect.stringMatching(/No security event yet/) });
    const event = (id: string) => sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'x', 'u', '{}')", [A, id, ISO]);
    await event("e1");
    expect((await rows()).security_checkpoints.now).toMatch(/your 1 security event is not signed/);
    await event("e2");
    expect((await rows()).security_checkpoints.now).toMatch(/your 2 security events are not signed/);
  });
  it("asks the engine of the caller's own company, and none when this cloud runs none", async () => {
    const route = pqRoutes({ json: (status, body) => new Response(JSON.stringify(body), { status }) }).find((r) => r.path === "/v1/pq")!;
    const asked: string[] = [], base = { now: NOW, db: new TenantDb(sql, A), caller: { tenantId: A } };
    const with_ = await route.run({ ...base, env: { sql, engine: (id) => { asked.push(id); return engine({ passkeys: [] }) as EngineApi; } } });
    expect(with_.status).toBe(200); expect(asked).toEqual([A]);
    const none = await (await route.run({ ...base, env: { sql } })).json() as { rows: PqRow[] };
    expect(none.rows.find((r) => r.id === "approvals")!.now).toMatch(/runs no engine/);
  });
});
