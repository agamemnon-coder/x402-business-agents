// The Node host as one folder that runs with nothing else beside it (cloud/node-host/main.ts; docs/node-host.md):
//   main.mjs        the program, the Worker's code and the engines in one file
//   public/         the static files (npx tsx cloud/scripts/pdfjs.ts writes them first)
//   migrations/     the cloud's migrations
//   node_modules/   better-sqlite3: a compiled module cannot go into the file; and unpdf, which a process of its own opens (cloud/node-host/pdf.ts)
// Run: npx tsx cloud/scripts/pdfjs.ts && npx tsx cloud/scripts/nodeHost.ts [folder, default out/node-host]
//
// Built by the Worker's own rules (cloud/wrangler.jsonc: alias, define, text modules, zod without its languages, the
// packages' builds for a Worker), so the code that runs here is the code that runs there. Two things differ: the engines'
// base class comes from cloud/node-host/workers.ts, and better-sqlite3 is the real one for the Node host's own files; for
// everything else it stays the file that throws when used, as in the Worker.
import { build, type Plugin } from "esbuild";
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CLOUD = fileURLToPath(new URL("..", import.meta.url)), HOST = join(CLOUD, "node-host");

/** cloud/wrangler.jsonc, whose comments are whole lines or stand after a comma. */
interface Rules { alias: Record<string, string>; define: Record<string, string> }
function rules(): Rules {
  // Strings are kept as they are; what is left of // or /* outside them is a comment.
  const text = readFileSync(join(CLOUD, "wrangler.jsonc"), "utf8").replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, kept: string | undefined) => kept ?? "");
  return JSON.parse(text) as Rules;
}

const hostsOwn: Plugin = {
  name: "node-host",
  setup(b) {
    b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: join(HOST, "workers.ts") }));
    b.onResolve({ filter: /^better-sqlite3$/ }, (a) => (dirname(a.importer) === resolve(HOST) ? { path: "better-sqlite3", external: true } : { path: resolve(CLOUD, rules().alias["better-sqlite3"]!) }));
  },
};

/** Builds it into `out` (made anew), with the static files of `publicDir`; answers the repository's files the program is made of. `more`: a test's own, before these. */
export async function buildNodeHost(out: string, publicDir: string = join(CLOUD, "public"), more: readonly Plugin[] = []): Promise<string[]> {
  const { alias, define } = rules();
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const { metafile } = await build({
    absWorkingDir: resolve(CLOUD, ".."), metafile: true, entryPoints: [join(HOST, "main.ts")], outfile: join(out, "main.mjs"), bundle: true, format: "esm", target: "node22", platform: "neutral",
    mainFields: ["browser", "module", "main"], conditions: ["workerd", "worker", "browser"],
    external: ["node:*", ...builtinModules], loader: { ".sql": "text" }, define,
    // better-sqlite3 is not among them: the plugin above decides that one by who asks.
    alias: Object.fromEntries(Object.entries(alias).filter(([name]) => name !== "better-sqlite3").map(([name, path]) => [name, resolve(CLOUD, path)])),
    plugins: [...more, hostsOwn], minifySyntax: true, minifyWhitespace: true, keepNames: true, legalComments: "none", logLevel: "warning",
    // Packages in the older module form ask for Node's own modules with require.
    banner: { js: "import{createRequire as __cr}from\"node:module\";const require=__cr(import.meta.url);" },
  });
  cpSync(publicDir, join(out, "public"), { recursive: true });
  cpSync(join(CLOUD, "migrations"), join(out, "migrations"), { recursive: true });
  // better-sqlite3 without its sources: its code, its licence, and its compiled part for Linux and for this machine.
  const sqlite = dirname(createRequire(import.meta.url).resolve("better-sqlite3/package.json")), to = join(out, "node_modules/better-sqlite3");
  for (const part of ["package.json", "LICENSE", "lib"]) cpSync(join(sqlite, part), join(to, part), { recursive: true });
  for (const f of new Set(["linux-x64", "linux-arm64", `${process.platform}-${process.arch}`])) cpSync(join(sqlite, "prebuilds", `${f}.node`), join(to, "prebuilds", `${f}.node`));
  const unpdf = resolve(CLOUD, "../node_modules/unpdf");
  for (const part of ["package.json", "LICENSE", "dist"]) cpSync(join(unpdf, part), join(out, "node_modules/unpdf", part), { recursive: true });
  writeFileSync(join(out, "package.json"), `${JSON.stringify({ name: "purser-node-host", private: true, type: "module" })}\n`);
  return Object.keys(metafile.inputs).filter((f) => !f.includes("node_modules/"));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] ?? "out/node-host");
  await buildNodeHost(out);
  console.log(`the Node host is built into ${out}`);
}
