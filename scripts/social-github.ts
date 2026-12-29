// npm run social:github: the repository's social preview, docs/assets/social-preview-github.png (1280x640, the size GitHub asks
// for). The owner uploads it under Settings, General, Social preview.
//
// It shows the one thing this code is about: the signature is over the exact terms, so one cent more is another hash, and the
// guard refuses it. Both hashes are made here by the code itself (src/lib/terms.ts termsHash) from the terms in the picture: a
// made-up supplier and a published test account.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";

const out = fileURLToPath(new URL("../docs/assets/social-preview-github.png", import.meta.url)), data = (p: string, type: string) => `data:${type};base64,${readFileSync(new URL(`../${p}`, import.meta.url)).toString("base64")}`;
const terms = (amount: string): Terms => ({ schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: "P-0042", payee: "Kanaalweg Transport B.V.", iban: "NL20INGB0001234567", amount, currency: "EUR", expires_at: "2027-01-14T12:00:00.000Z" });
const A = "1402.30", B = "1402.31", hash = { a: termsHash(terms(A)), b: termsHash(terms(B)) }, rows = (h: string) => h.match(/.{32}/g)!.map((r) => `<i>${r.replace(/(.{8})(?=.)/g, "$1 ")}</i>`).join("");
const pane = (o: { cls: string; amount: string; hash: string; head: string; end: string }) => `<section class="${o.cls}"><header>${o.head}</header><pre>payee    Kanaalweg Transport B.V.
iban     NL20 INGB 0001 2345 67
amount   <b>EUR ${o.amount.slice(0, -1)}<u>${o.amount.slice(-1)}</u></b></pre><div class="h"><span>terms_sha256</span>${rows(o.hash)}</div><footer>${o.end}</footer></section>`;
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><style>
@font-face { font-family: Mona; src: url(${data("src/ui/mona-sans.woff2", "font/woff2")}) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; }
* { box-sizing: border-box; margin: 0; } body { position: relative; width: 1280px; height: 640px; overflow: hidden; background: #07121d; color: #e8f0f2; font: 400 19px/1.55 "JetBrains Mono", monospace; }
.top { position: absolute; left: 64px; right: 64px; top: 44px; display: flex; align-items: center; justify-content: space-between; } .b { display: flex; align-items: center; gap: 14px; font: 720 31px Mona; letter-spacing: -.03em; } .b img { width: 44px; height: 44px; } .top > span { font-size: 17px; color: #8ea3ae; } .top > span b { color: #e8f0f2; font-weight: 500; }
h1 { position: absolute; left: 64px; top: 116px; font: 740 57px/1.04 Mona; font-stretch: 112%; letter-spacing: -.045em; white-space: nowrap; } h1 em { font-style: normal; color: #ff7a52; }
main { position: absolute; left: 64px; right: 64px; top: 216px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
section { border: 1px solid #24384a; border-radius: 10px; background: #0b1926; overflow: hidden; } header, footer { padding: 11px 22px; font-size: 17px; color: #8ea3ae; } header { border-bottom: 1px solid #1b2d3c; } pre { padding: 15px 22px 4px; font: inherit; color: #a9bbc4; } pre b { color: #fff; font-weight: 700; } u { text-decoration: none; }
.h { padding: 9px 22px 16px; } .h span { display: block; font-size: 17px; color: #8ea3ae; } .h i { display: block; font-style: normal; font-size: 21px; font-weight: 500; letter-spacing: .01em; }
footer { padding: 13px 22px; border-top: 1px solid #1b2d3c; font-size: 20px; font-weight: 700; } .ok .h i, .ok footer { color: #3fd0be; } .no { border-color: #6b3527; } .no u { box-shadow: 0 0 0 1px #ff7a52; border-radius: 2px; margin-left: 2px; background: #ff7a52; color: #07121d; } .no .h i, .no footer { color: #ff7a52; }
.f { position: absolute; left: 64px; right: 64px; bottom: 34px; display: flex; justify-content: space-between; font-size: 17px; color: #8ea3ae; }
</style><div class="top"><div class="b"><img src="${data("docs/assets/brand/purser-mark-dark.svg", "image/svg+xml")}" alt="">Purser</div><span>agamemnon-coder/<b>x402-business-agents</b></span></div>
<h1>Change one cent. <em>The payment is refused.</em></h1>
<main>${pane({ cls: "ok", amount: A, hash: hash.a, head: "what you signed with Face ID", end: "signature valid: pay" })}${pane({ cls: "no", amount: B, hash: hash.b, head: "what reached the executor", end: "hash differs: refused" })}</main>
<div class="f"><span>Claude agents propose</span><span>code checks</span><span>a passkey signs</span><span>MIT</span><span>test money only</span></div></html>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
await p.setContent(html); await p.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.images].map((i) => i.decode())))); await p.waitForTimeout(300);
await p.screenshot({ path: out });
await b.close();
console.log(`wrote ${out}: ${hash.a.slice(0, 12)} and ${hash.b.slice(0, 12)}`);
