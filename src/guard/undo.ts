// Undoing what Sentinel Guard did: a person's act, with the passkey, never the guard's and never a model's. The guard
// itself has no undo (./guard.ts GuardPort has none); an adapter offers undo only behind a verified passkey:
//   - Purser Cloud: POST /v1/security/guard/{id}/undo, a signed-in owner with a FRESH passkey assertion (the step-up
//     token, cloud/src/stepUp.ts ASSERTION_ROUTES: the sign-in alone does not count), never a key;
//   - the runner: the restriction is a CFO policy setting (guard.*), switched off only by a policy change the CFO
//     approves with the passkey over its exact terms (src/executors/policyChange.ts), like a pause.
// undo() is the shared check: no proof, a stale proof, a proof of another company or of nobody: refused, logged.

import type { GuardPort } from "./guard.js";

/** How fresh the passkey check behind an undo must be. */
export const UNDO_PROOF_TTL_MS = 5 * 60_000;

/** What an adapter hands over after IT verified a passkey assertion: never built from a request body. */
export interface PasskeyProof {
  kind: "passkey"; tenant: string; person: string; verified_at: string;
  /** The signed-in person's role, when the adapter knows it: the alarm pause is lifted by an owner only (src/policy/alarmPause.ts). */
  role?: string;
}

export interface UndoStore {
  find(tenant: string, id: string): Promise<{ id: string; status: string; action: string; target: string } | null>;
  /** Why this person may not lift it now, in words for them; null: they may. Asked after the proof, before anything is touched. */
  mayLift?(tenant: string, id: string, by: string, now: Date): Promise<string | null>;
  /** Marks it undone and lifts its restriction (adapter's own, tenant-scoped); `proof` goes down where the lift checks it again. */
  lift(tenant: string, id: string, by: string, now: Date, proof: PasskeyProof): Promise<void>;
}

export type UndoResult = { ok: true; id: string } | { ok: false; code: "passkey_required" | "not_found" | "not_active" | "needs_another" | "lift_failed"; why: string };

export async function undo(store: UndoStore, port: Pick<GuardPort, "log">, a: { tenant: string; id: string; proof: PasskeyProof | null | undefined; now: Date }): Promise<UndoResult> {
  const p = a.proof;
  const fresh = !!p && p.kind === "passkey" && p.tenant === a.tenant && /^[A-Za-z0-9_.:@-]{1,80}$/.test(p.person)
    && Date.parse(p.verified_at) <= a.now.getTime() && a.now.getTime() - Date.parse(p.verified_at) < UNDO_PROOF_TTL_MS;
  if (!fresh) {
    await port.log({ tenant: a.tenant, kind: "guard.refused", action: null, target: a.id.slice(0, 120), finding: null, why: "undo refused: it needs a person's fresh passkey check", from: "person" }, a.now);
    return { ok: false, code: "passkey_required", why: "undoing a guard action needs a person's fresh passkey check" };
  }
  const r = await store.find(a.tenant, a.id);
  if (!r) return { ok: false, code: "not_found", why: "no such guard action or proposal of this company" };
  if (r.status !== "active" && r.status !== "waiting") return { ok: false, code: "not_active", why: `it is ${r.status}` };
  let no: string | null;
  // The rule could not be read: not lifted (fail closed).
  try { no = (await store.mayLift?.(a.tenant, a.id, p!.person, a.now)) ?? null; } catch (e) { no = `Purser could not check who may lift this: ${e instanceof Error ? e.message.slice(0, 120) : "error"}. Try again.`; }
  if (no !== null) {
    await port.log({ tenant: a.tenant, kind: "guard.refused", action: null, target: r.target, finding: null, why: `undo refused for ${p!.person}: ${no}`, from: "person" }, a.now);
    return { ok: false, code: "needs_another", why: no };
  }
  try { await store.lift(a.tenant, a.id, p!.person, a.now, p!); } catch (e) {
    // Not lifted (the engine refused or could not be reached): it stays active, and the refusal is logged.
    const why = `not undone: ${e instanceof Error ? e.message.slice(0, 200) : "the lift failed"}`;
    await port.log({ tenant: a.tenant, kind: "guard.refused", action: null, target: r.target, finding: null, why, from: "person" }, a.now);
    return { ok: false, code: "lift_failed", why };
  }
  await port.log({ tenant: a.tenant, kind: "guard.undone", action: null, target: r.target, finding: null, why: `${r.action} on ${r.target} undone by ${p!.person} with the passkey`, from: "person" }, a.now);
  return { ok: true, id: r.id };
}
