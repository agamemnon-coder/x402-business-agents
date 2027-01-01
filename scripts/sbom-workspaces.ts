// npm run sbom:workspaces [-- --check]
// Bills of materials (CycloneDX 1.6) for what the release's npm SBOM (docs/security/sbom.cdx.json) leaves out (P17-010):
//   - every Rust workspace in the repository, one file each, from its Cargo.lock: the Purser Key firmware and its
//     probes, the verified guard core and its WASM build, the zero-knowledge host, guest, statement and
//     verifier, the STARK prover, the MPC-TLS notary, the post-quantum key host and the ML-DSA WASM build. Each crate
//     with its package URL (pkg:cargo), its registry SHA-256 where Cargo.lock has one, its source, and its dependencies;
//   - the Python SDK (sdk/python): purser-client, standard library only (no runtime component), and the build tools
//     publish.yml installs, pinned by hash, marked excluded (they build the wheel and are not in it).
// Written to docs/security/sbom/<name>.cdx.json. Deterministic: no timestamp, and the serial number is a UUID derived
// from the file's own content, so the same lockfiles give the same bytes; --check fails when a committed file is not what
// the lockfiles give now (test/sbom-workspaces.test.ts runs it). The Purser OS image is not here: its package versions
// are resolved when mkosi builds it, and a bill of them comes from that build (docs/security/purser-os-support.md).
// A workspace with no dependencies has no Cargo.lock and so no SBOM here: the Cardputer board target
// (hardware/purser-key/firmware/targets/cardputer/purser-cardputer) is one since commit d4283fd9; it is only its own code.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
export const OUT_DIR = "docs/security/sbom";

/** The Rust workspaces, by their lockfile; the name is the file's. */
export const RUST_LOCKFILES: readonly { name: string; lock: string }[] = [
  { name: "purser-key-firmware", lock: "hardware/purser-key/firmware/Cargo.lock" },
  { name: "purser-key-size-probe", lock: "hardware/purser-key/firmware/size-probe/Cargo.lock" },
  { name: "purser-key-stack-probe", lock: "hardware/purser-key/firmware/stack-probe/Cargo.lock" },
  { name: "mpctls", lock: "mpctls/Cargo.lock" },
  { name: "pq-key-host", lock: "node-linux/pq-key-host/Cargo.lock" },
  { name: "stark", lock: "stark/Cargo.lock" },
  { name: "guard-core", lock: "verified/guard-core/Cargo.lock" },
  { name: "guard-wasm", lock: "verified/guard-wasm/Cargo.lock" },
  { name: "zk-host", lock: "verified/zk/host/Cargo.lock" },
  { name: "zk-guest", lock: "verified/zk/methods/guest/Cargo.lock" },
  { name: "zk-statement", lock: "verified/zk/statement/Cargo.lock" },
  { name: "zk-verify-wasm", lock: "verified/zk/verify-wasm/Cargo.lock" },
  { name: "libcrux-ml-dsa-wasm", lock: "wasm/libcrux-ml-dsa/Cargo.lock" },
];

export interface CargoPackage { name: string; version: string; source: string | null; checksum: string | null; dependencies: string[] }

/** The [[package]] entries of a Cargo.lock (version 3 or 4): name, version, source, checksum and dependencies. */
export function parseCargoLock(text: string): CargoPackage[] {
  const out: CargoPackage[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const str = (k: string) => new RegExp(`^${k} = "([^"]*)"`, "m").exec(block)?.[1] ?? null;
    const name = str("name"), version = str("version");
    if (!name || !version) throw new Error("a Cargo.lock package without a name or a version");
    const deps = /^dependencies = \[([\s\S]*?)\]/m.exec(block)?.[1] ?? "";
    out.push({ name, version, source: str("source"), checksum: str("checksum"), dependencies: [...deps.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) });
  }
  return out;
}

const uuidOf = (text: string): string => {
  const h = createHash("sha256").update(`purser-sbom:${text}`).digest("hex");
  // A version 8 (custom) UUID, variant 10.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
};

/** A dependency as Cargo.lock names it ("name", "name version" or "name version (source)") to its bom-ref. */
function refOf(dep: string, byName: Map<string, CargoPackage[]>): string | null {
  const [name, version] = dep.split(" ");
  const all = byName.get(name!) ?? [];
  const p = version ? all.find((x) => x.version === version) : all.length === 1 ? all[0] : undefined;
  return p ? `pkg:cargo/${p.name}@${p.version}` : null;
}

function finish(bom: Record<string, unknown>): string {
  const body = JSON.stringify(bom);
  return `${JSON.stringify({ ...bom, serialNumber: `urn:uuid:${uuidOf(body)}` }, null, 1)}\n`;
}

/** The CycloneDX document of one Rust workspace. */
export function rustBom(name: string, lockPath: string, lockText: string): string {
  const pkgs = parseCargoLock(lockText);
  const byName = new Map<string, CargoPackage[]>();
  for (const p of pkgs) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  const components = pkgs.map((p) => ({
    type: "library", "bom-ref": `pkg:cargo/${p.name}@${p.version}`, name: p.name, version: p.version, purl: `pkg:cargo/${p.name}@${p.version}`,
    ...(p.checksum ? { hashes: [{ alg: "SHA-256", content: p.checksum }] } : {}),
    ...(p.source ? { externalReferences: [{ type: "distribution", url: p.source.replace(/^registry\+/, "").replace(/^git\+/, "") }] } : { properties: [{ name: "purser:source", value: "this repository (a workspace member or path dependency)" }] }),
  }));
  const dependencies = pkgs.map((p) => ({ ref: `pkg:cargo/${p.name}@${p.version}`, dependsOn: [...new Set(p.dependencies.map((d) => refOf(d, byName)).filter((x): x is string => !!x))].sort() }));
  return finish({
    bomFormat: "CycloneDX", specVersion: "1.6", version: 1,
    metadata: {
      tools: { components: [{ type: "application", name: "purser sbom-workspaces", version: "1" }] },
      component: { type: "application", "bom-ref": `purser:${name}`, name, description: `Rust workspace ${dirname(lockPath)} (from ${lockPath})` },
      properties: [{ name: "purser:lockfile", value: lockPath }, { name: "purser:lockfile-sha256", value: createHash("sha256").update(lockText).digest("hex") }],
    },
    components, dependencies,
  });
}

