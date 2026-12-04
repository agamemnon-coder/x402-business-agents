// npm run mpc-tls:third-party: the notice for the MPC-TLS WebAssembly verifier (mpctls/wasm/purser_mpctls_verify.wasm),
// generated from mpctls/Cargo.lock. It lists every crate linked into the .wasm (cargo tree for purser-mpctls-verify on
// wasm32-unknown-unknown, normal edges only; a proc-macro and what only it uses run at compile time and are not in the
// file), with its version, source, declared licence and the licence Purser takes it under, then the combined SPDX
// expression that REUSE.toml gives the .wasm, and any NOTICE file a crate ships (Apache-2.0, section 4(d)).
//
//   npm run mpc-tls:third-party            writes mpctls/wasm/THIRD-PARTY.txt
//   npm run mpc-tls:third-party -- --check fails when the committed file differs from what it generates now
//
// Needs cargo and the crates already fetched (it runs offline and --locked: the pins are mpctls/Cargo.lock's).
// test/mpc-tls-licensing.test.ts holds the committed notice, REUSE.toml and LICENSES/ to each other without cargo.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const WS = join(ROOT, "mpctls");
export const NOTICE_PATH = join(WS, "wasm/THIRD-PARTY.txt");
const WASM = join(WS, "wasm/purser_mpctls_verify.wasm");

/** Crates that declare no licence in their manifest, with where their licence is stated instead. */
const UNDECLARED: Record<string, { licence: string; why: string }> = {
  "tlsn-attestation": { licence: "MIT OR Apache-2.0", why: "no license field in its Cargo.toml; the tlsn repository's README at this commit (section License) states that all crates in the repository are licensed under Apache-2.0 or MIT, at your option" },
};

/** Which alternative of an OR Purser takes, most preferred first: the ones the repository already ships first. */
const PREFERENCE = ["MIT", "ISC", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "CC0-1.0", "CDLA-Permissive-2.0", "Unicode-3.0"];

interface Crate { name: string; version: string; source: string; declared: string; chosen: string[]; why?: string }

/** An SPDX expression in disjunctive normal form: each alternative is the licences that must all hold. */
function dnf(expr: string): string[][] {
  const toks = expr.replace(/\s*\/\s*/g, " OR ").replace(/([()])/g, " $1 ").trim().split(/\s+/);
  let i = 0;
  const atom = (): string[][] => {
    if (toks[i] === "(") { i++; const e = or(); if (toks[i++] !== ")") throw new Error(`unbalanced "${expr}"`); return e; }
    let id = toks[i++];
    if (!id || ["AND", "OR", ")"].includes(id)) throw new Error(`not an SPDX expression: "${expr}"`);
    if (toks[i] === "WITH") { id = `${id} WITH ${toks[i + 1]}`; i += 2; }
    return [[id]];
  };
  const and = (): string[][] => {
    let left = atom();
    while (toks[i] === "AND") { i++; const right = atom(); left = left.flatMap((a) => right.map((b) => [...a, ...b])); }
    return left;
  };
  const or = (): string[][] => {
    let left = and();
    while (toks[i] === "OR") { i++; left = [...left, ...and()]; }
    return left;
  };
  const out = or();
  if (i !== toks.length) throw new Error(`not an SPDX expression: "${expr}"`);
  return out;
}

/** The licences one declared expression needs: its best alternative, every licence of it known and preferred. */
export function chooseLicences(expr: string): string[] {
  const rank = (alt: string[]) => Math.max(...alt.map((l) => (PREFERENCE.includes(l) ? PREFERENCE.indexOf(l) : 1000)));
  const best = [...dnf(expr)].sort((a, b) => rank(a) - rank(b))[0]!;
  if (rank(best) >= 1000) throw new Error(`no accepted licence in "${expr}": add it to PREFERENCE and LICENSES/ after a review`);
  return [...new Set(best)];
}

