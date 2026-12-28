// What was ended on this runner, to Purser Cloud and back (checklist P07-023; src/ops/endedKept.ts keeps the file beside
// the keys, cloud/src/runnerEnded.ts the copy). With every sync the lines the cloud lacks go up. When the runner starts,
// before anything runs, a machine whose file is gone or older takes the missing lines from there; EndedKept.open then ends
// again what an older copy of the ledger still holds as live.
//
// On a new machine, or one whose list is shorter than this ledger remembers sending, nobody can say what was removed until
// that list is read: no answer, or one that does not hold together, and the start waits for a person (the --ended-checked
// flag of npm run relay). A machine that asked once keeps its file, and starts without the cloud from then on. What it cannot see: a line the lost machine had not sent yet, and one cut off the end of the cloud's list
// after this copy of the ledger was made.
import { appendFileSync, existsSync, renameSync, writeFileSync } from "node:fs";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { endedHash, endedRefusal, type EndedLine } from "../lib/endedLine.js";
import { endedLedger, readEnded } from "../ops/endedKept.js";
import { cloudJson, type CloudTarget } from "./client.js";

const SENT = "CREATE TABLE IF NOT EXISTS runner_ended_sent (ledger TEXT PRIMARY KEY, n INTEGER NOT NULL, hash TEXT NOT NULL, at TEXT NOT NULL)";
const sentOf = (db: DB, ledger: string): { n: number; hash: string } | undefined => {
  db.exec(SENT);
  return db.prepare("SELECT n, hash FROM runner_ended_sent WHERE ledger = ?").get(ledger) as { n: number; hash: string } | undefined;
};
const markSent = (db: DB, ledger: string, h: { n: number; hash: string }, now: Date) =>
  void db.prepare("INSERT INTO runner_ended_sent (ledger, n, hash, at) VALUES (?, ?, ?, ?) ON CONFLICT(ledger) DO UPDATE SET n = excluded.n, hash = excluded.hash, at = excluded.at").run(ledger, h.n, h.hash, now.toISOString());

/** The file's lines of this ledger, numbered and chained: the same file always gives the same chain. */
async function chained(path: string, ledger: string): Promise<EndedLine[]> {
  const out: EndedLine[] = [];
  let prev = ledger;
  for (const l of readEnded(path).filter((x) => x.ledger === ledger)) {
    const line = { n: out.length + 1, kind: l.kind, ref: l.ref, at: l.at, prev };
    prev = await endedHash(ledger, line);
    out.push({ ...line, hash: prev });
  }
  return out;
}

/** Sends what the cloud does not have yet; how many lines went. Nothing to send: no call. */
export async function sendEnded(db: DB, path: string, t: CloudTarget, now = new Date()): Promise<number> {
  const ledger = endedLedger(db);
  if (!ledger || !existsSync(path)) return 0;
  const lines = await chained(path, ledger), from = sentOf(db, ledger)?.n ?? 0;
  let sent = 0;
  for (let i = from; i < lines.length; i += 1000) {
    const part = lines.slice(i, i + 1000), head = await cloudJson(t, "POST", "/v1/runner/ended", { ledger, lines: part }, "the list of what was ended") as { n: number; hash: string };
    if (head.n < part.at(-1)!.n) throw new Error("Purser Cloud did not keep the list of what was ended");
    markSent(db, ledger, part.at(-1)!, now);
    sent += part.length;
  }
  return sent;
}

/** Why the runner does not start by itself: a person says what was removed on the lost machine, or that nothing was. */
export class EndedUnknown extends Error {}

const enrolled = (db: DB): boolean => ["passkeys", "security_keys", "agent_tokens", "external_agents"].some((t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) && db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get());

