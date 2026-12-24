// A company's own key in Purser Cloud (cloud/src/tenantKeys.ts; docs/security/byok.md): an owner, with a fresh
// passkey, names a key in the company's AWS KMS (here a fake that checks SigV4 and binds the encryption context);
// Purser proves it can use it, seals the company's existing secrets under it (v3) and from then on refuses anything
// under its own key for that company. Another company is untouched. A revoked key makes the company's secrets
// unreadable and Purser says so, without failing anything else and without falling back. No network; made-up keys.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isEnvelope } from "../cloud/src/envelope.js";
import { fieldAad, fieldKeyring, isSealed, openField, resealAll } from "../cloud/src/sealedFields.js";
import { sealUnderDek } from "../cloud/src/tenantDek.js";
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
