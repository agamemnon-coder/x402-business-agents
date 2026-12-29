// npm run cloud:own-screen: what a person's own device asks of the words on a paper (cloud/src/ownScreen.gen.ts), built from the
// engine's own rules (src/ap/paperWords.ts and what it imports), so there is no second copy of them. Run it after a change to
// src/policy/injection.ts, multilingual.ts, fraudCore.ts or scripts.ts; test/papers.test.ts fails with this sentence until you do.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
export async function ownScreenGen(): Promise<string> {
  const r = await build({
    absWorkingDir: ROOT, stdin: { contents: 'export { besideOrders, saidOnPaper } from "./src/ap/paperWords.ts"; export { namesACompany } from "./src/policy/fraudCore.ts";', resolveDir: ROOT, loader: "ts" },
    bundle: true, format: "iife", globalName: "PurserPaper", platform: "browser", target: "es2024", minify: true, write: false, logLevel: "silent", legalComments: "none", charset: "utf8",
  });
  return `// Written by npm run cloud:own-screen (scripts/own-screen.ts) from src/ap/paperWords.ts and the rules it asks. Do not edit.\n`
    + `// Served to the frame that reads a person's own PDF (./ownRead.ts), beside the walk for hidden text.\n`
    + `export const OWN_SCREEN_JS = ${JSON.stringify(r.outputFiles[0]!.text)};\n`;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) writeFileSync(resolve(ROOT, "cloud/src/ownScreen.gen.ts"), await ownScreenGen());
