// Three implementations of the execution guard's decision must agree (docs/security/verified-core.md):
//   - the TLA+ model's guard, as TLC printed its verdicts (formal/vectors/approval-guard.json);
//   - the verified Rust core (verified/guard-core, model-checked with Kani), as the pinned WebAssembly build;
//   - the TypeScript guard itself (beginExecution and hashFirst), on a ledger built to each vector.
// Every vector runs through the Rust core; the base group (whose ledger this suite can build) through all three. The
// refusals come first: a cent changed, a wrong policy, a revoked key, a tampered input, a tampered module.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalTerms, termsHash, type Terms } from "../src/lib/terms.js";
import { beginExecution } from "../src/policy/approvals.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { GUARD_CORE_WASM_SHA256, GUARD_CORE_WASM_URL, guardCore, loadGuardCore, type GuardIn, type GuardOut } from "../src/verified/guardCore.js";
import { NOW, outcome, termsOf, vectorsFile, worldOf, type View } from "./support/formalWorld.js";

const file = vectorsFile();
const T0 = NOW.getTime();
const MIN = 60_000;
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
/** The approval challenge: SHA-256("purser/approve/v1" || the 32 bytes of the terms hash). */
const challenge = (hex: string) => sha(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(hex, "hex")]));
const KEY: Record<string, number> = { kC: 1, kH: 2, kA: 3 };
const PERSON: Record<string, number> = { kC: 1, kH: 1, kA: 2 };
const NOTARY: Record<string, number> = { N1: 0, N2: 1, N3: 2 };
const BILL = sha("bill:BTX-1");

/** The model's refusal for the core's (the model folds "no approval" into its hash check). */
const MODEL_REFUSAL: Record<string, string> = { Hash: "hash", NoApproval: "hash", Key: "key", Legs: "legs", Quorum: "quorum", Payee: "payee" };

/** The core's input for a vector: the model's view, with every check the model does not have set to pass. */
function inputOf(v: View): GuardIn {
  const terms = termsOf("P-0001");
  const h = (t: string) => termsHash(terms[t]!);
  const enrolled = new Set(v.log.filter((e) => e.ev === "enrol").map((e) => e.k));
  const revoked = new Set(v.log.filter((e) => e.ev === "revoke").map((e) => e.k));
  const tier = v.tier[v.t]!;
  return {
    terms: canonicalTerms(terms[v.t]!),
    status: "APPROVED",
    column_sha256: h(v.sha),
    column_expires_at_ms: T0 + 60 * MIN,
    approval: v.appr.t === "none" ? null : { approved: true, approved_sha256: h(v.appr.t), method: "passkey", approved_at_ms: T0 - 30 * MIN, people_named: 1, keys: [KEY[v.appr.k]!], within: null },
    sigs: v.sigs.map(([l, k, t]) => ({ leg: l as "es" | "ml", key: KEY[k]!, message: challenge(h(t)) })),
    // A key the log enrols went through the enrolment ceremony (sealed); one only in the database table did not.
    keys: [...new Set([...enrolled, ...v.dbKeys])].map((k) => ({ id: KEY[k]!, person: PERSON[k]!, sealed: enrolled.has(k), active: !revoked.has(k) })),
    log: {
      on: true,
      consistent: v.logOk,
      entries: v.log.map((e) => (e.ev === "enrol" ? { ev: "enrol" as const, key: KEY[e.k]!, ty: e.ty as "classical" | "hybrid", endorsed: e.how === "endorsed" } : { ev: "revoke" as const, key: KEY[e.k]! })),
      cooled: v.cooled.map((k) => KEY[k]!),
    },
    cosigs: v.rows.map(([n, t]) => ({ notary: NOTARY[n]!, terms_sha256: h(t), valid: v.cos.some(([cn, ct]) => cn === n && ct === t) })),
    payee: v.t !== "t2" ? { state: "established" }
      : v.payee === "passed" ? { state: "cooling", not_before_ms: T0 - MIN }
      : v.payee === "cooling" ? { state: "cooling", not_before_ms: T0 + 60 * MIN }
      : v.payee === "vetoed" ? { state: "vetoed" } : { state: "unknown" },
    bill: BILL,
    ledger: [],
    clock: { now_ms: T0, floor_ms: null, ceiling_ms: null, fresh: true },
    audit_chain_intact: true,
    checkpoint_ok: true,
    policy: {
      secure_time_required: false, cancel_window_ms: 0, four_eyes: false, pq_leg_required: false, small_amount_cents: 0,
      notary: tier === "A" ? null : { currency: "EUR", stands: true, tiers: [{ above_cents: 0, k: tier === "B" ? 1 : 2, from: tier === "B" ? [0, 1] : [0, 1, 2] }] },
    },
  };
}

/** The core's verdict in the model's words. */
const inModelWords = (o: GuardOut) => (o.ok ? { pass: true, refusal: "none" } : { pass: false, refusal: MODEL_REFUSAL[o.refusal ?? ""] ?? `core:${o.refusal ?? o.error}` });

