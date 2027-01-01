// Purser Cloud in a test: the Worker's own request handler over better-sqlite3 and a temporary directory (no network,
// no Cloudflare). The platform admin token is a test value; its hash is what the cloud is configured with.
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { holdChallengeOf } from "../../cloud/src/holdActions.js";
import { recordTestAgreement } from "./pilotAgreement.js";
import { testKyb } from "./pilotKyb.js";
import { seedCommittedSanctionsList } from "./sanctionsCloud.js";
import { PRIVACY_NOTICE } from "../../cloud/src/privacy.js";
import type { PayoutSource } from "../../cloud/src/engine/livePayout.js";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { sessionToken, type Role } from "../../cloud/src/auth.js";
import { recordSession } from "../../cloud/src/sessions.js";
import type { EngineApi } from "../../cloud/src/engine/api.js";
import type { NodeEngineEnv } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { d1Sql, type Sql } from "../../cloud/src/store.js";
import { sealedFiles } from "../../cloud/src/sealedFiles.js";
import { tenantKeySql, useTenantKeys } from "../../cloud/src/tenantKeys.js";
import { randomToken, sha256Hex } from "../../cloud/src/crypto.js";
import { isPqSyncRequest, pinRunnerKey } from "../../cloud/src/syncChannel.js";
import { REQUEST_HEADER, signerFromSeed, signRequest, type ChannelSigner } from "../../src/crypto/pqChannelAuth.js";
import { softPasskey } from "../../src/metal/softPasskey.js";
import { signInChallengeFor } from "../../src/passkey/storedSignature.js";
import { TRY_DEMO_DEFAULTS, withoutPqRequirement, type CompanyDefaults } from "../../src/policy/companyDefaults.js";

export const ADMIN_TOKEN = "test-platform-admin-token-not-a-secret";
export const RP = "cloud.test";
export const ORIGIN = "https://cloud.test";

export interface TestCloud {
  env: CloudEnv;
  dir: string;
  clock: { now: Date };
  req(method: string, path: string, o?: { key?: string | null; body?: unknown; raw?: string; headers?: Record<string, string> }): Promise<{ status: number; json: Record<string, unknown> & { error?: string }; res: Response }>;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** The runner key this helper pinned to an API key and signs its sync requests with (undefined: none yet). */
  runnerKey(apiKey: string): ChannelSigner | undefined;
  /**
   * A company as its owner leaves the first run: the owner's passkey enrolled with the starter key (which that revokes),
   * signed in, and a full read+sync+admin key made with that session. { bare: true }: straight after the platform made
   * it, with only the starter key (as `key`) and no passkey. Its signed agreement is recorded (./pilotAgreement.ts), as a
   * company that sends its own invoices has it; { agreement: false }: not yet, so none of its own is taken in.
   */
  tenant(slug: string, opts?: { bare?: boolean; sandbox?: boolean; pilot?: boolean; agreement?: boolean; /** Where its identity check says it is established: NL without it. */ country?: string }): Promise<TestTenant>;
  close(): void;
}

export interface TestTenant {
  id: string;
  /** A full key (read, sync, admin) the owner made; with { bare: true }, the starter key. */
  key: string;
  owner: string;
  /** The starter key the platform handed over (revoked once the owner's passkey exists). */
  starter: string;
  /** The owner's session (15 minutes on the test clock) and passkey; empty with { bare: true }. */
  session: string;
  ownerPasskey: { pk: ReturnType<typeof softPasskey>; credential_id: string };
}

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

/** { tryIt }: the hands-on demo's routes (/v1/try, cloud/src/try/), with { engine: true }. */
/** { engine: true }: every company gets an engine in this process (cloud/src/engine/node.ts), so the /v1/engine routes answer. */
/** { livePayout }: /try's sandbox payout with a stand-in source (cloud/src/engine/livePayout.ts), handed to every engine. */
/**
 * { secureDefaults: true }: a company starts with Purser Cloud's own defaults (a 10-minute cancel window, the
 * first-payment and new-payee rules, the company-wide caps). Otherwise a test company sets its own values, labelled
 * (TEST_CLOUD_DEFAULTS): the payment is paid once approved, so a test of something else need not wait out a window.
 */
