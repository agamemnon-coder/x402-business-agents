// A supplier's e-mail as the company's own mailbox hands it on to the company's address at Purser, header by header: a rule in
// Outlook.com or Microsoft 365 that redirects, Gmail's filter, iCloud's forwarding. Made up, after what the providers document
// (docs/integrations/email-forwarding.md names the pages); no real forwarded e-mail is on record yet.
import { mailOf, type Mail } from "./selfPayWorld.js";

export type Mailbox = "outlook" | "microsoft365" | "gmail" | "icloud";
export interface Redirected extends Mail {
  by: Mailbox;
  /** The owner's own mailbox, that hands it on. */
  owner?: string;
  /** Whether the supplier's own signature (DKIM) still holds when it reaches Cloudflare. */
  signature?: "kept" | "broken" | "none";
  /** The mailbox's own servers signed it as they sent it on, for the domain of the From line when that is theirs: as true for a forged mail as for an honest one. */
  resigned?: boolean;
  /** What the supplier's domain asks of a receiver (its DMARC record). Cloudflare turns away what fails under "reject". */
  policy?: "reject" | "none" | "no_record";
  /** What Microsoft wrote when the mail came into the mailbox; null: it wrote nothing. */
  microsoft?: string | null;
  /** Fields above the supplier's own From line, as a supplier, or a stranger, wrote them. */
  own?: string[];
}
const RELAY: Record<Mailbox, string> = { outlook: "EUR05-AM6-obe.outbound.protection.outlook.com", microsoft365: "EUR05-AM6-obe.outbound.protection.outlook.com", gmail: "mail-wr1-f41.google.com", icloud: "outbound.mr.icloud.com" };

/** Who stands on the envelope: every one of these writes its own mailbox there, each in its own way. */
export function envelopeOf(by: Mailbox, owner: string, from: string): string {
  const [me, mine] = owner.split("@") as [string, string], [who, at] = from.split("@") as [string, string];
  if (by === "gmail") return `${me}+caf_=northwind=mail.test@${mine}`;
  if (by === "icloud") return owner;
  const long = `${me}+SRS=aB3dE=7Q=${at}=${who}`;
  return long.length > 64 ? `bounces+SRS=aB3dE=7Q@${mine}` : `${long}@${mine}`;
}
export const exchangeLine = (domain: string, said = "pass"): string =>
  `spf=${said} (sender IP is 203.0.113.5)\r\n smtp.mailfrom=${domain}; dkim=${said} (signature was verified)\r\n header.d=${domain};dmarc=${said} action=none header.from=${domain};compauth=${said} reason=100`;

