// Code transparency (4 Dec; docs/security/code-transparency.md): the code manifest, what a deploy says it serves.
//
// Purser's top open risk was a page, relay or Cloudflare deploy that shows the CFO one thing and gets another signed
// (docs/zero-trust.md, open risks). The answer, as Meta's Code Verify does for WhatsApp Web
// (https://engineering.fb.com/2022/03/10/security/code-verify/) and binary transparency does for releases: every deploy
// publishes, in a public append-only log, a signed list of the exact code it serves, and a client that is about to sign
// checks the scripts its page loaded against that list first.
//
// This file is the manifest's shape and its canonical bytes, with no Node import: the same code runs in the runner, in
// a Worker, in the PQ Authenticator extension and on the TPM key host (./verify.ts checks it there).
//
// A manifest lists, for one deploy target (purser-try, kit11 or purser-cloud) at one commit:
// - files: every file of the built bundle (the Worker's modules and the static assets), each with the URL path it is
//   served at (null for a Worker module, which is run, not served), its SHA-384 (base64, as Subresource Integrity
//   writes it) and its size;
// - pages: the approval pages, each with the scripts it runs: an inline script by the SHA-384 of its text, a script
//   from a URL by that URL's path and the SHA-384 of its bytes (the same value its integrity attribute carries);
// - the git commit (on main), the build's toolchain, SOURCE_DATE_EPOCH (the commit's time, also the manifest's
//   sequence, so a newer deploy always has a higher one), whether two builds came out identical, and the digest of the
//   build's SLSA provenance when CI made it.
// The manifest has no time of its own and no signature inside: two honest builds of one commit make the same bytes.

/** The manifest's schema. */
export const MANIFEST_SCHEMA = "purser.code-manifest/v1" as const;
/** A manifest with its hybrid signature. */
export const SIGNED_SCHEMA = "purser.signed-code-manifest/v1" as const;
/** A signed manifest with the transparency log's entry for it: what the live site serves. */
export const LOG_RECORD_SCHEMA = "purser.code-log-entry/v1" as const;
/** Where each live site serves its current log record. */
export const CODE_MANIFEST_PATH = "/.well-known/purser-code-manifest.json";
/** Both signatures must verify (src/audit/pq.ts HYBRID_SCHEME). */
export const CODE_SIG_SCHEME = "ed25519+ml-dsa-65" as const;
/** The FIPS 204 context string of the manifest's ML-DSA-65 signature (src/audit/pq.ts PQ_CONTEXT.codeManifest). */
export const CODE_PQ_CONTEXT = "purser.code-manifest/v1";
/** SLSA provenance's predicate type (https://slsa.dev/provenance/v1). */
export const SLSA_PROVENANCE = "https://slsa.dev/provenance/v1" as const;

/** One file of the bundle. */
export interface ManifestFile {
  /** Its path in the bundle folder: worker/<module> or assets/<file>. */
  path: string;
  /** The URL path it is served at, or null for a Worker module (run by the Worker, never served as a file). */
  route: string | null;
  /** SHA-384 of its bytes, base64 (Subresource Integrity's form without the "sha384-" prefix). */
  sha384: string;
  size: number;
}

/** One script a page runs: inline (src null, the hash of its text) or from a URL path of the same origin. */
export interface PageScript { src: string | null; sha384: string }

/** An approval page: its path (exact, or ending in "/*" for every path under it) and every script it runs. */
export interface ManifestPage { path: string; scripts: PageScript[] }

export interface CodeManifest {
  schema: typeof MANIFEST_SCHEMA;
  sig_scheme: typeof CODE_SIG_SCHEME;
  /** The deploy target: purser-try, kit11 or purser-cloud. */
  target: string;
  /** The origin it serves (https://host). */
  origin: string;
  /** Increases with every deploy: the commit's time (SOURCE_DATE_EPOCH). A client refuses one lower than the log's newest. */
  sequence: number;
  git: { commit: string; ref: "refs/heads/main" };
  build: {
    source_date_epoch: number;
    toolchain: { node: string; wrangler: string; esbuild: string };
    /** The public variables the build read (TRY_SIGN_ENABLED, KIT11_ORIGIN), as set; never a secret. */
    inputs: Record<string, string>;
    /** How many builds were compared, and whether they came out byte for byte the same. */
    reproducible: { builds: number; identical: boolean };
    /** SHA-256 (hex) of the canonical JSON of `files`. */
    bundle_sha256: string;
  };
  /** The build's SLSA provenance (CI's attestation of the bundle), or null for a build made at home. */
  provenance: { predicate_type: typeof SLSA_PROVENANCE; digest: string } | null;
  files: ManifestFile[];
  pages: ManifestPage[];
}

/** Ed25519 and ML-DSA-65 over the manifest's canonical bytes; each key by its id (first 16 hex of SHA-256 of the raw key). */
export interface CodeSignature {
  ed25519: { key_id: string; sig: string };
  ml_dsa_65: { key_id: string; sig: string };
}

