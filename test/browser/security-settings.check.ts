// The Security settings page (#/security-settings) in Chromium, as an owner uses it: a made-up company, test money. Each
// kind of setting is turned on the page itself and read back from the API; the refusals too: a wrong amount is not sent,
// a rule made less strict stays as it was until it is signed, a changed copy is not whole. Then pictures at 1440 and
// 390 px, light and dark, English and Dutch: nothing wider than the screen, no error on the page.
// npx tsx test/browser/security-settings.check.ts [screenshot dir] [axe.min.js]
import { scriptJson } from "../../src/lib/scriptJson.js";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { useFieldKey } from "../../cloud/src/sealedFields.js";
import { stepUpToken } from "../../cloud/src/stepUp.js";
import { portalWorld } from "./support/portalWorld.js";

const shots = process.argv[2] ?? "", AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const say = console.log;
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) say(...a); };
console.warn = () => {}; console.error = () => {};
const ok = (cond: unknown, what: string) => { if (!cond) failed++; say(`${cond ? "ok   " : "FAIL "} ${what}`); };

useFieldKey(randomBytes(32).toString("base64"));
const w = await portalWorld(), c = w.cloud, b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor' WHERE id = ?", [w.ownerTenant]);
// As if the owner's passkey was checked a moment ago: the assertion itself is tested in test/cloud-step-up.test.ts.
const owner = (await c.env.sql.first<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? AND role = 'owner'", [w.ownerTenant]))!.id;
const up = await stepUpToken(c.env.sessionSecret, w.owner.token, { tenantId: w.ownerTenant, kind: "session", principal: owner, scopes: new Set(["admin", "read"]), role: "owner", user: owner }, c.clock.now);
const session = { ...w.owner, up: { token: up.token, exp: c.clock.now.getTime() + 280_000 } };
const open = async (lang: "en" | "nl", scheme: "light" | "dark", width: number) => {
  const ctx = await b.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: "UTC", serviceWorkers: "block" });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await ctx.addInitScript({ content: `window.__name=(f)=>f;(()=>{const R=Date,at=${c.clock.now.getTime()};window.Date=class extends R{constructor(...a){if(a.length)super(...a);else super(at)}static now(){return at}};try{localStorage.setItem('purser.cloud.language','${lang}')}catch(e){}if(window.top===window&&!sessionStorage.getItem('purser.cloud.session'))sessionStorage.setItem('purser.cloud.session',${scriptJson(JSON.stringify(session))})})()` });
  await p.goto(`${w.origin}/#/security-settings`);
  await p.waitForSelector("#ss-three", { timeout: 30_000 });
  return { ctx, p, errors };
};
const read = async (path: string) => (await (await fetch(`${w.origin}${path}`, { headers: { authorization: `Bearer ${w.owner.token}` } })).json()) as Record<string, unknown>;
const rule = async (key: string) => ((await read("/v1/engine/policy/security")).groups as { settings: { key: string; value: string }[] }[]).flatMap((g) => g.settings).find((s) => s.key === key)!.value;

const { ctx, p, errors } = await open("en", "light", 1440);
p.setDefaultTimeout(8_000);
const row = (id: string) => p.locator(".ss-row", { has: p.locator(id) }), lead = () => p.locator(".ss-lead").textContent();
ok(await lead() === "None of these three is on.", `the page says first how the three stand (${await lead()})`);
ok(await p.locator(".ss-folds details[open]").count() === 0 && await p.locator(".ss-folds details").count() === 6, "the rest is folded, behind six lines");

await p.click("#ss-payee-callback-verify");
await row("#ss-payee-callback-verify").getByText("Done. It holds now.").waitFor();
ok(await rule("payee.callback_verify") === "on" && await lead() === "Two of these three are not on.", "the call to the supplier is on at once, and the first line follows");
ok(!(await row("#ss-payee-callback-verify").locator(".ss-off").isVisible()), "what it left open is gone from the page");
const asked = w.asked.length, amount = p.locator("#ss-approval-four-eyes-eur");
await amount.fill("5000");
await row("#ss-approval-four-eyes-eur").getByRole("button", { name: "Save" }).click();
ok(await row("#ss-approval-four-eyes-eur").getByText("Type an amount like 10000.00.").isVisible() && !w.asked.slice(asked).some((a) => a.method === "POST"), "a wrong amount is said, and not sent");
await amount.fill("5000.00");
await amount.press("Enter");
await row("#ss-approval-four-eyes-eur").getByText("Done. It holds now.").waitFor();
ok(await rule("approval.four_eyes_eur") === "5000.00", "two people sign above 5000.00");
await p.click("#ss-payee-callback-verify");
await row("#ss-payee-callback-verify").getByText("Less strict, so it is not on yet").waitFor();
ok(await rule("payee.callback_verify") === "on" && await p.locator("#ss-payee-callback-verify").isChecked(), "switched off, it stays on until it is signed, and the switch says so");
const sign = row("#ss-payee-callback-verify").getByText("Your CFO can sign it.").or(row("#ss-payee-callback-verify").getByRole("link", { name: "Sign it" }));
ok(await sign.count() === 1, "with who can sign exactly this change, or the way to it");

