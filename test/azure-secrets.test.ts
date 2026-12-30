// The keys of the Azure sandbox (infra/azure/setup/makeSecrets.ts): made once inside Azure, never replaced, never said.
// Key Vault is a stand-in; no network.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readSettings, SECRETS } from "../cloud/node-host/settings.js";
import { firstStart, keysFrom } from "../infra/azure/setup/firstStart.js";
import { makeSecrets, vaultName } from "../infra/azure/setup/makeSecrets.js";

const root = mkdtempSync(join(tmpdir(), "purser-azure-secrets-"));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
const VAULT = "https://made-up-vault.vault.azure.net";
const NAMES = Object.keys(SECRETS).map(vaultName);
const token = { get: async () => "good", forget: () => undefined };

class Vault {
  readonly versions = new Map<string, string[]>();
  readonly deleted = new Set<string>();
  readonly asked: string[] = [];
  /** Answers this once, instead. */
  instead: ((method: string, path: string) => Response | null) | null = null;
  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url), method = init.method ?? "GET", name = u.pathname.split("/")[2] ?? "";
    this.asked.push(`${method} ${u.pathname}`);
    const other = this.instead?.(method, u.pathname);
    if (other) return other;
    if ((init.headers as Record<string, string>).authorization !== "Bearer good") return new Response("{}", { status: 401 });
    if (method === "GET" && /^\/secrets\/[^/]+$/.test(u.pathname)) return this.versions.has(name) ? Response.json({ value: this.versions.get(name)!.at(-1) }) : new Response("{}", { status: 404 });
    if (method === "PUT") {
      const { value } = JSON.parse(init.body as string) as { value: string };
      this.versions.set(name, [...(this.versions.get(name) ?? []), value]);
      return Response.json({ value, id: `${VAULT}/secrets/${name}/v` });
    }
    const list = (ids: string[]) => Response.json({ value: ids.map((id) => ({ id })), nextLink: null });
    if (u.pathname.endsWith("/versions")) return list((this.versions.get(name) ?? []).map((_v, i) => `${VAULT}/secrets/${name}/${i}`));
    if (u.pathname === "/deletedsecrets") return list([...this.deleted].map((n) => `${VAULT}/secrets/${n}`));
    // Two at a time, as the vault pages.
    const all = [...this.versions.keys()], from = Number(u.searchParams.get("from") ?? 0);
    return Response.json({ value: all.slice(from, from + 2).map((n) => ({ id: `${VAULT}/secrets/${n}` })), nextLink: from + 2 < all.length ? `${VAULT}:443/secrets?api-version=7.4&from=${from + 2}` : null });
  };
}
let n = 0;
const empty = (): string => { const d = join(root, `d${++n}`); mkdirSync(d); return d; };
const run = (v: Vault, dataDir = empty(), more = {}) => makeSecrets({ vault: VAULT, token, dataDir, fetch: v.fetch, ...more });

