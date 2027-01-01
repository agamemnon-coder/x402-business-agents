// The record of how the mail servers really write their lines (1 Jan 2027; src/lib/mailShape.ts, scripts/mail-record.ts): nothing of a
// person, a company or a mail stays in it, wherever it stood, and what the sender check hangs on does. Made-up e-mails.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAIL_RECORD, THROUGH, withMail, type MailRecord } from "../scripts/mail-record.js";
import { mailShape } from "../src/lib/mailShape.js";
import { redirected, type Mailbox } from "./support/redirected.js";

const NOW = new Date("2026-11-08T12:00:00Z"), EVERY: Mailbox[] = ["outlook", "microsoft365", "gmail", "icloud"];
const mail = (by: Mailbox, own: string[] = []) => redirected({ by, bills: [{ no: "BTX-77", total: "96.80" }], own }, NOW);

describe("what does not stay", () => {
  it("no name, mailbox, domain, address, number, day, signature or word of the mail, from any mailbox", async () => {
    for (const by of EVERY) expect(JSON.stringify(mailShape(await mail(by))), by).not.toMatch(/bergtex|billing|anna|northwind|invoices@|BTX|96[.,]80|192\.0\.2|203\.0\.113|2603:10a6|Nov|2026|bWFk|Qm3x|aB3dE|7Q\b|AM6|DU2PEPF|DB9PR/i);
  });
  it("a word of somebody's own, wherever he wrote it", async () => {
    const own = ["zebra", "Zebra.Example", "zebra@zebra.example", "10.11.12.13", '"Zebra zebra"', "zebra=zebra", "(zebra (zebra) zebra)", "zebra/zebra", "spf=zebra", "header.d=zebra.example", "b=zebra zebra", "x-zebra=1", "=?utf-8?q?zebra?=", "zébra", "zebra.outlook.com", "zebra+SRS=a=b=zebra.example=zebra@outlook.com"];
    for (const name of ["Received", "Authentication-Results", "ARC-Authentication-Results", "ARC-Seal", "ARC-Message-Signature", "Received-SPF", "DKIM-Signature", "Return-Path", "Resent-From", "Sender", "Reply-To", "Delivered-To", "X-Forwarded-For", "X-MS-Exchange-Organization-AuthAs", "X-Zebra-Zebra", "Subject", "To", "Message-ID"]) {
      for (const v of own) expect(JSON.stringify(mailShape(await mail("outlook", [`${name}: from ${v} by ${v}; ${v} id ${v}`]))), `${name}: ${v}`).not.toMatch(/z[eé]bra|10\.11\.12/i);
    }
  });
});

it("no number inside a comment, however short; outside one the small numbers of the standards stay", async () => {
  const s = mailShape(await mail("outlook", ["Received: from a (number 7 of 42 (or 3)) by b.prod.outlook.com; Sun, 8 Nov 2026 12:00:05 +0000", "ARC-Seal: i=2; a=rsa-sha256; cv=none (1)"])).fields.slice(-4);
  for (const f of s) for (const [c] of f.shape.matchAll(/\([^()]*\)/g)) expect(c, f.shape).not.toMatch(/\d/);
  expect(s.find((f) => f.name === "arc-seal")!.shape).toMatch(/^i=2; /);
});

describe("what does", () => {
  it("the lines in their order, each server's own results, and the same placeholder for the same domain", async () => {
    const s = mailShape(await mail("outlook")), line = s.fields.find((f) => f.name === "authentication-results")!.shape;
    expect(line).toMatch(/^mx\.cloudflare\.net; dkim=pass header\.d=(d\d)\.example header\.s=\S+ header\.b=\*; dmarc=pass header\.from=\1\.example policy\.dmarc=reject; spf=none \(.*\) smtp\.helo=\*\.protection\.outlook\.com; spf=pass \(.*\) smtp\.mailfrom=(a\d)\+srs@outlook\.com$/);
    expect(s.fields.filter((f) => f.name === "authentication-results")[1]!.shape).toMatch(/^spf=pass \(sender ip is IP\) smtp\.mailfrom=d\d\.example; dkim=pass \(signature was verified\) header\.d=d\d\.example;dmarc=pass action=none header\.from=d\d\.example;compauth=pass reason=N$/);
    expect(s.fields.find((f) => f.name === "from")!.shape).toMatch(/^NAME <a\d@d\d\.example>$/);
    expect(s.other).toBeGreaterThan(2);
    expect(s.asked).toEqual({ cloudflare: ["arc-authentication-results", "authentication-results"], dmarc_names_from: true, spf_results: 2, spf_for_envelope: 1, results_in_all: 2 });
    expect(s.purser).toEqual({ sender: "pass", spf: "pass", dkim: "pass", dmarc: "pass", why: null, envelope: "srs", microsoft: { said: "passed", why: null } });
    expect(mailShape(await mail("gmail")).purser.envelope).toBe("caf");
  });
  it("a mail saved from the mailbox instead of from Purser is refused, and the same shape is there once", async () => {
    const m = await mail("outlook"), one = withMail(null, "outlook", m, "2027-01-02");
    expect(withMail(one, "outlook", m, "2027-01-03")).toEqual(one);
    expect(withMail(one, "gmail", await mail("gmail"), "2027-01-03").mails).toHaveLength(2);
    expect(() => withMail(null, "outlook", new Uint8Array(Buffer.from("From: a@b.example\r\n\r\nx")), "2027-01-02")).toThrow(/save it from Purser/);
  });
});

it("where a record is kept, it holds only what this script writes", () => {
  if (!existsSync(MAIL_RECORD)) return;
  const r = JSON.parse(readFileSync(MAIL_RECORD, "utf8")) as MailRecord;
  for (const m of r.mails) {
    expect(THROUGH).toContain(m.through);
    expect(Object.keys(m).sort()).toEqual(["asked", "fields", "other", "purser", "recorded", "through"]);
    for (const f of m.fields) expect(f.shape.replace(/\*\.[a-z0-9.-]+|[ad]\d+(?:\.example)?/g, ""), f.name).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b|[A-Za-z0-9+/]{40,}/);
  }
});
