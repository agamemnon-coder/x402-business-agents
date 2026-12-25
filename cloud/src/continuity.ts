// Approver continuity (2 Dec 2026, docs/security/approver-continuity.md): can this company's approvals survive the loss
// of one passkey and of one person? Three checks, read from the people who may approve (docs/security/roles.md: the CFO,
// or every owner of a company with no CFO who can sign in) and the engine's active approval keys:
//   (a) two_approvers   at least two people who may approve hold an approval key past its cooling-off;
//   (b) two_keys_each   every person who may approve holds at least two such keys (a phone and a security key kept in
//                       the company safe, say), so one broken or lost device stops nothing;
//   (c) no_cooling_only nobody's only approval key is still in its cooling-off.
// It warns with plain advice (GET /v1/engine continuity; the console's Settings card, ./continuityView.ts); it never
// blocks anything: approving works as before whatever it says. There are no recovery codes to recommend (they would be
// a bearer secret that signs nothing): the advice is a second passkey, and a deputy approver.

/** An active approval key as the engine lists it (GET /v1/engine passkeys). */
export interface ContinuityKey { credential_id: string; label: string; person: string | null; cooling_until: string | null }
/** A person of the company as the users table has them. */
export interface ContinuityPerson { id: string; display_name: string; role: string }
export type ContinuityCode = "cfo_gone" | "no_approver" | "one_approver" | "no_key" | "one_key" | "cooling_only";
export interface ContinuityWarning { code: ContinuityCode; person?: string; name?: string; until?: string; message: string }
export interface Continuity {
  ready: boolean;
  /** Always false: the check warns, it never blocks an approval. */
  blocks: false;
  checks: { two_approvers: boolean; two_keys_each: boolean; no_cooling_only: boolean };
  approvers: { person: string; name: string; role: string; ready_keys: number; cooling_keys: number; cooling_until: string | null }[];
  warnings: ContinuityWarning[];
  note: string;
}

export const CONTINUITY_NOTE = "A check, not a rule: it warns and never blocks an approval. Purser has no recovery codes (a code is a bearer secret that cannot sign the exact terms); the stand-in is a second passkey per approver, and a deputy approver.";

const stamp = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** Who may stop another person's key in its cooling-off, or cancel a recovery, as a caller of the cloud. */
export interface VetoCaller { kind: "key" | "session"; user: string | null; role?: string | undefined; via?: string | undefined; scopes: ReadonlySet<string> }

/**
 * Why this caller may not stop another person's approval key in its cooling-off or cancel a recovery request, or null
 * when they may: a person signed in with their passkey (never a key, never a Google, Microsoft, GitHub or Apple sign-in) who is
 * an owner, or who may approve and holds an approval key of their own past its cooling-off (a key still cooling off
 * stops nothing: a sock puppet cannot veto the real approver). The route asks for a fresh passkey assertion too.
 */
export function vetoRefusal(c: VetoCaller, keys: readonly ContinuityKey[]): string | null {
  if (c.kind !== "session" || !c.user || c.via) return "only a person signed in with their passkey stops a key or a recovery; a key or a Google, Microsoft, GitHub or Apple sign-in cannot";
  if (c.role === "owner") return null;
  if (c.scopes.has("approve") && keys.some((k) => k.person === c.user && !k.cooling_until)) return null;
  return "only an owner, or an approver whose own approval key is past its cooling-off, stops a key in its cooling-off or a recovery";
}

/**
 * The check, from the people of the company (erased ones left out by the caller) and the engine's active keys.
 * `hasCfo`: a CFO who can sign in (cloud/src/auth.ts companyHasCfo); then the CFOs approve, otherwise the owners.
 * `waitsUntil`: the last CFO was erased, and nobody's approval counts before then (./cfoGone.ts), whatever key they hold.
 */
export function continuityOf(people: ContinuityPerson[], keys: ContinuityKey[], o: { hasCfo: boolean; waitsUntil?: string | null }): Continuity {
  const may = people.filter((p) => (o.hasCfo ? p.role === "cfo" : p.role === "owner"));
  const approvers = may.map((p) => {
    const mine = keys.filter((k) => k.person === p.id);
    const cooling = mine.filter((k) => k.cooling_until).map((k) => k.cooling_until!).sort();
    return { person: p.id, name: p.display_name, role: p.role, ready_keys: mine.length - cooling.length, cooling_keys: cooling.length, cooling_until: cooling[0] ?? null };
  });
  const ready = o.waitsUntil ? [] : approvers.filter((a) => a.ready_keys > 0);
  const warnings: ContinuityWarning[] = [];
  const who = o.hasCfo ? "a second CFO" : "a second owner";
  if (o.waitsUntil) warnings.push({ code: "cfo_gone", until: o.waitsUntil, message: `Nobody can approve payments until ${stamp(o.waitsUntil)}, or sooner once a second owner confirms it: the company's last CFO was removed.` });
  else if (ready.length === 0) warnings.push({ code: "no_approver", message: "Nobody can approve payments right now: no one who may approve holds an approval key past its cooling-off." });
  else if (ready.length === 1) warnings.push({ code: "one_approver", person: ready[0]!.person, name: ready[0]!.name,
    message: `Only ${ready[0]!.name} can approve payments. If their passkey breaks, or they leave or cannot be reached, nothing is approved until someone else has an approval key, which takes days. If ${ready[0]!.name} is also the only owner, Purser cannot restore access today: that needs two Purser admins, and there is one. Add a deputy approver: ${who} with an approval passkey of their own.` });
  for (const a of approvers) {
    if (a.ready_keys === 0 && a.cooling_keys === 0) warnings.push({ code: "no_key", person: a.person, name: a.name, message: `${a.name} may approve but holds no approval key yet.` });
    else if (a.ready_keys === 0) warnings.push({ code: "cooling_only", person: a.person, name: a.name, until: a.cooling_until!, message: `${a.name}'s only approval key is in its cooling-off until ${stamp(a.cooling_until!)}: they approve nothing before then.` });
    else if (a.ready_keys === 1) warnings.push({ code: "one_key", person: a.person, name: a.name,
      message: `${a.name} holds one approval key. Add a second passkey: a security key (a YubiKey, say) kept in the company safe, or a second device. It signs the same exact terms, so a broken or lost phone stops nothing.` });
  }
  const checks = {
    two_approvers: ready.length >= 2,
    two_keys_each: approvers.length > 0 && approvers.every((a) => a.ready_keys >= 2),
    no_cooling_only: approvers.every((a) => !(a.ready_keys === 0 && a.cooling_keys > 0)),
  };
  return { ready: checks.two_approvers && checks.two_keys_each && checks.no_cooling_only, blocks: false, checks, approvers, warnings, note: CONTINUITY_NOTE };
}
