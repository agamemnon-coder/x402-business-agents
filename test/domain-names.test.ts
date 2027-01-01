// P09-016 and P21-002: the names of purseragent.com held to the list (src/domainCheck/names.ts), beside the daily certificate
// watch. A healthy zone; a name that points at a service that is gone; one answered from elsewhere; one nobody wrote down;
// a wildcard; another nameserver, mail server, sender or DMARC policy. A resolver that does not answer is an error, never
// green. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkNames, EXPECTED_ZONE } from "../src/domainCheck/names.js";
import { DOH_URL_IN_CI, TYPE_CODE, type RRType } from "../src/domainCheck/checks.js";
import { ctWatch, namesIn, type CtEntry } from "../src/ops/ctWatch.js";

type Rec = [type: RRType, data: string];
const D = "purseragent.com", CF: Rec[] = [["A", "104.21.10.10"], ["A", "172.67.1.1"], ["AAAA", "2606:4700:3030::ac43:1"]];
const healthy = (): Record<string, Rec[]> => ({
  [D]: [...CF, ["NS", "ada.ns.cloudflare.com."], ["NS", "bob.ns.cloudflare.com."], ["MX", "13 route1.mx.cloudflare.net."], ["MX", "42 route2.mx.cloudflare.net."], ["TXT", '"v=spf1 include:_spf.mx.cloudflare.net ~all"'], ["TXT", '"some-site-verification=1"']],
  [`www.${D}`]: CF, [`app.${D}`]: CF, [`mta-sts.${D}`]: CF, [`cf-bounce.${D}`]: [["MX", "10 route1.mx.cloudflare.net."]],
  [`_dmarc.${D}`]: [["TXT", '"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s"']],
});
/** A resolver over `zone`; it follows a CNAME as a real one does. `fail`: names it cannot answer for. */
const net = (zone: Record<string, Rec[]>, fail?: RegExp) => ({
  doh: async (name: string, type: RRType) => {
    if (fail?.test(`${name} ${type}`)) return { Status: 2 };
    const own = zone[name], cname = own?.find(([t]) => t === "CNAME")?.[1], rec = cname ? zone[cname] : own;
    const answer = [...(cname ? [{ name, type: TYPE_CODE.CNAME, data: `${cname}.` }] : []), ...(rec ?? []).filter(([t]) => t === type).map(([t, data]) => ({ name, type: TYPE_CODE[t], data }))];
    return { Status: rec ? 0 : 3, Answer: answer };
  },
});
const look = (change: (z: Record<string, Rec[]>) => void = () => {}, seen: string[] = [], fail?: RegExp) => { const z = healthy(); change(z); return checkNames(EXPECTED_ZONE, seen, net(z, fail), "nobody"); };

