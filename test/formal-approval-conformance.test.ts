// Model and code cannot drift apart silently (docs/evidence/formal-model.md, "Linked to the code"). The vectors in
// formal/vectors/approval-guard.json are what the model's execution guard (formal/ApprovalGuard.tla, the operator the
// state machine PurserApproval.tla runs) decides on each input, as TLC printed it; npm run formal fails while the file
// differs from TLC's output. Here every vector of a group whose code is on this branch is replayed against the REAL
// guard: a test ledger is built to the vector (the stored terms and hash column, the approval row, the stored passkey
// signature, a revoked or unknown key), and beginExecution and hashFirst must decide what the model decides; where they
// pass, the terms they return must be the stored terms the model pays.
//
// Groups whose code is not on this branch yet (the hybrid passkey's two legs, the approver-key log, the notary quorum,
// the new-payee cooling-off) are not replayed: a tripwire fails this test as soon as that code is in the tree and its
// group is still unbound, so a binding is written when the code lands, not forgotten.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { beginExecution } from "../src/policy/approvals.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { NOW, outcome, ROOT, vectorsFile, worldOf } from "./support/formalWorld.js";

const file = vectorsFile();

/** The code each group needs, and whether this branch binds the group to the real guard. */
const GROUPS: Record<string, { code: string[]; bound: boolean; what: string }> = {
  base: { code: ["src/policy/approvals.ts", "src/policy/hashFirst.ts", "src/policy/signedApproval.ts"], bound: true, what: "hash re-check, passkey signature over the exact terms, revoked or unknown key" },
  // The paths the merged branches use (integration, 4 Dec 2026): the leg model of pq-native-passkey with pq-hybrid-passkey's
  // worker kind (src/passkey/pqLeg.ts, its guard src/passkey/pqLegGuard.ts); key-transparency's src/keylog/log.ts;
  // approval-notary and notary-fixes' src/notary/guard.ts; payment-controls-2's src/policy/payeeCooling.ts.
  hybrid: { code: ["src/passkey/pqLeg.ts", "src/passkey/pqLegGuard.ts"], bound: false, what: "the hybrid passkey's ES256 and ML-DSA legs, no downgrade" },
  keylog: { code: ["src/keylog/log.ts"], bound: false, what: "the approver-key log: active at a consistent head, operator keys cool off" },
  notary: { code: ["src/notary/guard.ts"], bound: false, what: "the notary quorum: distinct pinned notaries per tier" },
  payee: { code: ["src/policy/payeeCooling.ts"], bound: false, what: "the new-payee cooling-off" },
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

  it("tripwire: a group's code in the tree is bound to its vectors", () => {
    for (const [g, spec] of Object.entries(GROUPS)) {
      const present = spec.code.every((p) => existsSync(join(ROOT, p)));
      // An unbound group whose code has landed fails here: write its binding in this file (worldOf for that group).
      expect({ group: g, what: spec.what, codePresent: present, bound: spec.bound || !present }).toEqual({ group: g, what: spec.what, codePresent: present, bound: true });
    }
  });
});
