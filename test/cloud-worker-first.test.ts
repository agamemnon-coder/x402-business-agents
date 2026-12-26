// Static files at the edge (30 Nov): run_worker_first in cloud/wrangler.jsonc and cloud/wrangler.try.jsonc was true, so
// every request, /favicon.svg included, went through the Worker and its placement (next to D1, Frankfurt). Now it is
// the list of what the Worker must answer (cloud/src/edgeAssets.ts WORKER_FIRST): every route of the route table, the
// console's pages (/, /try and its pages, /pdfview, the PWA's files, the typed console paths), Ask Purser, the phone card,
// pdf.js and the font. The icons and logos are files in cloud/public (npm run cloud:pdfjs writes them before a deploy),
// served at the edge with cloud/public/_headers, byte for byte what the Worker answers for the same path.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { CONSOLE_PATHS } from "../cloud/src/console.js";
import { EDGE_ASSETS, matchesWorkerFirst, WORKER_FIRST, writeEdgeAssets } from "../cloud/src/edgeAssets.js";
import { DEMO_COMPANY_ASSET_PATH } from "../cloud/src/guest/seedFile.js";
import { SANCTIONS_ASSET_PATH } from "../cloud/src/sanctionsList.js";
import { bundleFiles, WORKER_ONLY } from "../src/codeTransparency/build.js";
import { ASK_BUTTON_PATH, ASK_PATH } from "../cloud/src/ask/page.js";
import { NEGOTIATE_PATH } from "../cloud/src/try/negotiatePage.js";
import { stripJsonComments } from "./support/wranglerConfig.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const CONFIGS = ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"];
const assetsOf = (f: string) => (JSON.parse(stripJsonComments(readFileSync(f, "utf8"))) as { assets: { run_worker_first: unknown; directory: string } }).assets;

let c: TestCloud;
beforeAll(() => { c = testCloud({ tryIt: { claude: false }, engine: true }); });
afterAll(() => { c.close(); });

/** Every path the Worker answers itself: the route table (a parameter as "x"), the console's pages and files. */
const workerPaths = (): string[] => [
  ...ROUTES.map((r) => r.path.replace(/\{[^}]+\}/g, "x")).filter((p) => !EDGE_ASSETS[p]),
  "/", "/try", "/try/stage", NEGOTIATE_PATH, "/pdfview", "/offline", "/sw.js", "/manifest.webmanifest", ASK_PATH, ASK_BUTTON_PATH,
  "/card/pcd.x.y.z.mac", "/assets/pdfjs.mjs", "/assets/inter.woff2", "/assets/mona-sans.woff2", "/.well-known/security.txt", ...Object.keys(CONSOLE_PATHS),
];

describe("run_worker_first: the Worker's routes only", () => {
  it("both configurations list WORKER_FIRST, not true", () => {
    for (const f of CONFIGS) {
      const a = assetsOf(f);
      expect({ f, first: a.run_worker_first }).toEqual({ f, first: [...WORKER_FIRST] });
      expect(a.directory).toBe("./public");
    }
  });

  it("covers every path the Worker answers", () => {
    const missed = workerPaths().filter((p) => !matchesWorkerFirst(p));
    expect(missed).toEqual([]);
  });

  it("leaves the icons and logos to the edge, and each one there is what the Worker answers", async () => {
    expect(Object.keys(EDGE_ASSETS)).toEqual(expect.arrayContaining(["/favicon.svg", "/favicon.ico", "/apple-touch-icon.png", "/icon.png", "/assets/logo-airwallex.png"]));
    for (const [path, a] of Object.entries(EDGE_ASSETS)) {
      expect({ path, worker: matchesWorkerFirst(path) }).toEqual({ path, worker: false });
      const r = await c.fetch(`https://cloud.test${path}`);
      expect({ path, status: r.status }).toEqual({ path, status: 200 });
      expect({ path, type: r.headers.get("content-type") }).toEqual({ path, type: a.type });
      expect({ path, same: Buffer.from(await r.arrayBuffer()).equals(Buffer.from(a.bytes())) }).toEqual({ path, same: true });
    }
  });

  it("writes the files where the deploy copies them from, with headers for the edge", () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "edge-"));
    try {
      writeEdgeAssets(dir);
      for (const [path, a] of Object.entries(EDGE_ASSETS)) expect(readFileSync(join(dir, path)).equals(Buffer.from(a.bytes()))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const headers = readFileSync("cloud/public/_headers", "utf8");
    for (const h of ["X-Content-Type-Options: nosniff", "Strict-Transport-Security: max-age=31536000; includeSubDomains", "Cache-Control: public, max-age=86400", "Cross-Origin-Resource-Policy: same-site"]) expect(headers).toContain(h);
    // The pdfjs script writes them (the deploy runs it before it copies cloud/public).
    expect(readFileSync("cloud/scripts/pdfjs.ts", "utf8")).toContain("writeEdgeAssets");
  });

  // The live check after a deploy (src/codeTransparency/live.ts) fetches every file the signed manifest gives a route and
  // fails the deploy on anything but 200 with the same bytes. A file the Worker keeps to itself must have no route there.
  it("every bundled file with a route is answered 200 with its own bytes; one the Worker keeps to itself has no route", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "bundle-"));
    try {
      const assets = join(dir, "purser-cloud", "assets");
      mkdirSync(join(assets, "assets"), { recursive: true });
      writeEdgeAssets(assets);
      copyFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), join(assets, "assets/pdfjs.mjs"));
      copyFileSync("docs/evidence/sanctions/sanctions-list.json", join(assets, SANCTIONS_ASSET_PATH));
      writeFileSync(join(assets, DEMO_COMPANY_ASSET_PATH), "[]");
      // The Worker reads its static files from this bundle, as deployed.
      const asset = c.env.asset;
      c.env.asset = async (path) => (existsSync(join(assets, path)) ? new Response(readFileSync(join(assets, path))) : null);
      const files = bundleFiles(dir, "purser-cloud");
      expect(files.length).toBe(Object.keys(EDGE_ASSETS).length + 3);
      for (const f of files.filter((x) => x.route !== null && matchesWorkerFirst(x.route))) {
        const r = await c.fetch(`https://cloud.test${f.route}`);
        expect({ route: f.route, status: r.status }).toEqual({ route: f.route, status: 200 });
        expect(createHash("sha384").update(Buffer.from(await r.arrayBuffer())).digest("base64")).toBe(f.sha384);
      }
      expect(files.filter((f) => f.route === null).map((f) => f.path)).toEqual([`assets${DEMO_COMPANY_ASSET_PATH}`, `assets${SANCTIONS_ASSET_PATH}`]);
      expect([...WORKER_ONLY].map((p) => `/${p}`)).toEqual([SANCTIONS_ASSET_PATH, DEMO_COMPANY_ASSET_PATH]);
      expect((await c.fetch(`https://cloud.test${SANCTIONS_ASSET_PATH}`)).status).toBe(404);
      expect((await c.fetch(`https://cloud.test${DEMO_COMPANY_ASSET_PATH}`)).status).toBe(404);
      c.env.asset = asset;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("matches as Cloudflare does: * spans segments, anything else is exact", () => {
    expect(matchesWorkerFirst("/v1/engine/invoices/AP-1/pay")).toBe(true);
    expect(matchesWorkerFirst("/favicon.svg")).toBe(false);
    expect(matchesWorkerFirst("/assets/logo-airwallex.png")).toBe(false);
    expect(matchesWorkerFirst("/trying")).toBe(false);
  });
});
