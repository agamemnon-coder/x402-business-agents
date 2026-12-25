// Secrets a company gives Purser Cloud to keep, sealed at rest (30 Nov, GDPR layer): the signing secret of its webhook,
// its alert targets (phone numbers, e-mail addresses, Slack and Teams URLs) and its chat hooks' URLs are AES-256-GCM
// sealed in D1 with the OAuth tokens' scheme (cloud/src/sealed.ts), each bound to its table, column, company and row.
// It holds: what D1 keeps is a sealed value, never the secret; the API still masks it; deliveries go to the real
// target, signed with the real secret; a sealed value moved to another company or row does not open, and nothing is sent
// with it; rows written before this (plain text) still work, and the daily job seals them without losing a value or
// overwriting a newer one; without the key nothing new is stored, as with the tokens; and no export carries them.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postEvent } from "../cloud/src/chatHooks.js";
import { notify } from "../cloud/src/monitor.js";
import { SECRET_COLUMNS } from "../cloud/src/privacy.js";
import { isSealed, openField, resealPlaintext, SEALED_FIELDS, useFieldKey } from "../cloud/src/sealedFields.js";
import { SealError } from "../cloud/src/sealed.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant, stepUpHeaders } from "./support/cloud.js";

// Made-up targets: example.com addresses, a Slack URL of placeholders in its documented shape.
const EMAIL = "cfo@example.com";
const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop";

type Sent = { url: string; headers: Record<string, string>; body: string };
let c: TestCloud, t: TestTenant, other: TestTenant, sent: Sent[];

beforeEach(async () => {
  c = testCloud();
  t = await c.tenant("northwind");
  other = await c.tenant("southwind");
  sent = [];
  c.env.outbound = async (url, init) => { sent.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) }); return new Response("{}", { status: 200 }); };
  c.env.retryDelayMs = 0;
});
afterEach(() => { vi.restoreAllMocks(); useFieldKey(undefined); c.close(); });

const row = <T>(sql: string, params: (string | null)[]) => c.env.sql.first<T>(sql, params);
const chat = () => ({ sql: c.env.sql, tenantId: t.id, now: c.clock.now, out: c.env.outbound, retryDelayMs: 0, origin: ORIGIN });

describe("each secret is sealed in the database", () => {
  it("the webhook's signing secret: shown once, sealed in D1, and every event is signed with the real one", async () => {
    const set = await c.req("POST", "/v1/webhook", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: "https://hooks.example/purser" } });
    expect(set.status).toBe(200);
    const secret = set.json.secret as string;
    expect(secret).toMatch(/^whsec_/);
    const stored = (await row<{ secret: string }>("SELECT secret FROM webhooks WHERE tenant_id = ?", [t.id]))!.secret;
    expect(stored).not.toContain(secret);
    expect(isSealed(stored)).toBe(true);
    expect(await notify(c.env.sql, t.id, "security.test", { id: "1" }, c.clock.now, c.env.outbound, 0)).toBe(true);
    const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent[0]!.headers["x-purser-signature"]!)!;
    expect(sig[2]).toBe(createHmac("sha256", secret).update(`${sig[1]}.${sent[0]!.body}`).digest("hex"));
  });

  it("an alert target: sealed in D1, masked by the API", async () => {
    expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: EMAIL } })).status).toBe(201);
    const stored = (await row<{ id: string; target: string }>("SELECT id, target FROM alert_targets WHERE tenant_id = ?", [t.id]))!;
    expect(stored.target).not.toContain("example.com");
    expect(isSealed(stored.target)).toBe(true);
    expect(await openField("alert_targets", t.id, stored.id, stored.target)).toBe(EMAIL);
    const shown = JSON.stringify((await c.req("GET", "/v1/alerts", { key: t.session })).json);
    expect(shown).toContain("c***@example.com");
    expect(shown).not.toContain(EMAIL);
    // The same address again is still recognised as already on the list.
    expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: EMAIL.toUpperCase() } })).status).toBe(409);
  });

  it("a Slack URL: sealed in D1, its host only in the API, and events go to the real URL", async () => {
    expect((await c.req("POST", "/v1/chat-hooks/slack", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: SLACK } })).status).toBe(200);
    const stored = (await row<{ url: string }>("SELECT url FROM chat_hooks WHERE tenant_id = ?", [t.id]))!.url;
    expect(stored).not.toContain("hooks.slack.com");
    expect(isSealed(stored)).toBe(true);
    const shown = (await c.req("GET", "/v1/chat-hooks", { key: t.session })).json.hooks as Record<string, { host: string } | null>;
    expect(shown.slack!.host).toBe("hooks.slack.com");
    expect(JSON.stringify(shown)).not.toContain("abcdefghijklmnop");
    expect(await postEvent(chat(), { type: "payment.paid", data: { invoice_id: "AP-1", amount: "10.00", currency: "EUR" } })).toEqual([{ product: "slack", status: 200 }]);
    expect(sent.map((s) => s.url)).toEqual([SLACK]);
  });

  it("a sealed value moved to another company's row, or to another row, does not open: nothing is sent with it", async () => {
    await c.req("POST", "/v1/webhook", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: "https://hooks.example/purser" } });
    await c.req("POST", "/v1/webhook", { key: other.session, headers: await stepUpHeaders(c, other.session, other.ownerPasskey), body: { url: "https://hooks.example/southwind" } });
    sent.length = 0; // setting each was told to its company's owners, on its own webhook (security review item 1)
    const mine = (await row<{ secret: string }>("SELECT secret FROM webhooks WHERE tenant_id = ?", [t.id]))!.secret;
    await c.env.sql.run("UPDATE webhooks SET secret = ? WHERE tenant_id = ?", [mine, other.id]);
    expect(await notify(c.env.sql, other.id, "security.test", { id: "1" }, c.clock.now, c.env.outbound, 0)).toBe(false);
    expect(sent).toEqual([]);
    await expect(openField("webhooks", other.id, "main", mine)).rejects.toBeInstanceOf(SealError);
    // Within one company too: a target's sealed value under another target's id does not open.
    await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: EMAIL } });
    const a = (await row<{ id: string; target: string }>("SELECT id, target FROM alert_targets WHERE tenant_id = ?", [t.id]))!;
    await expect(openField("alert_targets", t.id, `${a.id}x`, a.target)).rejects.toBeInstanceOf(SealError);
  });
});

