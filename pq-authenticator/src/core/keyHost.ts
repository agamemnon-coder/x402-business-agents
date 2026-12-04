// The seam to the native Purser PQ key host (protocol "purser.pq-key-host/v1", docs/security/pq-passkey.md): a program
// on the computer, reached by Chrome native messaging under the name com.purser.pq_key_host, that keeps the ML-DSA-65
// seed sealed in the machine's TPM 2.0 (PCR policy and a TPM-enforced PIN with dictionary-attack lockout) and signs on
// request, so the key never enters the browser. When the host answers hello, the service worker makes and uses new
// credentials there; otherwise it uses its own software key store (./vault.ts).
//
// The extension stays the WebAuthn client and the authenticator's front: it checks the origin, shows the payee and the
// amount, and checks the challenge against the shown terms BEFORE it asks the host; it writes authenticatorData and
// clientDataJSON itself. The host signs exactly authenticatorData ‖ clientDataHash, after its own checks (the RP ID hash,
// the flags, the credential's RP) and its own PIN. Every message is validated strictly both ways: a request this side
// makes is parsed by the same schema the host must apply, and an answer that is not exactly what was asked is refused.

import { z } from "zod";
import { b64u, concat, equal, sha256, unb64u, utf8 } from "./bytes.js";

export const KEY_HOST_NAME = "com.purser.pq_key_host";
export const KEY_HOST_PROTOCOL = "purser.pq-key-host/v1";
/** The AAGUID of a credential whose key the host holds: the server labels it hardware-sealed (TPM). Self-asserted (attestation none). */
export const KEY_HOST_AAGUID = "3b9e0c27-7f41-4d58-a2c6-91e4d7b0f5a3";
export const KEY_HOST_LABEL = "hardware-sealed (TPM)";

const B64U = z.string().regex(/^[A-Za-z0-9_-]*$/, "base64url");
const bytesOf = (n: number | [number, number]) => B64U.refine((s) => { try { const l = unb64u(s).length; return typeof n === "number" ? l === n : l >= n[0] && l <= n[1]; } catch { return false; } }, typeof n === "number" ? `${n} bytes` : `${n[0]} to ${n[1]} bytes`);
const RpId = z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/, "an RP ID is a lowercase host name");
const Id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);
const head = { v: z.literal(KEY_HOST_PROTOCOL), id: Id };

/** What the extension sends. */
export const HostRequest = z.discriminatedUnion("op", [
  z.object({ ...head, op: z.literal("hello") }).strict(),
  z.object({ ...head, op: z.literal("create"), rpId: RpId, alg: z.union([z.literal(-49), z.literal(-50)]), userHandle: bytesOf([1, 64]) }).strict(),
  z.object({ ...head, op: z.literal("sign"), rpId: RpId, credentialId: bytesOf([16, 64]), authenticatorData: bytesOf([37, 1024]), clientDataHash: bytesOf(32) }).strict(),
]);
export type HostRequest = z.infer<typeof HostRequest>;

const Err = z.object({ ...head, ok: z.literal(false), error: z.object({ code: z.enum(["bad_request", "not_found", "pin_blocked", "pin_wrong", "user_cancelled", "tpm_error", "unsupported"]), message: z.string().max(400) }).strict() }).strict();
/** What the host answers, per op. */
export const HostAnswer = {
  hello: z.union([z.object({ ...head, ok: z.literal(true), op: z.literal("hello"), host: z.object({ name: z.string().max(80), version: z.string().max(40) }).strict(), algs: z.array(z.number().int()).max(8), sealing: z.literal("tpm2") }).strict(), Err]),
  create: z.union([z.object({ ...head, ok: z.literal(true), op: z.literal("create"), alg: z.union([z.literal(-49), z.literal(-50)]), credentialId: bytesOf([16, 64]), publicKey: bytesOf([1952, 2592]), sealing: z.literal("tpm2") }).strict(), Err]),
  sign: z.union([z.object({ ...head, ok: z.literal(true), op: z.literal("sign"), signature: bytesOf([3309, 4627]) }).strict(), Err]),
};

