// npm run ai-bom:signatures [-- --write]: the npm registry's signature on every AI package of the AI bill of materials
// (X-591-016; docs/security/ai-bom.json), verified against the registry's published keys. Needs the network (the
// registry's keys and each version's document); --write records the keys, each signature and the result in
// docs/security/ai-bom-signatures.json, which test/ai-bom-signatures.test.ts verifies again offline and holds to the
// AI-BOM (a package added or bumped without a fresh record fails it). Exits 1 when a signature does not hold.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { npmSignatureRefusal, RegistryKey, RegistrySignature } from "../src/lib/npmSignature.js";

export const SIG_OUT = "docs/security/ai-bom-signatures.json";
const REGISTRY = "https://registry.npmjs.org";
const Version = z.object({ dist: z.object({ integrity: z.string(), signatures: z.array(RegistrySignature).max(8).default([]) }).passthrough() }).passthrough();

async function main(): Promise<void> {
  const bom = JSON.parse(readFileSync("docs/security/ai-bom.json", "utf8")) as { packages: { name: string; version: string; integrity: string }[] };
  const keys = z.object({ keys: z.array(RegistryKey).min(1).max(16) }).parse(await (await fetch(`${REGISTRY}/-/npm/v1/keys`)).json()).keys;
  const seen = new Map<string, { name: string; version: string; integrity: string }>();
  for (const p of bom.packages) seen.set(`${p.name}@${p.version}`, p);
  const packages = [];
  let failed = 0;
  for (const p of [...seen.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`))) {
    const doc = await (await fetch(`${REGISTRY}/${p.name.replace(/\//g, "%2f")}`)).json() as { time?: Record<string, string>; versions?: Record<string, unknown> };
    const v = Version.parse(doc.versions?.[p.version]);
    const publishedAt = doc.time?.[p.version] ?? null;
    const why = v.dist.integrity !== p.integrity ? `${p.name}@${p.version}: the registry's integrity is not the lockfile's` : npmSignatureRefusal({ ...p, signatures: v.dist.signatures, publishedAt }, keys);
    if (why) { failed++; console.error(`REFUSED ${why}`); } else console.log(`ok      ${p.name}@${p.version}`);
    packages.push({ name: p.name, version: p.version, integrity: p.integrity, published_at: publishedAt, signatures: v.dist.signatures, verified: why === null });
  }
  if (process.argv.includes("--write")) {
    writeFileSync(SIG_OUT, `${JSON.stringify({ format: "purser.ai-bom-signatures/v1", note: "npm run ai-bom:signatures -- --write (scripts/ai-bom-signatures.ts)", checked_at: new Date().toISOString(), registry: REGISTRY, keys, packages }, null, 1)}\n`);
    console.log(`written: ${SIG_OUT} (${packages.length} packages)`);
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
