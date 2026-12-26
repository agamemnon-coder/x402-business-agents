// The CFO's dedicated approval screen (/approve/{proposal}, cloud/src/approveView.ts) in Chromium, on this machine: a
// test company (test money, the stand-in bank) on the cloud's own request handler, its owner signed in, an approval
// passkey made in the browser's virtual authenticator, a sample invoice filed for approval. Then the screen at a phone
// (360 px) and a laptop (1280 px), in English and Dutch, light and dark. It checks: the amount and payee are in the first
// screen, every element at the top (amount, currency, payee, the whole signed account) shows the signed field it names (X-591-100),
// under it in plain words what else changes what leaves or who gets it; every signed field is listed under its own name and
// nothing else (the list equals the canonical terms' leaves) under one closed line that says how many there are, and the
// button is within the first two phone screens,
// nothing is wider than the phone (no horizontal scroll), every link and button is at least 44 px tall and the button
// at least 48 px and says the amount (X-591-102), the amount has its spoken form, the page's language is set, no console
// or CSP error and no request to any other host; with axe-core given, no serious or critical axe violation (WCAG 2.0 to
// 2.2 A and AA and best practices) at either width (P06-046); then the approval itself, with the virtual passkey over
// the challenge the page derived, which the engine accepts and pays (test money).
// npx tsx test/browser/approve-view.check.ts [screenshot dir] [axe.min.js from scripts/a11y-axe-fetch.sh]
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { testCloud } from "../support/cloud.js";
import { smallTaps } from "./tapTargets.js";

const shots = process.argv[2] ?? "";
const AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";

const c = testCloud({ engine: true });
const A = await c.tenant("northwind");
const ORIGIN = c.env.origin; // https://cloud.test: served below by the cloud's own handler, through the browser's routing
const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
const filed = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session });
const proposal = filed.json.proposal as { id: string; terms_sha256: string };
ok(filed.status === 200 && !!proposal?.id, "a sample invoice is filed for the CFO's approval");
const terms = (await c.req("GET", `/v1/engine/proposals/${proposal.id}/terms`, { key: A.session })).json as unknown as { canonical: string };
const leaves = (v: unknown, path = ""): string[] => {
  if (v !== null && typeof v === "object") {
    const ks = Array.isArray(v) ? v.map((_, i) => i) : Object.keys(v).sort();
    return ks.length ? ks.flatMap((k) => leaves((v as Record<string | number, unknown>)[k], Array.isArray(v) ? `${path}[${k}]` : `${path ? `${path}.` : ""}${k}`)) : [path];
  }
  return [path];
};
const signed = JSON.parse(terms.canonical) as Record<string, unknown>;
const signedPaths = leaves(signed);

const require = createRequire(import.meta.url);
const { chromium } = require("playwright") as typeof import("playwright");
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const session = JSON.stringify({ token: A.session, exp: Date.now() + 14 * 60_000, slug: "northwind" });

