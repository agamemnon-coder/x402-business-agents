// "Paid by itself" as an owner sees it (1 Jan 2027; cloud/src/selfPayView.ts): the row on the Security settings page from off
// to set up, refused, asked for, signed, made stricter and off, and the sentence on an invoice that was paid by itself and on
// one that waits. A made-up company whose supplier really mails its invoices through the cloud's own mail handling; test money.
// Each step is read back from the API. Then pictures at 1440, 390 and 320 px, light and dark, English and Dutch.
// npx tsx test/browser/self-pay.check.ts [screenshot dir]
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { useFieldKey } from "../../cloud/src/sealedFields.js";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { writeSelfPay } from "../../src/policy/selfPayRule.js";
import { ORIGIN, stepUpHeaders } from "../support/cloud.js";
import { selfPayCloud, selfPayWorld, type Proposal } from "../support/selfPayWorld.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const say = console.log;
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) say(...a); };
console.warn = () => {}; console.error = () => {};
const ok = (cond: unknown, what: string) => { if (!cond) failed++; say(`${cond ? "ok   " : "FAIL "} ${what}`); };

useFieldKey(randomBytes(32).toString("base64"));
const c = selfPayCloud(); c.clock.now = new Date();
const file = (at: string, type: string) => new Response(readFileSync(at), { headers: { "content-type": type } });
c.env.asset = async (path) => (path === "/assets/pdfjs.mjs" ? file(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), "text/javascript") : path === "/assets/inter.woff2" ? file("src/ui/inter.woff2", "font/woff2") : new Response("not found", { status: 404 }));
const w = await selfPayWorld(c, "northwind", { rule: null, alone: null });
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor' WHERE id = ?", [w.t.id]);
// The page comes from this machine; the cloud behind it is asked under its own address.
const server = createServer((req, res) => void (async () => {
  const chunks: Buffer[] = []; for await (const x of req) chunks.push(x as Buffer);
  const headers = { ...(req.headers as Record<string, string>) }; delete headers.host; if (headers.origin) headers.origin = ORIGIN;
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method!, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => k !== "strict-transport-security"))); res.end(Buffer.from(await r.arrayBuffer()));
})().catch((e: unknown) => { res.writeHead(500); res.end("the test world failed"); say(String(e)); }));
await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
const origin = `http://localhost:${(server.address() as { port: number }).port}`;
const up = (await stepUpHeaders(c, w.t.session, w.t.ownerPasskey))["x-purser-step-up"]!;
const session = { token: w.t.session, exp: Date.now() + 14 * 60_000, slug: "northwind", up: { token: up, exp: Date.now() + 280_000 } };
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const open = async (at: string, wait: string, lang: "en" | "nl", scheme: "light" | "dark", width: number) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: "Europe/Amsterdam", serviceWorkers: "block" });
  const p = await ctx.newPage(), errors: string[] = []; p.setDefaultTimeout(10_000);
  p.on("pageerror", (e) => errors.push(e.message));
  await ctx.addInitScript({ content: `window.__name=(f)=>f;try{localStorage.setItem('purser.cloud.language','${lang}')}catch(e){}if(window.top===window&&!sessionStorage.getItem('purser.cloud.session'))sessionStorage.setItem('purser.cloud.session',${scriptJson(JSON.stringify(session))})` });
  await p.goto(`${origin}/#${at}`); await p.waitForSelector(wait, { timeout: 30_000 });
  return { ctx, p, errors };
};
const state = () => w.engine().selfPayState();
const sign = async () => { const id = (w.db().prepare("SELECT proposal_id AS id FROM proposals WHERE kind = 'policy_change' AND status = 'PENDING_APPROVAL' ORDER BY created_at DESC LIMIT 1").get() as { id: string }).id; const p = (await c.req("GET", `/v1/engine/proposals/${id}`, { key: w.t.session })).json.proposal as Proposal; return (await w.sign(p)).json.status; };

