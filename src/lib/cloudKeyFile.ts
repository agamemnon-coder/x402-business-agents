// The runner's key to Purser Cloud in a file of its own, so it can renew itself (X-PLAN-003, P04-017; ../cloudsync/keyRenewal.ts,
// cloud/src/keyRenewal.ts). Only when the owner names a place, PURSER_CLOUD_KEY_FILE: outside the repository, in a folder
// that exists. The first key comes from PURSER_CLOUD_KEY once and is written there; after that the file counts, read again at
// each use, so a program that started before a renewal goes on with the new key.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, statSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";

export const CLOUD_KEY_FILE_ENV = "PURSER_CLOUD_KEY_FILE";
export class CloudKeyFileError extends Error {}

const KEY = /^pck_k[A-Za-z0-9]{12}_[A-Za-z0-9_-]{43}$/;
const Stored = z.strictObject({
  v: z.literal(1),
  /** The Purser Cloud this key is for. */
  url: z.string(),
  key: z.string().regex(KEY), since: z.iso.datetime(),
  /** Made and written here, and perhaps already in force: the answer did not arrive yet. */
  next: z.string().regex(KEY).nullable(),
});
export type StoredCloudKey = z.infer<typeof Stored>;

export class CloudKeyFile {
  private constructor(private readonly file: string, private readonly url: string) {}

  /** From the environment, or null when no place is given. Refuses a place that is not safe, and a file that does not read. */
  static fromEnv(env: Record<string, string | undefined>, root = resolve(import.meta.dirname, "../.."), now = new Date()): CloudKeyFile | null {
    const given = env[CLOUD_KEY_FILE_ENV];
    if (!given || !env.PURSER_CLOUD_URL) return null;
    const file = resolve(given), dir = dirname(file);
    if (!existsSync(dir)) throw new CloudKeyFileError(`${CLOUD_KEY_FILE_ENV}: there is no folder ${dir}`);
    const rel = relative(realpathSync(root), join(realpathSync(dir), basename(file)));
    if (!rel.startsWith("..") && !isAbsolute(rel)) throw new CloudKeyFileError(`${CLOUD_KEY_FILE_ENV} is inside the repository: keep the key file outside it`);
    const f = new CloudKeyFile(file, env.PURSER_CLOUD_URL);
    if (existsSync(file)) { f.read(); return f; }
    const first = env.PURSER_CLOUD_KEY ?? "";
    if (!KEY.test(first)) throw new CloudKeyFileError(`${file} is not there yet: set PURSER_CLOUD_KEY once, and it is kept there`);
    f.write({ v: 1, url: f.url, key: first, since: now.toISOString(), next: null });
    return f;
  }

  read(): StoredCloudKey {
    if (process.platform !== "win32" && (statSync(this.file).mode & 0o077) !== 0) throw new CloudKeyFileError(`${this.file} is readable by others: chmod 600 it`);
    let s: StoredCloudKey;
    try { s = Stored.parse(JSON.parse(readFileSync(this.file, "utf8"))); } catch { throw new CloudKeyFileError(`${this.file} is not a Purser Cloud key file: it is left as it is`); }
    if (s.url !== this.url) throw new CloudKeyFileError(`${this.file} holds the key for another Purser Cloud (${s.url}): give each a file of its own`);
    return s;
  }

  /** Written beside, flushed, then put in place in one step: a crash leaves the old file or the new one, never half of one. */
  write(s: StoredCloudKey): void {
    const tmp = `${this.file}.new`, fd = openSync(tmp, "w", 0o600);
    try { writeSync(fd, JSON.stringify(s)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, this.file);
  }
}
