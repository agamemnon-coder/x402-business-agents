// Every name of purseragent.com in public DNS, held to the list below (P09-016, P21-002). A name that still points at a
// service nobody holds any more can be claimed there by a stranger, who then speaks as Purser with a real certificate. What
// is looked for, once a day beside the certificate watch (src/ops/ctWatch.ts):
//   - a name that points (CNAME) at a service not on the list, or at one that does not exist any more (dangling);
//   - a web name answered from an address that is not Cloudflare's, where every Purser site stands;
//   - a name nobody wrote down that answers: one of those a certificate was ever logged for, or any name at all (a wildcard);
//   - another nameserver, another mail server, another sender in SPF, or a DMARC policy that no longer rejects.
// It reads public DNS only, over HTTPS (./checks.ts liveNet), and changes nothing. An answer it cannot read is an error of
// its own, never a pass. Change the list in the pull request that names why.
import { secureRandomHex } from "../crypto/random.js";
import { BlockList, isIPv4 } from "node:net";
import { DohResponse, tags, txtText, TYPE_CODE, type Net, type RRType } from "./checks.js";

export interface ExpectedName {
  name: string;
  /** What answers there: a site behind Cloudflare, or mail. */
  is: "web" | "mail";
  /** Not made yet, or on its way out: absent is right too. */
  optional?: true;
}
export interface ExpectedZone {
  domain: string;
  names: readonly ExpectedName[];
  /** Hosts a CNAME of the zone may end at: exactly, or below a leading dot. */
  cnames: readonly string[];
  nameservers: RegExp;
  mail: readonly string[];
  spf: readonly string[];
}

/** docs/security/domain.md: "mail through Cloudflare" and "Cloudflare settings". */
export const EXPECTED_ZONE: ExpectedZone = {
  domain: "purseragent.com",
  names: [
    { name: "purseragent.com", is: "web" }, { name: "www.purseragent.com", is: "web" }, { name: "app.purseragent.com", is: "web" },
    { name: "mta-sts.purseragent.com", is: "web" }, { name: "in.purseragent.com", is: "mail", optional: true }, { name: "cf-bounce.purseragent.com", is: "mail" },
  ],
  cnames: [],
  nameservers: /^[a-z]+\.ns\.cloudflare\.com$/,
  // The mailbox moves from Cloudflare to Google Workspace (19 December): either's servers, no other.
  mail: ["route1.mx.cloudflare.net", "route2.mx.cloudflare.net", "route3.mx.cloudflare.net", "smtp.google.com"],
  spf: ["_spf.mx.cloudflare.net", "_spf.google.com"],
};

/** The addresses Cloudflare's edge answers from, as Cloudflare publishes them (its page "IP Ranges"). */
const CLOUDFLARE = new BlockList();
for (const c of ["173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22"]) CLOUDFLARE.addSubnet(c.split("/")[0]!, Number(c.split("/")[1]), "ipv4");
for (const c of ["2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32"]) CLOUDFLARE.addSubnet(c.split("/")[0]!, Number(c.split("/")[1]), "ipv6");
const atCloudflare = (ip: string): boolean => { try { return CLOUDFLARE.check(ip, isIPv4(ip) ? "ipv4" : "ipv6"); } catch { return false; } };

const host = (d: string): string => d.trim().toLowerCase().replace(/\.$/, "");
/** A name or a reason from the network, for one line in a log. */
const said = (s: string): string => s.replace(/[^a-z0-9_.:* -]/gi, "?").slice(0, 100);

