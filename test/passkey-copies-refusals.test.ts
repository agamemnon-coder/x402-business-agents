// The other places that check a passkey (24 Dec 2026), each held to the same small repairs as the runner's door and guard
// (test/passkey-small-repairs.test.ts): the Worker's check, the relay's sign-in, Purser Cloud's sign-in and step-up, the
// platform admins' step-up, the proof verifiers, the receipt of /try/sign, and a second (post-quantum) leg. Refused in
// each: a crossOrigin that is not false or absent, client data that is not strictly read, a key enrolled as synced that
// signs otherwise, and a signature whose counter was used, or whose key was revoked, while it was being checked.
import { createHash, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { openDb } from "../src/db/open.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { takeCounter } from "../src/passkey/counter.js";
import { openEnrolment, recordPasskey } from "../src/passkey/ledger.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { buildRelayState, stateHash } from "../src/relay/state.js";
import { RECEIPT_FORMAT, verifyReceipt } from "../src/try/receipt.js";
import { VERIFY_CORE } from "../src/try/verify.js";
import { verifyAssertion as verifyPackage, verifyRegistration as registerPackage } from "../packages/pq-webauthn/src/index.js";
import { VirtualAuthenticator } from "../packages/pq-webauthn/test/virtualAuthenticator.js";
import { Relay, viewKeyForWeek, type Sql } from "../worker/src/core.js";
import { verifyAssertion } from "../worker/src/webauthn.js";
import { signInAssertion, testCloud, type TestCloud } from "./support/cloud.js";
import { BASE, RP, call, challengeOf, desk, signBody, withPasskey } from "./support/trySign.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** crossOrigin values no browser writes for a page that is not framed. */
const FRAMED = [true, "true", "false", 1, 0, null, {}];

describe("the Worker's check of a sign-in", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" }) as { x: string; y: string };
  const exp = { challenge: "Y2hhbGxlbmdl", origin: BASE, rpId: RP, lastCounter: 0 };
  const signed = (client: Uint8Array) => {
    const authData = Buffer.concat([sha(RP), Buffer.from([0x05, 0, 0, 0, 1])]);
    return { authenticatorData: b64u(authData), clientDataJSON: b64u(client), signature: b64u(nodeSign("sha256", Buffer.concat([authData, sha(client)]), privateKey)) };
  };
  const text = (over: object = {}) => JSON.stringify({ type: "webauthn.get", challenge: exp.challenge, origin: BASE, ...over });

  it("refuses any crossOrigin but false, and takes false or none", async () => {
    for (const over of [{}, { crossOrigin: false }]) expect(await verifyAssertion(signed(Buffer.from(text(over))), jwk, exp)).toMatchObject({ ok: true });
    for (const crossOrigin of FRAMED) expect(await verifyAssertion(signed(Buffer.from(text({ crossOrigin }))), jwk, exp), JSON.stringify(crossOrigin)).toMatchObject({ ok: false, why: "origin" });
  });

  it("refuses client data with a byte-order mark, a byte that is not UTF-8, or that is no object", async () => {
    const bad = Buffer.from(text({ note: "?" }));
    bad[bad.lastIndexOf("?")] = 0xff;
    for (const client of [Buffer.concat([BOM, Buffer.from(text())]), bad, Buffer.from("[]"), Buffer.from("null")])
      expect(await verifyAssertion(signed(client), jwk, exp)).toMatchObject({ ok: false, why: "client data" });
  });
});

