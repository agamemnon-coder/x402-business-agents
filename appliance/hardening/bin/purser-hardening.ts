// purser-hardening: the device-side programs of appliance/hardening (bundled by appliance/hardening/scripts/prepare.sh
// into purser-hardening.cjs; /usr/libexec/purser/purser-hardening runs it under node --jitless).
//
//   apply                      every boot: the hardening files from /etc/purser/settings/hardening.json
//   auto-reboot                every 5 minutes: reboot after AUTO_REBOOT_HOURS locked (GrapheneOS's auto reboot)
//   appnet-sync                put the denied apps' cgroups in the nftables sets (per-app network permission)
//   freshness <dir> [--status-only]    TUF-style timestamp check of a release directory (purser-update-verify)
//   timestamp-sign ...         release side, offline: make timestamp.json (see usage)
//   dispvm-convert <hex name>  convert one file from the DispVM inbox (purser-dispvm-convert@.service)
//   invoice-text <file>        an invoice PDF's text for Purser's reader, read ONLY through the DispVM (src/ap/pdfText.ts
//                              with the DispVM reader installed by usePdfReader; never parsed in this process)
//   backup                     the encrypted backup (purser-backup.service)
//   attest-evidence ...        the laptop's attestation evidence from tpm2_quote's files (purser-attest)
//   triage <text>              ask the local model (advice only)
//   elf-check [--need pie,full_relro,nx_stack,cet,fortified] <file>...   each binary's hardening (P06-011, src/elf.ts);
//                              exits 1 when one lacks what --need asks
//   kernel-config <config> [--cmdline <file>]   the kernel's build options against KSPP's (P06-013, src/kernelConfig.ts),
//                              with /proc/cmdline (or the file) as what makes up for an option; exits 1 on a gap
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parsePublicKey, parseSecretKey } from "../../../scripts/appliance-pq-sign.js";
import { parsePublicKeyFile } from "../../../src/crypto/pqenc/keys.js";
import { canonical, Settings, defaults as mainDefaults } from "../../shell/src/settings.js";
import { BACKUP, newPassword, plan, wrapPassword } from "../src/backup.js";
import { convert, deviceBoot, DISPVM } from "../src/dispvm.js";
import { installDispvmPdfReader } from "../src/dispvmPdfReader.js";
import { pdfText } from "../../../src/ap/pdfText.js";
import { appnetCommands, appnetPlan, appnetRuleset, autoReboot, parseSessions, type RebootState } from "../src/graphene.js";
import { triage } from "../src/npu.js";
import { checkPasskeydConf, PASSKEYD, passkeydConf, passkeydPam } from "../src/platformPasskey.js";
import { compare } from "../src/rebuild.js";
import { elfHardening, hardeningGaps, type HardeningNeed } from "../src/elf.js";
import { reviewKernelConfig } from "../src/kernelConfig.js";
import { signRescue, verifyRescue } from "../src/rescue.js";
import { verifyLostNotice } from "../../../src/notary/revocation.js";
import type { PasskeyRow } from "../../../src/passkey/ledger.js";
import { hardening } from "../src/service.js";
import { HPATHS } from "../src/settings.js";
import { checkFreshness, FILE, signTimestamp, TPATHS, Trusted, type Keys, type Signed } from "../src/tuf.js";
import { newHybridKeys, publicOf, type HybridKeys, type PublicHybrid } from "../../shell/src/admin.js";

const run = (cmd: string[], input?: string) => { const r = spawnSync(cmd[0]!, cmd.slice(1), { input, encoding: "utf8", timeout: 120_000, maxBuffer: 8 << 20 }); return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; };
const log = (e: Record<string, unknown>) => process.stdout.write(`PURSER_HARDENING_EVENT=${JSON.stringify(e)}\n`);
const text = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
/** The part file is always a new one ("wx"): root also writes in folders of less trusted users, who could put a link there. */
const writeAtomic = (p: string, s: string | Buffer, mode = 0o644) => { mkdirSync(dirname(p), { recursive: true }); rmSync(`${p}.part`, { force: true }); writeFileSync(`${p}.part`, s, { mode, flag: "wx" }); renameSync(`${p}.part`, p); };
const conf = (p: string) => new Map((text(p) ?? "").split("\n").map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => [m[1]!, m[2]!] as const));
const loadMain = (): Settings => { const r = Settings.safeParse((() => { try { return JSON.parse(text("/etc/purser/settings/settings.json") ?? ""); } catch { return null; } })()); return r.success ? r.data : mainDefaults(); };

