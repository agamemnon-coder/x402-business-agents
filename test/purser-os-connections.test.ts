// The desk's own connections (X-591-063, X-591-069) and Purser Cloud's reading key on the laptop (X-591-119):
// connectorHealth.ts, cloudRead.ts and their wiring in live.ts. Breaks if a failed or revoked connection reads as fresh,
// if a count or a decision from before the failure is shown as current, if an error answer passes as "nothing", if a key
// that can do more than read is used, if one company's decisions show under another's key, or if the record keeps a key.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Http } from "../appliance/workstation/src/claude.js";
import { cloudReader, TOO_WIDE, writesOf } from "../appliance/workstation/src/cloudRead.js";
import { defaults, type Settings } from "../appliance/workstation/src/config.js";
import { connectorHealth, CONNECTIONS, FRESH_MS, outcomeOf, RIGHTS, stateOf } from "../appliance/workstation/src/connectorHealth.js";

const HOST = "cloud.purser.example";
const T0 = Date.parse("2026-12-25T09:00:00Z");
const world = vi.hoisted(() => ({ http: (async () => ({ status: 500, body: "" })) as (req: { url: string; headers: Record<string, string>; body?: string; method: string }) => Promise<{ status: number; body: string }>, keys: {} as Record<string, string>, home: "" }));
vi.mock("../appliance/workstation/src/io.js", async (orig) => ({ ...(await orig<object>()), proxiedHttp: (r: never) => world.http(r), credential: (n: string) => world.keys[n] ?? null, askSocket: async () => ({ ok: false, code: "unavailable" }) }));
world.home = mkdtempSync(join(tmpdir(), "purser-connections-"));
process.env.HOME = world.home; process.env.XDG_RUNTIME_DIR = join(world.home, "run");
mkdirSync(join(world.home, ".config/purser"), { recursive: true });
writeFileSync(join(world.home, ".config/purser/settings.json"), JSON.stringify({ ...defaults(), cloud_host: HOST }));

const READ_TOOLS = ["agent_decisions", "pending_approvals", "company_overview"].map((name) => ({ name, annotations: { title: name, readOnlyHint: true, destructiveHint: false } }));
const DECISIONS = { items: [{ at: "2026-12-25T08:00:00Z", who: "Payer", text: "proposed paying AP-0009", by: "agent" }] };
/** A Purser Cloud that answers as its MCP server does. */
const cloudOf = (o: { tools?: unknown[]; answers?: Record<string, unknown>; status?: () => number } = {}): Http & { asked: string[] } => {
  const asked: string[] = [];
  const f: Http = async (r) => {
    const st = o.status?.() ?? 200;
    if (st !== 200) return { status: st, body: "{}" };
    const m = JSON.parse(r.body ?? "{}") as { method: string; params: { name?: string } };
    asked.push(m.params.name ?? m.method);
    const result = m.method === "tools/list" ? { tools: o.tools ?? READ_TOOLS } : { structuredContent: (o.answers ?? { agent_decisions: DECISIONS })[m.params.name!] };
    return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
  };
  return Object.assign(f, { asked });
};
function bench(settings: Partial<Settings> = {}, start: string | null = null) {
  let now = T0, file = start;
  const s: Settings = { ...defaults(), cloud_host: HOST, github: { enabled: true, repo: "a/b" }, claude: { enabled: true, model: null }, contabo: { enabled: true }, ...settings };
  const health = connectorHealth({ read: () => file, write: (t) => { file = t; }, now: () => now, settings: () => s, sealed: () => true });
  return { health, tick: (ms: number) => { now += ms; }, file: () => file, now: () => now };
}
const get = (url: string, key = true) => ({ method: "GET" as const, url, headers: key ? { authorization: "Bearer secret-value-123" } : {} as Record<string, string> });
const view = (b: ReturnType<typeof bench>, id: string) => b.health.view().find((c) => c.id === id)!;

