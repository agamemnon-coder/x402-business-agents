// The Cryptography Bill of Materials (docs/security/cbom.cdx.json, CycloneDX 1.7; npm run cbom, scripts/cbom.ts) cannot
// go stale: this test greps the product code (src, cloud/src, worker/src, notary/src, pq-authenticator/src; generated *.gen.ts copies aside) for every
// cryptographic primitive it imports or calls (node:crypto, WebCrypto algorithm names, the noble and viem imports), with
// its own list of what each token means, and holds the CBOM to it: every primitive found is an asset there, and every
// file that uses it is among that asset's occurrences. A token this test does not know fails it, so a new algorithm
// cannot slip in unlisted. And the committed file is what the script generates now.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCbom, CBOM_PATH, SCAN_ROOTS } from "../scripts/cbom.js";

interface Component { name: string; "bom-ref": string; cryptoProperties: { assetType: string; algorithmProperties?: { nistQuantumSecurityLevel?: number; curve?: string; ellipticCurve?: string; algorithmFamily?: string }; protocolProperties?: { cipherSuites?: { tlsGroups?: string[] }[] } }; evidence?: { occurrences?: { location: string }[] }; properties?: { name: string; value: string }[] }

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|js)$/.test(f) && !/\.gen\.ts$/.test(f) && !/\.d\.ts$/.test(f) ? [p] : [];
  });
}

/** @noble/post-quantum's modules: the asset each import means (ml-dsa.js: none by itself, the parameter set's name does). */
const PQ_MODULES = new Map<string, string | null>([["/ml-dsa.js", null], ["/slh-dsa.js", "SLH-DSA-SHA2-192s"], ["/hybrid.js", "X-Wing (ML-KEM-768 + X25519)"], ["/falcon.js", "Falcon-512 (round 3)"], ["/ml-kem.js", null]]);

/** A file that combines two KEMs itself with the library's combiner (src/sealedout/kem.ts), not X-Wing. */
const combined = (m: RegExpMatchArray) => /\bcreateKitchenSink\b/.test(m.input ?? "");

/**
 * Token (regex over the source) → the asset it means, or a function of the match; null: the token alone names no asset
 * (another token in the same file does). Independent of scripts/cbom.ts.
 */
