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
//     is told when their authentication factor changes, not only the owners), through the same provider;
//   - for a new approval key, an e-mail to everyone else who holds one (`approvers`, 24 Dec 2026): a CFO is no owner,
//     and is the one who knows whether a second CFO was agreed.
// Where no mail can go (no provider on this cloud, or no owner has an address) the event, the webhook and the log say "no
// e-mail was sent" (24 Dec 2026). A caller that wrote the event itself (`event: false`) has it in the webhook and the log
// only, and a mail a provider refused is in the log and the result: the event names the owners told, and claims no mail.
// A person who was deactivated gets none of it (24 Dec 2026): they left, and the notices are the company's. The one
// exception is the notice of their own deactivation.
// It tells; it never approves or undoes anything, and it carries no link, token or code (a notice someone forges could
// otherwise lead an owner to a page of theirs). Telling never fails the request it is about: a failure is logged.
import type { AlertProviders } from "./alerts.js";
import { flattened, noLinks } from "./alertWords.js";
import { HOW_TO_STOP } from "./cfoGone.js";
import { maskTarget } from "./alerts.js";
import { companyOf } from "./keepsMail.js";
import { randomToken } from "./crypto.js";
import { logEvent } from "./log.js";
import { notify, type Outbound } from "./monitor.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export interface OwnerNoticeEnv { sql: Sql; outbound?: Outbound | undefined; retryDelayMs?: number | undefined; alerts?: AlertProviders | undefined }

const NEXT = "If you did not expect it, sign in to Purser Cloud and look at Settings: remove the passkey, the key or the linked account there. A new or recovered approval key approves nothing before its cooling-off ends.";
/** What an owner does when a notice surprises them, where it is not NEXT. */
const NOTICE_NEXT: Record<string, string> = {
  "platform.act_waits": "If this is not right, sign in to Purser Cloud and stop it: Settings, Security, or Home. Nothing changes until it starts. Another person of Purser can start it sooner.",
  "platform.act_started": "If you did not expect it, tell Purser.", "platform.act_stopped": "Nothing changed.", "platform.act_dropped": "Nothing changed. Purser can ask for it again.",
  "auditor_link.made": "If you did not expect it, sign in to Purser Cloud and end the link (GET /v1/headless/auditor-links lists them, POST /v1/headless/auditor-links/{id}/revoke ends one): until then whoever has it reads the company's approvals record.",
  "incident.opened": "Sign in to Purser Cloud, open Records, Incidents, and read it there: the hours to tell the authority are counted there.",
  "incident.decided": "Sign in to Purser Cloud, open Records, Incidents, and read it there.",
  "incident.clock_moved": "Someone wrote down another time at which your company knew of it, so the hours to tell the authority end at another time. Sign in to Purser Cloud, open Records, Incidents, and read it there.",
  "security.loosening_waits": "If this is not right, sign in to Purser Cloud and stop it: Settings, Security, or Home. The stricter setting holds until it starts.",
  "policy.waits": "If this is not right, sign in to Purser Cloud and stop it: Settings, Security, or Home. The stricter rule holds until it starts.",
  "cfo.leaves": "Until then the CFO keeps their place, and can stop it with their own passkey. An owner can stop it too: Settings, Security, or Home.",
  "cfo.leaves_stopped": "Nothing changed: the CFO keeps their place. An owner can ask for it again.",
  "cfo.none_left": "Whoever approves now signs with their own approval key. Add a new CFO in Settings, People, if the company gets one.",
  "approval_key.pq_recovery_confirmed": "If this is not right, sign in to Purser Cloud and stop it: Settings, If a passkey or a person is lost. Every owner and the CFO can. Before it starts no new key can be made, so nothing that needs both signatures is paid with one.",
  "notary.device_reenrol_requested": "If this is not right, sign in to Purser Cloud and stop it: Settings, Security, Laptops. After three days the person who asked can let it in alone.",
  "notary.device_recovered": "Did nobody in your company reset or repair this laptop? Then sign in to Purser Cloud and lock it out: Settings, Security, Laptops.",
  "mail.no_room": "Ask your suppliers to send again later, or upload the invoice yourself. E-mails that hold no invoice take room too: mark them as no invoice, and Purser deletes them 30 days later. If it goes on, tell Purser.",
  "payments.stopped": "Was this not you? Sign in to Purser Cloud, open Settings, Your sessions, and sign out every other session. Whoever stopped them can only stop payments: starting again needs an approval passkey.",
};

