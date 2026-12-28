// The offline receipt verifier stays on Node's own crypto (30 Nov, owner's constraint for the post-quantum work,
// docs/security/post-quantum.md): approvals and receipts are WebAuthn ES256 and get no ML-DSA, so `npm run
// verify-approval` (src/cli/verifyReceipt.ts), bundled the way a person would carry it away, imports nothing but node:
// built-ins. And where ML-DSA-65 is used (hybrid checkpoints and manifests), it is an extra path loaded lazily: the
// library is never a static import of the checkpoint code, so the Ed25519 checks run without it.
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

async function externals(entry: string): Promise<{ path: string; kind: string }[]> {
  const r = await build({ entryPoints: [entry], bundle: true, platform: "node", packages: "external", format: "esm", metafile: true, write: false, logLevel: "silent" });
  // Every module that went in, not only what the output kept: a lazy import shaken out of one entry is still seen.
  return Object.values(r.metafile.inputs).flatMap((m) => m.imports.filter((i) => i.external).map((i) => ({ path: i.path, kind: i.kind })));
}

describe("dependencies of the offline verifiers", () => {
  it("npm run verify-approval: node: built-ins only (today node:crypto and node:fs)", async () => {
    const ext = await externals("src/cli/verifyReceipt.ts");
    expect(ext.length).toBeGreaterThan(0);
    expect(ext.filter((i) => !i.path.startsWith("node:"))).toEqual([]);
    expect([...new Set(ext.map((i) => i.path))].sort()).toEqual(["node:crypto", "node:fs"]);
  });

  it("the checkpoint and manifest code loads ML-DSA-65 lazily: never a static import", async () => {
    for (const entry of ["src/audit/checkpoint.ts", "src/audit/pack.ts", "src/cli/verifyAudit.ts", "src/proof/bundleSignature.ts", "src/cli/verifyBundle.ts"]) {
      const pq = (await externals(entry)).filter((i) => i.path.startsWith("@noble/post-quantum"));
      expect(pq.length, entry).toBeGreaterThan(0);
      expect(pq.map((i) => i.kind), entry).toEqual(pq.map(() => "dynamic-import"));
    }
  });

  // 4 Dec: Purser's signature on a proof bundle is Ed25519 + ML-DSA-65. The /verify page's checks are plain JavaScript
  // (PROOF_VERIFY_JS, WebCrypto only): they check the Ed25519 half and say the ML-DSA-65 half was NOT checked; the
  // library is never in the page's script.
  it("the /verify page's checks import nothing: plain WebCrypto only, no ML-DSA-65 library", async () => {
    expect(await externals("src/proof/bundle.ts")).toEqual([]);
    const { PROOF_VERIFY_JS } = await import("../src/proof/bundle.js");
    expect(PROOF_VERIFY_JS).not.toMatch(/\bimport\b|\brequire\(|noble|ml_dsa(?!_only)/);
  });
});
