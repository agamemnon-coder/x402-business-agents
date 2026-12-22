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
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, decide, expireDue, nextProposalId } from "../src/policy/approvals.js";
import { useDocStore } from "../src/ap/docStore.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { STOP_KEY } from "../src/policy/emergencyStop.js";
import { executePauseChange, paused, type PauseChain } from "../src/policy/pause.js";
import { frozen } from "../src/policy/rules.js";
import { COOLDOWN_KEY } from "../src/policy/cooldown.js";
import { loosens } from "../src/policy/loosens.js";
import { auditTimeAnomalies, forgetSecureTimeAnchor, recordProofBundle, refreshSecureTime, SECURE_TIME_REQUIRED, SECURE_TIME_UNAVAILABLE_IN_ENGINE, secureTimes, secureTimeUnavailable } from "../src/time/secureClock.js";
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
    const db = permitTypedApprovals(openDb(":memory:"));
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    beginExecution(db, id, () => {}, at(30));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("with a verified floor two hours on, an approval that expired after one hour stays expired at a clock showing 30 minutes", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const id = payment(db, at(60), T0);
    approveSigned(db, id, T0);
    const r = await refresh(db, servers(() => at(120).getTime()), at(30));
    expect(r.ok).toBe(true);
    expect(() => beginExecution(db, id, () => {}, at(30))).toThrow(`${id} expired at`);
    expect(status(db, id)).toBe("EXPIRED");
  });

  it("an approval that arrives with a clock set back is too late, and expireDue sees the floor too", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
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
    const db = permitTypedApprovals(openDb(":memory:"));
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
    const db = permitTypedApprovals(openDb(":memory:"));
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
    const db = permitTypedApprovals(openDb(":memory:"));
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
    const db = permitTypedApprovals(openDb(":memory:"));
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

  // Integration (4 Dec): review-fixes' B1 rule is the one kept (secureTimeExempt in src/policy/approvals.ts): switching
  // secure time off alone, on the CFO's passkey, runs without a quorum (tested below), so proof-layer-2's case of it
  // being refused is not kept; a stop bundled with a loosening change still is, as here.
  it("a policy change that loosens anything else (a stop bundled with a looser four-eyes limit) is refused without a quorum, as a payment is", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    required(db);
    const mixed = policyChange(db, [{ key: "freeze", from: "off", to: "on" }, { key: "approval.four_eyes_eur", from: "1000.00", to: "" }]);
    approveSigned(db, mixed, T0);
    expect(() => beginExecution(db, mixed, () => {}, at(5))).toThrow("secure time: the CFO's policy requires a time a quorum of Roughtime servers agreed on");
    expect(status(db, mixed)).toBe("APPROVED");
  });

  it("the emergency stop runs without a quorum: a policy change that only tightens is never held by the time gate", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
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

describe("time.secure_required never blocks the emergency stop or a pause (4 Dec review, B1)", () => {
  const required = (db: DB) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?)").run(SECURE_TIME_REQUIRED, T0.toISOString());
  const settingOf = (db: DB, key: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  const change = (db: DB, changes: { key: string; to: string }[]) => proposePolicyChange(db, { changes, reason: "incident" }, "human", T0).proposal_id;

  it("with no quorum, the CFO's emergency stop runs, and a payment is still refused", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    required(db);
    const pay = payment(db, at(60), T0);
    approveSigned(db, pay, T0);
    const stop = change(db, [{ key: STOP_KEY, to: "on" }]);
    approveSigned(db, stop, T0);
    executePolicyChange(db, stop, at(1));
    expect(frozen(db)).toBe(true);
    expect(() => beginExecution(db, pay, () => {}, at(2))).toThrow("secure time");
    expect(status(db, pay)).toBe("APPROVED");
  });

  it("with no quorum, a pause runs with its chain", async () => {
    process.env.KIT11_AGENTS = "on";
    try {
      const db = permitTypedApprovals(openDb(":memory:"));
      required(db);
      const calls: string[] = [];
      const chain: PauseChain = {
        revoke: async (agent) => { calls.push(`revoke ${agent}`); return { tx: "0xtx", credential_hash: "0xold" }; },
        resume: async (agent) => { calls.push(`resume ${agent}`); return { tx: "0xtx", credential_hash: "0xnew" }; },
      };
      const p = change(db, [{ key: "pause.support", to: "on" }]);
      approveSigned(db, p, T0);
      await executePauseChange(db, p, chain, at(1));
      expect(paused(db, "support")).toBe(true);
      expect(calls).toEqual(["revoke support"]);
      // Resuming loosens: it waits for a quorum like a payment.
      const r = change(db, [{ key: "pause.support", to: "off" }]);
      approveSigned(db, r, T0);
      await expect(executePauseChange(db, r, chain, at(2))).rejects.toThrow("secure time");
      expect(paused(db, "support")).toBe(true);
    } finally {
      delete process.env.KIT11_AGENTS;
    }
  });

  it("with no quorum, switching secure time off runs on the CFO's passkey", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    required(db);
    const off = change(db, [{ key: SECURE_TIME_REQUIRED, to: "off" }]);
    approveSigned(db, off, T0);
    executePolicyChange(db, off, at(1));
    expect(settingOf(db, SECURE_TIME_REQUIRED)).toBe("off");
  });

  it("refused: switching secure time off without a passkey, or together with another loosening", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    required(db);
    // No passkey enrolled, so a typed approval is accepted by decide(): it is still no passkey, and it waits.
    const typed = change(db, [{ key: SECURE_TIME_REQUIRED, to: "off" }]);
    const row = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(typed) as { terms_sha256: string };
    decide(db, { proposalId: typed, decision: "APPROVED", typedPrefix: row.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, T0);
    expect(() => executePolicyChange(db, typed, at(1))).toThrow("secure time");
    expect(settingOf(db, SECURE_TIME_REQUIRED)).toBe("on");
    // A passkey, but riding a second loosening along with it: refused, nothing applied.
    const both = change(db, [{ key: SECURE_TIME_REQUIRED, to: "off" }, { key: "ap.alone_eur", to: "500.00" }]);
    approveSigned(db, both, T0);
    expect(() => executePolicyChange(db, both, at(1))).toThrow("secure time");
    expect(settingOf(db, SECURE_TIME_REQUIRED)).toBe("on");
    // Any other loosening on its own waits too.
    const raise = change(db, [{ key: "ap.alone_eur", to: "500.00" }]);
    approveSigned(db, raise, T0);
    expect(() => executePolicyChange(db, raise, at(1))).toThrow("secure time");
  });

  it("Purser Cloud's engine measures no Roughtime, so it refuses to switch secure time on, and says why", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const kept = new Map<string, Buffer>();
    useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! });
    const bank = standInBank({ load: () => null, save: () => {} });
    new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Cloud Co", lang: "en" }, vault: null, feed: null });
    expect(secureTimeUnavailable(db)).toBe(SECURE_TIME_UNAVAILABLE_IN_ENGINE);
    expect(() => change(db, [{ key: SECURE_TIME_REQUIRED, to: "on" }])).toThrow(`cannot be switched on here: ${SECURE_TIME_UNAVAILABLE_IN_ENGINE}`);
    // A runner's ledger can.
    const runner = permitTypedApprovals(openDb(":memory:"));
    expect(secureTimeUnavailable(runner)).toBeNull();
    expect(change(runner, [{ key: SECURE_TIME_REQUIRED, to: "on" }])).toMatch(/^P-/);
  });
});

describe("audit timestamps", () => {
  it("a row stamped before a verified floor recorded earlier in the chain is listed", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await refresh(db, servers(() => at(120).getTime()), at(120));
    audit(db, "system", "test.after", null, {}, at(30));
    audit(db, "system", "test.honest", null, {}, at(121));
    expect(auditTimeAnomalies(db).map((r) => r.event)).toEqual(["test.after"]);
  });
});
