// The Agents tab's live sandbox cards in Chromium, on this machine (14 Nov). The cloud's card gateway is the real one
// (worker/src/awxCards.ts, with its allow-list) over a stand-in for the Airwallex sandbox (test/support/awxCardsFake.ts),
// which sends a full card number and a CVV on purpose. The owner signs in with a virtual passkey and, with Face ID each
// time (the virtual authenticator), issues the Sourcing agent's card, has the agent try a purchase over its limit (a
// decline), and freezes the card. It checks: the action is signed and runs, the decline shows with its id, the card
// flips to Frozen, the page never shows the full card number or the CVV, no console or CSP errors, nothing wider than
// a phone. The live page is checked after the deploy, against the real sandbox.
// npx tsx test/browser/agent-cards.check.ts [screenshot dir]
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { AwxCardsDesk } from "../../worker/src/awxCards.js";
import { CVV, fakeSandbox, PAN } from "../support/awxCardsFake.js";
const CVV_SEEN = new RegExp(`\\b${CVV}\\b`);

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8990 + Math.floor(Math.random() * 100);
const ORIGIN = `http://localhost:${PORT}`;
const ADMIN = "agent-cards-check-admin-token-not-a-secret";
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const sandbox = fakeSandbox();
// Two Support cards already at the shared sandbox account that this company did not issue: it never sees or touches them.
sandbox.seed({ nick_name: "support agent: helpdesk software (3efefc)", card_status: "ACTIVE", per: 60, month: 150, created_at: "2026-11-03T06:06:29.394+0000", last4: "6203" });
sandbox.seed({ nick_name: "support agent: helpdesk tools", card_status: "ACTIVE", per: 75, month: 150, created_at: "2026-10-29T15:53:00.000+0000", last4: "6949" });
const desk = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "stand-in", AIRWALLEX_API_KEY: "stand-in", AWX_CARDS_WRITE: "on" }, { fetchImpl: sandbox.fetchImpl });
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "agent-cards-check-"));
const env: CloudEnv = { sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "c".repeat(48), adminTokenSha256: createHash("sha256").update(ADMIN).digest("hex"),
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  awxCards: { ask: (a) => desk.ask(a) } };
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));

// A company, its owner and the owner's passkey (one P-256 key, in the virtual authenticator and in the cloud's records).
const made = await fetch(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, body: JSON.stringify({ slug: "northwind", name: "Northwind Outdoor (test company)", owner: { display_name: "The CFO" } }) });
ok(made.status === 201, "the test company is made");
const tenant = (await env.sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = 'northwind'"))!.id;
const owner = (await env.sql.first<{ id: string }>("SELECT id FROM users WHERE tenant_id = ?", [tenant]))!.id;
await env.sql.run("UPDATE tenants SET language = 'en' WHERE id = ?", [tenant]);
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" }) as { x: string; y: string };
const credId = randomBytes(16);
const db = new TenantDb(env.sql, tenant);
await db.apply([db.insert("credentials", { credential_id: credId.toString("base64url"), user_id: owner, x: jwk.x, y: jwk.y, counter: 0, created_at: new Date().toISOString() })]);
// The company's records: its three agents and their cards as issued under the CFO policy.
await db.apply([["sourcing", "30.00 / 100.00"], ["support", "60.00 / 150.00"], ["treasury", "25.00 / 50.00"]].map(([agent, limits], i) =>
  db.insert("audit_rows", { seq: i + 1, ts: "2026-11-01T10:00:00Z", actor: agent!, event: "card.issued", subject: agent!, payload_json: JSON.stringify({ agent, last4: "0000", limits, currency: "EUR", nickname: `${agent} agent: software` }), prev_hash: "0", row_hash: String(i) })));
// The admin's switch.
await env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', ?)", [new Date().toISOString()]);

const require = createRequire(import.meta.url);
const { chromium } = require("playwright") as typeof import("playwright");
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 });
const page = await ctx.newPage();
const errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: credId.toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), userHandle: Buffer.from(owner).toString("base64"), signCount: 0 } });

const settle = () => page.waitForTimeout(600);
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: false }); };
const text = () => page.evaluate(() => document.body.innerText);

await page.goto(`${ORIGIN}/#/sign-in`);
await page.click("details.lost summary");
await page.fill("#slug", "northwind");
await page.click("#passkey");
await page.waitForSelector("#tabs", { state: "visible", timeout: 20_000 });
await page.goto(`${ORIGIN}/#/agents`);
// 23 Nov: each agent's record, the live card panel with it, opens in its drawer (cloud/src/agentWallet.ts). 24 Dec
// 2026: each agent with a card is that card on the page (cloud/src/consoleRegistry.ts); its button opens the panel. Open in
// it: the card, its limit, what it did last, one button; its record at Airwallex waits behind one closed line.
// 2 Jan 2027: in a company of its own the demo's agents wait behind the last closed line, until this company gives one a card.
await page.waitForSelector(".rg-page > details.rg-fold", { timeout: 20_000 });
ok(await page.locator(".rg-cards > li").count() === 0 && (await Promise.all(["sourcing", "support", "treasury"].map((id) => page.locator(`.rg-page > details.rg-fold:last-of-type li#roster-${id}`).count()))).every((n) => n === 1), "before any card of this company's own, the demo's three stand behind the last closed line");
/** The agent's drawer, opened again when a card action redrew the page. */
const drawer = async (id: string) => {
  if (!(await page.locator(`dialog.dk-drawer[open]`).count())) {
    const shut = page.locator("details.rg-fold:not([open])", { has: page.locator(`#roster-${id}`) });
    if (await shut.count()) await shut.locator("summary").first().click();
    await page.locator(`#roster-${id} button.wmore`).click();
  }
  await page.waitForSelector("dialog.dk-drawer[open] .dk-lines", { timeout: 20_000 });
  return page.locator("dialog.dk-drawer[open]");
};
/** The closed line of the open panel, opened: "For your IT and your auditor". */
const record = async () => { if (!(await page.locator("dialog.dk-drawer[open] details.dk-more[open]").count())) await page.locator("dialog.dk-drawer[open] details.dk-more > summary").click(); };
await drawer("sourcing");
// The records already name a card for this agent, so the panel's Limit line gives the policy's limits, and its one button issues the live card.
ok(/€\d+ a purchase\./.test(await text()) && await page.locator("dialog.dk-drawer[open] .dk-do button", { hasText: "Issue card" }).count() === 1, "before issuing: no live card, with the policy's limits");

