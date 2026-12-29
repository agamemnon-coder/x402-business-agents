// The approval pages in the code manifest (src/codeTransparency/pages.ts), the integrity attribute on the app's script,
// and Purser Cloud serving the deploy's manifest at /.well-known/purser-code-manifest.json. Apart from
// test/code-transparency.test.ts because it renders the relay's pages and the console (a large import graph).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consoleCsp, consolePage } from "../cloud/src/console.js";
import { STROKE_ORDER_JS } from "../cloud/src/ownRead.js";
import { portalOf, portalPage } from "../cloud/src/parts/page.js";
import { TARGETS } from "../scripts/deploy.js";
import { strokeOrder } from "../src/ap/labels.js";
import { approvalPages } from "../src/codeTransparency/pages.js";
import { CODE_MANIFEST_PATH, scriptsOfHtml, sriOf } from "../src/codeTransparency/manifest.js";
import { APP_START_SCRIPT, appScriptIntegrity, appStartPage } from "../src/pwa/appPage.js";
import { phonePages } from "../src/relay/assets.js";
import { ICON_VERSION } from "../src/ui/brand/mark.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const sha384 = (s: string) => createHash("sha384").update(s, "utf8").digest("base64");
const sha256b64 = (s: string) => createHash("sha256").update(s, "utf8").digest("base64");

// 29 Dec 2026: the deploy stopped at purser-try, because /pdfview held a function's own source text. The manifest is made from
// the source by tsx, the page by the minified Worker, and one function is two texts there. So both are made here as the deploy
// makes them, and every inline script and every file a page may load has to be the same, byte for byte.
describe("the pages the deployed Worker serves are the pages the manifest lists", () => {
  const dir = mkdtempSync(join(tmpdir(), "purser-served-pages-")), root = join(import.meta.dirname, "..");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const MADE = (cloud: string) => `import { consolePage, pdfViewPage } from "${cloud}/console.ts"; import { portalOf, portalPage } from "${cloud}/parts/page.ts";
    export const made = async () => { const cfg = { origin: "https://app.purseragent.com", rpId: "app.purseragent.com", mailDomain: "", engine: true }, page = (n) => consolePage(n, cfg);
      return { view: pdfViewPage("NONCE", cfg.origin), portal: await portalPage("NONCE", JSON.stringify(cfg), page), files: [...(await portalOf(page)).files.values()].filter((f) => f.type.startsWith("text/javascript")).map((f) => [f.path, String(f.body)]) }; };`;
  type Made = { view: string; portal: string; files: [string, string][] };
  const hashes = (m: Made) => ({ view: scriptsOfHtml(m.view).map((t) => sha384(t.text)), portal: scriptsOfHtml(m.portal).map((t) => sha384(t.text)), files: m.files.map(([path, body]) => `${path} ${sha384(body)}`).sort() });

  it("from the source as the manifest reads it, and from the bundle minified as wrangler does it", async () => {
    const cloud = join(root, "cloud/src"), out = join(dir, "worker.mjs");
    await build({ stdin: { contents: MADE(cloud), resolveDir: root, loader: "ts" }, bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser"], external: ["node:*", "cloudflare:*"], target: "es2024", outfile: out, logLevel: "silent", minify: true, keepNames: true });
    const served = hashes(await ((await import(pathToFileURL(out).href)) as { made(): Promise<Made> }).made());
    const listed = hashes(JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `${MADE(cloud).replace("export const made", "const made")} process.stdout.write(JSON.stringify(await made()));`], { cwd: root, encoding: "utf8", maxBuffer: 256 << 20 })) as Made);
    expect(served.view.length).toBeGreaterThan(0); expect(served.files.length).toBeGreaterThan(20);
    expect(served).toEqual(listed);
  }, 120_000);

  it("the day with a stroke is read on the device by the engine's own rule", () => {
    const device = new Function(`${STROKE_ORDER_JS}; return strokeOrder;`)() as typeof strokeOrder;
    const regexes = (s: string) => s.match(/\/\(\?<![^\n]*?\/g?(?=[.)])/g);
    expect(regexes(STROKE_ORDER_JS)?.length).toBeGreaterThan(1); expect(regexes(STROKE_ORDER_JS)).toEqual(regexes(strokeOrder.toString()));
    const days = ["", "12/03/2026", "13/03/2026", "12/31/2026", "12/03/26", "1/2/2026 13/4/2026", "12/31/2026 31/12/2026", "13/13/2026", "2026/12/03", "112/03/2026"], money = ["", "$900.00", "USD 900", "US$ 900", "CA$ 900", "C$900", "A$ 5", "CAD 9 USD 9", "EUR 900", "SUSD", "HK$ 1"];
    const seen = new Set<string>();
    for (const d of days) for (const m of money) for (const t of [`${d} ${m}`, `${m} due ${d}`]) { seen.add(strokeOrder(t)); expect(device(t), t).toBe(strokeOrder(t)); }
    expect([...seen].sort()).toEqual(["day", "month", "open"]);
  });
});

