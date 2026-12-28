// Who may confirm another person's approval key, and which passkey of a CFO signs for an agent (24 Dec 2026;
// docs/security/roles.md "Who confirms a new approval key", docs/security/approver-continuity.md case 10).
//
// One owner alone can add a person as CFO, invite them and sign in as them. So the owner who did that must not also be
// the "second person" who confirms that account's approval key. The rule, in order:
//   1. A CFO holds an approval key past its cooling-off: only a CFO's own approval key confirms a new one. No owner does:
//      not with a co-signature, not with an approval key from before the company had a CFO, and not through a second
//      owner they invited. That holds for a new key on that CFO's own account too, also when they are the only CFO: an
//      owner can start an enrolment there and put a passkey of their own on it, and would else sign as the CFO.
//      It goes on while a CFO's key waits that a CFO's own key confirmed: a CFO who changes their only phone holds no
//      key past its cooling-off for 72 hours, and an owner could else put a key in the waiting one's place. Nobody
//      confirms a key in that time.
//   2. Otherwise an owner may (the first CFO's key), but not the one who added the person or whose invite they last
//      accepted, while another active owner could; and never that one while the person holds an approval key past its
//      cooling-off (owners approve in a company without a CFO, and their accounts are no safer).
//   3. Nobody is locked out by this. A company with one owner and one CFO: rule 2 lets that owner confirm the first
//      key. When the CFO of rule 1 is gone, an owner deactivates or erases them; when the phone is lost, an owner
//      deactivates and then reactivates them. Either way their keys stop, they are told (at the address on record, if
//      there is one), and the next key falls under rule 2.
// Every key confirmed so waits its cooling-off, and everyone who holds an approval key is told by e-mail and named in
// the log (./ownerNotice.ts).

import type { TenantDb } from "./tenant.js";

/** An active approval key as the engine lists it (GET /v1/engine passkeys). `how` "endorsed": another approval key confirmed it. */
export interface VouchKey { credential_id: string; person: string | null; how?: string; cooling_until: string | null; enrolled_at?: string; /** Its model is reported unsafe. It still counts as the CFO's key here: that a maker's model broke lets no owner in the CFO's place. */ model_stopped?: unknown }

/** At most 240 characters each: the engine keeps that much of a refusal (src/engine/host.ts keyGrant). */
const CFO_KEY_ONLY = "this company has a CFO whose approval key works: only a CFO's own approval key confirms a new one, not an owner. If that CFO is gone, an owner deactivates them; if the phone is lost, an owner deactivates and then reactivates them first";
const CFO_KEY_WAITS = "a CFO's new approval key still waits its cooling-off: no owner confirms a key before that CFO can. If that CFO is gone, an owner deactivates them; if the phone is lost, an owner deactivates and then reactivates them first";
const OWN_KEY_FIRST = "this person holds an approval key that works, so the owner who added or last invited them does not confirm another: they use their own approval key. If the phone is lost, an owner deactivates and then reactivates them first";
// The key is of a kind reported unsafe: it still counts as its person's (VouchKey model_stopped), but no refusal calls it one that works.
const CFO_KEY_STOPPED = "the approval keys of this company's CFOs are of a kind reported unsafe, so they confirm nothing. An owner first deactivates and then reactivates every CFO who holds one (Settings, People); after that an owner confirms the new key";
const OWN_KEY_STOPPED = "this person's approval key is of a kind reported unsafe. The owner who added or last invited them confirms a new one only after an owner deactivates and then reactivates them (Settings, People)";
const NOT_THE_INVITER = "the owner who added or last invited this person cannot also confirm their approval key while the company has another owner: ask the other owner";

/** The people of these roles who have access: not erased, not deactivated. */
async function activePeople(db: TenantDb, role: "owner" | "cfo"): Promise<string[]> {
  const ids = (await db.select<{ id: string; erased_at: string | null }>("users", { role })).filter((u) => !u.erased_at).map((u) => u.id);
  const off = new Set((await db.select<{ user_id: string; deactivated_at: string | null }>("people_access", { user_id: { in: ids } })).filter((a) => a.deactivated_at).map((a) => a.user_id));
  return ids.filter((id) => !off.has(id));
}

