// The runner's start gate (src/ops/startGate.ts; ASVS 4.0.3 V1.6.2, V6.4.1, V6.1.1, V6.1.3): secrets from a secret
// store, none in a .env in the clear, the ledger on an encrypted volume. Every branch on faked files and programs, the
// refusals first; then the real runner (npm run relay) refusing to start beside a .env that holds a secret.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { importEnvText } from "../src/cli/secrets.js";
import { commandFor, isSecretName, ledgerAtRestRefusal, loadRunnerSecrets, mountOf, plaintextSecrets, runnerStartGate, storeOf, tlsTrustCheck, type GateDeps } from "../src/ops/startGate.js";

const MOUNTINFO = [
  "22 1 253:1 / / rw,relatime shared:1 - ext4 /dev/mapper/vg-root rw",
  "30 22 8:1 / /boot rw,relatime shared:2 - ext4 /dev/sda1 rw",
  "31 22 8:2 / /plain rw,relatime shared:3 - ext4 /dev/sda2 rw",
  "32 22 0:40 / /tmp rw,relatime shared:4 - tmpfs tmpfs rw",
].join("\n");

/** A Linux machine: / is LVM on LUKS (253:1 on 253:0, CRYPT-), /plain a bare partition. */
function linux(over: Partial<GateDeps> = {}, files: Record<string, string> = {}, keychain: Record<string, string> = {}): GateDeps & { calls: string[][] } {
  const calls: string[][] = [];
  const fs: Record<string, string> = {
    "/proc/self/mountinfo": MOUNTINFO,
    "/sys/dev/block/253:1/dm/uuid": "LVM-abc\n", "/sys/dev/block/253:0/dm/uuid": "CRYPT-LUKS2-0123-luks\n", "/sys/class/block/dm-0/dev": "253:0\n",
    ...files,
  };
  return {
    calls, platform: "linux", cwd: "/home/owner/purser",
    readFile: (p) => fs[p] ?? null,
    realpath: (p) => (p.startsWith("/") ? p : `/home/owner/purser/${p}`),
    exec: (file, args, input) => {
      calls.push([file, ...args, ...(input === undefined ? [] : ["<stdin>"])]);
      if (file === "ls" && args[0] === "/sys/dev/block/253:1/slaves") return "dm-0\n";
      if (file === "ls") return "";
      if (file === "secret-tool" && args[0] === "lookup") return keychain[args[4]!] ?? null;
      return null;
    },
    ...over,
  };
}

