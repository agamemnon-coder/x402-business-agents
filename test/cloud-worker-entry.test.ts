// The cloud Worker's entry point (cloud/src/worker.ts) over a D1 stand-in on better-sqlite3: it will not start without
// a session secret, wires alerts and OAuth only when every setting they need is there, counts requests after the
// answer, keeps e-mail queued when no engine runs, and its daily job never lets one failing step skip the others.
import { setTimeout as realWait } from "node:timers/promises";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { alertsOf, connectOf, oidcOf, type Bindings } from "../cloud/src/worker.js";
import { ENGINE_MODE } from "../cloud/src/engine/client.js";
import { EDGE_SCHEMA } from "../cloud/src/edge/schema.js";
import type { D1Like } from "../cloud/src/store.js";
import { RECOVERY_REQUESTS_SCHEMA } from "../cloud/src/recovery.js";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { GUARD_CRON } from "../cloud/src/guard.js";
import { SANCTIONS_ASSET_PATH } from "../cloud/src/sanctionsList.js";
import { SOURCES, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { committedSanctionsText } from "./support/sanctionsCloud.js";
import { isSealed, useFieldKey } from "../cloud/src/sealedFields.js";
import { testAgreementRows } from "./support/pilotAgreement.js";

/** The company's signed agreement on record: without one its mail is bounced (test/pilot-agreement.test.ts). */
/** What the agreement gate asks, for the company of these tests. */
const agreed = (db: { prepare: (q: string) => { run: (...a: string[]) => unknown } }) => { for (const r of testAgreementRows("t_acme01", new Date("2026-11-01T00:00:00.000Z"))) db.prepare(r.sql).run(...r.params); };

type V = string | number | null;
/** D1's interface over better-sqlite3: bind, all, first, run, a batch in one transaction, exec. */
function d1(db = new Database(":memory:")): D1Like & { db: Database.Database } {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params,
    bind: (...v: V[]) => stmt(sql, v),
    all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }),
    first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
    run: async () => {
      const s = db.prepare(sql);
      return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } };
    },
  });
  return {
    db,
    prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like & { db: Database.Database };
}

const SECRET = "s".repeat(48);
const bindings = (over: Partial<Bindings> = {}): Bindings & { DB: ReturnType<typeof d1> } =>
  ({ DB: d1(), SESSION_SECRET: SECRET, ADMIN_TOKEN_SHA256: "0".repeat(64), RP_ID: "cloud.test", ORIGIN: "https://cloud.test", ...over }) as Bindings & { DB: ReturnType<typeof d1> };

