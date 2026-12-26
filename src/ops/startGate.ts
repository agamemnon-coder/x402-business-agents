// What the runner checks before it starts (ASVS 4.0.3 V1.6.2, V6.4.1, V6.1.1, V6.1.3; 5 December 2026). Three rules:
//
// 1. Secrets come from a secret store, not a file in the clear. The runner reads each of its secrets (RUNNER_SECRETS)
//    that its environment does not already carry from the store PURSER_SECRET_STORE names:
//      keychain  the OS keychain (default on macOS and Linux): macOS Keychain (`security`, service "purser"), or the
//                Secret Service on Linux (`secret-tool`, attributes service=purser account=<NAME>);
//      command   a secret manager's own CLI, PURSER_SECRET_COMMAND a JSON argv with {name} in it (for example
//                ["op","read","op://Purser/{name}/credential"] or ["vault","kv","get","-field={name}","secret/purser"]),
//                run without a shell;
//      systemd   systemd credentials ($CREDENTIALS_DIRECTORY/<NAME>, decrypted for the service only, e.g. sealed to
//                the TPM with systemd-creds encrypt --with-key=tpm2);
//      env       the environment only, filled by a secret manager's runner (`op run`, `doppler run`, a vault agent)
//                or, in CI, by GitHub's encrypted secrets.
//    `npm run secrets` puts secrets into the keychain (src/cli/secrets.ts). Whatever the store, a `.env` file next to
//    the runner that holds a secret's value is refused: the runner does not start, and says which names (never the
//    values) to move.
// 2. The ledger is on an encrypted volume. A ledger file (KIT11_DB) whose volume is not encrypted (FileVault on macOS,
//    dm-crypt/LUKS on Linux, BitLocker on Windows) is refused. A scratch ledger (tests, a throwaway demo) is allowed
//    only by saying so, PURSER_LEDGER_AT_REST=unencrypted-ok, and the runner then warns on every start.
// 3. A check that cannot be made is a refusal, never a pass.
// 4. The trust store for outbound TLS is the platform's, never switched off (P02-023; docs/security/requirements.md,
//    "Outbound TLS"). NODE_TLS_REJECT_UNAUTHORIZED set to anything but "1" (Node then accepts any certificate, for every
//    fetch) is refused, as is a NODE_OPTIONS that lowers TLS below 1.2 (--tls-min-v1.0, --tls-min-v1.1). A store
//    other than Node's bundled roots is allowed with a warning on every start: NODE_EXTRA_CA_CERTS (a proxy's CA,
//    named) and --use-openssl-ca or --use-system-ca (the machine's own store). What the running process's defaults are
//    (a flag on node's own command line, a module that changed them) is read too (src/lib/tlsPolicy.ts), and a pinned
//    certificate that ends within half a year is named.
// 5. Outbound TLS offers the post-quantum hybrid group X25519MLKEM768 (X25519 + ML-KEM-768, FIPS 203) first, where this
//    Node can (src/lib/pqTls.ts; runnerStart.ts sets it before anything connects). A runtime whose OpenSSL has no ML-KEM
//    group (before 3.5: Node before 22.20), or a tls.DEFAULT_ECDH_CURVE someone else set without it, still starts (a
//    partner reached classically is not refused), with a warning on every start naming why: traffic recorded today
//    could be opened by a quantum computer later. A warning only, never a pass of anything else.
//
// The functions take their reads (files, commands, platform) as arguments, so test/runner-start-gate.test.ts runs
// every branch without a keychain or an encrypted disk.

import { PQ_GROUP, type PqTlsState } from "../lib/pqTls.js";
import { anchorsEnding } from "../lib/tlsPolicy.js";

