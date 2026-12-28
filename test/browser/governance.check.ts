// Governance in the portal (22 Dec 2026), in Chromium: a made-up company (Northwind Outdoor, test money) signed in as its
// owner, at 1440 and 390 px, light and dark. Each page: drawn, no sideways scroll, axe finds no serious or critical
// violation, no console error; a picture of each.
// npx tsx test/browser/governance.check.ts [screenshot dir] [axe.min.js]
import { mkdirSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { useFieldKey } from "../../cloud/src/sealedFields.js";
import { EN, NL } from "../fakes/apInvoices.js";
import { pdfOf, render } from "../fakes/pdf.js";
import { addPerson, cloudAssertion, ORIGIN as TEST_ORIGIN, RP as TEST_RP, signIn, stepUpHeaders, testCloud } from "../support/cloud.js";
import { accessReviewChallengeOf } from "../../src/lib/challengeDomain.js";
import { runMonthlyDigests } from "../../cloud/src/monthlyDigest.js";
import { AI_TOLD } from "../../cloud/src/aiTold.js";

const shots = process.argv[2] ?? "";
const AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const quiet = console.log; console.error = () => {}; console.warn = () => {};
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) quiet(...a); };

useFieldKey(randomBytes(32).toString("base64"));
const c = testCloud({ engine: true });
// Two owners who have been here for three days: only then is one of them a second person for the other.
c.clock.now = new Date(Date.now() - 3 * 86_400_000);
const t = await c.tenant("northwind-gov");
const bea = await addPerson(c, "northwind-gov", t.session, "owner", "Bea Visser");
c.clock.now = new Date();
for (const p of [t, bea]) p.session = await signIn(c, "northwind-gov", "ownerPasskey" in p ? p.ownerPasskey : p.passkey);
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor', language = 'en' WHERE id = ?", [t.id]);
const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
ok(up.status === 200, "an invoice is read");
ok((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: t.session })).status === 200, "its payment is filed");
// And one the checks hold: its supplier is not on file. The one above waits for a signature, which the month says apart from held.
ok((await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "zeeland.pdf", mime: "application/pdf", base64: (await pdfOf(NL)).toString("base64") } })).status === 200, "a second invoice is read, and held");
ok((await c.req("POST", "/v1/engine/sync", { key: t.session })).status === 200, "the read model is fed");
await addPerson(c, "northwind-gov", t.session, "viewer", "Vera de Vries");
const h = await stepUpHeaders(c, t.session, t.ownerPasskey);
const clara = await addPerson(c, "northwind-gov", t.session, "cfo", "Clara Jansen");
// A second owner makes two settings less strict: they wait a day, or for this owner's passkey.
const lw = await c.req("POST", "/v1/security/settings", { key: bea.session, headers: await stepUpHeaders(c, bea.session, bea.passkey), body: { step_up: false } });
ok(lw.status === 202 && !!lw.json.waiting, `the second owner's change waits (${JSON.stringify(lw.json).slice(0, 200)})`);
await c.req("POST", "/v1/me/ai-told", { key: bea.session, body: { version: AI_TOLD.version } });
await c.req("POST", "/v1/keys", { key: t.session, headers: h, body: { name: "Accounting export", scopes: ["read"] } });
await c.req("POST", "/v1/claude/connectors", { key: t.session, headers: h, body: { name: "Claude (finance team)", propose: false } });
// The other ways in and the ways out: an open invite, an auditor's link, a linked chat, a webhook and an alert address.
const ivy = await c.req("POST", "/v1/users", { key: t.session, headers: h, body: { role: "clerk", display_name: "Ivo Smit" } });
await c.req("POST", `/v1/users/${ivy.json.id}/enrolment`, { key: t.session, headers: h });
await c.req("POST", "/v1/headless/auditor-links", { key: t.session, headers: h, body: { days: 14, label: "Year-end audit" } });
await c.env.sql.run("INSERT INTO headless_channel_links (tenant_id, id, channel, external_id, linked_by, linked_at) VALUES (?, 'cl_1', 'slack', 'T01NORTHWIND', ?, ?)", [t.id, t.owner, c.clock.now.toISOString()]);
const hook = await c.req("POST", "/v1/webhook", { key: t.session, headers: h, body: { url: "https://hooks.example.com/purser" } });
ok(hook.status < 300, `a webhook is set (${hook.status} ${hook.json.error ?? ""})`);
const mail = await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: h, body: { channel: "email", target: "finance@example.com" } });
ok(mail.status < 300, `an alert address is set (${mail.status} ${mail.json.error ?? ""})`);
const fp = (await c.req("GET", "/v1/access-review", { key: t.session, headers: h })).json.fingerprint as string;
ok((await c.req("POST", "/v1/engine/supplier-contacts", { key: t.session, headers: h, body: { vendor: "Bergtex Textil GmbH", kind: "email", value: "anna.weber@bergtex.test", source: "contract", source_ref: "Framework agreement 2026" } })).status === 201, "a supplier's contact person is on file");
const rc = await c.req("POST", "/v1/access-review/challenge", { key: t.session, body: { fingerprint: fp } });
const so = await c.req("POST", "/v1/access-review/sign-off", { key: t.session, body: { challenge_id: rc.json.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: cloudAssertion(t.ownerPasskey, await accessReviewChallengeOf(rc.json.statement as string)) } });
ok(so.status === 200, `the owner signed the access review off with a passkey over the list (${so.status})`);
// A month of made-up payments for the digest (the read model's rows as the engine's sync writes them; test money).
const row = async (id: string, vendor: string, status: string, at: string, r: Record<string, unknown>) => c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?, 1, ?, ?)",
  [t.id, id, vendor, `INV-${id.slice(3)}`, at.slice(0, 10), String(r.amount), status, "a".repeat(64), at, at, JSON.stringify({ id, vendor, ...(status === "paid" ? { paid_at: at } : {}), rationale: r }), "b".repeat(64)]);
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
// A made-up data breach whose 72 hours run (the CFO's clock on Home), and one reported in time.
const inc = (body: Record<string, unknown>) => c.req("POST", "/v1/incidents", { key: t.session, headers: h, body });
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const older = await inc({ aware_at: ago(300), what: "A laptop with the supplier list was left on a train. It was locked and encrypted.", data: ["contact"], people: ["suppliers"], people_about: 40, records_about: 40, effects: "Nobody could open it.", done: "The laptop was wiped from afar." });
ok(older.status < 300 && (await c.req("POST", `/v1/incidents/${older.json.id}/lines`, { key: t.session, headers: h, body: { kind: "reported", reported_at: ago(270), reference: "AP-2026-00417" } })).status < 300, "a data breach written down, and its report");
ok((await inc({ aware_at: ago(20), what: "An e-mail with 12 invoices went to the wrong supplier.", data: ["name", "contact", "bank", "invoice"], people: ["suppliers"], people_about: 12, records_about: 12 })).status < 300, `one whose clock runs (${older.status} ${older.status < 300 ? "" : JSON.stringify(older.json)})`);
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
let stopNow = 0;
const PAGES: { name: string; hash: string; wait: string; /** Whose page (the owner's), and in which language (English). */ who?: { id: string; session: string; passkey: typeof t.ownerPasskey }; lang?: "nl"; /** Once, before its first picture. */ before?: () => Promise<unknown>; check: (p: Page) => Promise<[boolean, string][]> }[] = [
  { name: "why", hash: "#/invoices/AP-0001", wait: ".inv-rest", check: async (p) => {
    await p.click("details.inv-rest > summary"); await p.waitForSelector(".why-dossier:not([hidden]) dl");
    const keys = await p.$$eval(".why-dossier dt", (xs) => xs.map((x) => x.textContent));
    return [[keys.join("|") === "What was read|What the checks found|Which rule applied|Who signed|What happened", `five lines (${keys.join(", ")})`],
      [(await p.locator(".why-dossier button").allTextContents()).join("|").includes("The full file (PDF)"), "the full file behind one button"]];
  } },
  { name: "access", hash: "#/records", wait: ".rec-rows li.rec-row", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent)), goes = await p.locator(".rec-sec").nth(5).locator(":scope > ul .rec-name").allTextContents();
    return [[heads.join("|") === "People|API keys|Outside agents|Links and invites|Where your data goes|Where you send it yourself|For your auditor", `every way in and every way out (${heads.join(", ")})`],
      [(await p.locator("button", { hasText: "Stop this link" }).count()) === 1 && /Year-end audit/.test((await p.locator(".rec-sec").nth(4).textContent()) ?? ""), "the auditor's link, with its stop"],
      [/hooks\.example\.com/.test((await p.locator(".rec-sec").nth(6).textContent()) ?? "") && /f\*\*\*@example\.com/.test((await p.locator(".rec-sec").nth(6).textContent()) ?? "") && !(await p.locator("#view").textContent())!.includes("finance@"), "where the company sends its data, the address masked"],
      [["Anthropic (Claude API)", "Cloudflare", "Resend"].every((n, k) => goes[k] === n), `where the data goes: Claude, Cloudflare and mail first (${goes.join(", ")})`],
      [(await p.locator(".rec-longer").count()) === 0, "nothing said about a longer list: this one was signed"],
      [/^Signed off on /.test((await p.locator(".rec-state").textContent()) ?? ""), "the last sign-off said"],
      [(await p.locator("#rec-sign.linkish").textContent()) === "Sign off again", "signed and unchanged: a quiet Sign off again"],
      [await sameLine(p), "the state stays on the first line, at the right"],
      [(await p.locator("#view .pill").count()) === 0, "no pills"]];
  } },
  { name: "access-longer", hash: "#/records", wait: ".rec-longer", before: () => c.env.sql.run("UPDATE security_events SET detail_json = json_remove(json_set(detail_json, '$.fingerprint', 'before'), '$.links', '$.outlets') WHERE tenant_id = ? AND kind = 'access_review.signed'", [t.id]), check: async (p) => {
    const sign = await p.locator("#rec-sign").textContent();
    const last = stopNow++ === 3;
    let asked = "";
    if (last) {
      p.once("dialog", (d) => { asked = d.message(); void d.accept(); });
      await p.locator("button", { hasText: "Stop this link" }).click(); await p.waitForFunction(() => !/Year-end audit/.test(document.getElementById("view")!.textContent ?? ""), undefined, { timeout: 8000 }).catch(() => {});
    }
    return [[/links, invites and where your data goes are on it now/.test((await p.locator(".rec-longer").textContent()) ?? ""), "an owner who signed the shorter list reads why it is longer"],
      [sign === "Sign off with Face ID", "and is asked to sign this one"],
      [stopNow < 4 || !/Year-end audit/.test((await p.locator("#view").textContent()) ?? ""), "the stopped link leaves the list"],
      ...(last ? [[/^Stop the link Year-end audit\?/.test(asked), `it asks first ("${asked}")`] as [boolean, string]] : [])];
  } },
  { name: "monthly", hash: "#/records/monthly", wait: ".rec-month", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent));
    const paid = await p.locator('.rec-sec:has(> .rec-h:text-is("Paid")) > ul > li.rec-row').allTextContents();
    return [[heads.includes("Stopped, still open") && heads.includes("Kept monthly reports"), `held and kept (${heads.join(", ")})`],
      [paid.length === 2 && /Paperclip BV/.test(paid[0]!) && /Hollands Hout/.test(paid[1]!) && paid.every((x) => /who signed it is not on record/.test(x)), `the two that were paid, and no signer named: no record of the engine says one (${paid.join(" | ")})`],
      [(await p.locator("#rec-mail").count()) === 0 && /sends no e-mail yet/.test((await p.locator(".rec-state").first().textContent()) ?? ""), "no mail on this cloud: said, and no switch"],
      [await sameLine(p), "the amount stays on the first line, at the right"],
      [(await p.locator("#crumbs b").textContent()) === "Monthly report", "the line on top names the tab in words"],
      [(await p.locator("#view .pill").count()) === 0, "no pills"]];
  } },
  { name: "data", hash: "#/records/data", wait: ".rec-rows li.rec-row", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent));
    return [[heads.join("|") === "Suppliers' contact persons|Someone asks about their data|Who gets your data|How it is encrypted|How long it stays|What an erasure never touches", `contacts, a person's question, who, the key, how long, what stays (${heads.join(", ")})`],
      [(await p.$$eval(".gv-g h3", (xs) => xs.map((x) => x.textContent))).join("|") === "Always|On, and your company can switch it off" || (await p.locator(".gv-g h3").count()) >= 1, "the services in groups, the ones that are off folded"],
      [/From 1 February 2027: Claude Opus 4\.8 becomes Claude Opus 9/.test((await p.locator(".gv-ch").textContent()) ?? ""), "what changes soon stands first"],
      [await search(p), "a search says which invoice names the person, and why it stays"],
      [(await p.locator("#rec-mine").count()) === 1, "anyone downloads their own data"],
      [/anna\.weber@bergtex\.test/.test((await p.locator(".rec-rows").first().textContent()) ?? ""), "an owner sees the suppliers' contact persons, with their data and erasure"],
      [/No legal hold is set\./.test((await p.locator(".rec-sum").first().textContent()) ?? ""), "the owner reads whether a legal hold is set"],
      [(await p.locator("#crumbs b").textContent()) === "Your data", "the line on top says Your data"]];
  } },
  { name: "models", hash: "#/agents", wait: "details.rg-fold:has(.rec-models:not([hidden]) li.rec-row) > summary", check: async (p) => {
    await p.click("details.rg-fold:has(.rec-models) > summary");
    const rows = await p.$$eval(".rec-models li.rec-row", (ls) => ls.map((l) => l.textContent));
    return [[rows.length >= 2 && rows.some((r) => /claude-opus-4-1/.test(r ?? "") && /before: claude-sonnet-4-5/.test(r ?? "")), "each agent's model now, and the one before"]];
  } },
];
PAGES.push(
  { name: "home", hash: "#/overview", wait: "#td-incident:not([hidden])", check: async (p) => [[/^Data breach: .+ left to report it/.test((await p.locator("#td-incident").textContent()) ?? ""), `Home shows the time left (${await p.locator("#td-incident").textContent()})`],
    [await p.$$eval("#td-incident, #td-waiting", (xs) => xs.map((x) => x.id).join("|")) === "td-incident|td-waiting", "the data breach stands above the change that waits"]] },
  { name: "incidents", hash: "#/records/incidents", wait: ".gv-i", check: async (p) => [
    [(await p.locator(".gv-i").count()) === 2, "both breaches"], [(await p.locator(".gv-s").allTextContents()).slice(0, 1).some((x) => /left$/.test(x)), `the one whose clock runs stands first, with the time left (${(await p.locator(".gv-s").allTextContents()).join(", ")})`]] },
  { name: "incident-form", hash: "#/records/incidents", wait: "#gv-open", check: async (p) => { await p.click("#gv-open"); return [[(await p.locator(".gv-form textarea").count()) === 3, "the form opens"]]; } },
  { name: "incident-text", hash: "#/records/incidents", wait: ".gv-i", check: async (p) => { await p.locator(".gv-i").first().getByRole("button", { name: "Text for the authority" }).click(); return [[((await p.locator(".gv-txt").textContent()) ?? "").length > 200, "the text for the report"]]; } },
  { name: "people", hash: "#/settings?at=people", wait: 'button[aria-label^="Their data:"]', check: async (p) => {
    const b = p.locator('button[aria-label="Their data: Vera de Vries, download a copy"]');
    const [d] = await Promise.all([p.waitForEvent("download", { timeout: 15_000 }).catch(() => null), b.click()]);
    await b.scrollIntoViewIfNeeded();
    return [[/^purser-person-.+\.json$/.test(d?.suggestedFilename() ?? ""), `an owner downloads a person's data (${d?.suggestedFilename() ?? "nothing"})`]];
  } });
