// The server's keys on Azure, wrapped by a key in an HSM of Key Vault (src/crypto/kek/azureVaultKek.ts, cloud/node-host/azure/
// vault.ts, vaultSecrets.ts). The vault is a stand-in with a real RSA key (./fakes/azureVault.ts); no network. The claim
// throughout: a server opens its keys with exactly the version it was given, or it does not start, and says no value.
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isWrapped, openSetting, openVaultSettings, sealSetting, VaultClosed, vaultKek, vaultKeyAddress, vaultSettings, WRAPPED_HERE } from "../cloud/node-host/azure/vault.js";
import { closeEarlier, jobSettings, sealerFrom, unwrapSecrets, wrapSecrets } from "../cloud/node-host/azure/vaultSecrets.js";
import { readSettings, SECRETS, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { azureKeyProblem, azureVaultKek } from "../src/crypto/kek/azureVaultKek.js";
import { KekError } from "../src/crypto/kek/kek.js";
import { asManagementWritesIt, FakeAzureVault, IDENTITY, KEYS, VAULT } from "./fakes/azureVault.js";

type Env = Record<string, string | undefined>;
const SIX = Object.keys(SECRETS), plain = Object.fromEntries(SIX.map((s, i) => [s, Buffer.alloc(32, i + 1).toString("base64")]));
const REST = { ORIGIN: "https://purser.example.test", RP_ID: "purser.example.test", PURSER_HOST_IN_EU: "yes", PURSER_TRUSTED_PROXIES: "192.0.2.1" };
const nameOf = (s: string) => s.toLowerCase().replaceAll("_", "-");
const CTX = { tenantId: "platform:SESSION_SECRET", purpose: "setting" };

/** A clock that only waits when it is told to. */
const clock = () => { const t = { ms: 0, waits: [] as number[] }; return { t, now: () => t.ms, wait: async (ms: number) => { t.ms += ms; t.waits.push(ms); } }; };
const rig = () => { const v = new FakeAzureVault(), keyId = v.key(), c = clock(); return { v, keyId, c, parts: { token: v.token, fetch: v.fetch, now: c.now, wait: c.wait }, where: { PURSER_AZURE_VAULT_KEY: keyId, PURSER_AZURE_VAULT_IDENTITY: IDENTITY } }; };
type Rig = ReturnType<typeof rig>;
const wrappedEnv = async (r: Rig, values: Record<string, string> = plain): Promise<Env> => {
  const kek = await vaultKek({ keyId: r.keyId, identity: IDENTITY }, r.parts), out: Env = { ...REST, ...r.where };
  for (const [s, v] of Object.entries(values)) out[s] = await sealSetting(kek, s, v);
  r.v.asked.length = 0;
  return out;
};

const said: string[] = [];
beforeEach(() => { said.length = 0; for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a) => { said.push(a.map(String).join(" ")); }); });
afterEach(() => { vi.restoreAllMocks(); });
/** The refusal's words. No value is in them, nor in anything logged. */
const refusal = async (p: Promise<unknown>, kind: new (...a: never[]) => Error): Promise<string> => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(kind);
  for (const text of [(e as Error).message, ...said]) for (const v of [...Object.values(plain), "appid", "azkv1."]) expect(text).not.toContain(v);
  return (e as Error).message;
};
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => "opened", (e: unknown) => (e instanceof KekError ? e.code : String(e)));