describe("secrets come from a store, never from a .env in the clear (V1.6.2, V6.4.1)", () => {
  it("reads which names a .env gives a secret's value, never returning a value", () => {
    const names = plaintextSecrets("# a comment\nAIRWALLEX_CLIENT_ID=abc\nAIRWALLEX_API_KEY=\"sk_fake_1\"\nexport KIT11_RELAY_TOKEN=t0k\nPURSER_LEDGER_KEY_FILE=/k\nEMPTY_TOKEN=\nKIT11_DB=data/x.sqlite\n");
    expect(names).toEqual(["AIRWALLEX_API_KEY", "KIT11_RELAY_TOKEN"]);
    expect(JSON.stringify(names)).not.toMatch(/sk_fake|t0k/);
    expect(isSecretName("PURSER_CHECKPOINT_KEY_FILE")).toBe(false);
    expect(isSecretName("SOME_VENDOR_API_KEY")).toBe(true);
  });

  it("refuses to start beside a .env that holds a secret, naming it and not its value", () => {
    const deps = linux({}, { "/home/owner/purser/.env": "AIRWALLEX_API_KEY=sk_fake_live_looking\nKIT11_DB=data/a.sqlite\n" });
    const g = runnerStartGate({ PURSER_SECRET_STORE: "env" }, deps, { root: "/home/owner/purser", ledger: "data/a.sqlite" });
    expect(g.refusals).toHaveLength(1);
    expect(g.refusals[0]).toMatch(/\.env holds 1 secret in the clear \(AIRWALLEX_API_KEY\).*npm run secrets -- import/);
    expect(g.refusals[0]).not.toContain("sk_fake");
  });

  it("a .env with no secret, or none at all, starts", () => {
    const deps = linux({}, { "/home/owner/purser/.env": "KIT11_DB=data/a.sqlite\nAIRWALLEX_CLIENT_ID=abc\n" });
    expect(runnerStartGate({ PURSER_SECRET_STORE: "env" }, deps, { root: "/home/owner/purser", ledger: "data/a.sqlite" }).refusals).toEqual([]);
  });

  it("fills the secrets the environment lacks from the keychain (Linux Secret Service), and only those", () => {
    const deps = linux({}, {}, { AIRWALLEX_API_KEY: "from-keychain\n", KIT11_RELAY_TOKEN: "relay-from-keychain" });
    const env: Record<string, string | undefined> = { KIT11_RELAY_TOKEN: "already-set" };
    expect(loadRunnerSecrets(env, deps)).toEqual(["AIRWALLEX_API_KEY"]);
    expect(env).toMatchObject({ AIRWALLEX_API_KEY: "from-keychain", KIT11_RELAY_TOKEN: "already-set" });
    expect(deps.calls.every((c) => c[0] === "secret-tool" && c[1] === "lookup")).toBe(true);
  });

  it("a secret manager's command, run without a shell with the name in its argv; systemd credentials", () => {
    const calls: string[][] = [];
    const deps = linux({ exec: (f, a) => { calls.push([f, ...a]); return a.at(-1) === "op://Purser/T0_API_KEY/credential" ? "t0-from-op" : null; } });
    const env: Record<string, string | undefined> = { PURSER_SECRET_STORE: "command", PURSER_SECRET_COMMAND: JSON.stringify(["op", "read", "op://Purser/{name}/credential"]) };
    expect(loadRunnerSecrets(env, deps)).toEqual(["T0_API_KEY"]);
    expect(calls[0]).toEqual(["op", "read", "op://Purser/AIRWALLEX_API_KEY/credential"]);
    const sd = linux({}, { "/run/credentials/purser.service/AIRWALLEX_API_KEY": "from-systemd\n" });
    const env2: Record<string, string | undefined> = { PURSER_SECRET_STORE: "systemd", CREDENTIALS_DIRECTORY: "/run/credentials/purser.service" };
    expect(loadRunnerSecrets(env2, sd)).toEqual(["AIRWALLEX_API_KEY"]);
    expect(env2.AIRWALLEX_API_KEY).toBe("from-systemd");
  });

  it("refuses a store or a command it does not know (fail closed)", () => {
    expect(() => storeOf({ PURSER_SECRET_STORE: "dotenv" }, "linux")).toThrow(/not a store this runner knows/);
    expect(() => commandFor({ PURSER_SECRET_COMMAND: "op read op://x" }, "A")).toThrow(/JSON array/);
    expect(() => commandFor({ PURSER_SECRET_COMMAND: "[\"op\",\"read\"]" }, "A")).toThrow(/\{name\}/);
    const g = runnerStartGate({ PURSER_SECRET_STORE: "vault-maybe", PURSER_LEDGER_AT_REST: "unencrypted-ok" }, linux(), { root: "/r", ledger: ":memory:" });
    expect(g.refusals[0]).toMatch(/not a store this runner knows/);
    expect(storeOf({}, "darwin")).toBe("keychain");
    expect(storeOf({ GITHUB_ACTIONS: "true" }, "linux")).toBe("env");
  });

  it("npm run secrets -- import: moves each secret to the keychain on stdin and keeps the other lines; refuses when one does not read back", () => {
    const store: Record<string, string> = {};
    const deps = linux({ exec: (f, a, input) => {
      if (f === "secret-tool" && a[0] === "store") { store[a.at(-1)!] = input!; return ""; }
      if (f === "secret-tool" && a[0] === "lookup") return store[a[4]!] ?? null;
      return null;
    } });
    const r = importEnvText(deps, "AIRWALLEX_API_KEY=sk_fake_1\nKIT11_DB=data/a.sqlite\nKIT11_RELAY_TOKEN='abc def'\n");
    expect(r.moved).toEqual(["AIRWALLEX_API_KEY", "KIT11_RELAY_TOKEN"]);
    expect(r.text).toBe("KIT11_DB=data/a.sqlite\n");
    expect(store).toEqual({ AIRWALLEX_API_KEY: "sk_fake_1", KIT11_RELAY_TOKEN: "abc def" });
    const broken = linux({ exec: (f, a) => (f === "secret-tool" && a[0] === "store" ? "" : null) });
    expect(() => importEnvText(broken, "AIRWALLEX_API_KEY=sk_fake_1\n")).toThrow(/could not be stored in the keychain and read back; the file is unchanged/);
  });
});