async function context(o: { width: number; height: number; lang: "en" | "nl"; dark?: boolean; bypassCSP?: boolean }) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: shots ? 2 : 1, colorScheme: o.dark ? "dark" : "light", locale: o.lang === "nl" ? "nl-NL" : "en-GB", ...(o.bypassCSP ? { bypassCSP: true } : {}) });
  const other: string[] = [];
  // The cloud answers every request to its origin; anything else would be a request to another host.
  await ctx.route("**/*", async (route) => {
    const r = route.request();
    if (!r.url().startsWith(ORIGIN)) { other.push(r.url()); return route.abort(); }
    // The session was made without a browser, above: named here, it would count as moved to another one, which asks for the passkey again.
    const { "user-agent": _, ...headers } = r.headers();
    const res = await c.fetch(r.url(), { method: r.method(), headers, ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  await ctx.addInitScript(([s, lang]) => { try { sessionStorage.setItem("purser.cloud.session", s); localStorage.setItem("purser.cloud.language", lang); } catch { /* none */ } }, [session, o.lang] as const);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { ctx, page, errors, other, cdp, authenticatorId };
}

// The approval passkey, made in the first context's authenticator as the console makes it (start, create, finish).
const first = await context({ width: 360, height: 780, lang: "en" });
await first.page.goto(`${ORIGIN}/approve/${proposal.id}`);
await first.page.waitForSelector("#av .note, #av-approve", { timeout: 20_000 });
ok(await first.page.isVisible("text=Set up your approval passkey in Purser Cloud first."), "without an approval passkey the screen says to set one up, and offers no button");
const made = await first.page.evaluate(`(async (token) => {
  const call = async (path, body) => { const r = await fetch(path, { method: "POST", headers: body ? { authorization: "Bearer " + token, "content-type": "application/json" } : { authorization: "Bearer " + token }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json() }; };
  const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  const from = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (x) => x.charCodeAt(0));
  const s = await call("/v1/engine/passkey/start");
  const cred = await navigator.credentials.create({ publicKey: { rp: s.json.rp, user: { id: new TextEncoder().encode(s.json.user.id), name: s.json.user.name, displayName: s.json.user.displayName }, challenge: from(s.json.challenge), pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none", timeout: 60000 } });
  const r = cred.response;
  return call("/v1/engine/passkey/finish", { code: s.json.code, credential: { id: cred.id, rawId: b64u(cred.rawId), type: cred.type, response: { clientDataJSON: b64u(r.clientDataJSON), attestationObject: b64u(r.attestationObject), transports: r.getTransports() }, clientExtensionResults: {} } });
})(${JSON.stringify(A.session)})`) as { status: number };
ok(made.status === 200, `the approval passkey is made in the browser (${made.status})`);
const credentials = (await first.cdp.send("WebAuthn.getCredentials", { authenticatorId: first.authenticatorId })).credentials;

/** The screen, checked and photographed at one size, language and scheme; the approval key copied into its authenticator. */
async function look(o: { width: number; height: number; lang: "en" | "nl"; dark?: boolean; name: string }) {
  const x = o.name === "phone-en" ? first : await context(o);
  if (x !== first) for (const cr of credentials) await x.cdp.send("WebAuthn.addCredential", { authenticatorId: x.authenticatorId, credential: cr });
  await x.page.goto(`${ORIGIN}/approve/${proposal.id}`);
  await x.page.waitForSelector("#av-approve", { timeout: 20_000 });
  // (A string: the test runner's transform would name the inner functions with a helper the page does not have.)
  const m = await x.page.evaluate(`(() => {
    const amount = document.getElementById("av-amount"), payee = document.getElementById("av-payee"), b = document.getElementById("av-approve");
    const r = (e) => e.getBoundingClientRect();
    return {
      lang: document.documentElement.lang, wide: document.documentElement.scrollWidth, inner: innerWidth, h: innerHeight,
      amountTop: r(amount).top, amountBottom: r(amount).bottom, payeeBottom: r(payee).bottom, amountText: amount.textContent, spoken: amount.nextElementSibling.textContent,
      buttonBottom: r(b).bottom, closed: !document.querySelector("details.exact-terms").open, all: document.querySelector("details.exact-terms > summary").textContent, raw: [...document.querySelectorAll("#av-open .left")].map((e) => e.textContent), open: document.getElementById("av-open").innerText,
      paths: [...document.querySelectorAll("#av-terms .row")].map((e) => e.dataset.path), button: { h: r(b).height, w: r(b).width, text: b.textContent },
      order: [...document.querySelectorAll("#av > *")].map((e) => e.className),
      top: [...document.querySelectorAll("#av .head [data-role]")].map((e) => ({ path: e.dataset.path, role: e.dataset.role, text: e.textContent })),
    };
  })()`) as { lang: string; wide: number; inner: number; h: number; amountTop: number; amountBottom: number; payeeBottom: number; amountText: string | null; spoken: string | null; paths: string[]; buttonBottom: number; closed: boolean; all: string; raw: string[]; open: string; button: { h: number; w: number; text: string | null }; order: string[]; top: { path: string; role: string; text: string }[] };
  ok(m.lang === o.lang, `${o.name}: the page's language is ${o.lang}`);
  ok(m.wide <= m.inner, `${o.name}: nothing is wider than the screen (${m.wide} <= ${m.inner})`);
  ok(m.amountTop >= 0 && m.payeeBottom <= m.h, `${o.name}: the amount and the payee are in the first screen (payee ends at ${Math.round(m.payeeBottom)} of ${m.h})`);
  ok(m.order[0] === "head" && m.order.indexOf("exact-terms") > 0 && m.order.indexOf("act") > m.order.indexOf("exact-terms"), `${o.name}: amount and payee first, then the exact terms, then the button (${m.order.join(" > ")})`);
  ok(m.closed && m.all === (o.lang === "nl" ? `Alle ${signedPaths.length} ondertekende velden` : `All ${signedPaths.length} signed fields`), `${o.name}: the machine-named fields are under one closed line (${m.all})`);
  ok(m.buttonBottom <= 2 * m.h, `${o.name}: the button is within the first two screens (${Math.round(m.buttonBottom)} of ${2 * m.h})`);
  ok(!m.raw.length && (o.lang === "nl" ? /Bankkosten, hoogstens[\s\S]*Je kunt tekenen tot/ : /Bank fees, at most[\s\S]*You can sign until/).test(m.open), `${o.name}: fees, the way and the last moment are open in words, and no field with an unexpected value (${m.open.replace(/\s+/g, " ")})`);
  ok(JSON.stringify(m.top.map((e) => e.role)) === JSON.stringify(["amount", "currency", "payee", "account"]), `${o.name}: the top shows the amount and currency, then the payee and the account (${m.top.map((e) => e.role).join(" > ")})`);
  for (const e of m.top) ok(showsSigned(e, o.lang), `${o.name}: the ${e.role} at the top (${e.text}) is the signed ${e.path} (${String(signed[e.path])})`);
  const small = await smallTaps(x.page, ["#av"]);
  ok(!small.length, `${o.name}: every link and button is at least 44 px tall${small.length ? `: ${small.map((t) => `${t.what} ${t.height} px`).join(", ")}` : ""}`);
  ok(JSON.stringify(m.paths) === JSON.stringify(signedPaths), `${o.name}: every signed field is listed under its own name, in canonical order, and nothing else (${m.paths.length} of ${signedPaths.length})`);
  ok(o.lang === "nl" ? /^EUR \d{1,3}(\.\d{3})*,\d{2}$/.test(m.amountText ?? "") : /^EUR \d{1,3}(,\d{3})*\.\d{2}$/.test(m.amountText ?? ""), `${o.name}: the amount in ${o.lang === "nl" ? "Dutch" : "English"} form (${m.amountText})`);
  ok(o.lang === "nl" ? /^\d+ euro( en \d+ cent)?$/.test(m.spoken ?? "") : /^[\d,]+ euros?( and \d+ cents?)?$/.test(m.spoken ?? ""), `${o.name}: the amount's spoken form for a screen reader (${m.spoken})`);
  ok(m.button.h >= 48 && (o.width > 600 || m.button.w >= o.width - 40) && (m.button.text ?? "").includes(m.amountText ?? "?"), `${o.name}: the button is at least 48 px tall, full width on a phone, and says the amount (${Math.round(m.button.h)} px: ${m.button.text})`);
  if (shots) {
    await x.page.screenshot({ path: `${shots}/approve-view-${o.name}.png` });
    await x.page.screenshot({ path: `${shots}/approve-view-${o.name}-full.png`, fullPage: true });
  }
  ok(!x.errors.length, `${o.name}: no console or CSP error${x.errors.length ? `: ${x.errors.join(" | ")}` : ""}`);
  ok(!x.other.length, `${o.name}: no request to any other host${x.other.length ? `: ${x.other.join(" ")}` : ""}`);
  return x;
}

/** What the top shows against the signed field it names, read here on its own (see test/cloud-approve-view.test.ts). */
function showsSigned(e: { path: string; role: string; text: string }, lang: "en" | "nl"): boolean {
  const f = String(signed[e.path]);
  if (e.role === "currency" || e.role === "payee") return e.text === f;
  if (e.role === "amount") {
    const [g, d] = lang === "nl" ? [".", ","] : [",", "."];
    const cur = `${String(signed.currency)} `;
    return e.text.startsWith(cur) && e.text.slice(cur.length).split(g).join("").replace(d, ".") === f;
  }
  const raw = f.replace(/ /g, "");
  if (e.path === "iban_last4") return e.text === `•••• ${raw}`;
  return e.text.split(" ").join("") === raw;
}

/** axe-core on the screen (P06-046), as scripts/a11y-axe.ts runs it: serious and critical violations fail. */
async function axe(o: { width: number; height: number; lang: "en" | "nl"; dark?: boolean; name: string }) {
  // The page's Trusted Types refuse axe's own DOM writes: axe runs in a context that bypasses the page's policy.
  const x = await context({ ...o, bypassCSP: true });
  await x.page.goto(`${ORIGIN}/approve/${proposal.id}`);
  await x.page.waitForSelector("#av-approve", { timeout: 20_000 });
  await x.page.evaluate(AXE);
  const r = await x.page.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] })`) as { violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] };
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const minor = r.violations.filter((v) => !bad.includes(v));
  ok(!bad.length, `${o.name}: axe finds no serious or critical violation${bad.length ? `: ${bad.map((v) => `${v.id} (${v.impact}) at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`).join("; ")}` : ""}${minor.length ? ` (moderate or minor: ${minor.map((v) => v.id).join(", ")})` : ""}`);
  await x.ctx.close();
}

await look({ width: 360, height: 780, lang: "en", name: "phone-en" });
await look({ width: 360, height: 780, lang: "nl", name: "phone-nl" });
await look({ width: 360, height: 780, lang: "en", dark: true, name: "phone-en-dark" });
const laptop = await look({ width: 1280, height: 860, lang: "en", name: "laptop-en" });
await look({ width: 1280, height: 860, lang: "nl", dark: true, name: "laptop-nl-dark" });

if (AXE) {
  await axe({ width: 360, height: 780, lang: "en", name: "axe phone-en" });
  await axe({ width: 360, height: 780, lang: "nl", dark: true, name: "axe phone-nl-dark" });
  await axe({ width: 1280, height: 860, lang: "en", name: "axe laptop-en" });
} else console.log("(no axe-core given: scripts/a11y-axe-fetch.sh <dir>, then pass <dir>/axe.min.js)");

// The approval: the virtual passkey signs the challenge the page derived; the engine verifies it and pays (test money).
await laptop.page.click("#av-approve");
await laptop.page.waitForSelector("#av .act .note.ok", { timeout: 30_000 });
const after = await c.req("GET", `/v1/engine/proposals/${proposal.id}`, { key: A.session });
const st = (after.json.proposal as { status: string }).status;
ok(["APPROVED", "EXECUTING", "EXECUTED"].includes(st), `approved on the screen: the engine verified the passkey over these exact terms (${st})`);
if (shots) await laptop.page.screenshot({ path: `${shots}/approve-view-laptop-en-approved.png` });
ok(!laptop.errors.length, `after approving: no console or CSP error${laptop.errors.length ? `: ${laptop.errors.join(" | ")}` : ""}`);

// After the signature (cloud/src/afterSign.ts): an answer that is lost, then a session that ended, in the real page.
const up2 = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
const second = (await c.req("POST", `/v1/engine/invoices/${(up2.json.invoice as { id: string }).id}/pay`, { key: A.session })).json.proposal as { id: string };
await laptop.page.route("**/approve", async (route) => {
  const r = route.request();
  if (r.method() !== "POST") return route.fallback();
  await c.fetch(r.url(), { method: "POST", headers: r.headers(), body: new Uint8Array(r.postDataBuffer()!) });
  await route.abort(); // stored and paid, and the answer never comes
});
await laptop.page.goto(`${ORIGIN}/approve/${second.id}`);
await laptop.page.click("#av-approve");
await laptop.page.waitForSelector("#av .act .note:has-text('went to the bank')", { timeout: 30_000 });
const told = (await laptop.page.textContent("#av .act")) ?? "";
ok(/did not arrive/.test(told) && !/Failed to fetch/.test(told) && await laptop.page.locator("#av-approve").count() === 0, `a lost answer: the page says where the payment stands (${told.trim().slice(0, 160)})`);
if (shots) await laptop.page.screenshot({ path: `${shots}/approve-view-laptop-en-lost.png` });
const gone = await browser.newContext({ viewport: { width: 360, height: 780 }, locale: "nl-NL" });
await gone.route("**/*", async (route) => {
  const r = route.request();
  if (!r.url().startsWith(ORIGIN)) return route.abort();
  const res = await c.fetch(r.url(), { method: r.method(), headers: r.headers(), ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
  await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
});
const out = await gone.newPage();
await out.goto(`${ORIGIN}/approve/${second.id}`);
await out.waitForSelector("#av-login", { timeout: 20_000 });
ok(((await out.locator("#av-login").boundingBox())?.height ?? 0) >= 48, "signed out: one button to log in, at least 48 px tall");
if (shots) await out.screenshot({ path: `${shots}/approve-view-phone-nl-signed-out.png` });
await out.click("#av-login");
await out.waitForURL(`${ORIGIN}/#/sign-in`, { timeout: 20_000 });
const back = await out.evaluate(() => JSON.parse(sessionStorage.getItem("purser.cloud.return") ?? "null") as { path?: string } | null);
ok(back?.path === `/approve/${second.id}`, `the sign-in knows which approval to open again (${back?.path})`);

await browser.close();
c.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
