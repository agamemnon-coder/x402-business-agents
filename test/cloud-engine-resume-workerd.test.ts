// Open item A against a real Durable Object (docs/security/approval-resilience.md, case 7b): the cloud Worker and the
// company engine's object, bundled by wrangler with the settings of cloud/wrangler.jsonc and run in local workerd with
// SQLite-backed objects, local D1 and local R2. The object dies where a crash would kill it (ctx.abort, after what it
// wrote is on disk); the next request starts a new object over the same storage, as after a deploy or an eviction.
//
//   - a stuck EXECUTING payment (the object died after the payout row was written, before the bank was asked) and a
//     stuck APPROVED one (it died right after the approval was stored): after the restart the object's alarm is armed,
//     workerd fires it, and the resume pays each once, through the real alarm and nothing else;
//   - a stuck APPROVED one alone: its resume is due a few seconds after the restart, not on the request's time;
//   - a healthy engine: a payment leaves no alarm behind, and a restart sets none.
//
// The object's test-only methods are in test/support/engineResumeWorker.ts. Runs only with CLOUD_DB=d1 (npm run
// test:d1), where wrangler's toolchain is installed (npm ci --prefix worker). Local only: no network, no Cloudflare
// account, nothing kept. Test money only: the stand-in bank. The reconciliation of payouts at Airwallex (items D and E)
// is not run here: these objects have no Airwallex gateway (test/cloud-engine-reconcile.test.ts runs it in Node).
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workerdPeople } from "./support/workerdPeople.js";
import { withAgreementSeed } from "./support/workerdSeed.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ADMIN_TOKEN, ORIGIN, RP } from "./support/cloud.js";
import { aliasOf, cloudWranglerConfig } from "./support/wranglerConfig.js";

interface Workerd { ready: Promise<void>; fetch(url: string, init?: RequestInit): Promise<Response>; dispose(): Promise<void> }
interface Wrangler { unstable_startWorker(options: { config: string; dev: Record<string, unknown> }): Promise<Workerd> }
interface Proposal { id: string; terms_sha256: string; challenge: string }
interface Company { id: string; owner: string; session: string; phone: FakeAuthenticator; counter: number }
interface State {
  alarm: number | null;
  resume: { key: string; due: number }[];
  reconcile_at: { value: string }[];
  proposals: { proposal_id: string; status: string }[];
  transfers: { request_id: string; status: string }[];
  events: { event: string; subject: string }[];
  bank: { transfers: { request_id: string; status: string }[]; creates: number } | null;
}
type Answer = { status: number; json: Record<string, unknown> & { error?: string } };

/** A test value, not a secret: the checkpoint secret of this local Worker (since 5 Dec an engine without one fails closed). */
const WORKERD_CHECKPOINT_SECRET = "test-only-cloud-checkpoint-secret-workerd-0123456789abcd";
const D1 = process.env.CLOUD_DB === "d1";
const SESSION_SECRET = "s".repeat(48);
const ADMIN_TOKEN_SHA256 = createHash("sha256").update(ADMIN_TOKEN).digest("hex");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
// The engine reads the real date here: the sample invoices fall due in 2027 (as in test/cloud-engine-workerd.test.ts).
const EN_DUE = EN.replace(/Due date: (\d+ November) 2026/, "Due date: $1 2027");
const EN_NEXT = EN_DUE.replace(/BTX-2026-21/g, "BTX-2026-22").replace("1,554.62", "1,000.00").replace("295.38", "190.00").replace("1,850.00", "1,190.00").replace("2 November", "3 November").replace("16 November", "17 November");
/** cloud/src/engine/object.ts WATCH_MS and START_RESUME_MS, as the object uses them. */
const WATCH_MS = 2 * 60_000;
const START_RESUME_MS = 5_000;

if (!D1) {
  describe("the engine's resume in a real Durable Object (local workerd)", () => {
    it.skip("skipped in the plain run: it needs wrangler's toolchain and runs with npm run test:d1", () => undefined);
  });
}

