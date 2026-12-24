// Hostile names and texts in Chromium, on this machine only: every field a supplier, a guest of a chat or a low role can
// fill holds script, markup, template tokens, javascript: addresses and formulas; then every page of the console, the
// CFO's approval screen and the public pages are opened at laptop and phone width. It checks that nothing of it ran
// (a function the texts call, the browser's own policy reports, a scan of the page for elements no page makes), that the
// texts are on the pages as text, and that no page asked another host for anything. No server: Chromium's requests are
// answered by the cloud's own handler.
// Run: npx tsx test/browser/hostile.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium, type BrowserContext, type Page } from "playwright";
import { fileMail } from "../../cloud/src/edge/inbox.js";
import { receiveEmail } from "../../cloud/src/mail.js";
import { useCloudPqSecret } from "../../cloud/src/pqSigning.js";
import { passportChallenge, signSpend, type PassportBody } from "../../src/agentpass/passport.js";
import { compositeSigner } from "../../src/crypto/compositeSig.js";
import { emlWith } from "../fakes/pdf.js";
import { addPerson, cloudAssertion, ORIGIN, RP, stepUpHeaders, testCloud, type TestPerson } from "../support/cloud.js";

process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

/** Each calls pwned(n) in another context: markup, an attribute, the end of a script, a template, an address, a formula. */
const TEXTS = [
  `"><img src=x onerror=pwned(1)>`,
  `<svg/onload=pwned(2)>`,
  `</script><script>pwned(3)</script>`,
  `'-pwned(4)-'\`;\${pwned(4)}`,
  `{{constructor.constructor('pwned(5)')()}}`,
  `javascript:pwned(6)//`,
  `=HYPERLINK("javascript:pwned(7)","x")`,
  `<iframe srcdoc="<script>parent.pwned(8)</script>">`,
];
const T = (i: number, max = 200) => TEXTS[i % TEXTS.length]!.slice(0, max);

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("northwind"), key = t.session;
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
await c.req("POST", "/v1/engine/samples/clean", { key });
const up = async () => stepUpHeaders(c, key, t.ownerPasskey);
const put = async (what: string, method: string, path: string, body: unknown, who = key) => {
  const r = await c.req(method, path, { key: who, body, headers: who === key ? await up() : {} });
  if (r.status >= 300) console.log(`      (${what}: ${r.status} ${JSON.stringify(r.json).slice(0, 160)})`);
  return r;
};
// The company, its people, keys, connections, notes and lists.
await put("company name", "POST", "/v1/company", { name: `Northwind ${T(0)}` });
const people: TestPerson[] = [];
for (const [i, role] of (["cfo", "accountant", "viewer", "clerk"] as const).entries()) people.push(await addPerson(c, "northwind", key, role, `${role} ${T(i)}`));
for (let i = 0; i < 4; i++) await put("key name", "POST", "/v1/keys", { name: T(i, 80), scopes: ["read"] });
await put("connector", "POST", "/v1/claude/connectors", { name: T(1, 60) });
for (let i = 0; i < 4; i++) await put("feedback", "POST", "/v1/feedback", { text: T(i) });
await put("supplier list", "POST", "/v1/suppliers/import", { csv: `name,iban,country\n${TEXTS.map((x, i) => `"${`S${i} ${x}`.replaceAll('"', '""')}",${3000 + i},NL`).join("\n")}` });
await put("payments file", "POST", "/v1/shadow/import", { csv: `invoice_no,amount,date\n${TEXTS.map((x, i) => `"${`N${i} ${x}`.replaceAll('"', '""')}",10.00,2026-11-0${i + 1}`).join("\n")}` });
await put("contact", "POST", "/v1/engine/supplier-contacts", { vendor: `S0 ${T(0)}`, kind: "phone", value: "+31201234567", source: "contract", source_ref: T(1, 120) });
// Invoices as a supplier sends them: e-invoices whose every free text is hostile, and one typed.
const ubl = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8"), esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const iban = (bban: string) => { let m = 0; for (const ch of `${bban}131400`) m = (m * 10 + Number(ch)) % 97; return `DE${String(98 - m).padStart(2, "0")}${bban}`; };
const ids: string[] = [], proposals: string[] = [];
for (const [i, x] of TEXTS.entries()) {
  const xml = ubl.replaceAll("Bergtex Textil GmbH", esc(`V${i} ${x}`)).replace("Thank you for your order.", esc(x)).replace("Rain shells", esc(x)).replace("Lot 2026-W46", esc(x)).replace("Freight", esc(x)).replace("30 days net", esc(x)).replace("PO-4471", esc(x))
    .replaceAll("DE89370400440532013000", iban(`3704004405320130${20 + i}`)).replaceAll("BTX-2026-PE-001", esc(`R${i}-26 ${x}`.slice(0, 60))).replaceAll("DE123456789", `DE12345672${i}`);
  const r = await put(`e-invoice ${i}`, "POST", "/v1/engine/documents", { filename: `${T(i, 60)}.xml`, mime: "application/xml", base64: Buffer.from(xml).toString("base64") });
  const inv = r.json.invoice as { id: string; status: string } | undefined;
  if (!inv) continue;
  ids.push(inv.id);
  await put("note", "POST", `/v1/engine/invoices/${inv.id}/notes`, { text: x });
  if (inv.status === "needs_vendor") {
    const p = await put("new supplier", "POST", `/v1/engine/invoices/${inv.id}/supplier`, { how: `called them on our own number ${x}`.slice(0, 300), street: T(i, 120), city: T(i + 1, 80), postcode: T(i, 20) });
    if (p.json.proposal) proposals.push((p.json.proposal as { id: string }).id);
  }
}
ok(ids.length === TEXTS.length && proposals.length > 0, `the hostile texts are in: ${ids.length} invoices, ${proposals.length} new payees wait for the CFO`);

// Mails from anyone, the subject, the sender, the file's name and the text all hostile.
for (const [i, x] of TEXTS.entries()) {
  const raw = Buffer.from(emlWith(Buffer.from("%PDF-1.4 x"), `${x.replace(/["\\]/g, "'")}.pdf`, x).toString("utf8").replace("Subject: Invoice", `Subject: ${x}`).replace("From: Accounts <accounts@supplier.example>", `From: "${x.replace(/["\\<>]/g, "'")}" <a${i}@supplier.example>`));
  const got = await receiveEmail(c.env.sql, c.env.blobs, { from: `a${i}@supplier.example`, to: `northwind@in.${RP}`, raw: new Uint8Array(raw), rawSize: raw.length, setReject: () => undefined }, { domain: `in.${RP}`, now: c.clock.now });
  if (got.id) await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: t.id, mail_id: got.id }, 1); else console.log(`      (mail ${i}: ${JSON.stringify(got)})`);
}
// An agent whose name is hostile, its passport signed by the CFO, and its asks over the limit with hostile payees.
useCloudPqSecret("hostile-texts-check-not-a-real-secret-0123456789");
{
  const cfo = people[0]!, agent = compositeSigner(new Uint8Array(32).fill(7)), agent_key = { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 };
  const d = await put("passport", "POST", "/v1/agents/passports/draft", { agent_id: "sourcing", agent_name: T(0, 120), agent_key, currency: "EUR", per_payment_cents: 100, per_day_cents: 100, per_month_cents: 100, valid_days: 30, credential_id: cfo.passkey.credential_id }, cfo.session);
  const sha = d.json.sha256 as string;
  await put("passport", "POST", "/v1/agents/passports", { body: d.json.body as PassportBody, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) }, cfo.session);
  let waiting = 0;
  for (const payee of TEXTS) {
    const s = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), payee, amount_cents: 60_000, currency: "EUR", at: c.clock.now.toISOString() }, agent);
    const r = await c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: sha, request: s.request, signature: s.signature, charge: { payee, amount_cents: 60_000, currency: "EUR" } } });
    if (r.json.ask_status === "waiting") waiting++;
  }
  ok(waiting === TEXTS.length, `${waiting} asks of an agent with hostile payees wait for the CFO`);
}
// Programs that call themselves something hostile, on the page where a person connects one.
const consents: string[] = [];
for (const x of TEXTS) {
  const r = await c.req("POST", "/oauth/register", { body: { client_name: x.slice(0, 80), redirect_uris: ["https://client.example/cb?x=%22%3E%3Cimg"], token_endpoint_auth_method: "none" } });
  if (r.status === 201) consents.push(`/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: String(r.json.client_id), redirect_uri: "https://client.example/cb?x=%22%3E%3Cimg", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", state: x })}`);
}
const PUBLIC = ["/#/sign-in", "/#/start", "/#/sign-up", "/#/platform", "/ask", "/ask?embed=1", "/connect-ai", "/api", "/privacy", "/offline", "/pdfview", "/pilot", "/tools/admin-passkey", "/no-such-page"];

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ran: string[] = [], reports: string[] = [], errors: string[] = [], other: string[] = [];
async function open(o: { width: number; session: string | null }): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: 900 }, locale: "en-GB", serviceWorkers: "block" });
  await ctx.exposeFunction("pwned", (n: unknown) => { ran.push(String(n)); });
  await ctx.exposeFunction("cspSaid", (s: string) => { reports.push(s); });
  await ctx.route("**/*", async (route) => {
    const r = route.request();
    if (!r.url().startsWith(`${ORIGIN}/`)) { other.push(r.url()); return route.abort(); }
    const res = await c.fetch(r.url(), { method: r.method(), headers: r.headers(), ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  await ctx.addInitScript((s) => {
    try { if (s) sessionStorage.setItem("purser.cloud.session", s); localStorage.setItem("purser.cloud.language", "en"); } catch { /* a frame without storage */ }
    document.addEventListener("securitypolicyviolation", (e) => { void (window as unknown as { cspSaid(x: string): void }).cspSaid(`${location.pathname}${location.hash}: ${e.violatedDirective} ${e.blockedURI} ${e.sample}`); });
  }, o.session ? JSON.stringify({ token: o.session, exp: Date.now() + 14 * 60_000, slug: "northwind" }) : null);
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`)));
  return ctx;
}
/** What the texts would leave in a page if one were read as markup or an address: none of it is made by any page. */
const planted = (page: Page) => page.evaluate(() => [...document.querySelectorAll("*")].filter((e) =>
  [...e.attributes].some((a) => /^on/i.test(a.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*(javascript|vbscript):|^x$/i.test(a.value)) || a.name === "srcdoc")).map((e) => e.outerHTML.slice(0, 160)));

const HASHES = ["overview", "invoices", "transactions", "suppliers", "cash", "receivables", "books", "agents", "passports", "tokenisation", "security", "register", "pq", "records", "connections", "connections/connect", "connections/claude", "connections/chat", "connections/alerts", "connections/webhook", "settings", "security-settings", "company", "shadow", "sandbox", "callbacks", "archive", "exit", "onboarding", "airwallex", "whats-new", "platform", "claude", "welcome", "pilot"];
let pages = 0, shown = 0;
for (const width of [1366, 390]) {
  const ctx = await open({ width, session: key });
  const visit = async (path: string, name: string) => {
    // A page of its own each time: nothing of the last one stays, and the browser's memory stays small.
    const page = await ctx.newPage();
    await page.goto(`${ORIGIN}${path}`);
    await page.waitForLoadState("networkidle"); await page.waitForTimeout(150);
    for (const d of await page.$$("details:not([open]) > summary")) await d.click({ timeout: 500 }).catch(() => undefined);
    const found = await planted(page);
    if (found.length) ok(false, `${width} ${name}: elements from a text: ${found.join(" | ")}`);
    if (/pwned\(/.test(await page.evaluate(() => document.body.innerText))) shown++;
    pages++;
    if (shots) await page.screenshot({ path: join(shots, `${name.replace(/[^\w-]+/g, "_")}-${width}.png`), fullPage: true });
    await page.close();
  };
  for (const h of HASHES) await visit(`/#/${h}`, h);
  for (const id of ids) await visit(`/#/invoices/${id}`, `invoice ${id}`);
  const first = await ctx.newPage();
  await first.goto(`${ORIGIN}/#/suppliers`); await first.waitForLoadState("networkidle");
  const suppliers = (await first.$$eval("a[href^='#/suppliers/']", (l) => l.map((a) => a.getAttribute("href")!))).slice(0, 12);
  await first.close();
  for (const h of suppliers) await visit(`/${h}`, "supplier page");
  for (const p of proposals) await visit(`/approve/${p}`, `approve ${p}`);
  for (const [i, u] of consents.entries()) await visit(u, `connect a program ${i}`);
  for (const u of PUBLIC) for (const x of [T(0), T(5)]) await visit(u.startsWith("/#") ? `${u}?q=${encodeURIComponent(x)}` : `${u}${u.includes("?") ? "&" : "?"}q=${encodeURIComponent(x)}&next=${encodeURIComponent(x)}`, `public ${u}`);
  await ctx.close();
}
ok(consents.length === TEXTS.length, `${consents.length} programs with hostile names ask to connect`);
ok(shown > 40, `the texts are on the pages, as text (${shown} of ${pages} page views)`);
ok(ran.length === 0, `none of them ran${ran.length ? `: ${ran.join()}` : ""}`);
ok(reports.length === 0, `the browser's policy had nothing to stop${reports.length ? `: ${[...new Set(reports)].slice(0, 6).join(" | ")}` : ""}`);
ok(other.length === 0, `no page asked another host for anything${other.length ? `: ${[...new Set(other)].slice(0, 5).join(" | ")}` : ""}`);
ok(errors.length === 0, `no page error${errors.length ? `: ${[...new Set(errors)].slice(0, 5).join(" | ")}` : ""}`);
await browser.close();
c.close();
console.log(failed ? `\nhostile texts check: ${failed} problem(s)` : `\nhostile texts check: all passed (${pages} page views)`);
process.exit(failed ? 1 : 0);
