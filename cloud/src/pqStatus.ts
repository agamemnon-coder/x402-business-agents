// What is post-quantum for one company, from its own records (12 Dec 2026; the console's Post-quantum page,
// ./consolePq.ts; docs/security/post-quantum.md):
//
//   GET /v1/pq        each thing that protects the company, and how: hybrid (a classical and a post-quantum algorithm,
//                     both needed), partial (some of its records so, some not yet), classical (no post-quantum
//                     algorithm), off (not set up here) or broken (a check refused), with the record it was read from
//   GET /v1/pq/keys   the company's composite public keys, for a verifier to pin: its export manifests' and its
//                     security-event checkpoints' (Ed25519 + ML-DSA-65), and its webhooks' ML-DSA-65 key
//
// Reads only: nothing here signs, approves, pays or changes a key. Every query is the company's own (tenant_id = ?, by
// the tenant-scoped data layer where it covers the table). The engine's answers (approval keys, the post-quantum leg
// setting, its audit checkpoints) are read through its own API when this cloud runs one; an engine that does not
// answer is said, never guessed. No key material leaves: public keys only.
import { z } from "zod";
import { COMPOSITE_CONTEXT, WEBHOOK_PQ_HEADER } from "../../src/crypto/compositeSig.js";
import type { EngineApi } from "./engine/api.js";
import { cloudPqReady, companyPublicKeys } from "./pqSigning.js";
import { securityCheckpointVerdict } from "./securityCheckpoints.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";
import { dekClassicalRefused, dekWrapState } from "./tenantDek.js";

export type PqState = "hybrid" | "partial" | "classical" | "off" | "broken";
export interface PqRow {
  id: "sign_in" | "approvals" | "sync" | "data_keys" | "exports" | "webhooks" | "audit_checkpoints" | "security_checkpoints";
  state: PqState;
  /** What protects it now, in words. */
  now: string;
  /** The record this row was read from. */
  from: string;
  count?: number;
  since?: string | null;
  key_id?: string | null;
}

const PQ_REQUIRED_KEY = "approval.pq_required";
// What the records hold is data (invariant 6): the parts read here are parsed first, and what does not parse is absent.
const ExportDetail = z.object({ sig_scheme: z.string().max(40).optional(), key_id: z.string().regex(/^[0-9a-f]{16}$/).optional() }).catch({});
const AnchorRow = z.object({ sig: z.string().min(1), pq_sig: z.string().min(1), signer: z.string().max(300) });

const tableMissing = (e: unknown) => /no such table/i.test(e instanceof Error ? e.message : String(e));

async function signIn(db: TenantDb): Promise<PqRow> {
  const creds = (await db.select<{ credential_id: string }>("credentials")).length;
  const links = (await db.select<{ provider: string }>("identity_links")).length;
  return {
    id: "sign_in", state: creds + links ? "classical" : "off", count: creds + links, from: "credentials, identity_links",
    now: creds + links ? `${creds} passkey${creds === 1 ? "" : "s"} (WebAuthn ES256, ECDSA P-256)${links ? ` and ${links} linked Google, Microsoft, GitHub or Apple sign-in${links === 1 ? "" : "s"} (RS256 or ES256)` : ""}. No platform ships a post-quantum passkey yet. A sign-in moves no money: a payment above the limit needs the approval below.` : "No one has a passkey here yet.",
  };
}