export interface SignedCodeManifest { schema: typeof SIGNED_SCHEMA; manifest: CodeManifest; signature: CodeSignature }

/** One entry of a Rekor log as it returns it (src/transparency/rekor.ts RekorEntry). */
export interface LogEntry {
  body: string;
  integratedTime: number;
  logID: string;
  logIndex: number;
  verification: { inclusionProof?: { checkpoint: string; hashes: string[]; logIndex: number; rootHash: string; treeSize: number }; signedEntryTimestamp: string };
}

/** A signed manifest and the log's entry for it (a hashedrekord of SHA-256 of the signed manifest's canonical bytes). */
export interface CodeLogRecord {
  schema: typeof LOG_RECORD_SCHEMA;
  signed: SignedCodeManifest;
  /** SHA-256 (hex) of canonicalJson(signed): the digest the log holds. */
  artifact_sha256: string;
  log: { url: string; origin: string; log_id: string };
  uuid: string;
  entry: LogEntry;
}

/**
 * Canonical JSON (RFC 8785, JCS) for the values these records hold: strings, safe integers, booleans, null, arrays and
 * objects (keys sorted by UTF-16 code units, as JCS sorts them). Refuses anything else, a float included, so the bytes
 * signed are never ambiguous.
 */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new Error(`canonical JSON here holds safe integers only, not ${v}`);
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  throw new Error(`canonical JSON cannot hold a ${typeof v}`);
}

const enc = new TextEncoder();
export const utf8 = (s: string): Uint8Array => enc.encode(s);

/** The bytes both keys sign: the manifest's canonical JSON. */
export const manifestMessage = (m: CodeManifest): Uint8Array => utf8(canonicalJson(m));
/** The bytes the log holds the digest of: the signed manifest's canonical JSON. */
export const signedArtifact = (s: SignedCodeManifest): Uint8Array => utf8(canonicalJson(s));

// --- base64, without Buffer (browsers, extensions, Workers) ---------------------------------------------------------

export function toB64(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const toB64u = (u: Uint8Array): string => toB64(u).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64u = (s: string): Uint8Array => fromB64(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
export const toHex = (u: Uint8Array): string => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
export function fromHex(h: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(h)) throw new Error("not lowercase hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** A SHA-384 in base64 (64 characters, no padding needed): what a manifest and an integrity attribute carry. */
export const isSha384B64 = (s: unknown): s is string => typeof s === "string" && s.length === 64 && B64.test(s);

/** The Subresource Integrity value for a SHA-384 (base64). */
export const sriOf = (sha384: string): string => `sha384-${sha384}`;

// --- the scripts of a page --------------------------------------------------------------------------------------------

/** One <script> element of a page: its src (as written) or null, its integrity attribute, and its text when inline. */
export interface ScriptTag { src: string | null; integrity: string | null; text: string; type: string | null }

/** Types a browser runs as script (no type, or a JavaScript MIME type, or module); a data block (JSON) is not run. */
export function isExecutable(type: string | null): boolean {
  if (type === null || type.trim() === "") return true;
  const t = type.trim().toLowerCase();
  return t === "module" || t === "text/javascript" || t === "application/javascript" || t === "text/ecmascript" || t === "application/ecmascript";
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};
const unescapeAttr = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * The script elements of an HTML page, in order, the executable ones only. A server-side reading of the page as
 * served (the post-deploy check); a browser client reads document.scripts instead. A script element's text ends at
 * the first "</script" (HTML's rule), which is how the pages are built (src/approve/integrity.ts refuses a script that
 * holds one).
 */
export function scriptsOfHtml(html: string): ScriptTag[] {
  const out: ScriptTag[] = [];
  // The end tag as HTML's tokenizer reads it: "</script" then whitespace, "/" or ">", then anything up to ">" (so
  // "</script\t\n bar>" ends the element too; CodeQL js/bad-tag-filter).
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi)) {
    const attrs = m[1] ?? "";
    const type = attr(attrs, "type");
    if (!isExecutable(type)) continue;
    const src = attr(attrs, "src");
    const integrity = attr(attrs, "integrity");
    out.push({ src: src === null ? null : unescapeAttr(src), integrity: integrity === null ? null : unescapeAttr(integrity), text: m[2] ?? "", type });
  }
  return out;
}

/** Whether a manifest page path covers a URL path ("/approve/*" covers "/approve/P-0001"). */
export const pageCovers = (pattern: string, path: string): boolean => (pattern.endsWith("/*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern);

/** A concrete path to fetch for a manifest page ("/approve/*" becomes "/approve/P-0001", the path the relay checks). */
export const samplePath = (pattern: string): string => (pattern === "/approve/*" ? "/approve/P-0001" : pattern.endsWith("/*") ? `${pattern.slice(0, -1)}x` : pattern);
