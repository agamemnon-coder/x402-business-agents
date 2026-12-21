// Filtered DNS through Cloudflare Gateway on Purser OS Workstation (21 Dec 2026, appliance/workstation/src/filteredDns.ts):
// opt-in, off in the image. The pasted DNS over TLS hostname is checked before anything uses it (desk, gate, root helper);
// the resolved drop-in is exactly Gateway's two anycast addresses authenticated as that hostname, strict DNS over TLS,
// for every domain; on and off go through the gate (PIN and key); no shell anywhere; the owner's hostname is in no file
// of the image or the repository.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DOT_HOST, DROPIN_PATH, dropInText, FILTERED_DNS_OFF_UNIT, FILTERED_DNS_STATE, FILTERED_DNS_UNIT, FilteredDnsState, filteredDnsCalls,
  GATEWAY_DOT_IPS, maskHost, parseDotHost, readFilteredDns, type DnsGateAction,
} from "../appliance/workstation/src/filteredDns.js";
import { createGated, describe as describeAction, Outward } from "../appliance/workstation/src/gated.js";
import { actionById } from "../appliance/workstation/src/actions.js";
import { CONTROLS } from "../appliance/workstation/src/systemSettings.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";
import { createAudit } from "../appliance/workstation/src/audit.js";
import { newHybridKeys } from "../appliance/shell/src/admin.js";

const WS = join(import.meta.dirname, "../appliance/workstation");
// A made-up location subdomain (no one's account).
const HOST = "abc123xyz9.cloudflare-gateway.com";

describe("the hostname: checked before use, the same rule everywhere", () => {
  it("takes a Gateway DoT hostname, trimmed and lower-cased; refuses everything else", () => {
    expect(parseDotHost(HOST)).toBe(HOST);
    expect(parseDotHost(`  ${HOST.toUpperCase()}\n`)).toBe(HOST);
    expect(parseDotHost("abcdef.cloudflare-gateway.com")).toBe("abcdef.cloudflare-gateway.com");
    expect(parseDotHost(`${"a".repeat(32)}.cloudflare-gateway.com`)).not.toBeNull();
    for (const bad of [
      "abcde.cloudflare-gateway.com", `${"a".repeat(33)}.cloudflare-gateway.com`, "abc-123.cloudflare-gateway.com", "abc_123x.cloudflare-gateway.com",
      "abc123.cloudflare-gateway.com.evil.example", "evil.example", "x.abc123.cloudflare-gateway.com", "abc123.cloudflare-gateway.co",
      `${HOST};reboot`, `${HOST} 1.1.1.1`, `${HOST}\nDNS=1.1.1.1`, `$(id).cloudflare-gateway.com`, "abc123.cloudflare-gateway.com#x", "", 42, null, undefined, { host: HOST },
    ]) expect(parseDotHost(bad), String(bad)).toBeNull();
    expect(DOT_HOST.source).toBe("^[a-z0-9]{6,32}\\.cloudflare-gateway\\.com$");
    expect(FilteredDnsState.safeParse({ host: HOST }).success).toBe(true);
    expect(FilteredDnsState.safeParse({ host: HOST, extra: 1 }).success).toBe(false);
    expect(FilteredDnsState.safeParse({ host: "evil.example" }).success).toBe(false);
  });

  it("is masked wherever it is shown after the secure screen (the subdomain names the owner's account)", () => {
    expect(maskHost(HOST)).toBe("ab….cloudflare-gateway.com");
  });
});

describe("the drop-in: Gateway's two addresses as that hostname, strict DNS over TLS, every domain", () => {
  it("is exactly this text, and nothing unchecked can be written", () => {
    expect(dropInText(HOST)).toBe([
      "# Purser OS Workstation: filtered DNS through Cloudflare Gateway (Settings, Privacy; src/filteredDns.ts).",
      "# Written by purser-filtered-dns after the owner's PIN and key; removed when it is turned off. Do not edit.",
      "[Resolve]",
      "DNS=",
      `DNS=162.159.36.5#${HOST} 162.159.36.20#${HOST}`,
      "DNSOverTLS=yes",
      "Domains=",
      "Domains=~.",
      "",
    ].join("\n"));
    expect(GATEWAY_DOT_IPS).toEqual(["162.159.36.5", "162.159.36.20"]);
    expect(() => dropInText("abc123.cloudflare-gateway.com\nDNS=1.1.1.1")).toThrow(/not a Cloudflare Gateway/);
    expect(() => dropInText("1.1.1.1")).toThrow();
    expect(DROPIN_PATH).toBe("/etc/systemd/resolved.conf.d/90-purser-filtered-dns.conf");
  });

  it("is read back: off without the file, on with its hostname, unknown when it is not Purser's text", () => {
    expect(readFilteredDns(null)).toEqual({ on: false, host: null });
    expect(readFilteredDns(dropInText(HOST))).toEqual({ on: true, host: HOST });
    expect(readFilteredDns(`${dropInText(HOST)}DNS=1.1.1.1\n`)).toBeNull();
    expect(readFilteredDns("[Resolve]\nDNS=1.1.1.1\n")).toBeNull();
    expect(readFilteredDns(dropInText(HOST).replace(`162.159.36.20#${HOST}`, "162.159.36.20#other1.cloudflare-gateway.com"))).toBeNull();
  });
});

