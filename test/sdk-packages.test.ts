// The clients as packages (docs/releasing.md, "Packages"): purser-client for npm (sdk/typescript) is packed with
// `npm pack`, installed from the tarball into an empty project and imported there by plain `node`, with no TypeScript
// loader; purser-client for PyPI (sdk/python) is built into a wheel, installed into a fresh virtual environment and
// imported there. Nothing is published, and nothing is fetched from a registry: the tarball has no dependencies, and
// the wheel is built with a setuptools this machine already has (skipped, saying why, when it has none new enough).
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { bareEnv, PYTHON } from "./support/commands.js";

const ROOT = resolve(import.meta.dirname, "..");
const exec = promisify(execFile);
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const temps: string[] = [];
const temp = (prefix: string) => { const d = mkdtempSync(join(tmpdir(), prefix)); temps.push(d); return d; };
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

/** npm, through a shell on Windows (npm.cmd), with no audit, fund or update-notifier calls. */
const npm = (args: string[], cwd: string) =>
  exec(NPM, [...args, "--no-audit", "--no-fund", "--no-update-notifier"], { cwd, encoding: "utf8", shell: process.platform === "win32", timeout: 180_000 });

describe("purser-client for npm (sdk/typescript)", () => {
  it("packs its build (ESM with declarations), installs from the tarball and imports with plain node", { timeout: 240_000 }, async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "sdk/typescript/package.json"), "utf8")) as Record<string, unknown>;
    const root = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { engines: { node: string } };
    expect(pkg).toMatchObject({ name: "purser-client", private: false, type: "module", license: "MIT", engines: root.engines, types: "./dist/index.d.ts" });
    // The client, and the agent framework adapters as subpaths (sdk/typescript/src/adapters/).
    const ADAPTERS = ["guard", "ai-sdk", "openai-agents", "langchain"];
    expect(pkg.exports).toEqual({
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      // The approver-key log's verifier (key transparency, sdk/typescript/src/keylog.ts).
      "./keylog": { types: "./dist/keylog.d.ts", default: "./dist/keylog.js" },
      // The approval log's verifier (sdk/typescript/src/approval-log.ts).
      "./approval-log": { types: "./dist/approval-log.d.ts", default: "./dist/approval-log.js" },
      ...Object.fromEntries(ADAPTERS.map((a) => [`./${a}`, { types: `./dist/adapters/${a}.d.ts`, default: `./dist/adapters/${a}.js` }])),
      "./package.json": "./package.json",
    });

    const out = temp("purser-npm-pack-");
    const packed = JSON.parse((await npm(["pack", "--ignore-scripts=false", "--json", "--pack-destination", out], join(ROOT, "sdk/typescript"))).stdout.replace(/^[^[]*/, "")) as { filename: string; files: { path: string }[] }[];
    expect(packed[0]!.files.map((f) => f.path).sort()).toEqual(["LICENSE", "README.md", ...ADAPTERS.flatMap((a) => [`dist/adapters/${a}.d.ts`, `dist/adapters/${a}.js`]).sort(), "dist/approval-log.d.ts", "dist/approval-log.js", "dist/index.d.ts", "dist/index.js", "dist/keylog.d.ts", "dist/keylog.js", "package.json"]);

    const app = temp("purser-npm-app-");
    writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", private: true, type: "module" }));
    await npm(["install", "--offline", join(out, packed[0]!.filename)], app);
    writeFileSync(join(app, "check.mjs"), `
import { OPERATIONS, Purser, PurserError } from "purser-client";
import { createPaymentGuard } from "purser-client/guard";
import { withPurserGuard as ai } from "purser-client/ai-sdk";
import { withPurserGuard as openai } from "purser-client/openai-agents";
import { withPurserGuard as langchain } from "purser-client/langchain";
const asked = [];
const fetch = async (url, init) => { asked.push(init.method + " " + url); return Response.json({ items: [{ id: "AP-0001", version: 1 }], next_cursor: null }); };
const purser = new Purser({ baseUrl: "https://purser.example.com", apiKey: "pck_test", fetch });
const ids = [];
for await (const i of purser.invoices({ limit: 5 })) ids.push(i.id);
const tools = [typeof ai({ purser }).execute, openai({ purser }).type, langchain({ purser, tool: (f, fields) => fields.name }), createPaymentGuard({ purser }).name];
console.log(JSON.stringify({ ids, asked, ops: Object.keys(OPERATIONS).length, error: new PurserError(409, "conflict", "x").name, tools }));
`);
    // A bare environment: no NODE_OPTIONS, so no loader of any kind; the package's own JavaScript is what runs.
    const run = await exec(process.execPath, ["check.mjs"], { cwd: app, env: bareEnv(), encoding: "utf8" });
    // 16 operations: with the five Headless calls (13 Dec 2026: ask, getAsk, listAsks, talk, brief) and the approval log (25 Dec).
    expect(JSON.parse(run.stdout)).toEqual({ ids: ["AP-0001"], asked: ["GET https://purser.example.com/v1/invoices?limit=5"], ops: 16, error: "PurserError", tools: ["function", "function", "propose_invoice_payment", "propose_invoice_payment"] });
    expect(readdirSync(join(app, "node_modules/purser-client")).sort()).toEqual(["LICENSE", "README.md", "dist", "package.json"]);
  });
});

