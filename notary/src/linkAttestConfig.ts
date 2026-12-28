// N1's attestation of the laptops on its notary link (docs/security/purser-os-hardening.md, 7 and 10), from its
// environment. The notary imports nothing from Purser, so the verifier (Purser's src/attest/linkAttestation.ts, bundled
// as one ES module) is loaded from a path the operator's unit sets, like the notary's own code:
//
//   NOTARY_DIALOUT_DEVICE_PEERS    the link peers that are laptops (comma-separated names, e.g. "n2"): each MUST have a
//                                  device policy below, or the notary refuses to start
//   NOTARY_DIALOUT_DEVICE_POLICIES a JSON file { <peer>: <purser.device-attestation-policy/v1> } (pinned at enrolment);
//                                  every peer named in it must attest on every link, again every few minutes
//   NOTARY_ATTEST_VERIFIER         the verifier module's path (esbuild src/attest/linkAttestation.ts --bundle
//                                  --platform=node --format=esm); required with the policies: none, no start
//   NOTARY_ATTEST_VERIFIER_SHA256  the module's SHA-256 (64 hex), pinned by the installer: a module with another hash is
//                                  refused before it is loaded (it is code the notary runs); required by install.ps1
//   NOTARY_COMPANY                 the company these notaries serve: only its revocations count
//   NOTARY_REVOCATIONS_FILE        the company's revocations (GET /v1/security/devices/revocations, as JSON), re-read
//                                  when it changes; required with the policies (an empty list is "[]")
//   NOTARY_LOST_NOTICES_DIR        optional: <peer>.json, the owner-signed lost reports to forward to that laptop
//
// With NOTARY_TRUST_LIST=1 (./trustList.ts) the signed list counts beside that file: a laptop on it is refused, one that
// measured something on it is refused, and while the list is missing or too old no laptop is relayed anything.
//
// Fail closed: a malformed file, a missing verifier, a device peer without a policy, a policy for a peer the hub does
// not know: an error at start, and nothing is served.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { PeerAttestation } from "./dialoutHub.js";
import type { TrustListHolder } from "./trustList.js";

const Policy = z.object({ schema: z.literal("purser.device-attestation-policy/v1"), device: z.string().regex(/^[a-z0-9-]{1,64}$/) }).passthrough();
const Revocations = z.array(z.object({ key_id: z.string(), kind: z.enum(["notary", "vault", "device"]), device: z.string(), company: z.string(), revoked_at: z.string(), report_sha256: z.string() }).strict()).max(10_000);
type Revocation = z.infer<typeof Revocations>[number];

/** What the verifier module exports (structural: src/attest/linkAttestation.ts linkAttestation). */
type Factory = (o: { policies: Record<string, unknown>; company: string; revocations: () => readonly Revocation[]; withdrawn?: () => readonly string[]; refusal?: () => string | null; log?: (e: Record<string, unknown>) => void }) => PeerAttestation;

export interface LinkAttestationSetup { attestation?: PeerAttestation; lostNotices?: (peer: string) => Record<string, unknown>[] }