describe("rows written before sealing", () => {
  async function plainRows(): Promise<void> {
    const iso = c.clock.now.toISOString();
    await c.env.sql.run("INSERT INTO webhooks (tenant_id, id, url, secret, created_at, created_by) VALUES (?, 'main', 'https://hooks.example/old', 'whsec_legacy_plain_secret_0123456789', ?, 'u')", [t.id, iso]);
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_old', 'email', 'legacy@example.com', ?, 'u')", [t.id, iso]);
    await c.env.sql.run("INSERT INTO chat_hooks (tenant_id, id, url, created_at, created_by) VALUES (?, 'slack', ?, ?, 'u')", [t.id, SLACK, iso]);
  }

  it("still work as they are, and the daily job seals each once without losing a value", async () => {
    await plainRows();
    expect(JSON.stringify((await c.req("GET", "/v1/alerts", { key: t.session })).json)).toContain("l***@example.com");
    expect(await notify(c.env.sql, t.id, "security.test", { id: "1" }, c.clock.now, c.env.outbound, 0)).toBe(true);
    const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent[0]!.headers["x-purser-signature"]!)!;
    expect(sig[2]).toBe(createHmac("sha256", "whsec_legacy_plain_secret_0123456789").update(`${sig[1]}.${sent[0]!.body}`).digest("hex"));

    expect(await resealPlaintext(c.env.sql)).toEqual({ webhooks: 1, alert_targets: 1, chat_hooks: 1, evidence_sinks: 0, headless_push_subs: 0, incident_entries: 0, pilot_next: 0 });
    const w = (await row<{ secret: string }>("SELECT secret FROM webhooks WHERE tenant_id = ?", [t.id]))!.secret;
    const a = (await row<{ target: string }>("SELECT target FROM alert_targets WHERE tenant_id = ?", [t.id]))!.target;
    const h = (await row<{ url: string }>("SELECT url FROM chat_hooks WHERE tenant_id = ?", [t.id]))!.url;
    expect([w, a, h].every(isSealed)).toBe(true);
    expect(await openField("webhooks", t.id, "main", w)).toBe("whsec_legacy_plain_secret_0123456789");
    expect(await openField("alert_targets", t.id, "at_old", a)).toBe("legacy@example.com");
    expect(await openField("chat_hooks", t.id, "slack", h)).toBe(SLACK);
    // A second run finds nothing left to seal.
    expect(await resealPlaintext(c.env.sql)).toEqual({ webhooks: 0, alert_targets: 0, chat_hooks: 0, evidence_sinks: 0, headless_push_subs: 0, incident_entries: 0, pilot_next: 0 });
  });

  it("are named in the log when read and when sealed, without the value; a sealed value read makes no such line", async () => {
    await plainRows();
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...a) => { lines.push(a.join(" ")); });
    const said = () => lines.splice(0).filter((l) => l.includes("stored_field_plain"));
    expect(await openField("alert_targets", t.id, "at_old", "legacy@example.com")).toBe("legacy@example.com");
    const read = said();
    expect(read).toHaveLength(1);
    expect(JSON.parse(read[0]!)).toMatchObject({ tenant: t.id, table: "alert_targets", row: "at_old", at_rest: "read" });
    await resealPlaintext(c.env.sql);
    const sealed = said();
    expect(sealed).toHaveLength(3);
    expect(sealed.every((l) => (JSON.parse(l) as { at_rest: string }).at_rest === "sealed_now")).toBe(true);
    for (const secret of ["legacy", "whsec_", "hooks.slack.com"]) expect([...read, ...sealed].join("\n")).not.toContain(secret);
    const a = (await row<{ target: string }>("SELECT target FROM alert_targets WHERE tenant_id = ?", [t.id]))!.target;
    expect(await openField("alert_targets", t.id, "at_old", a)).toBe("legacy@example.com");
    await resealPlaintext(c.env.sql);
    expect(said()).toEqual([]);
  });

  it("a value changed while the job runs is never overwritten: it is sealed on the next run", async () => {
    await plainRows();
    const NEWER = "https://hooks.slack.com/services/T0000TEST/B0000TEST/newernewernewer1";
    const racing = { ...c.env.sql, all: async <T>(q: string, p?: (string | number | null)[]) => {
      const rows = await c.env.sql.all<T>(q, p);
      if (/FROM chat_hooks/.test(q)) await c.env.sql.run("UPDATE chat_hooks SET url = ? WHERE tenant_id = ?", [NEWER, t.id]);
      return rows;
    } };
    expect((await resealPlaintext(racing)).chat_hooks).toBe(0);
    expect((await row<{ url: string }>("SELECT url FROM chat_hooks WHERE tenant_id = ?", [t.id]))!.url).toBe(NEWER);
    expect((await resealPlaintext(c.env.sql)).chat_hooks).toBe(1);
    expect(await openField("chat_hooks", t.id, "slack", (await row<{ url: string }>("SELECT url FROM chat_hooks WHERE tenant_id = ?", [t.id]))!.url)).toBe(NEWER);
  });
});

