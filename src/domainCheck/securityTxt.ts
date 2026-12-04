// A security.txt file read against RFC 9116 (https://www.rfc-editor.org/rfc/rfc9116, opened 4 Dec 2026): what
// `npm run domain-check` says about a domain's /.well-known/security.txt, and what test/security-program-domain.test.ts
// holds Purser's own file (src/lib/securityTxt.ts) to. The file is data from the network: it is parsed line by line,
// never evaluated, and every finding names the section of the RFC it rests on.
//
//   2.3   An OpenPGP cleartext signature (RFC 4880 section 7) is RECOMMENDED; when signed, Canonical is RECOMMENDED too.
//   2.5.3 Contact MUST be present (one or more; their order is the order of preference).
//   2.5.5 Expires MUST be present exactly once, an RFC 3339 date-time; less than a year away is RECOMMENDED.
//   2.5.8 Preferred-Languages at most once.
//   3     Served at /.well-known/security.txt over https, as text/plain with charset utf-8.

export interface SecurityTxtFinding { level: "fail" | "warn"; rfc: string; detail: string }

export interface SecurityTxtReport {
  fields: Record<string, string[]>;
  /** An OpenPGP cleartext signature wraps the file. Whether it verifies is not checked here (that needs the key). */
  signed: boolean;
  expires: string | null;
  findings: SecurityTxtFinding[];
}

const SIGNED_HEAD = "-----BEGIN PGP SIGNED MESSAGE-----";
const SIG_START = "-----BEGIN PGP SIGNATURE-----";
const SIG_END = "-----END PGP SIGNATURE-----";
const YEAR_MS = 365 * 86_400_000;
/** RFC 3339 date-time (section 5.6), as RFC 9116 2.5.5 requires for Expires. */
const RFC3339 = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;
const ONCE = new Set(["expires", "preferred-languages"]);

/** The fields of a security.txt body (the signed text when it is signed), by lower-case name. */
function fieldsOf(lines: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim() || line.startsWith("#")) continue;
    const m = /^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    (out[m[1]!.toLowerCase()] ??= []).push(m[2]!.trim());
  }
  return out;
}

/** The signed text of an OpenPGP cleartext-signed file (dash-escaping undone), or null when it is not one. */
function signedBody(text: string): string[] | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== SIGNED_HEAD) return null;
  // Armor headers ("Hash: SHA512") up to the first blank line, then the text up to the signature block.
  let i = 1;
  while (i < lines.length && lines[i]!.trim() !== "") i++;
  const start = i + 1;
  const end = lines.indexOf(SIG_START, start);
  if (end < 0 || !lines.slice(end).some((l) => l.trim() === SIG_END)) return null;
  return lines.slice(start, end).map((l) => (l.startsWith("- ") ? l.slice(2) : l));
}

/**
 * Reads a security.txt as served: `url` is where it was fetched (for Canonical), `contentType` the header it came with
 * (null: not checked, as for a file read from disk), `now` the moment Expires is judged against.
 */
export function checkSecurityTxt(text: string, o: { url?: string; contentType?: string | null; now?: Date } = {}): SecurityTxtReport {
  const findings: SecurityTxtFinding[] = [];
  const now = o.now ?? new Date();
  const body = signedBody(text);
  const signed = body !== null;
  if (!signed && text.includes(SIGNED_HEAD)) findings.push({ level: "fail", rfc: "RFC 9116 2.3", detail: "a PGP signature block that is not a well-formed cleartext signature" });
  const fields = fieldsOf(body ?? text.split("\n"));
  for (const name of ONCE) if ((fields[name]?.length ?? 0) > 1) findings.push({ level: "fail", rfc: name === "expires" ? "RFC 9116 2.5.5" : "RFC 9116 2.5.8", detail: `${name} appears ${fields[name]!.length} times; at most once` });
  if (!fields.contact?.length) findings.push({ level: "fail", rfc: "RFC 9116 2.5.3", detail: "no Contact field: it MUST be present" });
  for (const c of fields.contact ?? []) if (!/^(https?:\/\/|mailto:|tel:)/i.test(c)) findings.push({ level: "warn", rfc: "RFC 9116 2.5.3", detail: `Contact ${c.slice(0, 80)} is not an https, mailto or tel URI` });
  for (const c of fields.contact ?? []) if (/^http:\/\//i.test(c)) findings.push({ level: "fail", rfc: "RFC 9116 2.5.3", detail: `Contact ${c.slice(0, 80)} is a web URI without https` });
  const expires = fields.expires?.[0] ?? null;
  if (expires === null) findings.push({ level: "fail", rfc: "RFC 9116 2.5.5", detail: "no Expires field: it MUST be present" });
  else if (!RFC3339.test(expires) || !Number.isFinite(Date.parse(expires))) findings.push({ level: "fail", rfc: "RFC 9116 2.5.5", detail: `Expires ${expires.slice(0, 40)} is not an RFC 3339 date-time` });
  else {
    const left = Date.parse(expires) - now.getTime();
    if (left <= 0) findings.push({ level: "fail", rfc: "RFC 9116 2.5.5", detail: `expired on ${expires}: the file is stale and should not be used` });
    else if (left > YEAR_MS) findings.push({ level: "warn", rfc: "RFC 9116 2.5.5", detail: `Expires ${expires} is more than a year away (less than a year is RECOMMENDED)` });
  }
  if (!signed) findings.push({ level: "warn", rfc: "RFC 9116 2.3", detail: "not signed: an OpenPGP cleartext signature is RECOMMENDED" });
  if (signed && !fields.canonical?.length) findings.push({ level: "warn", rfc: "RFC 9116 2.3, 2.5.2", detail: "signed without a Canonical field (RECOMMENDED when signed)" });
  if (o.url && fields.canonical?.length && !fields.canonical.includes(o.url)) findings.push({ level: "warn", rfc: "RFC 9116 2.5.2", detail: `served at ${o.url}, which no Canonical field names` });
  if (o.url && !o.url.startsWith("https://")) findings.push({ level: "fail", rfc: "RFC 9116 3", detail: "not served over https" });
  if (o.contentType !== undefined && o.contentType !== null) {
    const ct = o.contentType.toLowerCase().replace(/\s+/g, "");
    if (!ct.startsWith("text/plain") || !ct.includes("charset=utf-8")) findings.push({ level: "fail", rfc: "RFC 9116 3", detail: `served as ${o.contentType}, not text/plain; charset=utf-8` });
  }
  return { fields, signed, expires, findings };
}