NOTICE_NEXT["key.ended_with_passkey"] = "Whatever used a stopped key, such as the import from your own computer or a connected assistant, does nothing until it gets a new one: sign in to Purser Cloud, open Settings, API keys, and make it there. Revoke a key that goes on if you do not know it.";
const BOOKS_NEXT = "No payment is made or signed by this: what you sign on the approval page comes from the engine itself. Until it is put right, do not go by the invoices, payments and books on the other pages. Look in Settings, API keys, and revoke a sync key you do not know. Purser sees this alarm too and can put the books back.";
NOTICE_NEXT["passkey.unusual_use"] = "Ask the person this passkey belongs to whether they signed. If they did not, stop all payments on the Home page of Purser Cloud and remove the passkey in Settings.";
NOTICE_NEXT["approval.one_browser"] = "Do these two people share a computer? Then this is nothing. If not, one person may hold both names: ask them both, and look at the payment before it is paid.";
NOTICE_NEXT["session.new_place"] = "Was it that person? Then nothing needs doing. If not, sign in to Purser Cloud, open Settings, Your sessions, and end it, or have an owner deactivate the person. Until they confirm with their passkey, that session changes no setting and makes no key.";
NOTICE_NEXT["approval_key.unusual_use"] = "Ask the person this key belongs to whether they signed. If they did not, stop all payments on the Home page of Purser Cloud and remove the key in Settings. A payment that is approved already may still be cancelled before it is paid.";
const STOPPED_NEXT = "What this key signed before stands; it approves nothing new and confirms no other key. Another approval key goes on working. To get a new one, sign in to Purser Cloud and open Settings, If a passkey or a person is lost: it says what to do, also when this was the only key.";
NOTICE_NEXT["approval_key.model_stopped"] = STOPPED_NEXT;
NOTICE_NEXT["books.feed_refused"] = BOOKS_NEXT;
NOTICE_NEXT["books.feed_changed"] = BOOKS_NEXT;
NOTICE_NEXT["payments.record_refused"] = "Nothing was sent to the bank, and nothing will be until Purser has looked into it. You do not need to do anything; ask Purser if you hear nothing within a working day.";
NOTICE_NEXT["payments.record_accepted"] = "Nothing was paid, signed or approved by it. Compare your last payments with your bank statement, and tell Purser if one is missing.";
NOTICE_NEXT["books.repaired"] = "Nothing was paid, signed or approved by it, and the rows taken out are kept. Look in Settings, API keys, and revoke a sync key you do not know.";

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
  "invoice.correction_set_aside": "An owner set a supplier's correction aside",
  "invoice.debit_released": "An owner lets a bill be paid that its supplier says it collects",
  "own_account.set": "The company's own bank account for bank files was set",
  "company.exported": "Everything Purser holds for the company was exported",
  "supplier_contact.added": "A contact was added to a supplier's master data",
  "question.no_other": "Someone said that no other corrected invoice is coming from a supplier",
  "question.not_same": "Someone said that two invoices of a supplier are two bills, after a corrected one was asked for",
  "bill_call.noted": "Somebody noted a call to a supplier about a held bill",
  "bill_call.withdrawn": "A note that an account is not the supplier's was withdrawn",
  "bill_call.refused": "A note of a call to a supplier was refused",
  "supplier_contact.erased": "A supplier's contact person was erased",
  "own_bank.check_cleared": "An owner recorded that a bank statement line was checked with the bank",
  "own_bank.file_thrown_away": "An owner recorded that a payment file was never uploaded and is thrown away",
  "passkey.enrolled": "A passkey was added",
  "passkey.removed": "A passkey was removed",
  "approval_key.added": "An approval key was added",
  "policy.signed": "A policy change was signed with the passkey",
  "approval_key.replaced": "An approval key was replaced",
  "approval_key.removed": "An approval key was removed",
  "approval_key.revoke_pending": "An approval key from before a recovery is not revoked yet",
  "approval_key.refused": "A new approval key was refused",
  "approval_key.pq_recovery_requested": "A post-quantum key was lost",
  "approval_key.pq_recovery_confirmed": "A lost post-quantum key is replaced",
  "approval_key.pq_recovery_cancelled": "A lost post-quantum key is not replaced",
  "approval_key.unusual_use": "An approval key was used in an unusual way",
  "passkey.unusual_use": "A passkey signed in an unusual way",
  "approval.one_browser": "Two people signed one payment in the same browser",
  "session.new_place": "Somebody signed in from a browser or a country not used before",
  "approval_key.model_stopped": "An approval key stopped: the FIDO Alliance reports its kind as unsafe",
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
  "auditor_link.made": "A read-only link to the approvals record was made for an outside auditor",
  "auditor_link.revoked": "An outside auditor's link was ended",
  "company.closed": "Your company's account was closed",
  "person.deactivated": "A person was deactivated: their sessions and keys stopped",
  "person.reactivated": "A deactivated person was reactivated",
  "mail.nobody_looked": "E-mails to your invoice address wait for someone to look at them",
  "mail.no_room": "E-mails to your invoice address go back: no room for them",
  "service.announced": "A change in who handles your company's data",
  "person.data_copied": "An owner took a copy of a person's data",
  "person.role_changed": "A person's role was changed: their sessions and keys stopped",
  "key_check.asked": "Somebody in a call was asked for their key",
  "key_check.here": "A colleague gave their key in a call",
  "key_check.none": "No key came in a call",
  "key_check.not_me": "Somebody in a call said to be a colleague, and was not",
  "cfo.leaves": "The CFO is removed in 72 hours",
  "cfo.leaves_stopped": "The CFO is not removed",
  "cfo.leaves_done": "The CFO was removed",
  "cfo.none_left": "No CFO is left: the owners approve",
  "person.contact_corrected": "A person's name or e-mail address was corrected",
  "person.name_left": "A person was erased, but API key labels or proposed changes still hold their name: look at each",
  "change.proposed": "An API key proposed a change that waits for an owner's passkey",
  "change.confirmed": "A change an API key proposed was confirmed with an owner's passkey",
  "change.rejected": "A change an API key proposed was refused",
  "security.ip_allowlist_set": "The networks the company's API keys may call from were set",
  "security.ip_allowlist_cleared": "The IP allowlist for the company's API keys was cleared",
  "security.passkey_aaguids_set": "The models of authenticator approval keys may be enrolled from were set",
  "security.passkey_aaguids_cleared": "The list of authenticator models for approval keys was cleared",
  "key.revoked": "An API key was revoked",
  "key.ended_with_passkey": "API keys stopped, because a passkey of the person who made them was removed",
  "payments.stopped": "All payments were stopped",
  "payments.started": "Payments were started again with an approval passkey",
  "batch.line_removed": "A payment was taken out of a batch before it was signed",
  "payment.cancelled": "An approved payment was cancelled before it was paid",
  "confirmation.undelivered": "The confirmation of an approval reached no one: the payment is held",
  "confirmation.partly_undelivered": "The confirmation of an approval did not reach every alert target",
  "payment.hold_released": "A payment held for its confirmation was released",
  "alert.target_added": "An approval alert target was added",
  "alert.target_removed": "An approval alert target was removed",
  "alert.target_confirmed": "A new alert target was confirmed by a second owner",
  "webhook.secret_changed": "The signing secret of the company's webhook was changed",
  "webhook.set": "The company's signed webhook was set or changed",
  "webhook.removed": "The company's signed webhook was removed",
  "chat_hook.set": "A Slack or Teams webhook was set or changed",
  "chat_hook.removed": "A Slack or Teams webhook was removed",
  "security.step_up_on": "Ask again before sensitive changes was switched on",
  "security.step_up_off": "Ask again before sensitive changes was switched off",
  "security.session_shorter": "Unused sign-ins end sooner",
  "security.session_longer": "Unused sign-ins end later",
  "security.mail_days_more": "E-mail without an invoice goes later",
  "security.mail_days_fewer": "E-mail without an invoice goes sooner",
  "books.feed_refused": "Your company's books in Purser Cloud stand still: what its engine writes is refused",
  "books.feed_changed": "Rows in your company's books are not what Purser's engine wrote",
  "payments.record_refused": "The bank gateway stopped a payment: your company's records are older than the last ones it saw",
  "payments.record_accepted": "Purser put your company's records back from a copy, and payments may go on from there",
  "books.repaired": "Purser put your company's books back to what its engine wrote",
  "audit.checkpoint_reset": "The audit checkpoints of the company's engine started afresh",
  "approval_key.logged": "An approval key event was written to the company's key log",
  "keylog.alarm": "The company's approval key log raised an alarm",
  "approval_log.alarm": "The company's log of approvals does not add up, or holds an approval without a right signature",
  "keylog.key_rotated": "The signing key of the company's approval key log changed",
  "evidence_sink.set": "The company's evidence sink was set or changed",
  "evidence_sink.removed": "The company's evidence sink was removed",
  "security.loosening_waits": "One person made a setting less strict: it waits a day, or for a second person",
  "security.loosening_confirmed": "A second person confirmed a change that makes a rule less strict: it started",
  "security.loosening_stopped": "A change that makes something less strict was stopped before it started",
  "security.loosening_dropped": "A change that waited no longer held and was not made",
  "notary.device_registered": "A Purser OS laptop was added to your company",
  "notary.device_reenrol_requested": "Someone asked to let a lost laptop back in: it waits for a second person, or three days",
  "notary.device_reenrolled": "A laptop that was lost is let back in",
  "notary.device_reenrol_cancelled": "Letting a lost laptop back in was stopped",
  "notary.device_recovered": "A laptop was reset or repaired outside its normal checks",
  "notary.measurement_withdrawn": "A version that laptops may run was taken back",
  "security.flow_key_made": "A key for flows in another program was made",
  "security.device_lost": "A laptop was reported lost and is locked out",
  "policy.waits": "The signed change makes a payment rule less strict: it waits a day, or for a second person",
  "pilot.agreement_recorded": "Purser recorded your signed pilot agreement",
  "pilot.agreement_withdrawn": "Purser withdrew the record of your pilot agreement: no new invoices of your own come in",
  "pilot.settings_changed": "The platform changed the company's pilot sandbox settings",
  "platform.act_waits": "Purser asked for a change to your company: it starts in a day",
  "platform.act_started": "A change Purser asked for in your company started",
  "platform.act_stopped": "A change Purser asked for in your company was stopped",
  "platform.act_dropped": "A change Purser asked for in your company was not made",
  "company.quota_raised": "Purser lets your company add more people and keys for some days",
  "pilot.ending": "Your Purser pilot ends soon",
  "pilot.ended": "Your Purser pilot has ended",
  "pilot.closed": "Your Purser pilot is closed and its data will be deleted",
  "identity.linked": "An account was linked to a person's sign-in",
  "identity.unlinked": "An account linked to a person's sign-in was removed",
  "sandbox.reset": "The company's sandbox was reset",
  "ask.switched_on": "Ask Purser was switched on for the company",
  "ask.switched_off": "Ask Purser was switched off for the company",
  "guard.alert": "An alarm in your company, from Sentinel Guard",
  "guard.lift_wait": "Someone asked to let go what an alarm stopped",
};

