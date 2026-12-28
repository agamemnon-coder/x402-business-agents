// Every screen of the portal as a picture, to compare two versions of its code pixel by pixel (docs/portal-speed.md).
//   npx tsx scripts/portal-pictures.ts take <folder> [en|nl] [light|dark] [phone|laptop]   the same clock and data every time
//   npx tsx scripts/portal-pictures.ts compare <before> <after>                            what differs, by picture; exit 1 if any
// PORTAL_PORT: a fixed port, for the address some screens show. It also notes, a line a screen, what a person would read there (<folder>/text.json), and every error the page said.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { portalWorld, type PortalSession } from "../test/browser/support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const [mode, one = "", two = "", theme = "", size = ""] = process.argv.slice(2);
const GUEST = ["overview", "invoices", "transactions", "suppliers", "cash", "receivables", "books", "agents", "passports", "tokenisation", "airwallex", "security", "register", "pq", "records", "connections", "settings", "more", "claude", "whats-new", "shadow", "archive", "nowhere"];
const OWNER = ["overview", "invoices", "suppliers", "books", "agents", "passports", "security", "security-settings", "register", "pq", "records", "connections", "pilot", "sandbox", "onboarding", "callbacks", "exit", "settings", "company", "welcome", "more", "platform"];
const OUT = ["sign-in", "sign-up", "start", "enrol", "deleted"];

async function take(folder: string, lang: string, scheme: "light" | "dark", phone: boolean): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const w = await portalWorld({ port: Number(process.env.PORTAL_PORT ?? 0) }), browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const text: Record<string, string> = {}, errors: string[] = [];
  const walk = async (who: string, s: PortalSession | null, tabs: string[]) => {
    const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, colorScheme: scheme, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-GB", serviceWorkers: "block" });
    const page = await ctx.newPage(), name = (t: string) => `${who}-${t.replace(/\W+/g, "_")}-${lang}-${scheme}-${phone ? "phone" : "laptop"}`;
    page.on("pageerror", (e) => errors.push(`${name(page.url().split("#/")[1] ?? "")}: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`${name(page.url().split("#/")[1] ?? "")}: ${m.text()}`); });
    // The page's clock stands still, and what it draws at random it draws the same each time.
    await ctx.addInitScript({ content: `window.__name=(f)=>f;(()=>{const real=Date,at=${w.cloud.clock.now.getTime()};window.Date=class extends real{constructor(...a){if(a.length)super(...a);else super(at)}static now(){return at}};let r=7;Math.random=()=>(r=(r*16807)%2147483647)/2147483647;
try{localStorage.setItem('purser.cloud.language','${lang}')}catch(e){}})()` });
    if (s) await ctx.addInitScript((v) => { if (window.top === window && !sessionStorage.getItem("purser.cloud.session")) sessionStorage.setItem("purser.cloud.session", v); }, JSON.stringify(s));
    await page.goto(`${w.origin}/#/${tabs[0]}`);
    for (const t of tabs) {
      await page.evaluate((t) => { location.hash = `#/${t}`; }, t);
      for (let i = 0, n = -1; i < 12 && n !== w.asked.length; i++) { n = w.asked.length; await page.waitForTimeout(250); }
      await page.waitForFunction(() => !document.querySelector("#view .skel"), undefined, { timeout: 15_000 }).catch(() => errors.push(`${name(t)}: still loading after 15 s`));
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode().catch(() => null))); window.scrollTo(0, 0); });
      text[name(t)] = await page.evaluate(() => document.body.innerText);
      await page.screenshot({ path: join(folder, `${name(t)}.png`), fullPage: true, animations: "disabled", caret: "hide" });
    }
    await ctx.close();
  };
  const first = await (await fetch(`${w.origin}/v1/invoices?limit=1`, { headers: { authorization: `Bearer ${w.guest.token}` } })).json() as { items?: { id: string }[] };
  await Promise.all([walk("guest", w.guest, [...GUEST, ...(first.items ?? []).map((i) => `invoices/${i.id}`)]), walk("owner", w.owner, OWNER), walk("out", null, OUT)]);
  await browser.close(); await w.close();
  const at = join(folder, `text-${lang}-${scheme}-${phone ? "phone" : "laptop"}.json`);
  writeFileSync(at, `${JSON.stringify({ text, errors }, null, 1)}\n`);
  console.log(`${Object.keys(text).length} screens, ${errors.length} errors: ${at}`);
}

/** Two folders of pictures, picture by picture in the browser's own canvas. */
async function compare(a: string, b: string): Promise<number> {
  const names = [...new Set([...readdirSync(a), ...readdirSync(b)])].sort(), browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage();
  await page.addInitScript({ content: "window.__name = (f) => f;" }); await page.goto("about:blank");
  let differ = 0, same = 0;
  const read = (f: string) => { try { return readFileSync(f); } catch { return null; } };
  for (const n of names) {
    const x = read(join(a, n)), y = read(join(b, n));
    if (x && y && x.equals(y)) { same++; continue; }
    differ++;
    if (!x || !y) { console.log(`${n}: only in ${x ? a : b}`); continue; }
    if (!n.endsWith(".png")) {
      const p = JSON.parse(String(x)) as { text: Record<string, string>; errors: string[] }, q = JSON.parse(String(y)) as typeof p;
      for (const k of Object.keys(p.text)) if (p.text[k] !== q.text[k]) { const l = p.text[k]!.split("\n"), m = (q.text[k] ?? "").split("\n"), i = l.findIndex((s, i) => s !== m[i]); console.log(`${k}: text line ${i + 1}: "${l[i]}" | "${m[i]}"`); }
      console.log(`${n}: errors ${p.errors.length} | ${q.errors.length} ${q.errors.filter((e) => !p.errors.includes(e)).slice(0, 5).join(" ; ")}`);
      continue;
    }
    const d = await page.evaluate(async ([p, q]) => {
      const [m, n] = await Promise.all([p!, q!].map(async (s) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d")!; g.drawImage(i, 0, 0); return { w: i.width, h: i.height, d: g.getImageData(0, 0, i.width, i.height).data }; }));
      if (!m || !n) throw new Error("no picture");
      if (m.w !== n.w || m.h !== n.h) return { size: `${m.w}x${m.h} | ${n.w}x${n.h}`, px: -1, box: "" };
      let px = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let i = 0; i < m.d.length; i += 4) if (m.d[i] !== n.d[i] || m.d[i + 1] !== n.d[i + 1] || m.d[i + 2] !== n.d[i + 2]) { px++; const x = (i / 4) % m.w, y = Math.floor(i / 4 / m.w); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return { size: `${m.w}x${m.h}`, px, box: `${x0},${y0}..${x1},${y1}` };
    }, [x.toString("base64"), y.toString("base64")]);
    if (d.px === 0) { differ--; same++; } else console.log(`${n}: ${d.px < 0 ? "size" : `${d.px} pixels in ${d.box}`} (${d.size})`);
  }
  await browser.close();
  console.log(`${same} the same, ${differ} differ`);
  return differ;
}
if (mode === "take") { await take(one, two || "en", theme === "dark" ? "dark" : "light", size === "phone"); process.exit(0); }
else if (mode === "compare") process.exit(await compare(one, two) ? 1 : 0);
else { console.error("take <folder> [en|nl] [light|dark] [phone|laptop], or compare <before> <after>"); process.exit(2); }
