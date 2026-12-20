// purser-desk's own request log for the Observability console (ROADMAP-AGENTS P4; ROADMAP P3 Developer): method,
// route, status and duration of every request, in memory, the newest 2000. Never a body, a query string, a header, a
// cookie or a PIN: the route is the path reduced to one of a fixed set of shapes, so a token pasted into a URL cannot
// land here. A call's id (the registry's own enum, checked by zod before it is noted) says which call it was.
import type { ServerResponse } from "node:http";

export interface RequestEntry { at: string; method: string; route: string; status: number; ms: number; call: string | null }
export const METHODS = ["GET", "POST", "HEAD", "PUT", "DELETE", "OPTIONS", "PATCH"] as const;

/** The path as a fixed shape: the desk's own routes by name, a page file by its plain name, anything else "other". */
export function routeOf(rawUrl: string | undefined): string {
  const path = String(rawUrl ?? "/").split(/[?#]/)[0]!.slice(0, 200);
  if (["/", "/healthz", "/api/actions", "/api/call", "/api/upload", "/api/task", "/mark.svg"].includes(path)) return path;
  if (/^\/api\/read\/[a-z]{1,20}$/.test(path)) return path;
  if (path.startsWith("/api/")) return "/api/(other)";
  if (/^\/[a-z0-9][a-z0-9-]{0,40}\.(js|css)$/.test(path)) return path;
  return "(other)";
}

const CALLS = new WeakMap<ServerResponse, string>();
/** Note which registry call a response answers (desk.ts, once the body parsed as one of CALL_IDS). */
export function noteCall(res: ServerResponse, id: string): void { if (/^[a-z][a-z0-9_.]{1,60}$/.test(id)) CALLS.set(res, id); }

export interface RequestLog {
  record: (e: { method?: string; url?: string; status: number; ms: number; at?: Date; call?: string | null }) => void;
  /** Watch one response: noted when it finishes (or the client goes away). */
  watch: (method: string | undefined, url: string | undefined, res: ServerResponse) => void;
  list: (o?: { route?: string; min_status?: number; limit?: number }) => RequestEntry[];
  stats: () => { total: number; errors: number; per_minute: number; routes: { route: string; count: number; errors: number; p50_ms: number; p95_ms: number; max_ms: number }[] };
  clear: () => void;
}

export function createRequestLog(cap = 2000, now: () => Date = () => new Date()): RequestLog {
  const ring: RequestEntry[] = [];
  const log: RequestLog = {
    record(e) {
      const method = (METHODS as readonly string[]).includes(String(e.method)) ? String(e.method) : "OTHER";
      ring.push({ at: (e.at ?? now()).toISOString(), method, route: routeOf(e.url), status: Number.isInteger(e.status) && e.status >= 100 && e.status < 600 ? e.status : 0, ms: Math.max(0, Math.round(e.ms * 10) / 10), call: e.call && /^[a-z][a-z0-9_.]{1,60}$/.test(e.call) ? e.call : null });
      if (ring.length > cap) ring.splice(0, ring.length - cap);
    },
    watch(method, url, res) {
      const t0 = performance.now();
      let done = false;
      const fin = () => { if (done) return; done = true; log.record({ method, url, status: res.statusCode, ms: performance.now() - t0, call: CALLS.get(res) ?? null }); };
      res.once("finish", fin); res.once("close", fin);
    },
    list(o = {}) {
      const lim = Math.max(1, Math.min(2000, o.limit ?? 500));
      return ring.filter((r) => (!o.route || r.route === o.route) && (!o.min_status || r.status >= o.min_status)).slice(-lim).reverse();
    },
    stats() {
      const t = now().getTime(), routes = new Map<string, number[]>(), errs = new Map<string, number>();
      for (const r of ring) { routes.set(r.route, [...(routes.get(r.route) ?? []), r.ms]); if (r.status >= 400) errs.set(r.route, (errs.get(r.route) ?? 0) + 1); }
      const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; };
      return {
        total: ring.length, errors: ring.filter((r) => r.status >= 400).length, per_minute: ring.filter((r) => t - Date.parse(r.at) < 60_000).length,
        routes: [...routes].map(([route, ms]) => ({ route, count: ms.length, errors: errs.get(route) ?? 0, p50_ms: q(ms, 0.5), p95_ms: q(ms, 0.95), max_ms: Math.max(...ms) })).sort((a, b) => b.count - a.count),
      };
    },
    clear() { ring.length = 0; },
  };
  return log;
}

/** The desk process's one log: createDesk records into it, both backends read it. */
export const DESK_REQUESTS = createRequestLog();