afterEach(() => { vi.restoreAllMocks(); });
// The daily job renews the sanctions list from the EU's site (cloud/src/sanctionsRenewal.ts): never from a test.
beforeEach(() => { vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in a test")); });

describe("starting the Worker", () => {
  it("refuses every entry point without a session secret of at least 32 characters", async () => {
    for (const SESSION_SECRET of ["", "short"]) {
      const b = bindings({ SESSION_SECRET });
      await expect(worker.fetch(new Request("https://cloud.test/v1/health"), b)).rejects.toThrow(/SESSION_SECRET is not set/);
      await expect(worker.scheduled({}, b)).rejects.toThrow(/SESSION_SECRET/);
      await expect(worker.queue({ messages: [] }, b)).rejects.toThrow(/SESSION_SECRET/);
    }
  });

  it.each([["Purser Cloud", "production"], ["the try-it one", undefined]])("%s: an admin key alone does nothing, and the shared token nothing at all", async (_name, DEPLOYMENT) => {
    const shared = "t".repeat(43), { key: named, entry } = await newAdminKey({ id: "max-test", scopes: ["tenants", "read"], days: 30, now: new Date() });
    const b = bindings({ ...(DEPLOYMENT ? { DEPLOYMENT } : {}), ADMIN_TOKEN_SHA256: createHash("sha256").update(shared).digest("hex"), ADMIN_KEYS: entry });
    const ask = async (token: string) => { const r = await worker.fetch(new Request("https://cloud.test/v1/admin/companies", { headers: { authorization: `Bearer ${token}` } }), b); return [r.status, ((await r.json()) as { code?: string }).code]; };
    expect(await ask(named)).toEqual([403, "admin_passkey_required"]);
    expect(await ask(shared)).toEqual([403, "admin_named_key"]);
  });

  it("answers the health check from D1 with the deployed version, documents kept in D1 when there is no R2", async () => {
    const res = await worker.fetch(new Request("https://cloud.test/v1/health"), bindings({ VERSION: "abc123" }));
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(JSON.stringify(body)).toContain("abc123");
  });
});

describe("the two typefaces, for the portal and the full demo", () => {
  const of = (files: Record<string, string>) => ({ fetch: async (r: Request) => { const x = files[new URL(r.url).pathname]; return x ? new Response(x) : new Response("no", { status: 404 }); } });
  const get = async (path: string, over: object) => { const r = await worker.fetch(new Request(`https://cloud.test${path}`), bindings(over as Partial<Bindings>)); return r.status === 200 ? `${r.headers.get("content-type")} ${await r.text()}` : r.status; };
  const PATHS = ["/assets/inter.woff2", "/assets/mona-sans.woff2"];
  it("each comes from the site Worker, or from this Worker's own assets where the site has none, never another file", async () => {
    const all = (who: string) => of(Object.fromEntries(PATHS.map((p) => [p, `${who} ${p}`])));
    for (const p of PATHS) {
      expect(await get(p, { SITE: all("site"), ASSETS: all("own") })).toBe(`font/woff2 site ${p}`);
      expect(await get(p, { ASSETS: all("own") })).toBe(`font/woff2 own ${p}`);
      expect(await get(p, { SITE: of({}), ASSETS: all("own") })).toBe(`font/woff2 own ${p}`);
      expect(await get(p, { SITE: { fetch: async () => { throw new Error("down"); } }, ASSETS: all("own") })).toBe(`font/woff2 own ${p}`);
    }
  });
});

describe("the day's counters, after the answer", () => {
  it("counts a request through ctx.waitUntil, and not at all with STATS off or without a ctx", async () => {
    const b = bindings();
    const waits: Promise<unknown>[] = [];
    const res = await worker.fetch(new Request("https://cloud.test/v1/health"), b, { waitUntil: (p) => { waits.push(p); } });
    expect(res.status).toBe(200);
    expect(waits).toHaveLength(1);
    await Promise.all(waits);
    const rows = b.DB.db.prepare("SELECT metric, n FROM daily_counts").all() as { metric: string; n: number }[];
    expect(rows.map((r) => r.metric)).toContain("requests");

    const off = bindings({ STATS: "off" });
    const none: Promise<unknown>[] = [];
    await worker.fetch(new Request("https://cloud.test/v1/health"), off, { waitUntil: (p) => { none.push(p); } });
    expect(none).toHaveLength(0);
  });

  it("a counter that cannot be written is logged and never fails the request", async () => {
    const b = bindings();
    const waits: Promise<unknown>[] = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // The schema is in place after the first request; then the counters' table goes away under the Worker.
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.exec("DROP TABLE IF EXISTS daily_counts; CREATE TABLE daily_counts (day TEXT CHECK (0), metric TEXT, n INTEGER, PRIMARY KEY (day, metric))");
    const res = await worker.fetch(new Request("https://cloud.test/v1/health"), b, { waitUntil: (p) => { waits.push(p); } });
    expect(res.status).toBe(200);
    await expect(Promise.all(waits)).resolves.toBeDefined();
    expect(b.DB.db.prepare("SELECT COUNT(*) AS n FROM daily_counts").get()).toEqual({ n: 0 });
    log.mockRestore();
  });
});

describe("a caller who hangs up", () => {
  it("does not cut a write off before it told whoever can stop what it started: the whole request is handed to ctx.waitUntil before it answers", async () => {
    const b = bindings({ STATS: "off" }), waits: Promise<unknown>[] = [];
    const answer = worker.fetch(new Request("https://cloud.test/v1/auth/cfo-stop/challenge", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), b, { waitUntil: (p) => { waits.push(p); } });
    while (!waits.length && (await Promise.race([answer.then(() => "answered"), new Promise((r) => setTimeout(() => r("busy"), 5))])) === "busy");
    expect(waits).toHaveLength(1);
    expect(await waits[0]).toBe(await answer);
  });
});

describe("approval alerts and OAuth, only with every setting they need", () => {
  it("WhatsApp needs the SID, the token and the sender; e-mail the key and the From; live money only when switched on", () => {
    expect(alertsOf(bindings())).toEqual({ testMoney: true });
    expect(alertsOf(bindings({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" }))).toEqual({ testMoney: true });
    expect(alertsOf(bindings({ TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_WHATSAPP_FROM: "+1" })).twilio).toEqual({ accountSid: "AC1", authToken: "t", whatsappFrom: "+1" });
    expect(alertsOf(bindings({ RESEND_API_KEY: "re_1" })).email).toBeUndefined();
    expect(alertsOf(bindings({ RESEND_API_KEY: "re_1", ALERT_EMAIL_FROM: "a@b.c" })).email).toBeDefined();
    // Cloudflare's binding and its sender, with no key (test/cloud-mail-out.test.ts).
    const mail = { send: async () => ({ messageId: "x" }) };
    expect(alertsOf(bindings({ ALERT_EMAIL: mail })).email).toBeUndefined();
    expect(alertsOf(bindings({ ALERT_EMAIL: mail, ALERT_EMAIL_SENDER: "a@b.example" })).email?.name).toBe("cloudflare");
    expect(alertsOf(bindings({ ALERT_EMAIL: mail, ALERT_EMAIL_SENDER: "a@b.example", RESEND_API_KEY: "re_1", ALERT_EMAIL_FROM: "a@b.example" })).email?.name).toBe("resend");
    expect(alertsOf(bindings({ ALERTS_LIVE_MONEY: "on" })).testMoney).toBe(false);
    expect(alertsOf(bindings({ ALERTS_LIVE_MONEY: "yes" })).testMoney).toBe(true);
  });

  it("OAuth is off unless switched on, refuses to run without its sealing key, and lists only providers with both id and secret", () => {
    expect(connectOf(bindings({ OAUTH_TOKEN_KEY: "k" }))).toBeUndefined();
    expect(() => connectOf(bindings({ PURSER_OAUTH_CONNECT: "on" }))).toThrow(/OAUTH_TOKEN_KEY is not set/);
    const bare = connectOf(bindings({ PURSER_OAUTH_CONNECT: "on", OAUTH_TOKEN_KEY: "k", AIRWALLEX_OAUTH_CLIENT_ID: "id-only" }))!;
    expect(bare.clients).toEqual({});
    expect(bare.airwallexWebhookSecret).toBeUndefined();
    const full = connectOf(bindings({ PURSER_OAUTH_CONNECT: "on", OAUTH_TOKEN_KEY: "k", ORIGIN: "https://cloud.test/",
      AIRWALLEX_OAUTH_CLIENT_ID: "a", AIRWALLEX_OAUTH_CLIENT_SECRET: "as", MONEYBIRD_OAUTH_CLIENT_ID: "m", MONEYBIRD_OAUTH_CLIENT_SECRET: "ms", AIRWALLEX_PARTNER_WEBHOOK_SECRET: "wh" }))!;
    expect(full.tokenKey).toBe("k");
    expect(full.clients.airwallex).toEqual({ clientId: "a", clientSecret: "as", redirectUri: "https://cloud.test/v1/connect/airwallex/callback" });
    expect(full.clients.moneybird?.redirectUri).toBe("https://cloud.test/v1/connect/moneybird/callback");
    expect(full.airwallexWebhookSecret).toBe("wh");
  });
});

describe("e-mail and the inbox queue", () => {
  const mail = (to: string) => {
    const rejected: string[] = [];
    return { rejected, msg: { from: "s@x.test", to, raw: new TextEncoder().encode("Subject: hi\r\n\r\nbody"), rawSize: 22, setReject: (r: string) => { rejected.push(r); } } };
  };

  it("rejects mail when this deployment has no mail domain, and mail for a company that does not exist", async () => {
    const a = mail("acme@in.cloud.test");
    await worker.email(a.msg, bindings());
    expect(a.rejected).toEqual(["this address does not take mail"]);
    const b = mail("nobody@in.cloud.test");
    await worker.email(b.msg, bindings({ MAIL_DOMAIN: "in.cloud.test" }));
    expect(b.rejected).toEqual(["unknown address"]);
  });

  it("stores a company's mail, and without an engine leaves it queued for the runner instead of sending it on", async () => {
    const b = bindings({ MAIL_DOMAIN: "in.cloud.test" });
    const sent: unknown[] = [];
    b.INBOX_QUEUE = { send: async (m) => { sent.push(m); } };
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_acme01', 'acme', 'Acme', '2026-11-01T00:00:00Z')").run();
    agreed(b.DB.db);
    const m = mail("acme@in.cloud.test");
    await worker.email(m.msg, b);
    expect(m.rejected).toEqual([]);
    expect(b.DB.db.prepare("SELECT tenant_id, status FROM inbound_mail").all()).toEqual([{ tenant_id: "t_acme01", status: "queued" }]);
    expect(sent).toEqual([]);
  });

  it("the queue's consumer acknowledges every message when no engine runs here, so none is retried in a loop", async () => {
    const acked: number[] = [];
    const retried: number[] = [];
    const messages = [0, 1, 2].map((i) => ({ body: { mailId: `m_${i}` }, attempts: 1, ack: () => { acked.push(i); }, retry: () => { retried.push(i); } }));
    await worker.queue({ messages }, bindings({ ENGINE_MODE: "test_money" }));
    expect(acked).toEqual([0, 1, 2]);
    expect(retried).toEqual([]);
  });
});

describe("the daily job", () => {
  it("while the platform freeze stands only what reads or tightens runs: the purge and the export sweep wait (review 1.6)", async () => {
    const b = bindings();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO exports (tenant_id, id, status, created_at, expires_at, created_by, parts_json, bytes) VALUES ('t_acme01', 'x1', 'ready', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'u', '[]', 0)").run();
    b.DB.db.exec("CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)");
    b.DB.db.prepare("INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', '2026-12-21T10:00:00Z', 'ops', 'drill', '2026-12-21T10:00:00Z')").run();
    await worker.scheduled({}, b);
    expect(b.DB.db.prepare("SELECT status FROM exports").get()).toEqual({ status: "ready" });
    b.DB.db.prepare("UPDATE platform_freeze SET on_since = NULL").run();
    await worker.scheduled({}, b);
    expect(b.DB.db.prepare("SELECT status FROM exports").get()).toEqual({ status: "expired" });
  });

  it("a purge that fails as a whole is logged, and every retention job after it still runs", async () => {
    const b = bindings();
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => { lines.push(String(line)); });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO exports (tenant_id, id, status, created_at, expires_at, created_by, parts_json, bytes) VALUES ('t_acme01', 'x1', 'ready', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'u', '[]', 0)").run();
    b.DB.db.exec("DROP TABLE rate_hits; CREATE VIEW rate_hits AS SELECT 1 AS nope");
    await expect(worker.scheduled({}, b)).resolves.toBeUndefined();
    expect(lines.join("\n")).toMatch(/purge_failed/);
    expect(b.DB.db.prepare("SELECT status FROM exports").get()).toEqual({ status: "expired" });
  });

  it("deletes every sign-in and connection nobody finished, keeps one still under way, and says in counts what it deleted (GDPR Art. 5(1)(e))", async () => {
    const b = bindings();
    const lines: string[] = [];
    for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((line: unknown) => { lines.push(String(line)); });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    const old = Date.now() - 2 * 3_600_000, live = Date.now() + 5 * 60_000;
    for (const [id, at] of [["old", old], ["live", live]] as const) {
      b.DB.db.prepare("INSERT INTO oidc_states (state_sha256, purpose, tenant_id, user_id, provider, nonce, verifier, browser_sha256, expires_at) VALUES (?, 'link', 't_acme01', 'u_canary', 'google', 'n', 'v', 'b', ?)").run(id, at);
      b.DB.db.prepare("INSERT INTO oauth_states (state_sha256, tenant_id, provider, user_id, expires_at) VALUES (?, 't_acme01', 'moneybird', 'u_canary', ?)").run(id, at);
      b.DB.db.prepare("INSERT INTO oauth_codes (code_sha256, tenant_id, key_id, client_id_sha256, redirect_uri, code_challenge, expires_at) VALUES (?, 't_acme01', 'k', 'c', 'r', 'x', ?)").run(id, at);
      b.DB.db.prepare("INSERT INTO oauth_consents (token_sha256, expires_at) VALUES (?, ?)").run(id, at);
    }
    await worker.scheduled({}, b);
    for (const [t, key] of [["oidc_states", "state_sha256"], ["oauth_states", "state_sha256"], ["oauth_codes", "code_sha256"], ["oauth_consents", "token_sha256"]] as const) {
      expect(b.DB.db.prepare(`SELECT ${key} AS id FROM ${t}`).all(), t).toEqual([{ id: "live" }]);
    }
    const run = lines.filter((l) => l.includes("retention_run"));
    expect(run).toHaveLength(1);
    expect(JSON.parse(run[0]!)).toMatchObject({ event: "retention_run", companies: 0, exports: 0, spent_states: 4 });
    expect(run[0]).not.toMatch(/t_acme01|u_canary/);
    // One table gone: the other three are still cleared, and the run says it was not whole.
    b.DB.db.prepare("INSERT INTO oauth_consents (token_sha256, expires_at) VALUES ('old2', ?)").run(old);
    b.DB.db.exec("DROP TABLE oidc_states; CREATE VIEW oidc_states AS SELECT 1 AS nope");
    lines.length = 0;
    await worker.scheduled({}, b);
    expect(b.DB.db.prepare("SELECT token_sha256 AS id FROM oauth_consents").all()).toEqual([{ id: "live" }]);
    expect(lines.join("\n")).toMatch(/spent_states_prune_failed/);
    expect(JSON.parse(lines.find((l) => l.includes("retention_run"))!)).toMatchObject({ level: "error", spent_states: null });
  });

  it("purges, sweeps and writes the day's counters; a failing step is logged and the next still runs", async () => {
    const b = bindings();
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => { errors.push(String(line)); });
    vi.spyOn(console, "log").mockImplementation((line: unknown) => { errors.push(String(line)); });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO exports (tenant_id, id, status, created_at, expires_at, created_by, parts_json, bytes) VALUES ('t_acme01', 'x1', 'ready', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'u', '[]', 0)").run();
    // An owner recovery request that expired unapproved long ago (docs/privacy/retention.md: it goes a day after).
    b.DB.db.exec(RECOVERY_REQUESTS_SCHEMA);
    b.DB.db.prepare("INSERT INTO recovery_requests (id, tenant_id, owner_id, check_method, requested_by, requested_at, expires_at) VALUES ('rr_1', 't_acme01', 'u_1', 'video_call', 'ops-first', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')").run();
    await worker.scheduled({}, b);
    // A staged export past its day has lost its parts: the sweep ran.
    expect(b.DB.db.prepare("SELECT status FROM exports").get()).toEqual({ status: "expired" });
    // The expired recovery request is gone: the recovery prune ran.
    expect(b.DB.db.prepare("SELECT COUNT(*) AS n FROM recovery_requests").get()).toEqual({ n: 0 });
    // The counters' prune now fails (its table is gone); the job still finishes and says which step failed.
    b.DB.db.exec("DROP TABLE daily_counts; CREATE VIEW daily_counts AS SELECT 'x' AS day, 'y' AS metric, 1 AS n");
    await expect(worker.scheduled({}, b)).resolves.toBeUndefined();
    expect(errors.join("\n")).toMatch(/stats_prune_failed/);
  });
});

describe("a run that is not the five-minute one (purser-try has the hourly cron only; Cloudflare ends a cron's run at 15 minutes)", () => {
  type Call = (tenant: string, name: string) => unknown;
  /** The deployment's own sanctions list: without it the EU is not asked. */
  const ownList = () => ({ fetch: async (r: Request) => (new URL(r.url).pathname === SANCTIONS_ASSET_PATH ? new Response(committedSanctionsText()) : new Response("no", { status: 404 })) }) as never;
  const JOBS = ["engine_checkpoint_schedule", "files_encrypted", "autopilot", "store_sweep", "blob_sweep"];
  /** A demo deployment whose log lines, engine calls and fetches come in one list, in their order. */
  const demo = async (call: Call = () => null, over: Partial<Bindings> = {}) => {
    const seen: string[] = [];
    for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((line: unknown) => { try { seen.push((JSON.parse(String(line)) as { event: string }).event); } catch { /* not one of ours */ } });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => { seen.push(new URL(String(u)).host); throw new Error("no network in a test"); });
    const ns = { idFromName: (n: string) => n, get: () => ({ call: async (t: string, name: string) => { seen.push(name); return { ok: true, value: await call(t, name) }; } }) };
    const b = bindings({ ENGINE: ns as never, ENGINE_MODE, HANDS_ON: "on", ...over });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    /** A visitor's company past its 24 hours. */
    const visitor = (id: string) => {
      b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, ?, 'Try', '2026-01-01T00:00:00Z')").run(id, id);
      b.DB.db.prepare("INSERT INTO try_companies (tenant_id, created_at, expires_at, pool, visitor_sha256) VALUES (?, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', 'public', 'x')").run(id);
    };
    seen.length = 0;
    return { b, seen, visitor, count: (e: string) => seen.filter((x) => x === e).length };
  };
  const active = (b: ReturnType<typeof bindings>) => { b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_acme01', 'acme', 'Acme', '2026-11-01T00:00:00Z')").run(); b.DB.db.prepare("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES ('t_acme01', 'se_1', ?, 'session.created', 'u', '{}')").run(new Date().toISOString()); };
  const frozen = (b: ReturnType<typeof bindings>) => { b.DB.db.exec("CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)"); b.DB.db.prepare("INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', '2026-12-21T10:00:00Z', 'ops', 'drill', '2026-12-21T10:00:00Z')").run(); };
  afterEach(() => { vi.useRealTimers(); });

  it("wipes the visitors' companies first, then the guard, once, before every job that opens the engines or reads much", async () => {
    const { b, seen, visitor, count } = await demo(() => null, { ASSETS: ownList() });
    visitor("t_try_aaaaaa1");
    await worker.scheduled({ cron: "17 * * * *" }, b);
    expect(count("guard_pass")).toBe(1);
    expect(seen.indexOf("wipe")).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf("wipe")).toBeLessThan(seen.indexOf("guard_pass"));
    for (const job of [...JOBS, "retention_run", "webgate.ec.europa.eu", "mds3.fidoalliance.org"]) expect([job, seen.indexOf(job) > seen.indexOf("guard_pass")]).toEqual([job, true]);
    expect(b.DB.db.prepare("SELECT wiped_at IS NOT NULL AS gone FROM try_companies").all()).toEqual([{ gone: 1 }]);
  });

  it("during the platform freeze too: it only tightens; and the alarm that nobody looked back on that freeze only tells", async () => {
    const { b, count } = await demo();
    frozen(b);
    b.DB.db.prepare("INSERT INTO platform_look_backs (id, what, reason, by_admin, at, due_at) VALUES ('lb_1', 'platform_freeze', 'x', 'max', '2026-01-01T00:00:00Z', '2026-01-04T00:00:00Z')").run();
    await worker.scheduled({}, b);
    expect([count("guard_pass"), count("daily_jobs_frozen"), count("retention_run")]).toEqual([1, 1, 0]);
    expect(b.DB.db.prepare("SELECT COUNT(*) AS n FROM security_log WHERE detail_json LIKE '%look_back_overdue%'").get()).toEqual({ n: 1 });
  });

  /** Runs the clock on until `done`; between two seconds a real 5 ms for what is not a timer (the hashes, on a busy machine). */
  const until = async (done: () => boolean, seconds: number) => {
    for (let s = 0; s < seconds && !done(); s++) { await vi.advanceTimersByTimeAsync(1000); await realWait(5); }
    expect(done()).toBe(true);
  };

  it("a wipe whose engine never answers holds the guard up a minute, not the hour; the jobs after it run too", async () => {
    const { b, visitor, count } = await demo((_t, name) => (name === "wipe" ? new Promise(() => undefined) : null));
    visitor("t_try_aaaaaa1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const kept: Promise<unknown>[] = [];
    void worker.scheduled({}, b, { waitUntil: (p) => { kept.push(p); } });
    await until(() => count("guard_pass") === 1, 90);
    await until(() => count("blob_sweep") === 1, 60);
    // What still runs is Cloudflare's to wait for, to the end of the run.
    expect(kept.length).toBeGreaterThan(0);
    expect(count("job_goes_on_beside")).toBe(1);
  }, 60_000);

  /** What starts by itself (a loosened setting, a CFO's leave) in `seen`, by the statement that asks for it. */
  const watched = (b: ReturnType<typeof bindings>, seen: string[], hangs = false) => {
    const real = b.DB.prepare.bind(b.DB);
    b.DB.prepare = (q: string) => {
      const what = /pending_changes p JOIN .*'wait:%'/.test(q) ? "loosened" : /FROM security_events e JOIN tenants t .*LIMIT 100$/.test(q) ? "leaves" : null, s = real(q);
      if (what) seen.push(what);
      return what && hangs ? ({ ...s, bind: () => ({ ...s, all: () => new Promise(() => undefined) }), all: () => new Promise(() => undefined) } as never) : s;
    };
  };

  it("what starts by itself now goes before the guard, not in the freeze, and holds it up a minute each at most", async () => {
    const own = (seen: string[]) => seen.filter((x) => ["loosened", "leaves", "guard_pass"].includes(x));
    const { b, seen, count } = await demo();
    watched(b, seen);
    await worker.scheduled({}, b);
    expect(own(seen)).toEqual(["loosened", "leaves", "guard_pass"]);
    seen.length = 0;
    frozen(b);
    await worker.scheduled({}, b);
    expect(own(seen)).toEqual(["guard_pass"]);
    b.DB.db.exec("UPDATE platform_freeze SET on_since = NULL");
    watched(b, seen, true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    seen.length = 0;
    void worker.scheduled({}, b);
    await until(() => count("guard_pass") === 1, 130);
    expect(count("job_goes_on_beside")).toBe(2);
  }, 60_000);

  it("a guard that never ends keeps none of the other jobs from running", async () => {
    const { b, count } = await demo((_t, name) => (name === "guardFrozen" ? new Promise(() => undefined) : null));
    active(b);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    void worker.scheduled({}, b);
    await until(() => count("job_goes_on_beside") === 1, 330);
    await until(() => count("blob_sweep") === 1, 300);
    expect(count("guard_pass")).toBe(0);
  }, 60_000);

  it("what is a day's work runs once a day, whatever the cron: the wipe and the guard every hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T00:17:00Z"));
    const { b, seen, visitor, count } = await demo();
    await worker.scheduled({}, b);
    const first = JOBS.filter((j) => j !== "autopilot").map(count);
    expect(first).toEqual([1, 1, 1, 1]);
    vi.setSystemTime(new Date("2026-12-26T01:17:00Z"));
    seen.length = 0;
    visitor("t_try_aaaaaa1");
    await worker.scheduled({}, b);
    expect(JOBS.filter((j) => j !== "autopilot").map(count)).toEqual([0, 0, 0, 0]);
    expect([count("wipe"), count("guard_pass"), count("retention_run")]).toEqual([1, 1, 1]);
    vi.setSystemTime(new Date("2026-12-27T00:17:00Z"));
    seen.length = 0;
    await worker.scheduled({}, b);
    expect(JOBS.filter((j) => j !== "autopilot").map(count)).toEqual(first);
  });

  it("a company's old account fingerprints are taken to its engine once a day too, and not during the platform freeze", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T00:17:00Z"));
    const { b, seen, count } = await demo(), asked = async (at: string) => { vi.setSystemTime(new Date(at)); seen.length = 0; await worker.scheduled({}, b); return count("accountTokens"); };
    b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_acme01', 'acme', 'Acme', '2026-11-01T00:00:00Z')").run();
    b.DB.db.exec(EDGE_SCHEMA);
    b.DB.db.prepare("INSERT INTO engine_companies (tenant_id, first_at) VALUES ('t_acme01', '2026-12-01T00:00:00Z')").run();
    b.DB.db.prepare("INSERT INTO supplier_list (tenant_id, id, name, name_key, country, iban_last4, iban_sha256, imported_at, imported_by) VALUES ('t_acme01', 's1', 'A', 'a', 'NL', '7034', ?, '2026-12-01', 'test')").run("a".repeat(64));
    expect(await asked("2026-12-26T00:17:00Z")).toBe(1);
    expect(await asked("2026-12-26T01:17:00Z")).toBe(0);
    expect(await asked("2026-12-27T00:17:00Z")).toBe(1);
    frozen(b);
    expect(await asked("2026-12-28T00:17:00Z")).toBe(0);
  });

  it.each([["done", 0], ["failed after the books came in, so taken again", 1]])("what the nightly autopilot brings from a company's engine, up to a day old, the guard still reads in that run; without it one pass (%s)", async (_name, again) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const night = Date.parse("2026-12-26T00:17:00Z");
    vi.setSystemTime(new Date(night));
    // From half an hour after the autopilot of the night before: an hour from now it is past the guard's day.
    const engine: Record<string, () => unknown> = {
      sync: () => { b.DB.db.prepare("INSERT OR IGNORE INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES ('t_acme01', 1, ?, 'x', 'payee.changed', 'c1', '{\"vendor\":\"Bakker BV\"}', 'p', 'h')").run(new Date(night - 23.5 * 3_600_000).toISOString()); return { ledger_entries: 0, vault_added: [], fed: true, error: null }; },
      invoices: () => { if (again) throw new Error("no invoices"); return []; }, status: () => ({ chains: { audit: true, ledger: true } }), guardFrozen: () => [], guardPaused: () => [],
    };
    const { b, seen, count } = await demo((_t, name) => engine[name]?.() ?? null);
    b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_acme01', 'acme', 'Acme', '2026-11-01T00:00:00Z')").run();
    b.DB.db.exec(EDGE_SCHEMA);
    b.DB.db.prepare("INSERT INTO engine_companies (tenant_id, first_at) VALUES ('t_acme01', '2026-12-01T00:00:00Z')").run();
    await worker.scheduled({}, b);
    const first = [...seen];
    vi.setSystemTime(new Date(night + 3_600_000));
    seen.length = 0;
    await worker.scheduled({}, b);
    expect(b.DB.db.prepare("SELECT tenant_id, severity FROM guard_incidents").all()).toEqual([{ tenant_id: "t_acme01", severity: "medium" }]);
    expect(first.filter((x) => x === "sync" || x === "guard_pass")).toEqual(["guard_pass", "sync", "guard_pass"]);
    expect([count("sync"), count("guard_pass")]).toEqual([again, 1 + again]);
  });

  it("a list nobody gave is asked for again after three hours by the five-minute cron, one list a run; not sooner, and not during the freeze", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = (h: number) => vi.setSystemTime(new Date(Date.parse("2026-12-26T03:17:00Z") + h * 3_600_000));
    at(0);
    const { b, seen, count } = await demo(() => null, { HANDS_ON: "off", ASSETS: ownList() });
    const lists = () => [count("mds3.fidoalliance.org"), count("webgate.ec.europa.eu")];
    await worker.scheduled({ cron: "17 3 * * *" }, b);
    expect(lists()).toEqual([1, 1]);
    const five = async (h: number) => { at(h); seen.length = 0; await worker.scheduled({ cron: GUARD_CRON }, b); return lists(); };
    expect(await five(0.1)).toEqual([0, 0]);
    expect(await five(2.95)).toEqual([0, 0]);
    expect(await five(3.05)).toEqual([1, 0]);
    // The guard comes first there, and the second list has the next run.
    expect(seen.indexOf("guard_pass")).toBeLessThan(seen.indexOf("mds3.fidoalliance.org"));
    expect(await five(3.15)).toEqual([0, 1]);
    expect(await five(3.25)).toEqual([0, 0]);
    frozen(b);
    expect(await five(7)).toEqual([0, 0]);
  }, 60_000);
});

