// File handling shared by npm run export-sealed and npm run ledger-backup (src/crypto/pqenc/; docs/security/
// pq-encryption.md): a secret (a recipient's secret key, the owner's local key) is read only from a file others cannot
// read, and written only as a new file, mode 0600, outside any git working tree; a plaintext is never written over an
// existing file. CLI argument parsing in the style of npm run key-split.

import { chmodSync, closeSync, existsSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export class Refusal extends Error {}
export class UsageError extends Error {}

export interface Parsed { flags: Map<string, string>; positional: string[] }

/** --name value / --name=value, each known option at most once; anything else is a usage error. */
export function parseArgs(argv: readonly string[], known: readonly string[]): Parsed {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [name, inline] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
      if (!known.includes(name)) throw new UsageError(`unknown option ${name}`);
      const value = inline ?? argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value`);
      if (flags.has(name)) throw new UsageError(`${name} given twice`);
      flags.set(name, value);
    } else positional.push(a);
  }
  return { flags, positional };
}

/** The git working tree a path would land in, if any. */
export function gitTreeOf(path: string): string | null {
  for (let dir = resolve(path); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

export function refuseInsideGit(path: string, what: string): void {
  const tree = gitTreeOf(path);
  if (tree) throw new Refusal(`${what} ${path} is inside a git working tree (${tree}): write it outside any repository, so it can never be committed`);
}

/** A new file, never over an existing one; mode 0600 when `secret`. */
export function writeNew(path: string, data: Uint8Array | string, secret: boolean): void {
  if (existsSync(path)) throw new Refusal(`${path} exists: not overwritten`);
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const fd = openSync(path, "wx", secret ? 0o600 : 0o644);
  try {
    for (let off = 0; off < bytes.length;) off += writeSync(fd, bytes, off, bytes.length - off);
  } finally { closeSync(fd); }
  if (secret) chmodSync(path, 0o600);
}

/** A secret file's text: it exists, is a regular file, small, and no one but its owner can read it. */
export function readSecretFile(path: string, what: string, maxBytes = 64 * 1024): string {
  if (!existsSync(path)) throw new Refusal(`${what} ${path} does not exist`);
  const st = statSync(path);
  if (!st.isFile()) throw new Refusal(`${what} ${path} is not a file`);
  if (process.platform !== "win32" && (st.mode & 0o077) !== 0) throw new Refusal(`${what} ${path} can be read by others (mode ${(st.mode & 0o777).toString(8)}); chmod 600 it first`);
  if (st.size === 0 || st.size > maxBytes) throw new Refusal(`${what} ${path} is ${st.size} bytes: not a key file`);
  return readFileSync(path, "utf8");
}

/** An input file's bytes (it exists and is a regular file). */
export function readInput(path: string, what: string): Uint8Array {
  if (!existsSync(path)) throw new Refusal(`${what} ${path} does not exist`);
  if (!statSync(path).isFile()) throw new Refusal(`${what} ${path} is not a file`);
  return new Uint8Array(readFileSync(path));
}
