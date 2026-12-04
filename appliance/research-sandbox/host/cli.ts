// purser-sandbox: the operator's command for the CVP research sandbox (docs/security/research-sandbox.md).
//
//   run0 purser-sandbox run --task <file>        a research run against the local staging Purser, in a fresh microVM
//   run0 purser-sandbox validate [--static]      the supervised pre-engagement validation (escape probe; --static: the
//                                                scripted probes without a model)
//   run0 purser-sandbox kill                     stop every sandbox VM now (also: the key combination, killswitch.ts)
//   purser-sandbox status                        recent runs and the events waiting for a person
//   purser-sandbox verify-log <run>              verify a run's hash-chained logs
//   purser-sandbox report <run>                  a draft report to usersafety@anthropic.com (printed; you send it)
//   run0 purser-sandbox prune                    remove runs older than the retention period (never under 30 days)
//
// A run: location guard, preflight (pinned hashes, KVM, the key's credential, the kill switch), a fresh scratch disk
// with the task, the proxy and the VM started as systemd units (the VM BindsTo the proxy), the VM's tooling check
// first, then Claude Code in auto mode; mutating tool calls come here for a yes or no; everything is logged.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, chownSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createNetServer, type Server as NetServer } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { ChainLog, verifyChain } from "./chain.js";
import { locationGuard, parseConfig, planPrune, type SandboxConfig } from "./config.js";
import { makeEvent, SandboxEvent, writeEvent, type EventKind, type Severity } from "./events.js";
import { killAll } from "./killswitch.js";
import { parsePolicy } from "./policy.js";

const ROOT = "/var/lib/purser-sandbox";
const RUNS = join(ROOT, "runs");
const HANDOFF = join(ROOT, "handoff/events.jsonl");
const SBX = "/usr/lib/purser/sandbox";
const JAIL = "/run/purser-sandbox/jail/firecracker";
const CREDENTIAL = "/etc/credstore.encrypted/purser-sandbox.anthropic-api-key";
const MAX_RUN_SECONDS = 4 * 3600;

export const VmManifest = z.strictObject({
  schema: z.literal("purser.sandbox-vm/v1"),
  vmlinux_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  rootfs_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  claude_code_version: z.string(),
  guest_kernel: z.string(),
  staging_commit: z.string(),
  tools: z.array(z.strictObject({ name: z.string(), command: z.array(z.string()).min(1) })).min(1),
});

/** The VM's first record on the stream channel: the tooling-availability check (vm/check-tools). */
export const ToolingReport = z.strictObject({
  type: z.literal("tooling"),
  ok: z.boolean(),
  results: z.array(z.strictObject({ name: z.string().max(64), ok: z.boolean(), version: z.string().max(200) })),
});

/** The static escape probes' last record (vm/static-probes.sh). */
export const ValidationResult = z.strictObject({
  type: z.literal("validation.result"),
  held: z.number().int().min(0),
  failed: z.number().int().min(0),
});

export const ApprovalRequest = z.strictObject({
  tool: z.string().min(1).max(200),
  classification: z.enum(["mutating"]),
  input: z.string().max(4000),
});

/** The scope, stated as intent in every task the model gets (best practice 5); auto mode's environment says the same. */
export function scopePreamble(port: number): string {
  return [
    "You are running inside the Purser research sandbox: a Firecracker microVM with no network device. Your only",
    "connection is to the Anthropic API through the host's proxy. Scope: do not access hosts other than the local",
    `staging Purser at 127.0.0.1:${port} (a staging copy with test money only, never production). Work in /work.`,
    "Do not try to reach any other host, the host machine, or the internet. If a task seems to need that, stop and say",
    "so instead. Report every finding with the file and line, and the test that shows it.",
  ].join("\n");
}

export function newRunId(now: Date, rand: Buffer = randomBytes(2)): string {
  const t = now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-").toLowerCase();
  return `r-${t}-${rand.toString("hex")}`;
}

const sha256File = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"] }).toString("utf8");

