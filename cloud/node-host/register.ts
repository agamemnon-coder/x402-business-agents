// Loads the Worker's own engine on Node, unchanged: the three imports that only Cloudflare's bundler resolves are answered
// here. Preloaded before anything of the engine: node --import tsx --import ./cloud/node-host/register.ts <program>.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const WORKERS = new URL("./workers.ts", import.meta.url).href;
const PDFKIT = new URL("./pdfkit.ts", import.meta.url).href;
const HOST_WORKER = new URL("../src/engine/hostWorker.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier === "cloudflare:workers") return { url: WORKERS, shortCircuit: true };
    if (specifier === "pdfkit" && context.parentURL?.split("?")[0] === HOST_WORKER) return { url: PDFKIT, shortCircuit: true };
    return next(specifier, context);
  },
  // The engine's schema, as text (the Text rule in ../wrangler.jsonc).
  load: (url, context, next) => (/^file:.*\.sql$/.test(url)
    ? { format: "module", source: `export default ${JSON.stringify(readFileSync(new URL(url), "utf8"))};`, shortCircuit: true }
    : next(url, context)),
});
