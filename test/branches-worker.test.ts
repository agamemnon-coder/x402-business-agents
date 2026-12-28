// The cloud Worker's wiring and its scheduled jobs (cloud/src/worker.ts): a setting that is half there or malformed
// leaves its feature off (never a weaker one), and one scheduled job that fails is logged, its words cut short, and
// keeps no other from running, on the five-minute cron and on the daily one, frozen or not.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudEnv } from "../cloud/src/app.js";
import type { D1Like } from "../cloud/src/store.js";

/** What the replaced jobs do in a test: the calls made, and the ones that fail. */
const jobs = vi.hoisted(() => {
  const calls: string[] = [], answers: Record<string, unknown> = {}, args: Record<string, unknown[]> = {};
  let failing: string | null = null;
  const envs: unknown[] = [];
  return {
    calls, answers, args, envs, fail: (words: string | null) => { failing = words; },
    job: (name: string, answer: unknown) => async (...a: unknown[]) => { calls.push(name); args[name] = a; if (failing !== null) throw new Error(failing); return answers[name] ?? answer; },
  };
});
vi.mock("../cloud/src/guard.js", async (o) => ({ ...(await o<object>()), guardCron: jobs.job("guard", { tenants: 0, canary: null, drift: [], report: { tenants: [], note: "" } }) }));
vi.mock("../cloud/src/recovery.js", async (o) => ({ ...(await o<object>()), retryRecoveryRevocations: jobs.job("revocations", { tried: 0, revoked: 0 }) }));
vi.mock("../cloud/src/closing.js", async (o) => ({ ...(await o<object>()), dropClosedKeys: jobs.job("closedKeys", { tried: 0, done: 0 }) }));
vi.mock("../cloud/src/logShip.js", async (o) => ({ ...(await o<object>()), shipSecurityLog: jobs.job("ship", {}) }));
vi.mock("../cloud/src/pilotProgram.js", async (o) => ({ ...(await o<object>()), runPilotDrip: jobs.job("drip", { companies: 0, released: 0 }) }));
vi.mock("../cloud/src/pilotEnd.js", async (o) => ({ ...(await o<object>()), runPilotEnds: jobs.job("pilotEnds", { told: 0, closed: 0, confirmed: 0 }) }));
vi.mock("../cloud/src/securityCheckpoints.js", async (o) => ({ ...(await o<object>()), runSecurityCheckpoints: jobs.job("checkpoints", { made: 0, failed: 0 }) }));
vi.mock("../cloud/src/storeSweep.js", async (o) => ({ ...(await o<object>()), sweepCloudLogs: jobs.job("storeSweep", { tables: [], rows: 0, capped: [], findings: [] }) }));
vi.mock("../cloud/src/blobSweep.js", async (o) => ({ ...(await o<object>()), sweepCloudBlobs: jobs.job("blobSweep", { objects: 0, read: 0, partial: false, window: null, holding: {}, findings: [] }) }));
vi.mock("../cloud/src/evidenceSink.js", async (o) => ({ ...(await o<object>()), forwardAllEvidence: jobs.job("evidence", { failed: 0 }) }));
// The requests' own handler, only for the wiring tests: it keeps the environment it was given.
vi.mock("../cloud/src/app.js", async (o) => ({ ...(await o<object>()), handle: async (_req: Request, env: unknown) => { jobs.envs.push(env); return new Response("ok"); } }));

const { default: worker, connectOf, oidcOf, integrityOf } = await import("../cloud/src/worker.js");
const { ENGINE_MODE } = await import("../cloud/src/engine/client.js");
const { GUARD_CRON } = await import("../cloud/src/guard.js");
type Bindings = Parameters<typeof worker.fetch>[1];

type V = string | number | null;
/** D1's interface over better-sqlite3. */
function d1(db = new Database(":memory:")): D1Like & { db: Database.Database } {
  const stmt = (sql: string, params: V[] = []) => ({
    sql, params, bind: (...v: V[]) => stmt(sql, v),
    all: async () => ({ results: db.prepare(sql).all(...params) }),
    first: async () => db.prepare(sql).get(...params) ?? null,
    run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
  });
  return {
    db, prepare: (sql: string) => stmt(sql),
    batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; },
    exec: async (sql: string) => { db.exec(sql); return {}; },
  } as unknown as D1Like & { db: Database.Database };
}
const bindings = (over: Partial<Bindings> = {}) => ({ DB: d1(), SESSION_SECRET: "s".repeat(48), ADMIN_TOKEN_SHA256: "0".repeat(64), RP_ID: "cloud.test", ORIGIN: "https://cloud.test", ...over }) as Bindings & { DB: ReturnType<typeof d1> };
const engine = { ENGINE: { idFromName: (n: string) => n, get: () => ({ call: async () => ({ ok: true, value: null }) }) } as never, ENGINE_MODE };

