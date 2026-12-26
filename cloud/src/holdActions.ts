// A person's passkey bound to one action that ends a hold (round 7, the fifth review's item 1;
// docs/security/fraud-defense.md "6. The same invoice under another supplier"). Rejecting an invoice that ends a
// possible clone's hold, releasing two invoices as both genuine, and asking the payee's bank again each loosen what holds
// a payment. A five-minute step-up would cover any action in that window; here, as the lost-laptop report does
// (./deviceLost.ts), the passkey signs one statement once:
//
//   POST /v1/engine/hold-actions/challenge  { action, target, other?, text }  -> { challenge_id, statement_sha256, nonce }
//   then the action's own route with         { ..., challenge_id, credential_id, assertion }
//
// The statement is canonical JSON of the action, the company (the caller's tenant), the target (the invoice or payee
// id), the other invoice (or null) and the SHA-256 of the text (the reason, the note, or the IBAN as written without
// spaces, upper case): a check made for one invoice, another action, another text or another company does not verify.
// The passkey signs SHA-256("purser/hold-action/v1" || 0x01 || statement_sha256 || nonce), its own domain, never an
// approval's; the page derives it. The challenge is a row in `challenges` (id "h…", this company's), bound to the person
// who asked, valid HOLD_CHALLENGE_TTL_MS, and consumed by a marker only this request writes: a second use finds it used.
// 22 Dec 2026, two more acts bound the same way: setting the company's own account for bank files (own_account: the text is
// its name, IBAN and BIC, so a stolen session cannot swap one of them inside a step-up's five minutes), and clearing a
// bank statement line that keeps a payment on "check" (clear_check: bound to what the bank said and exactly the lines shown).
// And ending the hold on one invoice (clear_hold, "I checked it, carry on": bound to the SHA-256 of the invoice's content
// and exactly the reasons shown, src/lib/holdClear.ts, so one more reason or a changed invoice makes it void).
// And paying a bill yourself that its supplier says it collects (release_debit: bound to the latest notice shown, N-…, so
// a mail that came since makes it void).
// And setting a supplier's own correction aside where no invoice of it is left to reject (set_aside, 24 Dec 2026: bound to
// that correction and to its invoice as it stands, ./a2aCorrections.ts setAsideNow).
// And closing a difference with the bank where nobody else can sign (close_difference, 26 Dec 2026: bound to the hash of
// what the difference says, src/finance/exceptions.ts differenceSha256, and to the note).
// A session only; the signer is the signed-in person, with their own sign-in passkey. Every query carries the tenant id.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import type { Sql } from "./store.js";

export const HOLD_ACTION_TAG = "purser/hold-action/v1";
export const HOLD_CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_OPEN = 8;
export const HOLD_ACTIONS = ["reject", "release_copy", "ask_bank", "own_account", "clear_check", "clear_hold", "release_debit", "set_aside", "throw_file", "close_difference"] as const;
export type HoldAction = (typeof HOLD_ACTIONS)[number];

const Target = z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,80}$/);
export const HoldChallengeBody = z.object({ action: z.enum(HOLD_ACTIONS), target: Target, other: Target.optional(), text: z.string().trim().min(1).max(500) }).strict();
export const HoldAssertion = z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict();
export const HoldProof = {
  challenge_id: z.string().regex(/^h[A-Za-z0-9_-]{16,64}$/),
  credential_id: z.string().min(16).max(512).regex(/^[A-Za-z0-9_-]+$/),
  assertion: HoldAssertion,
};

/** What the passkey's signature is about, exactly. */
export interface HoldStatement { action: HoldAction; company: string; target: string; other: string | null; text: string }

/** What a clear_check is bound to, in `other`: the owner's answer, then every line it is about. */
export const clearCheckOther = (answer: string, lines: readonly string[]): string => [answer, ...lines].join(",");

/** What a throw_file is bound to, in `other`: the file, and how often it was downloaded when the owner was asked. */
export const throwFileOther = (xmlSha256: string, downloads: number): string => `${xmlSha256},${downloads}`;

/** The company's own account as one text: the name trimmed, the IBAN and the BIC without spaces, upper case, a line each. */
export const ownAccountText = (a: { name: string; iban: string; bic: string }): string =>
  [a.name.trim(), a.iban.replace(/\s+/g, "").toUpperCase(), a.bic.replace(/\s+/g, "").toUpperCase()].join("\n");

/** The text as it is bound: an IBAN without spaces, upper case; an account by its three values; anything else trimmed. */
export function boundText(action: HoldAction, text: string): string {
  const lines = action === "own_account" ? text.split("\n") : [];
  // Three lines or the text as it is: a name with a line break in it never reads as another account.
  if (lines.length === 3) return ownAccountText({ name: lines[0]!, iban: lines[1]!, bic: lines[2]! });
  return action === "ask_bank" ? text.replace(/\s+/g, "").toUpperCase() : text.trim();
}

/** SHA-256 (hex) of the canonical statement: keys in a fixed order, the text by its own SHA-256. */
export function holdStatementSha256(s: HoldStatement): string {
  const canonical = JSON.stringify({ action: s.action, company: s.company, other: s.other, target: s.target, text_sha256: createHash("sha256").update(boundText(s.action, s.text), "utf8").digest("hex"), v: 1 });
  return createHash("sha256").update(HOLD_ACTION_TAG, "utf8").update(Buffer.from([0])).update(canonical, "utf8").digest("hex");
}

