// Post-quantum in Purser Cloud (12 Dec 2026; docs/security/post-quantum.md, "Purser Cloud's own records"):
//   - each company's data keys wrapped hybrid (X-Wing inside the KEK's wrap; cloud/src/tenantDek.ts): new ones at
//     once, old ones on read and by the sweep; once a company is hybrid, a classical-only wrapping is refused (no
//     downgrade) and no new one is made without the post-quantum key;
//   - the staged export's manifest signed Ed25519 + ML-DSA-65 by the company's key, verifiable with GET /v1/pq/keys;
//   - each webhook signed ML-DSA-65 beside its HMAC (x-purser-signature-pq), with the published key;
//   - signed, chained checkpoints over the company's security events (cloud/src/securityCheckpoints.ts): a changed
//     event, a stripped signature, a removed or foreign checkpoint is refused;
//   - GET /v1/pq: what is post-quantum for the company, from its records; the console's Post-quantum page.
// Made-up secrets only (fixed bytes, base64): never a real key. Every statement on the new tables names the company.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verifyManifest } from "../src/crypto/cloudExportManifest.js";
import { verifyWebhookPq } from "../src/crypto/compositeSig.js";
import { notify } from "../cloud/src/monitor.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { sealKeyring } from "../cloud/src/sealed.js";
import { openField, sealField, useFieldKey } from "../cloud/src/sealedFields.js";
import { makeSecurityCheckpoint, runSecurityCheckpoints, verifySecurityCheckpoints } from "../cloud/src/securityCheckpoints.js";
import type { Sql } from "../cloud/src/store.js";
import { dekHybridSince, DekUnavailable, hybridWrapDeks, pqKidOf, rotateTenantDek, useDekClassicalRefused, useDekPqKey } from "../cloud/src/tenantDek.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const KEK = Buffer.alloc(32, 21).toString("base64");
const PQ_A = Buffer.alloc(32, 22).toString("base64");
const PQ_B = Buffer.alloc(32, 23).toString("base64");
const SIGNING = Buffer.alloc(32, 24).toString("base64");
const EMAIL = "cfo@example.com";

let c: TestCloud, a: TestTenant, b: TestTenant;
beforeEach(async () => {
  useFieldKey(KEK);
  useDekPqKey(null);
  useCloudPqSecret(null);
  c = testCloud();
  a = await c.tenant("northwind");
  b = await c.tenant("southwind");
}, 30_000);
afterEach(() => { useFieldKey(undefined); useDekPqKey(null); useCloudPqSecret(null); c.close(); });

const iso = () => c.clock.now.toISOString();
const wraps = async (t: TestTenant) => (await c.env.sql.all<{ id: string; wrapped: string }>("SELECT id, wrapped FROM tenant_deks WHERE tenant_id = ? ORDER BY version", [t.id]));
async function target(t: TestTenant, id: string, plain = EMAIL): Promise<string> {
  const v = await sealField("alert_targets", t.id, id, plain);
  await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, ?, 'email', ?, ?, 'u')", [t.id, id, v, iso()]);
  return v;
}

