// Mail authentication on the runner's invoice intake (src/lib/mailAuth.ts, src/ap/inbox.ts ingestEmail). An invoice that
// comes in as an e-mail (the cloud's mail pulled by the runner, a mailbox, a saved .eml) is checked for who sent it from
// the SPF, DKIM and DMARC results its receiving server wrote (Authentication-Results, ARC-Authentication-Results; RFC
// 8601 / 8617). Fixtures only: no DNS, no network. What is held to:
//   - only a result written by a trusted receiving server counts as a pass (Cloudflare Email Routing's by default, plus
//     the servers PURSER_MAIL_AUTHSERV names); a result a sender wrote lower down never counts;
//   - a fail holds the invoice for a person (finding sender_unverified), whoever reported it: a fail only adds care;
//   - a pass lowers nothing: every other check runs and holds as before;
//   - the results are recorded on the document (ap_documents.meta_json).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ingestEmail, type InboxDeps } from "../src/ap/inbox.js";
import { ownedDomain, mailAuthOptions, mailAuthRecord, senderAuthOf, TRUSTED_AUTHSERV } from "../src/lib/mailAuth.js";
import { apInvoice, apInvoices } from "../src/ap/store.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { senderAuthOf as cloudSenderAuthOf } from "../cloud/src/mailAuth.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { pullMail } from "../src/cloudsync/client.js";
import { testCloud } from "./support/cloud.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";

const now = new Date("2026-11-08T10:00:00Z");
const BERGTEX_IBAN = "DE89370400440532013000";
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const CF = TRUSTED_AUTHSERV;
const MTA = "mx.northwind.example";

/** An RFC 8601 Authentication-Results field as a receiving server writes it, folded over lines. */
const ar = (server: string, spf: string, dkim: string, dmarc: string) =>
  `Authentication-Results: ${server};\r\n\tdkim=${dkim} header.d=bergtex.example header.s=s1;\r\n\tspf=${spf} smtp.mailfrom=billing@bergtex.example;\r\n\tdmarc=${dmarc} (p=REJECT) header.from=bergtex.example\r\n`;
const arc = (i: number, server: string, spf: string, dkim: string, dmarc: string) =>
  `ARC-Authentication-Results: i=${i}; ${server}; dkim=${dkim} header.d=bergtex.example; spf=${spf} smtp.mailfrom=billing@bergtex.example; dmarc=${dmarc} header.from=bergtex.example\r\n`;
/** The results on top of a mail whose From line is the domain they are about (DMARC speaks of the From line's domain only). */
const withHeaders = (head: string, eml: Buffer) => Buffer.from(head + eml.toString("latin1").replace("accounts@supplier.example", "billing@bergtex.example"), "latin1");

