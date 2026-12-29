// The access review's other ways in and every way out (24 Dec 2026, governance; ./accessReviewSign.ts signs the whole).
// Ways in besides people, keys and agents: an open invite, an auditor's link, a linked chat, the ask-mail list; and the
// CFO's signed delegations, a record of who may prepare (it lets nobody approve, ./headless/delegation.ts). Ways out:
// everywhere the company told Purser to send its data (webhook, Slack, Teams, alert addresses, phones, the evidence
// bucket) and the accounts it connected. The services Purser itself uses come from its register (./yourData.ts receivers).
//
// Every address is masked as Settings masks it, and no secret is ever returned. Several are stored sealed
// (./sealedFields.ts): `mark` holds ids and dates only, never the stored text, or a key rotation would say that the
// list changed. A new table that lets someone in or sends data out is listed here, or left out with a reason, in
// test/access-review-ways.test.ts, which reads every table. Every query carries the tenant id.
import { named } from "./aiReader.js";
import { csvQuoted } from "../../src/lib/csv.js";
import { targetsOf, maskStored } from "./alerts.js";
import { chatHooks } from "./chatHooks.js";
import type { AccessList, SignOff } from "./accessReviewSign.js";
import type { Sql } from "./store.js";
import { fromCents } from "../../src/lib/money.js";
import { TenantDb } from "./tenant.js";

export interface ReviewLink { kind: "invite" | "auditor_link" | "chat_link" | "ask_mail" | "delegation"; id: string; name: string; can: string; up_to: string | null; by: string | null; since: string; until: string | null; mark: string }
export interface ReviewOutlet { kind: "webhook" | "slack" | "teams" | "alert" | "push" | "evidence" | "connected"; id: string; name: string; to: string; by: string | null; since: string; mark: string }

const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return "***"; } };
const PRODUCT: Record<string, string> = { airwallex: "Airwallex", moneybird: "Moneybird", xero: "Xero", quickbooks: "QuickBooks Online", exact: "Exact Online" };
const CHANNEL: Record<string, string> = { email: "E-mail", whatsapp: "WhatsApp", slack: "Slack", teams: "Microsoft Teams", ntfy: "ntfy" };

/** Links, invites and signed delegations that work now: none revoked, used, or past its end. */
export async function liveLinks(sql: Sql, tenantId: string, names: ReadonlyMap<string, string>, now: Date): Promise<ReviewLink[]> {
  const t = new TenantDb(sql, tenantId), iso = now.toISOString(), who = (id: string | null) => (id ? names.get(id) ?? id : null);
  const invites = (await t.select<{ id: string; user_id: string; created_by: string; created_at: string; expires_at: string }>("enrolments", { used_at: null, cancelled_at: null, expires_at: { op: ">", v: iso } }, { order: ["created_at", "id"] }))
    .map((r) => ({ kind: "invite" as const, id: r.id, name: who(r.user_id)!, can: "add one passkey and sign in", up_to: null, by: who(r.created_by), since: r.created_at, until: r.expires_at, mark: r.expires_at }));
  const auditors = (await t.select<{ id: string; label: string; created_by: string; created_at: string; expires_at: string }>("headless_auditor_links", { revoked_at: null, expires_at: { op: ">", v: iso } }, { order: ["created_at", "id"] }))
    .map((r) => ({ kind: "auditor_link" as const, id: r.id, name: r.label, can: "read the approvals record, without signing in", up_to: null, by: who(r.created_by), since: r.created_at, until: r.expires_at, mark: r.expires_at }));
  const chats = (await t.select<{ id: string; channel: string; external_id: string; linked_by: string; linked_at: string }>("headless_channel_links", { removed_at: null }, { order: ["linked_at", "id"] }))
    .map((r) => ({ kind: "chat_link" as const, id: r.id, name: `${CHANNEL[r.channel] ?? r.channel} ${r.external_id}`, can: "ask, and prepare a payment for the CFO", up_to: null, by: who(r.linked_by), since: r.linked_at, until: null, mark: r.linked_at }));
  const mails = (await t.select<{ id: string; masked: string; added_by: string; added_at: string }>("headless_email_senders", { removed_at: null }, { order: ["added_at", "id"] }))
    .map((r) => ({ kind: "ask_mail" as const, id: r.id, name: r.masked, can: "ask by e-mail, and prepare a payment for the CFO", up_to: null, by: who(r.added_by), since: r.added_at, until: null, mark: r.added_at }));
  const deputies = (await t.select<{ id: string; deputy_user: string; max_cents: number; currency: string; ends_at: string; terms_sha256: string; cfo_user: string; signed_at: string }>("headless_delegations", { revoked_at: null, ends_at: { op: ">", v: iso } }, { order: ["signed_at", "id"] }))
    .map((r) => ({ kind: "delegation" as const, id: r.id, name: who(r.deputy_user)!, can: `prepare payments up to ${r.currency} ${fromCents(r.max_cents)}, never approve`, up_to: `${r.currency} ${fromCents(r.max_cents)}`, by: who(r.cfo_user), since: r.signed_at, until: r.ends_at, mark: r.terms_sha256 }));
  return [...invites, ...auditors, ...chats, ...mails, ...deputies];
}