const TOKENS: [RegExp, (m: RegExpMatchArray) => string | null][] = [
  [/createHash\("([a-z0-9-]+)"/g, (m) => ({ sha256: "SHA-256", sha1: "SHA-1", sha384: "SHA-384", sha512: "SHA-512", shake256: "SHAKE256", shake128: "SHAKE128" })[m[1]!] ?? `unknown hash ${m[1]}`],
  [/"ecdsa-p256-sha256"/g, () => "ECDSA P-256"],
  [/createHmac\("([a-z0-9-]+)"/g, (m) => (m[1] === "sha256" ? "HMAC-SHA-256" : `unknown HMAC ${m[1]}`)],
  [/create(?:Cipheriv|Decipheriv)\("([a-z0-9-]+)"/g, (m) => (m[1] === "aes-256-gcm" ? "AES-256-GCM" : `unknown cipher ${m[1]}`)],
  [/hkdf(?:Sync)?\("([a-z0-9]+)"/g, (m) => (m[1] === "sha256" ? "HKDF-SHA-256" : `unknown HKDF ${m[1]}`)],
  // SHA-3 (FIPS 202) by its node:crypto name: the hashes an evidence record (src/ers/ers.ts) may be renewed onto.
  [/"(sha3-[0-9]+)"/g, (m) => ({ "sha3-256": "SHA3-256", "sha3-512": "SHA3-512" })[m[1]!] ?? `unknown hash ${m[1]}`],
  [/generateKeyPair(?:Sync)?\("([a-z0-9-]+)"/g, (m) => ({ ed25519: "Ed25519", ec: "ECDSA P-256", rsa: "RSA" })[m[1]!] ?? `unknown key type ${m[1]}`],
  [/digest\("(SHA-[0-9]+)"/g, (m) => m[1]!],
  [/"(sha1|sha384|sha512)"/g, (m) => ({ sha1: "SHA-1", sha384: "SHA-384", sha512: "SHA-512" })[m[1]!]!],
  [/"(ECDSA|ECDH|HMAC|HKDF|AES-GCM|AES-CBC|AES-CTR|AES-KW|RSA-OAEP|RSA-PSS|RSASSA-PKCS1-v1_5|PBKDF2|X25519)"/g, (m) => ({ ECDSA: "ECDSA P-256", ECDH: "ECDH P-256", HMAC: "HMAC-SHA-256", HKDF: "HKDF-SHA-256", "AES-GCM": "AES-GCM", "RSASSA-PKCS1-v1_5": "RSA", "RSA-OAEP": "RSA-OAEP", PBKDF2: "PBKDF2-HMAC-SHA-256", "RSA-PSS": "RSASSA-PSS (RSA-2048+, SHA-256)" })[m[1]!] ?? `unknown WebCrypto ${m[1]}`],
  [/"(ES256|RS256|PS256|EdDSA|ES384)"/g, (m) => ({ ES256: "ECDSA P-256", RS256: "RSA", EdDSA: "Ed25519", PS256: "RSASSA-PSS (RSA-2048+, SHA-256)" })[m[1]!] ?? `unknown JOSE ${m[1]}`],
  [/namedCurve: "([A-Za-z0-9-]+)"/g, (m) => (m[1] === "P-256" || m[1] === "prime256v1" ? "ECDSA P-256" : `unknown curve ${m[1]}`)],
  [/"(?:Ed25519|ed25519)"/g, () => "Ed25519"],
  [/"rsa"/g, () => "RSA"],
  // ML-DSA by the parameter set the file names (since 4 Dec 2026 src/witness/tlog.ts imports the module for ML-DSA-44
  // alone): the import itself names none.
  [/\bml_dsa(44|65|87)\b/g, (m) => `ML-DSA-${m[1]}`],
  [/@noble\/post-quantum\/slh-dsa\.js/g, () => "SLH-DSA-SHA2-192s"],
  // ML-KEM by the parameter set the file names (12 Dec 2026: src/crypto/xwingLean.ts imports the module for ML-KEM-768,
  // X-Wing's lattice half, as its X25519 import below says).
  [/\bml_kem1024\b/g, () => "ML-KEM-1024"],
  // @noble/curves' ed25519 module holds several curves: what a file imports from it names the asset (X25519 only ever
  // inside X-Wing, src/crypto/xwingLean.ts, whose SHA3-256 and SHAKE256 from @noble/hashes are X-Wing's too).
  [/import \{([^}]*)\} from "@noble\/curves\/ed25519\.js"/g, (m) => (/\bed25519\b/.test(m[1]!) ? "Ed25519" : /\bristretto255\b/.test(m[1]!) ? "VOPRF(ristretto255, SHA-512)" : /\bx25519\b/.test(m[1]!) ? (combined(m) ? "X25519 + ML-KEM-1024" : "X-Wing (ML-KEM-768 + X25519)") : null)],
  // An ML-DSA key's OID (RFC 9881) in quotes: where a raw key becomes an SPKI, to fingerprint it or to hand it to the
  // platform's own ML-DSA as the second verifier (src/crypto/pqVerify.ts).
  [/"2\.16\.840\.1\.101\.3\.4\.3\.(17|18|19)"/g, (m) => ({ "17": "ML-DSA-44", "18": "ML-DSA-65", "19": "ML-DSA-87" })[m[1]!]!],
  // @noble/curves' nist module: the curve the file imports names the asset (src/proof/verifyIndependent.ts: p256 for ES256).
  [/import \{([^}]*)\} from "@noble\/curves\/nist\.js"/g, (m) => (/\bp256\b/.test(m[1]!) ? "ECDSA P-256" : `unknown nist curve in ${m[1]!.trim()}`)],
  [/from "@noble\/([a-z-]+)([^"]*)"/g, (m) => (m[1] === "post-quantum" ? (m[2] === "/hybrid.js" && combined(m) ? "X25519 + ML-KEM-1024" : PQ_MODULES.has(m[2]!) ? PQ_MODULES.get(m[2]!)! : `unknown post-quantum ${m[2]}`) : m[1] === "curves" ? (m[2] === "/ed25519.js" || m[2] === "/nist.js" ? null : `unknown curve module ${m[2]}`) : m[0].includes("@noble/hashes/scrypt") ? "scrypt" : m[0].includes("@noble/hashes/sha3.js") ? null : m[0].includes("@noble/hashes/sha2.js") ? "SHA-256" : `unknown noble ${m[1]}`)],
  [/\bFRODOKEM_976_SHAKE\b/g, () => "FrodoKEM-976-SHAKE"],
  // Pre-standard (4 Dec 2026): HQC of the specification v5.1 by its library, Falcon round 3 by its module (above).
  [/"@webpqc\/hqc"/g, () => "HQC-256 (specification v5.1)"],
  [/\bkeccak256\b/g, () => "Keccak-256"],
  // RFC 9497's OPRF over the ristretto255 group (src/fraudintel/voprf.ts): the group's name in the code.
  [/\bristretto255\b/g, () => "VOPRF(ristretto255, SHA-512)"],
  [/\b(?:privateKeyToAccount|signTypedData|recoverTypedDataAddress|secp256k1)\b/g, () => "ECDSA secp256k1"],
  [/\b(?:randomBytes|getRandomValues|randomUUID)\b/g, () => "CSPRNG"],
  // Homomorphic encryption (4 Dec; src/fhe/): Microsoft SEAL's BFV through node-seal, the FHE prototype's only scheme.
  [/"node-seal(?:\/[a-z]+)?"/g, () => "BFV (homomorphic encryption, N=16384, log q=410, t=65537)"],
];

const root = new URL("..", import.meta.url).pathname;
const found = new Map<string, Set<string>>();
for (const dir of SCAN_ROOTS) {
  for (const f of files(join(root, dir))) {
    const rel = f.slice(root.length);
    const text = readFileSync(f, "utf8");
    for (const [re, name] of TOKENS) for (const m of text.matchAll(re)) {
      const n = name(m);
      if (n === null) continue;
      if (!found.has(n)) found.set(n, new Set());
      found.get(n)!.add(rel);
    }
  }
}

describe("the Cryptography Bill of Materials", () => {
  const committed = JSON.parse(readFileSync(join(root, CBOM_PATH), "utf8")) as { bomFormat: string; specVersion: string; components: Component[] };

  it("is CycloneDX 1.7, and the committed file is what npm run cbom generates now", () => {
    expect(committed).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.7" });
    expect(`${JSON.stringify(buildCbom(), null, 2)}\n`).toBe(readFileSync(join(root, CBOM_PATH), "utf8"));
  });

  it("uses CycloneDX 1.7's crypto fields: ellipticCurve and algorithmFamily from its enums, never the deprecated curve", () => {
    // Copied from https://cyclonedx.org/schema/cryptography-defs.schema.json (1.7): the values this file may use.
    const curves = ["nist/P-256", "nist/P-384", "other/Ed25519", "other/Curve25519", "secg/secp256k1", "x962/prime256v1"];
    const families = ["AES", "ECDH", "ECDSA", "EdDSA", "HKDF", "HMAC", "ML-DSA", "ML-KEM", "RSAES-OAEP", "RSASSA-PKCS1", "SHA-1", "SHA-2", "SHA-3", "SLH-DSA"];
    for (const c of committed.components) {
      const a = c.cryptoProperties.algorithmProperties;
      expect({ c: c.name, curve: a?.curve }).toEqual({ c: c.name, curve: undefined });
      if (a?.ellipticCurve !== undefined) expect({ c: c.name, ok: curves.includes(a.ellipticCurve) }).toEqual({ c: c.name, ok: true });
      if (a?.algorithmFamily !== undefined) expect({ c: c.name, ok: families.includes(a.algorithmFamily) }).toEqual({ c: c.name, ok: true });
    }
    const by = (n: string) => committed.components.find((c) => c.name === n)!.cryptoProperties.algorithmProperties!;
    expect([by("Ed25519").ellipticCurve, by("ECDSA P-256").ellipticCurve, by("ML-DSA-87").algorithmFamily]).toEqual(["other/Ed25519", "nist/P-256", "ML-DSA"]);
    const tls = committed.components.find((c) => c.name === "TLS 1.3 (Cloudflare edge)")!;
    expect(tls.cryptoProperties.protocolProperties!.cipherSuites!.every((s) => s.tlsGroups?.includes("X25519MLKEM768"))).toBe(true);
  });

  it("knows every cryptographic token the code uses (none unknown)", () => {
    expect([...found.keys()].filter((k) => k.startsWith("unknown"))).toEqual([]);
    expect(found.size).toBeGreaterThan(10);
  });

  it("lists every primitive the code uses, with every file that uses it", () => {
    const byName = new Map(committed.components.map((c) => [c.name, c]));
    for (const [name, where] of found) {
      // AES-GCM in WebCrypto names its key length elsewhere: it is AES-256-GCM (sealed fields) or AES-128-GCM (Web Push).
      const assets = name === "AES-GCM" ? ["AES-256-GCM", "AES-128-GCM"] : [name];
      const listed = assets.map((a) => byName.get(a)).filter((c): c is Component => c !== undefined);
      expect({ name, listed: listed.length === assets.length }).toEqual({ name, listed: true });
      const locations = new Set(listed.flatMap((c) => c.evidence?.occurrences?.map((o) => o.location) ?? []));
      for (const f of where) expect({ name, f, listed: locations.has(f) }).toEqual({ name, f, listed: true });
    }
  });

  it("says each asset's quantum status, and the post-quantum ones by name", () => {
    for (const c of committed.components) {
      expect({ c: c.name, status: c.properties?.some((p) => p.name === "purser:quantum-status" && p.value.length > 20) }).toEqual({ c: c.name, status: true });
    }
    const level = (n: string) => committed.components.find((c) => c.name === n)?.cryptoProperties.algorithmProperties?.nistQuantumSecurityLevel;
    expect(level("ML-DSA-65")).toBe(3);
    expect(level("Ed25519")).toBe(0);
    expect(level("ECDSA P-256")).toBe(0);
    const tls = committed.components.find((c) => c.name === "TLS 1.3 (Cloudflare edge)");
    expect(JSON.stringify(tls)).toContain("X25519MLKEM768");
    // The security index gives the count, in bold in its row; post-quantum.md names the library's exact version.
    expect(readFileSync(join(root, "docs/security/README.md"), "utf8")).toContain(`**${committed.components.length}** cryptographic assets in the CBOM`);
    const pinned = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies["@noble/post-quantum"]!;
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    expect(readFileSync(join(root, "docs/security/post-quantum.md"), "utf8")).toContain(`@noble/post-quantum@${pinned}`);
  });
});