describe("the ledger is on an encrypted volume (V6.1.1, V6.1.3)", () => {
  it("finds a path's volume in mountinfo (the longest mount point)", () => {
    expect(mountOf(MOUNTINFO, "/plain/data/kit11.sqlite")?.dev).toBe("8:2");
    expect(mountOf(MOUNTINFO, "/home/owner/purser/data/kit11.sqlite")?.dev).toBe("253:1");
    expect(mountOf(MOUNTINFO, "/plainer/x")?.mount).toBe("/");
  });

  it("starts on LVM over LUKS (dm-crypt found down the stack)", () => {
    expect(ledgerAtRestRefusal("data/kit11.sqlite", {}, linux())).toEqual({ refusal: null, warning: null });
  });

  it("refuses a ledger on a bare partition, and one whose volume cannot be told", () => {
    expect(ledgerAtRestRefusal("/plain/kit11.sqlite", {}, linux()).refusal).toMatch(/is not on an encrypted volume.*FileVault, LUKS, BitLocker/);
    expect(ledgerAtRestRefusal("/plain/kit11.sqlite", {}, linux({ readFile: () => null })).refusal).toMatch(/could not be checked/);
    expect(ledgerAtRestRefusal("/x/kit11.sqlite", {}, linux({ platform: "aix" })).refusal).toMatch(/cannot be checked for an encrypted volume/);
  });

  it("macOS: FileVault on starts, off refuses", () => {
    const mac = (vault: boolean): GateDeps => ({ platform: "darwin", cwd: "/Users/o", readFile: () => null, realpath: (p) => p,
      exec: (f) => (f === "df" ? "Filesystem 512-blocks\n/dev/disk3s1 100 /\n" : f === "diskutil" ? `<dict><key>FileVault</key>\n<${vault}/></dict>` : null) });
    expect(ledgerAtRestRefusal("/Users/o/kit11.sqlite", {}, mac(true)).refusal).toBeNull();
    expect(ledgerAtRestRefusal("/Users/o/kit11.sqlite", {}, mac(false)).refusal).toMatch(/not on an encrypted volume/);
  });

  it("a scratch ledger only when said so, with a warning; any other value refused; memory needs nothing", () => {
    const ok = ledgerAtRestRefusal("/plain/kit11.sqlite", { PURSER_LEDGER_AT_REST: "unencrypted-ok" }, linux());
    expect(ok.refusal).toBeNull();
    expect(ok.warning).toMatch(/scratch data only/);
    expect(ledgerAtRestRefusal("/plain/kit11.sqlite", { PURSER_LEDGER_AT_REST: "yes" }, linux()).refusal).toMatch(/not a value this runner knows/);
    expect(ledgerAtRestRefusal(":memory:", {}, linux({ platform: "aix" })).refusal).toBeNull();
  });
});

