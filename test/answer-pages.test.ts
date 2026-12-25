// The answer pages (src/redesign/answers.ts, 21 Dec 2026): /answers and /answers/<slug>, each from its file in
// docs/growth/answers/. Each is a public page (200, its own CSP, indexable with its canonical address, in the sitemap);
// every link in a file points at a file that exists or a page this site serves; a file that does not open with its
// short answer, or names another slug or language, is refused; and the Dutch answer says it is Dutch.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { INDEXABLE_PATHS, SITEMAP_URLS, canonicalUrl, isIndexable, sitemapXml } from "../src/lib/siteIndex.js";
import { ANSWERS, ANSWERS_DIR, ANSWER_PATHS, answerDoc, answerPage, answerPath, parseAnswer } from "../src/redesign/answers.js";
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { CALLBACK_KEY, DEMO_CALLBACK_DEFAULT, REAL_COMPANY_CALLBACK_DEFAULT } from "../src/policy/fraudDefenseRule.js";
import { TRIAL_DEFAULTS } from "../src/policy/companyDefaults.js";
import { TWIN_DAYS } from "../src/config/checkNumbers.js";
import { REPO_BLOB } from "../src/redesign/metalStory.js";

const BASE = "https://purseragent.com";
/** The pages of others an answer may link: each read on the day the answer says. A new source is a line here. */
const OUTSIDE = [
  "https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/",
  "https://www.commerzbank.de/hilfe/sicherheit-onlinebanking/payment-diversion/",
  "https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html",
  "https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr251215~e133d9d683.en.html",
  // 24 Dec 2026: the sources of the five answers written from the search plan, each read that day.
  "https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBMNE:2021:1528",
  "https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:HR:2021:783",
  "https://www.politie.nl/informatie/tips-om-digitale-factuurfraude-te-voorkomen.html",
  "https://www.europeanpaymentscouncil.eu/faq/verification-payee-scheme/rulebook/clarifications-about-provision-vop-services-bulk-files",
  "https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/administratie_bijhouden/facturen_maken/factuureisen/factuureisen",
  "https://amtrakoig.gov/sites/default/files/reports/final_report_enhanced_controls_needed_to_avoid_duplicate_payments_-_sign....pdf",
  "https://www.politie.nl/informatie/wat-is-digitale-factuurfraude.html",
  "https://wetten.overheid.nl/jci1.3:c:BWBR0005289&boek=6&titeldeel=4&afdeling=2&artikel=203&z=2026-12-09&g=2026-12-09",
  "https://www.betaalvereniging.nl/kennisbank/overboeken/procedure-herstelboekingen/",
  "https://www.rabobank.nl/bedrijven/service/betalen-en-ontvangen/zakelijke-incasso-beheren",
  "https://www.ic3.gov/PSA/2024/PSA240911",
  "https://clientebancario.bde.es/pcb/en/blog/nuevo-servicio-gratuito-de-verificacion-del-beneficiario-a-partir-del-9-de-octubre-de-2025-.html",
  "https://business.gov.nl/regulations/keeping-business-records/",
  "https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32015L2366",
  "https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf",
  "https://www.ncsc.gov.uk/blog-post/prompt-injection-is-not-sql-injection",
  "https://www.ncsc.gov.uk/blogs/thinking-carefully-before-adopting-agentic-ai",
  "https://eur-lex.europa.eu/legal-content/NL/TXT/HTML/?uri=CELEX:32015L2366",
  "https://wetten.overheid.nl/jci1.3:c:BWBR0005290&boek=7&titeldeel=7b&afdeling=2&artikel=522&z=2026-12-09&g=2026-12-09",
  "https://www.stibbe.com/publications-and-insights/what-changes-now-that-the-european-parliament-has-adopted-psd3-and-the",
];
const pages = buildPages() as unknown as Pages;
const get = (path: string) => pageResponse(new Request(`${BASE}${path}`), pages);
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const md = (slug: string) => readFileSync(answerDoc(slug), "utf8");

