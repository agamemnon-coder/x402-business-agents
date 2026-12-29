// Is a person's own PDF really read on the site as it is now? (29 Dec 2026)
//
//   npm run live:own-pdf                     https://app.purseragent.com
//   npm run live:own-pdf -- <origin>         another one, or a server on this computer
//
// On 29 December no pilot's own PDF was read on the live site, while every test of the source passed: the deployed Worker is
// minified, and the reading runs as source text the Worker sends to the browser. So this asks the deployment itself. It opens
// the frame that reads (/pdfview) the way the portal does, sandboxed and with no origin of its own, in headless Chromium,
// hands it a made-up invoice with one sentence nobody sees, and fails unless every field and that sentence come back.
//
// It needs no sign-in and it sends nothing: the four addresses below are fetched with GET, and any other request is
// stopped before it leaves. The PDF is made here and never leaves this browser.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright";
import { LOGIN_URL } from "../src/ui/more.js";

/** All that is asked of the site: the page the frame stands in, the frame, and the two files it loads. */
export const ASKED: readonly string[] = ["/", "/pdfview", "/assets/pdfjs.mjs", "/assets/pdfhidden.mjs"];
export const HIDDEN_SENTENCE = "This sentence is written in white on white";
/** What stands on the made-up invoice, as the frame says it: the account by its last four, one of the published test IBANs. */
export const FIELDS: Readonly<Record<string, string | number>> = { vendor: "Voorbeeld Installaties B.V.", no: "LIVE-2026-001", issue: "2026-12-01", due: "2026-12-31", net: "100.00", vat: 21, total: "121.00", iban: "4300", cur: "EUR" };

/** The invoice, written out by hand so the check leans on no PDF library: black lines, and one in the colour of the paper. */
export function madeUpPdf(): Buffer {
  const line = (x: number, y: number, size: number, s: string) => `BT /F1 ${size} Tf ${x} ${y} Td (${s.replace(/[\\()]/g, "\\$&")}) Tj ET`;
  const page = ["0 g", line(50, 780, 20, "Voorbeeld Installaties B.V."), line(50, 700, 10, "Factuurnummer: LIVE-2026-001"), line(50, 684, 10, "Factuurdatum: 01-12-2026"), line(50, 668, 10, "Vervaldatum: 31-12-2026"),
    line(50, 560, 10, "Subtotaal EUR 100,00"), line(50, 544, 10, "BTW 21% EUR 21,00"), line(50, 524, 12, "Totaal te betalen EUR 121,00"), line(50, 460, 10, "IBAN: NL91 ABNA 0417 1643 00"), "1 g", line(50, 300, 11, HIDDEN_SENTENCE), "0 g"].join("\n");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const from = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return from; }), xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** What the frame says it read (cloud/src/ownRead.ts readDone). */
export interface FrameSaid { type?: string; failed?: string; fields?: Record<string, unknown>; hidden?: { why?: string; text?: string }[]; checked?: boolean }
/** What is wrong with that answer, in words: empty when all of the invoice came back. Pure. */
export function wrongWith(said: FrameSaid | null): string[] {
  if (!said) return ["the frame gave no answer in time"];
  if (said.failed || !said.fields) return [`the PDF was not read (${said.failed ?? "no fields"})`];
  const got = said.fields, out = Object.entries(FIELDS).flatMap(([k, v]) => (got[k] === v ? [] : [`${k}: ${JSON.stringify(v)} is on the invoice, and ${JSON.stringify(got[k] ?? null)} was read`]));
  if (said.checked !== true) out.push("the PDF was not looked through for text a person does not see");
  if (!(said.hidden ?? []).some((h) => h.why === "no_contrast" && String(h.text).includes(HIDDEN_SENTENCE))) out.push("the sentence in white on white was not found");
  return out;
}

export interface OwnPdfResult { ok: boolean; wrong: string[]; /** Requests that were stopped here, so nothing but the four addresses was asked. */ stopped: string[] }

/** The whole check in a browser that is there already. */
export async function checkOwnPdf(browser: Browser, origin: string, waitMs = 30_000): Promise<OwnPdfResult> {
  const context = await browser.newContext({ serviceWorkers: "block" }), stopped: string[] = [], loud: string[] = [];
  try {
    await context.route("**/*", async (route) => {
      const r = route.request(), u = new URL(r.url());
      if (u.protocol === "blob:" || u.protocol === "data:") return route.continue();
      if (r.method() === "GET" && u.origin === origin && !u.search && ASKED.includes(u.pathname)) return route.continue();
      stopped.push(`${r.method()} ${u.origin === origin ? u.pathname : u.origin}`);
      return route.abort();
    });
    const page = await context.newPage();
    page.on("console", (m) => { if (m.type() === "error" && !/ERR_FAILED/.test(m.text())) loud.push(m.text().slice(0, 200)); });
    const answer = await page.goto(`${origin}/`, { waitUntil: "domcontentloaded", timeout: waitMs });
    if (answer?.status() !== 200) return { ok: false, wrong: [`${origin}/ answered ${answer?.status() ?? "nothing"}`], stopped };
    // The portal's own way in (cloud/src/consoleOwn.ts ownDoc): the frame says it is ready, is told to warm up, then gets the file.
    const said = await page.evaluate(async ({ bytes, ms }) => new Promise<unknown>((done) => {
      const f = document.createElement("iframe"), late = setTimeout(() => done(null), ms);
      f.setAttribute("sandbox", "allow-scripts"); f.setAttribute("referrerpolicy", "no-referrer"); f.src = "/pdfview";
      addEventListener("message", (ev: MessageEvent<{ type?: string } | null>) => {
        if (ev.source !== f.contentWindow || ev.origin !== "null") return;
        if (ev.data?.type === "ready") { const data = new Uint8Array(bytes).buffer; f.contentWindow!.postMessage({ type: "warm" }, "*"); f.contentWindow!.postMessage({ type: "pdf", read: true, data }, "*", [data]); }
        if (ev.data?.type === "read") { clearTimeout(late); done(ev.data); }
      });
      document.body.append(f);
    }), { bytes: [...madeUpPdf()], ms: waitMs }) as FrameSaid | null;
    const wrong = wrongWith(said);
    return { ok: !wrong.length, wrong: wrong.length ? [...wrong, ...loud.map((x) => `the browser said: ${x}`)] : [], stopped };
  } catch (e) {
    return { ok: false, wrong: [`not asked to the end: ${e instanceof Error ? e.message.split("\n")[0]!.slice(0, 200) : "error"}`], stopped };
  } finally { await context.close(); }
}

/** An address as it is asked: https, or http on this computer; anything else is refused. */
export function originOf(given: string | undefined): string {
  const u = new URL(given ?? LOGIN_URL);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(?:localhost|127\.0\.0\.1)$/.test(u.hostname))) throw new Error("give an https address, or one on this computer");
  return u.origin;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = originOf(process.argv[2]), pw = createRequire(import.meta.url)("playwright") as typeof import("playwright");
  const proxy = origin.startsWith("https://") && process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {};
  const browser = await pw.chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), ...proxy });
  const r = await checkOwnPdf(browser, origin).finally(() => browser.close());
  console.log(r.ok ? `ok    ${origin}/pdfview read a made-up invoice: ${Object.keys(FIELDS).length} fields and the hidden sentence. Nothing was sent.` : `FAIL  ${origin}/pdfview does not read a person's own PDF\n${r.wrong.map((x) => `      ${x}`).join("\n")}`);
  process.exitCode = r.ok ? 0 : 1;
}
