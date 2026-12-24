// Who may confirm another person's approval key, and which passkey of a CFO signs for an agent (24 Dec 2026;
// docs/security/roles.md "Who confirms a new approval key", docs/security/approver-continuity.md case 10).
//
// One owner alone can add a person as CFO, invite them and sign in as them. So the owner who did that must not also be
// the "second person" who confirms that account's approval key. The rule, in order:
//   1. Another CFO holds an approval key past its cooling-off: only a CFO's own approval key confirms a new one (that
//      CFO's, or the person's own older key). No owner does: not with a co-signature, not with an approval key from
//      before the company had a CFO, and not through a second owner they invited.
//   2. Otherwise an owner may (the first CFO's key; the only CFO, whose phone is gone), but not the one who added the
//      person or whose invite they last accepted, while another active owner could.
//   3. A company with one owner and one CFO is never locked out by this: rule 2 lets that owner confirm, the key waits
//      its cooling-off, and everyone who holds an approval key is told by e-mail and named in the log (./ownerNotice.ts).
// When the CFO of rule 1 is gone, an owner deactivates or erases them: their keys stop and they are told.

import type { TenantDb } from "./tenant.js";

/** An active approval key as the engine lists it (GET /v1/engine passkeys). */
export interface VouchKey { credential_id: string; person: string | null; cooling_until: string | null; enrolled_at?: string }

const CFO_KEY_ONLY = "this company has a CFO whose approval key works, so a new approval key is confirmed with a CFO's own approval key, not by an owner; if that CFO is gone, an owner deactivates or erases them first";
const NOT_THE_INVITER = "the owner who added or last invited this person cannot also confirm their approval key while the company has another owner: ask the other owner";

/** The people of these roles who have access: not erased, not deactivated. */
async function activePeople(db: TenantDb, role: "owner" | "cfo"): Promise<string[]> {
  const ids = (await db.select<{ id: string; erased_at: string | null }>("users", { role })).filter((u) => !u.erased_at).map((u) => u.id);
  const off = new Set((await db.select<{ user_id: string; deactivated_at: string | null }>("people_access", { user_id: { in: ids } })).filter((a) => a.deactivated_at).map((a) => a.user_id));
  return ids.filter((id) => !off.has(id));
}

/** The active CFOs who alone may confirm a key for `enrolling` (rule 1), or null while no other CFO holds a key that approves. */
export async function vouchingCfos(db: TenantDb, enrolling: string, keys: readonly VouchKey[]): Promise<Set<string> | null> {
  const cfos = new Set(await activePeople(db, "cfo"));
  return keys.some((k) => k.person !== null && k.person !== enrolling && !k.cooling_until && cfos.has(k.person)) ? cfos : null;
}

/** Whether the owner who added this person (person.added, ./app.ts POST /v1/users) or sent the invite they last accepted is `owner`. */
async function broughtIn(db: TenantDb, person: string): Promise<Set<string>> {
  const by = new Set<string>();
  const added = (await db.select<{ actor: string; detail_json: string }>("security_events", { kind: "person.added" })).find((e) => (JSON.parse(e.detail_json) as { person?: unknown }).person === person);
  if (added) by.add(added.actor);
  const last = (await db.select<{ created_by_user: string | null; used_at: string | null }>("enrolments", { user_id: person }, { order: ["created_at"], desc: true })).find((e) => e.used_at);
  if (last?.created_by_user) by.add(last.created_by_user);
  return by;
}

/**
 * Why this voucher may not confirm the new approval key of `enrolling`, or null when they may. `voucher`: the person
 * behind the co-signature or behind the approval key that signed (null: a key with nobody on record). Whether the
 * signature is good is checked elsewhere (./engine/routes.ts cosigner, src/engine/host.ts keyGrant).
 */
export async function vouchRefusal(db: TenantDb, a: { enrolling: string; voucher: string | null; with: "cosign" | "key"; keys: readonly VouchKey[] }): Promise<string | null> {
  const cfos = await vouchingCfos(db, a.enrolling, a.keys);
  if (cfos) return a.with === "key" && a.voucher !== null && cfos.has(a.voucher) ? null : CFO_KEY_ONLY;
  if (a.voucher === null || a.voucher === a.enrolling) return null;
  const by = await broughtIn(db, a.enrolling);
  if (!by.has(a.voucher)) return null;
  const others = (await activePeople(db, "owner")).filter((o) => o !== a.enrolling && !by.has(o));
  // An owner who was added but never made a passkey confirms nothing: they do not count as the other owner.
  return others.length && (await db.count("credentials", { user_id: { in: others } })) > 0 ? NOT_THE_INVITER : null;
}

/**
 * Why a CFO's sign-in passkey may not sign for an agent (its passport, or a spend over it) yet, or null. The CFO must
 * hold an approval key past its cooling-off, so whoever could not become an approver cannot approve an agent's spend
 * either; and the passkey must be older than that approval key or than the cooling-off itself, so one an owner puts on
 * the CFO's account counts only after the CFO, who is told of it, has had that time. `waitMs`: the company's
 * cooling-off; 0 (a /try test company) asks for neither.
 */
export function agentSignerRefusal(a: { person: string; passkeySince: string; keys: readonly VouchKey[]; waitMs: number; now: Date }): { code: "no_approval_key" | "cooling_off"; reason: string } | null {
  if (a.waitMs === 0) return null;
  const ready = a.keys.filter((k) => k.person === a.person && !k.cooling_until);
  if (!ready.length) return { code: "no_approval_key", reason: "the CFO signs for an agent once they hold an approval key past its cooling-off: add one in Settings" };
  const since = Date.parse(a.passkeySince), ends = since + a.waitMs;
  if (ends <= a.now.getTime() || ready.some((k) => k.enrolled_at !== undefined && since <= Date.parse(k.enrolled_at))) return null;
  return { code: "cooling_off", reason: `this passkey was added after your approval key: it signs for an agent from ${Number.isFinite(ends) ? new Date(ends).toISOString() : "its cooling-off's end"}. Use the passkey you had before` };
}