describe("the key in the HSM", () => {
  it("wraps a data key of its own drawing and unwraps it, asked of one version, with a token and no redirect", async () => {
    const { v, keyId } = rig(), kek = azureVaultKek({ keyId, token: v.token, fetch: v.fetch });
    const a = await kek.generateDataKey(CTX), b = await kek.generateDataKey(CTX);
    expect([a.plaintext.length, a.wrapped.length]).toEqual([32, 384]);
    expect(Buffer.from(a.plaintext).equals(b.plaintext)).toBe(false);
    expect(Buffer.from(await kek.unwrap(a.wrapped, CTX)).equals(a.plaintext)).toBe(true);
    expect(v.asked.map((q) => q.url)).toEqual([`${keyId}/wrapkey?api-version=2025-07-01`, `${keyId}/wrapkey?api-version=2025-07-01`, `${keyId}/unwrapkey?api-version=2025-07-01`]);
    expect(v.asked.every((q) => q.headers.authorization === "Bearer good" && q.redirect === "error" && (JSON.parse(q.body) as { alg: string }).alg === "RSA-OAEP-256")).toBe(true);
  });

  it("a wrapping made for another setting or purpose, changed, or of another version does not open", async () => {
    const { v, keyId } = rig(), at = (id: string) => azureVaultKek({ keyId: id, token: v.token, fetch: v.fetch }), { wrapped } = await at(keyId).generateDataKey(CTX);
    expect(await code(at(keyId).unwrap(wrapped, { ...CTX, tenantId: "platform:OAUTH_TOKEN_KEY" }))).toBe("context_mismatch");
    expect(await code(at(keyId).unwrap(wrapped, { ...CTX, purpose: "other" }))).toBe("context_mismatch");
    const changed = Uint8Array.from(wrapped); changed[100]! ^= 1;
    expect(await code(at(keyId).unwrap(changed, CTX))).toBe("context_mismatch");
    expect(await code(at(v.key(2)).unwrap(wrapped, CTX))).toBe("context_mismatch");
  });

  it("an answer that names another version, is no key, is too short or is no JSON is not used", async () => {
    const { v, keyId } = rig(), kek = azureVaultKek({ keyId, token: v.token, fetch: v.fetch }), { wrapped } = await kek.generateDataKey(CTX), good = Buffer.alloc(64, 1).toString("base64url");
    for (const answer of [() => Response.json({ kid: v.key(2), value: good }), () => Response.json({ kid: keyId }), () => Response.json({ kid: keyId, value: "AAAA" }), () => new Response("<html>"), () => new Response(`${JSON.stringify({ kid: keyId, value: "A".repeat(512) })}${" ".repeat(70_000)}`)]) {
      v.instead = answer;
      expect(await code(kek.unwrap(wrapped, CTX))).toBe("bad_answer");
      expect(await code(kek.generateDataKey(CTX))).toBe("bad_answer");
    }
    // Of the right length, and without what it is bound to.
    v.instead = () => Response.json({ kid: keyId, value: good });
    expect(await code(kek.unwrap(wrapped, CTX))).toBe("context_mismatch");
  });

  it("what a refusal means: disabled, not allowed, gone; the vault's sentences are left out; a token it refused is not kept", async () => {
    const { v, keyId } = rig(), kek = azureVaultKek({ keyId, token: v.token, fetch: v.fetch }), { wrapped } = await kek.generateDataKey(CTX), k = v.keys.get(keyId)!, ask = () => kek.unwrap(wrapped, CTX);
    k.enabled = false;
    expect(await code(ask())).toBe("revoked");
    k.enabled = true; k.allowed = false;
    expect(await code(ask())).toBe("denied");
    expect(await refusal(ask(), KekError)).toBe("Azure Key Vault unwrapkey answered 403 (Forbidden, ForbiddenByRbac)");
    v.keys.delete(keyId);
    expect(await code(ask())).toBe("not_found");
    expect(v.token.forgot).toBe(0);
    v.instead = () => new Response("{}", { status: 401 });
    expect(await code(ask())).toBe("denied");
    expect(v.token.forgot).toBe(1);
    v.instead = () => new Response("{}", { status: 503 });
    expect(await code(ask())).toBe("provider_error");
  });

  it("is named by its whole address with its version, in a vault of Azure's", () => {
    const { v, keyId } = rig();
    for (const id of [keyId.slice(0, -33), `${keyId}/`, keyId.replace("https", "http"), keyId.replace(".vault.azure.net", ".example.test"), keyId.replace(KEYS, `${KEYS}:443`), `${keyId}?x`]) expect(() => azureVaultKek({ keyId: id, token: v.token }), id).toThrow("named by its whole address");
  });

  it.each([
    ["made in software", { kty: "RSA" }, "not an RSA key inside an HSM"],
    ["on the software platform", { attributes: { hsmPlatform: "0" } }, "not an RSA key inside an HSM"],
    ["another version", { kid: `${KEYS}/keys/settings-1/${"0".repeat(32)}` }, "another key or version"],
    ["also for signing", { key_ops: ["wrapKey", "unwrapKey", "sign"] }, "not for wrapping and unwrapping alone"],
    ["not for unwrapping", { key_ops: ["wrapKey"] }, "not for wrapping and unwrapping alone"],
    ["for signing in place of unwrapping", { key_ops: ["wrapKey", "sign"] }, "not for wrapping and unwrapping alone"],
    ["exportable", { attributes: { exportable: true } }, "taken out of the HSM"],
    ["with a release policy", { release_policy: { data: "e30" } }, "taken out of the HSM"],
    ["disabled", { attributes: { enabled: false } }, "disabled"],
  ])("a key that is %s may not hold the settings", async (_what, described, why) => {
    const { v, keyId } = rig();
    expect(await azureKeyProblem({ keyId, token: v.token, fetch: v.fetch })).toBeNull();
    v.keys.get(keyId)!.described = described;
    expect(await azureKeyProblem({ keyId, token: v.token, fetch: v.fetch })).toContain(why);
  });
  it("nor may one of 2048 bits", async () => {
    const { v } = rig();
    expect(await azureKeyProblem({ keyId: v.key(1, 2048), token: v.token, fetch: v.fetch })).toBe("it is shorter than 3072 bits");
  });
});