export const TEST_CLOUD_DEFAULTS: CompanyDefaults = {
  label: "a test company's own values (the test sets them; not Purser Cloud's defaults)",
  values: withoutPqRequirement(TRY_DEMO_DEFAULTS.values),
};
/** The databases of the test clouds not closed yet. */
const open: Sql[] = [];
export function testCloud(opts: { rate?: CloudEnv["rate"]; engine?: boolean; tryIt?: CloudEnv["tryIt"]; livePayout?: { source: PayoutSource; allowed: () => Promise<boolean> }; secureDefaults?: boolean; onLedger?: NodeEngineEnv["onLedger"]; ledgerFor?: NodeEngineEnv["ledgerFor"]; keyLogSecret?: string; /** The hosted engine's events (cloud/src/engine/events.ts) go out through env.outbound. */ engineEvents?: boolean; /** The engines take the list of unsafe kinds of approval key from the cloud's database (cloud/src/engine/keyModelsLoad.ts). */ keyModels?: boolean } = {}): TestCloud {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cloud-"));
  // npm run test:d1 (CLOUD_DB=d1, test/support/d1.ts): a fresh local D1 database instead of better-sqlite3.
  const d1 = globalThis.__cloudD1?.next();
  const sql: Sql & { close(): void } = d1 ? { ...d1Sql(d1), close: () => {} } : sqliteSql(":memory:");
  const clock = { now: new Date("2026-11-08T12:00:00Z") };
  const env: CloudEnv = {
    sql, blobs: sealedFiles(dirBlobs(join(dir, "blobs")), sql), sessionSecret: "s".repeat(48),
    // The Worker's static assets (cloud/public after npm run cloud:pdfjs): here the console's font from the repository.
    asset: async (path: string) => (path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2")) : new Response("not found", { status: 404 })),
    adminTokenSha256: createHash("sha256").update(ADMIN_TOKEN).digest("hex"), rpId: RP, origin: ORIGIN, now: () => clock.now,
    rate: opts.rate ?? { perMinute: 100_000, signInPerMinute: 100_000 },
    // A new alert target, webhook or chat hook is live at once here, for the tests of what it carries; the deployed
    // Worker waits 24 hours (cloud/src/activation.ts), and test/cloud-who-hears.test.ts holds that.
    targetActivationHours: 0,
    ...(opts.tryIt ? { tryIt: opts.tryIt } : {}),
  };
  // A company's own key (cloud/src/tenantKeys.ts): this database, no KMS reached unless a test says which (useTenantKeys).
  useTenantKeys(sql);
  open.push(sql);
  if (opts.engine) {
    // Loaded on first use: the engine is a large graph, and a cloud test that never asks for it does not pay for it.
    let engines: Promise<(tenantId: string) => EngineApi> | null = null;
    const load = () => (engines ??= import("../../cloud/src/engine/node.js").then((m) => m.nodeEngines({ notice: { get outbound() { return env.outbound; }, get alerts() { return env.alerts; }, retryDelayMs: 0 }, sql, blobs: env.blobs, rpId: RP, origin: ORIGIN, now: () => clock.now, ...(opts.livePayout ? { livePayout: opts.livePayout } : {}), ...(opts.onLedger ? { onLedger: opts.onLedger } : {}), ...(opts.ledgerFor ? { ledgerFor: opts.ledgerFor } : {}), ...(opts.keyModels ? { keyModelsFromCloud: true } : {}), ...(opts.secureDefaults ? {} : { companyDefaults: TEST_CLOUD_DEFAULTS }),
      ...(opts.engineEvents ? { told: { out: (u: string, i: RequestInit) => (env.outbound ? env.outbound(u, i) : Promise.resolve(new Response("{}"))), retryDelayMs: 0, origin: ORIGIN } } : {}),
      // Key transparency (cloud/src/keylog/setup.ts): each company's key log on, its owners told through the test's outbound.
      ...(opts.keyLogSecret ? { keyLog: { secret: opts.keyLogSecret, notice: { outbound: (u: string, i: RequestInit) => (env.outbound ? env.outbound(u, i) : Promise.resolve(new Response("{}"))), retryDelayMs: 0 } } } : {}) })));
    // Every method passes the call on, as the Worker's stub of a company's Durable Object does.
    env.engine = (tenantId) => new Proxy({} as EngineApi, {
      get: (_t, method) => async (...args: unknown[]) => ((await load())(tenantId)[method as keyof EngineApi] as (...a: unknown[]) => unknown)(...args),
    });
  }
  // The runner's post-quantum sync proof (cloud/src/syncChannel.ts): every company the platform makes requires it, so a
  // sync request with an API key is signed here, as the runner's client signs it, by a runner key pinned to that API key
  // on first use. A test of the proof itself sends its own x-purser-pq-channel header (an empty one: none), and is left
  // as it is; runnerKey() gives the key a test pinned for an API key.
  const runners = new Map<string, ChannelSigner>();
  const pinning = new Map<string, Promise<ChannelSigner | null>>();
  const signSync = async (input: string, init: RequestInit = {}): Promise<RequestInit> => {
    const url = new URL(input);
    const method = (init.method ?? "GET").toUpperCase();
    if (!isPqSyncRequest(method, url.pathname)) return init;
    const headers = new Headers(init.headers);
    const token = /^Bearer (pck_(k[A-Za-z0-9]{12})_\S+)$/.exec(headers.get("authorization") ?? "");
    if (!token || headers.has(REQUEST_HEADER)) return init;
    // One pin per API key, also when two requests with it start at once (two runs pulling mail together): the second
    // waits for the first's pin instead of failing its own and going unsigned.
    let pin = pinning.get(token[1]!);
    if (!pin) {
      pin = (async () => {
        const row = await sql.first<{ tenant_id: string; scopes: string }>("SELECT tenant_id, scopes FROM api_keys WHERE id = ?", [token[2]!]);
        if (!row || !row.scopes.split(" ").includes("sync")) return null;
        const s = signerFromSeed(crypto.getRandomValues(new Uint8Array(32)));
        try { await pinRunnerKey(sql, row.tenant_id, token[2]!, s, "test-helper", clock.now); } catch { return null; }
        runners.set(token[1]!, s);
        return s;
      })();
      pinning.set(token[1]!, pin);
    }
    const signer = await pin;
    if (!signer) return init;
    const body = typeof init.body === "string" ? init.body : null;
    headers.set(REQUEST_HEADER, signRequest({ channel: "cloud-sync", role: "runner", signer, request: { method, path: url.pathname + url.search, body }, now: clock.now }));
    return { ...init, headers };
  };
  const fetchFn = async (input: string, init?: RequestInit) => handle(new Request(input, await signSync(input, init)), env);
  const req: TestCloud["req"] = async (method, path, o = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.key) headers.authorization = `Bearer ${o.key}`;
    if (o.body !== undefined || o.raw !== undefined) headers["content-type"] = "application/json";
    // A browser on the cloud's own page says where it is on every write (the hands-on demo requires it); the header
    // value "null-omit" sends none, as a program does.
    if (method !== "GET" && method !== "HEAD" && !("origin" in headers)) headers.origin = ORIGIN;
    if (headers.origin === "null-omit") delete headers.origin;
    const res = await fetchFn(`${ORIGIN}${path}`, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : o.raw !== undefined ? { body: o.raw } : {}) });
    const text = await res.clone().text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* a document or raw mail */ }
    return { status: res.status, json, res };
  };
  return {
    env, dir, clock, req, fetch: fetchFn, runnerKey: (apiKey: string) => runners.get(apiKey),
    async tenant(slug, opts = {}) {
      // A pilot's KYB check screens the company and signatory again against the list the cloud holds: the committed one.
      if (opts.pilot) await seedCommittedSanctionsList(sql);
      const body = { slug, name: `${slug} test company`, owner: { display_name: "Owner" }, ...(opts.sandbox ? { sandbox: true } : {}), ...(opts.pilot ? { pilot: true, kyb: testKyb(`${slug} test company`, clock.now, opts.country ? { country: opts.country } : {}) } : {}) };
      let r = await req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body });
      // The shared token ends once a named admin has a passkey: then a named admin of this helper's own, for this one call.
      if (r.status === 401) {
        const k = await newAdminKey({ id: "test-helper", scopes: ["tenants"], days: 1, now: clock.now }), had = env.adminKeys;
        env.adminKeys = [had, k.entry].filter(Boolean).join(",");
        try { r = await req("POST", "/v1/admin/tenants", { key: k.key, body }); } finally { if (had === undefined) delete env.adminKeys; else env.adminKeys = had; }
      }
      if (r.status !== 201) throw new Error(JSON.stringify(r.json));
      const id = (r.json.tenant as { id: string }).id, starter = r.json.api_key as string, owner = (r.json.owner as { id: string }).id;
      if (opts.agreement !== false) await recordTestAgreement(sql, id, clock.now);
      const pk = softPasskey();
      const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
      const bare = { id, key: starter, owner, starter, session: "", ownerPasskey: { pk, credential_id } };
      if (opts.bare) return bare;
      const e = await req("POST", `/v1/users/${owner}/enrolment`, { key: starter });
      const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url");
      const y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
      const ea = pk.assert("0x00", { challenge: signInChallengeFor(e.json.token as string), origin: ORIGIN, rpId: RP });
      const en = await req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id, x, y,
        assertion: { authenticatorData: b64u(ea.authenticatorData), clientDataJSON: b64u(ea.clientDataJSON), signature: b64u(ea.signature) } } });
      if (en.status !== 201) throw new Error(`owner enrolment: ${JSON.stringify(en.json)}`);
      const ch = await req("POST", "/v1/auth/challenge", { body: { tenant: slug } });
      const la = pk.assert("0x00", { challenge: signInChallengeFor(ch.json.challenge as string), origin: ORIGIN, rpId: RP });
      const s = await req("POST", "/v1/auth/login", { body: { tenant: slug, challenge_id: ch.json.challenge_id, credential_id,
        assertion: { authenticatorData: b64u(la.authenticatorData), clientDataJSON: b64u(la.clientDataJSON), signature: b64u(la.signature) } } });
      if (s.status !== 200) throw new Error(`owner sign-in: ${JSON.stringify(s.json)}`);
      const session = s.json.session as string;
      const k = await req("POST", "/v1/keys", { key: session, body: { name: "owner (test, full)", scopes: ["read", "sync", "admin"] } });
      if (k.status !== 201) throw new Error(`owner key: ${JSON.stringify(k.json)}`);
      return { ...bare, key: k.json.api_key as string, session };
    },
    close() {
      // The keys' database is one per isolate: a test's other cloud, still open, takes it back.
      open.splice(open.indexOf(sql), 1);
      if (open.length && tenantKeySql() === sql) useTenantKeys(open.at(-1)!);
      sql.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A person signed in to the company: added by an owner's session with this role, their passkey enrolled, signed in. */
export interface TestPerson { id: string; session: string; passkey: { pk: ReturnType<typeof softPasskey>; credential_id: string } }

/** The assertion of a cloud sign-in passkey over a challenge, as the console sends it. */
export function cloudAssertion(p: { pk: ReturnType<typeof softPasskey> }, challenge: string): { authenticatorData: string; clientDataJSON: string; signature: string } {
  const a = p.pk.assert("0x00", { challenge, origin: ORIGIN, rpId: RP });
  return { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) };
}

