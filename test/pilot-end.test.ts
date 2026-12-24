// The end of a pilot (cloud/src/pilotEnd.ts), the company's own hundred kept apart from practice (cloud/src/pilot.ts),
// and Claude's reads kept for its own invoices (cloud/src/pilotReads.ts): told on day 25 and day 30, once each and again
// after an extension; closed two weeks after it was told, unless extended, under a legal hold or not told; deleted after
// the grace period, with a receipt that names nobody; another company untouched.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { INTAKE_CHANNELS, PRACTICE_QUOTA, reserveIntake, setCompanyMode } from "../cloud/src/pilot.js";
import { CLOSE_DAYS, closesOn, runPilotEnds, WARN_DAYS, type PilotEndEnv } from "../cloud/src/pilotEnd.js";
import { claimRead, claudeReadsView, OWN_RESERVED, PILOT_CLAUDE_READS } from "../cloud/src/pilotReads.js";
import { extendPilotWindow, OWN_CHANNELS, pilotWindow } from "../cloud/src/pilotWindow.js";
import { OFFBOARD_GRACE_DAYS, purgeExpired } from "../cloud/src/privacy.js";
import { sourcesOf } from "../cloud/src/sources/providers.js";
import { finishSource, startSource } from "../cloud/src/sources/store.js";
import { FakeProviders } from "./fakes/billSources.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DAY = 86_400_000;
let c: TestCloud, p: TestTenant, other: TestTenant, t0: number;
let mails: { to: string; subject: string; text: string }[], posts: { url: string; body: string }[], forgot: string[];
const at = (days: number) => (c.clock.now = new Date(t0 + days * DAY));
const env = (): PilotEndEnv => ({ sql: c.env.sql, origin: c.env.origin, retryDelayMs: 0,
  outbound: async (url, init) => { posts.push({ url, body: String(init.body) }); return new Response("{}", { status: 200 }); },
  alerts: { email: { name: "fake", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } },
  engine: ((id: string) => ({ forgetPasskey: async (u: string) => { forgot.push(`${id}:${u}`); return { revoked: 0 }; } })) as unknown as PilotEndEnv["engine"] });
const run = (days: number) => runPilotEnds(env(), at(days));
const kinds = async (id = p.id) => (await c.env.sql.all<{ kind: string }>("SELECT kind FROM security_events WHERE tenant_id = ? AND kind LIKE 'pilot.%' ORDER BY at", [id])).map((r) => r.kind);
const endRow = () => c.env.sql.first<{ receipt: string; closed_at: string | null; delete_after: string | null; deleted_at: string | null }>("SELECT * FROM pilot_end WHERE tenant_id = ?", [p.id]);

beforeEach(async () => {
  c = testCloud();
  p = await c.tenant("pilot-co", { pilot: true });
  other = await c.tenant("plain-co");
  t0 = c.clock.now.getTime();
  mails = []; posts = []; forgot = [];
  await c.env.sql.run("UPDATE users SET email = 'owner@pilot.example' WHERE tenant_id = ?", [p.id]);
  await c.env.sql.run("UPDATE tenants SET language = 'en' WHERE id = ?", [p.id]);
  expect((await pilotWindow(c.env.sql, p.id, c.clock.now))!.days_left).toBe(30);
});
afterEach(() => c.close());

