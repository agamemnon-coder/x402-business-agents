// The build of /rob's checks: src/rob/worker.ts and the product's own source files it imports, as one classic script for a
// browser's Web Worker (scripts/rob-bundle.ts writes it; test/rob-bundle.test.ts holds the committed file to it).
//
// Five things are left out, because no check of a bill on this page needs them: the reader of a row of headings and of two names on one line (the page prints
// its bills itself, one label a line: src/engine/composeText.ts), the check of VAT that was
// not expected (see below), zod (only the agents' answers are parsed with it; the
// stand-in throws when a schema is used), Node's modules (hashes of the runner; each stand-in throws when called), and the
// wrapper around the proof verifier, which makes its code from a string: the page's policy refuses that, so the verifier's
// text (PROOF_VERIFY_JS, as /verify runs it) goes in as code instead.
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { PROOF_VERIFY_JS } from "../src/proof/bundle.js";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");

const SCHEMA_ONLY = `const no = () => { throw new Error("no schema is used on this page"); };
const p = new Proxy(function () {}, { get: (_, k) => k === "parse" || k === "safeParse" || k === "parseAsync" || k === "safeParseAsync" ? no : k === "toJSONSchema" ? () => ({ type: "object", properties: {} }) : k === Symbol.toPrimitive ? () => "" : p, apply: () => p });
export const z = p; export default p;`;
const NO_NODE = `const no = () => { throw new Error("no Node module is used on this page"); };
module.exports = new Proxy(no, { get: (_, k) => k === "__esModule" ? false : no });`;

const only = (name: string, filter: RegExp, contents: string): Plugin => ({
  name,
  setup(b) {
    b.onResolve({ filter }, (a) => ({ path: a.path, namespace: name }));
    b.onLoad({ filter: /.*/, namespace: name }, () => ({ contents, loader: "js" }));
  },
});
const verifier: Plugin = {
  name: "proof-verifier",
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/]proof[\\/]bundle\.ts$/ }, () => ({ contents: `var pvMlDsaVerify = null;\n${PROOF_VERIFY_JS}\nexport { verifyProofBundle };`, loader: "js" }));
  },
};

const headings: Plugin = {
  name: "heading-rows",
  setup(b) { b.onLoad({ filter: /[\\/]src[\\/]ap[\\/]headingRows\.ts$/ }, () => ({ contents: `export const headingRows = () => "", besideTheCustomer = () => "", repeatsTotal = () => false, twoParties = () => false;`, loader: "js" })); },
};
// Every bill this page prints charges VAT the same way, and its books do not keep what an earlier one charged.
const vat: Plugin = {
  name: "vat-expected",
  setup(b) { b.onLoad({ filter: /[\\/]src[\\/]ap[\\/]vatExpected\.ts$/ }, () => ({ contents: `export const vatOf = () => null, vatNotExpected = () => null;`, loader: "js" })); },
};

export interface RobBundle { js: string; inputs: string[] }

export async function robWorkerSource(): Promise<RobBundle> {
  const r = await build({
    absWorkingDir: ROOT, entryPoints: [resolve(ROOT, "src/rob/worker.ts")], bundle: true, format: "iife", platform: "browser", target: "es2022", minify: true, write: false,
    metafile: true, logLevel: "silent", legalComments: "none", charset: "utf8", plugins: [only("schema", /^zod$/, SCHEMA_ONLY), only("node", /^node:/, NO_NODE), verifier, headings, vat],
  });
  return { js: r.outputFiles[0]!.text, inputs: Object.keys(r.metafile.inputs) };
}

/** The generated module's text. */
export function robWorkerGen(js: string): string {
  const sha = createHash("sha256").update(js).digest("hex");
  return `// Written by npm run rob:bundle (scripts/rob-bundle.ts) from src/rob/worker.ts and the checks it imports. Do not edit.\n`
    + `// /rob's checks as a Web Worker's script, served from this origin under its own hash (ROB_WORKER_PATH).\n`
    + `export const ROB_WORKER_SHA256 = ${JSON.stringify(sha)};\n`
    + `export const ROB_WORKER_PATH = ${JSON.stringify(`/assets/purser-rob-${sha.slice(0, 12)}.js`)};\n`
    + `export const ROB_WORKER_JS = ${JSON.stringify(js)};\n`;
}
