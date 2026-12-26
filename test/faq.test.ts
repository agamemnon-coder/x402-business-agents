// The one file of questions (src/lib/faq.ts): every answer opens with yes, no or not yet, stays short, says nothing we may
// not say, and rests on a line that stands in our code, a record or a published text (test/fixtures/faq-proof.ts). /faq
// and /nl/faq show exactly those words, tell search engines no others, and the portal and Ask Purser read the same file.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { FAQ_JS, HELP_PATHS, helpResponse } from "../cloud/src/consoleFaq.js";
import { plainAnswer } from "../cloud/src/ask/plain.js";
import { FAQ, FAQ_GROUPS, FAQ_SCREEN_DEFAULT, FAQ_SCREENS, answerText, ASK_ORDER, type FaqLang } from "../src/lib/faq.js";
import { INDEXABLE_PATHS, sitemapXml } from "../src/lib/siteIndex.js";
import { REPO_BLOB } from "../src/redesign/metalStory.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { FAQ_PROOF } from "./fixtures/faq-proof.js";

const LANGS: FaqLang[] = ["en", "nl"];
const onPage = FAQ.filter((f) => f.group), byId = (id: string) => FAQ.find((f) => f.id === id)!;
const sentences = (s: string) => s.split(/(?<=[.?!])\s+(?=[A-ZÉ])/).filter(Boolean).length;
const all = FAQ.flatMap((f) => LANGS.map((l) => [`${f.id} ${l}`, f.q[l], answerText(f, l), f.check[l]] as const));

