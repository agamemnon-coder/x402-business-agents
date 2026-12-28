// The Growth desk's rules as code (src/growth/rules.ts), from docs/compliance/marketing-outreach.md. The refusals first:
// each rule broken once, by itself, is named. Made-up companies only (.example names never resolve). No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asksToStop, contactRefusals, FOLLOW_UP_DAYS, isGeneralMailbox, stopLine, textRefusals, timeRefusals, wordRefusals, type Contact, type Lang, type TextContext } from "../src/growth/rules.js";
import { firstMessage, followUp } from "../src/growth/write.js";
import { growthSender } from "../worker/src/growthDesk.js";
import { BUILT_BY } from "../src/redesign/press.js";
import type { Fact } from "../src/growth/agents.js";

const SITE = "molenaar-techniek.example";
const contact: Contact = { channel: "email", address: `info@${SITE}`, found: "website", found_where: `https://${SITE}/contact`, legal_form: "company", quote: "Bent u leverancier? Stuur uw voorstel naar info@." };
const sender = growthSender({});
const facts: Fact[] = [{ id: "invoices", label: "Many supplier invoices", weight: "must", answer: "yes", quote: "We buy parts from 140 suppliers in 9 countries.", from: SITE }];
const KNOWN = `${facts[0]!.quote}\nMolenaar Techniek`;
const ctx = (lang: Lang = "en", over: Partial<TextContext> = {}): TextContext => ({ kind: "first", lang, contact, sender, known: KNOWN, ...over });
const first = (lang: Lang = "en") => firstMessage({ company: "Molenaar Techniek", host: SITE, facts, opening: null, contact, sender, lang });
const why = (text: string, c = ctx(), subject = "Supplier invoices at Molenaar Techniek") => textRefusals(subject, text, c).map((r) => r.why).join(" | ");
const rules = (text: string, c = ctx(), subject = "Supplier invoices") => textRefusals(subject, text, c).map((r) => r.rule);

describe("who writes", () => {
  it("is the person on /press and the KvK number of the outreach rules, or the deployment's own", () => {
    expect(sender.name).toBe(BUILT_BY.name);
    expect(readFileSync("docs/compliance/marketing-outreach.md", "utf8")).toContain(`KvK ${sender.kvk}`);
    expect(growthSender({ PURSER_LEGAL_ENTITY: JSON.stringify({ legal_name: "Purser Test", legal_form: "eenmanszaak", kvk: "12345678", email: "a@purser.example" }) }).kvk).toBe("12345678");
  });
});

describe("a message by code", () => {
  it("passes every rule, in Dutch and in English, first message and both follow-ups", () => {
    for (const lang of ["en", "nl"] as const) {
      const m = first(lang);
      expect(textRefusals(m.subject, m.text, ctx(lang)), m.text).toEqual([]);
      for (const kind of ["followup1", "followup2"] as const) {
        const f = followUp({ company: "Molenaar Techniek", kind, firstSentAt: Date.parse("2026-12-21T09:00:00Z"), sender, lang });
        expect(textRefusals(f.subject, f.text, ctx(lang, { kind })), f.text).toEqual([]);
      }
    }
  });
});

