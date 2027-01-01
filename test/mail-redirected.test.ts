// A supplier's e-mail that the company's own mailbox hands on (1 Jan 2027; docs/integrations/email-forwarding.md): what Cloudflare can
// still show of its sender, who handed it on, and what Microsoft wrote when it came in, which is looked at and decides nothing.
// The e-mails are made up after the providers' documentation (./support/redirected.ts). No network.
import { describe, expect, it } from "vitest";
import { exchangeSays } from "../src/lib/exchangeSays.js";
import { envelopeShown, senderAddressOf, senderAuthOf } from "../src/lib/mailAuth.js";
import { exchangeLine, redirected, type Mailbox, type Redirected } from "./support/redirected.js";

const NOW = new Date("2026-11-08T12:00:00Z"), CF = ["mx.cloudflare.net"];
const raw = (o: Partial<Redirected> = {}) => redirected({ by: "outlook", bills: [{ no: "R-1" }], ...o }, NOW);
const edit = (b: Uint8Array, a: string | RegExp, to: string): Uint8Array => { const s = Buffer.from(b).toString("latin1"), t = s.replace(a, to); expect(t).not.toBe(s); return new Uint8Array(Buffer.from(t, "latin1")); };
const EVERY: Mailbox[] = ["outlook", "microsoft365", "gmail", "icloud"];

