// Purser Cloud's own keys as an outside KMS wrapped them (cloud/src/wrappedEnv.ts; P15-006, X-PLAN-004, P04-006): opened once
// per isolate with the AWS or Google key, and nothing starts when one does not open. Refused: a plain value beside a KMS key,
// a wrapped one without it, one setting's value as another's, a changed one, and a KMS key that is for something else, was
// brought in from outside, is switched off or no longer allows Purser. No value is in an error or a log line.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Bindings } from "../cloud/src/worker.js";
import { forgetOpened, openedEnv, settingsKek, SettingsRefused, wrapSetting, type WrappedEnv, type WrappedSetting } from "../cloud/src/wrappedEnv.js";
import { wrapSettingCli } from "../src/cli/wrapSetting.js";
import type { Fetch } from "../src/crypto/signer/awsKms.js";
import { fakeAwsKms, fakeGcpKms, fakeGoogleServiceAccount, fakeSymmetricKey } from "./fakes/kms.js";

const NOW = new Date("2026-12-26T09:00:00Z"), now = () => NOW;
const ARN = "arn:aws:kms:eu-central-1:111122223333:key/5f0c1b1e-0000-4000-8000-000000000001", GCP = "projects/purser-test-project/locations/europe-west4/keyRings/purser/cryptoKeys/settings";
const SESSION = "session-".repeat(6), SEALING = Buffer.alloc(32, 7).toString("base64");

const aws = () => {
  const credentials = { accessKeyId: "AKIATESTTESTTEST0001", secretAccessKey: "not-a-real-secret-made-for-this-test" }, kms = fakeAwsKms({ region: "eu-central-1", credentials, now }), key = fakeSymmetricKey();
  kms.symmetric.set(ARN, key);
  return { kms, key, fetch: kms.fetch as Fetch, env: { PURSER_SETTINGS_KMS_KEY: ARN, PURSER_SETTINGS_AWS_ACCESS_KEY_ID: credentials.accessKeyId, PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey } as WrappedEnv, asked: () => kms.requests.length };
};
const gcp = () => {
  const kms = fakeGcpKms(), sa = fakeGoogleServiceAccount(kms, () => NOW.getTime()), key = fakeSymmetricKey();
  kms.symmetric.set(GCP, key);
  return { kms, key, fetch: sa.fetch, env: { PURSER_SETTINGS_KMS_KEY: GCP, PURSER_SETTINGS_GCP_SERVICE_ACCOUNT: sa.credentialJson } as WrappedEnv, asked: () => kms.requests.length };
};
type Kms = ReturnType<typeof aws> | ReturnType<typeof gcp>;
const wrapped = async (k: Kms, values: Partial<Record<WrappedSetting, string>>): Promise<WrappedEnv> => {
  const { kek } = settingsKek(k.env, { fetch: k.fetch, now }), out: WrappedEnv = { ...k.env };
  for (const [s, v] of Object.entries(values)) out[s as WrappedSetting] = await wrapSetting(kek, s as WrappedSetting, v);
  return out;
};
const said: string[] = [];
beforeEach(() => { forgetOpened(); said.length = 0; for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a) => { said.push(a.map(String).join(" ")); }); });
afterEach(() => { vi.restoreAllMocks(); forgetOpened(); });
/** The refusal's words, which carry no value, nor does anything logged. */
const refusal = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(SettingsRefused);
  for (const text of [(e as Error).message, ...said]) for (const v of [SESSION, SEALING, "not-a-real-secret", "PRIVATE KEY"]) expect(text).not.toContain(v);
  return (e as Error).message;
};

