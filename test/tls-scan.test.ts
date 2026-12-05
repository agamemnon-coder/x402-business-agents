// ASVS V9.1.2, V9.1.3, V9.2.4: the recorded TLS scan of Purser's public hosts (scripts/tls-scan.ts, Qualys SSL Labs,
// docs/evidence/tls-scan-*.json) and the verdicts docs/security/asvs-l2.md gives, held to each other: a row cannot say
// Pass while the newest record says the hosts accept TLS 1.0 or a CBC suite. Then the rules themselves.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strongSuite, tlsVerdicts, type TlsScanRecord } from "../scripts/tls-scan.js";

const newest = readdirSync("docs/evidence").filter((f) => /^tls-scan-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
const record = JSON.parse(readFileSync(`docs/evidence/${newest}`, "utf8")) as TlsScanRecord;
const asvs = readFileSync("docs/security/asvs-l2.md", "utf8");
const verdictOf = (id: string) => new RegExp(`^\\| ${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\| [^|]+ \\| (\\*\\*Fail\\*\\*|Pass|N/A) \\|`, "m").exec(asvs)?.[1];

describe("the recorded TLS scan", () => {
  it("scanned both public hosts, every address", () => {
    expect(record.hosts.map((h) => h.host).sort()).toEqual(["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"]);
    for (const h of record.hosts) expect(h.endpoints.length).toBeGreaterThan(0);
  });

  it("asvs-l2.md says what the newest record shows, row by row", () => {
    for (const v of tlsVerdicts(record)) expect({ id: v.id, verdict: verdictOf(v.id) }).toEqual({ id: v.id, verdict: v.pass ? "Pass" : "**Fail**" });
  });

  it("the rules: TLS 1.0 or a CBC suite fails; AEAD with forward secrecy and TLS 1.2/1.3 pass; revocation by CRL when no OCSP is run", () => {
    expect(strongSuite("TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256")).toBe(true);
    expect(strongSuite("TLS_AES_256_GCM_SHA384")).toBe(true);
    expect(strongSuite("TLS_ECDHE_ECDSA_WITH_AES_128_CBC_SHA")).toBe(false);
    expect(strongSuite("TLS_RSA_WITH_AES_128_GCM_SHA256")).toBe(false);
    const ep = { ip: "1", grade: "A+", protocols: ["TLS 1.2", "TLS 1.3"], suites: { "TLS 1.3": ["TLS_AES_128_GCM_SHA256"] }, ocsp_stapling: false,
      chain: [{ subject: "CN=a", issuer: "CN=ca", ocsp: [], crl: ["http://crl"], revocation_status: 2, not_after: "2027-01-01" }] };
    expect(tlsVerdicts({ scanned_at: "", by: "", hosts: [{ host: "h", endpoints: [ep] }] }).map((v) => v.pass)).toEqual([true, true, true]);
    const old = { ...ep, protocols: ["TLS 1.0", "TLS 1.2"], suites: { "TLS 1.0": ["TLS_ECDHE_ECDSA_WITH_AES_128_CBC_SHA"] }, chain: [{ ...ep.chain[0]!, crl: [] }] };
    expect(tlsVerdicts({ scanned_at: "", by: "", hosts: [{ host: "h", endpoints: [old] }] }).map((v) => v.pass)).toEqual([false, false, false]);
    expect(tlsVerdicts({ scanned_at: "", by: "", hosts: [] }).every((v) => !v.pass)).toBe(true);
  });
});
