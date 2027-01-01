// One person's file, whole (24 Dec 2026, GDPR Arts. 15 and 20). ./privacy.ts personalDataOf gives the account, the
// passkeys, the sessions and what the person did in the security events; this adds the rest of what the cloud holds with
// their name on it, what others did to their account, and the facts Art. 15(1) asks for: why, who gets it, how long, and
// their rights. The same file for the person (GET /v1/me/data) and for an owner who answers their question, also when
// they left (GET /v1/users/{id}/data).
//
//   never in it   a secret, a key's or token's hash; another company's row
//   taken out     a colleague's whole name, address or id, in every text the file shows ("someone else at your company").
//                 What a person typed is free text: a first or last name alone, one of one or two letters, another spelling,
//                 someone whose account was erased or who is not of the company is not found, and the file says so
//                 (OWN_WORDS), so that it is read before it is passed on (Art. 15(4))
//   not in it     the company's books that name a person: they are the company's records (`not_here` says so)
//
// Every table with a column that names a person is in one of the three lists below, or test/cloud-person-data.test.ts
// fails. Reads only; every query carries the tenant id.
import { copiesOf } from "./copiesElsewhere.js";
import { openFieldOrNull } from "./sealedFields.js";
import { OWN_PILOT_ASKS, ownFeedback, personalDataOf } from "./privacy.js";
import type { Sql, SqlValue } from "./store.js";
import { type Deployment, whoGets } from "./whoGets.js";
import { retentionHere } from "./yourData.js";

/** Tables shown as a part of their own in the file, and which. */
export const PERSON_OWN: Readonly<Record<string, string>> = {
  users: "person", people_access: "access", identity_links: "identities", credentials: "passkeys", sessions: "sessions", sign_in_places: "sign_in_places", security_events: "security_events, about_you", guard_baselines: "usual_way",
  headless_push_subs: "devices", alert_targets: "alert_addresses, done", enrolments: "invites", api_keys: "keys_made", headless_delegations: "stand_ins", pilot_feedback: "messages", note_answers: "messages", pilot_next: "pilot_requests", erasures: "about_you",
};

