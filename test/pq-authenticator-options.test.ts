// The Purser PQ Authenticator reads the page's WebAuthn options only after a strict zod parse
// (pq-authenticator/src/core/options.ts, takeCreate and takeGet): a request it would take that carries anything Purser's
// page does not send is refused, never half read; one that is not for it still falls through to the browser. The claim's
// recompute into the challenge (explain) stays. And http://localhost is a Purser origin only in a dev build: the
// release build (what is packed) refuses it in the service worker and its manifest does not match it; the pack script
// refuses a dev build.
import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { Authenticator, type Pending, type Store } from "../pq-authenticator/src/core/authenticator.js";
import { b64u } from "../pq-authenticator/src/core/bytes.js";
import { kekFromPrf, type Vault } from "../pq-authenticator/src/core/vault.js";
// @ts-expect-error: a plain ES module (the extension's build script), no types
import { defineFor, manifestFor } from "../pq-authenticator/build.mjs";

const ORIGIN = "https://kit11.max-31b.workers.dev";
const RP = "kit11.max-31b.workers.dev";
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const terms: Terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0007", expires_at: "2026-12-04T11:00:00Z", beneficiary_name: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", invoice_no: "BTX-2026-21", iban_last4: "3000" };
function memory(): Store {
  let v: string | null = null;
  return { load: async () => (v ? (JSON.parse(v) as Vault) : null), save: async (x) => { v = JSON.stringify(x); } };
}
/** What Purser's own page sends at a create (src/passkey/pqLegPage.ts bind). */
const pageCreate = (over: Record<string, unknown> = {}) => ({
  rp: { id: RP, name: "Purser" }, user: { id: b64u(rand(8)), name: "max", displayName: "Max" }, challenge: b64u(rand(32)),
  pubKeyCredParams: [{ type: "public-key", alg: -49 }, { type: "public-key", alg: -50 }], excludeCredentials: [],
  authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none", timeout: 120000,
  extensions: { purserPqLeg: { partner_credential_id: "hw-0001-credential" } }, ...over,
});
const temp = () => mkdtempSync(join(tmpdir(), "pq-auth-opts-"));

/** An authenticator holding one ML-DSA-65 key for ORIGIN (made through a strict create), and a get for it. */
async function withKey() {
  const a = new Authenticator(memory());
  const took = await a.takeCreate("r1abcdefg", ORIGIN, pageCreate({ pubKeyCredParams: [{ type: "public-key", alg: -49 }] }));
  if (!("pending" in took)) throw new Error(JSON.stringify(took));
  const kek = await kekFromPrf(rand(32));
  const made = await a.setup(took.pending, { prf: { kek, credentialId: "prf-cred", salt: b64u(rand(32)) } });
  if (!("credential" in made)) throw new Error(JSON.stringify(made));
  const id = made.credential.id;
  const get = (over: Record<string, unknown> = {}) => ({ challenge: challengeFor(termsHash(terms)), rpId: RP, allowCredentials: [{ type: "public-key", id }], userVerification: "required", timeout: 120000, extensions: { purser: { terms } }, ...over });
  return { a, id, get, kek };
}

