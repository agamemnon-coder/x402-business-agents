// WebMCP on the site's pages (21 Dec 2026, src/redesign/webMcp.ts): each page's script registers its tools only where the
// browser has a WebMCP API, each tool checks what an agent passes before it does anything, and request_pilot never
// sends the pilot form: only the person's own click does, through the form's own submit (PILOT_JS). The scripts run here
// in a vm sandbox over stand-in elements, as test/pilot-signin.test.ts runs the form's; no network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_REQUEST_PATH, PILOT_SIGNIN_PATH } from "../src/business/pilotRequest.js";
import { simulateFromQuery, simulatePayment, type SimulateInput } from "../src/lib/policySimulator.js";
import { PROOF_BUNDLE_MAX_BYTES, PROOF_VERIFY_JS } from "../src/proof/bundle.js";
import { VERIFY_BUNDLE_VERDICT, VERIFY_WEBMCP_JS, verdictWords } from "../src/proof/verifyPage.js";
import { BUSINESS_WEBMCP_JS, PILOT_APPLY, PILOT_JS } from "../src/redesign/business.js";
import { FOR_AGENTS_WEBMCP_JS, forAgentsPage, webMcpNoteHtml } from "../src/redesign/forAgents.js";
import { HOME_WEBMCP_JS } from "../src/redesign/home.js";
import { WEBMCP_PILOT_BUTTON, WEBMCP_PILOT_FILLED, WEBMCP_TOOLS, WEBMCP_TOOL_NAMES, webMcpJs, type WebMcpToolName } from "../src/redesign/webMcp.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { scriptBlocks, scriptBody } from "./support/scriptBlocks.js";

const FACTS = JSON.parse(readFileSync(new URL("../docs/evidence/agent-facts.json", import.meta.url), "utf8")) as { version: string; facts: { id: string }[] };
const SAMPLE = (f: string) => readFileSync(new URL(`../docs/proof/${f}`, import.meta.url), "utf8");
/** Copied out of the sandbox's realm, so results compare as plain data. */
const data = <T>(v: unknown): T => JSON.parse(JSON.stringify(v)) as T;

type Exec = (input: unknown, opts?: unknown) => Promise<unknown>;
interface Registered { name: string; execute: Exec; tool: Record<string, unknown>; opts: unknown }
type Shape = "toolManager" | "document" | "navigator" | "provideContext" | "none";

/** A WebMCP API of one shape that records what the page registers. */
function api(shape: Shape) {
  const got: Registered[] = [];
  const waits: unknown[] = [];
  const reg = (tool: Record<string, unknown>, opts?: unknown) => { got.push({ name: tool.name as string, execute: tool.execute as Exec, tool, opts }); return Promise.resolve(); };
  const window: Record<string, unknown> = {}, document: Record<string, unknown> = {}, navigator: Record<string, unknown> = {};
  if (shape === "toolManager") window.toolManager = { registerTool: reg, waitForToolsUntil: (p: unknown) => waits.push(p) };
  if (shape === "document") document.modelContext = { registerTool: reg, waitForToolsUntil: (p: unknown) => waits.push(p) };
  if (shape === "navigator") navigator.modelContext = { registerTool: reg };
  if (shape === "provideContext") navigator.modelContext = { provideContext: (c: { tools: Record<string, unknown>[] }) => c.tools.forEach((t) => reg(t)) };
  return { got, waits, window, document, navigator };
}

/** Runs one of the scripts in a fresh context; `extra` adds the page's own globals. */
function run(js: string, shape: Shape, extra: Record<string, unknown> = {}) {
  const a = api(shape);
  const sandbox: Record<string, unknown> = { navigator: a.navigator, TextEncoder, AbortController, ...extra, window: Object.assign(a.window, extra.window), document: { ...a.document, ...(extra.document as object | undefined) } };
  runInNewContext(js, sandbox);
  const tool = (n: WebMcpToolName) => { const t = a.got.find((g) => g.name === n); if (!t) throw new Error(`${n} is not registered`); return t; };
  const call = async (n: WebMcpToolName, input: unknown) => data<Record<string, unknown>>(await tool(n).execute(input));
  return { ...a, sandbox, tool, call };
}

