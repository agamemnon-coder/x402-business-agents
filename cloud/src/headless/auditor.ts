// The auditor's view (docs/headless.md): a read-only, signed, expiring link an owner or the CFO makes for an outside
// auditor. It shows one company's asks (their canonical terms and SHA-256, to recompute), the delegations the CFO
// signed (terms, hash, the challenge, the passkey's signature and its public key, to verify), the engine's payments as the read model
// holds them, and the refusals (rejected or expired asks, quarantined mail). Nothing in it writes or approves.
//
// The link: /v1/headless/audit/{token}, token = "<company id>.<link id>." HMAC-SHA256 (base64url) over "<company id>.<link
// id>" with a key derived from the session secret for this purpose only (short enough for the router's 120 characters).
// It names the company and the link's row; the row must exist in that
// company, be unexpired and unrevoked, and whoever made it must still be an active owner or CFO: a token for another company, an altered one or an old one shows nothing. Every
// read goes through the tenant-scoped data layer of the company the verified token names (invariant 4).

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { askCanonical, type AskKind } from "../../../src/headless/terms.js";
import type { Caller } from "../auth.js";
import { isDeactivated } from "../people.js";
import type { Sql } from "../store.js";
import { TenantDb, WriteConflict } from "../tenant.js";
import { HeadlessRefused, type AskRow } from "./asks.js";
import { delegationChallenge, type DelegationProof, type DelegationRow } from "./delegation.js";

