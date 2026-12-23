// The Purser PQ Authenticator end to end (4 Dec), in Chromium with the extension loaded, against a local Purser Cloud
// with a real engine (test money, stand-in bank, nothing beyond localhost). The company's approval key is a hardware
// passkey (Chromium's virtual authenticator on the page's tab, ES256 as platforms make today); the extension adds the
// post-quantum leg (ML-DSA-87, the highest the page offers), unlocked by the platform passkey's PRF (a second virtual
// authenticator, on the extension's own window). Then:
//   - the leg is bound (both keys sign the binding), a payment is approved with BOTH signatures, and paid;
//   - refused: ES256 alone, ML-DSA alone, the terms changed by one cent after signing (the execution guard), a page
//     claim that does not hash to the challenge (the extension, in its own window), an origin not on the allow list
//     (no wrapper, nothing reaches the extension), and a wrong PIN (the key store stays locked).
// npx tsx test/browser/pq-authenticator.check.ts [screenshot dir]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { PQ_LEG_PAGE_JS } from "../../src/passkey/pqLegPage.js";
import { ENROL_HARDWARE, pageApi, pqCloud } from "./support/pqCloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };

const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "pq-ext-"));
const ext = join(tmp, "extension");
// A dev build: only it allows http://localhost, where this check serves Purser (a release build refuses it).
execFileSync(process.execPath, [new URL("../../pq-authenticator/build.mjs", import.meta.url).pathname, "--dev", ext], { stdio: "inherit" });
const cloud = await pqCloud();
const { origin } = cloud;

async function launch(profile: string): Promise<BrowserContext> {
  // Chromium's new headless runs extensions (the headless shell does not): channel "chromium".
  return chromium.launchPersistentContext(join(tmp, profile), { channel: "chromium", headless: process.env.HEADED !== "1", viewport: { width: 1000, height: 800 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
}
async function virtualAuthenticator(ctx: BrowserContext, p: Page, prf: boolean): Promise<void> {
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, ...(prf ? { hasPrf: true } : {}) } });
}
/** The extension's window (one, reused per request): waits for it to show request `n` (its title), then returns it. */
async function windowShowing(ctx: BrowserContext, title: RegExp, known?: Page): Promise<Page> {
  const w = known ?? (ctx.pages().find((p) => p.url().includes("/confirm.html")) ?? await ctx.waitForEvent("page", { predicate: (p) => p.url().includes("/confirm.html"), timeout: 20_000 }));
  await w.locator("#title").filter({ hasText: title }).waitFor({ timeout: 20_000 });
  return w;
}

