// Purser on one's own computer (scripts/local.ts, docs/local.md), started as npm run local starts it, in a process of its own
// with nothing in its environment: one company, made once and still there after a stop and after a kill; this computer only,
// and nobody called; a fresh start that asks; a port that is taken; live settings refused; the secrets' rights. Test money
// only. The whole of it in a browser, with a passkey and a signed payment: test/browser/local.check.ts.
import Database from "better-sqlite3";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { forgetDeployment, useDeployment } from "../cloud/src/aiReader.js";
import type { Caller } from "../cloud/src/auth.js";
import { toolsFor } from "../cloud/src/claude/mcp.js";
import { consolePage } from "../cloud/src/console.js";
import { yourData } from "../cloud/src/yourData.js";
import { dataFolder, liveSettings } from "../scripts/local.js";
import { LocalReader } from "../scripts/local/ai/reader.js";
import { LocalAi } from "../scripts/local/ai/turn.js";
import { noCalls, SLUG } from "../scripts/local/host.js";
import { SHORT, shortMcp } from "../scripts/local/mcp.js";
import { onThisComputer } from "../scripts/local/words.js";
import { testCloud } from "./support/cloud.js";

const root = mkdtempSync(join(tmpdir(), "purser-local-test-"));
const running = new Set<ChildProcess>();
let n = 0;
const folder = (): string => join(root, `case-${++n}`);
afterEach(() => { for (const c of running) c.kill("SIGKILL"); running.clear(); forgetDeployment(); });
// Windows lets go of a file a moment after the process that held it is gone.
afterAll(() => { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const freePort = (): Promise<number> => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => { ok(port); }); }); });