/** The assertion of a sign-in (or step-up, or a new key's enrolment proof) over the server's nonce: the page derives the challenge (30 Nov). */
export function signInAssertion(p: { pk: ReturnType<typeof softPasskey> }, nonce: string): { authenticatorData: string; clientDataJSON: string; signature: string } {
  return cloudAssertion(p, signInChallengeFor(nonce));
}

/** Adds a person (owner, cfo, accountant or viewer) to a company with an owner's session; they enrol a passkey and sign in. */
export async function addPerson(c: TestCloud, slug: string, ownerSession: string, role: "owner" | "cfo" | "accountant" | "viewer" | "clerk", name = role.toUpperCase()): Promise<TestPerson> {
  const u = await c.req("POST", "/v1/users", { key: ownerSession, body: { display_name: name, role } });
  if (u.status !== 201) throw new Error(`add ${role}: ${JSON.stringify(u.json)}`);
  const id = u.json.id as string;
  const e = await c.req("POST", `/v1/users/${id}/enrolment`, { key: ownerSession });
  if (e.status !== 201) throw new Error(`enrolment: ${JSON.stringify(e.json)}`);
  const pk = softPasskey();
  const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url");
  const y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
  const en = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id, x, y, assertion: signInAssertion({ pk }, e.json.token as string) } });
  if (en.status !== 201) throw new Error(`enrol: ${JSON.stringify(en.json)}`);
  const session = await signIn(c, slug, { pk, credential_id });
  return { id, session, passkey: { pk, credential_id } };
}