type Head = { n: number; hash: string };
/** The cloud's lines after `from`, checked as one chain with it, and its last one; or why they do not go on from there. */
async function linesAfter(t: CloudTarget, ledger: string, from: Head): Promise<{ fresh: EndedLine[]; last: Head } | { why: string }> {
  const fresh: EndedLine[] = [];
  for (let head = from; ;) {
    const page = await cloudJson(t, "GET", `/v1/runner/ended?ledger=${ledger}&after=${head.n}`, undefined, "the list of what was ended") as Head & { items: EndedLine[] };
    if (!page.items.length) return { fresh, last: { n: page.n, hash: page.hash } };
    const no = await endedRefusal(ledger, page.items, head);
    if (no) return { why: `the list of what was ended does not hold together: ${no}` };
    fresh.push(...page.items);
    head = page.items.at(-1)!;
  }
}
const asText = (ledger: string, l: Pick<EndedLine, "kind" | "ref" | "at">): string => `${JSON.stringify({ v: 1, ledger, kind: l.kind, ref: l.ref, at: l.at })}\n`;

/**
 * Before the runner's start (before EndedKept.open): the lines the cloud has and this machine does not are added to the
 * file; how many. `checked`: the ledger's first 12 characters, given by a person who looked themselves: the start goes on
 * without the list, and that is in the audit log. After either the file is there, so the next start knows this machine.
 */
export async function bringEnded(db: DB, path: string, t: CloudTarget | null, o: { checked?: string; now?: Date } = {}): Promise<number> {
  const ledger = endedLedger(db), now = o.now ?? new Date();
  if (!ledger) return 0;
  const there = existsSync(path), sent = sentOf(db, ledger), local = await chained(path, ledger), head: Head = local.at(-1) ?? { n: 0, hash: ledger };
  /** This machine has its own list, and no shorter one than this ledger sent. */
  const whole = there && head.n >= (sent?.n ?? 0);
  if (!t && (whole || !sent)) return 0;
  const wait = (why: string): number => {
    if (o.checked === ledger.slice(0, 12)) { audit(db, "human", "ended_list.checked", null, { why, by: "the person at the runner" }, now); appendFileSync(path, "", { mode: 0o600 }); markSent(db, ledger, { n: 0, hash: ledger }, now); return 0; }
    throw new EndedUnknown(`${why}. This machine cannot say which passkeys, agents and payments were ended on the runner before it. Restore the connection and start again; or look yourself (npm run passkey -- list, npm run principals), end what should be over, and start once with --ended-checked=${ledger.slice(0, 12)}`);
  };
  if (!t) return wait("this ledger sent a list of what was ended to Purser Cloud, and PURSER_CLOUD_URL and PURSER_CLOUD_KEY are not set");
  let got: Awaited<ReturnType<typeof linesAfter>>, apart: boolean;
  try {
    got = await linesAfter(t, ledger, head);
    // Both went on by themselves (a start without the cloud, and something ended since): the cloud's whole list, and then ours.
    apart = local.length > 0 && ("why" in got || (got.last.n <= head.n && got.last.hash !== (local[got.last.n - 1]?.hash ?? ledger)));
    if (apart) got = await linesAfter(t, ledger, { n: 0, hash: ledger });
  } catch (e) {
    // This machine has its own list: it starts with that, and asks again at its next start.
    if (whole || !enrolled(db)) return 0;
    return wait(`the list of what was ended could not be read from Purser Cloud (${(e as Error).message.slice(0, 160)})`);
  }
  if ("why" in got) return wait(got.why);
  const { fresh, last } = got, has = Math.max(last.n, head.n);
  if (!whole && has < (sent?.n ?? 0)) return wait(`Purser Cloud's list of what was ended has ${last.n} line(s); this ledger sent ${sent!.n}`);
  const names = new Set((apart ? local : []).map((l) => `${l.kind} ${l.ref}`)), theirs = new Set(fresh.map((l) => `${l.kind} ${l.ref}`));
  if (apart) {
    const text = [...fresh, ...local.filter((l) => !theirs.has(`${l.kind} ${l.ref}`))].map((l) => asText(ledger, l)).join("") + readEnded(path).filter((l) => l.ledger !== ledger).map((l) => asText(l.ledger, l)).join("");
    writeFileSync(`${path}.new`, text, { mode: 0o600, flush: true });
    renameSync(`${path}.new`, path);
  } else appendFileSync(path, fresh.map((l) => asText(ledger, l)).join(""), { mode: 0o600, flush: true });
  if (sent || last.n > 0) markSent(db, ledger, last, now);
  return fresh.filter((l) => !names.has(`${l.kind} ${l.ref}`)).length;
}
