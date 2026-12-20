/**
 * The post-quantum status page (ROADMAP.md #372, #374; ROADMAP-AGENTS.md #432, #435, #446, #448, #461): what on this
 * machine is post-quantum now and what is not, each line from the machine's own configuration or a command's answer.
 * A line is green ("pq") only when what was read proves it; a line that cannot be read is "unknown", never assumed.
 * Some lines are classical by design and say so: the image's signature (sigstore, ECDSA P-256) and the web's
 * certificate chains. The page changes nothing.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { PQ_KEX } from "../../../ops/go-live/sshPq.js";
import type { VpnPq } from "./vpn.js";

export type PqLevel = "pq" | "partial" | "classical" | "off" | "unknown" | "bad";
export interface PqRow { id: string; area: string; label: string; level: PqLevel; state: string; detail: string; evidence: string[]; roadmap: string | null }

const isPq = (k: string) => (PQ_KEX as readonly string[]).includes(k);

// --- TLS: the system crypto policy -----------------------------------------------------------------------------------
/** The groups an OpenSSL back-end file lists, in order ("Groups = *X25519MLKEM768:*X25519:…"; * marks a key share). */
export function opensslGroups(backend: string | null): string[] | null {
  if (backend === null) return null;
  const m = /^\s*Groups\s*=\s*(.+)$/im.exec(backend);
  return m ? m[1]!.split(/[:/]/).map((g) => g.trim().replace(/^[*?]+/, "")).filter(Boolean) : null;
}
/** The group a .pmod puts first: the last "group = +X" line (each "+" prepends). */
export function pmodFirstGroup(pmod: string | null): string | null {
  if (pmod === null) return null;
  const plus = [...pmod.matchAll(/^\s*group\s*=\s*\+([A-Z0-9-]+)\s*$/gim)].map((m) => m[1]!);
  return plus.length ? plus[plus.length - 1]! : null;
}
export function tlsRow(i: { policy: string | null; pmod: string | null; backend: string | null }): PqRow {
  const pol = (i.policy ?? "").trim().split("\n")[0]!.trim(), sub = /^[A-Z0-9-]+(:[A-Z0-9-]+)*$/.test(pol) && pol.split(":").slice(1).includes("PURSER-PQ");
  const first = pmodFirstGroup(i.pmod), groups = opensslGroups(i.backend), hybridFirst = !!groups?.length && /MLKEM/i.test(groups[0]!);
  const ev = ["/etc/crypto-policies/config", "/etc/crypto-policies/policies/modules/PURSER-PQ.pmod", "/etc/crypto-policies/back-ends/opensslcnf.config"];
  const base = { id: "tls", area: "Transport", label: "System TLS (OpenSSL, GnuTLS, NSS)", evidence: ev, roadmap: "#432" };
  if (i.policy === null) return { ...base, level: "unknown", state: "Not readable", detail: "the system crypto policy could not be read" };
  if (groups && !groups.some((g) => /MLKEM/i.test(g))) return { ...base, level: "classical", state: "Classical only", detail: `the policy in force (${pol || "?"}) lists no ML-KEM hybrid group: TLS key exchange from this machine can be recorded now and opened later` };
  if (sub && first === "MLKEM768-X25519" && hybridFirst) return { ...base, level: "pq", state: "Hybrid first", detail: `policy ${pol}: X25519MLKEM768 offered first with its key share; classical groups stay after it for servers without ML-KEM` };
  if (hybridFirst) return { ...base, level: "partial", state: "Hybrid first, not pinned", detail: `the back-end offers ${groups![0]} first, but the policy (${pol || "?"}) does not carry PURSER-PQ, so a change of Fedora's default could move it` };
  if (sub && groups === null) return { ...base, level: "partial", state: "Set, not generated", detail: `policy ${pol} names PURSER-PQ but the OpenSSL back-end could not be read to confirm the order` };
  return { ...base, level: "partial", state: "ML-KEM after classical", detail: `ML-KEM hybrids are allowed but not first (first: ${groups?.[0] ?? "?"}): most servers will pick a classical group` };
}

