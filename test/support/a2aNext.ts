// The A2A endpoints as they are once cloud/src/a2a/serve.ts is hooked into cloud/src/app.ts, for its tests and the guide's
// check (scripts/a2a-guide-check.ts): the same routes, the same key check, the same context, over a test cloud's database and
// engine. Everything else goes to the test cloud's own handler. No network.
import { agentPassRoutes } from "../../cloud/src/agentPassRoutes.js";
import { counterpartyRoutes, type CounterpartyCtx } from "../../cloud/src/a2aCounterparty.js";
import { bothVersions, type FrontCtx, type FrontParts } from "../../cloud/src/a2a/serve.js";
import { AuthError, callerOf, supplierOfA2aKey } from "../../cloud/src/auth.js";
import { discoveryRoutes, type DiscoveryCtx } from "../../cloud/src/discovery.js";
import { PilotRefused } from "../../cloud/src/pilot.js";
import { BadRequest } from "../../cloud/src/read.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import type { z } from "zod";
import type { TestCloud } from "./cloud.js";

export type NextCtx = CounterpartyCtx & DiscoveryCtx & FrontCtx & { params: string[]; url: URL; env: TestCloud["env"] };
export interface NextRoute { method: string; path: string; need: string; run: (c: NextCtx) => Promise<Response> }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
async function text(c: NextCtx, max: number): Promise<string> {
  const t = await c.req.text();
  if (Buffer.byteLength(t) > max) throw new BadRequest(`the body is larger than ${max} bytes`);
  return t;
}
async function body<T>(c: NextCtx, schema: z.ZodType<T>, max = 1_000_000): Promise<T> {
  let v: unknown;
  try { v = JSON.parse(await text(c, max)); } catch (e) { throw e instanceof BadRequest ? e : new BadRequest("the body is not JSON"); }
  const r = schema.safeParse(v);
  if (!r.success) throw new BadRequest("the body does not fit");
  return r.data;
}

/** What the routes made beside the A2A ones are handed. */
export const nextKit = { json, body };
/** A fetch over the test cloud with the A2A front in place. `more`: its parts, and the routes beside it (`extra`). */
export function a2aNext(c: TestCloud, more: { parts?: FrontParts<NextCtx>; cardKey?: string; extra?: NextRoute[] } = {}): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  const kit = { json, body, text, stopped: async () => null };
  const parts = more.parts ?? {};
  const routes = [
    ...bothVersions<NextCtx, NextRoute>(counterpartyRoutes<NextCtx>(kit), kit, parts),
    ...bothVersions<NextCtx, NextRoute>(agentPassRoutes<NextCtx>(kit) as unknown as NextRoute[], kit, parts),
    ...bothVersions<NextCtx, NextRoute>(discoveryRoutes<NextCtx>({ json, openApi: () => ({}) }) as unknown as NextRoute[], kit, parts),
  ].filter((r) => ["/v1/a2a", "/v1/agents/a2a", "/.well-known/agent-card.json", "/.well-known/agent.json"].includes(r.path));
  return async (input, init) => {
    const req = new Request(input, init), url = new URL(req.url);
    const at = (r: NextRoute) => new RegExp(`^${r.path.replace(/\{[a-z]+\}/g, "([^/]+)")}$`).exec(url.pathname);
    const hit = [...routes, ...(more.extra ?? [])].find((r) => r.method === req.method && at(r));
    if (!hit) return c.fetch(req.url, { method: req.method, headers: req.headers, ...(req.method === "GET" ? {} : { body: await req.text() }) });
    try {
      const now = c.clock.now;
      const caller = hit.need === "public" ? null : await callerOf(c.env.sql, c.env.sessionSecret, req.headers.get("authorization"), now);
      if (hit.path === "/v1/a2a" && !(caller?.kind === "key" && supplierOfA2aKey(caller.purpose))) return json(403, { error: "POST /v1/a2a takes a supplier's agent key only", code: "forbidden" });
      const env = { ...c.env, version: "test", ...(more.cardKey ? { agentCardKey: more.cardKey } : {}) } as unknown as NextCtx["env"];
      return await hit.run({ env, req, url, now, params: at(hit)!.slice(1), caller, db: caller ? new TenantDb(c.env.sql, caller.tenantId) : null } as unknown as NextCtx);
    } catch (e) {
      if (e instanceof AuthError) return json(e.status, { error: e.message });
      if (e instanceof PilotRefused) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof BadRequest) return json(400, { error: e.message });
      throw e;
    }
  };
}
