// A small client for PostgreSQL's own protocol (version 3.0), for the few fixed statements of ./auditCopySql.ts and nothing
// else. Azure's PostgreSQL speaks that protocol and has no way over HTTP; the one Microsoft offers for that, Data API builder, is
// a second server to run, which would hold the same connection. So this is written out here, without a package:
//   https://www.postgresql.org/docs/16/protocol-flow.html and protocol-message-formats.html (read 29 Dec 2026)
//
//   TLS      asked for first, and nothing is said before it stands: TLS 1.3, a certificate of a public authority, for exactly
//            the name that was called. A server without it is left. Bytes that come with its yes, before TLS, are a refusal:
//            that is how somebody in between would put words in its mouth
//   sign-in  the managed identity's token as the password, which Azure takes in the clear, inside that TLS. A server that
//            asks for anything else, or lets us in without asking, is not the one meant
//   asking   one statement at a time with its values beside it, never in it; several in one go stand or fall together
//   answers  only what must come next is taken. Anything else, too much, too long or too late ends the connection, and what
//            was asked is then not known to be done
//
// Not over fetch, so ./../outbound.ts does not see it: the address is inside our own network on purpose. The name it connects
// to is one of Azure's (./auditCopy.ts looks at that), never one from a request.
import { connect as tcp, type Socket } from "node:net";
import { connect as tls } from "node:tls";
import type { TokenSource } from "../managedIdentity.js";

export interface PgOptions {
  host: string;
  port?: number;
  user: string;
  database: string;
  token: TokenSource;
  /** For one question, and for the whole of the sign-in. */
  timeoutMs?: number;
  /** For the tests: the authority that signed a made-up server's certificate. */
  ca?: string;
  /** For the tests: where the name leads. */
  address?: string;
}

/** One statement and its values, all as text. */
export interface Step { sql: string; values?: readonly string[] }
/** Its rows, as text, and what the server says it did ("INSERT 0 1"). */
export interface Done { rows: (string | null)[][]; did: string }

/** The server answered, in order, that it does not do this. `code` is PostgreSQL's own (SQLSTATE); its words are left out: they repeat values. */
export class PgRefused extends Error {
  constructor(readonly code: string) { super(`the database refused it (${code})`); this.name = "PgRefused"; }
}

export interface PgSession {
  /** All of them or none. A PgRefused leaves the session as it was; any other error ends it. */
  run(steps: readonly Step[]): Promise<Done[]>;
  readonly open: boolean;
  /** Whether the process may end while it stands open. */
  idle(is: boolean): void;
  close(): void;
}

/** One message; one row here is under 200 bytes. */
const MAX_MESSAGE = 16 * 1024;
/** All that one question may bring. */
const MAX_ANSWER = 512 * 1024;
const MAX_ROWS = 10;

const int32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const int16 = (n: number): Buffer => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
/** A text that ends at its zero byte: with one inside, the rest would be read as something else. */
const text = (s: string): Buffer => {
  if (s.includes("\0")) throw new Error("a zero byte in what was to be sent");
  return Buffer.from(`${s}\0`, "utf8");
};
const message = (type: string, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type, "latin1"), int32(body.length + 4), body]);
};
const value = (v: string): Buffer => { const b = Buffer.from(v, "utf8"); return Buffer.concat([int32(b.length), b]); };

const SSL_REQUEST = Buffer.concat([int32(8), int32(80_877_103)]);
const SYNC = message("S"), EXECUTE = message("E", text(""), int32(0));

interface Message { type: string; body: Buffer }

/** The messages of a connection, one at a time and in order. */
class Reader {
  private had: Buffer = Buffer.alloc(0);
  private want: { ok: (m: Message) => void; no: (e: Error) => void } | null = null;
  private ended: Error | null = null;
  private left = MAX_ANSWER;

  constructor(private readonly socket: Socket) {
    socket.on("data", (b: Buffer) => { this.take(b); });
    socket.on("error", (e: Error) => { this.end(new Error(`the connection failed (${(e as { code?: unknown }).code === undefined ? e.name : String((e as { code?: unknown }).code)})`)); });
    socket.on("close", () => { this.end(new Error("the connection was closed")); });
  }

  /** Before a question: what it may bring, counted anew. Whatever is here already is no answer to it, and may be one to another. */
  begin(): void {
    if (this.had.length) this.end(new Error("the server spoke without being asked"));
    this.left = MAX_ANSWER;
  }

  next(): Promise<Message> {
    if (this.want) throw new Error("two readers of one connection");
    return new Promise((ok, no) => { this.want = { ok, no }; this.give(); });
  }