/** One table whose rows a person made: the column with their id, the row's time, and what may be shown of it. */
interface Rows { table: string; person: string; at: string; show: readonly string[]; what: string }
/** Never a sealed or hashed column in `show`, never a free text someone else may have written. What the person wrote may name a colleague: personFile takes the names it knows out of every value. */
export const PERSON_ROWS: readonly Rows[] = [
  { table: "invoice_work", person: "by_user", at: "at", show: ["invoice_id", "kind", "text"], what: "What you noted at an invoice" },
  { table: "shadow_marks", person: "by_user", at: "at", show: ["invoice_id", "did"], what: "What you said your company did with an invoice" },
  { table: "inbound_mail", person: "settled_by", at: "settled_at", show: ["settled_as"], what: "E-mails without an invoice you looked at" },
  { table: "headless_asks", person: "proposed_by", at: "proposed_at", show: ["kind", "status"], what: "Payments you asked for" },
  { table: "headless_channel_links", person: "linked_by", at: "linked_at", show: ["channel"], what: "Chats you linked" },
  { table: "headless_email_senders", person: "added_by", at: "added_at", show: [], what: "Addresses you let in" },
  { table: "headless_auditor_links", person: "created_by", at: "created_at", show: ["label", "expires_at"], what: "Links you made for an auditor" },
  { table: "headless_kyb", person: "updated_by", at: "updated_at", show: ["status"], what: "The company details you filled in" },
  { table: "alert_targets", person: "created_by", at: "created_at", show: ["channel"], what: "Alert addresses you set" },
  { table: "chat_hooks", person: "created_by", at: "created_at", show: ["id"], what: "Chat channels you set" },
  { table: "webhooks", person: "created_by", at: "created_at", show: [], what: "The webhook you set" },
  { table: "evidence_sinks", person: "created_by", at: "created_at", show: [], what: "The outside copy you set" },
  { table: "oauth_connections", person: "connected_by", at: "connected_at", show: ["provider", "status"], what: "Accounts you connected" },
  { table: "books_connections", person: "connected_by", at: "connected_at", show: ["provider", "status"], what: "Accounting packages you connected" },
  { table: "books_pushes", person: "pushed_by", at: "pushed_at", show: ["provider", "invoice_id"], what: "Invoices you sent to the accounting package" },
  { table: "awx_accounts", person: "created_by", at: "created_at", show: ["status"], what: "The Airwallex account you opened" },
  { table: "supplier_list", person: "imported_by", at: "imported_at", show: [], what: "Suppliers you brought in" },
  { table: "exports", person: "created_by", at: "created_at", show: ["status"], what: "Exports you made" },
  { table: "pending_changes", person: "proposed_by_user", at: "proposed_at", show: ["status"], what: "Changes you proposed" },
  { table: "recovery_requests", person: "owner_id", at: "requested_at", show: ["check_method", "approved_at"], what: "Requests to get your access back" },
  { table: "device_revocations", person: "by_user", at: "revoked_at", show: ["kind", "device"], what: "Devices you reported lost" },
  { table: "incident_entries", person: "by_user", at: "at", show: ["kind"], what: "Lines you wrote about a data breach" },
  { table: "payment_stops", person: "stopped_by_id", at: "stopped_at", show: ["lifted_at"], what: "Times you stopped all payments" },
  { table: "guard_actions", person: "undone_by", at: "undone_at", show: ["action"], what: "Guard measures you undid" },
  { table: "guard_proposals", person: "decided_by", at: "decided_at", show: ["kind", "status"], what: "Guard proposals you decided" },
  { table: "card_actions", person: "by_user", at: "created_at", show: ["kind", "agent", "status"], what: "Changes you made to an agent's card" },
  { table: "card_designs", person: "updated_by", at: "updated_at", show: [], what: "The card design you chose" },
  { table: "agent_passports", person: "issued_by", at: "issued_at", show: ["agent_id", "revoked_at"], what: "Agent passes you gave" },
  { table: "agent_delegations", person: "revoked_by", at: "revoked_at", show: ["agent_id"], what: "Agent permissions you took back" },
  { table: "agent_spend_nonces", person: "approved_by", at: "at", show: ["amount_cents", "currency"], what: "Agent spending you approved" },
  { table: "agent_spend_asks", person: "decided_by", at: "decided_at", show: ["amount_cents", "currency", "status"], what: "Agent requests you decided" },
  { table: "target_activations", person: "created_by", at: "created_at", show: ["active_from", "confirmed_at"], what: "Alert addresses you asked to switch on" },
  { table: "time_told", person: "told_by", at: "told_at", show: ["hours", "hours_per"], what: "The hours you filled in" },
  { table: "digest_settings", person: "changed_by", at: "changed_at", show: ["mail_on"], what: "The monthly e-mail, set by you" },
  { table: "company_claude", person: "set_by", at: "set_at", show: ["claude"], what: "Reading by Claude, set by you" },
  { table: "own_read_consents", person: "user_id", at: "given_at", show: ["text_version", "language", "withdrawn_at"], what: "That Purser and Claude may read your company's invoices, ticked by you" },
  { table: "security_settings", person: "updated_by", at: "updated_at", show: [], what: "The security setting you changed" },
  { table: "security_choices", person: "updated_by", at: "updated_at", show: [], what: "Session time or e-mail days, set by you" },
  { table: "ask_settings", person: "updated_by", at: "updated_at", show: [], what: "Ask Purser, set by you" },
  { table: "key_ip_allowlist", person: "updated_by", at: "updated_at", show: [], what: "The network list you set" },
  { table: "passkey_aaguid_policy", person: "updated_by", at: "updated_at", show: [], what: "The passkey rule you set" },
  { table: "console_pages", person: "updated_by", at: "updated_at", show: [], what: "The menu you set" },
  { table: "sync_channel_keys", person: "pinned_by", at: "pinned_at", show: [], what: "A key you pinned" },
  { table: "sync_channel_settings", person: "updated_by", at: "updated_at", show: [], what: "The sync setting you changed" },
  { table: "tenant_keys", person: "enabled_by", at: "enabled_at", show: ["mode"], what: "Your company's own key, switched on by you" },
  { table: "pilot_answers", person: "by_user", at: "at", show: ["miss", "missing", "quote_ok"], what: "Your answers at the end of the pilot" },
  { table: "finder_answers", person: "by_user", at: "at", show: [], what: "Findings you answered" },
  { table: "book_codes", person: "updated_by", at: "updated_at", show: [], what: "Accounts and VAT codes you changed" },
  { table: "book_export_codes", person: "updated_by", at: "updated_at", show: ["kind", "code"], what: "Codes of a journal or a supplier you filled in" },
  { table: "book_exports", person: "by_user", at: "at", show: ["format", "what", "bills", "credits", "entries"], what: "Files for the bookkeeping you made" },
  { table: "supplier_questions", person: "asked_by", at: "asked_at", show: ["invoice_id", "n", "ask_again_on", "closed_at"], what: "Suppliers you said you asked about an invoice" },
  { table: "payday_settings", person: "set_by", at: "set_at", show: ["weekday", "hour", "brief"], what: "The payment day, set by you" },
  { table: "key_checks", person: "asked_by", at: "asked_at", show: ["state", "ended_at"], what: "Calls in which you asked a colleague for their key" },
  { table: "key_checks", person: "asked_of", at: "asked_at", show: ["state", "ended_at"], what: "Calls in which a colleague asked for your key" },
  { table: "a2a_corrections", person: "ended_by", at: "ended_at", show: [], what: "Corrections of a supplier you closed" },
  { table: "tenant_pq_policy", person: "set_by", at: "deks_hybrid_at", show: [], what: "The encryption setting you changed" },
];

