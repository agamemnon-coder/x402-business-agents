// Decoys: who asks for a file that a forgetful site leaves behind gets one, from a maze that has no end and holds nothing
// (./paths.ts where, ./pages.ts what), so that a program that probes, an AI agent above all, spends its time and its tokens
// there, and Purser hears of it. The honey trap of OWASP AppSensor (https://owasp.org/projects/appsensor), and like
// Cloudflare's AI Labyrinth only for whoever does not say who they are. This code is public. What an attacker cannot read
// here is the deployment's secret, without which no address below a door can be made up or told from a real one.
//
// Off unless PURSER_DECOY_KEY holds a secret of at least 32 characters; PURSER_DECOYS_STOP, with anything in it, switches all of
// it off at once and wins. It only ever takes the place of the host's plain 404, and only when all of this holds:
//   - GET or HEAD, for a path in ./paths.ts exactly as it is written there;
//   - nothing that signs anybody in comes along: no key, no session, no login of Cloudflare Access. None is checked here:
//     one that is there is enough to stay away from its owner;
//   - the caller does not say that it is a crawler, a monitor or somebody's assistant. One that does gets the 404;
//   - its address and everybody together are below the day's limits.
// Anything else, and anything that fails, is the 404. It holds no connection open, calls nobody and reads no database.
//
// Counting: each instance of the program counts in memory, and hands on the first page of an address in an hour and then
// each TELL_EVERY to the host's book (cloud/src/decoyBook.ts, worker/src/decoyDesk.ts), after the answer; the book says what
// all instances together gave that day. So the day's limits can be passed by at most TELL_EVERY pages for each instance and
// address that is at it at that moment, and hold for each instance alone when the book does not answer.
//
// The worst day at Cloudflare's prices (Workers Paid, https://developers.cloudflare.com/workers/platform/pricing/, read on
// 30 December 2026), with nothing left of what the plan includes and every page the first of another address: 20,000
// requests at $0.30 a million, 40 seconds of the processor at $0.02 a million milliseconds, at most 120,000 rows written at
// $1.00 a million: under $0.15 for a host. Data sent costs nothing. A request past the limits costs what its 404 costs today.
import { withoutLogin } from "./visitor.js";
import { placeOf } from "./paths.js";
import { BYTES_MAX, isThere, knownPhrase, mazeOf, numbersOf, pageOf, PHRASE, type Maze } from "./pages.js";
import { truncatedIp } from "../lib/securityEvents.js";

/** Pages for one address (an IPv6 address by its /64) and for everybody together, in a UTC day. */
export const PER_ADDRESS_A_DAY = 500, FOR_ALL_A_DAY = 20_000;
/** After how many more pages of one address the book is told again. */
export const TELL_EVERY = 10;
/** How many addresses are remembered at once; the oldest goes first. */
const REMEMBERED = 2_000;

/** What one address was given and the book has not heard yet. */
export interface Given {
  /** The address as a counter: made with the secret and the day, never the address itself. */
  counter: string;
  /** Its network's first address, for the log: 192.0.2.0, 2001:db8:1::, or "unknown". */
  network: string;
  /** The first path it asked for in this hour. */
  path: string;
  pages: number;
  at: Date;
}
/** Where the host keeps count; answers what this address and everybody together were given today. */
export type Book = (g: Given) => Promise<{ address: number; all: number }>;

export interface Settings { PURSER_DECOY_KEY?: string | undefined; PURSER_DECOYS_STOP?: string | undefined }
export interface Asked {
  /** The caller's address, and what the host counts it by. */
  ip: string | null; countAs: string;
  now: Date; book?: Book | undefined;
  /** Work that may finish after the answer; absent: it is waited for. */
  later?: ((p: Promise<unknown>) => void) | undefined;
}

interface Visitor { day: string; pages: number; untold: number; hour: number; path: string }

/** The headers of a page, and the policy that lets it load and do nothing. */
const HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };

