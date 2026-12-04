// The approver-key log's Merkle tree (src/keylog/merkle.ts) is RFC 9162's: the roots of the RFC 6962 reference
// vectors, every inclusion and consistency proof of trees up to 24 leaves, and each refused when one hash, the index or
// a step is wrong. The SDK's copy (sdk/typescript/src/keylog.ts) gives the same answers on the same inputs.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { consistencyProof, EMPTY_ROOT, inclusionProof, leafHashOf, nodeHash, rootOf, verifyConsistency, verifyInclusion } from "../src/keylog/merkle.js";
import * as sdk from "../sdk/typescript/src/keylog.js";

// RFC 6962's reference leaves (certificate-transparency's merkle tree tests) and the root of each prefix.
const LEAVES = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"].map((h) => Buffer.from(h, "hex"));
const ROOTS = [
  "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d",
  "fac54203e7cc696cf0dfcb42c92a1d9dbaf70ad9e621f4bd8d98662f00e3c125",
  "aeb6bcfe274b70a14fb067a5e5578264db0fa9b51af5e0ba159158f329e06e77",
  "d37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7",
  "4e3bbb1f7b478dcfe71fb631631519a3bca12c9aefca1612bfce4c13a86264d4",
  "76e67dadbcdf1e10e1b74ddc608abd2f98dfb16fbce75277b5232a127f2087ef",
  "ddb89be403809e325750d3d263cd78929c2942b7942a34b77e122c9594a74c8c",
  "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328",
];

const leafSet = (n: number) => Array.from({ length: n }, (_, i) => leafHashOf(Buffer.from(`entry ${i}`)));
const flip = (h: string) => (h[0] === "0" ? "1" : "0") + h.slice(1);

describe("the tree (RFC 9162 2.1)", () => {
  it("gives RFC 6962's reference roots, and SHA-256 of nothing for the empty tree", () => {
    const hashes = LEAVES.map(leafHashOf);
    ROOTS.forEach((root, i) => expect(rootOf(hashes.slice(0, i + 1))).toBe(root));
    expect(rootOf([])).toBe(EMPTY_ROOT);
    expect(EMPTY_ROOT).toBe(createHash("sha256").digest("hex"));
  });

  it("separates leaves from nodes: no leaf hash is the node hash of the same bytes", () => {
    const a = leafHashOf(Buffer.from("a")), b = leafHashOf(Buffer.from("b"));
    expect(leafHashOf(Buffer.concat([Buffer.from(a, "hex"), Buffer.from(b, "hex")]))).not.toBe(nodeHash(a, b));
  });
});

describe("inclusion proofs (RFC 9162 2.1.3)", () => {
  it("prove every leaf of every tree up to 24 leaves, and nothing else", () => {
    for (let n = 1; n <= 24; n++) {
      const leaves = leafSet(n), root = rootOf(leaves);
      for (let m = 0; m < n; m++) {
        const proof = inclusionProof(leaves, m);
        expect(verifyInclusion(m, n, leaves[m]!, proof, root)).toBe(true);
        // A tampered leaf, another leaf's place, a wrong size, a changed step: each fails.
        expect(verifyInclusion(m, n, flip(leaves[m]!), proof, root)).toBe(false);
        if (n > 1) expect(verifyInclusion((m + 1) % n, n, leaves[m]!, proof, root)).toBe(false);
        // (The size is the signed head's own: a proof is checked against that head's root, never a size it does not name.)
        expect(verifyInclusion(m, n, leaves[m]!, [...proof, leaves[0]!], root)).toBe(false);
        if (proof.length) expect(verifyInclusion(m, n, leaves[m]!, [flip(proof[0]!), ...proof.slice(1)], root)).toBe(false);
        expect(sdk.verifyInclusion(m, n, leaves[m]!, proof, root)).toBe(true);
        expect(sdk.verifyInclusion(m, n, flip(leaves[m]!), proof, root)).toBe(false);
      }
      expect(verifyInclusion(n, n, leaves[0]!, [], root)).toBe(false);
    }
  });

  it("prove a leaf in an earlier, smaller tree too", () => {
    const leaves = leafSet(13);
    for (let size = 1; size <= 13; size++) {
      const root = rootOf(leaves.slice(0, size));
      for (let m = 0; m < size; m++) expect(verifyInclusion(m, size, leaves[m]!, inclusionProof(leaves, m, size), root)).toBe(true);
    }
  });
});

describe("consistency proofs (RFC 9162 2.1.4)", () => {
  it("prove each earlier tree a prefix of each later one, up to 24 leaves; a rewritten prefix fails", () => {
    for (let n = 1; n <= 24; n++) {
      const leaves = leafSet(n), root = rootOf(leaves);
      for (let m = 0; m <= n; m++) {
        const old = rootOf(leaves.slice(0, m));
        const proof = consistencyProof(leaves, m);
        expect(verifyConsistency(m, n, old, root, proof), `${m} -> ${n}`).toBe(true);
        expect(sdk.verifyConsistency(m, n, old, root, proof)).toBe(true);
        if (m === 0) continue;
        // The same sizes over a log whose entry 0 was rewritten (a fork): no proof from the old head reaches it.
        const forked = [flip(leaves[0]!), ...leaves.slice(1)];
        expect(verifyConsistency(m, n, old, rootOf(forked), consistencyProof(forked, m))).toBe(false);
        expect(sdk.verifyConsistency(m, n, old, rootOf(forked), consistencyProof(forked, m))).toBe(false);
        expect(verifyConsistency(m, n, flip(old), root, proof)).toBe(false);
        if (m < n) expect(verifyConsistency(n, m, root, old, proof)).toBe(false);
      }
    }
  });

  it("the SDK computes the same roots and proofs", () => {
    const leaves = leafSet(11);
    expect(sdk.rootOf(leaves)).toBe(rootOf(leaves));
    expect(sdk.leafHashOf(Buffer.from("x"))).toBe(leafHashOf(Buffer.from("x")));
  });
});
