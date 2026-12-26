// A company's own key in Purser Cloud (cloud/src/tenantKeys.ts; docs/security/byok.md): an owner, with a fresh
// passkey, names a key in the company's AWS KMS (here a fake that checks SigV4 and binds the encryption context);
// Purser proves it can use it, seals the company's existing secrets under it (v3) and from then on refuses anything
// under its own key for that company. Another company is untouched. A revoked key makes the company's secrets
// unreadable and Purser says so, without failing anything else and without falling back. No network; made-up keys.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isEnvelope } from "../cloud/src/envelope.js";
import { createAsk } from "../cloud/src/headless/asks.js";
import { KybBody, saveKyb } from "../cloud/src/headless/kyb.js";
import { contentAad, fieldAad, fieldKeyring, isSealed, openField, papersUnderOwnKey, resealAll, useFieldKey } from "../cloud/src/sealedFields.js";
import type { Sql } from "../cloud/src/store.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { sealUnderDek, useDekPqKey } from "../cloud/src/tenantDek.js";
import { CustomerKeyDowngrade, CustomerKeyUnavailable, useTenantKeys } from "../cloud/src/tenantKeys.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { fakeAwsKms, fakeSymmetricKey, testCredentials, type FakeAwsKms, type FakeSymmetricKey } from "./fakes/kms.js";

const ARN = "arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab";
const OTHER_ARN = "arn:aws:kms:eu-central-1:111122223333:key/99999999-12ab-34cd-56ef-1234567890ab";
const EMAIL = "cfo@example.com";

let c: TestCloud, t: TestTenant, other: TestTenant, kms: FakeAwsKms, key: FakeSymmetricKey;
beforeEach(async () => {
  c = testCloud();
  c.env.retryDelayMs = 0;
  c.env.outbound = async () => new Response("{}", { status: 200 });
  t = await c.tenant("northwind");
  other = await c.tenant("southwind");
  const credentials = testCredentials();
  kms = fakeAwsKms({ region: "eu-central-1", credentials, now: () => c.clock.now });
  // The company's key policy allows Purser only under its own tenant id, as docs/security/byok.md requires.
  key = { ...fakeSymmetricKey(), tenant: t.id };
  kms.symmetric.set(ARN, key);
  useTenantKeys(c.env.sql, { aws: { credentials: async () => credentials }, fetch: kms.fetch, now: () => c.clock.now });
});
afterEach(() => { useTenantKeys(null); c.close(); });

const up = (who = t) => stepUpHeaders(c, who.session, who.ownerPasskey);
const setKey = async (body: Record<string, unknown> = { mode: "byok", provider: "aws-kms", key: ARN }, who = t) => c.req("POST", "/v1/security/customer-key", { key: who.session, headers: await up(who), body });
const addTarget = async (who = t, target = EMAIL) => c.req("POST", "/v1/alerts/targets", { key: who.session, headers: await up(who), body: { channel: "email", target } });
/** The daily job, so many days after the clock's now. */
const daily = (day: number) => resealAll(c.env.sql, new Date(c.clock.now.getTime() + day * 86_400_000));
const targetRow = async (tenantId: string) => (await c.env.sql.first<{ id: string; target: string }>("SELECT id, target FROM alert_targets WHERE tenant_id = ?", [tenantId]))!;