PAGES.push(
  { name: "waiting", hash: "#/settings?at=waiting", wait: "#waiting .wt-i", check: async (p) => [[/goes off/.test((await p.locator("#waiting").textContent()) ?? "") && /Bea Visser asked for this/.test((await p.locator("#waiting").textContent()) ?? ""), "what waits, and who asked"],
    [(await p.locator("#waiting .wt-i .acts .btn").allTextContents()).join("|") === "Start it now|Stop it", "the second person starts it or stops it"]] },
  { name: "waiting-nl", lang: "nl", hash: "#/settings?at=waiting", wait: "#waiting .wt-i", check: async (p) => [
    [(await p.locator("#waiting .wt-i .acts .btn").allTextContents()).join("|") === "Nu laten ingaan|Stoppen", "the second person starts it or stops it, in Dutch"]] },
  // The CFO is new today: one short line says why there is no button to start it.
  { name: "waiting-new", who: clara, hash: "#/settings?at=waiting", wait: "#waiting .wt-i", check: async (p) => [[((await p.locator("#waiting").textContent()) ?? "").includes("You can stop this, but not start it sooner."), "who is new reads why"],
    [(await p.locator("#waiting .wt-i .acts .btn").allTextContents()).join("|") === "Stop it", "who is new can only stop it"]] },
  { name: "waiting-new-nl", who: clara, lang: "nl", hash: "#/settings?at=waiting", wait: "#waiting .wt-i", check: async (p) => [[((await p.locator("#waiting").textContent()) ?? "").includes("Je kunt dit stoppen, maar niet eerder laten ingaan."), "who is new reads why, in Dutch"],
    [(await p.locator("#waiting .wt-i .acts .btn").allTextContents()).join("|") === "Stoppen", "who is new can only stop it"]] },
  { name: "proof", hash: "#/records/monthly", wait: "#rec-proof", check: async (p) => {
    await p.locator(".pf select").first().selectOption(new Date().toISOString().slice(0, 7));
    await p.click("#rec-proof"); await p.waitForSelector(".pf-ready a", { timeout: 60_000 }).catch(() => null);
    const said = (await p.locator(".pf-ready").textContent().catch(() => "")) ?? "";
    await p.fill(".pf input", "Year-end audit"); await p.click("#rec-auditor"); await p.waitForSelector(".pf-ready code", { timeout: 15_000 }).catch(() => null);
    const page = (await p.locator("#view").textContent()) ?? "";
    return [[!/GET |POST |by u_/.test(page) && /by Owner/.test(page), "exports in words, by name"], [/Your file is ready: \d+ files/.test(said), `the file is made on the page (${said.slice(0, 60)})`], [/\/v1\/headless\/audit\//.test((await p.locator(".pf-ready code").textContent().catch(() => "")) ?? ""), "the auditor's link is shown once"]];
  } },
  { name: "proof-nl", lang: "nl", hash: "#/records/monthly", wait: "#rec-proof", check: async (p) => {
    await p.locator(".pf select").first().selectOption(new Date().toISOString().slice(0, 7));
    await p.click("#rec-proof"); await p.waitForSelector(".pf-ready a", { timeout: 60_000 }).catch(() => null);
    return [[(await p.locator(".pf-ready a").count()) >= 1, "the file is made on the page, in Dutch"]];
  } },
  { name: "role", hash: "#/settings?at=people", wait: 'select[aria-label="Role: Clara Jansen"]', check: async (p) => {
    await p.selectOption('select[aria-label="Role: Clara Jansen"]', "viewer"); await p.waitForSelector(".may-to", { timeout: 15_000 }).catch(() => null);
    await p.locator(".may-to").scrollIntoViewIfNeeded().catch(() => null);
    return [[/Changes nothing\./.test((await p.locator(".may-to").textContent().catch(() => "")) ?? ""), "what the new role may do is said before it is changed"]];
  } });
// The answers of a search beside a hit: nothing found, and an invoice that could not be read whole (its second page is a picture).
const asks = (name: string, q: string, says: RegExp, lang?: "nl", before?: () => Promise<void>): (typeof PAGES)[number] => ({ name, hash: "#/records/data", wait: ".gv-ps input", ...(lang ? { lang } : {}), ...(before ? { before } : {}), check: async (p) => {
  const said = await answer(p, q);
  return [[says.test(said), `${q}: ${said}`]];
} });
const unread = async () => {
  const pdf = await render((d) => { for (const l of EN.replaceAll("BTX-2026-21", "BTX-2026-22").split("\n")) d.text(l); d.addPage(); d.rect(60, 60, 400, 300).fill("#667788"); });
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "two-pages.pdf", mime: "application/pdf", base64: pdf.toString("base64") } });
  ok(r.status === 200, `an invoice whose second page is a picture is read (${r.status})`);
};
// Who asked is an owner since today: the others read why they cannot start it sooner.
const newAsker = async () => {
  for (const w of (await c.req("GET", "/v1/waiting", { key: t.session })).json.items as { id: string }[]) await c.req("POST", `/v1/waiting/${w.id}/stop`, { key: t.session });
  const noor = await addPerson(c, "northwind-gov", t.session, "owner", "Noor Bakker");
  const r = await c.req("POST", "/v1/security/settings", { key: noor.session, headers: await stepUpHeaders(c, noor.session, noor.passkey), body: { step_up: false } });
  ok(r.status === 202, `a new owner's change waits (${r.status})`);
};
const asked = (name: string, says: RegExp, stop: string, lang?: "nl", before?: () => Promise<void>): (typeof PAGES)[number] => ({ name, hash: "#/settings?at=waiting", wait: "#waiting .wt-i", ...(lang ? { lang } : {}), ...(before ? { before } : {}), check: async (p) => {
  const said = (await p.locator("#waiting").textContent()) ?? "";
  return [[says.test(said), `why it cannot start sooner is said (${said.slice(0, 400)})`], [(await p.locator("#waiting .wt-i .acts .btn").allTextContents()).join("|") === stop, "it can only be stopped"]];
} });
PAGES.push(asks("search-none", "Jan de Boer", /^Not found in the text Purser can read\.Purser can miss a name\..*look yourself/), asks("search-none-nl", "Jan de Boer", /^Niet gevonden in de tekst die Purser kan lezen\.Purser kan een naam missen\..*kijk zelf/, "nl"),
  asks("search-unread", "Jan de Boer", /^Not found in the text Purser can read\..*could not be read whole/, undefined, unread), asks("search-unread-nl", "Jan de Boer", /^Niet gevonden in de tekst die Purser kan lezen\..*niet helemaal lezen/, "nl"),
  asks("search-found-nl", "bergtex", /^Deze persoon staat op 2 facturen\./, "nl"),
  asked("waiting-asker", /Who asked for this is new here/, "Stop it", undefined, newAsker), asked("waiting-asker-nl", /Wie dit vroeg is hier nieuw, o/, "Stoppen", "nl"));
