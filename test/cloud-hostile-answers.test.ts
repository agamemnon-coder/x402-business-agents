// Every route of Purser Cloud at once, read from the route table itself, so a new route is held to it too: with hostile
// texts in the books, each GET answers with the headers that keep a browser from running, framing, guessing, sharing or
// storing it; a redirect stays on this site; a sheet has no cell a spreadsheet would run; and a request that changes
// something and says it comes from another site is refused before the route is looked at.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { addPerson, ADMIN_TOKEN, ORIGIN, stepUpHeaders, testCloud, type TestCloud } from "./support/cloud.js";

process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
const TEXTS = [`=HYPERLINK("https://evil.example","x")`, `+1+cmd|'/c calc'!A0`, `-2+3`, `@SUM(1)`, `"><svg onload=alert(1)>`, `</script><script>alert(1)</script>`];
/** The operator's probe of partner hosts asks the network, which a test never does. */
const OUTSIDE = "/v1/admin/tls-probe";
const ids: Record<string, string[]> = {};
let c: TestCloud, key = "";
const seen: { route: string; url: string; res: Response; text: string }[] = [];

/** The cells of a CSV text (RFC 4180, comma or semicolon). */
function cells(text: string): string[] {
  const sep = (text.split("\n", 1)[0]!.match(/;/g) ?? []).length > (text.split("\n", 1)[0]!.match(/,/g) ?? []).length ? ";" : ",";
  const out: string[] = []; let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === sep || ch === "\n") { out.push(cell.replace(/\r$/, "")); cell = ""; }
    else cell += ch;
  }
  return [...out, cell];
}
/** Every id-like value of an answer, so the routes with an id in the path are read with real ones. */
function collect(v: unknown): void {
  if (Array.isArray(v)) { v.forEach(collect); return; }
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v)) { if (typeof x === "string" && /^(id|.*_id|ref|path|key)$/.test(k) && x.length < 200) (ids[k] ??= []).push(x); else collect(x); }
}

beforeAll(async () => {
  c = testCloud({ engine: true });
  c.clock.now = new Date("2026-11-20T10:00:00Z");
  const t = await c.tenant("northwind");
  key = t.session;
  await c.req("POST", "/v1/company", { key, headers: await stepUpHeaders(c, key, t.ownerPasskey), body: { name: `Northwind ${TEXTS[4]}` } });
  const ubl = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8"), esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  for (const [i, x] of TEXTS.entries()) {
    const xml = ubl.replaceAll("Bergtex Textil GmbH", esc(`${x} ${i}`)).replaceAll("BTX-2026-PE-001", esc(`${x.slice(0, 40)} ${i}26`)).replace("Rain shells", esc(x)).replace("Thank you for your order.", esc(x)).replaceAll("DE123456789", `DE12345672${i}`);
    await c.req("POST", "/v1/engine/documents", { key, body: { filename: `${x}.xml`, mime: "application/xml", base64: Buffer.from(xml).toString("base64") } });
  }
  await c.req("POST", "/v1/feedback", { key, headers: await stepUpHeaders(c, key, t.ownerPasskey), body: { text: TEXTS[0]! } });
  for (const x of TEXTS.slice(0, 4)) await addPerson(c, "northwind", key, "viewer", x);
  // The routes without an id first, for the ids; then the ones with an id, each with up to three real ones and one made up.
  const gets = ROUTES.filter((r) => r.method === "GET" && r.path !== OUTSIDE).sort((a, b) => Number(a.path.includes("{")) - Number(b.path.includes("{")));
  // Each request from an address of its own: failed sign-ins are counted per address.
  let n = 0, up = await stepUpHeaders(c, key, t.ownerPasskey);
  for (const [k, r] of gets.entries()) {
    if (k % 40 === 39) up = await stepUpHeaders(c, key, t.ownerPasskey);
    const all = [...new Set(Object.values(ids).flat())];
    const word = r.path.split("/{")[0]!.split("/").pop()!;
    const real = word === "invoices" || word === "proposals" ? all.filter((x) => (word === "invoices" ? /^AP-/ : /^P-/).test(x)).slice(0, 3) : all.filter((x) => !/^(AP|P)-/.test(x)).slice(0, 2);
    const urls = r.path === "/v1/export/csv/{format}/{kind}" ? ["xero/bills", "quickbooks/bills", "exact/bills", "xero/journals", "exact/journals"].map((x) => `/v1/export/csv/${x}`) : r.path.includes("{") ? [...real, `none"><svg onload=1>`, "=1+1"].map((x) => r.path.replace(/\{[^}]+\}/g, encodeURIComponent(x))) : [r.path, `${r.path}?next=https%3A%2F%2Fevil.example&return=%2F%2Fevil.example&redirect_uri=https%3A%2F%2Fevil.example%2F&state=%2F%5Cevil.example&format=html`];
    for (const url of urls) for (const auth of r.need === "public" ? [null] : r.need === "platform" ? [ADMIN_TOKEN] : [key, null]) {
      c.clock.now = new Date(c.clock.now.getTime() + 400);
      const res = await c.fetch(`${ORIGIN}${url}`, { headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...(auth === key ? up : {}), origin: "https://evil.example", "cf-connecting-ip": `198.51.${++n >> 8}.${n & 255}` }, redirect: "manual" });
      const text = await res.clone().text();
      if (auth === key && (res.headers.get("content-type") ?? "").includes("json")) { try { collect(JSON.parse(text)); } catch { /* not JSON */ } }
      seen.push({ route: `GET ${r.path}`, url, res, text });
    }
  }
}, 300_000);
afterAll(() => c.close());