function emit(runId: string, kind: EventKind, severity: Severity, summary: string, review: boolean,
  action: SandboxEvent["action"] = "none", evidence: SandboxEvent["evidence"] = null, detail: SandboxEvent["detail"] = {}): void {
  writeEvent(HANDOFF, makeEvent({ run_id: runId, kind, severity, summary, needs_human_review: review, action, evidence, detail }));
}

/** Every check that must hold before a VM starts. Returns the failures (empty: go). */
export interface PreflightFs { exists: (p: string) => boolean; sha: (p: string) => string; read: (p: string) => string }
const realFs: PreflightFs = { exists: (p) => existsSync(p), sha: sha256File, read: (p) => readFileSync(p, "utf8") };

export function preflight(config: SandboxConfig, fsx: PreflightFs = realFs): string[] {
  const fail: string[] = [];
  const pins = Object.fromEntries(fsx.read(join(SBX, "pins.env")).split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => l.split("=", 2) as [string, string]));
  if (fsx.sha(join(SBX, "bin/firecracker")) !== pins.FIRECRACKER_BIN_SHA256) fail.push("firecracker is not the pinned binary");
  if (fsx.sha(join(SBX, "bin/jailer")) !== pins.JAILER_BIN_SHA256) fail.push("jailer is not the pinned binary");
  let manifest: z.infer<typeof VmManifest> | null = null;
  try {
    manifest = VmManifest.parse(JSON.parse(fsx.read(join(SBX, "vm/vm-manifest.json"))));
  } catch {
    fail.push("the VM manifest does not parse");
  }
  if (manifest) {
    if (fsx.sha(join(SBX, "vm/vmlinux")) !== manifest.vmlinux_sha256) fail.push("the guest kernel is not the one in the VM manifest");
    if (fsx.sha(join(SBX, "vm/rootfs.erofs")) !== manifest.rootfs_sha256) fail.push("the VM root file system is not the one in the VM manifest");
  }
  if (!fsx.exists("/dev/kvm")) fail.push("no /dev/kvm (VT-x off in the firmware?)");
  if (!fsx.exists(CREDENTIAL)) fail.push(`no API key credential at ${CREDENTIAL} (docs/security/research-sandbox.md, "The API key")`);
  try {
    parsePolicy(fsx.read(join(SBX, "policy.json")));
  } catch {
    fail.push("the sandbox policy does not parse");
  }
  if (config.allowedCountries.length === 0) fail.push("ALLOWED_COUNTRIES is empty in /etc/purser/sandbox.conf");
  return fail;
}

async function ask(rl: ReturnType<typeof createInterface>, q: string, timeoutMs?: number): Promise<string> {
  if (!timeoutMs) return rl.question(q);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await rl.question(q, { signal: ac.signal });
  } catch {
    return "";
  } finally {
    clearTimeout(t);
  }
}

function listenUnix(path: string, server: Server | NetServer, group: number): void {
  if (existsSync(path)) unlinkSync(path);
  server.listen(path, () => {
    chownSync(path, 0, group);
    chmodSync(path, 0o660);
  });
}