describe("setting the company's own key is an owner's act", () => {
  it("a key is refused, a session needs a fresh passkey assertion, another role is refused; the owner's is accepted", async () => {
    expect((await c.req("POST", "/v1/security/customer-key", { key: t.key, body: { mode: "byok", provider: "aws-kms", key: ARN } })).status).toBe(403);
    expect((await c.req("POST", "/v1/security/customer-key", { key: t.session, body: { mode: "byok", provider: "aws-kms", key: ARN } })).json.code).toBe("step_up_required");
    const cfo = await addPerson(c, "northwind", t.session, "cfo");
    const asCfo = await c.req("POST", "/v1/security/customer-key", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { mode: "byok", provider: "aws-kms", key: ARN } });
    expect(asCfo.status).toBe(403);
    expect((await c.req("GET", "/v1/security/customer-key", { key: t.key })).json).toMatchObject({ mode: "platform", state: "platform", offered: ["aws-kms"] });
    const r = await setKey();
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ mode: "byok", provider: "aws-kms", key: ARN, state: "enforced", key_id: expect.stringMatching(/^[A-Za-z0-9_-]{8}$/) });
    const ev = await c.env.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'customer_key.set'", [t.id]);
    expect(JSON.parse(ev!.detail_json)).toMatchObject({ mode: "byok", provider: "aws-kms" });
    // Purser proved it could use the key under this company's context first.
    expect(kms.requests.some((q) => q.target === "TrentService.Decrypt" && (q.body.EncryptionContext as Record<string, string>)["purser:tenant"] === t.id)).toBe(true);
  });

  it("refuses an AWS key whose policy does not name this company's tenant id: it would serve any company (nothing saved)", async () => {
    delete key.tenant; // a policy with no kms:EncryptionContext:purser:tenant condition
    const r = await setKey();
    expect([r.status, r.json.code]).toEqual([409, "customer_key_context_not_enforced"]);
    expect(r.json.message ?? r.json.error ?? JSON.stringify(r.json)).toContain(`kms:EncryptionContext:purser:tenant`);
    expect((await c.req("GET", "/v1/security/customer-key", { key: t.key })).json.state).toBe("platform");
    // Purser asked under a made-up tenant id, and the key let it through: that is how it knew.
    expect(kms.requests.some((q) => q.target === "TrentService.GenerateDataKey" && String((q.body.EncryptionContext as Record<string, string>)["purser:tenant"]).startsWith("purser-probe:"))).toBe(true);
    // A policy that conditions GenerateDataKey but leaves Decrypt open: its decrypt does not enforce the tenant, refused.
    key.tenant = t.id;
    key.tenantOn = ["GenerateDataKey"];
    const open = await setKey();
    expect([open.status, open.json.code]).toEqual([409, "customer_key_context_not_enforced"]);
    expect(JSON.stringify(open.json)).toContain("decrypt under another company's tenant id");
    delete key.tenantOn;
    // A policy naming another company is refused too (it cannot even make this company's data key).
    key.tenant = other.id;
    expect((await setKey()).json.code).toBe("customer_key_unusable");
    // Named for this company: accepted, and the probe was refused as AccessDenied at the policy.
    key.tenant = t.id;
    expect((await setKey()).json).toMatchObject({ mode: "byok", state: "enforced" });
  });

  it("refuses a key Purser cannot use (nothing saved), an alias, and a provider this cloud does not reach", async () => {
    key.allowed = false;
    const r = await setKey();
    expect([r.status, r.json.code]).toEqual([409, "customer_key_unusable"]);
    expect((await c.req("GET", "/v1/security/customer-key", { key: t.key })).json.state).toBe("platform");
    expect((await setKey({ mode: "byok", provider: "aws-kms", key: "alias/purser" })).status).toBe(400);
    const g = await setKey({ mode: "byok", provider: "gcp-kms", key: "projects/acme-finance/locations/europe-west4/keyRings/purser/cryptoKeys/secrets" });
    expect([g.status, g.json.code]).toEqual([409, "provider_not_offered"]);
  });
});