function cargo(args: string[]): string {
  return execFileSync("cargo", args, { cwd: WS, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
}

/** The crates linked into the .wasm, from cargo tree (normal edges, the wasm target), proc-macro subtrees left out. */
function bundled(): Crate[] {
  const out = cargo(["tree", "--offline", "--locked", "-p", "purser-mpctls-verify", "--target", "wasm32-unknown-unknown", "-e", "normal", "--no-dedupe", "--prefix", "depth", "-f", "{p}|{l}"]);
  const seen = new Map<string, Crate>();
  let skipBelow: number | null = null;
  for (const line of out.split("\n").filter(Boolean)) {
    const m = /^(\d+)(.*)$/.exec(line)!;
    const depth = Number(m[1]);
    if (skipBelow !== null && depth > skipBelow) continue;
    skipBelow = null;
    const [pkg, lic = ""] = m[2]!.replace(/ \(\*\)$/, "").split("|");
    if (/\(proc-macro\)/.test(pkg!)) { skipBelow = depth; continue; }
    const p = /^(\S+) v(\S+)(?: \((.+)\))?/.exec(pkg!)!;
    const [name, version, src] = [p[1]!, p[2]!, p[3] ?? "crates.io"];
    if (name === "purser-mpctls-verify") continue;
    const key = `${name}@${version}`;
    if (seen.has(key)) continue;
    const source = src.startsWith("/") ? "this repository" : src.startsWith("https://github.com/") ? src.replace(/\?rev=([0-9a-f]+)#.*/, "@$1") : src;
    const declared = lic.replace(/ \(\*\)$/, "").trim();
    const fallback = UNDECLARED[name];
    if (!declared && !fallback) throw new Error(`${key} declares no licence and has no entry in UNDECLARED`);
    const expr = declared || fallback!.licence;
    seen.set(key, { name, version, source, declared: declared || `(none) ${fallback!.licence}`, chosen: chooseLicences(expr), ...(declared ? {} : { why: fallback!.why }) });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** NOTICE files the bundled crates ship (their source directories, from cargo metadata). */
function notices(crates: Crate[]): { crate: string; file: string; text: string }[] {
  const meta = JSON.parse(cargo(["metadata", "--offline", "--locked", "--format-version", "1", "--filter-platform", "wasm32-unknown-unknown"])) as { packages: { name: string; version: string; manifest_path: string }[] };
  const want = new Set(crates.map((c) => `${c.name}@${c.version}`));
  const found: { crate: string; file: string; text: string }[] = [];
  for (const p of meta.packages) {
    if (!want.has(`${p.name}@${p.version}`)) continue;
    const dir = dirname(p.manifest_path);
    for (const f of readdirSync(dir).filter((f) => /^NOTICE/i.test(f)).sort()) found.push({ crate: `${p.name} ${p.version}`, file: f, text: readFileSync(join(dir, f), "utf8").trim() });
  }
  return found.sort((a, b) => a.crate.localeCompare(b.crate));
}

/** The combined expression: every licence some bundled crate is taken under, Purser's MIT first. */
export function combined(crates: { chosen: string[] }[]): string {
  const set = new Set<string>(["MIT", ...crates.flatMap((c) => c.chosen)]);
  return [...set].sort((a, b) => PREFERENCE.indexOf(a) - PREFERENCE.indexOf(b)).join(" AND ");
}

function render(): string {
  const crates = bundled(), expr = combined(crates), ns = notices(crates);
  const sha = existsSync(WASM) ? createHash("sha256").update(readFileSync(WASM)).digest("hex") : "(not built)";
  const w = (s: string, n: number) => s.padEnd(n);
  const rows = crates.map((c) => `${w(c.name, 26)} | ${w(c.version, 14)} | ${w(c.chosen.join(" AND "), 20)} | ${w(c.declared, 30)} | ${c.source}`);
  return [
    "THIRD-PARTY NOTICE: mpctls/wasm/purser_mpctls_verify.wasm",
    "",
    "Purser's MPC-TLS presentation verifier (docs/security/mpc-tls.md), compiled to WebAssembly. It links Purser's",
    "crate purser-mpctls-verify (MIT) with the crates below. Generated by npm run mpc-tls:third-party from",
    "mpctls/Cargo.lock (cargo tree, purser-mpctls-verify, target wasm32-unknown-unknown, normal dependencies, not deduplicated; proc-macros",
    "and their dependencies run at compile time only and are not listed). Do not edit by hand.",
    "",
    `The .wasm's SHA-256 when generated: ${sha}`,
    `Bundled crates: ${crates.length}`,
    "",
    "SPDX-License-Identifier of the .wasm as a whole (REUSE.toml):",
    `  ${expr}`,
    "Each licence's text: LICENSES/<identifier>.txt in this repository. Where a crate offers a choice (OR), the",
    "licence it is taken under is in the column \"taken under\"; \"declared\" is what the crate's manifest says.",
    "",
    `${w("crate", 26)} | ${w("version", 14)} | ${w("taken under", 20)} | ${w("declared", 30)} | source`,
    ...rows,
    "",
    ...crates.filter((c) => c.why).map((c) => `Note on ${c.name} ${c.version}: ${c.why}.`),
    "",
    ns.length ? "NOTICE files shipped by bundled crates, reproduced as Apache-2.0 section 4(d) asks:" : "No bundled crate ships a NOTICE file.",
    ...ns.flatMap((n) => ["", `----- ${n.crate}: ${n.file} -----`, n.text]),
    "",
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const text = render();
  if (process.argv.includes("--check")) {
    const now = existsSync(NOTICE_PATH) ? readFileSync(NOTICE_PATH, "utf8") : "";
    if (now !== text) { console.error("mpc-tls:third-party: mpctls/wasm/THIRD-PARTY.txt is not what the lockfile gives now: run npm run mpc-tls:third-party"); process.exit(1); }
    console.log("mpc-tls:third-party: up to date");
  } else {
    writeFileSync(NOTICE_PATH, text);
    console.log(`mpc-tls:third-party: wrote ${NOTICE_PATH}`);
  }
}
