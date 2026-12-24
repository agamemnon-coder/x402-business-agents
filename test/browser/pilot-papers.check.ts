// The two papers on the exit report page (#/exit), clicked in Chromium as every role: the report and the accountant's page
// arrive as PDFs that name this company, in the page's language; also after the pilot ended, while a person may still read.
// Refused: a closed pilot, a company that is no pilot (no links, and the routes say no), no key. Another pilot company
// gets its own papers, never these. Run: npx tsx test/browser/pilot-papers.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { pdfText } from "../../src/ap/pdfText.js";
import { addPerson, testCloud } from "../support/cloud.js";
import { REPORT_AT, seedFirm } from "../support/keepsFirms.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date(REPORT_AT);
const mine = await seedFirm(c, "good"), other = await seedFirm(c, "small"), plain = await c.tenant("no-pilot");
for (const t of [mine, other]) await c.env.sql.run("UPDATE company_modes SET pilot = 1 WHERE tenant_id = ? AND id = 'main'", [t.id]);
const slug = mine.firm.slug, NAME = mine.firm.name, OTHER = other.firm.name;
const people: [string, string][] = [["owner", mine.session]];
for (const role of ["cfo", "clerk", "accountant", "viewer"] as const) people.push([role, (await addPerson(c, slug, mine.session, role)).session]);

const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const PAPERS = { en: ["The report (PDF)", "For your accountant (PDF)"], nl: ["Het verslag (pdf)", "Voor je accountant (pdf)"] } as const;

/** Opens the exit page as this session; the links on it are clicked and what is saved is read. */
async function visit(at: string, session: string, of: string, lang: "en" | "nl", width = 1280): Promise<{ links: string[]; texts: string[]; body: string }> {
  // A minute later each time: one company gets a few of these papers a minute (cloud/src/sandboxRoutes.ts), and this clock stands still.
  c.clock.now = new Date(c.clock.now.getTime() + 61_000);
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, acceptDownloads: true, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 }), p = await ctx.newPage(), errors: string[] = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.addInitScript(([l]) => { try { localStorage.setItem("purser.cloud.language", l!); } catch { /* none */ } }, [lang]);
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: session, exp: Date.now() + 9e5, slug: of });
  await p.goto(`${ORIGIN}/#/exit`); await p.reload();
  await p.waitForSelector(".vx.xr", { timeout: 8000 }).catch(() => null);
  await p.waitForTimeout(200);
  const links = await p.$$eval(".xr-papers a", (l) => l.map((x) => x.textContent ?? "")), texts: string[] = [];
  for (const l of links) {
    const [d] = await Promise.all([p.waitForEvent("download", { timeout: 15_000 }), p.click(`.xr-papers a:text-is("${l}")`)]);
    const b = readFileSync((await d.path())!);
    ok(b.subarray(0, 5).toString() === "%PDF-" && d.suggestedFilename().endsWith("-purser.pdf"), `${at}: "${l}" saves ${d.suggestedFilename()} (${b.length} bytes)`);
    texts.push((await pdfText(new Uint8Array(b))).text.replace(/\s+/g, " "));
  }
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(!errors.length && over <= 0, `${at}: no error on the page, and it fits the screen ${errors.join("; ")}`);
  if (shots) await p.screenshot({ path: join(shots, `${at.replace(/\W+/g, "-")}.png`) });
  const body = (await p.textContent("body")) ?? "";
  await ctx.close();
  return { links, texts, body };
}
const papers = (at: string, v: Awaited<ReturnType<typeof visit>>, lang: "en" | "nl", name: string, not: string) => {
  ok(v.links.join() === PAPERS[lang].join(), `${at}: both links are there (${v.links.join(", ")})`);
  ok(v.texts.length === 2 && v.texts.every((t) => t.includes(name) && !t.includes(not)), `${at}: both papers name ${name} and nobody else`);
};
const asks = async (key: string | undefined) => Promise.all(["report", "accountant"].map(async (x) => (await c.req("GET", `/v1/sandbox/${x}.pdf`, key ? { key } : {})).status));

for (const [role, session] of people) papers(role, await visit(role, session, slug, "en"), "en", NAME, OTHER);
papers("owner, Dutch phone", await visit("owner, Dutch phone", mine.session, slug, "nl", 390), "nl", NAME, OTHER);
papers("another pilot company", await visit("another pilot company", other.session, other.firm.slug, "en"), "en", OTHER, NAME);

const no = await visit("no pilot", plain.session, "no-pilot", "en");
ok(!no.links.length, "a company that is no pilot sees no links");
ok((await asks(plain.session)).join() === "403,403" && (await asks(plain.key)).join() === "403,403", "and its session and its key are refused by both routes (403)");
ok((await asks(undefined)).join() === "401,401", "no key: refused (401)");

// Ended, and still open to read: the days in which a person takes the papers along.
await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(REPORT_AT.getTime() - 3_600_000).toISOString(), mine.id]);
papers("ended", await visit("ended", people[3]![1], slug, "en"), "en", NAME, OTHER);
// Closed: nobody, whatever they hold.
await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [REPORT_AT.toISOString(), mine.id]);
const shut = await visit("closed", mine.session, slug, "en");
ok(!shut.links.length && !shut.body.includes("€39,226"), "a closed pilot shows no links");
for (const [role, session] of people) ok((await asks(session)).join() === "401,401", `closed: the ${role} is refused by both routes (401)`);
ok((await asks(mine.key)).join() === "401,401", "closed: the company's own key is refused (401)");

await browser.close(); server.close(); c.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
