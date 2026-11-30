// npm run build (and npm pack, through prepack): compiles the node and its credential with tsc into dist/ (CommonJS, as
// n8n loads community nodes) and puts the node's icon next to the compiled node. No shell commands, so it runs the same
// on Windows. The TypeScript is this package's devDependency, or the repository's when only the root is installed.
import { execFileSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(join(here, "dist"), { recursive: true, force: true });
const tsc = createRequire(join(here, "package.json")).resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "-p", join(here, "tsconfig.json")], { stdio: "inherit" });
copyFileSync(join(here, "nodes/Purser/purser.svg"), join(here, "dist/nodes/Purser/purser.svg"));