/** The lines logged, by level. */
let lines: { level: string; event: string; [k: string]: unknown }[];
beforeEach(() => {
  lines = [];
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((l: unknown) => { try { lines.push(JSON.parse(String(l)) as (typeof lines)[number]); } catch { /* not a log line */ } });
  jobs.calls.length = 0; jobs.envs.length = 0; jobs.fail(null);
  for (const k of Object.keys(jobs.answers)) delete jobs.answers[k];
});
afterEach(() => { vi.restoreAllMocks(); });
const logged = (event: string) => lines.filter((l) => l.event === event);

/** The environment a request gets with these bindings. */
async function envWith(over: Partial<Bindings> = {}): Promise<CloudEnv> {
  await worker.fetch(new Request("https://cloud.test/x"), bindings({ STATS: "off", ...over }));
  return jobs.envs.at(-1) as CloudEnv;
}

describe("a setting that is half there or malformed", () => {
  it("cooling and activation hours that are not a plain number are left out, so the stricter default holds", async () => {
    for (const bad of ["", "-1", "1.5", "0x0", "24h", " 0", "99999"]) {
      const env = await envWith({ APPROVAL_KEY_COOLING_HOURS: bad, ALERT_TARGET_DELAY_HOURS: bad });
      expect(env.approvalKeyCoolingHours, bad).toBeUndefined();
      expect(env.targetActivationHours, bad).toBeUndefined();
    }
    expect(await envWith({ APPROVAL_KEY_COOLING_HOURS: "48", ALERT_TARGET_DELAY_HOURS: "12" })).toMatchObject({ approvalKeyCoolingHours: 48, targetActivationHours: 12 });
  });

  it("a previous session secret that is too short signs nobody in", async () => {
    expect((await envWith({ SESSION_SECRET_PREVIOUS: "short" })).sessionSecretPrevious).toBeUndefined();
    expect((await envWith({ SESSION_SECRET_PREVIOUS: "p".repeat(32) })).sessionSecretPrevious).toBe("p".repeat(32));
  });

  it("the mail route needs its token, zone and domain; the operator's topic its address", async () => {
    const all = { MAIL_ROUTE_TOKEN: "test-token", MAIL_ZONE_ID: "zone", MAIL_DOMAIN: "in.cloud.test" };
    for (const k of Object.keys(all)) expect((await envWith({ ...all, [k]: undefined })).mailRoute, k).toBeUndefined();
    expect((await envWith(all)).mailRoute).toEqual({ token: "test-token", zoneId: "zone", domain: "in.cloud.test", worker: "purser-cloud" });
    expect((await envWith({ OPERATOR_NTFY_TOKEN: "test-token" })).operatorNtfy).toBeUndefined();
    expect((await envWith({ OPERATOR_NTFY_URL: "https://ntfy.example/x" })).operatorNtfy).toEqual({ url: "https://ntfy.example/x" });
  });

  it("the hands-on demo and the engine run only with both the binding and the test-money mode", async () => {
    for (const over of [{ HANDS_ON: "on" }, { ...engine, ENGINE_MODE: "live", HANDS_ON: "on" }, { ENGINE_MODE, HANDS_ON: "on" }]) {
      const env = await envWith(over);
      expect([env.engine, env.tryIt, env.negotiateClaude]).toEqual([undefined, undefined, undefined]);
    }
    expect((await envWith(engine)).tryIt).toBeUndefined();
    const on = await envWith({ ...engine, HANDS_ON: "on", ENGINE_CLAUDE: "on", PILOT_TICKET_KEY: "t".repeat(32), PILOT_SHARE_KEY: "s".repeat(32) });
    expect(on.tryIt).toEqual({ claude: false, pilotTicketKey: "t".repeat(32), pilotShareKey: "s".repeat(32) });
    // Claude switched on with no key asks no model, and says what is missing.
    expect(on.askModel).toBeUndefined();
    expect(on.pilotClaude).toEqual({ engine_claude: true, key: false });
  });

  it("only a production deployment shows no samples; admins need a passkey on every deployment, however it is spelled", async () => {
    expect(await envWith({ DEPLOYMENT: "production" })).toMatchObject({ noSamples: true, adminPasskeys: "required" });
    const other = await envWith({ DEPLOYMENT: "prod" });
    expect(other.adminPasskeys).toBe("required"); expect(other.noSamples).toBeUndefined();
  });

  it("every secret an answer could leak is on the list that keeps it out, the Bedrock key too", async () => {
    const env = await envWith({ KIT11_ANTHROPIC_API_KEY: "test-not-a-key", AWS_BEARER_TOKEN_BEDROCK: "test-not-a-token", GUARD_TRIAGE: "off", GUARD_MODEL: "m" });
    expect(env.askSecrets).toEqual(["s".repeat(48), "test-not-a-key", "test-not-a-token"]);
    expect(env.guard).toEqual({ model: "m", triage: false, hourly: false });
    // The key alone does not let the engine or the chat call Claude.
    expect(env.askModel).toBeUndefined();
  });

  it("a font the site cannot serve is a 404 when this Worker has no files of its own", async () => {
    const env = await envWith({ SITE: { fetch: async () => { throw new Error("down"); } } });
    expect((await env.asset!("/assets/inter.woff2"))!.status).toBe(404);
    expect((await env.asset!("/assets/other.js"))!.status).toBe(404);
    const refused = await envWith({ SITE: { fetch: async () => new Response("no", { status: 503 }) } });
    expect((await refused.asset!("/assets/inter.woff2"))!.status).toBe(503);
  });

  it("Microsoft signs in with its certificate, not the secret, once both parts of it are there", () => {
    const ms = { OIDC_MICROSOFT_CLIENT_ID: "m", OIDC_MICROSOFT_CLIENT_SECRET: "secret", OIDC_MICROSOFT_CERT_THUMBPRINT_S256: "thumb" };
    expect(oidcOf(bindings(ms))!.clients.microsoft).toEqual({ clientId: "m", clientSecret: "secret", tenant: "common" });
    const cert = oidcOf(bindings({ ...ms, OIDC_MICROSOFT_CERT_KEY: "pem", OIDC_MICROSOFT_TENANT: "organizations" }))!.clients.microsoft;
    expect(cert).toEqual({ clientId: "m", certificate: { thumbprintS256: "thumb", privateKeyPem: "pem" }, tenant: "organizations" });
    expect(Object.keys(oidcOf(bindings({ OIDC_GITHUB_CLIENT_ID: "g", OIDC_GITHUB_CLIENT_SECRET: "gs" }))!.clients)).toEqual(["github"]);
  });

  it("the OAuth connections carry the key before a rotation and the webhook secret only when set", () => {
    const base = { PURSER_OAUTH_CONNECT: "on", OAUTH_TOKEN_KEY: "k", ORIGIN: "https://cloud.test/" };
    const plain = connectOf(bindings(base))!;
    expect(plain).not.toHaveProperty("tokenKeyPrevious");
    expect(plain).not.toHaveProperty("airwallexWebhookSecret");
    const all = connectOf(bindings({ ...base, OAUTH_TOKEN_KEY_PREVIOUS: "k0", AIRWALLEX_PARTNER_WEBHOOK_SECRET: "test-secret", AIRWALLEX_OAUTH_CLIENT_ID: "a", AIRWALLEX_OAUTH_CLIENT_SECRET: "as" }))!;
    expect(all).toMatchObject({ tokenKeyPrevious: "k0", airwallexWebhookSecret: "test-secret", clients: { airwallex: { redirectUri: "https://cloud.test/v1/connect/airwallex/callback" } } });
  });

  it("integrity keys missing where the engine runs are named in the log, once, never with a value", () => {
    const b = bindings({ ...engine, PURSER_ENROLMENT_SEAL_KEY: "test-seal-value" });
    expect(integrityOf(b).ok).toBe(false);
    integrityOf(b);
    expect(logged("integrity_keys_unset").length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(lines)).not.toContain("test-seal-value");
  });
});