describe("a connection's rights, in words", () => {
  it("every connection says what it may do and what it never does; none may approve or pay", () => {
    expect(RIGHTS.map((r) => r.id).sort()).toEqual([...CONNECTIONS].sort());
    for (const r of RIGHTS) {
      expect(r.can.length, r.id).toBeGreaterThan(0);
      expect(r.never.length, r.id).toBeGreaterThan(0);
      expect(r.can.join(" "), r.id).not.toMatch(/approve|\bpay\b/i);
    }
    for (const id of ["cloud", "claude"]) expect(RIGHTS.find((r) => r.id === id)!.never).toContain("Approve or pay");
  });
  it("Settings shows them, with the state and never a green word over a failed one", () => {
    const js = readFileSync("appliance/workstation/ui/desk.js", "utf8");
    expect(js).toMatch(/c\.can\.map/); expect(js).toMatch(/c\.never\.map/); expect(js).toContain("pill(c.level, c.label)");
    expect(js).not.toMatch(/pill\(cloud && cloud\.on \? "ok" : "off", cloud && cloud\.on \? "Allowed"/);
  });
});

describe("a failed or revoked connection is stale at once, never fresh", () => {
  it("fresh after an answer; stale the moment the key is refused, however new the last good answer; fresh again only after a good one", async () => {
    const b = bench(); let status = 200;
    const http = b.health.wrap(async () => ({ status, body: "{}" }));
    expect(view(b, "github")).toMatchObject({ state: "unused", level: "off" });
    await http(get("https://api.github.com/repos/a/b"));
    expect(view(b, "github")).toMatchObject({ state: "fresh", level: "ok", label: "Working" });
    const readAt = b.now();
    expect(b.health.usable("github", readAt)).toBe(true);
    b.tick(1000); status = 401;
    await http(get("https://api.github.com/repos/a/b"));
    expect(view(b, "github")).toMatchObject({ state: "stale", level: "bad", label: "Refused: stale", fail: "refused", ok_at: new Date(readAt).toISOString() });
    expect(view(b, "github").line).toMatch(/revoked.*may be old/);
    expect(b.health.usable("github", readAt)).toBe(false);
    // It stays stale by itself: time heals nothing.
    b.tick(3 * FRESH_MS); expect(view(b, "github").state).toBe("stale");
    status = 200; await http(get("https://api.github.com/repos/a/b"));
    expect(view(b, "github").state).toBe("fresh");
  });
  it("no answer, a server's error, too busy, not allowed: each stale with its own reason; a 404 says nothing of the key", async () => {
    for (const [status, fail] of [[500, "down"], [503, "down"], [429, "busy"], [403, "not_allowed"]] as const) {
      const b = bench(); await b.health.wrap(async () => ({ status, body: "" }))(get("https://api.github.com/x"));
      expect(view(b, "github"), String(status)).toMatchObject({ state: "stale", fail });
    }
    const b = bench();
    await expect(b.health.wrap(async () => { throw new Error("no route"); })(get("https://api.github.com/x"))).rejects.toThrow("no route");
    expect(view(b, "github")).toMatchObject({ state: "stale", fail: "down" });
    expect(outcomeOf("api.github.com", 404)).toBeNull();
    expect(outcomeOf("auth.contabo.com", 400)).toBe("refused");
    expect(outcomeOf("api.contabo.com", 400)).toBeNull();
  });
  it("an old answer is not fresh, a clock set back neither; a public answer without a key proves nothing", async () => {
    const b = bench(); const http = b.health.wrap(async () => ({ status: 200, body: "{}" }));
    await http(get(`https://${HOST}/v1/health`, false));
    expect(view(b, "cloud").state).toBe("unused");
    await http(get(`https://${HOST}/mcp`)); expect(view(b, "cloud").state).toBe("fresh");
    b.tick(FRESH_MS + 1); expect(view(b, "cloud")).toMatchObject({ state: "idle", level: "off" });
    expect(stateOf({ ok_at: T0 + 60_000, fail_at: null, fail: null }, { on: true, sealed: true, now: T0 })).toBe("idle");
    expect(b.health.usable("cloud", b.now() + 60_000)).toBe(false);
  });
  it("the record keeps times and kinds only, survives a restart, and a broken one is no answer at all", async () => {
    const b = bench(); await b.health.wrap(async () => ({ status: 401, body: "secret-body" }))(get("https://api.github.com/x"));
    expect(b.file()).not.toMatch(/secret|Bearer|github\.com/);
    expect(view(bench({}, b.file()), "github").state).toBe("stale");
    expect(view(bench({}, '{"schema":"purser.connections/v1","items":{"github":{"ok_at":"now"}}}'), "github").state).toBe("unused");
    b.health.forget("github"); expect(view(b, "github").state).toBe("unused");
  });
});

describe("Purser Cloud's reading key on the laptop", () => {
  const reader = (b: ReturnType<typeof bench>, http: Http, key: () => string = () => "pck_a") => cloudReader({ http: b.health.wrap(http), host: () => HOST, token: key, health: b.health, now: b.now });
  it("reads the decisions, after it read that the key's tools only read; the check is asked once", async () => {
    const b = bench(), http = cloudOf(), r = reader(b, http);
    const [d] = await Promise.all([r.decisions(), r.call("agent_decisions")]);
    expect(d).toMatchObject({ items: DECISIONS.items, stale: false, read_at: new Date(T0).toISOString() });
    expect(http.asked.filter((x) => x === "tools/list")).toHaveLength(1);
  });
  it("refuses a key that may do more than read: no tool of it is called, and Settings says it is not used", async () => {
    const more = { name: "propose_invoice_payment", annotations: { readOnlyHint: false, destructiveHint: false } };
    for (const extra of [more, { name: "approve", annotations: { readOnlyHint: true, destructiveHint: true } }, { name: "unmarked" }]) {
      const b = bench(), http = cloudOf({ tools: [...READ_TOOLS, extra] }), r = reader(b, http);
      await expect(r.call("pending_approvals")).rejects.toThrow(TOO_WIDE);
      expect(http.asked).toEqual(["tools/list"]);
      expect(view(b, "cloud")).toMatchObject({ state: "stale", level: "bad", label: "Not used", fail: "too_wide" });
      expect(await r.decisions()).toMatchObject({ items: [], stale: true, read_at: null });
    }
    expect(writesOf([more])).toEqual(["propose_invoice_payment"]);
  });
  it("reads the whole list of tools before it trusts the key: one that proposes on the next page refuses it too", async () => {
    const b = bench(), one = cloudOf(), more = { name: "propose_invoice_payment", annotations: { readOnlyHint: false } }, asked: unknown[] = [];
    const r = reader(b, async (q) => {
      const m = JSON.parse(q.body!) as { method: string; params: { cursor?: string } };
      if (m.method !== "tools/list") return one(q);
      asked.push(m.params.cursor ?? null);
      return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: m.params.cursor ? { tools: [more] } : { tools: READ_TOOLS, nextCursor: "bzo1MA==" } }) };
    });
    await expect(r.call("pending_approvals")).rejects.toThrow(TOO_WIDE);
    expect(asked).toEqual([null, "bzo1MA=="]);
    // A list that never ends is not a list that only reads.
    const endless = reader(bench(), async (q) => (q.body!.includes("tools/list") ? { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: READ_TOOLS, nextCursor: "bzo1MA==" } }) } : one(q)));
    await expect(endless.call("pending_approvals")).rejects.toThrow(/could not be read/);
  });
  it("says in fitting words why the laptop's own attestation was not read: it is not a payment", async () => {
    for (const status of [403, 404]) {
      const good = cloudOf(), r = reader(bench(), async (q) => (q.method === "GET" ? { status, body: "{}" } : good(q)));
      await expect(r.get("/v1/security/device-attestation")).rejects.toThrow(status === 403 ? /make a new key for this laptop/ : /does not check laptops/);
      await expect(r.get("/v1/security/device-attestation")).rejects.not.toThrow(/payment|phone/);
      await expect(r.get("/v1/engine/proposals/P-1/terms")).rejects.toThrow(status === 403 ? /on the phone/ : /no such payment request/);
    }
  });
  it("a revoked key: the last decisions stay, marked old, with when they were read; an answer grown old is marked too", async () => {
    const b = bench(); let status = 200; const r = reader(b, cloudOf({ status: () => status }));
    await r.decisions(); b.tick(60_000); status = 401;
    const d = await r.decisions();
    expect(d).toMatchObject({ items: DECISIONS.items, stale: true, read_at: new Date(T0).toISOString() });
    expect(d.line).toMatch(/^These are old: .*revoked/);
  });
  it("an error, an empty or a strange answer is a failure, never 'nothing decided'", async () => {
    for (const body of ['{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"no"}}', "not json", '{"jsonrpc":"2.0","id":1}', '{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[{"type":"text","text":"{}"}]}}', '{"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"items":"none"}}}']) {
      const b = bench(), good = cloudOf();
      const r = reader(b, async (q) => (q.body!.includes("tools/list") ? good(q) : { status: 200, body }));
      const d = await r.decisions();
      expect(d, body).toMatchObject({ items: [], stale: true });
      expect(view(b, "cloud").state, body).toBe("stale");
    }
  });
  it("another key (another company) never shows the first one's decisions", async () => {
    const b = bench(); let key = "pck_a", status = 200; const r = reader(b, cloudOf({ status: () => status }), () => key);
    await r.decisions(); key = "pck_b"; status = 500;
    expect(await r.decisions()).toMatchObject({ items: [], read_at: null, stale: true });
  });
  it("a key that changed while the decisions were on their way: the former company's list is not shown under the new one", async () => {
    const b = bench(), good = cloudOf(); let key = "pck_a";
    const r: ReturnType<typeof reader> = reader(b, async (q) => {
      if (q.headers.authorization === "Bearer pck_a" && q.body!.includes("agent_decisions")) { key = "pck_b"; await r.call("company_overview").catch(() => null); }
      return good(q);
    }, () => key);
    expect(await r.decisions()).toMatchObject({ items: [], read_at: null, stale: true });
  });
});