/** Holds the zone to the list. `seen`: names found elsewhere (the certificate log). `probe`: a name that cannot exist. */
export async function checkNames(z: ExpectedZone, seen: readonly string[], net: Pick<Net, "doh">, probe = `nobody-${secureRandomHex(16)}`): Promise<{ checked: string[]; findings: string[]; errors: string[] }> {
  const findings: string[] = [], errors: string[] = [], checked: string[] = [];
  const ask = async (name: string, type: RRType): Promise<{ there: boolean; data: string[]; cnames: string[] } | null> => {
    try {
      const r = DohResponse.safeParse(await net.doh(name, type));
      if (!r.success) throw new Error("the answer is not DNS JSON");
      // 0: the name exists (maybe not with this type), 3: it does not. Anything else (2: the resolver failed) says nothing.
      if (r.data.Status !== 0 && r.data.Status !== 3) throw new Error(`the resolver answered ${r.data.Status}`);
      const of = (t: number) => (r.data.Answer ?? []).filter((a) => a.type === t).map((a) => a.data);
      return { there: r.data.Status === 0, data: of(TYPE_CODE[type]), cnames: of(TYPE_CODE.CNAME).map(host) };
    } catch (e) { errors.push(`${said(name)} ${type}: ${said((e as Error).message)}`); return null; }
  };

  const known = new Set(z.names.map((n) => n.name));
  for (const n of z.names) {
    const a = await ask(n.name, "A"), aaaa = await ask(n.name, "AAAA");
    if (!a || !aaaa) continue;
    checked.push(n.name);
    const cname = a.cnames.at(-1) ?? aaaa.cnames.at(-1), ips = [...a.data, ...aaaa.data];
    if (cname !== undefined) {
      const allowed = z.cnames.some((c) => (c.startsWith(".") ? cname.endsWith(c) : cname === c));
      if (!a.there || !ips.length) findings.push(`${n.name} points at ${said(cname)}, which does not exist any more: whoever claims it there speaks as Purser. Take the record away`);
      else if (!allowed) findings.push(`${n.name} points at ${said(cname)}, which the list does not name`);
      continue;
    }
    if (n.is === "web" && !ips.length && !n.optional) findings.push(`${n.name} has no address any more`);
    if (ips.some((ip) => !atCloudflare(ip))) findings.push(`${n.name} is answered from ${ips.filter((ip) => !atCloudflare(ip)).map(said).join(", ")}, which is not Cloudflare`);
  }

  for (const name of new Set(seen.map((s) => host(s).replace(/^\*\./, "")))) {
    if (known.has(name) || !name.endsWith(`.${z.domain}`)) continue;
    const a = await ask(name, "A"), aaaa = await ask(name, "AAAA");
    if (a && aaaa && (a.data.length || aaaa.data.length || a.cnames.length)) findings.push(`${said(name)} answers, and the list does not name it`);
  }
  const any = await ask(`${probe}.${z.domain}`, "A");
  if (any && (any.data.length || any.cnames.length)) findings.push(`every name under ${z.domain} answers (a wildcard record), so a name nobody made looks real`);

  const ns = await ask(z.domain, "NS");
  if (ns && (!ns.data.length || ns.data.some((x) => !z.nameservers.test(host(x))))) findings.push(`the nameservers of ${z.domain} are not the ones the list names: ${ns.data.map((x) => said(host(x))).join(", ") || "none"}`);
  const mx = await ask(z.domain, "MX"), servers = mx?.data.map((x) => host(x.replace(/^\d+\s+/, "")));
  if (servers && (!servers.length || servers.some((x) => !z.mail.includes(x)))) findings.push(`mail for ${z.domain} goes to ${servers.map(said).join(", ") || "nobody"}, not to the servers the list names`);
  const txt = await ask(z.domain, "TXT"), spf = txt?.data.map(txtText).filter((t) => /^v=spf1\b/i.test(t));
  if (spf) {
    const words = (spf[0] ?? "").toLowerCase().split(/\s+/).slice(1);
    const other = words.filter((w) => !/^[~-]all$/.test(w) && !(w.startsWith("include:") && z.spf.includes(w.slice(8))));
    if (spf.length !== 1 || other.length || !words.some((w) => /^[~-]all$/.test(w))) findings.push(`the senders ${z.domain} allows (SPF) are not the ones the list names`);
  }
  const dmarc = await ask(`_dmarc.${z.domain}`, "TXT"), policy = dmarc?.data.map(txtText).filter((t) => /^v=DMARC1\b/i.test(t));
  if (policy && (policy.length !== 1 || tags(policy[0]!).get("p") !== "reject" || (tags(policy[0]!).get("sp") ?? "reject") !== "reject" || (tags(policy[0]!).get("pct") ?? "100") !== "100")) findings.push(`mail in the name of ${z.domain} is not refused any more (DMARC)`);
  return { checked, findings, errors };
}