describe("the server's settings at the start", () => {
  it("open to the values that were wrapped, after the vault said what its key is, and the server takes them", async () => {
    const r = rig(), env = await wrappedEnv(r), before = { ...env };
    expect(() => readSettings(env)).toThrow(SettingsRefusedHere);
    const got = await openVaultSettings(env, r.parts);
    expect(readSettings(got).worker).toMatchObject(plain);
    expect(r.v.ops()).toEqual(["GET", ...SIX.map(() => "unwrapkey")]);
    expect(env).toEqual(before);
    expect(Object.keys(got).filter((n) => /VAULT/.test(n))).toEqual([]);
    expect(said.join()).not.toMatch(new RegExp(Object.values(plain).map((v) => v.replace(/[+/=]/g, "\\$&")).join("|")));
  });

  it("no vault named: the very same settings, and nobody is asked; a wrapped one is refused then", async () => {
    const env: Env = { ...REST, ...plain }, asked = vi.fn();
    expect(await openVaultSettings(env, { fetch: asked })).toBe(env);
    const w = await wrappedEnv(rig());
    expect(await refusal(openVaultSettings({ ...env, OAUTH_TOKEN_KEY: w.OAUTH_TOKEN_KEY }, { fetch: asked }), SettingsRefusedHere)).toContain("OAUTH_TOKEN_KEY came wrapped, and PURSER_AZURE_VAULT_KEY does not say by which key");
    expect(asked).not.toHaveBeenCalled();
  });

  it("the key's address as Azure's management writes it, with the port, is the same key: the server opens with it and the vault is asked without", async () => {
    const example = "https://sample-vault-name.vault.azure.net:443/keys/sample-key-name/fd618d9519b74f9aae94ade66b876acc";
    expect(vaultSettings({ PURSER_AZURE_VAULT_KEY: example, PURSER_AZURE_VAULT_IDENTITY: IDENTITY })!.keyId).toBe(example.replace(":443", ""));
    const r = rig(), env = await wrappedEnv(r), written = asManagementWritesIt(r.keyId);
    expect(written).toContain(".vault.azure.net:443/keys/");
    expect(readSettings(await openVaultSettings({ ...env, PURSER_AZURE_VAULT_KEY: written }, r.parts)).worker).toMatchObject(plain);
    expect(r.v.asked.every((q) => q.url.startsWith(`${r.keyId}`))).toBe(true);
    // The first start's own door, which wraps what it draws.
    expect((await sealerFrom({ ...r.where, PURSER_AZURE_VAULT_KEY: written }, r.parts))!.tags).toEqual({ "wrapped-by": r.keyId.slice(-32) });
    // That port and no other, in that place and no other, and only at Azure's.
    for (const id of [written.replace(":443", ":8443"), written.replace(":443", ":443:443"), written.replace("https", "http"), written.replace(".vault.azure.net", ".example.test"), written.replace("https://", "https://x@"), `${r.keyId}:443/`, written.slice(0, -33)]) expect(vaultKeyAddress(id), id).toBeNull();
  });

  it("half set, or not a version of a key: refused, and named", () => {
    const { keyId } = rig(), why = (env: Env) => { try { return String(vaultSettings(env)); } catch (e) { return (e as SettingsRefusedHere).problems.join("; "); } };
    expect(why({})).toBe("null");
    expect(why({ PURSER_AZURE_VAULT_KEY: keyId })).toBe("PURSER_AZURE_VAULT_KEY is set and PURSER_AZURE_VAULT_IDENTITY is not: they go together");
    expect(why({ PURSER_AZURE_VAULT_IDENTITY: IDENTITY })).toBe("PURSER_AZURE_VAULT_IDENTITY is set and PURSER_AZURE_VAULT_KEY is not: they go together");
    expect(why({ PURSER_AZURE_VAULT_KEY: keyId.slice(0, -33), PURSER_AZURE_VAULT_IDENTITY: "me" })).toMatch(/whole address with its version.*; .*not the client id/);
  });

  it("a plain key beside the vault's is refused before the vault is asked, whichever it is", async () => {
    const r = rig(), env = await wrappedEnv(r);
    for (const s of WRAPPED_HERE) expect(await refusal(openVaultSettings({ ...env, [s]: plain.SESSION_SECRET }, r.parts), SettingsRefusedHere), s).toContain(`${s} came in plain`);
    expect(r.v.asked).toEqual([]);
  });

  it("one wrapped by another version, one that is no key of the server's, and words that are no wrapped value: refused before the vault is asked", async () => {
    const r = rig(), env = await wrappedEnv(r), old = rig();
    old.keyId = old.v.key(2);
    const w = await wrappedEnv(old, { SESSION_SECRET: plain.SESSION_SECRET! });
    expect(await refusal(openVaultSettings({ ...env, SESSION_SECRET: w.SESSION_SECRET }, r.parts), SettingsRefusedHere)).toContain("SESSION_SECRET was wrapped by another version");
    expect(await refusal(openSetting(azureVaultKek({ keyId: r.keyId, token: r.v.token, fetch: r.v.fetch }), "SESSION_SECRET", w.SESSION_SECRET!), VaultClosed)).toContain("another version of the key");
    expect(await refusal(openVaultSettings({ ...env, ADMIN_KEYS: env.SESSION_SECRET }, r.parts), SettingsRefusedHere)).toContain("ADMIN_KEYS came wrapped, and only the server's own keys do");
    expect(await refusal(openVaultSettings({ ...env, SESSION_SECRET: "azkv1.short" }, r.parts), SettingsRefusedHere)).toContain("SESSION_SECRET is not a wrapped setting");
    expect(r.v.asked).toEqual([]);
  });

  it("one setting's value as another's and a changed one do not open", async () => {
    const r = rig(), env = await wrappedEnv(r);
    expect(await refusal(openVaultSettings({ ...env, SESSION_SECRET: env.OAUTH_TOKEN_KEY }, r.parts), VaultClosed)).toContain("(context_mismatch)");
    const parts = env.SESSION_SECRET!.split(".");
    parts[4] = `${parts[4]!.startsWith("A") ? "B" : "A"}${parts[4]!.slice(1)}`;
    expect(await refusal(openVaultSettings({ ...env, SESSION_SECRET: parts.join(".") }, r.parts), VaultClosed)).toBe("SESSION_SECRET does not open: it was changed, or wrapped for another setting");
  });

  it("the version is disabled, the right to it is gone, or the key is another kind: refused at once, asked once", async () => {
    const r = rig(), env = await wrappedEnv(r), k = r.v.keys.get(r.keyId)!, ask = () => { r.v.asked.length = 0; return openVaultSettings(env, r.parts); };
    k.enabled = false;
    expect(await refusal(ask(), VaultClosed)).toContain("this version of it is disabled");
    k.enabled = true; k.allowed = false;
    expect(await refusal(ask(), VaultClosed)).toContain("(denied)");
    k.allowed = true; k.described = { kty: "RSA" };
    expect(await refusal(ask(), VaultClosed)).toContain("not an RSA key inside an HSM");
    expect(r.v.ops()).toEqual(["GET"]);
    expect(r.c.t.waits).toEqual([]);
    k.described = {};
    expect(readSettings(await ask()).worker).toMatchObject(plain);
  });

  it("disabled between the first question and the opening: refused too", async () => {
    const r = rig(), env = await wrappedEnv(r), k = r.v.keys.get(r.keyId)!;
    r.v.instead = (m) => { if (m === "POST") k.enabled = false; return null; };
    expect(await refusal(openVaultSettings(env, r.parts), VaultClosed)).toContain("(Forbidden, KeyDisabled) (revoked)");
  });

  it("a vault that does not answer is asked again for a minute, then nothing starts; one that comes back opens", async () => {
    const r = rig(), env = await wrappedEnv(r);
    let down = Infinity;
    const fetch = async (u: string, i: RequestInit) => { if (down-- > 0) throw new TypeError("fetch failed"); return r.v.fetch(u, i); };
    expect(await refusal(openVaultSettings(env, { ...r.parts, fetch }), VaultClosed)).toContain("did not answer (TypeError) (provider_error)");
    expect(r.c.t.waits).toEqual([1_000, 2_000, 4_000, 8_000, 8_000, 8_000, 8_000, 8_000, 8_000]);
    down = 3; r.c.t.waits.length = 0;
    expect(readSettings(await openVaultSettings(env, { ...r.parts, fetch })).worker).toMatchObject(plain);
    expect(r.c.t.waits).toEqual([1_000, 2_000, 4_000]);
    // No token is no answer either.
    const token = { get: async () => { throw new Error("the managed identity gave no token: it answered 500"); }, forget: () => undefined };
    expect(await refusal(openVaultSettings(env, { ...r.parts, token }), VaultClosed)).toContain("the managed identity gave no token");
  });

  it("without a managed identity it says so", async () => {
    const r = rig(), env = await wrappedEnv(r);
    vi.stubEnv("IDENTITY_ENDPOINT", ""); vi.stubEnv("IDENTITY_HEADER", "");
    try { expect(await refusal(openVaultSettings(env, { fetch: r.v.fetch }), SettingsRefusedHere)).toContain("this container has no managed identity"); } finally { vi.unstubAllEnvs(); }
  });

  it("every key the server takes, the one before and the next included, is on the list of what comes wrapped", () => {
    const handedOn = [...readFileSync("cloud/node-host/settings.ts", "utf8").matchAll(/"([A-Z0-9_]+_(?:PREVIOUS|NEXT))"/g)].map((m) => m[1]!);
    expect(handedOn.length).toBeGreaterThan(5);
    expect([...WRAPPED_HERE].sort()).toEqual([...new Set([...SIX, ...handedOn])].sort());
  });
});