describe("the page's WebAuthn options are parsed strictly before the authenticator takes a request", () => {
  it("takes Purser's own create; refuses a leg request with anything more, of another shape, or another extension", async () => {
    const a = new Authenticator(memory());
    expect(await a.takeCreate("r1abcdefg", ORIGIN, pageCreate())).toHaveProperty("pending");
    const refused = async (o: unknown, what: RegExp) => {
      const r = await a.takeCreate("r1abcdefg", ORIGIN, o);
      expect(r, JSON.stringify(o).slice(0, 120)).toMatchObject({ answer: { error: { name: "TypeError", message: expect.stringMatching(what) } } });
    };
    await refused(pageCreate({ evil: true }), /unexpected "evil".*nothing is made/);
    await refused(pageCreate({ extensions: { purserPqLeg: { partner_credential_id: "hw-0001-credential" }, prf: { eval: { first: "AAAA" } } } }), /extensions: unexpected "prf"/);
    await refused(pageCreate({ extensions: { purserPqLeg: { partner_credential_id: "hw-0001-credential", approve: true } } }), /purserPqLeg: unexpected "approve"/);
    await refused(pageCreate({ extensions: { purserPqLeg: { partner_credential_id: "<script>" } } }), /partner_credential_id/);
    await refused(pageCreate({ pubKeyCredParams: [{ type: "public-key", alg: "-49" }] }), /pubKeyCredParams/);
    await refused(pageCreate({ user: { id: b64u(rand(8)), name: "max", displayName: "Max", admin: true } }), /user: unexpected "admin"/);
    await refused(pageCreate({ authenticatorSelection: { userVerification: "sometimes" } }), /userVerification/);
    await refused(pageCreate({ rp: { id: RP } }), /rp\.name/);
    await refused({ ...pageCreate(), challenge: "not base64url!" }, /challenge/);
  });

  it("falls through, untouched, for a create that is not a Purser leg, however it is shaped (the hardware passkey's)", async () => {
    const a = new Authenticator(memory());
    for (const o of [pageCreate({ extensions: {} }), pageCreate({ extensions: { credProps: true } }), { ...pageCreate({ extensions: undefined }), hints: ["security-key"], somethingNew: 1 }, null, "x", [1]]) {
      expect(await a.takeCreate("r1abcdefg", ORIGIN, o)).toEqual({ answer: { fallthrough: true } });
    }
  });

  it("refuses a get naming its own key with anything more, two claims, or a claim of another shape; the recompute stays", async () => {
    const { a, id, get } = await withKey();
    const ok = await a.takeGet("r2abcdefg", ORIGIN, get()) as { pending: Pending };
    expect(ok.pending.explained).toMatchObject({ kind: "approve" });
    const refused = async (o: unknown, what: RegExp) => {
      const r = await a.takeGet("r2abcdefg", ORIGIN, o);
      expect(r, JSON.stringify(o).slice(0, 160)).toMatchObject({ answer: { error: { name: "NotAllowedError", message: expect.stringMatching(what) } } });
      expect(r).not.toHaveProperty("pending");
    };
    await refused(get({ mediation: "silent" }), /unexpected "mediation".*nothing is signed/);
    await refused(get({ extensions: { purser: { terms, revoke: { pq_credential_id: id } } } }), /extensions\.purser/);
    await refused(get({ extensions: { purser: { terms }, largeBlob: { read: true } } }), /extensions: unexpected "largeBlob"/);
    await refused(get({ extensions: { purser: { bind: { partner_credential_id: "hw-0001-credential", pq_credential_id: id, pq_spki_sha256: "ab".repeat(32), note: "x" } } } }), /extensions\.purser/);
    await refused(get({ extensions: { purser: { revoke: { pq_credential_id: id, also: "terms" } } } }), /extensions\.purser/);
    await refused(get({ allowCredentials: [{ type: "public-key", id, why: "x" }] }), /allowCredentials/);
    await refused(get({ timeout: "forever" }), /timeout/);
    // Parsed, and still recomputed: terms that do not hash to the challenge are refused in the window, nothing signed.
    const lie = await a.takeGet("r3abcdefg", ORIGIN, get({ extensions: { purser: { terms: { ...terms, amount: "1.00" } } } })) as { pending: Pending };
    expect(lie.pending.refused).toMatch(/not the one of the terms shown here/);
    // A strictly valid bind claim for another key is refused by the recompute (explain), not by the parse.
    const other = await a.takeGet("r4abcdefg", ORIGIN, get({ extensions: { purser: { bind: { partner_credential_id: "hw-0001-credential", pq_credential_id: "pq1-another-key-01", pq_spki_sha256: "ab".repeat(32) } } } })) as { pending: Pending };
    expect(other.pending.refused).toMatch(/different key/);
  });

  it("falls through for a get that names none of its keys, well formed or not", async () => {
    const { a, get } = await withKey();
    expect(await a.takeGet("r2abcdefg", ORIGIN, get({ allowCredentials: [{ type: "public-key", id: "someone-elses-key" }] }))).toEqual({ answer: { fallthrough: true } });
    expect(await a.takeGet("r2abcdefg", ORIGIN, { ...get({ allowCredentials: [{ type: "public-key", id: "someone-elses-key" }] }), unknown: 1 })).toEqual({ answer: { fallthrough: true } });
    expect(await a.takeGet("r2abcdefg", ORIGIN, null)).toEqual({ answer: { fallthrough: true } });
  });
});

