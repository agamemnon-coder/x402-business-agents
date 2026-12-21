// The contract set (21 Dec 2026, docs/compliance/templates/README.md): general terms, the DPA, the pilot agreement and
// the service levels in English and Dutch, served only with PURSER_LEGAL_ENTITY; the acceptable use policy, the
// responsible disclosure policy, the cookie statement and the subprocessor change log public always. The shared
// settings are one module (src/lib/legalSettings.ts). Once the terms are live, the pilot form shows an unticked box and
// the desk refuses a request without it (Art. 6:234 BW), storing the version, the hash of the accepted set and the time.
// Templates, not legal advice: every one still says "Reviewed by counsel: No". The entity here is made up.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { INDEXABLE_PATHS, LEGAL_GATED_PATHS, SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { CONSENT_WORDS, LEGAL_ROUTES, TERMS_FIELD, consentHtml, fillLegal, legalRouteFor, parseLegalEntity } from "../src/lib/legalEntity.js";
import { LEGAL_SETTINGS, PREVAILING_WORDS, SETTING_TEXT, fillSettings, placeholders } from "../src/lib/legalSettings.js";
import { ACCEPTED_KEYS, LEGAL_DOCS, acceptedText, counselOpen, docControl, legalDocPage, legalTermsStamp, templateBody } from "../src/redesign/legal.js";
import { INCIDENT_FACTS } from "../src/redesign/legal.js";
import { FOOTER_COLUMNS } from "../src/ui/footerNav.js";
import { BUSINESS_PAGE } from "../src/servers/dashboard.js";
import { PILOT_JS, PILOT_TERMS_TICK } from "../src/redesign/business.js";
import { PilotDesk } from "../worker/src/pilotDesk.js";
import { PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_TERMS_CHANGED, PILOT_TERMS_REQUIRED, checkPilotRequest } from "../src/business/pilotRequest.js";
import { FLOW_COOKIE, FLOW_TTL_MS, IDENTITY_COOKIE, IDENTITY_TTL_MS } from "../worker/src/pilotSignin.js";
import { INBOX_SESSION_COOKIE, INBOX_SESSION_MS } from "../worker/src/inboxSession.js";
import { RELAY_COOKIE, TRY_MARK_COOKIE } from "../src/redesign/privacy.js";

const BASE = "https://purseragent.com";
const pages = buildPages() as unknown as Pages;
const ENTITY = { legal_name: "Example B.V.", trade_name: "Purser", legal_form: "eenmanszaak", kvk: "12345678", email: "legal@example.com" };
const VAR = JSON.stringify(ENTITY);
const get = (path: string, legalEntity: string | null = null) => pageResponse(new Request(`${BASE}${path}`), pages, { legalEntity });
const text = (html: string) => html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const read = (f: string) => readFileSync(f, "utf8");
const T = "docs/compliance/templates/";
const STAMP = legalTermsStamp();