let dir: string;
let db: DB;
let deps: InboxDeps;
beforeEach(() => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ap-mail-auth-"));
  db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')")
    .run(BERGTEX_IBAN.slice(-4), ibanSha(BERGTEX_IBAN));
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const meta = (id: string) => {
  const sha = apInvoice(db, id)!.doc_sha256;
  return JSON.parse((db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(sha) as { meta_json: string }).meta_json) as Record<string, string>;
};
const codes = (id: string) => apInvoice(db, id)!.findings.map((f) => f.code);
const mail = async (head: string, text = EN, opts?: Parameters<typeof ingestEmail>[5]) =>
  ingestEmail(db, deps, withHeaders(head, emlWith(await pdfOf(text))), {}, "email", opts);

describe("whose domain it is, to count mail by its sender", () => {
  it("is the last two labels, and three under a name that others register below", () => {
    for (const [d, own] of [["mail.supplier.nl", "supplier.nl"], ["a.b.abc.nl", "abc.nl"], ["supplier.co.uk", "supplier.co.uk"], ["mail.supplier.com.au", "supplier.com.au"], ["shop.myshopify.com", "shop.myshopify.com"], ["co.uk", "co.uk"], ["supplier.example", "supplier.example"]] as const) expect(ownedDomain(d), d).toBe(own);
  });
});

describe("reading a receiving server's results (no DNS)", () => {
  const body = emlWith(Buffer.from("%PDF-1.4 x"));

  it("reads a folded Authentication-Results of a trusted server: DMARC pass is a pass, a DMARC fail a fail", () => {
    expect(senderAuthOf(withHeaders(ar(MTA, "pass", "pass", "pass"), body), [MTA])).toEqual({ verdict: "pass", spf: "pass", dkim: "pass", dmarc: "pass", by: MTA });
    expect(senderAuthOf(withHeaders(ar(MTA, "pass", "fail", "fail"), body), [MTA])).toMatchObject({ verdict: "fail", dmarc: "fail" });
    // Not on the trusted list: a pass of an unknown server proves nothing.
    expect(senderAuthOf(withHeaders(ar(MTA, "pass", "pass", "pass"), body)).verdict).toBe("none");
  });

  it("is the very function the cloud's Worker uses (one implementation)", () => {
    const raw = withHeaders(arc(1, CF, "fail", "fail", "fail"), body);
    expect(cloudSenderAuthOf(raw)).toEqual(senderAuthOf(raw));
  });

  it("names its trusted servers from PURSER_MAIL_AUTHSERV and requires a result only when told to", () => {
    expect(mailAuthOptions({})).toEqual({ trusted: [CF], required: false });
    expect(mailAuthOptions({ PURSER_MAIL_AUTHSERV: ` ${MTA}, mx.google.com ,`, PURSER_MAIL_AUTH: "required" })).toEqual({ trusted: [CF, MTA, "mx.google.com"], required: true });
  });

  it("records the results: a trusted pass is judged; an untrusted pass is kept but not judged; an untrusted fail is judged", () => {
    const opts = { trusted: [MTA], required: false };
    expect(mailAuthRecord(withHeaders(ar(MTA, "pass", "pass", "pass"), body), opts)).toMatchObject({ sender_auth: "pass (spf=pass, dkim=pass, dmarc=pass)", mail_auth_by: MTA, mail_spf: "pass", mail_dkim: "pass", mail_dmarc: "pass", mail_auth_trusted: "yes" });
    const loose = mailAuthRecord(withHeaders(ar("mx.unknown.example", "pass", "pass", "pass"), body), opts);
    expect(loose.sender_auth).toBeUndefined();
    expect(loose).toMatchObject({ mail_auth_by: "mx.unknown.example", mail_auth_trusted: "no", mail_dmarc: "pass" });
    expect(mailAuthRecord(withHeaders(ar("mx.unknown.example", "fail", "fail", "fail"), body), opts).sender_auth).toMatch(/^fail .*not a trusted receiving server/);
    expect(mailAuthRecord(body, opts)).toEqual({ mail_auth: "none (no SPF, DKIM or DMARC result in the message)" });
    expect(mailAuthRecord(body, { ...opts, required: true }).sender_auth).toMatch(/^none/);
  });

  // 24 Dec 2026: a result by name (Cloudflare's) that sits lower than the receiving server's own is the sender's.
  it("takes the receiving server's own result, on top, over a forged one below it in Cloudflare's name", () => {
    const raw = withHeaders(ar(MTA, "fail", "fail", "fail") + arc(1, CF, "pass", "pass", "pass"), body);
    expect(mailAuthRecord(raw, { trusted: [CF, MTA], required: false }).sender_auth).toMatch(/^fail/);
  });

  it("holds SPF and DKIM of another domain than the From line's, and says so in the finding's words", () => {
    const raw = withHeaders(`Authentication-Results: ${MTA}; dkim=pass header.d=evil.example; spf=pass smtp.mailfrom=x@evil.example; dmarc=none header.from=bergtex.example\r\n`, body);
    expect(mailAuthRecord(raw, { trusted: [MTA], required: false }).sender_auth).toBe("fail (spf=pass, dkim=pass, dmarc=none; not for the From line's domain)");
  });
});

describe("an invoice e-mail on the runner's intake", () => {
  it("holds the invoice of a mail whose trusted receiving server says DMARC failed, and records SPF, DKIM and DMARC on the document", async () => {
    const [out] = await mail(ar(MTA, "fail", "fail", "fail"), EN, { mailAuth: { trusted: [MTA], required: false } });
    expect(out).toMatchObject({ kind: "invoice", invoice: { status: "needs_review" } });
    const f = apInvoice(db, "AP-0001")!.findings.find((x) => x.code === "sender_unverified");
    expect(f).toMatchObject({ level: "review" });
    expect(f!.detail).toMatch(/spf=fail, dkim=fail, dmarc=fail/);
    expect(meta("AP-0001")).toMatchObject({ mail_spf: "fail", mail_dkim: "fail", mail_dmarc: "fail", mail_auth_by: MTA, mail_auth_trusted: "yes" });
  });

  it("holds on Cloudflare's failing ARC result by default (the cloud's mail pulled by the runner)", async () => {
    await mail(arc(1, CF, "fail", "fail", "fail"));
    expect(apInvoice(db, "AP-0001")!.status).toBe("needs_review");
    expect(codes("AP-0001")).toContain("sender_unverified");
  });

  it("holds on a fail even from a server not on the trusted list: a fail only adds care", async () => {
    await mail(ar("mx.unknown.example", "pass", "fail", "fail"));
    expect(codes("AP-0001")).toContain("sender_unverified");
  });

  it("never pays alone on a pass a sender wrote below the trusted server's own failing result", async () => {
    await mail(arc(2, CF, "fail", "fail", "fail") + arc(1, CF, "pass", "pass", "pass"));
    expect(codes("AP-0001")).toContain("sender_unverified");
  });

  it("checks a mail with no result as before, unless a result is required (then it is held)", async () => {
    await mail("");
    expect(apInvoice(db, "AP-0001")!.status).toBe("ready");
    expect(meta("AP-0001").mail_auth).toMatch(/^none/);
    await mail("", EN.replace(/BTX-2026-21/g, "BTX-2026-22"), { mailAuth: { trusted: [CF], required: true } });
    expect(codes("AP-0002")).toContain("sender_unverified");
  });

  it("a pass lowers no other check: the same invoice again is still blocked as a duplicate, and a changed account still held", async () => {
    const pass = arc(1, CF, "pass", "pass", "pass");
    await mail(pass);
    expect(apInvoice(db, "AP-0001")!.status).toBe("ready");
    expect(meta("AP-0001")).toMatchObject({ mail_dmarc: "pass", mail_auth_trusted: "yes" });
    // A second copy (another file), with a pass: blocked as before.
    await mail(pass, `${EN}\nCopy for your records.`);
    expect(apInvoice(db, "AP-0002")!.status).toBe("blocked");
    expect(codes("AP-0002")).toContain("duplicate");
    // Another invoice of the same supplier to another account, with a pass: held as before.
    await mail(pass, EN.replace(/BTX-2026-21/g, "BTX-2026-40").replace("DE89 3704 0044 0532 0130 00", "DE02 1203 0000 0000 2020 51"));
    const changed = apInvoices(db).find((i) => i.invoice_no === "BTX-2026-40")!;
    expect(changed.status).not.toBe("ready");
    expect(changed.findings.map((f) => f.code)).not.toContain("sender_unverified");
  });
});

describe("the cloud's mail, filed by the runner (pullMail)", () => {
  it("holds a message that carries no result of Cloudflare's, and checks one Cloudflare passed as before", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("northwind");
      const DOMAIN = "in.purser.test";
      const send = async (raw: Buffer) => receiveEmail(c.env.sql, c.env.blobs, { from: "billing@bergtex.example", to: `northwind@${DOMAIN}`, raw: new Uint8Array(raw), rawSize: raw.length, setReject: () => undefined }, { domain: DOMAIN, now: c.clock.now });
      await send(emlWith(await pdfOf(EN)));
      await send(withHeaders(arc(1, CF, "pass", "pass", "pass"), emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-23").replace("1,554.62", "1,000.00").replace("295.38", "190.00").replace("1,850.00", "1,190.00")))));
      await pullMail(db, deps, { url: "https://cloud.test", key: t.key, fetch: c.fetch });
      const byNo = (no: string) => apInvoices(db).find((i) => i.invoice_no === no)!;
      expect(byNo("BTX-2026-21").findings.map((f) => f.code)).toContain("sender_unverified");
      expect(byNo("BTX-2026-23").findings.map((f) => f.code)).not.toContain("sender_unverified");
      expect(byNo("BTX-2026-23").status).toBe("ready");
    } finally { c.close(); }
  }, 120_000);
});
