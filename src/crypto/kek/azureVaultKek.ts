// One version of an RSA key inside an HSM of Azure Key Vault as a key-encryption key (./kek.ts), beside the AWS and Google
// ones. It wraps the own settings of the server on Azure (cloud/node-host/azure/vault.ts) and nothing else: the Worker does
// not import it, and it is not offered to a company as its own key, for the reason under "who wrapped it" below.
//
// Key Vault makes no data keys, so one is drawn here (32 bytes) and wrapped with wrapKey, RSA-OAEP with SHA-256, and
// unwrapped with unwrapKey; the private half never leaves the HSM. Both are asked of one version, by its full address:
//   https://learn.microsoft.com/rest/api/keyvault/keys/wrap-key/wrap-key, .../unwrap-key/unwrap-key (2025-07-01)
//   https://learn.microsoft.com/azure/key-vault/keys/about-keys-details (algorithms, attributes). All read 29 Dec 2026.
//
//   what it is bound to   RSA has no additional data as AWS and Google take it. So the SHA-256 of the context goes inside, after
//                         the data key: 64 bytes, which OAEP lets nobody change without the private half. A wrapping made for
//                         one setting does not open as another's.
//   who wrapped it        not known. Whoever has the public half can wrap something that opens here. AWS and Google refuse
//                         that to all who may not encrypt. Harmless only where the one who can write a wrapped value could
//                         write the plain one as well, which is so for a server's settings and not for a company's rows.
//   an answer             is only used when it names this very version. An answer that does not come, or is anything else, is
//                         a KekError; there is no other way on from here.
import { createHash } from "node:crypto";
import { z } from "zod";
import { secureRandomBytes } from "../random.js";
import { checkContext, checkDataKey, DATA_KEY_BYTES, KekError, type Kek, type KekContext, type KekErrorCode } from "./kek.js";

export const AZURE_KEY_ID = /^https:\/\/[a-z0-9-]{3,24}\.vault\.azure\.net\/keys\/[A-Za-z0-9-]{1,127}\/[0-9a-f]{32}$/;
const API = "api-version=2025-07-01", ALG = "RSA-OAEP-256", MAX_ANSWER = 64 * 1024, MIN_BITS = 3072;

/** Base64url without its padding, as the vault writes it. Its own examples hold + and / too. */
const b64 = z.string().regex(/^[A-Za-z0-9_+/-]+={0,2}$/).max(2_048).transform((s) => new Uint8Array(Buffer.from(s, "base64url")));
const Done = z.object({ kid: z.string().max(400), value: b64 });
const Refusal = z.object({ error: z.object({ code: z.string().max(200), innererror: z.object({ code: z.string().max(200) }).nullish() }) });
const Described = z.object({
  key: z.object({ kid: z.string().max(400), kty: z.string().max(40), n: b64.optional(), key_ops: z.array(z.string().max(40)).max(20) }),
  attributes: z.object({ enabled: z.boolean(), exportable: z.boolean().nullish(), hsmPlatform: z.string().max(40).nullish() }),
  release_policy: z.unknown().optional(),
});

export interface AzureVaultKekOptions {
  /** https://<vault>.vault.azure.net/keys/<name>/<version>: one version, always. */
  keyId: string;
  /** A token for https://vault.azure.net (cloud/node-host/managedIdentity.ts). */
  token: { get(): Promise<string>; forget(): void };
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** For one request, its answer included. */
  timeoutMs?: number;
}

/** What a refusal means. "provider_error" is only for what may be over in a moment. */
function codeOf(op: string, status: number, inner: string): KekErrorCode {
  if (status === 403) return /disabled/i.test(inner) ? "revoked" : "denied";
  if (status === 401) return "denied";
  if (status === 404) return "not_found";
  if (status === 400 && op === "unwrapkey") return "context_mismatch";
  return status === 408 || status === 429 || status >= 500 ? "provider_error" : "bad_answer";
}