describe.each([["AWS KMS", aws], ["Google Cloud KMS", gcp]] as const)("settings wrapped by %s", (_name, make) => {
  it("open to the same values, once per isolate, after the KMS said what its key is", async () => {
    const k = make(), env = await wrapped(k, { SESSION_SECRET: SESSION, OAUTH_TOKEN_KEY: SEALING });
    expect(JSON.stringify(env)).not.toContain(SESSION);
    const before = k.asked(), got = await openedEnv(env, { fetch: k.fetch, now });
    expect([got.SESSION_SECRET, got.OAUTH_TOKEN_KEY]).toEqual([SESSION, SEALING]);
    const after = k.asked();
    expect(after - before).toBe(3);
    expect((await openedEnv({ ...env }, { fetch: k.fetch, now })).SESSION_SECRET).toBe(SESSION);
    expect(k.asked()).toBe(after);
    // Other settings than those opened: asked again, never answered from what is kept.
    const other = await wrapped(k, { SESSION_SECRET: "another-".repeat(6) });
    expect((await openedEnv(other, { fetch: k.fetch, now })).SESSION_SECRET).toBe("another-".repeat(6));
  });

  it("a plain value beside a KMS key is refused and the KMS is not asked; so is a wrapped one with no KMS key named", async () => {
    const k = make(), env = await wrapped(k, { SESSION_SECRET: SESSION }), n = k.asked();
    expect(await refusal(openedEnv({ ...env, OAUTH_TOKEN_KEY: SEALING }, { fetch: k.fetch, now }))).toMatch(/^OAUTH_TOKEN_KEY came in plain/);
    const { PURSER_SETTINGS_KMS_KEY: _k, ...without } = env;
    expect(await refusal(openedEnv(without as WrappedEnv, { fetch: k.fetch, now }))).toMatch(/^SESSION_SECRET came wrapped/);
    expect(k.asked()).toBe(n);
  });

  it("a key for another purpose, one brought in from outside, one switched off and a right taken away are refused", async () => {
    const k = make(), env = await wrapped(k, { SESSION_SECRET: SESSION }), ask = () => { forgetOpened(); return openedEnv(env, { fetch: k.fetch, now }); };
    k.key.usage = "signing";
    expect(await refusal(ask())).toMatch(/not a symmetric key for encryption/);
    delete k.key.usage; k.key.imported = true;
    expect(await refusal(ask())).toMatch(/a copy of it exists elsewhere/);
    delete k.key.imported; k.key.state = "Disabled";
    expect(await refusal(ask())).toMatch(/not enabled/);
    k.key.state = "Enabled"; k.key.allowed = false;
    expect(await refusal(ask())).toMatch(/\(denied\)/);
    k.key.allowed = true;
    expect((await ask()).SESSION_SECRET).toBe(SESSION);
  });

  it("one setting's value as another's, a changed one, another KMS key's and words that are no wrapped value do not open", async () => {
    const k = make(), env = await wrapped(k, { SESSION_SECRET: SESSION, OAUTH_TOKEN_KEY: SEALING }), open = (over: WrappedEnv) => openedEnv({ ...env, ...over }, { fetch: k.fetch, now });
    expect(await refusal(open({ SESSION_SECRET: env.OAUTH_TOKEN_KEY! }))).toMatch(/context_mismatch/);
    const parts = env.SESSION_SECRET!.split(".");
    parts[3] = `${parts[3]!.startsWith("A") ? "B" : "A"}${parts[3]!.slice(1)}`;
    expect(await refusal(open({ SESSION_SECRET: parts.join(".") }))).toMatch(/^SESSION_SECRET does not open/);
    expect(await refusal(open({ SESSION_SECRET: "kms1.short" }))).toMatch(/^SESSION_SECRET is not a wrapped setting/);
    k.key.key = fakeSymmetricKey().key;
    expect(await refusal(open({}))).toMatch(/context_mismatch/);
  });
});

describe("where they are used", () => {
  it("names nothing and asks nobody while no KMS key is set: the settings are the very same object", async () => {
    const b: WrappedEnv = { SESSION_SECRET: SESSION, OAUTH_TOKEN_KEY: SEALING };
    expect(await openedEnv(b, { fetch: () => { throw new Error("asked"); } })).toBe(b);
  });

  it("the Worker answers 503 and runs no job when they do not open, and never goes on with what it was given", async () => {
    const k = aws(), env = await wrapped(k, { SESSION_SECRET: SESSION });
    vi.spyOn(globalThis, "fetch").mockImplementation((async (u: unknown, i: unknown) => k.fetch(String(u), i as Parameters<Fetch>[1])) as typeof fetch);
    k.key.allowed = false;
    const b = { ...env, RP_ID: "cloud.test", ORIGIN: "https://cloud.test", DB: new Proxy({}, { get: () => { throw new Error("the database was touched"); } }) } as unknown as Bindings;
    const res = await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    expect([res.status, res.headers.get("retry-after"), (await res.json() as { code: string }).code]).toEqual([503, "120", "settings_closed"]);
    await expect(worker.scheduled({}, b)).rejects.toThrow(SettingsRefused);
    await expect(worker.queue({ messages: [] }, b)).rejects.toThrow(SettingsRefused);
  });

  it("npm run wrap-setting prints the wrapped value and never the value; it refuses a key it may not use, a file others may read and an unknown setting", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wrap-")), file = join(dir, "key");
    try {
      writeFileSync(file, `${SEALING}\n`, { mode: 0o600 });
      const k = aws(), out: string[] = [], run = (argv: string[], env: WrappedEnv = k.env) => { out.length = 0; return wrapSettingCli(argv, env, (l) => { out.push(l); }, { fetch: k.fetch, now }); };
      expect(await run(["OAUTH_TOKEN_KEY", file])).toBe(0);
      expect(out).toEqual([expect.stringMatching(/^kms1\./)]);
      expect((await openedEnv({ ...k.env, OAUTH_TOKEN_KEY: out[0]! }, { fetch: k.fetch, now })).OAUTH_TOKEN_KEY).toBe(SEALING);
      expect(await run(["ADMIN_KEYS", file])).toBe(2);
      expect(await run(["OAUTH_TOKEN_KEY", file], {})).toBe(1);
      k.key.imported = true;
      expect([await run(["OAUTH_TOKEN_KEY", file]), out.join()]).toEqual([1, expect.stringContaining("may not hold")]);
      delete k.key.imported;
      writeFileSync(join(dir, "open"), SEALING, { mode: 0o644 });
      expect([await run(["OAUTH_TOKEN_KEY", join(dir, "open")]), out.join()]).toEqual([1, expect.stringContaining("readable by others")]);
      expect(out.join()).not.toContain(SEALING);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

});