/** A day and an hour go by, and everyone signs in again: only then does each count as a person of their own (cloud/src/deciders.ts). */
export async function aDayOn(c: TestCloud, slug: string, t: TestTenant, ...people: TestPerson[]): Promise<void> {
  c.clock.now = new Date(c.clock.now.getTime() + 25 * 3_600_000);
  t.session = await signIn(c, slug, t.ownerPasskey);
  for (const p of people) p.session = await signIn(c, slug, p.passkey);
}

/** Another passkey in this person's account, made with an invite an owner started: whoever holds the invite holds the passkey. */
export async function addPasskey(c: TestCloud, slug: string, ownerSession: string, person: string, same?: TestPerson["passkey"]): Promise<TestPerson["passkey"]> {
  const e = await c.req("POST", `/v1/users/${person}/enrolment`, { key: ownerSession });
  if (e.status !== 201) throw new Error(`enrolment: ${JSON.stringify(e.json)}`);
  const { pk, credential_id } = same ?? { pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) };
  const [x, y] = [pk.key.qx, pk.key.qy].map((v) => Buffer.from(v.slice(2), "hex").toString("base64url"));
  const en = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id, x, y, assertion: signInAssertion({ pk }, e.json.token as string) } });
  if (en.status !== 201) throw new Error(`enrol: ${JSON.stringify(en.json)}`);
  return { pk, credential_id };
}

