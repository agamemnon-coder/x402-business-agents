// P07-006: the snapshot and targets roles beside the expiring timestamp (appliance/hardening/src/tuf.ts). Refusals first:
// parts of two releases that were each validly signed (mix-and-match), a role older than the one this machine trusted,
// a role signed by another key or altered, an expired one, a file of another length, files SHA256SUMS and the targets
// do not both name, a release below this machine's security version. Then the device's program (purser-hardening
// freshness), the signing command and the two ways a release reaches the staging copy: all three files travel with it.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatSecretKey, generateKeyPair } from "../scripts/appliance-pq-sign.js";
import { main as hardeningMain } from "../appliance/hardening/bin/purser-hardening.js";
import { checkRepository, signRepository, signTimestamp, type Device, type Keys, type RepositoryFiles } from "../appliance/hardening/src/tuf.js";
import { hybridSign, newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";
import { canonical } from "../appliance/shell/src/settings.js";

const A = (p: string) => join(import.meta.dirname, "..", "appliance", p);
const NOW = new Date("2026-12-25T00:00:00Z");
const sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
const slh = generateKeyPair(new Uint8Array(72).fill(7)), hybrid = newHybridKeys();
const keys: Keys = { slhPublicKey: slh.publicKey, timestampKeys: [publicOf(hybrid)] };

/** One signed release: its files, SHA256SUMS and lengths. SLH-DSA signing is slow in pure JS: made once each. */
const release = (v: string, version: number, over: { svn?: number; now?: Date } = {}) => {
  const files = { [`purser-appliance_${v}.image.json`]: `manifest ${v}`, [`purser-appliance_${v}.efi`]: `uki of ${v}` };
  const sums = Buffer.from(Object.entries(files).map(([n, b]) => `${sha(b)}  ${n}\n`).join(""));
  const lengths = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, Buffer.byteLength(b)]));
  const signed = signRepository({ version, now: over.now ?? NOW, timestampDays: 14, release: { version: v, channel: "stable" }, securityVersion: over.svn ?? 2, sums, lengths, slhSecretKey: slh.secretKey, hybrid });
  return { files, sums, lengths, signed: signed as RepositoryFiles & typeof signed };
};
const r3 = release("45.3", 3), r4 = release("45.4", 4);
const dev = (o: Partial<Device> = {}): Device => ({ trusted: null, now: NOW, securityVersion: 2, ...o });
const refused = (code: string, reason?: RegExp) => expect.objectContaining({ ok: false, code, ...(reason ? { reason: expect.stringMatching(reason) as string } : {}) }) as unknown;

