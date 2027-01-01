// Builds the image's programs for the jobs beside the server of the Azure sandbox (infra/azure/setup/Dockerfile): the check of the
// file share, the maker of the keys, the wrapping of them, the first start, the fraud lab's night, the backup's drill, and the look at Microsoft's findings. Run: npx tsx infra/azure/setup/build.ts [folder, default out/azure-setup]
// Bundled for Node, with what cloud/node-host/register.ts and cloud/wrangler.jsonc do for the engine: Cloudflare's own imports
// answered here, and import.meta.url a name that is no file, so no script of the repository in the bundle takes itself for the
// program. better-sqlite3 is a compiled module: it is the one that lies in the server's own image.
import { build, type Plugin } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url)), HOST = join(ROOT, "cloud/node-host");
/** Throws when used: neither a browser nor an embedded font is needed here, as in the Worker. */
const STUB = join(ROOT, "cloud/src/engine/stub.ts");
const cloudflares: Plugin = {
  name: "node-host",
  setup(b) {
    b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: join(HOST, "workers.ts") }));
    b.onResolve({ filter: /^pdfkit$/ }, (a) => (a.importer === join(ROOT, "cloud/src/engine/hostWorker.ts") ? { path: join(HOST, "pdfkit.ts") } : undefined));
  },
};

const out = resolve(process.argv[2] ?? join(ROOT, "out/azure-setup"));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, from] of [["share-check", "shareCheck.ts"], ["make-secrets", "makeSecrets.ts"], ["first-start", "firstStart.ts"], ["wrap-secrets", "../../../cloud/node-host/azure/vaultSecrets.ts"], ["fraud-lab", "../../../cloud/node-host/azure/fraudLabJob.ts"], ["audit-copy", "../../../cloud/node-host/azure/auditCopySetup.ts"], ["backup-drill", "../../../cloud/node-host/azure/backupDrill.ts"], ["defence-look", "../../../cloud/node-host/azure/defenceLook.ts"]] as const) {
  await build({
    absWorkingDir: ROOT, entryPoints: [join(ROOT, "infra/azure/setup", from)], outfile: join(out, `${name}.mjs`), bundle: true, platform: "node", format: "esm", target: "node22",
    external: ["better-sqlite3"], loader: { ".sql": "text" }, plugins: [cloudflares], alias: { playwright: STUB, fontkit: STUB }, logLevel: "warning",
    define: { "import.meta.url": "\"file:///purser-setup/program.mjs\"", "import.meta.dirname": "\"/purser-setup\"", "import.meta.filename": "\"/purser-setup/program.mjs\"" },
    // Packages in the older module form ask with require, and for their own folder.
    banner: { js: "import{createRequire as __cr}from\"node:module\";const require=__cr(import.meta.url),__dirname=\"/purser-setup\",__filename=\"/purser-setup/program.mjs\";" },
  });
}
// The check makes a company in a new database, by the migrations' own path.
cpSync(join(ROOT, "cloud/migrations"), join(out, "cloud/migrations"), { recursive: true });
console.log(`the setup programs are built into ${out}`);