const ctx = await launch("profile-a");
const errors: string[] = [];
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${origin}/try/full?v=1`);
ok(await page.evaluate(() => (window as { __purserPq?: boolean }).__purserPq === true), "the extension's wrapper is on Purser's page (localhost is on the allow list)");
await virtualAuthenticator(ctx, page, false);
await page.evaluate(pageApi(cloud.session));
await page.evaluate(PQ_LEG_PAGE_JS);

// 1. The hardware passkey: the extension lets it through to the browser's own WebAuthn, untouched.
const hw = await page.evaluate(ENROL_HARDWARE) as { status: number; json: { credential_id?: string }; alg: number };
ok(hw.status === 200 && hw.alg === -7, `the hardware passkey (ES256, the browser's own authenticator) is the company's approval key (${hw.status}, alg ${hw.alg})`);
ok(!ctx.pages().some((p) => p.url().includes("/confirm.html")), "and the extension took no part in it (no window)");
const hwId = hw.json.credential_id!;

// 2. Bind the post-quantum leg: the extension's window asks to set up, with this device's platform passkey (PRF).
const binding = page.evaluate(() => (window as unknown as { PurserPqLeg: { bind(a: unknown): Promise<unknown> } }).PurserPqLeg.bind((window as unknown as { __api: unknown }).__api)) as Promise<{ status: number; json: { label?: string; credential_id?: string }; pq: string; partner: string }>;
let win = await windowShowing(ctx, /Create your post-quantum key/);
win.on("pageerror", (e) => errors.push(`window: ${String(e)}`));
await virtualAuthenticator(ctx, win, true);
ok((await win.locator("#origin").innerText()) === origin, `the window names the requesting origin itself (${origin})`);
await shot(win, "1-create-setup");
await win.locator("#setup-prf").click();
win = await windowShowing(ctx, /Bind this post-quantum key/, win);
await shot(win, "2-bind");
await win.locator("#approve-prf").click();
const bound = await binding;
ok(bound.status === 200 && bound.partner === hwId, `the leg is bound to the hardware passkey (${bound.status} ${JSON.stringify(bound.json).slice(0, 200)})`);
ok(bound.json.label === "post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)", `labelled "${bound.json.label}" (ML-DSA-87: the highest the page offered)`);
const pqId = bound.pq;
const st = await cloud.call("GET", "/v1/engine");
ok(JSON.stringify(st.json.pq ?? {}).includes(pqId), "the engine's status lists the leg and that every approval now needs it");

// 3. A payment: both signatures over the same terms; the window shows the payee and the amount from the terms.
const proposal = (await cloud.call("POST", `/v1/engine/invoices/${cloud.invoice}/pay`)).json.proposal as { id: string; challenge: string; terms_sha256: string };
const terms = (await cloud.call("GET", `/v1/engine/proposals/${proposal.id}/terms`)).json.terms as Record<string, string>;
const signing = page.evaluate(([p, t, h, q]) => (window as unknown as { PurserPqLeg: { approve(...a: unknown[]): Promise<unknown> } }).PurserPqLeg.approve(p, t, h, q), [proposal, terms, hwId, pqId] as const) as Promise<{ credential: { id: string }; pq: { id: string } }>;
win = await windowShowing(ctx, /Approve this payment/, win);
const shown = await win.locator("#what").innerText();
ok(shown.includes(terms.beneficiary_name!) && shown.includes(terms.amount!), `the window shows the payee and the amount from the terms (${terms.beneficiary_name}, ${terms.amount} ${terms.currency})`);
ok(shown.includes(proposal.terms_sha256), "and the terms' SHA-256 it computed itself, equal to the proposal's");
await shot(win, "3-approve");
await win.locator("#approve-prf").click();
const signed = await signing;
ok(signed.credential.id === hwId && signed.pq.id === pqId, "two signatures: the hardware passkey's and the leg's");

const approve = (body: Record<string, unknown>) => cloud.call("POST", `/v1/engine/proposals/${proposal.id}/approve`, { terms_sha256: proposal.terms_sha256, ...body });
const es256Only = await approve({ credential: signed.credential });
ok(es256Only.json.status === "refused" && /post-quantum one is missing/.test(String(es256Only.json.message)), `ES256 alone is refused (${String(es256Only.json.message).slice(0, 90)})`);
const mlDsaOnly = await approve({ credential: signed.pq });
ok(mlDsaOnly.json.status === "refused" && /alone approves nothing/.test(String(mlDsaOnly.json.message)), `ML-DSA alone is refused (${String(mlDsaOnly.json.message).slice(0, 90)})`);
const both = await approve({ credential: signed.credential, pq: signed.pq });
ok(both.json.status === "approved", `both signatures approve (${both.json.status}: ${String(both.json.message).slice(0, 80)})`);
const cent = await cloud.call("POST", `/v1/engine/proposals/${proposal.id}/pay`, { terms: { ...terms, amount: (Number(terms.amount) + 0.01).toFixed(2) }, credential: signed.credential, pq: signed.pq });
ok(cent.json.outcome === "refused" && cent.json.transfers_after === cent.json.transfers_before, `one cent changed after signing: refused, nothing moved (${String((cent.json.layers as { signature?: { reason?: string } })?.signature?.reason).slice(0, 90)})`);
const paid = await cloud.call("POST", `/v1/engine/proposals/${proposal.id}/pay`, { terms, credential: signed.credential, pq: signed.pq });
ok(paid.json.outcome === "paid", `the exact terms, both signatures: the execution guard accepts and it is paid (${paid.json.outcome})`);
await shot(page, "4-page-after-pay");

// 4. A page claim that does not hash to the challenge: the extension refuses in its own window; nothing is signed.
const lie = page.evaluate(async ([p, t, q]) => {
  const L = (window as unknown as { PurserPqLeg: { sign(c: Uint8Array, id: string, claim: unknown): Promise<unknown> } }).PurserPqLeg;
  const challenge = Uint8Array.from(atob(p.challenge.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((p.challenge.length + 3) % 4)), (c) => c.charCodeAt(0));
  try { await L.sign(challenge, q, { terms: { ...t, amount: "1.00" } }); return "signed"; } catch (e) { return `${(e as Error).name}: ${(e as Error).message}`; }
}, [proposal, terms, pqId] as const);
win = await windowShowing(ctx, /Refused: nothing was signed/, win);
const said = await lie;
ok(said.startsWith("NotAllowedError") && /not the one of the terms shown here/.test(said), `a challenge that is not the shown terms' is refused by the extension (${said.slice(0, 110)})`);
await shot(win, "5-refused-mismatch");

// 5. An origin not on the allow list (127.0.0.1 is not localhost): no wrapper, and the extension is never asked.
const other = await ctx.newPage();
await other.goto(`http://127.0.0.1:${cloud.port}/try/full?v=1`);
ok(await other.evaluate(() => (window as { __purserPq?: boolean }).__purserPq === undefined), "an origin not on the allow list gets no wrapper: navigator.credentials is the browser's own");
const before = (await win.locator("#title").innerText());
const elsewhere = await other.evaluate(async (id) => {
  const raw = Uint8Array.from(atob(id.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((id.length + 3) % 4)), (c) => c.charCodeAt(0));
  try { await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), allowCredentials: [{ type: "public-key", id: raw }], timeout: 3000 } }); return "signed"; } catch (e) { return (e as Error).name; }
}, pqId);
ok(elsewhere !== "signed" && (await win.locator("#title").innerText()) === before, `and asking for the post-quantum key there gets nothing (${elsewhere}); the extension's window never moved`);
await other.close();
ok(errors.length === 0, `no page or window error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
await ctx.close();

// 6. A wrong PIN does not unlock (a second profile, set up with a PIN only: the weaker fallback).
const ctx2 = await launch("profile-b");
const p2 = await ctx2.newPage();
await p2.goto(`${origin}/try/full?v=1`);
await p2.evaluate(PQ_LEG_PAGE_JS);
const made = p2.evaluate(async () => {
  const c = await navigator.credentials.create({ publicKey: { rp: { id: "localhost", name: "Purser" }, user: { id: new Uint8Array([1, 2, 3]), name: "pin test", displayName: "pin test" }, challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: "public-key", alg: -49 }], extensions: { purserPqLeg: { partner_credential_id: "hardware-key-id-0001" } } as AuthenticationExtensionsClientInputs } }) as PublicKeyCredential;
  return c.id;
});
let w2 = await windowShowing(ctx2, /Create your post-quantum key/);
await w2.locator("#setup-pin").fill("correct horse 42");
await w2.locator("#setup-pin-only").click();
const pinKey = await made;
const terms2 = { schema: "purser.terms/v1", kind: "invoice_payment", proposal_id: "P-PIN", expires_at: "2026-12-31T00:00:00Z", beneficiary_name: "Bergtex Textil GmbH", amount: "10.00", currency: "EUR" };
const canon = (v: unknown): string => v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);
const hash2 = createHash("sha256").update(canon(terms2)).digest("hex");
const pinSign = p2.evaluate(async ([id, t, h]) => {
  const L = (window as unknown as { PurserPqLeg: { sign(c: Uint8Array, id: string, claim: unknown): Promise<unknown>; tagged(h: string): Promise<Uint8Array> } }).PurserPqLeg;
  try { await L.sign(await L.tagged(h), id, { terms: t }); return "signed"; } catch (e) { return `${(e as Error).name}: ${(e as Error).message}`; }
}, [pinKey, terms2, hash2] as const);
w2 = await windowShowing(ctx2, /Approve this payment/, w2);
await w2.locator("#pin").fill("wrong horse 42");
await w2.locator("#approve-pin").click();
await w2.locator("#status").filter({ hasText: /wrong PIN: 7 tries left/ }).waitFor({ timeout: 20_000 });
ok(true, "a wrong PIN does not unlock the key store: \"wrong PIN: 7 tries left\", nothing signed");
await shot(w2, "6-wrong-pin");
await w2.locator("#pin").fill("correct horse 42");
await w2.locator("#approve-pin").click();
ok((await pinSign) === "signed", "the right PIN unlocks it (the signature says purser-uv \"pin\", which a company refuses unless it allows the weaker fallback)");
await ctx2.close();

await cloud.close();
console.log(failed ? `\npq-authenticator check: ${failed} problem(s)` : "\npq-authenticator check passes: a post-quantum leg bound and paying beside the hardware passkey; ES256 alone, ML-DSA alone, one cent, a mismatched claim, another origin and a wrong PIN refused");
process.exit(failed ? 1 : 0);
