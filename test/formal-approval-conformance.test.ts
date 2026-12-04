// Model and code cannot drift apart silently (docs/evidence/formal-model.md, "Linked to the code"). The vectors in
// formal/vectors/approval-guard.json are what the model's execution guard (formal/ApprovalGuard.tla, the operator the
// state machine PurserApproval.tla runs) decides on each input, as TLC printed it; npm run formal fails while the file
// differs from TLC's output. Here every vector of a group whose code is on this branch is replayed against the REAL
// guard: a test ledger is built to the vector (the stored terms and hash column, the approval row, the stored passkey
// signature, a revoked or unknown key), and beginExecution and hashFirst must decide what the model decides; where they
// pass, the terms they return must be the stored terms the model pays.
//
// The groups of the 4 December rules are replayed the same way, each on a ledger built the real way to its view: the
// notary quorum (a notary policy adopted from its genesis pin, the notaries' co-signature rows), the new-payee cooling-off
// (a payee added with the CFO's passkey, its cooling-off running or over, or blocked by the CFO; the invoice executor's
// own payee checks run inside the lock), and the hybrid passkey's two legs (a hybrid key replacing the classical one, its
// post-quantum leg bound), and the approver-key log (the key log on, an operator-enrolled key cooling off or cooled off,
// classical or hybrid, revoked in the log, a forked log). A group whose code is in the tree and that is not bound fails
// the tripwire: a binding is written when the code lands, not forgotten.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { InvoicePaymentTerms } from "../src/agents/euroBill.js";
import type { DB } from "../src/db/open.js";
import { holdReason, payeeReason } from "../src/executors/invoicePayment.js";
import { beginExecution } from "../src/policy/approvals.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { hybridWorldOf, keylogWorldOf, NOW, notaryRows, notaryTierWorld, outcome, payeeWorldOf, ROOT, vectorsFile, worldOf, type Vector } from "./support/formalWorld.js";

const file = vectorsFile();

/** The code each group needs, and whether this branch binds the group to the real guard. */
const GROUPS: Record<string, { code: string[]; bound: boolean; what: string }> = {
  base: { code: ["src/policy/approvals.ts", "src/policy/hashFirst.ts", "src/policy/signedApproval.ts"], bound: true, what: "hash re-check, passkey signature over the exact terms, revoked or unknown key" },
  // The paths the merged branches use (integration, 4 Dec 2026): the leg model of pq-native-passkey with pq-hybrid-passkey's
  // worker kind (src/passkey/pqLeg.ts, its guard src/passkey/pqLegGuard.ts); key-transparency's src/keylog/log.ts;
  // approval-notary and notary-fixes' src/notary/guard.ts; payment-controls-2's src/policy/payeeCooling.ts.
  hybrid: { code: ["src/passkey/pqLeg.ts", "src/passkey/pqLegGuard.ts"], bound: true, what: "the hybrid passkey's ES256 and ML-DSA legs, no downgrade" },
  keylog: { code: ["src/keylog/log.ts"], bound: true, what: "the approver-key log: active at a consistent head, operator keys cool off" },
  notary: { code: ["src/notary/guard.ts"], bound: true, what: "the notary quorum: distinct pinned notaries per tier" },
  payee: { code: ["src/policy/payeeCooling.ts"], bound: true, what: "the new-payee cooling-off" },
};

