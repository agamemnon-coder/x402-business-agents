// The free invoice check's worker as one file for the browser, built from src/check/worker.ts when the site's pages are
// built (src/relay/assets.ts) or when a local server is first asked for it. Not committed: it holds the product's own
// checks, and a copy in the repository would be old the day one of them changes.
import { createHash } from "node:crypto";
import { buildSync } from "esbuild";
import { CHECK_WORKER_PATH } from "./bundlePaths.js";

let built: string | null = null;
export function checkWorkerSource(): string {
  return (built ??= buildSync({
    absWorkingDir: new URL("../..", import.meta.url).pathname, entryPoints: ["src/check/worker.ts"], bundle: true, format: "esm", platform: "browser", target: "es2022",
    minify: true, write: false, logLevel: "silent", legalComments: "none", charset: "utf8",
    // The parser's file also declares the schema a model's reading is held to. No model reads here: zod stays out.
    alias: { zod: "./src/check/noSchemas.ts" },
  }).outputFiles[0]!.text);
}
/** The first 12 hex digits of the SHA-256 of the worker's bytes (as src/ui/assetVersions.ts does for the other files). */
export const checkWorkerVersion = (): string => createHash("sha256").update(checkWorkerSource()).digest("hex").slice(0, 12);
/** The end of the address: its slashes are written as escapes in a page's script. */
const FILE = `${CHECK_WORKER_PATH.split("/").at(-1)}"`;
/** A check page that asks for exactly this worker, in its data and in the one list its Trusted Types policy lets through: a page and a worker of two builds never meet in a browser's cache. The page's own hash is taken after this. */
export const withCheckWorker = (html: string): string => html.replaceAll(FILE, () => `${FILE.slice(0, -1)}?v=${checkWorkerVersion()}"`);
