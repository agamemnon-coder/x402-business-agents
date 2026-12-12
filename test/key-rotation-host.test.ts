// The host that runs the key-rotation schedule (src/crypto/rotation/host.ts, npm run keys:rotate). Breaks if the host
// starts without the owner's rotation-log key, with a key that is not Ed25519 or sits readable by others, without
// ML-DSA (an Ed25519-only log), without pinned witnesses, or with only classical (Ed25519) witnesses while the policy
// asks for a post-quantum one; if it appends to a log its configured key did not sign; if a run that witnesses nothing
// lets a new leg count; if a second run makes a second rotation; if a due leg is rotated without the CFO; or if one
// company's host reads another's log. Test money only; no network: witnesses run in-process.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { simulatePqMissing } from "../src/audit/pq.js";
import { rotationChallenge } from "../src/crypto/rotation/event.js";
import { loadRotationHost, rotationLogSigner, RotationHostError, runRotationHost, witnessRefusal, ROTATION_LOG_KEY_ENV, ROTATION_LOG_KEY_FILE_ENV, ROTATION_WITNESSES_ENV, type HostOptions } from "../src/crypto/rotation/host.js";
import { entriesOf, logVkeyOf } from "../src/crypto/rotation/log.js";
import { POLICIES } from "../src/crypto/rotation/policy.js";
import { openDb, type DB } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { activeLegOf, finishPqLeg, legById, pqBindHash, startPqLeg } from "../src/passkey/pqLeg.js";
import { completeLegRotation, prepareLegRotation, startLegRotation } from "../src/passkey/pqLegRotation.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { cosignerVkey, parseVkey, witnessAddCheckpoint, type CosignerKey, type WitnessState } from "../src/witness/tlog.js";
import { SoftLeg } from "./support/pqLeg.js";

const ROOT = resolve(import.meta.dirname, "..");
const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const DAY = 86_400_000;
const t0 = new Date("2026-12-04T10:00:00Z");
const at = (d: number) => new Date(t0.getTime() + d * DAY);
const dir = mkdtempSync(join(tmpdir(), "purser-rotation-host-"));
let n = 0;

afterEach(() => simulatePqMissing(false));

const pem = () => generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** An in-process witness: its own cosigner key, its add-checkpoint state, and whether it answers. */
function witness(name: string, alg: "ed25519" | "ml-dsa-44") {
  const key: CosignerKey = alg === "ed25519" ? { alg, key: generateKeyPairSync("ed25519").privateKey } : { alg, seed: randomBytes(32) };
  return { name, alg, key, vkey: cosignerVkey(name, key), state: {} as WitnessState, up: true, asked: 0 };
}
type W = ReturnType<typeof witness>;

function listFile(ws: { name: string; vkey: string; url?: string }[]): string {
  const f = join(dir, `witnesses-${++n}.json`);
  writeFileSync(f, JSON.stringify(ws.map((w, i) => ({ label: `w${i}`, url: w.url ?? `https://${w.name}/witness`, vkey: w.vkey }))));
  return f;
}

/** Host options for `db`/`tenant`, with in-process witnesses reached by name; `now` is the witnesses' clock. */
function options(db: DB, tenant: string, env: Record<string, string | undefined>, ws: W[], now: () => Date): HostOptions {
  return {
    db, tenant, root: ROOT, env,
    witnessClient: (w, log) => {
      const me = ws.find((x) => x.name === w.name)!;
      return {
        name: w.name,
        async addCheckpoint(body) {
          me.asked++;
          if (!me.up) throw new Error("connection refused");
          const a = witnessAddCheckpoint(me.state, body, { name: me.name, key: me.key, logs: [logVkeyOf(log)] }, now());
          me.state = a.state;
          return { status: a.status, body: a.body };
        },
      };
    },
  };
}

let tickets = 0;
const item = (body: unknown): InboxItem => ({ ticket: `krh-${++tickets}`, kind: "registration", proposal_id: null, body: JSON.stringify(body), received_at: t0.toISOString() });

