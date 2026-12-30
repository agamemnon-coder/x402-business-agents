// The page's way to the model on this computer: what is there, which one is used, a try-out, and an end to waiting. Before
// the Worker (../host.ts), for the signed-in owner alone: a token of an AI, or another page in the same browser, reaches
// none of it, so no model can choose the model. Nothing here pays, approves or changes a rule.
//   GET    /local/ai        what answers at the usual addresses, the chosen model, and how the last try-out went
//   POST   /local/ai        { base, model }: that model reads from now on, and answers in Ask Purser
//   DELETE /local/ai        Purser's own reader reads again
//   POST   /local/ai/look   { base }: another program on this computer
//   POST   /local/ai/try    { base, model }: a try-out (./tryIt.ts), in the background
//   POST   /local/ai/stop   what the model is doing now ends, and Purser's own reader reads
//   GET    /local/ai/busy   whether it is at work, and for how long: open to every page of this address, and it says no more
import { z } from "zod";
import { addressHere, AiFailed, NotHere } from "./loopback.js";
import { about, look, warm, type Chosen, type Found } from "./server.js";
import { tryModel, type Trial } from "./tryIt.js";
import type { LocalAi } from "./turn.js";

/** Where the two best known programs answer unless a person changed it. */
export const USUAL = ["http://127.0.0.1:11434", "http://127.0.0.1:1234/v1"] as const;
const Pick = z.object({ base: z.string().min(1).max(300), model: z.string().min(1).max(200) }).strict(), Where = z.object({ base: z.string().min(1).max(300) }).strict();
const json = (status: number, v: unknown): Response => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export interface AiRoutes { ai: LocalAi; /** The usual addresses; a test has its own. */ usual?: readonly string[]; /** The Worker, which knows who is signed in. */ worker(req: Request): Promise<Response>; /** Told when a model is chosen or let go of: what the company's own choice says (../host.ts). */ onChange(on: boolean): Promise<void> }

export function aiRoutes(o: AiRoutes): (req: Request) => Promise<Response | null> {
  let trial: Trial | null = null, trying = false;
  const owner = async (req: Request): Promise<boolean> => {
    const auth = req.headers.get("authorization");
    if (!auth) return false;
    const r = await o.worker(new Request(new URL("/v1/me", req.url), { headers: { authorization: auth } }));
    if (r.status !== 200) return false;
    const me = await r.json() as { kind?: unknown; role?: unknown };
    return me.kind === "session" && me.role === "owner";
  };
  const chosen = async (base: string, name: string): Promise<Chosen> => { const found = await look(addressHere(base)); return { kind: found.kind, base: found.base, model: await about(found, name) }; };
  const state = async (): Promise<unknown> => {
    const c = o.ai.chosen, places = [...new Set([...(o.usual ?? USUAL), ...(c ? [c.base] : [])])], found = (await Promise.all(places.map((u) => look(addressHere(u)).catch(() => null)))).filter((f): f is Found => f !== null);
    return { chosen: c && { kind: c.kind, base: c.base, model: c.model }, found, busy: o.ai.busy, trial };
  };

  return async (req) => {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith("/local/ai")) return null;
    if (pathname === "/local/ai/busy" && req.method === "GET") { const b = o.ai.busy; return json(200, { busy: b && { what: b.what, model: b.model, seconds: Math.round((Date.now() - b.since) / 1_000) } }); }
    if (!(await owner(req))) return json(401, { error: "log in as the owner of this company first", code: "unauthorized" });
    const body = async <T>(schema: z.ZodType<T>): Promise<T> => { const p = schema.safeParse(await req.json().catch(() => null)); if (!p.success) throw new NotHere("Say which program and which model"); return p.data; };
    try {
      switch (`${req.method} ${pathname}`) {
        case "GET /local/ai": return json(200, await state());
        case "POST /local/ai": {
          const b = await body(Pick), c = await chosen(b.base, b.model);
          o.ai.choose(c);
          await o.onChange(true);
          // In the background: the first invoice then does not wait for it.
          void warm(o.ai.chosen!, AbortSignal.timeout(5 * 60_000)).catch(() => undefined);
          return json(200, await state());
        }
        case "DELETE /local/ai": o.ai.choose(null); await o.onChange(false); return json(200, await state());
        case "POST /local/ai/look": return json(200, await look(addressHere((await body(Where)).base)));
        case "POST /local/ai/try": {
          if (trying) return json(409, { error: "a try-out is running", code: "busy" });
          const b = await body(Pick), c = await chosen(b.base, b.model), threads = o.ai.threads();
          trying = true;
          void tryModel(o.ai, { ...c, ...(threads ? { threads } : {}) }, (t) => { trial = t; }).catch(() => undefined).finally(() => { trying = false; });
          return json(202, { started: true });
        }
        case "POST /local/ai/stop": o.ai.stop(); return json(200, { stopped: true });
        default: return json(404, { error: "no such route", code: "not_found" });
      }
    } catch (e) {
      if (e instanceof NotHere) return json(400, { error: e.message, code: "not_here" });
      if (e instanceof AiFailed) return json(502, { error: e.message, code: e.kind });
      throw e;
    }
  };
}
