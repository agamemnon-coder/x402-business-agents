// The Updates centre's GitHub check (purser-fetchd, user purser-fetch, through the fetch proxy, which allows exactly
// api.github.com and release-assets.githubusercontent.com for it). It reads the repository's releases, picks the newest
// Purser OS release for the channel, downloads only its small signed files, and checks each one separately, so the
// screen can say which check holds and which does not:
//
//   sums         SHA256SUMS parses and lists the image manifest, whose SHA-256 matches
//   slh_dsa      SLH-DSA-SHA2-192s over SHA256SUMS, under the release key inside this verity-protected image
//   hss          HSS/LMS (RFC 8554) over SHA256SUMS, under the image's HSS key: a second, independent hash-based scheme
//   fresh        timestamp.json: signed, not expired, not older than the last one trusted, naming this SHA256SUMS
//   attestation  GitHub's build attestation (a Sigstore bundle) for SHA256SUMS, from this repository's release workflow,
//                verified offline against the pinned Fulcio and Rekor keys (sigstore.ts)
//   rollback     newer than the running version and not below the version floor; a candidate only on that channel
//
// Every check must hold for "verified". A missing file is a failed check, never a skipped one. Nothing is installed
// here: installing needs the operator's PIN and key (settingsd, update.install), and purser-update verifies again.
import { createHash } from "node:crypto";
import { z } from "zod";
import { parsePublicKey, verifySums } from "../../../scripts/appliance-pq-sign.js";
import { HSS_CONTEXTS, parsePublicKey as parseHssKey, verifySignatureFile } from "../../../src/crypto/lms/signer.js";
import { checkFreshness, FILE as TIMESTAMP, type Trusted } from "../../hardening/src/tuf.js";
import type { PublicHybrid } from "./admin.js";
import type { Get, GetOptions } from "./net.js";
import { keyPath, signedFiles } from "./releaseFiles.js";
import { verifyJsonl, type SigstoreTrust } from "./sigstore.js";

export const REPO = "agamemnon-coder/x402-business-agents";
export const API_HOST = "api.github.com";
export const ASSET_HOST = "release-assets.githubusercontent.com";
export const KEYS = { slh: keyPath("slh-dsa"), hss: keyPath("hss"), timestamp: keyPath("timestamp"), sigstore: keyPath("sigstore") } as const;

const Asset = z.object({ id: z.number().int(), name: z.string().max(200), size: z.number().int(), url: z.string().url() }).passthrough();
const Release = z.object({ tag_name: z.string().max(100), name: z.string().max(200).nullable(), body: z.string().max(200_000).nullable(), draft: z.boolean(), prerelease: z.boolean(), published_at: z.string().nullable(), html_url: z.string().url(), assets: z.array(Asset).max(200) }).passthrough();

export interface Check { id: "sums" | "slh_dsa" | "hss" | "fresh" | "attestation" | "rollback"; label: string; ok: boolean; detail: string }
export interface GithubCheck {
  checked_at: string; source: "github"; verified: boolean; detail: string;
  release: { tag: string; version: string; published_at: string; prerelease: boolean; url: string; changelog: string } | null;
  checks: Check[];
}
export interface Keys { slhPub: string | null; hssPub: string | null; timestampKeys: PublicHybrid[] | null; trusted: Trusted | null; trust: SigstoreTrust | null }

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export const newer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) > 0;
const LABELS: Record<Check["id"], string> = {
  sums: "SHA256SUMS and the image manifest", slh_dsa: "SLH-DSA-SHA2-192s signature", hss: "HSS/LMS signature", fresh: "Signed timestamp (freshness)",
  attestation: "GitHub build attestation (Sigstore)", rollback: "Rollback floor and channel",
};

/** The SHA-256 sha256sum lists for exactly `name` ("<64 lowercase hex>  <name>" on one line), or null. */
export function sumsLine(text: string, name: string): string | null {
  for (const l of text.split("\n")) {
    const hash = l.slice(0, 64), rest = l.slice(64);
    if (/^[0-9a-f]{64}$/.test(hash) && rest === `  ${name}`) return hash;
  }
  return null;
}

