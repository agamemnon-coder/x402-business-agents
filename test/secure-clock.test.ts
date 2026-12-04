// Secure time at the execution guard (src/time/secureClock.ts, hooked into src/policy/approvals.ts): with a verified
// Roughtime floor, a clock set back revives no expired approval (beginExecution and decide), also after a restart (the
// floor is stored); a clock set forward ends no cancel window early (the verified ceiling); with time.secure_required on
// nothing begins without a fresh quorum, a measurement without a quorum changes nothing, and a lying server is outvoted.
// Fake servers only (test/fakes/roughtime.ts); no network.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, expireDue, nextProposalId } from "../src/policy/approvals.js";
import { COOLDOWN_KEY } from "../src/policy/cooldown.js";
import { loosens } from "../src/policy/loosens.js";
import { auditTimeAnomalies, forgetSecureTimeAnchor, recordProofBundle, refreshSecureTime, SECURE_TIME_REQUIRED, secureTimes } from "../src/time/secureClock.js";
import { measure, proofBundleOf } from "../src/time/roughtime.js";
import { FakeRoughtimeServer, fakeTransport } from "./fakes/roughtime.js";
import { approveSigned } from "./support/signedApproval.js";
import { rmTemp } from "./support/rmTemp.js";

const T0 = new Date("2026-12-04T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmTemp(d); });

function servers(trueTime: () => number, o: { liarAhead?: boolean; broken?: number } = {}): FakeRoughtimeServer[] {
  return [
    new FakeRoughtimeServer("a", "A", trueTime, o.broken && o.broken >= 1 ? { badSignature: true } : {}),
    new FakeRoughtimeServer("b", "B", trueTime, o.broken && o.broken >= 2 ? { silent: true } : { batch: 2 }),
    new FakeRoughtimeServer("c", "C", trueTime),
    new FakeRoughtimeServer("d", "D", trueTime, o.liarAhead ? { offsetSeconds: 86_400 } : {}),
  ];
}
const refresh = (db: DB, s: FakeRoughtimeServer[], now: Date) => refreshSecureTime(db, { transport: fakeTransport(s), servers: s.map((x) => x.server), now });

function payment(db: DB, expiresAt: Date, now: Date): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: expiresAt.toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}` } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, now);
  return id;
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

describe("a clock set back cannot revive an expired approval", () => {
  it("without a verified time, the local clock decides (the control case)", () => {
    const db = openDb(":memory:");
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    beginExecution(db, id, () => {}, at(30));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("with a verified floor two hours on, an approval that expired after one hour stays expired at a clock showing 30 minutes", async () => {
    const db = openDb(":memory:");
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    const r = await refresh(db, servers(() => at(120).getTime()), at(30));
    expect(r.ok).toBe(true);
    expect(() => beginExecution(db, id, () => {}, at(30))).toThrow(`${id} expired at`);
    expect(status(db, id)).toBe("EXPIRED");
  });

  it("an approval that arrives with a clock set back is too late, and expireDue sees the floor too", async () => {
    const db = openDb(":memory:");
    const late = payment(db, at(60), T0);
    const listed = payment(db, at(60), T0);
    await refresh(db, servers(() => at(120).getTime()), at(30));
    expect(approveSigned(db, late, at(30))).toBe("EXPIRED");
    expect(expireDue(db, at(30))).toEqual([listed]);
  });

  it("the floor is stored: after a restart (no measurement in this process) the clock set back still revives nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "secure-clock-"));
    dirs.push(dir);
    const file = join(dir, "ledger.sqlite");
    let db = openDb(file);
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    await refresh(db, servers(() => at(120).getTime()), at(30));
    forgetSecureTimeAnchor(db);
    db.close();
    db = openDb(file);
    expect(secureTimes(db, at(30)).floor).toBeGreaterThan(at(119).getTime());
    expect(() => beginExecution(db, id, () => {}, at(30))).toThrow("expired");
    db.close();
  });

  it("a floor from a bundle measured elsewhere (the runner for an engine) is verified again before it counts", async () => {
    const db = openDb(":memory:");
    const s = servers(() => at(120).getTime());
    const m = await measure(s.map((x) => x.server), fakeTransport(s), { monotonic: () => performance.now() });
    const bundle = proofBundleOf(m);
    expect(() => recordProofBundle(db, { ...bundle, probes: bundle.probes.slice(0, 2) }, at(30), s.map((x) => x.server))).toThrow("no quorum");
    expect(recordProofBundle(db, bundle, at(30), s.map((x) => x.server)).lo).toBeGreaterThan(at(119).getTime());
    expect(secureTimes(db, at(30)).expiry.getTime()).toBeGreaterThan(at(119).getTime());
  });
});

describe("a clock set forward cannot end a cancel window early", () => {
  it("the verified ceiling holds the wait: true time is one minute after approval though the clock says twenty", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, '10', ?)").run(COOLDOWN_KEY, T0.toISOString());
    const id = payment(db, at(90), T0);
    approveSigned(db, id, T0);
    await refresh(db, servers(() => at(1).getTime()), at(20));
    expect(() => beginExecution(db, id, () => {}, at(20))).toThrow("cancel window");
    expect(status(db, id)).toBe("APPROVED");
  });
});

describe("time.secure_required: no quorum, nothing begins", () => {
  const required = (db: DB) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?)").run(SECURE_TIME_REQUIRED, T0.toISOString());

  it("refuses without a measurement, refuses after one without a quorum, and begins after one with a quorum", async () => {
    const db = openDb(":memory:");
    required(db);
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    expect(() => beginExecution(db, id, () => {}, at(5))).toThrow("secure time: the CFO's policy requires a time a quorum of Roughtime servers agreed on");
    const bad = await refresh(db, servers(() => at(5).getTime(), { broken: 2 }), at(5));
    expect(bad).toMatchObject({ ok: false });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'time.no_quorum'").get()).toEqual({ n: 1 });
    expect(() => beginExecution(db, id, () => {}, at(5))).toThrow("secure time");
    expect(status(db, id)).toBe("APPROVED");
    expect(await refresh(db, servers(() => at(5).getTime()), at(5))).toMatchObject({ ok: true, outvoted: [] });
    beginExecution(db, id, () => {}, at(5));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("a server a day ahead is outvoted: the floor is the honest servers', and a live approval still runs", async () => {
    const db = openDb(":memory:");
    required(db);
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    const r = await refresh(db, servers(() => at(5).getTime(), { liarAhead: true }), at(5));
    expect(r).toMatchObject({ ok: true, outvoted: ["D"] });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'time.malfeasance'").get()).toEqual({ n: 1 });
    beginExecution(db, id, () => {}, at(5));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("switching it off, or accepting an older measurement, loosens the policy (Face ID); switching it on tightens", () => {
    expect(loosens({ key: SECURE_TIME_REQUIRED, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: SECURE_TIME_REQUIRED, from: "off", to: "on" })).toBe(false);
    expect(loosens({ key: "time.secure_max_age_seconds", from: "600", to: "1800" })).toBe(true);
    expect(loosens({ key: "time.secure_max_age_seconds", from: "600", to: "60" })).toBe(false);
  });

  // Found by the verified guard core (docs/security/verified-core.md, property 5): the emergency stop was refused here
  // while no Roughtime quorum was measured, though the audit-chain and checkpoint gates already let a tightening
  // policy change through in an incident. A change that only tightens now goes on; one that loosens, and every payment,
  // still waits for a fresh quorum.
  const policyChange = (db: DB, changes: { key: string; from: string; to: string }[]): string => {
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "policy_change", proposal_id: id, expires_at: at(60).toISOString().replace(/\.\d{3}Z$/, "Z"), reason: "incident", changes: changes.map((c) => ({ ...c, label: c.key })) } as unknown as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, T0);
    return id;
  };

  it("a policy change that loosens anything (switching secure time off) is refused without a quorum, as a payment is", () => {
    const db = openDb(":memory:");
    required(db);
    const off = policyChange(db, [{ key: SECURE_TIME_REQUIRED, from: "on", to: "off" }]);
    approveSigned(db, off, T0);
    expect(() => beginExecution(db, off, () => {}, at(5))).toThrow("secure time: the CFO's policy requires a time a quorum of Roughtime servers agreed on");
    const mixed = policyChange(db, [{ key: "freeze", from: "off", to: "on" }, { key: "approval.four_eyes_eur", from: "1000.00", to: "" }]);
    approveSigned(db, mixed, T0);
    expect(() => beginExecution(db, mixed, () => {}, at(5))).toThrow("secure time");
    expect([status(db, off), status(db, mixed)]).toEqual(["APPROVED", "APPROVED"]);
  });

  it("the emergency stop runs without a quorum: a policy change that only tightens is never held by the time gate", () => {
    const db = openDb(":memory:");
    required(db);
    const stop = policyChange(db, [{ key: "freeze", from: "off", to: "on" }]);
    approveSigned(db, stop, T0);
    beginExecution(db, stop, () => {}, at(5));
    expect(status(db, stop)).toBe("EXECUTING");
    // Still the CFO's signature over exactly its terms, and its expiry: an unsigned stop does not run.
    const unsigned = policyChange(db, [{ key: "freeze", from: "off", to: "on" }]);
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(unsigned);
    expect(() => beginExecution(db, unsigned, () => {}, at(5))).toThrow("has no approval");
  });
});

describe("audit timestamps", () => {
  it("a row stamped before a verified floor recorded earlier in the chain is listed", async () => {
    const db = openDb(":memory:");
    await refresh(db, servers(() => at(120).getTime()), at(120));
    audit(db, "system", "test.after", null, {}, at(30));
    audit(db, "system", "test.honest", null, {}, at(121));
    expect(auditTimeAnomalies(db).map((r) => r.event)).toEqual(["test.after"]);
  });
});
