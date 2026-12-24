// The legal pages (21 Dec 2026, src/redesign/legal.ts): /legal, /subprocessors, /retention and /incidents are public and
// built from their compliance records; /terms and /dpa answer 404, stay out of the sitemap and are linked from nowhere
// until the site's Worker has PURSER_LEGAL_ENTITY (src/lib/legalEntity.ts), and then fill the entity in. The entity
// here is made up: no real name, number or address is in the repository.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRY_FULL_PATH } from "../src/lib/tryRedirect.js";
import { buildPages } from "../src/relay/assets.js";
import { notFoundResponse, pageResponse, type Pages } from "../worker/src/core.js";
import { INDEXABLE_PATHS, LEGAL_GATED_PATHS, SITEMAP_URLS, SITEMAP_XML, canonicalUrl, sitemapXml } from "../src/lib/siteIndex.js";
import { LEGAL_ROUTES, VAT_ID_REFUSAL, fillLegal, legalEntityProblem, legalRegion, parseLegalEntity } from "../src/lib/legalEntity.js";
import {
  BREACH_REGISTER_DOC, CLOUD_RETENTION_DOC, DPA_DOC, NO_BREACH_LINE, TERMS_DOC, TRANSFER_WORDS, breachEntries, cloudRetentionRows, docControl,
  incidentsPage, retentionPage, subprocessorRows, subprocessorsPage, termsPage,
} from "../src/redesign/legal.js";
import { cells, mdInline } from "../src/redesign/legalMarkdown.js";
import { periodWords, RETENTION } from "../src/compliance/retention.js";
import { REGISTER_FILE, type Register } from "../src/compliance/thirdParties.js";

const BASE = "https://purseragent.com";
const pages = buildPages() as unknown as Pages;
/** A made-up entity, as the owner would set it (worker/README.md). */
const ENTITY = { legal_name: "Example B.V.", trade_name: "Purser", legal_form: "eenmanszaak", kvk: "12345678", email: "legal@example.com", address: { street: "Voorbeeldstraat 1", postal_code: "1234 AB", city: "Voorbeeld", country: "Netherlands" } };
const VAR = JSON.stringify(ENTITY);
const get = (path: string, legalEntity: string | null = null) => pageResponse(new Request(`${BASE}${path}`), pages, { legalEntity });
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const PUBLIC = LEGAL_ROUTES.filter((r) => !r.gated).map((r) => r.path);

describe("PURSER_LEGAL_ENTITY", () => {
  it("parses only the exact shape, and fails closed on anything else", () => {
    expect(parseLegalEntity(VAR)?.kvk).toBe("12345678");
    const { address: _a, ...noAddress } = ENTITY;
    expect(parseLegalEntity(JSON.stringify(noAddress))?.legal_name).toBe("Example B.V.");
    for (const bad of [undefined, null, "", "  ", "not json", "{}", "[]", JSON.stringify({ ...ENTITY, kvk: "1234567" }), JSON.stringify({ ...ENTITY, kvk: "123456789" }),
      JSON.stringify({ ...ENTITY, email: "nope" }), JSON.stringify({ ...ENTITY, legal_name: "<script>x</script>" }), JSON.stringify({ ...ENTITY, extra: 1 }),
      JSON.stringify({ ...ENTITY, legal_form: "" }), JSON.stringify({ ...ENTITY, legal_name: "A\nB" })]) {
      expect(parseLegalEntity(bad), String(bad)).toBeNull();
    }
  });

  it("fills a page's regions, escaped, and leaves a page as built without an entity", () => {
    const html = `<p>${legalRegion("company", "none yet")}</p><footer>${legalRegion("footer")}</footer>`;
    expect(fillLegal(html, null)).toBe(html);
    const filled = fillLegal(html, parseLegalEntity(VAR));
    expect(filled).toBe('<p>Example B.V., KvK 12345678</p><footer><span class="fimprint">Example B.V. · KvK 12345678</span></footer>');
  });
});