/** Tables that name a person and are not in the file, each with why. */
export const PERSON_ELSEWHERE: Readonly<Record<string, string>> = {
  session_places: "where a live session was signed in, kept two days: the same browser's name and country as in sign_in_places",
  approval_browsers: "a keyed hash of a random mark of the page, kept 30 days only to compare two signatures of one payment: it says nothing by itself",
  ledger_entries: "the company's books: an owner exports them; the one who booked is part of a record the company must keep",
  audit_rows: "the company's chained log of what happened to its invoices: an owner exports it whole; no row can be left out or changed",
  security_log: "the platform's own security log (a year, the network cut short); a person's lines are given when they ask the privacy contact",
  oauth_states: "a connection being made: it lives ten minutes and holds only what that moment needs",
  oidc_states: "a sign-in being made: it lives ten minutes and holds only what that moment needs",
  company_modes: "set by Purser's own operator for the company, never by a person of the company",
  company_quotas: "how many people and keys the company may add for some days; it names who at Purser allowed it, nobody of the company",
  legal_holds: "the platform's record of an order to keep the company's data; it names who at Purser set it",
  cfo_old_passkeys: "a CFO's removed sign-in passkey, its public half: kept only so they can still stop their own removal; each passkey is in their file while it signs them in, and its removal is an event there",
  copies_elsewhere: "what other services are asked after an erasure: a person's own list is in their file (copies_elsewhere); who closed a line is Purser or its operator",
  pilot_program: "the practice month's clock: started by Purser's operator or by the company as a whole",
  pilot_window: "the pilot's dates, extended by Purser's operator",
  pilot_kyb: "the identity check of the pilot company: names who signs for it, not an account; kept by Purser under the law's own term and given when they ask the privacy contact",
  pilot_agreement: "the signed pilot agreement: names who signed, not an account; the company has the agreement itself",
  pilot_agreement_withdrawals: "that the pilot agreement was taken back: recorded by Purser's operator; the company has the letter itself",
  pilot_leak_contacts: "whom Purser calls after a data leak: the company named them, not an account; who recorded it is Purser's operator",
  try_second_invites: "only in the demo company, which is deleted within a day",
  try_ask_rules: "only in the demo company, which is deleted within a day",
};

const missing = (e: unknown): boolean => /no such (table|column)/i.test(e instanceof Error ? e.message : String(e));
/** The rows, or none where this deployment has not made the table yet (some are made on first use). */
async function rowsOf<T extends object>(sql: Sql, q: string, params: SqlValue[]): Promise<T[]> {
  try { return await sql.all<T>(q, params); } catch (e) { if (missing(e)) return []; throw e; }
}

/** How many rows of one kind the file carries, the newest first; `total` says how many there are. */
export const ROWS_MAX = 200;
export const SOMEONE_ELSE = { en: "someone else at your company", nl: "iemand anders bij je bedrijf" } as const;

