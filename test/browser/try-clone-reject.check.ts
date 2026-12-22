// /try's Reject of an invoice that another supplier's invoice names as a possible copy (round 7, the sixth review's
// item 3), in Chromium with a CDP virtual passkey, on the real cloud with a real engine in this process (test money on
// the stand-in bank, no network beyond localhost). The visitor creates the demo passkey on a first payment, then two
// suppliers' invoices with the same number and total come in; on the held one, Reject answers passkey_needed and the
// page signs that one rejection's challenge with the demo passkey and sends it: the invoice is rejected, the words say
// so, no terminal code is ever shown, and no console error.
// npx tsx test/browser/try-clone-reject.check.ts [screenshot dir]
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { TEST_CLOUD_DEFAULTS } from "../support/cloud.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { APPROVE, WORK } from "../../cloud/src/tryCopy.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 9190 + Math.floor(Math.random() * 100);
const ORIGIN = `http://localhost:${PORT}`;
const ADMIN = "try-clone-reject-check-admin-token-not-a-secret";
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "try-clone-reject-"));
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "r".repeat(48), adminTokenSha256: createHash("sha256").update(ADMIN).digest("hex"),
  rpId: "localhost", origin: ORIGIN, rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 }, tryIt: { claude: false },
};
env.engine = nodeEngines({ companyDefaults: TEST_CLOUD_DEFAULTS, sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const admin = (body: unknown) => handle(new Request(`${ORIGIN}/v1/try/admin`, { method: "POST", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, body: JSON.stringify(body) }), env);
for (const [key, value] of [["starts", "on"], ["starts_per_address_hour", 50]] as const) ok((await admin({ op: "set", key, value })).status === 200, `switch ${key}`);

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  const h: Record<string, string> = {};
  r.headers.forEach((v, k) => { h[k] = v; });
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, r));

const errors: string[] = [];
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  // The first Reject's 409 (passkey_needed) is the answer the page acts on; the browser logs it as a failed load.
  page.on("console", (m) => { if (m.type() === "error" && !/status of 409 \(Conflict\)/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  await page.goto(`${ORIGIN}/try/full?v=1`); // 22 Dec 2026: the full demo's own address (/try leads to Home)
  await page.getByRole("button", { name: /Start: Pay an invoice/ }).click();
  await page.getByRole("heading", { name: /An invoice comes in/ }).waitFor();
  // A supplier's invoice, paid with the demo passkey created on the way: the company now has its passkey.
  await page.locator(".samples .btn:not(.skel)").first().waitFor();
  await page.getByRole("button", { name: "A supplier's invoice", exact: true }).click();
  await page.getByRole("button", { name: "File this invoice" }).click();
  await page.locator(".result .btn.primary").waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: WORK.pay }).click();
  await page.getByRole("button", { name: APPROVE.create }).click();
  const approve = page.getByRole("button", { name: /^Approve EUR [\d,.]+ with/ });
  await approve.waitFor({ timeout: 30_000 });
  ok(true, "the demo passkey is created");

  // Two suppliers' invoices with the same number and total, written in the visitor's company (as "Write your own" does).
  const session = await page.evaluate(() => JSON.parse(sessionStorage.getItem("purser.try") ?? "{}").session as string);
  const call = (method: string, path: string, body?: unknown) => fetch(`${ORIGIN}${path}`, { method, headers: { authorization: `Bearer ${session}`, "content-type": "application/json", origin: ORIGIN }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const sup = ((await (await call("GET", "/v1/engine/suppliers")).json()) as { items: { key: string; iban: string }[] }).items;
  const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
  const ids: string[] = [];
  for (const s of sup.slice(0, 2)) {
    const r = (await (await call("POST", "/v1/engine/compose", { supplier_key: s.key, invoice_no: "DUP-8801", amount: "640.00", issue_date: day(0), due_date: day(14), iban: s.iban })).json()) as { invoice?: { id: string } };
    ids.push(r.invoice!.id);
  }
  ok(ids.length === 2, `two invoices with the same number and total (${ids.join(", ")})`);

  // Back to the work screen with no invoice named: the page shows the company's last one, the held copy.
  await page.evaluate(() => { history.pushState({ screen: "work", arg: null }, ""); history.pushState({ screen: "invoice", arg: null }, ""); history.back(); });
  const reject = page.getByRole("button", { name: WORK.reject });
  await reject.waitFor({ timeout: 30_000 });
  await reject.click();
  await page.getByText(WORK.rejected).waitFor({ timeout: 30_000 });
  const text = await page.locator("main").innerText();
  ok(text.includes(WORK.rejected), "Reject goes through with the demo passkey: the invoice is rejected");
  ok(!/terminal|code shown/i.test(text), "no terminal code is ever asked of the visitor");
  const items = ((await (await call("GET", "/v1/engine/invoices")).json()) as { items: { id: string; status: string }[] }).items;
  ok(items.find((x) => x.id === ids[1])?.status === "rejected", `${ids[1]} is rejected in the engine`);
  if (shots) await page.screenshot({ path: join(shots, "try-clone-reject.png"), fullPage: true });
  ok(errors.length === 0, `no console error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
