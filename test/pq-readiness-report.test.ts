// The post-quantum readiness report (npm run pq:report; src/crypto/pqReadiness.ts, src/cli/pqReport.ts): every use of
// cryptography from the CBOM, Purser OS's CBOM and the configuration, each post-quantum, hybrid, symmetric or classical
// only. The committed record is what the files give now, and a NEW classical-only use without a listed reason and plan
// makes the report refuse, as does a status line it does not understand or a reason left for a use that is gone.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pqReportFiles, RECORD, SUMMARY } from "../src/cli/pqReport.js";
import { CLASSICAL_REASONS, cbomStatus, pqReadiness, REPORT_SOURCES } from "../src/crypto/pqReadiness.js";

const ROOT = process.cwd();
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
/** A copy of just the files the report reads. */
const copyRoot = () => {
  const r = mkdtempSync(join(tmpdir(), "pq-readiness-"));
  made.push(r);
  for (const f of REPORT_SOURCES) { mkdirSync(dirname(join(r, f)), { recursive: true }); cpSync(join(ROOT, f), join(r, f)); }
  return r;
};
const edit = (r: string, f: string, change: (s: string) => string) => writeFileSync(join(r, f), change(readFileSync(join(r, f), "utf8")));
const addCbom = (r: string, ref: string, status: string) => edit(r, "docs/security/cbom.cdx.json", (s) => {
  const c = JSON.parse(s) as { components: unknown[] };
  c.components.push({ type: "cryptographic-asset", "bom-ref": `crypto/algorithm/${ref}`, name: ref, cryptoProperties: { assetType: "algorithm", algorithmProperties: { primitive: "signature" } }, properties: [{ name: "purser:quantum-status", value: status }, { name: "purser:used-for", value: "a new use" }] });
  return JSON.stringify(c);
});

describe("npm run pq:report", () => {
  it("the committed record and summary are what the files give now", () => {
    const files = pqReportFiles(ROOT);
    expect(readFileSync(RECORD, "utf8")).toBe(files[RECORD]);
    expect(readFileSync(SUMMARY, "utf8")).toBe(files[SUMMARY]);
  });

  it("lists SSH, VPN, TLS, signatures, archives and passkeys; every classical-only use has its reason and plan", () => {
    const r = pqReadiness(ROOT);
    for (const area of ["ssh", "vpn", "tls", "signatures", "archives", "passkeys"]) expect(r.uses.some((u) => u.area === area), area).toBe(true);
    for (const u of r.uses.filter((x) => x.status === "classical-only")) {
      expect(u.reason, u.id).toMatch(/.{20,}/);
      expect(u.plan, u.id).toMatch(/.{20,}/);
    }
    expect(r.summary.uses).toBe(r.uses.length);
    expect(r.summary.pq + r.summary.hybrid + r.summary.symmetric + r.summary["classical-only"]).toBe(r.uses.length);
    // What this branch made post-quantum is read from the files, not assumed.
    const by = (id: string) => r.uses.find((u) => u.id === id)!;
    expect(by("config:ssh-kex:appliance/workstation/rootfs/etc/ssh/ssh_config.d/05-purser-pq.conf").status).toBe("hybrid");
    expect(by("config:workstation-crypto-policy").status).toBe("hybrid");
    expect(by("config:workstation-vpn-pq-psk")).toMatchObject({ status: "hybrid", active: false });
    expect(by("config:workstation-vpn-unpaired").status).toBe("classical-only");
    expect(by("cbom:ecdsa-p256")).toMatchObject({ area: "passkeys", status: "classical-only" });
    expect(by("cbom:x-wing")).toMatchObject({ area: "archives", status: "hybrid" });
  });

  it("refuses a NEW classical-only use that has no listed reason", () => {
    const r = copyRoot();
    addCbom(r, "ecdsa-brainpool", "Broken by Shor's algorithm. A new use.");
    expect(() => pqReadiness(r)).toThrow(/cbom:ecdsa-brainpool: classical only .* with no listed reason/);
  });

  it("refuses when a configuration regresses to classical: an SSH file, the crypto policy, the runner's TLS groups stay checked", () => {
    const r = copyRoot();
    edit(r, "appliance/workstation/rootfs/etc/ssh/ssh_config.d/05-purser-pq.conf", (s) => s.replace("KexAlgorithms mlkem768x25519-sha256,", "KexAlgorithms curve25519-sha256,mlkem768x25519-sha256,"));
    expect(() => pqReadiness(r)).toThrow(/config:ssh-kex:appliance\/workstation\/rootfs\/etc\/ssh\/ssh_config\.d\/05-purser-pq\.conf: classical only \(classical key exchange offered: curve25519-sha256\)/);
    const r2 = copyRoot();
    rmSync(join(r2, "appliance/workstation/rootfs/etc/crypto-policies/policies/modules/PURSER-PQ.pmod"));
    expect(() => pqReadiness(r2)).toThrow(/config:workstation-crypto-policy: classical only/);
    const r3 = copyRoot();
    edit(r3, "appliance/workstation/rootfs/etc/chromium/policies/managed/purser.json", (s) => s.replace('"PostQuantumKeyAgreementEnabled": true', '"PostQuantumKeyAgreementEnabled": false'));
    expect(() => pqReadiness(r3)).toThrow(/config:workstation-browser: classical only/);
  });

  it("refuses a status line it does not understand, and a reason left for a use that is gone", () => {
    const r = copyRoot();
    addCbom(r, "mystery", "Probably fine.");
    expect(() => pqReadiness(r)).toThrow(/cbom:mystery: its quantum status .* is not one this report understands/);
    const r2 = copyRoot();
    edit(r2, "docs/security/cbom.cdx.json", (s) => { const c = JSON.parse(s) as { components: { "bom-ref": string }[] }; c.components = c.components.filter((x) => x["bom-ref"] !== "crypto/algorithm/voprf-ristretto255-sha512"); return JSON.stringify(c); });
    expect(() => pqReadiness(r2)).toThrow(/cbom:voprf-ristretto255-sha512: listed in CLASSICAL_REASONS but no classical-only use has that id any more/);
    expect(Object.keys(CLASSICAL_REASONS).length).toBe(pqReadiness(ROOT).summary["classical-only"]);
  });

  it("classifies a status line by its first words only", () => {
    expect(cbomStatus("Broken by Shor's algorithm.")).toBe("classical-only");
    expect(cbomStatus("CLASSICAL: rests on CDH")).toBe("classical-only");
    expect(cbomStatus("Post-quantum hybrid KEM")).toBe("hybrid");
    expect(cbomStatus("Key exchange hybrid post-quantum")).toBe("hybrid");
    expect(cbomStatus("Post-quantum (FIPS 204)")).toBe("pq");
    expect(cbomStatus("Symmetric: Grover")).toBe("symmetric");
    expect(cbomStatus("Not quite Post-quantum")).toBeNull();
  });
});