/** What the file says of the person's own words: what was taken out, and what may still stand there. */
export const OWN_WORDS = {
  en: `Notes, messages and other words you typed are in this file. Where Purser found a colleague's whole name, address or id, it says "${SOMEONE_ELSE.en}". It does not find a first or last name alone, a very short name, another spelling, someone whose account was erased, or someone outside your company. Read them before you pass this file on.`,
  nl: `Notities, berichten en andere woorden die je typte staan in dit bestand. Vond Purser de hele naam, het adres of het id van een collega, dan staat er "${SOMEONE_ELSE.nl}". Alleen een voor- of achternaam, een heel korte naam, een andere spelling, iemand van wie het account is gewist of iemand van buiten je bedrijf vindt Purser niet. Lees ze voordat je dit bestand doorgeeft.`,
} as const;

/** Art. 15(1): why, and the person's rights, in plain words. No lawyer has read them. */
export const PERSON_RIGHTS = {
  en: {
    why: "Your company uses Purser to pay its bills. Purser keeps your account so that you can sign in, and so that it can be shown later who did what. Your company decides about this data; Purser handles it for your company.",
    yours: "You may ask your company to correct this data, to erase it, to use it less, or to stop using it. You may take this file with you. Your company answers; Purser helps it to.",
    correct: "Is your name wrong? You can change it yourself in Settings. For the rest, ask an owner of your company.",
    decisions: "No computer decides something about you as a person here (Art. 22 GDPR). Purser checks invoices and payments; an account is given, changed or taken away by a person at your company.",
    complain: "Not satisfied with the answer? You may complain to the authority. In the Netherlands that is the Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl).",
  },
  nl: {
    why: "Je bedrijf betaalt zijn rekeningen met Purser. Purser bewaart je account zodat je kunt inloggen, en zodat later te zien is wie wat deed. Je bedrijf beslist over deze gegevens; Purser verwerkt ze voor je bedrijf.",
    yours: "Je mag je bedrijf vragen deze gegevens te verbeteren, te wissen, minder te gebruiken of niet meer te gebruiken. Dit bestand mag je meenemen. Je bedrijf geeft antwoord; Purser helpt daarbij.",
    correct: "Klopt je naam niet? Die verander je zelf bij Instellingen. Vraag de rest aan een eigenaar van je bedrijf.",
    decisions: "Geen computer beslist hier iets over jou als persoon (art. 22 AVG). Purser controleert facturen en betalingen; een account wordt gegeven, veranderd of weggehaald door een mens bij je bedrijf.",
    complain: "Ben je het niet eens met het antwoord? Dan mag je een klacht indienen bij de toezichthouder. In Nederland is dat de Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl).",
  },
} as const;

interface Named { id: string; display_name: string; email: string | null }
/**
 * Takes every other person of the company out of a text: their id, name and address become "someone else at your
 * company", as whole words ("Ann" stands in "Ann called", not in "Annual"). The longest first, so a name inside a longer
 * one leaves nothing behind, and the person's own name and address stay. A full name and an address are found whatever
 * their case; a name of one word only as it is written ("Will" is not "will"), and one of one or two letters not at all.
 */