describe("the relay's sign-in, where approval keys must be device-bound", () => {
  it("refuses a key enrolled as synced that signs with its flag off; with the setting off it signs in", async () => {
    const t0 = new Date("2026-12-24T10:00:00Z"), TOKEN = "t".repeat(64), SITE = "https://relay.example";
    for (const deviceBound of [true, false]) {
      const db = openDb(":memory:"), pk = softPasskey(), phone = new FakeAuthenticator();
      const { window } = openEnrolment(db, { rpId: "relay.example", origin: SITE }, t0);
      // The runner's own registration record says synced (the software phone enrols as one).
      const registrationJson = JSON.stringify(phone.register({ challenge: window.challenge, origin: SITE, rpId: "relay.example" }));
      recordPasskey(db, { window, credentialId: "cred-1", publicKey: "pk", counter: 0, transports: null, aaguid: null, registrationJson, label: "max" }, t0);
      if (deviceBound) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.device_bound', 'on', ?)").run(t0.toISOString());
      const s = buildRelayState(db, { rpId: "relay.example", relayToken: TOKEN }, t0);
      expect(s.approvals.passkey.credentials.map((c) => c.synced)).toEqual([deviceBound ? true : undefined]);
      const key = { x: b64u(Buffer.from(pk.key.qx.slice(2), "hex")), y: b64u(Buffer.from(pk.key.qy.slice(2), "hex")) };
      s.approvals.passkey.credentials = s.approvals.passkey.credentials.map((c) => ({ ...c, public_key: key }));

      const store = new Database(":memory:");
      const sql: Sql = { exec(query, ...b) { const st = store.prepare(query); const rows = st.reader ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows }; } };
      const relay = new Relay(sql, { relayToken: TOKEN, now: () => t0, mfa: true });
      await relay.fetch(new Request(`${SITE}/api/runner/sync`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ state_hash: stateHash(s), state: s, acks: [] }) }));
      const view = await viewKeyForWeek(TOKEN, t0);
      const post = (path: string, body: unknown) => relay.fetch(new Request(`${SITE}${path}`, { method: "POST", headers: { origin: SITE, "content-type": "application/json", "x-kit11-view": view }, body: JSON.stringify(body) }));
      const { challenge } = (await (await post("/api/session/options", {})).json()) as { challenge: string };
      const a = pk.assert("0x00", { challenge: signInChallengeFor(challenge), origin: SITE, rpId: "relay.example" });
      const res = await post("/api/session", { challenge, credential: { id: "cred-1", response: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
      expect(res.status).toBe(deviceBound ? 401 : 200);
      if (deviceBound) expect(JSON.stringify(await res.json())).toMatch(/backup eligible/);
    }
  });
});

describe("Purser Cloud: another signature moved the counter while this one was checked", () => {
  let c: TestCloud;
  afterEach(() => c.close());
  /** Just before the request's own counter write, another signature by the same key (a copy of it) has counted up to 900. */
  const usedMeanwhile = (table: string) => {
    const run = c.env.sql.run.bind(c.env.sql);
    let done = 0;
    c.env.sql.run = async (q, p) => {
      if (!done && q.startsWith(`UPDATE ${table} SET counter`)) { done++; await run(`UPDATE ${table} SET counter = 900`); }
      return run(q, p);
    };
    return () => done;
  };

  it("the sign-in is refused, and the counter stays where the other one put it", async () => {
    c = testCloud();
    const t = await c.tenant("acme");
    const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: "acme" } });
    const body = { tenant: "acme", challenge_id: ch.json.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: signInAssertion(t.ownerPasskey, ch.json.challenge as string) };
    const seen = usedMeanwhile("credentials");
    const r = await c.req("POST", "/v1/auth/login", { body });
    expect(seen()).toBe(1);
    expect(r.status).toBe(401);
    expect(r.json.session).toBeUndefined();
    expect(await c.env.sql.first("SELECT counter FROM credentials WHERE credential_id = ?", [t.ownerPasskey.credential_id])).toEqual({ counter: 900 });
  });

  it("the step-up is refused", async () => {
    c = testCloud();
    const t = await c.tenant("acme");
    const ch = await c.req("POST", "/v1/auth/step-up/start", { key: t.session });
    const body = { challenge_id: ch.json.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: signInAssertion(t.ownerPasskey, ch.json.challenge as string) };
    const seen = usedMeanwhile("credentials");
    const r = await c.req("POST", "/v1/auth/step-up", { key: t.session, body });
    expect(seen()).toBe(1);
    expect(r.status).toBe(401);
    expect(r.json.step_up).toBeUndefined();
  });

  it("a platform admin's step-up is refused", async () => {
    c = testCloud();
    const k = await newAdminKey({ id: "ops-first", scopes: ["tenants", "read"], days: 30, now: c.clock.now });
    c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
    const p = { pk: softPasskey(), credential_id: b64u(sha("an admin's passkey")) };
    const xy = { x: b64u(Buffer.from(p.pk.key.qx.slice(2), "hex")), y: b64u(Buffer.from(p.pk.key.qy.slice(2), "hex")) };
    const ask = async (purpose: string) => (await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose } })).json as { challenge_id: string; challenge: string };
    const reg = await ask("register");
    expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.challenge_id, credential_id: p.credential_id, ...xy, assertion: signInAssertion(p, reg.challenge) } })).status).toBe(201);
    const up = await ask("step-up");
    const seen = usedMeanwhile("platform_admin_passkeys");
    const r = await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: up.challenge_id, credential_id: p.credential_id, assertion: signInAssertion(p, up.challenge) } });
    expect(seen()).toBe(1);
    expect(r.status).toBe(401);
    expect(r.json.step_up).toBeUndefined();
  });
});