export interface NoticeResult { event_id: string | null; owners: string[]; /** The security event every owner reads was written (a caller that must not go on untold checks it). */ recorded?: boolean; emails: { owner: string; to: string; status: "sent" | "failed" }[]; /** No owner could be mailed, and why; the event says it too. */ no_mail?: "no_provider" | "no_address"; person_told?: "sent" | "failed" | "no_address" | "no_provider" | "owner" | "unknown" }

/** What the event, the webhook and the log say when no owner could be mailed. */
const NO_MAIL = { no_provider: "no e-mail was sent: this cloud has no mail provider", no_address: "no e-mail was sent: no owner has an address" } as const;

/** Facts whose words someone else chose: a supplier's name from a bill, the name a key was given, a typed reason. */
const FREE_WORDS = new Set(["name", "vendor", "reason", "why", "detail", "note", "stopped", "go_on", "key", "model", "label"]);
/**
 * A fact as it goes into the e-mail (24 Dec 2026): on one line, so nobody's words can pass for a sentence of Purser's own
 * below it, and in words someone else chose no link either, as the e-mail itself says.
 */
const factLine = (k: string, v: string): string => {
  const one = flattened(v, /(?!)/g).trim();
  return `${k.replace(/_/g, " ")}: ${(FREE_WORDS.has(k) ? noLinks(one) : one).slice(0, 400)}`;
};