function flag(args: string[], name: string): string | undefined { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; }

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case "apply": {
      hardening({ p: (x) => x, run, now: Date.now, log, load: loadMain, authorize: () => ({ ok: false, code: "refused", message: "not here" }), operatorPinRecord: () => "" }).applyAll();
      writeAtomic("/run/purser-hardening/appnet.nft", appnetRuleset());
      run(["nft", "-f", "/run/purser-hardening/appnet.nft"]);
      return 0;
    }
    case "auto-reboot": {
      const hours = Number(conf(HPATHS.conf).get("AUTO_REBOOT_HOURS") ?? 18);
      const statePath = "/run/purser-hardening/auto-reboot.json";
      let state: RebootState = { locked_since: null };
      try { state = JSON.parse(text(statePath) ?? "") as RebootState; } catch { /* first pass since boot */ }
      const sessions = parseSessions(run(["loginctl", "list-sessions", "-o", "json"]).stdout, (id) => run(["loginctl", "show-session", id, "-p", "Class", "-p", "Active", "-p", "LockedHint"]).stdout);
      const installing = run(["systemctl", "is-active", "--quiet", "purser-update-install@*.service"]).status === 0;
      const uptime = Number((text("/proc/uptime") ?? "0").split(" ")[0]);
      const v = autoReboot({ hours: Number.isFinite(hours) ? hours : 18, now: Date.now(), sessions, state, installing, uptimeSeconds: uptime });
      writeAtomic(statePath, JSON.stringify(v.state));
      if (v.reboot) { log({ event: "hardening.auto_reboot", why: v.why }); run(["systemctl", "reboot"]); }
      return 0;
    }
    case "appnet-sync": {
      const lockdown = existsSync(HPATHS.lockdownConf);
      const denied = new Set((text(HPATHS.appnet) ?? "").split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#")));
      const scopes: string[] = [];
      const walk = (rel: string, depth: number) => {
        if (depth > 7) return;
        let entries: string[];
        try { entries = readdirSync(join("/sys/fs/cgroup", rel), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return; }
        for (const e of entries) { const r = rel ? `${rel}/${e}` : e; if (/^app-flatpak-.+\.scope$/.test(e)) scopes.push(r); else walk(r, depth + 1); }
      };
      walk("user.slice", 1);
      const all = lockdown ? new Set(scopes.map((s) => /app-flatpak-(.+)-\d+\.scope$/.exec(s)?.[1] ?? "")) : denied;
      for (const c of appnetCommands(appnetPlan(scopes, all))) run(c);
      return 0;
    }
    case "freshness": {
      const dir = args[0];
      if (!dir) { process.stderr.write("usage: purser-hardening freshness <release dir> [--status-only]\n"); return 2; }
      const statusOnly = args.includes("--status-only"), root = flag(args, "--root") ?? ""; // --root: the tests' image
      // No record is a first update. One that is there and can not be read is not: it would let an older timestamp in.
      let trusted: Trusted | null = null;
      if (existsSync(root + TPATHS.trusted)) try { trusted = Trusted.parse(JSON.parse(readFileSync(root + TPATHS.trusted, "utf8"))); }
      catch { process.stderr.write(`purser-update: REFUSED: this machine's record of the last timestamp is damaged (${TPATHS.trusted}). Remove it by hand only if you know why it is\n`); return 1; }
      let keys: Keys;
      try { keys = { slhPublicKey: parsePublicKey(readFileSync(root + TPATHS.releaseKey, "utf8")), timestampKeys: JSON.parse(readFileSync(root + TPATHS.timestampKeys, "utf8")) as PublicHybrid[] }; }
      catch (e) { process.stderr.write(`purser-update: REFUSED: a key in this image could not be read: ${(e as Error).message.slice(0, 200)}\n`); return 1; }
      const sums = existsSync(join(dir, "SHA256SUMS")) ? readFileSync(join(dir, "SHA256SUMS")) : null;
      const f = checkFreshness(text(join(dir, FILE)), sums, keys, trusted, new Date());
      try { writeAtomic(root + TPATHS.freshness, `${JSON.stringify({ checked_at: new Date().toISOString(), ...(f.ok ? { ok: true, version: f.version, expires: f.expires, release: f.release, days_left: f.days_left } : f) })}\n`); } catch { /* the status file is a convenience */ }
      if (!f.ok) { process.stderr.write(`purser-update: REFUSED: ${f.reason}\n`); return 1; }
      if (!statusOnly) writeAtomic(root + TPATHS.trusted, `${JSON.stringify(f.trusted)}\n`, 0o644);
      process.stderr.write(`ok    timestamp v${f.version} for ${f.release}, valid until ${f.expires} (${f.days_left} days)\n`);
      return 0;
    }
    case "timestamp-sign": {
      const sumsPath = flag(args, "--sums"), out = flag(args, "--out"), slhFile = flag(args, "--slh-secret-file"), hybFile = flag(args, "--hybrid-keys-file");
      const version = Number(flag(args, "--version")), days = Number(flag(args, "--expires-days") ?? 14);
      if (!sumsPath || !out || !slhFile || !hybFile || !Number.isInteger(version) || !(days >= 1 && days <= 31)) {
        process.stderr.write("usage: purser-hardening timestamp-sign --sums SHA256SUMS --version N [--expires-days 1-31] [--channel stable] --slh-secret-file F --hybrid-keys-file F [--expect-key <pinned public keys>] --out timestamp.json\n");
        return 2;
      }
      const sums = readFileSync(sumsPath);
      const rel = /^[0-9a-f]{64} {2}purser-appliance_([0-9.]+)\.image\.json$/m.exec(sums.toString("utf8"))?.[1];
      if (!rel) { process.stderr.write("SHA256SUMS names no image manifest\n"); return 1; }
      const signed: Signed = { _type: "timestamp", spec: "purser.tuf-timestamp/v1", version, expires: new Date(Date.now() + days * 86400_000).toISOString().replace(/\.\d+Z$/, "Z"),
        release: { version: rel, channel: flag(args, "--channel") === "candidate" ? "candidate" : "stable" },
        meta: { SHA256SUMS: { sha256: (await import("node:crypto")).createHash("sha256").update(sums).digest("hex"), length: sums.length } } };
      const hybrid = JSON.parse(readFileSync(hybFile, "utf8")) as HybridKeys, expect = flag(args, "--expect-key");
      if (expect && !(JSON.parse(readFileSync(expect, "utf8")) as PublicHybrid[]).some((k) => canonical(k) === canonical(publicOf(hybrid)))) { process.stderr.write(`REFUSED: the timestamp key is not the one in ${expect}\n`); return 1; }
      const t = signTimestamp(signed, parseSecretKey(readFileSync(slhFile, "utf8")), hybrid);
      writeAtomic(out, `${JSON.stringify(t, null, 2)}\n`);
      return 0;
    }
    case "timestamp-keygen": {
      // The timestamp role's key pair (Ed25519 + ML-DSA-65), on the owner's offline machine; the secret file stays there.
      const sec = flag(args, "--secret-out"), pub = flag(args, "--public-out");
      if (!sec || !pub || existsSync(sec)) { process.stderr.write("usage: purser-hardening timestamp-keygen --secret-out <new file> --public-out <file>\n"); return 2; }
      const k = newHybridKeys();
      writeAtomic(sec, `${JSON.stringify(k)}\n`, 0o600);
      writeAtomic(pub, `${JSON.stringify([publicOf(k)], null, 2)}\n`);
      return 0;
    }
    case "dispvm-convert": {
      const name = Buffer.from(args[0] ?? "", "hex").toString("utf8");
      if (!/^[A-Za-z0-9._ -]{1,120}$/.test(name)) return 2;
      const src = join(DISPVM.inboxes[0], name);
      const r = convert(src, { run, bootAndWait: deviceBoot(run), now: Date.now, log });
      rmSync(src, { force: true });
      if (!r.ok) { log({ event: "dispvm.failed", code: r.code }); return 1; }
      const base = join(DISPVM.outbox, `${name.replace(/\.[A-Za-z0-9]+$/, "")}.${r.id}`);
      writeAtomic(`${base}.safe.pdf`, r.pdf, 0o640);
      writeAtomic(`${base}.txt`, r.text, 0o640);
      r.pngs.forEach((png, i) => writeAtomic(`${base}.page-${i + 1}.png`, png, 0o640));
      return 0;
    }
    case "invoice-text": {
      // The appliance's invoice reading: the DispVM reader is installed before any PDF is read, so pdfText never falls
      // back to parsing in this process; a refusal of the DispVM is an error, and nothing is printed.
      installDispvmPdfReader({ run, bootAndWait: deviceBoot(run), now: Date.now, log });
      const file = args[0] ?? "";
      if (!file || !existsSync(file)) { process.stderr.write("usage: purser-hardening invoice-text <file.pdf>\n"); return 2; }
      try {
        const r = await pdfText(readFileSync(file));
        process.stdout.write(`${JSON.stringify({ pages: r.pages, text: r.text })}\n`);
        return 0;
      } catch (e) { log({ event: "invoice_text.refused", reason: String((e as Error).message).slice(0, 200) }); return 1; }
    }
    case "backup": {
      const credDir = process.env.CREDENTIALS_DIRECTORY ?? "";
      if (!credDir || !existsSync(join(credDir, "purser-backup.password"))) { log({ event: "backup.refused", reason: "no sealed backup password (purser-backup --init)" }); return 1; }
      if (!existsSync(BACKUP.target)) { log({ event: "backup.refused", reason: "the backup stick is not mounted" }); return 1; }
      const exec = (op: Parameters<typeof plan>[0]) => { const p = plan(op, credDir); const r = spawnSync(p.argv[0]!, p.argv.slice(1), { env: { ...process.env, ...p.env }, encoding: "utf8", timeout: 6 * 3600_000 }); return r.status; };
      if (!existsSync(join(BACKUP.repo, "config")) && exec("init") !== 0) return 1;
      if (!existsSync(BACKUP.wrapped) && existsSync(BACKUP.recipient)) writeAtomic(BACKUP.wrapped, Buffer.from(wrapPassword(readFileSync(join(credDir, "purser-backup.password"), "utf8").trim(), parsePublicKeyFile(readFileSync(BACKUP.recipient, "utf8")))), 0o600);
      const status = exec("backup");
      if (status === 0) exec("forget");
      writeAtomic("/var/lib/purser/backup/last.json", `${JSON.stringify({ at: new Date().toISOString(), ok: status === 0, wrapped_key: existsSync(BACKUP.wrapped) })}\n`);
      return status === 0 ? 0 : 1;
    }
    case "backup-password": {
      // purser-backup --init: a new password into the TPM-sealed credential (stdout goes to systemd-creds encrypt only).
      process.stdout.write(`${newPassword()}\n`);
      return 0;
    }
    case "attest-evidence": {
      const sel = (flag(args, "--pcrs-list") ?? "").split(",").map(Number).sort((a, b) => a - b);
      const vals = readFileSync(flag(args, "--pcrs") ?? "");
      const pcrs: Record<string, string> = {};
      sel.forEach((p, i) => { pcrs[String(p)] = vals.subarray(i * 32, (i + 1) * 32).toString("hex"); });
      const ima = flag(args, "--ima");
      process.stdout.write(`${JSON.stringify({ ak_public: readFileSync(flag(args, "--ak") ?? "").toString("base64"), attest: readFileSync(flag(args, "--attest") ?? "").toString("base64"), signature: readFileSync(flag(args, "--sig") ?? "").toString("base64"), pcrs, ...(ima ? { ima: readFileSync(ima, "utf8") } : {}) })}\n`);
      return 0;
    }
    case "lost-check": {
      // A device-lost report that reached this laptop over its N2 link (src/notary/revocation.ts): verified with the
      // owner's pinned passkeys; if it is genuine and about this laptop, the sealed vault keys are wiped.
      const notice = (() => { try { return JSON.parse(text("/run/purser-notary/lost.json") ?? "") as { report?: unknown; assertion?: unknown; nonce?: unknown }; } catch { return null; } })();
      if (!notice) return 0;
      const owners = (() => { try { return JSON.parse(text("/etc/purser/owner-passkeys.json") ?? "[]") as PasskeyRow[]; } catch { return []; } })();
      const device = (text("/etc/hostname") ?? "").trim();
      const v = verifyLostNotice(notice.report, notice.assertion as never, owners, device, notice.nonce);
      log({ event: "lost.notice", verified: v.ok, ...(v.ok ? { report_sha256: v.report_sha256 } : { reason: v.reason }) });
      if (!v.ok) return 1;
      writeAtomic("/var/lib/purser/lost.json", `${JSON.stringify({ at: new Date().toISOString(), report_sha256: v.report_sha256 })}\n`, 0o600);
      if ((notice.report as { wipe?: boolean }).wipe) run(["/usr/libexec/purser/purser-lost-wipe"]);
      return 0;
    }
    case "rescue-sign": case "rescue-verify": {
      const sums = readFileSync(flag(args, "--sums") ?? "SHA256SUMS");
      if (cmd === "rescue-sign") { writeAtomic(`${flag(args, "--sums") ?? "SHA256SUMS"}.rescue.sig`, signRescue(sums, parseSecretKey(readFileSync(flag(args, "--slh-secret-file") ?? "", "utf8")))); return 0; }
      const v = verifyRescue(sums, readFileSync(flag(args, "--sig") ?? "", "utf8"), parsePublicKey(readFileSync(flag(args, "--key") ?? "", "utf8")));
      process.stderr.write(`${v.ok ? `OK: ${v.summary}` : `REFUSED: ${v.reason}`}\n`);
      return v.ok ? 0 : 1;
    }
    case "elf-check": {
      const needArg = flag(args, "--need");
      const need = (needArg ?? "").split(",").filter(Boolean) as HardeningNeed[];
      const files = args.filter((a, i) => a !== "--need" && args[i - 1] !== "--need");
      let bad = 0;
      for (const f of files) {
        try {
          const h = elfHardening(readFileSync(f));
          const gaps = hardeningGaps(h, need);
          if (gaps.length) bad++;
          process.stdout.write(`${JSON.stringify({ file: f, ...h, gaps })}\n`);
        } catch (e) { bad++; process.stdout.write(`${JSON.stringify({ file: f, error: (e as Error).message })}\n`); }
      }
      return bad ? 1 : 0;
    }
    case "kernel-config": {
      const cmdFile = flag(args, "--cmdline") ?? "/proc/cmdline";
      const r = reviewKernelConfig(readFileSync(args[0] ?? "", "utf8"), (text(cmdFile) ?? "").trim().split(/\s+/).filter(Boolean));
      process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
      return r.gaps ? 1 : 0;
    }
    case "rebuild-compare": {
      const c = compare(readFileSync(flag(args, "--published") ?? "", "utf8"), readFileSync(flag(args, "--rebuilt") ?? "", "utf8"));
      process.stdout.write(`${JSON.stringify(c, null, 2)}\n`);
      return c.reproduced ? 0 : 1;
    }
    case "passkeyd-conf": {
      // First boot of the platform-passkeys profile: the configuration for this person (uid), TPM only, PIN or finger.
      const uid = Number(args[0]);
      const reader = run(["fprintd-list", "--help"]).status !== null && existsSync("/sys/class/fprint") ;
      const enrolled = reader && run(["fprintd-list", String(args[1] ?? "")]).stdout.includes("Fingerprints for user");
      writeAtomic(PASSKEYD.conf, passkeydConf({ guiUid: uid, fingerprintReader: reader, fingerprintEnrolled: enrolled }));
      writeAtomic(PASSKEYD.pam, passkeydPam({ guiUid: uid, fingerprintReader: reader, fingerprintEnrolled: enrolled }));
      return 0;
    }
    case "passkeyd-check": {
      const bad = checkPasskeydConf(text(PASSKEYD.conf) ?? "");
      for (const b of bad) process.stderr.write(`passkeyd: REFUSED: ${b}\n`);
      return bad.length ? 1 : 0;
    }
    case "triage": {
      process.stdout.write(`${JSON.stringify(await triage(args.join(" ")))}\n`);
      return 0;
    }
    default:
      process.stderr.write("usage: purser-hardening apply | auto-reboot | appnet-sync | freshness <dir> | timestamp-sign ... | dispvm-convert <hex> | backup | attest-evidence ... | triage <text>\n");
      return 2;
  }
}

if (process.argv[1] && /purser-hardening(\.ts|\.cjs)?$/.test(process.argv[1])) void main().then((c) => { process.exitCode = c; });
