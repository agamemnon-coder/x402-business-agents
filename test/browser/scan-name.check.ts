// The supplier's name cut out of a held scan beside the name on file (cloud/node-host/azure/scanNameView.ts), on the invoice's own
// page in Chromium: laptop, phone and 320 px, light, dark and high contrast, English and Dutch. The picture is cut out of a real
// paper (src/evals/scanPaper.ts) by the product's own process; the reading is a stand-in's. This machine only.
//   npx tsx test/browser/scan-name.check.ts [folder for pictures]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startScanName } from "../../cloud/node-host/azure/scanName.js";
import { handle } from "../../cloud/src/app.js";
import type { EngineApi } from "../../cloud/src/engine/api.js";
import { withRoom } from "../../src/ap/closeUp.js";
import { processPdfCropper } from "../../src/ap/pdfTextProcess.js";
import { paperOf } from "../../src/evals/scanPaper.js";
import { pdfOf } from "../fakes/pdf.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };

startScanName();
const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 6 } });
const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const bill = (vendor: string, no: string) => [vendor, "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${no}`, `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`, "Subtotal EUR 410.00", "VAT 19% EUR 77.90", "Total due EUR 487.90", "IBAN: DE44 5001 0517 5407 3249 31", "BIC: INGDDEFFXXX", `Payment reference: ${no}`].join("\n");
const upload = async (vendor: string, no: string): Promise<string> => {
  const r = await c.req("POST", "/v1/engine/documents", { key, headers: { origin: c.env.origin }, body: { filename: "scan.pdf", base64: (await pdfOf(bill(vendor, no))).toString("base64") } }), i = r.json.invoice as { id: string };
  await c.env.engine!(t.id).sync();
  const row = (await c.env.sql.first<{ b: string }>("SELECT body_json AS b FROM invoices WHERE tenant_id = ? AND id = ?", [t.id, i.id]))!, body = JSON.parse(row.b) as { findings: unknown[] };
  body.findings.push({ code: "read_from_scan", level: "review", detail: "needs a person: read from a scan, and a letter of the supplier's name is not the same each time; a person checks each field against the page before it can be paid" });
  await c.env.sql.run("UPDATE invoices SET body_json = ? WHERE tenant_id = ? AND id = ?", [JSON.stringify(body), t.id, i.id]);
  return i.id;
};
/** Where the name stands on a paper of that look. */
const AT = { phone: { page: 1, x: 0.16, y: 0.135, w: 0.2, h: 0.0195 }, grey: { page: 1, x: 0.078, y: 0.074, w: 0.38, h: 0.019 } } as const;
const cutOf = async (vendor: string, look: "phone" | "grey"): Promise<string> => (await processPdfCropper()((await paperOf(bill(vendor, "BTX-2026-77"), look, 4)).pdf, [withRoom(AT[look])]))[0]!.png;
const COPY = await upload("Bergtex Textil GmbH", "BTX-2026-77"), NEW = await upload("Kalle Ruusunen Tukku Oy", "KR-5001");
const NAMES: Record<string, { png: string; read: string; on_file: string | null }> = { [COPY]: { png: await cutOf("Berqtex Textil GmbH", "phone"), read: "Bergtex Textil GmbH", on_file: "Bergtex Textil GmbH" }, [NEW]: { png: await cutOf("Kalle Ruusunen Tukku Oy", "grey"), read: "Kalle Ruusunen Tukku Oy", on_file: null } };
const engine = c.env.engine!;
c.env.engine = (id) => new Proxy(engine(id), { get: (e, m) => (m === "scanName" ? async (i: string) => NAMES[i] ?? null : e[m as keyof EngineApi]) });

const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : p === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2")) : asset(p));
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
for (const [name, id, o] of [["laptop-nl", COPY, { w: 1440, nl: true }], ["phone-nl", COPY, { w: 390, nl: true }], ["phone-dark-en", COPY, { w: 390, dark: true }], ["small-en", COPY, { w: 320 }], ["new-laptop-dark-en", NEW, { w: 1280, dark: true }], ["new-phone-nl", NEW, { w: 390, nl: true }], ["contrast-nl", COPY, { w: 390, nl: true, forced: true }]] as [string, string, { w: number; nl?: boolean; dark?: boolean; forced?: boolean }][]) {
  const small = o.w < 600, ctx = await browser.newContext({ viewport: { width: o.w, height: small ? 844 : 900 }, colorScheme: o.dark ? "dark" : "light", reducedMotion: "reduce", serviceWorkers: "block", deviceScaleFactor: small ? 2 : 1.5, ...(o.forced ? { forcedColors: "active" as const } : {}) }), p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await ctx.addInitScript({ content: `try{sessionStorage.setItem('purser.cloud.session',${JSON.stringify(JSON.stringify({ token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" }))});localStorage.setItem('purser.cloud.language','${o.nl ? "nl" : "en"}')}catch(e){}` });
  await p.goto(`${ORIGIN}/${o.nl ? "?lang=nl" : ""}#/invoices/${id}`);
  const card = p.locator("#scan-name"); await card.waitFor({ timeout: 40_000 }).catch(() => undefined);
  if (!(await card.count())) { ok(false, `${name}: the card is there`, errors.join(" | ").slice(0, 300)); if (shots) await p.screenshot({ path: join(shots, `${name}.png`) }); await ctx.close(); continue; }
  await p.waitForTimeout(600);
  ok(await card.locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 100), `${name}: the line of the page is drawn`);
  const wide = await p.evaluate(() => [...document.querySelectorAll("#scan-name, #scan-name *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5); }).length);
  ok(!wide && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: nothing is wider than the screen`);
  ok(await card.evaluate((e) => !e.querySelector("a, button, input") && [...e.querySelectorAll("dt, dd, p, h2")].every((x) => parseFloat(getComputedStyle(x).fontSize) >= 14.5)), `${name}: it only shows, and nothing in it is small`);
  ok(!errors.length, `${name}: no error`, errors.join(" | ").slice(0, 300));
  if (shots) { await p.screenshot({ path: join(shots, `${name}.png`) }); await card.evaluate((e) => e.scrollIntoView({ block: "center" })); await card.screenshot({ path: join(shots, `${name}-card.png`) }); }
  await ctx.close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