describe("the answers", () => {
  it("open with yes, no or not yet, and stay short: the answer, then at most three sentences", () => {
    expect(onPage.length).toBeGreaterThanOrEqual(35); expect(onPage.length).toBeLessThanOrEqual(42);
    for (const f of onPage) for (const l of LANGS) {
      expect(f.a[l][0], `${f.id} ${l}`).toMatch(l === "en" ? /^(Yes|No|Not yet)\b/ : /^(Ja|Nee|Nog niet)(?![a-z])/);
      expect(sentences(f.a[l][1]), `${f.id} ${l}: ${f.a[l][1]}`).toBeLessThanOrEqual(3);
      expect(answerText(f, l).length, `${f.id} ${l}`).toBeLessThan(560);
      expect(f.q[l], f.id).toMatch(/\?$/);
    }
    // Yes in one language is yes in the other.
    const says = (s: string) => (/^(Not yet|Nog niet)/.test(s) ? "not yet" : /^(Yes|Ja)/.test(s) ? "yes" : "no");
    for (const f of onPage) expect(says(f.a.en[0]), f.id).toBe(says(f.a.nl[0]));
  });

  it("never use a word we may not use, or a dash for a comma", () => {
    for (const [id, ...texts] of all) for (const s of texts) expect(s, id).not.toMatch(/\bpartners?\b|certified|gecertificeerd|quantum|end-to-end|bank-grade|military|100%|[—–]/i);
  });

  it("each rest on a line that stands in our code, a record or a published text", () => {
    expect(Object.keys(FAQ_PROOF).sort()).toEqual(FAQ.map((f) => f.id).sort());
    for (const [id, lines] of Object.entries(FAQ_PROOF)) for (const [file, line] of lines) expect(readFileSync(file, "utf8").includes(line), `${id}: ${file} no longer says "${line}"`).toBe(true);
  });

  it("their numbers are the records' own", () => {
    const status = /20 items; Done (\d+), Done \(not exercised\) (\d+), Partly (\d+), Open (\d+)/.exec(readFileSync("docs/go-live.md", "utf8"))!.slice(1).map(Number);
    for (const l of LANGS) {
      expect(answerText(byId("money"), l)).toMatch(new RegExp(`\\b${status.reduce((a, b) => a + b)}\\b.*\\b${status[0]! + status[1]!}\\b`));
      const [cases, vat] = [35, 0.686];
      expect(answerText(byId("vat"), l)).toMatch(new RegExp(`\\b${Math.round(cases * vat)} (of|van) ${cases}\\b`));
    }
  });

  it("each say where to check it: a page of this site, the portal, or a file that is here", () => {
    for (const f of FAQ) {
      const u = f.check.url;
      if (u.startsWith(REPO_BLOB)) expect(existsSync(u.slice(REPO_BLOB.length)), u).toBe(true);
      else if (u.startsWith("https://purseragent.com/")) { const p = u.slice("https://purseragent.com".length); expect(p === "/try" || INDEXABLE_PATHS.includes(p), u).toBe(true); }
      else expect(u).toMatch(/^https:\/\/app\.purseragent\.com\/#\/[a-z-]+$/);
      // A question on the public page never sends a visitor to a page behind a sign-in.
      if (f.group) expect(u, f.id).not.toMatch(/^https:\/\/app\./);
    }
  });
});

describe("one file, three readers", () => {
  it("what a sceptic asks first is answered, in both languages, and never as a promise", () => {
    // What if Purser stops, who pays when an agent errs, a lost phone, our money, the price, where the data is, training.
    for (const id of ["gone", "refund", "lost", "touch", "cost", "abroad", "train"]) expect(byId(id)?.group, id).toBeTruthy();
    expect(byId("refund").q.en).toMatch(/agent makes a mistake/); expect(byId("refund").q.nl).toMatch(/agent zich vergist/);
    expect(byId("abroad").q.en).toMatch(/^Where is our data/); expect(byId("abroad").q.nl).toMatch(/^Waar staan onze gegevens/);
    for (const s of ["Can Purser take our money?", "Does Purser hold our money?", "Kan Purser bij mijn geld?", "Kan Purser geld van mijn rekening halen?"]) expect(byId("touch").ask!.test(s), s).toBe(true);
    // The question as the page writes it, and as people ask it of an account.
    for (const s of [byId("touch").q.en, byId("touch").q.nl, "Can Purser access our bank account?", "Can Purser withdraw from my account?", "Can you take money from my bank account?", "Kan Purser aan mijn rekening komen?", "Kan Purser bij onze bankrekening?", "Kunnen jullie iets van onze rekening afschrijven?"]) expect(plainAnswer(s)?.id, s).toBe("touch");
    // In Dutch a "rekening" is a bill as well: a "No" about their account is no answer to these.
    for (const s of ["Kan Purser aan de rekening zien of hij klopt?", "Kan Purser een rekening uit mijn mail halen?", "Kunnen jullie de rekening in de boeken opnemen?", "Kan Purser bij de rekening een pdf bewaren?", "Will you move the money to my supplier?"]) expect(plainAnswer(s)?.id, s).not.toBe("touch");
    // Nor to a payment that has to wait, or to what stands on an invoice.
    for (const s of ["Can you hold the money until Friday?", "Can you take our bank account off this invoice?"]) expect(plainAnswer(s)?.id, s).not.toBe("touch");
    for (const s of [byId("refund").q.en, byId("refund").q.nl, "Betalen jullie ons terug als het misgaat?"]) expect(plainAnswer(s)?.id, s).toBe("refund");
    // Paying an invoice is another question.
    for (const s of ["Can Purser pay my invoice?", "Can you move money to a supplier?", "Kan Purser de rekening betalen?"]) expect(byId("touch").ask!.test(s), s).toBe(false);
  });
  it("a question typed over from the page gets its own answer in Ask Purser, in its own language", () => {
    for (const f of FAQ) if (f.ask) for (const lang of ["en", "nl"] as const) for (const q of [f.q[lang], f.q[lang].toLowerCase().replace(/[?.,]/g, "")]) expect(plainAnswer(q), q).toMatchObject({ id: f.id, lang, text: answerText(f, lang) });
  });
  it("every id is an address of its own, and every list names questions that exist", () => {
    const ids = FAQ.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length); for (const g of FAQ_GROUPS) expect(onPage.some((f) => f.group === g.id), g.id).toBe(true);
    for (const id of [...ASK_ORDER, ...FAQ_SCREEN_DEFAULT, ...Object.values(FAQ_SCREENS).flat()]) expect(ids, id).toContain(id);
    for (const [s, q] of Object.entries(FAQ_SCREENS)) { expect(q.length, s).toBeGreaterThanOrEqual(2); expect(q.length, s).toBeLessThanOrEqual(3); }
  });
});

