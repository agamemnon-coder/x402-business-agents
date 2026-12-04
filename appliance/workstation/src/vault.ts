// The Purser Vault's side of the API (runs inside the vault microVM, purser-vault-agent): it answers exactly the four
// operations of vaultApi.ts and nothing else, computes the terms hash and the approval challenge itself, asks the
// person on the trusted prompt (prompt.ts), verifies the security key's touch, and only then signs with the vault's
// ML-DSA-65 passkey. The desktop can ask; it cannot confirm, choose what is signed, or learn anything but the answer.
//
// Invariant 1 (CLAUDE.md): the signature is over SHA-256("purser/approve/v1" || terms_sha256), with terms_sha256 the
// vault's own RFC 8785 hash of the exact terms. The desktop's claimed hash is only compared, never used.
import { createHash } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { approvalChallengeOf } from "../../../src/lib/challengeDomain.js";
import { termsHash, type Terms } from "../../../src/lib/terms.js";
import { confirmChallenge, EnrolledKey, printable, PromptAnswer, type PromptRequest, verifyTouch } from "./prompt.js";
import { type ApiReply, type ApiRequest, type ApprovalState, ENROL_KIND, type EnrolState, MAX_PENDING, parseRequest, refusal, type VaultStatus } from "./vaultApi.js";

export interface VaultConfig {
  /** Purser Cloud's relying party and origin, fixed at enrolment (never from a request). */
  rp_id: string;
  origin: string;
  credential_id: string;
  /** The three words shown on the trusted prompt (sealed in the vault). */
  phrase: [string, string, string];
}

export interface VaultDeps {
  config: VaultConfig;
  /** The ML-DSA-65 secret key, unsealed inside the vault at its start; null while sealed. */
  secretKey: Uint8Array | null;
  /** Its public key (from the same key generation): what enrolment hands to Purser Cloud. Absent: no enrolment. */
  publicKey?: Uint8Array | null;
  /** The security key enrolled inside the vault; null: no approval can be confirmed. */
  touchKey: EnrolledKey | null;
  /** Show the trusted prompt and wait for the person's answer (the PROMPT_PORT channel). Its answer is parsed here. */
  prompt: (r: PromptRequest) => Promise<unknown>;
  /** The vault's other state for `status` (the image measurement, N2's link). */
  base: () => Pick<VaultStatus, "measured" | "image" | "n2">;
  now?: () => number;
  log?: (e: Record<string, unknown>) => void;
}

interface Pending { state: ApprovalState; challenge: string; expires: number }
interface PendingEnrol { state: EnrolState; expires: number }

/** The enrolment the vault confirms on its prompt: what the touch is bound to (never reusable for an approval). */
export const ENROL_DOMAIN = "purser-vault/enrol/v1";
export const ENROL_WINDOW_MS = 120_000;
const ML_DSA_65_PUBLIC = 1952;
/** SubjectPublicKeyInfo of an ML-DSA-65 key (id-ml-dsa-65, 2.16.840.1.101.3.4.3.18), DER: what Purser Cloud hashes. */
export function mlDsa65Spki(pk: Uint8Array): Buffer {
  if (pk.length !== ML_DSA_65_PUBLIC) throw new Error("an ML-DSA-65 public key is 1952 bytes");
  return Buffer.concat([Buffer.from("308207b2300b0609608648016503040312038207a100", "hex"), pk]);
}
/** The COSE_Key of the passkey (kty AKP 7, alg -49, pub): as node-linux/pq-key-host's cose_akp writes it. */
export function mlDsa65Cose(pk: Uint8Array): Buffer {
  if (pk.length !== ML_DSA_65_PUBLIC) throw new Error("an ML-DSA-65 public key is 1952 bytes");
  return Buffer.concat([Buffer.from([0xa3, 0x01, 0x07, 0x03, 0x38, 0x30, 0x20, 0x59, 0x07, 0xa0]), pk]);
}
/** SHA-256 of what the person enrols, bound to the relying party, the account, the credential and the key. */
export function enrolmentHash(o: { rp_id: string; user_name: string; credential_id: string; spki_sha256: string }): Buffer {
  const z = Buffer.from([0]);
  return createHash("sha256").update(ENROL_DOMAIN).update(z).update(o.rp_id).update(z).update(o.user_name).update(z).update(o.credential_id).update(z).update(o.spki_sha256).digest();
}

/** The authenticator data the vault's passkey emits: rpIdHash || flags (UP|UV) || signCount (big-endian). */
export function authenticatorData(rpId: string, counter: number): Buffer {
  const c = Buffer.alloc(4); c.writeUInt32BE(counter >>> 0);
  return Buffer.concat([createHash("sha256").update(rpId).digest(), Buffer.from([0x05]), c]);
}

/** Top-level string fields of the terms, as the prompt shows them (sorted; the schema and the shown-elsewhere ones out). */
export function promptFields(terms: Record<string, unknown>): [string, string][] {
  return Object.keys(terms).filter((k) => !["schema", "kind", "proposal_id", "expires_at"].includes(k) && /^[a-z][a-z0-9_.]{0,40}$/.test(k)).sort().slice(0, 16).map((k) => [k, printable(terms[k])]);
}