describe("each company's data keys, wrapped hybrid (X25519 + ML-KEM-768 inside AES-256-GCM)", { timeout: 30_000 }, () => {
  const ring = () => sealKeyring(KEK);
  const sweep = async () => hybridWrapDeks(c.env.sql, await ring(), c.clock.now);
  afterEach(() => { useDekClassicalRefused(false); });

  it("wraps a new data key hybrid once the post-quantum key is set; only the daily job marks the company", async () => {
    useDekPqKey(PQ_A);
    const v = await target(a, "at_1");
    const [w] = await wraps(a);
    expect(w!.wrapped).toMatch(/^w2\.[0-9a-f]{8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(JSON.stringify(await wraps(a))).not.toContain(PQ_A);
    expect(await openField("alert_targets", a.id, "at_1", v)).toBe(EMAIL);
    // Not marked by a request (a deploy's old isolates may still wrap w1 for a while): by the daily job.
    expect(await dekHybridSince(c.env.sql, a.id)).toBeNull();
    expect(await sweep()).toMatchObject({ marked: 1, classical_left: 0 });
    expect(await dekHybridSince(c.env.sql, a.id)).not.toBeNull();
    expect(await dekHybridSince(c.env.sql, b.id)).toBeNull();
  });

  it("wraps an old classical-only key again on read; once marked, the old wrapping written back is refused (no downgrade)", async () => {
    const v = await target(a, "at_1");
    const [old] = await wraps(a);
    expect(old!.wrapped).toMatch(/^w1\./);
    useDekPqKey(PQ_A);
    expect(await openField("alert_targets", a.id, "at_1", v)).toBe(EMAIL);
    const [now] = await wraps(a);
    expect(now!.wrapped).toMatch(/^w2\./);
    expect(now!.id).toBe(old!.id);
    await sweep();
    expect(await dekHybridSince(c.env.sql, a.id)).not.toBeNull();
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [old!.wrapped, a.id, old!.id]);
    await expect(openField("alert_targets", a.id, "at_1", v)).rejects.toThrow(/classically only.*no downgrade/);
    useDekPqKey(null);
    await expect(openField("alert_targets", a.id, "at_1", v)).rejects.toBeInstanceOf(DekUnavailable);
  });

  it("with PURSER_DEK_CLASSICAL_REFUSED, the mark deleted and a w1 key written back are still refused, and never re-wrapped", async () => {
    const v = await target(a, "at_1");
    const [old] = await wraps(a);
    useDekPqKey(PQ_A);
    await sweep();
    // The owner sets the cloud-wide refusal once the job reports no w1 left.
    useDekClassicalRefused(true);
    // A writer of the database (with OAUTH_TOKEN_KEY) deletes the mark and plants the w1 wrapping again.
    await c.env.sql.run("DELETE FROM tenant_pq_policy WHERE tenant_id = ?", [a.id]);
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [old!.wrapped, a.id, old!.id]);
    await expect(openField("alert_targets", a.id, "at_1", v)).rejects.toThrow(/PURSER_DEK_CLASSICAL_REFUSED/);
    // Not re-wrapped on read or by the sweep: it stays w1, refused, and the mark does not come back by itself.
    const stored = async () => (await c.env.sql.first<{ wrapped: string }>("SELECT wrapped FROM tenant_deks WHERE tenant_id = ? AND id = ?", [a.id, old!.id]))!.wrapped;
    expect(await stored()).toBe(old!.wrapped);
    expect(await sweep()).toMatchObject({ unopenable: 1, classical_left: 1, marked: 0 });
    expect(await stored()).toBe(old!.wrapped);
    expect(await dekHybridSince(c.env.sql, a.id)).toBeNull();
    // Nor is a new classical-only key made for anyone without the post-quantum key.
    useDekPqKey(null);
    await expect(target(b, "at_1")).rejects.toThrow(/PURSER_DEK_CLASSICAL_REFUSED/);
    // Without the setting the mark alone was the guard: deleted, the planted w1 would open (defence in depth only).
    useDekClassicalRefused(false);
    useDekPqKey(PQ_A);
    expect(await openField("alert_targets", a.id, "at_1", v)).toBe(EMAIL);
  });

  it("refuses a new data key for a marked company while this cloud has no post-quantum key, rather than one wrapped classically only", async () => {
    useDekPqKey(PQ_A);
    await target(a, "at_1");
    await sweep();
    useDekPqKey(null);
    await expect(rotateTenantDek(c.env.sql, await ring(), a.id, "fields", c.clock.now)).rejects.toThrow(/no data key is wrapped classically only/);
    await target(b, "at_1");
    expect((await wraps(b))[0]!.wrapped).toMatch(/^w1\./);
  });

  it("a malformed post-quantum key fails only what needs it: classical keys still open, no new key is made", async () => {
    const v = await target(a, "at_1");
    expect(() => useDekPqKey("bm90LTMyLWJ5dGVz")).not.toThrow();
    expect(await openField("alert_targets", a.id, "at_1", v)).toBe(EMAIL);
    await expect(target(b, "at_1")).rejects.toThrow(/PURSER_DEK_PQ_KEY must be 32 random bytes/);
  });

  it("refuses a hybrid wrapping that was changed, or one under a post-quantum key this cloud does not have", async () => {
    useDekPqKey(PQ_A);
    const v = await target(a, "at_1");
    const [w] = await wraps(a);
    const parts = w!.wrapped.split(".");
    parts[2] = parts[2]!.slice(0, 10) + (parts[2]![10] === "A" ? "B" : "A") + parts[2]!.slice(11);
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [parts.join("."), a.id, w!.id]);
    await expect(openField("alert_targets", a.id, "at_1", v)).rejects.toThrow(/does not unwrap/);
    await c.env.sql.run("UPDATE tenant_deks SET wrapped = ? WHERE tenant_id = ? AND id = ?", [w!.wrapped, a.id, w!.id]);
    expect(await openField("alert_targets", a.id, "at_1", v)).toBe(EMAIL);
    useDekPqKey(PQ_B);
    await expect(openField("alert_targets", a.id, "at_1", v)).rejects.toThrow(/post-quantum key [0-9a-f]{8}, which this cloud does not have/);
  });

  it("the sweep wraps every company's classical keys hybrid, marks them, rotates their keys, and moves keys off a previous post-quantum key", async () => {
    const va = await target(a, "at_1"), vb = await target(b, "at_1");
    const before = (await wraps(a))[0]!.id;
    useDekPqKey(PQ_A);
    expect(await sweep()).toEqual({ wrapped: 2, left: 0, unopenable: 0, marked: 2, rotated: 2, classical_left: 0 });
    // Rotated once marked: the active key is new (it never had a classical wrapping); the retired one still opens.
    const now = await c.env.sql.all<{ id: string; state: string }>("SELECT id, state FROM tenant_deks WHERE tenant_id = ? ORDER BY version", [a.id]);
    expect(now).toEqual([{ id: before, state: "retired" }, { id: expect.not.stringMatching(before) as unknown as string, state: "active" }]);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
    expect(await sweep()).toEqual({ wrapped: 0, left: 0, unopenable: 0, marked: 0, rotated: 0, classical_left: 0 });
    const kidA = pqKidOf((await wraps(a))[0]!.wrapped);
    useDekPqKey(PQ_B, PQ_A);
    expect(await openField("alert_targets", a.id, "at_1", va)).toBe(EMAIL);
    await sweep();
    const kidB = pqKidOf((await wraps(b))[0]!.wrapped);
    expect(kidB).not.toBe(kidA);
    expect(new Set((await wraps(a)).map((w) => pqKidOf(w.wrapped)))).toEqual(new Set([kidB]));
    useDekPqKey(PQ_B);
    expect(await openField("alert_targets", b.id, "at_1", vb)).toBe(EMAIL);
  });

  it("every statement on tenant_deks and tenant_pq_policy names the company, but the sweep's lists of every company's keys", async () => {
    const seen: string[] = [];
    const watch = /tenant_deks|tenant_pq_policy/;
    const spy = (s: Sql): Sql => ({
      all: (q, p) => { if (watch.test(q)) seen.push(q); return s.all(q, p); },
      first: (q, p) => { if (watch.test(q)) seen.push(q); return s.first(q, p); },
      run: (q, p) => { if (watch.test(q)) seen.push(q); return s.run(q, p); },
      batch: (st) => { for (const x of st) if (watch.test(x.sql)) seen.push(x.sql); return s.batch(st); },
      exec: (q) => s.exec(q),
    });
    const { useTenantKeys } = await import("../cloud/src/tenantKeys.js");
    const sql = spy(c.env.sql);
    useTenantKeys(sql);
    const v = await target(a, "at_1");
    useDekPqKey(PQ_A);
    await openField("alert_targets", a.id, "at_1", v);
    await target(b, "at_1");
    await hybridWrapDeks(sql, await sealKeyring(KEK), c.clock.now);
    expect(seen.length).toBeGreaterThan(5);
    const platform = [/^SELECT tenant_id, id, purpose/, /^SELECT DISTINCT kek_id, CASE WHEN wrapped LIKE 'w2\.%' THEN substr\(wrapped, 4, 8\) END AS pq_kid FROM tenant_deks$/, /^SELECT DISTINCT tenant_id FROM tenant_deks WHERE wrapped LIKE \?$/, /^SELECT COUNT\(\*\) AS n FROM tenant_deks WHERE wrapped LIKE \?$/, /^CREATE TABLE IF NOT EXISTS tenant_pq_policy/, /^INSERT INTO (tenant_deks|tenant_pq_policy) \(tenant_id,/];
    expect(seen.filter((q) => !/tenant_id = \?/.test(q) && !platform.some((r) => r.test(q.trim())))).toEqual([]);
  });
});