/**
 * The active CFOs who alone may confirm a new key (rule 1), or null while no CFO holds a key that approves, nor one that
 * waits and that a CFO's own key confirmed. The log says whose key that was (approval_key.added, `confirmed_by_role`);
 * a line that is missing or names no owner counts as a CFO's, so a line that was not written opens nothing.
 */
export async function vouchingCfos(db: TenantDb, keys: readonly VouchKey[]): Promise<Set<string> | null> {
  const cfos = new Set(await activePeople(db, "cfo"));
  const theirs = keys.filter((k) => k.person !== null && cfos.has(k.person));
  if (theirs.some((k) => !k.cooling_until)) return cfos;
  const waiting = theirs.filter((k) => k.how === "endorsed");
  if (!waiting.length) return null;
  const added = (await db.select<{ detail_json: string }>("security_events", { kind: "approval_key.added" })).map((e) => JSON.parse(e.detail_json) as { person?: unknown; credential?: unknown; confirmed_by_role?: unknown });
  const byOwner = (k: VouchKey) => { const lines = added.filter((e) => e.person === k.person && e.credential === k.credential_id.slice(0, 12)); return lines.length > 0 && lines.every((e) => e.confirmed_by_role === "owner"); };
  return waiting.some((k) => !byOwner(k)) ? cfos : null;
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
  const cfos = await vouchingCfos(db, a.keys);
  // A CFO's key that itself still waits passes here: the engine refuses it (src/engine/host.ts keyGrant).
  if (cfos) {
    if (a.with === "key" && a.voucher !== null && cfos.has(a.voucher)) return null;
    // Each refusal names the way that works now: while another CFO's new key waits, that is to wait for it, whoever's key stopped.
    const good = a.keys.filter((k) => k.person !== null && !k.model_stopped && cfos.has(k.person));
    return !good.length ? CFO_KEY_STOPPED : good.some((k) => !k.cooling_until) ? CFO_KEY_ONLY : CFO_KEY_WAITS;
  }
  if (a.voucher === null || a.voucher === a.enrolling) return null;
  const by = await broughtIn(db, a.enrolling);
  if (!by.has(a.voucher)) return null;
  const own = a.keys.filter((k) => k.person === a.enrolling && !k.cooling_until);
  if (own.length) return own.every((k) => k.model_stopped) ? OWN_KEY_STOPPED : OWN_KEY_FIRST;
  const others = (await activePeople(db, "owner")).filter((o) => o !== a.enrolling && !by.has(o));
  // An owner who was added but never made a passkey confirms nothing: they do not count as the other owner.
  return others.length && (await db.count("credentials", { user_id: { in: others } })) > 0 ? NOT_THE_INVITER : null;
}

/**
 * In a company without a CFO, whether another owner may confirm a new approval key of `person` as things stand: "yes";
 * "again": the only ones there are may, once the person was deactivated and reactivated (OWN_KEY_STOPPED); "nobody": no
 * other owner has a sign-in passkey. For the advice on the Settings card (./continuity.ts), by the rule above itself.
 */
export async function ownerMayConfirm(db: TenantDb, person: string, keys: readonly VouchKey[]): Promise<"yes" | "again" | "nobody"> {
  let some = false;
  for (const o of await activePeople(db, "owner")) {
    if (o === person || !(await db.count("credentials", { user_id: o }))) continue;
    if ((await vouchRefusal(db, { enrolling: person, voucher: o, with: "cosign", keys })) === null) return "yes";
    some = true;
  }
  return some ? "again" : "nobody";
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
  // Nor does a key of a model reported unsafe stand for the CFO here: it approves nothing itself.
  const ready = a.keys.filter((k) => k.person === a.person && !k.cooling_until && !k.model_stopped);
  if (!ready.length) return { code: "no_approval_key", reason: "the CFO signs for an agent once they hold an approval key past its cooling-off: add one in Settings" };
  const since = Date.parse(a.passkeySince), ends = since + a.waitMs;
  if (ends <= a.now.getTime() || ready.some((k) => k.enrolled_at !== undefined && since <= Date.parse(k.enrolled_at))) return null;
  return { code: "cooling_off", reason: `this passkey was added after your approval key: it signs for an agent from ${Number.isFinite(ends) ? new Date(ends).toISOString() : "its cooling-off's end"}. Use the passkey you had before` };
}