describe("the VAT id (btw-id), optional", () => {
  // Made up: nine zeros and a serial, no one's number.
  const VAT = "NL000000000B01", withVat = (vat_id: unknown) => JSON.stringify({ ...ENTITY, vat_id });
  it("refuses everything that is not NL, nine digits, B and two digits, and says never to use the tax number", () => {
    // The tax number (omzetbelastingnummer) is the same digits without NL.
    for (const bad of ["000000000B01", "NL000000000", "NL00000000B01", "NL0000000000B01", "NL000000000B1", "NL000000000B011", "nl000000000b01", "NL 000000000 B01", "NL000000000B01\n", " NL000000000B01", "BE0000000000", "", null, 1]) {
      // The id alone is refused: a slip in it never switches the agreements off, and with them that a pilot accepts the terms.
      expect(parseLegalEntity(withVat(bad)), String(bad)).toEqual(ENTITY);
      const why = legalEntityProblem(withVat(bad));
      expect(why, String(bad)).toContain(VAT_ID_REFUSAL);
      // The refusal goes to a log: it never repeats the value, which may hold a citizen service number.
      expect(why).not.toContain("000000000");
    }
    expect(VAT_ID_REFUSAL).toMatch(/never .*tax number/i);
    expect(parseLegalEntity(JSON.stringify({ ...ENTITY, kvk: "1", vat_id: "x" }))).toBeNull();
  });
  it("says nothing is wrong of a good entity or an unset one, and names no value of a bad one", () => {
    for (const ok of [undefined, null, "", "  ", VAR, withVat(VAT)]) expect(legalEntityProblem(ok), String(ok)).toBeNull();
    expect(legalEntityProblem("not json")).toMatch(/not JSON/);
    expect(legalEntityProblem(JSON.stringify({ ...ENTITY, kvk: "1234567" }))).toMatch(/kvk/);
    expect(legalEntityProblem(JSON.stringify({ ...ENTITY, kvk: "1234567" }))).not.toMatch(/1234567/);
    expect(legalEntityProblem(JSON.stringify({ ...ENTITY, "a-secret-key-name": 1 }))).not.toMatch(/a-secret/);
  });
  it("is shown on /legal and in the footer of every binding page when set, and nowhere without it", async () => {
    expect(await get("/legal", withVat(VAT))!.text()).toContain(`<div><dt>VAT number</dt><dd>${VAT}</dd></div>`);
    for (const p of LEGAL_GATED_PATHS) {
      const footer = (html: string) => html.slice(html.indexOf('<footer class="foot">'));
      expect(footer(await get(p, withVat(VAT))!.text()), p).toContain(`${p.startsWith("/nl/") ? "Btw-id" : "VAT"} ${VAT}`);
      expect(footer(await get(p, VAR)!.text()), p).not.toMatch(/Btw-id|fvat/);
    }
    expect(await get("/legal", VAR)!.text()).not.toContain("VAT number");
    expect(await get("/home", withVat(VAT))!.text()).not.toContain(VAT);
  });
});

