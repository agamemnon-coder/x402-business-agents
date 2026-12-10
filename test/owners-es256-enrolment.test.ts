// #578 (nightly evidence, 5 Dec, browser test-controller): with on-chain owner signing on (KIT11_PASSKEY_OWNERS=on),
// every enrolled passkey is an owner of the company's smart account on Alta, and an owner must be an ES256 (P-256) key
// (src/metal/ownersExecute.ts coseP256). The enrolment page offered ML-DSA first, so a phone or a browser's virtual
// authenticator that makes ML-DSA passkeys enrolled one the account could never use. Now, with owners on, the runner
// tells the relay to ask for ES256 only, and refuses any other key itself (a phone may ignore what it is asked for).
// Off, nothing changes: post-quantum passkeys are still offered first.
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { failureCounts } from "../src/passkey/failures.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { buildRelayState, stateHash, type RelayState } from "../src/relay/state.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { viewKey } from "../src/relay/config.js";
import { Relay, type Sql } from "../worker/src/core.js";
import { PqAuthenticator } from "./support/pqAuthenticator.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const TOKEN = "t".repeat(64);
const t0 = new Date("2026-12-10T10:00:00Z");
const before = process.env.KIT11_PASSKEY_OWNERS;
afterEach(() => { if (before === undefined) delete process.env.KIT11_PASSKEY_OWNERS; else process.env.KIT11_PASSKEY_OWNERS = before; });
const owners = (on: boolean) => { if (on) process.env.KIT11_PASSKEY_OWNERS = "on"; else delete process.env.KIT11_PASSKEY_OWNERS; };

let tickets = 0;
const item = (body: unknown): InboxItem => ({ ticket: `own-${++tickets}`, kind: "registration", proposal_id: null, body: JSON.stringify(body), received_at: t0.toISOString() });

async function enrol(auth: FakeAuthenticator | PqAuthenticator) {
  const db = openDb(":memory:");
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, t0);
  const out = await processRegistration(db, item({ code, credential: auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, t0);
  const pending = db.prepare("SELECT COUNT(*) AS n FROM passkey_pending").get() as { n: number };
  return { db, out, pending: pending.n, fingerprint: fingerprintOf(auth.spkiSha256) };
}

function sqlOver(db: Database.Database): Sql {
  return { exec(query, ...bindings) { const st = db.prepare(query); const rows = st.reader ? st.all(...bindings) : (st.run(...bindings), []); return { toArray: () => rows }; } };
}
async function enrolOptions(s: RelayState, code: string) {
  const r = new Relay(sqlOver(new Database(":memory:")), { relayToken: TOKEN, now: () => t0 });
  const sync = await r.fetch(new Request(`${ORIGIN}/api/runner/sync`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ state_hash: stateHash(s), state: s, acks: [] }) }));
  expect(sync.status).toBe(200);
  const view = viewKey(TOKEN); // the relay without MFA: the fixed viewer key
  const res = await r.fetch(new Request(`${ORIGIN}/api/enrol/options`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "x-kit11-view": view }, body: JSON.stringify({ code }) }));
  expect(res.status).toBe(200);
  return ((await res.json()) as { pubKeyCredParams: { alg: number }[] }).pubKeyCredParams.map((p) => p.alg);
}
function relayState() {
  const db = openDb(":memory:");
  const { code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, t0);
  return { s: buildRelayState(db, { rpId: RP, relayToken: TOKEN }, t0), code };
}

describe("with on-chain owners on, a new passkey must be ES256 (#578)", () => {
  it("the runner tells the relay, and the enrolment page asks for ES256 only", async () => {
    owners(true);
    const { s, code } = relayState();
    expect(s.enrolment?.es256_only).toBe(true);
    expect(await enrolOptions(s, code)).toEqual([-7]);
  });

  it("the runner refuses a post-quantum (ML-DSA) passkey, whatever the phone was asked for, and keeps nothing", async () => {
    owners(true);
    const r = await enrol(new PqAuthenticator());
    expect(r.out.status).toBe("refused");
    expect(r.out.message).toMatch(/ES256/);
    expect(r.pending).toBe(0);
    // Audited and counted, as the neighbouring enrolment refusals are.
    const row = r.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'passkey.enrol_refused'").get() as { payload_json: string } | undefined;
    expect(row?.payload_json).toMatch(/ES256/);
    expect(failureCounts(r.db, t0).byCode.owner_needs_es256).toBe(1);
  });

  it("a post-quantum passkey that waited while owner signing was off is not confirmed once it is on", async () => {
    owners(false);
    const r = await enrol(new PqAuthenticator());
    expect(r.out.status).toBe("pending");
    owners(true);
    expect(() => confirmPasskey(r.db, r.fingerprint, t0)).toThrow(/ES256/);
    expect((r.db.prepare("SELECT COUNT(*) AS n FROM passkeys").get() as { n: number }).n).toBe(0);
  });

  it("an ES256 passkey still enrols", async () => {
    owners(true);
    const r = await enrol(new FakeAuthenticator());
    expect(r.out.status).toBe("pending");
    expect(r.pending).toBe(1);
  });
});

describe("with on-chain owners off, nothing changes (#578)", () => {
  it("the page still offers ML-DSA first, then ES256 and RS256", async () => {
    owners(false);
    const { s, code } = relayState();
    expect(s.enrolment?.es256_only).toBeUndefined();
    expect(await enrolOptions(s, code)).toEqual([-50, -49, -48, -7, -257]);
  });

  it("a post-quantum passkey enrols", async () => {
    owners(false);
    const r = await enrol(new PqAuthenticator());
    expect(r.out.status).toBe("pending");
  });
});