describe("the shared settings", () => {
  it("are what the templates' README says, one row per placeholder", () => {
    const readme = read(`${T}README.md`);
    const rows = readme.slice(readme.indexOf("## Settings")).split("\n").filter((l) => l.startsWith("| ") && l.includes("`{{")).map((l) => l.split("|").map((c) => c.trim()));
    expect(rows.map((r) => r[2]!.replace(/`|\{|\}/g, "")).sort()).toEqual(Object.keys(SETTING_TEXT).sort());
    const value = (key: string) => rows.find((r) => r[2] === `\`{{${key}}}\``)![3]!;
    expect(value("prevailing_language")).toBe(LEGAL_SETTINGS.prevailingLanguage);
    expect(value("forum")).toBe("Rechtbank Rotterdam");
    expect(LEGAL_SETTINGS.forum.nl).toBe("de Rechtbank Rotterdam");
    for (const k of ["change_notice", "subprocessor_notice", "audit_notice", "termination_notice", "force_majeure", "claim_period", "confidentiality", "dsr_forward"]) expect(value(k), k).toBe(SETTING_TEXT[k]!("en"));
    expect(value("liability_cap")).toContain(`EUR ${LEGAL_SETTINGS.liabilityMinimumEur}`);
    for (const r of rows) expect(r[4], r[1]).toBe("open");
  });

  it("are the only placeholders the templates use, and an unknown one is an error, never left in a page", () => {
    for (const d of LEGAL_DOCS) for (const p of placeholders(read(d.doc).slice(read(d.doc).indexOf(`\n## ${d.from}`)))) expect(SETTING_TEXT, `${d.doc}: ${p}`).toHaveProperty(p);
    expect(() => fillSettings("a {{no_such_setting}} b", "en")).toThrow(/no setting "no_such_setting"/);
    for (const d of LEGAL_DOCS) expect(acceptedText(d.key), d.doc).not.toMatch(/\{\{/);
  });

  it("write the language clause from the one setting, in each language", () => {
    expect(LEGAL_SETTINGS.prevailingLanguage).toBe("nl-for-dutch-customers");
    expect(text(legalDocPage("terms"))).toContain(PREVAILING_WORDS["nl-for-dutch-customers"].en);
    expect(text(legalDocPage("voorwaarden"))).toContain(PREVAILING_WORDS["nl-for-dutch-customers"].nl);
    expect(fillSettings("{{prevailing_language}}", "en")).toContain("Dutch text prevails");
  });
});

describe("every template", () => {
  it("says it is not reviewed by counsel, on GitHub and on its page, and keeps the notes for counsel off the page", () => {
    for (const d of LEGAL_DOCS) {
      const md = read(d.doc);
      expect(docControl(md).counsel, d.doc).toBe("No");
      const html = legalDocPage(d.key), t = text(html);
      expect(t, d.doc).toMatch(/Reviewed by counsel No|Beoordeeld door een advocaat Nee/);
      expect(t, d.doc).not.toMatch(/Counsel: open|Lawyer:/);
      const open = counselOpen(md.slice(md.indexOf(`\n## ${d.from}`), md.indexOf("\n## See also")));
      if (open) expect(t, d.doc).toMatch(new RegExp(`(Open points for counsel|Open punten voor de advocaat) ${open}\\b`));
      expect(templateBody(md, d.from), d.doc).not.toMatch(/Counsel: open/);
    }
    // Refuses to build a page whose template stops saying so.
    const md = read(`${T}acceptable-use.md`).replace("| 21 June 2027 | No |", "| 21 June 2027 | Yes |");
    expect(() => legalDocPage("acceptableUse", md)).toThrow(/counsel/);
  });

  it("comes in English and Dutch, each page linking its pair, the Dutch ones in Dutch", () => {
    for (const r of LEGAL_ROUTES.filter((x) => x.pair)) {
      const pair = LEGAL_ROUTES.find((x) => x.path === r.pair)!;
      expect(pair.pair, r.path).toBe(r.path);
      expect(pair.gated, r.path).toBe(r.gated);
      const html = legalDocPage(r.key);
      expect(html, r.path).toContain(`href="${r.pair}"`);
      expect(html.startsWith("<!doctype html>\n<html lang=\"" + r.lang + "\""), r.path).toBe(true);
    }
  });

  it("makes every relative link absolute, so a page two levels down (/nl/...) loads its assets and links", () => {
    const html = legalDocPage("voorwaarden");
    expect(html).not.toMatch(/(href|src)="(?!https?:|#|\/|data:|mailto:)/);
  });
});

describe("where each page is served", () => {
  it("publishes the policies always: 200, indexed, in the sitemap, linked from every footer and /legal", async () => {
    for (const p of ["/acceptable-use", "/responsible-disclosure", "/cookies", "/subprocessor-changes", "/nl/aanvaardbaar-gebruik", "/nl/kwetsbaarheid-melden", "/nl/cookies"]) {
      const res = get(p)!;
      expect(res.status, p).toBe(200);
      expect(res.headers.get("x-robots-tag"), p).toBeNull();
      expect(INDEXABLE_PATHS, p).toContain(p);
      expect(SITEMAP_URLS, p).toContain(`${BASE}${p}`);
    }
    const legalLinks = FOOTER_COLUMNS.find((c) => c.id === "legal")!.links.map(([h]) => h);
    for (const p of ["/acceptable-use", "/responsible-disclosure", "/cookies"]) expect(legalLinks).toContain(p);
    const index = await get("/legal")!.text();
    for (const p of ["/acceptable-use", "/responsible-disclosure", "/cookies", "/subprocessor-changes", "/nl/aanvaardbaar-gebruik", "/nl/kwetsbaarheid-melden", "/nl/cookies"]) expect(index, p).toContain(`href="${p}"`);
  });

  it("serves the agreements only with the entity: 404 and unlisted without it, 200 with it", async () => {
    expect(LEGAL_GATED_PATHS).toEqual(["/terms", "/dpa", "/pilot-agreement", "/service-levels", "/nl/voorwaarden", "/nl/verwerkersovereenkomst", "/nl/pilotovereenkomst", "/nl/serviceniveau"]);
    for (const p of LEGAL_GATED_PATHS) {
      expect(get(p), p).toBeNull();
      expect(legalRouteFor(p, false), p).toBeNull();
      expect(INDEXABLE_PATHS, p).not.toContain(p);
      expect(get(p, VAR)!.status, p).toBe(200);
    }
    const home = await get("/home", VAR)!.text();
    for (const p of ["/terms", "/dpa", "/pilot-agreement", "/service-levels", "/nl/voorwaarden"]) expect(home, p).toContain(`href="${p}"`);
    const legal = await get("/legal", VAR)!.text();
    for (const p of LEGAL_GATED_PATHS) expect(legal, p).toContain(`href="${p}"`);
  });

  it("links a public page's mention of an agreement to the file on GitHub while the agreements are not live", () => {
    for (const r of LEGAL_ROUTES.filter((x) => !x.gated)) {
      const html = pages.legal![r.key]!.page;
      for (const g of LEGAL_GATED_PATHS) expect(html, `${r.path} → ${g}`).not.toContain(`href="${g}"`);
    }
  });
});

describe("what the templates say, against the records", () => {
  it("the DPA and the verwerkersovereenkomst give the incident record's 48 hours and the subprocessor notice", () => {
    expect(INCIDENT_FACTS.processorHours).toContain("48 hours");
    expect(read(`${T}dpa.md`)).toContain("**within 48 hours**");
    expect(read(`${T}verwerkersovereenkomst.md`)).toContain("**binnen 48 uur**");
    for (const k of ["dpa", "verwerkersovereenkomst", "subprocessorChanges"]) expect(read(LEGAL_DOCS.find((d) => d.key === k)!.doc), k).toContain("{{subprocessor_notice}}");
    expect(text(legalDocPage("dpa"))).toContain("30 days before adding or replacing one");
    expect(text(legalDocPage("verwerkersovereenkomst"))).toContain("30 dagen van tevoren in voordat hij er een toevoegt of vervangt");
  });

  it("the terms and the pilot agreement give the pilot's real limits: 30 days, 100 invoices, then read-only", async () => {
    const { PILOT_WINDOW } = await import("../cloud/src/pilotWindow.js");
    expect(PILOT_WINDOW).toEqual({ days: 30, invoices: 100 });
    for (const k of ["terms", "pilotAgreement"]) {
      const t = text(legalDocPage(k));
      expect(t, k).toContain("30 days");
      expect(t, k).toContain("100 of");
      expect(t, k).toMatch(/stays readable/);
    }
    expect(text(legalDocPage("voorwaarden"))).toContain("100 van uw eigen facturen");
  });

  it("the terms carry the protections asked for: not a bank, CFO's passkey, liability cap without intent, Dutch law, B2B only", () => {
    const t = text(legalDocPage("terms"));
    for (const w of ["Purser is not a bank, a payment institution or an electronic money institution", "The agents only propose", "passkey signature over the exact terms",
      "AI output is advice", "intent or deliberate recklessness", "Dutch law applies", "the District Court of Rotterdam", "not for consumers", "Force majeure", "Suspension", "Test money only"]) expect(t, w).toContain(w);
    const nl = text(legalDocPage("voorwaarden"));
    for (const w of ["Purser is geen bank, geen betaalinstelling en geen elektronischgeldinstelling", "opzet of bewuste roekeloosheid", "Nederlands recht", "de Rechtbank Rotterdam", "niet voor consumenten", "Overmacht"]) expect(nl, w).toContain(w);
  });

  it("the cookie statement names exactly the cookies the code sets, with their lifetimes", () => {
    const md = read(`${T}cookie-statement.md`);
    const named = [...md.matchAll(/^\| `(__Host-[^`]+)` \|/gm)].map((m) => m[1]);
    expect(named.sort()).toEqual([FLOW_COOKIE, IDENTITY_COOKIE, RELAY_COOKIE, INBOX_SESSION_COOKIE, TRY_MARK_COOKIE].sort());
    const row = (c: string) => md.split("\n").find((l) => l.startsWith(`| \`${c}\``))!;
    expect(row(FLOW_COOKIE)).toContain(`${FLOW_TTL_MS / 60_000} minutes`);
    expect(row(IDENTITY_COOKIE)).toContain(`${IDENTITY_TTL_MS / 60_000} minutes`);
    expect(row(INBOX_SESSION_COOKIE)).toContain(`${INBOX_SESSION_MS / 3600_000} hours`);
    expect(row(RELAY_COOKIE)).toContain("12 hours");
    expect(row(TRY_MARK_COOKIE)).toContain("3 hours");
    const nl = read(`${T}cookieverklaring.md`);
    expect([...nl.matchAll(/^\| `(__Host-[^`]+)` \|/gm)].map((m) => m[1]).sort()).toEqual(named.sort());
  });

  it("the change log holds no invented entry", () => {
    const md = read(`${T}subprocessor-changes.md`);
    expect(md).toContain("| *none yet* | | | |");
    expect(text(legalDocPage("subprocessorChanges"))).toContain("No change has been announced");
  });
});

describe("accepting the terms (Art. 6:234 BW)", () => {
  it("stamps the accepted set: the terms' version and the SHA-256 of each text as its page shows it, and of the list", () => {
    expect(STAMP.version).toBe(docControl(read(`${T}terms-of-service.md`)).version);
    expect(STAMP.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(STAMP.docs.map((d) => d.path)).toEqual(["/terms", "/nl/voorwaarden", "/acceptable-use", "/nl/aanvaardbaar-gebruik"]);
    expect(ACCEPTED_KEYS).toHaveLength(4);
    expect(legalTermsStamp()).toEqual(STAMP);
    // One word changed in the terms changes the hash; a note for counsel does not (it is not on the page).
    const changed = legalTermsStamp((doc) => doc.endsWith("terms-of-service.md") ? read(doc).replace("Purser does not give legal", "Purser does not give any legal") : read(doc));
    expect(changed.sha256).not.toBe(STAMP.sha256);
    const noted = legalTermsStamp((doc) => doc.endsWith("terms-of-service.md") ? read(doc).replace("*Counsel: open. Check against Art. 6:248 lid 2 BW", "*Counsel: open. Please check against Art. 6:248 lid 2 BW") : read(doc));
    expect(noted.sha256).toBe(STAMP.sha256);
    expect(pages.legalTerms).toEqual(STAMP);
    expect(text(legalDocPage("terms"))).toContain(STAMP.sha256);
  });

  it("while the terms are not live, the pilot form is as it was: no box, and the script sends no acceptance", async () => {
    for (const v of [null, "", "{\"legal_name\":\"x\"}"]) {
      const html = await get("/business", v)!.text();
      expect(html, String(v)).not.toContain(`name="${TERMS_FIELD}"`);
      expect(html, String(v)).toContain("<!--purser:legal:consent--><!--/purser:legal:consent-->");
    }
    expect(BUSINESS_PAGE).not.toContain(`name="${TERMS_FIELD}"`);
  });

  it("once live, the form shows an unticked, required box linking the full texts, carrying the set's hash, before the button", async () => {
    const html = await get("/business", VAR)!.text();
    const box = consentHtml(STAMP);
    expect(html).toContain(box);
    expect(box).toContain(`<input type="checkbox" name="${TERMS_FIELD}" value="${STAMP.sha256}" required>`);
    expect(box).not.toMatch(/\bchecked\b/);
    for (const href of ["/terms", "/acceptable-use", "/nl/voorwaarden"]) expect(box).toContain(`href="${href}" target="_blank" rel="noopener"`);
    expect(text(box)).toContain(`${CONSENT_WORDS.accept} ${CONSENT_WORDS.terms} (version ${STAMP.version}) and ${CONSENT_WORDS.aup}`);
    const form = html.slice(html.indexOf('<form class="bzf-g" id="pilot-form"'), html.indexOf("</form>"));
    expect(form.indexOf(box)).toBeGreaterThan(0);
    expect(form.indexOf(box)).toBeLessThan(form.indexOf('type="submit"'));
    // The CSP still holds: no inline style attribute, no new script.
    expect(box).not.toMatch(/\sstyle=|<script/);
    expect(fillLegal("<!--purser:legal:consent--><!--/purser:legal:consent-->", parseLegalEntity(VAR))).toBe("");
  });

  it("the form's script sends the box's hash when ticked, an empty value when not, and asks for the tick after a sign-in", async () => {
    const run = async (ticked: boolean) => {
      const els: Record<string, { value: string; checked?: boolean }> = { name: { value: "Ada Jansen" }, email: { value: "ada@northwind.example" }, idempotency_key: { value: "" }, website: { value: "" }, [TERMS_FIELD]: { value: STAMP.sha256, checked: ticked } };
      const listeners: Record<string, ((e: { preventDefault(): void }) => void)[]> = {};
      const form = { elements: { namedItem: (n: string) => els[n] ?? null }, querySelector: () => ({ disabled: false }), classList: { add: () => undefined }, reportValidity: () => true,
        addEventListener: (t: string, f: (e: { preventDefault(): void }) => void) => { (listeners[t] ??= []).push(f); }, setAttribute: () => undefined };
      const sent: string[] = [];
      const sandbox: Record<string, unknown> = {
        document: { getElementById: (id: string) => ({ "pilot-form": form, "pilot-status": { textContent: "", className: "", hidden: true } } as Record<string, unknown>)[id] ?? null },
        String, JSON, Array, Uint8Array, TextEncoder, setTimeout, crypto: { subtle: globalThis.crypto.subtle, getRandomValues: (a: Uint8Array) => a },
        fetch: (url: string, init: { body: string }) => { if (url === PILOT_REQUEST_PATH) sent.push(init.body); return Promise.resolve({ ok: true, json: async () => ({ challenge: null }) }); },
      };
      sandbox.globalThis = sandbox;
      runInNewContext(PILOT_JS, sandbox);
      for (const f of listeners.submit ?? []) f({ preventDefault: () => undefined });
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      return JSON.parse(sent[0]!) as Record<string, unknown>;
    };
    expect((await run(true))[TERMS_FIELD]).toBe(STAMP.sha256);
    expect((await run(false))[TERMS_FIELD]).toBe("");
    expect(PILOT_JS).toContain(JSON.stringify(PILOT_TERMS_TICK));
  });

  it("the request's strict check takes the acceptance field, and nothing else new", () => {
    expect(checkPilotRequest({ name: "Ada", email: "ada@northwind.example", [TERMS_FIELD]: STAMP.sha256 }).ok).toBe(true);
    expect(checkPilotRequest({ name: "Ada", email: "ada@northwind.example", [TERMS_FIELD]: "x".repeat(129) }).ok).toBe(false);
    expect(checkPilotRequest({ name: "Ada", email: "ada@northwind.example", terms: "yes" }).ok).toBe(false);
  });
});

describe("the pilot desk and the terms", () => {
  const T0 = new Date("2026-12-21T09:00:00Z");
  const world = (terms: typeof STAMP | null) => {
    const db = new Database(":memory:");
    const d = new PilotDesk(sqlOver(db), { adminToken: "relay-token-for-tests", now: () => T0, notify: null, log: () => undefined, terms });
    return { d, db };
  };
  let ip = 0;
  const post = (d: PilotDesk, body: Record<string, unknown>) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `203.0.113.${++ip}` }, body: JSON.stringify(body) }));
  const form = (d: PilotDesk, body: Record<string, string>) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: BASE, "cf-connecting-ip": `203.0.113.${++ip}` }, body: new URLSearchParams(body).toString() }));
  const count = (db: Database.Database, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const GOOD = { name: "Ada Jansen", email: "ada@northwind.example" };

  it("refuses a request without the box ticked once the terms are live, and stores nothing", async () => {
    const { d, db } = world(STAMP);
    for (const body of [GOOD, { ...GOOD, [TERMS_FIELD]: "" }]) {
      const res = await post(d, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: PILOT_TERMS_REQUIRED, code: "terms" });
    }
    // Without script, a plain form post without the box is refused as well.
    const plain = await form(d, GOOD);
    expect(plain.status).toBe(400);
    expect(await plain.text()).toContain("please accept the terms of service");
    expect(count(db, "pilot_requests")).toBe(0);
    expect(count(db, "pilot_terms")).toBe(0);
  });

  it("refuses an acceptance of other terms (an old page, a made-up hash): reload and accept again", async () => {
    const { d, db } = world(STAMP);
    const res = await post(d, { ...GOOD, [TERMS_FIELD]: "0".repeat(64) });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: PILOT_TERMS_CHANGED, code: "terms_changed" });
    expect(count(db, "pilot_requests")).toBe(0);
  });

  it("stores an accepted request with the version, the set's hash and the time, nothing more, and shows them to the owner", async () => {
    const { d, db } = world(STAMP);
    const res = await post(d, { ...GOOD, [TERMS_FIELD]: STAMP.sha256 });
    expect(res.status).toBe(201);
    const ref = ((await res.json()) as { reference: string }).reference;
    expect(db.prepare("SELECT * FROM pilot_terms").all()).toEqual([{ ref, version: STAMP.version, sha256: STAMP.sha256, at: T0.getTime() }]);
    const plain = await form(d, { name: "Bo Smit", email: "bo@northwind.example", [TERMS_FIELD]: STAMP.sha256 });
    expect(plain.status).toBe(201);
    expect(count(db, "pilot_terms")).toBe(2);
    const list = (await (await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { authorization: "Bearer relay-token-for-tests", "cf-connecting-ip": "192.0.2.9" } }))).json()) as { requests: { reference: string; terms_accepted?: unknown }[] };
    expect(list.requests.find((r) => r.reference === ref)!.terms_accepted).toEqual({ version: STAMP.version, sha256: STAMP.sha256, at: T0.toISOString() });
  });

  it("while the terms are not live, asks for nothing and stores no acceptance, whatever the request sends", async () => {
    const { d, db } = world(null);
    expect((await post(d, GOOD)).status).toBe(201);
    expect((await post(d, { name: "Bo Smit", email: "bo@northwind.example", [TERMS_FIELD]: STAMP.sha256 })).status).toBe(201);
    expect(count(db, "pilot_requests")).toBe(2);
    expect(count(db, "pilot_terms")).toBe(0);
  });

  it("deletes an acceptance with its request", async () => {
    const { d, db } = world(STAMP);
    await post(d, { ...GOOD, [TERMS_FIELD]: STAMP.sha256 });
    db.prepare("DELETE FROM pilot_requests").run();
    d.prune();
    expect(count(db, "pilot_terms")).toBe(0);
  });
});