describe("the Azure sandbox's own keys", () => {
  it("each is drawn new, 32 bytes, different, as the server wants them; only names come out", async () => {
    const v = new Vault(), said = await run(v);
    expect(said).toEqual({ made: NAMES, kept: [] });
    const env = Object.fromEntries(Object.keys(SECRETS).map((s) => [s, v.versions.get(vaultName(s))![0]!]));
    expect(readSettings({ ...env, ORIGIN: "https://purser.example.test", RP_ID: "purser.example.test", PURSER_HOST_IN_EU: "yes", PURSER_TRUSTED_PROXIES: "10.80.0.0/26" }).worker).toMatchObject(env);
    for (const value of Object.values(env)) expect(JSON.stringify(said)).not.toContain(value);
  });

  it("a second run changes nothing and asks for no value", async () => {
    const v = new Vault();
    await run(v);
    const before = JSON.stringify([...v.versions]);
    v.asked.length = 0;
    expect(await run(v)).toEqual({ made: [], kept: NAMES });
    expect(JSON.stringify([...v.versions])).toBe(before);
    expect(v.asked.every((a) => /^GET \/(?:secrets|deletedsecrets)$/.test(a)), v.asked.join()).toBe(true);
  });

  it("a run that broke off halfway is finished, and what it made is kept", async () => {
    const v = new Vault();
    let puts = 0;
    v.instead = (m) => (m === "PUT" && ++puts > 3 ? new Response("{}", { status: 503 }) : null);
    await expect(run(v)).rejects.toThrow("the vault answered 503");
    v.instead = null;
    const half = new Map(v.versions);
    expect(await run(v)).toEqual({ made: NAMES.slice(3), kept: NAMES.slice(0, 3) });
    for (const [name, had] of half) expect(v.versions.get(name)).toEqual(had);
  });

  it.each(["ledgers", "files"])("a key is gone and there are %s: refused, nothing is made", async (folder) => {
    const v = new Vault(), dir = empty();
    await run(v);
    v.versions.delete("oauth-token-key");
    mkdirSync(join(dir, folder));
    await expect(run(v, dir)).rejects.toThrow("its keys are gone from the vault: oauth-token-key; nothing was made");
    expect(v.versions.has("oauth-token-key")).toBe(false);
  });

  it("a deleted key is to be brought back, not made anew", async () => {
    const v = new Vault();
    v.deleted.add("purser-cloud-checkpoint-key");
    await expect(run(v)).rejects.toThrow("to be brought back, not made anew: purser-cloud-checkpoint-key");
    expect(v.versions.size).toBe(0);
  });

  it("a vault that refuses, answers something else or points elsewhere: nothing is made", async () => {
    for (const [answer, why] of [
      [() => new Response("{}", { status: 403 }), "the vault answered 403"],
      [() => Response.json({}), "list could not be read"],
      [() => Response.json({ value: [], nextLink: "https://example.test/secrets?x" }), "pointed somewhere else"],
    ] as const) {
      const v = new Vault();
      v.instead = answer;
      await expect(run(v)).rejects.toThrow(why);
      expect(v.asked.some((a) => a.startsWith("PUT"))).toBe(false);
    }
    await expect(makeSecrets({ vault: "https://example.test", token, dataDir: empty() })).rejects.toThrow("not one of Azure's");
  });

  it("someone else put one there at the same moment: it stops and says so", async () => {
    const v = new Vault();
    v.instead = (m, p) => { if (m === "PUT") v.versions.set(p.split("/")[2]!, ["another"]); return null; };
    await expect(run(v)).rejects.toThrow("made by someone else at the same moment");
  });
});

describe("the first start's keys", () => {
  it("are the vault's, by the names the server knows; one that is missing stops it, by name", async () => {
    const v = new Vault();
    await run(v);
    const keys = await keysFrom({ vault: VAULT, token, fetch: v.fetch });
    expect(keys).toEqual(Object.fromEntries(Object.keys(SECRETS).map((s) => [s, v.versions.get(vaultName(s))![0]])));
    v.versions.delete("session-secret");
    await expect(keysFrom({ vault: VAULT, token, fetch: v.fetch })).rejects.toThrow("the vault answered 404 for session-secret");
  });
});

describe("the first start", () => {
  it("hands the keys to the server's own; one that broke off after the host's list was made is left to the server, and is no failure", async () => {
    const dir = empty(), did: string[] = [];
    const go = (code: number) => firstStart({ dataDir: dir, keys: async () => { did.push("keys"); return { A: "k" }; }, init: (k) => { did.push(`init ${k.A}`); return code; } });
    expect([await go(0), await go(1), did]).toEqual([0, 1, ["keys", "init k", "keys", "init k"]]);
    // Something else of a host is there and not its list: the server's own refusal stands.
    mkdirSync(join(dir, "ledgers"));
    writeFileSync(join(dir, "ledgers/cloud.sqlite"), "");
    expect(await go(1)).toBe(1);
    did.length = 0;
    writeFileSync(join(dir, "ledgers/host.sqlite"), "x");
    expect([await go(1), did]).toEqual([0, []]);
  });
});