/** Notices that wait for a second person: told to everyone who can stop or confirm, the CFO too, not to the owners alone. */
const DECIDERS_TOLD = /^(security\.loosening_|platform\.act_|policy\.waits$|approval\.one_browser$|notary\.device_reenrol_requested$|approval_key\.pq_recovery_|cfo\.leaves)/;
/** What starts by itself unless somebody stops it, and a data breach: a flood of other notices never uses up their e-mails (./mailOut.ts MAILS_PER_DAY). */
const COUNTED_APART = /^(security\.loosening_|platform\.act_|policy\.waits$|notary\.device_reenrol_requested$|approval_key\.(added$|pq_recovery_)|cfo\.leaves|guard\.lift_wait$|recovery\.|incident\.breach_)/;
/** What its mails are counted under (./mailOut.ts MAILS_OF_ONE_KIND): the kind, and which rule, act, change or finding it is about. A critical alarm has no such number. */
const apart = (kind: string, d: Record<string, string | null>): { about?: string; waits?: true } =>
  ({ ...(d.severity === "critical" ? {} : { about: `${kind}:${d.setting ?? d.what ?? d.proposal ?? [d.finding, d.severity].filter(Boolean).join(":")}` }), ...(COUNTED_APART.test(kind) ? { waits: true } : {}) });