describe("the secrets they are kept as", () => {
  const kept = (r: Rig, values: Record<string, string> = plain) => { for (const [s, v] of Object.entries(values)) r.v.put(nameOf(s), v); };
  const job = (r: Rig, more = {}) => ({ vault: VAULT, keyId: r.keyId, ...r.parts, ...more });
  const envOf = (r: Rig, keyId = r.keyId): Env => ({ ...REST, ...r.where, PURSER_AZURE_VAULT_KEY: keyId, ...Object.fromEntries(SIX.map((s) => [s, r.v.current(nameOf(s)).value])) });
  const NAMES = SIX.map(nameOf);

  it("plain ones are wrapped as a new version, which says which one it was; the server opens them; a second run changes nothing", async () => {
    const r = rig();
    kept(r);
    const first = NAMES.map((n) => r.v.current(n).version);
    expect(await wrapSecrets(job(r))).toEqual({ wrapped: NAMES, kept: [] });
    expect(NAMES.map((n) => r.v.current(n).tags)).toEqual(first.map((v) => ({ "same-key-as": v, "wrapped-by": r.keyId.slice(-32) })));
    expect(NAMES.every((n) => isWrapped(r.v.current(n).value))).toBe(true);
    expect(readSettings(await openVaultSettings(envOf(r), r.parts)).worker).toMatchObject(plain);
    expect(await wrapSecrets(job(r))).toEqual({ wrapped: [], kept: NAMES });
    expect(NAMES.map((n) => r.v.secrets.get(n)!.length)).toEqual(NAMES.map(() => 2));
  });

  it("at a rotation the same keys are wrapped by the new version, and the old address opens them no more", async () => {
    const r = rig();
    kept(r);
    await wrapSecrets(job(r));
    const old = r.keyId, versions = NAMES.map((n) => r.v.secrets.get(n)!.map((s) => s.version).reverse().join(","));
    const next = r.v.key(2, 3072, "settings-2");
    // Until they are wrapped again and deployed, the server goes on with the version it was given.
    expect(readSettings(await openVaultSettings(envOf(r), r.parts)).worker).toMatchObject(plain);
    await expect(wrapSecrets(job(r, { keyId: next }))).rejects.toThrow("session-secret was wrapped by another key; name that one too");
    expect(await wrapSecrets(job(r, { keyId: next, previousKeyId: old }))).toEqual({ wrapped: NAMES, kept: [] });
    expect(NAMES.map((n) => r.v.current(n).tags["same-key-as"])).toEqual(versions);
    expect(readSettings(await openVaultSettings(envOf(r, next), r.parts)).worker).toMatchObject(plain);
    expect(await refusal(openVaultSettings(envOf(r, old), r.parts), SettingsRefusedHere)).toContain("was wrapped by another version");
  });

  it("somebody made a new version in the portal, and only the wrapped values name the old one: wrap and undo find it, in the key they were told and nowhere else", async () => {
    for (const previous of [false, true]) {
      const r = rig();
      kept(r);
      await wrapSecrets(job(r));
      const newer = r.v.key(2), told = previous ? { keyId: r.v.key(3, 3072, "settings-2"), previousKeyId: newer } : { keyId: newer };
      r.v.asked.length = 0;
      expect(await wrapSecrets(job(r, told))).toEqual({ wrapped: NAMES, kept: [] });
      expect(readSettings(await openVaultSettings(envOf(r, told.keyId), r.parts)).worker).toMatchObject(plain);
      expect(r.v.asked.every((q) => q.url.startsWith(VAULT) || q.url.startsWith(`${KEYS}/keys/settings-`))).toBe(true);
      const undo = rig();
      kept(undo);
      await wrapSecrets(job(undo));
      expect(await unwrapSecrets(job(undo, { keyId: undo.v.key(2) }))).toEqual({ unwrapped: NAMES });
    }
    // The old one is disabled, or not allowed: that is no reason to look further, and nothing is written.
    const r = rig();
    kept(r);
    await wrapSecrets(job(r));
    r.v.keys.get(r.keyId)!.enabled = false;
    r.v.asked.length = 0;
    await expect(wrapSecrets(job(r, { keyId: r.v.key(3, 3072, "settings-2"), previousKeyId: r.v.key(2) }))).rejects.toThrow("this version of it is disabled");
    Object.assign(r.v.keys.get(r.keyId)!, { enabled: true, allowed: false });
    await expect(wrapSecrets(job(r, { keyId: r.v.key(2) }))).rejects.toThrow("answered 403 (Forbidden, ForbiddenByRbac)");
    expect(r.v.asked.some((a) => a.method === "PUT")).toBe(false);
  });

  it("the way back in the middle of a rotation: what the key before wrapped is opened with that one, also when half are wrapped again", async () => {
    const r = rig(), next = r.v.key(2, 3072, "settings-2");
    kept(r);
    await wrapSecrets(job(r));
    await expect(unwrapSecrets(job(r, { keyId: next }))).rejects.toThrow("session-secret was wrapped by another key; name that one too");
    let puts = 0;
    r.v.instead = (m) => (m === "PUT" && ++puts > 2 ? new Response("{}", { status: 503 }) : null);
    await expect(wrapSecrets(job(r, { keyId: next, previousKeyId: r.keyId }))).rejects.toThrow("503");
    r.v.instead = null;
    expect(await unwrapSecrets(job(r, { keyId: next, previousKeyId: r.keyId }))).toEqual({ unwrapped: NAMES });
    expect(SIX.map((s) => r.v.current(nameOf(s)).value)).toEqual(Object.values(plain));
  });

  it("a job's settings: both addresses with or without the port; a previous one that is no key's address is refused", () => {
    const r = rig(), next = r.v.key(2, 3072, "settings-2"), env = { PURSER_VAULT: VAULT, ...r.where, PURSER_AZURE_VAULT_KEY: asManagementWritesIt(next) };
    expect(jobSettings({ ...env, PURSER_AZURE_VAULT_KEY_PREVIOUS: asManagementWritesIt(r.keyId) })).toEqual({ vault: VAULT, identity: IDENTITY, keyId: next, previousKeyId: r.keyId });
    expect(jobSettings({ ...env, PURSER_AZURE_VAULT_KEY_PREVIOUS: "" })).toEqual({ vault: VAULT, identity: IDENTITY, keyId: next });
    expect(() => jobSettings({ ...env, PURSER_AZURE_VAULT_KEY_PREVIOUS: r.keyId.slice(0, -33) })).toThrow("PURSER_AZURE_VAULT_KEY_PREVIOUS is not a key's whole address");
    expect(jobSettings({})).toBeNull();
  });

  // What the page must say, because the job cannot do more.
  it("closing does not take a plain version away, and does not know what the running server was given; the page says both", async () => {
    const r = rig(), page = readFileSync("infra/azure/services/vault.md", "utf8").replace(/\s+/g, " ");
    kept(r);
    const running = NAMES.map((n) => r.v.current(n).version);
    await wrapSecrets(job(r));
    await closeEarlier(job(r));
    const first = NAMES.map((n) => r.v.secrets.get(n)![0]!);
    expect(first.map((s) => [s.version, s.enabled])).toEqual(running.map((v) => [v, false]));
    expect(first.map((s) => s.value)).toEqual(Object.values(plain));
    expect(page).toContain("whoever may write secrets can enable a plain version again and read it");
    expect(page).toContain("The job does not know which versions the running server was given");
  });

  // A role is on a key's name, so on all its versions: taking away that of the name in use ends every later start.
  it.each([
    ["switched on later, with one name", 1, "settings-1"],
    ["a new version made in the portal, still one name", 2, "settings-1"],
    ["a second name added", 2, "settings-2"],
  ])("after the closing job every key but the one it says to keep can go (%s); without that one no server starts and nothing is unwrapped", async (_what, n, name) => {
    const r = rig(), names = [...new Set(["settings-1", name])], roles = (key: string, allowed: boolean) => { for (const [id, k] of r.v.keys) if (id.includes(`/keys/${key}/`)) k.allowed = allowed; };
    kept(r);
    await wrapSecrets(job(r));
    const keyId = n === 1 ? r.keyId : r.v.key(n, 3072, name), told = job(r, { keyId, ...(name === "settings-1" ? {} : { previousKeyId: r.keyId }) }), start = () => openVaultSettings(envOf(r, keyId), r.parts);
    await wrapSecrets(told);
    const { keep } = await closeEarlier(told);
    expect(keep).toBe(name);
    for (const key of names) if (key !== keep) roles(key, false);
    for (const [id, k] of r.v.keys) if (id !== keyId) k.enabled = false;
    expect(readSettings(await start()).worker).toMatchObject(plain);
    roles(keep, false);
    expect(await refusal(start(), VaultClosed)).toContain("(Forbidden, ForbiddenByRbac) (denied)");
    await expect(unwrapSecrets(told)).rejects.toThrow("403 (Forbidden, ForbiddenByRbac)");
    // What the page says repairs it: the roles are given again.
    roles(keep, true);
    expect(readSettings(await start()).worker).toMatchObject(plain);
  });

  it("the page takes a name and its roles away only where a second one was added, and in no other way in", () => {
    const page = readFileSync("infra/azure/services/vault.md", "utf8"), flat = (s: string) => s.replace(/\s+/g, " ");
    const steps = [...page.matchAll(/^(\d)\. ([\s\S]*?)(?=^\d\. |\n\n)/gm)].map((m) => flat(m[2]!)), takes = steps.map((s) => /out of the list|roles/.test(s));
    expect(takes).toEqual([false, false, false, false, true]);
    expect(steps[4]).toMatch(/^\*\*Only when step 1 added a name:\*\*/);
    expect(steps[4]).toContain("Never take that name out of the list or its roles away");
    const portal = page.split("\n").find((l) => l.startsWith("| Somebody makes a new version"))!, later = flat(/^If the six were already[\s\S]*?\n\n/m.exec(page)![0]);
    expect(portal).toContain("do steps 2 and 3 below and start `purser-close-old-keys`, and stop there: **`settings-1` stays in the list and keeps its roles**");
    expect(later).toContain("steps 1 to 4 are the way in, with `settings-1` as the first name, and step 5 is not for you");
  });

  it("one that cannot be opened or is no key: nothing is written, not even the others", async () => {
    for (const spoil of [(r: Rig) => { r.v.put("purser-enrolment-seal-key", "not a key"); }, (r: Rig) => { r.v.secrets.delete("purser-enrolment-seal-key"); }, (r: Rig) => { r.v.put("purser-enrolment-seal-key", `azkv1.${r.keyId.slice(-32)}.${"A".repeat(512)}.${"A".repeat(16)}.${"A".repeat(60)}`); }]) {
      const r = rig();
      kept(r); spoil(r);
      await expect(wrapSecrets(job(r))).rejects.toThrow();
      expect(r.v.asked.some((a) => a.method !== "GET" && a.url.startsWith(VAULT))).toBe(false);
    }
  });

  it("a run that broke off is finished by the next, and a write by someone else at the same moment is seen", async () => {
    const r = rig();
    kept(r);
    let puts = 0;
    r.v.instead = (m) => (m === "PUT" && ++puts > 2 ? new Response("{}", { status: 503 }) : null);
    await expect(wrapSecrets(job(r))).rejects.toThrow("the vault answered 503 for purser-dek-pq-key");
    r.v.instead = null;
    expect(await wrapSecrets(job(r))).toEqual({ wrapped: NAMES.slice(2), kept: NAMES.slice(0, 2) });
    const other = rig();
    kept(other);
    let gets = 0;
    other.v.instead = (m, p) => { if (m === "GET" && p === "/secrets/session-secret" && ++gets === 2) other.v.put("session-secret", plain.OAUTH_TOKEN_KEY!); return null; };
    await expect(wrapSecrets(job(other))).rejects.toThrow("session-secret was written by someone else at the same moment");
  });

  it("the earlier versions are disabled only once all six open with the key named; the current ones stay", async () => {
    const r = rig();
    kept(r);
    await expect(closeEarlier(job(r))).rejects.toThrow("session-secret is in plain still: nothing was disabled");
    await wrapSecrets(job(r));
    const last = r.v.current("purser-enrolment-seal-key"), good = last.value;
    last.value = r.v.current("session-secret").value;
    await expect(closeEarlier(job(r))).rejects.toThrow("made for something else");
    expect(r.v.asked.some((a) => a.method === "PATCH")).toBe(false);
    last.value = good;
    expect(await closeEarlier(job(r))).toEqual({ closed: Object.fromEntries(NAMES.map((n) => [n, 1])), keep: "settings-1" });
    expect(await closeEarlier(job(r))).toEqual({ closed: Object.fromEntries(NAMES.map((n) => [n, 0])), keep: "settings-1" });
    for (const n of NAMES) expect(r.v.secrets.get(n)!.map((s) => s.enabled)).toEqual([...r.v.secrets.get(n)!.slice(1).map(() => false), true]);
    expect(readSettings(await openVaultSettings(envOf(r), r.parts)).worker).toMatchObject(plain);
  });

  it("somebody put another key there in between: wrapping it does not make it the same one, and the one the server runs on is not disabled", async () => {
    const r = rig();
    kept(r);
    const run = r.v.current("oauth-token-key").version, other = r.v.put("oauth-token-key", Buffer.alloc(32, 99).toString("base64"));
    await wrapSecrets(job(r));
    expect(r.v.current("oauth-token-key").tags["same-key-as"]).toBe(other);
    await expect(closeEarlier(job(r))).rejects.toThrow("oauth-token-key has an earlier version that is not known to hold the same key");
    expect(r.v.asked.some((a) => a.method === "PATCH")).toBe(false);
    expect(r.v.secrets.get("oauth-token-key")!.find((s) => s.version === run)!.enabled).toBe(true);
  });

  it("the way back: in plain again, each saying which versions held the same key; nothing is written when one does not open", async () => {
    const r = rig();
    kept(r);
    await wrapSecrets(job(r));
    const good = r.v.current("purser-enrolment-seal-key").value;
    r.v.current("purser-enrolment-seal-key").value = r.v.current("session-secret").value;
    r.v.asked.length = 0;
    await expect(unwrapSecrets(job(r))).rejects.toThrow("made for something else");
    expect(r.v.asked.some((a) => a.method === "PUT")).toBe(false);
    r.v.current("purser-enrolment-seal-key").value = good;
    expect(await unwrapSecrets(job(r))).toEqual({ unwrapped: NAMES });
    expect(SIX.map((s) => r.v.current(nameOf(s)).value)).toEqual(Object.values(plain));
    for (const n of NAMES) expect(r.v.current(n).tags).toEqual({ "same-key-as": r.v.secrets.get(n)!.slice(0, 2).map((s) => s.version).reverse().join(",") });
  });

  it("a vault that points elsewhere, answers for another name or is not Azure's is not followed", async () => {
    const r = rig();
    kept(r);
    await expect(wrapSecrets(job(r, { vault: "https://example.test" }))).rejects.toThrow("not one of Azure's");
    r.v.instead = (_m, p) => (p === "/secrets/session-secret" ? Response.json({ value: plain.SESSION_SECRET, id: `${VAULT}/secrets/other/${"0".repeat(32)}` }) : null);
    await expect(wrapSecrets(job(r))).rejects.toThrow("something else than session-secret");
    r.v.instead = null;
    await wrapSecrets(job(r));
    r.v.instead = (_m, p) => (p.endsWith("/versions") ? Response.json({ value: [], nextLink: "https://example.test/secrets" }) : null);
    await expect(closeEarlier(job(r))).rejects.toThrow("pointed somewhere else");
    expect(r.v.asked.some((a) => a.url.startsWith("https://example.test"))).toBe(false);
  });

  it("a new key is wrapped before it is kept at all; off when no key is named", async () => {
    const r = rig(), s = await sealerFrom(r.where, r.parts);
    expect(s!.tags).toEqual({ "wrapped-by": r.keyId.slice(-32) });
    const w = await s!.seal("SESSION_SECRET", plain.SESSION_SECRET!);
    expect((await openVaultSettings({ ...r.where, SESSION_SECRET: w }, r.parts)).SESSION_SECRET).toBe(plain.SESSION_SECRET);
    // What the vault gave back does not open: it is not handed on.
    r.v.instead = (m, p) => (m === "POST" && p.endsWith("/wrapkey") ? Response.json({ kid: r.keyId, value: Buffer.alloc(384, 7).toString("base64url") }) : null);
    await expect(s!.seal("SESSION_SECRET", plain.SESSION_SECRET!)).rejects.toThrow(KekError);
    expect(await sealerFrom({})).toBeNull();
    await expect(sealerFrom({ PURSER_AZURE_VAULT_KEY: r.keyId })).rejects.toThrow(SettingsRefusedHere);
  });
});

