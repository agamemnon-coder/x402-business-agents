// ASVS V9.1.2, V9.1.3, V9.2.4: the recorded TLS scan of Purser's public hosts (scripts/tls-scan.ts, Qualys SSL Labs,
// docs/evidence/tls-scan-*.json) and the verdicts docs/security/asvs-l2.md gives, held to each other: a row cannot say
// Pass while the newest record says the hosts accept TLS 1.0 or a CBC suite. Then the rules themselves.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOMAIN_HOSTS, fromSslLabs, HOSTS, strongSuite, tlsVerdicts, type TlsScanRecord } from "../scripts/tls-scan.js";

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

describe("the addresses customers use (X-PLAN-006, P09-002)", () => {
  type Answer = Parameters<typeof fromSslLabs>[0];
  const answer = (host: string, o: { old?: boolean; dead?: boolean } = {}): Answer => ({
    host,
    endpoints: [o.dead ? { ipAddress: "192.0.2.1", statusMessage: "Unable to connect to the server" } : { ipAddress: "192.0.2.1", grade: "A+", details: {
      protocols: [{ name: "TLS", version: "1.2" }, { name: "TLS", version: "1.3" }, ...(o.old ? [{ name: "TLS", version: "1.0" }] : [])], suites: [{ protocol: 772, list: [{ name: "TLS_AES_128_GCM_SHA256" }] }], ocspStapling: true } }],
    certs: [{ subject: `CN=${host}`, issuerSubject: "CN=Some CA", crlURIs: ["http://c.example/crl"], revocationStatus: 2, notAfter: 1_800_000_000_000 }],
  }) as unknown as Answer;
  const judge = (...a: Answer[]) => tlsVerdicts({ scanned_at: "2026-12-26T00:00:00Z", by: "a test", hosts: a.map(fromSslLabs) });
  it("are scanned, and pass with TLS 1.2 and 1.3 and strong suites only", () => {
    expect(HOSTS.slice(0, 2)).toEqual(["purseragent.com", "app.purseragent.com"]);
    expect(judge(...DOMAIN_HOSTS.map((h) => answer(h))).map((v) => v.pass)).toEqual([true, true, true]);
    expect(judge(answer("purseragent.com"), answer("app.purseragent.com", { old: true })).find((v) => v.id === "V9.1.3")).toMatchObject({ pass: false, why: expect.stringContaining("app.purseragent.com") });
  });
  it("one that could not be measured is never a pass", () => {
    expect(judge(answer("purseragent.com"), answer("app.purseragent.com", { dead: true }))).toEqual(["V9.1.2", "V9.1.3", "V9.2.4"].map((id) => ({ id, pass: false, why: "not measured: app.purseragent.com" })));
    expect(judge(answer("purseragent.com", { dead: true })).every((v) => !v.pass)).toBe(true);
  });
  it("are scanned every month, the record kept for a person to commit, with nothing else reached and nothing written", () => {
    const wf = readFileSync(".github/workflows/tls-scan.yml", "utf8");
    for (const x of ["cron:", "permissions: {}", "contents: read", "egress-policy: block", "api.ssllabs.com:443", "npm run --silent tls-scan -- --domain --check", "path: docs/evidence/tls-scan-*.json"]) expect(wf).toContain(x);
    expect(wf).not.toMatch(/secrets\.|: write/);
  });
});
