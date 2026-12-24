// A change to who can sign in or approve, told to every owner of the company (outside audit, finding 1.3: "make
// credential additions, revocations and recovery externally observable and alert all owners"). One function, used by
// every place that adds, removes or replaces a passkey, an approval key or a security key, and by each step of an owner
// recovery:
//   - a security event in the company's log (GET /v1/security/events, which every owner reads), naming who was told;
//   - an event to the company's signed alert webhook, when one is set (./monitor.ts notify);
//   - an e-mail to each owner who has an address, through the alert e-mail provider when one is set (./alerts.ts), each
//     with its own idempotency key; not only to whoever made the change;
//   - what waits for a second person goes to the CFOs too, by the same e-mail: they can stop it (DECIDERS_TOLD);
//   - an e-mail to the person whose own passkey it was (`person`), when they are not an owner (ASVS V2.5.5: the user
//     is told when their authentication factor changes, not only the owners), through the same provider.
// It tells; it never approves or undoes anything, and it carries no link, token or code (a notice someone forges could
// otherwise lead an owner to a page of theirs). Telling never fails the request it is about: a failure is logged.
import type { AlertProviders } from "./alerts.js";
import { maskTarget } from "./alerts.js";
import { randomToken } from "./crypto.js";
import { logEvent } from "./log.js";
import { notify, type Outbound } from "./monitor.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export interface OwnerNoticeEnv { sql: Sql; outbound?: Outbound | undefined; retryDelayMs?: number | undefined; alerts?: AlertProviders | undefined }

const NEXT = "If you did not expect it, sign in to Purser Cloud and look at Settings: remove the passkey, the key or the linked account there. A new or recovered approval key approves nothing before its cooling-off ends.";
/** What an owner does when a notice surprises them, where it is not NEXT. */
const NOTICE_NEXT: Record<string, string> = {
  "incident.opened": "Sign in to Purser Cloud, open Records, Incidents, and read it there: the hours to tell the authority are counted there.",
  "incident.decided": "Sign in to Purser Cloud, open Records, Incidents, and read it there.",
  "incident.clock_moved": "Someone wrote down another time at which your company knew of it, so the hours to tell the authority end at another time. Sign in to Purser Cloud, open Records, Incidents, and read it there.",
  "security.loosening_waits": "If this is not right, sign in to Purser Cloud and stop it: Settings, Security, or Home. The stricter setting holds until it starts.",
  "policy.waits": "If this is not right, sign in to Purser Cloud and stop it: Settings, Security, or Home. The stricter rule holds until it starts.",
  "payments.stopped": "Was this not you? Sign in to Purser Cloud, open Settings, Your sessions, and sign out every other session. Whoever stopped them can only stop payments: starting again needs an approval passkey.",
};

