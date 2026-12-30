// The built server (cloud/node-host/main.ts) with keys that came wrapped by a key in an HSM (cloud/node-host/azure/vault.ts):
// its first start and its serving, and that it does not start when the vault does not open them. The vault and the managed
// identity are servers of the test's own on this machine. No network.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server as Http } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sealerFrom } from "../cloud/node-host/azure/vaultSecrets.js";
import { SECRETS } from "../cloud/node-host/settings.js";
import { makeSecrets } from "../infra/azure/setup/makeSecrets.js";
import { asManagementWritesIt, FakeAzureVault, IDENTITY, VAULT } from "./fakes/azureVault.js";
import { built, serve, SETTINGS, type Server } from "./support/nodeHttpHost.js";

const root = mkdtempSync(join(tmpdir(), "purser-vault-start-")), v = new FakeAzureVault(), keyId = v.key(), http: Http[] = [], started: Server[] = [];
// The address as the deployment hands it on.
const where = { PURSER_AZURE_VAULT_KEY: asManagementWritesIt(keyId), PURSER_AZURE_VAULT_IDENTITY: IDENTITY };
let app: string, env: Record<string, string>;
const listen = async (answer: (body: string) => Promise<Response>): Promise<string> => {
  const s = createServer((q, r) => { let b = ""; q.on("data", (x: Buffer) => { b += x.toString(); }); q.on("end", () => { void answer(b).then(async (a) => { r.writeHead(a.status); r.end(await a.text()); }); }); });
  http.push(s);
  await new Promise<void>((ok) => { s.listen(0, "127.0.0.1", ok); });
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
};
const run = async (data: string, more: Record<string, string | undefined> = {}, args: string[] = [], until: string | null = null) => {
  const s = await serve(app, join(root, data), { env: { ...env, ...more }, preload: [resolve("test/support/vaultStandIn.cjs")], args, until });
  started.push(s);
  return s;
};

beforeAll(async () => {
  ({ app } = await built(root));
  const standIn = await listen((b) => { const { url, ...init } = JSON.parse(b) as { url: string } & RequestInit; return v.fetch(url, init); });
  const identity = await listen(async () => Response.json({ access_token: "good", expires_on: 9_999_999_999 }));
  // The keys as the first start makes them: drawn, wrapped, and never kept in plain.
  const sealer = await sealerFrom(where, { token: v.token, fetch: v.fetch });
  v.instead = (m, p) => (m === "GET" && /^\/(?:secrets|deletedsecrets)$/.test(p) ? Response.json({ value: [], nextLink: null }) : null);
  await makeSecrets({ vault: VAULT, token: v.token, dataDir: root, fetch: v.fetch, sealer });
  v.instead = null;
  env = { ...where, IDENTITY_ENDPOINT: identity, IDENTITY_HEADER: "h", VAULT_STANDIN: standIn, ...Object.fromEntries(Object.keys(SECRETS).map((s) => [s, v.current(s.toLowerCase().replaceAll("_", "-")).value])) };
}, 120_000);
afterAll(() => { for (const s of started) s.child.kill("SIGKILL"); for (const s of http) s.close(); rmSync(root, { recursive: true, force: true }); });

it("makes its data folder and serves; the vault is asked once for the key and once for each of the six", async () => {
  expect([...v.secrets.values()].every(([s]) => s!.value.startsWith("azkv1.") && s!.tags["wrapped-by"] === keyId.slice(-32))).toBe(true);
  const first = await run("data", {}, ["init"]);
  expect([(await first.gone).code, first.events("vault_settings_opened").length], first.said).toEqual([0, 1]);
  v.asked.length = 0;
  const s = await run("data", {}, [], "node_host_ready");
  expect(v.ops()).toEqual(["GET", ...Object.keys(SECRETS).map(() => "unwrapkey")]);
  expect((await s.ask("/-/ready")).status).toBe(200);
  expect(s.said).not.toContain("azkv1.");
  s.child.kill("SIGTERM");
  expect((await s.gone).code).toBe(0);
}, 120_000);

it("a disabled version, a plain key beside it, half of the settings, or a wrapped key without them: it ends, opens no file and says why, without a value", async () => {
  const k = v.keys.get(keyId)!;
  k.enabled = false;
  const closed = await run("none", {}, ["init"]);
  expect((await closed.gone).code).toBe(1);
  expect(closed.said).toContain("this version of it is disabled");
  k.enabled = true;
  for (const [more, why] of [[{ OAUTH_TOKEN_KEY: SETTINGS.OAUTH_TOKEN_KEY }, "OAUTH_TOKEN_KEY came in plain"], [{ PURSER_AZURE_VAULT_IDENTITY: undefined }, "PURSER_AZURE_VAULT_IDENTITY is not"], [{ PURSER_AZURE_VAULT_KEY: undefined, PURSER_AZURE_VAULT_IDENTITY: undefined }, "SESSION_SECRET came wrapped"]] as const) {
    const s = await run("none", more, ["init"]);
    expect([(await s.gone).code, s.said.includes(why)], s.said).toEqual([2, true]);
    expect(s.said).not.toMatch(/azkv1\.|AgICAg/);
  }
  expect(existsSync(join(root, "none"))).toBe(false);
}, 120_000);