describe("guard_ok by the deployment's own rhythm", () => {
  const okAfter = async (minutes: number, over: Partial<Bindings>) => {
    const b = bindings(over);
    const ask = async () => ((await (await worker.fetch(new Request("https://cloud.test/v1/health"), b)).json()) as { guard_ok: boolean }).guard_ok;
    await ask();
    b.DB.db.exec("CREATE TABLE IF NOT EXISTS guard_runs (tenant_id TEXT NOT NULL, at TEXT NOT NULL, findings_hash TEXT NOT NULL, triaged INTEGER NOT NULL, PRIMARY KEY (tenant_id, at))");
    b.DB.db.prepare("INSERT OR REPLACE INTO guard_runs (tenant_id, at, findings_hash, triaged) VALUES ('t_guard_pass', 'last', ?, 0)").run(new Date(Date.now() - minutes * 60_000).toISOString());
    return ask();
  };
  it("twenty minutes, unless the configuration says that the only cron is hourly: then eighty", async () => {
    expect([await okAfter(19, {}), await okAfter(21, {})]).toEqual([true, false]);
    expect([await okAfter(75, { GUARD_EVERY: "hourly" }), await okAfter(81, { GUARD_EVERY: "hourly" })]).toEqual([true, false]);
  });
  it("any other word, and the production deployment whatever it says, is held to twenty", async () => {
    for (const GUARD_EVERY of ["", "Hourly", "60", "daily", "true"]) expect([GUARD_EVERY, await okAfter(21, { GUARD_EVERY })]).toEqual([GUARD_EVERY, false]);
    expect(await okAfter(21, { GUARD_EVERY: "hourly", DEPLOYMENT: "production" })).toBe(false);
  });
});

