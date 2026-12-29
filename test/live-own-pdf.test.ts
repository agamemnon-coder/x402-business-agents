// The check after each deploy that a person's own PDF is really read (scripts/live-own-pdf.ts), against the pages as they are
// deployed: bundled the way wrangler bundles the Worker (minified, names kept), served on this computer, opened in Chromium.
// The fault of 29 Dec 2026 first: a walk for hidden text that does not run where it is sent to must fail it.
import { readFileSync, rmSync, mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASKED, checkOwnPdf, FIELDS, HIDDEN_SENTENCE, madeUpPdf, originOf, wrongWith } from "../scripts/live-own-pdf.js";

const dir = mkdtempSync(join(tmpdir(), "purser-live-own-"));
type Pages = (req: Request, url: URL, env: object) => Promise<Response>;
let browser: Browser, server: Server, origin = "", pages: Pages, change: ((path: string, text: string) => string) | null = null;
const asked: string[] = [];

beforeAll(async () => {
  const out = join(dir, "pages.mjs");
  // As wrangler.jsonc has it: "minify": true, and wrangler's own keep_names.
  await build({ stdin: { contents: 'export { consoleResponse } from "./cloud/src/console.ts";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser"], external: ["node:*", "cloudflare:*"], target: "es2024", minify: true, keepNames: true, outfile: out, logLevel: "silent" });
  pages = ((await import(pathToFileURL(out).href)) as { consoleResponse: Pages }).consoleResponse;
  const lib = readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")));
  server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", origin); asked.push(`${req.method} ${url.pathname}`);
      const r = await pages(new Request(url, { method: req.method ?? "GET" }), url, { origin, rpId: "localhost", asset: async (p: string) => (p === "/assets/pdfjs.mjs" ? new Response(lib) : new Response(null, { status: 404 })) });
      let body: Buffer | string = Buffer.from(await r.arrayBuffer());
      if (change) body = change(url.pathname, body.toString("utf8"));
      res.writeHead(r.status, Object.fromEntries(r.headers)).end(body);
    })().catch((e: unknown) => { res.writeHead(500).end(String(e)); });
  });
  await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
}, 120_000);
afterAll(async () => { await browser?.close(); await new Promise((ok) => server?.close(ok)); rmSync(dir, { recursive: true, force: true }); });

describe("npm run live:own-pdf", () => {
  it("fails, and says what is missing, when what is sent to the browser does not run there", async () => {
    // As on 29 December: a helper of the bundler that has no meaning outside the bundle.
    change = (path, text) => (path === "/assets/pdfhidden.mjs" ? `${text.replace(/export \{ scanPdfText, besidePdfText, PurserPaper \};\s*$/, "")}\nconst broken = async (...a) => { helperOfTheBundle(1); return scanPdfText(...a); };\nexport { broken as scanPdfText, besidePdfText, PurserPaper };` : text);
    const r = await checkOwnPdf(browser, origin, 20_000); change = null;
    expect(r.ok).toBe(false); expect(r.wrong.join(" | ")).toMatch(/not looked through.*white on white was not found/);
    change = (path, text) => (path === "/assets/pdfhidden.mjs" ? "}" : text);
    const none = await checkOwnPdf(browser, origin, 20_000); change = null;
    expect(none.ok).toBe(false); expect(none.wrong[0]).toMatch(/was not read|no answer/);
  }, 60_000);

  it("reads every field and the hidden sentence in the deployed form, with no sign-in, and asks for nothing but its four addresses", async () => {
    asked.length = 0;
    const r = await checkOwnPdf(browser, origin);
    expect(r).toMatchObject({ ok: true, wrong: [] });
    expect([...new Set(asked)].sort()).toEqual(ASKED.map((p) => `GET ${p}`).sort());
    expect(r.stopped.filter((x) => !x.startsWith("GET /"))).toEqual([]);
  }, 60_000);

  it("a site that is not there, or answers with something else, is a failure and never a pass", async () => {
    expect((await checkOwnPdf(browser, "http://127.0.0.1:9", 5_000)).ok).toBe(false);
    change = (path, text) => (path === "/pdfview" ? "<!doctype html><title>x</title>" : text);
    const r = await checkOwnPdf(browser, origin, 2_000); change = null;
    expect(r).toMatchObject({ ok: false, wrong: ["the frame gave no answer in time"] });
  }, 30_000);

  it("one field off, or the walk not done, is said by name", () => {
    const all = { type: "read", fields: { ...FIELDS }, hidden: [{ why: "no_contrast", text: HIDDEN_SENTENCE }], checked: true };
    expect(wrongWith(all)).toEqual([]);
    expect(wrongWith({ ...all, fields: { ...FIELDS, total: "12.10" } })).toEqual(['total: "121.00" is on the invoice, and "12.10" was read']);
    expect(wrongWith({ ...all, checked: false })).toHaveLength(1); expect(wrongWith({ ...all, hidden: [] })).toHaveLength(1);
    expect(wrongWith({ type: "read", failed: "read" })[0]).toMatch(/not read/); expect(wrongWith(null)).toHaveLength(1);
    expect(madeUpPdf().toString("latin1")).toMatch(/^%PDF-1\.4/);
  });

  it("asks the live portal unless told otherwise, over https only", () => {
    expect(originOf(undefined)).toBe("https://app.purseragent.com"); expect(originOf("http://127.0.0.1:8787/x")).toBe("http://127.0.0.1:8787");
    expect(() => originOf("http://app.purseragent.com")).toThrow(/https/);
    expect((JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts["live:own-pdf"]).toBe("tsx scripts/live-own-pdf.ts");
    expect(JSON.stringify(readFileSync("cloud/wrangler.jsonc", "utf8"))).toMatch(/\\"minify\\": true/);
  });
});
