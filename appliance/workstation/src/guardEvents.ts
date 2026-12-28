// The guard's events, kept (P06-030). The guard's state file holds only the last findings; here each finding and action
// is one line of an append-only log, each line carrying the SHA-256 of the one before it, so a line taken out or changed
// shows. Root writes it (purser-guard), the owner reads it (purser-guard-events). It stays on this laptop.
//
// Sending it on is off, and is the owner's choice alone: `run0 purser-guard-events on <host>` writes one root-owned file
// that names one host. Without that file the sender does not even start (ConditionPathExists=), and no program running
// as the owner can write it. What goes out is what is in the log: when, which detector, how serious, the one-line
// summary (credentials cut out), the action. To the owner's own collector, OTLP over TLS, the certificate checked.
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type LogEvent, otlpBody } from "../../shell/src/admin.js";
import type { State } from "../../shell/src/guard.js";

export const EVENTS_DIR = "/var/lib/purser/guard";
export const EVENTS = "events.jsonl";
export const SEND_CONF = "/etc/purser/guard-events.json";
/** Past this the log moves to events-1 (…-4, about a year of a noisy laptop); its last lines stay, for a collector that was
 *  away. What is older and was never sent stays on the laptop only. */
export const MAX_BYTES = 512 * 1024;
export const KEEP_LINES = 200;
export const KEEP_FILES = 4;
export const ZERO = "0".repeat(64);

const Entry = z.strictObject({ seq: z.number().int().min(1), at: z.string().max(40), type: z.enum(["finding", "action"]), kind: z.string().max(40), severity: z.string().max(10), text: z.string().max(400), prev: z.string().regex(/^[0-9a-f]{64}$/) });
export type Entry = z.infer<typeof Entry>;
export type Fresh = Omit<Entry, "seq" | "prev">;

const sha = (l: string) => createHash("sha256").update(l).digest("hex");

/** What one pass added to the guard's state: its findings and what it did about them. */
export function freshEvents(st: Pick<State, "findings" | "actions">, at: string): Fresh[] {
  const plain = (s: string) => s.replace(/[^\x20-\x7e]/g, "?").slice(0, 400);
  return [
    ...st.findings.filter((f) => f.at === at).map((f): Fresh => ({ at, type: "finding", kind: f.kind, severity: f.severity, text: plain(f.summary) })),
    ...st.actions.filter((a) => a.at === at).map((a): Fresh => ({ at, type: "action", kind: a.action, severity: a.status === "done" ? "low" : "high", text: plain(`${a.status}: ${a.reason}`) })),
  ];
}

/** Every line, checked: `whole` false at the first line that does not parse, skips a number or does not name the one
 *  before it. The first line's own `prev` is the end of the log that was moved away (or zeros). */
export function readEvents(text: string): { entries: Entry[]; whole: boolean; last: string } {
  const entries: Entry[] = [];
  let last = ZERO;
  for (const l of text.split("\n")) {
    if (!l) continue;
    const p = Entry.safeParse((() => { try { return JSON.parse(l) as unknown; } catch { return null; } })());
    const before = entries.at(-1);
    if (!p.success || (before && (p.data.seq !== before.seq + 1 || p.data.prev !== last))) return { entries, whole: false, last };
    entries.push(p.data); last = sha(l);
  }
  return { entries, whole: true, last };
}

/** Add this pass's events. One writer at a time (the radio check may run beside the minute's pass). A log that was
 *  damaged is put aside, never written over, and the new one says so in its first line. */
