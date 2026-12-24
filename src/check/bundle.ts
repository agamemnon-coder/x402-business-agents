// The free invoice check's worker as one file for the browser, built from src/check/worker.ts when the site's pages are
// built (src/relay/assets.ts) or when a local server is first asked for it. Not committed: it holds the product's own
// checks, and a copy in the repository would be old the day one of them changes.
import { buildSync } from "esbuild";

let built: string | null = null;
export function checkWorkerSource(): string {
  return (built ??= buildSync({
    absWorkingDir: new URL("../..", import.meta.url).pathname, entryPoints: ["src/check/worker.ts"], bundle: true, format: "esm", platform: "browser", target: "es2022",
    minify: true, write: false, logLevel: "silent", legalComments: "none", charset: "utf8",
    // The parser's file also declares the schema a model's reading is held to. No model reads here: zod stays out.
    alias: { zod: "./src/check/noSchemas.ts" },
  }).outputFiles[0]!.text);
}
