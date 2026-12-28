// Security review item 6 (30 Nov): an invoice e-mailed to a company's Purser address is checked for who sent it. Cloudflare
// Email Routing writes its SPF, DKIM and DMARC results into the message (ARC-Authentication-Results, authserv-id
// mx.cloudflare.net); the Worker reads only the one Cloudflare added (the topmost result field, ARC or
// plain), never one the sender wrote lower down. A message that fails, or carries no result from
// Cloudflare, is a hold signal for the payables checker: its invoice waits for a person (finding sender_unverified, which
// the CFO sees) and the agent pays nothing alone. One that passes is checked as before.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { envelopeShown, fromAddressOf, headersOf, senderAuthOf, TRUSTED_AUTHSERV } from "../cloud/src/mailAuth.js";
import { parseEml, splitAt } from "../src/lib/eml.js";
import { mailAuthRecord } from "../src/lib/mailAuth.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const CF = TRUSTED_AUTHSERV;
const arc = (i: number, server: string, spf: string, dkim: string, dmarc: string) =>
  `ARC-Authentication-Results: i=${i}; ${server};\r\n\tdkim=${dkim} header.d=bergtex.example;\r\n\tspf=${spf} (${server}: domain of billing@bergtex.example) smtp.mailfrom=billing@bergtex.example;\r\n\tdmarc=${dmarc} header.from=bergtex.example\r\n`;
/** The results on top of a mail whose From line is the domain they are about (DMARC speaks of the From line's domain only). */
const withHeaders = (head: string, eml: Buffer) => Buffer.from(head + eml.toString("latin1").replace("accounts@supplier.example", "billing@bergtex.example"), "latin1");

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

