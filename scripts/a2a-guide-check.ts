// Runs docs/integrations/a2a-quickstart.md: npx tsx scripts/a2a-guide-check.ts
//
// Every ```sh block runs as it stands, in one shell and in the page's order, against a local copy of Purser on 127.0.0.1
// (test/support/a2aNext.ts: a test company, test money, a stand-in bank); every ```json block after one is compared with what
// it answered. The ```js block is the receiver of step 6: it runs as its own process and must get its nudge. Exits 1, and
// says which example, when the page is wrong. It needs bash, curl and jq, and no network beyond this machine.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { a2aParts } from "../cloud/src/a2a/parts.js";
import { runA2aPushes } from "../cloud/src/a2a/push.js";
import { pushHostRoutes } from "../cloud/src/a2a/pushHosts.js";
import type { EngineApi, InvoiceView } from "../cloud/src/engine/api.js";
import { a2aNext, nextKit, type NextCtx } from "../test/support/a2aNext.js";
import "../test/support/fieldSealKey.js"; // A throwaway key: a supplier's push token is only ever kept encrypted.
import { stepUpHeaders, testCloud } from "../test/support/cloud.js";

export const GUIDE = fileURLToPath(new URL("../docs/integrations/a2a-quickstart.md", import.meta.url));
const TODAY = "2026-12-28T10:00:00.000Z", RECEIVER = "https://agent.stockline.test/purser", PUSH_TOKEN = "guide-token-".padEnd(40, "x");

interface Block { lang: string; text: string; line: number }
export function blocksOf(md: string): Block[] {
  return [...md.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].map((m) => ({ lang: m[1]!, text: m[2]!, line: md.slice(0, m.index).split("\n").length }));
}
/** Where the real answer differs from what the page says: every field the page shows, "…" for any text that is not empty. */
export function differs(says: unknown, real: unknown, at = "answer"): string | null {
  if (says === "…") return typeof real === "string" && real !== "" ? null : `${at} is ${JSON.stringify(real)}, not a text`;
  if (Array.isArray(says)) {
    if (!Array.isArray(real) || real.length !== says.length) return `${at} is ${JSON.stringify(real)?.slice(0, 300)}`;
    return says.map((x, i) => differs(x, real[i], `${at}[${i}]`)).find((x) => x !== null) ?? null;
  }
  if (typeof says === "object" && says !== null) {
    if (typeof real !== "object" || real === null) return `${at} is ${JSON.stringify(real)}`;
    return Object.entries(says).map(([k, v]) => differs(v, (real as Record<string, unknown>)[k], `${at}.${k}`)).find((x) => x !== null) ?? null;
  }
  return says === real ? null : `${at} is ${JSON.stringify(real)?.slice(0, 300)}, and the page says ${JSON.stringify(says)}`;
}

