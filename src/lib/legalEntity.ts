// Who runs Purser, as the site shows it (21 Dec 2026, the owner: the business is registered with the Dutch Chamber of
// Commerce; Handelsregisterwet art. 20 and BW 3:15d ask a website to show the legal name and the KvK number, and BW
// 3:15d a geographic address too). 21 Dec 2026, the owner: no address is shown publicly. The var may carry one, but no
// page ever renders it (an open item in docs/compliance/README.md: the owner decides on a business address). The
// details are not in the repository: the site's Worker reads them from one non-secret var,
// PURSER_LEGAL_ENTITY, a JSON object (worker/README.md). Parsed with zod; anything missing, malformed or odd is "not
// set" (fail closed), and then the site shows no imprint and /terms and /dpa answer 404.
//
// The pages are built once, before the Worker knows the var, so each carries regions the Worker fills as it answers:
// `<!--purser:legal:KEY-->what shows without the var<!--/purser:legal:KEY-->`. HTML comments and text only: no style
// attribute, no script, so no page's CSP changes. Without the var the regions stay as built.

import { z } from "zod";

/** No markup, no control characters: the values go into pages as text, escaped as well. */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const TEXT = /^[^<>{}\u0000-\u001f\u007f]+$/;
const text = (max: number) => z.string().trim().min(1).max(max).regex(TEXT);

/** PURSER_LEGAL_ENTITY's shape: the owner sets exactly these fields (trade_name may be left out). */
export const LegalEntitySchema = z.object({
  legal_name: text(120),
  trade_name: text(80).optional(),
  legal_form: text(60),
  /** A KvK number: eight digits. */
  kvk: z.string().trim().regex(/^\d{8}$/),
  /** Accepted, never rendered (the owner, 21 Dec 2026: no address on the site). */
  address: z.object({ street: text(120), postal_code: text(16), city: text(80), country: text(60) }).strict().optional(),
  email: z.email().max(254).regex(TEXT),
}).strict();
export type LegalEntity = z.infer<typeof LegalEntitySchema>;

/** The var as the Worker has it: a JSON string. Anything that is not exactly the shape above is null. */
export function parseLegalEntity(raw: unknown): LegalEntity | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return null; }
  const r = LegalEntitySchema.safeParse(json);
  return r.success ? r.data : null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The regions a page may carry, and what each becomes once the entity is set. */
export const LEGAL_REGIONS = ["footer", "footlegal", "party", "processor", "imprint", "links", "controller", "company"] as const;
export type LegalRegion = typeof LEGAL_REGIONS[number];

/** A region in a page, with what it shows without the var (HTML, already escaped by the caller). */
export const legalRegion = (key: LegalRegion, fallback = "") => `<!--purser:legal:${key}-->${fallback}<!--/purser:legal:${key}-->`;

/** The entity as a party to an agreement: legal name, trade name, form, KvK number. Never the address. */
export const partyLine = (e: LegalEntity) => `${e.legal_name}${e.trade_name ? `, trading as ${e.trade_name}` : ""} (${e.legal_form}), registered with the Dutch Chamber of Commerce (KvK) under number ${e.kvk}`;

/** The links the legal index shows to the binding pages, only while they are served. */
export const LIVE_LEGAL_LINKS: readonly [string, string, string][] = [
  ["/terms", "Terms of service", "The terms for Purser Cloud and its demo."],
  ["/dpa", "Data processing agreement", "GDPR Art. 28: Purser as your processor."],
];

/** Each region's content once the entity is set. */
export function legalRegionHtml(key: LegalRegion, e: LegalEntity): string {
  switch (key) {
    case "footer": return `<span class="fimprint">${esc(e.legal_name)} · KvK ${esc(e.kvk)}</span>`;
    case "footlegal": return LIVE_LEGAL_LINKS.map(([href, label]) => `<li><a class="flink" href="${href}">${esc(label)}</a></li>`).join("");
    case "party": return esc(partyLine(e));
    case "processor": return `${esc(partyLine(e))}, <a href="mailto:${esc(e.email)}">${esc(e.email)}</a>`;
    case "imprint": return `<section class="sk-sec" id="imprint" aria-labelledby="imprint-h"><div class="sk-head"><p class="sk-kick">Imprint</p><h2 id="imprint-h">Who runs Purser</h2></div><dl class="lg-imprint"><div><dt>Legal name</dt><dd>${esc(e.legal_name)}</dd></div>${e.trade_name ? `<div><dt>Trade name</dt><dd>${esc(e.trade_name)}</dd></div>` : ""}<div><dt>Legal form</dt><dd>${esc(e.legal_form)}</dd></div><div><dt>KvK number</dt><dd>${esc(e.kvk)}</dd></div><div><dt>E-mail</dt><dd><a href="mailto:${esc(e.email)}">${esc(e.email)}</a></dd></div></dl></section>`;
    case "links": return LIVE_LEGAL_LINKS.map(([href, label, line]) => `<li class="sk-card"><a class="lg-go" href="${href}">${esc(label)}</a><p>${esc(line)}</p></li>`).join("");
    case "controller": return esc(`Purser: ${partyLine(e)}.`);
    case "company": return esc(`${e.legal_name}, KvK ${e.kvk}`);
  }
}

const REGION = /<!--purser:legal:([a-z]+)-->[\s\S]*?<!--\/purser:legal:\1-->/g;

/** A page with its regions filled for the entity; without one (null) the page is returned as built. */
export function fillLegal(html: string, entity: LegalEntity | null): string {
  if (!entity || !html.includes("<!--purser:legal:")) return html;
  return html.replace(REGION, (whole, key: string) => (LEGAL_REGIONS as readonly string[]).includes(key) ? legalRegionHtml(key as LegalRegion, entity) : whole);
}
