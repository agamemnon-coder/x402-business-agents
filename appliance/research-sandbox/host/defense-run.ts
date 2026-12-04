// purser-defense@<run>.service: one Defense console run ("Security research (your own systems)"), started by
// purser-settingsd after the operator's PIN and key, the location statement and the scope check (v2.ts defense.run).
// Non-interactive and read-only: the same Firecracker jail, API proxy and hash-chained logs as a research run
// (cli.ts), with these differences:
//   - the targets are read-only disks made from the owner's own systems (defense.ts: appliance-config without secrets,
//     appliance-logs, the repository checkout, what this machine knows of Purser's own hosts); no staging Purser;
//   - the proxy runs in defense mode: its scope monitor is defenseFindings (an out-of-scope host terminates the run, an
//     out-of-scope path or a writing tool is high and terminates it too);
//   - Claude Code runs in plan mode with Read, Glob and Grep only, and the broker answers no to anything else;
//   - the model is the owner's choice (Settings, Claude), passed to the VM; the key stays in the proxy's credential;
//   - the run's findings (typed lines, defense.ts extractFindings) go to findings.jsonl for the Defense screen and the
//     guard, as advice: nothing here or there changes a setting.
// Transcripts are kept like every run's: on the encrypted state partition, at least 30 days (config.ts, the prune timer).
import { execFileSync } from "node:child_process";
import { appendFileSync, chownSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { ChainLog } from "./chain.js";
import { locationGuard, parseConfig } from "./config.js";
import { copyable, CONFIG_ROOTS, defensePrompt, extractFindings, makeScope, MOUNTS, type Target, TARGETS } from "./defense.js";
import { killAll } from "./killswitch.js";

const ROOT = "/var/lib/purser-sandbox";
const DEF = join(ROOT, "defense");
const SBX = "/usr/lib/purser/sandbox";
const JAIL = "/run/purser-sandbox/jail/firecracker";
const REPO = "/var/lib/purser/repo";
const MAX_SECONDS = 2 * 3600;
const sh = (cmd: string, args: string[], input?: string) => execFileSync(cmd, args, { input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "inherit"], maxBuffer: 256 << 20 }).toString("utf8");

export const DefenseRequest = z.strictObject({ id: z.string().regex(/^d[0-9tz]{15}-[0-9a-f]{4}$/), scope: z.strictObject({ targets: z.array(z.enum(TARGETS)).min(1), hosts: z.array(z.string().max(253)).max(8) }), question: z.string().min(3).max(2000), model: z.string().regex(/^[a-z0-9][a-z0-9.:_-]{2,80}$/), country: z.string().regex(/^[A-Z]{2}$/), at: z.string().max(40) });

/** appliance-config: every copyable file under the config roots, no symlinks, no secrets, at most 1 MiB each. */
export function copyConfig(root: string, to: string): string[] {
  const copied: string[] = [];
  const walk = (dir: string) => {
    let names: string[] = [];
    try { names = readdirSync(join(root, dir)); } catch { return; }
    for (const n of names) {
      const rel = `${dir}/${n}`, st = lstatSync(join(root, rel));
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { walk(rel); continue; }
      if (!st.isFile() || st.size > 1 << 20 || !copyable(rel)) continue;
      mkdirSync(join(to, dir), { recursive: true });
      cpSync(join(root, rel), join(to, rel));
      copied.push(rel);
    }
  };
  for (const r of CONFIG_ROOTS) walk(r);
  return copied;
}