// --- OpenSSH --------------------------------------------------------------------------------------------------------
/** sshd/ssh take the FIRST value read: the main file's lines in order, its Include expanded where it stands (sorted). */
export function firstKex(main: string | null, dropIns: [string, string][]): { kex: string[]; from: string } | null {
  const sorted = [...dropIns].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const scan = (text: string, from: string): { kex: string[]; from: string } | null | "stop" => {
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.replace(/#.*/, "").trim(); if (!l) continue;
      const [k = "", ...rest] = l.split(/\s+/), v = rest.join(" ").replace(/^=\s*/, "");
      if (/^(match|host)$/i.test(k) && !/^host\s+\*$/i.test(l)) return "stop";
      if (/^include$/i.test(k) && /(ssh|sshd)_config\.d\/\*\.conf$/.test(v)) { for (const [n, t] of sorted) { const r = scan(t, n); if (r) return r; } continue; }
      if (/^kexalgorithms$/i.test(k)) return { kex: v.split(",").map((x) => x.trim()).filter(Boolean), from };
    }
    return null;
  };
  if (main === null) { for (const [n, t] of sorted) { const r = scan(t, n); if (r === "stop") return null; if (r) return r; } return null; }
  const r = scan(main, "main");
  return r === "stop" ? null : r;
}
/** `ssh -G host` prints the client's effective configuration: "kexalgorithms a,b,c". */
export const kexFromSshG = (out: string): string[] | null => { const m = /^kexalgorithms\s+(\S+)$/m.exec(out); return m ? m[1]!.split(",") : null; };

function kexVerdict(kex: string[] | null, supported: string[] | null): { level: PqLevel; state: string; detail: string } {
  if (!kex || !kex.length) return { level: "classical", state: "OpenSSH's default", detail: "no KexAlgorithms line is in force: OpenSSH's default list also offers classical exchanges" };
  if (/^[+^-]/.test(kex[0]!)) return { level: "partial", state: "Edits the default", detail: `KexAlgorithms ${kex.join(",")} edits OpenSSH's default instead of replacing it` };
  const classical = kex.filter((k) => !isPq(k));
  if (!isPq(kex[0]!)) return { level: "classical", state: "Classical first", detail: `offered first: ${kex[0]}` };
  if (classical.length) return { level: "partial", state: "PQ first, classical fallback", detail: `${kex[0]} first; also offers ${classical.slice(0, 3).join(", ")}${classical.length > 3 ? "…" : ""}` };
  if (supported === null) return { level: "partial", state: "PQ only (OpenSSH not asked)", detail: `configured: ${kex.join(", ")}; the installed OpenSSH was not asked whether it has them (ssh -Q kex)` };
  if (!supported.includes(kex[0]!)) return { level: "bad", state: "Not supported here", detail: `${kex[0]} is configured but this OpenSSH does not have it: connections would fail` };
  return { level: "pq", state: "Hybrid PQ only", detail: `${kex.join(", ")}; a peer with neither is refused` };
}
export function sshClientRow(i: { sshG: string | null; supported: string[] | null; main: string | null; dropIns: [string, string][] }): PqRow {
  const g = i.sshG === null ? null : kexFromSshG(i.sshG), f = firstKex(i.main, i.dropIns);
  const kex = g ?? f?.kex ?? null, v = kexVerdict(kex, i.supported);
  return { id: "ssh-client", area: "Transport", label: "SSH client (ssh, scp, git over SSH)", ...v, detail: `${v.detail}${g ? " (ssh -G: in force)" : f ? ` (from ${f.from})` : ""}`, evidence: ["ssh -G", "ssh -Q kex", "/etc/ssh/ssh_config.d/05-purser-pq.conf"], roadmap: "ROADMAP #374, #435" };
}
export function sshServerRow(i: { active: boolean | null; supported: string[] | null; main: string | null; dropIns: [string, string][] }): PqRow {
  const f = firstKex(i.main, i.dropIns), v = kexVerdict(f?.kex ?? null, i.supported);
  const state = i.active === false ? `Off · ${v.state.toLowerCase()} if turned on` : v.state;
  return { id: "ssh-server", area: "Transport", label: "SSH server (sshd)", ...v, state, detail: `${v.detail}${f ? ` (from ${f.from === "main" ? "/etc/ssh/sshd_config" : f.from})` : ""}${i.active === false ? "; sshd is not running (off in Silverblue)" : ""}`, evidence: ["/etc/ssh/sshd_config.d/05-purser-pq.conf", "systemctl is-active sshd"], roadmap: "#435" };
}

