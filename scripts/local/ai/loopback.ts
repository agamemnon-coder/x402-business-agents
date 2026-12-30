// The one road out of Purser on somebody's own computer, and it goes nowhere else: to a program on this same computer that
// runs a model (Ollama, LM Studio, or another that speaks one of their languages). Everything else stays refused
// (../host.ts noCalls), and fetch is not used here, so nothing that asks through it can take this road.
//   the name     localhost, 127.0.0.1 or [::1], over http, and nothing else
//   the address  what the name leads to is looked at as well, each address of it: a name can be made to lead elsewhere
//   no way on    an answer that sends the question to another address is a failure, never followed
//   bounded      one answer has a size and a time
import { lookup as find, type LookupAddress } from "node:dns";
import { Agent, request } from "node:http";
import type { LookupFunction, Socket } from "node:net";

/** Why a model gave nothing usable. unavailable: not there, or too slow; malformed: no answer that fits; too_long: more than it can read at once; stopped: the person did not wait. */
export type AiFailure = "unavailable" | "malformed" | "too_long" | "stopped";
export class AiFailed extends Error { constructor(readonly kind: AiFailure, why: string, readonly status = 0) { super(why); this.name = "AiFailed"; } }
/** An address this may not ask: said to the person in its own words. */
export class NotHere extends Error {}

const NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]), HERE = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MOST_BYTES = 8 * 1024 * 1024;

/** The address of a program on this computer, from what a person typed. Throws NotHere for any other. */
export function addressHere(typed: string): URL {
  const said = typed.trim();
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(said) ? said : `http://${said}`); } catch { throw new NotHere("That is not an address. One looks like http://127.0.0.1:11434"); }
  if (url.protocol !== "http:" || !NAMES.has(url.hostname) || url.username || url.password || url.search || url.hash) throw new NotHere("Only a program on this computer: an address that begins with http://localhost, http://127.0.0.1 or http://[::1]");
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}

export type Resolve = (host: string, done: (e: Error | null, found: LookupAddress[]) => void) => void;
const system: Resolve = (host, done) => { find(host, { all: true }, done); };
/** A name's addresses, or a refusal when one of them is not this computer. */
const onlyHere = (resolve: Resolve): LookupFunction => (host, o, done) => {
  resolve(host, (e, found) => {
    if (e) { done(e, "", 0); return; }
    const other = found.find((a) => !HERE.has(a.address));
    if (other || !found.length) { done(new NotHere(`${host} leads to ${other?.address ?? "no address"}, which is not this computer: nothing was sent`), "", 0); return; }
    // Both forms: a client that tries each address in turn asks for all of them.
    if (o.all) (done as unknown as (e: null, all: LookupAddress[]) => void)(null, found); else done(null, found[0]!.address, found[0]!.family);
  });
};

/** Sends it and answers with what came back, whatever its status. Throws AiFailed or NotHere. */
export function askHere(url: URL, o: { signal: AbortSignal; json?: unknown; resolve?: Resolve }): Promise<{ status: number; text: string }> {
  return new Promise((ok, no) => {
    const failed = (e: unknown): void => {
      if (e instanceof NotHere || e instanceof AiFailed) { no(e); return; }
      if (o.signal.aborted) { const why = o.signal.reason as unknown; no(why instanceof AiFailed ? why : new AiFailed("unavailable", "it took too long")); return; }
      no(new AiFailed("unavailable", (e as { code?: string } | null)?.code === "ECONNREFUSED" ? "nothing answers at that address" : "the connection failed"));
    };
    let safe: URL;
    try { safe = addressHere(url.href); } catch (e) { failed(e); return; }
    const body = o.json === undefined ? undefined : Buffer.from(JSON.stringify(o.json));
    const req = request({
      protocol: "http:", hostname: safe.hostname.replace(/^\[|\]$/g, ""), port: safe.port || 80, path: safe.pathname || "/", method: body ? "POST" : "GET", signal: o.signal,
      // An agent of its own: no proxy that a setting names, and no connection that is kept.
      agent: new Agent({ keepAlive: false }), lookup: onlyHere(o.resolve ?? system),
      headers: { accept: "application/json", ...(body ? { "content-type": "application/json", "content-length": body.length } : {}) },
    }, (res) => {
      const status = res.statusCode ?? 0, parts: Buffer[] = [];
      if (status >= 300 && status < 400) { req.destroy(); no(new AiFailed("unavailable", `it sends the question to another address (${status}), and that is not followed`, status)); return; }
      let size = 0;
      res.on("data", (b: Buffer) => { size += b.length; if (size > MOST_BYTES) { req.destroy(); no(new AiFailed("malformed", "its answer is too long")); } else parts.push(b); });
      res.on("end", () => { ok({ status, text: Buffer.concat(parts).toString("utf8") }); });
      res.on("error", failed);
    });
    req.on("socket", (s: Socket) => { s.once("connect", () => { if (!HERE.has(s.remoteAddress ?? "")) req.destroy(new NotHere("the connection does not end on this computer")); }); });
    req.on("error", failed);
    req.end(body);
  });
}
