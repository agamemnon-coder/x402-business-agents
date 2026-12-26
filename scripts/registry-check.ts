// After publish.yml published (P17-030): what the registries hand out is what was built here. For each package of dist/npm
// and dist/pypi, as anyone would get it:
//   - the version is there (asked again for at most ten minutes: a registry takes a moment);
//   - its file is byte for byte the one the build job made (npm's sha512, PyPI's SHA-256);
//   - it carries provenance: `npm audit signatures` checks each npm package's signature and attestation, and PyPI gives an
//     attestation for the file;
//   - installed at that exact version in an empty folder, without install scripts, it loads (purser-client also makes its
//     client, as its README shows; nothing is called).
//   node scripts/registry-check.ts --dist dist [--pypi]
// Exits 1 with each thing that does not hold. It publishes nothing and holds no secret.
// Plain TypeScript with node: built-ins only, so Node runs it as it is.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

export const SLSA = "https://slsa.dev/provenance/v1";
const hash = (alg: string, b: Uint8Array, enc: "hex" | "base64") => createHash(alg).update(b).digest(enc);

/** What of npm's answer about a version (`npm view <id> --json dist`) does not hold for the file built here. */
export function npmProblems(id: string, dist: unknown, built: Uint8Array): string[] {
  const d = (dist ?? {}) as { integrity?: string; attestations?: { provenance?: { predicateType?: string } } }, out: string[] = [];
  if (d.integrity !== `sha512-${hash("sha512", built, "base64")}`) out.push(`${id}: npm hands out another file than the one built here`);
  if (d.attestations?.provenance?.predicateType !== SLSA) out.push(`${id}: npm shows no provenance`);
  return out;
}

/** What of PyPI's answer about a version (/pypi/<name>/<version>/json) does not hold for the files built here. */
export function pypiProblems(id: string, answer: unknown, built: ReadonlyMap<string, Uint8Array>): string[] {
  const urls = ((answer ?? {}) as { urls?: { filename?: string; digests?: { sha256?: string }; yanked?: boolean }[] }).urls ?? [], out: string[] = [];
  for (const [name, bytes] of built) {
    const u = urls.find((x) => x.filename === name);
    if (!u) out.push(`${id}: PyPI has no ${name}`);
    else if (u.digests?.sha256 !== hash("sha256", bytes, "hex")) out.push(`${id}: PyPI hands out another ${name} than the one built here`);
    else if (u.yanked) out.push(`${id}: ${name} is withdrawn`);
  }
  for (const u of urls) if (!built.has(String(u.filename))) out.push(`${id}: PyPI also hands out ${String(u.filename).replace(/[^\w.+-]/g, "?")}, which was not built here`);
  return out;
}

/** What `npm audit signatures --json` found wrong: any package whose signature or attestation is missing or does not hold. */
export function signatureProblems(text: string, code: number | null): string[] {
  let a: { invalid?: { name: string }[]; missing?: { name: string }[] };
  try { a = JSON.parse(text) as typeof a; } catch { return ["npm audit signatures gave no answer that reads"]; }
  const bad = [...(a.invalid ?? []), ...(a.missing ?? [])].map((x) => `${x.name}: its registry signature or attestation is missing or does not hold`);
  return bad.length || code === 0 ? bad : ["npm audit signatures failed"];
}

/** Asks until there is an answer or the time is up; null then. */
export async function waited<T>(ask: () => Promise<T | null>, o: { tries: number; everyMs: number; sleep?: (ms: number) => Promise<void> }): Promise<T | null> {
  for (let i = 0; i < o.tries; i++) {
    const r = await ask();
    if (r !== null) return r;
    if (i < o.tries - 1) await (o.sleep ?? ((ms) => new Promise((f) => setTimeout(f, ms))))(o.everyMs);
  }
  return null;
}

const WAIT = { tries: 40, everyMs: 15_000 };
/** How each package shows that it loads. n8n loads a node by itself, so that one is only unpacked and read. */
const LOADS: Record<string, string> = {
  "purser-client": 'import { Purser } from "purser-client"; new Purser({ baseUrl: "https://purser.example.com", apiKey: "pck_x" });',
  "purser-pq-webauthn": 'await import("purser-pq-webauthn");',
  "purser-pq-scan": 'await import("purser-pq-scan");',
};

