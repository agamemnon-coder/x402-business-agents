// The runner's key to Purser Cloud renews itself (X-PLAN-003, P04-017; src/cloudsync/keyRenewal.ts, src/lib/cloudKeyFile.ts,
// cloud/src/keyRenewal.ts): before it ends, without a person; a lost answer locks nobody out; the old one opens nothing
// afterwards; and a stolen key without the runner's own key, an owner's key or another company's key renews nothing.
import { sha256Hex } from "../cloud/src/crypto.js";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudTarget } from "../src/cloudsync/client.js";
import { renewCloudKey, RENEW_AFTER_DAYS } from "../src/cloudsync/keyRenewal.js";
import { signerFromSeed } from "../src/crypto/pqChannelAuth.js";
import { CLOUD_KEY_FILE_ENV, CloudKeyFile } from "../src/lib/cloudKeyFile.js";
import { setSyncPqRequired } from "../cloud/src/syncChannel.js";
import { cloudTargetFromEnv } from "../src/lib/cloudTokens.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DAY = 86_400_000, URL_ = "https://cloud.test";
let dir: string, file: string, c: TestCloud, t: TestTenant, lose: string | null;
// The runner signs with the time of its own clock: the same one here.
beforeEach(async () => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); dir = mkdtempSync(join(tmpdir(), "cloud-key-")); file = join(dir, "cloud.key"); c = testCloud(); vi.setSystemTime(c.clock.now); t = await c.tenant("northwind"); lose = null; });
afterEach(() => { vi.useRealTimers(); c.close(); rmSync(dir, { recursive: true, force: true }); });
const later = (days: number) => { c.clock.now = new Date(c.clock.now.getTime() + days * DAY); vi.setSystemTime(c.clock.now); };
const sha = sha256Hex;
const secretOf = (key: string) => key.slice(key.indexOf("_", 4) + 1);

/** A sync key of the company with a runner's own key pinned to it, and the runner's target over the cloud's own routes. */
async function runner(scopes = ["sync"], tenant = t, pin = true) {
  const seed = randomBytes(32).toString("hex"), channel = signerFromSeed(new Uint8Array(Buffer.from(seed, "hex")));
  const made = (await c.req("POST", "/v1/keys", { key: tenant.session || tenant.key, body: { name: "runner", scopes } })).json as { id: string; api_key: string };
  if (pin) expect((await c.req("POST", `/v1/keys/${made.id}/pq-channel`, { key: tenant.session || tenant.key, body: { ed25519: channel.ed25519, ml_dsa_65: channel.ml_dsa_65 } })).status).toBe(201);
  const target: CloudTarget = { url: URL_, key: made.api_key, channel, fetch: async (u, i) => {
    const res = await c.fetch(u, i);
    if (lose && u.endsWith(lose)) { lose = null; throw new Error("the connection was cut before the answer"); }
    return res;
  } };
  return { id: made.id, key: made.api_key, seed, channel, target };
}
const keyFile = (key?: string) => CloudKeyFile.fromEnv({ PURSER_CLOUD_URL: URL_, [CLOUD_KEY_FILE_ENV]: file, ...(key ? { PURSER_CLOUD_KEY: key } : {}) }, undefined, c.clock.now)!;
/** What the cloud answers a sync request made with this key, signed by the runner. */
const works = async (r: Awaited<ReturnType<typeof runner>>, key: string): Promise<boolean> => {
  const { cloudCall } = await import("../src/cloudsync/client.js");
  return (await cloudCall({ ...r.target, key }, "GET", "/v1/sync/state")).status === 200;
};
const row = async (id: string) => (await c.env.sql.first<{ secret_sha256: string; expires_at: string }>("SELECT secret_sha256, expires_at FROM api_keys WHERE id = ?", [id]))!;

