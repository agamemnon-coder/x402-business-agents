// The thread in Chromium (24 Dec 2026): every state in its three forms on one test page, under the portal's own kind of
// policy (nonce, no inline style, Trusted Types), by day and by night, on a laptop and at 390 and 360 px, in Dutch; the
// arrow keys; nothing moving for who asked for less motion; and what a list of 200 payments costs.
// Run: npx tsx test/browser/thread.check.ts [screenshot dir]
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { FAMILY, familyTokens } from "../../src/ui/family.js";
import { SEAL_CSS, SEAL_JS } from "../../src/ui/seal.js";
import { THREAD_CSS, THREAD_JS } from "../../src/ui/threadLook.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const sha = (n: number) => createHash("sha256").update(`payment ${n}`).digest("hex");
const W = {
  en: { steps: ["Invoice", "Checked", "Signed", "Paid", "Booked", "Proof"], head: "Approval", you: "You sign", to_sign: "To sign", half: "One of two signed", alone: "In your limit", held: "Held", refused: "Refused", bank: "At the bank", unknown: "Unknown", not_yet: "Not yet", not_done: "Not done", steps_of: "The steps of this payment" },
  nl: { steps: ["Factuur", "Gecontroleerd", "Getekend", "Betaald", "Geboekt", "Bewijs"], head: "Akkoord", you: "Jij tekent", to_sign: "Te tekenen", half: "Een van twee getekend", alone: "Binnen je limiet", held: "Tegengehouden", refused: "Geweigerd", bank: "Bij de bank", unknown: "Onbekend", not_yet: "Nog niet", not_done: "Niet gedaan", steps_of: "De stappen van deze betaling" },
};
const steps = (t: string) => t.split(" ");
const PAY = {
  wait: { steps: steps("done done wait next next next"), sha: sha(1) }, held: { steps: steps("done held next next next next") }, stopped: { steps: steps("done refused next next next next") },
  refused: { steps: steps("done done refused next next next"), sha: sha(2) }, half: { steps: steps("done done wait next next next"), part: true, sha: sha(3) }, bank: { steps: steps("done done done bank next next"), by: "you", sha: sha(4) },
  paid: { steps: steps("done done done done done done"), by: "you", sha: sha(5) }, alone: { steps: steps("done done done done done done"), by: "alone", sha: sha(6) }, gap: { steps: steps("done done unknown done done next"), by: null },
};
const page = (lang: "en" | "nl", rows: number) => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The thread</title><style nonce="n">
${familyTokens(":root", "[data-theme=\"dark\"]")}@media (prefers-color-scheme: dark) { :root { --ground: ${FAMILY.dark.ground}; --ink: ${FAMILY.dark.ink}; --line: ${FAMILY.dark.line}; } }
body { margin: 0 auto; max-width: 1120px; padding: 24px 20px; background: var(--ground); color: var(--ink); font: 450 17px/1.5 system-ui, sans-serif; } * { box-sizing: border-box; } h2 { font-size: 15px; margin: 34px 0 6px; } .r { display: grid; grid-template-columns: minmax(0, 1fr) 372px; min-height: 66px; align-items: center; border-bottom: 1px solid var(--line); } @media (max-width: 760px) { .r { grid-template-columns: minmax(0, 1fr); padding: 12px 0; } }
${SEAL_CSS}${THREAD_CSS}</style><main></main><script type="module" nonce="n">${SEAL_JS}${THREAD_JS}
const W=${JSON.stringify(W[lang])},P=${JSON.stringify(PAY)},T=PurserThread,main=document.querySelector('main'),add=(t,c,k)=>{const e=document.createElement(t);if(c)e.className=c;if(k)e.append(k);main.append(e);return e};
if(!${rows})for(const k of Object.keys(P)){add('h2','',k);const p=P[k];if(innerWidth>700){const b=add('div','pt',T.steps(p,W,{tabs:k,on:2,subs:p.steps[0]==='done'?['24 Dec, 08:12']:[]}));T.tabs(b.firstChild);T.on(b,'big',p)}else{const l=T.rows(p,W);l.classList.add('pt');main.append(l);T.on(l,'tall',p)}const r=add('div','r',k),m=document.createElement('span');m.className='pt';r.append(m);T.on(m,'mini',p,T.say(p,W))}
window.list=()=>new Promise((done)=>{const t0=performance.now(),ks=Object.keys(P),box=document.createElement('div');for(let i=0;i<${rows};i++){const r=document.createElement('div'),m=document.createElement('span'),p={...P[ks[i%ks.length]],sha:${JSON.stringify(Array.from({ length: 200 }, (_, i) => sha(i)))}[i%200]};r.className='r';m.className='pt';r.append('Bergtex Textil GmbH '+i,m);box.append(r);T.on(m,'mini',p,T.say(p,W))}main.append(box);requestAnimationFrame(()=>setTimeout(()=>done({ms:performance.now()-t0,nodes:box.querySelectorAll('*').length,bytes:box.innerHTML.length}),0))});
</script></html>`;
const server = createServer((q, r) => { const u = new URL(q.url!, "http://x"); r.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'nonce-n'; script-src 'nonce-n'; require-trusted-types-for 'script'; trusted-types 'none'" }); r.end(page(u.searchParams.get("l") === "nl" ? "nl" : "en", Number(u.searchParams.get("rows") ?? 0))); });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const port = (server.address() as { port: number }).port, browser = await chromium.launch();
await Promise.all(([[1160, "light", "en"], [1160, "dark", "nl"], [720, "light", "nl"], [390, "light", "en"], [390, "dark", "nl"], [360, "light", "nl"]] as const).map(async ([w, scheme, l]) => {
  const at = `${w} ${scheme} ${l}`, ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, deviceScaleFactor: shots ? 2 : 1, reducedMotion: "reduce" }), p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`http://127.0.0.1:${port}/?l=${l}`); await p.waitForTimeout(500);
  ok(errors.length === 0, `${at}: no error and nothing the policy refused ${errors.slice(0, 2).join(" | ")}`);
  ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${at}: no wider than the screen`);
  const cut = await p.evaluate(() => [...document.querySelectorAll(".pt b, .pt span span, .pt-step span")].filter((e) => !e.classList.contains("pt-sr") && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => e.textContent));
  const wide = await p.evaluate(() => [...document.querySelectorAll(".pt-step")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  ok(cut.length + wide.length === 0, `${at}: every word fits its column ${[...cut, ...wide].slice(0, 4).join(" | ")}`);
  ok((await p.evaluate(() => document.getAnimations().length)) === 0, `${at}: nothing moves for who asked for less motion`);
  if (w > 700) {
    await p.focus("#wait-signed"); await p.keyboard.press("ArrowRight"); const a = await p.evaluate(() => document.activeElement!.id); await p.keyboard.press("End"); const b = await p.evaluate(() => document.activeElement!.id); await p.keyboard.press("ArrowRight"); const c = await p.evaluate(() => document.activeElement!.id);
    ok([a, b, c].join() === "wait-paid,wait-proof,wait-invoice" && (await p.locator("#wait-invoice[aria-selected=true]").count()) === 1, `${at}: the arrow keys and End move along the steps (${[a, b, c].join(", ")})`);
  }
  if (shots) await p.screenshot({ path: join(shots, `thread-${w}-${scheme}-${l}.png`), fullPage: true });
  await ctx.close();
}));
{
  const ctx = await browser.newContext({ viewport: { width: 1160, height: 900 }, reducedMotion: "reduce" }), p = await ctx.newPage(); await p.goto(`http://127.0.0.1:${port}/?rows=200`);
  const cdp = await ctx.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const r = await p.evaluate(() => (window as unknown as { list(): Promise<{ ms: number; nodes: number; bytes: number }> }).list());
  const frames = (await p.evaluate("new Promise((done) => { const out = []; let last = performance.now(), n = 0; const f = (t) => { out.push(t - last); last = t; scrollBy(0, 120); if (++n < 90) requestAnimationFrame(f); else done(out.slice(2)); }; requestAnimationFrame(f); })")) as number[];
  frames.sort((a, b) => a - b); const p95 = frames[Math.floor(frames.length * .95)]!;
  console.log(`200 rows on a processor four times slower: drawn in ${Math.round(r.ms)} ms, ${r.nodes} elements, ${Math.round(r.bytes / 1024)} kB of markup; scrolling, 95 of 100 frames within ${p95.toFixed(1)} ms`);
  ok(r.ms < 1000, "200 payments are drawn within a second on a slow processor"); ok(p95 < 34, "and scroll without a held frame");
}
await browser.close(); server.close();
console.log(failed ? `\nthread check: ${failed} problem(s)` : "\nthread check: all passed");
process.exit(failed ? 1 : 0);
