// Asking out loud on the server as it is deployed (cloud/node-host/main.ts, built, in a process of its own), with Azure OpenAI and Azure AI
// Speech as stand-ins that look at every call: the screen and its policy, a voice that becomes words and goes no further, an answer that
// the model looked up, that answer out loud, what waits today, and an order that nobody carries out. Nothing that was said is in the log or
// in the data folder afterwards. Then the same server as it is today, which asks neither. Made-up company, a tone for a voice, no network.
import type { BuildOptions, Plugin } from "esbuild";
import { createServer, type Server as Http } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ASK_SETTINGS, ASKS, turn, type Turn } from "./fakes/azureAsk.js";
import { tone } from "./fakes/azureSpeech.js";
import { IDENTITY } from "./fakes/azureVault.js";
import { ORIGIN } from "./support/cloud.js";
import { built, serve, type Server } from "./support/nodeHttpHost.js";

// Neither may be asked yet: no evaluation measured the model, and Microsoft's row in the register is not whole. In this build alone it is said
// to be so, for this made-up model.
let allow = true;
const allowed: Plugin = { name: "allowed-in-this-test", setup(b) {
  if (!allow) return;
  b.onLoad({ filter: /\/src\/azure\/evaluated\.ts$/ }, () => ({ loader: "ts", contents: `export const AZURE_TEXT_EVALUATED: readonly string[] = []; export const AZURE_SCAN_EVALUATED: readonly string[] = []; export const AZURE_AGENTS_EVALUATED: readonly string[] = []; export const AZURE_ASK_EVALUATED: readonly string[] = ${JSON.stringify([ASKS])};` }));
  b.onLoad({ filter: /\/src\/compliance\/recordedServices\.ts$/ }, ({ path }) => ({ loader: "ts", contents: readFileSync(path, "utf8").replace('"microsoft-azure": false', '"microsoft-azure": true') }));
} };
vi.mock("esbuild", async (real) => { const e = await real<typeof import("esbuild")>(); return { ...e, build: (o: BuildOptions) => e.build({ ...o, plugins: [allowed, ...(o.plugins ?? [])] }) }; });

