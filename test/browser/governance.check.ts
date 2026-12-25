// Governance in the portal (22 Dec 2026), in Chromium: a made-up company (Northwind Outdoor, test money) signed in as its
// owner, at 1440 and 390 px, light and dark. Each page: drawn, no sideways scroll, axe finds no serious or critical
// violation, no console error; a picture of each.
// npx tsx test/browser/governance.check.ts [screenshot dir] [axe.min.js]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { EN, NL } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { addPerson, cloudAssertion, ORIGIN as TEST_ORIGIN, RP as TEST_RP, stepUpHeaders, testCloud } from "../support/cloud.js";
import { accessReviewChallengeOf } from "../../src/lib/challengeDomain.js";
import { runMonthlyDigests } from "../../cloud/src/monthlyDigest.js";

const shots = process.argv[2] ?? "";
const AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const quiet = console.log; console.error = () => {}; console.warn = () => {};
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) quiet(...a); };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("northwind-gov");
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor', language = 'en' WHERE id = ?", [t.id]);
const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
ok(up.status === 200, "an invoice is read");
ok((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: t.session })).status === 200, "its payment is filed");
// And one the checks hold: its supplier is not on file. The one above waits for a signature, which the month says apart from held.
ok((await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "zeeland.pdf", mime: "application/pdf", base64: (await pdfOf(NL)).toString("base64") } })).status === 200, "a second invoice is read, and held");
ok((await c.req("POST", "/v1/engine/sync", { key: t.session })).status === 200, "the read model is fed");
await addPerson(c, "northwind-gov", t.session, "viewer", "Vera de Vries");
const h = await stepUpHeaders(c, t.session, t.ownerPasskey);
await addPerson(c, "northwind-gov", t.session, "cfo", "Clara Jansen");
await c.req("POST", "/v1/keys", { key: t.session, headers: h, body: { name: "Accounting export", scopes: ["read"] } });
await c.req("POST", "/v1/claude/connectors", { key: t.session, headers: h, body: { name: "Claude (finance team)", propose: false } });
const fp = (await c.req("GET", "/v1/access-review", { key: t.session, headers: h })).json.fingerprint as string;
ok((await c.req("POST", "/v1/engine/supplier-contacts", { key: t.session, headers: h, body: { vendor: "Bergtex Textil GmbH", kind: "email", value: "anna.weber@bergtex.test", source: "contract", source_ref: "Framework agreement 2026" } })).status === 201, "a supplier's contact person is on file");
const rc = await c.req("POST", "/v1/access-review/challenge", { key: t.session, body: { fingerprint: fp } });
const so = await c.req("POST", "/v1/access-review/sign-off", { key: t.session, body: { challenge_id: rc.json.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, await accessReviewChallengeOf(rc.json.statement as string)) } });
ok(so.status === 200, `the owner signed the access review off with a passkey over the list (${so.status})`);
// A month of made-up payments for the digest (the read model's rows as the engine's sync writes them; test money).
const row = async (id: string, vendor: string, status: string, at: string, r: Record<string, unknown>) => c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?, 1, ?, ?)",
  [t.id, id, vendor, `INV-${id.slice(3)}`, at.slice(0, 10), String(r.amount), status, "a".repeat(64), at, at, JSON.stringify({ id, vendor, rationale: r }), "b".repeat(64)]);
