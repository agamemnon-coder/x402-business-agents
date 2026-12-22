// /try's Reject of an invoice that another supplier's invoice names as a possible copy (round 7, the sixth review's
// item 3; the seventh's items 4 and 5), in Chromium with a CDP virtual passkey, on the real cloud with a real engine in
// this process (test money on the stand-in bank, no network beyond localhost). Two suppliers' invoices with the same
// number and total come in; on the held one, Reject answers passkey_needed: the page shows the words first (what the
// rejection sets free) and a second button, "Confirm with Face ID", that opens the prompt on its own tap and sends the
// demo passkey's signature over that one rejection's challenge. With no passkey yet, it offers to create one first, on
// its own tap. While the confirmation shows, Reject (and clear) work again, and a cancelled prompt says so once (the
// eighth review's item 5). A visitor who leaves while the prompt is open rejects nothing. No terminal code is ever shown, and no console error.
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

/** A visitor's tab with its own virtual passkey device; the console watched. */
async function visitor(prf = false) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await ctx.newPage();
  // The first Reject's 409 (passkey_needed) is the answer the page acts on; the browser logs it as a failed load.
  page.on("console", (m) => { if (m.type() === "error" && !/status of 409 \(Conflict\)/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, ...(prf ? { ctap2Version: "ctap2_1", hasPrf: true } : {}) } });
  // The visitor cancels the prompt: the device's user verification fails while this is false.
  const verified = (on: boolean) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: on });
  // Today's devices make ES256 passkeys. Chromium's newest virtual device would take the page's first choice, ML-DSA, and
  // such a passkey is post-quantum by itself (the engine asks no second key of it): this one knows ES256 only.
  if (prf) await page.addInitScript(() => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    navigator.credentials.create = (o) => create(o?.publicKey ? { ...o, publicKey: { ...o.publicKey, pubKeyCredParams: o.publicKey.pubKeyCredParams.filter((p) => p.alg === -7) } } : o);
  });
  await page.goto(`${ORIGIN}/try/full?v=1`); // 22 Dec 2026: the full demo's own address (/try leads to Home)
  await page.getByRole("button", { name: /Start: Pay an invoice/ }).click();
  await page.getByRole("heading", { name: /An invoice comes in/ }).waitFor();
  return { ctx, page, verified };
}

/** A signature as the page sends it. */
type Signed = { response: { clientDataJSON: string } };

