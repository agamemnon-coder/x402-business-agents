// A Purser OS laptop's TPM quote, judged in Cloudflare's own runtime (local workerd), where a company's engine runs
// (src/notary/deviceFeed.ts through cloud/src/engine/object.ts): its node:crypto takes no key object beside an option
// (dsaEncoding, padding), which Node does, so the plain tests say nothing about it. Breaks if a good quote, a release
// key's signature or an ES256 signature is refused there, or if a changed one is taken.
//
// Runs only with CLOUD_DB=d1 (npm run test:d1), where wrangler's toolchain is installed (npm ci --prefix worker).
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePublic, policyPcrDigest } from "../src/attest/tpm2.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { softEk, softTpm } from "./support/softTpm.js";

interface Workerd { dispatchFetch(url: string, init: { method: string; body: string }): Promise<{ json(): Promise<unknown> }>; dispose(): Promise<void> }
interface MiniflareModule { Miniflare: new (options: unknown) => Workerd; convertV4MiniflareOptions(options: Record<string, unknown>): unknown }
interface Esbuild { build(o: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }

const fx = (f: string) => readFileSync(new URL(`fixtures/tpm2/${f}`, import.meta.url));
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const WORKER = `
import { attestDevice } from "./src/attest/deviceAttestation.ts";
import { makeCredential, parsePublic, verifyTpmSignature } from "./src/attest/tpm2.ts";
import { releaseSigned } from "./src/attest/releaseKey.ts";
import { verifySignature } from "./src/crypto/signer/signer.ts";
import { createPublicKey } from "node:crypto";
const b = (s) => Buffer.from(s, "base64");
const DO = {
  attest: (a) => attestDevice(a.evidence, a.policy, b(a.nonce), new Date(a.now)),
  ec: (a) => verifyTpmSignature({ type: "ecc", curve: a.curve, key: createPublicKey({ key: b(a.spki), format: "der", type: "spki" }) }, { alg: 0x18, hash: a.hash, sig: Buffer.alloc(0), r: b(a.r), s: b(a.s) }, b(a.message)),
  release: (a) => releaseSigned(a.digest, a.proof, a.pinned),
  es256: (a) => verifySignature(a.algorithm, b(a.key), b(a.message), b(a.signature)),
  credential: (a) => makeCredential(parsePublic(b(a.ek)), Buffer.from(a.ak, "hex"), b(a.secret)).tpm2toolsFile.toString("base64"),
};
export default { async fetch(req) { const { what, ...a } = await req.json(); try { return Response.json(DO[what](a) ?? null); } catch (e) { return Response.json({ threw: String(e.message) }); } } };`;

describe("a laptop's quote and the signatures beside it, judged in local workerd", () => {
  if (process.env.CLOUD_DB !== "d1") {
    it.skip("skipped in the plain run: it needs wrangler's toolchain and runs with npm run test:d1", () => undefined);
    return;
  }
  let workerd: Workerd | undefined;
  beforeAll(async () => {
    const wrangler = createRequire(createRequire(resolve("worker/package.json")).resolve("wrangler"));
    const { Miniflare, convertV4MiniflareOptions } = wrangler("miniflare") as MiniflareModule;
    const { build } = wrangler("esbuild") as Esbuild;
    const out = await build({ stdin: { contents: WORKER, resolveDir: process.cwd(), loader: "ts" }, bundle: true, write: false, format: "esm", platform: "node", conditions: ["workerd", "worker"] });
    workerd = new Miniflare(convertV4MiniflareOptions({
      cf: false, host: "127.0.0.1", port: 0, verbose: false, name: "laptop", compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_compat"],
      modules: [{ type: "ESModule", path: "worker.js", contents: out.outputFiles[0]!.text }],
    }));
  }, 60_000);
  afterAll(async () => { await workerd?.dispose(); });
  const ask = async (what: string, a: Record<string, unknown>) => (await workerd!.dispatchFetch("http://localhost/", { method: "POST", body: JSON.stringify({ what, ...a }) })).json();

  it("takes a recorded TPM's quote, and refuses it over another nonce or with a changed signature", async () => {
    const zero = Buffer.alloc(32).toString("hex"), nonce = Buffer.from(fx("nonce.hex").toString().trim(), "hex");
    const policy: DevicePolicy = { schema: "purser.device-attestation-policy/v1", device: "purser-n2-thinkpad", ak_name: parsePublic(fx("ak.pub")).name.toString("hex"), ek_name: parsePublic(fx("ek.tss")).name.toString("hex"),
      pcrs: { 0: [zero], 2: [zero], 7: [zero] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, Buffer.alloc(32)]])).toString("hex")], max_age_seconds: 900 };
    const evidence = { ak_public: b64(fx("ak.pub")), attest: b64(fx("attest.bin")), signature: b64(fx("sig.bin")), pcrs: Object.fromEntries([0, 2, 7, 11].map((p, i) => [String(p), fx("pcrs.bin").subarray(i * 32, (i + 1) * 32).toString("hex")])) };
    const a = { evidence, policy, nonce: b64(nonce), now: "2026-12-04T12:00:00Z" };
    expect(await ask("attest", a)).toMatchObject({ ok: true });
    expect(await ask("attest", { ...a, nonce: b64(Buffer.alloc(32, 7)) })).toMatchObject({ ok: false });
    const bad = Buffer.from(fx("sig.bin")); bad[bad.length - 1]! ^= 1;
    expect(await ask("attest", { ...a, evidence: { ...evidence, signature: b64(bad) } })).toMatchObject({ ok: false, code: "quote" });
  });

  it.each([["P-256", "sha256", 0x0b], ["P-384", "sha384", 0x0c]] as const)("takes an elliptic-curve TPM signature on %s, and no other message under it", async (curve, h, hash) => {
    const k = generateKeyPairSync("ec", { namedCurve: curve }), message = Buffer.from("a quote"), size = curve === "P-256" ? 32 : 48;
    const raw = sign(h, message, { key: k.privateKey, dsaEncoding: "ieee-p1363" });
    const a = { curve, hash, spki: b64(k.publicKey.export({ format: "der", type: "spki" })), r: b64(raw.subarray(0, size)), s: b64(raw.subarray(size)), message: b64(message) };
    expect(await ask("ec", a)).toBe(true);
    expect(await ask("ec", { ...a, message: b64(Buffer.from("another")) })).toBe(false);
  });

  it("takes the pinned release key's signature over a PCR 11 policy, and not over another", async () => {
    const k = generateKeyPairSync("rsa", { modulusLength: 2048 }), key = k.publicKey.export({ format: "der", type: "spki" }), digest = "ab".repeat(32);
    const a = { digest, pinned: createHash("sha256").update(key).digest("hex"), proof: { key: b64(key), sig: b64(sign("sha256", Buffer.from(digest, "hex"), k.privateKey)) } };
    expect(await ask("release", a)).toBe(true);
    expect(await ask("release", { ...a, digest: "cd".repeat(32) })).toBe(false);
  });

  it("verifies an ES256 signature of a signing provider, and refuses it over other bytes", async () => {
    const k = generateKeyPairSync("ec", { namedCurve: "P-256" }), message = Buffer.from("a receipt");
    const a = { algorithm: "ecdsa-p256-sha256", key: b64((k.publicKey.export({ format: "der", type: "spki" }) as Buffer).subarray(-65)), message: b64(message), signature: b64(sign("sha256", message, k.privateKey)) };
    expect(await ask("es256", a)).toBe(true);
    expect(await ask("es256", { ...a, message: b64(Buffer.from("other")) })).toBe(false);
  });

  it("wraps an enrolment secret that only the laptop's own TPM opens", async () => {
    const chip = softEk(), ak = softTpm(), secret = Buffer.alloc(32, 9);
    const file = await ask("credential", { ek: b64(chip.ekPublic), ak: ak.akName, secret: b64(secret) });
    expect(typeof file, JSON.stringify(file)).toBe("string");
    expect(chip.activate(Buffer.from(file as string, "base64"), ak.akName)).toBe(secret.toString("hex"));
  });
});
