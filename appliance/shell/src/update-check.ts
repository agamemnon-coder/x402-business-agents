// purser-update-check: is there a newer Purser OS release? Runs as purser-update (purser-update-check.service, by its
// timer when Settings, Updates has the automatic check on, or "Check now"). It fetches only a release's small signed
// files from the configured release host (RELEASE_HOST in /etc/purser/update.conf; empty: updates come from a USB stick
// only, and this says so): SHA256SUMS, SHA256SUMS.slh-dsa.sig, the timestamp, snapshot and targets, and the image
// manifest. purser-update-verify --metadata checks the SLH-DSA-SHA2-192s signature under the key inside this verity-protected image, the manifest's hash, the
// channel and the version floor. It never downloads or installs the image: installing is always the operator
// (run0 purser-update <dir>). The result goes to /var/lib/purser/update-check/check.json for the Updates screen.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPublicIPv4, systemLookup } from "./egress.js";
import { HOSTNAME } from "./settings.js";
import type { SigstoreTrust } from "./sigstore.js";
import { REBUILD_ASSET, rebuildStatus } from "../../hardening/src/rebuild.js";
import { REPO } from "./updates.js";

/** The rebuild attestation's verdict for the Updates centre (an absent asset is "no", never an error). */
async function recordRebuild(fetchIt: () => Promise<string>, sums: string, out: string): Promise<void> {
  let jsonl: string | null;
  try { jsonl = await fetchIt(); } catch { jsonl = null; }
  let trust: SigstoreTrust | null;
  try { trust = JSON.parse(readFileSync("/usr/lib/purser/sigstore.json", "utf8")) as SigstoreTrust; } catch { trust = null; }
  const st = trust ? rebuildStatus(jsonl, createHash("sha256").update(sums).digest("hex"), trust, REPO) : { rebuilt: false, detail: "no Sigstore trust root in this image" };
  try { writeFileSync(`${out}.part`, `${JSON.stringify({ checked_at: new Date().toISOString(), ...st })}\n`); renameSync(`${out}.part`, out); } catch { /* the screen shows "unknown" */ }
}

export interface CheckResult { checked_at: string; source: string; available: string; verified: boolean; detail: string }

export async function check(o: { conf: string; out: string; fetch?: typeof fetch; lookup?: (h: string) => Promise<string[]>; verify?: string; now?: () => Date }): Promise<CheckResult> {
  const now = (o.now ?? (() => new Date()))().toISOString();
  let conf = "";
  try { conf = readFileSync(o.conf, "utf8"); } catch { /* defaults */ }
  const host = /^RELEASE_HOST=(.*)$/m.exec(conf)?.[1]?.trim() ?? "";
  const channel = /^CHANNEL=(stable|candidate)$/m.exec(conf)?.[1] ?? "stable";
  const result = (r: Omit<CheckResult, "checked_at">): CheckResult => {
    const c = { checked_at: now, ...r };
    mkdirSync(join(o.out, ".."), { recursive: true });
    writeFileSync(`${o.out}.part`, `${JSON.stringify(c)}\n`);
    renameSync(`${o.out}.part`, o.out);
    return c;
  };
  if (!host) return result({ source: "usb", available: "", verified: false, detail: "No release host is set: updates come from a USB stick (the operator runs purser-update)." });
  if (!HOSTNAME.test(host)) return result({ source: host.slice(0, 80), available: "", verified: false, detail: "RELEASE_HOST is not a host name." });
  const addrs = await (o.lookup ?? systemLookup)(host).catch(() => [] as string[]);
  if (!addrs.length || !addrs.every(isPublicIPv4)) return result({ source: host, available: "", verified: false, detail: addrs.length ? "The release host answered a private address: refused (DNS rebinding)." : "The release host does not resolve." });
  const base = `https://${host}/purser-os/${channel}/`;
  const dir = mkdtempSync(join(tmpdir(), "purser-update-check-"));
  try {
    const get = async (name: string) => {
      const r = await (o.fetch ?? fetch)(base + name, { redirect: "error", signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > 1 << 20) throw new Error(`${name} is too large`);
      writeFileSync(join(dir, name), b);
      return b.toString("utf8");
    };
    const sums = await get("SHA256SUMS");
    await get("SHA256SUMS.slh-dsa.sig");
    await get("timestamp.json"); // appliance/hardening: TUF-style freshness, checked by purser-update-verify
    await get("snapshot.json");
    await get("targets.json");
    const manifest = /^[0-9a-f]{64} {2}(purser-appliance_[0-9.]+\.image\.json)$/m.exec(sums)?.[1];
    if (!manifest) return result({ source: host, available: "", verified: false, detail: "SHA256SUMS names no image manifest." });
    await get(manifest);
    const v = spawnSync(o.verify ?? "/usr/libexec/purser/purser-update-verify", ["--metadata", dir], { encoding: "utf8", timeout: 60_000 });
    const version = v.stdout.trim();
    if (v.status !== 0) return result({ source: host, available: "", verified: false, detail: (v.stderr.split("\n").find((l) => l.includes("REFUSED")) ?? "refused").slice(0, 300) });
    // appliance/hardening: "independently rebuilt", when the release publishes the rebuild workflow's attestation.
    await recordRebuild(() => get(REBUILD_ASSET), sums, join(o.out, "..", "rebuild.json"));
    return result({ source: host, available: version, verified: true, detail: `SLH-DSA-SHA2-192s signature and manifest verified (${channel}); the operator installs it with run0 purser-update.` });
  } catch (e) {
    return result({ source: host, available: "", verified: false, detail: String((e as Error).message).slice(0, 300) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function main(): Promise<void> {
  const r = await check({ conf: "/etc/purser/update.conf", out: "/var/lib/purser/update-check/check.json" });
  process.stdout.write(`PURSER_UPDATE_CHECK=${JSON.stringify(r)}\n`);
}
