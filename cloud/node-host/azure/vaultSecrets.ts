// The server's keys as they lie in the sandbox's vault of secrets (infra/azure/setup/makeSecrets.ts), wrapped by the key in the
// HSM (./vault.ts). A program for a job of the setup identity inside Azure, since nobody outside that network reaches either
// vault; no value is ever in its output.
//
//   node wrap-secrets.mjs         each of the six secrets is opened (plain, or wrapped by the version before) and put back as a
//                                 new version of itself, wrapped by the key named now. All six are opened, wrapped and
//                                 opened again before the first is written. It never makes a key and never changes one
//   node wrap-secrets.mjs close   after the server runs on those: every earlier version of the six is disabled, the plain ones
//                                 among them. Refused while one of the six does not open with the key named now, or an
//                                 earlier version is not known to hold the same key: a server may still need that one
//   node wrap-secrets.mjs undo    the way back: the six in plain again, as new versions
//
//   PURSER_VAULT                      the vault of secrets
//   PURSER_AZURE_VAULT_KEY            the key that wraps, with its version
//   PURSER_AZURE_VAULT_KEY_PREVIOUS   only in a rotation: the version that wrapped them until now
//   PURSER_AZURE_VAULT_IDENTITY       the setup identity's client id
//
// A server is given each secret by its version, so what is written here changes nothing until a deployment. A new version
// carries, as tags, which versions before it hold the same key ("same-key-as") and what wrapped it ("wrapped-by"), so that the
// deployment can tell a key that was wrapped again from one that was replaced (infra/azure/deploy.sh, key_versions).
import { z } from "zod";
import type { Kek } from "../../../src/crypto/kek/kek.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SECRETS } from "../settings.js";
import { isWrapped, openSetting, sealSetting, vaultKek, vaultSettings, versionIn, versionOf, type VaultParts } from "./vault.js";

/** A key's name in the vault, as infra/azure/setup/makeSecrets.ts has it. */
const secretName = (setting: string): string => setting.toLowerCase().replaceAll("_", "-");
const API = "api-version=2025-07-01", PLAIN = /^[A-Za-z0-9+/]{43}=$/;

const Secret = z.object({ value: z.string().min(1).max(25_600), id: z.string().max(500), tags: z.record(z.string(), z.string()).nullish() });
const Versions = z.object({ value: z.array(z.object({ id: z.string().max(500), attributes: z.object({ enabled: z.boolean() }) })).max(100), nextLink: z.string().max(4_000).nullish() });

export interface SecretsOptions extends VaultParts {
  /** https://<vault>.vault.azure.net: the vault the secrets lie in, not the one with the key. */
  vault: string;
  token: TokenSource;
  keyId: string;
  /** The version that wrapped them until now, in a rotation. */
  previousKeyId?: string;
}

