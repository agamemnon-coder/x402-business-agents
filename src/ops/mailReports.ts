// The mail reports other providers send about a domain, read by a program (P21-004, P21-005, P09-027):
//   npm run mail-reports -- <file or folder>... [--domain purseragent.com] [--seen <file outside the repository>]
// DMARC aggregate reports (RFC 7489 appendix C, XML) say who sent mail in the domain's name and whether it passed; TLS
// reports (RFC 8460, JSON) say which encrypted deliveries to it failed. As they come: plain, gzipped or zipped.
//
// It answers three questions: does a stranger mail as Purser (an invoice in our name), is a real sender of ours refused, and
// does mail to us arrive encrypted. With --seen it also says which senders were not there last time, and keeps that list.
//
// A report is a stranger's file: sizes are capped before and after unpacking, the XML goes through the strict reader (no
// DTD, no entity: src/ap/xmlStrict.ts), the JSON through zod, and one that does not read is named and counted for nothing.
// Reports hold addresses of real servers: they stay with the owner, and the list of --seen may not lie in this repository.
// Offline. Exits 1 when a stranger's mail got through, mail that carries our own signature failed, or a delivery failed; 2
// when a file could not be read.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join, relative, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { child, kids, parseXmlStrict, type XmlElement } from "../ap/xmlStrict.js";
import { zipEntries } from "./artifactSecrets.js";

const LIMITS = { file: 10 * 1024 * 1024, opened: 20 * 1024 * 1024, entries: 20 } as const;
const XML = { maxBytes: LIMITS.opened, maxDepth: 12, maxElements: 500_000, maxAttrs: 8, maxNameLength: 64, maxTextLength: 4096 };

export class ReportRefused extends Error {}

export interface DmarcRow { ip: string; count: number; from: string; dkim: boolean; spf: boolean; disposition: string; signed: string[] }
export type MailReport =
  | { kind: "dmarc"; id: string; org: string; domain: string; rows: DmarcRow[] }
  | { kind: "tls"; id: string; org: string; domain: string; ok: number; failed: number; failures: { type: string; count: number }[] };

const NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/i;
/** A word from a report, for a line on a screen. */
const said = (s: string): string => s.replace(/[^\w .:@/+-]/g, "?").slice(0, 80);
const count = (s: string, what: string): number => { if (!/^\d{1,9}$/.test(s)) throw new ReportRefused(`${what} is not a count`); return Number(s); };

function dmarc(bytes: Uint8Array): MailReport {
  const root = parseXmlStrict(bytes, XML), ns = root.ns;
  if (root.local !== "feedback") throw new ReportRefused("not a DMARC report (its root is not <feedback>)");
  const text = (el: XmlElement | null, name: string): string => child(el, ns, name)?.text.trim() ?? "";
  const meta = child(root, ns, "report_metadata"), policy = child(root, ns, "policy_published"), domain = text(policy, "domain").toLowerCase();
  if (!meta || !policy || !text(meta, "report_id") || !NAME.test(domain)) throw new ReportRefused("a DMARC report without its id or its domain");
  const rows = kids(root, ns, "record").map((r): DmarcRow => {
    const row = child(r, ns, "row"), judged = child(row, ns, "policy_evaluated"), ip = text(row, "source_ip"), from = text(child(r, ns, "identifiers"), "header_from").toLowerCase();
    if (!isIP(ip) || !judged) throw new ReportRefused("a record without its sender's address or its verdict");
    return {
      ip, count: count(text(row, "count"), "a record's count"), from, dkim: text(judged, "dkim") === "pass", spf: text(judged, "spf") === "pass", disposition: text(judged, "disposition"),
      signed: [...new Set(kids(child(r, ns, "auth_results"), ns, "dkim").filter((d) => text(d, "result") !== "none").map((d) => text(d, "domain").toLowerCase()).filter((d) => NAME.test(d)))],
    };
  });
  return { kind: "dmarc", id: text(meta, "report_id"), org: text(meta, "org_name"), domain, rows };
}

