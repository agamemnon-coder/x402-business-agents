// Bundle Purser OS Workstation's programs for the image: one ES module each, every dependency inside (zod, noble),
// for the image's own Node.js 24. Run before the image build (the workflow does):
//   npx tsx appliance/workstation/scripts/bundle.ts      -> appliance/workstation/dist/*.mjs
// The sample data (branding/sample.ts) is never in a bundle: test/purser-os-workstation.test.ts checks that.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { build } from "esbuild";
import { defaults, renderNft, renderUptimeEgressConf, type Settings } from "../src/config.js";
import { SPACE_WORKER } from "../src/brain/spaceHost.js";
import { renderTurnstoneEgressConf, renderTurnstoneNft, renderTurnstoneNsNft } from "../src/turnstone.js";

const HERE = join(import.meta.dirname, "..");
export const PROGRAMS = ["purser-killswitch", "purser-filtered-dns", "purser-llm", "purser-desk", "purser-gated", "purser-update-floor", "purser-vault-broker", "purser-vault-agent", "purser-vault-nm", "purser", "purser-guard", "purser-fetch", "purser-uptime", "purser-uptime-egress", "purser-integrity", "purser-brain-mcp", "purser-desk-test", "purser-vpn-pqpsk", "purser-doctor", "purser-lockdown", "purser-key-info", "purser-key-setup", "purser-key-open", "purser-key-away", "purser-key-trial", "purser-sign", "purser-turnstone", "purser-boot-health", "purser-guard-events", "purser-auto-restart"] as const;

export async function bundle(out = join(HERE, "dist")): Promise<string[]> {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const files: string[] = [];
  for (const p of PROGRAMS) {
    const file = join(out, `${p}.mjs`);
    await build({ entryPoints: [join(HERE, "bin", `${p}.ts`)], outfile: file, bundle: true, platform: "node", format: "esm", target: "node24", legalComments: "eof", minify: false, sourcemap: false, logLevel: "warning", banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
    files.push(file);
  }
  // The brain's vector space runs in a worker thread beside the desk (../src/brain/spaceHost.ts): its own file, found at
  // run time beside purser-desk.mjs (the bundle's import.meta.url), as SPACE_WORKER.
  const worker = join(out, SPACE_WORKER);
  await build({ entryPoints: [join(HERE, "src", "brain", "spaceWorker.ts")], outfile: worker, bundle: true, platform: "node", format: "esm", target: "node24", legalComments: "eof", minify: false, sourcemap: false, logLevel: "warning" });
  files.push(worker);
  // Notary N2 for the vault's image (vault/build-vault.sh): the notary's own code (notary/src/n2.ts), no key.
  const n2 = join(out, "notary-n2.mjs");
  await build({ entryPoints: [join(HERE, "..", "..", "notary", "src", "n2.ts")], outfile: n2, bundle: true, platform: "node", format: "esm", target: "node24", legalComments: "eof", minify: false, sourcemap: false, logLevel: "warning", banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  files.push(n2);
  // The egress rules' template: the desktop user and N1's address are filled in on the machine (first boot, vault setup).
  const nft = renderNft({ ...defaults(), n1: { host: "@N1_HOST@", port: 7443 } } as unknown as Settings).replace("tcp dport 7443", "tcp dport @N1_PORT@");
  writeFileSync(join(out, "workstation.nft"), nft);
  files.push(join(out, "workstation.nft"));
  // purser-uptime-egress's fixed allowlist (the two public hosts the monitor probes).
  writeFileSync(join(out, "uptime-egress.conf"), renderUptimeEgressConf());
  files.push(join(out, "uptime-egress.conf"));
  // Turnstone's sandbox (../src/turnstone.ts): its nftables tables (the host's, and its own network namespace's), and the
  // allowlist's default (copied once to /etc/purser/turnstone/egress.conf, where the owner edits it).
  writeFileSync(join(out, "turnstone.nft"), renderTurnstoneNft());
  writeFileSync(join(out, "turnstone-ns.nft"), renderTurnstoneNsNft());
  writeFileSync(join(out, "turnstone-egress.conf"), renderTurnstoneEgressConf());
  files.push(join(out, "turnstone.nft"), join(out, "turnstone-ns.nft"), join(out, "turnstone-egress.conf"));
  // The manifest purser-desk and `purser doctor` check the installed bundle against (../src/bundleCheck.ts): names only.
  const manifest = { v: 1, programs: [...PROGRAMS], files: [SPACE_WORKER, "notary-n2.mjs", "workstation.nft", "uptime-egress.conf", "turnstone.nft", "turnstone-ns.nft", "turnstone-egress.conf"] };
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  files.push(join(out, "manifest.json"));
  return files;
}

if (import.meta.url === `file://${process.argv[1]}`) for (const f of await bundle()) console.log(f);