function snapshot(t: Target, dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o750 });
  if (t === "appliance-config") writeFileSync(join(dir, "FILES.txt"), `${copyConfig("", dir).join("\n")}\n`);
  if (t === "appliance-logs") writeFileSync(join(dir, "journal.txt"), sh("journalctl", ["-o", "short-iso", "--no-pager", "--since=-7d", "-u", "purser-*", "-u", "usbguard.service", "-u", "nftables.service", "-u", "chronyd.service", "-k", "-g", "purser-nft"]).replace(/(sk-ant-|github_pat_|gh[pousr]_)[A-Za-z0-9_-]+/g, "[redacted]"));
  if (t === "repo") {
    if (!existsSync(join(REPO, ".git"))) { writeFileSync(join(dir, "MISSING.txt"), `No repository checkout at ${REPO}: clone it there (read-only for this console).\n`); return; }
    const tar = join(dir, "..", "repo.tar");
    sh("git", ["-C", REPO, "archive", "--format=tar", "-o", tar, "HEAD"]);
    sh("tar", ["-xf", tar, "-C", dir]);
    rmSync(tar, { force: true });
  }
  if (t === "hosts") {
    const read = (p: string) => { try { return JSON.parse(readFileSync(p, "utf8")) as unknown; } catch { return null; } };
    const cloud = read("/var/lib/purser/fetch/cloud.json") as { cert?: unknown; host?: string } | null;
    writeFileSync(join(dir, "hosts.json"), `${JSON.stringify({ cloud: { host: cloud?.host ?? "", cert: cloud?.cert ?? null }, egress: read("/run/purser-egress/state.json"), link: read("/run/purser-notary/link.json") }, null, 2)}\n`);
  }
}

