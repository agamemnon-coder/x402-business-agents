// The post-quantum admin SSH check (docs/security/post-quantum.md, "Admin SSH"): every SSH configuration Purser commits
// for its own machines offers ONLY hybrid post-quantum key exchange, takes no password, and the appliance keeps sshd off
// by default. Static: it reads the committed files, never a machine. What runs on a machine is checked there:
// `sshd -T | grep kexalgorithms` (node-linux/check.sh does it on the ThinkPad).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The hybrid post-quantum exchanges OpenSSH offers: ML-KEM-768 + X25519 (9.9+, default from 10.0) and sntrup761 + X25519 (9.0's default). */
export const PQ_KEX = ["mlkem768x25519-sha256", "sntrup761x25519-sha512", "sntrup761x25519-sha512@openssh.com"] as const;

/** The committed configurations, server and client, and the oldest OpenSSH each needs. */
export const SSH_CONFIGS = [
  { file: "ops/go-live/ssh/n1-sshd_config", side: "server", machine: "N1 (Windows VPS, Win32-OpenSSH 10.0.0.0p2-Preview or later)" },
  { file: "node-linux/ssh/50-purser-node.conf", side: "server", machine: "N2 (the ThinkPad, Fedora, OpenSSH 10.6p1)" },
  { file: "appliance/mkosi.profiles/remote-admin/mkosi.extra/usr/lib/ssh/sshd_config.d/10-purser.conf", side: "server", machine: "the appliance's remote-admin profile (off by default)" },
  { file: "ops/go-live/ssh/admin-ssh_config", side: "client", machine: "the owner's SSH client (OpenSSH 9.9 or later)" },
  { file: "appliance/workstation/rootfs/etc/ssh/ssh_config.d/05-purser-pq.conf", side: "client", machine: "Purser OS Workstation, system-wide client (Fedora 45, OpenSSH 10.x)" },
  { file: "appliance/workstation/rootfs/etc/ssh/sshd_config.d/05-purser-pq.conf", side: "server", machine: "Purser OS Workstation, sshd if turned on (off in Silverblue)" },
] as const;
export const APPLIANCE_PRESET = "appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset";

export interface SshFinding { file: string; ok: boolean; problems: string[]; kex: string[] }

/** The KexAlgorithms lines of a config (every one, in a client config one per Host block), and its other problems. */
export function checkSshConfig(text: string, side: "server" | "client"): { kex: string[]; problems: string[] } {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
  const value = (k: string) => lines.filter((l) => l.toLowerCase().startsWith(`${k.toLowerCase()} `)).map((l) => l.slice(k.length).trim());
  const kexLines = value("KexAlgorithms");
  const problems: string[] = [];
  if (!kexLines.length) problems.push("no KexAlgorithms line: OpenSSH's default list also offers classical exchanges");
  const kex = kexLines.flatMap((v) => v.split(","));
  for (const v of kexLines) if (/^[+^-]/.test(v)) problems.push(`KexAlgorithms ${v} edits the default list instead of replacing it`);
  const classical = kex.filter((k) => !(PQ_KEX as readonly string[]).includes(k.replace(/^[+^-]/, "")));
  if (classical.length) problems.push(`classical key exchange offered: ${classical.join(", ")}`);
  if (side === "server") {
    if (!value("PasswordAuthentication").includes("no")) problems.push("PasswordAuthentication is not no");
    if (!value("AuthenticationMethods").includes("publickey")) problems.push("AuthenticationMethods is not publickey");
  }
  return { kex, problems };
}

/** Every committed configuration, and whether the appliance image leaves sshd disabled by default. */
export function sshPqFindings(root: string): { configs: SshFinding[]; applianceOffByDefault: boolean } {
  const configs = SSH_CONFIGS.map((c) => {
    const path = join(root, c.file);
    if (!existsSync(path)) return { file: c.file, ok: false, problems: ["missing"], kex: [] };
    const r = checkSshConfig(readFileSync(path, "utf8"), c.side);
    return { file: c.file, ok: r.problems.length === 0, ...r };
  });
  const preset = existsSync(join(root, APPLIANCE_PRESET)) ? readFileSync(join(root, APPLIANCE_PRESET), "utf8") : "";
  const applianceOffByDefault = /^disable sshd\.service$/m.test(preset) && /^disable sshd\.socket$/m.test(preset) && !/^enable sshd/m.test(preset);
  return { configs, applianceOffByDefault };
}