function vaultCall(o: AzureVaultKekOptions): (op: "wrapkey" | "unwrapkey" | "get", value?: Uint8Array) => Promise<unknown> {
  if (!AZURE_KEY_ID.test(o.keyId)) throw new KekError("bad_config", "a key in Azure Key Vault is named by its whole address with its version: https://<vault>.vault.azure.net/keys/<name>/<32 hexadecimal digits>");
  const doFetch = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));

  return async function call(op, value) {
    let token: string;
    try { token = await o.token.get(); } catch (e) { throw new KekError("provider_error", `no token for Azure Key Vault: ${e instanceof Error ? e.message : "unknown"}`); }
    let status: number, text: string;
    try {
      const r = await doFetch(`${o.keyId}${op === "get" ? "" : `/${op}`}?${API}`, {
        method: op === "get" ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(value ? { body: JSON.stringify({ alg: ALG, value: Buffer.from(value).toString("base64url") }) } : {}),
      });
      status = r.status; text = await r.text();
    } catch (e) { throw new KekError("provider_error", `Azure Key Vault ${op} did not answer (${e instanceof Error ? e.name : "unknown"})`); }
    let json: unknown = null;
    try { if (text.length <= MAX_ANSWER) json = JSON.parse(text); } catch { /* said below */ }
    if (status !== 200) {
      if (status === 401) o.token.forget();
      // Two short words of the vault's own; its sentences name the caller and are left out.
      const e = Refusal.safeParse(json).data?.error, said = [e?.code, e?.innererror?.code].filter((c): c is string => /^\w{1,60}$/.test(c ?? ""));
      throw new KekError(codeOf(op, status, said.at(-1) ?? ""), `Azure Key Vault ${op} answered ${status}${said.length ? ` (${said.join(", ")})` : ""}`);
    }
    if (json === null) throw new KekError("bad_answer", `Azure Key Vault ${op} answered something that is not JSON`);
    return json;
  };
}

/** The bits of an RSA modulus. */
const bitsOf = (n: Uint8Array): number => { const from = n.findIndex((b) => b !== 0); return from < 0 ? 0 : (n.length - from) * 8 - Math.clz32(n[from]!) + 24; };

/**
 * Why this version may not hold Purser's settings, by what the vault says of it, or null: an RSA key of 3072 bits or more in an
 * HSM, for wrapping only, that cannot be taken out, and enabled. Whether its material was made in there or brought in, Key
 * Vault does not say; AWS and Google do.
 */
export async function azureKeyProblem(o: AzureVaultKekOptions): Promise<string | null> {
  const r = Described.safeParse(await vaultCall(o)("get"));
  if (!r.success) throw new KekError("bad_answer", "Azure Key Vault answered something that does not describe a key");
  const { key, attributes: a, release_policy: release } = r.data;
  if (key.kid !== o.keyId) return "Azure Key Vault described another key or version";
  if (key.kty !== "RSA-HSM" || a.hsmPlatform === "0") return "it is not an RSA key inside an HSM";
  if (!key.n || bitsOf(key.n) < MIN_BITS) return `it is shorter than ${MIN_BITS} bits`;
  if (key.key_ops.length !== 2 || !["wrapKey", "unwrapKey"].every((op) => key.key_ops.includes(op))) return "it is not for wrapping and unwrapping alone";
  if (a.exportable || (release !== undefined && release !== null)) return "it can be taken out of the HSM";
  return a.enabled ? null : "this version of it is disabled";
}

/** What a wrapping is bound to, as it goes inside it. */
const contextHash = (ctx: KekContext): Uint8Array => new Uint8Array(createHash("sha256").update(`purser.kek/v3|tenant=${ctx.tenantId}|purpose=${ctx.purpose}`).digest());

export function azureVaultKek(o: AzureVaultKekOptions): Kek {
  const call = vaultCall(o);
  const asked = async (op: "wrapkey" | "unwrapkey", value: Uint8Array): Promise<Uint8Array> => {
    const r = Done.safeParse(await call(op, value));
    if (!r.success) throw new KekError("bad_answer", `Azure Key Vault ${op} answered something else than a key`);
    if (r.data.kid !== o.keyId) throw new KekError("bad_answer", `Azure Key Vault ${op} used another key or version: refused`);
    return r.data.value;
  };

  return {
    provider: "azure-key-vault",
    keyRef: o.keyId,
    async generateDataKey(ctx) {
      const bound = contextHash(checkContext(ctx)), plaintext = secureRandomBytes(DATA_KEY_BYTES), inside = new Uint8Array(DATA_KEY_BYTES + bound.length);
      inside.set(plaintext); inside.set(bound, DATA_KEY_BYTES);
      try {
        const wrapped = await asked("wrapkey", inside);
        // As long as the modulus: anything shorter was not made with a key of this size.
        if (wrapped.length * 8 < MIN_BITS) throw new KekError("bad_answer", "Azure Key Vault answered a wrapped key that is too short: refused");
        return { plaintext, wrapped };
      } catch (e) { plaintext.fill(0); throw e; } finally { inside.fill(0); }
    },
    async unwrap(wrapped, ctx) {
      const bound = contextHash(checkContext(ctx)), inside = await asked("unwrapkey", wrapped);
      try {
        if (inside.length !== DATA_KEY_BYTES + bound.length) throw new KekError("bad_answer", "Azure Key Vault answered something that is not a data key of Purser's");
        if (!Buffer.from(bound).equals(inside.subarray(DATA_KEY_BYTES))) throw new KekError("context_mismatch", "the wrapped key was made for something else: refused");
        return checkDataKey("Azure Key Vault", inside.slice(0, DATA_KEY_BYTES));
      } finally { inside.fill(0); }
    },
  };
}