/**
 * A fresh passkey assertion for this session (POST /v1/auth/step-up), as the header the routes that change who hears
 * about payments need (cloud/src/stepUp.ts ASSERTION_ROUTES; the five minutes after sign-in do not count there).
 */
export async function stepUpHeaders(c: TestCloud, session: string, p: { pk: ReturnType<typeof softPasskey>; credential_id: string }): Promise<Record<string, string>> {
  const ch = await c.req("POST", "/v1/auth/step-up/start", { key: session });
  if (ch.status !== 200) throw new Error(`step-up start: ${JSON.stringify(ch.json)}`);
  const r = await c.req("POST", "/v1/auth/step-up", { key: session, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
  if (r.status !== 200) throw new Error(`step-up:${JSON.stringify(r.json)}`);
  return { "x-purser-step-up": r.json.step_up as string };
}

/** The person's passkey over one act's own one-time confirmation (cloud/src/holdActions.ts), as the page sends it with the act. */
export async function boundProof(c: TestCloud, session: string, p: { pk: ReturnType<typeof softPasskey>; credential_id: string }, b: { action: string; target: string; text: string; other?: string }): Promise<{ challenge_id: string; credential_id: string; assertion: ReturnType<typeof cloudAssertion> }> {
  const r = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: session, body: b });
  if (r.status !== 200) throw new Error(`confirmation: ${JSON.stringify(r.json)}`);
  return { challenge_id: r.json.challenge_id as string, credential_id: p.credential_id, assertion: cloudAssertion(p, holdChallengeOf(r.json.statement_sha256 as string, r.json.nonce as string)) };
}

