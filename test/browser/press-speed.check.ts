// How fast the portal answers a press (28 Dec 2026, the owner of it, on the live pilot: "there is a delay between the press and
// the action, it feels very slow"). Every request gets LAG ms on top (120), as from a phone or a far database, and the main
// buttons, links and menu pages are pressed as a hand does it: over it, down, up. Two things are held:
//   - something on the screen answers within 100 ms of the finger going down;
//   - what the press is for (the next screen, the page's own content) needs at most one round of requests, or none where
//     the page has the records already. A round is counted, not timed: a request that began after another one ended is
//     the next round. So a slow machine makes the times longer and never the rounds more.
// A slow machine: what it needs for a bare button of its own is measured first, at every step, and added to the 100 ms, and
// CHECK_SLOW=4 multiplies the limit. The times are printed; only the limits fail.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/press-speed.check.ts        LAG=80 for another delay, REPORT=1 to only print, ALL=1 with every request
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";
import { onWelcome } from "./pilotEnter.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
/** A value as a script may hold it: what could end the script or a line of it is written as a code. */
const inScript = (v: unknown): string => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const LAG = Number(process.env.LAG ?? 120), SLOW = Number(process.env.CHECK_SLOW ?? 1), REPORT = process.env.REPORT === "1", LIMIT = 100;
const PORT = 9100 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`, dir = mkdtempSync(join(tmpdir(), "press-speed-"));
let failed = 0, lag = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
for (const k of ["log", "warn", "error"] as const) { const say = console[k].bind(console); console[k] = (...a: unknown[]) => { if (!(typeof a[0] === "string" && a[0].startsWith('{"ts"'))) say(...a); }; }

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (lag) await new Promise((r) => setTimeout(r, lag));
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));

/** In the page: every request with its begin and end, and at each frame whether what is on the screen changed and whether the press has what it is for. */
const WATCH = String.raw`(()=>{
  const F=window.fetch,W=window.__w={reqs:[],down:0,first:0,done:0,want:null,was:''};
  window.fetch=async(u,o)=>{const r={p:(o&&o.method||'GET')+' '+String(u&&u.url||u).replace(location.origin,''),s:performance.now(),e:0};W.reqs.push(r);try{const a=await F(u,o);if(!a.ok)r.p+=' '+a.status;return a}finally{r.e=performance.now()}};
  const C=navigator.credentials;if(C)for(const k of ['create','get']){const f=C[k].bind(C);C[k]=(o)=>{W.asked=performance.now();return f(o)}}
  const look=(e)=>{if(!e)return '';const c=getComputedStyle(e);return c.transform+c.opacity+c.translate+c.scale};
  W.shot=()=>{const v=document.querySelector('dialog[open]')||document.querySelector('#view');if(!v)return '';
    return [look(W.el),look(v),v.innerText,[...document.querySelectorAll('#tabs a')].map((a)=>a.getAttribute('aria-current')||'').join(),[...v.querySelectorAll('button,.btn')].map((x)=>x.disabled?'x':'o').join(''),!!document.querySelector('.skel'),!!document.querySelector('.sg.busy')].join('|')};
  // What moves is moved by the compositor: an animation of a place, a size, a filter or a shadow is laid out or painted on every frame.
  W.heavy=new Set();const HEAVY=/^(?:width|height|(?:min|max)-?(?:width|height)|top|left|right|bottom|inset|margin|padding|filter|backdropFilter|boxShadow|clipPath|backgroundPosition|fontSize|gap|gridTemplate|flexBasis)/i;
  const moving=()=>{for(const a of document.getAnimations()){const f=a.effect;if(!f||!f.target||a.playState!=='running')continue;const ps=a.transitionProperty?[a.transitionProperty.replace(/-(.)/g,(_,c)=>c.toUpperCase())]:f.getKeyframes().flatMap((k)=>Object.keys(k));
    for(const p of ps)if(HEAVY.test(p))W.heavy.add((a.animationName||'transition')+' of '+p+' on .'+String(f.target.getAttribute('class')||f.target.tagName).slice(0,40)+' at '+location.hash.split('/')[1])}};
  const tick=()=>{if(document.body)moving();if(W.down){const now=performance.now();if(!W.first&&W.shot()!==W.was)W.first=now;if(!W.done&&W.want){try{if(W.want())W.done=now}catch(e){}}}requestAnimationFrame(tick)};
  addEventListener('pointerdown',()=>{W.down=performance.now()},true);
  addEventListener('DOMContentLoaded',()=>requestAnimationFrame(tick));
})()`;
type Req = { p: string; s: number; e: number };
type Seen = { reqs: Req[]; down: number; first: number; done: number };
/** The longest row of requests after each other that ended before the press had what it is for. The quiet look at the engine's events is no part of a page. */
function rounds(reqs: Req[], until: number): { n: number; row: string[] } {
  const xs = reqs.filter((r) => r.e && r.e <= until && !/\/v1\/engine\/events/.test(r.p)).sort((a, b) => a.s - b.s), depth = xs.map((r) => ({ r, row: [r.p] }));
  for (const [k, d] of depth.entries()) for (const x of depth.slice(0, k)) if (x.r.e <= d.r.s && x.row.length >= d.row.length) d.row = [...x.row, d.r.p];
  const row = depth.reduce<string[]>((a, d) => (d.row.length > a.length ? d.row : a), []);
  return { n: row.length, row };
}

const browser = await chromium.launch();
const table: string[] = [];
try {
  await seedCommittedSanctionsList(env.sql);
  const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin.key}`, "content-type": "application/json" }, body: JSON.stringify({ slug: "snel", name: "Bakker Techniek", owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key?: string };
  if (!made.api_key) throw new Error(JSON.stringify(made));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference", locale: "en-GB" });
  await ctx.addInitScript(WATCH);
  const page = await ctx.newPage(), errors: string[] = []; page.setDefaultTimeout(20_000 * SLOW);
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

  /** What this machine needs for a button that only changes its own word: put in, pressed, taken out. */
  async function bare(): Promise<number> {
    return await page.evaluate(`new Promise((done)=>{const b=document.createElement('button');document.body.append(b);b.onclick=()=>{const t=performance.now();b.textContent='x';requestAnimationFrame(()=>requestAnimationFrame(()=>{b.remove();done(performance.now()-t)}))};setTimeout(()=>b.click(),0)})`) as number;
  }
  /** Presses sel as a hand does and waits until want (a condition in the page) holds. max: the rounds it may take. */
  async function press(name: string, sel: string, want: string, max: number, o: { settle?: number; first?: boolean } = {}): Promise<void> {
    const at = page.locator(sel).first(); await at.waitFor({ state: "visible" }); await at.scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    const box = (await at.boundingBox())!, own = await bare();
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40)); await page.evaluate("__w.reqs.length=0");
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + Math.min(box.height / 2, 40)); await page.waitForTimeout(60);
    await at.evaluate((e) => { (window as unknown as { __w: { el: Element } }).__w.el = e.closest("a,button") ?? e; });
    await page.evaluate(`(()=>{const W=__w;W.was=W.shot();W.old=document.querySelector('#view').firstElementChild;W.h1=(document.querySelector('#view h1')||{}).textContent;W.down=W.first=W.done=0;W.want=()=>(${want})})()`);
    await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up();
    for (const end = Date.now() + 15_000 * SLOW; Date.now() < end && !(await page.evaluate("__w.done")); ) await page.waitForTimeout(40);
    await page.waitForTimeout(o.settle ?? 700);
    const w = await page.evaluate("(({reqs,down,first,done})=>({reqs,down,first,done}))(__w)") as Seen, first = Math.round(w.first - w.down), done = Math.round(w.done - w.down), r = rounds(w.reqs, w.done);
    table.push(`${name.padEnd(46)} ${String(first).padStart(5)} ${String(done).padStart(6)} ${String(r.n).padStart(3)}`);
    if (process.env.ALL) console.log(w.reqs.map((x) => `      ${String(Math.round(x.s - w.down)).padStart(6)} ${String(x.e ? Math.round(x.e - w.down) : -1).padStart(6)} ${x.p}`).join("\n"));
    if (REPORT) { console.log(`${table.at(-1)}   ${r.row.join("  >  ").slice(0, 300)}`); return; }
    ok(w.first && first <= LIMIT * SLOW + own, `${name}: the first change after ${first} ms (at most ${LIMIT * SLOW} and this machine's own ${Math.round(own)})`);
    ok(w.done && r.n <= max, `${name}: ${w.done ? `there after ${done} ms and ${r.n} of at most ${max} round${max === 1 ? "" : "s"}` : "never came"}${r.n > max ? `: ${r.row.join(", then ")}` : ""}`);
  }
  /** What was in the page is gone, no grey form stands in its place, and sel is there. */
  const page_ = (hash: string, sel: string) => `location.hash.startsWith(${inScript(hash)})&&__w.old&&!__w.old.isConnected&&!document.querySelector('.skel')&&!!document.querySelector(${inScript(`#view ${sel}`)})`;
  const go = async (hash: string, sel: string) => { await page.evaluate(`location.hash=${inScript(hash)}`); await page.waitForSelector(sel); await page.waitForTimeout(1200); };

  // --- The start, with the pilot key alone ---------------------------------------------------------------------------
  await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter");
  await onWelcome(page, { ten: false }); await page.evaluate("__w.heavy.clear()"); lag = LAG; await page.waitForTimeout(800);
  await press("Start: Turn on Face ID (its window)", "#wl-face", "!!document.querySelector('dialog.pkdlg[open]')", 1); await page.keyboard.press("Escape"); await page.waitForSelector("dialog.pkdlg", { state: "detached" });
  await press("Start: later", "#wl-later", "!!document.querySelector('.wg[data-at=do]')", 0);
  await press("Start: Test an invoice", "#wl-own", page_("#/own", "#own-pick"), 1); await go("#/welcome", "#wl-trick");
  await press("Start: Fool Purser", "#wl-trick", page_("#/fool", "#fo-changed_iban"), 1);
  await press("Fool Purser: back to the start", "#fo-back", page_("#/welcome", "#wl-own"), 1); await go("#/fool", "#fo-changed_iban");
  // The making of an invoice is the live stage's own (another walk): here only that the press is answered.
  await press("Fool Purser: a trap (its answer apart)", "#fo-changed_iban", "!!document.querySelector('dialog.lvs')", 0, { settle: 0 });
  await page.waitForSelector("#fo-again", { timeout: 60_000 * SLOW }); await page.waitForSelector("dialog.lvs", { state: "detached" });
  await press("Fool Purser: another trap", "#fo-again", "!!document.querySelector('#fo-changed_iban')", 0);
  // Ten more, so that every page has something to show.
  await page.evaluate("api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10,seed:'press-speed'}})");

  // --- The menu: each page for the first time and once more ---------------------------------------------------------------------
  const MENU: [string, string, string][] = [["Home", "overview", ".td-h"], ["Invoices", "invoices", "a[href*='#/invoices/AP-']"], ["Suppliers", "suppliers", "a[href*='#/suppliers/']"], ["Your pilot", "pilot", "#hu-note"], ["Sandbox", "sandbox", "#sb-gen"]];
  for (const turn of ["first time", "again"]) for (const [name, hash, sel] of MENU) await press(`Menu: ${name}, ${turn}`, `#tabs a[href='#/${hash}']`, page_(`#/${hash}`, sel), 1, { settle: 1300 });

  // --- An invoice: opened, sent for the signature, the passkey made, signed -------------------------------------------------------
  type Inv = { id: string; status: string; payable: boolean; currency: string; total: string };
  const items = await page.evaluate("api('/v1/engine/invoices').then((r)=>r.items)") as Inv[];
  const big = items.find((i) => i.payable && i.status === "ready" && i.currency === "EUR" && Number(i.total) > 500); if (!big) throw new Error("no invoice to sign");
  await press("Menu: Invoices, to open one", "#tabs a[href='#/invoices']", page_("#/invoices", "a[href*='#/invoices/AP-']"), 1);
  await press("Invoices: open one", `#view a[href='#/invoices/${big.id}']`, page_(`#/invoices/${big.id}`, "#pay .acts .btn"), 1, { settle: 1500 });
  await press("Invoice: Read and sign (the passkey's window)", "#pay .acts .btn", "!!document.querySelector('dialog.pkdlg[open]')", 1);
  await page.check("#privacy-ok");
  // What these three are for is the device's own question; what comes after it takes the requests that make a key or pay.
  const device = "__w.asked>__w.down";
  await press("Invoice: make my passkey (until Face ID asks)", "#pk-first", device, 1);
  await page.waitForSelector("#pay .sg-two"); await page.waitForTimeout(1200);
  const two = await page.textContent("#pay .sg-two");
  await press("Invoice: my key for signing (until Face ID)", "#pay .acts .btn.sign", device, 1);
  for (const end = Date.now() + 15_000 * SLOW; Date.now() < end && await page.textContent("#pay .sg-two").catch(() => two) === two; ) await page.waitForTimeout(50);
  await page.waitForTimeout(1200);
  await press("Invoice: Approve (until Face ID asks)", "#pay .acts .btn.sign", device, 1, { settle: 3000 });
  ok(/signed|paid/i.test(await page.locator("#view").innerText()), "the signature was taken");

  // --- The switch in the Sandbox, with which Purser pays small practice invoices by itself --------------------------------------------------------------------------
  await go("#/sandbox", "#practice-limit .btn"); const row = await page.textContent("#practice-limit") ?? "";
  await press("Sandbox: switch the practice limit on (it starts)", "#practice-limit .btn", "document.querySelector('#practice-limit .btn').disabled", 0, { settle: 0 });
  await page.waitForFunction((was) => (document.querySelector("#practice-limit")?.textContent ?? was) !== was, row, { timeout: 60_000 * SLOW }); ok(true, "and the row says how it stands now");
  const heavy = await page.evaluate("[...__w.heavy]") as string[];
  ok(!heavy.length, `what moves is moved by transform and opacity alone${heavy.length ? `: ${heavy.slice(0, 12).join("; ")}` : ""}`);
  ok(!errors.length, `no error in the page${errors.length ? `: ${errors[0]!.slice(0, 300)}` : ""}`);
} catch (e) { failed++; console.log(`FAIL  the walk stopped: ${String((e as Error).stack ?? e).slice(0, 600)}`); }
finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(`\nms from the finger down, ${LAG} ms added to each request\n${"".padEnd(46)} first   there rounds\n${table.join("\n")}`);
console.log(failed ? `\n${failed} failed` : "\nEvery press answers at once, and what it is for comes in one round.");
process.exit(failed ? 1 : 0);
