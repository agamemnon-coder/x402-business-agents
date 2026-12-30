// The Node server's own keys as they come from Azure: wrapped by a key that lives in an HSM of Azure Key Vault and never
// leaves it (../../../src/crypto/kek/azureVaultKek.ts). Whoever reads the container's settings, or the secrets they are kept
// as, then reads "azkv1.…" and no key (a version kept in plain before the wrapping stays what it is). To open one it takes the server's own identity at the vault, which writes down each use.
// infra/azure/services/vault.md; the Worker's own way for AWS and Google is ../../src/wrappedEnv.ts, which is not used here.
//
//   PURSER_AZURE_VAULT_KEY        the key, with its version: https://<vault>.vault.azure.net/keys/<name>/<version>
//   PURSER_AZURE_VAULT_IDENTITY   the client id of the managed identity that may unwrap with it
//
// Neither set: off, and a wrapped value is refused. One of the two: refused. Both: every key of the server's comes wrapped by
// exactly that version, or nothing starts. A plain one is refused and not used, so an attacker or a mistake cannot take the
// wrapping away one setting at a time. There is no way from here back to a plain value.
//
// The vault is asked once, before the lease and before any file is opened: what the key is, then to open each setting.
//   it does not answer      asked again for a minute; then the process ends (exit 1) and the platform starts it again
//   the version is disabled, or the right to use it is gone
//                           the process ends at once. A server that runs has its keys in memory and does not notice: stop it too
//   the key is rotated      nothing changes: old and new versions both open what they wrapped. The change comes with a
//                           deployment that brings settings wrapped by the new version and its address (./vaultSecrets.ts)
import { azureKeyProblem, azureVaultKek, AZURE_KEY_ID, type AzureVaultKekOptions } from "../../../src/crypto/kek/azureVaultKek.js";
import { KekError, type Kek } from "../../../src/crypto/kek/kek.js";
import { fromB64, toB64u } from "../../src/crypto.js";
import { logEvent } from "../../src/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SECRETS, SettingsRefusedHere } from "../settings.js";

type Env = Record<string, string | undefined>;
const KEY = "PURSER_AZURE_VAULT_KEY", IDENTITY = "PURSER_AZURE_VAULT_IDENTITY";

/** The settings that are keys: the six the server needs, and the one before or after each while it is changed. */
export const WRAPPED_HERE: readonly string[] = [...Object.keys(SECRETS), "SESSION_SECRET_PREVIOUS", "OAUTH_TOKEN_KEY_PREVIOUS", "OAUTH_TOKEN_KEY_NEXT",
  "PURSER_DEK_PQ_KEY_PREVIOUS", "PURSER_DEK_PQ_KEY_NEXT", "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS", "PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS"];

/** Nothing starts: the vault did not open the settings. The words name settings and what the vault said, never a value. */
export class VaultClosed extends Error {}

const PREFIX = "azkv1.";
const FORM = /^azkv1\.([0-9a-f]{32})\.([A-Za-z0-9_-]{512,700})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,4000})$/;
export const isWrapped = (value: string): boolean => value.startsWith(PREFIX);
/** The version of the key a value names as the one that wrapped it. */
export const versionOf = (value: string): string | null => FORM.exec(value)?.[1] ?? null;
export const versionIn = (keyId: string): string => keyId.slice(keyId.lastIndexOf("/") + 1);

const unB64u = (s: string) => fromB64(s.replace(/-/g, "+").replace(/_/g, "/"));
const contextOf = (setting: string) => ({ tenantId: `platform:${setting}`, purpose: "setting" });
const aadOf = (setting: string, version: string) => new TextEncoder().encode(`purser.setting/v1|azure|${version}|${setting}`);

/**
 * A key's address as the vault itself writes it, or null when it is none. Azure's management writes the same address with the
 * port in it (keyUriWithVersion in Microsoft's examples for 2024-11-01: https://<vault>.vault.azure.net:443/keys/...), and that
 * is where the setting comes from (infra/azure/services/vault.bicep). The one place where the port is taken off: from here on
 * there is one way to write a key, and an answer of the vault must name exactly that.
 */
export function vaultKeyAddress(given: string): string | null {
  const keyId = given.trim().replace(/^(https:\/\/[a-z0-9-]+\.vault\.azure\.net):443\//, "$1/");
  return AZURE_KEY_ID.test(keyId) ? keyId : null;
}

export interface VaultSettings { keyId: string; identity: string }

/** What says where the key is, or null when neither setting is there. Throws a SettingsRefusedHere when they are half set or wrong. */
export function vaultSettings(env: Env): VaultSettings | null {
  const given = env[KEY]?.trim() ?? "", keyId = vaultKeyAddress(given), identity = env[IDENTITY]?.trim() ?? "", problems: string[] = [];
  if (!given && !identity) return null;
  if (!given) problems.push(`${IDENTITY} is set and ${KEY} is not: they go together`);
  else if (!keyId) problems.push(`${KEY} is not a key's whole address with its version (https://<vault>.vault.azure.net/keys/<name>/<version>)`);
  if (!identity) problems.push(`${KEY} is set and ${IDENTITY} is not: they go together`);
  else if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(identity)) problems.push(`${IDENTITY} is not the client id of a managed identity`);
  if (problems.length || !keyId) throw new SettingsRefusedHere(problems);
  return { keyId, identity };
}