const Count = z.number().int().min(0).max(1_000_000_000);
const TlsReport = z.object({
  "organization-name": z.string().max(300), "report-id": z.string().min(1).max(300),
  policies: z.array(z.object({
    policy: z.object({ "policy-domain": z.string().regex(NAME) }),
    summary: z.object({ "total-successful-session-count": Count, "total-failure-session-count": Count }),
    "failure-details": z.array(z.object({ "result-type": z.string().max(100), "failed-session-count": Count })).max(10_000).optional(),
  })).min(1).max(100),
});

function tls(text: string): MailReport {
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new ReportRefused("neither XML nor JSON"); }
  const p = TlsReport.safeParse(j);
  if (!p.success) throw new ReportRefused(`not a TLS report (${p.error.issues[0]?.path.join(".")})`);
  const sum = (f: (x: (z.infer<typeof TlsReport>["policies"])[number]) => number) => p.data.policies.reduce((a, x) => a + f(x), 0), byType = new Map<string, number>();
  for (const x of p.data.policies) for (const f of x["failure-details"] ?? []) byType.set(f["result-type"], (byType.get(f["result-type"]) ?? 0) + f["failed-session-count"]);
  return { kind: "tls", id: p.data["report-id"], org: p.data["organization-name"], domain: p.data.policies[0]!.policy["policy-domain"].toLowerCase(), ok: sum((x) => x.summary["total-successful-session-count"]), failed: sum((x) => x.summary["total-failure-session-count"]), failures: [...byType].map(([type, n]) => ({ type, count: n })) };
}

/** The reports in one file: itself, what a gzip holds, or each file of a zip. Never an archive inside an archive. */
export function readReports(bytes: Buffer): MailReport[] {
  if (bytes.length > LIMITS.file) throw new ReportRefused(`larger than ${LIMITS.file} bytes`);
  const one = (b: Buffer): MailReport => {
    if (b.length > LIMITS.opened) throw new ReportRefused("too large once opened");
    const text = b.toString("utf8", 0, 200).replace(/^\uFEFF/, "").trimStart();
    return text.startsWith("<") ? dmarc(b) : tls(b.toString("utf8"));
  };
  try {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return [one(gunzipSync(bytes, { maxOutputLength: LIMITS.opened }))];
    if (bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50) {
      const files = zipEntries(bytes, LIMITS.opened);
      if (files.length > LIMITS.entries || files.reduce((a, f) => a + f.content.length, 0) > LIMITS.opened) throw new ReportRefused("too many or too large files in the zip");
      return files.map((f) => one(f.content));
    }
    return [one(bytes)];
  } catch (e) {
    if (e instanceof ReportRefused) throw e;
    throw new ReportRefused(said((e as Error).message));
  }
}

export interface Summary { lines: string[]; attention: string[]; senders: string[] }