describe("the notices", () => {
  it("nothing before day 25; then once at day 25 and once at day 30, to every owner and every alert target", async () => {
    await c.req("POST", "/v1/alerts/targets", { key: p.session, body: { channel: "slack", target: "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop" } });
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) SELECT ?, 'at_ntfy', 'ntfy', 'https://ntfy.sh/pilot-co-topic', ?, 'x'", [p.id, c.clock.now.toISOString()]);
    expect(await run(24.9)).toMatchObject({ told: 0 });
    expect(mails).toEqual([]);
    expect(await run(25)).toMatchObject({ told: 1, closed: 0 });
    expect(await run(26)).toMatchObject({ told: 0 });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "owner@pilot.example", subject: "[Purser] Your Purser pilot ends soon" });
    expect(mails[0]!.text).toMatch(/^Your Purser pilot ends on 2026-12-08\. Until then nothing changes\./);
    expect(posts.some((x) => x.url.includes("ntfy.sh"))).toBe(true);
    expect(await run(30)).toMatchObject({ told: 1, closed: 0 });
    expect(await run(31)).toMatchObject({ told: 0, closed: 0 });
    expect(await kinds()).toEqual(["pilot.ending", "pilot.ended"]);
    expect(mails[1]!.text).toContain(`Purser closes your company on ${closesOn(new Date(t0 + 30 * DAY).toISOString(), new Date(t0 + 30 * DAY).toISOString())} and deletes its data 30 days later`);
    expect(mails[1]!.text).toContain(`${c.env.origin}/#/deleted?r=${(await endRow())!.receipt}`);
    expect(await kinds(other.id)).toEqual([]);
  });

  it("without an e-mail provider or a webhook the company's own log and the portal still say it", async () => {
    await runPilotEnds({ sql: c.env.sql, origin: c.env.origin }, at(25));
    expect(await kinds()).toEqual(["pilot.ending"]);
    expect((await c.req("GET", "/v1/pilot/summary", { key: p.session })).status).toBe(401); // 25 days on: signed out
    expect(await c.env.sql.first("SELECT told_ended_at FROM pilot_end WHERE tenant_id = ?", [p.id])).toEqual({ told_ended_at: null });
  });

  it("an extension starts them again for the new end, and an old end closes nothing", async () => {
    await run(25); await run(30);
    await extendPilotWindow(c.env.sql, p.id, { days: 30, invoices: 0 }, "platform:x", at(31));
    expect(await run(45)).toMatchObject({ told: 0, closed: 0 });
    expect(await run(56.5)).toMatchObject({ told: 1, closed: 0 });
    expect(await kinds()).toEqual(["pilot.ending", "pilot.ended", "pilot.ending"]);
  });
});

