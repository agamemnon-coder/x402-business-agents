// Azure Key Vault as the tests see it: keys in an HSM (get, wrapkey, unwrapkey, over a real RSA key made here) and secrets
// (get, put, patch, versions), with the answers Microsoft documents. No network. Made-up vault, made-up keys.
import { constants, createHash, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, type KeyObject } from "node:crypto";

export const VAULT = "https://made-up-secrets.vault.azure.net", KEYS = "https://made-up-keys.vault.azure.net";
export const IDENTITY = "11111111-2222-4333-8444-555555555555";

interface FakeKey { pair: { publicKey: KeyObject; privateKey: KeyObject }; enabled: boolean; allowed: boolean; described: { kty?: string; n?: string; key_ops?: string[]; kid?: string; attributes?: object; release_policy?: object } }
/**
 * A key's address as Azure's management writes it, with the port: keyUriWithVersion in Microsoft's own examples for 2024-11-01
 * (Azure/azure-rest-api-specs, Microsoft.KeyVault, createKey.json and getKey.json, read 29 Dec 2026).
 */
export const asManagementWritesIt = (keyId: string): string => keyId.replace(".vault.azure.net/", ".vault.azure.net:443/");

interface FakeSecret { version: string; value: string; enabled: boolean; tags: Record<string, string> }

const made = new Map<number, FakeKey["pair"]>();
/** One pair per size and number for the whole file: making them is slow. */
const pairOf = (bits: number, n: number) => { const at = bits * 10 + n; if (!made.has(at)) made.set(at, generateKeyPairSync("rsa", { modulusLength: bits })); return made.get(at)!; };
const refused = (status: number, code: string, inner?: string) => Response.json({ error: { code, message: "the caller appid=made-up may not", ...(inner ? { innererror: { code: inner } } : {}) } }, { status });
const oaep = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" };

export class FakeAzureVault {
  readonly keys = new Map<string, FakeKey>();
  readonly secrets = new Map<string, FakeSecret[]>();
  readonly asked: { method: string; url: string; body: string; headers: Record<string, string>; redirect?: string }[] = [];
  /** Answers instead, when it answers at all. */
  instead: ((method: string, path: string) => Response | null) | null = null;
  readonly token = { forgot: 0, get: async () => "good", forget() { this.forgot++; } };

  /** Adds a version of a key; answers its address. */
  key(n = 1, bits = 3072, name = "settings-1"): string {
    const id = `${KEYS}/keys/${name}/${createHash("md5").update(`${bits}/${n}`).digest("hex")}`;
    this.keys.set(id, { pair: pairOf(bits, n), enabled: true, allowed: true, described: {} });
    return id;
  }
  put(name: string, value: string, tags: Record<string, string> = {}): string {
    const version = randomBytes(16).toString("hex");
    this.secrets.set(name, [...(this.secrets.get(name) ?? []), { version, value, enabled: true, tags }]);
    return version;
  }
  current(name: string): FakeSecret { return this.secrets.get(name)!.at(-1)!; }
  /** The operations asked for, as "GET", "wrapkey", "unwrapkey". */
  ops(): string[] { return this.asked.filter((a) => a.url.startsWith(`${KEYS}/`)).map((a) => /\/(wrapkey|unwrapkey)\?/.exec(a.url)?.[1] ?? a.method); }

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url), method = init.method ?? "GET", headers = init.headers as Record<string, string>, body = String(init.body ?? "");
    this.asked.push({ method, url, body, headers, ...(init.redirect ? { redirect: init.redirect } : {}) });
    const other = this.instead?.(method, u.pathname);
    if (other) return other;
    if (headers.authorization !== "Bearer good") return refused(401, "Unauthorized");
    if (u.origin === VAULT) return this.ofSecrets(method, u, body);
    const [, id, op] = /^(.*\/keys\/[^/]+\/[^/]+)(?:\/(wrapkey|unwrapkey))?$/.exec(u.origin + u.pathname) ?? [], k = this.keys.get(id ?? "");
    if (!k) return refused(404, "KeyNotFound");
    if (!k.allowed) return refused(403, "Forbidden", "ForbiddenByRbac");
    if (!op) {
      const { n } = k.pair.publicKey.export({ format: "jwk" }), { attributes, release_policy, ...key } = k.described;
      return Response.json({ key: { kid: id, kty: "RSA-HSM", key_ops: ["wrapKey", "unwrapKey"], n, e: "AQAB", ...key }, attributes: { enabled: k.enabled, exportable: false, hsmPlatform: "2", recoveryLevel: "CustomizedRecoverable", ...attributes }, ...(release_policy ? { release_policy } : {}) });
    }
    if (!k.enabled) return refused(403, "Forbidden", "KeyDisabled");
    const { alg, value } = JSON.parse(body) as { alg: string; value: string }, given = Buffer.from(value, "base64url");
    if (alg !== "RSA-OAEP-256") return refused(400, "BadParameter");
    try {
      const out = op === "wrapkey" ? publicEncrypt({ key: k.pair.publicKey, ...oaep }, given) : privateDecrypt({ key: k.pair.privateKey, ...oaep }, given);
      return Response.json({ kid: id, value: out.toString("base64url") });
    } catch { return refused(400, "BadParameter"); }
  };

  private ofSecrets(method: string, u: URL, body: string): Response {
    const [, , name = "", part] = u.pathname.split("/"), all = this.secrets.get(name);
    if (method === "PUT") {
      const { value, tags } = JSON.parse(body) as { value: string; tags?: Record<string, string> };
      return Response.json({ value, id: `${VAULT}/secrets/${name}/${this.put(name, value, tags)}` });
    }
    if (!all) return refused(404, "SecretNotFound");
    if (part === "versions") {
      // One at a time, and with the port, as the vault pages.
      const from = Number(u.searchParams.get("from") ?? 0), v = all[from]!;
      return Response.json({ value: [{ id: `${VAULT}/secrets/${name}/${v.version}`, attributes: { enabled: v.enabled } }], nextLink: from + 1 < all.length ? `${VAULT}:443/secrets/${name}/versions?api-version=2025-07-01&from=${from + 1}` : null });
    }
    const v = part ? all.find((s) => s.version === part)! : all.at(-1)!;
    if (method === "PATCH") { v.enabled = (JSON.parse(body) as { attributes: { enabled: boolean } }).attributes.enabled; return Response.json({ id: `${VAULT}/secrets/${name}/${v.version}` }); }
    return v.enabled ? Response.json({ value: v.value, id: `${VAULT}/secrets/${name}/${v.version}`, attributes: { enabled: true }, tags: v.tags }) : refused(403, "Forbidden", "SecretDisabled");
  }
}