/** Sets the company's own bank account as Settings does: the passkey over exactly these three values. */
export async function setOwnAccount(c: TestCloud, t: Pick<TestTenant, "session" | "ownerPasskey">, a: { name: string; iban: string; bic: string }) {
  return c.req("POST", "/v1/engine/own-account", { key: t.session, body: { ...a, ...(await boundProof(c, t.session, t.ownerPasskey, { action: "own_account", target: "own-account", text: `${a.name}\n${a.iban}\n${a.bic}` })) } });
}

/** A fresh session with a person's cloud passkey. */
export async function signIn(c: TestCloud, slug: string, p: { pk: ReturnType<typeof softPasskey>; credential_id: string }): Promise<string> {
  const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: slug } });
  const s = await c.req("POST", "/v1/auth/login", { body: { tenant: slug, challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
  if (s.status !== 200) throw new Error(`sign-in: ${JSON.stringify(s.json)}`);
  return s.json.session as string;
}

/**
 * Two named platform admin keys with the recovery scope (an owner recovery takes two: the one who asks and another who
 * approves), set as the cloud's ADMIN_KEYS. Each key is returned once, as npm run cloud:admin-key shows it.
 */
export async function twoRecoveryAdmins(c: TestCloud): Promise<{ first: string; second: string }> {
  const { newAdminKey } = await import("../../cloud/src/adminKeys.js");
  const a = await newAdminKey({ id: "ops-first", scopes: ["recovery", "tenants", "read"], days: 90, now: c.clock.now });
  const b = await newAdminKey({ id: "ops-second", scopes: ["recovery"], days: 90, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, a.entry, b.entry].filter(Boolean).join(",");
  return { first: a.key, second: b.key };
}

/** An owner recovery as two platform admins make it: the first asks, the second approves; the answer issues the key. */
export async function issueRecovery(c: TestCloud, tenantId: string, owner: string, check = "video_call"): Promise<{ status: number; json: Record<string, unknown> & { error?: string } }> {
  const admins = /ops-first/.test(c.env.adminKeys ?? "") ? (c as TestCloud & { _admins?: { first: string; second: string } })._admins! : await twoRecoveryAdmins(c);
  (c as TestCloud & { _admins?: { first: string; second: string } })._admins = admins;
  const asked = await c.req("POST", `/v1/admin/tenants/${tenantId}/recovery`, { key: admins.first, body: { owner_id: owner, check } });
  if (asked.status !== 202) return asked;
  return c.req("POST", `/v1/admin/tenants/${tenantId}/recovery/${asked.json.request_id as string}/approve`, { key: admins.second });
}

/**
 * Confirms a change an API key proposed (cloud/src/pendingChanges.ts, A4f): the owner's session asks the change's own
 * challenge and signs it with the owner's passkey. Answers the route's own answer as the owner gets it.
 */
export async function confirmChange(c: TestCloud, t: Pick<TestTenant, "session" | "ownerPasskey">, proposal: { status: number; json: Record<string, unknown> }): Promise<{ status: number; json: Record<string, unknown> & { error?: string } }> {
  if (proposal.status !== 202) throw new Error(`not a proposal: ${proposal.status} ${JSON.stringify(proposal.json)}`);
  const id = (proposal.json.change as { id: string }).id;
  const ch = await c.req("POST", `/v1/changes/${id}/challenge`, { key: t.session });
  if (ch.status !== 200) return { status: ch.status, json: ch.json };
  const r = await c.req("POST", `/v1/changes/${id}/confirm`, { key: t.session, body: { challenge_id: ch.json.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: signInAssertion(t.ownerPasskey, ch.json.challenge as string) } });
  return { status: r.status, json: r.json };
}

/**
 * A key a key made BEFORE 5 Dec 2026 (A4f: since then a key only proposes one, ./pendingChanges.ts): written as the
 * old route wrote it, a child of `parent` with its person and no more scope or later expiry, so the protections on such
 * chains (revoked with their maker, dead with their person) stay tested. Answers the key's full text.
 */
export async function legacyChildKey(c: TestCloud, parentKey: string, scopes: string[]): Promise<string> {
  const parentId = /^pck_(k[A-Za-z0-9]{12})_/.exec(parentKey)![1]!;
  const p = (await c.env.sql.first<{ tenant_id: string; created_by_user: string | null; expires_at: string }>("SELECT tenant_id, created_by_user, expires_at FROM api_keys WHERE id = ?", [parentId]))!;
  // Random, as production makes a key (cloud/src/crypto.ts randomToken), and stored as production stores it: the
  // SHA-256 of the random token (cloud/src/crypto.ts sha256Hex), never the token itself.
  const id = `k${randomToken(9)}`.replace(/[^A-Za-z0-9]/g, "x");
  const randomTokenPart = randomToken(32);
  await c.env.sql.run("INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_by_user, parent_key, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
    [id, p.tenant_id, "legacy child", scopes.join(" "), await sha256Hex(randomTokenPart), parentId, p.created_by_user, parentId, c.clock.now.toISOString(), p.expires_at]);
  return `pck_${id}_${randomTokenPart}`;
}

/**
 * A session token for a person of a company, listed as a passkey sign-in lists it (cloud/src/sessions.ts): since 21 Dec a
 * company's session without its row is refused (only a /try test company's and the demo guest's have none).
 */
export async function listedSession(c: Pick<TestCloud, "env" | "clock">, a: { tenantId: string; userId: string; role: Role; gen?: number; via?: "oidc" }): Promise<string> {
  const sid = await recordSession(c.env.sql, { tenantId: a.tenantId, userId: a.userId, userAgent: "test", ip: null, now: c.clock.now, expiresAt: new Date(c.clock.now.getTime() + 15 * 60_000) });
  return sessionToken(c.env.sessionSecret, { tenantId: a.tenantId, userId: a.userId, role: a.role, gen: a.gen ?? 0, sid, ...(a.via ? { via: a.via } : {}) }, c.clock.now);
}

/**
 * A counter race: just before the request's own counter write (alone or in a batch), another signature by the same key (a
 * copy of it) has counted up to 900. Answers how often it stepped in (0 or 1).
 */
export function usedMeanwhile(c: Pick<TestCloud, "env">, table = "credentials"): () => number {
  const { sql } = c.env, run = sql.run.bind(sql), batch = sql.batch.bind(sql);
  let done = 0;
  const step = async (qs: string[]) => { if (!done && qs.some((q) => q.startsWith(`UPDATE ${table} SET counter`))) { done++; await run(`UPDATE ${table} SET counter = 900`); } };
  sql.run = async (q, p) => { await step([q]); return run(q, p); };
  sql.batch = async (s) => { await step(s.map((x) => x.sql)); return batch(s); };
  return () => done;
}

/** A company that gave an agent a passport once: only such a one answers on the public agent addresses (cloud/src/agentPassRoutes.ts companyBySlug). */
export const gavePassport = (c: TestCloud, slug: string): Promise<unknown> => c.env.sql.run(
  `INSERT INTO agent_passports (tenant_id, passport_id, sha256, agent_id, body_json, company_sig_json, cfo_sig_json, issued_at, issued_by) SELECT id, 'ap_earlier' || slug, ?, 'earlier', '{}', '{}', '{}', ?, 'test' FROM tenants WHERE slug = ?`,
  ["e".repeat(64), c.clock.now.toISOString(), slug]);
