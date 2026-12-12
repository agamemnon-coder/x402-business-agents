// Purser Scan: a security scan of this machine built only from real answers (posture, connections, devices, firewall,
// passwords, the guard, the session's own settings), run one check at a time, scored, saved and signed.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKS, scanner, scoreOf, type ScanInputs } from "../appliance/workstation/src/scan.js";
import { pqSign, pqVerify } from "../appliance/workstation/src/forge.js";

const seed = new Uint8Array(32).fill(7);
const good = (): ScanInputs => ({
  posture: async () => ({ overall: "ok", rows: [{ id: "firewall", label: "Firewall", value: "On", level: "ok", detail: "" }, { id: "secure_boot", label: "Secure Boot", value: "enabled", level: "ok", detail: "" }, { id: "tpm", label: "TPM 2.0", value: "Not reported", level: "off", detail: "" }] }),
  net: async () => ({ counts: { plain: 0, exposed: 0 }, listening: [], wifi: [{ inUse: true, ssid: "Home", open: false, security: "WPA3" }] }),
  devices: async () => ({ usb: [] }),
  firewall: async () => ({ total: 3, sources: [{ key: "198.51.100.7", n: 3 }] }),
  passwords: async () => ({ logins: 4, weak: 0, reused: 0, common: 0, insecure: 0 }),
  guard: async () => ({ findings: [] }),
  session: async () => ({ lockEnabled: true, idleSeconds: 300, autologin: false, sshd: false }),
});

const run = async (inputs: ScanInputs, dir = mkdtempSync(join(tmpdir(), "scan-"))) => {
  const s = scanner({ dir, inputs, now: () => new Date("2026-12-12T10:00:00Z"), sign: (t) => pqSign({ text: t }, seed) });
  const st = s.start();
  for (const c of st.checks) await s.step({ id: st.id, check: c.id });
  return { s, dir, report: s.finish({ id: st.id }) };
};

describe("Purser Scan", () => {
  it("a clean machine scores 100; a check that could not answer is listed as not checked, never as passed", async () => {
    const { report } = await run(good());
    expect(report.score).toBe(100);
    expect(report.findings).toEqual([]);
    expect(report.notChecked.map((x) => x.label)).toContain("TPM 2.0");
    expect(report.checks.map((c) => c.id)).toEqual(CHECKS.map((c) => c.id));
  });
  it("turns real problems into findings with a severity, a fix and the app to fix it in", async () => {
    const i = good();
    i.posture = async () => ({ overall: "alert", rows: [{ id: "firewall", label: "Firewall", value: "NOT running", level: "bad", detail: "" }, { id: "integrity", label: "File integrity", value: "CHANGED", level: "bad", detail: "" }] });
    i.net = async () => ({ counts: { plain: 2, exposed: 1 }, listening: [{ process: "python3", port: 8000, exposed: true }], wifi: [{ inUse: true, ssid: "Cafe", open: true, security: "--" }] });
    i.devices = async () => ({ usb: [{ name: "USB Keyboard", id: "05ac:024f", policy: "block", risk: "a keyboard that was not enrolled" }] });
    i.passwords = async () => ({ logins: 5, weak: 2, reused: 1, common: 0, insecure: 0 });
    i.session = async () => ({ lockEnabled: false, idleSeconds: 0, autologin: true, sshd: true });
    const { report } = await run(i);
    const by = Object.fromEntries(report.findings.map((f) => [f.id, f]));
    expect(by["posture.firewall"]!.severity).toBe("critical");
    expect(by["posture.integrity"]!.severity).toBe("critical");
    expect(by["net.open-wifi"]!.severity).toBe("high");
    expect(by["net.exposed"]!.detail).toMatch(/python3.*8000/);
    expect(by["devices.risk"]!.app).toBe("devices");
    expect(by["passwords.weak"]!.detail).toMatch(/2/);
    expect(by["session.autologin"]!.severity).toBe("high");
    expect(report.score).toBe(scoreOf(report.findings));
    expect(report.score).toBeLessThan(30);
    expect(report.findings.map((f) => f.severity)).toEqual([...report.findings.map((f) => f.severity)].sort((a, b) => ["critical", "high", "medium", "low"].indexOf(a) - ["critical", "high", "medium", "low"].indexOf(b)));
  });
  it("a check that throws is not checked, not passed, and the scan goes on", async () => {
    const i = good(); i.devices = async () => { throw new Error("usbguard: permission denied"); };
    const { report } = await run(i);
    expect(report.checks.find((c) => c.id === "devices")!.status).toBe("unknown");
    expect(report.notChecked.find((x) => x.label === "USB devices")!.why).toMatch(/permission denied/);
  });
  it("saves the report signed with ML-DSA-65; a changed byte no longer verifies; history lists it", async () => {
    const { s, dir, report } = await run(good());
    const file = join(dir, `${report.id}.json`), saved = JSON.parse(readFileSync(file, "utf8"));
    expect(pqVerify({ text: saved.body, publicKey: saved.publicKey, signature: saved.signature }).valid).toBe(true);
    expect(s.get({ id: report.id }).verified).toBe(true);
    writeFileSync(file, JSON.stringify({ ...saved, body: saved.body.replace('"score":100', '"score":99') }));
    expect(s.get({ id: report.id }).verified).toBe(false);
    expect(s.list().map((x) => x.id)).toEqual([report.id]);
  });
  it("refuses a step for an unknown scan, an unknown check, a check run twice, and a finish before every check", async () => {
    const s = scanner({ dir: mkdtempSync(join(tmpdir(), "scan-")), inputs: good(), now: () => new Date(), sign: (t) => pqSign({ text: t }, seed) });
    await expect(s.step({ id: "0000000000-nope", check: "posture" })).rejects.toThrow(/no such scan/);
    const st = s.start();
    await expect(s.step({ id: st.id, check: "rm -rf" })).rejects.toThrow();
    await s.step({ id: st.id, check: "posture" });
    await expect(s.step({ id: st.id, check: "posture" })).rejects.toThrow(/already/);
    expect(() => s.finish({ id: st.id })).toThrow(/not every check/);
    expect(() => s.get({ id: "../../etc/passwd" })).toThrow();
  });
});