/** Everywhere this company's data goes because someone here set it: masked, never a secret. One switched off after failures is still set, so it is listed. */
export async function outlets(sql: Sql, tenantId: string, names: ReadonlyMap<string, string>, now: Date): Promise<ReviewOutlet[]> {
  const t = new TenantDb(sql, tenantId), who = (id: string | null) => (id ? names.get(id) ?? id : null);
  const out: ReviewOutlet[] = [];
  const hook = await t.one<{ url: string; created_at: string; created_by: string }>("webhooks", { id: "main" });
  if (hook) out.push({ kind: "webhook", id: "main", name: "Signed webhook", to: hostOf(hook.url), by: who(hook.created_by), since: hook.created_at, mark: hook.created_at });
  const chats = (await chatHooks(sql, tenantId)).hooks;
  for (const k of ["slack", "teams"] as const) {
    const h = chats[k] as { host: string | null; created_at: string; created_by: string } | null;
    if (h) out.push({ kind: k, id: k, name: CHANNEL[k]!, to: h.host ?? "***", by: who(h.created_by), since: h.created_at, mark: h.created_at });
  }
  for (const a of await targetsOf(sql, tenantId, now)) out.push({ kind: "alert", id: a.id, name: CHANNEL[a.channel] ?? a.channel, to: maskStored(a), by: who(a.created_by), since: a.created_at, mark: `${a.channel} ${a.created_at}` });
  for (const p of await t.select<{ id: string; user_id: string; endpoint: string; created_at: string }>("headless_push_subs", { removed_at: null }, { order: ["created_at", "id"] })) {
    out.push({ kind: "push", id: p.id, name: who(p.user_id)!, to: p.endpoint, by: who(p.user_id), since: p.created_at, mark: `${p.user_id} ${p.created_at}` });
  }
  const sink = await t.one<{ endpoint: string; bucket: string; prefix: string; created_at: string; created_by: string }>("evidence_sinks", { id: "main" });
  if (sink) out.push({ kind: "evidence", id: "main", name: "Evidence bucket", to: `${hostOf(sink.endpoint)}/${sink.bucket}${sink.prefix ? `/${sink.prefix}` : ""}`, by: who(sink.created_by), since: sink.created_at, mark: sink.created_at });
  // The accounts connected with their provider's own sign-in: two tables, one shape. Never a token, not even a sealed one.
  for (const table of ["oauth_connections", "books_connections"] as const) {
    for (const r of await sql.all<{ provider: string; account_ref: string | null; connected_by: string; connected_at: string }>(`SELECT provider, account_ref, connected_by, connected_at FROM ${table} WHERE tenant_id = ? AND status = 'connected' ORDER BY provider`, [tenantId])) {
      out.push({ kind: "connected", id: r.provider, name: PRODUCT[r.provider] ?? r.provider, to: r.account_ref ? `…${r.account_ref.slice(-4)}` : "", by: who(r.connected_by), since: r.connected_at, mark: r.connected_at });
    }
  }
  const awx = await t.one<{ account_id: string | null; status: string; created_by: string; created_at: string }>("awx_accounts", { id: "main" });
  if (awx?.account_id && !["refused", "closed"].includes(awx.status)) out.push({ kind: "connected", id: "airwallex_account", name: "Airwallex account", to: `…${awx.account_id.slice(-4)}`, by: who(awx.created_by), since: awx.created_at, mark: awx.created_at });
  return out;
}


/**
 * The whole access review as CSV, one line per person, key, agent, link and place data goes to (Purser's own services too), and a last line with the
 * last sign-off: whether it was over this very list. The columns are the same on every line; one that does not apply is empty.
 */
export function accessReviewCsv(l: AccessList, last: SignOff | null, fingerprint: string, toldAt: (id: string) => string | null = () => null): string {
  const head = ["list", "name", "kind", "may", "sent_to", "since", "last_used", "until", "made_by", "passkeys", "status", "linked_accounts", "told_what_ai_gets_wrong"];
  const rows: (string | number | null)[][] = [
    ...l.people.map((p) => ["people", p.person, p.role, "", "", p.created, p.last_sign_in, "", "", p.passkeys, p.status, p.linked_accounts.join(" "), toldAt(p.id)]),
    ...l.keys.map((k) => ["api_keys", k.name, k.purpose ?? "", k.scopes, "", k.created_at, k.last_used_at, k.expires_at, k.created_by, "", "live", ""]),
    ...l.agents.map((a) => ["agents", a.name, a.kind, a.can, "", a.since, a.last_used_at, a.until, "", "", "live", ""]),
    ...l.links.map((x) => ["links", x.name, x.kind, x.can, "", x.since, "", x.until, x.by, "", "live", ""]),
    ...l.outlets.map((x) => ["data_goes_to", x.name, x.kind, "", x.to, x.since, "", "", x.by, "", "set", ""]),
    ...l.receivers.map((x) => ["data_goes_to", x.name, "purser_service", x.gets, x.where, "", "", "", "", "", x.company === "off" ? named("turned off by the company: Purser sends nothing to Claude") : `${x.always ? "used by Purser" : "only when switched on"}${x.company === "can_turn_off" ? "; the company can turn this off" : ""}`, ""]),
    ["last_sign_off", last ? l.people.find((p) => p.id === last.by)?.person ?? last.by : "", "", "", "", last?.at ?? "", "", "", "", "", !last ? "never" : last.fingerprint === fingerprint ? "this list" : "another list", ""],
  ];
  return [head.join(","), ...rows.map((r) => head.map((_, i) => csvQuoted(r[i] ?? null)).join(","))].join("\r\n") + "\r\n";
}