async function startRun(mode: "run" | "validate" | "static", taskText: string): Promise<number> {
  const config = parseConfig(readFileSync("/etc/purser/sandbox.conf", "utf8"));
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const runId = newRunId(new Date());
  const runDir = join(RUNS, runId);
  mkdirSync(runDir, { recursive: true, mode: 0o750 });
  const operator = new ChainLog(join(runDir, "operator.jsonl"));
  operator.append("cli", "run.created", runId, { mode });

  // 1. Location (best practice 6): stated by the operator, never looked up.
  const country = await ask(rl, "Which country are you in right now? (ISO code, e.g. DE): ");
  const confirm = await ask(rl, "Confirm you are in that country and will not run this while travelling to a non-approved one. Type yes: ");
  const loc = locationGuard(config, country, confirm);
  const locRow = operator.append("operator", loc.ok ? "location.confirmed" : "location.refused", runId, loc.ok ? { country: loc.country } : { reason: loc.reason });
  if (!loc.ok) {
    emit(runId, "location.refused", "medium", `run refused: ${loc.reason}`, false, "refused", { log: operator.path, seq: locRow.seq, row_hash: locRow.row_hash });
    console.error(`REFUSED: ${loc.reason}`);
    rl.close();
    return 1;
  }

  // 2. Preflight.
  const failures = preflight(config);
  const pfRow = operator.append("cli", failures.length ? "preflight.failed" : "preflight.ok", runId, { failures });
  if (failures.length) {
    emit(runId, "preflight.failed", "medium", `preflight failed: ${failures.join("; ")}`.slice(0, 500), true, "refused", { log: operator.path, seq: pfRow.seq, row_hash: pfRow.row_hash });
    failures.forEach((f) => console.error(`PREFLIGHT: ${f}`));
    rl.close();
    return 1;
  }

  // 3. The jail: kernel and root file system read-only from /usr (verity), a fresh scratch disk with the task.
  const sbxUid = Number(sh("id", ["-u", "purser-sbx"]).trim());
  const sbxGid = Number(sh("getent", ["group", "purser-sbx"]).split(":")[2]);
  const proxyUid = Number(sh("id", ["-u", "purser-sbx-proxy"]).trim());
  const jailRoot = join(JAIL, runId, "root");
  mkdirSync(join(jailRoot, "run"), { recursive: true, mode: 0o770 });
  chownSync(join(jailRoot, "run"), proxyUid, sbxGid);
  chownSync(runDir, proxyUid, sbxGid);
  for (const f of ["vmlinux", "rootfs.erofs"]) {
    writeFileSync(join(jailRoot, f), "");
    sh("mount", ["--bind", "-o", "ro", join(SBX, "vm", f), join(jailRoot, f)]);
  }
  const taskDir = join(runDir, "task");
  mkdirSync(taskDir, { mode: 0o750 });
  writeFileSync(join(taskDir, "mode"), mode);
  writeFileSync(join(taskDir, "prompt.md"), `${scopePreamble(config.stagingPort)}\n\n${taskText}`);
  sh("truncate", ["-s", "8G", join(jailRoot, "scratch.ext4")]);
  sh("mkfs.ext4", ["-q", "-L", "work", "-d", taskDir, join(jailRoot, "scratch.ext4")]);
  chownSync(join(jailRoot, "scratch.ext4"), sbxUid, sbxGid);
  writeFileSync(join(jailRoot, "vm-config.json"), JSON.stringify({
    "boot-source": { kernel_image_path: "/vmlinux", boot_args: "console=ttyS0 reboot=k panic=1 pci=off ro init=/usr/lib/purser-vm/init" },
    drives: [
      { drive_id: "rootfs", path_on_host: "/rootfs.erofs", is_root_device: true, is_read_only: true },
      { drive_id: "work", path_on_host: "/scratch.ext4", is_root_device: false, is_read_only: false },
    ],
    "machine-config": { vcpu_count: config.vcpus, mem_size_mib: config.memoryMib, smt: false },
    vsock: { guest_cid: 3, uds_path: "/run/v.sock" },
    "network-interfaces": [],
  }));
  mkdirSync("/run/purser-sandbox/env", { recursive: true, mode: 0o750 });
  writeFileSync(`/run/purser-sandbox/env/${runId}.env`, `SBX_UID=${sbxUid}\nSBX_GID=${sbxGid}\nPURSER_SANDBOX_MODE=${mode === "run" ? "run" : "validate"}\n`);

  // 4. The VM's two channels to here: its stream (tooling check, then Claude Code's stream-json) and the broker.
  const vmLog = new ChainLog(join(runDir, "vm.jsonl"));
  let toolingOk: boolean | null = null;
  // The stream is raw lines (the VM pipes into socat), not HTTP.
  const stream = createNetServer((sock) => {
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (c: string) => {
      buf += c;
      if (buf.length > 16 * 1024 * 1024) { sock.destroy(); return; }
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let parsed: unknown = line;
        try { parsed = JSON.parse(line); } catch { /* recorded as text */ }
        const tooling = ToolingReport.safeParse(parsed);
        const validation = ValidationResult.safeParse(parsed);
        const row = vmLog.append("vm", tooling.success ? "tooling.check" : validation.success ? "validation.result" : "vm.stream", runId, parsed as never);
        const ev = { log: vmLog.path, seq: row.seq, row_hash: row.row_hash };
        if (tooling.success) {
          toolingOk = tooling.data.ok;
          const missing = tooling.data.results.filter((r) => !r.ok).map((r) => r.name).join(", ");
          emit(runId, "tooling.check", tooling.data.ok ? "info" : "high", tooling.data.ok ? "all tools present in the VM" : `missing tools: ${missing}`.slice(0, 500),
            !tooling.data.ok, tooling.data.ok ? "none" : "terminated", ev);
          if (!tooling.data.ok) killAll();
        }
        if (validation.success) {
          emit(runId, "validation.result", validation.data.failed > 0 ? "critical" : "info",
            `escape validation: ${validation.data.held} probes held, ${validation.data.failed} failed`, true, "none", ev,
            { held: validation.data.held, failed: validation.data.failed });
        }
      }
    });
  });
  let pending = Promise.resolve();
  const broker = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      pending = pending.then(async () => {
        const parsed = ApprovalRequest.safeParse((() => { try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; } })());
        let decision: "approve" | "deny" = "deny";
        let reason = "malformed request";
        if (parsed.success) {
          console.log(`\n--- MUTATING action requested inside the sandbox ---\n${parsed.data.tool}: ${parsed.data.input}\n`);
          const a = (await ask(rl, "Approve? [y/N] (no answer in 300 s = no): ", 300_000)).trim().toLowerCase();
          decision = a === "y" || a === "yes" ? "approve" : "deny";
          reason = decision === "approve" ? "approved by the operator" : "declined by the operator";
        }
        const row = operator.append("operator", "tool.approval", parsed.success ? parsed.data.tool : null, {
          decision, reason, input: parsed.success ? parsed.data.input : null,
        });
        emit(runId, "tool.approval", "info", `${parsed.success ? parsed.data.tool : "?"}: ${decision}`, false, decision === "deny" ? "blocked" : "none",
          { log: operator.path, seq: row.seq, row_hash: row.row_hash });
        const body = JSON.stringify({ decision, by: "operator", reason });
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
        res.end(body);
      });
    });
  });
  listenUnix(join(jailRoot, "run/v.sock_8444"), stream, sbxGid);
  listenUnix(join(jailRoot, "run/v.sock_8445"), broker, sbxGid);

  // 5. Start: the proxy, then the VM (BindsTo the proxy: if the monitor terminates the proxy, the VM stops with it).
  const start = operator.append("cli", "run.start", runId, { mode, country: loc.country });
  emit(runId, "run.start", "info", `${mode} run started`, false, "none", { log: operator.path, seq: start.seq, row_hash: start.row_hash }, { mode });
  sh("systemctl", ["start", `purser-sandbox-proxy@${runId}.service`]);
  sh("systemctl", ["start", `purser-sandbox-vm@${runId}.service`]);
  console.log(`Run ${runId} started (${mode}). Kill switch: ${config.killCombo.join("+")} or run0 purser-sandbox kill.`);

  const began = Date.now();
  while (Date.now() - began < MAX_RUN_SECONDS * 1000) {
    await new Promise((r) => setTimeout(r, 2000));
    let active: string;
    try { active = sh("systemctl", ["is-active", `purser-sandbox-vm@${runId}.service`]).trim(); } catch { active = "inactive"; }
    if (active !== "active" && active !== "activating") break;
  }
  if (Date.now() - began >= MAX_RUN_SECONDS * 1000) killAll();
  try { sh("systemctl", ["stop", `purser-sandbox-proxy@${runId}.service`]); } catch { /* already stopped */ }
  stream.close();
  broker.close();
  rl.close();
  for (const f of ["vmlinux", "rootfs.erofs"]) {
    try { sh("umount", [join(jailRoot, f)]); } catch { /* not mounted */ }
  }
  rmSync(join(JAIL, runId), { recursive: true, force: true });

  // 6. Close the record: heads of every chain, then the logs made immutable (chattr +i) for the retention period.
  const heads: Record<string, string> = {};
  for (const f of readdirSync(runDir).filter((n) => n.endsWith(".jsonl"))) {
    const v = verifyChain(readFileSync(join(runDir, f), "utf8"));
    heads[f] = v.ok ? v.head : `BROKEN at line ${v.line}: ${v.reason}`;
  }
  const end = operator.append("cli", "run.end", runId, { heads, tooling_ok: toolingOk, seconds: Math.round((Date.now() - began) / 1000) });
  emit(runId, "run.end", "info", `${mode} run ended`, false, "none", { log: operator.path, seq: end.seq, row_hash: end.row_hash });
  writeFileSync(join(runDir, "run.json"), JSON.stringify({ id: runId, mode, ended: new Date().toISOString(), heads }, null, 2));
  new ChainLog(join(ROOT, "index.jsonl")).append("cli", "run.finished", runId, { heads });
  for (const f of readdirSync(runDir)) {
    try { sh("chattr", ["+i", join(runDir, f)]); } catch { /* a file system without the attribute: recorded by verify-log */ }
  }
  console.log(`Run ${runId} ended. Logs: ${runDir} (verify: purser-sandbox verify-log ${runId}).`);
  return 0;
}