const day0 = new Date().toISOString().slice(0, 8);
await row("AP-0101", "Paperclip BV", "paid", `${day0}02T09:00:00.000Z`, { outcome: "executed", amount: "120.50", currency: "EUR", payee: "Paperclip BV", rule: { by_code: true }, approval: { by: "Purser's code", method: "policy", at: `${day0}02T09:00:00.000Z` } });
await row("AP-0102", "Hollands Hout", "paid", `${day0}03T11:00:00.000Z`, { outcome: "executed", amount: "2400.00", currency: "EUR", payee: "Hollands Hout", rule: { by_code: false }, approval: { by: "Clara Jansen", method: "passkey", at: `${day0}03T10:58:00.000Z` } });
await row("AP-0103", "Unknown Trading Ltd", "held", `${day0}04T15:00:00.000Z`, { outcome: "refused", amount: "990.00", currency: "EUR", payee: "Unknown Trading Ltd", refused: "the bank account changed since the last payment" });
// Two agents' runs, and one model change (the engine's audit rows, as its sync writes them).
let aseq = 100000;
const arun = (ts: string, event: string, actor: string, payload: Record<string, unknown>) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [t.id, ++aseq, ts, actor, event, "task", JSON.stringify(payload), "0".repeat(64), "1".repeat(64)]);
await arun(`${day0}01T09:00:00.000Z`, "agent.run", "payer", { agent: "payer", model: "claude-sonnet-4-5" });
await arun(`${day0}05T09:00:00.000Z`, "agent.run", "payer", { agent: "payer", model: "claude-opus-4-1" });
await arun(`${day0}05T10:00:00.000Z`, "claude.read", "reader", { model: "claude-haiku-4-5" });
const nextMonth = new Date(); nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 2);
ok((await runMonthlyDigests({ sql: c.env.sql }, nextMonth)) >= 1, "this month's digest is kept");
const PORT = 9500 + Math.floor(Math.random() * 300), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const ch: Buffer[] = [];
  for await (const x of req) ch.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(ch.length ? { body: Buffer.concat(ch) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));

/** The pages: where, what to wait for, what must be there, and the part to picture at 1440. */
const PAGES: { name: string; hash: string; wait: string; check: (p: Page) => Promise<[boolean, string][]> }[] = [
  { name: "why", hash: "#/invoices/AP-0001", wait: ".inv-rest", check: async (p) => {
    await p.click("details.inv-rest > summary"); await p.waitForSelector(".why-dossier:not([hidden]) dl");
    const keys = await p.$$eval(".why-dossier dt", (xs) => xs.map((x) => x.textContent));
    return [[keys.join("|") === "What was read|What the checks found|Which rule applied|Who signed|What happened", `five lines (${keys.join(", ")})`],
      [(await p.locator(".why-dossier button").allTextContents()).join("|").includes("The full file (PDF)"), "the full file behind one button"]];
  } },
  { name: "access", hash: "#/records", wait: ".rec-rows li.rec-row", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent));
    return [[heads.join("|") === "People|API keys|Outside agents|For your auditor", `people, keys, outside agents (${heads.join(", ")})`],
      [/^Signed off on /.test((await p.locator(".rec-state").textContent()) ?? ""), "the last sign-off said"],
      [(await p.locator("#rec-sign.linkish").textContent()) === "Sign off again", "signed and unchanged: a quiet Sign off again"],
      [await sameLine(p), "the state stays on the first line, at the right"],
      [(await p.locator("#view .pill").count()) === 0, "no pills"]];
  } },
  { name: "monthly", hash: "#/records/monthly", wait: ".rec-month", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent));
    return [[!heads.includes("Paid") && heads.includes("Held, still open") && heads.includes("Kept monthly reports"), `held and kept; nothing was paid, so no empty Paid list (${heads.join(", ")})`],
      [(await p.locator("#rec-mail").count()) === 0 && /sends no e-mail yet/.test((await p.locator(".rec-state").first().textContent()) ?? ""), "no mail on this cloud: said, and no switch"],
      [await sameLine(p), "the amount stays on the first line, at the right"],
      [(await p.locator("#crumbs b").textContent()) === "Monthly report", "the line on top names the tab in words"],
      [(await p.locator("#view .pill").count()) === 0, "no pills"]];
  } },
  { name: "data", hash: "#/records/data", wait: ".rec-rows li.rec-row", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent));
    return [[heads.join("|") === "Suppliers' contact persons|Who processes it|How it is encrypted|How long it stays|What an erasure never touches", `who, how long, what stays (${heads.join(", ")})`],
      [(await p.locator("#rec-mine").count()) === 1, "anyone downloads their own data"],
      [/anna\.weber@bergtex\.test/.test((await p.locator(".rec-rows").first().textContent()) ?? ""), "an owner sees the suppliers' contact persons, with their data and erasure"],
      [/No legal hold is set\./.test((await p.locator(".rec-sum").textContent()) ?? ""), "the owner reads whether a legal hold is set"],
      [(await p.locator("#crumbs b").textContent()) === "Your data", "the line on top says Your data"]];
  } },
  { name: "models", hash: "#/agents", wait: ".rec-models:not([hidden]) li.rec-row", check: async (p) => {
    const rows = await p.$$eval(".rec-models li.rec-row", (ls) => ls.map((l) => l.textContent));
    return [[rows.length >= 2 && rows.some((r) => /claude-opus-4-1/.test(r ?? "") && /before: claude-sonnet-4-5/.test(r ?? "")), "each agent's model now, and the one before"]];
  } },
];
/** The first row's name and what stands beside it share a line, on a phone too. */
async function sameLine(p: Page): Promise<boolean> {
  return p.$eval("li.rec-row", (li) => { const n = li.querySelector(".rec-name")!.getBoundingClientRect(), s = li.querySelector(".rec-said")!.getBoundingClientRect(); return Math.abs(n.top - s.top) < 12 && s.left > n.left; });
}
const only = (process.env.GOV_PAGES ?? "").split(",").filter(Boolean);

