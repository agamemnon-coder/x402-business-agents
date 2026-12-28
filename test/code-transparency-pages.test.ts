// The approval pages in the code manifest (src/codeTransparency/pages.ts), the integrity attribute on the app's script,
// and Purser Cloud serving the deploy's manifest at /.well-known/purser-code-manifest.json. Apart from
// test/code-transparency.test.ts because it renders the relay's pages and the console (a large import graph).
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consoleCsp, consolePage } from "../cloud/src/console.js";
import { portalOf, portalPage } from "../cloud/src/parts/page.js";
import { TARGETS } from "../scripts/deploy.js";
import { approvalPages } from "../src/codeTransparency/pages.js";
import { CODE_MANIFEST_PATH, scriptsOfHtml, sriOf } from "../src/codeTransparency/manifest.js";
import { APP_START_SCRIPT, appScriptIntegrity, appStartPage } from "../src/pwa/appPage.js";
import { phonePages } from "../src/relay/assets.js";
import { ICON_VERSION } from "../src/ui/brand/mark.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const sha384 = (s: string) => createHash("sha384").update(s, "utf8").digest("base64");
const sha256b64 = (s: string) => createHash("sha256").update(s, "utf8").digest("base64");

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