describe("the verified guard core (verified/guard-core) as the pinned WebAssembly", () => {
  it("refuses a module that is not the pinned build, and the pinned build has no imports", async () => {
    const bytes = readFileSync(GUARD_CORE_WASM_URL);
    expect(sha(bytes)).toBe(GUARD_CORE_WASM_SHA256);
    expect(WebAssembly.Module.imports(new WebAssembly.Module(bytes))).toEqual([]);
    const tampered = Buffer.from(bytes);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
    expect(sha(tampered)).not.toBe(GUARD_CORE_WASM_SHA256);
    await expect(loadGuardCore()).resolves.toBeDefined();
  });

  it("hashes the canonical terms exactly as termsHash does", async () => {
    const core = await loadGuardCore();
    const terms = termsOf("P-0042");
    for (const t of Object.values(terms)) {
      const v = inputOf({ ...file.vectors[0]!.view });
      expect(core.decide({ ...v, terms: canonicalTerms(t) }).terms_sha256).toBe(termsHash(t));
    }
  });
});

describe("refusals first: the core refuses what the guard refuses", () => {
  const passing = (): GuardIn => inputOf(file.vectors.find((v) => v.group === "base" && v.pass)!.view);

  it("passes the signed, untouched terms (the control for every refusal below)", async () => {
    const core = await loadGuardCore();
    expect(core.decide(passing())).toMatchObject({ ok: true, mode: "begin", may_send: true });
  });

  it("a cent changed: the stored terms, then the hash column too, then the approval row too", async () => {
    const core = await loadGuardCore();
    const edited = { ...termsOf("P-0001").t0!, amount: "12.01" } as Terms;
    const a = { ...passing(), terms: canonicalTerms(edited) };
    expect(core.decide(a)).toMatchObject({ ok: false, refusal: "Hash" });
    const b = { ...a, column_sha256: termsHash(edited) };
    expect(core.decide(b)).toMatchObject({ ok: false, refusal: "Hash" });
    const c = { ...b, approval: { ...b.approval!, approved_sha256: termsHash(edited) } };
    expect(core.decide(c)).toMatchObject({ ok: false, refusal: "Legs" }); // the CFO's signature is over 12.00 only
  });

  it("a wrong policy: code approval in another currency, over the limit, or on an unsigned limit; a quorum missing", async () => {
    const core = await loadGuardCore();
    const p = passing();
    const within = (currency: string, cents: number, signed = true) => ({ ...p, sigs: [], approval: { ...p.approval!, method: "policy" as const, within: { terms_sha256: p.column_sha256, limit: { currency, cents }, limit_signed: signed, mandate_ok: true } } });
    expect(core.decide(within("USD", 50_000))).toMatchObject({ ok: false, refusal: "WithinLimit" });
    expect(core.decide(within("EUR", 1_199))).toMatchObject({ ok: false, refusal: "WithinLimit" });
    expect(core.decide(within("EUR", 50_000, false))).toMatchObject({ ok: false, refusal: "WithinLimit" });
    expect(core.decide(within("EUR", 1_200))).toMatchObject({ ok: true });
    expect(core.decide({ ...p, policy: { ...p.policy, notary: { currency: "EUR", stands: true, tiers: [{ above_cents: 0, k: 1, from: [0, 1] }] } } })).toMatchObject({ ok: false, refusal: "Quorum" });
    expect(core.decide({ ...p, policy: { ...p.policy, notary: { currency: "EUR", stands: false, tiers: [] } } })).toMatchObject({ ok: false, refusal: "Quorum" });
  });

  it("a revoked key: in the passkeys table, or in the key log; and a key the ceremony never sealed", async () => {
    const core = await loadGuardCore();
    const p = passing();
    expect(core.decide({ ...p, keys: p.keys!.map((k) => ({ ...k, active: false })) })).toMatchObject({ ok: false, refusal: "Key" });
    expect(core.decide({ ...p, log: { ...p.log, entries: [...p.log.entries!, { ev: "revoke", key: 1 }] } })).toMatchObject({ ok: false, refusal: "Key" });
    expect(core.decide({ ...p, keys: p.keys!.map((k) => ({ ...k, sealed: false })) })).toMatchObject({ ok: false, refusal: "Key" });
  });

  // B1 (docs/security/verified-core.md, "Why they stay different"): the TypeScript also lets the CFO's passkey switch
  // secure time off alone without a quorum (test/secure-clock.test.ts); the core does not, so it is stricter there and
  // never weaker. A change that only tightens runs without a quorum in both.
  it("B1: without a quorum the core refuses switching secure time off, and runs a stop that only tightens", async () => {
    const core = await loadGuardCore();
    const p = passing();
    const policy = (key: string, from: string, to: string, loosens: boolean): GuardIn => {
      const t = { schema: "kit11.approval-terms/v1", kind: "policy_change", proposal_id: "P-0003", expires_at: new Date(T0 + 60 * MIN).toISOString().replace(/\.\d{3}Z$/, "Z"), changes: [{ key, from, to }] } as unknown as Terms;
      const h = termsHash(t);
      return { ...p, terms: canonicalTerms(t), loosens, column_sha256: h, approval: { ...p.approval!, approved_sha256: h }, sigs: p.sigs!.map((x) => ({ ...x, message: challenge(h) })),
        clock: { ...p.clock, fresh: false }, policy: { ...p.policy, secure_time_required: true } };
    };
    const off = policy("time.secure_required", "on", "off", true);
    expect(core.decide(off)).toMatchObject({ ok: false, refusal: "SecureTime" });
    expect(core.decide({ ...off, clock: { ...off.clock, fresh: true } })).toMatchObject({ ok: true, mode: "begin" });
    expect(core.decide(policy("payments.stopped", "off", "on", false))).toMatchObject({ ok: true, mode: "begin" });
    // The stop still needs the CFO's signature over exactly its terms.
    expect(core.decide({ ...policy("payments.stopped", "off", "on", false), sigs: [] })).toMatchObject({ ok: false });
  });

  it("a second payout for the same bill, and a proposal already begun", async () => {
    const core = await loadGuardCore();
    const p = passing();
    const other = { bill: BILL, request_id: sha("r-other"), approval_sha256: sha("other terms"), status: "SUBMITTING" };
    expect(core.decide({ ...p, ledger: [other] })).toMatchObject({ ok: false, refusal: "OtherPayout" });
    expect(core.decide({ ...p, ledger: [{ ...other, status: "CANCELLED" }] })).toMatchObject({ ok: true });
    expect(core.decide({ ...p, status: "EXECUTING" })).toMatchObject({ ok: false, refusal: "NotRunnable" });
    expect(core.decide({ ...p, status: "EXECUTED" })).toMatchObject({ ok: false, refusal: "NotRunnable" });
  });

  it("a tampered input decides nothing: a hash that is not hex, an unknown field, terms that give no facts", async () => {
    const core = await loadGuardCore();
    const p = passing();
    expect(core.decide({ ...p, column_sha256: "zz" })).toMatchObject({ ok: false, terms_sha256: null });
    expect(core.decide({ ...p, extra: 1 } as unknown as GuardIn)).toMatchObject({ ok: false, terms_sha256: null });
    expect(core.decide({ ...p, terms: p.terms.replace("\"12.00\"", "12") })).toMatchObject({ ok: false, refusal: "NotPorted" });
    expect(core.decide({ ...p, terms: p.terms.replace("invoice_payment", "batch_payment") })).toMatchObject({ ok: false, refusal: "NotPorted" });
  });
});

