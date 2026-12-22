// 22 Dec 2026: a company's encrypted files through Purser Cloud's own routes: under the company's own KMS key
// (cloud/src/tenantKeys.ts), what the Security page is told (cloud/src/sealedFilesView.ts), what a caller hears of a file
// that does not open, a received e-mail that waits instead of being lost, and the purge. Made-up data, no network.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { fileMail, MAIL_ATTEMPTS } from "../cloud/src/edge/inbox.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { purgeExpired } from "../cloud/src/privacy.js";
import { useFieldKey } from "../cloud/src/sealedFields.js";
import { asSealedFiles, FileUnopenable, sealedFiles } from "../cloud/src/sealedFiles.js";
import { filesAtRest } from "../cloud/src/sealedFilesView.js";
import { SealingKeyMismatch } from "../cloud/src/tenantDek.js";
import { CustomerKeyDowngrade, CustomerKeyUnavailable, useTenantKeys } from "../cloud/src/tenantKeys.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { fakeAwsKms, fakeSymmetricKey, testCredentials, type FakeSymmetricKey } from "./fakes/kms.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const ARN = "arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const INVOICE = Buffer.from("%PDF-1.7 Bergtex Textil GmbH, invoice BTX-2026-21, EUR 1,850.00");

let c: TestCloud, t: TestTenant, other: TestTenant, key: FakeSymmetricKey;
beforeEach(async () => {
  useFieldKey(Buffer.alloc(32, 41).toString("base64"));
  c = testCloud();
  c.env.retryDelayMs = 0;
  c.env.outbound = async () => new Response("{}", { status: 200 });
  t = await c.tenant("northwind");
  other = await c.tenant("southwind");
  const credentials = testCredentials();
  const kms = fakeAwsKms({ region: "eu-central-1", credentials, now: () => c.clock.now });
  key = { ...fakeSymmetricKey(), tenant: t.id };
  kms.symmetric.set(ARN, key);
  useTenantKeys(c.env.sql, { aws: { credentials: async () => credentials }, fetch: kms.fetch, now: () => c.clock.now });
});
afterEach(() => { useTenantKeys(null); useFieldKey(undefined); c.close(); });

const docKey = (id: string, b: Uint8Array) => `t/${id}/docs/${sha(b)}`;
const setKey = async (mode: "byok" | "hyok") => c.req("POST", "/v1/security/customer-key", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { mode, provider: "aws-kms", key: ARN } });
const wrapped = async (id: string) => (await c.env.sql.all<{ wrapped: string }>("SELECT wrapped FROM sealed_files WHERE tenant_id = ?", [id])).map((r) => r.wrapped.slice(0, 2));
const files = async () => (await c.req("GET", "/v1/security/settings", { key: t.session })).json.files as Record<string, unknown>;

describe("under the company's own KMS key", () => {
  it("setting it wraps its files' keys under it, another company's stay; revoked, no file of it opens; given back, they do", async () => {
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    await c.env.blobs.put(docKey(other.id, INVOICE), INVOICE);
    expect(await wrapped(t.id)).toEqual(["v4"]);
    expect((await setKey("hyok")).status).toBe(200);
    expect(await wrapped(t.id)).toEqual(["v3"]);
    expect(await wrapped(other.id)).toEqual(["v4"]);
    expect(Buffer.from((await c.env.blobs.get(docKey(t.id, INVOICE)))!)).toEqual(INVOICE);
    key.state = "Disabled";
    await expect(c.env.blobs.get(docKey(t.id, INVOICE))).rejects.toBeInstanceOf(CustomerKeyUnavailable);
    await expect(c.env.blobs.put(docKey(t.id, Buffer.from("next")), Buffer.from("next"))).rejects.toBeInstanceOf(CustomerKeyUnavailable);
    expect(Buffer.from((await c.env.blobs.get(docKey(other.id, INVOICE)))!)).toEqual(INVOICE);
    key.state = "Enabled";
    expect(Buffer.from((await c.env.blobs.get(docKey(t.id, INVOICE)))!)).toEqual(INVOICE);
  });

  it("a file key put back under Purser's own key is refused once all are under the company's", async () => {
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    const was = await c.env.sql.first<{ wrapped: string }>("SELECT wrapped FROM sealed_files WHERE tenant_id = ?", [t.id]);
    expect((await setKey("byok")).status).toBe(200);
    await c.env.sql.run("UPDATE sealed_files SET wrapped = ? WHERE tenant_id = ?", [was!.wrapped, t.id]);
    await expect(c.env.blobs.get(docKey(t.id, INVOICE))).rejects.toBeInstanceOf(CustomerKeyDowngrade);
  });
});

