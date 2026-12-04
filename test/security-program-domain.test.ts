// The domain security kit (docs/security/domain.md): npm run domain-check reads DNS over HTTPS and the domain's HTTPS
// answers and says, per RFC, what is set up and what is not; its CT watch alerts on a certificate from an issuer CAA does
// not name. Offline: recorded answers (test/fixtures/domain/) and a stand-in fetch, never the network.
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/domainCheck.js";
import { checkDomain, fixtureNet, hstsDirectives, liveNet, normaliseDomain, parseCaa, txtText, type CheckResult } from "../src/domainCheck/checks.js";
import { ctRecord, issuerOrg } from "../src/domainCheck/ct.js";
import { checkSecurityTxt } from "../src/domainCheck/securityTxt.js";
import { SECURITY_TXT, SECURITY_TXT_CANONICAL } from "../src/lib/securityTxt.js";

const NOW = new Date("2026-12-04T12:00:00Z");
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/domain/${name}.json`, import.meta.url), "utf8")) as { doh: Record<string, unknown>; http: Record<string, unknown>; crtsh: unknown };
const byId = (rs: CheckResult[]) => Object.fromEntries(rs.map((r) => [r.id, r]));

describe("npm run domain-check on recorded answers", () => {
  it("passes every check on a domain set up as docs/security/domain.md says", async () => {
    const r = await checkDomain("Pay.Example.", fixtureNet(fixture("good")), { cas: ["letsencrypt.org"], dkimSelectors: ["s1"], now: NOW });
    expect(r.domain).toBe("pay.example");
    expect(r.results.filter((x) => x.status !== "pass").map((x) => [x.id, x.status])).toEqual([["null-mx", "skip"]]);
    expect(r.verdict).toBe("pass");
  });

  it("fails each misconfiguration, saying which RFC and why", async () => {
    const r = byId((await checkDomain("pay.example", fixtureNet(fixture("bad")), { cas: ["letsencrypt.org"], dkimSelectors: ["s1"], now: NOW })).results);
    for (const id of ["dnssec", "caa", "mta-sts", "tls-rpt", "dmarc", "spf", "dkim", "hsts", "security-txt"]) expect(r[id]!.status, id).toBe("fail");
    expect(r.dnssec!.detail.join(" ")).toMatch(/no DS record.*AD/);
    expect(r.caa!.detail.join(" ")).toContain("sectigo.com, which is not the chosen CA");
    expect(r.dmarc!.detail).toContain("p=none: p=reject expected");
    expect(r.spf!.detail[0]).toMatch(/2 SPF records.*permerror/);
    expect(r.dkim!.detail[0]).toContain("p= is empty");
    expect(r.hsts!.detail).toEqual(expect.arrayContaining(["no includeSubDomains", "no preload directive", expect.stringMatching(/without redirecting to https/)]));
    expect(r["security-txt"]!.detail.join(" ")).toMatch(/expired.*RFC 9116 2\.5\.5.*text\/html/s);
  });

  it("for a domain that takes no mail: null MX and v=spf1 -all, MTA-STS, TLS-RPT and DKIM skipped", async () => {
    const fx = fixture("good");
    const ans = (name: string, type: number, data: string[]) => ({ Status: 0, AD: true, Answer: data.map((d) => ({ name, type, data: d })) });
    const noMail = { ...fx, doh: { ...fx.doh, "pay.example MX": ans("pay.example.", 15, ["0 ."]), "pay.example TXT": ans("pay.example.", 16, ['"v=spf1 -all"']) } };
    const r = byId((await checkDomain("pay.example", fixtureNet(noMail), { cas: ["letsencrypt.org"], noMail: true, now: NOW })).results);
    expect(r["null-mx"]!.status).toBe("pass");
    expect(r.spf!.status).toBe("pass");
    for (const id of ["mta-sts", "tls-rpt", "dkim"]) expect(r[id]!.status, id).toBe("skip");
    const loose = { ...noMail, doh: { ...noMail.doh, "pay.example TXT": ans("pay.example.", 16, ['"v=spf1 include:x.example -all"']), "pay.example MX": ans("pay.example.", 15, ["10 mx.example."]) } };
    const r2 = byId((await checkDomain("pay.example", fixtureNet(loose), { cas: ["letsencrypt.org"], noMail: true, now: NOW })).results);
    expect([r2.spf!.status, r2["null-mx"]!.status]).toEqual(["fail", "fail"]);
  });

  it("an answer it cannot read fails the check, never passes it", async () => {
    const r = byId((await checkDomain("pay.example", fixtureNet({ doh: { "pay.example CAA": "<html>" }, http: {} }), { cas: ["letsencrypt.org"], now: NOW })).results);
    expect(r.caa!).toMatchObject({ status: "fail", detail: [expect.stringMatching(/could not be checked: .*not DNS JSON/)] });
    expect(r.hsts!.status).toBe("fail");
  });

  it("reads TXT strings, CAA records, HSTS directives and refuses what is not a domain", () => {
    expect(txtText('"v=spf1 include:a " "-all"')).toBe("v=spf1 include:a -all");
    expect(parseCaa('0 issue "letsencrypt.org; validationmethods=dns-01"')).toEqual({ flags: 0, tag: "issue", value: "letsencrypt.org; validationmethods=dns-01" });
    expect(parseCaa('128 tbs "x"')!.flags).toBe(128);
    expect(hstsDirectives("max-age=63072000; includeSubDomains; preload")).toEqual({ maxAge: 63072000, includeSubDomains: true, preload: true });
    expect(hstsDirectives("max-age=\"300\"").maxAge).toBe(300);
    for (const bad of ["", "localhost", "a..b.com", "pay.example/x", "x".repeat(300) + ".com"]) expect(() => normaliseDomain(bad), bad).toThrow(/not a domain name/);
  });

  it("asks Cloudflare's resolver for the DNSSEC-validated JSON form and never follows a redirect", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const f = ((url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new URL(url).origin === "https://cloudflare-dns.com"
        ? new Response(JSON.stringify({ Status: 0, AD: true, Answer: [] }), { headers: { "content-type": "application/dns-json" } })
        : new Response("", { status: 301, headers: { location: "https://pay.example/" } }));
    }) as typeof fetch;
    const net = liveNet(f);
    await net.doh("_dmarc.pay.example", "TXT");
    const got = await net.get("http://pay.example/");
    expect(calls[0]!.url).toBe("https://cloudflare-dns.com/dns-query?name=_dmarc.pay.example&type=TXT&do=1");
    expect((calls[0]!.init!.headers as Record<string, string>).accept).toBe("application/dns-json");
    expect(calls[1]!.init!.redirect).toBe("manual");
    expect(got).toMatchObject({ status: 301, location: "https://pay.example/" });
  });
});

describe("security.txt against RFC 9116", () => {
  it("Purser's own file has Contact, one Expires within a year, Canonical, Policy and Acknowledgments; only the signature is missing", () => {
    for (const url of SECURITY_TXT_CANONICAL) {
      const r = checkSecurityTxt(SECURITY_TXT, { url, contentType: "text/plain; charset=utf-8", now: NOW });
      expect(r.findings).toEqual([{ level: "warn", rfc: "RFC 9116 2.3", detail: "not signed: an OpenPGP cleartext signature is RECOMMENDED" }]);
      expect(r.fields.acknowledgments).toEqual(["https://github.com/agamemnon-coder/x402-business-agents/blob/main/SECURITY.md#credit"]);
    }
  });

  it("reads a cleartext-signed file, dash-escaping undone, and refuses a broken signature block", () => {
    const body = "- Contact: mailto:security@pay.example\nExpires: 2027-06-01T00:00:00Z\nCanonical: https://pay.example/.well-known/security.txt";
    const signed = `-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\n${body}\n-----BEGIN PGP SIGNATURE-----\n\nx\n-----END PGP SIGNATURE-----\n`;
    const r = checkSecurityTxt(signed, { url: "https://pay.example/.well-known/security.txt", now: NOW });
    expect(r).toMatchObject({ signed: true, expires: "2027-06-01T00:00:00Z", findings: [] });
    expect(r.fields.contact).toEqual(["mailto:security@pay.example"]);
    const broken = checkSecurityTxt(signed.replace("-----END PGP SIGNATURE-----", ""), { now: NOW });
    expect(broken.signed).toBe(false);
    expect(broken.findings.map((f) => f.level)).toContain("fail");
  });

  it("fails a file without Contact, with Expires twice, past or not RFC 3339; warns more than a year ahead", () => {
    const lv = (t: string) => checkSecurityTxt(t, { now: NOW }).findings.filter((f) => f.level === "fail").map((f) => f.rfc);
    expect(lv("Expires: 2027-01-01T00:00:00Z")).toEqual(["RFC 9116 2.5.3"]);
    expect(lv("Contact: mailto:a@b.example\nExpires: 2027-01-01T00:00:00Z\nExpires: 2027-02-01T00:00:00Z")).toEqual(["RFC 9116 2.5.5"]);
    expect(lv("Contact: mailto:a@b.example\nExpires: 1 Jan 2027")).toEqual(["RFC 9116 2.5.5"]);
    expect(lv("Contact: mailto:a@b.example\nExpires: 2026-12-01T00:00:00Z")).toEqual(["RFC 9116 2.5.5"]);
    const far = checkSecurityTxt("Contact: mailto:a@b.example\nExpires: 2028-12-31T00:00:00Z", { now: NOW }).findings;
    expect(far.some((f) => f.level === "warn" && /more than a year/.test(f.detail))).toBe(true);
  });
});

describe("the Certificate Transparency watch", () => {
  it("lists the issuers and is ok when every certificate is from an allowed one", () => {
    const r = ctRecord("pay.example", fixture("good").crtsh, ["Let's Encrypt"], { now: NOW });
    expect(r).toMatchObject({ certificates: 2, verdict: "ok", unknown_issuer: [], new_since_last: null, seen: [1001, 1002] });
    expect(r.issuers).toEqual([{ issuer: "Let's Encrypt", count: 2, allowed: true }]);
  });

  it("alerts on a certificate from an issuer CAA does not name, and says what is new since the last record", () => {
    const before = ctRecord("pay.example", fixture("good").crtsh, ["Let's Encrypt"], { now: NOW });
    const r = ctRecord("pay.example", fixture("bad").crtsh, ["let's encrypt"], { now: NOW, previous: before });
    expect(r.verdict).toBe("alert");
    expect(r.unknown_issuer).toEqual([{ id: 1003, issuer: "C=GB, O=Sectigo Limited, CN=Sectigo RSA Domain Validation Secure Server CA", names: ["pay.example", "*.pay.example"], not_before: "2026-12-01T00:00:00" }]);
    expect(r.new_since_last).toEqual([1003]);
    expect(issuerOrg('C=US, O="Example, Inc.", CN=X')).toBe("Example, Inc.");
  });

  it("an answer that is not crt.sh's list is an alert, never an all-clear", () => {
    expect(() => ctRecord("pay.example", { error: "rate limited" }, ["Let's Encrypt"])).toThrow(/cannot tell, so it alerts/);
  });
});

describe("the command", () => {
  it("exits 0 on a good domain, 1 on a bad one, 2 on a wrong call", async () => {
    const out: string[] = [];
    expect(await run(["pay.example", "--dkim-selector", "s1", "--fixture", "test/fixtures/domain/good.json"], (l) => out.push(l), { now: NOW })).toBe(0);
    expect(out.at(-1)).toBe("verdict: pass");
    expect(await run(["pay.example", "--fixture", "test/fixtures/domain/bad.json", "--json"], (l) => out.push(l), { now: NOW })).toBe(1);
    expect((JSON.parse(out.at(-1)!) as { verdict: string }).verdict).toBe("fail");
    expect(await run([], () => {}, { now: NOW })).toBe(2);
    expect(await run(["not a domain"], () => {}, { now: NOW })).toBe(2);
    expect(await run(["pay.example", "--secret", "x"], () => {}, { now: NOW })).toBe(2);
  });

  it("ct writes its record for the next run and alerts with exit 1 on an unknown issuer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ct-"));
    const out: string[] = [];
    expect(await run(["ct", "pay.example", "--allow", "Let's Encrypt", "--fixture", "test/fixtures/domain/good.json", "--out", dir], (l) => out.push(l), { now: NOW })).toBe(0);
    const file = join(dir, readdirSync(dir)[0]!);
    expect(file).toMatch(/ct-pay\.example-2026-12-04\.json$/);
    expect(await run(["ct", "pay.example", "--allow", "Let's Encrypt", "--fixture", "test/fixtures/domain/bad.json", "--previous", file], (l) => out.push(l), { now: NOW })).toBe(1);
    expect(out.join("\n")).toMatch(/ALERT certificate 1003 .*Sectigo/);
    expect(out).toContain("  new since the previous record: 1003");
    expect(await run(["ct", "pay.example"], () => {}, { now: NOW })).toBe(2);
  });

  it("security-txt prints the file the Workers serve, as the text to sign", async () => {
    const out: string[] = [];
    expect(await run(["security-txt"], (l) => out.push(l))).toBe(0);
    expect(`${out.join("\n")}\n`).toBe(SECURITY_TXT);
  });
});
