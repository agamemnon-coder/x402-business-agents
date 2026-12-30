// Makes the package of the function: one file of code, its two function.json and host.json. No package is installed, there or here.
//   npx tsx infra/azure/functions/events/build.ts [folder, default out/azure-events]
// Then, as whoever deploys (infra/azure/services/events.md):
//   (cd out/azure-events && zip -qr ../azure-events.zip .)
//   az functionapp deployment source config-zip -g purser-azure -n <the output "functionApp"> --src out/azure-events.zip
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url)), ROOT = join(HERE, "../../../..");
const out = resolve(process.argv[2] ?? join(ROOT, "out/azure-events"));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({ absWorkingDir: ROOT, entryPoints: [join(HERE, "events.ts")], outfile: join(out, "events.cjs"), bundle: true, platform: "node", format: "cjs", target: "node22", legalComments: "none", logLevel: "warning" });
for (const f of ["host.json", "mail", "lifecycle"]) cpSync(join(HERE, f), join(out, f), { recursive: true });
// Functions looks for one. Without @azure/functions in it, it reads the function.json files.
writeFileSync(join(out, "package.json"), `${JSON.stringify({ name: "purser-events", private: true })}\n`);
console.log(`the function is built into ${out}`);