describe("the always-public legal pages", () => {
  it("answer 200 with a CSP, are indexable with their canonical address, and are in the sitemap", () => {
    for (const p of PUBLIC) {
      const res = get(p)!;
      expect(res.status, p).toBe(200);
      expect(res.headers.get("content-security-policy"), p).toMatch(/^default-src 'none'/);
      expect(res.headers.get("x-robots-tag"), p).toBeNull();
      expect(res.headers.get("link")?.split(", ")[0], p).toBe(`<${canonicalUrl(p)}>; rel="canonical"`);
      expect(INDEXABLE_PATHS, p).toContain(p);
      expect(SITEMAP_URLS, p).toContain(`${BASE}${p}`);
    }
  });

  it("carry a title, a meta description, no inline style attribute and no cookie", () => {
    for (const p of PUBLIC) {
      const res = get(p)!;
      expect(res.headers.get("set-cookie"), p).toBeNull();
    }
    for (const [k, v] of Object.entries(pages.legal!)) {
      expect(v.page, k).toMatch(/<title>[^<]+ · Purser<\/title>|<title>[^<]+<\/title>/);
      expect(v.page, k).toMatch(/<meta name="description" content="[^"]{40,}">/);
      expect(v.page, k).not.toMatch(/\sstyle="/);
    }
  });

  it("link only to pages the site serves, and never to /terms or /dpa while they are not live", () => {
    for (const p of PUBLIC) {
      const html = pages.legal![LEGAL_ROUTES.find((r) => r.path === p)!.key]!.page;
      for (const m of html.matchAll(/href="(\/[^"#]*)/g)) {
        if (m[1] === TRY_FULL_PATH) continue;
        const res = get(m[1]!);
        // 21 Dec 2026: /try/full is Purser Cloud's page, passed on by the site's Worker (test/relay-worker-entry.test.ts); the header's button is /pilot, which the site answers or sends to /business's form.
        const want = m[1] === "/pilot" && res?.status === 301 ? 301 : 200;
        expect({ p, href: m[1], status: res?.status }).toEqual({ p, href: m[1], status: want });
      }
      for (const g of LEGAL_GATED_PATHS) expect(html, p).not.toContain(`href="${g}"`);
    }
  });
});

describe("/subprocessors, from the third-party register", () => {
  const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8")) as Register;
  it("names every recipient of the record of processing, with where and the Chapter V position, stamped with the register's date", () => {
    const html = subprocessorsPage(register), t = text(html), rows = subprocessorRows(register);
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) {
      expect(html).toContain(`id="sp-${r.id}"`);
      expect(t).toContain(r.where);
      expect(t).toContain(TRANSFER_WORDS[r.transfer]);
    }
    expect(t).toContain("22 December 2026"); // register.as_of
    expect(register.as_of).toBe("2026-12-22");
    expect(t).toMatch(/No data processing agreement that Purser signed with any of them is recorded yet/);
    // A recorded mechanism is said with where it comes from, never as Purser's own contract; the rest say that none is recorded.
    expect(t).toMatch(/Recorded from its own terms: EU standard contractual clauses/);
    expect(t).toMatch(/For Anthropic, Cloudflare, Resend, Twilio the transfer basis that their own standard terms name is recorded/);
    expect(t).toMatch(/not a lawyer's opinion/);
  });
  it("follows the register: a provider added there appears on the page", () => {
    const anthropic = register.providers.find((p) => p.id === "anthropic")!;
    const changed = { ...register, providers: register.providers.map((p) => p.id === "anthropic" ? { ...anthropic, location: "Somewhere recorded" } : p) };
    expect(text(subprocessorsPage(changed))).toContain("Somewhere recorded");
  });
});

describe("/retention, from the retention records", () => {
  it("shows every row of Purser Cloud's table and every period of the runner's ledger", () => {
    const t = text(retentionPage());
    const md = readFileSync(CLOUD_RETENTION_DOC, "utf8");
    const rows = cloudRetentionRows(md);
    expect(rows.length).toBeGreaterThan(8);
    for (const [cat, , kept] of rows) {
      expect(t).toContain(text(mdInline(cat!, CLOUD_RETENTION_DOC)).trim());
      expect(t).toContain(text(mdInline(kept!, CLOUD_RETENTION_DOC)).trim());
    }
    for (const r of RETENTION) { expect(t).toContain(r.kind); expect(t).toContain(periodWords(r.keep)); }
  });
  it("refuses to build when the record no longer gives the grace period it shows", () => {
    const md = readFileSync(CLOUD_RETENTION_DOC, "utf8").replace("**30 days** later (the grace period)", "**60 days** later (the grace period)");
    expect(() => retentionPage(md)).toThrow(/grace period/);
  });
});

describe("/incidents, from the incident response and the breach register", () => {
  it("says who is told and how fast, as the record does, and DORA's limits from its record", () => {
    const t = text(incidentsPage());
    for (const w of ["within 48 hours", "Autoriteit Persoonsgegevens within 72 hours", "GDPR Art. 34", "GDPR Art. 33(5)", "DORA Arts. 18 and 19", "Initial notification", "SEV-1 critical"]) expect(t).toContain(w);
  });
  it("shows the register as it is: no entry while it is empty, and never one it does not hold", () => {
    const br = readFileSync(BREACH_REGISTER_DOC, "utf8");
    expect(breachEntries(br).rows).toEqual([]);
    const t = text(incidentsPage());
    expect(t).toContain(NO_BREACH_LINE);
    expect(t).not.toMatch(/BR-\d{4}-\d{3}/);
    // An entry in the register appears on the page, and the empty line goes.
    const withOne = br.replace("| *none yet* | | | | | | | | | |", "| BR-2027-001 | processor | 2027-01-01 | test | test | none | unlikely | none | none | open |");
    const t2 = text(incidentsPage(undefined, withOne));
    expect(t2).toContain("BR-2027-001");
    expect(t2).not.toContain(NO_BREACH_LINE);
  });
  it("refuses to build when the record no longer says 48 hours", () => {
    const ir = readFileSync("docs/compliance/incident-response.md", "utf8").replace("within **48 hours** of becoming aware of the breach", "within **96 hours** of becoming aware of the breach");
    expect(() => incidentsPage(ir)).toThrow(/48 hours/);
  });
});

describe("/terms and /dpa, gated on a legal entity", () => {
  it("answer 404 without PURSER_LEGAL_ENTITY (or with a malformed one), and are in no sitemap, footer or index", async () => {
    for (const v of [null, "", "{\"legal_name\":\"x\"}"]) {
      for (const p of LEGAL_GATED_PATHS) {
        expect(get(p, v), `${p} ${v}`).toBeNull();
        expect(notFoundResponse(pages, { legalEntity: v }).status).toBe(404);
      }
      const xml = await get("/sitemap.xml", v)!.text();
      expect(xml).toBe(SITEMAP_XML);
      for (const p of LEGAL_GATED_PATHS) expect(xml).not.toContain(`${BASE}${p}<`);
      for (const p of ["/legal", "/privacy", "/home"]) {
        const html = await get(p, v)!.text();
        expect(html, p).not.toMatch(/href="\/(terms|dpa)"/);
        expect(html, p).not.toContain("fimprint");
        expect(html, p).not.toContain("KvK 12345678");
      }
    }
  });

  it("are served, indexed and in the sitemap with an entity, which they fill in (never its address)", async () => {
    for (const p of LEGAL_GATED_PATHS) {
      const res = get(p, VAR)!;
      expect(res.status, p).toBe(200);
      expect(res.headers.get("x-robots-tag"), p).toBeNull();
      expect(res.headers.get("link")?.split(", ")[0], p).toBe(`<${canonicalUrl(p)}>; rel="canonical"`);
      const t = text(await res.text());
      // The agreements name Purser; the service level statement names no party.
      if (["/terms", "/dpa", "/pilot-agreement"].includes(p)) expect(t, p).toContain("Example B.V., trading as Purser (eenmanszaak), registered with the Dutch Chamber of Commerce (KvK) under number 12345678");
      if (["/nl/voorwaarden", "/nl/verwerkersovereenkomst", "/nl/pilotovereenkomst"].includes(p)) expect(t, p).toContain("Example B.V., handelend onder de naam Purser (eenmanszaak), ingeschreven in het Handelsregister van de Kamer van Koophandel onder nummer 12345678");
      expect(t, p).not.toContain("Voorbeeldstraat");
      expect(t, p).toMatch(p.startsWith("/nl/") ? /Versie \S+/ : /Version \S+/);
      expect(t, p).toMatch(p.startsWith("/nl/") ? /Beoordeeld door een advocaat Nee/ : /Reviewed by counsel No/);
    }
    const xml = await get("/sitemap.xml", VAR)!.text();
    expect(xml).toBe(sitemapXml(true));
    for (const p of LEGAL_GATED_PATHS) expect(xml).toContain(`<loc>${BASE}${p}</loc>`);
    // The index links them and shows the imprint; every footer shows the imprint line; no address anywhere.
    const legal = await get("/legal", VAR)!.text();
    for (const p of LEGAL_GATED_PATHS) expect(legal).toContain(`href="${p}"`);
    expect(text(legal)).toContain("Who runs Purser");
    expect(text(legal)).toContain("KvK number 12345678");
    expect(legal).toContain("mailto:legal@example.com");
    for (const p of ["/home", "/privacy", "/legal", "/security"]) {
      const html = await get(p, VAR)!.text();
      expect(html, p).toContain('<span class="fimprint">Example B.V. · KvK 12345678</span>');
      expect(html, p).toContain('<a class="flink" href="/terms">Terms of service</a>');
      expect(html, p).not.toContain("Voorbeeldstraat");
    }
    expect(text(await get("/privacy", VAR)!.text())).toContain("Purser: Example B.V., trading as Purser (eenmanszaak)");
    expect(await notFoundResponse(pages, { legalEntity: VAR }).text()).toContain("fimprint");
  });

  it("keep each template's document control, its counsel status included, and show its version and date", () => {
    for (const doc of [TERMS_DOC, DPA_DOC]) {
      const md = readFileSync(doc, "utf8");
      const ctl = docControl(md);
      expect(ctl.counsel, doc).toBe("No");
      expect(md, doc).toMatch(/not reviewed by counsel/);
    }
    const t = text(termsPage());
    const ctl = docControl(readFileSync(TERMS_DOC, "utf8"));
    expect(t).toContain(`Version ${ctl.version}`);
    expect(t).toContain(`Dated ${ctl.written}`);
    // The lawyer's notes stay in the template, not on the page.
    expect(t).not.toMatch(/Lawyer:/);
    expect(text(pages.legal!.dpa!.page)).not.toMatch(/Blank today|no company behind Purser yet/);
  });
});

describe("the Markdown reader", () => {
  it("escapes words and resolves links to this site or the repository", () => {
    expect(mdInline("a <b> & **c** `d<e>` [x](../retention.md#y)", "docs/compliance/templates/dpa.md")).toBe('a &lt;b&gt; &amp; <strong>c</strong> <code>d&lt;e&gt;</code> <a class="pf" href="https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/compliance/retention.md#y" target="_blank" rel="noopener">x ↗</a>');
    expect(cells("| a | b \\| c |")).toEqual(["a", "b | c"]);
  });
});

// 21 Dec 2026 (the owner): role addresses on the company's domain (privacy@, security@) in place of a personal one.
describe("published contact addresses", () => {
  it("no page the site builds carries an @outlook.com address, with or without /try/sign or a legal entity", async () => {
    for (const built of [pages, buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv) as unknown as Pages]) expect(JSON.stringify(built)).not.toMatch(/@outlook\.com/i);
    for (const p of [...INDEXABLE_PATHS.filter((x) => x !== "/try"), ...LEGAL_GATED_PATHS, "/.well-known/security.txt"]) {
      const res = pageResponse(new Request(`${BASE}${p}`), pages, { legalEntity: VAR });
      if (res) expect({ p, outlook: /@outlook\.com/i.test(await res.text()) }).toEqual({ p, outlook: false });
    }
  });

  it("names security@ on /incidents and in security.txt, and privacy@ on /privacy", async () => {
    expect(await get("/incidents")!.text()).toContain('href="mailto:security@purseragent.com"');
    expect(await get("/.well-known/security.txt")!.text()).toContain("Contact: mailto:security@purseragent.com");
    expect(await get("/privacy")!.text()).toContain('href="mailto:privacy@purseragent.com"');
  });
});