export async function linkAttestationFrom(env: NodeJS.ProcessEnv, peers: Record<string, string>, log: (e: Record<string, unknown>) => void, load: (path: string) => Promise<unknown> = (p) => import(pathToFileURL(p).href), trust?: TrustListHolder): Promise<LinkAttestationSetup> {
  const devicePeers = (env.NOTARY_DIALOUT_DEVICE_PEERS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const out: LinkAttestationSetup = {};
  if (env.NOTARY_LOST_NOTICES_DIR) {
    const d = env.NOTARY_LOST_NOTICES_DIR;
    out.lostNotices = (peer) => {
      const f = join(d, `${peer}.json`);
      if (!/^[a-z0-9][a-z0-9-]{0,15}$/.test(peer) || !existsSync(f)) return [];
      try { const v = JSON.parse(readFileSync(f, "utf8")) as unknown; return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").slice(0, 8) : []; } catch { return []; }
    };
  }
  if (!env.NOTARY_DIALOUT_DEVICE_POLICIES) {
    if (devicePeers.length) throw new Error(`NOTARY_DIALOUT_DEVICE_PEERS names ${devicePeers.join(", ")}, but no NOTARY_DIALOUT_DEVICE_POLICIES: a laptop's notary is never trusted without its attestation`);
    return out;
  }
  let policies: Record<string, unknown>;
  try { policies = z.record(z.string(), Policy).parse(JSON.parse(readFileSync(env.NOTARY_DIALOUT_DEVICE_POLICIES, "utf8"))); } catch { throw new Error("NOTARY_DIALOUT_DEVICE_POLICIES is not a JSON file of { peer: purser.device-attestation-policy/v1 }"); }
  for (const p of devicePeers) if (!Object.hasOwn(policies, p)) throw new Error(`the device peer ${p} has no attestation policy: refused to start`);
  for (const p of Object.keys(policies)) if (!Object.hasOwn(peers, p)) throw new Error(`an attestation policy names ${p}, which is not a link peer`);
  const company = env.NOTARY_COMPANY ?? "";
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(company)) throw new Error("NOTARY_COMPANY is required with NOTARY_DIALOUT_DEVICE_POLICIES");
  const file = env.NOTARY_REVOCATIONS_FILE;
  if (!file || !existsSync(file)) throw new Error("NOTARY_REVOCATIONS_FILE is required with NOTARY_DIALOUT_DEVICE_POLICIES (\"[]\" when none)");
  let cache: { mtime: number; rows: Revocation[] } | null = null;
  const revocations = (): Revocation[] => {
    const m = statSync(file).mtimeMs;
    if (cache?.mtime !== m) {
      // A file that stops parsing keeps nothing trusted: every device it could revoke is treated as revoked.
      try { cache = { mtime: m, rows: Revocations.parse(JSON.parse(readFileSync(file, "utf8"))) }; } catch {
        log({ level: "error", event: "link.revocations_unreadable" });
        cache = { mtime: m, rows: Object.values(policies).map((p) => ({ key_id: "0".repeat(16), kind: "notary" as const, device: (p as { device: string }).device, company, revoked_at: new Date(0).toISOString(), report_sha256: "0".repeat(64) })) };
      }
    }
    return cache.rows;
  };
  revocations();
  if (!env.NOTARY_ATTEST_VERIFIER || !existsSync(env.NOTARY_ATTEST_VERIFIER)) throw new Error("NOTARY_ATTEST_VERIFIER is required with NOTARY_DIALOUT_DEVICE_POLICIES: no verifier, no start");
  if (env.NOTARY_ATTEST_VERIFIER_SHA256 !== undefined) {
    if (!/^[0-9a-f]{64}$/.test(env.NOTARY_ATTEST_VERIFIER_SHA256)) throw new Error("NOTARY_ATTEST_VERIFIER_SHA256 is 64 lowercase hex");
    const got = createHash("sha256").update(readFileSync(env.NOTARY_ATTEST_VERIFIER)).digest("hex");
    if (got !== env.NOTARY_ATTEST_VERIFIER_SHA256) throw new Error(`NOTARY_ATTEST_VERIFIER's SHA-256 is ${got.slice(0, 16)}…, not the pinned ${env.NOTARY_ATTEST_VERIFIER_SHA256.slice(0, 16)}…: refused, nothing is loaded`);
  }
  const mod = (await load(env.NOTARY_ATTEST_VERIFIER)) as { linkAttestation?: unknown };
  if (typeof mod.linkAttestation !== "function") throw new Error("NOTARY_ATTEST_VERIFIER does not export linkAttestation");
  out.attestation = (mod.linkAttestation as Factory)({ policies, company, log, revocations: trust ? () => [...revocations(), ...trust.revocations()] : revocations, ...(trust ? { withdrawn: () => trust.withdrawn(), refusal: () => trust.refusal() } : {}) });
  for (const p of devicePeers) if (!out.attestation.required(p)) throw new Error(`the verifier does not require ${p} to attest: refused to start`);
  return out;
}