interface Told { id: string; email: string | null }
/** Words somebody typed (a person's name, a key's) in a notice that says it carries no link: on one line, and none in them. */
const shown = (s: string): string => noLinks(flattened(s, /(?!)/g));

/** The company's name in a mail to an address an owner typed: its owners choose the name, so it carries no link and no line of theirs. */
export async function companyInMail(sql: Sql, tenantId: string): Promise<string> {
  return companyOf((await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [tenantId]))?.name ?? "") || "a company";
}

/** Who hears a notice: every owner not erased; `deciders`: every owner and CFO not erased or deactivated. */
async function whoIsTold(sql: Sql, tenantId: string, deciders: boolean): Promise<Told[]> {
  return sql.all<Told>(`SELECT u.id AS id, u.email AS email FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
    WHERE u.tenant_id = ? AND u.role IN ('owner'${deciders ? ", 'cfo'" : ""}) AND u.erased_at IS NULL AND a.deactivated_at IS NULL ORDER BY u.id`, [tenantId]);
}

/**
 * The security event of a notice, for a caller that writes it in its own transaction with what it is about, so neither
 * stands without the other: its columns, and its id as `mail.key` for tellEveryOwner afterwards (event: false).
 */
export async function noticeEvent(sql: Sql, tenantId: string, n: { kind: string; actor: string; detail: Record<string, string | null> }, now: Date): Promise<{ id: string; at: string; kind: string; actor: string; detail_json: string }> {
  const told = await whoIsTold(sql, tenantId, DECIDERS_TOLD.test(n.kind));
  return { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: n.kind, actor: n.actor, detail_json: JSON.stringify({ ...n.detail, owners_told: told.map((o) => o.id).join(" ") }) };
}