describe("the model's guard and the real guard decide alike (formal/vectors/approval-guard.json)", () => {
  it("the vectors file is the model's, with every group named here", () => {
    expect(file.vectors.length).toBeGreaterThan(300);
    expect(Object.keys(file.groups).sort()).toEqual(Object.keys(GROUPS).sort());
    for (const [g, n] of Object.entries(file.groups)) expect(file.vectors.filter((v) => v.group === g)).toHaveLength(n.vectors);
    // Both verdicts occur in every group: a vector set where everything passes (or nothing does) proves little.
    for (const [g, n] of Object.entries(file.groups)) expect([g, n.pass > 0 && n.pass < n.vectors]).toEqual([g, true]);
  });

  const base = file.vectors.filter((v) => v.group === "base");
  it(`replays the ${base.length} base vectors against beginExecution and hashFirst`, async () => {
    let passed = 0;
    for (const v of base) {
      const { db, id, terms } = await worldOf(v.view);
      const first = outcome(() => hashFirst(db, id, NOW));
      const begin = outcome(() => beginExecution(db, id, () => {}, NOW));
      const got = { vector: v.view, hashFirst: first.pass, beginExecution: begin.pass };
      expect(got).toEqual({ vector: v.view, hashFirst: v.pass, beginExecution: v.pass });
      if (begin.pass) {
        // What the real guard hands the executor is the stored terms the model pays, and the CFO signed exactly them.
        expect(begin.value).toEqual(terms[v.view.t]);
        expect(v.view.appr.t).toBe(v.view.t);
        passed++;
      }
      db.close();
    }
    expect(passed).toBe(file.groups.base!.pass);
  }, 120_000);

  /**
   * One vector against the real guard on a ledger built to it: hashFirst and beginExecution decide what the model decides;
   * where they pass, beginExecution hands over the stored terms; where they refuse, for the reason `because` names. The
   * proposal is put back to APPROVED afterwards, so the next vector of the same world starts where this one did. True
   * when it passed.
   */
  function replay(v: Vector, db: DB, id: string, now: Date, because: RegExp, o: { preconditions?: (t: never) => void; lockOnly?: boolean } = {}): boolean {
    const stored = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as unknown;
    const first = outcome(() => hashFirst(db, id, now));
    const begin = outcome(() => beginExecution(db, id, o.preconditions ?? (() => {}), now));
    const why = (r: ReturnType<typeof outcome>) => (r.pass ? "passed" : r.why);
    // `lockOnly`: a check the guard makes only inside its write lock (the payee's cooling-off and the executor's own
    // preconditions); hashFirst, the earlier check before any outside call, does not make it and passes these vectors.
    expect({ vector: v.view, hashFirst: first.pass, beginExecution: begin.pass, why: [why(first), why(begin)] })
      .toEqual({ vector: v.view, hashFirst: o.lockOnly ? true : v.pass, beginExecution: v.pass, why: [why(first), why(begin)] });
    // A refusal is for the model's reason (the check it names first), in the code's own words.
    if (!first.pass) expect(first.why).toMatch(because);
    if (!begin.pass) expect(begin.why).toMatch(because);
    if (begin.pass) {
      expect(begin.value).toEqual(stored);
      expect(v.view.appr.t).toBe(v.view.t);
      db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    }
    return begin.pass;
  }

  const notary = file.vectors.filter((v) => v.group === "notary");
  it(`replays the ${notary.length} notary vectors against notaryRefusal in hashFirst and beginExecution`, async () => {
    let passed = 0;
    for (const tier of ["B", "C"] as const) {
      const w = await notaryTierWorld(tier);
      for (const v of notary.filter((x) => x.view.tier[x.view.t] === tier)) {
        // The model's base of every notary vector: the CFO's classical key, its signature over t0, a consistent log.
        expect([v.view.t, v.view.sha, v.view.appr.k, v.view.appr.t, v.view.sigs, v.view.log.length]).toEqual(["t0", "t0", "kC", "t0", [["es", "kC", "t0"]], 1]);
        const now = new Date();
        notaryRows(w, v.view, now);
        if (replay(v, w.db, w.proposalId, now, /distinct notar(y|ies) of N1, N2(, N3)? must co-sign these exact terms/)) passed++;
      }
      w.db.close();
    }
    expect(passed).toBe(file.groups.notary!.pass);
  }, 300_000);

  const payee = file.vectors.filter((v) => v.group === "payee");
  it(`replays the ${payee.length} payee vectors against coolingRefusal in beginExecution, with the invoice executor's own payee checks (inside the lock)`, async () => {
    let passed = 0;
    for (const v of payee) {
      expect([v.view.sha, v.view.appr.k, v.view.appr.t, v.view.sigs]).toEqual([v.view.t, "kC", v.view.t, [["es", "kC", v.view.t]]]);
      const { db, id } = await payeeWorldOf(v.view);
      // The invoice executor's preconditions (src/executors/invoicePayment.ts), run by beginExecution inside its lock:
      // the payee on file and active, and not blocked by the CFO.
      const executor = (t: InvoicePaymentTerms) => { const why = payeeReason(db, t) ?? holdReason(db, t, NOW); if (why) throw new Error(why); };
      // Each refusal for its own control: cooling, the cooling-off (coolingRefusal); vetoed, the CFO's block of the payee
      // (holdReason); absent, an account never added, which is no payee on file (payeeReason).
      const because = { cooling: /cooling-off: Attacker Ltd's account was added .* it cools off until/, vetoed: /Attacker Ltd is blocked by the CFO policy/, absent: /the approved payee ben_attacker_never_added is no longer the active account of Attacker Ltd \(missing\)/, passed: /^$/ }[v.view.payee]!;
      if (replay(v, db, id, NOW, because, { preconditions: executor as (t: never) => void, lockOnly: true })) passed++;
      db.close();
    }
    expect(passed).toBe(file.groups.payee!.pass);
  }, 120_000);

  const hybrid = file.vectors.filter((v) => v.group === "hybrid");
  it(`replays the ${hybrid.length} hybrid vectors against the passkey's ES256 leg and pqLegRefusal's ML-DSA leg`, async () => {
    let passed = 0;
    for (const v of hybrid) {
      expect([v.view.t, v.view.sha, v.view.appr.t, v.view.log.map((e) => `${e.ev} ${e.k} ${e.ty} ${e.how}`)]).toEqual(["t0", "t0", "t0", ["enrol kC classical endorsed", "enrol kH hybrid endorsed", "revoke kC none none"]]);
      const { db, id } = await hybridWorldOf(v.view);
      // key: kC was revoked when kH replaced it; legs: a leg of kH whose signature does not verify over the exact terms.
      const because = v.refusal === "key" ? /whose key was revoked before the payment began/ : /no stored passkey signature verifies over its exact terms \(.*\)|the stored post-quantum signature does not verify over the exact terms/;
      if (replay(v, db, id, NOW, because)) passed++;
      db.close();
    }
    expect(passed).toBe(file.groups.hybrid!.pass);
  }, 120_000);

  const keylog = file.vectors.filter((v) => v.group === "keylog");
  it(`replays the ${keylog.length} keylog vectors against keyLogRefusal and pqRequired, with the key log on`, async () => {
    let passed = 0;
    for (const v of keylog) {
      expect([v.view.t, v.view.sha, v.view.appr.t, v.view.log[0]]).toEqual(["t0", "t0", "t0", { ev: "enrol", k: "kC", ty: "classical", how: "endorsed" }]);
      const { db, id } = await keylogWorldOf(v.view);
      // key: a forked log refuses every key; kA approves nothing before its cooling-off ends (checked first), nor once the
      // log revoked it.
      const because = !v.view.logOk ? /the company's key log does not verify \(its tree head of \d+ entries is not consistent/
        : v.view.cooled.length === 0 ? /was enrolled on an operator's word and approves nothing before/ : /was revoked in the key log/;
      if (replay(v, db, id, NOW, because)) passed++;
      db.close();
    }
    expect(passed).toBe(file.groups.keylog!.pass);
  }, 120_000);

  it("tripwire: a group's code in the tree is bound to its vectors", () => {
    for (const [g, spec] of Object.entries(GROUPS)) {
      const present = spec.code.every((p) => existsSync(join(ROOT, p)));
      // An unbound group whose code has landed fails here: write its binding in this file (worldOf for that group).
      expect({ group: g, what: spec.what, codePresent: present, bound: spec.bound || !present }).toEqual({ group: g, what: spec.what, codePresent: present, bound: true });
    }
  });
});
