// P06-030: the guard's log, sealed by the TPM. The log (../../workstation/src/guardEvents.ts) is a chain: a line changed
// or taken out shows. But a chain has no key, so whoever is root can write a whole new one. So after each batch the head
// of the chain goes into an NV index of the TPM of type "extend": the TPM keeps SHA-256(what it held || the head) and
// nothing can set it back. Beside the log stands what was sealed, and when; the check folds those heads together and
// compares the result with the TPM's. A rewritten log, an older copy of it, or one that is gone gives another value.
//
// What it does not stop: root can stop this service, and root who knows this can write a log and seal it as this does, or
// remove the index and begin a new one (tpm2_nvundefine). For that there is the copy elsewhere: the owner's own collector, off until the owner names one.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { appendEvents, EVENTS, freshEvents, readEvents, type Entry, type Fresh } from "../../workstation/src/guardEvents.js";
import type { State } from "./guard.js";

export const SEALS = "events-seals.json";
export const SEAL_STATUS = "events-status.json";
export const SEAL_INDEX = "0x1500103";
const KEEP = 400;
const ZERO = "0".repeat(64);
const Hex = z.string().regex(/^[0-9a-f]{64}$/);
/** `from`: what the TPM held before the first seal in this list. A seal: the log's last line then, and the TPM's value after. */
const Seals = z.strictObject({ from: Hex, seals: z.array(z.strictObject({ seq: z.number().int().min(1), head: Hex, value: Hex })).max(KEEP) });
type Seals = z.infer<typeof Seals>;

/** The TPM's index: its value; null: never written (or gone); undefined: the TPM did not answer. */
export interface SealTpm { read(): string | null | undefined; extend(head: string): boolean }
export type SealState = "sealed" | "not_sealed" | "tpm_silent" | "changed";
export interface SealCheck { state: SealState; why: string; /** The log's last line that the TPM vouches for. */ upTo: number }

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const fold = (held: string, head: string) => sha(Buffer.from(held + head, "hex"));
const read = (dir: string, f: string) => { const p = join(dir, f); return existsSync(p) ? readFileSync(p, "utf8") : null; };
const write = (dir: string, f: string, s: string) => { writeFileSync(join(dir, `${f}.part`), s, { mode: 0o640 }); renameSync(join(dir, `${f}.part`), join(dir, f)); };
const parse = (t: string | null): Seals | null => { try { const p = Seals.safeParse(JSON.parse(t ?? "")); return p.success ? p.data : null; } catch { return null; } };
/** Each line's own hash, by its number. */
const heads = (log: string): Map<number, string> => new Map(log.split("\n").filter(Boolean).map((l) => [(JSON.parse(l) as Entry).seq, sha(l)]));

/** Is the log the one the TPM sealed? A value the TPM does not give is "tpm_silent", never "sealed". */
export function checkSeal(dir: string, tpm: SealTpm): SealCheck {
  const log = read(dir, EVENTS), raw = read(dir, SEALS);
  const e = readEvents(log ?? ""), last = e.entries.at(-1)?.seq ?? 0;
  const bad = (why: string): SealCheck => ({ state: "changed", why, upTo: 0 });
  if (!e.whole) return bad(`a line was changed or taken out after event ${last}`);
  const s = parse(raw);
  if (raw !== null && !s) return bad("the list of seals was changed");
  const held = tpm.read();
  if (held === undefined) return { state: "tpm_silent", why: "the security chip did not answer: whether the log is whole is not known", upTo: 0 };
  const now = heads(log ?? ""), head = now.get(last);
  // Cut off between the TPM and the disk: the chip already holds the log's last line, and only the note of it is missing.
  const noted = (list: Seals, value: string): SealCheck => { write(dir, SEALS, JSON.stringify({ ...list, seals: [...list.seals, { seq: last, head: head!, value }].slice(-KEEP) })); return { state: "sealed", why: "", upTo: last }; };
  if (s && !s.seals.length && head && held === fold(s.from, head)) return noted(s, held);
  if (!s || !s.seals.length) return held === null || held === s?.from ? { state: "not_sealed", why: last ? "no part of the log is sealed yet" : "nothing to seal yet", upTo: 0 } : bad("the security chip sealed a log, and that log is not here");
  if (held === null) return bad("the security chip no longer holds the log's seal");
  let v = s.from;
  const first = e.entries[0]?.seq ?? Infinity;
  for (const x of s.seals) {
    v = fold(v, x.head);
    if (x.value !== v) return bad("the list of seals was changed");
    if (x.seq > last) return bad(`events ${last + 1} to ${x.seq} were sealed and are gone`);
    if (x.seq >= first && now.get(x.seq) !== x.head) return bad(`the log up to event ${x.seq} is not the one that was sealed`);
  }
  const at = s.seals.at(-1)!.seq;
  if (held !== v) {
    if (last > at && head && held === fold(v, head)) return noted(s, held);
    return bad("the security chip holds another seal: this log is an older copy, or was written anew");
  }
  return at === last ? { state: "sealed", why: "", upTo: at } : { state: "not_sealed", why: `events ${at + 1} to ${last} are not sealed yet`, upTo: at };
}

