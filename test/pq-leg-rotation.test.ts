// Rotating the CFO's post-quantum leg (src/passkey/pqLegRotation.ts through src/crypto/rotation/engine.ts). Breaks if an
// ML-DSA-65 leg can be rotated to ES256 (classical-only) or to ML-DSA-44; if a rotation counts without the old leg's,
// the new leg's and the bound hardware passkey's signatures over the rotation's own challenge; if a new approval can
// still be signed with the old leg once the new one is active; if an approval the old leg signed before the rotation
// still runs after the overlap window. Test money only; no network.
import { describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { rotationChallenge } from "../src/crypto/rotation/event.js";
import { entriesOf } from "../src/crypto/rotation/log.js";
import { POLICIES } from "../src/crypto/rotation/policy.js";
import { sweep } from "../src/crypto/rotation/engine.js";
import { openDb } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { activeLegOf, checkPqLeg, finishPqLeg, legById, pqBindHash, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { pqLegRefusal } from "../src/passkey/pqLegGuard.js";
import { completeLegRotation, pqLegRotationAdapter, prepareLegRotation, startLegRotation } from "../src/passkey/pqLegRotation.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { PqAuthenticator } from "./support/pqAuthenticator.js";
import { SoftLeg } from "./support/pqLeg.js";
import { rotationContext } from "./support/rotation.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const DAY = 86_400_000;
const t0 = new Date("2026-12-04T10:00:00Z");
const at = (d: number) => new Date(t0.getTime() + d * DAY);
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null, when = t0): InboxItem =>
  ({ ticket: `plr-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: when.toISOString() });

async function company() {
  const db = openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  const leg = new SoftLeg(-49);
  const w = startPqLeg(db, { partner: hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
  let counter = 0;
  expect(await finishPqLeg(db, { partner: hw.credentialId, credential, partner_binding: hw.sign({ challenge: ch, ...C, counter: ++counter }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, t0)).toMatchObject({ ok: true });
  const { ctx } = rotationContext(db, "runner", () => t0);
  ctx.adapters["approver-pq-leg"] = pqLegRotationAdapter(db);
  return { db, hw, leg, ctx, next: () => ++counter };
}

type Co = Awaited<ReturnType<typeof company>>;

/** Rotates c.leg to `next` (made on the same device), with the signatures a person gives; `o` leaves one out or swaps it. */
async function rotateLeg(c: Co, next: { register(x: typeof C & { challenge: string }): unknown; sign(x: typeof C & { challenge: string; counter?: number }): unknown }, o: { noHw?: boolean; otherHw?: FakeAuthenticator; noOld?: boolean } = {}, when = at(1)) {
  const w = startLegRotation(c.db, { oldLeg: c.leg.id, rpId: RP, origin: ORIGIN }, when);
  const credential = await next.register({ challenge: w.challenge, ...C });
  const p = await prepareLegRotation(c.db, c.ctx, { oldLeg: c.leg.id, credential }, when);
  if (p.status !== "PREPARED") return p;
  const ch = rotationChallenge((p as { rotation_hash: string }).rotation_hash);
  const hw = o.otherHw ?? c.hw;
  return completeLegRotation(c.ctx, {
    rotationId: (p as { rotation_id: string }).rotation_id,
    oldLeg: o.noOld ? undefined : await c.leg.sign({ challenge: ch, ...C }),
    newLeg: await next.sign({ challenge: ch, ...C }),
    passkey: o.noHw ? undefined : hw.sign({ challenge: ch, ...C, counter: c.next() }),
  }, when);
}

const refund = (id: string, when: Date): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: new Date(when.getTime() + 600_000).toISOString().replace(".000Z", "Z"), total: "0.60" });

/** An approval with both signatures (the hardware passkey's and the leg's), stored as the engine stores it. */
async function approve(c: Co, id: string, leg: { sign(x: typeof C & { challenge: string }): Promise<AuthenticationResponseJSON> }, when: Date) {
  const terms = refund(id, when);
  createProposal(c.db, { terms, createdBy: "support" }, when);
  const hash = termsHash(terms);
  const hwA = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: c.next() });
  const pq = await leg.sign({ challenge: challengeFor(hash), ...C });
  const check = await checkPqLeg(c.db, { keyId: c.hw.credentialId, termsSha256: hash, pq });
  if (!check.ok) return { ok: false as const, reason: check.reason, hash };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: hwA }, id, when), when);
  if (out.status === "approved" && check.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: check.leg, pq, counter: check.counter }, when);
  return { ok: out.status === "approved", hash, reason: `${out.status}: ${out.message}` };
}

describe("rotating the CFO's post-quantum leg", () => {
  it("ML-DSA-65 -> ML-DSA-87: three signatures over the rotation's challenge, logged, witnessed; then the new leg is the one approvals need", async () => {
    const c = await company();
    const before = await approve(c, "P-1001", c.leg, at(0.5));
    expect(before, JSON.stringify(before)).toMatchObject({ ok: true });
    const next = new SoftLeg(-50);
    const r = await rotateLeg(c, next);
    expect(r).toMatchObject({ status: "ACTIVE" });
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(next.id);
    const e = entriesOf(c.db, "runner").entries.at(-1)!;
    expect(e.type === "rotate" && [e.event.old.algorithm, e.event.new.algorithm, e.proofs.cfo?.credential_id]).toEqual(["ml-dsa-65", "ml-dsa-87", c.hw.credentialId]);
    // A new approval with the old leg is refused; with the new one it passes.
    expect(await approve(c, "P-1002", c.leg, at(2))).toMatchObject({ ok: false, reason: "the post-quantum signature is not by the key bound to this passkey" });
    const fresh = await approve(c, "P-1003", next, at(2));
    expect(fresh, fresh.reason).toMatchObject({ ok: true });
    // Within the overlap window, what the old leg signed before the rotation still runs; after it, nothing it signed does.
    expect(pqLegRefusal(c.db, "P-1001", before.hash, true)).toBeNull();
    expect(sweep(c.ctx, at(1 + POLICIES["approver-pq-leg"].overlapDays))).toEqual([c.leg.id]);
    expect(legById(c.db, c.leg.id)?.status).toBe("REVOKED");
    expect(pqLegRefusal(c.db, "P-1001", before.hash, true)).toMatch(/removed since/);
  });

  it("during the overlap, the rotated-out leg vouches for nothing: it cannot replace the new leg", async () => {
    const c = await company();
    const next = new SoftLeg(-50);
    expect(await rotateLeg(c, next)).toMatchObject({ status: "ACTIVE" });
    expect(legById(c.db, c.leg.id)?.status).toBe("ACTIVE"); // still within its window
    const intruder = new SoftLeg(-49);
    const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, at(2));
    const credential = await intruder.register({ challenge: w.challenge, ...C });
    const ch = challengeFor(pqBindHash(c.hw.credentialId, intruder.id, intruder.spkiSha256));
    const r = await finishPqLeg(c.db, { partner: c.hw.credentialId, credential, partner_binding: c.hw.sign({ challenge: ch, ...C, counter: c.next() }), pq_binding: await intruder.sign({ challenge: ch, ...C }), vouch: await c.leg.sign({ challenge: ch, ...C }) }, at(2));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/replaced only with that key's own signature/) });
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(next.id);
  });

  it("ES256 can never replace the ML-DSA-65 leg (classical-only): refused before anything is logged", async () => {
    const c = await company();
    const r = await rotateLeg(c, new FakeAuthenticator());
    expect(r).toMatchObject({ status: "REFUSED", detail: "downgrade: a post-quantum ml-dsa-65 key is replaced only by a post-quantum key of the same level or higher, never by classical-only es256" });
    expect(entriesOf(c.db, "runner").entries.filter((x) => x.type === "rotate")).toHaveLength(0);
    expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(c.leg.id);
  });

  it("ML-DSA-44 cannot replace it either (a lower parameter set)", async () => {
    const c = await company();
    const r = await rotateLeg(c, new PqAuthenticator(-48, { deviceBound: true }));
    expect(r).toMatchObject({ status: "REFUSED" });
    expect((r as { detail: string }).detail).toMatch(/^downgrade: ml-dsa-44 \(NIST category 2\) is below ml-dsa-65/);
  });

  it("refused without the bound hardware passkey, with another passkey, or without the old leg's own signature", async () => {
    for (const o of [{ noHw: true }, { otherHw: new FakeAuthenticator() }, { noOld: true }]) {
      const c = await company();
      const r = await rotateLeg(c, new SoftLeg(-49), o);
      expect(r.status, JSON.stringify(Object.keys(o))).toBe("PREPARED");
      expect((r as { detail: string }).detail).toMatch(/^refused|^awaiting/);
      expect(activeLegOf(c.db, c.hw.credentialId)?.credential_id).toBe(c.leg.id);
    }
  });

  it("a new leg unlocked by PIN does not count where the company does not accept a PIN", async () => {
    const c = await company();
    const r = await rotateLeg(c, new SoftLeg(-49, { uv: "pin" }));
    expect(r).toMatchObject({ status: "PREPARED" });
    expect((r as { detail: string }).detail).toMatch(/unlocked with a PIN/);
  });
});