const LONG = "x".repeat(2000);
const FIVE = ["guard", "revocations", "closedKeys", "ship"];
const freeze = (b: ReturnType<typeof bindings>) => {
  b.DB.db.exec("CREATE TABLE IF NOT EXISTS platform_freeze (id TEXT PRIMARY KEY CHECK (id = 'freeze'), on_since TEXT, by TEXT, reason TEXT, updated_at TEXT NOT NULL)");
  b.DB.db.prepare("INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', '2026-12-21T10:00:00Z', 'ops', 'drill', '2026-12-21T10:00:00Z')").run();
};

describe("the five-minute cron", () => {
  it("runs its five jobs and none of the daily ones; each that fails is logged and the next still runs", async () => {
    jobs.fail(LONG);
    await worker.scheduled({ cron: GUARD_CRON }, bindings(engine));
    expect(jobs.calls).toEqual([...FIVE, "drip"]);
    for (const e of ["guard_failed", "recovery_revocations_failed", "closing_keys_failed", "log_shipping_failed", "pilot_drip_failed"]) {
      expect(logged(e), e).toHaveLength(1);
      expect(logged(e)[0]!.level, e).toBe("error");
      expect(String(logged(e)[0]!.error).length, e).toBeLessThanOrEqual(300);
    }
  });

  it("during the platform freeze it still guards, revokes and ships, and drips nothing", async () => {
    const b = bindings(engine);
    freeze(b);
    await worker.scheduled({ cron: GUARD_CRON }, b);
    expect(jobs.calls).toEqual(FIVE);
  });

  it("drips nothing where no engine runs", async () => {
    await worker.scheduled({ cron: GUARD_CRON }, bindings());
    expect(jobs.calls).toEqual(FIVE);
  });

  it("a revocation still open, or a drift the guard found, is an error; all done is not", async () => {
    jobs.answers.revocations = { tried: 2, revoked: 1 };
    jobs.answers.closedKeys = { tried: 1, done: 0 };
    jobs.answers.drip = { companies: 1, released: 3 };
    jobs.answers.guard = { tenants: 1, canary: { detected: true }, drift: ["d"], report: { tenants: [{ done: [1, 2], proposals: [1] }], note: "" } };
    await worker.scheduled({ cron: GUARD_CRON }, bindings(engine));
    expect(logged("recovery_revocations_retried")[0]).toMatchObject({ level: "error", tried: 2, revoked: 1 });
    expect(logged("closing_keys_retried")[0]!.level).toBe("error");
    expect(logged("guard_pass")[0]).toMatchObject({ level: "error", acted: 2, proposals: 1, canary: true, drift: 1 });
    expect(logged("pilot_drip")[0]).toMatchObject({ companies: 1, released: 3 });
    lines.length = 0;
    jobs.answers.revocations = { tried: 2, revoked: 2 };
    jobs.answers.closedKeys = { tried: 1, done: 1 };
    await worker.scheduled({ cron: GUARD_CRON }, bindings(engine));
    expect([logged("recovery_revocations_retried")[0]!.level, logged("closing_keys_retried")[0]!.level]).toEqual(["info", "info"]);
  });

  it("asks a model for triage only with a key and triage left on", async () => {
    const model = async (over: Partial<Bindings>) => { await worker.scheduled({ cron: GUARD_CRON }, bindings(over)); return (jobs.args.guard![0] as { askModel: unknown }).askModel; };
    expect(await model({})).toBeNull();
    expect(await model({ KIT11_ANTHROPIC_API_KEY: "test-not-a-key", GUARD_TRIAGE: "off" })).toBeNull();
    expect(await model({ KIT11_ANTHROPIC_API_KEY: "test-not-a-key" })).not.toBeNull();
  });
});

