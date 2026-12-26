// The runner's checkpoint key changes by itself each year (P02-024; docs/security/key-management.md, Rotation), as each company's
// in Purser Cloud does (cloud/src/engine/checkpoints.ts). 335 days after the key in use took over, the runner makes the next
// pair beside the present one's files, signs the hand-over with the present key, and puts the new files in its place.
//
//   1  <key file>.next and <ML-DSA seed file>.next are written and on disk (0600)
//   2  the hand-over is signed and appended: the present key names the next one, and the next one signs right after
//   3  the .next files take the names of the present ones, which are gone with that
//
// A crash after 1 changes nothing: the pair is used the next time. A crash after 2, or between the two renames of 3, is
// finished at the next start: the chain says which key signs now, and that key is in a .next file. There is one chain
// throughout, and a key it retired signs nothing more in it (./checkpoint.ts).
//
// Only a key kept in files: one given in the environment is changed by whoever put it there (npm run verify-audit -- rotate).
// The keys a notary or a reader pinned are theirs to change; a reader that pinned an old key follows the hand-over.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { DAY_MS, POLICIES } from "../crypto/rotation/policy.js";
import type { DB } from "../db/open.js";
import { audit } from "./log.js";
import { INTENT_SCHEMA, parseCheckpoint, rawPublicKey, splitCheckpointFile, type Checkpoint } from "./checkpoint.js";
import { CHECKPOINT_ENV, checkpointRefusal, checkpointSigner, checkpointStore, withPq, writeCheckpoint, type CheckpointSigner } from "./checkpointer.js";
import { loadPq, mlDsaKeyLevel } from "./pq.js";
import { newPqSeedText, parsePqSeed } from "./pqSeed.js";

/** A key signs this long, then hands over (the rotation policy's year less its lead). */
export const CHECKPOINT_KEY_DAYS = POLICIES.checkpoint.maxAgeDays - POLICIES.checkpoint.leadDays;

type Env = Record<string, string | undefined>;
interface Files { key: string; pq: string | null }
const filesOf = (env: Env): Files | null => (env[CHECKPOINT_ENV.keyFile] && !env[CHECKPOINT_ENV.pqKey] ? { key: env[CHECKPOINT_ENV.keyFile]!, pq: env[CHECKPOINT_ENV.pqKeyFile] ?? null } : null);
const nextOf = (file: string) => `${file}.next`;

/** Written whole and flushed, readable by its owner alone; a crash leaves no half file under the name. */
function keep(file: string, text: string): void {
  const tmp = `${file}.tmp`, fd = openSync(tmp, "w", 0o600);
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

const checkpointsOf = (db: DB): Checkpoint[] => splitCheckpointFile(checkpointStore(db).read()).map(parseCheckpoint).filter((c): c is Checkpoint => typeof c === "object" && c.v !== INTENT_SCHEMA);
/** The keys that sign from the chain's last line on. */
const activeOf = (last: Checkpoint) => ({ ed: last.rotate_to?.public_key ?? last.public_key, pq: last.rotate_to ? last.rotate_to.pq_public_key : last.pq_public_key });

/** The next pair as its files hold it, or null when it is not whole (then it was never offered). */
function nextPair(f: Files, level: Parameters<typeof withPq>[1]): (CheckpointSigner & { key: KeyObject }) | null {
  if (!existsSync(nextOf(f.key)) || (f.pq && !existsSync(nextOf(f.pq)))) return null;
  try {
    const key = createPrivateKey(readFileSync(nextOf(f.key), "utf8")), publicKey = rawPublicKey(key);
    const pqSeed = f.pq ? parsePqSeed(readFileSync(nextOf(f.pq), "utf8"), CHECKPOINT_ENV.pqKeyFile, key) : undefined;
    return withPq({ key, publicKey, keyId: publicKey.slice(0, 8), ...(pqSeed ? { pqSeed } : {}) }, level);
  } catch { return null; }
}

/**
 * Finishes a change that a crash cut off: a .next file whose key the chain says signs now takes its place. Before anything
 * is signed or paid, at each start. True when it did.
 */
export async function finishCheckpointKeyChange(db: DB, env: Env = process.env): Promise<boolean> {
  const f = filesOf(env);
  if (!f || (!existsSync(nextOf(f.key)) && !(f.pq && existsSync(nextOf(f.pq))))) return false;
  await loadPq();
  const last = checkpointsOf(db).at(-1);
  if (!last) return false;
  const now = activeOf(last), level = mlDsaKeyLevel(now.pq) ?? undefined;
  let done = false;
  const edOf = (file: string): string | null => { try { return rawPublicKey(createPrivateKey(readFileSync(file, "utf8"))); } catch { return null; } };
  if (existsSync(nextOf(f.key)) && edOf(nextOf(f.key)) === now.ed) { renameSync(nextOf(f.key), f.key); done = true; }
  if (f.pq && existsSync(nextOf(f.pq)) && edOf(f.key) === now.ed) {
    const key = createPrivateKey(readFileSync(f.key, "utf8"));
    const pub = (() => { try { return withPq({ key, publicKey: now.ed, keyId: "", pqSeed: parsePqSeed(readFileSync(nextOf(f.pq!), "utf8"), CHECKPOINT_ENV.pqKeyFile, key) }, level).pq!.publicKey; } catch { return null; } })();
    if (pub !== null && pub === now.pq) { renameSync(nextOf(f.pq), f.pq); done = true; }
  }
  return done;
}

export type KeyChange = { changed: false; why?: string } | { changed: true; from: string; to: string };

/** Changes the key when its year is over; asked daily. A ledger that does not match its checkpoints keeps the key it has. */
export async function changeCheckpointKeyWhenDue(db: DB, now = new Date(), env: Env = process.env): Promise<KeyChange> {
  const f = filesOf(env);
  if (!f) return { changed: false };
  await finishCheckpointKeyChange(db, env);
  const all = checkpointsOf(db), since = [...all].reverse().find((c) => c.rotate_to)?.ts ?? all[0]?.ts;
  if (!since || now.getTime() - Date.parse(since) < CHECKPOINT_KEY_DAYS * DAY_MS) return { changed: false };
  await loadPq();
  const present = checkpointSigner(db);
  if (!present) return { changed: false };
  const refused = checkpointRefusal(db, "checkpoint key rotation", now);
  if (refused) return { changed: false, why: refused };
  const level = mlDsaKeyLevel(activeOf(all.at(-1)!).pq) ?? undefined;
  let next = nextPair(f, level);
  if (!next) {
    for (const x of [f.key, ...(f.pq ? [f.pq] : [])]) rmSync(nextOf(x), { force: true });
    if (f.pq) keep(nextOf(f.pq), newPqSeedText());
    keep(nextOf(f.key), generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string);
    next = nextPair(f, level);
    if (!next) return { changed: false, why: "the next checkpoint key could not be read back from its files" };
  }
  const w = writeCheckpoint(db, { now, rotateTo: next.key, ...(next.pqSeed ? { rotateToPqSeed: next.pqSeed } : {}) });
  if (!w.ok) return { changed: false, why: w.reason };
  await finishCheckpointKeyChange(db, env);
  const to = checkpointSigner(db)!.keyId;
  audit(db, "system", "checkpoint_key.changed", null, { from: present.keyId, to, why: "a year of use" }, now);
  return { changed: true, from: present.keyId, to };
}