/** The CycloneDX document of the Python SDK: no runtime components; the hash-pinned build tools, excluded. */
export function pythonBom(pyproject: string, buildRequirements: string, initPy: string): string {
  const version = /__version__ = "([^"]+)"/.exec(initPy)?.[1];
  if (!version) throw new Error("purser_client has no __version__");
  if (!/^dependencies = \[\]$/m.test(pyproject)) throw new Error("purser-client now has runtime dependencies: list them in its SBOM");
  const backend = /requires = \["setuptools==([^"]+)"\]/.exec(pyproject)?.[1];
  const tools: { name: string; version: string; hashes: string[] }[] = [];
  for (const m of buildRequirements.matchAll(/^([A-Za-z0-9_.-]+)==(\S+)((?:\s*\\\s*\n\s*--hash=sha256:[0-9a-f]{64})+)/gm)) tools.push({ name: m[1]!, version: m[2]!, hashes: [...m[3]!.matchAll(/sha256:([0-9a-f]{64})/g)].map((h) => h[1]!) });
  if (backend) tools.push({ name: "setuptools", version: backend, hashes: [] });
  const components = tools.sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({
    type: "library", "bom-ref": `pkg:pypi/${t.name.toLowerCase()}@${t.version}`, name: t.name, version: t.version, purl: `pkg:pypi/${t.name.toLowerCase()}@${t.version}`, scope: "excluded",
    ...(t.hashes.length ? { hashes: t.hashes.map((content) => ({ alg: "SHA-256", content })) } : {}),
    properties: [{ name: "purser:role", value: t.name === "setuptools" ? "build backend (pyproject.toml [build-system])" : "build tool (build-requirements.txt, publish.yml)" }],
  }));
  return finish({
    bomFormat: "CycloneDX", specVersion: "1.6", version: 1,
    metadata: {
      tools: { components: [{ type: "application", name: "purser sbom-workspaces", version: "1" }] },
      component: { type: "library", "bom-ref": `pkg:pypi/purser-client@${version}`, name: "purser-client", version, purl: `pkg:pypi/purser-client@${version}`, description: "Purser's Python client (sdk/python): standard library only, no runtime dependencies" },
    },
    components, dependencies: [{ ref: `pkg:pypi/purser-client@${version}`, dependsOn: [] }],
  });
}

/** Every SBOM this script writes, by its path. */
export function workspaceBoms(root = ROOT): Map<string, string> {
  const out = new Map<string, string>();
  for (const w of RUST_LOCKFILES) out.set(join(OUT_DIR, `rust-${w.name}.cdx.json`), rustBom(w.name, w.lock, readFileSync(join(root, w.lock), "utf8")));
  const py = (f: string) => readFileSync(join(root, "sdk/python", f), "utf8");
  out.set(join(OUT_DIR, "python-purser-client.cdx.json"), pythonBom(py("pyproject.toml"), py("build-requirements.txt"), py("purser_client/__init__.py")));
  return out;
}

/** The lockfiles in the repository that no SBOM here covers (a new workspace must be added to RUST_LOCKFILES). */
export function uncoveredLockfiles(root = ROOT): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!["node_modules", "target", ".git", ".claude"].includes(e.name)) walk(join(dir, e.name)); }
      else if (e.name === "Cargo.lock") found.push(relative(root, join(dir, e.name)));
    }
  };
  walk(root);
  // A lockfile git ignores is a local build's, not the repository's: the Cardputer target ignores its own (it has no
  // dependencies), and a local `cargo test` there writes one. Without git, nothing is treated as ignored.
  const candidates = found.filter((f) => !RUST_LOCKFILES.some((w) => w.lock === f));
  const r = candidates.length ? spawnSync("git", ["check-ignore", "--stdin"], { cwd: root, input: candidates.join("\n"), encoding: "utf8" }) : null;
  const ignored = new Set(r && r.status === 0 ? r.stdout.split("\n").filter(Boolean) : []);
  return candidates.filter((f) => !ignored.has(f)).sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes("--check");
  const stale: string[] = [];
  for (const [path, text] of workspaceBoms()) {
    const abs = join(ROOT, path);
    if (check) { if (!existsSync(abs) || readFileSync(abs, "utf8") !== text) stale.push(path); continue; }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  const missing = uncoveredLockfiles();
  if (missing.length) { console.error(`sbom:workspaces: no SBOM for ${missing.join(", ")}: add it to RUST_LOCKFILES`); process.exit(1); }
  if (stale.length) { console.error(`sbom:workspaces: not what the lockfiles give now: ${stale.join(", ")}; run npm run sbom:workspaces`); process.exit(1); }
  console.log(check ? "sbom:workspaces: every SBOM is the lockfiles'" : `sbom:workspaces: wrote ${OUT_DIR}`);
}
