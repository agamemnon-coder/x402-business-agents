// npm run notary:conformance -- ...: the partner notaries' conformance kit (src/notary/conformance.ts;
// docs/security/partner-notaries.md, onboarding).
//
//   init --keys <keys.json> [--out <dir>]   two conformance tenants for the partner key in keys.json (what
//                                           `node dist/cli.js keys` printed on the partner's notary); writes
//                                           <dir>/state.json (throwaway test keys, mode 0600) and two bundles to enrol
//                                           on the notary's console: node dist/cli.js partner-enrol <dir>/bundle-a.json
//   --url <notary> [--state <dir>]          runs every case against the notary at <notary> (e.g. http://127.0.0.1:8787
//                                           or https://notary.partner.example); exit 1 if any case fails
//   --self-test                             starts the reference partner notary on 127.0.0.1 (a temporary data folder),
//                                           enrols the two tenants on its console and runs every case against it
//
// The default <dir> is ./notary-conformance. Run it against a staging instance or a fresh data folder: the two test
// tenants stay enrolled there (they hold no real key and pay nothing).

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { initKit, runKit, type KitState, type KitTransport } from "../notary/conformance.js";
import type { PinnedNotary } from "../notary/cosignature.js";

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const out = (s: string) => process.stdout.write(`${s}\n`);

const httpTransport = (base: string): KitTransport => async (path, body) => {
  const r = await fetch(`${base.replace(/\/+$/, "")}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(10_000), redirect: "error" });
  return { status: r.status, text: (await r.text()).slice(0, 64 * 1024) };
};

async function report(state: KitState, send: KitTransport): Promise<void> {
  const results = await runKit(state, send);
  for (const r of results) out(`${r.ok ? "PASS" : "FAIL"}  ${r.name}: ${r.detail}`);
  const failed = results.filter((r) => !r.ok).length;
  out(failed === 0 ? `\nconformant: ${results.length} of ${results.length} cases` : `\nNOT conformant: ${failed} of ${results.length} cases failed`);
  if (failed) process.exitCode = 1;
}

async function selfTest(): Promise<void> {
  const { loadOrCreateKeys, publicKeys } = await import("../../notary/src/keys.js");
  const { NotaryStore } = await import("../../notary/src/store.js");
  const { PartnerStore, partnerEnrolOnConsole } = await import("../../notary/src/partner.js");
  const { notaryServer } = await import("../../notary/src/http.js");
  const dir = mkdtempSync(join(tmpdir(), "purser-partner-notary-"));
  const { keys } = loadOrCreateKeys(dir);
  const partners = new PartnerStore(dir);
  const deps = { keys, store: new NotaryStore(dir), now: () => new Date(), enrolDelayMs: 24 * 3_600_000 };
  const state = initKit(publicKeys(keys));
  for (const t of [state.a, state.b]) {
    const r = partnerEnrolOnConsole({ keys, partners, now: deps.now, enrolDelayMs: 0 }, t.bundle, { replace: false });
    if (!r.ok) throw new Error(`the reference notary did not enrol a test tenant: ${r.reason}`);
  }
  const server = notaryServer(deps, { log: () => {}, trustProxy: false, role: "partner", partners });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  out(`the reference partner notary (key ${keys.keyId}) on http://127.0.0.1:${port}, data in ${dir}\n`);
  try { await report(state, httpTransport(`http://127.0.0.1:${port}`)); } finally { server.close(); }
}

async function main(): Promise<void> {
  if (args[0] === "init") {
    const keysFile = opt("--keys");
    if (!keysFile) throw new Error("init --keys <keys.json>: the public keys the partner's notary printed (node dist/cli.js keys)");
    const k = JSON.parse(readFileSync(keysFile, "utf8")) as PinnedNotary;
    const dir = opt("--out") ?? "notary-conformance";
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const state = initKit(k);
    writeFileSync(join(dir, "state.json"), JSON.stringify(state), { mode: 0o600 });
    chmodSync(join(dir, "state.json"), 0o600);
    writeFileSync(join(dir, "bundle-a.json"), JSON.stringify(state.a.bundle));
    writeFileSync(join(dir, "bundle-b.json"), JSON.stringify(state.b.bundle));
    out(`two conformance tenants for partner key ${k.key_id} in ${dir}. On the notary's console:`);
    out(`  node dist/cli.js partner-enrol ${join(dir, "bundle-a.json")} --yes`);
    out(`  node dist/cli.js partner-enrol ${join(dir, "bundle-b.json")} --yes`);
    out(`restart the notary, then: npm run notary:conformance -- --url <your notary> --state ${dir}`);
    return;
  }
  if (args.includes("--self-test")) return selfTest();
  const url = opt("--url");
  if (!url || !/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/?$/.test(url)) throw new Error("usage: npm run notary:conformance -- init --keys <keys.json> [--out <dir>] | --url <https://notary[:port]> [--state <dir>] | --self-test");
  const state = JSON.parse(readFileSync(join(opt("--state") ?? "notary-conformance", "state.json"), "utf8")) as KitState;
  await report(state, httpTransport(url));
}

main().catch((e: unknown) => { out(`error: ${(e as Error).message}`); process.exitCode = 2; });