function secretsOf(o: SecretsOptions) {
  if (!/^https:\/\/[a-z0-9-]{3,24}\.vault\.azure\.net$/.test(o.vault)) throw new Error("the vault's address is not one of Azure's");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const ask = async (what: string, url: string, init: RequestInit = {}): Promise<unknown> => {
    if (new URL(url).origin !== o.vault) throw new Error("the vault pointed somewhere else");
    const r = await call(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${await o.token.get()}`, "content-type": "application/json" } });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`the vault answered ${r.status} for ${what}`); }
    // Not JSON's own words: they repeat a part of what could not be read, which can be a key.
    try { return await r.json(); } catch { throw new Error(`the vault's answer for ${what} could not be read`); }
  };
  const versionFrom = (name: string, id: string): string => {
    const v = new RegExp(`^${o.vault.replaceAll(".", "\\.")}(?::443)?/secrets/${name}/([0-9a-f]{32})$`).exec(id)?.[1];
    if (!v) throw new Error(`the vault answered for something else than ${name}`);
    return v;
  };
  return {
    current: async (name: string) => {
      const r = Secret.safeParse(await ask(name, `${o.vault}/secrets/${name}?${API}`));
      if (!r.success) throw new Error(`the vault's answer for ${name} is no secret`);
      return { value: r.data.value, version: versionFrom(name, r.data.id), tags: r.data.tags ?? {} };
    },
    put: async (name: string, body: object) => { await ask(name, `${o.vault}/secrets/${name}?${API}`, { method: "PUT", body: JSON.stringify(body) }); },
    disable: async (name: string, version: string) => { await ask(name, `${o.vault}/secrets/${name}/${version}?${API}`, { method: "PATCH", body: JSON.stringify({ attributes: { enabled: false } }) }); },
    versions: async (name: string) => {
      const out: { version: string; enabled: boolean }[] = [];
      for (let url: string | null | undefined = `${o.vault}/secrets/${name}/versions?${API}`; url;) {
        const page = Versions.safeParse(await ask(name, url));
        if (!page.success) throw new Error(`the vault's list of ${name} could not be read`);
        for (const v of page.data.value) out.push({ version: versionFrom(name, v.id), enabled: v.attributes.enabled });
        url = page.data.nextLink;
      }
      return out;
    },
  };
}

const kekOf = (o: SecretsOptions, keyId: string) => vaultKek({ keyId, identity: "" }, o);

/** Wrapped, and opened again before anybody relies on it. */
async function sealedAndTried(kek: Kek, setting: string, value: string): Promise<string> {
  const wrapped = await sealSetting(kek, setting, value);
  if (await openSetting(kek, setting, wrapped) !== value) throw new Error(`${setting} did not open to the same value again`);
  return wrapped;
}

/**
 * For makeSecrets, so that a new key is never kept in plain: wraps what was drawn and opens it again before it is handed over.
 * The tags say by which version, for the deployment. Null when no key is named.
 */
export async function sealerFrom(env: Record<string, string | undefined>, parts: VaultParts = {}): Promise<{ seal: (setting: string, value: string) => Promise<string>; tags: Record<string, string> } | null> {
  const s = vaultSettings(env);
  if (!s) return null;
  const kek = await vaultKek(s, parts);
  return {
    tags: { "wrapped-by": versionIn(s.keyId) },
    seal: (setting, value) => sealedAndTried(kek, setting, value),
  };
}

type Secrets = ReturnType<typeof secretsOf>;
type Current = Awaited<ReturnType<Secrets["current"]>>;
interface Next { name: string; had: Current; value: string; tags?: Record<string, string> }

/** The versions before this one that hold the same key, by its own tag. */
const sameKey = (had: Current): string[] => (had.tags["same-key-as"] ?? "").split(",").filter((v) => /^[0-9a-f]{32}$/.test(v));

/** Writes them as new versions, each with the versions before it that hold the same key. */
async function putAgain(secrets: Secrets, next: Next[], contentType: string): Promise<string[]> {
  for (const { name, had, value, tags } of next) {
    // At most seven, in the 256 characters a tag has: as many changes without a deployment in between.
    const same = [had.version, ...sameKey(had)].slice(0, 7).join(",");
    await secrets.put(name, { value, tags: { "same-key-as": same, ...tags }, contentType });
    if ((await secrets.current(name)).value !== value) throw new Error(`${name} was written by someone else at the same moment; look at it before anything is deployed`);
  }
  return next.map((n) => n.name);
}

/** Wraps the six again; answers the names it wrote and the names that were so already. Throws before it wrote any when one cannot be. */
export async function wrapSecrets(o: SecretsOptions): Promise<{ wrapped: string[]; kept: string[] }> {
  const secrets = secretsOf(o), kek = await kekOf(o, o.keyId), before = o.previousKeyId ? await kekOf(o, o.previousKeyId) : null;
  const kept: string[] = [], next: Next[] = [];
  for (const setting of Object.keys(SECRETS)) {
    const name = secretName(setting), had = await secrets.current(name);
    let value: string;
    if (!isWrapped(had.value)) value = had.value;
    else if (versionOf(had.value) === versionIn(o.keyId)) { await openSetting(kek, setting, had.value); kept.push(name); continue; }
    else if (before) value = await openSetting(before, setting, had.value);
    else throw new Error(`${name} was wrapped by another version of the key; name that one too (PURSER_AZURE_VAULT_KEY_PREVIOUS)`);
    if (!PLAIN.test(value)) throw new Error(`${name} holds no key of the server's`);
    next.push({ name, had, value: await sealedAndTried(kek, setting, value), tags: { "wrapped-by": versionIn(o.keyId) } });
  }
  return { wrapped: await putAgain(secrets, next, "a key of the server's, wrapped (cloud/node-host/azure/vault.ts)"), kept };
}

/** The way back: the six in plain again, as new versions. Throws before it wrote any when one does not open. */
export async function unwrapSecrets(o: SecretsOptions): Promise<{ unwrapped: string[] }> {
  const secrets = secretsOf(o), kek = await kekOf(o, o.keyId), next: Next[] = [];
  for (const setting of Object.keys(SECRETS)) {
    const name = secretName(setting), had = await secrets.current(name);
    if (isWrapped(had.value)) next.push({ name, had, value: await openSetting(kek, setting, had.value) });
  }
  return { unwrapped: await putAgain(secrets, next, "32 random bytes, base64") };
}

/** Disables what came before the wrapped ones; answers how many versions of each. */
export async function closeEarlier(o: SecretsOptions): Promise<Record<string, number>> {
  const secrets = secretsOf(o), kek = await kekOf(o, o.keyId), todo = new Map<string, string[]>();
  for (const setting of Object.keys(SECRETS)) {
    const name = secretName(setting), had = await secrets.current(name);
    if (!isWrapped(had.value)) throw new Error(`${name} is in plain still: nothing was disabled`);
    await openSetting(kek, setting, had.value);
    const earlier = (await secrets.versions(name)).filter((v) => v.enabled && v.version !== had.version).map((v) => v.version);
    // Somebody put another value there once. The server may run on the one from before that, and its data is written with it.
    if (!earlier.every((v) => sameKey(had).includes(v))) throw new Error(`${name} has an earlier version that is not known to hold the same key: look at it; nothing was disabled`);
    todo.set(name, earlier);
  }
  const closed: Record<string, number> = {};
  for (const [name, earlier] of todo) {
    for (const version of earlier) await secrets.disable(name, version);
    closed[name] = earlier.length;
  }
  return closed;
}

if (process.argv[1]?.endsWith("wrap-secrets.mjs")) {
  const env = process.env, what = process.argv[2] ?? "wrap";
  const does: Record<string, (o: SecretsOptions) => Promise<object>> = { wrap: wrapSecrets, close: async (o) => ({ closed: await closeEarlier(o) }), undo: unwrapSecrets };
  try {
    const s = vaultSettings(env), act = Object.hasOwn(does, what) ? does[what] : undefined;
    if (!s || !act || process.argv.length > 3) throw new Error("node wrap-secrets.mjs [close | undo], with PURSER_VAULT, PURSER_AZURE_VAULT_KEY and PURSER_AZURE_VAULT_IDENTITY set");
    const previous = env.PURSER_AZURE_VAULT_KEY_PREVIOUS?.trim();
    const done = await act({ vault: env.PURSER_VAULT ?? "", keyId: s.keyId, token: managedIdentity({ resource: "https://vault.azure.net", clientId: s.identity }), ...(previous ? { previousKeyId: previous } : {}) });
    console.log(JSON.stringify({ event: "wrap_secrets", what, ...done }));
  } catch (e) {
    console.log(JSON.stringify({ event: "wrap_secrets_refused", what, why: e instanceof Error ? e.message : "unknown" }));
    process.exit(1);
  }
}
