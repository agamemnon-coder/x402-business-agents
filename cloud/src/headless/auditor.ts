// The auditor's view (docs/headless.md): a read-only, signed, expiring link an owner or the CFO makes for an outside
// auditor. It shows one company's asks (their canonical terms and SHA-256, to recompute), the delegations the CFO
// signed (terms, hash, the challenge and the CFO's public passkey, to verify), the engine's payments as the read model
// holds them, and the refusals (rejected or expired asks, quarantined mail). Nothing in it writes or approves.
//
// The link: /v1/headless/audit/{token}, token = "<company id>.<link id>." HMAC-SHA256 (base64url) over "<company id>.<link
// id>" with a key derived from the session secret for this purpose only (short enough for the router's 120 characters).
// It names the company and the link's row; the row must exist in that
// company, be unexpired and unrevoked: a token for another company, an altered one or an old one shows nothing. Every
// read goes through the tenant-scoped data layer of the company the verified token names (invariant 4).

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { askCanonical, type AskKind } from "../../../src/headless/terms.js";
import { IBAN_LENGTHS, ibanValid } from "../../../src/lib/iban.js";
import { accountsMasked } from "../../../src/lib/personalData.js";
import { type Caller, withinRate } from "../auth.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { HeadlessRefused, type AskRow } from "./asks.js";
import { delegationChallenge, type DelegationRow } from "./delegation.js";

export const AUDIT_LINK_MAX_DAYS = 7;
/** When a link ends: its own end, and never later than 7 days after it was made (one made before 24 Dec 2026 could be 30). */
const endOf = (r: { created_at: string; expires_at: string }) => new Date(Math.min(Date.parse(r.expires_at), Date.parse(r.created_at) + AUDIT_LINK_MAX_DAYS * 86_400_000)).toISOString();
/** How often one link is opened in an hour: each opening is a row of the company's record, which a link must not fill. */
const AUDIT_OPENINGS_PER_HOUR = 60;
/**
 * The terms as a screen shows them: each IBAN down to its last four, also one a person wrote in a memo with spaces or
 * in small letters. Anything shaped like one goes, a word after it too: the file has the terms whole, for the SHA-256.
 */
const IBAN_IN_TERMS = /(?<![A-Z0-9])(?:IBAN)?[A-Z]{2}\d{2}(?:[\s.\-/]?[A-Z0-9]){10,30}(?![A-Z0-9])/gi;
/** An IBAN that passes its check, also stuck to a word before or after it; a hash (40, 64, 96 or 128 hex digits) is left whole. */
function stuckMasked(s: string): string {
  let out = "", from = 0;
  const hashes = [...s.matchAll(/[0-9a-f]{40,}/gi)].filter((m) => [40, 64, 96, 128].includes(m[0].length)).map((m) => [m.index, m.index + m[0].length] as const);
  for (const m of s.matchAll(/(?=([A-Z]{2})\d{2})/gi)) {
    const at = m.index, need = IBAN_LENGTHS[m[1]!.toUpperCase()];
    if (!need || at < from || hashes.some(([a, b]) => at >= a && at < b)) continue;
    const text = new RegExp(`^[A-Z0-9](?:[\\s.\\-/]{0,3}[A-Z0-9]){${need - 1}}`, "i").exec(s.slice(at, at + 4 * need))?.[0];
    const iban = text?.replace(/[^A-Z0-9]/gi, "");
    if (!text || !iban || !ibanValid(iban)) continue;
    out += `${s.slice(from, at)}…${iban.slice(-4)}`;
    from = at + text.length;
  }
  return out + s.slice(from);
}
const masked = (v: unknown): unknown => typeof v === "string" ? accountsMasked(stuckMasked(v)).replace(IBAN_IN_TERMS, (m) => `…${m.replace(/[^A-Z0-9]/gi, "").slice(-4)}`)
  : Array.isArray(v) ? v.map(masked) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, masked(x)])) : v;