describe("P07-006: the snapshot and targets roles", { timeout: 360_000 }, () => {
  const accepted = checkRepository(r3.signed, r3.sums, keys, dev({ lengths: r3.lengths, allFiles: true }));
  const trusted = accepted.ok ? accepted.trusted : null;

  it("accepts one whole release and remembers all three versions", () => {
    expect(accepted).toMatchObject({ ok: true, version: 3, release: "45.3", trusted: { version: 3, snapshot: { version: 3 }, targets: { version: 3 } } });
    expect(checkRepository(r4.signed, r4.sums, keys, dev({ trusted }))).toMatchObject({ ok: true, version: 4 });
  });
  it("mix-and-match: a validly signed part of another release is refused, whichever part it is", () => {
    expect(checkRepository({ ...r4.signed, snapshot: r3.signed.snapshot }, r4.sums, keys, dev())).toEqual(refused("mix_and_match", /snapshot\.json is not the one/));
    expect(checkRepository({ ...r4.signed, targets: r3.signed.targets }, r4.sums, keys, dev())).toEqual(refused("mix_and_match", /targets\.json is not the one/));
    expect(checkRepository(r4.signed, r3.sums, keys, dev())).toEqual(refused("mismatch"));
    // Even a timestamp signed again, with both keys, over the old snapshot does not make two halves one release.
    const joined = signTimestamp({ ...(JSON.parse(r4.signed.timestamp!) as { signed: Parameters<typeof signTimestamp>[0] }).signed, meta: { SHA256SUMS: { sha256: sha(r4.sums), length: r4.sums.length }, "snapshot.json": { version: 3, sha256: sha(r3.signed.snapshot!), length: Buffer.byteLength(r3.signed.snapshot!) } } }, slh.secretKey, hybrid);
    expect(checkRepository({ ...r3.signed, timestamp: JSON.stringify(joined) }, r4.sums, keys, dev())).toEqual(refused("mix_and_match", /targets\.json is for 45\.3/));
  });
  it("a missing role, one by another key, a changed byte and an expired one are refused", () => {
    expect(checkRepository({ ...r3.signed, snapshot: null }, r3.sums, keys, dev())).toEqual(refused("missing"));
    expect(checkRepository({ ...r3.signed, targets: null }, r3.sums, keys, dev())).toEqual(refused("missing"));
    expect(checkRepository({ ...r3.signed, targets: `${r3.signed.targets!} ` }, r3.sums, keys, dev())).toEqual(refused("mix_and_match"));
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ now: new Date("2027-01-08T00:00:01Z") }))).toEqual(refused("expired"));
    // A timestamp key that leaked cannot name files by itself: targets need the release key.
    const t = JSON.parse(r3.signed.targets!) as { signed: { security_version: number }; signatures: unknown };
    t.signed.security_version = 3;
    const targets = `${JSON.stringify(t)}\n`;
    const sSigned = { ...(JSON.parse(r3.signed.snapshot!) as { signed: Record<string, unknown> }).signed, meta: { "targets.json": { version: 3, sha256: sha(targets), length: Buffer.byteLength(targets) } } };
    const snapshot = `${JSON.stringify({ signed: sSigned, signatures: { hybrid: hybridSign(new TextEncoder().encode(canonical(sSigned)), hybrid) } })}\n`;
    const stamp = signTimestamp({ ...(JSON.parse(r3.signed.timestamp!) as { signed: Parameters<typeof signTimestamp>[0] }).signed, meta: { SHA256SUMS: { sha256: sha(r3.sums), length: r3.sums.length }, "snapshot.json": { version: 3, sha256: sha(snapshot), length: Buffer.byteLength(snapshot) } } }, slh.secretKey, hybrid);
    expect(checkRepository({ timestamp: JSON.stringify(stamp), snapshot, targets }, r3.sums, keys, dev())).toEqual(refused("bad_signature", /targets\.json does not verify/));
  });
  it("a role older than the one this machine trusted is refused, and so is the same version with other content", () => {
    const later = checkRepository(r4.signed, r4.sums, keys, dev());
    if (!later.ok) throw new Error("setup");
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ trusted: later.trusted }))).toEqual(refused("rollback"));
    const seen = (role: "snapshot" | "targets", version: number) => ({ ...trusted!, [role]: { version, signed_sha256: "e".repeat(64) } });
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ trusted: seen("snapshot", 9) }))).toEqual(refused("rollback", /snapshot\.json version 3/));
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ trusted: seen("targets", 3) }))).toEqual(refused("rollback", /targets\.json version 3/));
  });
  it("a file of another length, or one that is not here at install, is refused", () => {
    const efi = "purser-appliance_45.3.efi";
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ lengths: { ...r3.lengths, [efi]: 5 } }))).toEqual(refused("mismatch", /5 bytes/));
    const { [efi]: _gone, ...rest } = r3.lengths;
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ lengths: rest, allFiles: true }))).toEqual(refused("missing", /\.efi is not here/));
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ lengths: rest }))).toMatchObject({ ok: true });
  });
  it("a release below this machine's security version is refused before anything is written (P07-008)", () => {
    expect(checkRepository(r3.signed, r3.sums, keys, dev({ securityVersion: 3 }))).toEqual(refused("security_version", /security version 2 is below 3/));
  });
  it("signing refuses a release whose files are not all here, or that joins two releases", () => {
    const o = { version: 5, now: NOW, timestampDays: 14, release: { version: "45.3", channel: "stable" as const }, securityVersion: 2, slhSecretKey: slh.secretKey, hybrid };
    expect(() => signRepository({ ...o, sums: r3.sums, lengths: {} })).toThrow(/length of purser-appliance_45\.3/);
    expect(() => signRepository({ ...o, sums: Buffer.concat([r3.sums, r4.sums]), lengths: { ...r3.lengths, ...r4.lengths } })).toThrow(/joins/);
  });

  it("the owner's command writes all three from the build's own files, and refuses an image that states no security version", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tuf-sign-"));
    try {
      const put = (n: string, b: string) => writeFileSync(join(dir, n), b);
      const build = (manifest: object) => { const m = JSON.stringify(manifest); put("purser-appliance_45.5.image.json", m); put("purser-appliance_45.5.efi", "uki"); put("SHA256SUMS", `${sha("uki")}  purser-appliance_45.5.efi\n${sha(m)}  purser-appliance_45.5.image.json\n`); };
      put("slh.secret", formatSecretKey(slh.secretKey)); put("hybrid.secret", JSON.stringify(hybrid));
      const sign = () => hardeningMain(["timestamp-sign", "--sums", join(dir, "SHA256SUMS"), "--version", "5", "--slh-secret-file", join(dir, "slh.secret"), "--hybrid-keys-file", join(dir, "hybrid.secret"), "--out", join(dir, "timestamp.json")]);
      build({ version: "45.5", channel: "stable" });
      expect(await sign()).toBe(1);
      expect(existsSync(join(dir, "timestamp.json"))).toBe(false);
      build({ version: "45.5", channel: "candidate", security_version: 4 });
      expect(await sign()).toBe(0);
      const read = (n: string) => readFileSync(join(dir, n), "utf8");
      const files = { timestamp: read("timestamp.json"), snapshot: read("snapshot.json"), targets: read("targets.json") };
      expect(checkRepository(files, readFileSync(join(dir, "SHA256SUMS")), keys, dev({ now: new Date(), securityVersion: 4 }))).toMatchObject({ ok: true, release: "45.5" });
      expect(checkRepository(files, readFileSync(join(dir, "SHA256SUMS")), keys, dev({ now: new Date(), securityVersion: 5 }))).toEqual(refused("security_version"));
    } finally { rmSync(dir, { recursive: true, force: true }); }
    expect(readFileSync(A("scripts/build.sh"), "utf8")).toMatch(/--arg svn "\$\(tr -d ' \\n' <"\$APPLIANCE_DIR\/security-version"\)"[\s\S]*security_version: \(\$svn \| tonumber\)/);
  });

  it("all three travel to the staging copy: purser-update copies them, the download and the update check fetch them", () => {
    const script = readFileSync(A("mkosi.extra/usr/libexec/purser/purser-update"), "utf8");
    const copy = /# Copy first, verify the copy[\s\S]*?(?=\nchmod -R a-w)/.exec(script)![0];
    const dir = mkdtempSync(join(tmpdir(), "tuf-copy-"));
    try {
      const src = join(dir, "src"), stage = join(dir, "stage"); mkdirSync(src); mkdirSync(stage);
      for (const [n, b] of Object.entries({ ...r3.files, SHA256SUMS: r3.sums.toString(), "SHA256SUMS.slh-dsa.sig": "s", "SHA256SUMS.hss.sig": "h", "v1.purser-attestation": "a", "timestamp.json": r3.signed.timestamp!, "snapshot.json": r3.signed.snapshot!, "targets.json": r3.signed.targets!, "other.txt": "not listed" })) writeFileSync(join(src, n), b);
      const run = () => spawnSync("bash", ["-euo", "pipefail", "-c", `die() { echo "$*" >&2; exit 1; }\n${copy}\nls "$stage"`], { encoding: "utf8", env: { PATH: process.env.PATH!, src, stage } });
      const names = run().stdout.trim().split("\n");
      for (const n of ["timestamp.json", "snapshot.json", "targets.json", "SHA256SUMS.hss.sig", "v1.purser-attestation"]) expect(names).toContain(n);
      expect(names).not.toContain("other.txt");
      rmSync(join(src, "SHA256SUMS.hss.sig")); rmSync(join(src, "v1.purser-attestation"));
      expect(run().status).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    for (const n of ["timestamp.json", "snapshot.json", "targets.json"]) {
      expect(readFileSync(A("shell/src/update-check.ts"), "utf8")).toContain(`await get("${n}")`);
      expect(readFileSync(A("shell/src/fetchd.ts"), "utf8")).toMatch(new RegExp(`for \\(const n of \\[[^\\]]*"${n.replace(".", "\\.")}"`));
    }
  });
});