/** What the reports say about `domain`, each report once however often it was sent. */
export function summarise(reports: readonly MailReport[], domain: string, seen: ReadonlySet<string> | null = null): Summary {
  const once = [...new Map(reports.map((r) => [`${r.kind} ${r.org} ${r.id}`, r])).values()], ours = once.filter((r) => r.domain === domain);
  const lines: string[] = [], attention: string[] = [];
  const other = once.length - ours.length;
  if (other) lines.push(`${other} report(s) are about another domain and were left out`);
  const mine = (d: string) => d === domain || d.endsWith(`.${domain}`);
  const by = new Map<string, { passed: number; refused: number; through: number; signed: boolean }>();
  for (const r of ours) if (r.kind === "dmarc") for (const x of r.rows) {
    const s = by.get(x.ip) ?? { passed: 0, refused: 0, through: 0, signed: false };
    by.set(x.ip, s);
    // One of the two is enough (RFC 7489 section 6.6.2).
    if (x.dkim || x.spf) s.passed += x.count; else if (x.disposition === "none") s.through += x.count; else s.refused += x.count;
    if (!x.dkim && !x.spf && x.signed.some(mine)) s.signed = true;
  }
  const total = (k: "passed" | "refused" | "through") => [...by.values()].reduce((a, s) => a + s[k], 0);
  const dm = ours.filter((r) => r.kind === "dmarc").length, tl = ours.filter((r) => r.kind === "tls");
  lines.push(`${dm} DMARC report(s): ${total("passed")} message(s) were ours, ${total("refused")} in our name were refused, ${total("through")} in our name were let through`);
  for (const [ip, s] of [...by].sort(([, a], [, b]) => b.refused + b.through - a.refused - a.through)) {
    if (s.passed) lines.push(`  ${ip}: ${s.passed} of ours passed`);
    if (s.through) attention.push(`${ip} sent ${s.through} message(s) in the name of ${domain} that were let through although nothing proves they are ours`);
    if (s.refused && s.signed) attention.push(`${ip} sent ${s.refused} message(s) that carry our own signature and were refused: is that a sender of ours?`);
    else if (s.refused) lines.push(`  ${ip}: ${s.refused} in our name, not ours, refused`);
    if (seen && !seen.has(ip)) lines.push(`  ${ip}: not there last time`);
  }
  const ok = tl.reduce((a, r) => a + r.ok, 0), failed = tl.reduce((a, r) => a + r.failed, 0);
  lines.push(`${tl.length} TLS report(s): ${ok} encrypted connection(s) to our mail servers went well, ${failed} failed`);
  if (failed) attention.push(`${failed} encrypted connection(s) to our mail servers failed: ${[...new Set(tl.flatMap((r) => r.failures.map((f) => said(f.type))))].join(", ") || "no reason given"}`);
  return { lines, attention, senders: [...by.keys()].sort() };
}

const Seen = z.array(z.string().refine((x) => isIP(x) > 0)).max(100_000);

export function run(argv: string[], print: (l: string) => void = console.log, repo = resolve(import.meta.dirname, "../..")): number {
  const args = argv.filter((a) => a !== "--"), paths: string[] = [], opt: Record<string, string | undefined> = {};
  for (let i = 0; i < args.length; i++) { if (args[i]!.startsWith("--")) opt[args[i]!] = args[++i]; else paths.push(args[i]!); }
  const domain = (opt["--domain"] ?? "purseragent.com").toLowerCase(), seenFile = opt["--seen"];
  if (!paths.length || !NAME.test(domain) || Object.entries(opt).some(([k, v]) => !["--domain", "--seen"].includes(k) || !v)) { print("npm run mail-reports -- <file or folder>... [--domain <domain>] [--seen <file outside the repository>]"); return 2; }
  if (seenFile && !relative(repo, resolve(seenFile)).startsWith("..")) { print("--seen names a file in this repository: senders' addresses stay outside it"); return 2; }
  let seen: Set<string> | null = null;
  try { if (seenFile && existsSync(seenFile)) seen = new Set(Seen.parse(JSON.parse(readFileSync(seenFile, "utf8")))); } catch { print("--seen names a file that is not a list this command wrote: nothing was read"); return 2; }
  const files = paths.flatMap((p) => (statSync(p, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(p).sort().map((f) => join(p, f)).filter((f) => statSync(f).isFile()) : [p]));
  const reports: MailReport[] = [];
  let unread = 0;
  for (const f of files) try { if (statSync(f).size > LIMITS.file) throw new ReportRefused(`larger than ${LIMITS.file} bytes`); reports.push(...readReports(readFileSync(f))); } catch (e) { unread++; print(`not read: ${said(f.split("/").at(-1)!)}: ${(e as Error).message}`); }
  const s = summarise(reports, domain, seen);
  for (const l of s.lines) print(l);
  for (const a of s.attention) print(`LOOK  ${a}`);
  if (seenFile) writeFileSync(seenFile, `${JSON.stringify([...new Set([...(seen ?? []), ...s.senders])].sort())}\n`, { mode: 0o600 });
  return s.attention.length ? 1 : unread || !reports.length ? 2 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(run(process.argv.slice(2)));