describe("the company's secrets move under its key; another company's do not", () => {
  it("an alert target set before is sealed again under the key (v3) and still opens; a new one is v3; the other company stays on v2", async () => {
    expect((await addTarget()).status).toBe(201);
    expect((await addTarget(other)).status).toBe(201);
    const before = await targetRow(t.id);
    expect(isSealed(before.target) && !isEnvelope(before.target)).toBe(true);
    const r = await setKey();
    expect(r.json).toMatchObject({ state: "enforced", moved: 1, left: 0 });
    const after = await targetRow(t.id);
    expect(isEnvelope(after.target)).toBe(true);
    expect(await openField("alert_targets", t.id, after.id, after.target)).toBe(EMAIL);
    expect((await addTarget(t, "ap@example.com")).status).toBe(201);
    const rows = await c.env.sql.all<{ target: string }>("SELECT target FROM alert_targets WHERE tenant_id = ?", [t.id]);
    expect(rows.every((x) => isEnvelope(x.target))).toBe(true);
    const theirs = await targetRow(other.id);
    expect(isEnvelope(theirs.target)).toBe(false);
    expect(await openField("alert_targets", other.id, theirs.id, theirs.target)).toBe(EMAIL);
    // The daily job leaves v3 values alone (they are not under this cloud's key) and reports nothing unopenable.
    expect((await resealAll(c.env.sql, c.clock.now)).unopenable).toBe(0);
    // By its id: the company has two targets by now, and a SELECT without ORDER BY may answer either.
    expect((await c.env.sql.first<{ target: string }>("SELECT target FROM alert_targets WHERE tenant_id = ? AND id = ?", [t.id, after.id]))!.target).toBe(after.target);
  });

  it("the company's papers (its KYB form, its asks) move under its key too, and are read and refused under it as its secrets are", async () => {
    const form = { company: { legal_name: "Quackenbush Tents B.V.", registration_no: "87654321", country: "NL", address: "Kade 1" }, ubos: [{ name: "Zelda Quackenbush", ownership_pct: 60, country: "NL" }] };
    expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: form })).status).toBe(200);
    const asked = ((await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "pause_agent", terms: { agent: "all", reason: "a drill" } } })).json.ask as { id: string }).id;
    expect((await setKey()).json).toMatchObject({ state: "enforced", moved: 4, left: 0 });
    const row = () => c.env.sql.first<{ company_json: string; ubos_json: string }>("SELECT company_json, ubos_json FROM headless_kyb WHERE tenant_id = ?", [t.id]);
    const r = (await row())!;
    expect([r.company_json, r.ubos_json].every(isEnvelope)).toBe(true);
    expect((await c.req("GET", "/v1/headless/kyb", { key: t.session })).json.ubos).toEqual(form.ubos);
    expect((await c.req("GET", `/v1/headless/asks/${asked}`, { key: t.key })).json.ask).toMatchObject({ terms: { agent: "all" } });
    // The daily job of the next day finds nothing left to move, so the move is over.
    expect(await papersUnderOwnKey(t.id)).toBe(false);
    expect(await daily(1)).toMatchObject({ customerKey: 0, unopenable: 0 });
    expect(await papersUnderOwnKey(t.id)).toBe(true);
    // Readable owners planted in the row are refused from then on, as a secret would be.
    await c.env.sql.run("UPDATE headless_kyb SET ubos_json = '[]' WHERE tenant_id = ?", [t.id]);
    expect((await c.req("GET", "/v1/headless/kyb", { key: t.session })).status).toBe(409);
    // And they stay refused: the daily job does not encrypt what was put there under the company's key.
    await c.env.sql.run("UPDATE headless_kyb SET company_json = ? WHERE tenant_id = ?", [await sealUnderDek(c.env.sql, (await fieldKeyring())!, t.id, "fields", JSON.stringify(form.company), contentAad("headless_kyb", "company_json", t.id, "kyb")), t.id]);
    const planted = await row();
    for (let day = 0; day < 2; day++) expect(await resealAll(c.env.sql, c.clock.now)).toMatchObject({ unopenable: 2, customerKey: 0 });
    expect(await row()).toEqual(planted);
    expect((await c.req("GET", "/v1/headless/kyb", { key: t.session })).status).toBe(409);
    const told = await c.env.sql.all<{ kind: string }>("SELECT DISTINCT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'sealed.%'", [t.id]);
    expect(told).toEqual([{ kind: "sealed.downgrade_refused" }]);
    const seen = (await c.req("GET", "/v1/security/encrypted", { key: t.session })).json.kinds as { id: string }[];
    expect(seen.find((k) => k.id === "papers")).toMatchObject({ readable: 0, does_not_open: 2 });
    // An owner fills the form in again, and it is the company's own once more.
    expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: form })).status).toBe(200);
    expect(await resealAll(c.env.sql, c.clock.now)).toMatchObject({ unopenable: 0 });
  });

  it("a company that worked under its own key before its papers were encrypted: they move once, by the daily job, and are refused from then on", async () => {
    await setKey();
    const plant = (ubos: string) => c.env.sql.run("INSERT INTO headless_kyb (tenant_id, id, company_json, ubos_json, status, updated_at, updated_by) VALUES (?, 'kyb', '{}', ?, 'draft', 'x', 'x') ON CONFLICT(tenant_id, id) DO UPDATE SET ubos_json = excluded.ubos_json", [t.id, ubos]);
    await plant('[{"name":"Zelda"}]');
    expect(await daily(1)).toMatchObject({ customerKey: 2, unopenable: 0 });
    // The run that moved them does not end the move: the next one, which finds nothing, does.
    expect(await papersUnderOwnKey(t.id)).toBe(false);
    expect(await daily(2)).toMatchObject({ customerKey: 0, unopenable: 0 });
    expect((await c.req("GET", "/v1/headless/kyb", { key: t.session })).json.ubos).toEqual([{ name: "Zelda" }]);
    await plant("[]");
    expect(await daily(3)).toMatchObject({ customerKey: 0, unopenable: 1 });
    expect((await c.req("GET", "/v1/headless/kyb", { key: t.session })).status).toBe(409);
  });

  it("with the sealing key away the papers' first move is not over: what waits is moved once it is back", async () => {
    expect((await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "limit_change", terms: { key: "ap.alone_eur", to: "100.00", reason: "lower" } } })).status).toBe(201);
    useFieldKey(null);
    await setKey();
    useFieldKey(undefined);
    expect(await resealAll(c.env.sql, c.clock.now)).toMatchObject({ customerKey: 2, unopenable: 0 });
    expect(((await c.req("GET", "/v1/headless/asks", { key: t.key })).json.asks as { terms: unknown }[])[0]!.terms).toMatchObject({ to: "100.00" });
  });

  const FORM = { company: { legal_name: "Quackenbush Tents B.V.", registration_no: "87654321", country: "NL", address: "Kade 1" }, ubos: [{ name: "Zelda Quackenbush", ownership_pct: 60, country: "NL" }] };
  const kyb = () => c.req("GET", "/v1/headless/kyb", { key: t.session });
  const told = async () => (await c.env.sql.all<{ kind: string }>("SELECT DISTINCT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'sealed.%'", [t.id])).map((e) => e.kind);

  it("a database read that fails once during the first move decides nothing about a paper: the next daily job moves it", async () => {
    expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: FORM })).status).toBe(200);
    const first = c.env.sql.first.bind(c.env.sql);
    let failed = 0;
    const flaky = (broken: () => boolean) => { c.env.sql.first = (async (q: string, p?: never[]) => { if (/FROM tenant_deks WHERE tenant_id = \? AND id = \?/.test(q) && broken()) { failed++; throw new Error("D1_ERROR: Network connection lost."); } return first(q, p); }) as Sql["first"]; };
    flaky(() => failed === 0);
    // The key is set, and the owners are told; the move was cut off, and the answer says that it is not over.
    expect((await setKey()).json).toMatchObject({ mode: "byok", state: "migrating", moved: null, left: null });
    expect(failed).toBe(1);
    expect(await papersUnderOwnKey(t.id)).toBe(false);
    // Nor in the daily job: it fails, is logged there, and says nothing of the papers.
    flaky(() => failed === 1);
    await expect(daily(1)).rejects.toThrow(/Network connection lost/);
    expect(await papersUnderOwnKey(t.id)).toBe(false);
    expect(await daily(2)).toMatchObject({ customerKey: 2, unopenable: 0 });
    expect((await kyb()).json.ubos).toEqual(FORM.ubos);
    await daily(3);
    expect(await papersUnderOwnKey(t.id)).toBe(true);
    expect((await kyb()).json.ubos).toEqual(FORM.ubos);
    expect(await told()).toEqual([]);
  });

  it("another company's papers are not called broken either when the daily job cannot read the database", async () => {
    expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: FORM })).status).toBe(200);
    await c.env.sql.run("UPDATE tenant_deks SET created_at = '2020-01-01T00:00:00.000Z' WHERE tenant_id = ?", [t.id]);
    const first = c.env.sql.first.bind(c.env.sql);
    c.env.sql.first = (async (q: string, p?: never[]) => { if (/FROM tenant_deks WHERE tenant_id = \? AND id = \?/.test(q)) throw new Error("D1_ERROR: Network connection lost."); return first(q, p); }) as Sql["first"];
    await expect(daily(1)).rejects.toThrow(/Network connection lost/);
    expect(await told()).toEqual([]);
    c.env.sql.first = first;
    expect(await daily(2)).toMatchObject({ content: 2, unopenable: 0 });
    expect((await kyb()).json.ubos).toEqual(FORM.ubos);
  });

  it("an unusable PURSER_DEK_PQ_KEY during the first move does not end it: once it is put right the papers move and open", async () => {
    const pq = Buffer.alloc(32, 7).toString("base64");
    try {
      useDekPqKey(pq);
      expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: FORM })).status).toBe(200);
      useDekPqKey("no key at all");
      expect((await setKey()).json).toMatchObject({ state: "migrating", left: 2 });
      await daily(1);
      await daily(2);
      expect(await papersUnderOwnKey(t.id)).toBe(false);
      expect((await kyb()).status).toBe(409);
      useDekPqKey(pq);
      expect(await daily(3)).toMatchObject({ customerKey: 2, unopenable: 0 });
      expect((await kyb()).json.ubos).toEqual(FORM.ubos);
      await daily(4);
      expect(await papersUnderOwnKey(t.id)).toBe(true);
      // The company's log says a key was away, never that a paper is broken or was planted.
      expect(await told()).toEqual(["sealed.key_missing"]);
    } finally { useDekPqKey(null); }
  });

  it("a paper whose own check fails is broken: it is told, and does not keep the move of the others open", async () => {
    expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: FORM })).status).toBe(200);
    await c.env.sql.run("UPDATE headless_kyb SET ubos_json = company_json WHERE tenant_id = ?", [t.id]);
    expect((await setKey()).json).toMatchObject({ moved: 1, left: 1 });
    await daily(1);
    expect(await papersUnderOwnKey(t.id)).toBe(true);
    expect(await told()).toEqual(expect.arrayContaining(["sealed.unopenable"]));
  });

  /** A database in which the company sets its own key just before the first write of `table` commits. */
  const keySetBefore = (table: string): { sql: Sql; set: () => boolean } => {
    let done = false;
    const race = async (qs: string[]) => { if (done || !qs.some((q) => new RegExp(`^(?:INSERT INTO|UPDATE) ${table}\\b`).test(q))) return; done = true; expect((await setKey()).status).toBe(200); };
    const sql: Sql = { all: (q, p) => c.env.sql.all(q, p), first: (q, p) => c.env.sql.first(q, p), exec: (q) => c.env.sql.exec(q), run: async (q, p) => { await race([q]); return c.env.sql.run(q, p); }, batch: async (b) => { await race(b.map((x) => x.sql)); return c.env.sql.batch(b); } };
    return { sql, set: () => done };
  };

  it("an ask sealed under Purser's key and stored just after the company set its own is the company's: it opens, and moves", async () => {
    const r = keySetBefore("headless_asks");
    const made = await createAsk(r.sql, { tenantId: t.id, kind: "limit_change", terms: { key: "ap.alone_eur", to: "100.00", reason: "lower" }, source: "api", by: "test", now: c.clock.now, origin: "https://cloud.test" });
    expect(r.set()).toBe(true);
    const stored = async () => (await c.env.sql.first<{ terms_json: string }>("SELECT terms_json FROM headless_asks WHERE id = ?", [made.id]))!.terms_json;
    expect(isEnvelope(await stored())).toBe(false);
    const seen = async () => { const a = await c.req("GET", `/v1/headless/asks/${made.id}`, { key: t.key }); expect(a.status, JSON.stringify(a.json)).toBe(200); expect(a.json.ask).toMatchObject({ terms: { to: "100.00" } }); };
    await seen();
    // Even a daily job in that same minute, which finds nothing left once it moved them, does not end the move.
    expect(await daily(0)).toMatchObject({ customerKey: 2, unopenable: 0 });
    await daily(0);
    expect(await papersUnderOwnKey(t.id)).toBe(false);
    expect(isEnvelope(await stored())).toBe(true);
    await seen();
    await daily(1);
    expect(await papersUnderOwnKey(t.id)).toBe(true);
    await seen();
    expect(await told()).toEqual([]);
  });

  it.each(["first", "changed"])("and so is a KYB form (%s) saved while the key is set", async (KIND) => {
    const owner = { kind: "session", role: "owner", user: "u_owner", tenantId: t.id, principal: "u_owner", scopes: new Set() } as never;
    if (KIND === "changed") expect((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: { ...FORM, ubos: [] } })).status).toBe(200);
    const r = keySetBefore("headless_kyb");
    await saveKyb(new TenantDb(r.sql, t.id), owner, KybBody.parse(FORM), c.clock.now);
    expect(r.set()).toBe(true);
    expect((await kyb()).json.ubos).toEqual(FORM.ubos);
    await daily(1);
    await daily(2);
    expect(await papersUnderOwnKey(t.id)).toBe(true);
    expect((await kyb()).json.ubos).toEqual(FORM.ubos);
    expect(await told()).toEqual([]);
  });

  it("a v3 value copied into another company's row does not open there", async () => {
    await addTarget();
    await addTarget(other);
    await setKey();
    const mine = await targetRow(t.id), theirs = await targetRow(other.id);
    await expect(openField("alert_targets", other.id, theirs.id, mine.target)).rejects.toThrow();
    await expect(openField("alert_targets", t.id, theirs.id, mine.target)).rejects.toThrow();
  });
});