const pages = buildPages() as unknown as Pages;
const get = (path: string) => pageResponse(new Request(`https://purseragent.com${path}`), pages)!;
const un = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe.each([["en", "/faq"], ["nl", "/nl/faq"]] as const)("the page in %s", (lang, path) => {
  it("answers 200 under a CSP of hashes, is in the sitemap, and names the other language", async () => {
    const res = get(path); expect(res.status).toBe(200);
    const csp = res.headers.get("content-security-policy") ?? "", html = await res.text();
    expect(csp).toMatch(/script-src 'sha256-/); expect(csp).not.toMatch(/unsafe-inline|connect-src/);
    expect(html).toContain(`<html lang="${lang}"`); expect(html).not.toMatch(/ style="/);
    expect(html).toContain(`hreflang="en" href="https://purseragent.com/faq"`); expect(html).toContain(`hreflang="nl" href="https://purseragent.com/nl/faq"`);
    expect(sitemapXml()).toContain(`<loc>https://purseragent.com${path}</loc>`);
  });

  it("shows every question and answer, each at its own address, with one h1 and a heading per question", async () => {
    const html = await get(path).text(), main = html.slice(html.indexOf("<main"), html.indexOf("</main>")), words = un(main);
    expect(main.match(/<h1/g)).toHaveLength(1); expect(main.match(/<h3/g)).toHaveLength(onPage.length);
    for (const f of onPage) {
      expect(main.split(`id="${f.id}"`), f.id).toHaveLength(2); expect(main).toContain(`href="#${f.id}"`);
      expect(words).toContain(f.q[lang]); for (const part of f.a[lang]) expect(words, f.id).toContain(part);
    }
    // The hard ones stand open, before anything else.
    expect(main.match(/<details>/g)).toHaveLength(FAQ.filter((f) => f.group && f.group !== "hard").length); expect(main.indexOf("<details")).toBeGreaterThan(main.indexOf('id="for-cfo"'));
  });

  it("tells search engines only what a visitor reads here", async () => {
    const html = await get(path).text(), graph = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as Record<string, unknown>[];
    const ld = graph.find((n) => n["@type"] === "FAQPage") as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    const words = un(html.slice(html.indexOf("<main"), html.indexOf("</main>")));
    expect(ld.mainEntity).toHaveLength(onPage.length);
    ld.mainEntity.forEach((m, i) => { expect(words).toContain(m.name); expect(m.acceptedAnswer.text).toBe(answerText(onPage[i]!, lang)); });
  });
});

describe("the portal's \"?\": its answers come when it is used", () => {
  const page = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "" });
  it("the portal's page carries no answer, only the two addresses", () => {
    for (const id of new Set([...FAQ_SCREEN_DEFAULT, ...Object.values(FAQ_SCREENS).flat()])) for (const lang of ["en", "nl"] as const)
      expect(page.includes(JSON.stringify(answerText(FAQ.find((f) => f.id === id)!, lang)).slice(1, -1)), `${id} ${lang}`).toBe(false);
    expect(FAQ_JS.length).toBeLessThan(5_000);
    for (const p of HELP_PATHS) expect(page).toContain(`${p}?v=`);
  });
  it("each language's file has every page's questions, word for word from the one source, and only safe addresses", async () => {
    for (const lang of ["en", "nl"] as const) {
      const at = new RegExp(`/assets/help-${lang}\\.json\\?v=[0-9a-f]{12}`).exec(page)![0], res = helpResponse(new URL(at, "https://app.example"))!;
      expect(res.headers.get("cache-control")).toContain("immutable");
      const d = (await res.json()) as { q: Record<string, string[]>; at: Record<string, string[]>; rest: string[] };
      expect(d.at).toEqual(FAQ_SCREENS); expect(d.rest).toEqual(FAQ_SCREEN_DEFAULT);
      for (const id of [...d.rest, ...Object.values(d.at).flat()]) {
        const f = FAQ.find((x) => x.id === id)!;
        expect(d.q[id]!.slice(0, 2)).toEqual([f.q[lang], answerText(f, lang)]);
        expect(d.q[id]![3]).toMatch(/^(#\/|https:\/\/)/);
      }
    }
  });
  it("a page from before an update still gets the words, not kept; any other path is not Help's", () => {
    expect(helpResponse(new URL("https://app.example/assets/help-en.json?v=old"))!.headers.get("cache-control")).toBe("no-cache");
    expect(helpResponse(new URL("https://app.example/assets/help-de.json"))).toBeNull();
    expect(helpResponse(new URL("https://app.example/assets/constructor"))).toBeNull();
  });
});