// --- VPN, scans, browsers, image, certificates, the Key ---------------------------------------------------------------
export function vpnRow(pq: VpnPq | null): PqRow {
  const base = { id: "vpn", area: "Transport", label: "VPN (WireGuard + ML-KEM-768 PSK)", evidence: ["/run/purser/vpn-pq/<iface>/state.json", "nmcli"], roadmap: "ROADMAP #372, #436" };
  if (pq === null) return { ...base, level: "off", state: "No tunnel up", detail: "no VPN is connected; when one is, its key exchange is shown here" };
  if (pq.mode === "pq-psk") return { ...base, level: "pq", state: "PQ pre-shared key", detail: pq.detail };
  if (pq.mode === "unknown") return { ...base, level: "unknown", state: "Cannot tell", detail: pq.detail };
  return { ...base, level: "classical", state: "Classical only", detail: pq.detail };
}
export const ScanFile = z.object({ body: z.string().max(2_000_000), algorithm: z.string().max(40), publicKey: z.string().max(4000), signature: z.string().max(8000) });
export function scanRow(newest: { name: string; raw: string } | null, verify: (b: { text: string; publicKey: string; signature: string }) => { valid: boolean }): PqRow {
  const base = { id: "scans", area: "Signatures", label: "Scan reports (ML-DSA-65)", evidence: ["~/.local/share/purser/scans/*.json"], roadmap: null };
  if (!newest) return { ...base, level: "off", state: "No scan yet", detail: "a scan is signed with this machine's ML-DSA-65 key when it is made" };
  let f: z.infer<typeof ScanFile>;
  try { f = ScanFile.parse(JSON.parse(newest.raw)); } catch { return { ...base, level: "bad", state: "Unreadable", detail: `the newest scan (${newest.name}) is not a signed report` }; }
  if (f.algorithm !== "ML-DSA-65") return { ...base, level: "classical", state: f.algorithm.replace(/[^\x20-\x7e]/g, ""), detail: "the newest scan is not signed with ML-DSA-65" };
  let ok: boolean; try { ok = verify({ text: f.body, publicKey: f.publicKey, signature: f.signature }).valid; } catch { ok = false; }
  return ok ? { ...base, level: "pq", state: "Signed, verifies", detail: `the newest scan (${newest.name}) verifies with its ML-DSA-65 signature (FIPS 204)` } : { ...base, level: "bad", state: "Does not verify", detail: `the newest scan (${newest.name}) no longer verifies: it was changed after signing` };
}
export function browserRow(id: "firefox" | "chromium", policyJson: (string | null)[]): PqRow {
  const label = id === "firefox" ? "Firefox (ML-KEM in TLS)" : "Chromium (ML-KEM in TLS)";
  const ev = id === "firefox" ? ["/etc/firefox/policies/policies.json"] : ["/etc/chromium/policies/managed/*.json"];
  const vals = policyJson.filter((x): x is string => x !== null).map((t) => { try { const j = JSON.parse(t) as Record<string, unknown>; return (id === "firefox" ? (j.policies as Record<string, unknown> | undefined)?.PostQuantumKeyAgreementEnabled : j.PostQuantumKeyAgreementEnabled); } catch { return undefined; } });
  const base = { id, area: "Transport", label, evidence: ev, roadmap: "#443" };
  if (vals.includes(false)) return { ...base, level: "classical", state: "Turned off by policy", detail: "a managed policy sets PostQuantumKeyAgreementEnabled to false" };
  if (vals.includes(true)) return { ...base, level: "pq", state: "On by policy", detail: "PostQuantumKeyAgreementEnabled: true in the managed policy: X25519MLKEM768 offered to every site" };
  if (!policyJson.some((x) => x !== null)) return { ...base, level: "unknown", state: "No policy", detail: "no managed policy file could be read" };
  return { ...base, level: "partial", state: "Browser default", detail: "on by the browser's own default, not pinned by a managed policy" };
}
export function imageRow(policy: string | null): PqRow {
  const base = { id: "image", area: "Signatures", label: "OS image signature (bootc)", evidence: ["/etc/containers/policy.json"], roadmap: "#461" };
  let signed: boolean;
  try { signed = /"type"\s*:\s*"sigstoreSigned"/.test(policy ?? "") && !!JSON.parse(policy ?? "null"); } catch { signed = false; }
  return signed ? { ...base, level: "classical", state: "Classical: sigstore ECDSA", detail: "updates are verified with a sigstore ECDSA P-256 key: strong today, not post-quantum; an ML-DSA leg waits on Sigstore (#461)" }
    : { ...base, level: "bad", state: "No signature policy", detail: "no sigstoreSigned rule for the image was found: updates are not verified" };
}
export const CERT_ROW: PqRow = { id: "certs", area: "Signatures", label: "Web certificates (WebPKI)", level: "classical", state: "Classical everywhere", detail: "certificate chains are ECDSA or RSA on every site today; the key exchange can be post-quantum while the chain is classical", evidence: [], roadmap: "#446" };
export function keyRow(keys: { info: { postQuantum: boolean; purserFirmware: boolean; algorithms: { name: string; pq: boolean }[] } | null }[]): PqRow {
  const base = { id: "key", area: "Signatures", label: "Purser Key credentials", evidence: ["CTAP getInfo (purser-key-info)"], roadmap: "#378" };
  if (!keys.length) return { ...base, level: "off", state: "No key plugged in", detail: "plug in the Purser Key to see its algorithms" };
  const read = keys.filter((k) => k.info);
  if (!read.length) return { ...base, level: "unknown", state: "Not read", detail: "a key is plugged in but its getInfo could not be read" };
  const pq = read.find((k) => k.info!.postQuantum);
  if (pq) return { ...base, level: "pq", state: pq.info!.algorithms.filter((a) => a.pq).map((a) => a.name).join(", "), detail: `the key offers ${pq.info!.algorithms.map((a) => a.name).join(" and ")}${pq.info!.purserFirmware ? " (Purser firmware)" : ""}: an approval can carry a post-quantum leg` };
  return { ...base, level: "classical", state: "Classical only", detail: `the key offers ${read[0]!.info!.algorithms.map((a) => a.name).join(", ") || "no listed algorithm"}: no post-quantum credential` };
}