/** The runner's secrets (docs/security/key-management.md, "The runner and scripts"), read from the store at start. */
export const RUNNER_SECRETS = [
  "AIRWALLEX_API_KEY", "KIT11_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY", "KIT11_RELAY_TOKEN", "KIT11_LOCAL_RELAY_TOKEN", "KIT11_RUN_TOKEN",
  "KIT11_TASK_TOKEN", "KIT11_AGENT_KEY", "METAL_ENDPOINT_SECRET", "T0_API_KEY", "PURSER_CLOUD_KEY", "PURSER_ADMIN_TOKEN",
  "PURSER_LEDGER_KEY", "PURSER_CHECKPOINT_KEY", "PURSER_CHECKPOINT_PQ_KEY", "PURSER_ENROLMENT_SEAL_KEY", "PURSER_TRANSPARENCY_KEY", "PURSER_HEAD_LOG_KEY", "PURSER_HEAD_LOG_PQ_KEY",
  "CLOUDFLARE_API_TOKEN", "ELEVENLABS_API_KEY", "HUB_PUSH_TOKEN", "ICC_SHARED_SECRET", "ERP_BC_CLIENT_SECRET", "ERP_EXACT_CLIENT_SECRET",
  "ERP_EXACT_REFRESH_TOKEN", "ERP_MONEYBIRD_TOKEN", "ERP_ODOO_API_KEY", "ERP_XERO_CLIENT_SECRET", "ERP_XERO_REFRESH_TOKEN",
  "PURSER_GOOGLE_CLIENT_SECRET", "PURSER_MS_CLIENT_SECRET", "KIT11_GDRIVE_TOKEN", "KIT11_GRAPH_TOKEN", "PURSER_FIREWALL_UPSTREAM_TOKEN",
  "BYOK_AWS_SECRET_ACCESS_KEY", "PURSER_BANK_KEY_PIN",
] as const;

/** A name that holds a secret's value (not a file's path, a folder, an id or a public key). */
export function isSecretName(name: string): boolean {
  if ((RUNNER_SECRETS as readonly string[]).includes(name)) return true;
  if (/(_FILE|_DIR|_ROOT|_ID|_URL|PUBLIC_KEY)$/.test(name)) return false;
  return /(KEY|TOKEN|SECRET|PASSPHRASE|PASSWORD|_PIN|CREDENTIALS|SHARES|NONCES)$/.test(name);
}

/** The secret names a `.env` file gives a non-empty value (the values are never returned). */
export function plaintextSecrets(envFileText: string): string[] {
  const out: string[] = [];
  for (const raw of envFileText.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    const value = m[2]!.replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
    if (value && isSecretName(m[1]!)) out.push(m[1]!);
  }
  return [...new Set(out)];
}

export type StoreKind = "keychain" | "command" | "systemd" | "env";
export interface GateDeps {
  platform: string;
  /** Text of a file, or null when it does not exist. */
  readFile(path: string): string | null;
  /** Runs a program (no shell): its stdout, or null when it fails or does not exist. `input` goes to its stdin. */
  exec(file: string, args: string[], input?: string): string | null;
  /** The real path of a file or folder (symlinks resolved), or null. */
  realpath(path: string): string | null;
  cwd: string;
}
export type Env = Record<string, string | undefined>;

/** Which store the environment names; a value it does not know is an error (fail closed). */
export function storeOf(env: Env, platform: string): StoreKind {
  const s = env.PURSER_SECRET_STORE?.trim();
  if (!s) return env.GITHUB_ACTIONS === "true" || platform === "win32" ? "env" : "keychain";
  if (s === "keychain" || s === "command" || s === "systemd" || s === "env") return s;
  throw new Error(`PURSER_SECRET_STORE=${JSON.stringify(s.slice(0, 40))} is not a store this runner knows (keychain, command, systemd, env)`);
}

/** The argv of PURSER_SECRET_COMMAND for one name: a JSON array of strings with {name} in at least one. */
export function commandFor(env: Env, name: string): string[] {
  let argv: unknown;
  try { argv = JSON.parse(env.PURSER_SECRET_COMMAND ?? ""); } catch { argv = null; }
  if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string") || !argv.some((a) => (a as string).includes("{name}"))) {
    throw new Error("PURSER_SECRET_COMMAND must be a JSON array of strings, the program first, with {name} where the secret's name goes");
  }
  return (argv as string[]).map((a) => a.replaceAll("{name}", name));
}