describe("the daily job", () => {
  it("with every replaced job failing, the guard and the last sweep still run and the day's counters are written", async () => {
    jobs.fail(LONG);
    const b = bindings(engine);
    await expect(worker.scheduled({ cron: "0 3 * * *" }, b)).resolves.toBeUndefined();
    expect(jobs.calls).toEqual(["guard", "drip", "revocations", "closedKeys", "ship", "pilotEnds", "checkpoints", "storeSweep", "evidence", "blobSweep"]);
    for (const e of ["pilot_ends_failed", "security_checkpoints_failed", "store_sweep_failed", "evidence_forward_failed", "blob_sweep_failed"]) expect(logged(e), e).toHaveLength(1);
    expect(lines.filter((l) => typeof l.error === "string" && l.error.length > 300)).toEqual([]);
  });

  it("a finding of a sweep, a failed checkpoint and unsent evidence are said as such, at most twenty findings listed", async () => {
    const found = Array.from({ length: 30 }, (_, i) => ({ where: `t${i}`, kind: "key" }));
    jobs.answers.storeSweep = { tables: ["a"], rows: 1, capped: [], findings: found };
    jobs.answers.blobSweep = { objects: 1, read: 1, partial: true, window: null, holding: {}, findings: found };
    jobs.answers.checkpoints = { made: 1, failed: 1 };
    jobs.answers.evidence = { failed: 1 };
    jobs.answers.pilotEnds = { told: 1, closed: 0, confirmed: 0 };
    await worker.scheduled({}, bindings(engine));
    for (const e of ["store_sweep", "blob_sweep"]) expect(logged(e)[0], e).toMatchObject({ level: "error", findings: 30 });
    expect((logged("store_sweep")[0]!.first as unknown[]).length).toBeLessThanOrEqual(20);
    expect([logged("security_checkpoints")[0]!.level, logged("evidence_forwarded")[0]!.level, logged("pilot_ends")[0]!.level]).toEqual(["warn", "warn", "info"]);
  });

  it("during the platform freeze only what tightens runs, and the log says the rest waits", async () => {
    const b = bindings(engine);
    freeze(b);
    await worker.scheduled({}, b);
    expect(jobs.calls).toEqual(["guard", "revocations", "closedKeys", "ship"]);
    expect(logged("daily_jobs_frozen")).toHaveLength(1);
  });
});
