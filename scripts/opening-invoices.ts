// The two pictures of the welcome film (cloud/src/consoleOpening.ts): one practice invoice as the Sandbox really makes it
// (src/engine/sandboxDocs.ts), Dutch and English, with where the account stands on it. A made-up carrier and a published test
// account; the document says itself that it is test money. Run after a change to that layout, and commit the result:
//
//   npx tsx scripts/opening-invoices.ts
//
// It needs pdftoppm (poppler) and a Chromium for Playwright, which turns the page into a small WebP; no network.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { sandboxPdf } from "../src/engine/sandboxDocs.js";
import { generateBatch, type SandboxInvoice } from "../src/sandbox/generator.js";

const WANTED = { nl: "Kanaalweg Transport B.V.", en: "Schelde Frigo Logistics NV" } as const, WIDE = 1000;
/** The first clean invoice of this supplier with more than one line, from the generator itself. */
function invoiceOf(name: string): SandboxInvoice {
  for (let k = 0; k < 200; k++) for (const i of generateBatch({ seed: `opening-${k}`, pack: "mixed", n: 20, today: "2026-12-29", billTo: "Jouw bedrijf" })) if (i.supplier.name === name && i.scenario === "clean" && i.lines.length > 1) return i;
  throw new Error(`the generator made no clean invoice of ${name}`);
}
const dir = mkdtempSync(join(tmpdir(), "opening-")), browser = await chromium.launch(), out: Record<string, { src: string; ratio: number; account: number[] }> = {};
try {
  for (const [lang, name] of Object.entries(WANTED)) {
    const inv = invoiceOf(name), pdf = join(dir, `${lang}.pdf`); writeFileSync(pdf, await sandboxPdf(inv, lang === "nl" ? "Jouw bedrijf" : "Your company"));
    execFileSync("pdftoppm", ["-r", "150", "-png", "-f", "1", "-l", "1", "-singlefile", pdf, join(dir, lang)]);
    // Where the account's digits stand, in parts of the page: from the first group of the IBAN to its last.
    const words = [...execFileSync("pdftotext", ["-bbox", "-f", "1", "-l", "1", pdf, "-"], { encoding: "utf8" }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({ box: m.slice(1, 5).map(Number), text: m[5]! }));
    const page = /<page width="([\d.]+)" height="([\d.]+)">/.exec(execFileSync("pdftotext", ["-bbox", "-f", "1", "-l", "1", pdf, "-"], { encoding: "utf8" }))!, W = Number(page[1]), H = Number(page[2]);
    const at = words.findIndex((w) => w.text === inv.supplier.iban.slice(0, 4)), last = at + Math.ceil(inv.supplier.iban.length / 4) - 1, a = words[at], b = words[last];
    if (!a || !b || words.slice(at, last + 1).map((w) => w.text).join("") !== inv.supplier.iban) throw new Error(`the account of ${name} was not found on its page`);
    const tab = await browser.newPage(), src = `data:image/png;base64,${readFileSync(join(dir, `${lang}.png`)).toString("base64")}`;
    const webp = await tab.evaluate(async ({ src, WIDE }) => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement("canvas"); c.width = WIDE; c.height = Math.round(WIDE * i.height / i.width); const x = c.getContext("2d")!; x.imageSmoothingQuality = "high"; x.drawImage(i, 0, 0, c.width, c.height); return c.toDataURL("image/webp", 0.82); }, { src, WIDE });
    out[lang] = { src: webp, ratio: Number((H / W).toFixed(4)), account: [a.box[0]! / W, a.box[1]! / H, b.box[2]! / W, b.box[3]! / H].map((v) => Number(v.toFixed(4))) };
    console.log(`${lang}: ${name}, ${Math.round(webp.length / 1024)} kB, account at ${out[lang].account.join(" ")}`);
  }
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }); }
writeFileSync("cloud/src/openingInvoices.gen.ts", `// Made by scripts/opening-invoices.ts: a practice invoice of the Sandbox as a picture, for the welcome film. Do not edit.\nexport const OPENING_INVOICES = ${JSON.stringify(out, null, 1)} as const;\n`);