async function approvals(engine: EngineApi | null): Promise<PqRow> {
  if (!engine) return { id: "approvals", state: "off", from: "the company's engine", now: "This cloud runs no engine: approvals are signed on the company's runner." };
  try {
    const st = await engine.status();
    const area = await engine.securitySettings();
    const keys = st.passkeys?.length ?? (st.passkey ? 1 : 0);
    const pq = area.groups.flatMap((g) => g.settings).find((s) => s.key === PQ_REQUIRED_KEY)?.value;
    const on = pq === "on";
    // Switched on is not yet in force: a company's approvals need the second leg from its first post-quantum key.
    const enforced = on && st.require_hybrid?.enforced === true;
    // The large payments' own rule (src/policy/pqLarge.ts), in force where the requirement on every approval is off.
    const large = !on ? st.require_hybrid?.large_above ?? null : null;
    return {
      id: "approvals", state: !keys ? "off" : enforced ? "hybrid" : large ? "partial" : "classical", count: keys, from: `the engine's approval keys and its policy (${PQ_REQUIRED_KEY})`,
      now: !keys ? `No approval passkey is enrolled yet; the post-quantum leg is ${on ? "required" : "off"} in Security settings.`
        : on && !enforced ? `Approvals are signed with the passkey's ES256 alone for now: the post-quantum leg is on, in force from the company's first post-quantum key; none is bound yet. ${keys} approval key${keys === 1 ? "" : "s"}.`
        : on ? `Every approval above the limit needs the CFO's passkey (ES256) and a post-quantum ML-DSA-87 leg over the same terms_sha256; ${keys} approval key${keys === 1 ? "" : "s"}.`
          : large ? `Payments above EUR ${large} need the CFO's passkey (ES256) and a post-quantum ML-DSA-87 leg over the same terms_sha256; the others the passkey's ES256 alone (${PQ_REQUIRED_KEY} is off in Security settings); ${keys} approval key${keys === 1 ? "" : "s"}.`
          : `Approvals are signed with the passkey's ES256 alone: the post-quantum leg is off in Security settings (${PQ_REQUIRED_KEY}); ${keys} approval key${keys === 1 ? "" : "s"}.`,
    };
  } catch {
    return { id: "approvals", state: "off", from: "the company's engine", now: "The engine did not answer: nothing is said about the approval keys." };
  }
}

async function sync(db: TenantDb): Promise<PqRow> {
  const setting = await db.one<{ required: number }>("sync_channel_settings", { id: "main" });
  const keys = (await db.select<{ id: string; scopes: string; revoked_at: string | null }>("api_keys")).filter((k) => !k.revoked_at && k.scopes.split(/[ ,]/).includes("sync"));
  const pinned = new Set((await db.select<{ key_id: string }>("sync_channel_keys")).map((k) => k.key_id));
  const withPin = keys.filter((k) => pinned.has(k.id)).length;
  const required = setting?.required === 1;
  const state: PqState = required ? "hybrid" : !keys.length ? "off" : withPin === keys.length ? "hybrid" : withPin ? "partial" : "classical";
  return {
    id: "sync", state, count: keys.length, from: "sync_channel_settings, sync_channel_keys, api_keys",
    now: required ? `Every sync request must carry the runner's Ed25519 + ML-DSA-65 proof, beside the bearer key and Cloudflare's classical TLS certificate; one without it is refused. Runner keys pinned: ${withPin} of ${keys.length} sync key${keys.length === 1 ? "" : "s"}.`
      : !keys.length ? "No sync key: no runner syncs with this company."
        : `${withPin} of ${keys.length} sync key${keys.length === 1 ? "" : "s"} have a runner key pinned and must prove each request with Ed25519 + ML-DSA-65; the others send the bearer key alone (the proof is optional for this company).`,
  };
}

async function dataKeys(sql: Sql, db: TenantDb, tenantId: string): Promise<PqRow> {
  const own = await db.one<{ provider: string; kref: string }>("tenant_keys", { id: "main" }).catch((e: unknown) => { if (tableMissing(e)) return null; throw e; });
  if (own) return { id: "data_keys", state: "classical", from: "tenant_keys", key_id: own.kref, now: `Your secrets are sealed under your own key in ${own.provider === "aws-kms" ? "AWS KMS" : "Google Cloud KMS"} (AES-256, not threatened by a known quantum attack); no post-quantum layer is added inside your KMS's wrap.` };
  const w = await dekWrapState(sql, tenantId);
  const n = w.hybrid + w.classical;
  const state: PqState = !n ? "off" : !w.classical ? "hybrid" : w.hybrid ? "partial" : "classical";
  return {
    id: "data_keys", state, count: n, since: w.hybrid_since, from: "tenant_deks, tenant_pq_policy",
    now: !n ? `No data key yet: one is made with the first secret this cloud keeps for you${w.pq_key ? ", wrapped hybrid" : ""}.`
      : !w.classical ? `All ${n} data key${n === 1 ? " is" : "s are"} wrapped hybrid: X-Wing (X25519 + ML-KEM-768) inside AES-256-GCM; both secrets are needed.${dekClassicalRefused() ? " This cloud refuses every classical-only wrapping (no downgrade)." : w.hybrid_since ? " Marked hybrid: a classical-only wrapping is refused for this company; the cloud-wide refusal (PURSER_DEK_CLASSICAL_REFUSED) is not set yet." : ""}`
        : `${w.hybrid} of ${n} data keys wrapped hybrid (X25519 + ML-KEM-768 inside AES-256-GCM), ${w.classical} under AES-256-GCM alone${w.pq_key ? ": the rest are wrapped again on use and by the daily job" : ": this cloud has no post-quantum key (PURSER_DEK_PQ_KEY)"}.`,
  };
}