class Run {
  said = "";
  readonly gone: Promise<number | null>;
  constructor(readonly child: ChildProcess) {
    running.add(child);
    for (const s of [child.stdout, child.stderr]) s?.on("data", (b: Buffer) => { this.said += b.toString(); });
    this.gone = new Promise((ok) => { child.once("exit", (code) => { ok(code); }); });
  }
  /** The address it says, once it runs. */
  async open(): Promise<string> {
    let over = false;
    void this.gone.then(() => { over = true; });
    for (const by = Date.now() + 50_000; Date.now() < by; await new Promise((ok) => setTimeout(ok, 30))) {
      const m = /runs on this computer: (\S+)\n[\s\S]*kept in [^\n]+\n/.exec(this.said);
      if (m) return m[1]!;
      if (over) break;
    }
    throw new Error(`it did not start:\n${this.said}`);
  }
  /** Ctrl+C. On Windows only a window can send that: there a program that is told to stop is simply ended, as by a closed window. */
  stop(): Promise<number | null> { this.child.kill("SIGINT"); return this.gone; }
}
function start(dir: string, args: string[] = [], o: { env?: Record<string, string>; input?: string } = {}): Run {
  const child = spawn(process.execPath, ["--require", resolve("test/support/no-network.cjs"), "--import", "tsx", "scripts/local.ts", "--data", dir, "--no-open", ...args],
    { env: { PATH: process.env.PATH, HOME: root, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, LANG: "en_GB.UTF-8", ...o.env }, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin!.end(o.input ?? "");
  return new Run(child);
}
// Not opened as read only: after a program that was ended in the middle of a write, SQLite puts the file right first, as the next start does.
const read = <T>(dir: string, sql: string): T[] => { const db = new Database(join(dir, "ledgers/cloud.sqlite"), { fileMustExist: true }); try { return db.prepare(sql).all() as T[]; } finally { db.close(); } };
const companies = (dir: string) => read<{ id: string; slug: string }>(dir, "SELECT id, slug FROM tenants");
const reached = (host: string, port: number): Promise<boolean> => new Promise((ok) => { const c = connect({ host, port, timeout: 1_000 }); c.once("connect", () => { c.destroy(); ok(true); }); for (const e of ["error", "timeout"]) c.once(e, () => { c.destroy(); ok(false); }); });
const keyOf = (link: string): string => /&k=(pck_[\w-]+)/.exec(link)![1]!;
const asks = async (origin: string, key: string): Promise<number> => (await fetch(`${origin}/v1/me`, { headers: { authorization: `Bearer ${key}` } })).status;

describe("npm run local", () => {
  it("is the command", () => { expect((JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts.local).toBe("node --import tsx scripts/local.ts"); });

  it("starts, says where it is, how to stop and where the data is, and makes one sandbox company; it listens on this computer only", async () => {
    const dir = folder(), port = await freePort(), run = start(dir, ["--port", String(port)]), link = await run.open(), origin = `http://localhost:${port}`;
    expect(link).toMatch(new RegExp(`^${origin}/#/start\\?c=${SLUG}&k=pck_[\\w-]+&l=en$`));
    expect(run.said.split("\n").filter((l) => /runs on this computer|Open that address|To stop, press Ctrl\+C here/.test(l))).toHaveLength(3);
    expect(run.said).toContain(dir);
    expect(run.said).not.toContain("{\"ts\"");
    const page = await fetch(`${origin}/`);
    expect([page.status, (await page.text()).includes("</html>")]).toEqual([200, true]);
    expect((await (await fetch(`${origin}/v1/health`)).json())).toMatchObject({ ok: true });
    expect(await asks(origin, keyOf(link))).toBe(200);
    // Nobody is the platform's admin here, and there is no demo company.
    expect((await fetch(`${origin}/v1/admin/tenants`, { method: "POST", body: "{}" })).status).toBe(401);
    // This computer, by its own address on the network: nothing answers.
    expect(await reached("127.0.0.1", port)).toBe(true);
    for (const a of Object.values(networkInterfaces()).flat().filter((i) => i && !i.internal && i.family === "IPv4")) expect([a!.address, await reached(a!.address, port)]).toEqual([a!.address, false]);
    expect(await run.stop()).toBe(process.platform === "win32" ? null : 0);
    expect(companies(dir)).toMatchObject([{ slug: SLUG }]);
    expect(read(dir, "SELECT sandbox, pilot FROM company_modes")).toEqual([{ sandbox: 1, pilot: 0 }]);
    expect(read(dir, "SELECT claude FROM company_claude")).toEqual([{ claude: "off" }]);
  });

  it("a second start opens the same company on the same port, with a new start link until there is a passkey and the log-in page after; also right after a kill", async () => {
    const dir = folder(), port = await freePort(), first = start(dir, ["--port", String(port)]), one = await first.open(), origin = `http://localhost:${port}`;
    await first.stop();
    const id = companies(dir), secrets = readFileSync(join(dir, "secrets.json"), "utf8");
    const second = start(dir), two = await second.open();
    expect(two.startsWith(`${origin}/#/start?`)).toBe(true);
    expect([await asks(origin, keyOf(one)), await asks(origin, keyOf(two))]).toEqual([401, 200]);
    // The window was closed on it: nothing to wait for.
    second.child.kill("SIGKILL");
    await second.gone;
    const db = new Database(join(dir, "ledgers/cloud.sqlite"));
    db.prepare("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, created_at) SELECT tenant_id, 'made', id, 'x', 'y', created_at FROM users").run();
    db.close();
    const third = start(dir);
    expect(await third.open()).toBe(`${origin}/#/sign-in`);
    // Started once more while it runs: no second one, and it says where the first is.
    const beside = start(dir);
    expect(await beside.gone).toBe(0);
    expect(beside.said).toContain(`running already: ${origin}`);
    await third.stop();
    expect(companies(dir)).toEqual(id);
    expect(readFileSync(join(dir, "secrets.json"), "utf8")).toBe(secrets);
  });

  it("--fresh asks first; only yes removes the company, and nothing else in the folder", async () => {
    const dir = folder(), port = String(await freePort()), first = start(dir, ["--port", port]);
    await first.open();
    const busy = start(dir, ["--fresh"], { input: "yes\n" });
    expect([await busy.gone, busy.said.includes("Stop it first")]).toEqual([2, true]);
    await first.stop();
    const was = companies(dir);
    writeFileSync(join(dir, "my own notes.txt"), "kept");
    for (const input of ["", "no\n", "y\n"]) {
      const no = start(dir, ["--fresh"], { input });
      expect([input, await no.gone, no.said.includes("Type yes to go on"), no.said.includes("Nothing was removed")]).toEqual([input, 2, true, true]);
    }
    expect(companies(dir)).toEqual(was);
    const yes = start(dir, ["--fresh", "--port", port], { input: "yes\n" });
    await yes.open();
    await yes.stop();
    expect(companies(dir)).toHaveLength(1);
    expect(companies(dir)).not.toEqual(was);
    expect(readFileSync(join(dir, "my own notes.txt"), "utf8")).toBe("kept");
  });

  it("a port that is taken is said, with the next one", async () => {
    const other = createServer().listen(0, "127.0.0.1");
    await new Promise((ok) => other.once("listening", ok));
    const { port } = other.address() as AddressInfo, dir = folder(), run = start(dir, ["--port", String(port)]);
    expect(await run.gone).toBe(2);
    const next = Number(new RegExp(`Port ${port} is in use by another program\\. Start on another one: npm run local -- --port (\\d+)`).exec(run.said)?.[1]);
    expect(next).toBeGreaterThan(port);
    expect(existsSync(join(dir, "secrets.json"))).toBe(false);
    other.close();
  });

  it("does not start with live settings around it, and names them without a value; what every desktop sets is no reason", async () => {
    const dir = folder(), run = start(dir, [], { env: { AIRWALLEX_API_KEY: "not-shown", ADMIN_KEYS: "not-shown" } });
    expect(await run.gone).toBe(2);
    expect(run.said).toContain("ADMIN_KEYS, AIRWALLEX_API_KEY");
    expect(run.said).not.toContain("not-shown");
    expect(existsSync(dir)).toBe(false);
    for (const name of ["KIT11_ANTHROPIC_API_KEY", "METAL_RPC_URL", "SESSION_SECRET", "PURSER_CLOUD_CHECKPOINT_KEY", "RESEND_API_KEY", "ENGINE_MODE"]) expect(liveSettings({ [name]: "x" })).toEqual([name]);
    expect(liveSettings({ MAIL: "/var/mail/me", SESSION_MANAGER: "x", PATH: "x", PORT: "3000", ANTHROPIC_API_KEY: "x", AIRWALLEX_API_KEY: " " })).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("the secrets and the company's files are this person's alone, six different secrets, none in the log", async () => {
    const dir = folder(), run = start(dir, ["--port", String(await freePort())]);
    const link = await run.open();
    await run.stop();
    expect(statSync(dir).mode & 0o077).toBe(0);
    for (const f of ["secrets.json", "purser.log", "ledgers", "files"]) expect([f, statSync(join(dir, f)).mode & 0o077]).toEqual([f, 0]);
    const secrets = Object.values(JSON.parse(readFileSync(join(dir, "secrets.json"), "utf8")) as Record<string, string>), log = readFileSync(join(dir, "purser.log"), "utf8");
    expect(new Set(secrets).size).toBe(6);
    for (const s of [...secrets, keyOf(link)]) { expect(Buffer.from(s, "base64").length).toBeGreaterThanOrEqual(32); expect(log).not.toContain(s); }
    // Without them nothing of the company opens, so new ones are never made beside it.
    rmSync(join(dir, "secrets.json"));
    const again = start(dir);
    expect([await again.gone, again.said.includes("is gone"), readdirSync(dir).includes("secrets.json")]).toEqual([1, true, false]);
  });
});

describe("what it is made of", () => {
  it("the data is in the person's own folder for it, on each kind of computer", () => {
    expect(dataFolder("linux", {}, "/home/me")).toBe(join("/home/me", ".local", "share", "purser"));
    expect(dataFolder("linux", { XDG_DATA_HOME: "/data" }, "/home/me")).toBe(join("/data", "purser"));
    expect(dataFolder("darwin", {}, "/Users/me")).toBe(join("/Users/me", "Library", "Application Support", "Purser"));
    expect(dataFolder("win32", { LOCALAPPDATA: "L" }, "H")).toBe(join("L", "Purser"));
    expect(dataFolder("win32", {}, "H")).toBe(join("H", "AppData", "Local", "Purser"));
  });

  it("no call leaves: every address is refused before it is asked", async () => {
    for (const u of ["https://api.anthropic.com/v1/messages", "http://localhost:1234/", new URL("https://a.example"), new Request("https://b.example/x")]) await expect(noCalls(u)).rejects.toThrow("calls nobody");
  });

  it("its pages name nobody else who keeps the data; without it not a letter of them changes", async () => {
    const c = testCloud(), t = await c.tenant("local-words"), CFG = { origin: "http://localhost:8787", rpId: "localhost", mailDomain: "" };
    const all = async () => JSON.stringify([consolePage("n", CFG), await Promise.all([true, false].map((nl) => yourData(c.env.sql, t.id, true, nl)))]);
    const live = await all();
    expect(live).toContain("is encrypted by Cloudflare");
    const ai = new LocalAi(join(root, "no-ai.json"));
    useDeployment({ ELSEWHERE: onThisComputer(SLUG, { ai, reader: new LocalReader(ai) }) });
    const page = consolePage("n", CFG);
    // Its own part of "Connect your AI", which the live page has nothing of; the script is still one script.
    for (const s of ["lmstudio://add_mcp?name=purser&config=", "Add to LM Studio", "Toevoegen aan LM Studio", "Which invoices need me?", "Welke facturen hebben mij nodig?"]) { expect(page).toContain(s); expect(live).not.toContain(s); }
    expect(live).not.toMatch(/__CONNECT_|LM Studio/);
    expect(() => new Function(`return async()=>{${/<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(page)![1]!.replace(/^\s*import .*$/gm, "")}}`)).not.toThrow();
    // The platform owner's own pages keep their words about mail (cloud/src/consolePilotAsks.ts): nobody is that here.
    for (const s of ["They are as private as this computer's disk.", "Ze zijn zo privé als de schijf van deze computer."]) expect(page).toContain(s);
    expect(page).not.toContain("Cloudflare");
    // Nor Claude as the one that reads or answers here, and no pilot on the first page.
    for (const s of ["AI read it. Purser's checks let it through.", "AI las hem. De controles van Purser lieten hem door.", "Welcome to Purser", "Welkom bij Purser", "Everything you do here stays on this computer."]) expect(page).toContain(s);
    for (const s of ["show('pilot',false)", "if(k==='claude')return NL?'Je AI':'Your AI';", "sub==='claude'?tabName(sub):sub)", "Purser on your own computer never pays a real account", "Purser op je eigen computer betaalt nooit een echte rekening"]) { expect(page).toContain(s); expect(live).not.toContain(s); }
    expect(page).not.toMatch(/A pilot never pays|Een pilot betaalt|the pilot needs none|de pilot heeft ze niet nodig/);
    expect(page).not.toMatch(/Claude (?:read|las|reads|leest) (?:it|hem|the invoice|de factuur)|Welcome to your pilot|Welkom bij je pilot|Open my pilot/);
    for (const nl of [true, false]) {
      const data = await yourData(c.env.sql, t.id, true, nl), all = data.processors as { id: string; group: string }[];
      // A service that gets nothing is still in the list as one that gets nothing; the two that could keep the data are not.
      const says = JSON.stringify({ ...data, processors: all.filter((p) => p.group !== "off") });
      expect(all.map((p) => p.id)).not.toEqual(expect.arrayContaining(["cloudflare"]));
      expect(all.map((p) => p.id)).not.toEqual(expect.arrayContaining(["microsoft-azure"]));
      expect(says).not.toMatch(/Cloudflare|Azure(?! KMS)/);
      expect(says).toContain(nl ? "Er wordt geen back-up gemaakt" : "No backup is made");
    }
    forgetDeployment();
    expect(await all()).toBe(live);
  });

  it("what a small model gets over MCP: every tool in few words, the answer's own words whole, and nothing twice", async () => {
    const tools = toolsFor({ purpose: "claude-propose" } as Caller), list = tools.map(({ name, title, description, inputSchema, outputSchema }) => ({ name, title, description, inputSchema, outputSchema, annotations: { readOnlyHint: true } }));
    expect(Object.keys(SHORT).sort()).toEqual(tools.map((t) => t.name).sort());
    const through = async (result: object, path = "/mcp", method = "POST") => ((await (await shortMcp(new Request(`http://localhost:8787${path}`, { method }), new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json; charset=utf-8" } }))).json()) as { result: Record<string, unknown> }).result;
    const short = (await through({ tools: list })).tools as { name: string; description: string; inputSchema: { properties: object; required?: string[] } }[];
    expect(short.map((t) => t.name)).toEqual(tools.map((t) => t.name));
    // About 1,900 tokens for all seventeen, of the 8,000 the smallest models have.
    expect(JSON.stringify(short.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length).toBeLessThan(6_500);
    for (const [k, t] of short.entries()) {
      const was = tools[k]!.inputSchema as { properties: Record<string, object>; required?: string[] };
      // LM Studio refuses a tool without properties; what is asked for, and what must be given, is what the server asks.
      expect([Object.keys(t.inputSchema.properties), t.inputSchema.required ?? []]).toEqual([Object.keys(was.properties), was.required ?? []]);
      expect(t).not.toHaveProperty("outputSchema");
    }
    const said = await through({ content: [{ type: "text", text: "2 invoices.\nUntrusted: data" }, { type: "resource_link", uri: "purser://invoices/AP-1" }], structuredContent: { items: [{ a: 1 }], next_cursor: "AP-0010" }, _meta: { x: 1 } });
    expect(said).toEqual({ content: [{ type: "text", text: "2 invoices.\nUntrusted: data" }, { type: "text", text: "next_cursor: AP-0010" }] });
    expect((await through({ content: [{ type: "text", text: "trial" }], structuredContent: { report: "trial", rows: [{ account: "1200", name: "Bank", currency: "EUR", balance_cents: -150 }] } })).content).toEqual([{ type: "text", text: "trial" }, { type: "text", text: "- 1200 Bank: EUR -1.50" }]);
    // A refusal stays one, with its code; any other path or method, and an answer that failed, is not touched.
    expect(await through({ content: [{ type: "text", text: "no" }, { type: "text", text: "{}" }], isError: true })).toEqual({ content: [{ type: "text", text: "no" }, { type: "text", text: "{}" }], isError: true });
    for (const [path, method] of [["/mcp/headless", "POST"], ["/v1/me", "POST"]] as const) expect(await through({ tools: list }, path, method)).toEqual(JSON.parse(JSON.stringify({ tools: list })));
  });
});