describe("the model, the TypeScript guard and the verified core decide alike on the conformance vectors", () => {
  it(`all ${file.vectors.length} vectors: the core decides as TLC printed`, async () => {
    const core = await loadGuardCore();
    const disagree: unknown[] = [];
    const tally: Record<string, number> = {};
    for (const v of file.vectors) {
      const got = inModelWords(core.decide(inputOf(v.view)));
      if (got.pass !== v.pass || got.refusal !== v.refusal) disagree.push({ group: v.group, model: { pass: v.pass, refusal: v.refusal }, core: got, view: v.view });
      tally[v.group] = (tally[v.group] ?? 0) + 1;
    }
    expect(disagree).toEqual([]);
    expect(tally).toEqual(Object.fromEntries(Object.entries(file.groups).map(([g, n]) => [g, n.vectors])));
  });

  const base = file.vectors.filter((v) => v.group === "base");
  it(`the ${base.length} base vectors: TLC, beginExecution and hashFirst, and the core, all three`, async () => {
    const core = await loadGuardCore();
    let passed = 0;
    for (const v of base) {
      const { db, id } = await worldOf(v.view);
      const ts = { hashFirst: outcome(() => hashFirst(db, id, NOW)).pass, beginExecution: outcome(() => beginExecution(db, id, () => {}, NOW)).pass };
      const rust = inModelWords(core.decide(inputOf(v.view)));
      expect({ view: v.view, ...ts, core: rust }).toEqual({ view: v.view, hashFirst: v.pass, beginExecution: v.pass, core: { pass: v.pass, refusal: v.refusal } });
      if (v.pass) passed++;
      db.close();
    }
    expect(passed).toBe(file.groups.base!.pass);
  }, 120_000);
});

describe("guardCore loads from bytes in any host", () => {
  it("decides from the raw module too (as a Worker binding would)", async () => {
    const core = await guardCore(readFileSync(GUARD_CORE_WASM_URL));
    expect(core.decide(inputOf(file.vectors[0]!.view)).ok).toBe(file.vectors[0]!.pass);
  });
});