/** What happened, in the words of the e-mail's subject (a kind not listed reads "A security setting changed"). */
export const NOTICE_WORDS: Record<string, string> = {
  "incident.opened": "A data breach was written down in your company's record",
  "incident.decided": "A data breach in your company's record was decided on",
  "incident.breach_notice": "A data breach at Purser touches your company's data",
  "incident.breach_more": "There is more about the data breach at Purser that touches your company's data",
  "incident.clock_moved": "The hours to report a data breach in your company's record end at another time now",
  "agent.model_changed": "An agent now runs another model",
  "access_review.due": "The access review is due",
  "records.proof_made": "One file with all proof of a period was made: payments, names and bank details",
  "digest.monthly": "Your monthly report",
  "digest.mail_off": "The monthly report's e-mail was switched off",
  "digest.mail_on": "The monthly report's e-mail was switched on",
  "evidence.revealed": "What an agent was asked behind a payment was revealed",
  "invoice.not_paid": "Someone said an invoice is not paid",
  "invoice.hold_cleared": "An owner checked a held invoice and carried on",
  "invoice.debit_released": "An owner lets a bill be paid that its supplier says it collects",
  "own_account.set": "The company's own bank account for bank files was set",
  "supplier_contact.added": "A contact was added to a supplier's master data",
  "supplier_contact.erased": "A supplier's contact person was erased",
  "own_bank.check_cleared": "An owner recorded that a bank statement line was checked with the bank",
  "passkey.enrolled": "A passkey was added",
  "passkey.removed": "A passkey was removed",
  "approval_key.added": "An approval key was added",
  "policy.signed": "A policy change was signed with the passkey",
  "approval_key.replaced": "An approval key was replaced",
  "approval_key.removed": "An approval key was removed",
  "approval_key.revoke_pending": "An approval key from before a recovery is not revoked yet",
  "approval_key.refused": "A new approval key was refused",
  "approval_key.vetoed": "An approval key in its cooling-off was stopped by another person",
  "approval.voided": "Approvals signed by a key that stopped went back for a new signature",
  "approval.refused_cooling_off": "An approval by a key in its cooling-off was refused",
  "security_key.added": "A security key was added",
  "security_key.removed": "A security key was removed by its own person",
  "security_key.stopped": "A security key from before an update was switched off: its person adds it again",
  "security_settings.tightened": "A security setting was tightened",
  "security_settings.change_proposed": "A security setting change waits for the CFO's passkey",
  "starter_link.renewed": "Purser made a new start link for your company; the older one stopped",
  "recovery.requested": "An owner recovery was requested",
  "recovery.issued": "An owner recovery key was issued",
  "recovery.completed": "An owner recovery was completed",
  "recovery.cancelled": "An owner recovery was cancelled from inside the company",
  "key.created": "An API key was created",
  "person.deactivated": "A person was deactivated: their sessions and keys stopped",
  "person.reactivated": "A deactivated person was reactivated",
  "mail.nobody_looked": "E-mails to your invoice address wait for someone to look at them",
  "service.announced": "A change in who handles your company's data",
  "person.data_copied": "An owner took a copy of a person's data",
  "person.role_changed": "A person's role was changed: their sessions and keys stopped",
  "person.contact_corrected": "A person's name or e-mail address was corrected",
  "change.proposed": "An API key proposed a change that waits for an owner's passkey",
  "change.confirmed": "A change an API key proposed was confirmed with an owner's passkey",
  "change.rejected": "A change an API key proposed was refused",
  "security.ip_allowlist_set": "The networks the company's API keys may call from were set",
  "security.ip_allowlist_cleared": "The IP allowlist for the company's API keys was cleared",
  "security.passkey_aaguids_set": "The models of authenticator approval keys may be enrolled from were set",
  "security.passkey_aaguids_cleared": "The list of authenticator models for approval keys was cleared",
  "key.revoked": "An API key was revoked",
  "payments.stopped": "All payments were stopped",
  "payments.started": "Payments were started again with an approval passkey",
  "payment.cancelled": "An approved payment was cancelled before it was paid",
  "confirmation.undelivered": "The confirmation of an approval reached no one: the payment is held",
  "confirmation.partly_undelivered": "The confirmation of an approval did not reach every alert target",
  "payment.hold_released": "A payment held for its confirmation was released",
  "alert.target_added": "An approval alert target was added",
  "alert.target_removed": "An approval alert target was removed",
  "alert.target_confirmed": "A new alert target was confirmed by a second owner",
  "webhook.set": "The company's signed webhook was set or changed",
  "webhook.removed": "The company's signed webhook was removed",
  "chat_hook.set": "A Slack or Teams webhook was set or changed",
  "chat_hook.removed": "A Slack or Teams webhook was removed",
  "security.step_up_on": "Ask again before sensitive changes was switched on",
  "security.step_up_off": "Ask again before sensitive changes was switched off",
  "audit.checkpoint_reset": "The audit checkpoints of the company's engine started afresh",
  "approval_key.logged": "An approval key event was written to the company's key log",
  "keylog.alarm": "The company's approval key log raised an alarm",
  "keylog.key_rotated": "The signing key of the company's approval key log changed",
  "evidence_sink.set": "The company's evidence sink was set or changed",
  "evidence_sink.removed": "The company's evidence sink was removed",
  "security.loosening_waits": "One person made a setting less strict: it waits a day, or for a second person",
  "security.loosening_confirmed": "A second person confirmed a change that makes a rule less strict: it started",
  "security.loosening_stopped": "A change that makes something less strict was stopped before it started",
  "security.loosening_dropped": "A change that waited no longer held and was not made",
  "policy.waits": "The signed change makes a payment rule less strict: it waits a day, or for a second person",
  "pilot.agreement_recorded": "Purser recorded your signed pilot agreement",
  "pilot.settings_changed": "The platform changed the company's pilot sandbox settings",
  "pilot.ending": "Your Purser pilot ends soon",
  "pilot.ended": "Your Purser pilot has ended",
  "pilot.closed": "Your Purser pilot is closed and its data will be deleted",
  "identity.linked": "An account was linked to a person's sign-in",
  "identity.unlinked": "An account linked to a person's sign-in was removed",
  "sandbox.reset": "The company's sandbox was reset",
  "ask.switched_on": "Ask Purser was switched on for the company",
  "ask.switched_off": "Ask Purser was switched off for the company",
};