async function exportsRow(db: TenantDb): Promise<PqRow> {
  const ev = await db.select<{ at: string; detail_json: string }>("security_events", { kind: "export.staged" }, { order: ["at"], desc: true, limit: 1 });
  const ready = cloudPqReady();
  if (!ev[0]) return { id: "exports", state: ready ? "hybrid" : "off", count: 0, from: "security_events (export.staged)", now: ready ? "No export yet. Each export's manifest will be signed Ed25519 + ML-DSA-65 (npm run verify-cloud-export)." : "No export yet, and this cloud has no signing secret: an export's manifest would be unsigned." };
  let d: z.infer<typeof ExportDetail>;
  try { d = ExportDetail.parse(JSON.parse(ev[0].detail_json)); } catch { d = {}; }
  const hybrid = d.sig_scheme === "ed25519+ml-dsa-65";
  return {
    id: "exports", state: hybrid ? "hybrid" : "classical", since: ev[0].at, key_id: d.key_id ?? null, from: "security_events (export.staged)",
    now: hybrid ? "The newest export's manifest is signed Ed25519 + ML-DSA-65, the parts' SHA-256 inside it; a manifest with either signature stripped is refused (npm run verify-cloud-export)."
      : "The newest export's manifest carries no signature (made before 12 Dec 2026, or without the signing secret)" + (ready ? ": the next one is signed Ed25519 + ML-DSA-65." : "."),
  };
}

async function webhooks(db: TenantDb, tenantId: string): Promise<PqRow> {
  const hook = await db.one<{ url: string; disabled_at: string | null }>("webhooks", { id: "main" });
  const ready = cloudPqReady();
  const kid = companyPublicKeys(tenantId).webhook?.kid ?? null;
  if (!hook) return { id: "webhooks", state: "off", key_id: kid, from: "webhooks", now: "No webhook is set." };
  return {
    id: "webhooks", state: ready ? "hybrid" : "classical", key_id: kid, from: "webhooks",
    now: ready ? "Each event carries x-purser-signature (HMAC-SHA256 under your secret) and x-purser-signature-pq (ML-DSA-65, key at GET /v1/pq/keys); check either."
      : "Each event carries x-purser-signature (HMAC-SHA256 under your secret) alone: this cloud has no signing secret for the ML-DSA-65 header.",
  };
}

async function auditCheckpoints(sql: Sql, engine: EngineApi | null, tenantId: string): Promise<PqRow> {
  let anchor: z.infer<typeof AnchorRow> | null = null;
  try { const r = await sql.first<unknown>("SELECT sig, pq_sig, signer FROM engine_checkpoint_anchor_sigs WHERE tenant_id = ?", [tenantId]); anchor = r ? AnchorRow.safeParse(r).data ?? null : null; } catch (e) { if (!tableMissing(e)) throw e; }
  if (!engine) return { id: "audit_checkpoints", state: "off", from: "the company's engine", now: "This cloud runs no engine: the runner signs the audit checkpoints (Ed25519 + ML-DSA-65)." };
  try {
    const cp = (await engine.status()).audit_checkpoints;
    if (!cp || cp.state === "off" || cp.state === "broken") return { id: "audit_checkpoints", state: cp?.state === "broken" ? "broken" : "off", from: "the engine's audit checkpoints", now: cp?.state === "broken" ? cp.words : "The audit log has no signed checkpoints here yet." };
    const hybrid = cp.sig_scheme === "ed25519+ml-dsa-65" || cp.sig_scheme === "ed25519+ml-dsa-87";
    return {
      id: "audit_checkpoints", state: cp.state === "mismatch" ? "broken" : hybrid ? "hybrid" : "classical", key_id: cp.key_id, since: cp.latest?.ts ?? null, count: cp.latest?.n ?? 0,
      from: "the engine's audit checkpoints, engine_checkpoint_anchor_sigs",
      now: `${hybrid ? `Each checkpoint is signed ${cp.sig_scheme === "ed25519+ml-dsa-87" ? "Ed25519 + ML-DSA-87" : "Ed25519 + ML-DSA-65"}, both must verify` : "Checkpoints are signed Ed25519 alone"}${anchor ? "; the anchor in Purser Cloud's database is signed Ed25519 + ML-DSA-65 too" : ""}. ${cp.words}`,
    };
  } catch {
    return { id: "audit_checkpoints", state: "off", from: "the company's engine", now: "The engine did not answer: nothing is said about its audit checkpoints." };
  }
}