describe("a runner's key to Purser Cloud", () => {
  it("is renewed on its day, not before: the new one lives 90 days more, the old one opens nothing", async () => {
    const r = await runner(), f = keyFile(r.key);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    later(RENEW_AFTER_DAYS - 1);
    expect(await renewCloudKey(f, r.target, c.clock.now)).toBe("not_due");
    later(1);
    expect(await renewCloudKey(f, r.target, c.clock.now)).toBe("renewed");
    const now = f.read();
    expect(now.next).toBeNull();
    expect(now.key).not.toBe(r.key);
    expect(now.key.startsWith(`pck_${r.id}_`)).toBe(true);
    expect([await works(r, now.key), await works(r, r.key)]).toEqual([true, false]);
    expect(await row(r.id)).toEqual({ secret_sha256: await sha(secretOf(now.key)), expires_at: new Date(c.clock.now.getTime() + 90 * DAY).toISOString() });
    // Never the secret itself, and nothing left waiting.
    expect(await c.env.sql.all("SELECT * FROM key_renewals")).toEqual([]);
    // Past the first key's own end it goes on, and is renewed again.
    later(61);
    expect(await works(r, now.key)).toBe(true);
    expect(await renewCloudKey(keyFile(), r.target, c.clock.now)).toBe("renewed");
    expect(await works(r, now.key)).toBe(false);
  });
  it("a lost answer locks nobody out: at the offer, at the first use, and in a new process", async () => {
    const runners = [await runner(), await runner()];
    const made = c.clock.now;
    later(RENEW_AFTER_DAYS);
    for (const [n, cut] of ["/v1/runner/key", "/v1/sync/state"].entries()) {
      rmSync(file, { force: true });
      const r = runners[n]!, f = keyFile(r.key);
      f.write({ ...f.read(), since: made.toISOString() });
      lose = cut;
      await expect(renewCloudKey(f, r.target, c.clock.now)).rejects.toThrow(/cut/);
      const mid = f.read();
      expect(mid).toMatchObject({ key: r.key, next: expect.any(String) });
      // Either way the runner still gets in: with the present key while the next was not used, with the next once it was.
      expect(await works(r, r.key)).toBe(cut === "/v1/runner/key");
      expect(await renewCloudKey(keyFile(), r.target, c.clock.now)).toBe("renewed");
      expect(keyFile().read()).toMatchObject({ key: mid.next, next: null });
      expect([await works(r, mid.next!), await works(r, r.key)]).toEqual([true, false]);
    }
  });
});