/** Two suppliers' invoices with the same number and total, written in the visitor's company; then its work screen shows the last. */
async function twoCopies(page: Awaited<ReturnType<typeof visitor>>["page"], no: string): Promise<{ ids: string[]; call: (m: string, p: string, b?: unknown) => Promise<Response> }> {
  const session = await page.evaluate(() => JSON.parse(sessionStorage.getItem("purser.try") ?? "{}").session as string);
  const call = (method: string, path: string, body?: unknown) => fetch(`${ORIGIN}${path}`, { method, headers: { authorization: `Bearer ${session}`, "content-type": "application/json", origin: ORIGIN }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const sup = ((await (await call("GET", "/v1/engine/suppliers")).json()) as { items: { key: string; iban: string }[] }).items;
  const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
  const ids: string[] = [];
  for (const s of sup.slice(0, 2)) ids.push(((await (await call("POST", "/v1/engine/compose", { supplier_key: s.key, invoice_no: no, amount: "640.00", issue_date: day(0), due_date: day(14), iban: s.iban })).json()) as { invoice: { id: string } }).invoice.id);
  await page.evaluate(() => { history.pushState({ screen: "work", arg: null }, ""); history.pushState({ screen: "invoice", arg: null }, ""); history.back(); });
  return { ids, call };
}

try {
  // 1. A company with its demo passkey (made on a first payment): the words first, then "Confirm with Face ID".
  {
    const { ctx, page, verified } = await visitor();
    await page.locator(".samples .btn:not(.skel)").first().waitFor();
    await page.getByRole("button", { name: "A supplier's invoice", exact: true }).click();
    await page.getByRole("button", { name: "File this invoice" }).click();
    await page.locator(".result .btn.primary").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: WORK.pay }).click();
    await page.getByRole("button", { name: APPROVE.create }).click();
    await page.getByRole("button", { name: /^Approve EUR [\d,.]+ with/ }).waitFor({ timeout: 30_000 });
    ok(true, "1: the demo passkey is created on a first payment");
    const { ids, call } = await twoCopies(page, "DUP-8801");
    await page.getByRole("button", { name: WORK.reject }).click();
    const confirm = page.getByRole("button", { name: WORK.confirmReject });
    await confirm.waitFor({ timeout: 30_000 });
    let text = await page.locator("main").innerText();
    ok(/Another invoice has the same number and total\. Rejecting AP-\d+ lets AP-\d+ be paid/.test(text), "1: the words come first, naming what the rejection sets free");
    ok(!text.includes(WORK.rejected), "1: nothing is rejected before the second tap");
    // The eighth review's item 5: while the confirmation shows, the visitor can change their mind, and a prompt
    // cancelled twice says so once.
    ok(await page.getByRole("button", { name: WORK.reject }).isEnabled(), "1: while the confirmation shows, Reject works again");
    await verified(false);
    for (let i = 0; i < 2; i++) {
      await confirm.click();
      await page.getByText(WORK.confirmCancelled).first().waitFor({ timeout: 30_000 });
      await page.locator("button:not([disabled])", { hasText: WORK.confirmReject }).waitFor({ timeout: 30_000 });
    }
    ok((await page.getByText(WORK.confirmCancelled).count()) === 1, "1: a prompt cancelled twice adds its line once");
    ok((await page.locator("main").innerText()).includes(WORK.confirmCancelled) && !(await page.locator("main").innerText()).includes(WORK.rejected), "1: cancelled: nothing is rejected");
    await verified(true);
    await page.getByRole("button", { name: WORK.reject }).click();
    await confirm.waitFor({ timeout: 30_000 });
    ok((await page.getByText(WORK.confirmCancelled).count()) === 0 && (await page.getByRole("button", { name: WORK.confirmReject }).count()) === 1, "1: Reject pressed again asks afresh: one confirmation, no old line");
    await confirm.click();
    await page.getByText(WORK.rejected).waitFor({ timeout: 30_000 });
    text = await page.locator("main").innerText();
    ok(!/terminal|code shown/i.test(text), "1: no terminal code is ever asked of the visitor");
    const items = ((await (await call("GET", "/v1/engine/invoices")).json()) as { items: { id: string; status: string }[] }).items;
    ok(items.find((x) => x.id === ids[1])?.status === "rejected", `1: ${ids[1]} is rejected in the engine, on the second tap`);
    if (shots) await page.screenshot({ path: join(shots, "try-clone-reject-1.png"), fullPage: true });
    await ctx.close();
  }
  // 2. A company with no passkey yet: offered one first, on its own tap; then the confirmation on another.
  {
    const { ctx, page } = await visitor();
    const { ids, call } = await twoCopies(page, "DUP-8802");
    await page.getByRole("button", { name: WORK.reject }).click();
    const make = page.getByRole("button", { name: WORK.makePasskey });
    await make.waitFor({ timeout: 30_000 });
    ok((await page.locator("main").innerText()).includes(WORK.noPasskeyYet), "2: with no passkey yet, the page says so and offers to create one");
    ok(!(await page.getByRole("button", { name: WORK.confirmReject }).isVisible()), "2: no confirmation is asked for a passkey that does not exist");
    await make.click();
    const confirm = page.getByRole("button", { name: WORK.confirmReject });
    await confirm.waitFor({ timeout: 30_000 });
    ok(true, "2: the passkey is created; the confirmation is offered on its own tap");
    await confirm.click();
    await page.getByText(WORK.rejected).waitFor({ timeout: 30_000 });
    const items = ((await (await call("GET", "/v1/engine/invoices")).json()) as { items: { id: string; status: string }[] }).items;
    ok(items.find((x) => x.id === ids[1])?.status === "rejected", `2: ${ids[1]} is rejected with the new passkey`);
    if (shots) await page.screenshot({ path: join(shots, "try-clone-reject-2.png"), fullPage: true });
    await ctx.close();
  }
  // 3. The same on a device whose passkey can hold a post-quantum key (22 Dec 2026): made from a Reject, the passkey gets its
  // second key as one made on an approval does, and the next payment is approved with both.
  {
    const { ctx, page } = await visitor(true);
    const { call } = await twoCopies(page, "DUP-8803");
    await page.getByRole("button", { name: WORK.reject }).click();
    await page.getByRole("button", { name: WORK.makePasskey }).click();
    const confirm = page.getByRole("button", { name: WORK.confirmReject });
    await confirm.waitFor({ timeout: 30_000 });
    const legs = ((await (await call("GET", "/v1/engine/passkey/pq/wraps")).json()) as { legs?: unknown[] }).legs ?? [];
    ok(legs.length === 1, `3: the passkey made from a Reject has its post-quantum key (${legs.length})`);
    await confirm.click();
    await page.getByText(WORK.rejected).waitFor({ timeout: 30_000 });
    ok(true, "3: rejected with that passkey");
    await page.getByRole("button", { name: WORK.another }).click();
    await page.locator(".samples .btn:not(.skel)").first().waitFor();
    await page.getByRole("button", { name: "A supplier's invoice", exact: true }).click();
    await page.getByRole("button", { name: "File this invoice" }).click();
    await page.locator(".result .btn.primary").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: WORK.pay }).click();
    const sent = page.waitForRequest((q) => /\/proposals\/[^/]+\/approve$/.test(q.url()));
    await page.getByRole("button", { name: /^Approve EUR [\d,.]+ with/ }).click({ timeout: 30_000 });
    const q = await sent, body = q.postDataJSON() as { credential?: unknown; pq?: unknown };
    ok(!!body.credential && !!body.pq && (await q.response())?.status() === 200, "3: the next payment is approved with both signatures");
    await ctx.close();
  }
  // 4. The visitor leaves the screen while the rejection's prompt is open (22 Dec 2026): its answer, in after they left, sends
  // nothing, and the next payment signs and pays with its own second signature (test/try-page.test.ts holds the page to
  // putting back S.pq before any way out of the prompt).
  {
    const { ctx, page } = await visitor(true);
    const { ids, call } = await twoCopies(page, "DUP-8804");
    const rejections: unknown[] = [];
    page.on("request", (q) => { if (/\/invoices\/[^/]+\/reject$/.test(q.url())) rejections.push((q.postDataJSON() as { credential?: unknown } | null)?.credential ?? null); });
    await page.getByRole("button", { name: WORK.reject }).click();
    await page.getByRole("button", { name: WORK.makePasskey }).click();
    const confirm = page.getByRole("button", { name: WORK.confirmReject });
    await confirm.waitFor({ timeout: 30_000 });
    // The prompt answers only when the check lets it: the visitor leaves in between.
    await page.evaluate(() => {
      const w = window as unknown as { prompt?: "open" | "answered"; letGo?: () => void }, get = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = async (o) => { navigator.credentials.get = get; const c = await get(o); w.prompt = "open"; await new Promise<void>((r) => { w.letGo = r; }); w.prompt = "answered"; return c; };
    });
    await confirm.click();
    await page.waitForFunction(() => (window as unknown as { prompt?: string }).prompt === "open");
    await page.getByRole("button", { name: WORK.another }).click();
    await page.locator(".samples .btn:not(.skel)").first().waitFor();
    await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
    await page.waitForFunction(() => (window as unknown as { prompt?: string }).prompt === "answered");
    await page.waitForTimeout(3_000); // the second key signs in its worker after the prompt: time enough for a send that must not come
    ok(rejections.length === 1 && rejections[0] === null, `4: left while the prompt was open: the rejection is never sent (${rejections.length} request, ${rejections.filter(Boolean).length} with a signature)`);
    const items = ((await (await call("GET", "/v1/engine/invoices")).json()) as { items: { id: string; status: string }[] }).items;
    ok(items.find((x) => x.id === ids[1])?.status !== "rejected", `4: ${ids[1]} is not rejected`);
    await page.getByRole("button", { name: "A supplier's invoice", exact: true }).click();
    await page.getByRole("button", { name: "File this invoice" }).click();
    await page.locator(".result .btn.primary").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: WORK.pay }).click();
    const approve = page.getByRole("button", { name: /^Approve EUR [\d,.]+ with/ });
    await approve.waitFor({ timeout: 30_000 });
    const sent = page.waitForRequest((q) => /\/proposals\/[^/]+\/approve$/.test(q.url())), paid = page.waitForRequest((q) => /\/proposals\/[^/]+\/pay$/.test(q.url()));
    await approve.click();
    const q = await sent, body = q.postDataJSON() as { credential: Signed; pq?: Signed };
    const asked = (c?: Signed) => (c ? (JSON.parse(Buffer.from(c.response.clientDataJSON, "base64url").toString()) as { challenge: string }).challenge : "none");
    ok((await q.response())?.status() === 200 && !!body.pq && asked(body.pq) === asked(body.credential), "4: the next payment is approved with both signatures, each over this payment's own challenge");
    const p = await paid, payBody = p.postDataJSON() as { pq?: Signed };
    ok((await p.response())?.status() === 200 && JSON.stringify(payBody.pq) === JSON.stringify(body.pq), "4: and paid with that same second signature");
    await ctx.close();
  }
  ok(errors.length === 0, `no console error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