describe("WebMCP: which pages register what, and only where the browser has the API", () => {
  it("registers nothing, and adds nothing to the page, without a WebMCP API", () => {
    for (const js of [HOME_WEBMCP_JS, FOR_AGENTS_WEBMCP_JS, BUSINESS_WEBMCP_JS]) {
      const r = run(js, "none");
      expect(r.got).toEqual([]);
      expect(Object.keys(r.window)).toEqual([]);
      expect(Object.keys(r.navigator)).toEqual([]);
    }
    // Not even a document is needed for the script to step aside.
    expect(() => runInNewContext(HOME_WEBMCP_JS, {})).not.toThrow();
  });

  it("registers each page's own tools once, on the first API shape it finds", async () => {
    const sets: [string, WebMcpToolName[]][] = [[HOME_WEBMCP_JS, ["get_facts", "simulate_policy"]], [FOR_AGENTS_WEBMCP_JS, ["get_facts", "simulate_policy"]], [BUSINESS_WEBMCP_JS, ["request_pilot", "simulate_policy", "get_facts"]]];
    for (const [js, names] of sets) for (const shape of ["toolManager", "document", "navigator", "provideContext"] as const) {
      expect({ shape, names: run(js, shape).got.map((g) => g.name) }).toEqual({ shape, names });
    }
    // What /for-agents says about each tool's pages is what the pages register.
    expect(Object.fromEntries(WEBMCP_TOOL_NAMES.map((n) => [n, WEBMCP_TOOLS[n].pages]))).toEqual({
      get_facts: ["/", "/for-agents", "/business", "/verify"], simulate_policy: ["/", "/for-agents", "/business"], verify_payment_proof: ["/verify"], request_pilot: ["/business"] });

    // The December 2026 draft: natural-language properties apart, an AbortSignal to unregister; ready once settled.
    const tm = run(HOME_WEBMCP_JS, "toolManager");
    const t = tm.tool("simulate_policy").tool as { naturalLanguageProperties: Record<string, unknown> };
    expect(data(t.naturalLanguageProperties)).toMatchObject({ title: WEBMCP_TOOLS.simulate_policy.title, description: WEBMCP_TOOLS.simulate_policy.description });
    expect(data(t.naturalLanguageProperties.inputSchema)).toEqual(WEBMCP_TOOLS.simulate_policy.inputSchema);
    expect(data(t.naturalLanguageProperties.annotations)).toEqual({ readOnlyHint: true });
    expect(tm.tool("get_facts").opts).toHaveProperty("signal");
    expect(tm.waits).toHaveLength(1);
    // Chrome's lab builds and Cloudflare Browser Run: document.modelContext, flat.
    const dm = run(HOME_WEBMCP_JS, "document").tool("get_facts").tool;
    expect([dm.description, data(dm.inputSchema), data(dm.annotations)]).toEqual([WEBMCP_TOOLS.get_facts.description, WEBMCP_TOOLS.get_facts.inputSchema, { readOnlyHint: true }]);
    // Several shapes at once: one registration each, on the newest.
    const both = api("toolManager");
    const nav: Registered[] = [];
    runInNewContext(HOME_WEBMCP_JS, { window: both.window, navigator: { modelContext: { registerTool: (x: Registered) => nav.push(x) } }, document: {}, TextEncoder, AbortController });
    expect([both.got.length, nav.length]).toEqual([2, 0]);
    // The early preview read MCP content: the same data, as text and as structured content.
    const legacy = await run(HOME_WEBMCP_JS, "navigator").tool("get_facts").execute({ id: "version" }) as { content: { type: string; text: string }[]; structuredContent: unknown; isError: boolean };
    expect(legacy.content[0]!.type).toBe("text");
    expect(JSON.parse(legacy.content[0]!.text)).toEqual(data(legacy.structuredContent));
    expect(legacy.isError).toBe(false);
  });

  it("is part of each page's one script, under the page's own hash; /verify calls no server, Home only its own", async () => {
    const pages = buildPages() as Pages;
    for (const [path, js] of [["/", HOME_WEBMCP_JS], ["/for-agents", FOR_AGENTS_WEBMCP_JS], ["/business", BUSINESS_WEBMCP_JS], ["/verify", VERIFY_WEBMCP_JS]] as const) {
      const res = pageResponse(new Request(`https://x.test${path}`), pages)!;
      const html = await res.text(), csp = res.headers.get("content-security-policy") ?? "";
      const runs = scriptBlocks(html).filter((b) => b.startsWith("<script>"));
      expect({ path, n: runs.length }).toEqual({ path, n: 1 });
      const body = scriptBody(runs[0]!);
      expect({ path, has: body.includes(js) }).toEqual({ path, has: true });
      expect({ path, hashed: csp.includes(`script-src 'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`) }).toEqual({ path, hashed: true });
      // 21 Dec 2026: Home holds the live demo, which calls this site's own engine (/v1/...) and nothing else: exactly
      // 'self', where it was 'none' while the demo had its own page (/try). /verify still reaches nothing.
      if (path === "/" || path === "/verify") expect({ path, connect: /(?:^|; )connect-src ([^;]*)/.exec(csp)?.[1] }).toEqual({ path, connect: path === "/" ? "'self'" : "'none'" });
    }
    // No tool reaches the network, runs a string or writes markup.
    for (const js of [HOME_WEBMCP_JS, FOR_AGENTS_WEBMCP_JS, BUSINESS_WEBMCP_JS, VERIFY_WEBMCP_JS]) {
      expect(js).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*["'`]|localStorage|sessionStorage|indexedDB|cookie|\.submit\(|requestSubmit|\.click\(/);
      expect(js).not.toContain("</script");
    }
  });

  it("no WebMCP tool on Home calls the engine or can press Sign: both tools run with the page's demo and network in reach, and touch neither", async () => {
    const touched: string[] = [];
    const spy = (name: string): unknown => new Proxy(function () { /* called or read: noted */ }, { get: (_t, k) => { if (k === Symbol.toPrimitive || k === "then") return undefined; touched.push(`${name}.${String(k)}`); return spy(`${name}.${String(k)}`); }, apply: () => { touched.push(`${name}()`); return spy(`${name}()`); } });
    const got: Registered[] = [];
    // The page's document has the Sign button (#d-go) and its own fetch and credentials: every reach for them is noted.
    const document = new Proxy({ modelContext: { registerTool: (t: Registered) => got.push(t) } } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : spy(`document.${String(k)}`)) });
    const g: Record<string, unknown> = { document, window: { fetch: spy("fetch") }, navigator: { credentials: spy("navigator.credentials"), sendBeacon: spy("sendBeacon") }, fetch: spy("fetch"), XMLHttpRequest: spy("XMLHttpRequest"), location: spy("location"), dispatchEvent: spy("dispatchEvent"), TextEncoder, AbortController };
    runInNewContext(HOME_WEBMCP_JS, g);
    expect(got.map((t) => t.name)).toEqual(["get_facts", "simulate_policy"]);
    touched.length = 0;
    for (const t of got) for (const input of [{}, { amount_eur: "1850.00", payee: "known" }, { amount_eur: "1850.00", payee: "known", sign: "yes" }, { id: "version" }]) await t.execute(input);
    expect(touched).toEqual([]);
    // And none of them names what the demo signs with.
    expect(HOME_WEBMCP_JS).not.toMatch(/d-go|navigator\.credentials|\/v1\/|\.click\(/);
  });

  it("lists the tools on /for-agents, in their own words, and says what none of them does", () => {
    const html = forAgentsPage(), note = webMcpNoteHtml();
    // The page's flow sets an accent word in the heading; the list and the line under it are as written.
    expect(html).toContain('<section class="sk-sec" id="webmcp" aria-labelledby="webmcp-h">');
    expect(html).toContain(note.slice(note.indexOf('<ul class="fa-ep fa-wm card">')));
    expect(note).toContain("For AI agents in your browser");
    for (const n of WEBMCP_TOOL_NAMES) {
      expect(note).toContain(`<code>${n}</code>`);
      for (const p of WEBMCP_TOOLS[n].pages) expect(note).toContain(`<a href="${p}"><code>${p}</code></a>`);
    }
    expect(note).toContain("None of them approves, pays or signs, nor signs anyone up, and none sends anything to a server");
    expect(WEBMCP_PILOT_BUTTON).toBe(PILOT_APPLY);
  });
});