export function appendEvents(dir: string, fresh: readonly Fresh[], now: () => number = Date.now): number {
  if (!fresh.length) return 0;
  const file = join(dir, EVENTS), lock = join(dir, "events.lock");
  const till = now() + 3_000;
  let fd = -1;
  while (fd < 0) {
    try { fd = openSync(lock, "wx", 0o600); } catch {
      // Out of patience first: on a full or read-only disk there is no lock to look at, and this must still end.
      if (now() > till) return 0; // the state file still has them; the log is not worth stopping the guard for
      try { if (now() - statSync(lock).mtimeMs > 30_000) { rmSync(lock, { force: true }); continue; } } catch { /* gone already, or never made */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const r = readEvents(text);
    let add = [...fresh], seq = r.entries.at(-1)?.seq ?? 0, prev = r.last;
    if (!r.whole) {
      const aside = `events-damaged-${new Date(now()).toISOString().replace(/[^0-9]/g, "").slice(0, 14)}.jsonl`;
      renameSync(file, join(dir, aside));
      prev = sha(text);
      add = [{ at: fresh[0]!.at, type: "finding", kind: "journal-integrity", severity: "critical", text: `the guard's own log was changed or cut after event ${seq}; it is kept as ${aside}` }, ...add];
    }
    const lines = add.map((e) => { const l = JSON.stringify({ seq: ++seq, ...e, prev } satisfies Entry); prev = sha(l); return l; });
    const kept = r.whole ? text.split("\n").filter(Boolean) : [];
    if (r.whole && Buffer.byteLength(text) + lines.join("\n").length > MAX_BYTES) {
      for (let n = KEEP_FILES; n > 1; n--) if (existsSync(join(dir, `events-${n - 1}.jsonl`))) renameSync(join(dir, `events-${n - 1}.jsonl`), join(dir, `events-${n}.jsonl`));
      writeFileSync(`${file}.part`, `${[...kept.slice(-KEEP_LINES), ...lines].join("\n")}\n`, { mode: 0o640 });
      renameSync(file, join(dir, "events-1.jsonl")); renameSync(`${file}.part`, file);
    } else {
      const out = openSync(file, "a", 0o640);
      try { writeSync(out, `${lines.join("\n")}\n`); } finally { closeSync(out); }
    }
    return lines.length;
  } finally { closeSync(fd); rmSync(lock, { force: true }); }
}

/** The owner's choice: one host, one port. Nothing else can be written there by the command. */
export const SendConf = z.strictObject({ host: z.string().max(253).regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/), port: z.number().int().min(1).max(65535) });
export type SendConf = z.infer<typeof SendConf>;
export function parseTarget(arg: string | undefined): SendConf | null {
  const m = /^(?:https:\/\/)?([^:/\s]+)(?::(\d{1,5}))?\/?$/.exec((arg ?? "").toLowerCase());
  const p = m ? SendConf.safeParse({ host: m[1], port: m[2] ? Number(m[2]) : 443 }) : null;
  return p?.success ? p.data : null;
}

export interface SendIo { conf: string | null; log: string; cursor: number; host: string; token: string | null; post: (o: { host: string; port: number; path: string; headers: Record<string, string>; body: string }) => Promise<number> }
export type Sent = { sent: number; cursor: number; ok: boolean; why: string };
/** One round: what is after the cursor, at most 500 events. The cursor moves only when the collector answered 2xx. */
export async function sendEvents(io: SendIo): Promise<Sent> {
  const stay = (ok: boolean, why: string): Sent => ({ sent: 0, cursor: io.cursor, ok, why });
  if (io.conf === null) return stay(true, "sending is off");
  const c = SendConf.safeParse((() => { try { return JSON.parse(io.conf) as unknown; } catch { return null; } })());
  if (!c.success) return stay(false, "the choice of where to send does not read: nothing was sent");
  const { entries } = readEvents(io.log);
  // A log that began again at 1 (a new laptop, a reset) is sent from its start.
  const from = (entries.at(-1)?.seq ?? 0) < io.cursor ? 0 : io.cursor;
  const next = entries.filter((e) => e.seq > from).slice(0, 500);
  if (!next.length) return stay(true, "nothing new");
  const pri: Record<string, number> = { critical: 2, high: 3, medium: 4, low: 6 };
  const events = next.map((e): LogEvent => ({ ts: Date.parse(e.at) || 0, unit: "purser-guard", priority: pri[e.severity] ?? 6, message: JSON.stringify({ seq: e.seq, type: e.type, kind: e.kind, severity: e.severity, text: e.text }) }));
  let status: number;
  try { status = await io.post({ host: c.data.host, port: c.data.port, path: "/v1/logs", headers: { "content-type": "application/json", ...(io.token ? { authorization: `Bearer ${io.token}` } : {}) }, body: otlpBody(events, io.host) }); } catch (e) { return stay(false, `${c.data.host} did not answer: ${(e as Error).message.replace(/[^\x20-\x7e]/g, "?").slice(0, 120)}`); }
  return status >= 200 && status < 300 ? { sent: next.length, cursor: next.at(-1)!.seq, ok: true, why: `sent to ${c.data.host}` } : stay(false, `${c.data.host} answered ${status}`);
}