const say = (event: string, e: unknown): void => { console.warn(JSON.stringify({ level: "warn", event, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" })); };

export class Decoys {
  private made: Maze | null = null;
  private day = "";
  private all = 0;
  private readonly visitors = new Map<string, Visitor>();
  constructor(private readonly secret: string, private readonly make: typeof pageOf = pageOf) {}

  // The key once made is kept, never a promise of one: that would belong to the visitor who asked first (cloud/src/oncePerDb.ts).
  private async maze(): Promise<Maze> { return (this.made ??= await mazeOf(this.secret)); }

  /** The decoy for this request, or null: the host's own 404. Never throws. */
  async answer(req: Request, o: Asked): Promise<Response | null> {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") return null;
      const at = new URL(req.url).pathname, place = placeOf(at);
      if (!place || !withoutLogin(req.headers)) return null;
      const maze = await this.maze();
      if (!(await isThere(maze, place))) return null;
      const day = o.now.toISOString().slice(0, 10), counter = [...(await numbersOf(maze, `address ${day}`, o.countAs)).slice(0, 4)].map((n) => n.toString(16).padStart(8, "0")).join("");
      const page = this.under(counter, day) ? await this.make(maze, at, place) : null;
      const body = page && new TextEncoder().encode(page.body);
      if (!page || !body || body.byteLength > BYTES_MAX) return null;
      const told = this.count(counter, day, at, o);
      if (told) { if (o.later) o.later(told); else await told; }
      return new Response(req.method === "HEAD" ? null : body, { status: 200, headers: { ...HEADERS, "content-type": page.type } });
    } catch (e) { say("decoy_failed", e); return null; }
  }

  private under(counter: string, day: string): boolean {
    if (this.day !== day) { this.day = day; this.all = 0; }
    const v = this.visitors.get(counter);
    return this.all < FOR_ALL_A_DAY && (v?.day === day ? v.pages : 0) < PER_ADDRESS_A_DAY;
  }

  /** Counts one page; the message to the book, when it is time for one. */
  private count(counter: string, day: string, path: string, o: Asked): Promise<void> | null {
    const hour = Math.floor(o.now.getTime() / 3_600_000), had = this.visitors.get(counter);
    const v: Visitor = had?.day === day ? had : { day, pages: 0, untold: 0, hour: -1, path };
    this.visitors.delete(counter);
    this.visitors.set(counter, v);
    if (this.visitors.size > REMEMBERED) this.visitors.delete(this.visitors.keys().next().value!);
    this.all++; v.pages++; v.untold++;
    const first = v.hour !== hour;
    if (first) { v.hour = hour; v.path = path; }
    if (!o.book || !(first || v.untold >= TELL_EVERY || v.pages >= PER_ADDRESS_A_DAY)) return null;
    const pages = v.untold;
    v.untold = 0;
    return o.book({ counter, network: networkOf(o.ip), path: v.path, pages, at: o.now }).then((t) => {
      v.pages = Math.max(v.pages, t.address + v.untold);
      if (this.day === day) this.all = Math.max(this.all, t.all);
    }).catch((e: unknown) => { v.untold += pages; say("decoy_not_counted", e); });
  }

  /** The name of a decoy's login phrase, when a request tries one: in the headers a key goes in, or in the address. Never throws. */
  async phraseIn(req: Request): Promise<string | null> {
    try {
      for (const text of keysIn(req)) if (PHRASE.test(text)) { const known = await knownPhrase(await this.maze(), text); if (known) return known; }
    } catch (e) { say("decoy_failed", e); }
    return null;
  }
}

/** A network's first address, which truncatedIp cuts to that same network again. */
const networkOf = (ip: string | null): string => truncatedIp(ip).replace(/\/\d+$/, "");

function* keysIn(req: Request): Generator<string> {
  for (const h of ["authorization", "x-api-key", "api-key", "x-auth-token", "x-access-token"]) {
    const v = req.headers.get(h);
    if (!v || v.length > 2_000) continue;
    yield v;
    const basic = /^basic\s+([A-Za-z0-9+/=]+)$/i.exec(v);
    if (basic) try { yield atob(basic[1]!); } catch { /* not base64: nothing in it */ }
  }
  const { search } = new URL(req.url);
  if (search.length > 30 && search.length < 2_000) yield search.replace(/%2b/gi, "+");
}

const doors = new Map<string, Decoys>();
let refused = false;

/** The deployment's decoys, or null: off. One for each secret, for as long as the program runs. */
export function decoysOf(s: Settings): Decoys | null {
  const secret = s.PURSER_DECOY_KEY?.trim() ?? "";
  if (!secret || s.PURSER_DECOYS_STOP?.trim()) return null;
  if (secret.length < 32) {
    if (!refused) { refused = true; say("decoys_off", new Error("PURSER_DECOY_KEY is shorter than 32 characters")); }
    return null;
  }
  let d = doors.get(secret);
  if (!d) { doors.clear(); doors.set(secret, d = new Decoys(secret)); }
  return d;
}