describe("the checker refuses, and says which rule", () => {
  const good = first().text;
  it("a message without the identity line: the name, Purser or the KvK number", () => {
    expect(why(good.replaceAll("99470160", ""))).toContain("The KvK number is missing");
    expect(why(good.replaceAll(sender.name, "Me"))).toContain("Say who writes");
    expect(why(good.replaceAll("99470160", "99470161"))).toContain("The KvK number is missing");
  });
  it("one without the way to stop, the source or the privacy page", () => {
    expect(rules(good.replace(stopLine("en"), ""))).toEqual(["Do 4"]);
    expect(why(good.replace(`I found this address on https://${SITE}/contact.`, ""))).toContain("Say where you found their details");
    expect(why(good.replace("https://purseragent.com/privacy", ""))).toContain("privacy page is missing");
    // An address that only starts like the privacy page is not the privacy page.
    for (const x of ["https://purseragent.com/privacy.example.org", "https://purseragent.com/privacy-old", "https://other.example/?to=https://purseragent.com/privacy"]) expect(why(good.replace("https://purseragent.com/privacy", x)), x).toContain("privacy page is missing");
  });
  it("one that does not say sandbox and test money", () => {
    expect(why(good.replace("Purser runs in a sandbox with test money only: no real payments are made.", ""))).toContain("sandbox with test money only");
  });
  it.each([
    ["Purser is live for finance teams.", "not live"],
    ["Purser is a licensed payment company.", "holds no licence"],
    ["Purser heeft een vergunning.", "holds no licence"],
    ["You get bank-grade security.", "No record shows that kind of security"],
    ["The software is SOC 2 certified.", "no outside audit"],
    ["Your payments are guaranteed.", "guarantees nothing"],
    ["Many companies like yours are our customers.", "no customers yet"],
    ["Purser is trusted by finance teams.", "no customers yet"],
    ["Airwallex endorsed the product.", "No partner endorses"],
    ["It moves real money.", "no real money"],
    ["You would work with the best tool there is.", "first, the best or the only"],
    ["You will save hours.", "No record shows a saving"],
  ])("the unsupported claim: %s", (line, reason) => {
    expect(why(`${good}\n\n${line}`)).toContain(reason);
  });
  it("any sentence about Purser that is not on the list, however harmless, and lets the list through", () => {
    expect(why(`${good}\n\nWe connect to every ERP.`)).toContain("No record in the list backs this sentence");
    expect(why(`${good}\n\nThe software reads your mailbox.`)).toContain("No record in the list backs this sentence");
    expect(why(`${good}\n\nDid you know Purser reads every invoice in a second?`)).toContain("No record in the list backs this sentence");
    expect(why(`${good}\n\nShall we speak on Tuesday?`)).toBe("");
    expect(why(`${good}\n\nPurser refuses an invoice that is already paid, and holds a changed bank account until a person has confirmed it.`)).toBe("");
  });
  it("a figure from nowhere, and keeps one from their own page, a day, a time and a call's length", () => {
    expect(why(`${good}\n\nCould 40 hours a month be right?`)).toContain('"40" is a figure');
    expect(why(`${good}\n\nCould 80% be right?`)).toContain('"80%" is a figure');
    expect(why(`${good}\n\nAre thousands of invoices a year right?`)).toContain('"thousands" is a figure');
    // "14" is part of their "140", not their figure.
    expect(why(`${good}\n\nDo you have 14 suppliers?`)).toContain('"14" is a figure');
    expect(why(`${good}\n\nWith 140 suppliers you will know the work.`)).toBe("");
    expect(why(`${good}\n\nWould Tuesday 13 January at 10:30 suit you, for 20 minutes?`)).toBe("");
  });
  it("a link elsewhere, a subject that looks like an answer, and a message too long", () => {
    expect(why(`${good}\n\nhttps://bit.ly/abc`)).toContain("Only links to purseragent.com");
    expect(why(`${good}\n\nhttps://purseragent.com.evil.example/try`)).toContain("Only links to purseragent.com");
    expect(why(good, ctx(), "Re: your invoices")).toContain("look like an answer");
    expect(why(`${good}\n\n${"Dear all. ".repeat(200)}`)).toContain("Too long");
  });
  it("does not hold the company's own quoted words against it, but does hold words only dressed as a quote", () => {
    const known = "The leading supplier of pumps, live since 1998.";
    const m = firstMessage({ company: "Pomp BV", host: SITE, facts: [{ ...facts[0]!, quote: known }], opening: null, contact, sender, lang: "en" });
    expect(textRefusals(m.subject, m.text, ctx("en", { known }))).toEqual([]);
    expect(wordRefusals('They say "Purser is live".', { known }).length).toBeGreaterThan(0);
  });
});

