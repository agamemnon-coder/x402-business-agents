// A repository's own settings for the scanner, in .pq-scan.json at its root (optional). Everything here is data
// about the repository: where its product code is, its own wrappers around the platform's cryptography, and the
// policy facts only its owners know (an algorithm an outside format fixes, who can change an asset). The file is
// validated strictly: an unknown key, an unknown asset ref or a pattern that does not compile is refused, not ignored.
// Patterns are the repository owner's own regular expressions, run on the repository's own files.

import { CATALOGUE } from "./catalogue.js";

/** Who can move an asset: the repository's own code, a platform's standard, a partner's format, or a chain. */
export type Owner = "self" | "platform" | "partner" | "chain";
const OWNERS: readonly Owner[] = ["self", "platform", "partner", "chain"];

export interface ScanConfig {
  /** Directories to scan, relative to the repository (default: the whole repository). */
  roots: string[];
  /** Path patterns (regular expressions on the repository-relative path) to leave out, beside the defaults. */
  exclude: RegExp[];
  /** Extra patterns per asset ref: the repository's own wrappers (e.g. a secureRandomBytes() around getRandomValues). */
  patterns: Record<string, RegExp[]>;
  /** Assets below the policy's minimum kept because an outside format fixes them, with the reason. */
  legacyAllowed: Record<string, string>;
  /** Who can change an asset (default "self"). */
  owners: Record<string, Owner>;
  /** The post-quantum target per asset, where the default is not the right one. */
  targets: Record<string, string>;
  /** Post-quantum assets that pair with a classical one (classical ref to PQ ref), beside the rule's own (findings.ts). */
  hybridWith: Record<string, string>;
  /**
   * Hybrids a file builds from their parts (composite ref to the files and the part refs): in a file a pattern of
   * `files` matches, a use of one of `parts` is the composite's, not a use of the part alone. E.g. an X-Wing written
   * from ML-KEM-768 and X25519: its X25519 is X-Wing's half, not a classical key exchange.
   */
  composites: Record<string, { files: RegExp[]; parts: string[] }>;
}

export const EMPTY_CONFIG: ScanConfig = { roots: ["."], exclude: [], patterns: {}, legacyAllowed: {}, owners: {}, targets: {}, hybridWith: {}, composites: {} };

const KEYS = new Set(["$comment", "roots", "exclude", "patterns", "legacyAllowed", "owners", "targets", "hybridWith", "composites"]);
const REFS = new Set(CATALOGUE.map((a) => a.ref));

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function strings(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string" && s.length > 0 && s.length <= 500)) throw new ConfigError(`${what} is not a list of non-empty strings`);
  return v as string[];
}
function regex(s: string, what: string): RegExp {
  try {
    return new RegExp(s);
  } catch {
    throw new ConfigError(`${what}: ${JSON.stringify(s)} is not a regular expression`);
  }
}
function refMap<T>(v: unknown, what: string, value: (x: unknown, ref: string) => T): Record<string, T> {
  if (v === undefined) return {};
  if (!isObj(v)) throw new ConfigError(`${what} is not an object`);
  const out: Record<string, T> = {};
  for (const [ref, x] of Object.entries(v)) {
    if (!REFS.has(ref)) throw new ConfigError(`${what}: ${ref} is not an asset the scanner knows`);
    out[ref] = value(x, ref);
  }
  return out;
}

/** The settings from .pq-scan.json's parsed JSON; throws ConfigError saying what is wrong. */
export function parseConfig(raw: unknown): ScanConfig {
  if (!isObj(raw)) throw new ConfigError(".pq-scan.json is not a JSON object");
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) throw new ConfigError(`.pq-scan.json: unknown key ${JSON.stringify(k)}`);
  const roots = raw.roots === undefined ? ["."] : strings(raw.roots, "roots");
  for (const r of roots) if (/(?:^|[/\\])\.\.(?:[/\\]|$)/.test(r) || /^(?:[/\\]|[A-Za-z]:)/.test(r)) throw new ConfigError(`roots: ${r} is not inside the repository`);
  return {
    roots,
    exclude: raw.exclude === undefined ? [] : strings(raw.exclude, "exclude").map((s) => regex(s, "exclude")),
    patterns: refMap(raw.patterns, "patterns", (x, ref) => strings(x, `patterns.${ref}`).map((s) => regex(s, `patterns.${ref}`))),
    legacyAllowed: refMap(raw.legacyAllowed, "legacyAllowed", (x, ref) => {
      if (typeof x !== "string" || !x) throw new ConfigError(`legacyAllowed.${ref} is not a reason`);
      return x;
    }),
    owners: refMap(raw.owners, "owners", (x, ref) => {
      if (!OWNERS.includes(x as Owner)) throw new ConfigError(`owners.${ref} is not one of ${OWNERS.join(", ")}`);
      return x as Owner;
    }),
    targets: refMap(raw.targets, "targets", (x, ref) => {
      if (typeof x !== "string" || !x) throw new ConfigError(`targets.${ref} is not a target`);
      return x;
    }),
    hybridWith: refMap(raw.hybridWith, "hybridWith", (x, ref) => {
      if (typeof x !== "string" || !REFS.has(x)) throw new ConfigError(`hybridWith.${ref} is not an asset the scanner knows`);
      return x;
    }),
    composites: refMap(raw.composites, "composites", (x, ref) => {
      if (!isObj(x)) throw new ConfigError(`composites.${ref} is not an object with files and parts`);
      for (const k of Object.keys(x)) if (k !== "files" && k !== "parts") throw new ConfigError(`composites.${ref}: unknown key ${JSON.stringify(k)}`);
      const parts = strings(x.parts, `composites.${ref}.parts`);
      for (const p of parts) if (!REFS.has(p) || p === ref) throw new ConfigError(`composites.${ref}.parts: ${p} is not another asset the scanner knows`);
      return { files: strings(x.files, `composites.${ref}.files`).map((s) => regex(s, `composites.${ref}.files`)), parts };
    }),
  };
}