/** purser.ts and the authenticator as a build of `mode` bundles them (esbuild, the build's own define), imported. */
async function bundled(mode: "release" | "dev") {
  const dir = temp();
  const r = await build({ entryPoints: [join(process.cwd(), "pq-authenticator/src/core/authenticator.ts")], bundle: true, format: "esm", platform: "neutral", write: false, define: defineFor(mode), logLevel: "silent", mainFields: ["module", "main"] });
  const f = join(dir, `authenticator-${mode}.mjs`);
  writeFileSync(f, r.outputFiles[0]!.text);
  const p = await build({ entryPoints: [join(process.cwd(), "pq-authenticator/src/core/purser.ts")], bundle: true, format: "esm", platform: "neutral", write: false, define: defineFor(mode), logLevel: "silent" });
  const g = join(dir, `purser-${mode}.mjs`);
  writeFileSync(g, p.outputFiles[0]!.text);
  return { auth: (await import(pathToFileURL(f).href)) as typeof import("../pq-authenticator/src/core/authenticator.js"), purser: (await import(pathToFileURL(g).href)) as typeof import("../pq-authenticator/src/core/purser.js") };
}

describe("http://localhost: a dev build only", () => {
  const local = { ...pageCreate({ rp: { id: "localhost", name: "Purser" } }) };

  it("the release build refuses localhost (the service worker and the authenticator); the dev build allows it", { timeout: 60_000 }, async () => {
    const release = await bundled("release"), dev = await bundled("dev");
    expect([release.purser.DEV_BUILD, dev.purser.DEV_BUILD]).toEqual([false, true]);
    for (const o of ["http://localhost", "http://localhost:9123"]) {
      expect(release.purser.originAllowed(o), o).toBe(false);
      expect(dev.purser.originAllowed(o), o).toBe(true);
    }
    for (const b of [release, dev]) {
      expect(b.purser.originAllowed(ORIGIN)).toBe(true);
      for (const o of ["http://127.0.0.1:9123", "https://localhost", "http://localhost.evil.example", "http://localhost:9123/x", "https://evil.example"]) expect(b.purser.originAllowed(o), o).toBe(false);
    }
    expect(await new release.auth.Authenticator(memory()).takeCreate("r1abcdefg", "http://localhost:9123", local)).toEqual({ answer: { fallthrough: true } });
    expect(await new dev.auth.Authenticator(memory()).takeCreate("r1abcdefg", "http://localhost:9123", local)).toHaveProperty("pending");
  });

  it("unbuilt (the tests, any tool importing the source) is not a dev build", async () => {
    expect(await new Authenticator(memory()).takeCreate("r1abcdefg", "http://localhost:9123", local)).toEqual({ answer: { fallthrough: true } });
    expect(() => defineFor("debug")).toThrow(/release or dev/);
  });

  it("the release manifest's content scripts never match localhost; the dev manifest's do", () => {
    const src = JSON.parse(readFileSync("pq-authenticator/static/manifest.json", "utf8")) as { content_scripts: { matches: string[] }[] };
    const matches = (m: typeof src) => m.content_scripts.flatMap((c) => c.matches);
    expect(matches(src).some((u) => u.includes("localhost"))).toBe(false);
    expect(matches(manifestFor("release", src) as typeof src).some((u) => u.includes("localhost"))).toBe(false);
    expect(matches(manifestFor("release", { content_scripts: [{ matches: ["http://localhost/*", "https://kit11.max-31b.workers.dev/*"] }] }) as typeof src)).toEqual(["https://kit11.max-31b.workers.dev/*"]);
    const dev = manifestFor("dev", src) as typeof src;
    for (const c of dev.content_scripts) expect(c.matches).toContain("http://localhost/*");
  });

  it("the pack script refuses a dev build, and a release build whose manifest matches localhost", () => {
    const key = join(temp(), "crx.pem");
    writeFileSync(key, generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    const pack = (mode: string | null, matches: string[]) => {
      const dist = temp();
      writeFileSync(join(dist, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "t", version: "0.1.0", content_scripts: [{ matches, js: ["c.js"] }] }));
      if (mode) writeFileSync(join(dist, "BUILD.json"), JSON.stringify({ mode }));
      return spawnSync(process.execPath, ["pq-authenticator/pack.mjs", "--key", key, "--out", temp(), "--dist", dist], { encoding: "utf8" });
    };
    expect(pack("dev", ["http://localhost/*"]).stderr).toMatch(/not a release build/);
    expect(pack(null, ["https://kit11.max-31b.workers.dev/*"]).stderr).toMatch(/not a release build/);
    expect(pack("release", ["https://kit11.max-31b.workers.dev/*", "http://localhost/*"]).stderr).toMatch(/matches http:\/\/localhost/);
    const ok = pack("release", ["https://kit11.max-31b.workers.dev/*"]);
    expect(ok.status, ok.stderr).toBe(0);
  });
});