describe("whom Purser may write to", () => {
  const no = (over: Partial<Contact>) => contactRefusals({ ...contact, ...over }, SITE).map((r) => r.why).join(" | ");
  it("a first e-mail to a B.V. only with the page and the words with which it asks for offers", () => {
    // A plain info@ address, published on its own site, is no consent; nor is an empty quote or the address itself.
    for (const quote of [undefined, "", "   ", "\u200b"]) expect(no({ quote }), JSON.stringify(quote)).toContain("needs consent, also to a B.V.");
    for (const quote of [`info@${SITE}`, "Contact: info@molenaar.example", "Offerte", "We make pumps for 40 countries.",
      // Words about offers that ask for none: a refusal, their own offer to a customer, a customer's request.
      "Acquisitie wordt niet op prijs gesteld. Stuur geen voorstel.", "Please do not send us proposals.", "Vraag een offerte aan", "Mail ons voor een offerte", "Request a quote", "We send you a proposal within a day.", "Wij sturen u een aanbieding."]) {
      expect(no({ quote }), quote).toContain("do not ask for offers");
    }
    for (const quote of [contact.quote!, "Suppliers can send their proposal to sales@.", "Stuur uw aanbieding naar inkoop@", "Offers from suppliers are welcome."]) expect(no({ quote }), quote).toBe("");
    // The trade register holds no such words, whatever is typed as the quote.
    expect(no({ found: "kvk", found_where: "" })).toContain("trade register");
    expect(no({ found_where: "" })).toContain("Never guess an address");
  });
  it("refuses words that turn offers away, and a shop's own offers", () => {
    for (const quote of ["Unsolicited offers sent to this address are deleted", "Aanbiedingen per mail worden verwijderd", "Acquisitie ongewenst, mail ons", "Send us your proposal and it goes straight to spam.", "Gratis offerte via e-mail", "Email us: quotes within 24 hours",
      "Send us your details to receive a quote", "Welkom bij onze aanbiedingen", `Mail info@${SITE} for our special offers`, "Stuur ons een mail voor uw offerte", "Stuur ons uw offerteaanvraag", "Send us your quote request", "We e-mail your quote within a day.",
      `Stuur uw offerte ondertekend terug naar info@${SITE}.`, `Mail uw getekende offerte naar info@${SITE}`, "Send your signed quote back to info@ to confirm your order", "Mail your offer code to info@", "Submit your proposal for a guest lecture", "Mail je offerte wensen", "Offers by e-mail are rarely welcome", "Aanbiedingen zijn nimmer welkom",
      "Offers can be sent by post only", "Stuur uw aanbieding uitsluitend per post", "Offertes kunnen alleen per post worden ingediend", "Send quotes to your customers in one click",
      `Stuur uw geaccepteerde offerte naar info@${SITE}`, `Mail your accepted quote to info@${SITE}`, "Aanbiedingen zijn welkom per telefoon", "Offers are welcome by phone", "Aanbiedingen zijn welkom via het leveranciersportaal", "Submit your tender via TenderNed", "Aanbiedingen zijn beperkt welkom"]) {
      expect(no({ quote }), quote).toContain("do not ask for offers");
    }
    for (const quote of [`Wij ontvangen graag aanbiedingen. Mail ze naar info@${SITE}`, "Offertes voor uw diensten kunt u mailen naar info@", "We welcome proposals from suppliers.", "Proposals can be sent to purchasing@", "Aanbiedingen van leveranciers zijn welkom.",
      `Leveranciers kunnen hun offerte sturen naar inkoop@${SITE}`, `U kunt uw aanbieding mailen naar info@${SITE}`, `Please send proposals to info@${SITE}`, "Send your proposal to our purchasing team."]) expect(no({ quote }), quote).toBe("");
  });

  it("refuses an e-mail address on the LinkedIn channel: that is an e-mail without the consent it needs", () => {
    expect(no({ quote: undefined, channel: "linkedin" })).toContain("That is an e-mail address");
    expect(no({ quote: undefined, channel: "linkedin", address: `Info <info@${SITE}>`, found: "invited", found_where: "asked at the fair, 3 December" })).toContain("That is an e-mail address");
  });

  it("refuses one written with words for the sign, too", () => {
    for (const address of ["info (at) molenaar.example", "info [at] molenaar.example", "info at molenaar.example", "info @ molenaar.example"]) expect(no({ quote: undefined, channel: "linkedin", address }), address).toContain("That is an e-mail address");
    // However it is written: other brackets, no spaces, the signs of another keyboard, "dot" and "punt".
    for (const address of ["info(a)molenaar.example", "info (a) molenaar.example", "info[a]molenaar.example", "info{at}molenaar.example", "info<at>molenaar.example", "info(apenstaartje)molenaar.example", "info apenstaartje molenaar.example",
      "info\uFF20molenaar.example", "info\uFE6Bmolenaar.example", "info at molenaar dot example", "info (at) molenaar (dot) example", "info at molenaar punt example", "info @ molenaar [.] example", "INFO(A)MOLENAAR.EXAMPLE"])
      expect(no({ quote: undefined, channel: "linkedin", address }), address).toContain("That is an e-mail address");
    for (const address of ["the CFO of Molenaar (a B.V.)", "A. de Vries at Molenaar B.V.", "head of finance at Molenaar", "linkedin.example/in/a-de-vries"]) expect(no({ quote: undefined, channel: "linkedin", address, found: "linkedin", found_where: "" }), address).toBe("");
    expect(no({ quote: undefined, channel: "linkedin", address: "the CFO at Molenaar", found: "linkedin", found_where: "" })).toBe("");
  });

  it("takes no row of signs as the proof that they invited contact", () => {
    expect(no({ found: "invited", found_where: "-----" })).toContain("when and how");
  });

  it("asks for no such words where they invited contact, or by LinkedIn", () => {
    expect(no({ quote: undefined, found: "invited", found_where: "asked at the fair, 3 December" })).toBe("");
    expect(no({ quote: undefined, channel: "linkedin", address: "the CFO", found: "linkedin", found_where: "" })).toBe("");
  });
  it("refuses a call to a sole trader without consent, whatever their page says; a legal person may be called", () => {
    const call = { channel: "phone", address: "+31 20 000 0000" } as const;
    expect(no({ ...call, legal_form: "person" })).toContain("call them only with their consent");
    expect(no({ ...call, legal_form: "unknown" })).toContain("KvK register");
    expect(no({ ...call, legal_form: "person", found: "invited", found_where: "x" })).toContain("when and how");
    expect(no({ ...call, legal_form: "person", found: "invited", found_where: "asked on the form, 3 December" })).toBe("");
    expect(no({ ...call, quote: undefined })).toBe("");
    expect(no({ ...call, address: "their office" })).toContain("not a phone number");
  });
  it("one contact at least", () => {
    expect(contactRefusals(null, SITE)).toHaveLength(1);
  });
  it("never a person's address without an invitation", () => {
    for (const address of [`jan@${SITE}`, `j.molenaar@${SITE}`, "not-a-person@gmail.com", "info@gmail.com"]) expect(no({ address }), address).toContain("a person's own address");
    expect(isGeneralMailbox(`sales@${SITE}`)).toBe(true);
  });
  it("never an eenmanszaak, vof or maatschap without an invitation, by e-mail or LinkedIn", () => {
    expect(no({ legal_form: "person" })).toContain("counts as a person");
    expect(no({ legal_form: "person", channel: "linkedin", address: "the owner", found: "linkedin", found_where: "" })).toContain("connection request by hand");
  });
  it("either of them once they invited contact, with when and how written down", () => {
    const invited = { address: `jan@${SITE}`, legal_form: "person", found: "invited", found_where: "asked at the fair in Utrecht, 3 December" } as const;
    expect(no(invited)).toBe("");
    expect(no({ ...invited, found_where: "yes" })).toContain("when and how");
  });
  it("not before the legal form is looked up, and never at an address without its page (a guess)", () => {
    expect(no({ legal_form: "unknown" })).toContain("KvK register");
    expect(no({ found_where: "" })).toContain("Never guess an address");
    expect(no({ found_where: "https://some-list.example/molenaar" })).toContain("Never guess an address");
    expect(no({ found: "linkedin" })).toContain("not one the company published");
    expect(no({ address: "info" })).toContain("not an e-mail address");
  });
});