  /** `said`: a last word to the server, which then closes by itself. */
  end(e: Error, said?: Buffer): void {
    if (this.ended) return;
    this.ended = e;
    if (said) { this.socket.end(said); this.socket.unref(); } else this.socket.destroy();
    this.had = Buffer.alloc(0);
    this.give();
  }

  get open(): boolean { return this.ended === null; }

  private take(b: Buffer): void {
    if (this.ended) return;
    this.left -= b.length;
    if (this.left < 0) { this.end(new Error("the answer is too long")); return; }
    this.had = this.had.length ? Buffer.concat([this.had, b]) : b;
    this.give();
  }

  private give(): void {
    const { want } = this;
    if (!want) return;
    if (this.ended) { this.want = null; want.no(this.ended); return; }
    if (this.had.length < 5) return;
    const length = this.had.readInt32BE(1);
    if (length < 4 || length > MAX_MESSAGE) { this.end(new Error("the answer is no message of PostgreSQL's")); return; }
    if (this.had.length < length + 1) return;
    const m = { type: String.fromCharCode(this.had[0]!), body: this.had.subarray(5, length + 1) };
    this.had = this.had.subarray(length + 1);
    this.want = null;
    want.ok(m);
  }
}

const unexpected = (m: Message, when: string): Error => new Error(`the server said something else than it may ${when} (${/^[!-~]$/.test(m.type) ? m.type : "?"})`);

/** The code out of an ErrorResponse, and only that. */
function codeOf(body: Buffer): string {
  for (let at = 0; at < body.length && body[at] !== 0;) {
    const end = body.indexOf(0, at + 1);
    if (end < 0) break;
    if (body[at] === 0x43 /* C */) { const c = body.toString("latin1", at + 1, end); if (/^[0-9A-Z]{5}$/.test(c)) return c; }
    at = end + 1;
  }
  return "no code";
}

function rowOf(body: Buffer): (string | null)[] {
  const broken = new Error("a row could not be read");
  if (body.length < 2) throw broken;
  const n = body.readInt16BE(0), out: (string | null)[] = [];
  let at = 2;
  for (let i = 0; i < n; i++) {
    if (body.length < at + 4) throw broken;
    const length = body.readInt32BE(at);
    at += 4;
    if (length === -1) { out.push(null); continue; }
    if (length < 0 || body.length < at + length) throw broken;
    out.push(body.toString("utf8", at, at + length));
    at += length;
  }
  if (n < 0 || at !== body.length) throw broken;
  return out;
}

/** What a server may say at any moment, and what is not listened to: a notice, and a setting of its own. */
const ASIDE = new Set(["N", "S"]);
async function heard(r: Reader): Promise<Message> {
  for (;;) { const m = await r.next(); if (!ASIDE.has(m.type)) return m; }
}

/** The connection once TLS stands on it. Settles once, and leaves no socket behind when it fails. */
function secured(o: PgOptions, raw: Socket): Promise<Socket> {
  return new Promise((ok, no) => {
    const fail = (why: string): void => { raw.destroy(); no(new Error(why)); };
    raw.on("error", (e) => { fail(`no connection (${String((e as { code?: unknown }).code ?? e.name)})`); });
    raw.once("close", () => { fail("the connection was closed before TLS"); });
    raw.once("connect", () => { raw.write(SSL_REQUEST); });
    raw.once("data", (b: Buffer) => {
      if (b.length !== 1) { fail("the server sent more than its answer before TLS"); return; }
      if (b[0] !== 0x53 /* S */) { fail("the server has no TLS"); return; }
      const s = tls({ socket: raw, servername: o.host, minVersion: "TLSv1.3", rejectUnauthorized: true, ...(o.ca === undefined ? {} : { ca: o.ca }) });
      s.on("error", (e) => { fail(`TLS did not come about (${String((e as { code?: unknown }).code ?? e.name)})`); });
      s.once("secureConnect", () => { if (s.authorized) ok(s); else fail("the server's certificate is not for this name, or not of a public authority"); });
    });
  });
}