describe("the close", () => {
  it("a connected folder goes with it, and its access is ended at the provider, unless another company's connection stands on it", async () => {
    const f = new FakeProviders(), sources = { ...sourcesOf({ ORIGIN: "https://cloud.test", OAUTH_TOKEN_KEY: Buffer.alloc(32, 7).toString("base64"), PURSER_BILL_SOURCES: "gdrive,dropbox", SOURCES_GOOGLE_CLIENT_ID: "g", SOURCES_GOOGLE_CLIENT_SECRET: "not-a-secret", SOURCES_DROPBOX_CLIENT_ID: "d", SOURCES_DROPBOX_CLIENT_SECRET: "not-a-secret" })!, fetch: f.fetch };
    const connect = async (t: TestTenant, provider: "gdrive" | "dropbox") => finishSource(c.env.sql, t.id, t.owner, provider, sources, f.consent((await startSource(c.env.sql, t.id, t.owner, provider, sources, c.clock.now)).url), c.clock.now);
    await connect(p, "gdrive"); await connect(p, "dropbox"); await connect(other, "gdrive");
    await run(25); await run(30);
    expect(await runPilotEnds({ ...env(), sources }, at(30 + CLOSE_DAYS))).toMatchObject({ closed: 1 });
    // Dropbox's: Google's would end the other company's too.
    expect(f.revoked).toHaveLength(1);
    expect(f.calls.filter((x) => /revoke$/.test(x.url)).map((x) => new URL(x.url).host)).toEqual(["api.dropboxapi.com"]);
    expect(await c.env.sql.all("SELECT tenant_id, provider FROM bill_sources", [])).toEqual([{ tenant_id: other.id, provider: "gdrive" }]);
  });

  it(`${CLOSE_DAYS} days after the owners were told: sign-ins, passkeys and keys go, the books wait out the grace period`, async () => {
    await run(25); await run(30);
    expect(await run(30 + CLOSE_DAYS - 1)).toMatchObject({ closed: 0 });
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
    expect(forgot).toEqual([`${p.id}:${p.owner}`]);
    expect((await c.req("GET", "/v1/me", { key: p.key })).status).toBe(401);
    expect(await c.env.sql.all("SELECT * FROM credentials WHERE tenant_id = ?", [p.id])).toEqual([]);
    expect(await c.env.sql.first("SELECT display_name, email FROM users WHERE tenant_id = ?", [p.id])).toEqual({ display_name: `Former member ${p.owner}`, email: null });
    // The address was read just before it went, and used once.
    expect(mails.at(-1)).toMatchObject({ to: "owner@pilot.example", subject: "[Purser] Your pilot is closed" });
    expect((await endRow())!.delete_after).toBe(new Date(t0 + (30 + CLOSE_DAYS + OFFBOARD_GRACE_DAYS) * DAY).toISOString().slice(0, 10));
    // Closed once; the other company is as it was.
    expect(await run(30 + CLOSE_DAYS + 1)).toMatchObject({ closed: 0 });
    expect((await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [other.id]))!.closed_at).toBeNull();
  });

  it("never before the owners were told that long ago: a pilot long over when the job first runs is told, not closed", async () => {
    expect(await run(200)).toMatchObject({ told: 1, closed: 0 });
    expect(await run(200 + CLOSE_DAYS - 1)).toMatchObject({ closed: 0 });
    expect(await run(200 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
  });

  it("not when extended meanwhile, not under a legal hold, and not once it is no longer a pilot (an engine that is away: test/company-closing.test.ts)", async () => {
    await run(30);
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(t0 + 99 * DAY).toISOString(), p.id]);
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 0 });
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(t0 + 30 * DAY).toISOString(), p.id]);
    // Told again about this end: what was said before the extension closes nothing.
    expect(await run(60)).toMatchObject({ told: 1, closed: 0 });
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, 'x', 'x', 'x')", [p.id]);
    expect(await run(100)).toMatchObject({ closed: 0 });
    await c.env.sql.run("DELETE FROM legal_holds", []);
    await c.env.sql.run("UPDATE company_modes SET pilot = 0 WHERE tenant_id = ?", [p.id]);
    expect(await run(102)).toMatchObject({ closed: 0 });
    expect((await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [p.id]))!.closed_at).toBeNull();
  });

  it("the receipt says open, closed, then deleted once the purge ran, and never whose", async () => {
    await run(30);
    const path = `/v1/pilot/deletion/${(await endRow())!.receipt}`;
    expect((await c.req("GET", path)).json).toEqual({ state: "open", closed_on: null, deletes_after: null, deleted_on: null });
    await run(30 + CLOSE_DAYS);
    expect((await c.req("GET", path)).json).toMatchObject({ state: "closed", deleted_on: null });
    const gone = at(30 + CLOSE_DAYS + OFFBOARD_GRACE_DAYS + 1);
    expect(await purgeExpired(c.env.sql, c.env.blobs, gone)).toEqual([p.id]);
    expect(await runPilotEnds(env(), gone)).toMatchObject({ confirmed: 1 });
    const last = await c.req("GET", path);
    expect(last.json).toMatchObject({ state: "deleted", deleted_on: gone.toISOString().slice(0, 10) });
    expect(JSON.stringify(last.json)).not.toMatch(/pilot-co|t_/);
    for (const t of ["users", "invoices", "pilot_window", "claude_reads", "security_events"]) expect(await c.env.sql.all(`SELECT * FROM ${t} WHERE tenant_id = ?`, [p.id]), t).toEqual([]);
    expect((await c.req("GET", "/v1/pilot/deletion/r-not-a-receipt")).status).toBe(404);
  });
});

describe("what the portal is told", () => {
  it("days, own invoices, practice apart, the report; and near the end when it closes", async () => {
    const s = (await c.req("GET", "/v1/pilot/summary", { key: p.session })).json;
    expect(s).toMatchObject({ pilot: true, days: 30, days_left: 30, ended: null, invoices: { used: 0, limit: 100 }, practice: { used: 0, quota: PRACTICE_QUOTA }, payment_max_cents: 500_000, report: "#/exit", warned: false, closes_on: null, receipt: null });
    expect((await c.req("GET", "/v1/pilot/summary", { key: other.session })).json).toEqual({ pilot: false });
  });
});