/** Over the values, not the JSON text: there a line break is a backslash and an "n", and an IBAN after it looks like part of a word. */
const onScreen = (terms: string) => JSON.stringify(masked(JSON.parse(terms)));
export const AuditLinkBody = z.strictObject({ days: z.number().int().min(1).max(AUDIT_LINK_MAX_DAYS), label: z.string().min(1).max(80).regex(/^[\p{L}\p{N} .,'&()-]+$/u) });

const keyOf = (secret: string) => createHmac("sha256", secret).update("purser/auditor-link/v1").digest();
const sign = (secret: string, payload: string) => createHmac("sha256", keyOf(secret)).update(payload).digest("base64url");

export async function makeAuditLink(sql: Sql, caller: Caller | null, b: z.infer<typeof AuditLinkBody>, a: { secret: string; origin: string; now: Date }) {
  if (!caller || caller.kind !== "session" || !caller.user || (caller.role !== "owner" && caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, makes an auditor's link; an API key cannot");
  const db = new TenantDb(sql, caller.tenantId);
  const id = `al_${randomBytes(12).toString("hex")}`;
  const expires = new Date(a.now.getTime() + b.days * 86_400_000).toISOString();
  await db.apply([db.insert("headless_auditor_links", { id, label: b.label, created_by: caller.user, created_at: a.now.toISOString(), expires_at: expires, revoked_at: null })]);
  const payload = `${caller.tenantId}.${id}`;
  const token = `${payload}.${sign(a.secret, payload)}`;
  return { id, label: b.label, expires_at: expires, url: `${a.origin}/v1/headless/audit/${token}`, note: "read only; shown once; anyone with the link reads this company's approvals record until it ends or is revoked" };
}

export async function revokeAuditLink(sql: Sql, caller: Caller | null, id: string, now: Date) {
  if (!caller || caller.kind !== "session" || (caller.role !== "owner" && caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, revokes an auditor's link");
  const db = new TenantDb(sql, caller.tenantId);
  if (!/^al_[0-9a-f]{24}$/.test(id) || (await db.change(db.update("headless_auditor_links", { id, revoked_at: null }, { revoked_at: now.toISOString() }))) !== 1) throw new HeadlessRefused(404, "not_found", "no such link");
  return { id, status: "revoked" };
}

/** The company a token names, once its signature, its row, its end and its revocation are checked; else 404 (nothing told). */
async function tenantOfToken(sql: Sql, secret: string, token: string, now: Date): Promise<{ tenantId: string; link: { id: string; label: string; expires_at: string } }> {
  const gone = () => new HeadlessRefused(404, "not_found", "this auditor's link is not valid (altered, ended or revoked)");
  const m = /^(t_[A-Za-z0-9_-]{6,64})\.(al_[0-9a-f]{24})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) throw gone();
  const want = Buffer.from(sign(secret, `${m[1]}.${m[2]}`)), got = Buffer.from(m[3]!);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw gone();
  const p = { t: m[1]!, l: m[2]! };
  const db = new TenantDb(sql, p.t);
  const row = await db.one<{ id: string; label: string; created_at: string; expires_at: string; revoked_at: string | null }>("headless_auditor_links", { id: p.l });
  if (!row || row.revoked_at || Date.parse(endOf(row)) <= now.getTime()) throw gone();
  // A closed company answers no one: its auditor reads the export the company took.
  if (!(await sql.first<{ id: string }>("SELECT id FROM tenants WHERE id = ? AND closed_at IS NULL", [p.t]))) throw gone();
  return { tenantId: p.t, link: { id: row.id, label: row.label, expires_at: endOf(row) } };
}

/**
 * What the auditor reads: everything with its hash to recompute or its signature to verify. Read only. `file`: the
 * download, with the terms whole; else the screen's, with each IBAN down to its last four. Every opening is a security
 * event of the company, which its owners read in Purser: the link, screen or file, and when; never the token.
 */
export async function auditView(sql: Sql, secret: string, token: string, now: Date, o: { file: boolean }) {
  const { tenantId, link } = await tenantOfToken(sql, secret, token, now);
  if (!(await withinRate(sql, `audit-link:${link.id}`, now, { windowSec: 3600, max: AUDIT_OPENINGS_PER_HOUR }))) throw new HeadlessRefused(429, "rate_limited", "this link was opened too often; wait an hour");
  // Written first: an opening that cannot be put on record shows nothing.
  const db = new TenantDb(sql, tenantId);
  await db.apply([db.insert("security_events", { id: `se_${randomBytes(16).toString("hex")}`, at: now.toISOString(), kind: "auditor_link.opened", actor: link.id, detail_json: JSON.stringify({ link_id: link.id, as: o.file ? "file" : "screen" }) })]);
  // Two names, so that masked terms are never taken for the ones the SHA-256 is over.
  const terms = (whole: string, name: "canonical_terms" | "terms") => (o.file ? { [name]: whole } : { terms_shown: onScreen(whole) });
  const company = await sql.first<{ name: string; slug: string }>("SELECT name, slug FROM tenants WHERE id = ?", [tenantId]);
  const asks = await db.select<AskRow>("headless_asks", {}, { order: ["proposed_at"], desc: true, limit: 500 });
  const dels = await db.select<DelegationRow>("headless_delegations", {}, { order: ["signed_at"], desc: true, limit: 200 });
  const creds = await db.select<{ credential_id: string; user_id: string; x: string; y: string }>("credentials", { credential_id: { in: dels.map((d) => d.credential_id) } }, { limit: 200 });
  const payments = await db.select<{ id: string; invoice_id: string; status: string; updated_at: string; body_sha256: string }>("payments", {}, { order: ["updated_at"], desc: true, limit: 500 });
  const quarantine = await db.select<{ id: string; channel: string; reason: string; at: string }>("headless_quarantine", {}, { order: ["at"], desc: true, limit: 200 });
  const st = (r: AskRow) => (r.status === "waiting" && Date.parse(r.expires_at) <= now.getTime() ? "expired" : r.status);
  return {
    company: company ? { name: company.name, slug: company.slug } : null, link, read_only: true, accounts: o.file ? "whole" : "last four characters; ?download=1 gives the file with the whole terms, which the SHA-256 is over", money: "test money only (Airwallex sandbox, Alta testnet)",
    how_to_verify: { asks: "in the downloaded file (?download=1), SHA-256 of canonical_terms equals terms_sha256", delegations: "in the downloaded file, SHA-256 of terms equals terms_sha256; the CFO's passkey (public key x, y; P-256) signed SHA-256(\"purser/delegate/v1\" || terms_sha256) as the WebAuthn challenge", payments: "each payment is the engine's; its approval is the CFO's passkey over SHA-256(\"purser/approve/v1\" || terms_sha256), shown by GET /v1/engine/proposals/{id}/dossier to the company" },
    asks: asks.map((r) => ({ id: r.id, kind: r.kind, source: r.source, status: st(r), ...terms(askCanonical(r.kind as AskKind, JSON.parse(r.terms_json) as Record<string, unknown>), "canonical_terms"), terms_sha256: r.terms_sha256, proposed_by: r.proposed_by, proposed_at: r.proposed_at, filed_at: r.filed_at, engine_proposal_id: r.engine_proposal_id, decided_at: r.decided_at })),
    delegations: dels.map((d) => ({ id: d.id, ...terms(d.terms_json, "terms"), terms_sha256: d.terms_sha256, challenge: delegationChallenge(d.terms_sha256), credential_id: d.credential_id, public_key: (({ x, y }) => ({ x, y }))(creds.find((c) => c.credential_id === d.credential_id) ?? { x: "", y: "" }), signed_at: d.signed_at, revoked_at: d.revoked_at })),
    payments: payments.map((p) => ({ id: p.id, invoice_id: p.invoice_id, status: p.status, updated_at: p.updated_at, body_sha256: p.body_sha256 })),
    refusals: [...asks.filter((r) => st(r) === "rejected" || st(r) === "expired").map((r) => ({ kind: "ask", id: r.id, status: st(r), at: r.decided_at ?? r.expires_at })), ...quarantine.map((q) => ({ kind: "quarantined", id: q.id, channel: q.channel, reason: q.reason, at: q.at }))],
  };
}