describe("no way back to Purser's key", () => {
  it("the setting refuses platform, and another key; a platform-sealed or plain value planted in the row is refused when read", async () => {
    await addTarget();
    await setKey();
    const down = await setKey({ mode: "platform" });
    expect([down.status, down.json.code]).toEqual([409, "byok_downgrade_refused"]);
    kms.symmetric.set(OTHER_ARN, { ...fakeSymmetricKey(), tenant: t.id });
    expect((await setKey({ mode: "byok", provider: "aws-kms", key: OTHER_ARN })).json.code).toBe("customer_key_change_refused");
    expect((await setKey({ mode: "hyok", provider: "aws-kms", key: ARN })).json).toMatchObject({ mode: "hyok", state: "enforced" });
    // Someone with write access to the database puts back a value sealed under Purser's own key (or plain): refused.
    // (Under the company's data key, the platform's format since 10 Dec: cloud/src/tenantDek.ts.)
    const row = await targetRow(t.id);
    const platformSealed = await sealUnderDek(c.env.sql, (await fieldKeyring())!, t.id, "fields", "attacker@example.com", fieldAad("alert_targets", t.id, row.id));
    expect(isEnvelope(platformSealed)).toBe(false);
    await expect(openField("alert_targets", t.id, row.id, platformSealed)).rejects.toThrow(CustomerKeyDowngrade);
    await expect(openField("alert_targets", t.id, row.id, "attacker@example.com")).rejects.toThrow(CustomerKeyDowngrade);
    expect(fieldAad("alert_targets", t.id, row.id)).toContain(t.id);
  });

  it("the daily job does not seal a plain value found after that under the company's key: it stays refused and is told", async () => {
    await addTarget();
    await setKey();
    const row = await targetRow(t.id);
    await c.env.sql.run("UPDATE alert_targets SET target = ? WHERE tenant_id = ? AND id = ?", ["attacker@example.com", t.id, row.id]);
    expect(await resealAll(c.env.sql, c.clock.now)).toMatchObject({ customerKey: 0, unopenable: 1 });
    const after = await targetRow(t.id);
    expect(after.target).toBe("attacker@example.com");
    await expect(openField("alert_targets", t.id, row.id, after.target)).rejects.toThrow(CustomerKeyDowngrade);
    const events = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'sealed.downgrade_refused'", [t.id]);
    expect(events).toHaveLength(1);
    expect(events[0]!.detail_json).not.toContain("attacker");
  });

  it("a plain row from before is sealed under the key when it is set, and named in the log", async () => {
    await addTarget();
    const row = await targetRow(t.id);
    await c.env.sql.run("UPDATE alert_targets SET target = ? WHERE tenant_id = ? AND id = ?", [EMAIL, t.id, row.id]);
    const lines: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...a) => { lines.push(a.join(" ")); });
    try { expect((await setKey()).json).toMatchObject({ state: "enforced", moved: 1, left: 0 }); } finally { warn.mockRestore(); }
    expect(lines.filter((l) => l.includes("stored_field_plain"))).toHaveLength(1);
    expect(lines.join("\n")).not.toContain(EMAIL);
    expect(await openField("alert_targets", t.id, row.id, (await targetRow(t.id)).target)).toBe(EMAIL);
  });
});