/** One message to the host and its answer (chrome.runtime.sendNativeMessage in the extension; a fake in the tests). */
export type HostTransport = (message: unknown) => Promise<unknown>;

export class KeyHostError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "KeyHostError"; }
}

const rid = () => b64u(crypto.getRandomValues(new Uint8Array(12)));

async function ask<K extends keyof typeof HostAnswer>(t: HostTransport, req: HostRequest & { op: K }): Promise<Extract<z.infer<(typeof HostAnswer)[K]>, { ok: true }>> {
  HostRequest.parse(req);
  let raw: unknown;
  try { raw = await t(req); } catch (e) { throw new KeyHostError("unreachable", `the PQ key host did not answer (${(e as Error).message})`); }
  const r = HostAnswer[req.op].safeParse(raw);
  if (!r.success) throw new KeyHostError("bad_answer", `the PQ key host's answer is not ${KEY_HOST_PROTOCOL} (${r.error.issues[0]?.message ?? "invalid"})`);
  const a = r.data as { id: string; ok: boolean; error?: { code: string; message: string } };
  if (a.id !== req.id) throw new KeyHostError("bad_answer", "the PQ key host answered another request");
  if (!a.ok) throw new KeyHostError(a.error!.code, a.error!.message);
  return r.data as never;
}

/** Whether a host is installed and speaks this protocol with ML-DSA-65 or -87. Any failure: no host (the software path). */
export async function hostAvailable(t: HostTransport): Promise<{ name: string; version: string; algs: (-49 | -50)[] } | null> {
  try {
    const a = await ask(t, { v: KEY_HOST_PROTOCOL, id: rid(), op: "hello" });
    const algs = a.algs.filter((x): x is -49 | -50 => x === -49 || x === -50);
    return algs.length ? { ...a.host, algs } : null;
  } catch {
    return null;
  }
}

const SIZES = { [-49]: { publicKey: 1952, signature: 3309 }, [-50]: { publicKey: 2592, signature: 4627 } } as const;

export async function hostCreate(t: HostTransport, a: { rpId: string; userHandle: Uint8Array; alg: -49 | -50 }): Promise<{ credentialId: Uint8Array; publicKey: Uint8Array }> {
  const r = await ask(t, { v: KEY_HOST_PROTOCOL, id: rid(), op: "create", rpId: a.rpId, alg: a.alg, userHandle: b64u(a.userHandle) });
  const publicKey = unb64u(r.publicKey);
  if (r.alg !== a.alg || publicKey.length !== SIZES[a.alg].publicKey) throw new KeyHostError("bad_answer", "the PQ key host made a key of another algorithm or size than asked");
  return { credentialId: unb64u(r.credentialId), publicKey };
}

/** The host's ML-DSA-65 signature over authenticatorData ‖ clientDataHash; the caller verifies it before using it. */
export async function hostSign(t: HostTransport, a: { alg: -49 | -50; rpId: string; credentialId: Uint8Array; authenticatorData: Uint8Array; clientDataJSON: Uint8Array }): Promise<Uint8Array> {
  if (!equal(a.authenticatorData.subarray(0, 32), await sha256(utf8(a.rpId)))) throw new KeyHostError("bad_request", "the authenticator data is not for this RP ID");
  const r = await ask(t, { v: KEY_HOST_PROTOCOL, id: rid(), op: "sign", rpId: a.rpId, credentialId: b64u(a.credentialId), authenticatorData: b64u(a.authenticatorData), clientDataHash: b64u(await sha256(a.clientDataJSON)) });
  const signature = unb64u(r.signature);
  if (signature.length !== SIZES[a.alg].signature) throw new KeyHostError("bad_answer", "the PQ key host's signature has the wrong size for this key");
  return signature;
}

/** The message the host signs, for a host's implementer and the tests: authenticatorData ‖ clientDataHash. */
export const signedMessage = (authenticatorData: Uint8Array, clientDataHash: Uint8Array): Uint8Array => concat(authenticatorData, clientDataHash);
