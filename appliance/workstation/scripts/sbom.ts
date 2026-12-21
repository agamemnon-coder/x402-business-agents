// The Purser OS Workstation image's SBOM (CycloneDX 1.6; the logic: ../src/imageSbom.ts). The workflow
// (.github/workflows/workstation-image.yml) runs, after building the image:
//   podman run --rm --entrypoint rpm localhost/purser-os-workstation:ci -qa --qf "$(npx tsx appliance/workstation/scripts/sbom.ts --query)" > rpms.tsv
//   npx tsx appliance/workstation/scripts/sbom.ts --rpm-list rpms.tsv --version 45.123 --commit "$GITHUB_SHA" --out purser-os-workstation.cdx.json
// and the publish job attests it to the pushed image's digest. Offline: nothing is fetched.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { imageSbom, parsePins, parseRpms, RPM_QUERY, SbomError } from "../src/imageSbom.js";

const HERE = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? null : null; };

try {
  if (args.includes("--query")) process.stdout.write(RPM_QUERY);
  else {
    const list = opt("--rpm-list"), out = opt("--out"), version = opt("--version");
    if (!list || !out || !version) throw new SbomError("usage: sbom.ts --rpm-list FILE --version V --commit SHA --out FILE");
    const text = imageSbom({ rpms: parseRpms(readFileSync(list, "utf8")), containerfile: readFileSync(join(HERE, "Containerfile"), "utf8"), pins: parsePins(readFileSync(join(HERE, "..", "pins", "inputs.env"), "utf8")), imageVersion: version, commit: opt("--commit") ?? "unknown" });
    writeFileSync(out, text);
    console.error(`SBOM: ${out} (${(JSON.parse(text) as { components: unknown[] }).components.length} components)`);
  }
} catch (e) {
  console.error(e instanceof SbomError ? `refused: ${e.message}` : `failed: ${(e as Error).message}`);
  process.exitCode = 1;
}
