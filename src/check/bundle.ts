// The free invoice check's worker as one file for the browser, built from src/check/worker.ts when the site's pages are
// built (src/relay/assets.ts) or when a local server is first asked for it. Not committed: it holds the product's own
// checks, and a copy in the repository would be old the day one of them changes.
import { createHash } from "node:crypto";
import { buildSync } from "esbuild";
import { CHECK_WORKER_PATH } from "./bundlePaths.js";

const built = new Map<string, string>();
const bundle = (entry: string, define: Record<string, string> = {}): string => {
  const had = built.get(entry); if (had !== undefined) return had;
  const text = buildSync({
    absWorkingDir: new URL("../..", import.meta.url).pathname, entryPoints: [entry], bundle: true, format: "esm", platform: "browser", target: "es2022",
    minify: true, write: false, logLevel: "silent", legalComments: "none", charset: "utf8", define,
    // The parser's file also declares the schema a model's reading is held to. No model reads here: zod stays out.
    alias: { zod: "./src/check/noSchemas.ts" },
  }).outputFiles[0]!.text;
  built.set(entry, text);
  return text;
};
/** The first 12 hex digits of the SHA-256 of a file's bytes (as src/ui/assetVersions.ts does for the other files). */
const version = (source: string): string => createHash("sha256").update(source).digest("hex").slice(0, 12);
export const checkXmlSource = (): string => bundle("src/check/xml.ts");
export const checkXmlVersion = (): string => version(checkXmlSource());
/** The worker asks for exactly the reader it was built with. */
export const checkWorkerSource = (): string => bundle("src/check/worker.ts", { XML_VERSION: JSON.stringify(checkXmlVersion()) });
export const checkWorkerVersion = (): string => version(checkWorkerSource());
/** The end of the address: its slashes are written as escapes in a page's script. */
const FILE = `${CHECK_WORKER_PATH.split("/").at(-1)}"`;
/** A check page that asks for exactly this worker, in its data and in the one list its Trusted Types policy lets through: a page and a worker of two builds never meet in a browser's cache. The page's own hash is taken after this. */
export const withCheckWorker = (html: string): string => html.replaceAll(FILE, () => `${FILE.slice(0, -1)}?v=${checkWorkerVersion()}"`);