async function signedIn(o: PgOptions, r: Reader, socket: Socket, token: string): Promise<void> {
  socket.write(((): Buffer => {
    // synchronous_commit: a yes to a row means that it is on the server's disk.
    const settings = ["user", o.user, "database", o.database, "application_name", "purser-audit-copy", "client_encoding", "UTF8", "search_path", "pg_catalog", "synchronous_commit", "on", "statement_timeout", String(o.timeoutMs ?? TIMEOUT_MS)];
    const body = Buffer.concat([int32(196_608), ...settings.map(text), Buffer.from([0])]);
    return Buffer.concat([int32(body.length + 4), body]);
  })());
  const asks = async (): Promise<number> => {
    const m = await heard(r);
    if (m.type === "E") throw new PgRefused(codeOf(m.body));
    if (m.type !== "R" || m.body.length < 4) throw unexpected(m, "at the sign-in");
    return m.body.readInt32BE(0);
  };
  const how = await asks();
  // 0: it asks for nothing. 5, 10: a password it knows itself, so the role is not tied to an identity.
  if (how !== 3) throw new Error(how === 0 ? "the server let us in without asking who we are" : "the server does not ask for an identity's token");
  socket.write(message("p", text(token)));
  if (await asks() !== 0) throw new Error("the server asked for more than the token");
  for (;;) {
    const m = await heard(r);
    if (m.type === "Z" && m.body.toString("latin1") === "I") return;
    if (m.type === "E") throw new PgRefused(codeOf(m.body));
    if (m.type !== "K") throw unexpected(m, "after the sign-in");
  }
}

async function answersTo(r: Reader, steps: readonly Step[]): Promise<Done[]> {
  const out: Done[] = [];
  let before: string | null = null;
  const ends = (m: Message): boolean => m.type === "Z" && m.body.toString("latin1") === "I";
  const must = async (types: string): Promise<Message> => {
    const m = await heard(r);
    if (m.type === "E") {
      // It passes over the rest, up to the point where all of it was to end.
      const end = await heard(r);
      if (!ends(end)) throw unexpected(end, "after a refusal");
      throw new PgRefused(codeOf(m.body));
    }
    if (!types.includes(m.type)) throw unexpected(m, "here");
    return m;
  };
  for (const step of steps) {
    if (step.sql !== before) await must("1");
    before = step.sql;
    await must("2");
    const rows: (string | null)[][] = [];
    for (;;) {
      const m = await must("DC");
      if (m.type === "C") { out.push({ rows, did: m.body.toString("latin1").replace(/\0$/, "") }); break; }
      if (rows.length === MAX_ROWS) throw new Error("the answer has too many rows");
      rows.push(rowOf(m.body));
    }
  }
  const end = await must("Z");
  if (!ends(end)) throw unexpected(end, "at the end");
  return out;
}

const TIMEOUT_MS = 5_000;

export async function pgSession(o: PgOptions): Promise<PgSession> {
  const timeoutMs = o.timeoutMs ?? TIMEOUT_MS;
  /** `end` closes what is waited for, so that nothing goes on behind a time that is over. */
  const inTime = async <T>(what: Promise<T>, end: (why: Error) => void): Promise<T> => {
    const late = new Error("no answer in time");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<never>((_, no) => { timer = setTimeout(() => { end(late); no(late); }, timeoutMs); });
    try { return await Promise.race([what, over]); } finally { clearTimeout(timer); }
  };

  const token = await o.token.get();
  const raw = tcp({ host: o.address ?? o.host, port: o.port ?? 5432, noDelay: true, keepAlive: true });
  let reader: Reader | null = null, socket: Socket = raw;
  const end = (why: Error): void => { reader?.end(why); raw.destroy(); };
  try {
    await inTime((async () => {
      socket = await secured(o, raw);
      reader = new Reader(socket);
      await signedIn(o, reader, socket, token);
    })(), end);
  } catch (e) {
    end(e as Error);
    // Refused at the sign-in: the next one brings a new token.
    if (e instanceof PgRefused && e.code.startsWith("28")) o.token.forget();
    throw e;
  }
  const r: Reader = reader!;
  let asking = false;
  return {
    get open() { return r.open; },
    idle: (is) => { if (is) socket.unref(); else socket.ref(); },
    close: () => { r.end(new Error("the connection was closed here"), asking ? undefined : message("X")); },
    run: async (steps) => {
      if (asking) throw new Error("two questions at once on one connection");
      if (!r.open) throw new Error("the connection was closed");
      // Put together before any of it is sent: what cannot be sent is not half sent.
      const parts: Buffer[] = [];
      let before: string | null = null;
      for (const { sql, values = [] } of steps) {
        if (sql !== before) parts.push(message("P", text(""), text(sql), int16(0)));
        before = sql;
        parts.push(message("B", text(""), text(""), int16(0), int16(values.length), ...values.map(value), int16(0)), EXECUTE);
      }
      asking = true;
      try {
        r.begin();
        socket.write(Buffer.concat([...parts, SYNC]));
        return await inTime(answersTo(r, steps), end);
      } catch (e) {
        if (!(e instanceof PgRefused)) end(e as Error);
        throw e;
      } finally { asking = false; }
    },
  };
}