describe("the staged export's manifest, signed Ed25519 + ML-DSA-65", { timeout: 30_000 }, () => {
  it("is signed by the company's key, and verifies as downloaded against GET /v1/pq/keys", async () => {
    useCloudPqSecret(SIGNING);
    const s = await c.req("POST", "/v1/export/staged", { key: t2(a) });
    expect(s.status).toBe(201);
    expect(s.json.sig_scheme).toBe("ed25519+ml-dsa-65");
    const link = s.json.manifest_link as { url: string; header: string; value: string };
    const m = await c.req("GET", link.url.replace("https://cloud.test", ""), { headers: { [link.header]: link.value } });
    expect(m.status).toBe(200);
    const keys = (await c.req("GET", "/v1/pq/keys", { key: a.key })).json as { export_manifest: { ed25519: string; ml_dsa_65: string; key_id: string } };
    expect(verifyManifest(m.json, { pinned: keys.export_manifest })).toMatchObject({ ok: true, key_id: keys.export_manifest.key_id });
    // The other company's key does not vouch for it.
    const other = (await c.req("GET", "/v1/pq/keys", { key: b.key })).json as { export_manifest: { ed25519: string; ml_dsa_65: string } };
    expect(verifyManifest(m.json, { pinned: other.export_manifest })).toMatchObject({ ok: false, code: "not_pinned" });
    // With its ML-DSA-65 signature stripped: refused.
    const stripped = { ...m.json, signatures: { ed25519: (m.json.signatures as { ed25519: string }).ed25519 } };
    expect(verifyManifest(stripped, { pinned: keys.export_manifest })).toMatchObject({ ok: false, code: "missing_ml_dsa_65" });
  });

  it("without the signing secret: still made, labelled unsigned, never valid", async () => {
    const s = await c.req("POST", "/v1/export/staged", { key: t2(a) });
    expect(s.status).toBe(201);
    expect(s.json.sig_scheme).toBe("none");
    const link = s.json.manifest_link as { url: string; header: string; value: string };
    const m = await c.req("GET", link.url.replace("https://cloud.test", ""), { headers: { [link.header]: link.value } });
    expect(verifyManifest(m.json)).toMatchObject({ ok: false, code: "unsigned" });
    expect((await c.req("GET", "/v1/pq/keys", { key: a.key })).json).toMatchObject({ export_manifest: null, security_checkpoint: null, webhook: null });
  });
});

