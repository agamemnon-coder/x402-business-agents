// Static files at the edge (30 Nov). The Worker runs next to its D1 database (cloud/wrangler.try.jsonc placement), so a
// request the Worker answers waits on that hop; with run_worker_first true every icon did too. Now run_worker_first is
// WORKER_FIRST below, the paths the Worker must answer itself, and the plain files (EDGE_ASSETS: the icons and logos)
// are served by Cloudflare's static assets at the edge, from cloud/public with cloud/public/_headers. The Worker still
// answers each of them where there is no static file (tests, local runs): the same bytes, from the same sources.
// npm run cloud:pdfjs writes the files before a deploy (writeEdgeAssets); test/cloud-worker-first.test.ts holds both
// wrangler files to WORKER_FIRST, every Worker path to a pattern in it, and every file to the Worker's answer.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ICON_ICO, ICON_PNG_180, ICON_PNG_512, ICON_SVG } from "../../src/ui/brand/icons.gen.js";
import { APP_ICON_PNGS } from "../../src/pwa/icons.gen.js";
import { AIRWALLEX_LOGO_PATH } from "../../src/ui/builtOn.js";
import { AIRWALLEX_LOGO_DATA_URL } from "./awxLogo.gen.js";
import { LOGO_FILES } from "./try/logos.gen.js";

/**
 * The paths the Worker answers itself (Cloudflare's run_worker_first patterns: "*" spans any characters, "/" included;
 * anything else is exact). A path not listed is looked up in the static files first, and reaches the Worker when no
 * file has it. Both wrangler files carry this list word for word.
 */
export const WORKER_FIRST: readonly string[] = [
  // The console (cloud/src/console.ts) and its typed paths, which redirect to its routes.
  "/", "/sign-in", "/signin", "/login", "/signup", "/sign-up", "/console", "/start", "/overview", "/pdfview",
  // The hands-on demo's pages: /try (rendered by the Worker), /try/stage, /try/negotiate.
  "/try", "/try/*",
  // The installed app's manifest, service worker and offline page (cloud/src/pwa.ts).
  "/manifest.webmanifest", "/sw.js", "/offline",
  // Ask Purser (cloud/src/ask/page.ts) and an agent's card on a phone (cloud/src/agentPhoneCard.ts).
  "/ask", "/ask/*", "/card/*",
  // The API, the MCP servers, OAuth, the well-known documents and discovery (cloud/src/app.ts ROUTES).
  "/v1/*", "/mcp", "/mcp/*", "/oauth/*", "/.well-known/*", "/openapi.json", "/api", "/connect-ai",
  // A company's did:web document (cloud/src/agentPassRoutes.ts): /companies/<address>/did.json.
  "/companies/*",
  // pdf.js (its own CORS headers) and the fonts (the console's and the full demo's, from the Worker's assets or the site Worker): the Worker reads them and answers.
  "/assets/pdfjs.mjs", "/assets/inter.woff2", "/assets/mona-sans.woff2",
  // The committed sanctions list, for the Worker itself (cloud/src/sanctionsList.ts seedSanctionsList): never served.
  "/assets/sanctions-list.json",
  // The demo company's batches, for the Worker itself (cloud/src/guest/seedFile.ts): never served.
  "/assets/demo-company.json",
];

/** Whether a path is one the Worker answers first, as Cloudflare matches run_worker_first. */
export function matchesWorkerFirst(path: string): boolean {
  return WORKER_FIRST.some((p) => new RegExp(`^${p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(path));
}

const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

/** The files served at the edge: their path, type and bytes, from the sources the Worker answers them from. */
export const EDGE_ASSETS: Record<string, { type: string; bytes: () => Uint8Array }> = {
  "/favicon.ico": { type: "image/x-icon", bytes: () => b64(ICON_ICO) },
  "/favicon.svg": { type: "image/svg+xml", bytes: () => new TextEncoder().encode(ICON_SVG) },
  "/apple-touch-icon.png": { type: "image/png", bytes: () => b64(ICON_PNG_180) },
  "/icon.png": { type: "image/png", bytes: () => b64(ICON_PNG_512) },
  ...Object.fromEntries(Object.entries(APP_ICON_PNGS).map(([name, data]) => [`/assets/${name}`, { type: "image/png", bytes: () => b64(data) }])),
  [AIRWALLEX_LOGO_PATH]: { type: "image/png", bytes: () => b64(AIRWALLEX_LOGO_DATA_URL.slice(AIRWALLEX_LOGO_DATA_URL.indexOf(",") + 1)) },
  ...Object.fromEntries(Object.entries(LOGO_FILES).map(([path, l]) => [path, { type: l.type, bytes: () => b64(l.b64) }])),
};

/** Writes every edge file under `dir` (cloud/public before a deploy): /favicon.svg at dir/favicon.svg, and so on. */
export function writeEdgeAssets(dir: string): string[] {
  return Object.entries(EDGE_ASSETS).map(([path, a]) => {
    const to = join(dir, path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, a.bytes());
    return to;
  });
}