/** The checks over files already downloaded (the part the tests drive directly). */
export function checkRelease(files: Record<string, Buffer | undefined>, o: { version: string; current: string; floor: string; channel: "stable" | "candidate"; prerelease: boolean; keys: Keys; now: Date }): Check[] {
  const out: Check[] = [];
  const add = (id: Check["id"], ok: boolean, detail: string) => out.push({ id, label: LABELS[id], ok, detail: detail.slice(0, 300) });
  const sums = files["SHA256SUMS"];
  const manifestName = `purser-appliance_${o.version}.image.json`;
  if (!sums) add("sums", false, "the release has no SHA256SUMS");
  else {
    // The manifest's line, found by comparing the name whole (sha256sum's "<64 hex>  <name>"), never by building a regular
    // expression from the version: a version with a backslash or another metacharacter matches only itself.
    const listed = sumsLine(sums.toString("utf8"), manifestName);
    const manifest = files[manifestName];
    if (!listed) add("sums", false, `SHA256SUMS does not list ${manifestName}`);
    else if (!manifest) add("sums", false, `the release has no ${manifestName}`);
    else add("sums", sha256(manifest) === listed, sha256(manifest) === listed ? `${manifestName} matches SHA256SUMS` : `${manifestName} does not match SHA256SUMS`);
  }
  const slhSig = files["SHA256SUMS.slh-dsa.sig"];
  if (!o.keys.slhPub) add("slh_dsa", false, `no release key in this image (${KEYS.slh})`);
  else if (!sums || !slhSig) add("slh_dsa", false, "the release has no SHA256SUMS.slh-dsa.sig");
  else {
    try { const v = verifySums(new Uint8Array(sums), slhSig.toString("utf8"), parsePublicKey(o.keys.slhPub)); add("slh_dsa", v.ok, v.ok ? "verified under the image's release key" : `refused: ${v.reason}`); }
    catch (e) { add("slh_dsa", false, `refused: ${(e as Error).message}`); }
  }
  const hssSig = files["SHA256SUMS.hss.sig"];
  if (!o.keys.hssPub) add("hss", false, `no HSS key in this image (${KEYS.hss})`);
  else if (!sums || !hssSig) add("hss", false, "the release has no SHA256SUMS.hss.sig");
  else {
    try { const v = verifySignatureFile(new Uint8Array(sums), hssSig.toString("utf8"), parseHssKey(o.keys.hssPub), HSS_CONTEXTS.applianceImage); add("hss", v.ok, v.ok ? "verified under the image's HSS key" : `refused: ${v.reason}`); }
    catch (e) { add("hss", false, `refused: ${(e as Error).message}`); }
  }
  if (!o.keys.slhPub || !o.keys.timestampKeys) add("fresh", false, `no timestamp key in this image (${KEYS.timestamp})`);
  else {
    try { const f = checkFreshness(files[TIMESTAMP]?.toString("utf8") ?? null, sums ?? null, { slhPublicKey: parsePublicKey(o.keys.slhPub), timestampKeys: o.keys.timestampKeys }, o.keys.trusted, o.now); add("fresh", f.ok && sums !== undefined, f.ok ? `version ${f.version}, valid until ${f.expires}` : `refused: ${f.reason}`); }
    catch (e) { add("fresh", false, `refused: ${(e as Error).message}`); }
  }
  const att = Object.entries(files).flatMap(([n, b]) => (b && n.endsWith(".intoto.jsonl") ? [b] : []));
  if (!o.keys.trust) add("attestation", false, `no Sigstore trust in this image (${KEYS.sigstore})`);
  else if (!sums || !att.length) add("attestation", false, "the release has no build attestation (*.intoto.jsonl): refused");
  else { // A release may carry more than one, the rebuild's own too: one that holds under this image's trust is what is asked.
    const all = att.map((b) => verifyJsonl(b.toString("utf8"), sha256(sums), o.keys.trust!)), v = all.find((x) => x.ok) ?? all[0]!; add("attestation", v.ok, v.ok ? v.detail : `refused: ${v.detail}`); }
  if (!/^[0-9]+(\.[0-9]+){1,4}$/.test(o.version)) add("rollback", false, `"${o.version}" is not a version`);
  else if (!newer(o.version, o.current)) add("rollback", false, `refused: ${o.version} is not newer than the running ${o.current || "version"} (rollback)`);
  else if (o.floor && newer(o.floor, o.version)) add("rollback", false, `refused: ${o.version} is below the version floor ${o.floor}`);
  else if (o.prerelease && o.channel !== "candidate") add("rollback", false, "a candidate release, and this machine follows stable");
  else add("rollback", true, `${o.version} is newer than ${o.current || "nothing"}${o.floor ? ` and not below the floor ${o.floor}` : ""}`);
  return out;
}

