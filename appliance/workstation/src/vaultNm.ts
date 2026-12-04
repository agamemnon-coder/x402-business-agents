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

export type Ask = (msg: unknown) => Promise<unknown>;

/** Handle one message from the extension. `ask` is the broker's socket; `sleep` waits between polls. */
export async function handleMessage(raw: unknown, ask: Ask, o: { sleep?: (ms: number) => Promise<void>; timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const base = { protocol: String((raw as { protocol?: unknown } | null)?.protocol ?? "").slice(0, 40), id: String((raw as { id?: unknown } | null)?.id ?? "").slice(0, 80) };
  const m = Get.safeParse(raw);
  if (!m.success) return { ...base, ok: false, error: "refused", reason: "the vault's bridge only passes an approval of exact terms (op get, decision approve)" };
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
