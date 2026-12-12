// The catalogue: each cryptographic asset the scanner knows, its CycloneDX 1.6 algorithm properties, and the source
// patterns that find it, per language. Generalised from Purser's own CBOM generator (scripts/cbom.ts): the same
// assets, refs and properties, and for JavaScript/TypeScript the same patterns, with Purser's own names (its wrappers,
// its file paths) taken out; a repository teaches the scanner its own wrappers in .pq-scan.json (config.ts).
//
// JavaScript/TypeScript is the supported language. Python, Go and Java/Kotlin have simple regular-expression stubs:
// PARTIAL, they find common standard-library and well-known library calls only, and miss anything indirect.

export type Primitive = "drbg" | "mac" | "signature" | "hash" | "kdf" | "key-agree" | "kem" | "ae" | "block-cipher" | "stream-cipher" | "pke" | "other";
export type CryptoFunction = "generate" | "keygen" | "encrypt" | "decrypt" | "digest" | "tag" | "keyderive" | "sign" | "verify" | "encapsulate" | "decapsulate" | "other";
export type Language = "js" | "python" | "go" | "java";

/** Whether a language's detectors are complete enough to rely on, or a partial stub. */
export const LANGUAGE_SUPPORT: Readonly<Record<Language, "supported" | "partial">> = { js: "supported", python: "partial", go: "partial", java: "partial" };

/** A file uses the asset when its text matches any of `any` and, if given, every `all` and none of `none`. */
export interface Pattern { any: RegExp[]; all?: RegExp[]; none?: RegExp[] }

export interface AlgorithmProperties {
  primitive: Primitive;
  parameterSetIdentifier?: string;
  curve?: string;
  mode?: string;
  cryptoFunctions: CryptoFunction[];
  classicalSecurityLevel?: number;
  /** NIST post-quantum security category (0: none, i.e. broken by a large quantum computer, or not claimed). */
  nistQuantumSecurityLevel: number;
}

export interface CatalogueAsset {
  name: string;
  /** CycloneDX bom-ref; also the id config and SARIF rules use. */
  ref: string;
  oid?: string;
  algorithm?: AlgorithmProperties;
  protocol?: { type: "tls"; version: string };
  /** What a large quantum computer does to it, in one or two sentences. */
  quantum: string;
  /** Per language, how a file is found to use it; a path pattern matches the file's repository-relative path. */
  detect: Partial<Record<Language, Pattern>> & { path?: RegExp };
}

const q = `["'\`]`;
/** A quoted string literal, in any of JavaScript's three quotes. */
const lit = (s: string) => new RegExp(`${q}${s}${q}`);
const any = (...res: RegExp[]): Pattern => ({ any: res });