{
  const { ctx, p, errors } = await open("/security-settings", "#ss-self", "en", "light", 1440);
  const row = p.locator("#ss-self");
  ok(await row.getByText("Off: somebody presses Pay for every invoice.").isVisible() && await row.getByRole("button", { name: "Switch off" }).isHidden(), "off at first, and the page says what that means");
  if (shots) { await row.scrollIntoViewIfNeeded(); await p.screenshot({ path: join(shots, "off-en-light-1440.png") }); }
  await row.getByRole("button", { name: "Set up" }).click();
  const [each, n, day] = [row.getByLabel("Most for one invoice, in euros"), row.getByLabel("Most invoices a day"), row.getByLabel("Most in one day, in euros")];
  await each.fill("250"); await n.fill("60"); await day.fill("1000"); await n.press("Enter");
  ok(await row.getByText("1 to 50 invoices a day").isVisible() && !(await state()).on, "sixty a day is refused on the page, and nothing is sent");
  await n.fill("5"); await day.fill("1000,00"); await row.getByRole("button", { name: "Save" }).click();
  await row.getByText("It starts once it is signed").waitFor();
  ok(!(await state()).on && await row.getByRole("link", { name: "Sign it" }).count() === 1, "asked for, it is not on: the way to the signature is there");
  if (shots) await row.screenshot({ path: join(shots, "row-to-sign.png") });
  ok(await sign() === "approved" && (await state()).on, "signed with the CFO's passkey, it is on");
  ok(errors.length === 0, `no error on the page (${errors.join("; ")})`);
  await ctx.close();
}
{
  const { ctx, p } = await open("/security-settings", "#ss-self", "en", "light", 1440);
  ok(await p.locator("#ss-self .sp-hint").getByText("Nothing is paid by itself yet").isVisible(), "without a limit for paying without a signature it says that nothing is paid yet");
  await ctx.close();
}
await w.set("ap.alone_eur", "900.00");
await w.mail({ bills: [{ no: "BTX-2026-31", total: "148.83" }] });
await w.mail({ bills: [{ no: "BTX-2026-32", total: "87.12" }, { no: "BTX-2026-33", total: "205.70" }] });
await w.mail({ bills: [{ no: "BTX-2026-34", total: "239.58" }], from: "new@bergtex.example" });
await w.mail({ bills: [{ no: "BTX-2026-35", total: "871.20" }] });
const paid = await w.invoice("BTX-2026-31"), two = await w.invoice("BTX-2026-32"), unknown = await w.invoice("BTX-2026-34");
ok(paid.status === "paid" && !!paid.self_paid, "the supplier's next invoice was paid by itself");
{
  const { ctx, p } = await open("/security-settings", "#ss-self", "en", "light", 1440), row = p.locator("#ss-self"), said = (await row.locator(".set-rd").evaluate((e) => [...e.childNodes].map((n) => n.textContent).join(" "))).replace(/\u00a0/g, " ");
  ok(/Up to €250 for one invoice, 5 a day and €1,000 a day\. Signed on .* Today 1 of 5, together .*148\.83/.test(said), `the rule in plain words, when it was signed and what is used (${said})`);
  await row.getByRole("button", { name: "Change" }).click(); await row.getByLabel("Most invoices a day").fill("3"); await row.getByRole("button", { name: "Save" }).click();
  await row.getByText("Done. It holds now.").waitFor();
  ok((await state()).most_a_day === 3, "stricter holds at once, with no signature");
  await row.getByRole("button", { name: "Change" }).click(); await row.getByRole("button", { name: "Cancel" }).click();
  await row.getByRole("button", { name: "Switch off" }).click(); await row.getByText("Off: somebody presses Pay").waitFor();
  ok(!(await state()).on, "off at once, with no signature");
  await ctx.close();
}
await w.set("ap.self_pay", writeSelfPay("250.00", 5, "1000.00"));
const LINES = [[paid.id, /^Paid by itself, within the rule you signed on /, /^Vanzelf betaald, binnen de regel die jij op .* tekende\.$/], [two.id, /^Not paid by itself\. The mail brought more than this one invoice\. A digital signature counts as another file too\.$/, /^Niet vanzelf betaald\. In de mail zat meer dan deze ene factuur\. Ook een digitale handtekening telt als een ander bestand\.$/], [unknown.id, /^Not paid by itself\. From this address/, /^Niet vanzelf betaald\. Vanaf dit adres/]] as const;
for (const [id, en, nl] of LINES) for (const lang of ["en", "nl"] as const) {
  const { ctx, p, errors } = await open(`/invoices/${id}`, ".sp-line", lang, "light", 390), said = (await p.locator(".sp-line").textContent())!.replace(/\u00a0/g, " ");
  ok((lang === "en" ? en : nl).test(said) && errors.length === 0, `${id} ${lang}: ${said}`);
  await ctx.close();
}
for (const [lang, scheme, width] of [["en", "light", 1440], ["nl", "light", 390], ["en", "dark", 390], ["nl", "light", 320], ["en", "light", 320]] as const) {
  for (const [name, at, wait] of [["row", "/security-settings", "#ss-self"], ["paid", `/invoices/${paid.id}`, ".sp-line"], ["waits", `/invoices/${two.id}`, ".sp-line"]] as const) {
    const { ctx, p, errors } = await open(at, wait, lang, scheme, width);
    await p.waitForTimeout(700); if (name === "row") await p.locator("#ss-self").scrollIntoViewIfNeeded();
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) say(await p.evaluate(() => [...document.querySelectorAll("#view *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 6).map((e) => `${e.tagName}.${e.className} ${e.textContent!.slice(0, 40)}`).join(" | ")));
    ok(wide <= 0 && errors.length === 0, `${name} ${lang} ${scheme} ${width}: nothing wider than the screen (${wide}), no error (${errors.join("; ")})`);
    const small = await p.evaluate(() => [...document.querySelectorAll("#ss-self *, .sp-line, .sp-line *")].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14.5).map((e) => `${e.className} ${getComputedStyle(e).fontSize}`));
    ok(small.length === 0, `${name} ${width}: no text under 14.5 px (${small.join("; ")})`);
    if (shots) { await p.screenshot({ path: join(shots, `${name}-${lang}-${scheme}-${width}.png`) });
      if (name === "row") { await p.locator("#ss-self").getByRole("button", { name: lang === "nl" ? "Wijzig" : "Change" }).click(); await p.locator("#ss-self").scrollIntoViewIfNeeded(); await p.waitForTimeout(150); await p.screenshot({ path: join(shots, `form-${lang}-${scheme}-${width}.png`) }); } }
    await ctx.close();
  }
}
// A company of which Purser knows no mail domain of its own: the row says what to do, and the form asks for it.
await c.env.sql.run("UPDATE users SET email = NULL WHERE tenant_id = ?", [w.t.id]);
for (const [lang, width] of [["en", 1440], ["nl", 390]] as const) {
  const { ctx, p, errors } = await open("/security-settings", "#ss-self", lang, "light", width), row = p.locator("#ss-self");
  ok(await row.locator(".sp-hint").getByText(lang === "en" ? "Tell Purser your company's own mail domain." : "Vertel Purser het eigen maildomein van je bedrijf.").isVisible(), `${lang}: it says that the own mail domain is missing`);
  await row.getByRole("button", { name: lang === "en" ? "Change" : "Wijzig" }).click();
  const own = row.getByLabel(lang === "en" ? "Your company's own mail domain" : "Het eigen maildomein van je bedrijf");
  await own.fill("gmail"); await row.getByRole("button", { name: lang === "en" ? "Save" : "Opslaan" }).click();
  ok(await row.getByText(lang === "en" ? "A domain of your own" : "Een eigen domein").isVisible(), `${lang}: what is no domain is not sent`);
  await own.fill("anna@northwind.example"); if (shots) { await p.waitForTimeout(200); await row.screenshot({ path: join(shots, `own-domain-${lang}-${width}.png`) }); }
  if (lang === "nl") { await row.getByRole("button", { name: "Opslaan" }).click(); await row.getByRole("link").waitFor(); ok(await sign() === "approved" && (await state()).own === "northwind.example", "signed, the rule names it"); }
  ok(errors.length === 0, `no error on the page (${errors.join("; ")})`);
  await ctx.close();
}
await b.close(); server.closeAllConnections(); server.close(); c.close();
say(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
