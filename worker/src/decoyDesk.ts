// The site's side of the decoys (../../src/decoys/door.ts): the page in place of the plain 404, the count of what was given,
// and the owner's phone when a login phrase from a decoy is tried here.
//
// The count is in the "relay" instance, in the table its limits count in (sec_counts), beside its security log: one message
// there for the first page of an address in an hour and then for each ten, after the answer, so a page itself waits for
// nothing. The five-minute cron writes each hour that is over into the log: one row for a network, with the path it asked
// first and how many pages it was given. No alarm comes of that.
//
// A phrase that is tried (in a header a key goes in, or in the address) is a honeytoken.used event with the alarm that kind
// has, and goes to the owner's own channels (UPTIME_*, as an outage does), at most once an hour. The answer is not changed.
import { decoysOf, type Book, type Given, type Settings } from "../../src/decoys/door.js";
import { linesOf } from "../../src/decoys/hours.js";
import { windowStart, type SecurityKind } from "../../src/lib/securityEvents.js";
import { alertingFrom, deliver } from "../../src/ops/uptime.js";
import { rateKey, type Sql } from "./core.js";

/** What the site asks of the "relay" instance, by RPC: no HTTP path reaches it. */
export interface DecoyRpc {
  decoyGiven(g: Given): Promise<{ address: number; all: number }>;
  decoyPhrase(a: { phrase: string; network: string; path: string }): Promise<void>;
}
export interface DecoyEnv extends Settings { RELAY: { idFromName(n: string): unknown; get(id: never): unknown } }
interface Waits { waitUntil(p: Promise<unknown>): void }

const relayOf = (env: DecoyEnv): DecoyRpc => env.RELAY.get(env.RELAY.idFromName("relay") as never) as DecoyRpc;

/** The decoy for this request, or null: go on to the plain 404. */
export async function decoyResponse(req: Request, env: DecoyEnv, ctx?: Waits, now = new Date()): Promise<Response | null> {
  const decoys = decoysOf(env), ip = req.headers.get("cf-connecting-ip");
  const book: Book = (g) => relayOf(env).decoyGiven(g);
  return decoys ? decoys.answer(req, { ip, countAs: rateKey(ip ?? "unknown"), now, book, later: ctx ? (p) => { ctx.waitUntil(p); } : undefined }) : null;
}

/** Whether the request tried a decoy's phrase, told to the relay's desk. Costs a request without one a look at a few headers. */
export async function noteDecoyPhrase(req: Request, env: DecoyEnv): Promise<void> {
  const phrase = await decoysOf(env)?.phraseIn(req);
  if (!phrase) return;
  await relayOf(env).decoyPhrase({ phrase, network: req.headers.get("cf-connecting-ip") ?? "", path: new URL(req.url).pathname.slice(0, 120) })
    .catch((e: unknown) => { console.error(JSON.stringify({ level: "error", event: "decoy_phrase_not_told", error: e instanceof Error ? e.message.slice(0, 200) : "unknown" })); });
}

/** What the "relay" instance does for them. `note`: its own security log (./core.ts Relay.note). */
export class DecoyDesk {
  constructor(private readonly sql: Sql, private readonly o: { note: (kind: SecurityKind, ip: string, route: string, status: number, detail: Record<string, unknown>) => void; env: Record<string, unknown>; fetch: (url: string, init: RequestInit) => Promise<Response>; now?: () => Date }) {}
  private now(): Date { return (this.o.now ?? (() => new Date()))(); }
  private add(rule: string, win: number, n: number): number {
    return (this.sql.exec("INSERT INTO sec_counts (rule, win, n) VALUES (?, ?, ?) ON CONFLICT(rule, win) DO UPDATE SET n = n + excluded.n RETURNING n", rule, win, n).toArray() as [{ n: number }])[0].n;
  }

  given(g: Given): { address: number; all: number } {
    const day = windowStart(g.at, 86_400);
    this.add(`decoy:${g.network} ${g.path}`, windowStart(g.at, 3600), g.pages);
    return { address: this.add(`decoy-day:${g.counter}`, day, g.pages), all: this.add("decoy-day:all", day, g.pages) };
  }

  async phrase(a: { phrase: string; network: string; path: string }): Promise<void> {
    this.o.note("honeytoken.used", a.network, a.path, 0, { honeytoken_id: a.phrase, planted: true });
    const now = this.now();
    if (this.add("decoy-told", windowStart(now, 3600), 1) !== 1) return;
    const { list: channels } = alertingFrom(this.o.env);
    const sent = await deliver({ id: `decoy-${windowStart(now, 3600)}`, key: "decoy", kind: "alert", at: now.toISOString(), subject: "Purser: a planted key was tried", text: "A login phrase that only the site's decoys give out was tried on the site. Read the relay's security log." }, channels, this.o.fetch);
    if (!sent.some((d) => d.ok)) console.error(JSON.stringify({ level: "error", event: "decoy_phrase_not_told", channels: channels.length }));
  }

  /** The hours that are over, into the security log, each once. */
  tell(): number {
    const over = this.sql.exec("DELETE FROM sec_counts WHERE rule >= 'decoy:' AND rule < 'decoy;' AND win < ? RETURNING rule, win, n", windowStart(this.now(), 3600)).toArray() as { rule: string; win: number; n: number }[];
    const lines = linesOf(over.map((r) => ({ counter: r.rule.slice("decoy:".length), startSec: r.win, pages: r.n })));
    for (const l of lines) this.o.note("decoy.followed", l.network, "decoy", 200, l.detail);
    return lines.length;
  }
}