/** Seals the log as it stands. False: the TPM did not take it; the next pass tries again. */
function seal(dir: string, tpm: SealTpm): boolean {
  const log = read(dir, EVENTS) ?? "", e = readEvents(log), last = e.entries.at(-1);
  if (!last || !e.whole) return false;
  const s = parse(read(dir, SEALS)), held = tpm.read();
  if (held === undefined || s?.seals.at(-1)?.seq === last.seq) return held !== undefined;
  const from = held ?? ZERO, head = e.last, value = fold(from, head);
  // The list starts with what the chip held before it: on disk first, so a cut here is told from a log that was taken away.
  if (!s) write(dir, SEALS, JSON.stringify({ from, seals: [] }));
  if (!tpm.extend(head) || tpm.read() !== value) return false;
  const all = s?.seals ?? [], keep = [...all, { seq: last.seq, head, value }];
  write(dir, SEALS, JSON.stringify({ from: keep.length > KEEP ? keep.at(-KEEP - 1)!.value : s?.from ?? from, seals: keep.slice(-KEEP) }));
  return true;
}

/**
 * One pass of the guard, kept: is the log still the one the TPM sealed, then this pass's events, then the new seal. A
 * log that was changed is put aside as it is, and the new one begins by saying what was found. The answer is written
 * for the Security Center, the TPM's silence included.
 */
export function keepSealed(dir: string, st: Pick<State, "findings" | "actions">, at: string, tpm: SealTpm): SealCheck {
  const before = checkSeal(dir, tpm);
  let fresh: Fresh[] = freshEvents(st, at);
  if (before.state === "changed") {
    const stamp = at.replace(/[^0-9]/g, "").slice(0, 14), aside: string[] = [];
    for (const f of [EVENTS, SEALS]) if (existsSync(join(dir, f))) { const to = f.replace(/\.(jsonl?)$/, `-changed-${stamp}.$1`); renameSync(join(dir, f), join(dir, to)); aside.push(to); }
    fresh = [{ at, type: "finding", kind: "journal-integrity", severity: "critical", text: `the guard's own log was changed: ${before.why}${aside.length ? `; kept as ${aside.join(" and ")}` : ""}`.slice(0, 400) }, ...fresh];
  }
  appendEvents(dir, fresh);
  seal(dir, tpm);
  const after = checkSeal(dir, tpm);
  const said = { at, state: after.state, why: after.why, up_to: after.upTo, changed_at: before.state === "changed" ? at : lastChanged(dir) };
  write(dir, SEAL_STATUS, `${JSON.stringify(said)}\n`);
  return before.state === "changed" ? before : after;
}
const Status = z.strictObject({ at: z.string().max(40), state: z.enum(["sealed", "not_sealed", "tpm_silent", "changed"]), why: z.string().max(400), up_to: z.number().int().min(0), changed_at: z.string().max(40).nullable() });
const statusOf = (dir: string) => { try { const p = Status.safeParse(JSON.parse(read(dir, SEAL_STATUS) ?? "")); return p.success ? p.data : null; } catch { return null; } };
const lastChanged = (dir: string): string | null => statusOf(dir)?.changed_at ?? null;

/** For the Security Center: the last events, the newest first, and what the last pass said of the log. Read only. */
export function eventsView(dir: string, n = 12): { last: Pick<Entry, "at" | "type" | "kind" | "severity" | "text">[]; status: z.infer<typeof Status> | null } {
  const e = readEvents(read(dir, EVENTS) ?? ""), status = statusOf(dir);
  return {
    last: e.entries.slice(-n).reverse().map(({ at, type, kind, severity, text }) => ({ at, type, kind, severity, text })),
    // A line changed since the last pass is said now, not a minute later.
    status: e.whole || !status ? status : { ...status, state: "changed", why: `a line was changed or taken out after event ${e.entries.at(-1)?.seq ?? 0}` },
  };
}

/** The TPM through tpm2-tools. `run` gives a command its input and says what it answered. */
export function tpmSeal(run: (cmd: string[], input?: Buffer) => { status: number | null; stdout: Buffer }): SealTpm {
  const value = (): string | null | undefined => {
    if (run(["tpm2_nvreadpublic"]).status !== 0) return undefined;
    const p = run(["tpm2_nvreadpublic", SEAL_INDEX]);
    if (p.status !== 0 || !/\bwritten\b/.test(p.stdout.toString("latin1"))) return null;
    const v = run(["tpm2_nvread", "-C", "o", "-s", "32", SEAL_INDEX]);
    return v.status === 0 && v.stdout.length === 32 ? v.stdout.toString("hex") : undefined;
  };
  return {
    read: value,
    extend(head) {
      if (run(["tpm2_nvreadpublic", SEAL_INDEX]).status !== 0 && run(["tpm2_nvdefine", "-C", "o", "-g", "sha256", "-a", "nt=extend|ownerread|ownerwrite|no_da", SEAL_INDEX]).status !== 0) return false;
      return run(["tpm2_nvextend", "-C", "o", "-i", "-", SEAL_INDEX], Buffer.from(head, "hex")).status === 0;
    },
  };
}