describe("who renews nothing", () => {
  const offer = async (r: Awaited<ReturnType<typeof runner>>, over: Partial<CloudTarget> = {}) => {
    const { cloudCall } = await import("../src/cloudsync/client.js");
    const tgt = { ...r.target, ...over } as CloudTarget;
    if ("channel" in over && over.channel === undefined) delete tgt.channel;
    return (await cloudCall(tgt, "POST", "/v1/runner/key", { next_secret_sha256: await sha("mine") })).status;
  };
  it("a stolen key without the runner's own key, or with another one; a key with nothing pinned; one that may do more", async () => {
    const r = await runner(), before = await row(r.id);
    expect(await offer(r, { channel: undefined as never })).toBe(401);
    expect(await offer(r, { channel: signerFromSeed(new Uint8Array(32).fill(7)) })).toBe(401);
    expect(await offer(await runner(["sync"], t, false))).toBeGreaterThanOrEqual(401);
    // Also where the company does not ask every sync for the runner's own proof: nothing is pinned, so nobody signed.
    await setSyncPqRequired(c.env.sql, t.id, false, "test", c.clock.now, "ev-optional");
    const bare = await c.req("POST", "/v1/runner/key", { key: (await runner(["sync"], t, false)).key, body: { next_secret_sha256: await sha("mine") }, headers: { "x-purser-pq-channel": "" } });
    expect([bare.status, bare.json.error]).toEqual([403, expect.stringMatching(/no runner key pinned/)]);
    expect(await offer(await runner(["sync", "admin"]))).toBe(403);
    expect(await c.env.sql.all("SELECT * FROM key_renewals").catch(() => [])).toEqual([]);
    expect(await row(r.id)).toEqual(before);
    expect((await c.req("POST", "/v1/runner/key", { key: t.session, body: { next_secret_sha256: await sha("mine") } })).status).toBeGreaterThanOrEqual(401);
  });
  it("one company's key cannot renew another's, and an offered secret opens only its own key", async () => {
    const other = await c.tenant("other"), a = await runner(), b = await runner(["sync"], other);
    const secret = randomBytes(32).toString("base64url");
    const { cloudCall } = await import("../src/cloudsync/client.js");
    expect((await cloudCall(b.target, "POST", "/v1/runner/key", { next_secret_sha256: await sha(secret) })).status).toBe(200);
    expect(await works(a, `pck_${a.id}_${secret}`)).toBe(false);
    expect(await works({ ...a, target: b.target }, `pck_${b.id}_${secret}`)).toBe(true);
    expect(await works(a, a.key)).toBe(true);
  });
  it("a revoked key, an expired one and a wrong secret stay shut, with an offer open", async () => {
    const { cloudCall } = await import("../src/cloudsync/client.js");
    const secret = randomBytes(32).toString("base64url");
    const revoked = await runner(), old = await runner();
    for (const r of [revoked, old]) expect((await cloudCall(r.target, "POST", "/v1/runner/key", { next_secret_sha256: await sha(secret) })).status).toBe(200);
    expect(await works(old, `pck_${old.id}_${randomBytes(32).toString("base64url")}`)).toBe(false);
    expect((await c.req("DELETE", `/v1/keys/${revoked.id}`, { key: t.session })).status).toBe(200);
    expect([await works(revoked, `pck_${revoked.id}_${secret}`), await works(revoked, revoked.key)]).toEqual([false, false]);
    later(91);
    expect(await works(old, `pck_${old.id}_${secret}`)).toBe(false);
    expect((await row(old.id)).secret_sha256).toBe(await sha(secretOf(old.key)));
  });
});

describe("the file", () => {
  it("keeps the first key once, is read at each use, and refuses a place or a content that is not right", async () => {
    const r = await runner(), env = { PURSER_CLOUD_URL: URL_, [CLOUD_KEY_FILE_ENV]: file };
    expect(() => cloudTargetFromEnv(env)).toThrow(/set PURSER_CLOUD_KEY once/);
    const target = cloudTargetFromEnv({ ...env, PURSER_CLOUD_KEY: r.key })!;
    expect(target.key).toBe(r.key);
    // A key put in the environment later does not take its place; one written to the file is read by a program that runs.
    expect(cloudTargetFromEnv({ ...env, PURSER_CLOUD_KEY: r.key.replace(/.$/, "x") })!.key).toBe(r.key);
    const other = `${r.key.slice(0, -4)}AAAA`;
    keyFile().write({ ...keyFile().read(), key: other });
    expect(target.key).toBe(other);
    expect(() => CloudKeyFile.fromEnv({ ...env, PURSER_CLOUD_URL: "https://elsewhere.test" })).toThrow(/another Purser Cloud/);
    expect(() => CloudKeyFile.fromEnv({ ...env, [CLOUD_KEY_FILE_ENV]: join(import.meta.dirname, "x.key") })).toThrow(/inside the repository/);
    expect(() => CloudKeyFile.fromEnv({ ...env, [CLOUD_KEY_FILE_ENV]: join(dir, "no", "x.key") })).toThrow(/no folder/);
    chmodSync(file, 0o644);
    expect(() => keyFile()).toThrow(/readable by others/);
    chmodSync(file, 0o600);
    writeFileSync(file, "{}");
    expect(() => keyFile()).toThrow(/left as it is/);
    expect(readFileSync(file, "utf8")).toBe("{}");
    expect(existsSync(`${file}.new`)).toBe(false);
  });
});