/** What the passkey signs (base64url): the statement's own domain, never an approval's or a sign-in's. */
export function holdChallengeOf(statementSha256: string, nonceB64u: string): string {
  if (!/^[0-9a-f]{64}$/.test(statementSha256) || !/^[A-Za-z0-9_-]{43}$/.test(nonceB64u)) throw new Error("a statement hash is 64 hex and a nonce 32 bytes of base64url");
  return createHash("sha256").update(HOLD_ACTION_TAG, "utf8").update(Buffer.from([1])).update(Buffer.from(statementSha256, "hex")).update(Buffer.from(nonceB64u, "base64url")).digest("base64url");
}

type Refusal = { ok: false; status: 403 | 429; reason: string };

/** A one-time challenge for this person and this exact statement. */
export async function startHoldAction(sql: Sql, o: { tenantId: string; user: string; statement: HoldStatement; now: Date }): Promise<{ ok: true; challenge_id: string; statement_sha256: string; nonce: string } | Refusal> {
  const iso = o.now.toISOString();
  await sql.run("DELETE FROM challenges WHERE tenant_id = ? AND id LIKE 'h%' AND expires_at <= ?", [o.tenantId, iso]);
  const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND id LIKE 'h%' AND used_at IS NULL", [o.tenantId]))?.n ?? 0;
  if (open >= MAX_OPEN) return { ok: false, status: 429, reason: "too many confirmations are open for this company; try again in a few minutes" };
  const id = `h${randomBytes(18).toString("base64url")}`, nonce = randomBytes(32).toString("base64url");
  const sha = holdStatementSha256(o.statement);
  await sql.run("INSERT INTO challenges (id, tenant_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [id, o.tenantId, JSON.stringify({ user: o.user, statement_sha256: sha, nonce }), new Date(o.now.getTime() + HOLD_CHALLENGE_TTL_MS).toISOString()]);
  return { ok: true, challenge_id: id, statement_sha256: sha, nonce };
}

const Bound = z.object({ user: z.string(), statement_sha256: z.string().regex(/^[0-9a-f]{64}$/), nonce: z.string() }).strict();
/** The signer's sign-in passkey and person, as the company's own tables hold them. */
export interface HoldSigner { user_id: string; x: string; y: string; counter: number; erased_at: string | null }

/**
 * Verifies the signed-in person's own passkey over this exact statement's one-time challenge, and takes the challenge
 * (used once). Refused: an unknown, used or expired challenge; one issued for another person, statement or company; a
 * signer who is not the signed-in person or is erased; a signature that does not verify.
 */
export async function takeHoldAction(sql: Sql, o: { tenantId: string; user: string; statement: HoldStatement; challengeId: string; assertion: AssertionB64; signer: HoldSigner | null; bump: (counter: number) => Promise<boolean>; origin: string; rpId: string; now: Date }): Promise<{ ok: true } | Refusal> {
  const iso = o.now.toISOString();
  const used = "the passkey confirmation is unknown, used or expired: confirm again";
  if (!o.challengeId.startsWith("h")) return { ok: false, status: 403, reason: used };
  const row = await sql.first<{ challenge: string }>("SELECT challenge FROM challenges WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [o.challengeId, o.tenantId, iso]);
  const bound = ((): z.infer<typeof Bound> | null => { try { return row ? Bound.parse(JSON.parse(row.challenge)) : null; } catch { return null; } })();
  if (!bound) return { ok: false, status: 403, reason: used };
  if (bound.user !== o.user || bound.statement_sha256 !== holdStatementSha256(o.statement)) return { ok: false, status: 403, reason: "the passkey confirmation was made for another person, invoice, action or text, or the invoices it sets free changed since: confirm this one" };
  const s = o.signer;
  if (!s || s.user_id !== o.user || s.erased_at) return { ok: false, status: 403, reason: "the confirmation is signed by the signed-in person, with their own passkey" };
  const v = await verifyAssertion(o.assertion, { x: s.x, y: s.y }, { challenge: holdChallengeOf(bound.statement_sha256, bound.nonce), origin: o.origin, rpId: o.rpId, lastCounter: s.counter });
  if (!v.ok) return { ok: false, status: 403, reason: `the passkey does not verify over this confirmation (${v.why})` };
  // Taken by a marker only this request writes: a replay, or a concurrent twin, finds it used.
  const marker = `${iso} ${randomBytes(16).toString("base64url")}`;
  await sql.run("UPDATE challenges SET used_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [marker, o.challengeId, o.tenantId, iso]);
  const took = await sql.first<{ used_at: string | null }>("SELECT used_at FROM challenges WHERE id = ? AND tenant_id = ?", [o.challengeId, o.tenantId]);
  if (took?.used_at !== marker) return { ok: false, status: 403, reason: used };
  if (!(await o.bump(v.counter))) return { ok: false, status: 403, reason: "the passkey does not verify over this confirmation (counter)" };
  return { ok: true };
}