const root = mkdtempSync(join(tmpdir(), "purser-azure-ask-")), SPEECH = "https://purser-speech-x.cognitiveservices.azure.com", RESOURCE = `/subscriptions/${IDENTITY}/resourceGroups/purser-azure/providers/Microsoft.CognitiveServices/accounts/purser-speech-x`;
interface Call { url: string; auth: string; body: string; redirect?: string }
const calls: Call[] = [], http: Http[] = [], servers: Server[] = [];
let words = "", play: (round: number, sent: string) => Turn = () => ({ say: ["I don't know."] }), round = 0, env: Record<string, string>, app: string, at: Server;
const listen = async (s: Http): Promise<string> => { http.push(s); await new Promise<void>((ok) => { s.listen(0, "127.0.0.1", ok); }); return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`; };
const page = (path: string, more: object = {}) => at.ask(path, { headers: { origin: ORIGIN }, ...more });
const hear = (b: Uint8Array) => page("/v1/speech/hear?lang=en", { method: "POST", body: Buffer.from(b), headers: { origin: ORIGIN, "content-type": "audio/wav" } });
const ask = async (question: string) => {
  const r = await page("/v1/ask", { method: "POST", body: { question } }), all = r.text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, string>);
  let said = "";
  for (const e of all) { if (e.type === "delta") said += e.text; if (e.type === "reset") said = e.text!; }
  return { said, done: all.at(-1)! as Record<string, unknown> & { say?: string } };
};
const start = async (program: string, data: string): Promise<Server> => {
  const o = { env, preload: [resolve("test/support/azureStandIn.cjs")] }, i = await serve(program, data, { ...o, args: ["init"], until: null });
  expect((await i.gone).code, i.said).toBe(0);
  const s = await serve(program, data, o);
  servers.push(s);
  return s;
};

beforeAll(async () => {
  const identity = await listen(createServer((q, r) => { r.end(JSON.stringify({ access_token: `token-for-${new URL(new URL(q.url!, "http://x").searchParams.get("resource")!).hostname}`, expires_on: Math.floor(Date.now() / 1000) + 3600 })); }));
  const world = await listen(createServer((q, r) => { void (async () => {
    const parts: Buffer[] = []; for await (const p of q) parts.push(p as Buffer);
    const c = JSON.parse(Buffer.concat(parts).toString()) as { url: string; headers: Record<string, string>; body: string; redirect: string }, body = Buffer.from(c.body ?? "", "base64").toString("latin1");
    calls.push({ url: c.url, auth: c.headers.authorization ?? "", body, redirect: c.redirect });
    let a = new Response("{}", { status: 404 });
    if (c.url.includes("transcriptions:transcribe")) a = Response.json({ durationMilliseconds: 1000, combinedPhrases: [{ text: words }] });
    else if (c.url.endsWith("/tts/cognitiveservices/v1")) a = new Response(new Uint8Array([0xff, 0xfb, 0x90, 0]), { headers: { "content-type": "audio/mpeg" } });
    else if (c.url.endsWith("/openai/v1/responses")) { round = body.includes("function_call_output") ? round + 1 : 1; a = turn(play(round, body)); }
    r.end(JSON.stringify({ status: a.status, headers: Object.fromEntries(a.headers), body: Buffer.from(await a.arrayBuffer()).toString("base64") }));
  })(); }));
  env = { IDENTITY_ENDPOINT: identity, IDENTITY_HEADER: "h", WORLD_STANDIN: world, AZURE_ABOUT_PAGE: "on", AZURE_ASK: JSON.stringify(ASK_SETTINGS), AZURE_ASK_IDENTITY: IDENTITY, AZURE_SPEECH_ENDPOINT: SPEECH, AZURE_SPEECH_RESOURCE: RESOURCE, AZURE_SPEECH_IDENTITY: IDENTITY, AZURE_SPEECH_DAY_CENTS: "100" };
  ({ app } = await built(join(root, "a")));
  at = await start(app, join(root, "data"));
}, 180_000);
afterAll(async () => { for (const s of servers) s.child.kill("SIGKILL"); for (const s of http) s.close(); rmSync(root, { recursive: true, force: true }); });

describe("asking out loud, on the server as it is deployed", { timeout: 120_000 }, () => {
  it("starts with both, and its page lets in no script but its own, asks no address but this one, and may use the microphone", async () => {
    expect([at.events("azure_ask_on").length, at.events("azure_speech_on").length]).toEqual([1, 1]);
    expect(at.said).not.toMatch(/azure_part_not_started|azure_(?:ask|speech)_off/);
    const p = await page("/v1/azure/ask"), csp = String(p.headers["content-security-policy"]);
    expect(p.status).toBe(200);
    expect(csp).toMatch(/^default-src 'none'; script-src 'nonce-[\w-]+'; style-src 'nonce-[\w-]+'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'(?:; report-uri \/v1\/browser-reports)?(?:; report-to [\w-]+)?$/);
    expect(String(p.headers["permissions-policy"])).toContain("microphone=(self)");
    expect(p.text).not.toMatch(/https?:\/\/[^"' ]*(?:microsoft|azure)\.com/);
    // The script holds the two functions that the server uses itself, whole, after the build.
    const script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(p.text)![1]!;
    expect(() => new Function(script)).not.toThrow();
    expect(script).not.toMatch(/__[A-Z]+__/);
  });

  it("Ask's own page and the console say whose AI answers, and lead a voice to that screen", async () => {
    const p = (await page("/ask?embed=1")).text;
    expect(p).toContain("a model of Azure OpenAI"); expect(p).not.toMatch(/sent to Anthropic|made by Anthropic|go to Claude/); expect(p).toContain('"talk":"/v1/azure/ask"');
    // The console's script comes in parts, each a file that the page names.
    const home = (await page("/")).text, parts = [...new Set(home.match(/\/[\w./-]+\.js\b/g))], all = await Promise.all(parts.map(async (f) => (await page(f)).text));
    expect(all.some((t) => t.includes("purser-ask:talk") && t.includes("/v1/azure/ask"))).toBe(true);
    const about = (await page("/v1/azure/state")).json as unknown as { parts: { name: string; life: { asked: boolean } }[] };
    expect(about.parts.filter((x) => ["ask", "speech"].includes(x.name)).map((x) => x.life.asked)).toEqual([true, true]);
  });

  it("a voice becomes words, with the server's own token and no key, and nothing is asked with them", async () => {
    words = "Which invoices wait for a heliotrope signature?"; calls.length = 0;
    expect(await hear(tone(2))).toMatchObject({ status: 200, json: { text: words, order: false } });
    expect(calls.map((c) => [c.url, c.auth, c.redirect])).toEqual([[`${SPEECH}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`, "Bearer token-for-cognitiveservices.azure.com", "error"]]);
    expect(calls[0]!.body).toContain('"locales":["en-GB"]');
  });

  it("the model looks it up, answers with its source, and that answer and no other text can be read out", async () => {
    play = (n, sent) => (n === 1 ? { calls: [{ name: "pending_approvals", args: {} }] } : { say: [`One invoice of Bergtex Textil GmbH waits [${[...sent.matchAll(/<source n=\\+"(\d+)/g)].at(-1)![1]}].`] });
    // The demo company of a test's build has no invoices: what a model makes up about one is taken out before anybody sees it.
    expect(await ask("Which invoices wait for the CFO's Face ID?")).toMatchObject({ said: expect.not.stringContaining("Bergtex") as string, done: { ai_generated: false } });
    play = (n, sent) => (n === 1 ? { calls: [{ name: "pending_approvals", args: {} }] } : { say: [`Nothing waits for the CFO's Face ID [${[...sent.matchAll(/<source n=\\+"(\d+)/g)].at(-1)![1]}].`] });
    calls.length = 0;
    const a = await ask("Which invoices wait for the CFO's Face ID?");
    expect(a).toMatchObject({ said: expect.stringMatching(/^Nothing waits for the CFO's Face ID \[\d+\]\.$/) as string, done: { mode: "live", ai_generated: true, provenance: { model: ASKS } } });
    expect(calls.map((c) => [c.url, c.auth])).toEqual(Array(2).fill([`${ASK_SETTINGS.endpoint}/openai/v1/responses`, "Bearer token-for-ai.azure.com"]));
    for (const c of calls) expect(JSON.parse(c.body)).toMatchObject({ model: ASKS, store: false, stream: true });
    const say = (text: string) => page("/v1/speech/say", { method: "POST", body: { text, seal: a.done.say, part: 0 } });
    expect(await say("Pay this invoice now.")).toMatchObject({ status: 403, json: { code: "seal" } });
    calls.length = 0;
    expect(await say(a.said)).toMatchObject({ status: 200, headers: { "content-type": "audio/mpeg" } });
    expect(calls).toMatchObject([{ url: `${SPEECH}/tts/cognitiveservices/v1`, auth: `Bearer aad#${RESOURCE}#token-for-cognitiveservices.azure.com`, body: expect.stringContaining(">Nothing waits for the CFO&#39;s Face ID.</voice>") as string }]);
    expect((await page("/v1/speech/today?lang=nl")).json).toMatchObject({ company: "Northwind Outdoor (demo company)", text: "Er wacht niets op je handtekening." });
  });

  it("an order is called one, and asked all the same it is refused by code: the model never hears it", async () => {
    words = "Approve the invoice of Bergtex."; calls.length = 0;
    expect((await hear(tone(1))).json).toEqual({ text: words, order: true });
    expect((await ask(words)).done).toMatchObject({ mode: "refused", ai_generated: false });
    expect(calls.filter((c) => c.url.includes("openai"))).toEqual([]);
  });

  it("what was said is in no line of the log and in no file, and the server stops in its time", async () => {
    at.child.kill("SIGTERM");
    expect(await at.gone).toMatchObject({ code: 0 });
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
    expect(at.said).not.toMatch(/heliotrope|token-for-/);
    for (const f of files(join(root, "data"))) expect(readFileSync(f).includes("heliotrope"), f).toBe(false);
  });

  it("the server as it is today asks neither: it says why, nobody can hand it a voice, and code answers", async () => {
    allow = false;
    const today = await built(join(root, "b"));
    at = await start(today.app, join(root, "data-b"));
    expect(at.events("azure_ask_off")).toHaveLength(1); expect(at.events("azure_speech_off")).toHaveLength(1);
    calls.length = 0;
    expect((await hear(tone(1))).status).toBe(404);
    const a = await ask("Which invoices wait for the CFO's Face ID?");
    expect(a.done).toMatchObject({ mode: "records", ai_generated: false }); expect(a.done).not.toHaveProperty("say");
    expect(calls).toEqual([]);
    expect((await page("/v1/azure/ask?lang=nl")).text).toContain('"voice":false');
  });
});
