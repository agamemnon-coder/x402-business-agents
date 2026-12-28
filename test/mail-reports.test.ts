// P21-004, P21-005 and P09-027: npm run mail-reports (src/ops/mailReports.ts) on reports in the shape of RFC 7489's appendix
// C and RFC 8460's appendix B, with test addresses: a stranger mailing as the domain, our own mail refused, a failed TLS
// session, the same report twice; and the tricks: a file that unpacks to far too much, an XML entity, a zip of too much, a
// count that is none. Reports and the list of senders stay out of the repository.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { zipStore } from "../src/lib/zip.js";
import { readReports, ReportRefused, run, summarise } from "../src/ops/mailReports.js";

const D = "purseragent.com", dir = mkdtempSync(join(tmpdir(), "purser-mail-reports-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const record = (ip: string, n: number | string, v: { dkim?: string; spf?: string; disposition?: string; signed?: string } = {}) => `<record><row><source_ip>${ip}</source_ip><count>${n}</count><policy_evaluated><disposition>${v.disposition ?? "none"}</disposition><dkim>${v.dkim ?? "pass"}</dkim><spf>${v.spf ?? "pass"}</spf></policy_evaluated></row><identifiers><header_from>${D}</header_from></identifiers><auth_results><dkim><domain>${v.signed ?? D}</domain><result>${v.dkim ?? "pass"}</result></dkim><spf><domain>${D}</domain><result>${v.spf ?? "pass"}</result></spf></auth_results></record>`;
const dmarc = (records: string, o: { id?: string; domain?: string; ns?: string } = {}) => Buffer.from(`<?xml version="1.0" encoding="UTF-8" ?>\n<feedback${o.ns ? ` xmlns="${o.ns}"` : ""}><report_metadata><org_name>mail.example</org_name><email>noreply@mail.example</email><report_id>${o.id ?? "r-1"}</report_id><date_range><begin>1798156800</begin><end>1798243199</end></date_range></report_metadata><policy_published><domain>${o.domain ?? D}</domain><adkim>s</adkim><aspf>s</aspf><p>reject</p><sp>reject</sp><pct>100</pct></policy_published>${records}</feedback>`);
const tls = (failed: number, type = "certificate-expired", id = "t-1") => Buffer.from(JSON.stringify({
  "organization-name": "Company-X", "date-range": { "start-datetime": "2026-12-25T00:00:00Z", "end-datetime": "2026-12-25T23:59:59Z" }, "contact-info": "sts-reporting@company-x.example", "report-id": id,
  policies: [{ policy: { "policy-type": "sts", "policy-string": ["version: STSv1", "mode: enforce"], "policy-domain": D, "mx-host": ["route1.mx.cloudflare.net"] }, summary: { "total-successful-session-count": 5326, "total-failure-session-count": failed },
    ...(failed ? { "failure-details": [{ "result-type": type, "sending-mta-ip": "2001:db8:abcd:0012::1", "receiving-mx-hostname": "route1.mx.cloudflare.net", "failed-session-count": failed }] } : {}) }],
}));
const say = (...files: Buffer[]) => summarise(files.flatMap(readReports), D);

describe("what the reports say", () => {
  it("our own mail passes, by either check; a stranger is refused and counted, and asks nothing of anybody", () => {
    const s = say(dmarc(record("192.0.2.1", 12) + record("192.0.2.2", 3, { spf: "fail" }) + record("203.0.113.9", 40, { dkim: "fail", spf: "fail", disposition: "reject", signed: "stranger.example" })), tls(0));
    expect(s.lines).toEqual(["1 DMARC report(s): 15 message(s) were ours, 40 in our name were refused, 0 in our name were let through", "  203.0.113.9: 40 in our name, not ours, refused", "  192.0.2.1: 12 of ours passed", "  192.0.2.2: 3 of ours passed", "1 TLS report(s): 5326 encrypted connection(s) to our mail servers went well, 0 failed"]);
    expect(s.attention).toEqual([]);
  });
  it("asks to look at a stranger who got through, at our own mail that was refused, and at a failed encrypted session", () => {
    const s = say(dmarc(record("203.0.113.9", 7, { dkim: "fail", spf: "fail", signed: "stranger.example" }) + record("192.0.2.5", 2, { dkim: "fail", spf: "fail", disposition: "reject" })), tls(303));
    expect(s.attention).toEqual([
      `203.0.113.9 sent 7 message(s) in the name of ${D} that were let through although nothing proves they are ours`,
      "192.0.2.5 sent 2 message(s) that carry our own signature and were refused: is that a sender of ours?",
      "303 encrypted connection(s) to our mail servers failed: certificate-expired",
    ]);
  });
  it("the same report twice counts once; one about another domain not at all; DMARC 2's namespace reads the same", () => {
    const r = dmarc(record("192.0.2.1", 5));
    expect(say(r, gzipSync(r), dmarc(record("192.0.2.1", 1), { id: "r-2", ns: "urn:ietf:params:xml:ns:dmarc-2.0" })).lines[0]).toContain("2 DMARC report(s): 6 message(s)");
    expect(say(dmarc(record("192.0.2.1", 5), { domain: "other.example" })).lines.slice(0, 2)).toEqual(["1 report(s) are about another domain and were left out", "0 DMARC report(s): 0 message(s) were ours, 0 in our name were refused, 0 in our name were let through"]);
  });
  it("reads plain, gzipped and zipped files", () => {
    const zip = zipStore([{ path: "a.xml", content: dmarc(record("192.0.2.1", 1)) }, { path: "b.json", content: tls(0) }], "2026-12-26T00:00:00Z");
    expect(readReports(zip).map((r) => r.kind)).toEqual(["dmarc", "tls"]);
    expect(readReports(gzipSync(tls(0)))[0]).toMatchObject({ kind: "tls", ok: 5326, failed: 0 });
  });
});

describe("the tricks", () => {
  const no = (b: Buffer) => expect(() => readReports(b)).toThrow(ReportRefused);
  it("a file that unpacks to far more than a report, plain, gzipped or zipped", () => {
    no(gzipSync(Buffer.alloc(64 * 1024 * 1024, 32)));
    no(Buffer.alloc(11 * 1024 * 1024, 32));
    no(zipStore(Array.from({ length: 21 }, (_, i) => ({ path: `${i}.json`, content: tls(0) })), "2026-12-26T00:00:00Z"));
    no(gzipSync(gzipSync(tls(0))));
  });
  it("an XML entity, a DTD, a verdict without a sender, a count that is none, and a file that is no report", () => {
    no(Buffer.from('<?xml version="1.0"?><!DOCTYPE feedback [<!ENTITY x SYSTEM "file:///etc/passwd">]><feedback>&x;</feedback>'));
    no(dmarc(record("&undefined;", 1)));
    no(dmarc(record("not-an-address", 1)));
    for (const n of ["-1", "1e9", "", "9999999999"]) no(dmarc(record("192.0.2.1", n)));
    no(Buffer.from("<html/>"));
    no(Buffer.from("hello"));
    no(Buffer.from(JSON.stringify({ "organization-name": "x", "report-id": "1", policies: [{ policy: { "policy-domain": D }, summary: { "total-successful-session-count": -1, "total-failure-session-count": 0 } }] })));
  });
  it("a word of a report cannot break out of its line", () => {
    expect(JSON.stringify(say(tls(1, "x\n::error::<b>")).attention)).not.toMatch(/::error::<|\\n/);
  });
});

describe("the command", () => {
  it("names a file it could not read and says what to look at; keeps the senders outside the repository and says who is new", () => {
    const f = (n: string, b: Buffer) => { writeFileSync(join(dir, n), b); return join(dir, n); }, seen = join(dir, "seen.txt"), out: string[] = [];
    const one = f("one.xml", dmarc(record("192.0.2.1", 1)));
    expect(run([one, "--seen", seen], (l) => out.push(l))).toBe(0);
    expect(out.join()).not.toContain("not there last time");
    expect(run([one, f("two.xml", dmarc(record("192.0.2.77", 1), { id: "r-2" })), "--seen", seen], (l) => out.push(l))).toBe(0);
    expect(out).toContain("  192.0.2.77: not there last time");
    expect(JSON.parse(readFileSync(seen, "utf8"))).toEqual(["192.0.2.1", "192.0.2.77"]);
    expect(run([one, f("bad.xml", Buffer.from("<x/>"))], (l) => out.push(l))).toBe(2);
    expect(out.join("\n")).toContain("not read: bad.xml: not a DMARC report");
    expect(run([one, f("tls.json", tls(4))], () => {})).toBe(1);
    // A name that is not there and a list that is none are unread, not "a stranger got through".
    expect(run([one, join(dir, "gone.xml")], (l) => out.push(l))).toBe(2);
    expect(out.at(-1)).not.toContain("LOOK");
    expect(run([one, "--seen", f("no-list.txt", Buffer.from("{}"))], (l) => out.push(l))).toBe(2);
    expect(readFileSync(join(dir, "no-list.txt"), "utf8")).toBe("{}");
  });
  it("refuses a list of senders inside the repository, and a call without a file", () => {
    const out: string[] = [];
    expect(run([dir, "--seen", "docs/evidence/senders.json"], (l) => out.push(l))).toBe(2);
    expect(run([], (l) => out.push(l))).toBe(2);
    expect(out[0]).toContain("stay outside it");
  });
});