/** One secret from the store, or null when the store has none of that name. */
export function readSecret(store: StoreKind, name: string, env: Env, deps: GateDeps): string | null {
  let v: string | null = null;
  if (store === "keychain") {
    v = deps.platform === "darwin" ? deps.exec("security", ["find-generic-password", "-s", "purser", "-a", name, "-w"])
      : deps.platform === "linux" ? deps.exec("secret-tool", ["lookup", "service", "purser", "account", name]) : null;
  } else if (store === "command") {
    const [file, ...args] = commandFor(env, name);
    v = deps.exec(file!, args);
  } else if (store === "systemd") {
    const dir = env.CREDENTIALS_DIRECTORY;
    v = dir ? deps.readFile(`${dir}/${name}`) : null;
  }
  const t = v?.replace(/\r?\n$/, "") ?? null;
  return t ? t : null;
}

/** Fills each runner secret the environment lacks from the store; returns the names filled (never their values). */
export function loadRunnerSecrets(env: Env, deps: GateDeps): string[] {
  const store = storeOf(env, deps.platform);
  if (store === "env") return [];
  const filled: string[] = [];
  for (const name of RUNNER_SECRETS) {
    if (env[name]) continue;
    const v = readSecret(store, name, env, deps);
    if (v) { env[name] = v; filled.push(name); }
  }
  return filled;
}

/** Refused when a `.env` beside the runner (its folder or the repository's) holds a secret's value. */
export function envFileRefusal(deps: GateDeps, root: string): string | null {
  for (const dir of [...new Set([deps.cwd, root])]) {
    const text = deps.readFile(`${dir}/.env`);
    if (text === null) continue;
    const names = plaintextSecrets(text);
    if (names.length) return `${dir}/.env holds ${names.length} secret${names.length === 1 ? "" : "s"} in the clear (${names.join(", ")}): move ${names.length === 1 ? "it" : "them"} to the keychain with \`npm run secrets -- import ${dir}/.env\` (or a secret manager, PURSER_SECRET_STORE), then start again (ASVS V6.4.1)`;
  }
  return null;
}

/** The volume a path lives on, as /proc/self/mountinfo has it: the longest mount point that holds the path. */
export function mountOf(mountinfo: string, path: string): { mount: string; dev: string; fstype: string; source: string } | null {
  let best: { mount: string; dev: string; fstype: string; source: string } | null = null;
  for (const line of mountinfo.split("\n")) {
    const [pre, post] = line.split(" - ");
    if (!pre || !post) continue;
    const f = pre.split(" "), g = post.split(" ");
    const mount = (f[4] ?? "").replace(/\\040/g, " ");
    if (!(path === mount || path.startsWith(mount.endsWith("/") ? mount : `${mount}/`))) continue;
    if (!best || mount.length >= best.mount.length) best = { mount, dev: f[2]!, fstype: g[0]!, source: g[1] ?? "" };
  }
  return best;
}

/** True when the block device major:minor is dm-crypt, or stacked (LVM, RAID) on one, up to 8 layers down. */
export function blockIsEncrypted(dev: string, deps: GateDeps, depth = 0): boolean {
  if (depth > 8 || !/^\d+:\d+$/.test(dev)) return false;
  if (deps.readFile(`/sys/dev/block/${dev}/dm/uuid`)?.trim().startsWith("CRYPT-")) return true;
  const slaves = deps.exec("ls", [`/sys/dev/block/${dev}/slaves`])?.split(/\s+/).filter(Boolean) ?? [];
  return slaves.some((s) => { const d = deps.readFile(`/sys/class/block/${s}/dev`)?.trim(); return d ? blockIsEncrypted(d, deps, depth + 1) : false; });
}