describe("get_facts", () => {
  it("returns /facts.json as the page was built with it, or one fact, and the links", async () => {
    const r = run(HOME_WEBMCP_JS, "document");
    const all = await r.call("get_facts", {});
    expect(all).toMatchObject({ ok: true, source: "https://purseragent.com/facts.json", test_money_only: true });
    // The page carries /facts.json without the award facts (Home has no award wording); /facts.json has them all.
    expect(all.facts).toEqual({ ...FACTS, facts: FACTS.facts.filter((f: { id: string }) => !f.id.startsWith("award")) });
    expect(JSON.stringify(all.facts)).not.toMatch(/Visa Award|Alta Award/);
    expect(all.links).toMatchObject({ facts_json: "https://purseragent.com/facts.json", verify: "https://purseragent.com/verify", pilot_request: "https://purseragent.com/business#pilot" });
    expect(await r.call("get_facts", undefined)).toEqual(all);
    const one = await r.call("get_facts", { id: "version" });
    expect([one.ok, one.version, one.fact]).toEqual([true, FACTS.version, FACTS.facts.find((f) => f.id === "version")]);
    expect(WEBMCP_TOOLS.get_facts.inputSchema).toMatchObject({ properties: { id: { enum: FACTS.facts.map((f) => f.id).filter((id) => !id.startsWith("award")) } }, additionalProperties: false });
  });

  it("refuses an unknown id, another field, or input that is not an object", async () => {
    const r = run(HOME_WEBMCP_JS, "document");
    for (const input of [{ id: "nope" }, { id: 7 }, { id: "version", also: 1 }, [1], 42, "not json", '{"id":"x"}']) {
      const a = await r.call("get_facts", input);
      expect({ input, ok: a.ok, error: typeof a.error }).toEqual({ input, ok: false, error: "string" });
    }
    expect(await r.call("get_facts", '{"id":"version"}')).toMatchObject({ ok: true, fact: { id: "version" } });
  });
});