export interface NoticeResult { event_id: string | null; owners: string[]; /** The security event every owner reads was written (a caller that must not go on untold checks it). */ recorded?: boolean; emails: { owner: string; to: string; status: "sent" | "failed" }[]; /** The `approvers` whose e-mail went. */ approvers_mailed?: string[]; person_told?: "sent" | "failed" | "no_address" | "no_provider" | "owner" | "unknown" }

/**
 * Why nobody could be told of what one person alone starts, or null (26 Dec 2026): this cloud sends no e-mail, no owner or
 * CFO has an address, or an address of one of them changed less than `waitMs` ago, so the notice could go to whoever
 * changed it. For a wait whose only guard is that the others hear of it.
 */
export async function untoldRefusal(env: OwnerNoticeEnv, tenantId: string, now: Date, waitMs: number): Promise<string | null> {
  if (!env.alerts?.email) return "nobody can be told: this Purser Cloud sends no e-mail, so one person alone cannot start this";
  const who = await whoIsTold(env.sql, tenantId, true);
  if (!who.some((o) => o.email)) return "nobody can be told: no owner or CFO has an e-mail address here. Add yours in Settings, People, and ask again 72 hours later";
  const since = new Date(now.getTime() - waitMs).toISOString(), told = new Set(who.map((o) => o.id));
  const moved = (await env.sql.all<{ at: string; detail_json: string }>("SELECT at, detail_json FROM security_events WHERE tenant_id = ? AND at > ? AND kind = 'person.contact_corrected' ORDER BY at DESC", [tenantId, since]))
    .find((e) => { const d = JSON.parse(e.detail_json) as { person?: unknown; fields?: unknown }; return told.has(String(d.person)) && String(d.fields).split(",").includes("email"); });
  return moved ? `an owner's or the CFO's e-mail address changed less than 72 hours ago, so the notice might not reach them: ask again from ${new Date(Date.parse(moved.at) + waitMs).toISOString().slice(0, 16).replace("T", " ")} UTC` : null;
}

/** Notices about a person's own authentication factor: that person is told too (ASVS V2.5.5). */
export const PERSON_TOLD = /^(passkey\.|approval_key\.|security_key\.|recovery\.completed$)/;

/**
 * Tells every owner of `tenantId` about `kind`: the company's security event (unless `event: false`, when the caller
 * wrote it in its own transaction), the webhook event `hook`, and one e-mail per owner with an address. `mail`: for a
 * caller that tries a failed e-mail again later: its own key (the same each time, so a mail service sends it once), the
 * owners who have it already, and `again` when only the e-mail is left to do (no second event, no second webhook).
 * `deciders`: the CFOs are told too (always so for DECIDERS_TOLD).
 */