/** Whether the ledger's volume is encrypted: true, false, or the reason it could not be told (a refusal). */
export function volumeEncrypted(path: string, deps: GateDeps): true | false | string {
  const real = deps.realpath(path) ?? deps.realpath(path.replace(/\/[^/]*$/, "") || "/");
  if (!real) return `the ledger's folder cannot be read (${path})`;
  if (deps.platform === "linux") {
    const mi = deps.readFile("/proc/self/mountinfo");
    const m = mi ? mountOf(mi, real) : null;
    if (!m) return "the ledger's volume is not in /proc/self/mountinfo";
    if (m.fstype === "ecryptfs") return true;
    if (m.fstype === "tmpfs" || m.fstype === "ramfs") return true; // memory only: nothing at rest
    return blockIsEncrypted(m.dev, deps);
  }
  if (deps.platform === "darwin") {
    const df = deps.exec("df", [real])?.split("\n")[1]?.split(/\s+/)[0];
    const info = df ? deps.exec("diskutil", ["info", "-plist", df]) : null;
    if (!info) return "diskutil could not say whether the ledger's volume is encrypted";
    return /<key>(FileVault|Encrypted)<\/key>\s*<true\/>/.test(info);
  }
  if (deps.platform === "win32") {
    const drive = /^([A-Za-z]):/.exec(real)?.[1];
    if (!drive) return "the ledger's drive cannot be told";
    const out = deps.exec("powershell", ["-NoProfile", "-Command", `(New-Object -ComObject Shell.Application).NameSpace('${drive}:').Self.ExtendedProperty('System.Volume.BitLockerProtection')`]);
    return out?.trim() === "1";
  }
  return `this platform (${deps.platform}) cannot be checked for an encrypted volume`;
}

export const AT_REST_ENV = "PURSER_LEDGER_AT_REST";

/** Refused unless the ledger file is on an encrypted volume; a scratch ledger only by saying so (a warning). */
export function ledgerAtRestRefusal(path: string, env: Env, deps: GateDeps): { refusal: string | null; warning: string | null } {
  if (path === ":memory:") return { refusal: null, warning: null };
  const said = env[AT_REST_ENV]?.trim();
  if (said === "unencrypted-ok") return { refusal: null, warning: `${AT_REST_ENV}=unencrypted-ok: the ledger ${path} is not checked for an encrypted volume; use it for scratch data only (ASVS V6.1.1)` };
  if (said) return { refusal: `${AT_REST_ENV}=${JSON.stringify(said.slice(0, 40))} is not a value this runner knows (only unencrypted-ok, for a scratch ledger)`, warning: null };
  const enc = volumeEncrypted(path, deps);
  if (enc === true) return { refusal: null, warning: null };
  const why = enc === false ? "is not on an encrypted volume" : `could not be checked: ${enc}`;
  return { refusal: `the ledger ${path} ${why}. Invoices, bank details and payments are kept there: put it on an encrypted volume (FileVault, LUKS, BitLocker) and start again, or, for scratch data only, set ${AT_REST_ENV}=unencrypted-ok (ASVS V6.1.1, V6.1.3)`, warning: null };
}

/** Rule 4: the outbound TLS trust store, from the environment alone. */
export function tlsTrustCheck(env: Env): { refusals: string[]; warnings: string[] } {
  const refusals: string[] = [], warnings: string[] = [];
  const reject = env.NODE_TLS_REJECT_UNAUTHORIZED;
  if (reject !== undefined && reject !== "1") refusals.push("NODE_TLS_REJECT_UNAUTHORIZED is set to switch certificate checks off: unset it (every outbound TLS connection is verified against the trust store)");
  const opts = (env.NODE_OPTIONS ?? "").split(/\s+/).filter(Boolean);
  for (const bad of ["--tls-min-v1.0", "--tls-min-v1.1"]) if (opts.includes(bad)) refusals.push(`NODE_OPTIONS has ${bad}: outbound TLS is 1.2 at least`);
  // OpenSSL's security level 0 brings back what the floor above keeps out ("--tls-cipher-list x" and "=x" both).
  if (/--tls-cipher-list[=\s]\S*@SECLEVEL=0/i.test(env.NODE_OPTIONS ?? "")) refusals.push("NODE_OPTIONS has a --tls-cipher-list at security level 0: broken ciphers and signatures would be taken");
  for (const store of ["--use-openssl-ca", "--use-system-ca"]) if (opts.includes(store)) warnings.push(`NODE_OPTIONS has ${store}: outbound TLS trusts this machine's certificate store, not Node's bundled roots; keep it only if you manage that store`);
  if (env.NODE_EXTRA_CA_CERTS) warnings.push(`NODE_EXTRA_CA_CERTS adds the certificates in ${env.NODE_EXTRA_CA_CERTS} to the trust store for every outbound connection: keep it only for a proxy you run`);
  return { refusals, warnings };
}

