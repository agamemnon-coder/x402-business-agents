// Microsoft Graph v1.0 as Purser's Microsoft 365 connection asks it (./m365.ts), over plain fetch with a company's own token.
// Every answer is read up to a size and checked with zod before anything of it is used. A redirect is never followed, so the
// token goes to graph.microsoft.com and nowhere else, and a next page on another address is refused.
// What a refusal says is a kind of ours and Microsoft's own error code, never its text: that can repeat what somebody wrote.
// The calls and the least rights each needs are in infra/azure/services/m365.md, read from Microsoft's reference on 29 Dec 2026.
import type { z } from "zod";
import { readCapped, WorkplaceError } from "../../../src/workplace/http.js";

export const GRAPH = "https://graph.microsoft.com/v1.0";
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * signed_out: the token is not taken any more. forbidden: this account, or its administrator, does not allow it. gone: the
 * place in a list that was kept is too old. changed: somebody changed the file since. taken: the name is there already.
 * busy: later. The others say what they are.
 */
export type GraphKind = "signed_out" | "forbidden" | "not_found" | "gone" | "changed" | "taken" | "busy" | "too_large" | "invalid" | "refused";
export class GraphRefused extends Error {
  constructor(readonly kind: GraphKind, readonly status: number, readonly code: string, /** Microsoft's own Retry-After. */ readonly waitMs = 0) {
    super(`Microsoft Graph: ${kind}${status ? ` (${status}${code ? ` ${code}` : ""})` : ""}`);
    this.name = "GraphRefused";
  }
}

const KINDS: Record<number, GraphKind> = { 401: "signed_out", 403: "forbidden", 404: "not_found", 409: "taken", 410: "gone", 412: "changed", 423: "busy", 429: "busy" };
const MAX_JSON = 4 * 1024 * 1024, TIMEOUT_MS = 30_000, LONGEST_WAIT_MS = 3_600_000;

export interface Call { method?: "GET" | "POST" | "PUT" | "PATCH"; headers?: Record<string, string>; json?: unknown; bytes?: Uint8Array; mime?: string }

export class Graph {
  constructor(private readonly o: { token: string; fetch: Fetch }) {}

  /** `at`: a path below v1.0, or a next page Graph gave. */
  private async ask(at: string, c: Call = {}): Promise<Response> {
    const url = at.startsWith("/") ? `${GRAPH}${at}` : at;
    if (!ours(url)) throw new GraphRefused("invalid", 0, "another_address");
    let r: Response;
    try {
      r = await this.o.fetch(url, {
        method: c.method ?? "GET", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: "application/json", ...(c.json === undefined ? {} : { "content-type": "application/json" }), ...(c.bytes ? { "content-type": c.mime ?? "application/octet-stream" } : {}), ...c.headers, authorization: `Bearer ${this.o.token}` },
        ...(c.json === undefined ? c.bytes ? { body: c.bytes as BodyInit } : {} : { body: JSON.stringify(c.json) }),
      });
    } catch { throw new GraphRefused("busy", 0, "no_answer"); }
    if (r.ok) return r;
    const wait = Number(r.headers.get("retry-after"));
    let code = "";
    try {
      const e = JSON.parse(new TextDecoder().decode(await readCapped(r, 64 * 1024, "Graph"))) as { error?: { code?: unknown } } | null;
      if (typeof e?.error?.code === "string" && /^[A-Za-z0-9_.-]{1,60}$/.test(e.error.code)) code = e.error.code;
    } catch { /* the status says enough */ }
    // A delta token that is too old is told in two ways: 410, or a 400 with this code.
    const kind = /^(?:syncStateNotFound|syncStateInvalid|resyncRequired)$/i.test(code) ? "gone" : KINDS[r.status] ?? (r.status >= 500 ? "busy" : "refused");
    throw new GraphRefused(kind, r.status, code, Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, LONGEST_WAIT_MS) : 0);
  }

  async json<T>(at: string, schema: z.ZodType<T>, c?: Call): Promise<T> {
    const r = await this.ask(at, c);
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder().decode(await capped(r, MAX_JSON))); } catch (e) { throw e instanceof GraphRefused ? e : new GraphRefused("invalid", r.status, "not_json"); }
    const p = schema.safeParse(raw);
    if (!p.success) throw new GraphRefused("invalid", r.status, "unexpected_answer");
    return p.data;
  }

  async bytes(at: string, max: number): Promise<Uint8Array> {
    return capped(await this.ask(at, { headers: { accept: "*/*" } }), max);
  }
}

async function capped(r: Response, max: number): Promise<Uint8Array> {
  try { return await readCapped(r, max, "Graph"); } catch (e) {
    throw e instanceof WorkplaceError && e.kind === "too_large" ? new GraphRefused("too_large", r.status, "") : new GraphRefused("busy", 0, "broke_off");
  }
}

/** Whether an address is Graph's v1.0 itself: what a page of a list, or a row of our database, names as the next one is only data. */
export function ours(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return u.origin === "https://graph.microsoft.com" && u.pathname.startsWith("/v1.0/") && !u.username && !u.password;
}

/** Graph's ids are of these characters; anything else never becomes part of a path. */
export const GRAPH_ID = /^[A-Za-z0-9=_+/.!,-]{1,1024}$/;
export function idIn(id: string): string {
  if (!GRAPH_ID.test(id) || /^\.+$/.test(id)) throw new GraphRefused("invalid", 0, "bad_id");
  return encodeURIComponent(id);
}