describe("without the sealing key (OAUTH_TOKEN_KEY)", () => {
  it("stores nothing new, says which secret to set, and still reads the rows written before", async () => {
    useFieldKey(null);
    for (const [path, body] of [["/v1/webhook", { url: "https://hooks.example/purser" }], ["/v1/alerts/targets", { channel: "email", target: EMAIL }], ["/v1/chat-hooks/slack", { url: SLACK }]] as const) {
      const r = await c.req("POST", path, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body });
      expect(r.status, path).toBe(409);
      expect(r.json.error, path).toMatch(/OAUTH_TOKEN_KEY/);
    }
    for (const table of ["webhooks", "alert_targets", "chat_hooks"]) expect((await row<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`, [t.id]))!.n).toBe(0);
    await c.env.sql.run("INSERT INTO chat_hooks (tenant_id, id, url, created_at, created_by) VALUES (?, 'slack', ?, ?, 'u')", [t.id, SLACK, c.clock.now.toISOString()]);
    expect(await postEvent(chat(), { type: "payment.paid", data: { invoice_id: "AP-1" } })).toEqual([{ product: "slack", status: 200 }]);
    // Nothing to seal with: the daily job leaves the plain rows as they are.
    expect(await resealPlaintext(c.env.sql)).toEqual({ webhooks: 0, alert_targets: 0, chat_hooks: 0, evidence_sinks: 0, headless_push_subs: 0, incident_entries: 0, pilot_next: 0 });
  });

  it("refuses a key that is not 32 bytes of base64, as the tokens' sealing does", async () => {
    useFieldKey("not-a-key");
    const r = await c.req("POST", "/v1/chat-hooks/slack", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: SLACK } });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/OAUTH_TOKEN_KEY/);
  });
});

describe("what leaves the cloud", () => {
  it("the columns an export leaves out are exactly the hashes and the sealed secrets", () => {
    for (const [table, column] of Object.entries(SECRET_COLUMNS)) expect(column.endsWith("_sha256") || (SEALED_FIELDS as Record<string, string>)[table] === column, `${table}.${column}`).toBe(true);
    for (const [table, column] of Object.entries(SEALED_FIELDS)) expect(SECRET_COLUMNS[table]).toBe(column);
  });

  it("an export carries no sealed value and no target", async () => {
    await c.req("POST", "/v1/webhook", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: "https://hooks.example/purser" } });
    await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: EMAIL } });
    await c.req("POST", "/v1/chat-hooks/slack", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: SLACK } });
    const out = JSON.stringify((await c.req("GET", "/v1/export", { key: t.key })).json);
    expect(out).not.toContain(EMAIL);
    expect(out).not.toContain("abcdefghijklmnop");
    expect(out).not.toMatch(/"v1\.[A-Za-z0-9_-]{16}\.|"v2\.[A-Za-z0-9_-]{8}\./);
  });
});