describe("the real runner refuses to start (npm run relay)", () => {
  it("beside a .env that holds a secret: exit 2 before anything else runs, the name said and the value not", () => {
    const dir = mkdtempSync(join(tmpdir(), "gate-"));
    writeFileSync(join(dir, ".env"), "KIT11_RELAY_TOKEN=fake_relay_token_value_123\n");
    const repo = resolve(import.meta.dirname, "..");
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(join(repo, "node_modules/tsx/dist/loader.mjs")).href, join(repo, "src/cli/relay.ts"), "--once"], {
      cwd: dir, encoding: "utf8", timeout: 60_000,
      env: { PATH: process.env.PATH, HOME: dir, PURSER_SECRET_STORE: "env", PURSER_LEDGER_AT_REST: "unencrypted-ok", KIT11_DB: join(dir, "kit11.sqlite") },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/refused: .*\.env holds 1 secret in the clear \(KIT11_RELAY_TOKEN\)/);
    expect(`${r.stdout}${r.stderr}`).not.toContain("fake_relay_token_value_123");
  }, 60_000);
});

describe("nothing of Purser loads before the gate", () => {
  it.each(["up", "relay", "autopilot"])("npm run %s imports the start gate first", (cli) => {
    expect(/^import .*$/m.exec(readFileSync(join(import.meta.dirname, `../src/cli/${cli}.ts`), "utf8"))![0]).toBe('import "../ops/runnerStart.js";');
  });
});

describe("the outbound TLS trust store is never switched off (P02-023, rule 4)", () => {
  const start = (env: Record<string, string>) => runnerStartGate({ PURSER_SECRET_STORE: "env", PURSER_LEDGER_AT_REST: "unencrypted-ok", ...env }, linux(), { root: "/r", ledger: ":memory:" });

  it("refuses NODE_TLS_REJECT_UNAUTHORIZED=0 (or any value but 1), and TLS below 1.2 in NODE_OPTIONS", () => {
    for (const v of ["0", "", "false", "no"]) expect(start({ NODE_TLS_REJECT_UNAUTHORIZED: v }).refusals.join(" "), v).toMatch(/NODE_TLS_REJECT_UNAUTHORIZED/);
    expect(start({ NODE_OPTIONS: "--max-old-space-size=4096 --tls-min-v1.0" }).refusals.join(" ")).toMatch(/--tls-min-v1\.0/);
    expect(start({ NODE_OPTIONS: "--tls-min-v1.1" }).refusals.join(" ")).toMatch(/--tls-min-v1\.1/);
  });

  it("starts with the default store, or with NODE_TLS_REJECT_UNAUTHORIZED=1; a widened or replaced store only warns, naming it", () => {
    expect(tlsTrustCheck({})).toEqual({ refusals: [], warnings: [] });
    expect(tlsTrustCheck({ NODE_TLS_REJECT_UNAUTHORIZED: "1", NODE_OPTIONS: "--tls-min-v1.3" })).toEqual({ refusals: [], warnings: [] });
    const w = tlsTrustCheck({ NODE_EXTRA_CA_CERTS: "/etc/proxy-ca.pem", NODE_OPTIONS: "--use-system-ca" });
    expect(w.refusals).toEqual([]);
    expect(w.warnings.join(" ")).toMatch(/\/etc\/proxy-ca\.pem/);
    expect(w.warnings.join(" ")).toMatch(/--use-system-ca/);
  });

  it("no product code turns certificate checks off (rejectUnauthorized: false, NODE_TLS_REJECT_UNAUTHORIZED, a TLS 1.0/1.1 floor)", () => {
    const roots = ["src", "cloud/src", "worker/src", "notary/src", "witness-server", "appliance/shell/src", "appliance/hardening/src", "scripts", "packages", "sdk"];
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { if (n === "node_modules" || n.startsWith(".")) continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|js|mjs|cjs)$/.test(n)) files.push(p); } };
    for (const r of roots) { try { walk(r); } catch { /* a root this checkout does not have */ } }
    expect(files.length).toBeGreaterThan(500);
    const bad = files.filter((f) => /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=|minVersion\s*:\s*["']TLSv1(\.1)?["']/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