describe("the receipt of /try/sign, offline and in the browser", () => {
  it("both refuse any crossOrigin but false, and client data with a byte-order mark", async () => {
    const web = new Function(`${VERIFY_CORE}\nreturn verifyReceiptWeb;`)() as (r: unknown) => Promise<ReturnType<typeof verifyReceipt>>;
    const { d } = desk();
    const phone = new FakeAuthenticator();
    const { w, auth, b } = await withPasskey(d, phone);
    const a = auth.sign({ challenge: challengeOf(b.terms_sha256), origin: BASE, rpId: RP, counter: 1 });
    const ans = (await (await call(d, "sign", signBody(w.world.token, b, a))).json()) as { terms_sha256: string; public_key: unknown };
    const receipt = (clientData?: (honest: string) => Uint8Array) => {
      const s = auth.sign({ challenge: challengeOf(b.terms_sha256), origin: BASE, rpId: RP, counter: 2, ...(clientData ? { clientData } : {}) });
      return { receipt: RECEIPT_FORMAT, note: "", terms: JSON.parse(b.canonical) as unknown, terms_sha256: ans.terms_sha256, algorithm: "ES256", public_key: ans.public_key, credential_id: s.id, rp_id: RP, origin: BASE,
        assertion: { authenticatorData: s.response.authenticatorData, clientDataJSON: s.response.clientDataJSON, signature: s.response.signature } };
    };
    const failed = (r: ReturnType<typeof verifyReceipt>) => r.checks.filter((x) => !x.ok).map((x) => x.check);
    expect(verifyReceipt(receipt()).ok).toBe(true);
    for (const crossOrigin of FRAMED) {
      const r = receipt((honest) => Buffer.from(JSON.stringify({ ...(JSON.parse(honest) as object), crossOrigin })));
      expect(failed(verifyReceipt(r)), JSON.stringify(crossOrigin)).toEqual(["origin"]);
      expect(await web(r)).toEqual(verifyReceipt(r));
    }
    const marked = receipt((honest) => Buffer.concat([BOM, Buffer.from(honest)]));
    expect(verifyReceipt(marked).ok).toBe(false);
    expect(await web(marked)).toEqual(verifyReceipt(marked));
  });
});

describe("purser-pq-webauthn", () => {
  it("refuses client data with a byte-order mark, though the signature over it is good", async () => {
    const a = new VirtualAuthenticator(-7), ids = { origin: BASE, rpId: RP };
    const reg = await registerPackage(a.register({ challenge: "cmVnaXN0ZXI", ...ids }), { challenge: "cmVnaXN0ZXI", ...ids });
    if (!reg.ok) throw new Error(reg.reason);
    const make = a.sign.bind(a);
    const honest = make({ challenge: "c2lnbg", ...ids, counter: 1 });
    expect(await verifyPackage(honest, reg.credential, { challenge: "c2lnbg", ...ids })).toMatchObject({ ok: true });
    const marked = { ...honest, response: { ...honest.response, clientDataJSON: b64u(Buffer.concat([BOM, Buffer.from(honest.response.clientDataJSON, "base64url")])) } };
    expect(await verifyPackage(marked, reg.credential, { challenge: "c2lnbg", ...ids })).toMatchObject({ ok: false, code: "bad-client-data" });
  });
});

describe("the counter of a post-quantum leg and of a second key", () => {
  it("counts once, never backwards, and not for a revoked key; one that always reports 0 keeps working", () => {
    const db = new Database(":memory:");
    for (const table of ["passkeys", "security_keys", "pq_legs"] as const) {
      db.exec(`CREATE TABLE ${table} (credential_id TEXT, counter INTEGER, status TEXT); INSERT INTO ${table} VALUES ('counts', 4, 'ACTIVE'), ('zero', 0, 'ACTIVE'), ('gone', 4, 'REVOKED')`);
      const take = (id: string, n: number) => takeCounter(db as never, table, id, n);
      expect(take("counts", 5)).toBeNull();
      expect(take("counts", 5)).toMatchObject({ code: "bad_signature" });
      expect(take("counts", 4)).toMatchObject({ code: "bad_signature" });
      expect(take("counts", 0)).toMatchObject({ code: "bad_signature" });
      expect([take("zero", 0), take("zero", 0)]).toEqual([null, null]);
      expect(take("gone", 9)).toMatchObject({ code: "revoked_passkey" });
    }
  });
});
