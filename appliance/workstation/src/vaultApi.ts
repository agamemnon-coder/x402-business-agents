// The Purser Vault's API: the only words the desktop and the vault exchange. One request per line (newline-delimited
// JSON, at most MAX_FRAME bytes), one reply per line, over vsock port API_PORT. The desktop's side (the broker,
// broker.ts) and the vault's side (vault.ts) both parse every message with these schemas: strict objects, a closed
// list of operations, bounded strings, no numbers in the terms. Anything else is refused, and the refusal is all the
// sender learns.
//
// What the API cannot carry, on purpose:
//   - a challenge, a hash to sign or a signature request: the vault computes SHA-256 of the exact terms itself and the
//     WebAuthn challenge SHA-256("purser/approve/v1" || terms_sha256) from that (CLAUDE.md invariant 1);
//   - an origin or relying party: those are the vault's own configuration, set at enrolment;
//   - a confirmation: only the person at the trusted prompt (prompt.ts, its own vsock port) confirms, with a touch of
//     the security key that the vault verifies;
//   - a file, a path, a command or a key.
import { z } from "zod";

/** vsock ports. API: desktop to vault (through the broker). PROMPT: vault to the trusted prompt. N2_LINK: N2's dial-out. */
export const API_PORT = 5100;
export const PROMPT_PORT = 5101;
export const N2_LINK_PORT = 5102;
/** The host hands the vault its unsealed seed once per start, on this port (purser-vault-seed.service, one connection). */
export const SEED_PORT = 5103;
/** The vault's guest CID (Firecracker: the host is 2). */
export const VAULT_CID = 3;
export const MAX_FRAME = 16 * 1024;
/** At most this many approvals wait for the person at once; more are refused (a flood cannot queue prompts). */
export const MAX_PENDING = 4;

/** The kind the trusted prompt shows the vault's passkey enrolment under; no approval may carry it. */
export const ENROL_KIND = "passkey_enrolment";
export const RequestId = z.string().regex(/^[a-z0-9][a-z0-9-]{7,39}$/);
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const Text = (max: number) => z.string().max(max).refine((s) => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s), "control characters");

/** A JSON value with no numbers (src/lib/terms.ts refuses numbers: money is a decimal string). Depth-bounded. */
type TermValue = string | boolean | null | TermValue[] | { [k: string]: TermValue };
const termValue = (depth: number): z.ZodType<TermValue> =>
  depth > 6
    ? z.union([Text(400), z.boolean(), z.null()])
    : z.lazy(() => z.union([Text(400), z.boolean(), z.null(), z.array(termValue(depth + 1)).max(64), z.record(z.string().max(64), termValue(depth + 1))]));

/** The terms as Purser Cloud stored them: kit11.approval-terms/v1, v2 or v3. The vault hashes exactly these (RFC 8785 JCS). */
export const ApiTerms = z
  .object({
    schema: z.enum(["kit11.approval-terms/v1", "kit11.approval-terms/v2", "kit11.approval-terms/v3"]),
    kind: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
    proposal_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/),
    expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/),
  })
  .catchall(termValue(1))
  .refine((t) => Object.keys(t).length <= 40, "too many members")
  // The prompt's enrolment screen is the vault's own (enrol.request): terms can never borrow its kind or its title.
  .refine((t) => t.kind !== ENROL_KIND, "the enrolment's kind is the vault's own, never an approval's");
export type ApiTerms = z.infer<typeof ApiTerms>;

export const ApiRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("status"), id: RequestId }),
  /** Ask the person to approve these exact terms. `expect_terms_sha256` is what Purser Cloud said the hash is: the vault
   *  refuses when its own hash differs (it never signs the desktop's hash, only its own). */
  z.strictObject({ op: z.literal("approval.request"), id: RequestId, terms: ApiTerms, expect_terms_sha256: Hex64 }),
  z.strictObject({ op: z.literal("approval.result"), id: RequestId, request: RequestId }),
  z.strictObject({ op: z.literal("approval.cancel"), id: RequestId, request: RequestId }),
  /** Enrol the vault's passkey in Purser Cloud (the extension's "create", through purser-vault-nm): the vault shows the
   *  relying party, the account and its key's SHA-256 on the trusted prompt and, after the touch, hands out its PUBLIC
   *  key only. The relying party must be the vault's own (set at its setup), never the desktop's choice. */
  z.strictObject({ op: z.literal("enrol.request"), id: RequestId, rp_id: z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/), user_name: Text(64).pipe(z.string().min(1)) }),
  z.strictObject({ op: z.literal("enrol.result"), id: RequestId, request: RequestId }),
]);
export type ApiRequest = z.infer<typeof ApiRequest>;
export const API_OPS = ["status", "approval.request", "approval.result", "approval.cancel", "enrol.request", "enrol.result"] as const;

export const VaultStatus = z.strictObject({
  vault: z.enum(["ready", "sealed", "degraded"]),
  measured: z.boolean(),
  image: z.string().regex(/^[0-9a-f]{16}$/),
  key_host: z.enum(["ready", "no_key", "locked"]),
  n2: z.enum(["authenticated", "connecting", "down", "not_configured"]),
  pending: z.number().int().min(0).max(MAX_PENDING),
  fido2: z.enum(["enrolled", "not_enrolled"]),
});
export type VaultStatus = z.infer<typeof VaultStatus>;