/** One setting's value, wrapped: a data key of its own, wrapped in the HSM, and the value under it (AES-256-GCM). */
export async function sealSetting(kek: Kek, setting: string, value: string): Promise<string> {
  if (!value || isWrapped(value)) throw new VaultClosed(`${setting} is empty or wrapped already`);
  const version = versionIn(kek.keyRef), dk = await kek.generateDataKey(contextOf(setting)), iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const key = await crypto.subtle.importKey("raw", dk.plaintext as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["encrypt"]);
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aadOf(setting, version) }, key, new TextEncoder().encode(value));
    return `${PREFIX}${version}.${toB64u(dk.wrapped)}.${toB64u(iv)}.${toB64u(new Uint8Array(ct))}`;
  } finally { dk.plaintext.fill(0); }
}

export async function openSetting(kek: Kek, setting: string, wrapped: string): Promise<string> {
  const m = FORM.exec(wrapped), version = versionIn(kek.keyRef);
  if (!m) throw new VaultClosed(`${setting} is not a wrapped setting this version reads`);
  if (m[1] !== version) throw new VaultClosed(`${setting} was wrapped by another version of the key than the one named here`);
  const dk = await kek.unwrap(unB64u(m[2]!), contextOf(setting));
  try {
    const key = await crypto.subtle.importKey("raw", dk as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["decrypt"]);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unB64u(m[3]!), additionalData: aadOf(setting, version) }, key, unB64u(m[4]!)));
  } catch { throw new VaultClosed(`${setting} does not open: it was changed, or wrapped for another setting`); } finally { dk.fill(0); }
}

export interface VaultParts {
  token?: TokenSource;
  fetch?: AzureVaultKekOptions["fetch"];
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

/** How long a vault that does not answer is asked again. */
const PATIENCE_MS = 60_000;

/**
 * The key, once the vault has said that it may hold Purser's settings. Each question to it is asked again while it does not
 * answer or is too busy, a minute in all from now on; whatever else it says ends it at once.
 */
export async function vaultKek(s: VaultSettings, parts: VaultParts = {}): Promise<Kek> {
  const now = parts.now ?? Date.now, wait = parts.wait ?? ((ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); })), until = now() + PATIENCE_MS;
  const patient = async <T>(ask: () => Promise<T>): Promise<T> => {
    for (let ms = 1_000; ; ms = Math.min(ms * 2, 8_000)) {
      try { return await ask(); } catch (e) {
        if (!(e instanceof KekError) || e.code !== "provider_error" || now() + ms >= until) throw e;
        logEvent("warn", "vault_asked_again", { why: e.message, in_ms: ms });
      }
      await wait(ms);
    }
  };
  const o = { keyId: s.keyId, token: parts.token ?? identityOf(s), ...(parts.fetch ? { fetch: parts.fetch } : {}) };
  const kek = azureVaultKek(o), wrong = await patient(() => azureKeyProblem(o));
  if (wrong) throw new VaultClosed(`the key in Azure Key Vault may not hold the server's settings: ${wrong}`);
  return { ...kek, generateDataKey: (ctx) => patient(() => kek.generateDataKey(ctx)), unwrap: (wrapped, ctx) => patient(() => kek.unwrap(wrapped, ctx)) };
}

function identityOf(s: VaultSettings): TokenSource {
  try { return managedIdentity({ resource: "https://vault.azure.net", clientId: s.identity }); } catch (e) {
    throw new SettingsRefusedHere([`${KEY} is set, and ${e instanceof Error ? e.message : "there is no managed identity"}`]);
  }
}

/**
 * The environment with the wrapped keys opened, for ./../settings.ts readSettings; the very same object when no vault is named
 * and nothing is wrapped. Throws a SettingsRefusedHere for a mistake in the settings, before anybody is asked, and a
 * VaultClosed when the vault did not open them. The environment it was given is not changed.
 */
export async function openVaultSettings(env: Env, parts: VaultParts = {}): Promise<Env> {
  const s = vaultSettings(env), at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [];
  const wrapped = Object.keys(env).sort().filter((n) => isWrapped(at(n)));
  if (!s) {
    if (wrapped.length) throw new SettingsRefusedHere(wrapped.map((n) => `${n} came wrapped, and ${KEY} does not say by which key`));
    return env;
  }
  for (const n of wrapped) {
    if (!WRAPPED_HERE.includes(n)) problems.push(`${n} came wrapped, and only the server's own keys do`);
    else if (versionOf(at(n)) === null) problems.push(`${n} is not a wrapped setting this version reads`);
    else if (versionOf(at(n)) !== versionIn(s.keyId)) problems.push(`${n} was wrapped by another version of the key than ${KEY} names`);
  }
  const set = WRAPPED_HERE.filter((n) => at(n));
  for (const n of set) if (!wrapped.includes(n)) problems.push(`${n} came in plain, and ${KEY} is set: a key of the server's comes wrapped, or not at all`);
  if (problems.length) throw new SettingsRefusedHere(problems);

  const out: Env = { ...env };
  delete out[KEY]; delete out[IDENTITY];
  // None there at all: readSettings names the ones that are missing.
  if (!set.length) return out;
  try {
    const kek = await vaultKek(s, parts);
    for (const n of set) out[n] = await openSetting(kek, n, at(n));
  } catch (e) {
    if (e instanceof VaultClosed || e instanceof SettingsRefusedHere) throw e;
    throw new VaultClosed(`Azure Key Vault did not open the server's settings: ${e instanceof KekError ? `${e.message} (${e.code})` : e instanceof Error ? e.name : "unknown"}`);
  }
  logEvent("info", "vault_settings_opened", { count: set.length });
  return out;
}