const browser = await chromium.launch();
for (const pg of PAGES.filter((x) => !only.length || only.includes(x.name))) for (const scheme of ["light", "dark"] as const) for (const width of [1440, 390]) {
  const tag = `${pg.name}-${width}-${scheme}`;
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: scheme, isMobile: width < 600, hasTouch: width < 600, ...(AXE ? { bypassCSP: true } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|pdfjs\.mjs/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${ORIGIN}/`);
  // A fresh passkey check, as the owner just gave one (the access list is shown after it): the step-up token in the session.
  const served = c.env.origin, rp = c.env.rpId; c.env.origin = TEST_ORIGIN; c.env.rpId = TEST_RP;
  const up = (await stepUpHeaders(c, t.session, t.ownerPasskey))["x-purser-step-up"];
  c.env.origin = served; c.env.rpId = rp;
  await page.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "northwind-gov", up: { token: up, exp: Date.now() + 240_000 } });
  await page.goto(`${ORIGIN}/${pg.hash}`);
  await page.reload();
  const drawn = await page.waitForSelector(pg.wait, { timeout: 25_000 }).then(() => true, () => false);
  ok(drawn, `${tag}: drawn (${pg.wait})`);
  await page.waitForTimeout(500);
  if (drawn) for (const [cond, what] of await pg.check(page)) ok(cond, `${tag}: ${what}`);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(scroll <= 0, `${tag}: no sideways scroll (${scroll})`);
  if (AXE) {
    await page.evaluate(AXE);
    const r = await page.evaluate(`axe.run(document.getElementById("view"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] })`) as { violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] };
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    ok(!bad.length, `${tag}: axe finds no serious or critical violation${bad.length ? `: ${bad.map((v) => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(", ")}`).join("; ")}` : ""}`);
  }
  ok(!errors.length, `${tag}: no console errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  if (shots) {
    const part = pg.name === "why" ? page.locator(".why-dossier") : pg.name === "models" ? page.locator(".rec-models") : null;
    if (part && width === 1440 && await part.count()) { await part.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); }
    await page.screenshot({ path: join(shots, `${tag}.png`) });
    if (part && await part.count()) await part.screenshot({ path: join(shots, `${tag}-card.png`) });
  }
  await ctx.close();
}
await browser.close();
server.close(); c.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