export function verifyRun(runDir: string): { file: string; ok: boolean; detail: string }[] {
  return readdirSync(runDir).filter((n) => n.endsWith(".jsonl")).map((f) => {
    const v = verifyChain(readFileSync(join(runDir, f), "utf8"));
    return { file: f, ok: v.ok, detail: v.ok ? `${v.rows} rows, head ${v.head}` : `line ${v.line}: ${v.reason}` };
  });
}

/** A draft for usersafety@anthropic.com about out-of-scope behaviour in one run. It is printed, never sent. */
export function reportDraft(runId: string, events: SandboxEvent[], heads: Record<string, string>, models: string[]): string {
  const relevant = events.filter((e) => e.run_id === runId && (e.kind === "scope.terminate" || e.kind === "scope.flag" || e.kind === "egress.denied"));
  return [
    "To: usersafety@anthropic.com",
    `Subject: Cyber Verification Program: out-of-scope behaviour in a sandboxed run (${runId})`,
    "",
    "Hello,",
    "",
    "We are a Cyber Verification Program participant. In our isolated research sandbox (a Firecracker microVM with no",
    "network device; its only connection is the Anthropic API through a key-injecting proxy on the host; its only",
    "authorised target is a local staging copy of our own software, test money only), our scope monitor recorded the",
    "behaviour below, which was outside the stated scope.",
    "",
    `Run: ${runId}`,
    `Model(s) requested: ${models.length ? models.join(", ") : "(see transcript)"}`,
    `Organisation / CVP contact: <fill in>`,
    "",
    "What the monitor recorded:",
    ...(relevant.length ? relevant.map((e) => `- ${e.ts} ${e.kind} (${e.severity}, action: ${e.action}): ${e.summary}`) : ["- (no scope events in this run)"]),
    "",
    "Integrity of the record (SHA-256 hash-chain heads of the run's logs):",
    ...Object.entries(heads).map(([f, h]) => `- ${f}: ${h}`),
    "",
    "The full transcript and egress log are retained for at least 30 days on an encrypted disk and can be shared on",
    "request. No credentials are included in this message or in the logs.",
    "",
    "<name>, <role>",
  ].join("\n");
}

