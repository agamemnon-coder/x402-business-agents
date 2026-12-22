// The pilot in 5 minutes, end to end in Chromium (21 Dec 2026; cloud/src/try/pilotFive.ts, pilotFivePage.ts): /pilot
// from the sign-in (Google, faked: its authorization page answered here, its token endpoint a fake) to the shared
// report, on the real cloud with a real engine in this process (test money on the stand-in bank, no network beyond
// localhost). Two visitors: at 1440 px with a passkey that has a PRF (Face ID and a post-quantum key, ML-DSA-87, in the
// console's own worker), and at 390 px with one that has none (Face ID alone, labelled). Each drops three PDFs of its
// own (a real account above the limit, a known supplier under it, a changed bank account), signs a test copy, sees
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
import { COPY_NL, nlText } from "../../cloud/src/try/pilotFiveNl.js";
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

async function walk(width: number, prf: boolean, nl = false): Promise<void> {
  const tag = `${width >= 1000 ? "1440" : "390"}${nl ? "-nl" : ""}`;
  // The page's words in the language walked; an amount in its figures (€2,904.00, € 2.904,00).
  const W = nl ? COPY_NL : COPY, x = (s: string) => (nl ? nlText(s) : s), eur = (n: string) => (nl ? `€\u00a0${n.replace(/[.,]/g, (c) => (c === "," ? "." : ","))}` : `€${n}`);
  // In Dutch no English sentence is left on the page: these are words of ours only, never a supplier's or a name.
  // "was" is not in the list: it is Dutch too ("een nummer dat al bekend was"). Every sentence is checked in test/pilot-five-nl.test.ts.
  const dutch = async (step: string) => { if (!nl) return; const t = await page.locator("#main").innerText(); const en = t.match(/\b(?:the|your|you|with|under|above|paid|held|signed|invoices?)\b/gi); ok(!en, `${tag}: ${step} has no English left${en ? `: ${[...new Set(en)].join(", ")}` : ""}`); };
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

  // 1. Sign in.
  await page.goto(`${ORIGIN}/pilot`);
  if (nl) await page.getByRole("link", { name: "Nederlands" }).click();
  await page.getByRole("link", { name: x("Continue with {n}").replace("{n}", "Google") }).waitFor();
  ok(await page.getByText(W.whatIsLine).isVisible(), `${tag}: step 1 says what the trial is`);
  await dutch("sign-in");
  await shot(page, `pilot-1-signin-${tag}`);
  await page.getByRole("link", { name: x("Continue with {n}").replace("{n}", "Google") }).click();

  // 2. Your limit, the company, who reads.
  await page.getByRole("heading", { name: W.limitHead }).waitFor();
  ok(page.url().endsWith(nl ? "/pilot?lang=nl#signed-in" : "/pilot#signed-in"), `${tag}: back on /pilot after the sign-in`);
  ok(await page.getByText(nl ? "Anthropic in de Verenigde Staten" : "Anthropic in the United States").isVisible(), `${tag}: who reads the invoices is said before any upload`);
  await page.locator("#company").fill("Veldhoven Bikes");
  await page.locator('input[type=range]').fill("500");
  await dutch("the limit");
  await shot(page, `pilot-2-limit-${tag}`);
  await page.getByRole("button", { name: W.create }).click();

  // 3. Your invoices.
  await page.getByRole("heading", { name: W.invoicesHead }).waitFor({ timeout: 30_000 });
  await page.locator('input[type=file]').setInputFiles(paths);
  await page.getByText(eur("318.40")).waitFor({ timeout: 60_000 });
  await page.getByText(eur("760.00")).waitFor({ timeout: 60_000 });
  await page.getByText(eur("2,904.00")).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(300);
  const rows = await page.locator(".card .row").allInnerTexts();
  ok(rows.some((r) => r.includes(eur("318.40")) && r.includes(x("Would pay"))), `${tag}: the supplier on file under the limit: would pay`);
  ok(rows.some((r) => r.includes(eur("2,904.00")) && r.includes(x("Needs you"))), `${tag}: the real account above the limit: needs you`);
  ok(rows.some((r) => r.includes(eur("760.00")) && r.includes(x("Held"))), `${tag}: the changed bank account: held`);
  ok(!(await page.content()).includes("NL02ABNA0123456789"), `${tag}: no IBAN on the page, only its last four`);
  await dutch("the invoices");
  await shot(page, `pilot-3-invoices-${tag}`);
  await page.getByRole("button", { name: W.next }).click();

  // 4. Sign one: the test copy, Face ID (and the post-quantum key where the passkey has a PRF), one cent changed.
  await page.getByRole("heading", { name: W.signHead }).waitFor();
  const frame = page.locator(".card .row").filter({ hasText: eur("2,904.00") }).first();
  // An answer that names no payee: a sentence, and no button to sign.
  await page.route("**/v1/engine/invoices/*/pay", (r) => r.fulfill({ json: { proposal: { id: "P-0000", kind: "supplier_payment", status: "PENDING_APPROVAL", facts: [["Amount", eur("2,904.00")]], warnings: [] } } }));
  await frame.getByRole("button", { name: W.pick }).click();
  await page.getByText(nl ? "geen knop om te tekenen" : "there is no button to sign").waitFor({ timeout: 30_000 });
  ok(!(await page.getByRole("button", { name: W.setUp }).isVisible()) && !(await page.getByRole("button", { name: W.sign }).isVisible()), `${tag}: no payee in the engine's answer, no button to sign`);
  await page.unroute("**/v1/engine/invoices/*/pay");
  await frame.getByRole("button", { name: W.pick }).click();
  await page.getByRole("button", { name: W.setUp }).click();
  await page.getByRole("button", { name: W.sign }).waitFor({ timeout: 30_000 });
  ok(await page.locator("#step").getByText(prf ? W.pqMade : W.pqNone).isVisible(), `${tag}: the device's key is said: ${prf ? "Face ID and a post-quantum key" : "Face ID alone"}`);
  await page.getByRole("button", { name: W.sign }).click();
  await page.locator("#step").getByText(W.refused).waitFor({ timeout: 30_000 });
  // The words follow what the engine recorded for this payment (both signatures, or the passkey's alone), once it is paid.
  await page.locator("#step").getByText(prf ? W.signedBoth : W.signedPasskey).waitFor({ timeout: 30_000 }).catch(() => undefined);
  ok(await page.locator("#step").locator(".purser-note canvas").count() > 0, `${tag}: the payment note is drawn`);
  ok(await page.locator("#step").getByText(prf ? W.signedBoth : W.signedPasskey).isVisible(), `${tag}: signed ${prf ? "with both" : "with Face ID alone"}`);
  await page.locator("#step").getByText(x("Paid in sandbox")).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
  ok(await page.locator("#step").getByText(x("Paid in sandbox")).first().isVisible(), `${tag}: the exact terms paid on the simulated bank`);
  await page.waitForTimeout(1800); // the seal prints itself in about 1.5 s
  await dutch("signing");
  await shot(page, `pilot-4-sign-${tag}`);
  await page.getByRole("button", { name: W.toReport }).click();

  // 5. Report, its link, print, book, delete.
  await page.getByRole("heading", { name: W.reportHead }).waitFor();
  await page.getByRole("button", { name: W.share }).click();
  await page.getByRole("button", { name: W.copied }).waitFor();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  ok(/\/pilot\/r\/[0-9a-f]{32}\.\d{10}\./.test(link), `${tag}: a signed report link was copied`);
  await page.waitForTimeout(1800); // the seal prints itself in about 1.5 s
  await dutch("the report");
  await shot(page, `pilot-5-report-${tag}`);
  const shared = await browser.newContext({ viewport: { width, height: width >= 1000 ? 900 : 844 }, deviceScaleFactor: 2, colorScheme: SCHEME });
  const sp = await shared.newPage();
  await sp.goto(link);
  ok(await sp.getByRole("heading", { name: W.reportHead }).isVisible(), `${tag}: the link opens the report in another browser`);
  const html = await sp.content();
  ok(!/Frame Supply|Bergtex|FS-2026|BTX-2026|NL02ABNA|ada@/.test(html), `${tag}: the shared report shows no supplier, number, IBAN or e-mail`);
  ok(html.includes(nl ? (prf ? "Getekend met een passkey en een post-quantumsleutel" : "Getekend met alleen een passkey") : prf ? "Signed with a passkey and a post-quantum key" : "Signed with a passkey alone"), `${tag}: the shared report says which signatures the approval carried`);
  await sp.waitForTimeout(1800); // the seal prints itself in about 1.5 s
  await shot(sp, `pilot-report-shared-${tag}`);
  await shared.close();
  ok(await page.getByRole("link", { name: W.askPilot }).count() === 1, `${tag}: one way to a pilot on the report`);
  ok(await page.getByRole("link", { name: W.askPilot }).getAttribute("href") === "https://purseragent.com/business#pilot", `${tag}: Ask for a pilot goes to /business#pilot`);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: W.deleteNow }).click();
  await page.getByRole("heading", { name: W.deleted }).waitFor({ timeout: 30_000 });
  const gone = await (await fetch(link)).status;
  ok(gone === 404, `${tag}: after delete the report link is gone (${gone})`);
  ok(errors.length === 0, `${tag}: no page errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  await ctx.close();
}

try {
  await walk(1440, true);
  who = "bram@veldhoven.example";
  await walk(390, false);
  who = "karin@veldhoven.example";
  await walk(390, true, true);
} catch (e) {
  failed++;
  console.log(`FAIL  ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