describe("the company's own hundred", () => {
  it("practice invoices never use it up, and it never uses up theirs", async () => {
    const { sql } = c.env, now = c.clock.now;
    for (let i = 0; i < 100; i++) await reserveIntake(sql, p.id, "generated", now);
    const u = (await c.req("GET", "/v1/usage", { key: p.session })).json;
    expect(u).toMatchObject({ used: 0, quota: 100, remaining: 100, practice: { used: 100, quota: PRACTICE_QUOTA } });
    for (let i = 0; i < 100; i++) await reserveIntake(sql, p.id, OWN_CHANNELS[i % OWN_CHANNELS.length]!, now);
    await expect(reserveIntake(sql, p.id, "upload", now)).rejects.toMatchObject({ status: 403, code: "pilot_ended" });
    for (let i = 100; i < PRACTICE_QUOTA; i++) await reserveIntake(sql, p.id, "generated", now);
    await expect(reserveIntake(sql, p.id, "generated", now)).rejects.toMatchObject({ status: 429, code: "invoice_quota", message: expect.stringMatching(/practice invoices are used.*Your own invoices still come in/) as unknown });
    expect([...OWN_CHANNELS, "generated"].sort()).toEqual([...INTAKE_CHANNELS].sort());
  });

  it("a sandbox company that is not a pilot keeps the same two counts", async () => {
    await setCompanyMode(c.env.sql, other.id, { sandbox: true, pilot: false, invoice_quota: 2 }, "platform:x", c.clock.now);
    for (let i = 0; i < 5; i++) await reserveIntake(c.env.sql, other.id, "generated", c.clock.now);
    await reserveIntake(c.env.sql, other.id, "upload", c.clock.now); await reserveIntake(c.env.sql, other.id, "mail", c.clock.now);
    await expect(reserveIntake(c.env.sql, other.id, "ai", c.clock.now)).rejects.toMatchObject({ status: 429, code: "invoice_quota" });
  });
});

describe("Claude's reads", () => {
  it(`practice takes at most ${PILOT_CLAUDE_READS - OWN_RESERVED}; the rest is there for the company's own, up to the allowance`, async () => {
    const { sql } = c.env, now = c.clock.now, doc = (n: number) => n.toString(16).padStart(16, "0"), max = PILOT_CLAUDE_READS - OWN_RESERVED;
    for (let i = 0; i < max; i++) expect(await claimRead(sql, p.id, doc(i), now, PILOT_CLAUDE_READS, true)).toBe("claimed");
    expect(await claimRead(sql, p.id, doc(900), now, PILOT_CLAUDE_READS, true)).toBe("used");
    for (let i = 0; i < OWN_RESERVED; i++) expect(await claimRead(sql, p.id, doc(100 + i), now)).toBe("claimed");
    expect(await claimRead(sql, p.id, doc(901), now)).toBe("used");
    expect(await claudeReadsView(sql, p.id)).toMatchObject({ used: PILOT_CLAUDE_READS, remaining: 0, practice: { used: max, at_most: max } });
    // Own invoices may use what practice left.
    for (let i = 0; i < PILOT_CLAUDE_READS; i++) expect(await claimRead(sql, other.id, doc(i), now)).toBe("claimed");
  });
});

it("a database made before it takes the migration, and marks the reads that were practice", async () => {
  const init = readFileSync("cloud/migrations/0001_init.sql", "utf8").replace(" practice INTEGER NOT NULL DEFAULT 0,", "").replace(/CREATE TABLE IF NOT EXISTS pilot_end [^\n]*\n/, "");
  const sql = sqliteSql(":memory:");
  await sql.exec(init);
  await sql.run("INSERT INTO claude_reads (tenant_id, doc, reader, started_at) VALUES ('t_aaaaaaaa', 'd1', 'claude', 'x'), ('t_aaaaaaaa', 'd2', 'claude', 'x')");
  await sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES ('t_aaaaaaaa', 'AP-1', 'clean', 0, 'd1', 'x')");
  await sql.exec(readFileSync("cloud/migrations/0042_pilot_end.sql", "utf8"));
  expect(await sql.all("SELECT doc, practice FROM claude_reads ORDER BY doc")).toEqual([{ doc: "d1", practice: 1 }, { doc: "d2", practice: 0 }]);
  await sql.run("INSERT INTO pilot_end (tenant_id, ends_at, receipt) VALUES ('t_aaaaaaaa', 'x', 'r1')");
  expect(WARN_DAYS).toBe(5);
});

it("a new database takes every migration in order, as wrangler applies them, and keeps the reads it has", async () => {
  const sql = sqliteSql(":memory:");
  const files = readdirSync("cloud/migrations").filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) await sql.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
  await sql.run("INSERT INTO claude_reads (tenant_id, doc, reader, started_at) VALUES ('t_aaaaaaaa', 'd1', 'claude', 'x')");
  expect(await sql.first("SELECT doc, practice FROM claude_reads")).toEqual({ doc: "d1", practice: 0 });
  expect(await sql.first("SELECT name FROM sqlite_master WHERE name = 'claude_reads_by_reader'")).toEqual({ name: "claude_reads_by_reader" });
});