describe("what the Security page is told", () => {
  const KEY = Buffer.alloc(32, 41).toString("base64"), WRONG = Buffer.alloc(32, 42).toString("base64");
  const at = (id = other.id, engine = false) => filesAtRest(c.env.sql, c.env.blobs, id, { engine, now: c.clock.now });
  const engineSays = (id: string, sealed: number, left: number, bad = 0, wrong = 0) => c.env.sql.run("INSERT INTO file_seal_state (tenant_id, id, engine_encrypted, engine_plain_left, engine_unopenable, engine_key_wrong) VALUES (?, 'main', ?, ?, ?, ?) ON CONFLICT(tenant_id, id) DO UPDATE SET engine_encrypted = excluded.engine_encrypted, engine_plain_left = excluded.engine_plain_left, engine_unopenable = excluded.engine_unopenable, engine_key_wrong = excluded.engine_key_wrong", [id, sealed, left, bad, wrong]);

  it("none only where there is no file; encrypted once one is stored", async () => {
    expect(await files()).toEqual({ state: "none", waiting: 0, unopenable: 0 });
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    expect(await files()).toEqual({ state: "encrypted", waiting: 0, unopenable: 0 });
  });

  it("plain files the daily job has not seen yet are counted, never \"no invoice files yet\"", async () => {
    useFieldKey(null);
    await c.env.blobs.put(docKey(other.id, INVOICE), INVOICE);
    await c.env.blobs.put(docKey(other.id, Buffer.from("two")), Buffer.from("two"));
    expect(await at()).toEqual({ state: "off", waiting: 2, unopenable: 0 });
    useFieldKey(KEY);
    await c.env.sql.run("DELETE FROM file_seal_state WHERE tenant_id = ?", [other.id]);
    expect(await at()).toEqual({ state: "partly", waiting: 2, unopenable: 0 });
    const job = asSealedFiles(c.env.blobs)!;
    await job.seal({ files: 1 });
    expect(await at()).toEqual({ state: "partly", waiting: 1, unopenable: 0 });
    await job.seal();
    expect(await at()).toEqual({ state: "encrypted", waiting: 0, unopenable: 0 });
  });

  it("an engine that has not said how its own stand: not counted yet, and never that older ones are being encrypted", async () => {
    expect(await at(other.id, true)).toEqual({ state: "partly", waiting: null, unopenable: 0 });
    for (const words of [MESSAGES.en, MESSAGES.nl]) expect(words["cs.fe.partly_uncounted"]).not.toMatch(/being encrypted|worden nog versleuteld/i);
    await engineSays(other.id, 0, 0);
    expect(await at(other.id, true)).toEqual({ state: "none", waiting: 0, unopenable: 0 });
    await engineSays(other.id, 3, 2);
    expect(await at(other.id, true)).toEqual({ state: "partly", waiting: 2, unopenable: 0 });
    await engineSays(other.id, 5, 0);
    expect(await at(other.id, true)).toEqual({ state: "encrypted", waiting: 0, unopenable: 0 });
  });

  it("only the key missing: that is said, no file is called unopenable, and once it is back so is \"encrypted\"", async () => {
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    for (const k of [null, WRONG]) {
      useFieldKey(k);
      await expect(c.env.blobs.get(docKey(t.id, INVOICE))).rejects.toMatchObject({ code: "file_key_unavailable" });
      expect(await files()).toEqual({ state: "key_missing", waiting: 0, unopenable: 0 });
      await asSealedFiles(c.env.blobs)!.seal();
    }
    // Another company, with no encrypted file: under the wrong key its new ones are refused too.
    expect(await at()).toMatchObject({ state: "key_missing" });
    useFieldKey(KEY);
    expect(await files()).toEqual({ state: "encrypted", waiting: 0, unopenable: 0 });
    const kinds = (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'sealed.%'", [t.id])).map((e) => e.kind);
    expect(new Set(kinds)).toEqual(new Set(["sealed.key_missing"]));
    // The engine's own key exchanged or its row lost: it says so itself.
    await engineSays(t.id, 1, 0, 0, 1);
    expect(await at(t.id, true)).toMatchObject({ state: "key_missing", unopenable: 0 });
  });

  it("production without the sealing key takes no new file: the key is missing, not \"not encrypted here\"", async () => {
    useFieldKey(null);
    const prod = sealedFiles({ ...c.env.blobs, swap: async () => false }, c.env.sql, { production: true, now: () => c.clock.now });
    expect(await filesAtRest(c.env.sql, prod, other.id, { engine: false, now: c.clock.now })).toMatchObject({ state: "key_missing" });
    expect(await at()).toMatchObject({ state: "off" });
  });

  it("its own KMS key refusing Purser: the key is missing", async () => {
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    expect((await setKey("hyok")).status).toBe(200);
    expect(await files()).toMatchObject({ state: "encrypted" });
    key.state = "Disabled";
    expect(await files()).toMatchObject({ state: "key_missing", unopenable: 0 });
    key.state = "Enabled";
    expect(await files()).toMatchObject({ state: "encrypted" });
  });

  it("a file that really does not open is unopenable", async () => {
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    await c.env.sql.run("DELETE FROM sealed_files WHERE tenant_id = ?", [t.id]);
    await expect(c.env.blobs.get(docKey(t.id, INVOICE))).rejects.toBeInstanceOf(FileUnopenable);
    expect(await files()).toMatchObject({ state: "unopenable", unopenable: 1 });
  });

  it("the page's words: the company's own key, in both languages, never that Purser cannot read them, and that it is not end to end", () => {
    expect(MESSAGES.en["cs.fe.encrypted"]).toBe("Invoice files are encrypted with your company's own key.");
    // Said of the file, not of the invoice: terms made from it before it broke can still be signed (cloud-engine-sealed-docs).
    expect(MESSAGES.en["cs.fe.unopenable"]).toContain("No new payment is made from them");
    expect(MESSAGES.nl["cs.fe.unopenable"]).toContain("geen nieuwe betaling");
    expect(MESSAGES.en["cs.fe.note"]).toContain("not end-to-end encryption");
    for (const state of ["encrypted", "partly", "partly_uncounted", "none", "off", "unopenable", "key_missing", "note"] as const) for (const words of [MESSAGES.en, MESSAGES.nl]) {
      expect(words[`cs.fe.${state}`], state).toBeTruthy();
      expect(words[`cs.fe.${state}`]).not.toMatch(/cannot (?:read|see)|kan (?:ze )?niet lezen|SHA|paid on|of betaald/i);
    }
    expect(consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" })).toContain("files-at-rest");
  });
});

describe("what a caller hears, and what is not lost", () => {
  it("a file refused because this cloud's sealing key is not the one its data knows: 409 with a code, nothing stored", async () => {
    await c.env.blobs.put(docKey(other.id, INVOICE), INVOICE);
    useFieldKey(Buffer.alloc(32, 43).toString("base64"));
    const r = await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: "ap@northwind.example.com" } });
    expect([r.status, r.json.code]).toEqual([409, "sealing_key_unavailable"]);
  });

  it("an e-mail that cannot be stored encrypted is not taken: the handler fails, nothing is queued or counted; sent again with the key back, it is queued once", async () => {
    await c.env.blobs.put(docKey(other.id, INVOICE), INVOICE);
    const raw = Buffer.from("From: a@supplier.example.com\r\nSubject: invoice\r\n\r\nhello");
    let rejected: string | null = null;
    const send = () => receiveEmail(c.env.sql, c.env.blobs, { from: "a@supplier.example.com", to: "northwind@in.purser.test", raw: new Uint8Array(raw), rawSize: raw.length, setReject: (r) => { rejected = r; } }, { domain: "in.purser.test", now: c.clock.now });
    const kept = async () => [(await c.env.blobs.list(`t/${t.id}/mail/`)).length, (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM inbound_mail WHERE tenant_id = ?", [t.id]))!.n];
    useFieldKey(Buffer.alloc(32, 43).toString("base64"));
    await expect(send()).rejects.toBeInstanceOf(SealingKeyMismatch);
    expect(rejected).toBeNull(); // failed, not refused for good: what the sender's server then does is not ours to say
    expect(await kept()).toEqual([0, 0]);
    useFieldKey(Buffer.alloc(32, 41).toString("base64"));
    expect(await send()).toMatchObject({ queued: true });
    expect(await send()).toMatchObject({ queued: false, reason: "already received" });
    expect(await kept()).toEqual([1, 1]);
  });

  it("an invoice's document that does not open answers 409 file_unopenable, never its bytes and never \"not found\"", async () => {
    await c.env.sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'i.pdf', 'application/pdf', ?, ?, '2026-11-08')", [t.id, sha(INVOICE), INVOICE.length, docKey(t.id, INVOICE)]);
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    const url = `/v1/documents/${sha(INVOICE)}`;
    expect((await c.req("GET", url, { key: t.key })).status).toBe(200);
    await c.env.sql.run("DELETE FROM sealed_files WHERE tenant_id = ?", [t.id]);
    const r = await c.req("GET", url, { key: t.key });
    expect([r.status, r.json.code]).toEqual([409, "file_unopenable"]);
    const ev = await c.req("GET", "/v1/security/events", { key: t.session });
    expect(JSON.stringify(ev.json)).toContain("sealed.unopenable");
  });

  it("a received e-mail that does not open, or that the engine cannot keep now, stays waiting with the reason; it is not marked refused", async () => {
    const mail = Buffer.from("From: a@supplier.example.com\r\nSubject: invoice\r\n\r\nhello");
    const blob = `t/${t.id}/mail/${sha(mail)}.eml`;
    await c.env.blobs.put(blob, mail);
    await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, received_at, sha256, size, blob_key, status) VALUES (?, 'm1', '2026-11-08T00:00:00Z', ?, ?, ?, 'queued')", [t.id, sha(mail), mail.length, blob]);
    const status = async () => (await c.env.sql.first<{ status: string; note: string }>("SELECT status, note FROM inbound_mail WHERE tenant_id = ? AND id = 'm1'", [t.id]))!;
    const engine = (upload: () => Promise<unknown>) => () => ({ upload } as unknown as EngineApi);
    const env = (e: () => EngineApi) => ({ sql: c.env.sql, blobs: c.env.blobs, engine: e });
    const job = { tenant_id: t.id, mail_id: "m1" };
    const away = engine(async () => { throw new FileUnopenable("no document can be filed: no key; nothing was filed, try again later"); });
    expect(await fileMail(env(away), job, 1)).toMatchObject({ outcome: "retry" });
    expect(await fileMail(env(away), job, MAIL_ATTEMPTS)).toMatchObject({ outcome: "skipped" });
    expect(await status()).toMatchObject({ status: "queued", note: expect.stringContaining("waiting: ") });
    const row = await c.env.sql.first<{ fid: string; wrapped: string }>("SELECT fid, wrapped FROM sealed_files WHERE tenant_id = ?", [t.id]);
    await c.env.sql.run("UPDATE sealed_files SET wrapped = 'v4.x' WHERE tenant_id = ?", [t.id]);
    let asked = 0;
    const counting = engine(async () => { asked++; return { kind: "email", invoice: { id: "AP-1" } }; });
    expect(await fileMail(env(counting), job, MAIL_ATTEMPTS)).toMatchObject({ outcome: "skipped" });
    expect([asked, (await status()).status]).toEqual([0, "queued"]);
    await c.env.sql.run("UPDATE sealed_files SET wrapped = ? WHERE tenant_id = ?", [row!.wrapped, t.id]);
    expect(await fileMail(env(counting), job, 1)).toMatchObject({ outcome: "filed" });
  });
});