/** Notices that wait for a second person: told to everyone who can stop or confirm, the CFO too, not to the owners alone. */
const DECIDERS_TOLD = /^(security\.loosening_|policy\.waits$)/;
interface Told { id: string; email: string | null }
/** Who hears a notice: every owner not erased; `deciders`: every owner and CFO not erased or deactivated. */
async function whoIsTold(sql: Sql, tenantId: string, deciders: boolean): Promise<Told[]> {
  if (!deciders) return (await new TenantDb(sql, tenantId).select<Told & { erased_at: string | null }>("users", { role: "owner" }, { order: ["id"] })).filter((o) => !o.erased_at);
  return sql.all<Told>(`SELECT u.id AS id, u.email AS email FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
    WHERE u.tenant_id = ? AND u.role IN ('owner', 'cfo') AND u.erased_at IS NULL AND a.deactivated_at IS NULL ORDER BY u.id`, [tenantId]);
}

/**
 * The security event of a notice, for a caller that writes it in its own transaction with what it is about, so neither
 * stands without the other: its columns, and its id as `mail.key` for tellEveryOwner afterwards (event: false).
 */
export async function noticeEvent(sql: Sql, tenantId: string, n: { kind: string; actor: string; detail: Record<string, string | null> }, now: Date): Promise<{ id: string; at: string; kind: string; actor: string; detail_json: string }> {
  const told = await whoIsTold(sql, tenantId, DECIDERS_TOLD.test(n.kind));
  return { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: n.kind, actor: n.actor, detail_json: JSON.stringify({ ...n.detail, owners_told: told.map((o) => o.id).join(" ") }) };
}

export interface NoticeResult { event_id: string | null; owners: string[]; /** The security event every owner reads was written (a caller that must not go on untold checks it). */ recorded?: boolean; emails: { owner: string; to: string; status: "sent" | "failed" }[]; person_told?: "sent" | "failed" | "no_address" | "no_provider" | "owner" | "unknown" }

/** Notices about a person's own authentication factor: that person is told too (ASVS V2.5.5). */
export const PERSON_TOLD = /^(passkey\.|approval_key\.|security_key\.|recovery\.completed$)/;

/**
 * Tells every owner of `tenantId` about `kind`: the company's security event (unless `event: false`, when the caller
 * wrote it in its own transaction), the webhook event `hook`, and one e-mail per owner with an address. `mail`: for a
 * caller that tries a failed e-mail again later: its own key (the same each time, so a mail service sends it once), the
 * owners who have it already, and `again` when only the e-mail is left to do (no second event, no second webhook).
 * `deciders`: the CFOs are told too (always so for DECIDERS_TOLD).
 */