/** The whole check: list the releases, choose one, fetch its small files, check them. */
export async function githubCheck(get: Get, net: Omit<GetOptions, "headers" | "allow">, o: { token?: string; current: string; floor: string; channel: "stable" | "candidate"; keys: Keys; now: () => Date }): Promise<GithubCheck> {
  const checked_at = o.now().toISOString();
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) };
  const fail = (detail: string): GithubCheck => ({ checked_at, source: "github", verified: false, detail, release: null, checks: [] });
  let list: z.infer<typeof Release>[];
  try {
    const r = await get(`https://${API_HOST}/repos/${REPO}/releases?per_page=20`, { ...net, headers });
    if (r.status !== 200) return fail(`GitHub answered HTTP ${r.status} for the releases`);
    list = z.array(Release).max(100).parse(JSON.parse(r.body.toString("utf8")));
  } catch (e) { return fail(`the releases could not be read: ${(e as Error).message.slice(0, 160)}`); }
  const versionOf = (rel: z.infer<typeof Release>) => rel.assets.map((a) => /^purser-appliance_([0-9.]+?)\.image\.json$/.exec(a.name)?.[1]).find(Boolean) ?? "";
  const candidates = list.filter((r) => !r.draft && versionOf(r) && (o.channel === "candidate" || !r.prerelease))
    .sort((a, b) => (newer(versionOf(a), versionOf(b)) ? -1 : 1));
  const rel = candidates[0];
  if (!rel) return { ...fail("No Purser OS release on GitHub for this channel yet (a release carries purser-appliance_<version>.image.json)."), verified: false };
  const version = versionOf(rel);
  let signed: string[];
  try { signed = signedFiles(rel.assets.map((a) => a.name), o.keys.hssPub !== null); } catch (e) { return fail(`${version}: ${(e as Error).message}: refused`); }
  const wanted = (n: string) => signed.includes(n) || n === `purser-appliance_${version}.image.json` || n.endsWith(".intoto.jsonl");
  const files: Record<string, Buffer> = {};
  try {
    for (const a of rel.assets.filter((x) => wanted(x.name))) {
      if (a.size > 4 << 20) throw new Error(`${a.name} is larger than a signed metadata file should be`);
      const r = await get(`https://${API_HOST}/repos/${REPO}/releases/assets/${a.id}`, { ...net, headers: { ...headers, Accept: "application/octet-stream" }, allow: [ASSET_HOST], maxBytes: 4 << 20 });
      if (r.status !== 200) throw new Error(`${a.name}: HTTP ${r.status}`);
      files[a.name] = r.body;
    }
  } catch (e) { return fail(`the release's files could not be fetched: ${(e as Error).message.slice(0, 160)}`); }
  const checks = checkRelease(files, { version, current: o.current, floor: o.floor, channel: o.channel, prerelease: rel.prerelease, keys: o.keys, now: o.now() });
  const verified = checks.every((c) => c.ok);
  return {
    checked_at, source: "github", verified,
    detail: verified ? `${version}: every check holds; the operator installs it (PIN and key).` : `${version}: ${checks.filter((c) => !c.ok).length} check(s) refuse it.`,
    release: { tag: rel.tag_name, version, published_at: rel.published_at ?? "", prerelease: rel.prerelease, url: rel.html_url, changelog: (rel.body ?? "").slice(0, 8000) },
    checks,
  };
}
