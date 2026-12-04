// The state of a stateful hash-based signing key (RFC 8554 HSS; NIST SP 800-208 sections 8.1 and 9.1), kept in files on
// the owner's offline machine, in the discipline of the money path's invariant 3: reserve, then act. An index is
// written as used, and synced to disk, BEFORE the signature that uses it exists; a crash after that burns the index,
// never reuses it.
//
// Three files, each synced (data, then the directory) before the next step:
//   journal   <state>.journal, append-only, one JSON line per event (init, reserve, signed, resume), each naming the
//             SHA-256 of the line before it: the write-ahead journal. Never rewritten.
//   counter   a one-line monotonic counter (the next index), meant to live on ANOTHER medium than the state and the
//             journal (the signing stick, a separate USB key), so that restoring the machine's backup does not restore
//             it too. It only ever moves forward.
//   state     the next index and the journal line it agrees with (seq and SHA-256), written by rename.
//
// reserve(): check that all three agree, append "reserve n" to the journal, move the counter to n + 1, write the state
// (next n + 1), and only then sign at n. sign refuses, naming why, when:
//   - the state file is missing (it is never re-created by signing: keygen alone makes it);
//   - the state is older than its journal (a line after the one the state names: a run stopped between reserving and
//     recording, or the state was restored from a backup);
//   - the journal is older than the state, broken, or for another key;
//   - the counter is ahead of the state (the state AND journal were restored from a backup) or behind it (the counter
//     was restored or replaced), or missing;
//   - another signer holds the lock, or the key's 2^20 signatures are used.
// resume() is the person's way out, and only ever moves forward: next = max(state, journal's highest index + 1,
// counter, the published signature given + 1). It burns, never reuses.
//
// What no local file can catch: the state, the journal AND the counter all restored together. Against that, the
// counter's own medium, and findIndexReuse (./signer.ts) over the published signatures, which shows any index used for
// two files. SP 800-208 section 8.1 asks for key generation and signing inside a FIPS 140 level 3 hardware module;
// this is software on an offline machine: not conformant for federal use, and said so (docs/security/post-quantum.md).

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { formatSignatureFile, HSS_CAPACITY, HSS_PARAMS, keyId, publicKeyOf, sha256Hex, signAtReservedIndex, verifySignatureFile, type HssSecret } from "./signer.js";

export interface StatePaths {
  /** The state file (JSON). The journal is beside it, at `${state}.journal`, and the lock at `${state}.lock`. */
  state: string;
  /** The monotonic counter: on another medium than the state. */
  counter: string;
}
const journalOf = (p: StatePaths) => `${p.state}.journal`;
const lockOf = (p: StatePaths) => `${p.state}.lock`;

export class LmsStateError extends Error {
  constructor(readonly code: "missing" | "older_than_journal" | "journal_broken" | "journal_older" | "restored" | "counter" | "wrong_key" | "locked" | "exhausted" | "exists" | "usage", message: string) {
    super(`${code}: ${message}`);
  }
}

/** Steps a test may stop at, to stand for a crash. */
export type CrashPoint = "after-journal" | "after-counter" | "after-state" | "after-sign";
export interface Hooks { crash?: (at: CrashPoint) => void }

const StateSchema = z.strictObject({
  schema: z.literal("purser.hss-state/v1"),
  key: z.string().regex(/^[0-9a-f]{64}$/),
  params: z.literal(HSS_PARAMS),
  next: z.number().int().min(0).max(HSS_CAPACITY),
  seq: z.number().int().min(0),
  head: z.string().regex(/^[0-9a-f]{64}$/),
});
type State = z.infer<typeof StateSchema>;
const LineSchema = z.strictObject({
  seq: z.number().int().min(0),
  op: z.enum(["init", "reserve", "signed", "resume"]),
  key: z.string().regex(/^[0-9a-f]{64}$/),
  /** reserve and signed: the index; init and resume: absent. */
  index: z.number().int().min(0).max(HSS_CAPACITY - 1).optional(),
  /** The next index after this line. */
  next: z.number().int().min(0).max(HSS_CAPACITY),
  /** signed: the SHA-256 of the signed file; resume: why. */
  note: z.string().max(300).optional(),
  at: z.iso.datetime(),
  prev: z.string().regex(/^[0-9a-f]{64}$/),
});
type Line = z.infer<typeof LineSchema>;
const ZERO = "0".repeat(64);
const COUNTER_TAG = "purser-hss-counter-v1";

// --- Durable writes ------------------------------------------------------------------------------------------------