describe("a redirected e-mail at Cloudflare", () => {
  it("passes where the supplier's own signature came through, whatever his domain asks of a receiver", async () => {
    for (const by of EVERY) for (const policy of ["reject", "none", "no_record"] as const) expect(senderAuthOf(await raw({ by, policy })).verdict, `${by} ${policy}`).toBe("pass");
  });
  it("does not where it did not: the mailbox's own pass is for the mailbox, and what Microsoft wrote is no reason", async () => {
    for (const by of EVERY) for (const signature of ["broken", "none"] as const) for (const policy of ["none", "no_record"] as const) expect(senderAuthOf(await raw({ by, signature, policy })).verdict, `${by} ${signature} ${policy}`).toBe("fail");
  });
  it("keeps the supplier as its one sender, beside the mailbox that resent it", async () => {
    for (const by of EVERY) expect(senderAddressOf(await raw({ by })), by).toBe("billing@bergtex.example");
  });
  it("shows whose mailbox handed it on, also where Cloudflare says SPF for the greeting too", async () => {
    expect(envelopeShown(await raw())).toBe("anna.northwind+srs=ab3de=7q=bergtex.example=billing@outlook.com");
    expect(envelopeShown(await raw({ by: "microsoft365" }))).toBe("invoices+srs=ab3de=7q=bergtex.example=billing@northwind.example");
    expect(envelopeShown(await raw({ by: "gmail" }))).toBe("anna.northwind+caf_=northwind=mail.test@gmail.com");
    expect(envelopeShown(await raw({ by: "icloud" }))).toBe("anna.northwind@icloud.com");
  });
  it("and not where the envelope failed, was said two ways, or only the greeting was", async () => {
    const m = await raw();
    expect(envelopeShown(edit(m, /spf=pass \(mx\.cloudflare\.net: domain of/g, "spf=softfail (mx.cloudflare.net: domain of"))).toBeNull();
    expect(envelopeShown(edit(m, /(; *\r\n spf=none)/, "; spf=pass smtp.mailfrom=someone@elsewhere.example$1"))).toBeNull();
    expect(envelopeShown(edit(m, /\r\n spf=pass \(mx[^\r]*/g, ""))).toBeNull();
    expect(envelopeShown(edit(m, /smtp\.helo=[^;]*;/g, "x=y;"))).toBeNull();
  });
});

describe("what Microsoft wrote when it came into the mailbox (look only)", () => {
  const says = async (o: Partial<Redirected> = {}) => exchangeSays(await raw(o), CF);
  /** In the mailbox itself: no Cloudflare on top, and Microsoft's own mark of a mail from outside. */
  const inMailbox = async (o: Partial<Redirected> = {}): Promise<Uint8Array> => { const s = Buffer.from(await raw(o)).toString("latin1"); return new Uint8Array(Buffer.from(`X-MS-Exchange-Organization-AuthAs: Anonymous\r\n${s.slice(s.indexOf("ARC-Seal: i=1"))}`, "latin1")); };

  it("is read where the line is plainly Microsoft's, in the mailbox and after a redirect, also of a mail whose signature did not come through", async () => {
    for (const o of [{}, { signature: "broken" }, { by: "microsoft365" }] as const) expect(await says(o)).toEqual({ said: "passed", why: null });
    expect(exchangeSays(await inMailbox())).toEqual({ said: "passed", why: null });
    expect(await says({ microsoft: exchangeLine("bergtex.example", "fail") })).toEqual({ said: "failed", why: "failed" });
  });
  it("and never lifts anything: the check of the sender answers as it did", async () => { expect(senderAuthOf(await raw({ signature: "broken", policy: "none" })).verdict).toBe("fail"); });
  it("a second line, above or below, also folded: nobody can say whose it is", async () => {
    const line = `Authentication-Results: ${exchangeLine("bergtex.example")}`, m = await inMailbox({ microsoft: exchangeLine("bergtex.example", "fail") });
    expect(exchangeSays(edit(m, /^/, `${line}\r\n`))).toMatchObject({ said: "unclear", why: "more_lines" });
    expect(exchangeSays(edit(m, "Resent-From:", `${line}\r\nResent-From:`))).toMatchObject({ said: "unclear", why: "more_lines" });
    expect(exchangeSays(edit(m, "Resent-From:", `${line.replace(": ", ":\r\n ")}\r\nResent-From:`))).toMatchObject({ said: "unclear", why: "more_lines" });
    expect(exchangeSays(edit(m, "Resent-From:", "Authentication-Results-Original: dmarc=pass\r\nResent-From:"))).toMatchObject({ said: "unclear", why: "more_lines" });
  });
  it("the only line, in a place where the sender could have written it", async () => {
    const own = `Authentication-Results: ${exchangeLine("bergtex.example")}`;
    expect(await says({ microsoft: null })).toMatchObject({ said: "unclear", why: "no_line" });
    expect(await says({ microsoft: null, own: [own] })).toMatchObject({ said: "unclear", why: "place" });
    // A made-up way through Microsoft's servers, written below the real one.
    expect(await says({ microsoft: null, own: ["Received: from a by b.prod.outlook.com", own, "Received: from x by c.mail.protection.outlook.com"] })).toMatchObject({ said: "unclear", why: "place" });
    const m = await inMailbox();
    expect(exchangeSays(edit(m, /by\r\n DU2PEPF00028D01\.mail\.protection\.outlook\.com/, "by mail.elsewhere.example"))).toMatchObject({ why: "place" });
    expect(exchangeSays(edit(m, /by AM9PR07MB0001\.eurprd07\.prod\.outlook\.com/, "by relay.prod.outlook.com.elsewhere.example"))).toMatchObject({ why: "place" });
    expect(exchangeSays(edit(m, /by AM9PR07MB0001\.eurprd07\.prod\.outlook\.com/, "by relay.elsewhere.example (by x.prod.outlook.com)"))).toMatchObject({ why: "place" });
    expect(exchangeSays(edit(m, "ARC-Authentication-Results: i=1;", "ARC-Authentication-Results: i=3;"))).toMatchObject({ why: "place" });
  });
  it("another receiver's line, a mail from inside, and a From line that is not one address", async () => {
    expect(await says({ microsoft: `mx.elsewhere.example; ${exchangeLine("bergtex.example")}` })).toMatchObject({ said: "unclear", why: "unreadable" });
    expect(await says({ microsoft: `${exchangeLine("bergtex.example")} (open` })).toMatchObject({ said: "unclear", why: "unreadable" });
    for (const who of ["Internal", "", "Anonymous, Internal"]) expect(exchangeSays(edit(await inMailbox(), "AuthAs: Anonymous", `AuthAs: ${who}`)), who).toMatchObject({ said: "unclear", why: "inside" });
    expect(exchangeSays(edit(await inMailbox(), "From: Bergtex <billing@bergtex.example>", "From: a@bergtex.example, b@elsewhere.example"))).toMatchObject({ said: "unclear", why: "no_address" });
    expect(exchangeSays(edit(await inMailbox(), "From: Bergtex <", 'From: "owner@elsewhere.example" <'))).toMatchObject({ said: "unclear", why: "no_address" });
  });
  it("anything but one DMARC pass for the From line's own domain", async () => {
    const line = (d: string) => `spf=pass smtp.mailfrom=bergtex.example; dkim=pass header.d=bergtex.example;${d};compauth=pass reason=100`;
    for (const [d, why] of [["dmarc=bestguesspass action=none header.from=bergtex.example", "guess"], ["dmarc=none action=none header.from=bergtex.example", "no_dmarc"], ["x=y", "no_dmarc"], ["dmarc=temperror header.from=bergtex.example", "no_dmarc"],
      ["dmarc=pass header.from=bergtex.example;dmarc=pass header.from=bergtex.example", "no_dmarc"], ["dmarc=pass action=none", "other_domain"], ["dmarc=pass header.from=elsewhere.example", "other_domain"],
      ["dmarc=pass header.from=mail.bergtex.example", "other_domain"], ["dmarc=pass header.from=elsewhere.example header.from=bergtex.example", "other_domain"]] as const) expect(await says({ microsoft: line(d) }), d).toEqual({ said: "unclear", why });
  });
  it("a Gmail or iCloud mailbox wrote nothing of Microsoft's", async () => { for (const by of ["gmail", "icloud"] as const) expect((await says({ by })).said, by).toBe("unclear"); });
});