export async function tellEveryOwner(env: OwnerNoticeEnv, tenantId: string, n: { kind: string; actor: string; detail: Record<string, string | null>; hook: string; event?: boolean; deciders?: boolean; person?: string | null; /** People who hold an approval key: told by e-mail too, when they are no owner. */ approvers?: string[]; /** What the e-mail says instead of the security notice's own words. */ say?: string; /** The whole e-mail, in place of the notice's (./keepsMail.ts): the monthly one. */ letter?: { subject: string; text: string; html: string }; mail?: { /** None: the event's own id. */ key?: string; have?: readonly string[]; again?: boolean; /** Where an answer goes, when `say` asks for one. */ replyTo?: string } }, now: Date): Promise<NoticeResult> {
  const out: NoticeResult = { event_id: null, owners: [], emails: [] };
  try {
    const t = new TenantDb(env.sql, tenantId);
    const gone = new Set((await t.select<{ user_id: string }>("people_access", { deactivated_at: { op: "<>", v: "" } })).map((a) => a.user_id));
    const deciders = n.deciders === true || DECIDERS_TOLD.test(n.kind);
    const owners = await whoIsTold(env.sql, tenantId, deciders);
    out.owners = owners.map((o) => o.id);
    const asked = [...new Set(n.approvers ?? [])].filter((p) => !gone.has(p) && p !== n.person && !out.owners.includes(p));
    const approvers = asked.length ? (await t.select<{ id: string; email: string | null; role: string; erased_at: string | null }>("users", { id: { in: asked } }, { order: ["id"] })).filter((p) => !p.erased_at) : [];
    const iso = now.toISOString();
    const email = env.alerts?.email;
    if (!email) out.no_mail = "no_provider"; else if (!owners.some((o) => o.email)) out.no_mail = "no_address";
    const said: Record<string, string> = out.no_mail ? { email: NO_MAIL[out.no_mail] } : {};
    if (out.no_mail) logEvent("warn", "security_notice_email", { kind: n.kind, status: out.no_mail, note: NO_MAIL[out.no_mail] }, now);
    if (n.event !== false && !n.mail?.again) {
      out.event_id = `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
      await t.apply([t.insert("security_events", { id: out.event_id, at: iso, kind: n.kind, actor: n.actor, detail_json: JSON.stringify({ ...n.detail, owners_told: out.owners.join(" "), ...said, ...(approvers.length ? { approvers_told: approvers.map((p) => p.id).join(" ") } : {}) }) })]);
      out.recorded = true;
    }
    const data = Object.fromEntries(Object.entries({ ...n.detail, by: n.actor, at: iso, owners_told: String(out.owners.length), ...said }).map(([k, v]) => [k, v ?? ""]));
    if (!n.mail?.again) await notify(env.sql, tenantId, n.hook, data, now, env.outbound, env.retryDelayMs);
    if (email) {
      const words = NOTICE_WORDS[n.kind] ?? "A security setting changed";
      const facts = Object.entries(n.detail).filter(([, v]) => v).map(([k, v]) => factLine(k, v!)).join("\n");
      const asked = n.detail.asked_by ?? n.actor;
      const textFor = (id: string) => n.say ?? `${words} in your company on Purser Cloud, at ${iso.slice(0, 16).replace("T", " ")} UTC, by ${n.actor}.\n${facts}\n\n${deciders ? `${id === asked ? "You asked for this yourself. " : ""}Every owner and CFO of the company gets this notice.` : "Every owner of the company gets this notice."} ${NOTICE_NEXT[n.kind] ?? NEXT}\nThis notice approves nothing and carries no link.`;
      for (const o of owners) {
        if (!o.email || n.mail?.have?.includes(o.id)) continue;
        const key = `${n.mail?.key ?? out.event_id ?? `${n.kind}:${iso}`}:${o.id}`;
        let ok = false;
        try { ok = (await email.send({ to: o.email, ...(n.letter ?? { subject: `[Purser] ${words}`, text: textFor(o.id) }), idempotencyKey: key, tenant: tenantId, ...apart(n.kind, n.detail), ...(n.mail?.replyTo ? { replyTo: n.mail.replyTo } : {}) })).ok; } catch { ok = false; }
        out.emails.push({ owner: o.id, to: maskTarget("email", o.email), status: ok ? "sent" : "failed" });
        logEvent(ok ? "info" : "warn", "security_notice_email", { kind: n.kind, owner: o.id, to: maskTarget("email", o.email), status: ok ? "sent" : "failed" }, now);
      }
    }
    if (email && approvers.length) {
      const words = NOTICE_WORDS[n.kind] ?? "A security setting changed";
      const whose = n.detail.person ? (await t.one<{ display_name: string }>("users", { id: n.detail.person }))?.display_name ?? n.detail.person : "someone";
      for (const p of approvers) {
        if (!p.email) continue;
        let ok = false;
        try {
          ok = (await email.send({ to: p.email, tenant: tenantId, ...apart(n.kind, n.detail), subject: `[Purser] ${words}`, idempotencyKey: `${out.event_id ?? `${n.kind}:${iso}`}:approver:${p.id}`,
            text: `${words} for ${shown(whose)} in your company on Purser Cloud, at ${iso.slice(0, 16).replace("T", " ")} UTC.${n.detail.cooling_until ? ` It approves nothing before ${n.detail.cooling_until.slice(0, 16).replace("T", " ")} UTC.` : ""}\n\nYou get this because you hold an approval key yourself. If you did not expect another one, tell an owner of your company, and have the key stopped in Settings before then: an owner can, and so can you once your own key approves.${p.role === "cfo" && n.kind === "approval_key.added" && n.detail.confirmed_by_role !== "cfo" ? ` You are the CFO, so you need not wait for either. ${HOW_TO_STOP}` : ""}\nThis notice approves nothing and carries no link.` })).ok;
        } catch { ok = false; }
        if (ok) (out.approvers_mailed ??= []).push(p.id);
        logEvent(ok ? "info" : "warn", "security_notice_email", { kind: n.kind, approver: p.id, to: maskTarget("email", p.email), status: ok ? "sent" : "failed" }, now);
      }
    }
    // The person whose own factor it was (ASVS V2.5.5): named by the caller, or, for a passkey, approval key or security
    // key notice, by its detail's person (a user id of this company).
    const person = n.person ?? (PERSON_TOLD.test(n.kind) ? n.detail.person ?? null : null);
    if (person && (!gone.has(person) || n.kind === "person.deactivated")) out.person_told = await tellThePerson(t, env, { ...n, person }, out, owners.map((o) => o.id), iso);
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
  const text = n.kind === "person.deactivated"
    ? `Your access to your company on Purser Cloud was stopped at ${iso.slice(0, 16).replace("T", " ")} UTC, by ${n.actor}: your sessions and keys ended, and you get no more notices about the company.\n\nIf you did not expect it, tell another owner of your company, or Purser, at once.\nThis notice carries no link.`
    : n.kind === "approval_key.model_stopped" ? `${words}. It is your key "${shown(n.detail.key ?? "")}" (${shown(n.detail.model ?? "")}).\n\n${STOPPED_NEXT}\nThis notice approves nothing and carries no link.`
    : `${words} on your own Purser Cloud sign-in, at ${iso.slice(0, 16).replace("T", " ")} UTC, by ${n.actor}.\n\nIf you did not expect it, tell an owner of your company at once: they can remove the passkey in Settings.\nThis notice approves nothing and carries no link.`;
  let ok: boolean;
  try { ok = (await email.send({ to: p.email, subject: `[Purser] ${words}`, text, idempotencyKey: `${out.event_id ?? `${n.kind}:${iso}`}:person:${n.person}`, tenant: t.tenantId, ...apart(n.kind, n.detail) })).ok; } catch { ok = false; }
  logEvent(ok ? "info" : "warn", "security_notice_email", { kind: n.kind, person: n.person, to: maskTarget("email", p.email), status: ok ? "sent" : "failed" }, new Date(iso));
  return ok ? "sent" : "failed";
}