/** Which answers break a rule, as "route: what", at most twenty of them. */
const faults = (f: (s: (typeof seen)[number]) => string | null) => [...new Set(seen.flatMap((s) => { const w = f(s); return w ? [`${s.route} ${s.res.status}: ${w}`] : []; }))].slice(0, 20);
const type = (s: (typeof seen)[number]) => s.res.headers.get("content-type") ?? "";

describe("every GET route of the table, with hostile texts in the books", () => {
  it("was read: each route, most of them answering 200", () => {
    expect(new Set(seen.map((s) => s.route)).size).toBe(ROUTES.filter((r) => r.method === "GET").length - 1);
    expect(seen.filter((s) => s.res.status === 200).length).toBeGreaterThan(80);
    expect(faults((s) => (s.res.status >= 500 && s.res.status !== 503 ? "a failure" : null))).toEqual([]);
  });
  it("never guessed, never framed, no address sent on", () => {
    expect(faults((s) => (s.res.headers.get("x-content-type-options") !== "nosniff" ? "nosniff" : null))).toEqual([]);
    expect(faults((s) => (!/frame-ancestors 'none'/.test(s.res.headers.get("content-security-policy") ?? "") && s.res.headers.get("x-frame-options") !== "DENY" ? "framing" : null))).toEqual([]);
    expect(faults((s) => (!["no-referrer", "same-origin"].includes(s.res.headers.get("referrer-policy") ?? "") ? "referrer" : null))).toEqual([]);
  });
  it("a document a browser would show runs nothing by keyword; anything else is not a document", () => {
    expect(faults((s) => (/html|svg|xml/.test(type(s)) && s.route !== "GET /favicon.svg" && !/(^|; )default-src 'none'/.test(s.res.headers.get("content-security-policy") ?? "") ? type(s) : null))).toEqual([]);
    expect(faults((s) => (/'unsafe-(inline|eval)'/.test((s.res.headers.get("content-security-policy") ?? "").replace(/style-src [^;]*/, "")) ? "unsafe" : null))).toEqual([]);
    expect(faults((s) => (/html/.test(type(s)) && /<svg onload|<script>alert/.test(s.text) ? "a text became markup" : null))).toEqual([]);
  });
  it("what needs a session is never stored, and no other site may read it", () => {
    const open = new Set(ROUTES.filter((r) => r.need === "public").map((r) => `GET ${r.path}`));
    expect(faults((s) => (!open.has(s.route) && !/no-store/.test(s.res.headers.get("cache-control") ?? "") ? "stored" : null))).toEqual([]);
    expect(faults((s) => (!open.has(s.route) && s.res.headers.has("access-control-allow-origin") ? "shared" : null))).toEqual([]);
    expect(faults((s) => (s.res.headers.has("access-control-allow-credentials") ? "credentials" : null))).toEqual([]);
  });
  it("a redirect stays on this site, wherever the address says to go", () => {
    expect(faults((s) => { const l = s.res.headers.get("location"); return l && new URL(l, ORIGIN).origin !== ORIGIN ? l : null; })).toEqual([]);
  });
  it("no cell of a sheet starts as a formula", () => {
    const sheets = seen.filter((s) => s.res.status === 200 && /text\/csv/.test(type(s)));
    expect(sheets.length).toBeGreaterThan(5);
    expect(sheets.some((s) => s.text.includes("HYPERLINK"))).toBe(true);
    expect(faults((s) => { if (!sheets.includes(s)) return null; const bad = cells(s.text).find((x) => /^[=+@\t\r]/.test(x) || (/^-/.test(x) && !/^-\d+(\.\d+)?$/.test(x))); return bad ? bad.slice(0, 80) : null; })).toEqual([]);
  });
});

describe("a request from another site", () => {
  const ANY_ORIGIN = ["POST /oauth/authorize", "POST /oauth/register", "POST /oauth/token", "POST /v1/auth/oidc/apple/callback"];
  it("that changes something is refused on every route, with a session or not; only the ones that hold none answer", async () => {
    const answered = new Set<string>();
    for (const r of ROUTES.filter((x) => x.method !== "GET")) for (const origin of ["https://evil.example", "null", `${ORIGIN}.evil.example`, ORIGIN.replace("https:", "http:")]) {
      const res = await c.fetch(`${ORIGIN}${r.path.replace(/\{[^}]+\}/g, "x")}`, { method: r.method, headers: { origin, authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}" });
      if (!(res.status === 403 && (await res.text()).includes("another site"))) answered.add(`${r.method} ${r.path}`);
    }
    expect([...answered].sort()).toEqual(ANY_ORIGIN);
  });
});