const t2 = (t: TestTenant) => t.session;
interface CpRow { tenant_id: string; n: number; id: string; at: string; events: number; head: string; statement: string; sig_ed25519: string; sig_ml_dsa_65: string; key_id: string }

describe("the webhook's ML-DSA-65 signature beside its HMAC", { timeout: 30_000 }, () => {
  async function hook(): Promise<{ url: string; headers: Record<string, string>; body: string }[]> {
    expect((await c.req("POST", "/v1/webhook", { key: a.key, body: { url: "https://hooks.example/purser" } })).status).toBe(200);
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    c.env.outbound = async (url, init) => { calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) }); return new Response("", { status: 200 }); };
    c.env.retryDelayMs = 0;
    return calls;
  }

  it("carries x-purser-signature-pq, which verifies with the company's published key", async () => {
    useCloudPqSecret(SIGNING);
    const calls = await hook();
    const later = new Date(c.clock.now.getTime() + 2 * 86_400_000);
    expect(await notify(c.env.sql, a.id, "export.staged", { export_id: "x_1" }, later, c.env.outbound, 0)).toBe(true);
    const call = calls.at(-1)!;
    expect(call.headers["x-purser-signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    const keys = (await c.req("GET", "/v1/pq/keys", { key: a.key })).json as { webhook: { kid: string; public_key: string } };
    expect(call.headers["x-purser-signature-pq"]).toContain(`kid=${keys.webhook.kid}`);
    expect(verifyWebhookPq({ header: call.headers["x-purser-signature-pq"], body: call.body, publicKey: keys.webhook.public_key, now: later })).toMatchObject({ ok: true });
    expect(verifyWebhookPq({ header: call.headers["x-purser-signature-pq"], body: call.body.replace("x_1", "x_2"), publicKey: keys.webhook.public_key, now: later })).toMatchObject({ ok: false, code: "bad_signature" });
    // Another company's key does not verify it.
    const other = (await c.req("GET", "/v1/pq/keys", { key: b.key })).json as { webhook: { public_key: string } };
    expect(verifyWebhookPq({ header: call.headers["x-purser-signature-pq"], body: call.body, publicKey: other.webhook.public_key, now: later })).toMatchObject({ ok: false, code: "unknown_key" });
  });

  it("without the signing secret: the HMAC alone, no header filled with anything weaker", async () => {
    const calls = await hook();
    await notify(c.env.sql, a.id, "export.staged", { export_id: "x_1" }, new Date(c.clock.now.getTime() + 2 * 86_400_000), c.env.outbound, 0);
    expect(calls.at(-1)!.headers["x-purser-signature"]).toBeDefined();
    expect(calls.at(-1)!.headers["x-purser-signature-pq"]).toBeUndefined();
  });
});