describe("the desk's calls: refused before the gate when the hostname is wrong; the gate asked with exactly the action", () => {
  const backend = (dropIn: string | null, answer: { ok: true } | { ok: false; code: string; reason: string } = { ok: true }) => {
    const asked: DnsGateAction[] = [];
    let file = dropIn;
    const calls = filteredDnsCalls({ readDropIn: () => file, gate: async (a) => { asked.push(a); if (answer.ok) file = a.kind === "dns.filter" ? dropInText(a.host) : null; return answer; } });
    return { calls, asked };
  };

  it("on: a checked, lower-cased hostname reaches the gate; a bad one never does", async () => {
    const b = backend(null);
    expect(await b.calls["dns.filter"]({ on: true, host: "evil.example" })).toMatchObject({ ok: false, code: "bad_host" });
    expect(await b.calls["dns.filter"]({ on: true, host: `${HOST};rm -rf /` })).toMatchObject({ ok: false, code: "bad_host" });
    expect(await b.calls["dns.filter"]({ on: true, host: HOST, extra: "x" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(b.asked).toEqual([]);
    const r = await b.calls["dns.filter"]({ on: true, host: ` ${HOST.toUpperCase()} ` });
    expect(r).toMatchObject({ ok: true, data: { on: true, host: "ab….cloudflare-gateway.com", known: true } });
    expect(b.asked).toEqual([{ kind: "dns.filter", host: HOST }]);
    expect(JSON.stringify(r)).not.toContain(HOST);
  });

  it("off: asks the gate; already off asks nothing; a refusal (no PIN and key) is said with the gate's code", async () => {
    const on = backend(dropInText(HOST));
    expect(await on.calls["dns.filter"]({ on: false })).toMatchObject({ ok: true, data: { on: false } });
    expect(on.asked).toEqual([{ kind: "dns.unfilter" }]);
    const off = backend(null);
    expect(await off.calls["dns.filter"]({ on: false })).toMatchObject({ ok: true, message: "Filtered DNS is already off" });
    expect(off.asked).toEqual([]);
    const refused = backend(null, { ok: false, code: "gate", reason: "no PIN and key" });
    expect(await refused.calls["dns.filter"]({ on: true, host: HOST })).toEqual({ ok: false, code: "gate", message: "no PIN and key" });
  });

  it("pressed bare it changes nothing; the status says on, off or not Purser's file", async () => {
    const b = backend(null);
    expect(await b.calls["dns.filter"]({})).toMatchObject({ ok: true, data: { on: false } });
    expect(await b.calls["dns.filter"](null)).toMatchObject({ ok: true });
    expect(b.asked).toEqual([]);
    expect(await backend("[Resolve]\nDNS=9.9.9.9\n").calls["dns.status"]()).toMatchObject({ ok: true, data: { on: false, known: false } });
  });
});

describe("the gate: on and off are outward actions (PIN and key), shown in full, audited masked", () => {
  it("parses only a checked hostname; the secure screen shows it, the audit keeps it masked", () => {
    expect(Outward.safeParse({ kind: "dns.filter", host: HOST }).success).toBe(true);
    expect(Outward.safeParse({ kind: "dns.unfilter" }).success).toBe(true);
    for (const bad of [{ kind: "dns.filter", host: "evil.example" }, { kind: "dns.filter" }, { kind: "dns.filter", host: HOST, extra: 1 }, { kind: "dns.unfilter", host: HOST }]) expect(Outward.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    const v = describeAction(Outward.parse({ kind: "dns.filter", host: HOST }));
    expect(v.title).toBe("Filter DNS through Cloudflare Gateway");
    expect(v.rows).toContainEqual(["DNS over TLS", HOST]);
    expect(v.params).toEqual({ kind: "dns.filter", host: "ab….cloudflare-gateway.com" });
    expect(describeAction(Outward.parse({ kind: "dns.unfilter" })).title).toBe("Stop filtering DNS");
  });

  it("without an enrolled operator, neither is confirmed and nothing runs", async () => {
    const audit = createAudit(newHybridKeys());
    let ran = 0;
    const g = createGated({ state: () => ({ pinRecord: null, key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } }), saveLockout: () => undefined, phrase: ["a", "b", "c"], audit, prompt: async () => null, execute: async () => { ran++; return { summary: "x" }; } });
    for (const action of [{ kind: "dns.filter", host: HOST }, { kind: "dns.unfilter" }]) {
      expect(await g.handle(JSON.stringify({ op: "authorize", action }))).toMatchObject({ ok: false, code: "no_operator" });
      expect(await g.handle(JSON.stringify({ op: "execute", action, grant: "0".repeat(32) }))).toMatchObject({ ok: false });
    }
    expect(ran).toBe(0);
  });

  it("the registry: on and off are one gated call for the operator; the status is everyone's; the page's controls loosen nothing", () => {
    expect(actionById("call.dns.filter")).toMatchObject({ gate: "pin+key", roles: ["operator"], app: "settings" });
    expect(actionById("call.dns.status")).toMatchObject({ gate: "none" });
    expect(CONTROLS.filter((c) => c.action === "call.dns.filter").map((c) => [c.id, c.page, c.loosens])).toEqual([["privacy.dns_filter_on", "privacy", false], ["privacy.dns_filter_off", "privacy", false]]);
  });
});

describe("the image: the root helper, its units and polkit; no shell; no owner's hostname", () => {
  const read = (p: string) => readFileSync(join(WS, p), "utf8");
  it("purser-gated writes its record and starts only the two units; polkit lets only purser-gate start them", () => {
    const gated = read("bin/purser-gated.ts");
    expect(gated).toMatch(/case "dns\.filter": writeAtomic\(FILTERED_DNS_STATE, JSON\.stringify\(\{ host: a\.host \}\), 0o640\); sys\(\["restart", FILTERED_DNS_UNIT\]\)/);
    expect(gated).toMatch(/case "dns\.unfilter": rmSync\(FILTERED_DNS_STATE, \{ force: true \}\); sys\(\["start", FILTERED_DNS_OFF_UNIT\]\)/);
    expect([FILTERED_DNS_STATE, FILTERED_DNS_UNIT, FILTERED_DNS_OFF_UNIT]).toEqual(["/var/lib/purser-gate/filtered-dns.json", "purser-filtered-dns.service", "purser-filtered-dns-off.service"]);
    const rules = read("rootfs/usr/share/polkit-1/rules.d/50-purser.rules");
    expect(rules).toContain('if (subject.user === "purser-gate" && (verb === "start" || verb === "restart") && (unit === "purser-filtered-dns.service" || unit === "purser-filtered-dns-off.service")) return polkit.Result.YES;');
    expect(rules.match(/purser-filtered-dns/g)).toHaveLength(2);
  });

  it("the root helper parses the gate's file again, writes only Purser's drop-in, reloads resolved with a fixed argv", () => {
    const helper = read("bin/purser-filtered-dns.ts");
    expect(helper).toContain("FilteredDnsState.safeParse(state)");
    expect(helper).toContain("dropInText(p.data.host)");
    expect(helper).toContain('spawnSync("systemctl", ["reload-or-restart", "systemd-resolved.service"]');
    expect(helper).not.toMatch(/shell:\s*true|execSync|\bexec\(/);
    expect(PROGRAMS as readonly string[]).toContain("purser-filtered-dns");
    const on = read("rootfs/usr/lib/systemd/system/purser-filtered-dns.service"), off = read("rootfs/usr/lib/systemd/system/purser-filtered-dns-off.service");
    for (const u of [on, off]) for (const l of ["Type=oneshot", "NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "ReadWritePaths=-/etc/systemd/resolved.conf.d"]) expect(u).toMatch(new RegExp(`^${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    expect(on).toMatch(/^ExecStart=\/usr\/bin\/node \/usr\/lib\/purser\/workstation\/purser-filtered-dns\.mjs on$/m);
    expect(on).toMatch(/^ConditionPathExists=\/var\/lib\/purser-gate\/filtered-dns\.json$/m);
    expect(on).toMatch(/^CapabilityBoundingSet=CAP_DAC_READ_SEARCH$/m);
    expect(off).toMatch(/^ExecStart=\/usr\/bin\/node \/usr\/lib\/purser\/workstation\/purser-filtered-dns\.mjs off$/m);
    expect(off).toMatch(/^CapabilityBoundingSet=$/m);
    for (const u of [on, off]) expect(u).not.toMatch(/^\[Install\]/m);
  });

  it("the image carries no Gateway location's hostname and no drop-in of its own: off until the owner turns it on", () => {
    const hits: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/[a-z0-9]{6,32}\.cloudflare-gateway\.com/.test(readFileSync(p, "latin1"))) hits.push(p); } };
    walk(join(WS, "rootfs"));
    expect(hits).toEqual([]);
    expect(existsSync(join(WS, "rootfs/etc/systemd/resolved.conf.d"))).toBe(false);
  });
});