describe("the desk itself (live.ts): the count that waits", () => {
  it("is shown while Purser Cloud answers, and is 'not read' as soon as the key is refused, with the connection named", async () => {
    const { liveBackend } = await import("../appliance/workstation/src/live.js");
    let status = 200;
    world.keys = { "purser-cloud": "pck_a" };
    world.http = cloudOf({ status: () => status, answers: { pending_approvals: { invoices: [{ id: "i1", vendor: "Kanaalweg", total: "3120.00", currency: "EUR", proposal_id: "P-1" }], proposals: [] } } }) as never;
    const desk = liveBackend(), state = async () => await desk.reads.state() as { approvals: { waiting: number | null }; connections: { stale: { id: string }[] } };
    await desk.reads.approvals();
    expect(await state()).toMatchObject({ approvals: { waiting: 1 }, connections: { stale: [] } });
    status = 401;
    await expect(desk.reads.approvals()).rejects.toThrow(/refused this laptop's key/);
    expect((await state()).approvals.waiting).toBeNull();
    expect((await state()).connections.stale.map((c) => c.id)).toEqual(["cloud"]);
    expect(((await desk.reads.cloud()) as { approvals_waiting: unknown }).approvals_waiting).toBeNull();
    expect(((await desk.reads.settings()) as { connections: { id: string; state: string }[] }).connections.find((c) => c.id === "cloud")!.state).toBe("stale");
  });
  it("a count read from one Purser Cloud is never shown for another", async () => {
    const { liveBackend } = await import("../appliance/workstation/src/live.js"), file = join(world.home, ".config/purser/settings.json");
    world.http = cloudOf({ answers: { pending_approvals: { invoices: [{ id: "i1", proposal_id: "P-1" }], proposals: [] } } }) as never;
    const desk = liveBackend(), waiting = async () => (await desk.reads.state() as { approvals: { waiting: number | null } }).approvals.waiting;
    await desk.reads.approvals();
    expect(await waiting()).toBe(1);
    writeFileSync(file, JSON.stringify({ ...defaults(), cloud_host: "other.purser.example" }));
    try { expect(await waiting()).toBeNull(); } finally { writeFileSync(file, JSON.stringify({ ...defaults(), cloud_host: HOST })); }
  });
});