describe("signed checkpoints over a company's security events", { timeout: 30_000 }, () => {
  const event = (t: TestTenant, id: string, kind = "key.created") => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, 'u_1', ?)", [t.id, id, iso(), kind, JSON.stringify({ n: id })]);
  const later = (h: number) => { c.clock.now = new Date(c.clock.now.getTime() + h * 3_600_000); return c.clock.now; };
  const refusedEvents = async (t: TestTenant) => (await c.env.sql.all("SELECT id FROM security_events WHERE tenant_id = ? AND kind = 'security.checkpoint_refused'", [t.id])).length;
  const setRow = (t: TestTenant, col: string, v: string, n: number) => c.env.sql.run(`UPDATE security_checkpoints SET ${col} = ? WHERE tenant_id = ? AND n = ?`, [v, t.id, n]);

  beforeEach(() => { useCloudPqSecret(SIGNING); });

  it("chains each checkpoint to the one before, signs it hybrid, records it outside, and verifies the events it covers", async () => {
    await event(a, "se_t1");
    // Events but no checkpoint yet: not ok (not protected), and not "refused" either.
    const none = await verifySecurityCheckpoints(c.env.sql, a.id);
    expect(none).toMatchObject({ ok: false, state: "none", checkpoints: 0 });
    expect(none.uncovered).toBeGreaterThan(0);
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now)).toMatchObject({ made: true, n: 1 });
    // Its record is a security event (forwarded to the evidence sink and webhook), covered by the next checkpoint.
    expect(await c.env.sql.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'security.checkpoint_signed'", [a.id])).toHaveLength(1);
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, later(1))).toEqual({ made: false, reason: "not_due" });
    await event(a, "se_t2");
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, later(1))).toMatchObject({ made: true, n: 2 });
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: true, state: "ok", checkpoints: 2, latest: { n: 2, sig_scheme: "ed25519+ml-dsa-65" } });
    await event(a, "se_t3");
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: true, uncovered: 2 });
    expect(await runSecurityCheckpoints(c.env.sql, c.clock.now)).toMatchObject({ made: 2, failed: 0 });
    expect(await runSecurityCheckpoints(c.env.sql, later(1))).toMatchObject({ made: 0 });
    expect(await runSecurityCheckpoints(c.env.sql, later(25))).toMatchObject({ made: 2 });
    expect(await verifySecurityCheckpoints(c.env.sql, b.id)).toMatchObject({ ok: true });
  });

  it("refuses a changed or removed event, and the daily run signs nothing over it (no laundering)", async () => {
    await event(a, "se_t1"); await event(a, "se_t2");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    await c.env.sql.run("UPDATE security_events SET detail_json = ? WHERE tenant_id = ? AND id = 'se_t1'", ['{"n":"changed"}', a.id]);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, state: "refused", problem: { n: 1, code: "events_changed" } });
    await event(a, "se_t3");
    await runSecurityCheckpoints(c.env.sql, later(25));
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now)).toMatchObject({ made: false, reason: "refused", problem: { code: "events_changed" } });
    expect(await c.env.sql.all("SELECT n FROM security_checkpoints WHERE tenant_id = ?", [a.id])).toHaveLength(1);
    // Recorded once a day, however often it is refused.
    expect(await refusedEvents(a)).toBe(1);
    await c.env.sql.run("DELETE FROM security_events WHERE tenant_id = ? AND id = 'se_t1'", [a.id]);
    // Removed: the events after it slide into its place, so the head no longer matches (or too few are left).
    expect((await verifySecurityCheckpoints(c.env.sql, a.id)).problem?.code).toMatch(/^events_(changed|missing)$/);
  });

  it("never signs over a row written between the check and the extension (a forged n+1 in the gap): raced, nothing signed", async () => {
    await event(a, "se_t1");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    await event(a, "se_t2");
    const row1 = (await c.env.sql.first<CpRow>("SELECT * FROM security_checkpoints WHERE tenant_id = ? AND n = 1", [a.id]))!;
    let reads = 0;
    // A database writer slips a row n = 2 in right after the chain was verified, before the maker reads the latest.
    const sql = new Proxy(c.env.sql, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv) as unknown;
        if (prop !== "first" || typeof v !== "function") return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(target) : v;
        return async (q: string, params: unknown[]) => {
          if (/FROM security_checkpoints WHERE tenant_id = \? ORDER BY n DESC LIMIT 1/.test(q) && reads++ === 0) {
            await target.run("INSERT INTO security_checkpoints (tenant_id, n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id) VALUES (?, 2, ?, ?, ?, ?, ?, ?, ?, ?)",
              [a.id, "f".repeat(64), later(1).toISOString(), row1.events, row1.head, row1.statement, row1.sig_ed25519, row1.sig_ml_dsa_65, row1.key_id]);
          }
          return (target.first as (q: string, p: unknown[]) => Promise<unknown>).call(target, q, params);
        };
      },
    }) as Sql;
    const out = await makeSecurityCheckpoint(sql, a.id, later(1));
    expect(out).toEqual({ made: false, reason: "raced" });
    // Nothing of this cloud's is signed on top of the forged row.
    expect(await c.env.sql.all("SELECT n FROM security_checkpoints WHERE tenant_id = ? AND n > 2", [a.id])).toHaveLength(0);
    // And the next run, which verifies again, refuses the forged chain.
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, later(2))).toMatchObject({ made: false, reason: "refused" });
  });

  it("never signs over the newest row swapped in the gap (same n, at and events, another statement): raced, nothing signed", async () => {
    await event(a, "se_t1");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    await event(a, "se_t2");
    let reads = 0;
    const sql = new Proxy(c.env.sql, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv) as unknown;
        if (prop !== "first" || typeof v !== "function") return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(target) : v;
        return async (q: string, params: unknown[]) => {
          if (/FROM security_checkpoints WHERE tenant_id = \? ORDER BY n DESC LIMIT 1/.test(q) && reads++ === 0) {
            // A forged statement under row 1: n, at and events kept, its id and head another's.
            await target.run("UPDATE security_checkpoints SET id = ?, head = ? WHERE tenant_id = ? AND n = 1", ["e".repeat(64), "d".repeat(64), a.id]);
          }
          return (target.first as (q: string, p: unknown[]) => Promise<unknown>).call(target, q, params);
        };
      },
    }) as Sql;
    expect(await makeSecurityCheckpoint(sql, a.id, later(1))).toEqual({ made: false, reason: "raced" });
    expect(await c.env.sql.all("SELECT n FROM security_checkpoints WHERE tenant_id = ? AND n > 1", [a.id])).toHaveLength(0);
  });

  it("refuses a checkpoint with a signature stripped, its scheme downgraded, cut out of the chain, or another company's", async () => {
    await event(a, "se_t1");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    await event(a, "se_t2");
    await makeSecurityCheckpoint(c.env.sql, a.id, later(1));
    const row = (await c.env.sql.first<CpRow>("SELECT * FROM security_checkpoints WHERE tenant_id = ? AND n = 2", [a.id]))!;
    await setRow(a, "sig_ml_dsa_65", "", 2);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, problem: { n: 2, code: "missing_ml_dsa_65" } });
    await setRow(a, "sig_ml_dsa_65", row.sig_ml_dsa_65, 2);
    await setRow(a, "sig_ed25519", "", 2);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, problem: { n: 2, code: "missing_ed25519" } });
    await setRow(a, "sig_ed25519", row.sig_ed25519, 2);
    await setRow(a, "statement", row.statement.replace('"sig_scheme":"ed25519+ml-dsa-65"', '"sig_scheme":"ed25519"'), 2);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, problem: { n: 2, code: "scheme" } });
    await setRow(a, "statement", row.statement, 2);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: true });
    const one = (await c.env.sql.first<CpRow>("SELECT * FROM security_checkpoints WHERE tenant_id = ? AND n = 1", [a.id]))!;
    await c.env.sql.run("DELETE FROM security_checkpoints WHERE tenant_id = ? AND n = 1", [a.id]);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, problem: { code: "chain" } });
    const put = (t: TestTenant, r: CpRow) => c.env.sql.run("INSERT INTO security_checkpoints (tenant_id, n, id, at, events, head, statement, sig_ed25519, sig_ml_dsa_65, key_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [t.id, r.n, r.id, r.at, r.events, r.head, r.statement, r.sig_ed25519, r.sig_ml_dsa_65, r.key_id]);
    await put(a, one);
    await event(b, "se_b1");
    await makeSecurityCheckpoint(c.env.sql, b.id, c.clock.now);
    const bRow = (await c.env.sql.first<CpRow>("SELECT * FROM security_checkpoints WHERE tenant_id = ? AND n = 1", [b.id]))!;
    await c.env.sql.run("DELETE FROM security_checkpoints WHERE tenant_id = ? AND n = 1", [a.id]);
    await put(a, bRow);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, problem: { code: "changed" } });
  });

  it("all checkpoints deleted while their records remain: refused, never ok, and no fresh first one is signed", async () => {
    await event(a, "se_t1");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    await c.env.sql.run("DELETE FROM security_checkpoints WHERE tenant_id = ?", [a.id]);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, state: "refused", problem: { n: 1, code: "checkpoint_missing" } });
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, later(25), { force: true })).toMatchObject({ made: false, reason: "refused" });
    expect(await c.env.sql.all("SELECT n FROM security_checkpoints WHERE tenant_id = ?", [a.id])).toHaveLength(0);
    const r = await c.req("GET", "/v1/pq", { key: a.key });
    expect((r.json.rows as { id: string; state: string }[]).find((x) => x.id === "security_checkpoints")).toMatchObject({ state: "broken" });
  });

  it("a forged chain (signed with a key of someone else, the records cleared too): the daily run refuses it and says so", async () => {
    await event(a, "se_t1");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    // A writer of D1 clears the checkpoints and their records, and builds a chain of its own with another secret.
    await c.env.sql.run("DELETE FROM security_checkpoints WHERE tenant_id = ?", [a.id]);
    await c.env.sql.run("DELETE FROM security_events WHERE tenant_id = ? AND kind = 'security.checkpoint_signed'", [a.id]);
    useCloudPqSecret(Buffer.alloc(32, 99).toString("base64"));
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now)).toMatchObject({ made: true });
    useCloudPqSecret(SIGNING);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, problem: { code: "not_own_key" } });
    await event(a, "se_t2");
    await runSecurityCheckpoints(c.env.sql, later(25));
    expect(await c.env.sql.all("SELECT n FROM security_checkpoints WHERE tenant_id = ?", [a.id])).toHaveLength(1);
    expect(await refusedEvents(a)).toBe(1);
    const alarms = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'tamper.alarm' AND tenant_id = ?", [a.id]);
    expect(alarms.some((x) => x.detail_json.includes("security_checkpoint_refused"))).toBe(true);
  });

  it("verifies under the previous secret's key during a rotation, and publishes both keys", async () => {
    await event(a, "se_t1");
    await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now);
    const NEW = Buffer.alloc(32, 25).toString("base64");
    useCloudPqSecret(NEW, SIGNING);
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: true });
    const keys = (await c.req("GET", "/v1/pq/keys", { key: a.key })).json as { security_checkpoint: { key_id: string }; previous: { security_checkpoint: { key_id: string } } | null };
    expect(keys.previous?.security_checkpoint.key_id).toBeDefined();
    expect(keys.previous!.security_checkpoint.key_id).not.toBe(keys.security_checkpoint.key_id);
    await event(a, "se_t2");
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, later(1))).toMatchObject({ made: true, n: 2 });
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: true, latest: { n: 2, key_id: keys.security_checkpoint.key_id } });
  });

  it("makes none without the signing secret, and says so", async () => {
    useCloudPqSecret(null);
    await event(a, "se_t1");
    expect(await makeSecurityCheckpoint(c.env.sql, a.id, c.clock.now)).toEqual({ made: false, reason: "no_key" });
    expect(await runSecurityCheckpoints(c.env.sql, c.clock.now)).toEqual({ made: 0, failed: 0 });
    expect(await verifySecurityCheckpoints(c.env.sql, a.id)).toMatchObject({ ok: false, state: "no_key" });
  });

  it("every statement on security_checkpoints names the company, but the daily job's list of companies", async () => {
    const seen: string[] = [];
    const s0 = c.env.sql;
    const watch = /security_checkpoints|FROM security_events/;
    const sql: Sql = {
      all: (q, p) => { if (watch.test(q)) seen.push(q); return s0.all(q, p); },
      first: (q, p) => { if (watch.test(q)) seen.push(q); return s0.first(q, p); },
      run: (q, p) => { if (watch.test(q)) seen.push(q); return s0.run(q, p); },
      batch: (st) => s0.batch(st), exec: (q) => s0.exec(q),
    };
    await event(a, "se_t1");
    await runSecurityCheckpoints(sql, c.clock.now);
    await verifySecurityCheckpoints(sql, a.id);
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.filter((q) => !/tenant_id = \?/.test(q) && !/^CREATE TABLE IF NOT EXISTS/.test(q) && !/^INSERT INTO security_checkpoints \(tenant_id,/.test(q) && q !== "SELECT DISTINCT tenant_id FROM security_events")).toEqual([]);
  });
});