export async function tellEveryOwner(env: OwnerNoticeEnv, tenantId: string, n: { kind: string; actor: string; detail: Record<string, string | null>; hook: string; event?: boolean; deciders?: boolean; person?: string | null; /** What the e-mail says instead of the security notice's own words. */ say?: string; mail?: { key: string; have?: readonly string[]; again?: boolean } }, now: Date): Promise<NoticeResult> {
  const out: NoticeResult = { event_id: null, owners: [], emails: [] };
  try {
    const t = new TenantDb(env.sql, tenantId);
    const deciders = n.deciders === true || DECIDERS_TOLD.test(n.kind);
    const owners = await whoIsTold(env.sql, tenantId, deciders);
    out.owners = owners.map((o) => o.id);
    const iso = now.toISOString();
    if (n.event !== false && !n.mail?.again) {
      out.event_id = `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
      await t.apply([t.insert("security_events", { id: out.event_id, at: iso, kind: n.kind, actor: n.actor, detail_json: JSON.stringify({ ...n.detail, owners_told: out.owners.join(" ") }) })]);
      out.recorded = true;
    }
    const data = Object.fromEntries(Object.entries({ ...n.detail, by: n.actor, at: iso, owners_told: String(out.owners.length) }).map(([k, v]) => [k, v ?? ""]));
    if (!n.mail?.again) await notify(env.sql, tenantId, n.hook, data, now, env.outbound, env.retryDelayMs);
    const email = env.alerts?.email;
    if (email) {
      const words = NOTICE_WORDS[n.kind] ?? "A security setting changed";
      const facts = Object.entries(n.detail).filter(([, v]) => v).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`).join("\n");
      const asked = n.detail.asked_by ?? n.actor;
      const textFor = (id: string) => n.say ?? `${words} in your company on Purser Cloud, at ${iso.slice(0, 16).replace("T", " ")} UTC, by ${n.actor}.\n${facts}\n\n${deciders ? `${id === asked ? "You asked for this yourself. " : ""}Every owner and CFO of the company gets this notice.` : "Every owner of the company gets this notice."} ${NOTICE_NEXT[n.kind] ?? NEXT}\nThis notice approves nothing and carries no link.`;
      for (const o of owners) {
        if (!o.email || n.mail?.have?.includes(o.id)) continue;
        const key = `${n.mail?.key ?? out.event_id ?? `${n.kind}:${iso}`}:${o.id}`;
        let ok = false;
        try { ok = (await email.send({ to: o.email, subject: `[Purser] ${words}`, text: textFor(o.id), idempotencyKey: key })).ok; } catch { ok = false; }
        out.emails.push({ owner: o.id, to: maskTarget("email", o.email), status: ok ? "sent" : "failed" });
        logEvent(ok ? "info" : "warn", "security_notice_email", { kind: n.kind, owner: o.id, to: maskTarget("email", o.email), status: ok ? "sent" : "failed" }, now);
      }
    }
    // The person whose own factor it was (ASVS V2.5.5): named by the caller, or, for a passkey, approval key or security
    // key notice, by its detail's person (a user id of this company).
    const person = n.person ?? (PERSON_TOLD.test(n.kind) ? n.detail.person ?? null : null);
    if (person) out.person_told = await tellThePerson(t, env, { ...n, person }, out, owners.map((o) => o.id), iso);
  } catch (e) {
    // The security log has the request's event already; only telling the owners failed.
    logEvent("error", "security_tell_owners_failed", { kind: n.kind, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
  }
  return out;
}

/**
 * ASVS V2.5.5: the person whose own passkey was added or removed is told too, when they are not an owner (an owner
 * already had the owners' e-mail). Only a person of this company (the tenant-scoped read), not erased, with an address;
 * the same words and no link. Never fails the notice.
 */
async function tellThePerson(t: TenantDb, env: OwnerNoticeEnv, n: { kind: string; actor: string; detail: Record<string, string | null>; person: string }, out: NoticeResult, owners: string[], iso: string): Promise<NonNullable<NoticeResult["person_told"]>> {
  if (owners.includes(n.person)) return "owner";
  const p = await t.one<{ email: string | null; erased_at: string | null }>("users", { id: n.person });
  if (!p || p.erased_at) return "unknown";
  if (!p.email) return "no_address";
  const email = env.alerts?.email;
  if (!email) return "no_provider";
  const words = NOTICE_WORDS[n.kind] ?? "A security setting changed";
  const text = `${words} on your own Purser Cloud sign-in, at ${iso.slice(0, 16).replace("T", " ")} UTC, by ${n.actor}.\n\nIf you did not expect it, tell an owner of your company at once: they can remove the passkey in Settings.\nThis notice approves nothing and carries no link.`;
  let ok: boolean;
  try { ok = (await email.send({ to: p.email, subject: `[Purser] ${words}`, text, idempotencyKey: `${out.event_id ?? `${n.kind}:${iso}`}:person:${n.person}` })).ok; } catch { ok = false; }
  logEvent(ok ? "info" : "warn", "security_notice_email", { kind: n.kind, person: n.person, to: maskTarget("email", p.email), status: ok ? "sent" : "failed" }, new Date(iso));
  return ok ? "sent" : "failed";
}
