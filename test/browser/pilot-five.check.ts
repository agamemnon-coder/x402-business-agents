// The pilot in 5 minutes, end to end in Chromium (21 Dec 2026; cloud/src/try/pilotFive.ts, pilotFivePage.ts): /pilot
// from the sign-in (Google, faked: its authorization page answered here, its token endpoint a fake) to the shared
// report, on the real cloud with a real engine in this process (test money on the stand-in bank, no network beyond
// localhost). Two visitors: at 1440 px with a passkey that has a PRF (Face ID and a post-quantum key, ML-DSA-87, in the
// console's own worker), and at 390 px with one that has none (Face ID alone, labelled). Each drops three PDFs of its
// own (a real account above the limit, a known supplier under it, a changed bank account), asks for a test copy twice with
// a reload in between, signs it (the second visitor loses the connection right after and finishes after a reload), sees
// one cent changed refused, shares the report, opens the link in a fresh context, and deletes the trial.
// npx tsx test/browser/pilot-five.check.ts [screenshot dir]
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { TEST_CLOUD_DEFAULTS } from "../support/cloud.js";
import { pilotSigninResponse, PROVIDERS, type SigninDeps } from "../../worker/src/pilotSignin.js";
import { pdfOf } from "../../src/e2e/documents.js";
import { COPY } from "../../cloud/src/try/pilotFivePage.js";