describe("simulate_policy", () => {
  it("gives the server's answer, by the server's own code, and links the same question to GET /for-agents/simulate", async () => {
    const r = run(FOR_AGENTS_WEBMCP_JS, "toolManager");
    const cases: Partial<Record<keyof SimulateInput, string>>[] = [];
    for (const amount_eur of ["0", "0.01", "250.00", "250.01", "999.99", "1000.01", "1250.00", "9999.99", "10000.00", "10000.01", "123456789012.99"])
      for (const payee of ["known", "new", "changed_account", undefined])
        for (const extra of [{}, { first_payment: "yes" }, { alone_limit_eur: "1500" }, { alone_limit_eur: "100.5", first_payment: "yes" }, { emergency_stop: "on" }])
          cases.push({ amount_eur, ...(payee ? { payee } : {}), ...extra });
    expect(cases.length).toBeGreaterThan(200);
    for (const input of cases) {
      const a = await r.call("simulate_policy", input) as { ok: boolean; answer: unknown; same_as: string };
      const server = simulateFromQuery(new URLSearchParams(input as Record<string, string>));
      expect(server.status).toBe(200);
      expect({ input, answer: a.answer }).toEqual({ input, answer: data(server.body) });
      const asked = new URL(a.same_as);
      expect(asked.origin + asked.pathname).toBe("https://purseragent.com/for-agents/simulate");
      expect(simulateFromQuery(asked.searchParams).body).toEqual(server.body);
    }
    // A number for an amount is read as the same plain amount.
    expect((await r.call("simulate_policy", { amount_eur: 1250, payee: "new" })).answer).toEqual(data(simulatePayment({ amount_eur: "1250", payee: "new", first_payment: "no", emergency_stop: "off" })));
    expect(await r.call("simulate_policy", { amount_eur: "12000.00" })).toMatchObject({ ok: true, answer: { verdict: "two_people", nothing_paid: true, simulation: true } });
    // Its description says the same threshold the rules use.
    expect(WEBMCP_TOOLS.simulate_policy.description).toContain("two people above EUR 10,000;");
  });

  it("refuses what the server would refuse, with the reason, and computes nothing", async () => {
    const r = run(HOME_WEBMCP_JS, "document");
    for (const input of [{}, { amount_eur: "" }, { amount_eur: "1,250.00" }, { amount_eur: "12.345" }, { amount_eur: "-5" }, { amount_eur: "1e3" }, { amount_eur: -1 }, { amount_eur: Number.NaN },
      { amount_eur: "1234567890123" }, { amount_eur: "10", payee: "friend" }, { amount_eur: "10", first_payment: true }, { amount_eur: "10", emergency_stop: "maybe" },
      { amount_eur: "10", alone_limit_eur: "lots" }, { amount_eur: "10", approve: "yes" }, { amount_eur: "10", pay: true }, []]) {
      const a = await r.call("simulate_policy", input);
      expect({ input, ok: a.ok, answer: a.answer }).toEqual({ input, ok: false, answer: undefined });
      expect(String(a.error).length).toBeGreaterThan(5);
    }
    expect((await r.call("simulate_policy", { amount_eur: "10", approve: "yes" })).error).toContain('"approve" is not a field of this tool');
  });
});