async function securityCheckpointsRow(sql: Sql, tenantId: string, now: Date): Promise<PqRow> {
  const v = await securityCheckpointVerdict(sql, tenantId, now);
  const base = { id: "security_checkpoints" as const, from: "security_checkpoints, security_events", count: v.checkpoints, since: v.latest?.at ?? null, key_id: v.latest?.key_id ?? null };
  if (v.state === "refused") return { ...base, state: "broken", now: `Refused at checkpoint ${v.problem?.n}: ${v.problem?.why}` };
  if (v.state === "no_key") return { ...base, state: "off", now: "This cloud has no signing secret: your security events are not checkpointed." };
  if (v.state === "none") return { ...base, state: "off", now: v.uncovered ? `No checkpoint yet: your ${v.uncovered} security event${v.uncovered === 1 ? " is" : "s are"} not signed until the daily job signs the first (Ed25519 + ML-DSA-65).` : "No security event yet: the daily job signs the first checkpoint once there is one." };
  return { ...base, state: "hybrid", now: `${v.checkpoints} checkpoint${v.checkpoints === 1 ? "" : "s"}, each signed Ed25519 + ML-DSA-65 and chained to the one before; all verify over ${v.latest?.events ?? 0} events${v.uncovered ? `, ${v.uncovered} newer not yet covered` : ""}.` };
}

/** Every row for the company, in the page's order. */
export async function pqStatus(sql: Sql, db: TenantDb, tenantId: string, engine: EngineApi | null, now: Date): Promise<{ at: string; rows: PqRow[]; counts: Record<PqState, number> }> {
  const rows = [await signIn(db), await approvals(engine), await sync(db), await dataKeys(sql, db, tenantId), await exportsRow(db), await webhooks(db, tenantId), await auditCheckpoints(sql, engine, tenantId), await securityCheckpointsRow(sql, tenantId, now)];
  const counts: Record<PqState, number> = { hybrid: 0, partial: 0, classical: 0, off: 0, broken: 0 };
  for (const r of rows) counts[r.state]++;
  return { at: now.toISOString(), rows, counts };
}

// ---- The routes -------------------------------------------------------------------------------------------------------

export interface PqCtx { now: Date; db: TenantDb | null; caller: { tenantId: string } | null; env: { sql: Sql; engine?: (tenantId: string) => EngineApi } }
export interface PqKit { json(status: number, body: unknown): Response }
export interface PqRoute<C extends PqCtx> { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }

export function pqRoutes<C extends PqCtx>(kit: PqKit): PqRoute<C>[] {
  return [
    { method: "GET", path: "/v1/pq", summary: "What is post-quantum for the company, from its own records: sign-in passkeys, approval signatures and their post-quantum leg, the runner's sync channel, the data keys' wrapping, the export manifests' signatures, the webhooks' signatures, the engine's audit checkpoints and the security-event checkpoints; each { id, state (hybrid, partial, classical, off or broken), now, from, count?, since?, key_id? }, and the counts per state. Reads only.", need: "read", run: async (c) =>
      kit.json(200, await pqStatus(c.env.sql, c.db!, c.caller!.tenantId, c.env.engine?.(c.caller!.tenantId) ?? null, c.now)) },
    { method: "GET", path: "/v1/pq/keys", summary: "The company's public keys to pin when verifying what Purser Cloud signs for it: export_manifest and security_checkpoint (each Ed25519 + ML-DSA-65: scheme, key_id, ed25519, ml_dsa_65, base64url) and webhook (ML-DSA-65: kid, public_key; the x-purser-signature-pq header is ML-DSA-65 over `${t}.${body}` under the context purser.cloud-webhook/v1); null where this cloud has no signing secret; previous: the same set under the keys before (during a rotation, and once the ML-DSA half has a secret of its own), else null; hand_over: since that second secret, the key before's signed statement that names the new one, for export_manifest and security_checkpoint, else null. Public keys only.", need: "read", run: async (c) =>
      kit.json(200, { ...companyPublicKeys(c.caller!.tenantId), webhook_header: WEBHOOK_PQ_HEADER, contexts: { export_manifest: COMPOSITE_CONTEXT.exportManifest, security_checkpoint: COMPOSITE_CONTEXT.securityCheckpoint, webhook: COMPOSITE_CONTEXT.webhook } }) },
  ];
}
