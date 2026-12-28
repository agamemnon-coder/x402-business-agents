// The runner's own key for its syncs to the relay (X-PLAN-003, P04-017; worker/src/relaySig.ts, worker/src/core.ts sync).
// On only when the owner gives it a place: PURSER_RELAY_KEY_FILE, a file outside the repository that only the runner's
// user reads. The first key is introduced by a sync signed under the relay token; the relay then takes no sync without
// this key, nor an answer about a card charge (./cardAsks.ts), and the runner replaces it every
// PURSER_RELAY_ROTATE_DAYS (7): the key in use signs the sync that offers the next.
//
// A lost answer never locks the runner out. The next key is written to the file before it is offered, and the key in use
// is dropped only once the relay said it holds the next. A runner that did not hear the answer signs with the key in use,
// is refused, and signs once more with the next one. When the file itself is lost, the owner changes RELAY_TOKEN
// (docs/security/key-management.md): a token the relay never saw lifts its pin.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync, renameSync, statSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { BY_TOKEN, runnerKeyId, runnerKeyProofText } from "../../worker/src/relaySig.js";

export const RELAY_KEY_FILE_ENV = "PURSER_RELAY_KEY_FILE";
export const RELAY_KEY_DAYS_ENV = "PURSER_RELAY_ROTATE_DAYS";
export const RELAY_KEY_DAYS = 7;
const DAY_MS = 86_400_000;

export class RunnerKeyError extends Error {}

const StoredKey = z.strictObject({ pkcs8: z.string().min(1), since: z.iso.datetime() });
const Stored = z.strictObject({
  v: z.literal(1),
  /** The relay this key is for: a key moved on against one relay would lock its runner out of another. */
  relay: z.string(),
  current: StoredKey,
  /** Whether the relay said it holds the current key. */
  pinned: z.boolean(),
  /** Made and written here, and perhaps already the relay's: its answer did not arrive yet. */
  next: StoredKey.nullable(),
});
type Stored = z.infer<typeof Stored>;

export interface RunnerSigner { id: string; pub: string; sign: (text: string) => Uint8Array }
export interface RunnerKeyOffer { key: string; proof: string; from: string }