// 24 Dec 2026 (security review): SPF and DKIM pass for whatever domain the sender owns, so without DMARC they say nothing
// about the From line unless that domain is its own; and a sender can write any result field, but only below the server's.
describe("only the From line's own domain counts", () => {
  const from = (line: string) => Buffer.from(`${line}\r\nTo: northwind@in.cloud.test\r\nSubject: Invoice\r\n\r\nhello\r\n`, "latin1");
  const SUPPLIER = from("From: Billing <billing@supplier.nl>");
  const says = (results: string, mail = SUPPLIER, i = 1) => senderAuthOf(Buffer.concat([Buffer.from(`ARC-Authentication-Results: i=${i}; ${CF}; ${results}\r\n`, "latin1"), mail])).verdict;
  const both = (dkim: string, spf: string, dmarc = "dmarc=none header.from=supplier.nl; ") => `dkim=pass header.d=${dkim}; ${dmarc}spf=pass smtp.mailfrom=${spf}`;

  it("fails a stranger's own domain under a supplier's From line, with DMARC none and with no DMARC result", () => {
    expect(says(both("evil.example", "x@evil.example"))).toBe("fail");
    expect(says(both("evil.example", "x@evil.example", ""))).toBe("fail");
    // Look-alikes and halves of a name are other domains.
    for (const d of ["notsupplier.nl", "supplier.nl.evil.example", "supplier.nlx", "nl"]) expect(says(both(d, `x@${d}`)), d).toBe("fail");
    // No domain said: nothing shows it is the From line's.
    expect(says("dkim=pass; spf=pass")).toBe("fail");
    expect(says(both("evil.example", '"billing@supplier.nl"@evil.example'))).toBe("fail");
  });

  it("passes the supplier's own domain, also when only one of the two is its own (Google Workspace's DKIM, a sending service)", () => {
    expect(says(both("supplier.nl", "billing@supplier.nl"))).toBe("pass");
    expect(says(both("supplier-nl.20230601.gappssmtp.com", "billing@supplier.nl"))).toBe("pass");
    expect(says(both("supplier.nl", "bounce-12@mailer.example"))).toBe("pass");
    expect(says(both("supplier.nl", "bounce@em12.supplier.nl"))).toBe("pass");
    expect(says(both("supplier.nl", "x@supplier.nl"), from("From: billing@finance.supplier.nl"))).toBe("pass");
    expect(says("dkim=pass header.i=@supplier.nl header.s=s1; spf=pass (mx.cloudflare.net: domain of billing@supplier.nl designates 1.2.3.4 as permitted sender) smtp.mailfrom=billing@supplier.nl")).toBe("pass");
    // Several signatures, one its own.
    expect(says("dkim=pass header.d=mailer.example; dkim=pass header.d=supplier.nl; spf=pass smtp.mailfrom=b@mailer.example")).toBe("pass");
    // DMARC is the domain owner's own word.
    expect(says("dkim=pass header.d=supplier.nl; dmarc=pass header.from=supplier.nl; spf=fail smtp.mailfrom=x@forwarder.example")).toBe("pass");
  });

  it("never lines up two names that only share a public suffix or a hosting company's domain", () => {
    expect(says(both("co.uk", "x@co.uk"), from("From: a@supplier.co.uk"))).toBe("fail");
    expect(says(both("evil.co.uk", "x@evil.co.uk"), from("From: a@co.uk"))).toBe("fail");
    expect(says(both("evil.github.io", "x@evil.github.io"), from("From: a@github.io"))).toBe("fail");
    expect(says(both("evil.github.io", "x@evil.github.io"), from("From: a@supplier.github.io"))).toBe("fail");
    expect(says(both("evil.onmicrosoft.com", "x@evil.onmicrosoft.com"), from("From: a@onmicrosoft.com"))).toBe("fail");
    // The very same name needs no such guess; and under co.uk a name and its own subdomain line up.
    expect(says(both("contoso.onmicrosoft.com", "x@contoso.onmicrosoft.com"), from("From: a@contoso.onmicrosoft.com"))).toBe("pass");
    expect(says(both("mail.supplier.co.uk", "x@mail.supplier.co.uk"), from("From: a@supplier.co.uk"))).toBe("pass");
  });

  it("takes the topmost result, whatever number a forged one below carries, and no chain a server could not have added to", () => {
    const pass = "dmarc=pass; spf=pass; dkim=pass", fail = "dmarc=fail; spf=fail; dkim=none";
    const of = (...lines: string[]) => senderAuthOf(Buffer.concat([Buffer.from(lines.map((l) => `${l}\r\n`).join(""), "latin1"), SUPPLIER])).verdict;
    const A = (n: number, r: string) => `ARC-Authentication-Results: i=${n}; ${CF}; ${r}`, R = (r: string) => `Authentication-Results: ${CF}; ${r}`;
    expect(of(R(fail), A(50, pass))).toBe("fail");
    expect(of(A(2, fail), A(50, pass), A(1, pass))).toBe("fail");
    expect(of(R(fail), ...Array.from({ length: 50 }, (_, k) => A(50 - k, pass)))).toBe("fail");
    // Nothing of the server's above it: a full or broken chain is the sender's own work.
    expect(of(...Array.from({ length: 50 }, (_, k) => A(50 - k, pass)))).toBe("fail");
    expect(of(A(50, pass))).toBe("fail");
    expect(of(A(1, pass), A(1, pass))).toBe("fail");
    // The server's two fields say different things: the worse one counts, whichever is on top.
    expect(of(A(1, pass), R(fail))).toBe("fail");
    // An honest chain: Gmail's set, then Cloudflare's own on top; and Cloudflare's two fields that agree.
    expect(of(A(2, pass), `ARC-Authentication-Results: i=1; mx.google.com; ${pass}`)).toBe("pass");
    expect(of(A(1, pass), R(pass))).toBe("pass");
  });

  it("knows the server by a name in one piece: bare or in quotes, never one put together around quotes", () => {
    const mail = (by: string) => new TextEncoder().encode(`Authentication-Results: ${by}; dmarc=pass header.from=supplier.nl; spf=pass smtp.mailfrom=b@supplier.nl\r\nFrom: b@supplier.nl\r\n\r\nhi`);
    for (const by of ["mx.cloudflare.net", '"mx.cloudflare.net"']) expect([senderAuthOf(mail(by)).verdict, envelopeShown(mail(by))], by).toEqual(["pass", "b@supplier.nl"]);
    for (const by of ['mx.cloudfl""are.net', 'mx."cloudflare".net', '"mx."cloudflare.net', "mx.cloudfl(x)are.net"]) expect([senderAuthOf(mail(by)).verdict, envelopeShown(mail(by))], by).toEqual(["none", null]);
  });
  it("reads a method only where a result begins: never inside a quoted name or a comment", () => {
    expect(says('dmarc=fail header.from=supplier.nl; spf=pass smtp.mailfrom="x dmarc=pass "@evil.example; dkim=pass header.d=evil.example')).toBe("fail");
    expect(says('spf=pass smtp.mailfrom="x; dmarc=pass; y"@evil.example; dkim=pass header.d=evil.example; dmarc=fail')).toBe("fail");
    expect(says('spf=pass (mx.cloudflare.net: domain of "x); dkim=pass header.d=supplier.nl; y=("@evil.example) smtp.mailfrom=x@evil.example; dkim=pass header.d=evil.example')).toBe("fail");
    // Said twice, once pass: the worse one counts.
    expect(says("dmarc=pass; spf=pass; dkim=pass; dmarc=fail")).toBe("fail");
    expect(says('dkim=pass (2048-bit key; unprotected) header.d=supplier.nl reason="ok; fine"; spf=pass smtp.mailfrom=b@supplier.nl')).toBe("pass");
  });

  it("needs one From line with one address, the one the result speaks of", () => {
    const pass = "dmarc=pass header.from=supplier.nl; spf=pass smtp.mailfrom=b@supplier.nl; dkim=pass header.d=supplier.nl";
    expect(says(pass)).toBe("pass");
    expect(says(pass, from('From: "Supplier, billing@evil.example" <billing@supplier.nl>'))).toBe("pass");
    expect(says(pass, from("From: billing@supplier.nl\r\nFrom: ceo@other.example"))).toBe("fail");
    expect(says(pass, from("From: a@supplier.nl, b@other.example"))).toBe("fail");
    expect(says(pass, from("From: billing@supplier.nl <x@evil.example>"))).toBe("fail");
    expect(says(pass, from("Reply-To: a@supplier.nl"))).toBe("fail");
  });
});