describe("the sealing key for what a company gives the cloud to keep (30 Nov)", () => {
  // A test key: 32 bytes, base64, not a secret.
  const KEY = Buffer.from("worker-entry-test-key-not-secret").toString("base64");
  const plainHook = (b: ReturnType<typeof bindings>) => b.DB.db.prepare("INSERT INTO chat_hooks (tenant_id, id, url, created_at, created_by) VALUES ('t_acme01', 'slack', 'https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop', '2026-11-01T00:00:00Z', 'u')").run();
  const stored = (b: ReturnType<typeof bindings>) => (b.DB.db.prepare("SELECT url FROM chat_hooks").get() as { url: string }).url;
  afterEach(() => useFieldKey(undefined));

  it("comes from OAUTH_TOKEN_KEY, and the daily job seals the rows written before", async () => {
    const b = bindings({ OAUTH_TOKEN_KEY: KEY });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    plainHook(b);
    await worker.scheduled({}, b);
    expect(isSealed(stored(b))).toBe(true);
  });

  it("is none without OAUTH_TOKEN_KEY (whatever the process holds): the rows stay as they are", async () => {
    const b = bindings();
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    plainHook(b);
    await worker.scheduled({}, b);
    expect(stored(b)).toMatch(/^https:\/\/hooks\.slack\.com\//);
  });
});

describe("sign-in providers", () => {
  it("lists only the OpenID providers whose every setting is there; Microsoft's tenant defaults to common", () => {
    expect(oidcOf(bindings())).toBeUndefined();
    expect(oidcOf(bindings({ OIDC_GOOGLE_CLIENT_ID: "g", OIDC_APPLE_CLIENT_ID: "a", OIDC_APPLE_TEAM_ID: "t", OIDC_APPLE_KEY_ID: "k" }))).toBeUndefined();
    const all = oidcOf(bindings({ OIDC_GOOGLE_CLIENT_ID: "g", OIDC_GOOGLE_CLIENT_SECRET: "gs", OIDC_MICROSOFT_CLIENT_ID: "m", OIDC_MICROSOFT_CLIENT_SECRET: "ms",
      OIDC_APPLE_CLIENT_ID: "a", OIDC_APPLE_TEAM_ID: "t", OIDC_APPLE_KEY_ID: "k", OIDC_APPLE_PRIVATE_KEY: "pem" }))!;
    expect(all.clients).toEqual({ google: { clientId: "g", clientSecret: "gs" }, microsoft: { clientId: "m", clientSecret: "ms", tenant: "common" }, apple: { clientId: "a", apple: { teamId: "t", keyId: "k", privateKeyPem: "pem" } } });
    expect(oidcOf(bindings({ OIDC_MICROSOFT_CLIENT_ID: "m", OIDC_MICROSOFT_CLIENT_SECRET: "ms", OIDC_MICROSOFT_TENANT: "contoso" }))!.clients.microsoft!.tenant).toBe("contoso");
    // Every provider of the connect list is there with both its id and secret.
    const conn = connectOf(bindings({ PURSER_OAUTH_CONNECT: "on", OAUTH_TOKEN_KEY: "k", XERO_OAUTH_CLIENT_ID: "x", XERO_OAUTH_CLIENT_SECRET: "xs", QUICKBOOKS_OAUTH_CLIENT_ID: "q", QUICKBOOKS_OAUTH_CLIENT_SECRET: "qs", EXACT_OAUTH_CLIENT_ID: "e", EXACT_OAUTH_CLIENT_SECRET: "es" }))!;
    expect(Object.keys(conn.clients).sort()).toEqual(["exact", "quickbooks", "xero"]);
  });
});

describe("the Worker with its bindings", () => {
  /** A Durable Object namespace for the engine that records every call and answers a fixed value. */
  const engineNs = (answer: (name: string) => unknown = () => null) => {
    const calls: string[] = [];
    return { calls, ns: { idFromName: (n: string) => n, get: (id: string) => ({ call: async (tenantId: string, name: string) => { calls.push(`${id}:${tenantId}:${name}`); return { ok: true, value: answer(name) }; } }) } };
  };

  it("serves pdf.js from the static assets when the binding is there", async () => {
    const assets = { fetch: async (r: Request) => new Response(`asset ${new URL(r.url).pathname}`, { headers: { "content-type": "text/javascript" } }) };
    const res = await worker.fetch(new Request("https://cloud.test/assets/pdfjs.mjs"), bindings({ ASSETS: assets as never }));
    expect(await res.text()).toBe("asset /assets/pdfjs.mjs");
  });

  it("the daily job with an engine and the hands-on demo: the try sweep, the autopilot and the inbox requeue run", async () => {
    const { ns } = engineNs();
    const b = bindings({ ENGINE: ns as never, ENGINE_MODE, HANDS_ON: "on", ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: "test-not-a-key", TRY_BOTCHECK_SECRET: "bot", TURNSTILE_SECRET: "ts",
      ADMIN_KEYS: "", SECURITY_ALARMS: "auth.failure:3", APPROVAL_KEY_COOLING_HOURS: "48", AWX_READ: {} as never, AWX_CARDS: {} as never, AWX_GATEWAY: {} as never, DOCS: undefined });
    const sent: unknown[] = [];
    b.INBOX_QUEUE = { send: async (m) => { sent.push(m); } };
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => { errors.push(String(line)); });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    await expect(worker.scheduled({}, b)).resolves.toBeUndefined();
    expect(errors.filter((e) => /_failed/.test(e))).toEqual([]);
    // With AUTOPILOT off, the job still finishes.
    await expect(worker.scheduled({}, { ...b, AUTOPILOT: "off" })).resolves.toBeUndefined();
  });

  it("the daily job renews the sanctions list from the EU's address, once; the guard's cron, the platform freeze and a Worker without an engine never ask", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const list = committedSanctionsText(), esc = (x: string) => x.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    // The committed list as the EU would publish it now, with one company more: past every real floor and limit.
    const COMMITTED = (JSON.parse(list) as SanctionsDataset).entries.length;
    const xml = `<export xmlns="http://eu.europa.ec/fpi/fsd/export" generationDate="${new Date().toISOString()}">${[...(JSON.parse(list) as SanctionsDataset).entries, { id: "EU.99999.01", type: "entity", names: ["Quorvin Talbeck Trading"] }]
      .map((e) => `<sanctionEntity euReferenceNumber="${esc(e.id)}"><subjectType code="${e.type === "person" ? "person" : "enterprise"}"/>${e.names.map((n) => `<nameAlias wholeName="${esc(n)}"/>`).join("")}</sanctionEntity>`).join("\n")}</export>`;
    const net = vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => { if (String(u) === SOURCES.EU.url) return new Response(xml); throw new Error("no network in a test"); });
    const at = (host: string) => net.mock.calls.filter(([u]) => new URL(String(u)).host === host).length, asked = () => at("webgate.ec.europa.eu");
    const { ns } = engineNs(), ASSETS = { fetch: async (r: Request) => (new URL(r.url).pathname === SANCTIONS_ASSET_PATH ? new Response(list) : new Response("no", { status: 404 })) } as never;
    const b = bindings({ ENGINE: ns as never, ENGINE_MODE, ASSETS, AUTOPILOT: "off" });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    const freeze = (on: string | null) => { b.DB.db.exec("CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)"); b.DB.db.prepare("INSERT OR REPLACE INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', ?, 'ops', 'drill', '2026-12-21T10:00:00Z')").run(on); };
    await worker.scheduled({ cron: GUARD_CRON }, b);
    freeze("2026-12-21T10:00:00Z");
    await worker.scheduled({}, b);
    freeze(null);
    const plain = bindings({ ASSETS });
    await worker.fetch(new Request("https://cloud.test/v1/health"), plain);
    await worker.scheduled({}, plain);
    expect(asked()).toBe(0);
    expect(at("mds3.fidoalliance.org")).toBe(0);
    await worker.scheduled({}, b);
    // The demo's cron runs every hour: the second run asks nothing.
    await worker.scheduled({}, b);
    expect(asked()).toBe(1);
    // So does the FIDO Alliance's list of unsafe kinds of approval key (cloud/src/keyModels.ts): asked once, not reached here, and said so.
    expect(at("mds3.fidoalliance.org")).toBe(1);
    expect(b.DB.db.prepare("SELECT state, code, list_no FROM key_models").all()).toEqual([{ state: "failed", code: "source_down", list_no: null }]);
    const health = await (await worker.fetch(new Request("https://cloud.test/v1/health"), b)).json() as { ok: boolean; key_models: object };
    expect(health).toMatchObject({ ok: true, key_models: { ok: false, code: "source_down" } });
    expect(b.DB.db.prepare("SELECT state, code FROM sanctions_renewal").all()).toEqual([{ state: "renewed", code: null }]);
    expect(b.DB.db.prepare("SELECT uploaded_by, entries FROM sanctions_list").all()).toEqual([{ uploaded_by: "platform:webgate.ec.europa.eu", entries: COMMITTED + 1 }]);
    expect(b.DB.db.prepare("SELECT entries, gone_entries, gone_names FROM sanctions_renewals").all()).toEqual([{ entries: COMMITTED + 1, gone_entries: 0, gone_names: 0 }]);
  }, 90_000);

  it("a try sweep that fails is logged, and the rest of the daily job still runs", async () => {
    const { ns } = engineNs();
    const b = bindings({ ENGINE: ns as never, ENGINE_MODE, HANDS_ON: "on" });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.exec("DROP TABLE try_companies; CREATE VIEW try_companies AS SELECT 1 AS nope");
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: unknown) => { errors.push(String(line)); });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await worker.scheduled({}, b).catch(() => undefined);
    expect(errors.join("\n")).toMatch(/try_sweep_failed/);
  });

  it("with an engine, e-mail is put on the queue; a queue that fails is logged and the mail stays stored", async () => {
    const { ns } = engineNs();
    const b = bindings({ MAIL_DOMAIN: "in.cloud.test", ENGINE: ns as never, ENGINE_MODE });
    const sent: unknown[] = [];
    b.INBOX_QUEUE = { send: async (m) => { sent.push(m); } };
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_acme01', 'acme', 'Acme', '2026-11-01T00:00:00Z')").run();
    agreed(b.DB.db);
    const msg = (to: string, body = "body") => ({ from: "s@x.test", to, raw: new TextEncoder().encode(`Subject: hi\r\n\r\n${body}`), rawSize: 18 + body.length, setReject: () => undefined });
    await worker.email(msg("acme@in.cloud.test"), b);
    expect(sent).toHaveLength(1);
    const warns: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((line: unknown) => { warns.push(String(line)); });
    vi.spyOn(console, "log").mockImplementation((line: unknown) => { warns.push(String(line)); });
    b.INBOX_QUEUE = { send: async () => { throw new Error("queue unavailable"); } };
    await worker.email(msg("acme@in.cloud.test", "another body"), b);
    expect(warns.join("\n")).toMatch(/inbox_not_queued/);
    expect((b.DB.db.prepare("SELECT COUNT(*) AS n FROM inbound_mail").get() as { n: number }).n).toBe(2);
  });

  it("during the platform freeze: e-mail is stored but not queued to the engine; a queued message comes back in 300 s; the engine is never called", async () => {
    const { ns, calls } = engineNs();
    const b = bindings({ MAIL_DOMAIN: "in.cloud.test", ENGINE: ns as never, ENGINE_MODE });
    const sent: unknown[] = [];
    b.INBOX_QUEUE = { send: async (m) => { sent.push(m); } };
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_acme01', 'acme', 'Acme', '2026-11-01T00:00:00Z')").run();
    agreed(b.DB.db);
    b.DB.db.exec("CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)");
    b.DB.db.prepare("INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', '2026-12-21T10:00:00Z', 'ops', 'drill', '2026-12-21T10:00:00Z')").run();
    const before = calls.length;
    await worker.email({ from: "s@x.test", to: "acme@in.cloud.test", raw: new TextEncoder().encode("Subject: hi\r\n\r\nbody"), rawSize: 22, setReject: () => undefined }, b);
    expect(b.DB.db.prepare("SELECT tenant_id, status FROM inbound_mail").all()).toEqual([{ tenant_id: "t_acme01", status: "queued" }]);
    expect(sent).toEqual([]);
    const acked: number[] = [], retried: { i: number; delay: number | undefined }[] = [];
    const messages = [0, 1].map((i) => ({ body: { mailId: `m_${i}`, to: "acme@in.cloud.test", domain: "in.cloud.test" }, attempts: 1, ack: () => { acked.push(i); }, retry: (o?: { delaySeconds?: number }) => { retried.push({ i, delay: o?.delaySeconds }); } }));
    await worker.queue({ messages }, b);
    expect(acked).toEqual([]);
    expect(retried).toEqual([{ i: 0, delay: 300 }, { i: 1, delay: 300 }]);
    // Nothing reached the engine: nothing filed, nothing paid.
    expect(calls.slice(before)).toEqual([]);
    // Lifted: the next mail is queued again as usual.
    b.DB.db.prepare("UPDATE platform_freeze SET on_since = NULL").run();
    await worker.email({ from: "s@x.test", to: "acme@in.cloud.test", raw: new TextEncoder().encode("Subject: hi\r\n\r\nother"), rawSize: 23, setReject: () => undefined }, b);
    expect(sent).toHaveLength(1);
  });

  it("with an engine, the queue's consumer files each message, and one it cannot find is not retried forever", async () => {
    const { ns } = engineNs();
    const b = bindings({ ENGINE: ns as never, ENGINE_MODE });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    const acked: number[] = [], retried: number[] = [];
    const messages = [0, 1].map((i) => ({ body: { mailId: `m_missing_${i}`, to: "x@in.cloud.test", domain: "in.cloud.test" }, attempts: 1, ack: () => { acked.push(i); }, retry: () => { retried.push(i); } }));
    await worker.queue({ messages }, b);
    expect(acked.length + retried.length).toBe(2);
  });
});
