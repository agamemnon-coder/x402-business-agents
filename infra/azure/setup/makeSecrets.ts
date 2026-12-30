// Makes this deployment's own keys, once, inside Azure: a job of its own identity (infra/azure/jobs.bicep) draws each of the
// six keys the server does not start without (cloud/node-host/settings.ts SECRETS) and puts it in Key Vault. So no key was
// ever anywhere else: not in GitHub, not in a log, not on anybody's machine, and none is a copy of a live one.
//
// It never replaces one. Key Vault takes a second value for a name without a word, and a new OAUTH_TOKEN_KEY or checkpoint
// key would make everything written before it unreadable. So it only adds what is not there, and it stops, with nothing made, when
//   - the data folder was made already and a key is missing: that key was here, and another one does not open the data;
//   - a key of that name was deleted and can still be brought back (az keyvault secret recover);
//   - the vault says anything else than expected.
// It lists names and never asks for a value. Its output is names only.
//
//   node make-secrets.mjs <the data folder>
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { sealerFrom } from "../../../cloud/node-host/azure/vaultSecrets.js";
import { managedIdentity, type TokenSource } from "../../../cloud/node-host/managedIdentity.js";
import { SECRETS } from "../../../cloud/node-host/settings.js";

/** A key's name in the vault, which takes no underscore. */
export const vaultName = (setting: string): string => setting.toLowerCase().replaceAll("_", "-");

export interface VaultOptions { vault: string; token: TokenSource; dataDir: string; fetch?: (url: string, init: RequestInit) => Promise<Response>; draw?: () => Buffer; sealer?: Awaited<ReturnType<typeof sealerFrom>> }
interface Item { id?: unknown; recoveryId?: unknown }

const API = "api-version=7.4";

/** Answers the names it made and the names that were there. Throws, before it made any, when it may not. */
export async function makeSecrets(o: VaultOptions): Promise<{ made: string[]; kept: string[] }> {
  if (!/^https:\/\/[a-z0-9-]{3,24}\.vault\.azure\.net$/.test(o.vault)) throw new Error("the vault's address is not one of Azure's");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const ask = async (url: string, init: RequestInit = {}): Promise<{ value?: Item[]; nextLink?: string | null }> => {
    // A next page is only ever this vault's (it writes its own address with :443).
    if (new URL(url).origin !== o.vault) throw new Error("the vault pointed somewhere else");
    const r = await call(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${await o.token.get()}`, "content-type": "application/json" } });
    // What it answers to a new key holds that key: it is read by nobody.
    if (!r.ok) { await r.body?.cancel(); throw new Error(`the vault answered ${r.status}`); }
    if (init.method) { await r.body?.cancel(); return {}; }
    return await r.json() as { value?: Item[]; nextLink?: string | null };
  };
  const names = async (what: string): Promise<string[]> => {
    const out: string[] = [];
    for (let url: string | null | undefined = `${o.vault}/${what}?${API}`; url;) {
      const page: { value?: Item[]; nextLink?: string | null } = await ask(url);
      if (!Array.isArray(page.value)) throw new Error("the vault's list could not be read");
      for (const i of page.value) out.push(String(i.id ?? i.recoveryId));
      url = page.nextLink;
    }
    return out;
  };
  const nameOf = (id: string): string => /\/(?:secrets|deletedsecrets)\/([^/]+)/.exec(id)?.[1] ?? "";

  const wanted = Object.keys(SECRETS).map(vaultName);
  const there = new Set((await names("secrets")).map(nameOf)), deleted = new Set((await names("deletedsecrets")).map(nameOf));
  const missing = wanted.filter((n) => !there.has(n));
  if (!missing.length) return { made: [], kept: wanted };
  const back = missing.filter((n) => deleted.has(n));
  if (back.length) throw new Error(`deleted and to be brought back, not made anew: ${back.join(", ")}; nothing was made`);
  if (["ledgers", "files"].some((f) => existsSync(join(o.dataDir, f)))) throw new Error(`there is data already, and its keys are gone from the vault: ${missing.join(", ")}; nothing was made`);

  for (const n of missing) {
    const drawn = (o.draw ?? (() => randomBytes(32)))().toString("base64"), setting = Object.keys(SECRETS).find((s) => vaultName(s) === n)!;
    // With a key in the HSM named, it is wrapped here and never kept in plain anywhere (cloud/node-host/azure/vault.ts).
    const kept = o.sealer ? { value: await o.sealer.seal(setting, drawn), tags: o.sealer.tags, contentType: "a key of the server's, wrapped" } : { value: drawn, contentType: "32 random bytes, base64" };
    await ask(`${o.vault}/secrets/${n}?${API}`, { method: "PUT", body: JSON.stringify(kept) });
    if ((await names(`secrets/${n}/versions`)).length !== 1) throw new Error(`${n} was made by someone else at the same moment; look at it before anything starts`);
  }
  return { made: missing, kept: wanted.filter((n) => there.has(n)) };
}

if (process.argv[1]?.endsWith("make-secrets.mjs")) {
  const env = process.env, dataDir = process.argv[2];
  if (!dataDir) { process.stderr.write("node make-secrets.mjs <the data folder>\n"); process.exit(2); }
  try {
    const r = await makeSecrets({ vault: env.PURSER_VAULT ?? "", dataDir, sealer: await sealerFrom(env), token: managedIdentity({ resource: "https://vault.azure.net", clientId: env.PURSER_IDENTITY ?? "" }) });
    console.log(JSON.stringify({ event: "secrets", ...r }));
  } catch (e) {
    console.log(JSON.stringify({ event: "secrets_refused", why: e instanceof Error ? e.message : "unknown" }));
    process.exit(1);
  }
}