describe("GET /v1/pq and the console's Post-quantum page", { timeout: 30_000 }, () => {
  it("says, from the company's records, what is hybrid, classical or not set up", async () => {
    useCloudPqSecret(SIGNING);
    useDekPqKey(PQ_A);
    await target(a, "at_1");
    const r = await c.req("GET", "/v1/pq", { key: a.key });
    expect(r.status).toBe(200);
    const rows = Object.fromEntries((r.json.rows as { id: string; state: string; from: string }[]).map((x) => [x.id, x]));
    expect(Object.keys(rows)).toEqual(["sign_in", "approvals", "sync", "data_keys", "exports", "webhooks", "audit_checkpoints", "security_checkpoints"]);
    expect(rows.sign_in).toMatchObject({ state: "classical" });
    expect(rows.data_keys).toMatchObject({ state: "hybrid" });
    expect(rows.exports).toMatchObject({ state: "hybrid" });
    expect(rows.webhooks).toMatchObject({ state: "off" });
    // No engine in this test cloud: said, not guessed.
    expect(rows.approvals).toMatchObject({ state: "off" });
    // B's data keys are not A's: none yet.
    const rb = await c.req("GET", "/v1/pq", { key: b.key });
    expect((rb.json.rows as { id: string; state: string }[]).find((x) => x.id === "data_keys")).toMatchObject({ state: "off" });
    // Reads only, and only with the read scope.
    expect((await c.req("GET", "/v1/pq")).status).toBe(401);
  });

  it("is one entry under Security in the console's menu, its script on board and no inline style", async () => {
    const { consolePage } = await import("../cloud/src/console.js");
    const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
    expect(page).toContain('<a href="#/pq" data-tab="pq" data-t="cs.nav.pq">Face ID and keys</a>');
    expect(page).toContain("async function pqView()");
    expect(page).toContain("'/pq':pqView");
    const { PQ_JS } = await import("../cloud/src/consolePq.js");
    expect(PQ_JS).not.toMatch(/\.style\b|style=|setAttribute\('style'/);
    const { NAV_GROUPS } = await import("../cloud/src/consoleShell.js");
    expect(NAV_GROUPS.find((g) => g[0] === "security")![1]).toEqual(["security", "register", "pq", "records"]);
  });
});
