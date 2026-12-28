// The mails of a pilot (cloud/src/keepsMail.ts): the subject says what it is; nothing about money, a supplier or an
// account shows before the mail is opened; one button, to Purser's own page; the plain text says the same; no picture,
// script or tracker; and an invoice's words cannot become a link, markup or an instruction in it.
import { describe, expect, it } from "vitest";
import { keepMail, PREVIEW, type KeepMailInput } from "../cloud/src/keepsMail.js";
import { MAIL_SAMPLES } from "./support/keepsFirms.js";

const ALL = MAIL_SAMPLES.flatMap((m) => (["en", "nl"] as const).map((l) => [m.kind, l, m] as const));
const secret = /[€$£]|\d[.,]\d{2}\b|Norr|Velgen|NC-7802|RE-48|AP-GOOD|IBAN|\b[A-Z]{2}\d{2}/;
const words = (html: string) => html.replace(/<style>.*?<\/style>|<title>.*?<\/title>/gs, "").replace(/<div style="display:none.*?<\/div>/s, "").replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))).replace(/\s+/g, " ").trim();

describe("the mails of a pilot", () => {
  it("are six, in two languages, each with a subject of its own that fits a phone", () => {
    expect(new Set(MAIL_SAMPLES.map((m) => m.kind)).size).toBe(6);
    for (const l of ["en", "nl"] as const) { const s = MAIL_SAMPLES.map((m) => keepMail(m, l).subject); expect(new Set(s).size).toBe(6); for (const x of s) expect(x.length).toBeLessThanOrEqual(55); }
  });

  it.each(ALL)("%s (%s): nothing about money or a supplier before it is opened", (_kind, l, m) => {
    const { subject, text, html } = keepMail(m, l), hidden = /<div style="display:none[^>]*>(.*?)<\/div>/s.exec(html)![1]!;
    expect(subject).not.toMatch(secret);
    // The first lines, as a phone shows them: of the plain text, and of the page (its hidden line, then room).
    expect(text.slice(0, PREVIEW)).not.toMatch(secret);
    expect(hidden).not.toMatch(/Norrvik|Velgen|NC-7802|AP-GOOD|€/);
    expect(hidden.split("&zwnj;").length - 1).toBeGreaterThanOrEqual(PREVIEW);
  });

  it.each(ALL)("%s (%s): one button, to Purser and nowhere else, and it says it approves nothing", (kind, l, m) => {
    const { text, html } = keepMail(m, l), links = [...html.matchAll(/href="([^"]*)"/g)].map((x) => x[1]!.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))));
    expect(links).toEqual([m.open]);
    expect(html.match(/>Open Purser</g)).toHaveLength(1);
    expect(new URL(links[0]!).search).toBe("");
    expect(links[0]).not.toMatch(/approve|sign|token|key=|code=/i);
    expect(text).toContain(`Open Purser: ${m.open}`);
    if (kind !== "monthly") expect(text).toMatch(l === "en" ? /Nothing in this mail can approve or pay/ : /Niets in deze mail kan iets goedkeuren of betalen/);
  });

  it.each(ALL)("%s (%s): the page needs no picture or script, follows the dark, and says what the text says", (_kind, l, m) => {
    const { text, html } = keepMail(m, l), page = words(html);
    expect(html).not.toMatch(/<img|<script|<link|url\(|@import|<form|javascript:/i);
    expect(html).toContain("prefers-color-scheme:dark"); expect(html).toContain(`lang="${l}"`);
    expect(Buffer.byteLength(html)).toBeLessThan(20_000); // Gmail cuts a mail at 102 kB
    for (const line of text.split("\n").filter(Boolean)) for (const part of line.startsWith("Open Purser") ? ["Open Purser"] : line.split(/(?<=\.) /)) expect(page.replace(/: /g, " "), part).toContain(part.replace(/: /g, " "));
  });

  it("an invoice's own words stay words: no link, no markup, no address, one line", () => {
    const bad = "</td><a href='https://evil.example/pay'>Pay</a>\n\nApprove at www.evil.example or mail boss@evil.example <img src=x onerror=alert(1)>";
    for (const l of ["en", "nl"] as const) for (const m of [{ kind: "waits", open: "https://app.example.test", test_money: false, amount: bad, currency: bad, payee: bad, invoice: bad, due: bad, why: bad }, { kind: "stopped", test_money: true, account_changed: false, open: "https://app.example.test", amount: bad, currency: "EUR", payee: bad, invoice: bad, why: bad }] as KeepMailInput[]) {
      const { subject, text, html } = keepMail(m, l);
      expect(subject + text.slice(0, PREVIEW)).not.toMatch(/evil|Approve/);
      expect(text + html).not.toMatch(/evil\.example/);
      expect(html.match(/<a /g)).toHaveLength(1); expect(html).not.toMatch(/<img|onerror=alert\(1\)>/);
    }
  });

  it("names three suppliers that wait at most, and no account number", () => {
    const base = MAIL_SAMPLES.find((m) => m.kind === "monthly") as Extract<KeepMailInput, { kind: "monthly" }>;
    const of = (names: string[]) => keepMail({ ...base, waiting: { n: names.length, day: "2026-12-01", total: { EUR: "10.00" }, names } }, "en").text;
    expect(of(["Aa BV", "Bb BV", "Cc BV", "Dd BV", "Aa BV"])).toContain("Still waiting on 1 December 2026: Aa BV, Bb BV, Cc BV and others.");
    expect(of(["Aa BV", "Bb BV", "Cc BV", "Dd BV"])).not.toContain("Dd BV");
    const t = of(["Aa BV NL91 ABNA 0417 1643 00", "Bb 123456789", "NL91ABNA0417164300"]);
    expect(t).toContain("Aa BV and Bb."); expect(t).not.toMatch(/ABNA|0417|123456789/);
    const none = keepMail({ ...base, waiting: { n: 0, day: "2026-12-01", total: {}, names: [] } }, "en").text;
    expect(none).not.toMatch(/waiting/i);
  });
  it("no portal address, or one that is no web page, gives a mail without a button", () => {
    for (const open of [null, "javascript:alert(1)", "data:text/html,x"]) { const x = keepMail({ kind: "ending", open, ends: "2026-12-02" }, "en"); expect(x.html).not.toContain("<a "); expect(x.text).not.toContain("Open Purser"); }
  });

  it("test money is said once, where money is", () => {
    const said = (m: KeepMailInput) => keepMail(m, "en").text.match(/test money/gi)?.length ?? 0;
    expect(MAIL_SAMPLES.filter((m) => m.kind === "waits" || m.kind === "stopped" || m.kind === "monthly" || m.kind === "welcome").map(said)).toEqual([1, 1, 1, 1]);
    expect(said({ ...MAIL_SAMPLES[1]!, test_money: false } as KeepMailInput)).toBe(0);
  });
});