await p.click("#ss-access > summary");
await p.selectOption("#ss-idle", "5");
await row("#ss-idle").getByText("Done. It holds now.").waitFor();
ok((await read("/v1/security/settings")).idle_minutes === 5, "everyone is signed out after five minutes without use");
const net = p.locator(".ss-row", { hasText: "Where API keys work from" });
await net.getByRole("button", { name: "Change" }).click();
await net.locator("textarea").fill("203.0.113.0/24\nnonsense");
await net.getByRole("button", { name: "Save" }).click();
await net.locator(".note-bad").waitFor();
ok(((await read("/v1/security/ip-allowlist")).cidrs as string[]).length === 0, "a network that is none is refused, and nothing is set");
ok(await net.locator("textarea").inputValue() === "203.0.113.0/24\nnonsense", "and what was typed is still there to correct");
await net.locator("textarea").fill("203.0.113.0/24");
await net.getByRole("button", { name: "Save" }).click();
await net.getByText("Only from: 203.0.113.0/24").waitFor();
ok(((await read("/v1/security/ip-allowlist")).cidrs as string[]).join() === "203.0.113.0/24", "API keys work from the network that was typed");

await p.click("#ss-fraud > summary");
ok(!(await p.locator("#ss-payee-vop-not-possible").isVisible()), "what only counts with the name check is not there while that is off");
await p.click("#ss-payee-vop");
await row("#ss-payee-vop").getByText("Done. It holds now.").waitFor();
ok(await rule("payee.vop") === "on" && await p.locator("#ss-payee-vop-not-possible").isVisible(), "the name check is on, and its second question is there");

await p.click("#ss-proof > summary");
const sink = p.locator(".ss-row", { hasText: "Your own copy of the proof" });
await sink.getByRole("button", { name: "Set it up" }).click();
for (const [label, v] of [["Address", "https://s3.example.com"], ["Bucket", "northwind-evidence"], ["Region", "eu-west-1"], ["Key id", "AKIATEST00000000"], ["Secret key", "not-a-secret-test-value-0000000000"]] as const) await sink.getByLabel(label).fill(v);
await sink.getByRole("button", { name: "Save" }).click();
await sink.locator("code.cmd").waitFor();
ok(/^evsec_/.test(await sink.locator("code.cmd").textContent() ?? "") && /0 records in northwind-evidence/.test(await sink.textContent() ?? ""), "the company's own copy is set up on the page, its code shown once");
ok(!(await p.content()).includes("not-a-secret-test-value"), "the storage's secret is nowhere on the page");

await p.click("#ss-data > summary");
const copy = p.locator(".ss-row", { has: p.locator("#ss-copy") });
const choose = async (text: string) => {
  await p.setInputFiles("#ss-copy", { name: "purser-cloud-export.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await p.waitForFunction(() => { const s = document.querySelector("#ss-copy")!.closest(".ss-row")!.querySelector("[role=status]")!.textContent ?? ""; return s !== "" && s !== "Checking…"; });
  return await copy.locator("[role=status]").textContent() ?? "";
};
const exp = await (await fetch(`${w.origin}/v1/export`, { headers: { authorization: `Bearer ${w.owner.token}`, "x-purser-step-up": up.token } })).text();
const whole = await choose(exp);
ok(/^Every link in the payment record \(\d+ lines\)/.test(whole), `every link in the company's own export is right, and more is not said (${whole})`);
ok(/not a copy from Purser/.test(await choose("{\"a\":1}")), "another file is no copy");
ok(!w.asked.some((a) => a.method === "POST" && /export|copy/.test(a.path)), "and nothing of a chosen file was sent");
ok(errors.length === 0, `no error on the page ${errors.join("; ")}`);
await ctx.close();

for (const [lang, scheme, width, all] of [["en", "light", 1440, false], ["nl", "dark", 1440, true], ["nl", "light", 390, false], ["en", "dark", 390, true]] as const) {
  const { ctx, p, errors } = await open(lang, scheme, width), name = `${lang}-${scheme}-${width}`;
  if (all) await p.evaluate(() => document.querySelectorAll<HTMLDetailsElement>(".ss-folds details").forEach((d) => { d.open = true; }));
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: nothing wider than the screen`);
  ok(errors.length === 0, `${name}: no error ${errors.join("; ")}`);
  if (AXE) {
    await p.evaluate(AXE);
    const v = await p.evaluate(async () => (await (window as unknown as { axe: { run(n: Element): Promise<{ violations: { id: string; impact: string; nodes: { html: string }[] }[] }> } }).axe.run(document.querySelector("#view")!)).violations.filter((x) => ["serious", "critical"].includes(x.impact)).map((x) => `${x.id}: ${x.nodes[0]!.html.slice(0, 120)}`));
    ok(v.length === 0, `${name}: axe ${v.join(" | ")}`);
  }
  if (shots) await p.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  await ctx.close();
}
await b.close();
await w.close();
say(failed ? `${failed} FAILED` : "all ok");
process.exit(failed ? 1 : 0);