/**
 * Rule 5: what the runner's outbound TLS offers (src/lib/pqTls.ts's state): a warning when it has no ML-KEM group. In a
 * list set elsewhere, X25519MLKEM768 counts when it is required; marked optional ("?", skipped by a build without it)
 * it counts only when this Node is known to offer it (`mlkemAvailable`), since otherwise OpenSSL drops it silently.
 */
export function pqKexWarnings(state: PqTlsState | undefined, mlkemAvailable?: boolean): string[] {
  if (!state || state.mode === "pq-hybrid" || state.mode === "not-node") return [];
  if (state.mode === "operator") {
    const entries = state.groups.split(/[:/]/).map((g) => g.trim()).filter((g) => g.replace(/[*?]/g, "").toUpperCase() === PQ_GROUP.toUpperCase());
    if (entries.some((g) => !g.includes("?")) || (entries.length && mlkemAvailable === true)) return [];
    if (entries.length) return [`tls.DEFAULT_ECDH_CURVE is set to ${state.groups.slice(0, 120)}, where ${PQ_GROUP} is optional (?) and this Node ${mlkemAvailable === false ? "cannot offer it" : "was not checked for it"}: outbound TLS may use classical key exchange only (X25519 or ECDH), so partner traffic recorded today could be opened by a quantum computer later; run Node 22.20+ or 24 (OpenSSL 3.5), or leave it unset`];
    return [`tls.DEFAULT_ECDH_CURVE is set to ${state.groups.slice(0, 120)}, which has no post-quantum group: outbound TLS uses classical key exchange only (X25519 or ECDH), so partner traffic recorded today could be opened by a quantum computer later; leave it unset (the runner offers ${PQ_GROUP} first) or add ${PQ_GROUP}`];
  }
  return [`this Node cannot offer the post-quantum hybrid group ${PQ_GROUP} (${state.why.slice(0, 160)}): outbound TLS uses classical key exchange only, so partner traffic recorded today could be opened by a quantum computer later; run Node 22.20+ or 24 (OpenSSL 3.5)`];
}

/** Every rule, in order: secrets from the store, no `.env` secret in the clear, the ledger at rest. */
export function runnerStartGate(env: Env, deps: GateDeps, o: { root: string; ledger: string; pqTls?: PqTlsState; mlkemAvailable?: boolean; tlsOff?: string | null; now?: Date }): { refusals: string[]; warnings: string[]; filled: string[] } {
  const t = tlsTrustCheck(env);
  const refusals: string[] = [...t.refusals], warnings: string[] = [...t.warnings, ...pqKexWarnings(o.pqTls, o.mlkemAvailable), ...(o.now ? anchorsEnding(o.now, 183) : [])];
  if (o.tlsOff && !t.refusals.length) refusals.push(o.tlsOff);
  let filled: string[] = [];
  try { filled = loadRunnerSecrets(env, deps); } catch (e) { refusals.push((e as Error).message); }
  const plain = envFileRefusal(deps, o.root);
  if (plain) refusals.push(plain);
  const r = ledgerAtRestRefusal(o.ledger, env, deps);
  if (r.refusal) refusals.push(r.refusal);
  if (r.warning) warnings.push(r.warning);
  return { refusals, warnings, filled };
}