describe("the names of the domain", () => {
  it("a healthy zone has nothing to say", async () => {
    expect(await look()).toEqual({ checked: EXPECTED_ZONE.names.map((n) => n.name), findings: [], errors: [] });
    // Mail at Google is on the list too, and the company address not made yet may be missing or there.
    expect((await look((z) => { z[D] = z[D]!.map((r) => (r[0] === "MX" ? ["MX", "1 smtp.google.com."] : r)); z[`in.${D}`] = [["MX", "10 route1.mx.cloudflare.net."]]; })).findings).toEqual([]);
  });
  it("a name that points at a service that is gone is named as claimable; one that points at a stranger's as not listed", async () => {
    const gone = await look((z) => { z[`www.${D}`] = [["CNAME", "purser.old-host.example"]]; });
    expect(gone.findings).toEqual([`www.${D} points at purser.old-host.example, which does not exist any more: whoever claims it there speaks as Purser. Take the record away`]);
    const other = await look((z) => { z[`www.${D}`] = [["CNAME", "shop.example"]]; z["shop.example"] = [["A", "192.0.2.9"]]; });
    expect(other.findings).toEqual([`www.${D} points at shop.example, which the list does not name`]);
  });
  it("a site answered from an address that is not Cloudflare's, or from none", async () => {
    expect((await look((z) => { z[`app.${D}`] = [...CF, ["A", "192.0.2.66"]]; })).findings).toEqual([`app.${D} is answered from 192.0.2.66, which is not Cloudflare`]);
    expect((await look((z) => { delete z[`app.${D}`]; })).findings).toEqual([`app.${D} has no address any more`]);
  });
  it("a name nobody wrote down: one from the certificate log that answers, and a wildcard", async () => {
    const seen = [`old.${D}`, `*.${D}`, `app.${D}`, `gone.${D}`, "evil.example"];
    expect((await look((z) => { z[`old.${D}`] = CF; }, seen)).findings).toEqual([`old.${D} answers, and the list does not name it`]);
    expect((await look((z) => { z[`nobody.${D}`] = CF; })).findings).toEqual([`every name under ${D} answers (a wildcard record), so a name nobody made looks real`]);
  });
  it("another nameserver, mail server or sender, and a DMARC policy that lets mail through", async () => {
    const swap = (type: RRType, data: string) => (z: Record<string, Rec[]>) => { const i = z[D]!.findIndex(([t]) => t === type); z[D]![i] = [type, data]; };
    expect((await look(swap("NS", "ns1.stranger.example."))).findings[0]).toMatch(/^the nameservers of purseragent\.com are not .*ns1\.stranger\.example/);
    expect((await look(swap("MX", "5 mail.stranger.example."))).findings[0]).toMatch(/^mail for purseragent\.com goes to mail\.stranger\.example/);
    for (const spf of ['"v=spf1 include:_spf.mx.cloudflare.net include:mail.stranger.example ~all"', '"v=spf1 include:_spf.mx.cloudflare.net +all"', '"v=spf1 ip4:192.0.2.1 -all"', '"nothing"']) expect((await look(swap("TXT", spf))).findings, spf).toEqual([`the senders ${D} allows (SPF) are not the ones the list names`]);
    for (const p of ['"v=DMARC1; p=none"', '"v=DMARC1; p=reject; sp=none"', '"v=DMARC1; p=reject; pct=0"', '"v=DMARC1; p=reject; pct=99"']) expect((await look((z) => { z[`_dmarc.${D}`] = [["TXT", p]]; })).findings, p).toEqual([`mail in the name of ${D} is not refused any more (DMARC)`]);
    expect((await look((z) => { z[`_dmarc.${D}`] = [["TXT", '"v=DMARC1; p=reject; pct=100"']]; })).findings).toEqual([]);
    expect((await look((z) => { delete z[`_dmarc.${D}`]; })).findings).toHaveLength(1);
  });
  it("a resolver that fails, answers rubbish or is not reached is an error, never green", async () => {
    for (const fail of [/^app\..* A$/, / NS$/, / MX$/, /^_dmarc/, /^nobody/]) { const r = await look(undefined, [], fail); expect([String(fail), r.findings, r.errors.length]).toEqual([String(fail), [], 1]); }
    const dead = await checkNames(EXPECTED_ZONE, [], { doh: async () => { throw new Error("unreachable\n::error::x"); } }, "nobody");
    expect([dead.checked, dead.findings]).toEqual([[], []]);
    expect(dead.errors.length).toBeGreaterThan(5);
    expect(dead.errors.join("")).not.toContain("\n");
    expect((await checkNames(EXPECTED_ZONE, [], { doh: async () => "<html>" }, "nobody")).errors[0]).toContain("not DNS JSON");
  });
});

describe("the daily run", () => {
  it("hands the names of the certificate log on, once each, and only the domain's own", async () => {
    const e = { id: 1, issuer_name: "O=Let's Encrypt", common_name: `app.${D}`, name_value: `app.${D}\n*.${D}\nother.example`, not_before: "2026-12-01T00:00:00Z" } satisfies CtEntry;
    expect(namesIn(D, [e, e])).toEqual([`app.${D}`]);
    expect((await ctWatch(async () => ({ ok: true, status: 200, json: async () => [e] }), new Date("2026-12-10T00:00:00Z"))).names).toEqual([`app.${D}`]);
  });
  it("may reach the resolver it asks, under the name the runner's firewall lets through, and holds no secret", () => {
    const wf = readFileSync(".github/workflows/ct-watch.yml", "utf8");
    // 1 Jan 2027: every look at DNS failed since 27 Dec. Harden-Runner gives cloudflare-dns.com an address it then drops.
    expect(DOH_URL_IN_CI).toBe("https://one.one.one.one/dns-query");
    expect(wf).toContain(`${new URL(DOH_URL_IN_CI).hostname}:443`);
    expect(wf).not.toContain("cloudflare-dns.com:443");
    expect(readFileSync("src/ops/ctWatch.ts", "utf8")).toContain("liveNet(fetch, DOH_URL_IN_CI)");
    expect(wf).not.toMatch(/secrets\./);
  });
});