export async function runDefense(id: string): Promise<number> {
  const req = DefenseRequest.parse(JSON.parse(readFileSync(join(DEF, "requests", `${id}.json`), "utf8")));
  const claude = readFileSync("/etc/purser/claude.conf", "utf8");
  if (!/^DEFENSE=yes$/m.test(claude)) throw new Error("Security research (your own systems) is off");
  const config = parseConfig(readFileSync("/etc/purser/sandbox.conf", "utf8"));
  const loc = locationGuard(config, req.country, "yes");
  if (!loc.ok) throw new Error(loc.reason);
  const scope = makeScope(req.scope.targets, req.scope.hosts);
  const runDir = join(ROOT, "runs", id);
  mkdirSync(runDir, { recursive: true, mode: 0o750 });
  const op = new ChainLog(join(runDir, "operator.jsonl"));
  op.append("defense", "run.created", id, { targets: scope.targets, hosts: scope.hosts, model: req.model, country: loc.country });
  writeFileSync(join(runDir, "scope.json"), `${JSON.stringify(scope)}\n`);

  const sbxUid = Number(sh("id", ["-u", "purser-sbx"]).trim()), sbxGid = Number(sh("getent", ["group", "purser-sbx"]).split(":")[2]);
  const proxyUid = Number(sh("id", ["-u", "purser-sbx-proxy"]).trim());
  const jail = join(JAIL, id, "root");
  mkdirSync(join(jail, "run"), { recursive: true, mode: 0o770 });
  chownSync(join(jail, "run"), proxyUid, sbxGid);
  chownSync(runDir, proxyUid, sbxGid);
  for (const f of ["vmlinux", "rootfs.erofs"]) { writeFileSync(join(jail, f), ""); sh("mount", ["--bind", "-o", "ro", join(SBX, "vm", f), join(jail, f)]); }
  const task = join(runDir, "task");
  mkdirSync(task, { mode: 0o750 });
  writeFileSync(join(task, "mode"), "defense");
  writeFileSync(join(task, "model"), req.model);
  writeFileSync(join(task, "prompt.md"), defensePrompt(scope, req.question));
  sh("truncate", ["-s", "2G", join(jail, "scratch.ext4")]);
  sh("mkfs.ext4", ["-q", "-L", "work", "-d", task, join(jail, "scratch.ext4")]);
  chownSync(join(jail, "scratch.ext4"), sbxUid, sbxGid);
  const drives = [
    { drive_id: "rootfs", path_on_host: "/rootfs.erofs", is_root_device: true, is_read_only: true },
    { drive_id: "work", path_on_host: "/scratch.ext4", is_root_device: false, is_read_only: false },
  ];
  for (const t of scope.targets) {
    const dir = join(runDir, "scope", t), img = join(jail, `scope-${t}.ext4`), label = MOUNTS[t].split("/").pop()!;
    snapshot(t, dir);
    sh("truncate", ["-s", "4G", img]);
    sh("mkfs.ext4", ["-q", "-L", `scope-${label}`, "-d", dir, img]);
    chownSync(img, sbxUid, sbxGid);
    drives.push({ drive_id: `scope-${label}`, path_on_host: `/scope-${t}.ext4`, is_root_device: false, is_read_only: true });
  }
  writeFileSync(join(jail, "vm-config.json"), JSON.stringify({
    "boot-source": { kernel_image_path: "/vmlinux", boot_args: "console=ttyS0 reboot=k panic=1 pci=off ro init=/usr/lib/purser-vm/init" },
    drives, "machine-config": { vcpu_count: config.vcpus, mem_size_mib: config.memoryMib, smt: false }, vsock: { guest_cid: 3, uds_path: "/run/v.sock" }, "network-interfaces": [],
  }));
  mkdirSync("/run/purser-sandbox/env", { recursive: true, mode: 0o750 });
  writeFileSync(`/run/purser-sandbox/env/${id}.env`, `SBX_UID=${sbxUid}\nSBX_GID=${sbxGid}\nPURSER_SANDBOX_MODE=defense\n`);

  // The stream is recorded; the broker says no to everything (this console only reads).
  const vmLog = new ChainLog(join(runDir, "vm.jsonl"));
  let text = "";
  const stream = createNetServer((sock) => { let buf = ""; sock.setEncoding("utf8"); sock.on("data", (c: string) => { buf += c; let i: number; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); text += `${line}\n`; let v: unknown = line; try { v = JSON.parse(line); } catch { /* text */ } vmLog.append("vm", "vm.stream", id, v as never); } }); });
  const broker = createServer((_req, res) => { op.append("defense", "tool.denied", null, { reason: "the Defense console only reads" }); const b = JSON.stringify({ decision: "deny", by: "defense", reason: "read-only console" }); res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(b) }); res.end(b); });
  for (const [srv, port] of [[stream, 8444], [broker, 8445]] as const) { const p = join(jail, `run/v.sock_${port}`); srv.listen(p, () => { chownSync(p, 0, sbxGid); }); }

  sh("systemctl", ["start", `purser-sandbox-proxy@${id}.service`]);
  sh("systemctl", ["start", `purser-sandbox-vm@${id}.service`]);
  const began = Date.now();
  while (Date.now() - began < MAX_SECONDS * 1000) {
    await new Promise((r) => setTimeout(r, 2000));
    let active = "inactive"; try { active = sh("systemctl", ["is-active", `purser-sandbox-vm@${id}.service`]).trim(); } catch { /* stopped */ }
    if (active !== "active" && active !== "activating") break;
  }
  if (Date.now() - began >= MAX_SECONDS * 1000) killAll();
  try { sh("systemctl", ["stop", `purser-sandbox-proxy@${id}.service`]); } catch { /* already stopped */ }
  stream.close(); broker.close();
  for (const f of ["vmlinux", "rootfs.erofs"]) { try { sh("umount", [join(jail, f)]); } catch { /* not mounted */ } }
  rmSync(join(JAIL, id), { recursive: true, force: true });
  const findings = extractFindings(text, id, scope, new Date().toISOString());
  mkdirSync(DEF, { recursive: true });
  for (const f of findings) appendFileSync(join(DEF, "findings.jsonl"), `${JSON.stringify(f)}\n`, { mode: 0o640 });
  op.append("defense", "run.end", id, { findings: findings.length, seconds: Math.round((Date.now() - began) / 1000) });
  return 0;
}

if (process.argv[1]?.endsWith("purser-sandbox-defense-run.mjs")) {
  const id = process.argv[2] ?? "";
  runDefense(id).then((c) => { process.exitCode = c; }, (e: unknown) => { process.stderr.write(`purser-defense: ${(e as Error).message}\n`); process.exitCode = 2; });
}