function hider(others: Named[], own: Named, word: string): (s: string) => string {
  const marks = new Map<string, { exact: string | null; own: boolean }>(), key = (x: string) => x.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  const add = (o: Named, mine: boolean) => {
    for (const [x, exact] of [[o.id, true], [o.email ?? "", false], [o.display_name === "[erased]" ? "" : o.display_name, !/\S\s+\S/.test(o.display_name)]] as const) {
      if (x.trim().length > 2 && !marks.has(key(x))) marks.set(key(x), { exact: exact ? x.normalize("NFC").trim() : null, own: mine });
    }
  };
  add(own, true);
  for (const o of others) add(o, false);
  const each = [...marks.keys()].sort((a, b) => b.length - a.length).map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
  // A detail is JSON: the letter before a name may be the n of a line's end written as \n.
  const find = new RegExp(`(?:(?<![\\p{L}\\p{N}])|(?<=\\\\[bfnrt]))(?:${each.join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return (s) => s.normalize("NFC").replace(find, (hit) => { const m = marks.get(key(hit)); return !m || m.own || (m.exact !== null && m.exact !== hit) ? hit : word; });
}

/** An event's detail without the list of owners it was told to: ids of other people, and nothing about this one. */
const untold = (detail: string): string => {
  try {
    const d = JSON.parse(detail) as unknown;
    if (!d || typeof d !== "object" || Array.isArray(d) || !("owners_told" in d)) return detail;
    return JSON.stringify(Object.fromEntries(Object.entries(d).filter(([k]) => k !== "owners_told")));
  } catch { return detail; }
};

/** The person's whole file; the same company check as personalDataOf (another company's person is refused as unknown). */
export async function personFile(sql: Sql, tenantId: string, userId: string, now: Date, o: { nl?: boolean; deployment?: Deployment } = {}): Promise<Record<string, unknown>> {
  const lang = o.nl ? "nl" : "en", base = await personalDataOf(sql, tenantId, userId, now) as Record<string, unknown> & { person: Named; security_events: { at: string; kind: string; detail: string }[]; feedback_sent: { at: string; text: string; answers: { text: string; at: string }[] }[] };
  const mine = [tenantId, userId];
  const others = await sql.all<{ id: string; display_name: string; email: string | null }>("SELECT id, display_name, email FROM users WHERE tenant_id = ? AND id <> ?", mine);
  const keys = await sql.all<{ id: string }>("SELECT id FROM api_keys WHERE tenant_id = ? AND COALESCE(created_by_user, '') <> ? AND COALESCE(created_by, '') <> ?", [tenantId, userId, userId]);
  const hide = hider([...others, ...keys.map((k) => ({ id: k.id, display_name: "", email: null }))], base.person, SOMEONE_ELSE[lang]);
  /** A row with every text in it as it may be shown. */
  const shown = <T extends object>(row: T): T => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" ? hide(v) : v])) as T;

  const devices = await rowsOf<{ service: string; created_at: string; removed_at: string | null }>(sql, "SELECT endpoint AS service, created_at, removed_at FROM headless_push_subs WHERE tenant_id = ? AND user_id = ? ORDER BY created_at", mine);
  // An alert address is the person's own when it is the address of their account; the others the company set are not theirs.
  const want = base.person.email?.trim().toLowerCase(), alert_addresses: { channel: string; address: string; created_at: string }[] = [];
  if (want) for (const r of await rowsOf<{ id: string; target: string; created_at: string }>(sql, "SELECT id, target, created_at FROM alert_targets WHERE tenant_id = ? AND channel = 'email' ORDER BY created_at", [tenantId])) {
    const open = await openFieldOrNull("alert_targets", tenantId, r.id, r.target);
    if (open !== null && open.trim().toLowerCase() === want) alert_addresses.push({ channel: "email", address: open, created_at: r.created_at });
  }
  const invites = await rowsOf(sql, "SELECT created_at, expires_at, used_at, cancelled_at FROM enrolments WHERE tenant_id = ? AND user_id = ? ORDER BY created_at", mine);
  const keys_made = (await rowsOf(sql, "SELECT name, purpose, scopes AS may, created_at, expires_at, last_used_at, revoked_at FROM api_keys WHERE tenant_id = ? AND (created_by_user = ? OR created_by = ?) ORDER BY created_at", [tenantId, userId, userId])).map(shown);
  const stand_ins = (await rowsOf<{ deputy_user: string; max_cents: number; currency: string; starts_at: string; ends_at: string; signed_at: string; revoked_at: string | null }>(sql, "SELECT deputy_user, max_cents, currency, starts_at, ends_at, signed_at, revoked_at FROM headless_delegations WHERE tenant_id = ? AND (deputy_user = ? OR cfo_user = ?) ORDER BY signed_at", [tenantId, userId, userId]))
    .map(({ deputy_user, ...r }) => ({ as: deputy_user === userId ? "stand_in" : "the_one_who_gave_it", ...r }));
  // What they wrote to Purser, by themselves or with a key of theirs (./privacy.ts), and what was answered (./noteAnswers.ts), a colleague taken out of it.
  const messages = base.feedback_sent.map((n) => ({ ...shown({ at: n.at, text: n.text }), answers: n.answers.map(shown) }));
  // What they asked at the end of a pilot, and a note's copy that waits there (./pilotNext.ts); how to reach them is sealed. Null: it does not open here.
  const pilot_requests: object[] = [];
  for (const r of await rowsOf<{ id: string; at: string; kind: string; want: string | null; reach: string; contact: string; suits: string; question: string; answered_at: string | null }>(sql, `SELECT id, at, kind, want, reach, contact, suits, question, handled_at AS answered_at FROM pilot_next WHERE ${OWN_PILOT_ASKS} ORDER BY at, id`, ownFeedback(tenantId, userId))) {
    const { id, ...ask } = r;
    pilot_requests.push(shown({ ...ask, contact: r.contact && await openFieldOrNull("pilot_next", tenantId, id, r.contact, sql) }));
  }

  // What someone else did to this person's account: the event stays, the other person's name does not.
  // Not the list of owners a notice went to (`owners_told`): being told of something is not something done to you, and an
  // owner's file would fill up with every notice of the company until what is about them no longer fits.
  const ABOUT = "FROM security_events WHERE tenant_id = ? AND actor <> ? AND instr(CASE WHEN json_valid(detail_json) THEN json_remove(detail_json, '$.owners_told') ELSE detail_json END, ?) > 0";
  const about = await sql.all<{ at: string; kind: string; actor: string; detail_json: string }>(`SELECT at, kind, actor, detail_json ${ABOUT} ORDER BY at DESC LIMIT ?`, [tenantId, userId, userId, ROWS_MAX]);
  const about_all = (await sql.first<{ n: number }>(`SELECT COUNT(*) AS n ${ABOUT}`, [tenantId, userId, userId]))?.n ?? about.length;
  const erased = await sql.all<{ done_at: string; detail: string }>("SELECT done_at, detail FROM erasures WHERE tenant_id = ? AND subject = ? ORDER BY done_at", mine);
  const who = (actor: string): string => (actor.startsWith("platform") || actor === "purser" || actor.startsWith("purser-") ? "Purser" : SOMEONE_ELSE[lang]);
  const about_you = [...about.map((e) => ({ at: e.at, kind: e.kind, by: who(e.actor), detail: hide(untold(e.detail_json)) })), ...erased.map((e) => ({ at: e.done_at, kind: "person.erased", by: SOMEONE_ELSE[lang], detail: hide(e.detail) }))];

  const done: Record<string, { what: string; total: number; rows: unknown[] }> = {};
  for (const r of PERSON_ROWS) {
    const rows = await rowsOf(sql, `SELECT ${[`${r.at} AS at`, ...r.show].join(", ")} FROM ${r.table} WHERE tenant_id = ? AND ${r.person} = ? ORDER BY ${r.at} DESC LIMIT ${ROWS_MAX}`, mine);
    if (!rows.length) continue;
    const n = await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${r.table} WHERE tenant_id = ? AND ${r.person} = ?`, mine);
    done[r.table] = { what: r.what, total: n?.n ?? rows.length, rows: rows.map(shown) };
  }
  // The same three things stand below with every text looked through (keys_made, messages, devices): never beside it unread.
  const { not_here, api_keys_made, feedback_sent, push_devices, ...rest } = base;
  void [api_keys_made, feedback_sent, push_devices];
  return {
    ...rest, security_events: base.security_events.map((e) => ({ ...e, detail: hide(untold(e.detail)) })),
    devices, alert_addresses, invites, keys_made, stand_ins, messages, pilot_requests, about_you, about_you_total: about_all + erased.length,
    // After an erasure: the other places that may hold a copy of theirs, who asks there, by when, and what came of it.
    copies_elsewhere: await copiesOf(sql, tenantId, { person: userId }, o.nl), done, rows_capped_at: ROWS_MAX,
    received_by: (await whoGets(sql, tenantId, o.deployment)).filter((p) => p.group !== "off").map((p) => p.name),
    how_long: (await retentionHere(sql, tenantId, o.nl)).map((k) => ({ what: k.kind, how_long: k.how_long, then: k.then })),
    own_words: OWN_WORDS[lang], rights: PERSON_RIGHTS[lang], not_here,
  };
}
