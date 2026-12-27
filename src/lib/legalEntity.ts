// Who runs Purser, as the site shows it (21 Dec 2026, the owner: the business is registered with the Dutch Chamber of
// Commerce; Handelsregisterwet art. 20 and BW 3:15d ask a website to show the legal name and the KvK number, and BW
// 3:15d a geographic address too). 21 Dec 2026, the owner: no address is shown publicly. The var may carry one, but no
// page ever renders it (an open item in docs/compliance/README.md: the owner decides on a business address). The
// details come from one non-secret var of the site's Worker (worker/wrangler.jsonc since 27 Dec 2026: no address in it),
// PURSER_LEGAL_ENTITY, a JSON object (worker/README.md). Parsed with zod; anything missing, malformed or odd is "not
// set" (fail closed), and then the site shows no imprint and the agreements (LEGAL_ROUTES, gated) answer 404.
//
// The pages are built once, before the Worker knows the var, so each carries regions the Worker fills as it answers:
// `<!--purser:legal:KEY-->what shows without the var<!--/purser:legal:KEY-->`. HTML comments and text only: no style
// attribute, no script, so no page's CSP changes. Without the var the regions stay as built.

import { z } from "zod";

/** No markup, no control characters: the values go into pages as text, escaped as well. */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const TEXT = /^[^<>{}\u0000-\u001f\u007f]+$/;
const text = (max: number) => z.string().trim().min(1).max(max).regex(TEXT);

/**
 * Why a VAT id is refused. In the Netherlands the VAT identification number (btw-id) is the one a business shows; the tax
 * number (omzetbelastingnummer, the same shape without NL) is for the tax office alone, and a sole trader's holds their
 * citizen service number. The shape cannot tell every one of the two apart, so the sentence says it as well.
 */
export const VAT_ID_REFUSAL = 'vat_id must be the VAT identification number (btw-id): "NL", nine digits, "B" and two digits. Never use the tax number (omzetbelastingnummer): a sole trader\'s holds their citizen service number (BSN)';

/** PURSER_LEGAL_ENTITY's shape: the owner sets exactly these fields (trade_name may be left out). */
export const LegalEntitySchema = z.object({
  legal_name: text(120),
  trade_name: text(80).optional(),
  legal_form: text(60),
  /** A KvK number: eight digits. */
  kvk: z.string().trim().regex(/^\d{8}$/),
  /** The VAT identification number, once the owner has one to show; exact, never trimmed into shape. */
  vat_id: z.string({ error: VAT_ID_REFUSAL }).regex(/^NL\d{9}B\d{2}$/, { error: VAT_ID_REFUSAL }).optional(),
  /** Accepted, never rendered (the owner, 21 Dec 2026: no address on the site). */
  address: z.object({ street: text(120), postal_code: text(16), city: text(80), country: text(60) }).strict().optional(),
  email: z.email().max(254).regex(TEXT),
}).strict();
export type LegalEntity = z.infer<typeof LegalEntitySchema>;

/**
 * The var as the Worker has it: a JSON string. Anything that is not exactly the shape above is null; only a refused vat_id
 * is left out alone, since without an entity the agreements answer 404 and a pilot starts without accepting the terms.
 */
export function parseLegalEntity(raw: unknown): LegalEntity | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return null; }
  const r = LegalEntitySchema.safeParse(json);
  if (r.success) return r.data;
  if (typeof json !== "object" || json === null || !("vat_id" in json)) return null;
  const { vat_id: _refused, ...rest } = json;
  const without = LegalEntitySchema.safeParse(rest);
  return without.success ? without.data : null;
}