/** A company with the CFO's hardware passkey and an ML-DSA-65 leg bound to it, and a host configured for it. */
async function company(o: { tenant?: string; db?: DB; key?: string; ws?: W[] } = {}) {
  const db = o.db ?? openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item({ code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  const leg = new SoftLeg(-49);
  const w = startPqLeg(db, { partner: hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
  let counter = 0;
  expect(await finishPqLeg(db, { partner: hw.credentialId, credential, partner_binding: hw.sign({ challenge: ch, ...C, counter: ++counter }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, t0)).toMatchObject({ ok: true });
  const ws = o.ws ?? [witness("witness-1.example/ed25519", "ed25519"), witness("witness-2.example/ml-dsa-44", "ml-dsa-44")];
  let clock = t0;
  const env = { [ROTATION_LOG_KEY_ENV]: o.key ?? pem(), [ROTATION_WITNESSES_ENV]: listFile(ws) };
  const opts = options(db, o.tenant ?? "t_acme", env, ws, () => clock);
  return { db, hw, leg, ws, env, opts, host: () => loadRotationHost(opts), setClock: (d: Date) => { clock = d; }, next: () => ++counter };
}

/** The CFO rotates the leg to `next` through the host's context (three signatures over the rotation's challenge). */
async function rotateLeg(c: Awaited<ReturnType<typeof company>>, next: SoftLeg, when: Date) {
  const h = c.host();
  const w = startLegRotation(c.db, { oldLeg: c.leg.id, rpId: RP, origin: ORIGIN }, when);
  const p = await prepareLegRotation(c.db, h.ctx, { oldLeg: c.leg.id, credential: await next.register({ challenge: w.challenge, ...C }) }, when);
  expect(p.status).toBe("PREPARED");
  const ch = rotationChallenge((p as { rotation_hash: string }).rotation_hash);
  return completeLegRotation(h.ctx, {
    rotationId: (p as { rotation_id: string }).rotation_id,
    oldLeg: await c.leg.sign({ challenge: ch, ...C }), newLeg: await next.sign({ challenge: ch, ...C }), passkey: c.hw.sign({ challenge: ch, ...C, counter: c.next() }),
  }, when);
}

describe("the host refuses to start rather than run weaker", () => {
  it("without the owner's rotation-log key: the variable is named, nothing is logged", async () => {
    const c = await company();
    expect(() => loadRotationHost({ ...c.opts, env: { [ROTATION_WITNESSES_ENV]: c.env[ROTATION_WITNESSES_ENV] } }))
      .toThrow(new RotationHostError(`no rotation-log key: set ${ROTATION_LOG_KEY_ENV} or ${ROTATION_LOG_KEY_FILE_ENV} (npm run keys:rotate -- --log-key <file>)`));
    expect(entriesOf(c.db, "t_acme").entries).toEqual([]);
  });

  it("with a key that is not Ed25519, or a key file others can read or that sits in the repository; the message never holds the key", async () => {
    const c = await company();
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(() => loadRotationHost({ ...c.opts, env: { ...c.env, [ROTATION_LOG_KEY_ENV]: ec } })).toThrow(/PURSER_ROTATION_LOG_KEY is not an Ed25519 key/);
    const open = join(dir, `open-${++n}.pem`);
    writeFileSync(open, pem());
    chmodSync(open, 0o644);
    const env = { [ROTATION_LOG_KEY_FILE_ENV]: open, [ROTATION_WITNESSES_ENV]: c.env[ROTATION_WITNESSES_ENV] };
    if (process.platform !== "win32") expect(() => loadRotationHost({ ...c.opts, env })).toThrow(/readable by others: chmod 600 it/);
    expect(() => loadRotationHost({ ...c.opts, env: { ...c.env, [ROTATION_LOG_KEY_ENV]: "-----BEGIN PRIVATE KEY-----\nnot a key\n-----END PRIVATE KEY-----" } }))
      .toThrow(new RotationHostError("PURSER_ROTATION_LOG_KEY holds no private key"));
    const inRepo = { [ROTATION_LOG_KEY_FILE_ENV]: join(ROOT, "package.json"), [ROTATION_WITNESSES_ENV]: c.env[ROTATION_WITNESSES_ENV] };
    expect(() => loadRotationHost({ ...c.opts, env: inRepo })).toThrow(/inside the repository: keep the key file outside it/);
  });

  it("without ML-DSA: the log's heads would be Ed25519 alone, so it does not start (no classical-only fallback)", async () => {
    const c = await company();
    simulatePqMissing(true);
    expect(() => c.host()).toThrow(/signed Ed25519 AND ML-DSA-65, and ML-DSA is not available here.*never Ed25519 alone/);
  });

  it("downgrade: only classical (Ed25519) witnesses pinned, while the policy asks for a post-quantum one, is refused", async () => {
    const classical = [witness("a.example/ed25519", "ed25519"), witness("b.example/ed25519", "ed25519")];
    const c = await company({ ws: classical });
    expect(() => c.host()).toThrow(/no post-quantum \(ML-DSA-44\) witness is pinned.*never falls back to classical-only cosigners/);
    expect(entriesOf(c.db, "t_acme").entries).toEqual([]);
  });

  it("no witness list, an empty one, a witness over plain HTTP, or a log key pinned as if it were a witness", async () => {
    const c = await company();
    expect(() => loadRotationHost({ ...c.opts, env: { [ROTATION_LOG_KEY_ENV]: c.env[ROTATION_LOG_KEY_ENV] } })).toThrow(/no witness list: set PURSER_ROTATION_WITNESSES/);
    expect(() => loadRotationHost({ ...c.opts, env: { ...c.env, [ROTATION_WITNESSES_ENV]: listFile([]) } })).toThrow(/no witness is pinned/);
    const w = witness("plain.example/ml-dsa-44", "ml-dsa-44");
    expect(() => loadRotationHost({ ...c.opts, env: { ...c.env, [ROTATION_WITNESSES_ENV]: listFile([{ ...w, url: "http://plain.example/witness" }]) } })).toThrow(/PURSER_ROTATION_WITNESSES: each witness is/);
    const log = rotationLogSigner(generateKeyPairSync("ed25519").privateKey, "t_acme");
    expect(witnessRefusal([logVkeyOf(log), parseVkey(w.vkey)])).toMatch(/is pinned with a key that is not a witness cosignature key/);
    expect(witnessRefusal([parseVkey(w.vkey)], { ...POLICIES, notary: { ...POLICIES.notary, witnessQuorum: 2 } })).toMatch(/1 witness\(es\) pinned, and a class's policy needs 2/);
  });

  it("wrong key: a log whose heads another rotation-log key signed is not appended to", async () => {
    const c = await company();
    const r = await rotateLeg(c, new SoftLeg(-49), at(1));
    expect(r.status).toBe("ACTIVE");
    const size = entriesOf(c.db, "t_acme").entries.length;
    expect(() => loadRotationHost({ ...c.opts, env: { ...c.env, [ROTATION_LOG_KEY_ENV]: pem() } })).toThrow(/was not signed by the configured rotation-log key \(the head is another log's\)/);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(size);
  });
});

describe("one run of the schedule", () => {
  it("a leg rotation logged while the witnesses were down counts only once a run gets it cosigned (one of them post-quantum)", async () => {
    const c = await company();
    for (const w of c.ws) w.up = false;
    const next = new SoftLeg(-50);
    const r = await rotateLeg(c, next, at(1));
    expect(r.status).toBe("LOGGED");
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(c.leg.id); // the new leg counts for nothing yet
    // A run with only the classical witness up: still not witnessed (the policy asks for a post-quantum cosignature).
    c.ws[0]!.up = true;
    const half = await runRotationHost(c.host(), at(2));
    expect(half.open.map((x) => x.status)).toEqual(["LOGGED"]);
    expect(half.open[0]!.detail).toMatch(/no post-quantum \(ML-DSA-44\) witness cosigned it/);
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(c.leg.id);
    c.ws[1]!.up = true;
    c.setClock(at(3));
    const run = await runRotationHost(c.host(), at(3));
    expect(run.resumed.map((x) => x.status)).toEqual(["ACTIVE"]);
    expect(run.open).toEqual([]);
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(next.id);
    // The old leg's window ends: a later run revokes it (the leg adapter's hook).
    const end = at(3 + POLICIES["approver-pq-leg"].overlapDays);
    c.setClock(end);
    expect((await runRotationHost(c.host(), end)).revoked).toEqual([c.leg.id]);
    expect(legById(c.db, c.leg.id)?.status).toBe("REVOKED");
  });

  it("replay: a second run makes no second rotation and appends nothing", async () => {
    const c = await company();
    expect((await rotateLeg(c, new SoftLeg(-49), at(1))).status).toBe("ACTIVE");
    const size = entriesOf(c.db, "t_acme").entries.length;
    const a = await runRotationHost(c.host(), at(2));
    const b = await runRotationHost(c.host(), at(2));
    expect([a.resumed, a.rotated, b.resumed, b.rotated]).toEqual([[], [], [], []]);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(size);
    expect((c.db.prepare("SELECT COUNT(*) AS n FROM rotations").get() as { n: number }).n).toBe(1);
  });

  it("a due leg is never rotated by the host: it waits for the CFO, from its enrolment date", async () => {
    const c = await company();
    const p = POLICIES["approver-pq-leg"];
    expect((await runRotationHost(c.host(), at(p.maxAgeDays - p.leadDays - 1))).waiting).toEqual([]);
    const due = await runRotationHost(c.host(), at(p.maxAgeDays - p.leadDays));
    expect(due.waiting).toEqual([{ cls: "approver-pq-leg", key_id: c.leg.id, age_days: p.maxAgeDays - p.leadDays, why: expect.stringMatching(/the CFO rotates it with Face ID/) }]);
    expect(due.rotated).toEqual([]);
    expect(entriesOf(c.db, "t_acme").entries).toEqual([]);
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(c.leg.id);
  });

  it("one company's host never reads another's log: each has its own blinded log id and origin under one key", async () => {
    const key = pem();
    const db = openDb(":memory:");
    const a = await company({ db, tenant: "t_a", key });
    expect((await rotateLeg(a, new SoftLeg(-49), at(1))).status).toBe("ACTIVE");
    const hb = loadRotationHost({ ...a.opts, tenant: "t_b" });
    const ha = a.host();
    expect(hb.ctx.log.logId).not.toBe(ha.ctx.log.logId);
    expect(hb.ctx.log.origin).not.toContain("t_b");
    expect(entriesOf(db, "t_b").entries).toEqual([]);
    expect(await runRotationHost(hb, at(2))).toMatchObject({ resumed: [], rotated: [], revoked: [] });
    expect(entriesOf(db, "t_a").entries.length).toBeGreaterThan(0);
  });
});
