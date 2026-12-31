// "Send a forged invoice", on the page about the sandbox (30 Dec 2026; infra/azure/services/live.md): a visitor presses, and a new
// made-up invoice goes through this very sandbox while they watch. Off unless AZURE_LIVE_COMPANY names the one made-up company
// whose engine it goes to (./liveSettings.ts), and the page itself is on.
//
//   POST /v1/azure/live        { "what": "honest" | "account" | "order" | "again" } and nothing else. From the page itself only
//   GET  /v1/azure/live/{id}   that run, for whoever has its id: ten minutes long, from memory
//
// No account, no cookie, nothing kept of the visitor but the count of their address, as every address is counted. What happens
// after the press, and everything it will not do: ./liveRun.ts. The Worker on Cloudflare never loads this.
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { ROUTES } from "../../src/app.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { LIVE_KINDS } from "./fraudLabInvoices.js";
import type { Ears } from "./liveEars.js";
import { EACH, Stage, type Door, type Home, type No, type StageOptions, type Today } from "./liveRun.js";
import type { LiveSettings } from "./liveSettings.js";

type Route = (typeof ROUTES)[number];
type Ctx = Parameters<Route["run"]>[0];
export const LIVE_PATH = "/v1/azure/live";
const UPLOAD = "/v1/engine/documents";
/** The longest body with one of the four words in it is 18 bytes. */
const BODY_MAX = 64;
const Press = z.object({ what: z.enum(LIVE_KINDS) }).strict();

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" };
const json = (status: number, body: unknown, more: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...more } });
const NO: Record<No, [number, string, Record<string, string>?]> = {
  closed: [503, "no invoice can be sent from this page now"], day: [429, "today's invoices have all been sent; tomorrow there are new ones"],
  starting: [503, "the server has just started; try again in a moment", { "retry-after": "10" }], in_use: [503, "a payment waits in the company these invoices go to; nothing can be sent until that is decided"],
  full: [503, "the company these invoices go to is full; it needs a fresh one"], share: [429, "half of today's invoices were sent from one place; the rest is for others"],
  line: [503, "others are before you; try again in a moment", { "retry-after": "10" }], address: [429, `at most ${EACH.max} invoices in any ten minutes from one place`, { "retry-after": String(EACH.windowSec) }],
};

/** The company's ordinary way in, as the route has it: its agreement, its month's count, its storage, the file scan and every check. */
function doorOf(c: Ctx): Door {
  const upload = ROUTES.find((r) => r.method === "POST" && r.path === UPLOAD)!;
  return {
    sql: c.env.sql, engine: c.env.engine,
    handIn: async (doc, caller) => {
      const at = new URL(UPLOAD, c.env.origin);
      try {
        const r = await upload.run({ env: c.env, req: new Request(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...doc, mime: "application/pdf" }) }), url: at, now: (c.env.now ?? (() => new Date()))(), params: [], caller, db: new TenantDb(c.env.sql, caller.tenantId), audit: {} });
        return { status: r.status, json: await r.json() };
      } catch (e) {
        // What the router would answer such a refusal with (../../src/app.ts); anything else is a fault and stays one.
        const { status, code } = (e ?? {}) as { status?: unknown; code?: unknown };
        if (typeof status !== "number") throw e;
        return { status, json: typeof code === "string" ? { code } : {} };
      }
    },
  };
}

export function liveRoutes(stage: Stage): Route[] {
  return [
    { method: "POST", path: LIVE_PATH, summary: "Send a made-up invoice through this sandbox, from the page about it: { what: honest, account, order or again } and nothing else. The server writes the invoice itself and hands it to one made-up company. Answers 202 with the run and its id; 429 or 503 with why not. It approves and pays nothing.", need: "public", run: async (c) => {
      // Another site's page is refused by the router already; a program that names no page is not one of our visitors.
      if (c.req.headers.get("origin") === null) return json(403, { error: "this is pressed on the page about the sandbox", code: "forbidden" });
      if (!/^application\/json\b/i.test(c.req.headers.get("content-type") ?? "")) return json(415, { error: "send JSON", code: "unsupported_media_type" });
      const text = await cappedText(c.req, BODY_MAX);
      let asked: unknown = null;
      try { asked = text === null ? null : JSON.parse(text); } catch { /* said below */ }
      const p = Press.safeParse(asked);
      if (!p.success) return json(400, { error: `send { "what": one of ${LIVE_KINDS.join(", ")} } and nothing else`, code: "bad_request" });
      const r = await stage.press(p.data.what, doorOf(c), c.req.headers.get("cf-connecting-ip") ?? "unknown");
      if ("run" in r) return json(202, r.run);
      const [status, error, more] = NO[r.no];
      return json(status, { error, code: r.no }, more);
    } },
    { method: "GET", path: `${LIVE_PATH}/{id}`, summary: "One run of POST /v1/azure/live, by the id it answered, for ten minutes: the paper, each check with its time as the engine kept it, which services of Azure's were asked, and the outcome. Nothing of another run or of a company.", need: "public", run: async (c) => {
      const run = stage.read(c.params[0]!);
      return run ? json(200, run) : json(404, { error: "no such run, or it was more than ten minutes ago", code: "not_found" });
    } },
  ];
}

/** What the page shows of it before anybody presses. */
export interface LiveOnPage { no: No | null; today: Today | null }

/** Adds both to the Worker's routes. Called once, before the first request and before the page (./about.ts). `ready`: when it was tried to put aside what lay in the company; until that worked nobody can press. */
export function startLive(o: { settings: LiveSettings; ears: Ears; sql: Sql; engine: Home["engine"] } & Partial<StageOptions>): { stop(): Promise<void>; onPage(): Promise<LiveOnPage>; ready: Promise<void> } {
  if (ROUTES.some((r) => r.path === LIVE_PATH)) throw new Error("a visitor's invoices have their routes already");
  const stage = new Stage(o), mine = liveRoutes(stage);
  ROUTES.push(...mine);
  return {
    ready: stage.begin({ sql: o.sql, engine: o.engine }),
    onPage: async () => ({ no: await stage.open(o.sql), today: await stage.today(o.sql) }),
    stop: async () => { for (const r of mine) { const at = ROUTES.indexOf(r); if (at >= 0) ROUTES.splice(at, 1); } await stage.stop(); },
  };
}