describe("verify_payment_proof (on /verify, inside its script)", () => {
  /** /verify's own function, cut down to what the tool uses: the page's checks, its verdict words, its display. */
  function verifyPage(shape: Shape) {
    const shown: unknown[] = [];
    const js = `(function () { var D = { verdict: VERDICT }; function show(b, name) { SHOWN.push(name); } ${PROOF_VERIFY_JS}\n var verdictWords = ${verdictWords.toString()};\n ${VERIFY_WEBMCP_JS}\n})();`;
    const r = run(js, shape, { VERDICT: VERIFY_BUNDLE_VERDICT, SHOWN: shown, crypto: globalThis.crypto, TextDecoder, atob, btoa });
    return { ...r, shown };
  }

  it("checks a proof file's text in the browser: the paid and refused samples hold, one changed cent does not", async () => {
    const r = verifyPage("document");
    expect(r.got.map((g) => g.name)).toEqual(["verify_payment_proof", "get_facts"]);
    expect(data(r.tool("verify_payment_proof").tool.annotations)).toEqual({ readOnlyHint: true, untrustedContentHint: true });
    const paid = await r.call("verify_payment_proof", { bundle: SAMPLE("try-paid.json") });
    expect(paid).toMatchObject({ ok: true, valid: true, verdict: VERIFY_BUNDLE_VERDICT.valid, checked_in: "this browser, with WebCrypto; the file was sent to no server", terms: { decision: "paid" } });
    expect((paid.checks as { ok: boolean; unchecked: boolean }[]).every((c) => c.ok || c.unchecked)).toBe(true);
    const refused = await r.call("verify_payment_proof", { bundle: SAMPLE("try-refused.json") });
    expect(refused).toMatchObject({ ok: true, valid: true, verdict: VERIFY_BUNDLE_VERDICT.validRefused });
    const b = JSON.parse(SAMPLE("try-paid.json")) as { terms: { amount: string } };
    b.terms.amount = (Math.round(Number(b.terms.amount) * 100 + 1) / 100).toFixed(2);
    const changed = await r.call("verify_payment_proof", { bundle: JSON.stringify(b) });
    expect(changed).toMatchObject({ ok: true, valid: false, verdict: VERIFY_BUNDLE_VERDICT.invalid });
    // The page shows each result too, as it would a dropped file's.
    expect(r.shown).toEqual(["the file your AI agent passed", "the file your AI agent passed", "the file your AI agent passed"]);
  });

  it("refuses what is not a proof file's text before checking anything", async () => {
    const r = verifyPage("toolManager");
    for (const input of [{}, { bundle: 5 }, { bundle: { terms: {} } }, { bundle: "x" }, { bundle: "{nope" }, { bundle: "[1,2]" }, { bundle: "null" }, { bundle: "{}", extra: 1 },
      { bundle: `{"pad":"${"a".repeat(PROOF_BUNDLE_MAX_BYTES)}"}` }]) {
      const a = await r.call("verify_payment_proof", input);
      expect({ ok: a.ok, valid: a.valid }).toEqual({ ok: false, valid: undefined });
    }
    expect(r.shown).toEqual([]);
    // Without the page's checks (any page but /verify) the tool cannot be built at all.
    expect(() => webMcpJs({ tools: ["verify_payment_proof"] })).toThrow(/verify hook/);
  });
});