/** Why PURSER_LEGAL_ENTITY is refused, for a log line; null: it is good, or not set. Names fields, never a value of one. */
export function legalEntityProblem(raw: unknown): string | null {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return null;
  let json: unknown;
  try { json = JSON.parse(String(raw)); } catch { return "PURSER_LEGAL_ENTITY is not JSON"; }
  const r = LegalEntitySchema.safeParse(json);
  if (r.success) return null;
  const why = r.error.issues.map((i) => i.path[0] === "vat_id" ? VAT_ID_REFUSAL : i.path.length ? `${i.path.join(".")} is missing or malformed` : "it is not exactly the fields of worker/README.md");
  if (parseLegalEntity(raw)) return `PURSER_LEGAL_ENTITY is used without its VAT id, which is refused: ${VAT_ID_REFUSAL}`;
  return `PURSER_LEGAL_ENTITY is refused, so no page names who runs Purser and the agreements answer 404: ${[...new Set(why)].join("; ")}`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The regions a page may carry, and what each becomes once the entity is set. */
export const LEGAL_REGIONS = ["footer", "vat", "vatnl", "footlegal", "party", "processor", "partij", "verwerker", "imprint", "links", "controller", "company", "consent"] as const;
export type LegalRegion = typeof LEGAL_REGIONS[number];

/** A region in a page, with what it shows without the var (HTML, already escaped by the caller). */
export const legalRegion = (key: LegalRegion, fallback = "") => `<!--purser:legal:${key}-->${fallback}<!--/purser:legal:${key}-->`;

/** The entity as a party to an agreement: legal name, trade name, form, KvK number. Never the address. */
export const partyLine = (e: LegalEntity) => `${e.legal_name}${e.trade_name ? `, trading as ${e.trade_name}` : ""} (${e.legal_form}), registered with the Dutch Chamber of Commerce (KvK) under number ${e.kvk}`;

/** The entity as a party, in Dutch: naam, handelsnaam, rechtsvorm, KvK-nummer. Never the address. */
export const partijRegel = (e: LegalEntity) => `${e.legal_name}${e.trade_name ? `, handelend onder de naam ${e.trade_name}` : ""} (${e.legal_form}), ingeschreven in het Handelsregister van de Kamer van Koophandel onder nummer ${e.kvk}`;

/**
 * The legal pages and where each is served (21 Dec 2026): the records' pages and the policies always; the binding
 * agreements (`gated`) only while PURSER_LEGAL_ENTITY parses. One list for the Worker (worker/src/core.ts), the local
 * server (src/servers/dashboard.ts), the site index (src/lib/siteIndex.ts) and the pages (src/redesign/legal.ts).
 * `pair`: the same text in the other language. No I/O here, so the Worker imports it as it is.
 */
export interface LegalRoute { path: string; key: string; label: string; line: string; lang: "en" | "nl"; gated: boolean; pair?: string }
export const LEGAL_ROUTES: readonly LegalRoute[] = [
  { path: "/legal", key: "index", label: "Legal", line: "Every legal page in one place.", lang: "en", gated: false },
  { path: "/privacy-statement", key: "privacyStatement", label: "Privacy statement", line: "What Purser keeps about you, why, how long and who gets it.", lang: "en", gated: false, pair: "/nl/privacy" },
  { path: "/ai", key: "ai", label: "How Purser uses AI", line: "What AI does here, what it may never do, and how to switch it off.", lang: "en", gated: false, pair: "/nl/ai" },
  { path: "/disclaimer", key: "disclaimer", label: "Disclaimer and trademarks", line: "Software, not a bank; whose the trademarks are; where to report something wrong.", lang: "en", gated: false, pair: "/nl/disclaimer" },
  { path: "/nl/privacy", key: "privacyverklaring", label: "Privacyverklaring", line: "Wat Purser over je bewaart, waarom, hoe lang en wie het krijgt.", lang: "nl", gated: false, pair: "/privacy-statement" },
  { path: "/nl/ai", key: "aiVerklaring", label: "Hoe Purser AI gebruikt", line: "Wat AI hier doet, wat het nooit mag en hoe je het uitzet.", lang: "nl", gated: false, pair: "/ai" },
  { path: "/nl/disclaimer", key: "disclaimerNl", label: "Disclaimer en merken", line: "Software, geen bank; van wie de merken zijn; waar je iets meldt.", lang: "nl", gated: false, pair: "/disclaimer" },
  { path: "/subprocessors", key: "subprocessors", label: "Subprocessors", line: "Every outside service that receives personal data, and where.", lang: "en", gated: false },
  { path: "/subprocessor-changes", key: "subprocessorChanges", label: "Subprocessor changes", line: "Each subprocessor added or replaced, announced before it applies.", lang: "en", gated: false },
  { path: "/retention", key: "retention", label: "Data retention", line: "What is kept, for how long, and how it is deleted.", lang: "en", gated: false },
  { path: "/incidents", key: "incidents", label: "Incidents and data breaches", line: "Who is told, how fast, and the breach register.", lang: "en", gated: false },
  { path: "/acceptable-use", key: "acceptableUse", label: "Acceptable use policy", line: "Test money only, nothing unlawful, no attacks, automated access within robots.txt.", lang: "en", gated: false, pair: "/nl/aanvaardbaar-gebruik" },
  { path: "/responsible-disclosure", key: "disclosure", label: "Responsible disclosure", line: "How to report a vulnerability, and the safe harbour.", lang: "en", gated: false, pair: "/nl/kwetsbaarheid-melden" },
  { path: "/cookies", key: "cookies", label: "Cookie statement", line: "No tracking cookies; the few strictly necessary ones, each named.", lang: "en", gated: false, pair: "/nl/cookies" },
  { path: "/nl/aanvaardbaar-gebruik", key: "aanvaardbaarGebruik", label: "Aanvaardbaar gebruik", line: "Het beleid voor aanvaardbaar gebruik, in het Nederlands.", lang: "nl", gated: false, pair: "/acceptable-use" },
  { path: "/nl/kwetsbaarheid-melden", key: "kwetsbaarheidMelden", label: "Kwetsbaarheid melden", line: "Zo meldt u een zwakke plek in Purser.", lang: "nl", gated: false, pair: "/responsible-disclosure" },
  { path: "/nl/cookies", key: "cookieverklaring", label: "Cookieverklaring", line: "De cookieverklaring, in het Nederlands.", lang: "nl", gated: false, pair: "/cookies" },
  { path: "/terms", key: "terms", label: "Terms of service", line: "The general terms for Purser Cloud, its pilot and its demo.", lang: "en", gated: true, pair: "/nl/voorwaarden" },
  { path: "/dpa", key: "dpa", label: "Data processing agreement", line: "GDPR Art. 28: Purser as your processor.", lang: "en", gated: true, pair: "/nl/verwerkersovereenkomst" },
  { path: "/pilot-agreement", key: "pilotAgreement", label: "Pilot agreement", line: "The short agreement for a pilot on test money.", lang: "en", gated: true, pair: "/nl/pilotovereenkomst" },
  { path: "/service-levels", key: "serviceLevels", label: "Service levels", line: "Best effort, the objectives watched, status and support.", lang: "en", gated: true, pair: "/nl/serviceniveau" },
  { path: "/nl/voorwaarden", key: "voorwaarden", label: "Algemene voorwaarden", line: "De algemene voorwaarden, in het Nederlands.", lang: "nl", gated: true, pair: "/terms" },
  { path: "/nl/verwerkersovereenkomst", key: "verwerkersovereenkomst", label: "Verwerkersovereenkomst", line: "De verwerkersovereenkomst (art. 28 AVG), in het Nederlands.", lang: "nl", gated: true, pair: "/dpa" },
  { path: "/nl/pilotovereenkomst", key: "pilotovereenkomst", label: "Pilotovereenkomst", line: "De pilotovereenkomst, in het Nederlands.", lang: "nl", gated: true, pair: "/pilot-agreement" },
  { path: "/nl/serviceniveau", key: "serviceniveau", label: "Serviceniveau", line: "De verklaring over het serviceniveau, in het Nederlands.", lang: "nl", gated: true, pair: "/service-levels" },
];

/** The route served at a path, given whether the entity is set; null: not a legal page here (a gated one without it). */
export function legalRouteFor(path: string, live: boolean): LegalRoute | null {
  const r = LEGAL_ROUTES.find((x) => x.path === path);
  return r && (!r.gated || live) ? r : null;
}

/** The links the legal index and the footer show to the binding pages, only while they are served. */
export const LIVE_LEGAL_LINKS: readonly [string, string, string][] = LEGAL_ROUTES.filter((r) => r.gated).map((r) => [r.path, r.label, r.line]);
/** The footer's share of them: the English agreements and the Dutch general terms. */
const FOOTER_LIVE = new Set(["/terms", "/dpa", "/pilot-agreement", "/service-levels", "/nl/voorwaarden"]);

/**
 * The terms a pilot request accepts (src/redesign/legal.ts legalTermsStamp, built with the pages): the terms' version,
 * each accepted document's SHA-256 as the page shows it, and the SHA-256 of that list, which the form's box carries and
 * the desk stores with the request (worker/src/pilotDesk.ts).
 */
export interface LegalTermsStamp { version: string; sha256: string; docs: readonly { path: string; sha256: string }[] }

/** Each region's content once the entity is set. */
export function legalRegionHtml(key: LegalRegion, e: LegalEntity, terms: LegalTermsStamp | null = null): string {
  switch (key) {
    case "footer": return `<span class="fimprint">${esc(e.legal_name)} · KvK ${esc(e.kvk)}</span>`;
    // Beside the footer's imprint line, on the binding pages only (src/redesign/legal.ts legalDocPage).
    case "vat": return e.vat_id ? `<span class="fvat">VAT ${esc(e.vat_id)}</span>` : "";
    case "vatnl": return e.vat_id ? `<span class="fvat">Btw-id ${esc(e.vat_id)}</span>` : "";
    case "footlegal": return LIVE_LEGAL_LINKS.filter(([href]) => FOOTER_LIVE.has(href)).map(([href, label]) => `<li><a class="flink" href="${href}"${href.startsWith("/nl/") ? ' hreflang="nl" lang="nl"' : ""}>${esc(label)}</a></li>`).join("");
    case "party": return esc(partyLine(e));
    case "processor": return `${esc(partyLine(e))}, <a href="mailto:${esc(e.email)}">${esc(e.email)}</a>`;
    case "partij": return esc(partijRegel(e));
    case "verwerker": return `${esc(partijRegel(e))}, <a href="mailto:${esc(e.email)}">${esc(e.email)}</a>`;
    // The pilot form's acceptance (Art. 6:234 BW): an unticked, required box linking the full texts, carrying the hash of
    // the set it accepts. Without the stamp (a bundle built before it) nothing: the desk then asks for no acceptance either.
    case "consent": return terms ? consentHtml(terms) : "";
    case "imprint": return `<section class="sk-sec" id="imprint" aria-labelledby="imprint-h"><div class="sk-head"><p class="sk-kick">Imprint</p><h2 id="imprint-h">Who runs Purser</h2></div><dl class="lg-imprint"><div><dt>Legal name</dt><dd>${esc(e.legal_name)}</dd></div>${e.trade_name ? `<div><dt>Trade name</dt><dd>${esc(e.trade_name)}</dd></div>` : ""}<div><dt>Legal form</dt><dd>${esc(e.legal_form)}</dd></div><div><dt>KvK number</dt><dd>${esc(e.kvk)}</dd></div>${e.vat_id ? `<div><dt>VAT number</dt><dd>${esc(e.vat_id)}</dd></div>` : ""}<div><dt>E-mail</dt><dd><a href="mailto:${esc(e.email)}">${esc(e.email)}</a></dd></div></dl></section>`;
    case "links": return LIVE_LEGAL_LINKS.map(([href, label, line]) => `<li class="sk-card"><a class="lg-go" href="${href}"${href.startsWith("/nl/") ? ' hreflang="nl" lang="nl"' : ""}>${esc(label)}</a><p${href.startsWith("/nl/") ? ' lang="nl"' : ""}>${esc(line)}</p></li>`).join("");
    case "controller": return esc(`Purser: ${partyLine(e)}.`);
    case "company": return esc(`${e.legal_name}, KvK ${e.kvk}`);
  }
}

/** The form field that carries the acceptance: the SHA-256 of the accepted set (LegalTermsStamp.sha256). */
export const TERMS_FIELD = "terms_accepted";
/** The words beside the box. */
export const CONSENT_WORDS = { accept: "I accept Purser's", terms: "terms of service", and: "and", aup: "acceptable use policy", version: "version", nl: "Nederlands" } as const;

/** The pilot form's box: unticked, required, the full texts a click away (in a new tab, so the form keeps what was typed). */
export function consentHtml(t: LegalTermsStamp): string {
  const a = (href: string, words: string, nl = false) => `<a href="${href}" target="_blank" rel="noopener"${nl ? ' hreflang="nl" lang="nl"' : ""}>${esc(words)}</a>`;
  return `<label class="pr-terms"><input type="checkbox" name="${TERMS_FIELD}" value="${esc(t.sha256)}" required> <span>${esc(CONSENT_WORDS.accept)} ${a("/terms", CONSENT_WORDS.terms)} (${esc(CONSENT_WORDS.version)} ${esc(t.version)}) ${esc(CONSENT_WORDS.and)} ${a("/acceptable-use", CONSENT_WORDS.aup)}. ${a("/nl/voorwaarden", CONSENT_WORDS.nl, true)}</span></label>`;
}

const REGION = /<!--purser:legal:([a-z]+)-->[\s\S]*?<!--\/purser:legal:\1-->/g;

/** A page with its regions filled for the entity; without one (null) the page is returned as built. `terms`: the pilot form's acceptance. */
export function fillLegal(html: string, entity: LegalEntity | null, terms: LegalTermsStamp | null = null): string {
  if (!entity || !html.includes("<!--purser:legal:")) return html;
  return html.replace(REGION, (whole, key: string) => (LEGAL_REGIONS as readonly string[]).includes(key) ? legalRegionHtml(key as LegalRegion, entity, terms) : whole);
}
