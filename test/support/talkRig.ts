// The screen to ask on (cloud/node-host/azure/talk.ts) on this machine: the real cloud with its real routes over the made-up demo
// company; Azure's model and Azure's voice are played (../fakes/azureAsk.ts, azureSpeech.ts). For the browser check and the film.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { startTalk } from "../../cloud/node-host/azure/talk.js";
import { startAsk } from "../../cloud/node-host/azure/ask.js";
import { startSpeech } from "../../cloud/node-host/azure/speech.js";
import { Seals } from "../../cloud/node-host/azure/speechSeal.js";
import { useDeployment } from "../../cloud/src/aiReader.js";
import { ensureDemoCompany } from "../../cloud/src/guest/guest.js";
import { azureAskModel } from "../../src/azure/ask.js";
import { azureElsewhere } from "../../src/azure/elsewhere.js";
import { tokens } from "../fakes/azure.js";
import { ASK_SETTINGS, ASKS, turn, type Turn } from "../fakes/azureAsk.js";
import { playedSpeech, tone, type PlayedSpeech } from "../fakes/azureSpeech.js";
import { testCloud, type TestCloud } from "./cloud.js";

export interface TalkRig { url: string; c: TestCloud; az: PlayedSpeech; /** What the model does, by the round and by what it was sent. */ model: { answer: (round: number, sent: string) => Turn }; /** Every request that came, method and path. */ asked: string[]; close(): Promise<void> }
export async function talkRig(o: { voice: boolean; model: boolean; port?: number; wait?: number }): Promise<TalkRig> {
  const c = testCloud(), az = playedSpeech(), seals = new Seals(), model: TalkRig["model"] = { answer: () => ({ say: ["I don't know."] }) }, asked: string[] = [];
  const slow = () => new Promise((ok) => setTimeout(ok, o.wait ?? 0));
  let round = 0, visitor = 10;
  const hear = az.hear; az.hear = async (w, l) => { await slow(); return hear(w, l); };
  // A tone as long as the words would take: a WAV file, which every browser plays.
  az.say = async (text, lang) => { az.said.push({ text, lang }); if (az.fails) throw new Error("away"); return tone(Math.min(6, Math.max(0.4, text.length / 17)), 300); };
  const m = azureAskModel({ ...ASK_SETTINGS }, { tokens: tokens(), evaluated: [ASKS], fetcher: (async (_u: string, i: RequestInit) => { await slow(); const b = String(i.body), again = b.includes("function_call_output"); round = again ? round + 1 : 1; return turn(model.answer(round, b)); }) as unknown as typeof fetch });
  c.clock.now = new Date(); c.env.origin = "http://127.0.0.1";
  const there = azureElsewhere(null, ["alpha"], false, false, { ask: o.model ? m : null, speaks: o.voice ? seals : null });
  useDeployment({ ELSEWHERE: there });
  if (o.model) c.env.askModel = m;
  await c.req("GET", "/v1/health");
  await ensureDemoCompany(c.env.sql, c.env.blobs, c.clock.now);
  const stops = [startTalk({ voice: o.voice, model: o.model ? ASKS : null }), startSpeech(o.voice ? { calls: az, seals, dayCents: 1000 } : { calls: null, seals: null, dayCents: 0 }), ...(o.model ? [await startAsk({ sql: c.env.sql, settings: ASK_SETTINGS })] : [])];
  const http: Server = createServer((q, r) => { void (async () => {
    const u = new URL(q.url!, c.env.origin);
    if (u.pathname.endsWith("mona-sans.woff2")) { r.writeHead(200, { "content-type": "font/woff2" }); r.end(readFileSync("src/ui/mona-sans.woff2")); return; }
    if (/^\/(?:favicon|icon|apple|assets)/.test(u.pathname)) { r.writeHead(204); r.end(); return; }
    asked.push(`${q.method} ${u.pathname}`);
    const body: Buffer[] = []; for await (const p of q) body.push(p as Buffer);
    c.clock.now = new Date();
    const headers = new Headers(Object.entries(q.headers).filter(([k, v]) => typeof v === "string" && !/^(?:host|connection|content-length)$/.test(k)) as [string, string][]);
    // Each time the page is opened it is another visitor: the limits of one are not what is looked at here.
    if (u.pathname === "/v1/azure/ask") visitor++;
    headers.set("cf-connecting-ip", `203.0.113.${visitor}`);
    const a = await c.fetch(u.href, { method: q.method!, headers, ...(body.length ? { body: Buffer.concat(body) } : {}) });
    r.writeHead(a.status, Object.fromEntries(a.headers)); if (a.body) for await (const p of a.body as unknown as AsyncIterable<Uint8Array>) r.write(p); r.end();
  })().catch((e: unknown) => { console.error(e); r.writeHead(500); r.end("the test server failed: see its output"); }); }).listen(o.port ?? 0, "127.0.0.1");
  await new Promise((ok) => http.once("listening", ok));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  c.env.origin = url;
  return { url, c, az, model, asked, close: async () => { for (const s of stops) await s.stop(); http.close(); c.close(); } };
}
