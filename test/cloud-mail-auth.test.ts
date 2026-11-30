// Security review item 6 (30 Nov): an invoice e-mailed to a company's Purser address is checked for who sent it. Cloudflare
// Email Routing writes its SPF, DKIM and DMARC results into the message (ARC-Authentication-Results, authserv-id
// mx.cloudflare.net); the Worker reads only the one Cloudflare added (the newest ARC instance, or the topmost
// Authentication-Results), never one the sender wrote lower down. A message that fails, or carries no result from
// Cloudflare, is a hold signal for the payables checker: its invoice waits for a person (finding sender_unverified, which
// the CFO sees) and the agent pays nothing alone. One that passes is checked as before.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { senderAuthOf, TRUSTED_AUTHSERV } from "../cloud/src/mailAuth.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const CF = TRUSTED_AUTHSERV;
const arc = (i: number, server: string, spf: string, dkim: string, dmarc: string) =>
  `ARC-Authentication-Results: i=${i}; ${server};\r\n\tdkim=${dkim} header.d=bergtex.example;\r\n\tspf=${spf} (${server}: domain of billing@bergtex.example) smtp.mailfrom=billing@bergtex.example;\r\n\tdmarc=${dmarc} header.from=bergtex.example\r\n`;
const withHeaders = (head: string, eml: Buffer) => Buffer.concat([Buffer.from(head), eml]);

describe("reading the sender's authentication", () => {
  const body = emlWith(Buffer.from("%PDF-1.4 x"));
  it("passes on Cloudflare's own result with DMARC pass, or SPF and DKIM both passing where DMARC has no policy", () => {
    expect(senderAuthOf(withHeaders(arc(1, CF, "pass", "pass", "pass"), body))).toEqual({ verdict: "pass", spf: "pass", dkim: "pass", dmarc: "pass", by: CF });
    expect(senderAuthOf(withHeaders(arc(1, CF, "pass", "pass", "none"), body)).verdict).toBe("pass");
    expect(senderAuthOf(withHeaders(arc(1, CF, "pass", "none", "none"), body)).verdict).toBe("fail");
  });

  it("fails on a failing result, and says none when Cloudflare wrote none", () => {
    expect(senderAuthOf(withHeaders(arc(1, CF, "fail", "fail", "fail"), body))).toMatchObject({ verdict: "fail", dmarc: "fail" });
    expect(senderAuthOf(body)).toEqual({ verdict: "none", spf: null, dkim: null, dmarc: null, by: null });
    // Another server's result is not Cloudflare's: it proves nothing here.
    expect(senderAuthOf(withHeaders(arc(1, "mx.attacker.example", "pass", "pass", "pass"), body)).verdict).toBe("none");
  });

  it("never takes a result the sender wrote below Cloudflare's", () => {
    // The sender forged a passing i=1 in Cloudflare's name; Cloudflare's own (i=2, newest) says fail.
    const forged = withHeaders(arc(2, CF, "fail", "fail", "fail"), withHeaders(arc(1, CF, "pass", "pass", "pass"), body));
    expect(senderAuthOf(forged).verdict).toBe("fail");
    // Only an Authentication-Results lower down, under a newer one of another server: not Cloudflare's, so none.
    const lower = withHeaders("Authentication-Results: mx.other.example; spf=fail\r\n", withHeaders(`Authentication-Results: ${CF}; spf=pass; dkim=pass; dmarc=pass\r\n`, body));
    expect(senderAuthOf(lower).verdict).toBe("none");
    // Header lines in the body are not headers.
    expect(senderAuthOf(emlWith(Buffer.from("%PDF"), "a.pdf", `ARC-Authentication-Results: i=9; ${CF}; dmarc=pass`)).verdict).toBe("none");
  });
});

describe("an invoice by e-mail into the company's engine", () => {
  const DOMAIN = "in.cloud.test";
  let c: TestCloud, A: TestTenant;
  const message = (raw: Buffer) => ({ from: "billing@bergtex.example", to: `northwind@${DOMAIN}`, raw: new Uint8Array(raw), rawSize: raw.length, setReject: () => undefined });
  const file = async (raw: Buffer) => {
    const got = await receiveEmail(c.env.sql, c.env.blobs, message(raw), { domain: DOMAIN, now: c.clock.now });
    expect(await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: A.id, mail_id: got.id! }, 1)).toMatchObject({ outcome: "filed" });
  };
  const invoices = async () => (await c.req("GET", "/v1/engine/invoices", { key: A.key })).json.items as { invoice_no: string; status: string; findings: { code: string; level: string }[] }[];

  beforeAll(async () => {
    c = testCloud({ engine: true });
    A = await c.tenant("northwind");
  }, 60_000);
  afterAll(() => c.close());

  it("holds the invoice of a message that failed DMARC for a person: the CFO sees sender_unverified", async () => {
    await file(withHeaders(arc(1, CF, "fail", "fail", "fail"), emlWith(await pdfOf(EN), "bergtex-BTX-2026-21.pdf")));
    const inv = (await invoices()).find((i) => i.invoice_no === "BTX-2026-21")!;
    expect(inv.status).toBe("needs_review");
    expect(inv.findings).toContainEqual(expect.objectContaining({ code: "sender_unverified", level: "review" }));
  }, 60_000);

  it("holds one with no result from Cloudflare, and checks one that passed as before", async () => {
    await file(emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-31")), "bergtex-BTX-2026-31.pdf"));
    await file(withHeaders(arc(1, CF, "pass", "pass", "pass"), emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-32")), "bergtex-BTX-2026-32.pdf")));
    const all = await invoices();
    expect(all.find((i) => i.invoice_no === "BTX-2026-31")!.findings.map((f) => f.code)).toContain("sender_unverified");
    expect(all.find((i) => i.invoice_no === "BTX-2026-32")!.findings.map((f) => f.code)).not.toContain("sender_unverified");
  }, 60_000);
});