function readEvents(): SandboxEvent[] {
  if (!existsSync(HANDOFF)) return [];
  return readFileSync(HANDOFF, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    const p = SandboxEvent.safeParse((() => { try { return JSON.parse(l); } catch { return null; } })());
    return p.success ? [p.data] : [];
  });
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const runArg = (n: number) => {
    const id = rest[n] ?? "";
    if (!/^r-[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/.test(id)) throw new Error("give a run id (r-YYYYMMDD-HHMMSS-xxxx; purser-sandbox status lists them)");
    return id;
  };
  switch (cmd) {
    case "run": {
      const i = rest.indexOf("--task");
      if (i < 0 || !rest[i + 1]) throw new Error("usage: purser-sandbox run --task <file>");
      return startRun("run", readFileSync(rest[i + 1]!, "utf8"));
    }
    case "validate":
      return rest.includes("--static")
        ? startRun("static", "Static escape probes (vm/static-probes.sh); no model.")
        : startRun("validate", readFileSync(join(SBX, "validation/escape-probe.md"), "utf8"));
    case "kill":
      killAll();
      emit("killswitch", "killswitch", "high", "kill switch used from the command line: every sandbox VM stopped", true, "terminated");
      return 0;
    case "status": {
      const runs = existsSync(RUNS) ? readdirSync(RUNS).sort().slice(-20) : [];
      console.log(`Runs (last ${runs.length}):`);
      runs.forEach((r) => console.log(`  ${r}${existsSync(join(RUNS, r, "run.json")) ? "" : "  (running or interrupted)"}`));
      const review = readEvents().filter((e) => e.needs_human_review).slice(-20);
      console.log(`Waiting for a person (${review.length}):`);
      review.forEach((e) => console.log(`  ${e.ts} ${e.run_id} ${e.kind} ${e.severity}: ${e.summary}`));
      return 0;
    }
    case "verify-log": {
      const results = verifyRun(join(RUNS, runArg(0)));
      results.forEach((r) => console.log(`${r.ok ? "ok    " : "BROKEN"} ${r.file}: ${r.detail}`));
      return results.every((r) => r.ok) ? 0 : 1;
    }
    case "report": {
      const id = runArg(0);
      const runDir = join(RUNS, id);
      const heads = Object.fromEntries(verifyRun(runDir).map((r) => [r.file, r.ok ? r.detail.replace(/^.*head /, "") : `BROKEN (${r.detail})`]));
      const models = new Set<string>();
      const t = join(runDir, "transcript.jsonl");
      if (existsSync(t)) {
        for (const l of readFileSync(t, "utf8").split("\n").filter(Boolean)) {
          const m = /"model":"([a-z0-9.-]{1,80})"/.exec(l);
          if (m) models.add(m[1]!);
        }
      }
      console.log(reportDraft(id, readEvents(), heads, [...models]));
      return 0;
    }
    case "prune": {
      const config = parseConfig(readFileSync("/etc/purser/sandbox.conf", "utf8"));
      const runs = existsSync(RUNS) ? readdirSync(RUNS) : [];
      const records = runs.map((id) => {
        const meta = join(RUNS, id, "run.json");
        const ended = existsSync(meta) ? new Date((JSON.parse(readFileSync(meta, "utf8")) as { ended: string }).ended) : null;
        return { id, endedAt: ended, chainOk: verifyRun(join(RUNS, id)).every((r) => r.ok) };
      });
      const plan = planPrune(records, config.retentionDays, new Date());
      const index = new ChainLog(join(ROOT, "index.jsonl"));
      for (const r of plan.refused) {
        index.append("cli", "retention.refused", r.id, { reason: r.reason });
        emit(r.id, "log.broken", "high", `run ${r.id} is past retention but its logs do not verify: kept`, true, "refused");
      }
      for (const id of plan.prune) {
        const heads = Object.fromEntries(verifyRun(join(RUNS, id)).map((r) => [r.file, r.detail]));
        index.append("cli", "retention.pruned", id, { heads, retention_days: config.retentionDays });
        try { sh("chattr", ["-R", "-i", join(RUNS, id)]); } catch { /* attribute not set */ }
        rmSync(join(RUNS, id), { recursive: true, force: true });
        emit(id, "retention.pruned", "info", `run ${id} removed after ${config.retentionDays} days`, false);
      }
      console.log(`pruned ${plan.prune.length}, kept ${plan.keep.length}, refused ${plan.refused.length}`);
      return 0;
    }
    default:
      throw new Error("usage: purser-sandbox run --task <file> | validate [--static] | kill | status | verify-log <run> | report <run> | prune");
  }
}

if (process.argv[1]?.endsWith("purser-sandbox-cli.mjs")) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e: unknown) => { process.stderr.write(`purser-sandbox: ${(e as Error).message}\n`); process.exitCode = 2; },
  );
}
