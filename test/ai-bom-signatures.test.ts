// X-591-016: the npm registry's signature on every AI package (src/lib/npmSignature.ts), recorded with the network by
// npm run ai-bom:signatures -- --write and verified here again offline. The refusals first: a changed integrity, a
// signature by a key the registry does not publish, a key that expired before the version was published, no signature.
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { npmSignatureRefusal, type RegistryKey } from "../src/lib/npmSignature.js";

const rec = JSON.parse(readFileSync("docs/security/ai-bom-signatures.json", "utf8")) as {
  keys: RegistryKey[]; packages: { name: string; version: string; integrity: string; published_at: string | null; signatures: { keyid: string; sig: string }[]; verified: boolean }[];
};
const bom = JSON.parse(readFileSync("docs/security/ai-bom.json", "utf8")) as { packages: { name: string; version: string; integrity: string }[] };

/** A registry of our own, to sign with. */
function registry(expires: string | null = null) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key: RegistryKey = { keyid: "SHA256:testkeytestkeytestkeytestkeytestkey0000000", keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256", key: publicKey.export({ type: "spki", format: "der" }).toString("base64"), expires };
  const sigOf = (m: string) => ({ keyid: key.keyid, sig: sign("sha256", Buffer.from(m), privateKey).toString("base64") });
  return { key, sigOf };
}
const INTEGRITY = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;

describe("the registry signature check", () => {
  it("refuses a signature over another integrity (a changed tarball)", () => {
    const r = registry();
    const s = r.sigOf(`pkg@1.0.0:${INTEGRITY}`);
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: `sha512-${Buffer.alloc(64, 8).toString("base64")}`, signatures: [s] }, [r.key])).toMatch(/does not verify/);
  });
  it("refuses a signature by a key the registry does not publish, and none at all", () => {
    const r = registry(), other = registry();
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: INTEGRITY, signatures: [{ ...r.sigOf(`pkg@1.0.0:${INTEGRITY}`), keyid: "SHA256:unknownunknownunknownunknownunknown0000" }] }, [other.key])).toMatch(/no registry key/);
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: INTEGRITY, signatures: [] }, [r.key])).toMatch(/no signature/);
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: "sha1-abc", signatures: [] }, [r.key])).toMatch(/no sha512 integrity/);
  });
  it("refuses a key that expired before the version was published; takes it for one published before", () => {
    const r = registry("2025-01-29T00:00:00.000Z");
    const s = r.sigOf(`pkg@1.0.0:${INTEGRITY}`);
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: INTEGRITY, signatures: [s], publishedAt: "2026-06-01T00:00:00.000Z" }, [r.key])).toMatch(/expired/);
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: INTEGRITY, signatures: [s], publishedAt: null }, [r.key])).toMatch(/expired/);
    expect(npmSignatureRefusal({ name: "pkg", version: "1.0.0", integrity: INTEGRITY, signatures: [s], publishedAt: "2024-06-01T00:00:00.000Z" }, [r.key])).toBeNull();
  });
});

describe("the recorded verification (docs/security/ai-bom-signatures.json)", () => {
  it("every AI package of the AI-BOM has a record, at the same version and integrity", () => {
    for (const p of bom.packages) {
      const r = rec.packages.find((x) => x.name === p.name && x.version === p.version);
      expect(r, `${p.name}@${p.version}: run npm run ai-bom:signatures -- --write`).toBeDefined();
      expect(r!.integrity).toBe(p.integrity);
    }
  });
  it("each recorded signature verifies again, offline, under the recorded registry keys", () => {
    for (const p of rec.packages) {
      expect(p.verified).toBe(true);
      expect(npmSignatureRefusal({ name: p.name, version: p.version, integrity: p.integrity, signatures: p.signatures, publishedAt: p.published_at }, rec.keys)).toBeNull();
    }
  });
});