const make = (now: Date): z.infer<typeof StoredKey> => ({ pkcs8: generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"), since: now.toISOString() });

async function signerOf(k: z.infer<typeof StoredKey>): Promise<RunnerSigner> {
  let key: KeyObject;
  try { key = createPrivateKey({ key: Buffer.from(k.pkcs8, "base64url"), type: "pkcs8", format: "der" }); } catch { throw new RunnerKeyError("the relay key file holds a key that does not read"); }
  if (key.asymmetricKeyType !== "ed25519") throw new RunnerKeyError("the relay key file holds a key that is not Ed25519");
  const pub = createPublicKey(key).export({ format: "jwk" }).x!;
  return { id: await runnerKeyId(pub), pub, sign: (text) => sign(null, Buffer.from(text, "utf8"), key) };
}

/** The runner's key file. Read again at each sync, so what is on disk is always what counts after a crash. */
export class RunnerKeyFile {
  private constructor(private readonly file: string, private readonly relay: string, private readonly days: number, private readonly log: (line: string) => void) {}

  /** From the environment; null when no place is given (the syncs stay signed under the token alone). Refuses a place that is not safe. */
  static fromEnv(o: { root: string; relay: string; env?: Record<string, string | undefined>; log?: (line: string) => void }): RunnerKeyFile | null {
    const env = o.env ?? process.env;
    const given = env[RELAY_KEY_FILE_ENV];
    if (!given) return null;
    const days = Number(env[RELAY_KEY_DAYS_ENV] ?? RELAY_KEY_DAYS);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new RunnerKeyError(`${RELAY_KEY_DAYS_ENV} is a whole number of days, 1 to 90`);
    const file = resolve(given), dir = dirname(file);
    if (!existsSync(dir)) throw new RunnerKeyError(`${RELAY_KEY_FILE_ENV}: there is no folder ${dir}`);
    const rel = relative(realpathSync(o.root), join(realpathSync(dir), basename(file)));
    if (!rel.startsWith("..") && !isAbsolute(rel)) throw new RunnerKeyError(`${RELAY_KEY_FILE_ENV} is inside the repository: keep the key file outside it`);
    const f = new RunnerKeyFile(file, o.relay, days, o.log ?? (() => undefined));
    if (existsSync(file)) f.read();
    return f;
  }

  private read(): Stored {
    if (process.platform !== "win32" && (statSync(this.file).mode & 0o077) !== 0) throw new RunnerKeyError(`${this.file} is readable by others: chmod 600 it`);
    let s: Stored;
    try { s = Stored.parse(JSON.parse(readFileSync(this.file, "utf8"))); } catch { throw new RunnerKeyError(`${this.file} is not a relay key file: it is left as it is`); }
    if (s.relay !== this.relay) throw new RunnerKeyError(`${this.file} holds the key for another relay (${s.relay}): give each relay a file of its own`);
    return s;
  }

  /** Written beside, flushed, then put in place in one step: a crash leaves the old file or the new one, never half of one. */
  private write(s: Stored): void {
    const tmp = `${this.file}.new`;
    const fd = openSync(tmp, "w", 0o600);
    try { writeSync(fd, JSON.stringify(s)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, this.file);
  }

  /**
   * What the next sync signs with and offers: the key in use; the next key as `other`, when the relay may hold it already;
   * and an offer when the relay does not hold the key in use, or when that one is due to be replaced.
   */
  async forSync(now: Date): Promise<{ signer: RunnerSigner; other: RunnerSigner | null; offer: RunnerKeyOffer | null }> {
    let s: Stored;
    if (existsSync(this.file)) s = this.read();
    else this.write(s = { v: 1, relay: this.relay, current: make(now), pinned: false, next: null });
    if (s.pinned && !s.next && Math.abs(now.getTime() - Date.parse(s.current.since)) >= this.days * DAY_MS) {
      // Never offered unless it is on disk first; a disk that takes nothing now leaves the key in use as it is.
      const due = { ...s, next: make(now) };
      try { this.write(due); s = due; } catch (e) { this.log(`relay key not replaced, the file cannot be written: ${(e as Error).message.slice(0, 120)}`); }
    }
    const signer = await signerOf(s.current), other = s.next ? await signerOf(s.next) : null;
    const offerOf = (k: RunnerSigner, from: string): RunnerKeyOffer => ({ key: k.pub, from, proof: Buffer.from(k.sign(runnerKeyProofText(from, k.pub))).toString("base64url") });
    return { signer, other, offer: !s.pinned ? offerOf(signer, BY_TOKEN) : other ? offerOf(other, signer.id) : null };
  }

  /** What a request beside the syncs signs with (./cardAsks.ts): the keys as they stand. It makes, offers and writes nothing. */
  async signers(): Promise<{ signer: RunnerSigner; other: RunnerSigner | null } | null> {
    if (!existsSync(this.file)) return null;
    const s = this.read();
    return { signer: await signerOf(s.current), other: s.next ? await signerOf(s.next) : null };
  }

  /** What the relay said it holds. Only its word drops the old key; `undefined` (a relay from before) changes nothing. */
  async heard(held: { key_id: string } | null | undefined): Promise<void> {
    if (held === undefined) return;
    const s = this.read();
    const current = (await signerOf(s.current)).id, next = s.next ? (await signerOf(s.next)).id : null;
    if (held === null) {
      // The relay holds no key of this runner (its secret was changed, or its store is new): introduce the current one again.
      if (s.pinned) { this.write({ ...s, pinned: false }); this.log(`relay key ${current.slice(0, 8)} is not held by the relay: it is offered again, under the relay token`); }
    } else if (held.key_id === next) {
      this.write({ ...s, current: s.next!, pinned: true, next: null });
      this.log(`relay key ${next!.slice(0, 8)} is in use; ${current.slice(0, 8)} is replaced and deleted`);
    } else if (held.key_id === current && !s.pinned) {
      this.write({ ...s, pinned: true });
      this.log(`relay key ${current.slice(0, 8)} is in use: the relay takes no sync without it (a new one every ${this.days} days)`);
    }
  }
}