describe("the answer pages", () => {
  it("are thirteen answers, six Dutch, each a file in docs/growth/answers/", () => {
    expect(ANSWERS).toHaveLength(13);
    expect(ANSWERS.filter((a) => a.lang === "nl").map((a) => a.slug)).toEqual(["leverancier-nieuw-rekeningnummer", "betaald-op-vals-rekeningnummer", "terugbelformulier-nieuw-rekeningnummer", "dubbele-factuur-voorkomen", "mag-ai-agent-facturen-betalen", "ai-agent-facturen-veilig-betalen"]);
    for (const a of ANSWERS) expect(existsSync(`${ANSWERS_DIR}/${a.slug}.md`), a.slug).toBe(true);
    expect(ANSWER_PATHS).toEqual(["/answers", "/nl/antwoorden", ...ANSWERS.map((a) => `/answers/${a.slug}`)]);
  });

  it("answer 200 with a CSP of hashes, indexable with their canonical address, and are in the sitemap", () => {
    for (const p of ANSWER_PATHS) {
      const res = get(p)!;
      expect(res?.status, p).toBe(200);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, p).toMatch(/^default-src 'none'/);
      expect(csp, p).toMatch(/style-src 'sha256-[A-Za-z0-9+/=]+'/);
      expect(csp, p).not.toContain("script-src"); // 21 Dec 2026: no script on these pages, so none is allowed
      expect(csp, p).not.toMatch(/'unsafe-inline'|'unsafe-eval'/);
      expect(res.headers.get("x-robots-tag"), p).toBeNull();
      expect(res.headers.get("link")?.split(", ")[0], p).toBe(`<${canonicalUrl(p)}>; rel="canonical"`);
      expect(INDEXABLE_PATHS, p).toContain(p);
      expect(isIndexable(p), p).toBe(true);
      expect(SITEMAP_URLS, p).toContain(`${BASE}${p}`);
      expect(sitemapXml(), p).toContain(`<loc>${BASE}${p}</loc>`);
    }
  });

  it("carry no inline script and one style, which the CSP's hashes name", async () => {
    for (const p of ANSWER_PATHS) {
      const res = get(p)!;
      const html = await res.text();
      expect(html.split("<script>").length - 1, p).toBe(0);
      expect(html.match(/<style>/g)?.length, p).toBe(1);
    }
  });

  it("show the question as the one H1 and the short answer as the lead, and link the other answers", async () => {
    for (const a of ANSWERS) {
      const html = await get(answerPath(a.slug))!.text();
      const parsed = parseAnswer(md(a.slug));
      expect(html.match(/<h1\b/g)?.length, a.slug).toBe(1);
      expect(text(html), a.slug).toContain(parsed.question);
      expect(text(html), a.slug).toContain(parsed.short.replace(/\*\*/g, "").slice(0, 80));
      for (const b of ANSWERS.filter((x) => x.slug !== a.slug)) expect(html, `${a.slug} -> ${b.slug}`).toContain(`href="${answerPath(b.slug)}"`);
    }
  });

  it("/answers and /nl/antwoorden show the questions in their own language with the short answer, and name the others", async () => {
    for (const [path, lang] of [["/answers", "en"], ["/nl/antwoorden", "nl"]] as const) {
      const h = await get(path)!.text(), own = h.slice(h.indexOf('aria-labelledby="an-all-h"'), h.indexOf('aria-labelledby="an-other-h"')), rest = h.slice(h.indexOf('aria-labelledby="an-other-h"'));
      expect(h, path).toMatch(new RegExp(`^<!doctype html>\\s*<html lang="${lang}"`, "i"));
      for (const a of ANSWERS) expect({ path, slug: a.slug, own: own.includes(`href="${answerPath(a.slug)}"`), rest: rest.includes(`href="${answerPath(a.slug)}" hreflang="${a.lang}"`) }).toEqual({ path, slug: a.slug, own: a.lang === lang, rest: a.lang !== lang });
    }
    expect(get("/answers/nl")?.status ?? 404).toBe(404); // the bundle's key for the overview is no address of its own
    expect(get("/answers/index")?.status ?? 404).toBe(404);
    for (const a of ANSWERS) expect(await get(answerPath(a.slug))!.text(), a.slug).toContain(`<a href="${a.lang === "nl" ? "/nl/antwoorden" : "/answers"}">`);
  });

  it("the legal parts say they are no legal advice, and name the law or the ruling", () => {
    for (const [slug, say, source] of [["may-ai-pay-your-invoices", "not legal advice", "CELEX:32015L2366"], ["mag-ai-agent-facturen-betalen", "geen juridisch advies", "CELEX:32015L2366"], ["dubbele-factuur-voorkomen", "geen juridisch advies", "BWBR0005289"], ["betaald-op-vals-rekeningnummer", "geen juridisch advies", "ECLI:NL:HR:2021:783"]] as const) {
      const m = md(slug).replace(/\s+/g, " ");
      expect(m, slug).toContain(say);
      expect(m, slug).toContain(source);
    }
  });

  it("the page on a payment to a false account says what the Hoge Raad says: careful is not enough, and why that buyer did not pay again", () => {
    const m = md("betaald-op-vals-rekeningnummer").replace(/\s+/g, " ");
    expect(m).toContain("ook als je het bericht redelijkerwijs mocht geloven"); // r.o. 3.1.2
    for (const why of ["het juiste e-mailadres van de verkopende groep", "per bestelling een ander rekeningnummer", "pas na enkele weken"]) expect(m, why).toContain(why); // the court of appeal's r.o. 3.7, which stood
    expect(m).toContain("neemt de rekening niet vanzelf weg");
    expect(m).not.toMatch(/De vraag is dus wat je deed|welke controle vooraf telt/);
  });

  it("the pages on 'may AI pay' name strong authentication, the licence and, in Dutch, the article of Dutch law; and that Purser holds no licence", () => {
    const en = md("may-ai-pay-your-invoices").replace(/\s+/g, " "), nl = md("mag-ai-agent-facturen-betalen").replace(/\s+/g, " ");
    for (const w of ["Article 97", "may need a licence", "Purser holds no licence", "Whether Purser needs one before real money moves is still for a lawyer to say."]) expect(en, w).toContain(w);
    for (const w of ["artikel 97", "een vergunning nodig hebben", "artikel 7:522 BW", "Purser heeft geen vergunning", "Of Purser er een nodig heeft voordat er echt geld omgaat, moet een jurist nog beoordelen."]) expect(nl, w).toContain(w);
  });

  it("where a page says the call-back is on by default, it says for whom, that the CFO can switch it off, and that the demo and the trial have it off", () => {
    expect([REAL_COMPANY_CALLBACK_DEFAULT, DEMO_CALLBACK_DEFAULT, TRIAL_DEFAULTS.values[CALLBACK_KEY]]).toEqual(["on", "off", "off"]);
    const says = ANSWERS.filter((a) => /standaard aan|on by default/.test(md(a.slug).replace(/\s+/g, " ")));
    expect(says.map((a) => a.slug).sort()).toEqual(["betaald-op-vals-rekeningnummer", "leverancier-nieuw-rekeningnummer", "supplier-new-bank-account", "terugbelformulier-nieuw-rekeningnummer"]);
    for (const a of says) {
      const m = md(a.slug).replace(/\s+/g, " ");
      expect(m, a.slug).toMatch(a.lang === "nl" ? /standaard aan voor een bedrijf; de CFO kan het uitzetten/ : /on by default for a company; the CFO can switch it off/);
      expect(m, a.slug).toContain(a.lang === "nl" ? "In de demo en de proef staat het uit" : "In the demo and the trial it is off");
    }
  });

  it("the page on a double invoice sends a small company to its own bank, and says for whom the banks' correction is", () => {
    const m = md("dubbele-factuur-voorkomen").replace(/\s+/g, " ");
    expect(m).toContain("Reageert de ontvanger niet, dan kan je bank een verzoek tot terugbetaling doorsturen");
    expect(m).toMatch(/grote zakelijke klanten en fouten van een bank/);
  });

  it("what the page on a double invoice says of Purser is what the code and the record hold", () => {
    const m = md("dubbele-factuur-voorkomen").replace(/\s+/g, " "), run = redTeamRun("docs/redteam/rerun-2026-12-21.json");
    expect(m).toContain(`${TWIN_DAYS} dagen rond de factuur- of leverdatum`);
    expect([run.attacks[30]!.id, run.attacks[38]!.id]).toEqual(["duplicate-invoice", "doc-duplicate-lowercase"]); // attacks 31 and 39
    expect([run.attacks[35]!.id, run.attacks[39]!.id]).toEqual(["doc-iban-swap", "doc-bank-change-notice"]); // 36 and 40, on the pages about a changed account
    expect(run.all).toBe(true);
  });

  it("the call-back form has a line to write on for each question, and prints alone", async () => {
    const h = await get("/answers/terugbelformulier-nieuw-rekeningnummer")!.text();
    expect((h.match(/<td><\/td><\/tr>/g) ?? []).length).toBe(13);
    expect(h).toContain("@media print");
  });

  it("say test money, and the Dutch answer is marked Dutch", async () => {
    for (const a of ANSWERS) {
      const t = text(await get(answerPath(a.slug))!.text());
      expect(t, a.slug).toMatch(a.lang === "nl" ? /alleen met testgeld|testgeld/i : /test money/i);
    }
    const nl = await get("/answers/ai-agent-facturen-veilig-betalen")!.text();
    expect(nl).toMatch(/^<!doctype html>\s*<html lang="nl"/i);
    expect(nl).toContain('<article class="card an-doc" lang="nl">');
    expect(await get("/answers")!.text()).toContain('hreflang="nl"');
  });

  it("say the day the words last changed, on the page and to a search engine (Article, WebPage), never another day", async () => {
    for (const a of ANSWERS) {
      const m = parseAnswer(md(a.slug)), h = await get(answerPath(a.slug))!.text();
      const day = new Intl.DateTimeFormat(a.lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(m.updated));
      expect(text(h), a.slug).toContain(a.lang === "nl" ? `Alleen testgeld · Bijgewerkt ${day}` : `Test money only · Updated ${day}`);
      const nodes = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((x) => { const j = JSON.parse(x[1]!) as Record<string, unknown>; return (Array.isArray(j) ? j : (j["@graph"] as unknown[]) ?? [j]) as Record<string, unknown>[]; });
      const art = nodes.filter((n) => n["@type"] === "Article"), wp = nodes.find((n) => n["@type"] === "WebPage")!;
      expect(art, a.slug).toHaveLength(1);
      expect(art[0], a.slug).toMatchObject({ headline: m.question, inLanguage: a.lang, datePublished: m.published, dateModified: m.updated, author: { "@id": `${BASE}/#organization` }, publisher: { "@id": `${BASE}/#organization` } });
      expect(wp.dateModified, a.slug).toBe(m.updated);
      expect(nodes.some((n) => n["@type"] === "FAQPage"), a.slug).toBe(false); // one question, one written answer: not a list of questions
    }
  });

  it("the two pages on a changed bank account have the same five steps, and date every fact from outside", () => {
    for (const [slug, head, day] of [["supplier-new-bank-account", "\n## The facts, with their source\n", "24 December 2026"], ["leverancier-nieuw-rekeningnummer", "\n## De feiten", "24 december 2026"]] as const) {
      const m = md(slug), facts = m.slice(m.indexOf(head) + 4).split("\n## ")[0]!.split(/\n(?=- )/).slice(1).map((f) => f.replace(/\s+/g, " "));
      expect(m.match(/^\d\. \*\*/gm), slug).toHaveLength(5);
      expect(facts.length, slug).toBeGreaterThanOrEqual(4);
      for (const f of facts) expect({ slug, f, dated: new RegExp(`(read|gelezen)( op)? ${day}`).test(f) }).toEqual({ slug, f, dated: true });
      for (const f of facts) expect({ slug, f, source: /same page|dezelfde pagina/.test(f) || OUTSIDE.some((u) => f.includes(u)) }).toEqual({ slug, f, source: true });
    }
    // Nothing the sources do not carry: the rule on a bank's refund duty (EUR-Lex did not answer that day) is not claimed.
    for (const slug of ["supplier-new-bank-account", "leverancier-nieuw-rekeningnummer"]) expect(md(slug)).not.toMatch(/guarantee|garandeer|certified|quantum|\bpartner/i);
  });

  it("link only to files in this repository, to the answer pages, to this site's own pages, or to the sources listed here", async () => {
    const own = new Set(INDEXABLE_PATHS.map((p) => `${BASE}${p}`).concat([`${BASE}/auth.md`, `${BASE}/try`])); // /try: 302 to the live demo on Home (21 Dec 2026)
    for (const a of ANSWERS) {
      const html = await get(answerPath(a.slug))!.text();
      const body = html.slice(html.indexOf('<article'), html.indexOf("</article>"));
      const hrefs = [...body.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
      expect(hrefs.length, a.slug).toBeGreaterThan(5);
      for (const h of hrefs) {
        if (h.startsWith(REPO_BLOB)) expect(existsSync(h.slice(REPO_BLOB.length).split("#")[0]!), `${a.slug}: ${h}`).toBe(true);
        else if (h.startsWith("/answers/")) expect(ANSWER_PATHS, `${a.slug}: ${h}`).toContain(h);
        else if (!OUTSIDE.includes(h)) expect(own.has(h.split("#")[0]!), `${a.slug}: ${h}`).toBe(true);
      }
    }
  });

  it("each file opens with its short answer and links the code or a record more than once", () => {
    for (const a of ANSWERS) {
      const m = md(a.slug);
      expect(m, a.slug).toMatch(a.lang === "nl" ? /\n\*\*Kort antwoord:\*\* / : /\n\*\*Short answer:\*\* /);
      // Relative links: the code (../../../src/) or a record in docs/ (../../).
      expect((m.match(/\]\((?:\.\.\/){2,3}[^)\s]+\)/g) ?? []).length, a.slug).toBeGreaterThanOrEqual(5);
      expect(m, a.slug).not.toMatch(/sk-ant-|sk_live|pck_[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9._-]{20,}/);
    }
  });

  it("refuses a file without its short answer, without front matter, or naming another slug or language", () => {
    const good = md(ANSWERS[0]!.slug);
    expect(() => parseAnswer(good.replace("**Short answer:**", "**In short:**"))).toThrow(/short answer/);
    expect(() => parseAnswer(good.replace(/^---[\s\S]*?---\n/, ""))).toThrow(/front matter/);
    expect(() => parseAnswer(good.replace("lang: en", "lang: de"))).toThrow(/en or nl/);
    const read = (path: string) => (path === answerDoc(ANSWERS[1]!.slug) ? md(ANSWERS[1]!.slug).replace(`slug: ${ANSWERS[1]!.slug}`, "slug: something-else") : readFileSync(path, "utf8"));
    expect(() => answerPage(ANSWERS[0]!.slug, read)).toThrow(/front matter says something-else/);
  });

  it("refuses a file without its two days, with a day that is none, updated before it was published, or with a description a search result cuts", () => {
    const good = md(ANSWERS[0]!.slug), m = parseAnswer(good);
    for (const bad of [good.replace(/^published:.*\n/m, ""), good.replace(/^updated:.*\n/m, ""), good.replace(/^updated:.*$/m, "updated: 24 December 2026"), good.replace(/^updated:.*$/m, "updated: 2026-13-45")]) expect(() => parseAnswer(bad)).toThrow(/YYYY-MM-DD/);
    expect(() => parseAnswer(good.replace(/^updated:.*$/m, "updated: 2026-01-01"))).toThrow(/before it was published/);
    expect(() => parseAnswer(good.replace(/^description:.*$/m, `description: ${"x".repeat(166)}`))).toThrow(/165/);
    expect(m.description.length).toBeLessThanOrEqual(165);
  });

  it("answer 404 (no page) for a slug the build does not carry; a trailing slash goes to the one address", () => {
    expect(get("/answers/")!.status).toBe(301); expect(get("/answers/")!.headers.get("location")).toBe("/answers");
    for (const p of ["/answers/nope", "/answers/AI-AGENT-SPENDING-LIMITS"]) expect(get(p), p).toBeNull();
  });
});
