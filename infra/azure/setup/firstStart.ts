// The one first start on Azure: node main.mjs init (cloud/node-host/main.ts), in a job, as the server's own user and with the
// keys the server will have. The server refuses it on a folder that holds anything of a host, so it works once.
// A first start that broke off after it made the host's own list (host.sqlite) is not done again and is no failure: the server
// itself goes on with it, runs the migrations that are left, or refuses the folder and says why.
// The keys are read here, from Key Vault with the server's identity, and handed to that one process: a job of Container Apps
// may fail to fill in a setting from Key Vault itself (github.com/microsoft/azure-container-apps/issues/1804, open on 29 Dec
// 2026), and then nothing could ever start. No value is written or said anywhere.
//
//   node first-start.mjs
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { managedIdentity, type TokenSource } from "../../../cloud/node-host/managedIdentity.js";
import { SECRETS } from "../../../cloud/node-host/settings.js";
import { vaultName } from "./makeSecrets.js";

/** The six keys, by their settings' names. Throws when one is not there or cannot be read. */
export async function keysFrom(o: { vault: string; token: TokenSource; fetch?: (url: string, init: RequestInit) => Promise<Response> }): Promise<Record<string, string>> {
  if (!/^https:\/\/[a-z0-9-]{3,24}\.vault\.azure\.net$/.test(o.vault)) throw new Error("the vault's address is not one of Azure's");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)), out: Record<string, string> = {};
  for (const name of Object.keys(SECRETS)) {
    const r = await call(`${o.vault}/secrets/${vaultName(name)}?api-version=7.4`, { redirect: "error", signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${await o.token.get()}` } });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`the vault answered ${r.status} for ${vaultName(name)}`); }
    const { value } = await r.json() as { value?: unknown };
    if (typeof value !== "string" || !value) throw new Error(`the vault has no value for ${vaultName(name)}`);
    out[name] = value;
  }
  return out;
}

/** The exit code of the job. `init` runs the server's own first start with the keys, and answers how it ended. */
export async function firstStart(o: { dataDir: string; keys: () => Promise<Record<string, string>>; init: (keys: Record<string, string>) => number }): Promise<number> {
  if (existsSync(join(o.dataDir, "ledgers/host.sqlite"))) {
    console.log(JSON.stringify({ event: "first_start_was_made", note: "the server goes on from here, or refuses the folder" }));
    return 0;
  }
  return o.init(await o.keys());
}

if (process.argv[1]?.endsWith("first-start.mjs")) {
  // This program's own; the server takes no setting it does not know.
  const { PURSER_VAULT: vault = "", PURSER_IDENTITY: clientId = "", ...env } = process.env;
  try {
    process.exit(await firstStart({
      dataDir: env.PURSER_DATA_DIR || "/data",
      keys: () => keysFrom({ vault, token: managedIdentity({ resource: "https://vault.azure.net", clientId }) }),
      // This image is root's; the files belong to the server's user.
      init: (keys) => spawnSync(process.execPath, ["/app/main.mjs", "init"], { env: { ...env, ...keys }, stdio: "inherit", uid: 65532, gid: 65532 }).status ?? 1,
    }));
  } catch (e) {
    console.log(JSON.stringify({ event: "first_start_refused", why: e instanceof Error ? e.message : "unknown" }));
    process.exit(1);
  }
}