export const CATALOGUE: readonly CatalogueAsset[] = [
  {
    name: "SHA-256", ref: "crypto/algorithm/sha-256", oid: "2.16.840.1.101.3.4.2.1",
    algorithm: { primitive: "hash", parameterSetIdentifier: "256", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    quantum: "Not broken by a known quantum attack: Grover's search leaves about 128 bits against preimages (NIST category 2).",
    detect: {
      js: any(new RegExp(`createHash\\(${q}sha256${q}`), new RegExp(`digest\\(${q}SHA-256${q}`), new RegExp(`hash: ${q}SHA-256${q}`), /@noble\/hashes\/sha2(?:56)?(?:\.js)?["']/),
      python: any(/hashlib\.sha256\b/, /hashes\.SHA256\(/, /hashlib\.new\(["']sha256["']/),
      go: any(/\bsha256\.(?:New|Sum256)\(/),
      java: any(/MessageDigest\.getInstance\("SHA-256"\)/),
    },
  },
  {
    name: "SHA-384", ref: "crypto/algorithm/sha-384", oid: "2.16.840.1.101.3.4.2.2",
    algorithm: { primitive: "hash", parameterSetIdentifier: "384", cryptoFunctions: ["digest"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 4 },
    quantum: "Not broken by a known quantum attack (NIST category 4).",
    detect: {
      js: any(lit("sha384"), new RegExp(`digest\\(${q}SHA-384${q}`)),
      python: any(/hashlib\.sha384\b/, /hashes\.SHA384\(/),
      go: any(/\bsha512\.(?:New384|Sum384)\(/),
      java: any(/MessageDigest\.getInstance\("SHA-384"\)/),
    },
  },
  {
    name: "SHA-512", ref: "crypto/algorithm/sha-512", oid: "2.16.840.1.101.3.4.2.3",
    algorithm: { primitive: "hash", parameterSetIdentifier: "512", cryptoFunctions: ["digest"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Not broken by a known quantum attack (NIST category 5).",
    detect: {
      js: any(lit("sha512"), new RegExp(`digest\\(${q}SHA-512${q}`)),
      python: any(/hashlib\.sha512\b/, /hashes\.SHA512\(/),
      go: any(/\bsha512\.(?:New|Sum512)\(/),
      java: any(/MessageDigest\.getInstance\("SHA-512"\)/),
    },
  },
  {
    name: "SHA-1", ref: "crypto/algorithm/sha-1", oid: "1.3.14.3.2.26",
    algorithm: { primitive: "hash", parameterSetIdentifier: "160", cryptoFunctions: ["digest"], classicalSecurityLevel: 63, nistQuantumSecurityLevel: 0 },
    quantum: "Already broken for collisions without a quantum computer; below any minimum for integrity or signatures.",
    detect: {
      js: any(lit("sha1"), new RegExp(`digest\\(${q}SHA-1${q}`)),
      python: any(/hashlib\.sha1\b/, /hashes\.SHA1\(/),
      go: any(/\bsha1\.(?:New|Sum)\(/),
      java: any(/MessageDigest\.getInstance\("SHA-?1"\)/),
    },
  },
  {
    name: "SHAKE256", ref: "crypto/algorithm/shake256", oid: "2.16.840.1.101.3.4.2.12",
    algorithm: { primitive: "hash", parameterSetIdentifier: "512 (64-byte output)", cryptoFunctions: ["digest"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Not broken by a known quantum attack (an extendable-output function of the SHA-3 family; at 64 bytes of output, NIST category 5).",
    detect: { js: any(new RegExp(`createHash\\(${q}shake256${q}`)), python: any(/hashlib\.shake_256\b/), go: any(/\bsha3\.(?:NewShake256|ShakeSum256)\(/) },
  },
  {
    name: "SHAKE128", ref: "crypto/algorithm/shake128", oid: "2.16.840.1.101.3.4.2.11",
    algorithm: { primitive: "hash", parameterSetIdentifier: "256 (variable output)", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    quantum: "Not broken by a known quantum attack (an extendable-output function of the SHA-3 family; NIST category 2).",
    detect: { js: any(new RegExp(`createHash\\(${q}shake128${q}`)), python: any(/hashlib\.shake_128\b/), go: any(/\bsha3\.(?:NewShake128|ShakeSum128)\(/) },
  },
  {
    name: "SHA3-256", ref: "crypto/algorithm/sha3-256", oid: "2.16.840.1.101.3.4.2.8",
    algorithm: { primitive: "hash", parameterSetIdentifier: "256", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    quantum: "Not broken by a known quantum attack: Grover's search leaves about 128 bits against preimages (NIST category 2).",
    detect: { js: any(lit("sha3-256")), python: any(/hashlib\.sha3_256\b/), go: any(/\bsha3\.(?:New256|Sum256)\(/) },
  },
  {
    name: "SHA3-512", ref: "crypto/algorithm/sha3-512", oid: "2.16.840.1.101.3.4.2.10",
    algorithm: { primitive: "hash", parameterSetIdentifier: "512", cryptoFunctions: ["digest"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Not broken by a known quantum attack (NIST category 5).",
    detect: { js: any(lit("sha3-512")), python: any(/hashlib\.sha3_512\b/), go: any(/\bsha3\.(?:New512|Sum512)\(/) },
  },
  {
    name: "MD5", ref: "crypto/algorithm/md5", oid: "1.2.840.113549.2.5",
    algorithm: { primitive: "hash", parameterSetIdentifier: "128", cryptoFunctions: ["digest"], classicalSecurityLevel: 0, nistQuantumSecurityLevel: 0 },
    quantum: "Broken for collisions today, quantum computer or not; never fit for integrity or signatures.",
    detect: {
      js: any(lit("md5")),
      python: any(/hashlib\.md5\b/, /hashes\.MD5\(/),
      go: any(/\bmd5\.(?:New|Sum)\(/),
      java: any(/MessageDigest\.getInstance\("MD5"\)/),
    },
  },
  {
    name: "HMAC-SHA-256", ref: "crypto/algorithm/hmac-sha-256", oid: "1.2.840.113549.2.9",
    algorithm: { primitive: "mac", parameterSetIdentifier: "256", cryptoFunctions: ["tag", "verify"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 2 },
    quantum: "Symmetric: Grover's search at most halves the key's strength; a 256-bit key keeps about 128 bits.",
    detect: {
      js: any(new RegExp(`createHmac\\(${q}sha256${q}`), lit("HMAC")),
      python: any(/hmac\.new\([^)]*sha256/, /hashes\.SHA256\(\)[^)]*\)\s*#?\s*hmac/i, /\bHMAC\(\s*\w+\s*,\s*hashes\.SHA256/),
      go: any(/hmac\.New\(\s*sha256\.New/),
      java: any(/Mac\.getInstance\("HmacSHA256"\)/),
    },
  },
  {
    name: "HKDF-SHA-256", ref: "crypto/algorithm/hkdf-sha-256",
    algorithm: { primitive: "kdf", parameterSetIdentifier: "256", cryptoFunctions: ["keyderive"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    quantum: "Symmetric (HMAC-SHA-256 inside): not broken by a known quantum attack.",
    detect: {
      js: any(new RegExp(`hkdf(?:Sync)?\\(${q}sha256${q}`), lit("HKDF")),
      python: any(/\bHKDF\(\s*algorithm\s*=\s*hashes\.SHA256/),
      go: any(/hkdf\.New\(\s*sha256\.New/),
    },
  },
  {
    name: "scrypt", ref: "crypto/algorithm/scrypt",
    algorithm: { primitive: "kdf", parameterSetIdentifier: "N=131072,r=8,p=1", cryptoFunctions: ["keyderive"], classicalSecurityLevel: 0, nistQuantumSecurityLevel: 0 },
    quantum: "A memory-hard password key derivation (RFC 7914), not a public-key algorithm: Grover's search speeds up guessing the password, so the password's own strength is what holds. (Level 0 means no level claimed.)",
    detect: { js: any(/@noble\/hashes\/scrypt(?:\.js)?["']/, new RegExp(`scrypt(?:Sync)?\\(`)), python: any(/hashlib\.scrypt\(/), go: any(/scrypt\.Key\(/) },
  },
  {
    name: "PBKDF2", ref: "crypto/algorithm/pbkdf2",
    algorithm: { primitive: "kdf", cryptoFunctions: ["keyderive"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Symmetric: a quantum computer at most halves the search; its strength is the password's and the iteration count's.",
    detect: {
      js: any(/\bpbkdf2(?:Sync)?\(/, lit("PBKDF2")),
      python: any(/hashlib\.pbkdf2_hmac\(/, /\bPBKDF2HMAC\(/),
      go: any(/\bpbkdf2\.Key\(/),
      java: any(/SecretKeyFactory\.getInstance\("PBKDF2/),
    },
  },
  {
    name: "AES-256-GCM", ref: "crypto/algorithm/aes-256-gcm", oid: "2.16.840.1.101.3.4.1.46",
    algorithm: { primitive: "ae", parameterSetIdentifier: "256", mode: "gcm", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Grover's search leaves about 128 bits: fine against harvest-now-decrypt-later.",
    detect: {
      js: { any: [new RegExp(`create(?:Cipheriv|Decipheriv)\\(${q}aes-256-gcm${q}`), lit("AES-GCM")], none: [/aes128gcm/] },
      python: any(/\bAESGCM\(/),
      go: any(/cipher\.NewGCM\(/),
      java: any(/Cipher\.getInstance\("AES\/GCM/),
    },
  },
  {
    name: "AES-128-GCM", ref: "crypto/algorithm/aes-128-gcm", oid: "2.16.840.1.101.3.4.1.6",
    algorithm: { primitive: "ae", parameterSetIdentifier: "128", mode: "gcm", cryptoFunctions: ["encrypt"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Grover's search leaves about 64 bits in theory: prefer AES-256 where the format allows.",
    detect: {
      js: { any: [new RegExp(`create(?:Cipheriv|Decipheriv)\\(${q}aes-128-gcm${q}`), /aes128gcm/], all: [/["'`]aes-128-gcm["'`]|"AES-GCM"|'AES-GCM'|`AES-GCM`/] },
    },
  },
  {
    name: "AES-CBC", ref: "crypto/algorithm/aes-cbc",
    algorithm: { primitive: "block-cipher", mode: "cbc", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "The cipher survives Grover's search at 256 bits; CBC without a MAC is malleable today (padding oracles), quantum or not.",
    detect: {
      js: any(new RegExp(`create(?:Cipheriv|Decipheriv)\\(${q}aes-(?:128|192|256)-cbc${q}`), lit("AES-CBC")),
      python: any(/modes\.CBC\(/, /AES\.MODE_CBC/),
      go: any(/cipher\.NewCBC(?:En|De)crypter\(/),
      java: any(/Cipher\.getInstance\("AES\/CBC/),
    },
  },
  {
    name: "ChaCha20-Poly1305", ref: "crypto/algorithm/chacha20-poly1305",
    algorithm: { primitive: "ae", parameterSetIdentifier: "256", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "A 256-bit key: Grover's search leaves about 128 bits.",
    detect: {
      js: any(new RegExp(`create(?:Cipheriv|Decipheriv)\\(${q}chacha20-poly1305${q}`), /\bchacha20poly1305\b/),
      python: any(/\bChaCha20Poly1305\(/),
      go: any(/chacha20poly1305\.New/),
    },
  },
  {
    name: "Ed25519", ref: "crypto/algorithm/ed25519", oid: "1.3.101.112",
    algorithm: { primitive: "signature", curve: "Edwards25519", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm on a large quantum computer: pair it with ML-DSA where a signature must last.",
    detect: {
      js: any(new RegExp(`${q}(?:Ed25519|ed25519)${q}`), /\bed25519\.(?:sign|verify|getPublicKey)\(/, /\{[^}]*\bed25519\b[^}]*\}\s*from\s*["']@noble\/curves\/ed25519(?:\.js)?["']/),
      python: any(/\bEd25519PrivateKey\b/, /\bEd25519PublicKey\b/, /nacl\.signing/),
      go: any(/\bed25519\.(?:Sign|Verify|GenerateKey)\(/),
      java: any(/"Ed25519"/),
    },
  },
  {
    name: "X25519", ref: "crypto/algorithm/x25519", oid: "1.3.101.110",
    algorithm: { primitive: "key-agree", curve: "Curve25519", cryptoFunctions: ["keygen", "keyderive"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm: a recorded exchange can be decrypted later (harvest now, decrypt later). Pair it with ML-KEM (X25519MLKEM768).",
    detect: {
      js: any(lit("X25519"), lit("x25519"), /\bx25519\.(?:getSharedSecret|getPublicKey)\(/),
      python: any(/\bX25519PrivateKey\b/),
      go: any(/\becdh\.X25519\(\)/, /curve25519\.X25519\(/),
      java: any(/KeyAgreement\.getInstance\("X25519"\)/),
    },
  },
  {
    name: "ML-DSA-65", ref: "crypto/algorithm/ml-dsa-65", oid: "2.16.840.1.101.3.4.3.18",
    algorithm: { primitive: "signature", parameterSetIdentifier: "65", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    quantum: "Post-quantum (FIPS 204, module-lattice), NIST category 3.",
    detect: {
      js: any(/\bml_dsa65\b/, new RegExp(`name:\\s*${q}ML-DSA-65${q}`)),
      python: any(/["']ML-DSA-65["']/, /\bml_dsa_65\b/i),
      go: any(/\bmldsa65\./),
      java: any(/"ML-DSA-65"/, /MLDSAParameterSpec\.ml_dsa_65/),
    },
  },
  {
    name: "SLH-DSA-SHA2-192s", ref: "crypto/algorithm/slh-dsa-sha2-192s", oid: "2.16.840.1.101.3.4.3.22",
    algorithm: { primitive: "signature", parameterSetIdentifier: "192s", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    quantum: "Post-quantum (FIPS 205, stateless hash-based): rests only on its hash function.",
    detect: {
      js: any(/@noble\/post-quantum\/slh-dsa(?:\.js)?["']/, /(?<!["'`])\bslh_dsa_sha2_192s\b(?!["'`])/),
      python: any(/["']SLH-DSA-SHA2-192s["']/i),
      java: any(/"SLH-DSA-SHA2-192S"/i),
    },
  },
  {
    name: "ML-DSA-44", ref: "crypto/algorithm/ml-dsa-44", oid: "2.16.840.1.101.3.4.3.17",
    algorithm: { primitive: "signature", parameterSetIdentifier: "44", cryptoFunctions: ["verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    quantum: "Post-quantum (FIPS 204, module-lattice), NIST category 2.",
    detect: {
      js: any(/\bml_dsa44\b/, new RegExp(`name:\\s*${q}ML-DSA-44${q}`)),
      python: any(/["']ML-DSA-44["']/),
      go: any(/\bmldsa44\./),
      java: any(/"ML-DSA-44"/),
    },
  },
  {
    name: "ML-DSA-87", ref: "crypto/algorithm/ml-dsa-87", oid: "2.16.840.1.101.3.4.3.19",
    algorithm: { primitive: "signature", parameterSetIdentifier: "87", cryptoFunctions: ["verify"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Post-quantum (FIPS 204, module-lattice), NIST category 5.",
    detect: {
      js: any(/\bml_dsa87\b/, new RegExp(`name:\\s*${q}ML-DSA-87${q}`)),
      python: any(/["']ML-DSA-87["']/),
      go: any(/\bmldsa87\./),
      java: any(/"ML-DSA-87"/),
    },
  },
  {
    name: "ML-KEM-768", ref: "crypto/algorithm/ml-kem-768", oid: "2.16.840.1.101.3.4.4.2",
    algorithm: { primitive: "kem", parameterSetIdentifier: "768", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    quantum: "Post-quantum (FIPS 203, module-lattice), NIST category 3.",
    detect: {
      js: any(/\bml_kem768\b/, new RegExp(`name:\\s*${q}ML-KEM-768${q}`)),
      python: any(/["']ML-KEM-768["']/, /\bKyber768\b/),
      go: any(/\bmlkem\.(?:GenerateKey768|NewEncapsulationKey768)\(/),
      java: any(/"ML-KEM-768"/),
    },
  },
  {
    name: "ML-KEM-1024", ref: "crypto/algorithm/ml-kem-1024", oid: "2.16.840.1.101.3.4.4.3",
    algorithm: { primitive: "kem", parameterSetIdentifier: "1024", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Post-quantum (FIPS 203, module-lattice), NIST category 5: the KEM CNSA 2.0 names.",
    detect: {
      js: any(/\bml_kem1024\b/, new RegExp(`name:\\s*${q}ML-KEM-1024${q}`)),
      python: any(/["']ML-KEM-1024["']/, /\bKyber1024\b/),
      go: any(/\bmlkem\.(?:GenerateKey1024|NewEncapsulationKey1024)\(/),
      java: any(/"ML-KEM-1024"/),
    },
  },
  {
    name: "ECDSA P-256", ref: "crypto/algorithm/ecdsa-p256", oid: "1.2.840.10045.4.3.2",
    algorithm: { primitive: "signature", curve: "nist/P-256", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm: pair it with ML-DSA where a signature must last.",
    detect: {
      js: any(lit("ECDSA"), lit("ES256"), new RegExp(`namedCurve: ${q}(?:P-256|prime256v1)${q}`), new RegExp(`generateKeyPair(?:Sync)?\\(${q}ec${q}`), /\bp256\.(?:sign|verify)\(/),
      python: any(/ec\.SECP256R1\(/, /\bec\.ECDSA\(/),
      go: any(/\becdsa\.(?:Sign|Verify|SignASN1|VerifyASN1|GenerateKey)\(/),
      java: any(/Signature\.getInstance\("SHA256withECDSA"\)/),
    },
  },
  {
    name: "ECDH P-256", ref: "crypto/algorithm/ecdh-p256", oid: "1.2.840.10045.2.1",
    algorithm: { primitive: "key-agree", curve: "nist/P-256", cryptoFunctions: ["keygen", "keyderive"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm: a recorded exchange can be decrypted later (harvest now, decrypt later).",
    detect: {
      js: any(lit("ECDH"), /\bcreateECDH\(/),
      python: any(/\bec\.ECDH\(/),
      go: any(/\becdh\.P256\(\)/),
      java: any(/KeyAgreement\.getInstance\("ECDH"\)/),
    },
  },
  {
    name: "RSA", ref: "crypto/algorithm/rsa", oid: "1.2.840.113549.1.1.11",
    algorithm: { primitive: "signature", parameterSetIdentifier: "2048+", cryptoFunctions: ["verify", "sign"], classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm; RSA-2048 (112 bits) is deprecated under NIST IR 8547 after 2030.",
    detect: {
      js: any(lit("RSASSA-PKCS1-v1_5"), lit("RS256"), lit("rsa"), lit("RSA-PSS"), lit("PS256"), new RegExp(`generateKeyPair(?:Sync)?\\(${q}rsa${q}`)),
      python: any(/rsa\.generate_private_key\(/, /padding\.PKCS1v15\(\)/, /padding\.PSS\(/),
      go: any(/\brsa\.(?:GenerateKey|SignPKCS1v15|VerifyPKCS1v15|SignPSS|VerifyPSS)\(/),
      java: any(/KeyPairGenerator\.getInstance\("RSA"\)/, /Signature\.getInstance\("SHA256withRSA"\)/),
    },
  },
  {
    name: "RSA-OAEP", ref: "crypto/algorithm/rsa-oaep", oid: "1.2.840.113549.1.1.7",
    algorithm: { primitive: "pke", parameterSetIdentifier: "2048+", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm: a recorded exchange can be opened later (harvest now, decrypt later).",
    detect: {
      js: any(new RegExp(`${q}RSA-OAEP(?:-256)?${q}`), /RSA_PKCS1_OAEP_PADDING/),
      python: any(/padding\.OAEP\(/),
      go: any(/\brsa\.(?:EncryptOAEP|DecryptOAEP)\(/),
      java: any(/Cipher\.getInstance\("RSA\/ECB\/OAEP/),
    },
  },
  {
    name: "ECDSA secp256k1", ref: "crypto/algorithm/ecdsa-secp256k1",
    algorithm: { primitive: "signature", curve: "secg/secp256k1", cryptoFunctions: ["sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm, as for every EVM chain today; the chain would have to move.",
    detect: {
      js: any(/\b(?:privateKeyToAccount|signTypedData|recoverTypedDataAddress|secp256k1)\b/),
      python: any(/\bSECP256K1\(/, /eth_account/),
      go: any(/\bsecp256k1\./),
    },
  },
  {
    name: "Keccak-256", ref: "crypto/algorithm/keccak-256",
    algorithm: { primitive: "hash", parameterSetIdentifier: "256", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    quantum: "Not broken by a known quantum attack (as SHA-256).",
    detect: {
      js: any(/\bkeccak256\b/, /\bkeccak_256\b/),
      python: any(/\bkeccak\b/i),
      go: any(/sha3\.NewLegacyKeccak256\(/),
    },
  },
  {
    name: "CSPRNG", ref: "crypto/algorithm/csprng",
    algorithm: { primitive: "drbg", cryptoFunctions: ["generate"], nistQuantumSecurityLevel: 0 },
    quantum: "The platform's generator; a quantum computer does not predict it. (Level 0 means no level claimed.)",
    detect: {
      js: any(/\b(?:randomBytes|getRandomValues|randomUUID|randomInt)\b/),
      python: any(/\bsecrets\.token_/, /os\.urandom\(/),
      go: any(/crypto\/rand/),
      java: any(/new SecureRandom\(/),
    },
  },
  {
    name: "Shamir's Secret Sharing over GF(2^8)", ref: "crypto/algorithm/shamir-gf256",
    algorithm: { primitive: "other", parameterSetIdentifier: "k-of-n", cryptoFunctions: ["other"], nistQuantumSecurityLevel: 0 },
    quantum: "Information-theoretically secure: fewer than k shares say nothing about the secret, whatever the attacker's computer.",
    detect: { path: /(?:^|\/)shamir\.(?:ts|js|mjs)$/, js: any(/\/shamir(?:\.js)?["']/) },
  },
  {
    name: "RSASSA-PSS (RSA-2048+, SHA-256)", ref: "crypto/algorithm/rsassa-pss-sha256", oid: "1.2.840.113549.1.1.10",
    algorithm: { primitive: "signature", parameterSetIdentifier: "2048+", cryptoFunctions: ["sign"], classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm on a large quantum computer, like every RSA signature.",
    detect: { js: any(lit("RSA-PSS"), lit("PS256")) },
  },
  {
    name: "RSASSA-PSS (RSA-4096, SHA-384)", ref: "crypto/algorithm/rsassa-pss-4096-sha384", oid: "1.2.840.113549.1.1.10",
    algorithm: { primitive: "signature", parameterSetIdentifier: "4096", cryptoFunctions: ["verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm on a large quantum computer, like every RSA signature.",
    detect: { js: any(lit("1\\.2\\.840\\.113549\\.1\\.1\\.10")) },
  },
  {
    name: "ECDSA P-384", ref: "crypto/algorithm/ecdsa-p384", oid: "1.2.840.10045.4.3.3",
    algorithm: { primitive: "signature", curve: "nist/P-384", cryptoFunctions: ["verify"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm on a large quantum computer, like every elliptic-curve signature.",
    detect: { js: any(lit("secp384r1")), python: any(/ec\.SECP384R1\(/), go: any(/elliptic\.P384\(/) },
  },
  {
    name: "AES-256 key wrapping in the company's KMS", ref: "crypto/algorithm/kms-symmetric-wrap",
    algorithm: { primitive: "ae", parameterSetIdentifier: "256", mode: "gcm", cryptoFunctions: ["encrypt", "decrypt"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Symmetric: Grover's search leaves about 128 bits of a 256-bit key, not broken by a known quantum attack.",
    detect: { js: any(lit("SYMMETRIC_DEFAULT")) },
  },
  {
    name: "VOPRF(ristretto255, SHA-512)", ref: "crypto/algorithm/voprf-ristretto255-sha512",
    algorithm: { primitive: "other", parameterSetIdentifier: "ristretto255-SHA512", curve: "other/Curve25519", mode: "VOPRF (RFC 9497 mode 0x01)", cryptoFunctions: ["keygen", "keyderive", "other"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "An oblivious PRF over a prime-order group of Curve25519: Shor's algorithm breaks its discrete logarithm, so a recorded exchange can be unblinded later.",
    detect: { js: any(/\bristretto255\b/) },
  },
  {
    name: "Rescue-Prime (Rp64_256, Rescue-XLIX)", ref: "crypto/algorithm/rescue-rp64-256",
    algorithm: { primitive: "hash", parameterSetIdentifier: "Goldilocks field (p = 2^64 - 2^32 + 1), state 12, rate 8, capacity 4, 7 rounds, 4-element (256-bit) digest", cryptoFunctions: ["digest"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "An algebraic hash over the Goldilocks field with a 256-bit capacity: Grover leaves about 128 bits for a preimage. Not NIST-standardised.",
    detect: { js: any(/\bRp64_256\b/, /\bRescue-?Prime\b/) },
  },
  {
    name: "STARK (Winterfell 0.13.1: FRI, DEEP-ALI)", ref: "crypto/algorithm/stark-winterfell",
    algorithm: { primitive: "other", parameterSetIdentifier: "AIR purser.payment-policy/v1, 512 x 40 trace; 64 queries, blowup 16, 20 grinding bits, cubic extension of Goldilocks, FRI folding 8; SHA3-256 Merkle commitments and Fiat-Shamir", cryptoFunctions: ["verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Hash-based proofs: soundness rests on the hash's collision resistance and Fiat-Shamir, no lattice or elliptic-curve assumption.",
    detect: { js: any(/\bwinterfell\b/i) },
  },
  {
    name: "X-Wing (ML-KEM-768 + X25519)", ref: "crypto/algorithm/x-wing", oid: "1.3.6.1.4.1.62253.25722",
    algorithm: { primitive: "kem", parameterSetIdentifier: "ML-KEM-768+X25519", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 3 },
    quantum: "Post-quantum hybrid KEM (draft-connolly-cfrg-xwing-kem): a recorded ciphertext stays secret while ML-KEM-768 (FIPS 203) or X25519 holds.",
    detect: { js: any(/@noble\/post-quantum\/hybrid(?:\.js)?["']/, /\bml_kem768_x25519\b/) },
  },
  {
    name: "FrodoKEM-976-SHAKE", ref: "crypto/algorithm/frodokem-976-shake",
    algorithm: { primitive: "kem", parameterSetIdentifier: "FrodoKEM-976-SHAKE (standard, salted)", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 192, nistQuantumSecurityLevel: 3 },
    quantum: "Post-quantum, plain (unstructured) lattice LWE: a conservative KEM on other mathematics than ML-KEM's module lattices; standardised by ISO, not by NIST.",
    detect: { js: any(/\bFRODOKEM_976_SHAKE\b/, lit("FrodoKEM-976-SHAKE")) },
  },
  {
    name: "BFV (homomorphic encryption, N=16384, log q=410, t=65537)", ref: "crypto/algorithm/bfv-n16384-q410",
    algorithm: { primitive: "pke", parameterSetIdentifier: "N=16384, log2 q=410 (7 x 50 + 60 bits), t=65537 (batching), ternary secret, error s.d. 3.2", cryptoFunctions: ["keygen", "encrypt", "decrypt", "other"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Lattice-based (Ring-LWE) fully homomorphic encryption; category 1 is the HomomorphicEncryption.org standard's 128-bit post-quantum estimate, not a NIST evaluation (BFV is not a NIST standard).",
    detect: { js: any(/["']node-seal["']/) },
  },
  {
    name: "HSS/LMS (SHA-256, two levels of H10/W4)", ref: "crypto/algorithm/hss-lms-sha256", oid: "1.2.840.113549.1.9.16.3.17",
    algorithm: { primitive: "signature", parameterSetIdentifier: "HSS L=2, LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4 at both levels (RFC 8554; SP 800-208)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Post-quantum, stateful hash-based (RFC 8554, NIST SP 800-208): rests only on SHA-256; each signature spends a one-time key, so the signer's state must never be reused.",
    detect: { js: any(/\bLMS_SHA256_M32_H(?:5|10|15|20|25)\b/, /\bLMOTS_SHA256_N32_W[1248]\b/), python: any(/["']LMS_SHA256_M32_H\d+["']/) },
  },
  {
    name: "FN-DSA-512 (Falcon)", ref: "crypto/algorithm/fn-dsa-512",
    algorithm: { primitive: "signature", parameterSetIdentifier: "FN-DSA-512", cryptoFunctions: ["sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Post-quantum, NTRU lattice (FIPS 206, not yet published).",
    detect: { js: any(/@noble\/post-quantum\/fn-dsa(?:\.js)?["']/, /\bfn_dsa(?:512|1024)\b/) },
  },
  {
    name: "Falcon-512 (round 3)", ref: "crypto/algorithm/falcon-512-round3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "Falcon-512 (round 3 specification v1.2, detached, variable length)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Post-quantum, NTRU lattice: Falcon's round 3 specification, before FIPS 206; not the standard's FN-DSA.",
    detect: { js: any(/@noble\/post-quantum\/falcon(?:\.js)?["']/, /\bFALCON_512_ROUND3\b/) },
  },
  {
    name: "MAYO-1 (round 3)", ref: "crypto/algorithm/mayo-1-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "MAYO_1 (NIST additional signatures round 3)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Post-quantum candidate, multivariate (MAYO): NIST additional signatures round 3, not a standard.",
    detect: { js: any(/["'`]mayo-1-r3["'`]/) },
  },
  {
    name: "UOV Is-pkc-skc (round 3)", ref: "crypto/algorithm/uov-is-pkc-skc-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "OV(16,160,64) pkc-skc (uov-Is, UOV specification 3.0)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Post-quantum candidate, multivariate (UOV): NIST additional signatures round 3, not a standard.",
    detect: { js: any(/["'`]uov-Is-pkc-skc-r3["'`]/) },
  },
  {
    name: "SQIsign p324_3 (round 3)", ref: "crypto/algorithm/sqisign-p324-3-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "SQIsign_p324_3 (NIST level I, round 3)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Post-quantum candidate, isogeny (SQIsign): NIST additional signatures round 3, not a standard.",
    detect: { js: any(/["'`]sqisign-p324-3-r3["'`]/) },
  },
  {
    name: "FAEST-128s (round 3)", ref: "crypto/algorithm/faest-128s-r3",
    algorithm: { primitive: "signature", parameterSetIdentifier: "FAEST-128s (FAEST specification 3.0)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    quantum: "Post-quantum candidate, symmetric (VOLE-in-the-head over AES, FAEST): NIST additional signatures round 3, not a standard.",
    detect: { js: any(/["'`]faest-128s-r3["'`]/) },
  },
  {
    name: "Classic McEliece mceliece6688128f", ref: "crypto/algorithm/classic-mceliece-6688128f",
    algorithm: { primitive: "kem", parameterSetIdentifier: "mceliece6688128f (ISO/IEC 18033-2:2006/Amd 2:2026)", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Post-quantum, code-based (binary Goppa codes): an ISO standard, not a NIST one.",
    detect: { js: any(/\bCLASSIC_MCELIECE_6688128F\b/) },
  },
  {
    name: "HQC-256", ref: "crypto/algorithm/hqc-256",
    algorithm: { primitive: "kem", parameterSetIdentifier: "HQC-5", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Post-quantum, code-based (quasi-cyclic codes), selected by NIST in March 2025 as a backup to ML-KEM on different mathematics; FIPS 207 not yet published.",
    detect: { js: any(/@noble\/post-quantum\/hqc(?:\.js)?["']/, /\bhqc256\b/) },
  },
  {
    name: "HQC-256 (specification v5.1)", ref: "crypto/algorithm/hqc-256-v5.1",
    algorithm: { primitive: "kem", parameterSetIdentifier: "HQC-5 (HQC specification v5.1, 2026-11-09)", cryptoFunctions: ["keygen", "encapsulate", "decapsulate"], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    quantum: "Post-quantum, code-based (quasi-cyclic codes): the HQC specification v5.1, before FIPS 207.",
    detect: { js: any(/["']@webpqc\/hqc["']/, /\bHQC_256_V5_1\b/) },
  },
  {
    name: "FROST(Ed25519, SHA-512)", ref: "crypto/algorithm/frost-ed25519-sha512",
    algorithm: { primitive: "signature", curve: "Edwards25519", parameterSetIdentifier: "t-of-n (RFC 9591)", cryptoFunctions: ["keygen", "sign", "verify"], classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    quantum: "Broken by Shor's algorithm like Ed25519 (RFC 9591 section 7: post-quantum security is not a goal); it splits custody, it does not resist a quantum computer.",
    detect: { js: any(lit("FROST-ED25519-SHA512-v1"), /FROST\(Ed25519, SHA-512\)/) },
  },
  {
    name: "TLS key exchange (configured in code)", ref: "crypto/protocol/tls-key-exchange",
    protocol: { type: "tls", version: "1.3" },
    quantum: "Hybrid post-quantum when X25519MLKEM768 is offered first; classical (X25519, P-256) otherwise: a recorded session could be decrypted later.",
    detect: {
      js: any(/\bDEFAULT_ECDH_CURVE\b/, /\becdhCurve\s*:/, /\bgroups\s*:\s*["'`][^"'`]*X25519/),
      python: any(/set_ecdh_curve\(/),
      go: any(/CurvePreferences\s*:/, /tls\.X25519MLKEM768/),
    },
  },
  {
    name: "TLS signature algorithms (configured in code)", ref: "crypto/protocol/tls-signature-algorithms",
    protocol: { type: "tls", version: "1.3" },
    quantum: "Post-quantum authentication only when the pinned list holds an ML-DSA or SLH-DSA scheme (mldsa65, for example) and the certificates carry that key; a classical scheme (ECDSA, RSA-PSS, Ed25519) is broken by Shor's algorithm.",
    detect: { js: any(/\bsigalgs\s*:/) },
  },
];

export const PQ_SIGNATURES = new Set(["crypto/algorithm/ml-dsa-44", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/ml-dsa-87", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/hss-lms-sha256", "crypto/algorithm/fn-dsa-512", "crypto/algorithm/falcon-512-round3", "crypto/algorithm/mayo-1-r3", "crypto/algorithm/uov-is-pkc-skc-r3", "crypto/algorithm/sqisign-p324-3-r3", "crypto/algorithm/faest-128s-r3"]);
export const PQ_KEMS = new Set(["crypto/algorithm/ml-kem-768", "crypto/algorithm/x-wing", "crypto/algorithm/hqc-256", "crypto/algorithm/frodokem-976-shake", "crypto/algorithm/hqc-256-v5.1", "crypto/algorithm/classic-mceliece-6688128f"]);