describe("the purge", () => {
  it("deletes a company's file keys before its files: where a delete fails, what is left does not open; the next run finishes", async () => {
    await c.env.blobs.put(docKey(t.id, INVOICE), INVOICE);
    await c.env.blobs.put(docKey(other.id, INVOICE), INVOICE);
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-10-01', purge_after = '2026-10-31' WHERE id = ?", [t.id]);
    const stuck = { ...c.env.blobs, delete: async () => { throw new Error("storage away"); } };
    expect(await purgeExpired(c.env.sql, stuck, c.clock.now)).toEqual([]);
    expect(await c.env.blobs.list(`t/${t.id}/`)).toHaveLength(1);
    await expect(c.env.blobs.get(docKey(t.id, INVOICE))).rejects.toBeInstanceOf(FileUnopenable);
    expect(await purgeExpired(c.env.sql, c.env.blobs, c.clock.now)).toEqual([t.id]);
    expect(await c.env.blobs.list(`t/${t.id}/`)).toEqual([]);
    for (const table of ["sealed_files", "file_seal_state", "engine_file_keys", "tenant_deks"]) expect(await c.env.sql.all(`SELECT * FROM ${table} WHERE tenant_id = ?`, [t.id]), table).toEqual([]);
    expect(Buffer.from((await c.env.blobs.get(docKey(other.id, INVOICE)))!)).toEqual(INVOICE);
  });
});