async function main(): Promise<string[]> {
  const argv = process.argv.slice(2), dist = argv[argv.indexOf("--dist") + 1] ?? "dist", problems: string[] = [];
  const run = (cmd: string, args: string[], cwd: string) => spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const work = mkdtempSync(join(tmpdir(), "purser-registry-"));
  try {
    const app = join(work, "app"), deps: Record<string, string> = {};
    mkdirSync(app);
    const packages = readdirSync(join(dist, "npm")).filter((f) => f.endsWith(".tgz"));
    if (!packages.length) problems.push("no npm package was built");
    for (const f of packages) {
      const p = JSON.parse(run("tar", ["-xOzf", join(process.cwd(), dist, "npm", f), "package/package.json"], work).stdout) as { name: string; version: string }, id = `${p.name}@${p.version}`;
      const d = await waited(async () => { const r = run("npm", ["view", id, "dist", "--json", "--prefer-online"], work); return r.status === 0 && r.stdout.trim() ? (JSON.parse(r.stdout) as unknown) : null; }, WAIT);
      if (!d) { problems.push(`${id}: not on npm after ten minutes`); continue; }
      problems.push(...npmProblems(id, d, readFileSync(join(dist, "npm", f))));
      deps[p.name] = p.version;
    }
    if (!problems.length) {
      writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", private: true, type: "module", dependencies: deps }));
      const got = run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-online"], app);
      if (got.status !== 0) problems.push(`the packages do not install together: ${got.stderr.trim().split("\n").at(-1)?.slice(0, 200)}`);
      else {
        const s = run("npm", ["audit", "signatures", "--json"], app);
        problems.push(...signatureProblems(s.stdout, s.status));
        for (const n of Object.keys(deps)) {
          if (LOADS[n] && run("node", ["--input-type=module", "-e", LOADS[n]], app).status !== 0) problems.push(`${n}: installed from npm, it does not load`);
          if (!problems.length) console.log(`${n}@${deps[n]}: from npm, the file built here, signed, with provenance, and it loads`);
        }
      }
    }
    if (argv.includes("--pypi")) {
      const built = new Map(readdirSync(join(dist, "pypi")).map((f) => [f, new Uint8Array(readFileSync(join(dist, "pypi", f)))] as const)), wheel = [...built.keys()].find((f) => f.endsWith("-py3-none-any.whl"));
      const version = /^purser_client-(\d+\.\d+\.\d+)-/.exec(wheel ?? "")?.[1], id = `purser-client ${version ?? "?"}`;
      const answer = version ? await waited(async () => { const r = await fetch(`https://pypi.org/pypi/purser-client/${version}/json`, { headers: { "cache-control": "no-cache" } }).catch(() => null); return r?.ok ? ((await r.json()) as unknown) : null; }, WAIT) : null;
      if (!answer || !wheel) problems.push(`${id}: not on PyPI after ten minutes`);
      else {
        problems.push(...pypiProblems(id, answer, built));
        const proof = await fetch(`https://pypi.org/integrity/purser-client/${version}/${wheel}/provenance`, { headers: { accept: "application/vnd.pypi.integrity.v1+json" } }).catch(() => null);
        if (!proof?.ok) problems.push(`${id}: PyPI shows no attestation for ${wheel}`);
        // pip itself holds the download to the hash of the file built here.
        writeFileSync(join(work, "requirements.txt"), `purser-client==${version} --hash=sha256:${hash("sha256", built.get(wheel)!, "hex")}\n`);
        run("python3", ["-m", "venv", "venv"], work);
        const pip = run(join(work, "venv/bin/python"), ["-m", "pip", "install", "--disable-pip-version-check", "--no-deps", "--only-binary", ":all:", "--require-hashes", "-r", "requirements.txt"], work);
        if (pip.status !== 0 || run(join(work, "venv/bin/python"), ["-I", "-c", "import purser_client"], work).status !== 0) problems.push(`${id}: installed from PyPI, it does not load`);
        if (!problems.length) console.log(`${id}: from PyPI, the file built here, with an attestation, and it loads`);
      }
    }
    return problems;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1]?.endsWith("registry-check.ts")) {
  const problems = await main().catch((e: unknown) => [`the check stopped: ${(e as Error).message}`]);
  for (const p of problems) console.log(`::error title=Published package::${p}`);
  process.exit(problems.length ? 1 : 0);
}