/**
 * The setuptools PYTHON can build with, offline: a version of 77 or later (PEP 639's licence expression), or why not.
 * pip would otherwise download one from PyPI into an isolated build, and the suite makes no external calls.
 */
function offlineSetuptools(): { ok: true } | { ok: false; why: string } {
  try {
    const v = execFileSync(PYTHON, ["-c", "import setuptools, pip; print(setuptools.__version__)"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return Number(v.split(".")[0]) >= 77 ? { ok: true } : { ok: false, why: `${PYTHON} has setuptools ${v}; building purser-client offline needs 77 or later` };
  } catch {
    return { ok: false, why: `${PYTHON} has no setuptools or pip to build purser-client offline` };
  }
}
const setuptools = offlineSetuptools();
const PY_TITLE = "builds a wheel, installs it into a fresh virtual environment and imports purser_client there";

describe("purser-client for PyPI (sdk/python)", () => {
  // Skipped, with the reason in its name, where PYTHON has no setuptools new enough (PYTHON=<a python with one> runs it).
  it.skipIf(!setuptools.ok)(setuptools.ok ? PY_TITLE : `${PY_TITLE} (skipped: ${setuptools.why})`, { timeout: 240_000 }, async () => {
    const work = temp("purser-py-");
    // A copy, so the build's egg-info and build/ never land in the tree.
    cpSync(join(ROOT, "sdk/python"), join(work, "src"), { recursive: true, filter: (p) => !/__pycache__|\.egg-info|[/\\]build$|[/\\]dist$/.test(p) });
    await exec(PYTHON, ["-m", "pip", "wheel", "--no-build-isolation", "--no-deps", "--no-index", "--disable-pip-version-check", "-q", "-w", join(work, "wheels"), join(work, "src")], { encoding: "utf8", timeout: 180_000 });
    const wheels = readdirSync(join(work, "wheels"));
    expect(wheels).toEqual(["purser_client-1.9.0-py3-none-any.whl"]); // the clients carry the release's version: 1.9.0 since 12 Dec 2026

    await exec(PYTHON, ["-m", "venv", join(work, "venv")], { encoding: "utf8", timeout: 120_000 });
    const py = join(work, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    await exec(py, ["-m", "pip", "install", "--no-index", "--no-deps", "--disable-pip-version-check", "-q", join(work, "wheels", wheels[0]!)], { encoding: "utf8", timeout: 180_000 });
    // -I: isolated (no PYTHONPATH, no current directory on the path), started outside the tree: only the installed copy.
    const out = await exec(py, ["-I", "-c", `
import json, importlib.metadata as md, purser_client
m = md.metadata("purser-client")
print(json.dumps({"version": purser_client.__version__, "installed": purser_client.__file__.startswith(${JSON.stringify(join(work, "venv"))}),
  "name": m["Name"], "meta_version": m["Version"], "license": m["License-Expression"], "python": m["Requires-Python"],
  "requires": md.requires("purser-client"), "ops": len(purser_client.OPERATIONS), "repr": repr(purser_client.Purser("https://purser.example.com", "pck_test"))}))
`], { cwd: work, encoding: "utf8", env: bareEnv(), timeout: 60_000 });
    expect(JSON.parse(out.stdout)).toEqual({ version: "2.0.0", installed: true, name: "purser-client", meta_version: "2.0.0", license: "MIT", python: ">=3.10", requires: null, ops: 15, repr: "Purser('https://purser.example.com')" });
  });
});

// Names we do not hold on npm yet: whoever registers one first would run code on the machine of everybody who follows
// an install line of ours. Take a name off only when npm shows it under the owner's account (docs/releasing.md).
describe("package names we do not hold yet", () => {
  const NOT_OURS_YET = ["purser-pq-scan", "purser-pq-webauthn"];
  const MAY_SAY_IT = new Set(["docs/releasing.md", "docs/oss/launch.md"]); // the owner's publish steps; the launch post held until then
  const line = new RegExp(String.raw`\b(?:npm (?:install|i|add)|npx|pnpm (?:add|dlx)|yarn (?:add|dlx)|bunx)(?: -(?!-no\b)\S+)* (?:${NOT_OURS_YET.join("|")})\b`);

  it("no page tells people to install one from npm", () => {
    const pages = execFileSync("git", ["ls-files", "*.md"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter((f) => f && !MAY_SAY_IT.has(f));
    expect(pages).toContain("packages/pq-scan/README.md");
    expect(pages.filter((f) => line.test(readFileSync(join(ROOT, f), "utf8")))).toEqual([]);
  });

  it("knows a bad line from a good one", () => {
    for (const bad of ["npm install purser-pq-webauthn", "npm install --save-dev purser-pq-scan", "npx purser-pq-scan .", "npx -y purser-pq-scan ."]) expect(line.test(bad), bad).toBe(true);
    for (const good of ["npx --no purser-pq-scan .", "npm install /path/to/clone/packages/pq-scan/purser-pq-scan-0.1.0.tgz"]) expect(line.test(good), good).toBe(false);
  });
});