describe("the approval pages a manifest lists", () => {
  it("kit11: the phone's three pages by their one inline script, the app's start page by /assets/app.js and its integrity", async () => {
    const pages = await approvalPages("kit11", "https://kit11.max-31b.workers.dev");
    expect(pages.map((p) => p.path)).toEqual(["/approve/*", "/enrol", "/policy", "/app"]);
    const phone = phonePages();
    const approveScript = scriptsOfHtml(phone.approve.page)[0]!.text;
    // The same script the page's CSP allows by its SHA-256: the manifest pins it by SHA-384 as well.
    expect(phone.approve.csp).toContain(`'sha256-${sha256b64(approveScript)}'`);
    expect(pages[0]!.scripts).toEqual([{ src: null, sha384: sha384(approveScript) }]);
    expect(pages[3]!.scripts).toEqual([{ src: "/assets/app.js", sha384: sha384(APP_START_SCRIPT) }]);
    expect(appStartPage(ICON_VERSION)).toContain(`<script src="/assets/app.js" integrity="${sriOf(sha384(APP_START_SCRIPT))}"></script>`);
    expect(appScriptIntegrity()).toBe(sriOf(sha384(APP_START_SCRIPT)));
  }, 120_000);

  it("purser-try: the console's scripts hash the same whatever the response's nonce (the nonce is not in the text)", async () => {
    const pages = await approvalPages("purser-try", "https://purser-try.max-31b.workers.dev");
    expect(pages.map((p) => p.path)).toEqual(["/", "/pdfview"]);
    const cfg = { origin: "https://purser-try.max-31b.workers.dev", rpId: "purser-try.max-31b.workers.dev", mailDomain: "", engine: true };
    const served = async (n: string) => scriptsOfHtml(await portalPage(n, JSON.stringify(cfg), (x) => consolePage(x, cfg))).map((t) => sha384(t.text));
    const a = await served("n0nceA");
    expect(a).toEqual(await served("other-nonce"));
    expect(pages[0]!.scripts.filter((s) => s.src === null).map((s) => s.sha384)).toEqual(a);
    // And every file the console may load, by its address and its bytes (cloud/src/parts/page.ts).
    const { files } = await portalOf((x) => consolePage(x, cfg)), scripts = [...files.values()].filter((f) => f.path.endsWith(".js"));
    expect(scripts.length).toBeGreaterThan(20);
    expect(pages[0]!.scripts.filter((s) => s.src !== null)).toEqual(scripts.map((f) => ({ src: f.path, sha384: sha384(String(f.body)) })));
    // The console's CSP still runs only scripts with the response's nonce: the manifest adds to it, it does not replace it.
    expect(consoleCsp("n0nceA")).toContain("'nonce-n0nceA'");
    await expect(approvalPages("other", "https://x.example")).rejects.toThrow(/no approval pages/);
  }, 120_000);

  // 17 Dec 2026: deploy #27 to #30 failed at the code manifest, because the deploy's third target had no approval pages
  // here, and kit11 and purser-try were skipped with it. app.purseragent.com serves the same console as purser-try.
  it("purser-cloud: every deploy target has its approval pages; app.purseragent.com's console and PDF frame", async () => {
    for (const t of TARGETS) await expect(approvalPages(t.name, t.url), t.name).resolves.toBeInstanceOf(Array);
    const pages = await approvalPages("purser-cloud", "https://app.purseragent.com");
    expect(pages.map((p) => p.path)).toEqual(["/", "/pdfview"]);
    const cfg = { origin: "https://app.purseragent.com", rpId: "app.purseragent.com", mailDomain: "", engine: true };
    const own = await portalPage("n", JSON.stringify(cfg), (x) => consolePage(x, cfg));
    expect(pages[0]!.scripts.filter((s) => s.src === null).map((s) => s.sha384)).toEqual(scriptsOfHtml(own).map((t) => sha384(t.text)));
  }, 120_000);
});

describe("Purser Cloud serves the deploy's code manifest", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud(); });
  afterAll(() => { c.close(); });

  it("from the file the deploy put beside its assets, as JSON anyone may read; 404 when none was deployed", async () => {
    const none = await c.fetch(`https://cloud.test${CODE_MANIFEST_PATH}`);
    expect(none.status).toBe(404);
    const record = JSON.stringify({ schema: "purser.code-log-entry/v1" });
    const before = c.env.asset;
    c.env.asset = async (p: string) => (p === CODE_MANIFEST_PATH ? new Response(record) : new Response("not found", { status: 404 }));
    try {
      const r = await c.fetch(`https://cloud.test${CODE_MANIFEST_PATH}`);
      expect(r.status).toBe(200);
      expect(await r.text()).toBe(record);
      expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
      expect(r.headers.get("cache-control")).toBe("no-cache");
    } finally { c.env.asset = before; }
  });
});