/** The fields Cloudflare and the mailbox's own servers put on top, newest first, as they would stand. */
export function headersFor(o: Redirected): string[] {
  const from = o.from ?? "billing@bergtex.example", domain = from.split("@")[1]!, owner = o.owner ?? (o.by === "gmail" ? "anna.northwind@gmail.com" : o.by === "icloud" ? "anna.northwind@icloud.com" : o.by === "outlook" ? "anna.northwind@outlook.com" : "invoices@northwind.example");
  const env = envelopeOf(o.by, owner, from), relay = RELAY[o.by], sig = o.signature ?? "kept", policy = o.policy ?? "reject";
  // DMARC asks whether SPF or a signature speaks for the From line's domain. Where the mailbox that hands on is at that very domain, the
  // envelope is, so it passes whoever wrote the mail. The stand-in said "fail" there until 1 January 2027, which no server would.
  const same = env.split("@").at(-1) === domain, passes = sig === "kept" || same || !!o.resigned;
  const dkim = o.resigned ? `dkim=pass header.d=${domain} header.s=selector1 header.b=Ls9vU2cD` : sig === "none" ? "dkim=none" : `dkim=${sig === "kept" ? "pass" : "fail"} header.d=${domain} header.s=s1 header.b=Qm3xT0aB`;
  const dmarc = policy === "no_record" ? `dmarc=none header.from=${domain} policy.dmarc=none` : `dmarc=${passes ? "pass" : "fail"} header.from=${domain} policy.dmarc=${policy}`;
  const said = `mx.cloudflare.net; ${dkim}; ${dmarc};\r\n spf=none (mx.cloudflare.net: no SPF records found for postmaster@${relay}) smtp.helo=${relay};\r\n spf=pass (mx.cloudflare.net: domain of ${env} designates 192.0.2.25 as permitted sender) smtp.mailfrom=${env}`;
  const ms = o.by === "outlook" || o.by === "microsoft365", line = o.microsoft === undefined ? exchangeLine(domain) : o.microsoft;
  return [
    `Received: from ${relay} (192.0.2.25)\r\n by cloudflare-email.net (cloudflare) id aaaa; Sun, 08 Nov 2026 12:00:09 +0000`,
    `ARC-Seal: i=${o.by === "icloud" ? 1 : 2}; a=rsa-sha256; s=cf2024-1; d=cloudflare-email.net; cv=pass; b=bWFkZXVw`,
    `ARC-Authentication-Results: i=${o.by === "icloud" ? 1 : 2}; ${said}`, `Received-SPF: pass (mx.cloudflare.net: domain of ${env} designates 192.0.2.25 as permitted sender)`, `Authentication-Results: ${said}`,
    ...(ms ? [
      "ARC-Seal: i=1; a=rsa-sha256; s=arcselector10001; d=microsoft.com; cv=none; b=bWFkZXVw",
      `ARC-Authentication-Results: i=1; mx.microsoft.com 1; spf=pass (sender ip is 203.0.113.5)\r\n smtp.rcpttodomain=outlook.com smtp.mailfrom=${domain}; dmarc=pass (p=${policy} sp=none pct=100)\r\n action=none header.from=${domain}; dkim=pass (signature was verified)\r\n header.d=${domain}; arc=none (0)`,
      "Received: from DU2PR04CA0001.eurprd04.prod.outlook.com (2603:10a6:10:3b::6)\r\n by AM9PR07MB0001.eurprd07.prod.outlook.com (2603:10a6:20b:2c8::20) with Microsoft SMTP Server; Sun, 8 Nov 2026 12:00:05 +0000",
      ...(line === null ? [] : [`Authentication-Results: ${line}`]), "Received-SPF: Pass (protection.outlook.com: domain of bergtex.example designates 203.0.113.5 as permitted sender)",
      "Received: from mail.bergtex.example (203.0.113.5) by\r\n DU2PEPF00028D01.mail.protection.outlook.com (10.167.242.185) with Microsoft SMTP Server; Sun, 8 Nov 2026 12:00:04 +0000",
      `Resent-From: <${owner}>`,
    ] : o.by === "gmail" ? [
      `ARC-Authentication-Results: i=1; mx.google.com; dkim=pass header.i=@${domain} header.s=s1; spf=pass (google.com: domain of ${from} designates 203.0.113.5 as permitted sender) smtp.mailfrom=${from}; dmarc=pass (p=REJECT) header.from=${domain}`,
      `X-Forwarded-To: northwind@mail.test`, `X-Forwarded-For: ${owner} northwind@mail.test`, `Delivered-To: ${owner}`,
    ] : [`X-ICL-Info: made-up`]),
    `DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=${domain}; s=s1; h=From:To:Subject; bh=bWFkZXVw; b=Qm3xT0aB`,
    ...(o.own ?? []),
  ];
}
/** The whole e-mail as Cloudflare hands it to the Worker. */
export async function redirected(o: Redirected, now: Date): Promise<Uint8Array> {
  return new Uint8Array(Buffer.concat([Buffer.from(`${headersFor(o).join("\r\n")}\r\n`), await mailOf({ ...o, auth: null }, now)]));
}