export function createVault(d: VaultDeps): { handle: (line: string) => Promise<string>; pending: () => number } {
  const now = d.now ?? Date.now;
  const log = d.log ?? (() => undefined);
  const book = new Map<string, Pending>();
  const enrols = new Map<string, PendingEnrol>();
  let counter = 0;
  const waiting = () => [...book.values(), ...enrols.values()].filter((p) => p.state.state === "waiting").length;
  const out = (r: ApiReply) => JSON.stringify(r);

  const sign = (challenge: string, termsSha: string): ApprovalState => {
    const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: d.config.origin, crossOrigin: false }));
    const auth = authenticatorData(d.config.rp_id, ++counter);
    const msg = Buffer.concat([auth, createHash("sha256").update(clientData).digest()]);
    const sig = ml_dsa65.sign(msg, d.secretKey!);
    return { state: "approved", terms_sha256: termsSha, assertion: { credential_id: d.config.credential_id, client_data_json: clientData.toString("base64url"), authenticator_data: auth.toString("base64url"), signature: Buffer.from(sig).toString("base64url"), alg: -49, terms_sha256: termsSha } };
  };

  const ask = async (requestId: string, p: Pending, terms: Record<string, unknown>) => {
    const sha = p.state.terms_sha256;
    const expected = confirmChallenge(p.challenge);
    let raw: unknown;
    try {
      raw = await d.prompt({ request: requestId, kind: String(terms.kind), proposal_id: String(terms.proposal_id), expires_at: String(terms.expires_at), fields: promptFields(terms), terms_sha256: sha, phrase: d.config.phrase, credential_id: d.touchKey!.credential_id, confirm_challenge: expected.toString("base64") });
    } catch {
      raw = null;
    }
    if (p.state.state !== "waiting") return; // cancelled meanwhile
    const a = PromptAnswer.safeParse(raw);
    const done = (s: ApprovalState) => { p.state = s; log({ event: "vault.approval", request: requestId, terms_sha256: sha, state: s.state }); };
    if (!a.success || a.data.request !== requestId) return done({ state: "refused", terms_sha256: sha, reason: "the prompt's answer did not parse" });
    if (a.data.decision === "refuse") return done({ state: "refused", terms_sha256: sha, reason: "the person refused on the trusted prompt" });
    const t = verifyTouch(a.data, expected, d.touchKey!);
    if (!t.ok) return done({ state: "refused", terms_sha256: sha, reason: t.reason });
    if (now() >= p.expires) return done({ state: "expired", terms_sha256: sha });
    if (!d.secretKey) return done({ state: "refused", terms_sha256: sha, reason: "the vault's key is sealed" });
    return done(sign(p.challenge, sha));
  };

  const askEnrol = async (requestId: string, p: PendingEnrol, o: { rp_id: string; user_name: string; spki: string; publicKey: Uint8Array }) => {
    const h = enrolmentHash({ rp_id: o.rp_id, user_name: o.user_name, credential_id: d.config.credential_id, spki_sha256: o.spki });
    const expected = confirmChallenge(h.toString("base64url"));
    let raw: unknown;
    try {
      raw = await d.prompt({ request: requestId, kind: ENROL_KIND, proposal_id: `enrol-${d.config.credential_id.slice(0, 24)}`, expires_at: new Date(p.expires).toISOString(), fields: [["relying_party", printable(o.rp_id)], ["account", printable(o.user_name)], ["credential", printable(d.config.credential_id)], ["key_sha256", o.spki]], terms_sha256: h.toString("hex"), phrase: d.config.phrase, credential_id: d.touchKey!.credential_id, confirm_challenge: expected.toString("base64") });
    } catch {
      raw = null;
    }
    if (p.state.state !== "waiting") return;
    const done = (s: EnrolState) => { p.state = s; log({ event: "vault.enrolment", request: requestId, spki_sha256: o.spki, state: s.state }); };
    const a = PromptAnswer.safeParse(raw);
    if (!a.success || a.data.request !== requestId) return done({ state: "refused", spki_sha256: o.spki, reason: "the prompt's answer did not parse" });
    if (a.data.decision === "refuse") return done({ state: "refused", spki_sha256: o.spki, reason: "the person refused on the trusted prompt" });
    const t = verifyTouch(a.data, expected, d.touchKey!);
    if (!t.ok) return done({ state: "refused", spki_sha256: o.spki, reason: t.reason });
    if (now() >= p.expires) return done({ state: "expired", spki_sha256: o.spki });
    return done({ state: "created", spki_sha256: o.spki, enrolment: { credential_id: d.config.credential_id, rp_id: o.rp_id, alg: -49, public_key: Buffer.from(o.publicKey).toString("base64url"), public_key_cose: mlDsa65Cose(o.publicKey).toString("base64url"), spki_sha256: o.spki } });
  };

  const handle = async (line: string): Promise<string> => {
    const parsed = parseRequest(line);
    if (!parsed.ok) { log({ event: "vault.refused", code: parsed.code }); return out(refusal(parsed.id, parsed.code, parsed.message)); }
    const r: ApiRequest = parsed.value;
    switch (r.op) {
      case "status":
        return out({ ok: true, id: r.id, status: { ...d.base(), vault: d.secretKey ? "ready" : "sealed", key_host: d.secretKey ? "ready" : "no_key", pending: waiting(), fido2: d.touchKey ? "enrolled" : "not_enrolled" } });
      case "approval.request": {
        if (!d.secretKey) return out(refusal(r.id, "sealed", "the vault's key is sealed: nothing can be approved"));
        if (!d.touchKey) return out(refusal(r.id, "sealed", "no security key is enrolled in the vault: nothing can be confirmed"));
        if (book.has(r.id) || enrols.has(r.id)) return out(refusal(r.id, "duplicate", "that request id was used already"));
        if (r.terms.kind === ENROL_KIND) return out(refusal(r.id, "bad_terms", "an approval never carries the enrolment's kind"));
        let sha: string;
        try { sha = termsHash(r.terms as unknown as Terms); } catch (e) { return out(refusal(r.id, "bad_terms", `the terms do not canonicalise: ${(e as Error).message}`)); }
        if (sha !== r.expect_terms_sha256) return out(refusal(r.id, "hash_mismatch", "the terms do not hash to what the desktop said: nothing is shown or signed"));
        const expires = Date.parse(r.terms.expires_at);
        if (!(expires > now())) return out(refusal(r.id, "expired", "the terms have expired"));
        if (waiting() >= MAX_PENDING) return out(refusal(r.id, "busy", `at most ${MAX_PENDING} approvals wait at once`));
        const p: Pending = { state: { state: "waiting", terms_sha256: sha }, challenge: await approvalChallengeOf(sha), expires };
        book.set(r.id, p);
        log({ event: "vault.approval", request: r.id, terms_sha256: sha, state: "waiting" });
        void ask(r.id, p, r.terms);
        return out({ ok: true, id: r.id, request: r.id, approval: p.state });
      }
      case "approval.result": {
        const p = book.get(r.request);
        if (!p) return out(refusal(r.id, "unknown_request", "no such approval request"));
        if (p.state.state === "waiting" && now() >= p.expires) p.state = { state: "expired", terms_sha256: p.state.terms_sha256 };
        return out({ ok: true, id: r.id, request: r.request, approval: p.state });
      }
      case "enrol.request": {
        if (!d.secretKey || !d.publicKey) return out(refusal(r.id, "sealed", "the vault's key is sealed: nothing can be enrolled"));
        if (!d.touchKey) return out(refusal(r.id, "sealed", "no security key is enrolled in the vault: nothing can be confirmed"));
        if (r.rp_id !== d.config.rp_id) return out(refusal(r.id, "wrong_rp", "the vault's passkey is for its own relying party only (set at its setup)"));
        if (book.has(r.id) || enrols.has(r.id)) return out(refusal(r.id, "duplicate", "that request id was used already"));
        if (waiting() >= MAX_PENDING) return out(refusal(r.id, "busy", `at most ${MAX_PENDING} requests wait at once`));
        const spki = createHash("sha256").update(mlDsa65Spki(d.publicKey)).digest("hex");
        const p: PendingEnrol = { state: { state: "waiting", spki_sha256: spki }, expires: now() + ENROL_WINDOW_MS };
        enrols.set(r.id, p);
        log({ event: "vault.enrolment", request: r.id, spki_sha256: spki, state: "waiting" });
        void askEnrol(r.id, p, { rp_id: r.rp_id, user_name: r.user_name, spki, publicKey: d.publicKey });
        return out({ ok: true, id: r.id, request: r.id, enrolment: p.state });
      }
      case "enrol.result": {
        const p = enrols.get(r.request);
        if (!p) return out(refusal(r.id, "unknown_request", "no such enrolment request"));
        if (p.state.state === "waiting" && now() >= p.expires) p.state = { state: "expired", spki_sha256: p.state.spki_sha256 };
        return out({ ok: true, id: r.id, request: r.request, enrolment: p.state });
      }
      case "approval.cancel": {
        const e = enrols.get(r.request);
        if (e) {
          if (e.state.state === "waiting") e.state = { state: "refused", spki_sha256: e.state.spki_sha256, reason: "cancelled" };
          return out({ ok: true, id: r.id, request: r.request, enrolment: e.state });
        }
        const p = book.get(r.request);
        if (!p) return out(refusal(r.id, "unknown_request", "no such approval request"));
        if (p.state.state === "waiting") p.state = { state: "cancelled", terms_sha256: p.state.terms_sha256 };
        return out({ ok: true, id: r.id, request: r.request, approval: p.state });
      }
    }
  };
  return { handle, pending: waiting };
}