export const AUDIT_LINK_MAX_DAYS = 30;
export const AuditLinkBody = z.strictObject({ days: z.number().int().min(1).max(AUDIT_LINK_MAX_DAYS), label: z.string().min(1).max(80).regex(/^[\p{L}\p{N} .,'&()-]+$/u) });

const keyOf = (secret: string) => createHmac("sha256", secret).update("purser/auditor-link/v1").digest();
const sign = (secret: string, payload: string) => createHmac("sha256", keyOf(secret)).update(payload).digest("base64url");

export async function makeAuditLink(sql: Sql, caller: Caller | null, b: z.infer<typeof AuditLinkBody>, a: { secret: string; origin: string; now: Date }) {
  if (!caller || caller.kind !== "session" || !caller.user || (caller.role !== "owner" && caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, makes an auditor's link; an API key cannot");
  const db = new TenantDb(sql, caller.tenantId);
  const id = `al_${randomBytes(12).toString("hex")}`;
  const expires = new Date(a.now.getTime() + b.days * 86_400_000).toISOString();
  try {
    await db.apply([db.callerGuard(caller, a.now.toISOString()), db.insert("headless_auditor_links", { id, label: b.label, created_by: caller.user, created_at: a.now.toISOString(), expires_at: expires, revoked_at: null })]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, makes an auditor's link; this sign-in is no longer valid");
    throw e;
  }
  const payload = `${caller.tenantId}.${id}`;
  const token = `${payload}.${sign(a.secret, payload)}`;
  return { id, label: b.label, expires_at: expires, url: `${a.origin}/v1/headless/audit/${token}`, note: "read only; shown once; anyone with the link reads this company's approvals record until it ends or is revoked" };
}

/** The company's live links, newest first, so any owner or the CFO finds one to end it: never its address or token. */
export async function listAuditLinks(sql: Sql, caller: Caller | null, now: Date) {
  if (!caller || caller.kind !== "session" || (caller.role !== "owner" && caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, sees the auditor's links");
  const rows = await new TenantDb(sql, caller.tenantId).select<{ id: string; label: string; created_by: string; created_at: string; expires_at: string }>("headless_auditor_links", { revoked_at: null, expires_at: { op: ">", v: now.toISOString() } }, { order: ["created_at"], desc: true, limit: 200 });
  return { links: rows.map((r) => ({ id: r.id, label: r.label, created_by: r.created_by, created_at: r.created_at, expires_at: r.expires_at })) };
}

export async function revokeAuditLink(sql: Sql, caller: Caller | null, id: string, now: Date) {
  if (!caller || caller.kind !== "session" || (caller.role !== "owner" && caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, revokes an auditor's link");
  const db = new TenantDb(sql, caller.tenantId);
  if (!/^al_[0-9a-f]{24}$/.test(id) || (await db.change(db.update("headless_auditor_links", { id, revoked_at: null }, { revoked_at: now.toISOString() }))) !== 1) throw new HeadlessRefused(404, "not_found", "no such link");
  return { id, status: "revoked" };
}

/** Whether whoever made a link is no active owner or CFO any more: their link opens nothing then. */
async function makerLeft(sql: Sql, tenantId: string, id: string): Promise<boolean> {
  const maker = await new TenantDb(sql, tenantId).one<{ role: string; erased_at: string | null }>("users", { id });
  return !maker || !!maker.erased_at || (maker.role !== "owner" && maker.role !== "cfo") || (await isDeactivated(sql, tenantId, id));
}

/** Every auditor's link of the company, newest first, for an owner or the CFO: whose it is and when it ends. The url is shown once and is not kept. */
export async function listAuditLinks(sql: Sql, caller: Caller | null, now: Date) {
  if (!caller || caller.kind !== "session" || (caller.role !== "owner" && caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, reads the auditors' links");
  const rows = await new TenantDb(sql, caller.tenantId).select<{ id: string; label: string; created_by: string; created_at: string; expires_at: string; revoked_at: string | null }>("headless_auditor_links", {}, { order: ["created_at"], desc: true, limit: 200 });
  const left = new Map<string, boolean>();
  for (const id of new Set(rows.map((r) => r.created_by))) left.set(id, await makerLeft(sql, caller.tenantId, id));
  return { links: rows.map((r) => ({ id: r.id, label: r.label, made_by: r.created_by, made_at: r.created_at, expires_at: r.expires_at, revoked_at: r.revoked_at, status: r.revoked_at ? "revoked" : Date.parse(r.expires_at) <= now.getTime() ? "expired" : left.get(r.created_by) ? "ended" : "active" })) };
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
  const row = await db.one<{ id: string; label: string; expires_at: string; revoked_at: string | null; created_by: string }>("headless_auditor_links", { id: p.l });
  if (!row || row.revoked_at || Date.parse(row.expires_at) <= now.getTime()) throw gone();
  // Read here too, not only ended when the maker leaves (../people.ts endAccess): a link from before that rule, or one
  // written at the very moment its maker was deactivated or given another role, opens nothing either.
  if (await makerLeft(sql, p.t, row.created_by)) throw gone();
  // A closed company answers no one: its auditor reads the export the company took.
  if (!(await sql.first<{ id: string }>("SELECT id FROM tenants WHERE id = ? AND closed_at IS NULL", [p.t]))) throw gone();
  return { tenantId: p.t, link: { id: row.id, label: row.label, expires_at: row.expires_at } };
}

const HOW_DELEGATIONS = [
  "SHA-256 of terms (as text) equals terms_sha256",
  "client_data_json (base64url) is JSON with type webauthn.get and, as its challenge, base64url of SHA-256(\"purser/delegate/v1\" || the 32 bytes of terms_sha256)",
  "signature (ECDSA P-256, DER) verifies with public_key over authenticator_data || SHA-256(client_data_json); in authenticator_data, byte 33 has the bits 0x01 and 0x04 set (the person was there and was verified)",
  "public_key_sha256, the fingerprint, is SHA-256 of the 32 bytes of x and the 32 bytes of y: get it from the CFO yourself, outside Purser; a key read only here shows that the record agrees with itself, not whose key it is",
  "signature null: made before Purser kept signatures; it was checked when it was made, and cannot be verified here",
].join("; ");

/** A delegation's signature as the auditor verifies it (HOW_DELEGATIONS), or that none was kept. */
function signatureOf(p: DelegationProof | undefined) {
  if (!p) return { public_key: null, public_key_sha256: null, signature: null, signature_note: "the signature was checked when it was made, not kept: it cannot be verified here" };
  return { public_key: { x: p.x, y: p.y }, public_key_sha256: createHash("sha256").update(Buffer.from(p.x, "base64url")).update(Buffer.from(p.y, "base64url")).digest("hex"),
    signature: { authenticator_data: p.authenticator_data, client_data_json: p.client_data_json, signature: p.signature } };
}

/** What the auditor reads: everything with its hash to recompute or its signature to verify. Read only. */
export async function auditView(sql: Sql, secret: string, token: string, now: Date) {
  const { tenantId, link } = await tenantOfToken(sql, secret, token, now);
  const db = new TenantDb(sql, tenantId);
  const company = await sql.first<{ name: string; slug: string }>("SELECT name, slug FROM tenants WHERE id = ?", [tenantId]);
  const asks = await db.select<AskRow>("headless_asks", {}, { order: ["proposed_at"], desc: true, limit: 500 });
  const dels = await db.select<DelegationRow>("headless_delegations", {}, { order: ["signed_at"], desc: true, limit: 200 });
  const proofs = new Map((await db.select<DelegationProof>("headless_delegation_proofs", {}, { order: ["signed_at"], desc: true, limit: 1000 })).map((p) => [p.id, p]));
  const payments = await db.select<{ id: string; invoice_id: string; status: string; updated_at: string; body_sha256: string }>("payments", {}, { order: ["updated_at"], desc: true, limit: 500 });
  const quarantine = await db.select<{ id: string; channel: string; reason: string; at: string }>("headless_quarantine", {}, { order: ["at"], desc: true, limit: 200 });
  const st = (r: AskRow) => (r.status === "waiting" && Date.parse(r.expires_at) <= now.getTime() ? "expired" : r.status);
  return {
    company: company ? { name: company.name, slug: company.slug } : null, link, read_only: true, money: "test money only (Airwallex sandbox, Alta testnet)",
    how_to_verify: { asks: "SHA-256 of canonical_terms equals terms_sha256", delegations: HOW_DELEGATIONS, payments: "each payment is the engine's; its approval is the CFO's passkey over SHA-256(\"purser/approve/v1\" || terms_sha256), shown by GET /v1/engine/proposals/{id}/dossier to the company" },
    asks: asks.map((r) => ({ id: r.id, kind: r.kind, source: r.source, status: st(r), canonical_terms: askCanonical(r.kind as AskKind, JSON.parse(r.terms_json) as Record<string, unknown>), terms_sha256: r.terms_sha256, proposed_by: r.proposed_by, proposed_at: r.proposed_at, filed_at: r.filed_at, engine_proposal_id: r.engine_proposal_id, decided_at: r.decided_at })),
    delegations: dels.map((d) => ({ id: d.id, terms: d.terms_json, terms_sha256: d.terms_sha256, challenge: delegationChallenge(d.terms_sha256), credential_id: d.credential_id, ...signatureOf(proofs.get(d.id)), signed_at: d.signed_at, revoked_at: d.revoked_at })),
    payments: payments.map((p) => ({ id: p.id, invoice_id: p.invoice_id, status: p.status, updated_at: p.updated_at, body_sha256: p.body_sha256 })),
    refusals: [...asks.filter((r) => st(r) === "rejected" || st(r) === "expired").map((r) => ({ kind: "ask", id: r.id, status: st(r), at: r.decided_at ?? r.expires_at })), ...quarantine.map((q) => ({ kind: "quarantined", id: q.id, channel: q.channel, reason: q.reason, at: q.at }))],
  };
}