// 24 Dec 2026 (security review): anyone may write the header, 256 kB of it, and one Worker reads every company's mail. A
// pattern that looks at each comma, and from there at the rest of the line again, held it up for minutes.
const PASS = `ARC-Authentication-Results: i=1; ${CF}; dkim=pass header.d=supplier.nl; dmarc=none; spf=pass smtp.mailfrom=b@supplier.nl\r\n`;
const HOSTILE: [string, (fill: (what: string) => string) => string][] = [
  ["commas before the address", (f) => `${PASS}From: ${f("\r\n ,,,,,,,,,,,,,,,,")} <b@supplier.nl>\r\n`],
  ["@ before the address", (f) => `${PASS}From: ${f("@")} <b@supplier.nl>\r\n`],
  ["@ in a quoted name", (f) => `${PASS}From: "${f("@")}" <b@supplier.nl>\r\n`],
  ["addresses without an end", (f) => `${PASS}From: ${f("<a@b.nl")}\r\n`],
  ["spaces, then a bare carriage return", (f) => `${PASS}From:${f(" ")}\rx\r\n`],
  ["spaces after the address", (f) => `${PASS}From: <b@supplier.nl>${f(" ")}x\r\n`],
  ["comments in comments", (f) => `${PASS}From: ${f("(")} <b@supplier.nl>\r\n`],
  ["a header of empty fields", (f) => `${PASS}${f("From:\n")}`],
  ["results without an end", (f) => `ARC-Authentication-Results: i=1; ${CF}; ${f("dkim=pass header.d=supplier.nl; ")}\r\nFrom: b@supplier.nl\r\n`],
  ["results of one word", (f) => `ARC-Authentication-Results: i=1; ${CF}; ${f("spf=pass;")}\r\nFrom: b@supplier.nl\r\n`],
  ["one address said over and over", (f) => `ARC-Authentication-Results: i=1; ${CF}; ${f("spf=pass smtp.mailfrom=b@supplier.nl; ")}\r\nFrom: b@supplier.nl\r\n`],
  ["one result's property over and over", (f) => `ARC-Authentication-Results: i=1; ${CF}; dkim=pass${f(" header.d=supplier.nl")}; spf=pass${f(" smtp.mailfrom ")}\r\nFrom: b@supplier.nl\r\n`],
  ["spaces inside a result", (f) => `ARC-Authentication-Results: i=1; ${CF}; dkim=pass header.d${f(" ")}x; spf${f(" ")}x\r\nFrom: b@supplier.nl\r\n`],
  ["a chain of results", (f) => `${f(PASS)}\r\nFrom: b@supplier.nl\r\n`],
];
const hostile = (build: (fill: (what: string) => string) => string, size: number) => Buffer.from(`${build((what) => what.repeat(Math.ceil(size / what.length)))}\r\nbody`, "latin1");
/** CPU milliseconds, the best of a few: what the machine does beside it is not what is measured. */
const cpu = (run: () => unknown): number => {
  let best = Infinity;
  for (let i = 0; i < 6 && best > 20; i++) { const t = process.cpuUsage(); run(); best = Math.min(best, process.cpuUsage(t).user / 1_000); }
  return best;
};