const until = async (what: string, ok: () => boolean) => { for (let i = 0; i < 100; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`waited 5 seconds for ${what}`); };
function bash(script: string, cwd: string, env: Record<string, string>): Promise<string> {
  return new Promise((done, fail) => {
    const p = spawn("bash", ["-euo", "pipefail", "-c", script], { cwd, env: { PATH: process.env.PATH ?? "", HOME: cwd, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1", ...env } });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
    p.on("error", fail);
    p.on("close", (code) => { if (code === 0) done(out); else fail(new Error(`the shell ended with ${code}: ${err.slice(0, 500)}`)); });
  });
}

/** Runs the page. Answers what it ran; throws, naming the line, at the first example that is not so. */
export async function checkGuide(md: string, said: (line: string) => void = () => {}): Promise<number> {
  const blocks = blocksOf(md), dir = mkdtempSync(join(tmpdir(), "a2a-guide-")), c = testCloud({ engine: true });
  let receiver: ChildProcess | null = null, port = 0, heard = "", paid = false;
  c.clock.now = new Date(TODAY);
  const real = c.env.engine!;
  c.env.engine = (t) => new Proxy(real(t), { get: (e, m) => async (...a: unknown[]) => {
    const out = await (e[m as keyof EngineApi] as (...x: unknown[]) => Promise<unknown>)(...a);
    return m === "invoices" && paid ? (out as InvoiceView[]).map((v) => ({ ...v, status: "paid" })) : out;
  } });
  // The receiver's public address, and what the name server says of it, stand in for the internet.
  c.env.outbound = async (url, init) => {
    const u = new URL(url);
    if (u.hostname === "cloudflare-dns.com") return Response.json({ Status: 0, Answer: u.searchParams.get("type") === "AAAA" ? [] : [{ type: 1, data: "93.184.215.14" }] });
    if (url !== RECEIVER) throw new Error(`the page called ${u.host}`);
    // The receiver reads this machine's clock and the test company has its own: the signature is over the company's time.
    return fetch(`http://127.0.0.1:${port}/`, init);
  };
  const go = a2aNext(c, { extra: pushHostRoutes<NextCtx>(nextKit), parts: a2aParts<NextCtx>(), cardKey: "guide-card-secret-".padEnd(48, "x") });
  const server = createServer(async (req, res) => {
    const body: Buffer[] = [];
    for await (const x of req) body.push(x as Buffer);
    const r = await go(`https://cloud.test${req.url}`, { method: req.method, headers: Object.entries(req.headers).filter(([k]) => k !== "host").map(([k, v]) => [k, String(v)] as [string, string]), ...(body.length ? { body: Buffer.concat(body) } : {}) });
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "text/plain" }).end(Buffer.from(await r.arrayBuffer()));
  });
  try {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const T = await c.tenant("a2a-guide", { pilot: true });
    const env: Record<string, string> = {
      PURSER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, OWNER_SESSION: T.session, STEP_UP: (await stepUpHeaders(c, T.session, T.ownerPasskey))["x-purser-step-up"]!, RECEIVER, PUSH_TOKEN,
    };
    let before = "", ran = 0, answer: unknown, asked = false;
    for (const b of blocks) {
      const where = `${GUIDE.split("/").slice(-3).join("/")}:${b.line}`;
      try {
        if (b.lang === "sh") {
          // One shell to the reader: the lines before it run again only when they set something (a variable, a function).
          const out = await bash(`${before}\n${b.text}`, dir, env);
          before += b.text.split("\n").filter((l) => /^(?:[a-z]+\(\) \{.*\}|[A-Z_]+=\$\(jq .*\))$/.test(l)).map((l) => `${l}\n`).join("");
          const many = /^INVOICE='[\s\S]*?'$/m.exec(b.text);
          if (many) before += `${many[0]}\n`;
          asked = out.trim() !== "";
          answer = asked ? JSON.parse(out) : undefined;
          const key = (answer as { api_key?: string } | undefined)?.api_key;
          if (key) Object.assign(env, { KEY: key });
          ran++;
          said(`${where} ran`);
        } else if (b.lang === "json") {
          const d = asked ? differs(JSON.parse(b.text), answer) : "no example above it answered anything";
          if (d) throw new Error(`${d}. All of it: ${JSON.stringify(answer)?.slice(0, 600)}`);
          asked = false;
          said(`${where} is what it answered`);
        } else if (b.lang === "js") {
          writeFileSync(join(dir, "receiver.mjs"), b.text);
          const probe = createServer().listen(0, "127.0.0.1");
          await new Promise((ok) => probe.once("listening", ok));
          port = (probe.address() as AddressInfo).port;
          await new Promise((ok) => probe.close(ok));
          // Its clock is the test company's, so that the five minutes it allows are checked for real.
          writeFileSync(join(dir, "clock.mjs"), `const off = ${c.clock.now.getTime()} - Date.now(), now = Date.now; Date.now = () => now() + off;\n`);
          receiver = spawn(process.execPath, ["--import", pathToFileURL(join(dir, "clock.mjs")).href, "receiver.mjs"], { cwd: dir, env: { PUSH_TOKEN, PORT: String(port) } });
          receiver.stdout!.on("data", (d) => { heard += d; }); receiver.stderr!.on("data", (d) => { heard += d; });
          let up = false;
          const tried = setInterval(() => { fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: "{}" }).then((r) => { up = r.status === 401; }, () => {}); }, 100);
          try { await until("the receiver to refuse a request that Purser did not sign", () => up); } finally { clearInterval(tried); }
          ran++;
          said(`${where} runs, and refuses what is not signed`);
        } else throw new Error(`a block in ${b.lang}, which this script does not run`);
      } catch (e) { throw new Error(`${where}: ${e instanceof Error ? e.message : String(e)}`, { cause: e }); }
    }
    if (receiver) {
      paid = true;
      c.clock.now = new Date(c.clock.now.getTime() + 60_000);
      const task = (JSON.parse(readFileSync(join(dir, "answer.json"), "utf8")) as { result: { task: { id: string } } }).result.task.id;
      await runA2aPushes({ sql: c.env.sql, engine: c.env.engine, outbound: c.env.outbound }, c.clock.now);
      await until(`the receiver to hear that ${task} moved; it said: ${heard.slice(0, 300)}`, () => heard.includes(`moved: ${task}`));
      said("the receiver heard that the task moved");
    }
    return ran;
  } finally {
    receiver?.kill();
    await new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
    c.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const n = await checkGuide(readFileSync(GUIDE, "utf8"), (l) => console.log(`ok  ${l}`));
    console.log(`The guide is right: ${n} examples ran.`);
  } catch (e) { console.error(`WRONG  ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 1; }
}