let sourcing = await drawer("sourcing");
ok((await sourcing.locator(".dk-do .btn").count()) === 1 && !(await sourcing.locator(".lcard").first().isVisible()) && /Only Face ID can raise it|No live card yet/.test(await sourcing.innerText()), "the panel opens with one button and its limit; the record is behind the closed line");
await sourcing.locator("button", { hasText: "Issue card" }).click();
await page.waitForSelector("text=issued with the policy's limits", { timeout: 20_000 });
ok(sandbox.calls.includes("POST /issuing/cards/create"), "the signed action created the card at the sandbox");
await settle();
ok(await page.locator(".rg-cards > li#roster-sourcing").count() === 1 && await page.locator("#roster-sourcing").count() === 1 && await page.locator("details.rg-fold #roster-support").count() === 1, "with a card of this company's own it is that card on the page, and no longer among those that do nothing here");
sourcing = await drawer("sourcing");
await record();
ok((await sourcing.locator(".pcard-b").getAttribute("aria-label"))?.includes("1902") && (await sourcing.innerText()).includes("Limits match the CFO policy"), "the new card shows its last four and the policy's limits");

// One cent over: the limit, then the limit and EUR 0.01, at the sandbox, with Face ID.
await sourcing.locator("button", { hasText: /Try the limit: (EUR |€)30\.00, then (EUR |€)30\.01/ }).click();
await page.waitForSelector("text=/Airwallex itself: (EUR |€)30\\.00 approved, (EUR |€)30\\.01 declined \\(LIMIT_EXCEEDED\\)/", { timeout: 20_000 });
const kept = JSON.parse((await env.sql.first<{ record_json: string }>("SELECT record_json FROM card_edge_runs"))!.record_json) as { attempts: { approved: boolean }[] };
ok(kept.attempts.map((a) => a.approved).join() === "true,false", "the run record says what Airwallex said: approved, then declined");
ok((await fetch(`${ORIGIN}/v1/cards/edge/latest`)).status === 404, "this company's run is not public");
await settle();
sourcing = await drawer("sourcing");
ok(/Refused: (EUR |€)30\.01/.test(await sourcing.locator(".dk-lines .dk-no").innerText()), "the refused purchase is what the panel says it did last");
await record();
const afterTest = await sourcing.innerText();
ok(afterTest.includes("LIMIT_EXCEEDED") && /ctx_\d+/.test(afterTest), "the decline shows with its reason and its id");
// The Support agent: the sandbox's other Support cards are not this company's, so it has no live card and none to freeze.
await page.keyboard.press("Escape");
const supportCard = await drawer("support");
await record();
const support = await supportCard.innerText();
ok(support.includes("No live card yet") && !/6203|6949|older test card/i.test(support), "another's cards are not shown, adopted or offered to freeze");
ok([...sandbox.cards.values()].filter((x) => ["6203", "6949"].includes(x.last4 ?? "")).every((x) => x.card_status === "ACTIVE"), "another's cards are untouched at the sandbox");
await shot("cloud-agents-card-older-1440");
await page.keyboard.press("Escape");
sourcing = await drawer("sourcing");
await shot("cloud-agents-card-decline-1440");

await sourcing.locator("button", { hasText: "Freeze card" }).click();
await page.waitForSelector("text=is frozen", { timeout: 20_000 });
await settle();
sourcing = await drawer("sourcing");
ok((await sourcing.locator(".acard.frozen .ac-frost").count()) === 1 && (await sourcing.innerText()).includes("Unfreeze card"), "the card flips to Frozen, and offers Unfreeze");
ok(/No agent works here yet/.test(await text()), "a frozen card is no agent at work");
await shot("cloud-agents-card-1440");
await record();
await sourcing.locator(".lcard").first().scrollIntoViewIfNeeded();
await shot("cloud-agents-record-1440");

const all = await page.content();
ok(!all.includes(PAN) && !CVV_SEEN.test(await text()) && !all.includes("ch_secret_holder"), "the page never holds the full card number, the CVV or the cardholder");

await page.setViewportSize({ width: 390, height: 844 });
await page.reload();
await page.waitForSelector('.rg-cards li[id^="roster-"]', { timeout: 20_000 });
sourcing = await drawer("sourcing");
await page.waitForSelector("dialog.dk-drawer[open] .pcard .acard", { timeout: 20_000 });
await settle();
ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390) && await page.evaluate(() => { const d = document.querySelector("dialog.dk-drawer[open] .dk-db"); return !!d && d.scrollWidth <= d.clientWidth + 1; }), "nothing is wider than a phone");
await shot("cloud-agents-card-390");
await record();
ok(await page.evaluate(() => { const d = document.querySelector("dialog.dk-drawer[open] .dk-db"); return !!d && d.scrollWidth <= d.clientWidth + 1; }), "the record behind the line is no wider than a phone either");
await sourcing.locator(".lcard").first().scrollIntoViewIfNeeded();
await shot("cloud-agents-record-390");

ok(errors.length === 0, `no console or CSP errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await browser.close();
server.close();
console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
