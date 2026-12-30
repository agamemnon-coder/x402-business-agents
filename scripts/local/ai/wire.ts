// Where the model on this computer meets the app (../host.ts): an invoice that comes in is read by it before the Worker
// gets the request (./reader.ts readAhead), and the page of Ask Purser says who answers.
import { z } from "zod";
import type { LocalReader } from "./reader.js";
import type { LocalAi } from "./turn.js";

/**
 * Ask Purser's own switches and caps (cloud/src/try/switches.ts), which are the platform's to set and here nobody's: on, with
 * room, since a model on this computer costs nothing. Which model answers, and whether one does, is the person's choice.
 */
export const AI_SWITCHES: Readonly<Record<string, string>> = { claude: "on", ask: "on", cap_all_micros: "100000000", cap_day_micros_ask: "5000000", cap_ask_addr_micros: "200000", max_inflight: "20", ask_person_hour: "500", ask_person_day: "5000", ask_company_hour: "2000", ask_company_day: "20000" };

const Upload = z.object({ base64: z.string().min(8) }).loose();

/**
 * An invoice that is put in: read by the chosen model first, when there is one and the person is let in, then handed to the
 * Worker as it came. After it is filed the pages' copy of the ledger is brought up to date, which the page for one's own
 * invoice leaves to its next step: its button to open the invoice would find none yet.
 */
export function uploads(reader: LocalReader, ai: LocalAi, worker: (req: Request) => Promise<Response>): (req: Request) => Promise<Response | null> {
  return async (req) => {
    if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/engine/documents") return null;
    const authorization = req.headers.get("authorization"), body = await req.arrayBuffer(), also = (path: string, method: string) => worker(new Request(new URL(path, req.url), { method, headers: { authorization: authorization ?? "" } }));
    // Nobody who is not let in can put this computer to work.
    if (ai.chosen && authorization && (await also("/v1/me", "GET")).status === 200) {
      try { await reader.readAhead(Buffer.from(Upload.parse(JSON.parse(Buffer.from(body).toString("utf8"))).base64, "base64")); } catch { /* the Worker says what is wrong with it */ }
    }
    const res = await worker(new Request(req.url, { method: "POST", headers: req.headers, body }));
    if (res.ok) await also("/v1/engine/sync", "POST").then((r) => r.body?.cancel(), () => undefined);
    return res;
  };
}

/** The answers that are read here before they go out are asked for uncompressed: MCP's (../mcp.ts), and the two below. */
export function readable(req: Request): Request {
  if (!["/mcp", "/ask", "/v1/sandbox/claude"].includes(new URL(req.url).pathname) || !req.headers.has("accept-encoding")) return req;
  const headers = new Headers(req.headers);
  headers.delete("accept-encoding");
  return new Request(req, { headers });
}

/**
 * Two answers put right for this computer: Ask Purser's page says who answers (../words.ts), and what the AI did names no
 * number of readings that are left, since that is Claude's allowance and a model of one's own has none.
 */
export async function inOurWords(req: Request, res: Response, named: (text: string) => string): Promise<Response> {
  const { pathname } = new URL(req.url), page = pathname === "/ask" && (res.headers.get("content-type") ?? "").includes("text/html"), use = pathname === "/v1/sandbox/claude" && res.status === 200;
  if (!page && !use) return res;
  const headers = new Headers(res.headers), text = await res.text();
  headers.delete("content-length");
  return new Response(page ? named(text) : JSON.stringify({ ...JSON.parse(text) as object, reads: null }), { status: res.status, headers });
}
