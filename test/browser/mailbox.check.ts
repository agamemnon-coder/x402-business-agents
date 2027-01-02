// The card "Connect your mailbox" as an owner sees it (1 Jan 2027; cloud/src/mailboxCard.ts): the steps, then an e-mail that the
// owner's own Outlook hands on, and the card that turns by itself. A made-up company and made-up e-mails through the cloud's own
// mail handling. Pictures at 1440, 390 and 320 px, light and dark, English and Dutch.
// npx tsx test/browser/mailbox.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { receiveEmail } from "../../cloud/src/mail.js";
import { useFieldKey } from "../../cloud/src/sealedFields.js";
import { ORIGIN, stepUpHeaders } from "../support/cloud.js";
import { envelopeOf, redirected, type Redirected } from "../support/redirected.js";
import { selfPayCloud, selfPayWorld } from "../support/selfPayWorld.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const say = console.log;
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) say(...a); };
console.warn = () => {}; console.error = () => {};
const ok = (cond: unknown, what: string) => { if (!cond) failed++; say(`${cond ? "ok   " : "FAIL "} ${what}`); };

useFieldKey(randomBytes(32).toString("base64"));
const c = selfPayCloud(); c.clock.now = new Date(); c.env.mailDomain = "in.purser.example";
const w = await selfPayWorld(c, "northwind", { rule: null, alone: null, first: false });
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor' WHERE id = ?", [w.t.id]);
const server = createServer((req, res) => void (async () => {
  const chunks: Buffer[] = []; for await (const x of req) chunks.push(x as Buffer);
  const headers = { ...(req.headers as Record<string, string>) }; delete headers.host; if (headers.origin) headers.origin = ORIGIN;
  c.clock.now = new Date();
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method!, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => k !== "strict-transport-security"))); res.end(Buffer.from(await r.arrayBuffer()));
})().catch((e: unknown) => { res.writeHead(500); res.end("the test world failed"); say(String(e)); }));
await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
const origin = `http://localhost:${(server.address() as { port: number }).port}`;
const up = (await stepUpHeaders(c, w.t.session, w.t.ownerPasskey))["x-purser-step-up"]!;
const session = { token: w.t.session, exp: Date.now() + 14 * 60_000, slug: "northwind", up: { token: up, exp: Date.now() + 280_000 } };
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const open = async (lang: "en" | "nl", scheme: "light" | "dark", width: number) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: "Europe/Amsterdam", serviceWorkers: "block" });
  const p = await ctx.newPage(), errors: string[] = []; p.setDefaultTimeout(15_000);
  p.on("pageerror", (e) => errors.push(e.message));
  await ctx.addInitScript({ content: `window.__name=(f)=>f;try{localStorage.setItem('purser.cloud.language','${lang}')}catch(e){}if(window.top===window&&!sessionStorage.getItem('purser.cloud.session'))sessionStorage.setItem('purser.cloud.session',${JSON.stringify(JSON.stringify(session)).replace(/</g, "\\u003c")});` });
  await p.goto(`${origin}/#/settings?at=mailbox`); await p.waitForSelector("#mailbox h2", { timeout: 30_000 });
  return { ctx, p, errors, card: p.locator("#mailbox") };
};
const hand = async (o: Partial<Redirected> & Pick<Redirected, "bills">): Promise<string> => {
  const m: Redirected = { by: "outlook", ...o }, now = new Date(), raw = await redirected(m, now);
  const got = await receiveEmail(c.env.sql, c.env.blobs, { from: envelopeOf(m.by, "anna.northwind@outlook.com", "billing@bergtex.example"), to: "northwind@in.purser.example", raw, rawSize: raw.length, setReject: (why) => say(why) }, { domain: "in.purser.example", now });
  return got.id!;
};
const look = async (name: string, all: readonly (readonly ["en" | "nl", "light" | "dark", number])[]) => {
  for (const [lang, scheme, width] of all) {
    const { ctx, p, errors, card } = await open(lang, scheme, width);
    await p.waitForTimeout(600);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(wide <= 0 && errors.length === 0, `${name} ${lang} ${scheme} ${width}: nothing wider than the screen (${wide}), no error (${errors.join("; ")})`);
    const small = await p.evaluate(() => [...document.querySelectorAll("#mailbox *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14.5).map((e) => `${e.tagName} ${e.textContent!.slice(0, 20)}`));
    ok(small.length === 0, `${name} ${width}: no text under 14.5 px (${small.join("; ")})`);
    if (shots) await card.screenshot({ path: join(shots, `mailbox-${name}-${lang}-${scheme}-${width}.png`) });
    await ctx.close();
  }
};

await look("steps", [["en", "light", 1440], ["nl", "light", 390], ["en", "dark", 390], ["nl", "light", 320]]);
{
  const { ctx, p, errors, card } = await open("en", "light", 1440);
  ok(await card.getByText("northwind@in.purser.example").isVisible() && await card.getByText("No mail has come in yet").isVisible(), "the address stands there, and that nothing came in yet");
  await card.getByRole("button", { name: "Gmail" }).click();
  ok(await card.getByText("Gmail sends a code").isVisible() && await card.getByText("Redirect to").count() === 0, "another mailbox shows its own steps");
  if (shots) await p.screenshot({ path: join(shots, "mailbox-page.png") });
  const id = await hand({ bills: [{ no: "BTX-31", total: "96.80" }] });
  await card.getByText(/The first mail came in at \d\d:\d\d/).waitFor();
  ok(await card.getByText("Purser is reading it.").isVisible(), "it turned by itself, with nobody pressing anything, and says that it is being read");
  await w.file(id);
  await card.getByText("Purser read its invoice. The mail server confirmed who sent it.").waitFor();
  ok(await card.locator("ol").isHidden() && await card.getByRole("link", { name: "Open the invoices" }).isVisible(), "then that it was read and whose it is; the steps are out of the way");
  ok(errors.length === 0, `no error on the page (${errors.join("; ")})`);
  await ctx.close();
}
await look("came", [["en", "light", 1440], ["nl", "light", 390]]);
await w.file(await hand({ signature: "broken", policy: "none", bills: [{ no: "BTX-32", total: "148.83" }] }));
await look("changed", [["en", "light", 1440], ["nl", "light", 390], ["en", "dark", 320]]);
await w.file(await hand({ from: "bergtex.billing@outlook.com", signature: "none", microsoft: null, bills: [{ no: "BTX-33", total: "77.44" }] }));
await look("same", [["en", "light", 1440], ["nl", "light", 390]]);
await b.close(); server.closeAllConnections(); server.close(); c.close();
say(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