describe("a header written to hold the reader up", () => {
  // The slowest takes 30 to 40 ms, so a slow machine passes. The small size first: what grows with the square of it takes
  // minutes for 256 kB and fails sooner.
  it.each(HOSTILE)("attack: %s, 16 kB and 256 kB of it: read in under 250 ms", (_, build) => {
    for (const size of [16_000, 256_000]) {
      const raw = hostile(build, size);
      for (const [name, read] of [["headersOf", headersOf], ["fromAddressOf", fromAddressOf], ["senderAuthOf", senderAuthOf], ["envelopeShown", envelopeShown], ["mailAuthRecord", (r: Uint8Array) => mailAuthRecord(r, { trusted: [CF], required: true })]] as const) {
        expect(cpu(() => read(raw)), `${name}, ${size} bytes`).toBeLessThan(250);
      }
    }
  }, 60_000);

  it("attack: an e-mail whose parts are divided by a text of 200,000 characters is read, as one without parts", () => {
    const raw = Buffer.from(`${PASS}From: b@supplier.nl\r\nContent-Type: multipart/mixed; boundary="${"-".repeat(200_000)}"\r\n\r\nhello`, "latin1");
    expect(parseEml(raw)).toMatchObject({ from: "b@supplier.nl", attachments: [] });
  });

  /** Eight parts inside each other, divided by dashes, and a body of lines that are each one dash short of all of them. */
  const nested = (boundary: number, size: number, line: string) => {
    let s = "From: b@supplier.nl\r\n";
    for (let i = 0; i < 8; i++) s += `Content-Type: multipart/mixed; boundary="${"-".repeat(boundary - i)}"\r\n\r\n${"-".repeat(boundary - i + 2)}\r\n`;
    const one = `${line.repeat(boundary - 9)}\r\n`;
    return Buffer.from(`${s}\r\n${one.repeat(Math.ceil(size / one.length))}`, "latin1");
  };
  it.each([70, 100, 200, 1_000])("attack: parts inside each other, divided by up to %i dashes that the body almost repeats: costs little more than any other", (boundary) => {
    const ms = (line: string) => { const raw = nested(boundary, 6_000_000, line), t = process.cpuUsage(); parseEml(raw); return process.cpuUsage(t).user / 1_000; };
    ms("x");
    expect(ms("-")).toBeLessThan(5 * ms("x") + 300);
  }, 60_000);

  it("the body is cut where a pattern would cut it, whatever stands around the divider", () => {
    const bits = ["--b", "--", "-", "b", "\r", "\n", "\r\n", " ", "\t", "x"];
    let seed = 7;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647) % bits.length;
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: 1 + (i % 14) }, () => bits[next()]!).join("");
      expect(splitAt(text, "--b"), JSON.stringify(text)).toEqual(text.split(/\r?\n?--b(?:--)?[ \t]*\r?\n?/));
    }
  });

  it("parts divided by a text of up to 100 characters are read, by a longer one not", () => {
    const pdfs = (b: string) => parseEml(Buffer.from(`Content-Type: multipart/mixed; boundary="${b}"\r\n\r\n--${b}\r\nContent-Type: application/pdf\r\n\r\nx\r\n--${b}--\r\n`, "latin1")).attachments.length;
    expect([pdfs("=_(a+b)?.*"), pdfs("-".repeat(70)), pdfs("x".repeat(100)), pdfs("x".repeat(101))]).toEqual([1, 1, 1, 0]);
  });

  it("a From line longer than 2,000 characters names nobody, and its mail did not pass; a long name still does", () => {
    const of = (name: string) => Buffer.from(`${PASS}From: ${name} <b@supplier.nl>\r\n\r\nx`, "latin1");
    expect(fromAddressOf(of("n".repeat(2_000)))).toBeNull();
    expect(senderAuthOf(of("n".repeat(2_000)))).toMatchObject({ verdict: "fail", why: "not one From line with one address" });
    expect(fromAddressOf(of("n".repeat(1_900)))).toBe("b@supplier.nl");
    expect(senderAuthOf(of("n".repeat(1_900))).verdict).toBe("pass");
    // What stood before the address is told apart as it was: a comma alone is a name, a comma and an @ more than one address.
    for (const [name, address] of [["Jansen, Jan", "b@supplier.nl"], ["a@b.nl", "b@supplier.nl"], ["a@b.nl,", null], [",a@b.nl", null], ['"a@b.nl, x"', "b@supplier.nl"]] as const) expect(fromAddressOf(of(name)), name).toBe(address);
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

  it("holds a spoofed supplier whose sender has SPF and DKIM of his own domain, as the CFO sees it", async () => {
    const results = `ARC-Authentication-Results: i=1; ${CF}; dkim=pass header.d=evil.example; dmarc=none header.from=bergtex.example; spf=pass smtp.mailfrom=x@evil.example\r\n`;
    await file(withHeaders(results, emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-33")), "bergtex-BTX-2026-33.pdf")));
    const inv = (await invoices()).find((i) => i.invoice_no === "BTX-2026-33")!;
    expect(inv.findings).toContainEqual(expect.objectContaining({ code: "sender_unverified", level: "review" }));
    expect(inv.status).not.toBe("ready");
  }, 60_000);

  it("attack: an e-mail with 250,000 commas in its From line is settled at once, and its invoice waits for a person", async () => {
    for (const size of [16_000, 250_000]) {
      const pdf = emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, `BTX-${size}`)), `${size}.pdf`).toString("latin1");
      const raw = Buffer.from(`${PASS}${pdf.replace("From: Accounts", `From: ${"\r\n ,,,,,,,,,,,,,,,,".repeat(size / 16)}`)}`, "latin1");
      expect(cpu(() => senderAuthOf(raw)), `${size} commas`).toBeLessThan(250);
      const got = await receiveEmail(c.env.sql, c.env.blobs, message(raw), { domain: DOMAIN, now: c.clock.now });
      expect(await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: A.id, mail_id: got.id! }, 1)).toMatchObject({ outcome: "filed" });
      expect(await c.env.sql.first("SELECT status FROM inbound_mail WHERE tenant_id = ? AND id = ?", [A.id, got.id!])).toEqual({ status: "done" });
      const inv = (await invoices()).find((i) => i.invoice_no === `BTX-${size}`)!;
      expect(inv.findings).toContainEqual(expect.objectContaining({ code: "sender_unverified" }));
    }
  }, 60_000);

  it("holds one with no result from Cloudflare, and checks one that passed as before", async () => {
    await file(emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-31")), "bergtex-BTX-2026-31.pdf"));
    await file(withHeaders(arc(1, CF, "pass", "pass", "pass"), emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-32")), "bergtex-BTX-2026-32.pdf")));
    const all = await invoices();
    expect(all.find((i) => i.invoice_no === "BTX-2026-31")!.findings.map((f) => f.code)).toContain("sender_unverified");
    expect(all.find((i) => i.invoice_no === "BTX-2026-32")!.findings.map((f) => f.code)).not.toContain("sender_unverified");
  }, 60_000);
});