describe("request_pilot (on /business, after the form's own script)", () => {
  /** /business's form and the tool over stand-in elements; `click` is the person pressing "Request a pilot". */
  async function business(shape: Shape = "document") {
    const listeners: Record<string, ((e: unknown) => void)[]> = {};
    const fired: string[] = [];
    const field = (o: Record<string, unknown> = {}) => ({ value: "", hidden: false, dispatchEvent: (e: { type: string }) => { fired.push(e.type); for (const l of listeners[e.type] ?? []) l(e); return true; }, addEventListener: () => undefined, ...o });
    const fields: Record<string, ReturnType<typeof field>> = { name: field(), email: field(), phone: field(), residence: field(), comments: field(), signin: field(), website: field(), idempotency_key: field() };
    const btn = { disabled: false, focused: 0, focus() { this.focused++; } };
    const forbidden: string[] = [];
    const form = {
      hidden: false, elements: { namedItem: (n: string) => fields[n] ?? null }, querySelector: () => btn, classList: { add: () => undefined }, setAttribute: () => undefined, reportValidity: () => true,
      addEventListener: (t: string, f: (e: unknown) => void) => { (listeners[t] ??= []).push(f); },
      submit: () => forbidden.push("submit"), requestSubmit: () => forbidden.push("requestSubmit"), dispatchEvent: (e: { type: string }) => { forbidden.push(`dispatch:${e.type}`); return true; },
    };
    const pop = { shown: 0, showPopover() { this.shown++; }, matches: () => false, addEventListener: () => undefined, classList: { add: () => undefined } };
    const els: Record<string, unknown> = { "pilot-form": form, pilot: pop, "pilot-status": { hidden: true, textContent: "", className: "" } };
    const posts: { url: string; body: Record<string, unknown> }[] = [], asked: string[] = [];
    class Event { type: string; bubbles: boolean; constructor(t: string, i?: { bubbles?: boolean }) { this.type = t; this.bubbles = !!i?.bubbles; } }
    const r = run(`${PILOT_JS}\n${BUSINESS_WEBMCP_JS}`, shape, {
      document: { getElementById: (id: string) => els[id] ?? null }, Event, String, JSON, Array, Uint8Array, setTimeout, location: { search: "", hash: "" },
      window: { addEventListener: () => undefined }, addEventListener: () => undefined, crypto: { subtle: globalThis.crypto.subtle, getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } },
      fetch: (url: string, init?: { method?: string; body?: string }) => {
        asked.push(url);
        if (url === PILOT_REQUEST_PATH) posts.push({ url, body: JSON.parse(init?.body ?? "{}") as Record<string, unknown> });
        const answer = url === PILOT_REQUEST_PATH ? { reference: "PR-TESTREF01", message: "Received" } : url === PILOT_SIGNIN_PATH ? { providers: [] } : { challenge: null };
        return Promise.resolve({ ok: true, json: async () => answer });
      },
    });
    const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((res) => setTimeout(res, 0)); };
    await settle();
    const click = async () => { for (const l of listeners.submit ?? []) l({ preventDefault: () => undefined, isTrusted: true }); await settle(); };
    return { ...r, fields, btn, pop, els, posts, asked, forbidden, fired, click, settle };
  }

  it("fills in the name and work e-mail, opens the form, points at its button, and sends nothing", async () => {
    const b = await business();
    const keyBefore = b.fields.idempotency_key!.value;
    expect(keyBefore).toMatch(/^[0-9a-f]{32}$/);
    const a = await b.call("request_pilot", { name: "  Ada\nJansen ", email: " Ada@Northwind.example " });
    await b.settle();
    expect(a).toEqual({ ok: true, status: "waiting_for_the_person", sent: false, filled: { name: "Ada Jansen", email: "ada@northwind.example" },
      message: `The form on this page is filled in and open. Only the person can send it, by pressing "${PILOT_APPLY}"; this tool never sends it. Tell them to check it first.`, privacy: "https://purseragent.com/privacy" });
    expect([b.fields.name!.value, b.fields.email!.value]).toEqual(["Ada Jansen", "ada@northwind.example"]);
    expect([b.pop.shown, b.btn.focused]).toEqual([1, 1]);
    expect(b.els["pilot-status"]).toMatchObject({ hidden: false, textContent: WEBMCP_PILOT_FILLED });
    // As if typed: the form's own listener made a new request key (and counted a start); nothing was submitted or posted.
    expect(b.fired).toEqual(["input", "input"]);
    expect(b.fields.idempotency_key!.value).not.toBe(keyBefore);
    expect(b.forbidden).toEqual([]);
    expect(b.posts).toEqual([]);
    expect(b.asked).not.toContain(PILOT_REQUEST_PATH);
    expect(b.asked).toContain(PILOT_FUNNEL_PATH);
    expect(data(b.tool("request_pilot").tool.annotations)).toEqual({ readOnlyHint: false, consequentialHint: false });
  });

  it("sends only on the person's own click, through the form's submit, with the form's bot check and request key", async () => {
    const b = await business("toolManager");
    await b.call("request_pilot", { name: "Ada Jansen", email: "ada@northwind.example" });
    await b.settle();
    expect(b.posts).toEqual([]);
    await b.click();
    expect(b.posts).toHaveLength(1);
    expect(b.posts[0]!.body).toMatchObject({ name: "Ada Jansen", email: "ada@northwind.example", idempotency_key: b.fields.idempotency_key!.value, pow: "" });
    expect(b.asked).toContain(PILOT_CHALLENGE_PATH);
    expect(b.forbidden).toEqual([]);
    // Once sent (the form gives way to its received screen), the tool does not fill it in again.
    (b.els["pilot-form"] as { hidden: boolean }).hidden = true;
    expect(await b.call("request_pilot", { name: "Ada Jansen", email: "ada@northwind.example" })).toMatchObject({ ok: false });
  });

  it("refuses a missing or malformed name or e-mail, or any other field, and leaves the form as it was", async () => {
    const b = await business();
    for (const input of [{}, { name: "Ada" }, { email: "ada@northwind.example" }, { name: "", email: "ada@northwind.example" }, { name: "   ", email: "ada@northwind.example" },
      { name: "Ada", email: "not an e-mail" }, { name: "Ada", email: "ada@northwind" }, { name: "Ada", email: "<a@b.example>" }, { name: 7, email: "ada@northwind.example" },
      { name: "A".repeat(201), email: "ada@northwind.example" }, { name: "Ada", email: `${"a".repeat(250)}@b.example` },
      { name: "Ada", email: "ada@northwind.example", send: true }, { name: "Ada", email: "ada@northwind.example", comments: "hi" }, ["Ada", "ada@northwind.example"], "Ada"]) {
      const a = await b.call("request_pilot", input);
      expect({ input, ok: a.ok }).toEqual({ input, ok: false });
    }
    expect([b.fields.name!.value, b.fields.email!.value, b.pop.shown, b.btn.focused, b.fired.length]).toEqual(["", "", 0, 0, 0]);
    expect(b.posts).toEqual([]);
  });
});