export function summarise(rows: PqRow[]) {
  const counted = rows.filter((r) => r.level !== "off" && r.level !== "unknown");
  return { pq: counted.filter((r) => r.level === "pq").length, of: counted.length, classical: rows.filter((r) => r.level === "classical" || r.level === "bad").map((r) => r.label) };
}

// --- The reader -----------------------------------------------------------------------------------------------------
type Run = (cmd: string, args: string[]) => { status: number | null; stdout: string };
export function pqcReader(o: { root?: string; run?: Run; scansDir: string; vpnPq: () => VpnPq | null; keys: () => Promise<{ info: Parameters<typeof keyRow>[0][number]["info"] }[]>; verify: Parameters<typeof scanRow>[1] }) {
  const root = o.root ?? "/";
  const run: Run = o.run ?? ((c, a) => { const r = spawnSync(c, a, { encoding: "utf8", timeout: 4000, maxBuffer: 256 * 1024 }); return { status: r.status, stdout: r.stdout ?? "" }; });
  const text = (p: string) => { try { return readFileSync(join(root, p), "utf8").slice(0, 512 * 1024); } catch { return null; } };
  const dir = (p: string): [string, string][] => { try { return readdirSync(join(root, p)).filter((f) => f.endsWith(".conf")).sort().slice(0, 64).map((f): [string, string] => [`${p}/${f}`, text(`${p}/${f}`) ?? ""]); } catch { return []; } };
  return {
    async read() {
      const q = run("ssh", ["-Q", "kex"]), supported = q.status === 0 ? q.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : null;
      const g = run("ssh", ["-G", "pqc-check.invalid"]), active = run("systemctl", ["is-active", "sshd"]);
      let newest: { name: string; raw: string } | null = null;
      try { const n = readdirSync(o.scansDir).filter((f) => /^[\w.-]+\.json$/.test(f)).sort().pop(); if (n) newest = { name: n, raw: readFileSync(join(o.scansDir, n), "utf8").slice(0, 2_100_000) }; } catch { /* none */ }
      let chromium: (string | null)[] = []; try { chromium = readdirSync(join(root, "etc/chromium/policies/managed")).filter((f) => f.endsWith(".json")).slice(0, 16).map((f) => text(`etc/chromium/policies/managed/${f}`)); } catch { /* none */ }
      const keys = await o.keys().catch(() => []);
      const rows = [
        tlsRow({ policy: text("etc/crypto-policies/config"), pmod: text("etc/crypto-policies/policies/modules/PURSER-PQ.pmod"), backend: text("etc/crypto-policies/back-ends/opensslcnf.config") }),
        sshClientRow({ sshG: g.status === 0 ? g.stdout : null, supported, main: text("etc/ssh/ssh_config"), dropIns: dir("etc/ssh/ssh_config.d") }),
        sshServerRow({ active: active.stdout.trim() === "active" ? true : active.stdout.trim() ? false : null, supported, main: text("etc/ssh/sshd_config"), dropIns: dir("etc/ssh/sshd_config.d") }),
        vpnRow(o.vpnPq()),
        browserRow("firefox", [text("etc/firefox/policies/policies.json")]),
        browserRow("chromium", chromium),
        scanRow(newest, o.verify),
        keyRow(keys),
        imageRow(text("etc/containers/policy.json")),
        CERT_ROW,
      ];
      return { rows, summary: summarise(rows), at: new Date().toISOString() };
    },
  };
}