describe("when Purser may write", () => {
  const DAY = 86_400_000, t0 = Date.parse("2026-12-21T09:00:00Z"), open = { stopped: false, replied: false };
  it("a follow-up a week later, two at most, never after an answer or a stop", () => {
    expect(timeRefusals("first", [], open, t0)).toEqual([]);
    expect(timeRefusals("followup1", [t0], open, t0 + 3 * DAY)[0]!.why).toContain("2026-12-28");
    expect(timeRefusals("followup1", [t0], open, t0 + FOLLOW_UP_DAYS * DAY)).toEqual([]);
    expect(timeRefusals("followup2", [t0, t0 + 7 * DAY], open, t0 + 14 * DAY)).toEqual([]);
    expect(timeRefusals("followup2", [t0, t0 + 7 * DAY, t0 + 14 * DAY], open, t0 + 90 * DAY)[0]!.why).toContain("Two follow-ups");
    expect(timeRefusals("followup1", [t0], { stopped: false, replied: true }, t0 + 30 * DAY)[0]!.rule).toBe("Don't 4");
    expect(timeRefusals("first", [], { stopped: true, replied: false }, t0)[0]!.rule).toBe("Do 4");
  });
});

describe("an answer that asks to stop", () => {
  it.each(["stop", "STOP!", "Please stop.", "Hi,\nstop with these mails", "Unsubscribe", "Please remove us from your list", "Don't contact me again", "We are not interested.", "Geen interesse", "Graag uitschrijven", "Verwijder mijn gegevens", "Stop, thanks", "Remove my address please", "Graag geen e-mails meer"])("%s", (a) => expect(asksToStop(a)).toBe(true));
  it.each(["Tell me more.", "Stop by our office on Tuesday!", "Interessant, bel me morgen.", `Sounds good\n> ${stopLine("en")}`, `Prima.\n${stopLine("nl")}`, "", "Can you remove our test invoice from last week?", "How do I remove my old passkey?", "Stop button works well, we tried it yesterday.", "We kregen geen e-mail toen de factuur werd vastgehouden", "Ik kreeg geen berichten op mijn telefoon.", "Verwijder onze testfactuur maar"])("not: %s", (a) => expect(asksToStop(a)).toBe(false));
});
