// The bridge from Purser Cloud's approval page to the vault. Purser Cloud opens in a confined Chromium profile with the
// Purser PQ authenticator extension forced in (as on Purser OS, appliance/chromium/purser-policy.json.in); the
// extension's native host there is this program instead of the TPM key host. It accepts the key host's "get" message
// (the exact terms the page is approving), asks the vault to approve them through the broker's API socket, waits for
// the person at the vault's own screen, and answers the extension with the vault's assertion or its refusal.
//
// It decides nothing: the vault hashes the terms itself, shows them, verifies the touch and signs. A page (or this
// program) that lies about the terms gets a signature over the terms it sent, which the vault showed on its screen.
import type { Readable, Writable } from "node:stream";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { termsHash, type Terms } from "../../../src/lib/terms.js";
import { askSocket } from "./io.js";
import { ApiReply, ApiTerms } from "./vaultApi.js";

export const VAULT_API = "/run/purser-vault/api.sock";
const MAX_MSG = 64 * 1024;

const Get = z.object({ protocol: z.string().max(40), id: z.string().max(80), op: z.literal("get"), rpId: z.string().max(253), credentialId: z.string().max(200).optional(), decision: z.literal("approve"), terms: ApiTerms, clientDataJSON: z.string().max(4096).optional() }).strict();

/** The key host's "create" (node-linux/pq-key-host: rpId, userName): enrolment of the vault's passkey in Purser Cloud. */
const Create = z.object({ protocol: z.string().max(40), id: z.string().max(80), op: z.literal("create"), rpId: z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/), userName: z.string().min(1).max(128) }).strict();

export type Ask = (msg: unknown) => Promise<unknown>;

/**
 * The extension's "create" on Purser Cloud's enrolment page: the vault shows the relying party, the account and its
 * key's SHA-256 on its own screen; after the touch it answers with its PUBLIC key, which the extension registers with
 * Purser Cloud (POST /v1/engine/passkey/start and /finish), so the vault's passkey is never typed in by hand. The
 * vault refuses another relying party than its own. Its secret key never leaves the vault.
 */
async function create(m: z.infer<typeof Create>, base: { protocol: string; id: string }, ask: Ask, sleep: (ms: number) => Promise<void>, timeoutMs: number): Promise<Record<string, unknown>> {
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  const userName = m.userName.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 64);
  const req = `e-${randomBytes(8).toString("hex")}`;
  const first = ApiReply.safeParse(await ask({ op: "enrol.request", id: req, rp_id: m.rpId, user_name: userName }));
  if (!first.success) return { ...base, ok: false, error: "vault_unavailable", reason: "the vault did not answer" };
  if (!first.data.ok) return { ...base, ok: false, error: first.data.code, reason: first.data.message };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = ApiReply.safeParse(await ask({ op: "enrol.result", id: `r-${randomBytes(8).toString("hex")}`, request: req }));
    if (r.success && r.data.ok && "enrolment" in r.data) {
      const e = r.data.enrolment;
      if (e.state === "created") {
        if (e.enrolment.rp_id !== m.rpId) return { ...base, ok: false, error: "wrong_rp", reason: "the vault answered for another relying party" };
        return { ...base, ok: true, credentialId: e.enrolment.credential_id, rpId: e.enrolment.rp_id, alg: -49, publicKeyCose: e.enrolment.public_key_cose, publicKey: e.enrolment.public_key, spkiSha256: e.enrolment.spki_sha256 };
      }
      if (e.state !== "waiting") return { ...base, ok: false, error: e.state, reason: e.state === "refused" ? e.reason : "the enrolment expired" };
    }
    await sleep(1000);
  }
  await ask({ op: "approval.cancel", id: `c-${randomBytes(8).toString("hex")}`, request: req });
  return { ...base, ok: false, error: "timeout", reason: "no answer on the vault's screen in time" };
}

/** Handle one message from the extension. `ask` is the broker's socket; `sleep` waits between polls. */
export async function handleMessage(raw: unknown, ask: Ask, o: { sleep?: (ms: number) => Promise<void>; timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const base = { protocol: String((raw as { protocol?: unknown } | null)?.protocol ?? "").slice(0, 40), id: String((raw as { id?: unknown } | null)?.id ?? "").slice(0, 80) };
  const c = Create.safeParse(raw);
  if (c.success) return create(c.data, base, ask, sleep, o.timeoutMs ?? 150_000);
  const m = Get.safeParse(raw);
  if (!m.success) return { ...base, ok: false, error: "refused", reason: "the vault's bridge passes an approval of exact terms (op get, decision approve) or the enrolment of the vault's passkey (op create), nothing else" };
  let sha: string;
  try { sha = termsHash(m.data.terms as unknown as Terms); } catch (e) { return { ...base, ok: false, error: "terms_refused", reason: (e as Error).message.slice(0, 160) }; }
  const req = `a-${randomBytes(8).toString("hex")}`;
  const first = ApiReply.safeParse(await ask({ op: "approval.request", id: req, terms: m.data.terms, expect_terms_sha256: sha }));
  if (!first.success) return { ...base, ok: false, error: "vault_unavailable", reason: "the vault did not answer" };
  if (!first.data.ok) return { ...base, ok: false, error: first.data.code, reason: first.data.message };
  const deadline = Date.now() + (o.timeoutMs ?? 150_000);
  for (let i = 0; Date.now() < deadline; i++) {
    const r = ApiReply.safeParse(await ask({ op: "approval.result", id: `r-${randomBytes(8).toString("hex")}`, request: req }));
    if (r.success && r.data.ok && "approval" in r.data) {
      const a = r.data.approval;
      if (a.state === "approved") return { ...base, ok: true, credentialId: a.assertion.credential_id, clientDataJSON: a.assertion.client_data_json, authenticatorData: a.assertion.authenticator_data, signature: a.assertion.signature, alg: a.assertion.alg, termsSha256: a.terms_sha256 };
      if (a.state !== "waiting") return { ...base, ok: false, error: a.state, reason: a.state === "refused" ? a.reason : `the approval ${a.state}` };
    }
    await sleep(1000);
  }
  await ask({ op: "approval.cancel", id: `c-${randomBytes(8).toString("hex")}`, request: req });
  return { ...base, ok: false, error: "timeout", reason: "no answer on the vault's screen in time" };
}

/** Chrome native messaging: each message a 32-bit length (native byte order: little-endian on x86-64), then JSON. */
export function frame(v: unknown): Buffer { const b = Buffer.from(JSON.stringify(v)); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); }

export async function runNativeHost(input: Readable, output: Writable, ask: Ask = (m) => askSocket(VAULT_API, m, 15_000)): Promise<void> {
  let buf = Buffer.alloc(0);
  for await (const chunk of input) {
    buf = Buffer.concat([buf, chunk as Buffer]);
    while (buf.length >= 4) {
      const n = buf.readUInt32LE(0);
      if (n > MAX_MSG) { output.write(frame({ ok: false, error: "too_large" })); return; }
      if (buf.length < 4 + n) break;
      let msg: unknown;
      try { msg = JSON.parse(buf.subarray(4, 4 + n).toString("utf8")); } catch { msg = null; }
      buf = buf.subarray(4 + n);
      output.write(frame(await handleMessage(msg, ask)));
    }
  }
}