if (D1) describe("the engine's resume in a real Durable Object (local workerd, cloud/wrangler.jsonc)", () => {
  const config = cloudWranglerConfig(resolve("cloud/wrangler.jsonc"));
  let dir: string;
  let workerd: Workerd | undefined;

  const req = async (method: string, path: string, o: { key?: string; body?: unknown; headers?: Record<string, string>; text?: string } = {}): Promise<Answer> => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.key) headers.authorization = `Bearer ${o.key}`;
    if (o.body !== undefined) headers["content-type"] = "application/json";
    const res = await workerd!.fetch(`${ORIGIN}${path}`, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : o.text !== undefined ? { body: o.text } : {}) });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
    return { status: res.status, json };
  };
  const people = workerdPeople(req);
  const state = async (c: Company) => (await req("GET", `/__test/${c.id}/state`)).json as unknown as State;
  const company = async (slug: string): Promise<Company> => {
    const r = await req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug, name: `${slug} test company`, owner: { display_name: "Owner" } } });
    if (r.status !== 201) throw new Error(`company ${slug}: ${r.status} ${JSON.stringify(r.json)}`);
    const id = (r.json.tenant as { id: string }).id, owner = (r.json.owner as { id: string }).id;
    await people.agreement(id);
    const c: Company = { id, owner, session: await people.owner(slug, owner, r.json.api_key as string), phone: new FakeAuthenticator(), counter: 0 };
    expect((await req("POST", "/v1/company", { key: c.session, body: { language: "en" } })).status).toBe(200);
    const start = await req("POST", "/v1/engine/passkey/start", { key: c.session });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    const done = await req("POST", "/v1/engine/passkey/finish", { key: c.session, body: { code: start.json.code, credential: c.phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    return c;
  };
  /** An invoice uploaded and its payment filed: the proposal waiting for the CFO. */
  const waiting = async (c: Company, text: string, filename: string): Promise<Proposal> => {
    const up = await req("POST", "/v1/engine/documents", { key: c.session, body: { filename, mime: "application/pdf", base64: b64(await pdfOf(text)) } });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    const pay = await req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: c.session });
    expect(pay.status, JSON.stringify(pay.json)).toBe(200);
    return pay.json.proposal as Proposal;
  };
  const faceId = (c: Company, p: Proposal) => ({ terms_sha256: p.terms_sha256, credential: c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++c.counter }) });
  /** Polls the object's state (real time: workerd fires the alarm) until `done`, or fails after `ms`. */
  const until = async (c: Company, done: (s: State) => boolean, ms: number): Promise<State> => {
    const end = Date.now() + ms;
    for (;;) {
      const s = await state(c);
      if (done(s)) return s;
      if (Date.now() > end) throw new Error(`not reached in ${ms} ms: ${JSON.stringify(s)}`);
      await new Promise((r) => setTimeout(r, 1_000));
    }
  };
  const statusOf = (s: State, id: string) => s.proposals.find((p) => p.proposal_id === id)?.status;

  beforeAll(async () => {
    for (const k of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy"]) delete process.env[k];
    process.env.WRANGLER_SEND_METRICS = "false";
    process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";
    const wrangler = createRequire(resolve("worker/package.json"))("wrangler") as Wrangler;
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cloud-resume-"));
    // cloud/wrangler.jsonc's own settings; only the entry point is the fixture, which exports the same Worker and object.
    writeFileSync(join(dir, "wrangler.json"), JSON.stringify({
      name: config.name, main: withAgreementSeed(dir, resolve("test/support/engineResumeWorker.ts")), compatibility_date: config.compatibility_date, compatibility_flags: config.compatibility_flags,
      durable_objects: config.durable_objects, migrations: config.migrations, define: config.define, alias: aliasOf(config), rules: config.rules,
      d1_databases: [{ binding: config.d1_databases[0]!.binding, database_name: config.d1_databases[0]!.database_name, database_id: "00000000-0000-0000-0000-000000000002" }],
      ...(config.r2_buckets?.length ? { r2_buckets: [{ binding: config.r2_buckets[0]!.binding, bucket_name: config.r2_buckets[0]!.bucket_name }] } : {}),
      vars: { RP_ID: RP, ORIGIN, ENGINE_MODE: "test_money", ENGINE_JURISDICTION: "global", ENGINE_TEST_DEFAULTS: "on", PURSER_CLOUD_CHECKPOINT_KEY: WORKERD_CHECKPOINT_SECRET, SESSION_SECRET, ADMIN_TOKEN_SHA256, ADMIN_KEYS: await people.adminKeys },
    }));
    workerd = await wrangler.unstable_startWorker({ config: join(dir, "wrangler.json"), dev: { persist: false, watch: false, remote: false, inspector: false, logLevel: "error", server: { hostname: "127.0.0.1", port: 0 } } });
    await workerd.ready;
  }, 240_000);

  afterAll(async () => {
    await Promise.race([workerd?.dispose().catch(() => undefined), new Promise((r) => setTimeout(r, 10_000))]);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("a healthy engine: a payment leaves no alarm behind, and a restart sets none", async () => {
    const c = await company("healthy");
    const p = await waiting(c, EN_DUE, "bergtex-BTX-2026-21.pdf");
    expect((await state(c)).alarm).toBeNull();
    const paid = await req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: c.session, body: faceId(c, p) });
    expect(paid.json, JSON.stringify(paid.json)).toMatchObject({ status: "approved", settled: { transfer_status: "PAID" } });
    let s = await state(c);
    expect(s).toMatchObject({ alarm: null, resume: [], reconcile_at: [], bank: { creates: 1 } });
    expect((await req("POST", `/__test/${c.id}/restart`)).status).toBe(500);
    expect((await req("GET", "/v1/engine", { key: c.session })).status).toBe(200);
    s = await state(c);
    expect(s).toMatchObject({ alarm: null, resume: [], reconcile_at: [], bank: { creates: 1 } });
    expect(s.events.filter((e) => e.event === "proposal.resumed")).toEqual([]);
  });

  it("stuck APPROVED alone (the object died right after the approval was stored): restarted, the resume is due seconds later on the alarm, and pays it once", async () => {
    const c = await company("approved");
    const p = await waiting(c, EN_DUE, "bergtex-BTX-2026-21.pdf");
    const died = await req("POST", `/__test/${c.id}/approved-die`, { text: JSON.stringify({ proposal_id: p.id, ...faceId(c, p) }) });
    expect(died.status, JSON.stringify(died.json)).toBe(500);
    // A new object over the same storage: its first call arms the alarm, it pays nothing on the request's time.
    const before = Date.now();
    expect((await req("GET", "/v1/engine", { key: c.session })).status).toBe(200);
    let s = await state(c);
    expect(statusOf(s, p.id)).toBe("APPROVED");
    expect(s.bank?.creates ?? 0).toBe(0);
    expect(s.resume.map((r) => r.key)).toEqual(["start"]);
    expect(s.alarm).toBe(s.resume[0]!.due);
    expect(s.alarm! - before).toBeGreaterThanOrEqual(START_RESUME_MS - 1_000);
    expect(s.alarm! - before).toBeLessThanOrEqual(START_RESUME_MS + 5_000);

    s = await until(c, (x) => statusOf(x, p.id) === "EXECUTED" && x.alarm === null, 30_000);
    expect(s.bank).toMatchObject({ creates: 1, transfers: [{ status: "PAID" }] });
    expect(s.transfers).toEqual([expect.objectContaining({ status: "PAID" })]);
    expect(s.events.filter((e) => e.event === "proposal.resumed")).toEqual([{ event: "proposal.resumed", subject: p.id }]);
    expect(s.resume).toEqual([]);
    // Nothing more: a retry and a new Face ID pay nothing.
    expect((await req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: c.session })).status).toBe(409);
    expect((await req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: c.session, body: faceId(c, p) })).json).toMatchObject({ status: "already" });
    expect((await state(c)).bank?.creates).toBe(1);
    expect(((await req("GET", "/v1/payments", { key: c.session })).json.items as { status: string }[]).map((x) => x.status)).toEqual(["PAID"]);
  }, 90_000);

  it("stuck EXECUTING and stuck APPROVED, restarted: the alarm is armed for the watch the dead approve left, workerd fires it, each is paid once", async () => {
    const c = await company("stuck");
    const p1 = await waiting(c, EN_DUE, "bergtex-BTX-2026-21.pdf");
    // P1: the object dies inside the approve, after the payout row was written and before the bank was asked.
    expect((await req("POST", `/__test/${c.id}/die-at`, { text: "transfer:after-insert" })).status).toBe(200);
    const approvedAt = Date.now();
    const cut = await req("POST", `/v1/engine/proposals/${p1.id}/approve`, { key: c.session, body: faceId(c, p1) });
    expect(cut.status, JSON.stringify(cut.json)).toBeGreaterThanOrEqual(500);
    // P2, filed in the next object while P1's payout is under way (its plan counts it, so the EUR floor holds for both);
    // that object stores P2's approval and dies before paying.
    const p2 = await waiting(c, EN_NEXT, "bergtex-BTX-2026-22.pdf");
    expect((await req("POST", `/__test/${c.id}/approved-die`, { text: JSON.stringify({ proposal_id: p2.id, ...faceId(c, p2) }) })).status).toBe(500);

    // A new object: the engine finds both stuck; the dead approve's watch row is in storage, and the alarm is armed at it.
    expect((await req("GET", "/v1/engine", { key: c.session })).status).toBe(200);
    let s = await state(c);
    expect([statusOf(s, p1.id), statusOf(s, p2.id)]).toEqual(["EXECUTING", "APPROVED"]);
    expect(s.transfers).toEqual([expect.objectContaining({ status: "SUBMITTING" })]);
    expect(s.bank?.creates ?? 0).toBe(0);
    expect(s.resume).toEqual([{ key: expect.stringMatching(/^call:/), due: expect.any(Number) }]);
    expect(s.alarm).toBe(s.resume[0]!.due);
    expect(s.alarm! - approvedAt).toBeGreaterThanOrEqual(WATCH_MS - 2_000);
    expect(s.alarm! - approvedAt).toBeLessThanOrEqual(WATCH_MS + 10_000);

    // Before the alarm, nothing is paid; workerd fires it at its time and the resume pays each once.
    s = await until(c, (x) => statusOf(x, p1.id) === "EXECUTED" && statusOf(x, p2.id) === "EXECUTED" && x.alarm === null, WATCH_MS + 60_000);
    expect(Date.now()).toBeGreaterThanOrEqual(approvedAt + WATCH_MS - 2_000);
    expect(s.bank?.creates).toBe(2);
    expect(s.bank?.transfers.map((t) => t.status)).toEqual(["PAID", "PAID"]);
    expect(new Set(s.bank?.transfers.map((t) => t.request_id)).size).toBe(2);
    expect(s.transfers.map((t) => t.status)).toEqual(["PAID", "PAID"]);
    expect(s.events.filter((e) => e.event === "proposal.resumed").map((e) => e.subject).sort()).toEqual([p1.id, p2.id].sort());
    expect(s.resume).toEqual([]);

    // Exactly once: a retry and a new Face ID pay nothing more, and no alarm is left.
    for (const p of [p1, p2]) {
      expect((await req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: c.session })).status).toBe(409);
      expect((await req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: c.session, body: faceId(c, p) })).json).toMatchObject({ status: "already" });
    }
    s = await state(c);
    expect(s).toMatchObject({ alarm: null, resume: [], bank: { creates: 2 } });
    expect(((await req("GET", "/v1/payments", { key: c.session })).json.items as { status: string }[]).map((x) => x.status)).toEqual(["PAID", "PAID"]);
  }, WATCH_MS + 120_000);
});