function syncDir(path: string): void {
  const fd = openSync(dirname(path), "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
/** Write a whole file by rename: the new bytes are synced before the rename, the directory after it. */
function writeDurable(path: string, text: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, "w", 0o600);
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
  syncDir(path);
}
/** Append one line, synced. */
function appendDurable(path: string, line: string): void {
  const created = !existsSync(path);
  const fd = openSync(path, "a", 0o600);
  try { writeSync(fd, `${line}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  if (created) syncDir(path);
}

// --- Reading ---------------------------------------------------------------------------------------------------------

interface Journal { lines: Line[]; heads: string[]; maxIndex: number }

function readJournal(p: StatePaths, key: string): Journal {
  const path = journalOf(p);
  if (!existsSync(path)) throw new LmsStateError("journal_broken", `the journal ${path} is missing`);
  const text = readFileSync(path, "utf8");
  if (text.length && !text.endsWith("\n")) throw new LmsStateError("journal_broken", "the journal's last line is cut off");
  const raw = text.split("\n").slice(0, -1);
  const lines: Line[] = [], heads: string[] = [];
  let prev = ZERO, maxIndex = -1, next = 0;
  raw.forEach((t, i) => {
    let parsed: unknown;
    try { parsed = JSON.parse(t); } catch { throw new LmsStateError("journal_broken", `journal line ${i} is not JSON`); }
    const l = LineSchema.safeParse(parsed);
    if (!l.success) throw new LmsStateError("journal_broken", `journal line ${i} is not a journal line`);
    const v = l.data;
    if (v.seq !== i || v.prev !== prev) throw new LmsStateError("journal_broken", `journal line ${i} does not follow line ${i - 1} (seq or hash): the journal was edited`);
    if (v.key !== key) throw new LmsStateError("wrong_key", `journal line ${i} is for another key`);
    if ((i === 0) !== (v.op === "init")) throw new LmsStateError("journal_broken", "the journal must start with init, and only once");
    if (v.next < next) throw new LmsStateError("journal_broken", `journal line ${i} moves the index back (${next} to ${v.next})`);
    if (v.op === "reserve" && (v.index !== next || v.next !== next + 1)) throw new LmsStateError("journal_broken", `journal line ${i} reserves ${v.index} when ${next} was next`);
    if (v.index !== undefined) maxIndex = Math.max(maxIndex, v.index);
    next = v.next;
    prev = sha256Hex(new TextEncoder().encode(t));
    lines.push(v);
    heads.push(prev);
  });
  if (!lines.length) throw new LmsStateError("journal_broken", "the journal is empty");
  return { lines, heads, maxIndex };
}

function readState(p: StatePaths): State {
  if (!existsSync(p.state)) throw new LmsStateError("missing", `no state file at ${p.state}: signing is refused (it is never re-created by signing; see resume)`);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(p.state, "utf8")); } catch { throw new LmsStateError("missing", `the state file ${p.state} is not JSON`); }
  const s = StateSchema.safeParse(raw);
  if (!s.success) throw new LmsStateError("missing", `the state file ${p.state} is not a purser.hss-state/v1 file`);
  return s.data;
}

function readCounter(p: StatePaths, key: string): number {
  if (!existsSync(p.counter)) throw new LmsStateError("counter", `no monotonic counter at ${p.counter}`);
  const m = new RegExp(`^${COUNTER_TAG} ([0-9a-f]{64}) (\\d{1,8})\\n?$`).exec(readFileSync(p.counter, "utf8"));
  if (!m) throw new LmsStateError("counter", `${p.counter} is not a ${COUNTER_TAG} file`);
  if (m[1] !== key) throw new LmsStateError("wrong_key", `the counter ${p.counter} is for another key`);
  return Number(m[2]);
}

const counterText = (key: string, n: number) => `${COUNTER_TAG} ${key} ${n}\n`;
const stateText = (s: State) => `${JSON.stringify(s)}\n`;

/** What the three files say, when they agree; otherwise the refusal. */
export function inspect(p: StatePaths, publicKey: Uint8Array): { next: number; seq: number; head: string; journal: Journal } {
  const key = keyId(publicKey);
  const st = readState(p);
  if (st.key !== key) throw new LmsStateError("wrong_key", `the state ${p.state} is for key ${st.key.slice(0, 16)}…, not ${key.slice(0, 16)}…`);
  const j = readJournal(p, key);
  const last = j.lines.length - 1;
  if (st.seq > last || j.heads[st.seq] !== st.head) {
    throw new LmsStateError("journal_older", `the state names journal line ${st.seq}, which the journal ${st.seq > last ? `does not have (it ends at line ${last})` : "has with other content"}: the journal was restored, cut or replaced`);
  }
  const counter = readCounter(p, key);
  if (st.seq < last) {
    const after = j.lines.slice(st.seq + 1);
    const pending = after.length === 1 && after[0]!.op === "reserve" && after[0]!.index === st.next;
    throw new LmsStateError("older_than_journal", pending
      ? `the state is older than its journal: the last run stopped after reserving index ${st.next} and before recording it. Run resume: index ${st.next} is burned, never reused`
      : `the state is older than its journal (${after.length} line(s) after the one it names, up to index ${j.maxIndex}): restored from a backup? Signing is refused; resume moves past every index the journal shows`);
  }
  if (counter > st.next) throw new LmsStateError("restored", `the monotonic counter (${p.counter}) is at ${counter}, the state at ${st.next}: the state and journal were restored from a backup. Signing is refused; resume moves to ${counter}`);
  if (counter < st.next) throw new LmsStateError("counter", `the monotonic counter (${p.counter}) is at ${counter}, behind the state's ${st.next}: the counter was restored or replaced. Signing is refused; resume moves it forward`);
  if (j.maxIndex >= st.next) throw new LmsStateError("journal_broken", `the journal shows index ${j.maxIndex} used, the state says ${st.next} is next`);
  return { next: st.next, seq: st.seq, head: st.head, journal: j };
}

// --- The lock ----------------------------------------------------------------------------------------------------------

function withLock<T>(p: StatePaths, fn: () => T, o: { breakStale?: boolean } = {}): T {
  const path = lockOf(p);
  let fd: number;
  try { fd = openSync(path, "wx", 0o600); } catch {
    const pid = Number(/^(\d+)/.exec(existsSync(path) ? readFileSync(path, "utf8") : "")?.[1]);
    let alive = false;
    try { if (pid > 0) { process.kill(pid, 0); alive = true; } } catch { alive = false; }
    if (!o.breakStale || alive) throw new LmsStateError("locked", `${path} exists (pid ${pid || "unknown"}${alive ? ", running" : ", not running"}): another signer is at work, or one stopped mid-run (then run resume)`);
    unlinkSync(path);
    fd = openSync(path, "wx", 0o600);
  }
  try { writeSync(fd, `${process.pid}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  try { return fn(); } finally { try { unlinkSync(path); } catch { /* gone */ } }
}

// --- The operations ----------------------------------------------------------------------------------------------------

const now = () => new Date().toISOString();

function append(p: StatePaths, j: { prevHead: string; seq: number }, l: Omit<Line, "seq" | "prev" | "at">): { seq: number; head: string } {
  const line: Line = { seq: j.seq, ...l, at: now(), prev: j.prevHead };
  const text = JSON.stringify(line);
  appendDurable(journalOf(p), text);
  return { seq: j.seq, head: sha256Hex(new TextEncoder().encode(text)) };
}

/** A new key's three files: journal (init), counter 0, state 0. Refuses to overwrite any of them. */
export function initState(p: StatePaths, publicKey: Uint8Array): void {
  for (const f of [p.state, journalOf(p), p.counter]) if (existsSync(f)) throw new LmsStateError("exists", `${f} exists: not overwritten (an old key's state would be lost, and its indices reused)`);
  for (const f of [p.state, p.counter]) mkdirSync(dirname(f), { recursive: true });
  const key = keyId(publicKey);
  const { seq, head } = append(p, { prevHead: ZERO, seq: 0 }, { op: "init", key, next: 0, note: HSS_PARAMS });
  writeDurable(p.counter, counterText(key, 0));
  writeDurable(p.state, stateText({ schema: "purser.hss-state/v1", key, params: HSS_PARAMS, next: 0, seq, head }));
}

/**
 * Sign `message` for `context`: reserve the next index on disk (journal, counter, state, each synced), then sign at it,
 * verify what was made, and record it in the journal. Returns the signature file. Any refusal leaves nothing signed.
 */
export function signWithState(p: StatePaths, secret: HssSecret, context: string, message: Uint8Array, hooks: Hooks = {}): { index: number; file: string } {
  const publicKey = publicKeyOf(secret);
  const key = keyId(publicKey);
  return withLock(p, () => {
    const cur = inspect(p, publicKey);
    const n = cur.next;
    if (n >= HSS_CAPACITY) throw new LmsStateError("exhausted", `all ${HSS_CAPACITY} signatures of this key are used: make a new key`);
    // 1. Reserve: the journal first (the write-ahead line), then the counter, then the state. Each is on disk before the next.
    const r = append(p, { prevHead: cur.head, seq: cur.seq + 1 }, { op: "reserve", key, index: n, next: n + 1 });
    hooks.crash?.("after-journal");
    writeDurable(p.counter, counterText(key, n + 1));
    hooks.crash?.("after-counter");
    writeDurable(p.state, stateText({ schema: "purser.hss-state/v1", key, params: HSS_PARAMS, next: n + 1, seq: r.seq, head: r.head }));
    hooks.crash?.("after-state");
    // 2. Act: only now does a signature at n exist.
    const signature = signAtReservedIndex(secret, n, context, message);
    const file = formatSignatureFile({ context, publicKey, index: n, message, signature });
    const v = verifySignatureFile(message, file, publicKey, context);
    if (!v.ok || v.index !== n) throw new Error(`the signature just made does not verify (${v.ok ? `index ${v.index}` : v.reason}): not written; index ${n} is burned`);
    hooks.crash?.("after-sign");
    // 3. Record it: the file's hash, so a later audit can tell which file index n signed.
    const s = append(p, { prevHead: r.head, seq: r.seq + 1 }, { op: "signed", key, index: n, next: n + 1, note: `sha256:${sha256Hex(message)} context:${context}` });
    writeDurable(p.state, stateText({ schema: "purser.hss-state/v1", key, params: HSS_PARAMS, next: n + 1, seq: s.seq, head: s.head }));
    return { index: n, file };
  });
}

export interface ResumeOptions {
  /** The highest index already published (read from the latest published signature file): next goes past it. */
  past?: number;
  /** The state file is gone: rebuild it (needs `past`). */
  rebuildState?: boolean;
  /** Remove a lock left by a run that is no longer running. */
  breakStaleLock?: boolean;
}

/**
 * Move forward to the highest index any surviving record shows used, plus one, and make the three files agree there.
 * Never moves back; every index at or below what any record shows is burned. Refuses a broken journal (a person must
 * look at it) and a missing state unless asked to rebuild it from the latest published signature.
 */
export function resume(p: StatePaths, publicKey: Uint8Array, o: ResumeOptions = {}): { next: number; burned: string } {
  const key = keyId(publicKey);
  return withLock(p, () => {
    const bounds: [string, number][] = [];
    if (existsSync(p.state)) {
      const st = readState(p);
      if (st.key !== key) throw new LmsStateError("wrong_key", `the state ${p.state} is for another key`);
      bounds.push(["state", st.next]);
    } else if (!o.rebuildState) {
      throw new LmsStateError("missing", `no state file at ${p.state}: to rebuild it, give the latest published signature (resume --rebuild-state --past <signature file>)`);
    } else if (o.past === undefined) {
      throw new LmsStateError("usage", "rebuilding the state needs the latest published signature's index (--past): without it an index already published could be reused");
    }
    const j = readJournal(p, key);
    bounds.push(["journal", Math.max(j.lines[j.lines.length - 1]!.next, j.maxIndex + 1)]);
    if (existsSync(p.counter)) bounds.push(["counter", readCounter(p, key)]);
    else if (o.past === undefined) throw new LmsStateError("counter", `no monotonic counter at ${p.counter}: give the latest published signature's index (--past)`);
    if (o.past !== undefined) {
      if (!Number.isSafeInteger(o.past) || o.past < 0 || o.past >= HSS_CAPACITY) throw new LmsStateError("usage", `--past ${o.past} is not an index of this key`);
      bounds.push(["published", o.past + 1]);
    }
    const next = Math.max(...bounds.map(([, n]) => n));
    const why = bounds.map(([w, n]) => `${w} ${n}`).join(", ");
    const r = append(p, { prevHead: j.heads[j.heads.length - 1]!, seq: j.lines.length }, { op: "resume", key, next, note: `resume to ${next} (${why})` });
    writeDurable(p.counter, counterText(key, next));
    writeDurable(p.state, stateText({ schema: "purser.hss-state/v1", key, params: HSS_PARAMS, next, seq: r.seq, head: r.head }));
    return { next, burned: why };
  }, { breakStale: o.breakStaleLock });
}

/** One line for a person: the next index, how many are left, and the files' agreement (or the refusal). */
export function status(p: StatePaths, publicKey: Uint8Array): string {
  try {
    const s = inspect(p, publicKey);
    return `ok: next index ${s.next}, ${HSS_CAPACITY - s.next} signature(s) left; journal ${s.journal.lines.length} line(s), counter and state agree`;
  } catch (e) {
    return `REFUSED: ${(e as Error).message}`;
  }
}
