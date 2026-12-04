// An append-only, hash-chained log for the research sandbox's transcripts and egress records (docs/security/
// research-sandbox.md, "Retention"). The same construction as Purser's audit log (src/audit/log.ts):
//   row_hash = SHA-256(prev_hash ‖ JCS({seq, ts, actor, event, subject, payload}))
// one JSON row per line, the first row chained to GENESIS. A log whose existing rows do not verify is never appended
// to: a broken chain stops the writer instead of being extended. Known secrets are redacted before a row is hashed, so
// the API key cannot reach a log even if a caller passed it by mistake.
//
// Self-contained (node: built-ins only): it is bundled into the appliance's tools by esbuild and runs on plain Node.
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";

export const GENESIS = "0".repeat(64);

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Row {
  seq: number;
  ts: string;
  actor: string;
  event: string;
  subject: string | null;
  payload: Json;
  prev_hash: string;
  row_hash: string;
}

/** RFC 8785 (JCS) for the JSON this log holds: keys sorted by UTF-16 code units, no whitespace, integers only. */
export function jcs(value: Json): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("jcs: only safe integers are written to the sandbox logs");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(jcs).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${jcs(value[k]!)}`).join(",")}}`;
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export function rowHash(r: Omit<Row, "row_hash">): string {
  return sha256(r.prev_hash + jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: r.payload }));
}

export type ChainVerdict =
  | { ok: true; rows: number; head: string; lastTs: string | null }
  | { ok: false; line: number; reason: string };

/** Verify a whole log: every line parses, seq counts up from 1, each row links to the previous one and its hash holds. */
export function verifyChain(text: string): ChainVerdict {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let prev = GENESIS;
  let lastTs: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    let r: Row;
    try {
      r = JSON.parse(lines[i]!) as Row;
    } catch {
      return { ok: false, line: i + 1, reason: "not JSON" };
    }
    if (typeof r !== "object" || r === null) return { ok: false, line: i + 1, reason: "not a row" };
    if (r.seq !== i + 1) return { ok: false, line: i + 1, reason: `seq ${String(r.seq)}, expected ${i + 1} (a row removed or inserted)` };
    if (r.prev_hash !== prev) return { ok: false, line: i + 1, reason: "prev_hash does not link to the row before" };
    const { row_hash, ...rest } = r;
    if (rowHash(rest) !== row_hash) return { ok: false, line: i + 1, reason: "row_hash does not match the row (the row was changed)" };
    prev = row_hash;
    lastTs = r.ts;
  }
  return { ok: true, rows: lines.length, head: prev, lastTs };
}

/** Replace every occurrence of each secret (at least 8 characters) in every string of a value. */
export function redact(value: Json, secrets: readonly string[]): Json {
  const live = secrets.filter((s) => s.length >= 8);
  if (live.length === 0) return value;
  const scrub = (s: string) => live.reduce((acc, secret) => acc.split(secret).join("[redacted]"), s);
  const walk = (v: Json): Json => {
    if (typeof v === "string") return scrub(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k), walk(x)]));
    return v;
  };
  return walk(value);
}

export class ChainLog {
  private seq: number;
  private head: string;

  /** Opens (or starts) the log at path. Refuses to continue a log that does not verify. */
  constructor(
    readonly path: string,
    private readonly secrets: readonly string[] = [],
    private readonly now: () => Date = () => new Date(),
  ) {
    if (existsSync(path)) {
      const v = verifyChain(readFileSync(path, "utf8"));
      if (!v.ok) throw new Error(`${path}: the chain is broken at line ${v.line} (${v.reason}); not appending`);
      this.seq = v.rows;
      this.head = v.head;
    } else {
      this.seq = 0;
      this.head = GENESIS;
    }
  }

  get rows(): number {
    return this.seq;
  }

  get headHash(): string {
    return this.head;
  }

  /** Append one row (O_APPEND, then fsync): returns it as written. */
  append(actor: string, event: string, subject: string | null, payload: Json): Row {
    const body: Omit<Row, "row_hash"> = {
      seq: this.seq + 1,
      ts: this.now().toISOString(),
      actor,
      event,
      subject,
      payload: redact(payload, this.secrets),
      prev_hash: this.head,
    };
    const row: Row = { ...body, row_hash: rowHash(body) };
    const fd = openSync(this.path, "a", 0o640);
    try {
      writeSync(fd, `${JSON.stringify(row)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.seq = row.seq;
    this.head = row.row_hash;
    return row;
  }
}
