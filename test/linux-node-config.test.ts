// The Linux node's configuration as committed (node-linux/): the systemd units keep their sandbox, the services that
// hold keys take them as TPM-encrypted credentials, the optional AI services have no network and no keys, check.sh only
// reads, the native messaging manifest names one extension, and the model pin is the same everywhere.

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PQ_KEY_HOST_NAME } from "../src/passkey/pqKeyHost.js";
/** A string as a literal inside a regular expression: every metacharacter escaped, the backslash included. */
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const NODE = resolve(import.meta.dirname, "../node-linux");
const read = (p: string) => readFileSync(join(NODE, p), "utf8");
const unit = (name: string) => read(`systemd/${name}`);
const directives = (text: string) => text.split("\n").filter((l) => /^[A-Z]\w+=/.test(l));

describe("systemd units", () => {
  const services = readdirSync(join(NODE, "systemd")).filter((f) => f.endsWith(".service"));
  const unprivileged = services.filter((s) => s !== "purser-check.service");

  it.each(unprivileged)("%s runs as its own user in the sandbox", (s) => {
    const d = directives(unit(s));
    for (const want of ["NoNewPrivileges=yes", "CapabilityBoundingSet=", "ProtectSystem=strict", "PrivateTmp=yes", "SystemCallFilter=@system-service", "SystemCallArchitectures=native", "RestrictNamespaces=yes", "LockPersonality=yes", "MemoryDenyWriteExecute=yes"]) {
      expect(d, `${s}: ${want}`).toContain(want);
    }
    expect(d.some((l) => l.startsWith("User=purser-"))).toBe(true);
    expect(d.some((l) => l.startsWith("RestrictAddressFamilies="))).toBe(true);
  });

  it("keeps the notary's and the witness's keys in TPM-encrypted credentials, never in the unit or the environment", () => {
    for (const [s, creds] of [["purser-notary.service", ["notary-ed25519.pem", "notary-ml-dsa-65.seed"]], ["purser-witness.service", ["witness.key"]]] as const) {
      const text = unit(s);
      for (const c of creds) expect(text).toMatch(new RegExp(`^LoadCredentialEncrypted=${reEscape(c)}:/etc/credstore\\.encrypted/`, "m"));
      expect(text).not.toMatch(/^SetCredential=|^LoadCredential=/m);
      expect(text).toMatch(/--jitless/);
      expect(text).toMatch(/^IPAddressDeny=any$/m);
    }
  });

  it("gives the optional AI services no network, no TPM and no credentials", () => {
    for (const s of ["purser-llm.service", "purser-ai-reader.service"]) {
      const d = directives(unit(s));
      expect(d).toContain("PrivateNetwork=yes");
      expect(d).toContain("PrivateDevices=yes");
      expect(d).toContain("IPAddressDeny=any");
      expect(d).toContain("RestrictAddressFamilies=AF_UNIX");
      expect(d.some((l) => l.startsWith("LoadCredential"))).toBe(false);
    }
    expect(unit("purser-ai-reader.service")).toMatch(/InaccessiblePaths=.*credstore\.encrypted.*purser-notary/);
  });

  it("pins the model by the same SHA-256 in the unit and in model.json", () => {
    const pin = JSON.parse(read("ai-reader/model.json")) as { sha256: string; file: string; bytes: number };
    expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(unit("purser-llm.service")).toContain(`verify-model.sh /var/lib/purser-llm/models/${pin.file} ${pin.sha256}`);
    expect(unit("purser-llm.service")).toMatch(/--offline/);
  });
});

describe("check.sh", () => {
  const script = read("check.sh");

  it("only reads: no command that writes, enrols, starts, stops or changes the firewall", () => {
    // The code without comments and without the messages it prints (a FAIL may name the command that fixes it).
    const code = script.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").replace(/"[^"\n]*"/g, '""');
    for (const bad of [/\brm\s/, /\bsystemctl\s+(start|stop|restart|enable|disable|mask)/, /\bnft\s+(add|delete|flush|-f)/, /cryptsetup\s+(luksAdd|luksRemove|luksKill|token\s+(add|remove)|reencrypt)/, /systemd-cryptenroll/, /tpm2_(clear|dictionarylockout|evictcontrol|changeauth)/, /\bmokutil\s+--(enable|disable)/, /\brfkill\s+(block|unblock)\s/, />\s*\/(etc|sys|proc)\//]) {
      expect(code, String(bad)).not.toMatch(bad);
    }
  });

  it("runs here and reports every check as PASS, FAIL, WARN or SKIP, as JSON with no numbers", () => {
    const r = spawnSync("bash", [join(NODE, "check.sh"), "--json"], { encoding: "utf8" });
    const rows = JSON.parse(r.stdout) as { id: string; status: string; detail: string }[];
    expect(rows.length).toBeGreaterThan(10);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(["detail", "id", "status"]);
      expect(["PASS", "FAIL", "WARN", "SKIP"]).toContain(row.status);
    }
    expect(r.status).toBe(rows.some((x) => x.status === "FAIL") ? 1 : 0);
  });
});

describe("the native messaging manifest and the key host's config", () => {
  it("names the host, an absolute path and exactly one extension origin, no wildcard", () => {
    const m = JSON.parse(read("pq-key-host/install/com.purser.pq_key_host.json")) as Record<string, unknown>;
    expect(m.name).toBe(PQ_KEY_HOST_NAME);
    expect(m.type).toBe("stdio");
    expect(String(m.path)).toMatch(/^\/usr\/local\/lib\/purser\/purser-pq-key-host$/);
    expect(m.allowed_origins).toEqual(["chrome-extension://EXTENSION_ID_PLACEHOLDER/"]);
  });

  it("the example config seals to PCR 7 and the signed PCR 11 policy and talks to the kernel's resource manager", () => {
    const c = JSON.parse(read("pq-key-host/install/pq-key-host.example.json")) as { tcti: string; pcrPolicy: { mode: string; literalPcrs: number[]; signedPcrs: number[] } };
    expect(c.tcti).toBe("device:/dev/tpmrm0");
    expect(c.pcrPolicy).toMatchObject({ mode: "signed", literalPcrs: [7], signedPcrs: [11] });
  });

  it("offers only post-quantum key exchange to SSH clients", () => {
    expect(read("ssh/50-purser-node.conf")).toMatch(/^KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512$/m);
    expect(read("caddy/Caddyfile")).toMatch(/curves x25519mlkem768 x25519/);
  });
});