describe("crypto-shredding: the company revokes its key", () => {
  it("its secrets stop opening, Purser says why (once a day), new ones are refused, and it works again when access is restored", async () => {
    await addTarget();
    await setKey({ mode: "hyok", provider: "aws-kms", key: ARN });
    key.state = "Disabled";
    const list = await c.req("GET", "/v1/alerts", { key: t.key });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.json)).not.toContain(EMAIL);
    const row = await targetRow(t.id);
    await expect(openField("alert_targets", t.id, row.id, row.target)).rejects.toThrow(CustomerKeyUnavailable);
    const add = await addTarget(t, "ap@example.com");
    expect([add.status, add.json.code]).toEqual([409, "customer_key_unavailable"]);
    const ev = await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'customer_key.unavailable'", [t.id]);
    expect(ev.length).toBe(1);
    expect((await c.req("GET", "/v1/security/customer-key", { key: t.key })).json).toMatchObject({ unavailable_since: expect.any(String), last_error: expect.stringContaining("revoked") });
    // Another company is not affected at all.
    expect((await addTarget(other)).status).toBe(201);
    key.state = "Enabled";
    expect((await c.req("POST", "/v1/security/customer-key/check", { key: t.key })).json).toMatchObject({ unavailable_since: null, last_error: null });
    expect(await openField("alert_targets", t.id, row.id, row.target)).toBe(EMAIL);
  });
});