const shots = process.argv[2] ?? "";
// PILOT_DARK=1: the same walk in the dark theme, its pictures named -dark.
const SCHEME = process.env.PILOT_DARK ? "dark" as const : "light" as const, SUFFIX = SCHEME === "dark" ? "-dark" : "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 9100 + Math.floor(Math.random() * 100);
const ORIGIN = `http://localhost:${PORT}`;
const ADMIN = "pilot-five-check-admin-token-not-a-secret";
const TICKET_KEY = "pilot-ticket-key-for-the-browser-check-0123";
const SHARE_KEY = "pilot-share-key-for-the-browser-check-98765";
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "pilot-five-"));
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "p".repeat(48), adminTokenSha256: createHash("sha256").update(ADMIN).digest("hex"),
  rpId: "localhost", origin: ORIGIN, rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  tryIt: { claude: false, pilotTicketKey: TICKET_KEY, pilotShareKey: SHARE_KEY },
  // The site's fonts, as its binding serves them (Inter for the text, Mona Sans for the headlines and the note).
  asset: async (path: string) => (path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2")) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2")) : new Response("not found", { status: 404 })),
};
env.engine = nodeEngines({ companyDefaults: TEST_CLOUD_DEFAULTS, sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const admin = (body: unknown) => handle(new Request(`${ORIGIN}/v1/try/admin`, { method: "POST", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, body: JSON.stringify(body) }), env);
ok((await admin({ op: "set", key: "pilot_five", value: "on" })).status === 200, "switch pilot_five on");

// The site's sign-in, with Google faked: the token endpoint answers an id_token for the nonce the start sent.
const SIGNIN_ENV: Record<string, string> = { OAUTH_GOOGLE_CLIENT_ID: "1234-test.apps.googleusercontent.com", OAUTH_GOOGLE_CLIENT_SECRET: "google-client-secret-for-tests", PILOT_TICKET_KEY: TICKET_KEY };
const nonces = new Map<string, string>();
let who = "ada@veldhoven.example";
const b64u = (s: string) => Buffer.from(s).toString("base64url");
const fakeFetch: SigninDeps["fetch"] = async (url, init) => {
  if (url !== PROVIDERS.google.token) return new Response("", { status: 404 });
  const code = new URLSearchParams(String(init.body)).get("code") ?? "";
  const t = Math.floor(Date.now() / 1000);
  return Response.json({ id_token: `${b64u('{"alg":"RS256"}')}.${b64u(JSON.stringify({ iss: "https://accounts.google.com", aud: SIGNIN_ENV.OAUTH_GOOGLE_CLIENT_ID, sub: `sub-${who.replace(/[^A-Za-z0-9]/g, "")}`, email: who, email_verified: true, name: "Ada", iat: t, exp: t + 600, nonce: nonces.get(code) }))}.c2ln` });
};
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  // http://localhost cannot hold a __Host- cookie (it needs HTTPS): the harness carries them under a plain name and
  // gives the Worker its own names back. Nothing else of the request or the answer is changed.
  const jar = headers.get("cookie");
  if (jar) headers.set("cookie", jar.replace(/(^|;\s*)host_(pilot_[a-z]+)=/g, "$1__Host-$2="));
  const request = new Request(`${ORIGIN}${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
  const r = (await pilotSigninResponse(request, SIGNIN_ENV, { secret: "relay-token-for-the-check", fetch: fakeFetch, log: () => {} })) ?? await handle(request, env);
  const h: Record<string, string | string[]> = {};
  r.headers.forEach((v, k) => { if (k !== "set-cookie") h[k] = v; });
  // Google's consent screen, faked here (no request leaves this machine): its authorization URL answered at once with
  // a code back to the callback, the nonce noted for the token endpoint above.
  const loc = r.headers.get("location") ?? "";
  if (loc.startsWith(PROVIDERS.google.authorize)) {
    const u = new URL(loc), code = `code-${Math.random().toString(36).slice(2)}`;
    nonces.set(code, u.searchParams.get("nonce") ?? "");
    h.location = `${u.searchParams.get("redirect_uri")}?code=${code}&state=${u.searchParams.get("state")}`;
  }
  const cookies = r.headers.getSetCookie();
  if (cookies.length) h["set-cookie"] = cookies.map((c) => c.replace(/^__Host-/, "host_").replace(/; Secure/, ""));
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, r));

// Three invoices of "the visitor's own", as PDFs: a real account above the limit, a supplier on file under it, and the
// supplier on file asking to be paid into another account.
const pdfDir = mkdtempSync(join(dir, "pdf-"));
const inv = (vendor: string, no: string, total: string, iban: string) => [vendor, "Industrieweg 9, 5503 Veldhoven", `INVOICE ${no}`, "Invoice date: 18 December 2026", "Due date: 15 January 2027",
  `Total due EUR ${total}`, `IBAN: ${iban.replace(/(.{4})/g, "$1 ").trim()}`, "BIC: COBADEFFXXX", `Payment reference: ${no}`].join("\n");
const files = [
  ["frame-supplier.pdf", inv("Frame Supply BV", "FS-2026-1215", "2904.00", "NL02ABNA0123456789")],
  ["hosting.pdf", inv("Bergtex Textil GmbH", "BTX-2026-318", "318.40", "DE89370400440532013000")],
  ["courier-dec.pdf", inv("Bergtex Textil GmbH", "BTX-2026-760", "760.00", "DE75512108001245126199")],
] as const;
const paths: string[] = [];
for (const [name, text] of files) { const p = join(pdfDir, name); writeFileSync(p, await pdfOf(text)); paths.push(p); }

const browser = await chromium.launch();
// A seal prints itself when it comes into view: the page is scrolled through first, so a full-page picture shows each.
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 300) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } scrollTo(0, 0); });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: join(shots, `${name}${SUFFIX}.png`), fullPage: true });
};

/** lost: the connection goes right after the signature, before the payment is answered. */
async function walk(width: number, prf: boolean, lost: boolean): Promise<void> {
  const tag = width >= 1000 ? "1440" : "390";
  const ctx = await browser.newContext({ viewport: { width, height: width >= 1000 ? 900 : 844 }, deviceScaleFactor: 2, colorScheme: SCHEME, ...(width < 1000 ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, ...(prf ? { hasPrf: true } : {}) } });
  // Nothing leaves this machine: any request to another host is refused.
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());

  /** The trial as its own server tells it, read with the page's session. */
  const trial = () => page.evaluate(async () => {
    const token = Object.values(sessionStorage).map((v) => { try { return (JSON.parse(v as string) as { session?: string }).session; } catch { return undefined; } }).find((x) => x);
    return await (await fetch("/v1/pilot/state", { headers: { authorization: `Bearer ${token}` } })).json() as { standins: { status: string }[] };
  });
  const copyCount = async () => (await trial()).standins.length, paidCount = async () => (await trial()).standins.filter((s) => s.status === "paid").length;

  // 1. Sign in.
  await page.goto(`${ORIGIN}/pilot`);
  await page.getByRole("link", { name: "Continue with Google" }).waitFor();
  ok(await page.getByText(COPY.whatIsLine).isVisible(), `${tag}: step 1 says what the trial is`);
  await shot(page, `pilot-1-signin-${tag}`);
  await page.getByRole("link", { name: "Continue with Google" }).click();

  // 2. Your limit, the company, who reads.
  await page.getByRole("heading", { name: COPY.limitHead }).waitFor();
  ok(page.url().endsWith("/pilot#signed-in"), `${tag}: back on /pilot after the sign-in`);
  ok(await page.getByText("Anthropic in the United States").isVisible(), `${tag}: who reads the invoices is said before any upload`);
  await page.locator("#company").fill("Veldhoven Bikes");
  await page.locator('input[type=range]').fill("500");
  await shot(page, `pilot-2-limit-${tag}`);
  await page.getByRole("button", { name: COPY.create }).click();

  // 3. Your invoices.
  await page.getByRole("heading", { name: COPY.invoicesHead }).waitFor({ timeout: 30_000 });
  await page.locator('input[type=file]').setInputFiles(paths);
  await page.getByText("€318.40").waitFor({ timeout: 60_000 });
  await page.getByText("€760.00").waitFor({ timeout: 60_000 });
  await page.getByText("€2,904.00").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(300);
  const rows = await page.locator(".card .row").allInnerTexts();
  ok(rows.some((r) => /318\.40/.test(r) && /Would pay/.test(r)), `${tag}: the supplier on file under the limit: would pay`);
  ok(rows.some((r) => /2,904\.00/.test(r) && /Needs you/.test(r)), `${tag}: the real account above the limit: needs you`);
  ok(rows.some((r) => /760\.00/.test(r) && /Held/.test(r)), `${tag}: the changed bank account: held`);
  ok(!(await page.content()).includes("NL02ABNA0123456789"), `${tag}: no IBAN on the page, only its last four`);
  await shot(page, `pilot-3-invoices-${tag}`);
  await page.getByRole("button", { name: COPY.next }).click();

  // 4. Sign one: the test copy, Face ID (and the post-quantum key where the passkey has a PRF), one cent changed.
  await page.getByRole("heading", { name: COPY.signHead }).waitFor();
  const step = page.locator("#step");
  const pick = () => page.locator(".card .row").filter({ hasText: "2,904.00" }).first().getByRole("button", { name: COPY.pick }).click();
  const copyWaits = (word: string) => page.getByRole("button", { name: word }).waitFor({ timeout: 30_000 });
  // The copy is asked for twice, with a reload in between: each time the same one waits, and nothing says it is signed or paid.
  await pick();
  await copyWaits(COPY.setUp);
  await page.reload();
  await copyWaits(COPY.setUp);
  ok(await page.getByRole("heading", { name: COPY.signHead }).isVisible(), `${tag}: a reload before the signature comes back to the copy that waits`);
  await pick();
  await copyWaits(COPY.setUp);
  const before = await step.innerText();
  ok(await copyCount() === 1 && await page.getByRole("button", { name: COPY.setUp }).count() === 1, `${tag}: asked for twice, the test copy is made once`);
  ok(![COPY.paid, COPY.signedLine, COPY.refused].some((w) => before.includes(w)), `${tag}: before the signature the page says neither signed, refused nor paid`);
  await page.getByRole("button", { name: COPY.setUp }).click();
  await copyWaits(COPY.sign);
  ok(await step.getByText(prf ? COPY.pqMade : COPY.pqNone).isVisible(), `${tag}: the device's key is said: ${prf ? "Face ID and a post-quantum key" : "Face ID alone"}`);
  if (lost) {
    // The connection goes right after the signature: both payment calls get no answer. The page says it does not know, and
    // after a reload one more Face ID over the same terms finishes the payment.
    await page.route("**/v1/engine/proposals/*/pay", (route) => route.abort());
    await page.getByRole("button", { name: COPY.sign }).click();
    await step.getByText(COPY.payUnknown).waitFor({ timeout: 30_000 });
    const said = await step.innerText();
    ok(said.includes(COPY.oneUnknown) && !said.includes(COPY.refused) && !said.includes(COPY.paid), `${tag}: no answer from the payment: the page says neither refused nor paid`);
    await shot(page, `pilot-4-no-answer-${tag}`);
    await page.unroute("**/v1/engine/proposals/*/pay");
    await page.reload();
    await copyWaits(COPY.finish);
    ok(await step.getByText(COPY.signedBefore).isVisible() && await page.getByRole("button", { name: COPY.sign }).count() === 0, `${tag}: a reload after the signature: signed, not paid, and one button to finish`);
    await shot(page, `pilot-4-finish-${tag}`);
    // Left open until the terms ran out (the engine's own answer to that, test/pilot-five.test.ts): the page says too late
    // and not paid, never that the change got through, asks nothing more, and offers the copy again.
    let asks = 0;
    const layers = { signature: { verified: false, reason: "This signature is over other terms than the ones on screen. Nothing was paid." }, executor: { accepted: false, said: "expired; approval void" } };
    await page.route("**/v1/engine/proposals/*/pay", (route) => { asks++; return route.fulfill({ json: { outcome: "expired", layers, transfers_before: 0, transfers_after: 0, settled: null } }); });
    await page.getByRole("button", { name: COPY.finish }).click();
    await step.getByText(COPY.late).waitFor({ timeout: 30_000 });
    const late = await step.innerText();
    ok(asks === 1 && ![COPY.notRefused, COPY.refused, COPY.paid].some((w) => late.includes(w)), `${tag}: past their time: not paid, and no word that the change got through (${asks} payment call)`);
    ok(await step.locator(".seal-slot canvas, .seal-slot svg").count() > 0, `${tag}: past their time: the seal of what was signed is drawn, not an empty box`);
    await shot(page, `pilot-4-late-${tag}`);
    await page.unroute("**/v1/engine/proposals/*/pay");
    await step.locator(".card .x").last().getByRole("button", { name: COPY.pick }).click();
    await copyWaits(COPY.finish);
    await page.getByRole("button", { name: COPY.finish }).click();
  } else await page.getByRole("button", { name: COPY.sign }).click();
  await page.locator("#step").getByText(COPY.refused).waitFor({ timeout: 30_000 });
  // The words follow what the engine recorded for this payment (both signatures, or the passkey's alone), once it is paid.
  await page.locator("#step").getByText(prf ? COPY.signedBoth : COPY.signedPasskey).waitFor({ timeout: 30_000 }).catch(() => undefined);
  ok(await page.locator("#step").locator(".purser-note canvas").count() > 0, `${tag}: the payment note is drawn`);
  ok(await page.locator("#step").getByText(prf ? COPY.signedBoth : COPY.signedPasskey).isVisible(), `${tag}: signed ${prf ? "with both" : "with Face ID alone"}`);
  await page.locator("#step").getByText("Paid in sandbox").first().waitFor({ timeout: 30_000 }).catch(() => undefined);
  ok(await page.locator("#step").getByText("Paid in sandbox").first().isVisible(), `${tag}: the exact terms paid on the simulated bank`);
  ok(await step.getByText(COPY.refused).isVisible() && await paidCount() === 1, `${tag}: one cent more was refused, and the bank paid once`);
  await page.waitForTimeout(1800); // the seal prints itself in about 1.5 s
  await shot(page, `pilot-4-sign-${tag}`);
  // The button goes to the report, and so does a reload after the payment: never the signing again.
  if (lost) await page.reload();
  else await page.getByRole("button", { name: COPY.toReport }).click();
  await page.getByRole("heading", { name: COPY.reportHead }).waitFor({ timeout: 30_000 });
  ok(await copyCount() === 1 && await paidCount() === 1, `${tag}: after the payment the report opens, and nothing is paid again`);

  // 5. Report, its link, print, book, delete.
  await page.getByRole("heading", { name: COPY.reportHead }).waitFor();
  await page.getByRole("button", { name: COPY.share }).click();
  await page.getByRole("button", { name: COPY.copied }).waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  ok(/\/pilot\/r\/[0-9a-f]{32}\.\d{10}\./.test(link), `${tag}: a signed report link was copied`);
  await page.waitForTimeout(1800); // the seal prints itself in about 1.5 s
  await shot(page, `pilot-5-report-${tag}`);
  const shared = await browser.newContext({ viewport: { width, height: width >= 1000 ? 900 : 844 }, deviceScaleFactor: 2, colorScheme: SCHEME });
  const sp = await shared.newPage();
  await sp.goto(link);
  ok(await sp.getByRole("heading", { name: "What Purser would have done" }).isVisible(), `${tag}: the link opens the report in another browser`);
  const html = await sp.content();
  ok(!/Frame Supply|Bergtex|FS-2026|BTX-2026|NL02ABNA|ada@/.test(html), `${tag}: the shared report shows no supplier, number, IBAN or e-mail`);
  ok(html.includes(prf ? "Signed with a passkey and a post-quantum key" : "Signed with a passkey alone"), `${tag}: the shared report says which signatures the approval carried`);
  await sp.waitForTimeout(1800); // the seal prints itself in about 1.5 s
  await shot(sp, `pilot-report-shared-${tag}`);
  await shared.close();
  ok(await page.getByRole("link", { name: COPY.askPilot }).count() === 1, `${tag}: one way to a pilot on the report`);
  ok(await page.getByRole("link", { name: COPY.askPilot }).getAttribute("href") === "https://purseragent.com/business#pilot", `${tag}: Ask for a pilot goes to /business#pilot`);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: COPY.deleteNow }).click();
  await page.getByRole("heading", { name: COPY.deleted }).waitFor({ timeout: 30_000 });
  const gone = await (await fetch(link)).status;
  ok(gone === 404, `${tag}: after delete the report link is gone (${gone})`);
  ok(errors.length === 0, `${tag}: no page errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  await ctx.close();
}

try {
  await walk(1440, true, false);
  who = "bram@veldhoven.example";
  await walk(390, false, true);
} catch (e) {
  failed++;
  console.log(`FAIL  ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
