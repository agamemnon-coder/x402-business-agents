// One passkey for a pilot (29 Dec 2026, the owner: "a passkey to sign in and to sign with, one time and done"). The first
// owner of a sandbox company makes one passkey, with one Face ID, and it does both: it signs them in, and it is the
// company's approval key. Until then a pilot was asked six times before a first payment: to make the passkey, to try it, to
// make a second one for payments, to bind that one's post-quantum key, for the supplier and for the payment.
//
// How. The page makes the passkey for a challenge the company's own engine drew (its enrolment window, as for every approval
// key), and sends the registration once. It is checked twice, by two parties that do not take each other's word:
//   - here, as the sign-in passkey: the challenge is the one this server handed out for this very invite (an HMAC says so, so
//     nothing is kept), the origin, the relying party, a verified person, one P-256 key (worker/src/webauthn.ts verifyFirstKey);
//   - in the engine, as an approval key: src/engine/host.ts passkeyFinish, unchanged, against its own window and code.
//
// Where. Only for the first owner of a sandbox company (test money; such a company never becomes another kind, ./pilot.ts),
// with its starter key, while the engine holds no approval key. Every other passkey, an invite's, a recovery's, a real
// company's, is made as before: it proves itself by signing, and approval keys are made apart.
//
// What stays. A sign-in is no approval: the engine takes a signature over SHA-256("purser/approve/v1" || terms_sha256) and
// nothing else, and a sign-in signs another challenge (./auth.ts signInChallengeOf). Each payment is its own Face ID.
import { verifyFirstKey } from "../../worker/src/webauthn.js";
import { cfosBeside } from "./cfoStop.js";
import { sameString } from "./crypto.js";
import type { EngineApi } from "./engine/api.js";
import { hmacHex } from "./hmacHex.js";
import { requirePasskeyAaguid } from "./passkeyAaguid.js";
import { companyMode } from "./pilot.js";
import type { Sql } from "./store.js";

export interface FirstKeyOffer { challenge: string; code: string; proof: string }
interface Where { sql: Sql; sessionSecret: string; engine?: ((tenantId: string) => EngineApi) | undefined; rpId: string; origin: string }

const proofOf = (secret: string, tenantId: string, enrolmentId: string, challenge: string): Promise<string> => hmacHex(secret, ["purser/first-key/v1", tenantId, enrolmentId, challenge].join("\n"));

/**
 * Whether this company's first owner may make one passkey for both: a sandbox company, whose engine holds no approval key,
 * and where no CFO has a passkey already: then a new approval key goes the engine's own way, with that CFO told first.
 * Answers yes or no, never the engine itself: a remote one answers any name that is asked of it, `then` too, so a promise of
 * one never settles.
 */
async function mayOffer(w: Where, e: EngineApi, a: { tenantId: string; userId: string; now: Date }): Promise<boolean> {
  if ((await cfosBeside(w.sql, a.tenantId, a.userId, a.now)).some((p) => p.passkey)) return false;
  return !!(await companyMode(w.sql, a.tenantId))?.sandbox && !((await e.status()).passkeys ?? []).length;
}

/** Beside the starter key's invite: the engine's challenge for a key that does both. Null where it may not be, or the engine did not answer: the passkey is then made as before. */
export async function offerFirstKey(w: Where, a: { tenantId: string; userId: string; enrolmentId: string; now: Date }): Promise<FirstKeyOffer | null> {
  try {
    const e = w.engine?.(a.tenantId);
    if (!e || !(await mayOffer(w, e, a))) return null;
    const s = await e.passkeyStart({ rpId: w.rpId, origin: w.origin }, undefined, { person: a.userId });
    return { challenge: s.challenge, code: s.code, proof: await proofOf(w.sessionSecret, a.tenantId, a.enrolmentId, s.challenge) };
  } catch { return null; }
}

/** The registration as the sign-in passkey, checked here against the challenge of this invite; or why not. */
export async function firstKeyOf(w: Where, a: { tenantId: string; enrolmentId: string; challenge: string; proof: string; registration: unknown }): Promise<{ ok: true; id: string; x: string; y: string; counter: number } | { ok: false; why: string }> {
  if (!(await companyMode(w.sql, a.tenantId))?.sandbox) return { ok: false, why: "only a sandbox company's first passkey does both" };
  if (!sameString(a.proof, await proofOf(w.sessionSecret, a.tenantId, a.enrolmentId, a.challenge))) return { ok: false, why: "not the challenge of this invite" };
  return verifyFirstKey(a.registration, { challenge: a.challenge, origin: w.origin, rpId: w.rpId });
}

/**
 * The same registration as the company's approval key, checked by the engine against its own window. Answers the key as the
 * engine wrote it, or null: the person is in all the same, and is asked for an approval key at their first payment, as before.
 */
export async function alsoApproves(w: Where, a: { tenantId: string; userId: string; name: string; code: string; registration: unknown; coolingOffMs: number; now: Date }): Promise<{ credential_id: string; how: string; cooling_until: string | null } | null> {
  try {
    const e = w.engine?.(a.tenantId);
    if (!e || !(await mayOffer(w, e, a))) return null;
    await requirePasskeyAaguid(w.sql, a.tenantId, a.registration);
    const out = await e.passkeyFinish({ code: a.code, credential: a.registration, label: a.name, person: a.userId, coolingOffMs: a.coolingOffMs });
    return out.ok ? { credential_id: out.credential_id, how: out.how, cooling_until: out.cooling_until } : null;
  } catch { return null; }
}
