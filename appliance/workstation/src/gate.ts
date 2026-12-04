// The operator's gate for anything that changes something outside this machine (a release, a signed tag, a published
// post, the knowledge base's push, a Defense run that sends this machine's configuration to the API, a sealed token):
// the operator's PIN (scrypt, with the Purser OS lockout) AND a touch of their FIDO2 key over a challenge bound to the
// exact action. Reuses the Purser OS shell's auth.ts (the same PIN record format, lockout and libfido2 touch), with
// this gate's own domain, so a touch given for a settings change can never be replayed as a release, or the reverse.
//
// Money is not here: a payment approval is the vault's, on its trusted prompt, with the CFO's key (vault.ts).
import { createHash, randomBytes } from "node:crypto";
import { afterFailure, type Lockout, type OperatorKey, PIN_RE, type Touch, verifyPin } from "../../shell/src/auth.js";
import { canonical } from "../../shell/src/settings.js";

export const OUTWARD_DOMAIN = "purser-ws/outward/v1";

/** SHA-256(domain || SHA-256(canonical(action))): what the key signs for this exact action. */
export function outwardChallenge(action: unknown): Buffer {
  const inner = createHash("sha256").update(canonical(action)).digest();
  return createHash("sha256").update(OUTWARD_DOMAIN).update(inner).digest();
}

export interface GateState { pinRecord: string | null; key: OperatorKey | null; lockout: Lockout }
export type GateResult = { ok: true } | { ok: false; code: "no_operator" | "no_pin" | "locked" | "wrong_pin" | "no_touch"; reason: string };

/**
 * Check the PIN, then the touch. Returns the new lockout state with the result (the caller writes it back).
 * Neither the PIN nor anything about it is logged or returned.
 */
export function gate(st: GateState, action: unknown, pin: unknown, touch: Touch, now: number): { result: GateResult; lockout: Lockout } {
  const l = st.lockout;
  if (!st.pinRecord || !st.key) return { result: { ok: false, code: "no_operator", reason: "no operator PIN and key are enrolled: outward actions are refused" }, lockout: l };
  if (l.locked_until > now) return { result: { ok: false, code: "locked", reason: `locked after too many wrong PINs until ${new Date(l.locked_until).toISOString()}` }, lockout: l };
  if (typeof pin !== "string" || !PIN_RE.test(pin)) return { result: { ok: false, code: "no_pin", reason: "the operator's PIN is needed" }, lockout: l };
  if (!verifyPin(st.pinRecord, pin)) {
    const next = afterFailure(l, now);
    return { result: { ok: false, code: "wrong_pin", reason: "wrong PIN" }, lockout: next };
  }
  const t = touch(outwardChallenge(action), st.key);
  if (!t.ok) return { result: { ok: false, code: "no_touch", reason: `the security key: ${t.reason}` }, lockout: { ...l, failures: 0 } };
  return { result: { ok: true }, lockout: { ...l, failures: 0 } };
}

/**
 * One-time grants (purser-gated): after the PIN and the touch pass for a task, the gate issues a grant bound to that
 * task's exact hash, valid for one use within GRANT_MS. The executor redeems it; a grant for one task never runs
 * another, and none runs twice.
 */
export const GRANT_MS = 60_000;
export function createGrants(now: () => number = Date.now, id: () => string = () => randomBytes(16).toString("hex")) {
  const live = new Map<string, { task: string; until: number }>();
  const hashOf = (task: unknown) => outwardChallenge(task).toString("hex");
  return {
    issue(task: unknown): string { const g = id(); live.set(g, { task: hashOf(task), until: now() + GRANT_MS }); return g; },
    redeem(grant: unknown, task: unknown): boolean {
      if (typeof grant !== "string") return false;
      const g = live.get(grant);
      live.delete(grant as string);
      return !!g && g.until > now() && g.task === hashOf(task);
    },
  };
}