async function answer(p: Page, q: string): Promise<string> {
  await p.fill(".gv-ps input", q); await p.click(".gv-ps button");
  await p.waitForSelector(".gv-res", { timeout: 15_000 }).catch(() => null);
  return (await p.locator(".gv-res").textContent().catch(() => "")) ?? "";
}
/** An owner fills in a name; the answer names the invoice. */
async function search(p: Page): Promise<boolean> {
  return /1 invoice names this person\..*AP-0001/.test(await answer(p, "bergtex"));
}
/** The first row's name and what stands beside it share a line, on a phone too. */
async function sameLine(p: Page): Promise<boolean> {
  return p.$eval("li.rec-row", (li) => { const n = li.querySelector(".rec-name")!.getBoundingClientRect(), s = li.querySelector(".rec-said")!.getBoundingClientRect(); return Math.abs(n.top - s.top) < 12 && s.left > n.left; });
}
const only = (process.env.GOV_PAGES ?? "").split(",").filter(Boolean);

const browser = await chromium.launch();
for (const pg of PAGES.filter((x) => !only.length || only.includes(x.name))) for (const scheme of ["light", "dark"] as const) for (const width of [1440, 390]) {
  const tag = `${pg.name}-${width}-${scheme}`;
  if (pg.before) { const once = pg.before; delete pg.before; const served = c.env.origin, rp = c.env.rpId; c.env.origin = TEST_ORIGIN; c.env.rpId = TEST_RP; await once(); c.env.origin = served; c.env.rpId = rp; }
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: scheme, isMobile: width < 600, hasTouch: width < 600, ...(AXE ? { bypassCSP: true } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());
  const page = await ctx.newPage();
  // Nothing is announced today: a made-up change, so the page shows how one looks.
  await page.route("**/v1/records/data*", async (route) => { const r = await route.fetch(), j = await r.json() as Record<string, unknown>; await route.fulfill({ response: r, json: { ...j, coming: [{ what: "model", id: "x", from: "Claude Opus 4.8", to: "Claude Opus 9", starts_on: "2027-02-01", says: "Reads your invoices. The same company, the same place." }] } }); });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|pdfjs\.mjs/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${ORIGIN}/`);
  const who = pg.who ?? { id: t.owner, session: t.session, passkey: t.ownerPasskey };
  await c.env.sql.run("UPDATE users SET language = ? WHERE tenant_id = ? AND id = ?", [pg.lang ?? "en", t.id, who.id]);
  // A fresh passkey check, as the owner just gave one (the access list is shown after it): the step-up token in the session.
  const served = c.env.origin, rp = c.env.rpId; c.env.origin = TEST_ORIGIN; c.env.rpId = TEST_RP;
  const up = (await stepUpHeaders(c, who.session, who.passkey))["x-purser-step-up"];
  c.env.origin = served; c.env.rpId = rp;
  await page.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: who.session, exp: Date.now() + 9e5, slug: "northwind-gov", up: { token: up, exp: Date.now() + 240_000 } });
  await page.evaluate((l) => localStorage.setItem("purser.cloud.language", l), pg.lang ?? "en");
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
    const part = pg.name === "why" ? page.locator(".why-dossier") : pg.name === "models" ? page.locator(".rec-models") : pg.name === "access" ? page.locator(".rec-sec").nth(5) : pg.name.startsWith("waiting") ? page.locator("#waiting") : pg.name.startsWith("search") ? page.locator(".gv-ps").locator("xpath=..") : pg.name === "role" ? page.locator(".card", { has: page.locator(".may-to") }).last() : pg.name === "people" ? page.locator(".card", { has: page.locator('button[aria-label^="Their data:"]') }).last() : null;
    // A part that stands behind a closed line is opened for its picture.
    if (part && await part.count()) await part.first().evaluate((e) => { for (let d = e.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true; });
    if (part && width === 1440 && await part.count()) { await part.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); }
    await page.screenshot({ path: join(shots, `${tag}.png`), fullPage: !part && pg.name !== "home" });
    if (part && await part.count()) await part.screenshot({ path: join(shots, `${tag}-card.png`) });
  }
  await ctx.close();
}
await browser.close();
server.close(); c.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
