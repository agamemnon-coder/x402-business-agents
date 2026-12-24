// Bundles each fuzz target (fuzz/targets/*.ts, every file but util.ts) with the code it reaches into one CommonJS file
// under fuzz/.out/, with esbuild (the repository's own, from the root node_modules). Jazzer.js instruments a CommonJS
// file as it loads it, so the bundle gives the fuzzer coverage feedback on Purser's code and the libraries it parses
// with; Node's own modules stay outside. Then `fuzz/run.sh` runs them.
//
//   node fuzz/build.mjs            all targets
//   node fuzz/build.mjs <name>...  only these (file names without .ts)
/* global process, console */
import { build } from "esbuild";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const all = readdirSync(join(here, "targets")).filter((f) => f.endsWith(".ts") && f !== "util.ts").map((f) => f.slice(0, -3));
const wanted = process.argv.slice(2);
const names = wanted.length ? all.filter((n) => wanted.includes(n)) : all;
if (wanted.length && names.length !== wanted.length) throw new Error(`no such target: ${wanted.filter((w) => !all.includes(w)).join(", ")} (targets: ${all.join(", ")})`);

/** Each of the repository's own TypeScript modules that names import.meta.url, .dirname or .filename gets its source file's written in. */
const ownMeta = {
  name: "own-import-meta",
  setup(b) {
    b.onLoad({ filter: /\.ts$/ }, (args) => {
      if (args.path.includes(`${sep}node_modules${sep}`)) return undefined;
      const text = readFileSync(args.path, "utf8");
      const own = { url: pathToFileURL(args.path).href, dirname: dirname(args.path), filename: args.path };
      if (!/\bimport\.meta\.(url|dirname|filename)\b/.test(text)) return undefined;
      return { contents: text.replace(/\bimport\.meta\.(url|dirname|filename)\b/g, (_, k) => JSON.stringify(own[k])), loader: "ts" };
    });
  },
};

for (const name of names) {
  await build({
    entryPoints: [join(here, "targets", `${name}.ts`)],
    outfile: join(here, ".out", `${name}.cjs`),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    // No source map: with an inline one the webauthn-runner fuzzer's memory reached 1.5 GB in 30 s and 1.9 GB in a
    // minute; without, about 0.7 GB in 30 s, levelling off (30 Nov, measured; the same target in a plain loop without
    // the fuzzer stays at 0.12 GB, so it is not the product's code). A crash's stack then names lines of the bundle,
    // which keeps each module's path in a comment.
    sourcemap: false,
    // A module that reads import.meta.url or .dirname (src/db/open.ts finds its schema beside it; src/ap/roles.ts and
    // src/metal/agentCli.ts the repository's root) keeps its own file's: a CommonJS bundle has no import.meta, and the
    // bundle lives elsewhere. Without it the bundle throws while it loads and the target tests nothing (24 Dec).
    plugins: [ownMeta],
    logLevel: "error",
    // Optional native and test-only modules some dependencies try to load, never reached by the targets; and the large
    // libraries the targets' modules import but whose code no target input reaches (the chain clients, pdfkit, the x402 and
    // Alta SDKs, WebSockets). Left out of the bundle, they load from node_modules, which Jazzer.js does not instrument.
    external: ["@jazzer.js/*", "playwright", "playwright-core", "better-sqlite3", "fsevents", "pdfkit", "viem", "viem/*", "ox", "ox/*", "@metalntwx/*", "@x402/*", "ws"],
  });
  console.log(`built fuzz/.out/${name}.cjs`);
}