it("its template: made in an HSM, 3072 bits, for wrapping alone; one role on each key; closed to all but one subnet; not to be purged", () => {
  const t = readFileSync("infra/azure/services/vault.bicep", "utf8"), roles = t.match(/roleDefinitionId: .*/g)!;
  for (const s of ["name: 'premium'", "kty: 'RSA-HSM'", "keySize: 3072", "keyOps: ['wrapKey', 'unwrapKey']", "exportable: false", "enableRbacAuthorization: true", "enablePurgeProtection: true", "bypass: 'None'", "defaultAction: 'Deny'", "ipRules: []"]) expect(t).toContain(s);
  expect(roles).toHaveLength(2);
  expect(roles.every((r) => r.includes("wrapAndUnwrap"))).toBe(true);
  expect(t.match(/scope: keys\[i\]/g)).toHaveLength(2);
});

it("the Worker has none of this in it", async () => {
  const { metafile } = await build({ entryPoints: ["cloud/src/entry.ts"], bundle: true, write: false, metafile: true, format: "esm", platform: "node", packages: "external", external: ["cloudflare:*"], loader: { ".sql": "text" }, logLevel: "silent", outfile: "none.js" });
  const files = Object.keys(metafile.inputs);
  expect(files).toContain("src/crypto/kek/gcpKmsKek.ts");
  expect(files.filter((f) => /node-host|azure/i.test(f))).toEqual([]);
}, 60_000);