/** What a WebAuthn-shaped assertion of the vault's ML-DSA-65 passkey carries back to the desktop (to post to Purser Cloud). */
export const Assertion = z.strictObject({
  credential_id: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  client_data_json: z.string().regex(/^[A-Za-z0-9_-]+$/).max(2048),
  authenticator_data: z.string().regex(/^[A-Za-z0-9_-]+$/).max(512),
  signature: z.string().regex(/^[A-Za-z0-9_-]+$/).max(8192),
  alg: z.literal(-49),
  terms_sha256: Hex64,
});
export type Assertion = z.infer<typeof Assertion>;

export const ApprovalState = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("waiting"), terms_sha256: Hex64 }),
  z.strictObject({ state: z.literal("approved"), terms_sha256: Hex64, assertion: Assertion }),
  z.strictObject({ state: z.literal("refused"), terms_sha256: Hex64, reason: Text(200) }),
  z.strictObject({ state: z.literal("expired"), terms_sha256: Hex64 }),
  z.strictObject({ state: z.literal("cancelled"), terms_sha256: Hex64 }),
]);
export type ApprovalState = z.infer<typeof ApprovalState>;

/** The vault's passkey as Purser Cloud's enrolment receives it (public data only): base64url, ML-DSA-65 (COSE -49). */
export const Enrolment = z.strictObject({
  credential_id: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  rp_id: z.string().max(253),
  alg: z.literal(-49),
  /** The raw ML-DSA-65 public key (1952 bytes) and its COSE_Key (kty AKP), base64url. */
  public_key: z.string().regex(/^[A-Za-z0-9_-]{2603}$/),
  public_key_cose: z.string().regex(/^[A-Za-z0-9_-]+$/).max(2700),
  spki_sha256: Hex64,
});
export type Enrolment = z.infer<typeof Enrolment>;
export const EnrolState = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("waiting"), spki_sha256: Hex64 }),
  z.strictObject({ state: z.literal("created"), spki_sha256: Hex64, enrolment: Enrolment }),
  z.strictObject({ state: z.literal("refused"), spki_sha256: Hex64, reason: Text(200) }),
  z.strictObject({ state: z.literal("expired"), spki_sha256: Hex64 }),
]);
export type EnrolState = z.infer<typeof EnrolState>;

export const REFUSALS = ["not_json", "too_large", "not_in_api", "bad_terms", "hash_mismatch", "expired", "busy", "unknown_request", "duplicate", "sealed", "internal", "wrong_rp"] as const;
export const ApiReply = z.union([
  z.strictObject({ ok: z.literal(true), id: RequestId, status: VaultStatus }),
  z.strictObject({ ok: z.literal(true), id: RequestId, request: RequestId, approval: ApprovalState }),
  z.strictObject({ ok: z.literal(true), id: RequestId, request: RequestId, enrolment: EnrolState }),
  z.strictObject({ ok: z.literal(false), id: RequestId.nullable(), code: z.enum(REFUSALS), message: Text(200) }),
]);
export type ApiReply = z.infer<typeof ApiReply>;

export type Parsed<T> = { ok: true; value: T } | { ok: false; code: (typeof REFUSALS)[number]; message: string; id: string | null };

/** Parse one line from the desktop: size, JSON, then the schema. Used by the broker and, again, by the vault. */
export function parseRequest(line: string): Parsed<ApiRequest> {
  if (Buffer.byteLength(line, "utf8") > MAX_FRAME) return { ok: false, code: "too_large", message: "the request is larger than the API allows", id: null };
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return { ok: false, code: "not_json", message: "not JSON", id: null }; }
  const idOf = (v: unknown) => { const r = RequestId.safeParse((v as { id?: unknown } | null)?.id); return r.success ? r.data : null; };
  const op = (raw as { op?: unknown } | null)?.op;
  if (typeof op !== "string" || !(API_OPS as readonly string[]).includes(op)) return { ok: false, code: "not_in_api", message: "that is not an operation of the vault's API", id: idOf(raw) };
  const r = ApiRequest.safeParse(raw);
  if (!r.success) return { ok: false, code: op === "approval.request" || op === "enrol.request" ? "bad_terms" : "not_in_api", message: `refused by the API's schema: ${r.error.issues[0]?.path.join(".") || "shape"}`.slice(0, 200), id: idOf(raw) };
  return { ok: true, value: r.data };
}

/** Parse one reply from the vault (the broker refuses a malformed one rather than pass it on). */
export function parseReply(line: string): Parsed<ApiReply> {
  if (Buffer.byteLength(line, "utf8") > MAX_FRAME) return { ok: false, code: "too_large", message: "the vault's reply is too large", id: null };
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return { ok: false, code: "not_json", message: "the vault's reply is not JSON", id: null }; }
  const r = ApiReply.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, code: "internal", message: "the vault's reply did not parse", id: null };
}

export const refusal = (id: string | null, code: (typeof REFUSALS)[number], message: string): ApiReply => ({ ok: false, id, code, message: message.slice(0, 200) });