/** The sample machine (renders and tests): the same row functions over the image's own settings and a tunnel up. */
export function samplePqc(nowIso: string) {
  const sup = ["sntrup761x25519-sha512", "sntrup761x25519-sha512@openssh.com", "mlkem768x25519-sha256", "curve25519-sha256"];
  const pqKex = "KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,sntrup761x25519-sha512@openssh.com\n";
  const rows = [
    tlsRow({ policy: "DEFAULT:PURSER-PQ\n", pmod: "group = +MLKEM768-X25519\n", backend: "Groups = *X25519MLKEM768:*X25519:SecP256r1MLKEM768:secp256r1\n" }),
    sshClientRow({ sshG: "kexalgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,sntrup761x25519-sha512@openssh.com\n", supported: sup, main: null, dropIns: [] }),
    sshServerRow({ active: false, supported: sup, main: "Include /etc/ssh/sshd_config.d/*.conf\n", dropIns: [["/etc/ssh/sshd_config.d/05-purser-pq.conf", pqKex]] }),
    vpnRow({ mode: "pq-psk", detail: "post-quantum: WireGuard with an ML-KEM-768 pre-shared key, renewed 21 s ago (sample)" }),
    browserRow("firefox", ['{"policies":{"PostQuantumKeyAgreementEnabled":true}}']),
    browserRow("chromium", ['{"PostQuantumKeyAgreementEnabled":true}']),
    { ...scanRow(null, () => ({ valid: false })), level: "pq" as PqLevel, state: "Signed, verifies", detail: "the newest scan verifies with its ML-DSA-65 signature (sample)" },
    keyRow([{ info: { postQuantum: true, purserFirmware: true, algorithms: [{ name: "ML-DSA-65", pq: true }, { name: "ES256", pq: false }] } }]),
    imageRow('{"transports":{"docker":{"ghcr.io/agamemnon-coder/purser-os-workstation":[{"type":"sigstoreSigned"}]}}}'),
    CERT_ROW,
  ];
  return { rows, summary: summarise(rows), at: nowIso, sample: true };
}
