// An agent's card on a phone (23 Nov, the owner: "cards that you can connect with your phone"). Apple Wallet needs the
// owner's Pass Type ID certificate (./walletPass.ts, behind configuration; not set yet), so the console also offers a QR
// code: the phone opens a read-only view of that agent's card, in the same design, with what it spent this month.
//
//   GET  /v1/card-design                    the company's card design (cosmetic: colour, initials, a small logo, a preset
//                                            per agent), and whether this caller may save it;
//   POST /v1/card-design                    an owner or admin saves it (never the demo company's shared guest: the console
//                                            keeps a guest's design in the browser and says so);
//   POST /v1/agents/{id}/phone-card/link    a link to the agent's card view that works for PHONE_LINK_DAYS, and its QR as SVG;
//   GET  /card/{link}                       that view: pcd.<company>.<agent>.<expiry>.<MAC>, the MAC an HMAC-SHA-256 (128
//                                            bits) under a key derived from the session secret. ?s, ?c, ?i carry the design
//                                            the console showed (cosmetic only, each checked; outside the MAC).
// The view shows the agent's name, the card's last four (never more), its limits, what it spent and its status. It has no
// script, no form and no way to act: it pays, freezes and changes nothing. Every value is escaped.

import { CARD_ART_CSS, CARD_ART_DEFS, CARD_LIVE_CSS, cardBackHtml, CARD_PRESETS, cardSvg, cleanDesign, EMPTY_DESIGN, modelShort, styleOf, type CardDesign, type CardPreset, noCardHtml, turnCardHtml } from "./agentCardArt.js";
import { REPO_BLOB, ROSTER } from "./agentRoster.js";
import { recordedNegotiation } from "../../src/negotiate/negotiate.js";
import { FAMILY } from "../../src/ui/family.js";
import { agentsOf } from "./consoleData.js";
import { AGENT_NAMES_NL } from "./consoleNl.js";
import { REGISTRY_WORDS } from "./consoleRegistry.js";
import { hmacB64u, sameString } from "./crypto.js";
import { isDemoTenant } from "./guest/guest.js";
import { qrSvg } from "./qr.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";
import type { PassConfig } from "./walletPass.js";
import { walletPassLink } from "./walletPassRoutes.js";

export const PHONE_LINK_DAYS = 7;
const TAG = "pcd";
const linkSecret = (sessionSecret: string) => `phone-card:${sessionSecret}`;
const linkMac = async (sessionSecret: string, body: string) => (await hmacB64u(linkSecret(sessionSecret), body)).slice(0, 22);

// ---- The company's card design ----

const TABLE = "CREATE TABLE IF NOT EXISTS card_designs (tenant_id TEXT PRIMARY KEY, design_json TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL)";
const ready = new WeakSet<Sql>();
async function table(sql: Sql) { if (!ready.has(sql)) { await sql.exec(TABLE); ready.add(sql); } }

export async function designOf(sql: Sql, tenantId: string): Promise<{ design: CardDesign; updated_at: string | null }> {
  await table(sql);
  const r = await sql.first<{ design_json: string; updated_at: string }>("SELECT design_json, updated_at FROM card_designs WHERE tenant_id = ?", [tenantId]);
  if (!r) return { design: EMPTY_DESIGN, updated_at: null };
  let raw: unknown = null;
  try { raw = JSON.parse(r.design_json); } catch { /* a broken row reads as no design */ }
  return { design: cleanDesign(raw), updated_at: r.updated_at };
}

/** Saves a design; the demo company's is never saved (its guests share one viewer). Answers what was kept. */
export async function saveDesign(sql: Sql, tenantId: string, by: string, body: unknown, now: Date): Promise<CardDesign> {
  if (isDemoTenant(tenantId)) throw new Error("the demo company's design is kept in each guest's browser");
  const d = cleanDesign(body);
  await table(sql);
  await sql.run("INSERT INTO card_designs (tenant_id, design_json, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET design_json = excluded.design_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
    [tenantId, JSON.stringify(d), now.toISOString(), by.slice(0, 80)]);
  return d;
}

// ---- What the phone shows ----

interface AgentRec { id: string; name: string; role: string; status: string; models: string[]; card: { last4: string; currency: string; per_purchase: string | null; per_month: string | null; spent_month: string | null; month: string | null; pays_for?: string | null } | null }
export interface PhoneCardData {
  company: string; demo: boolean; agent: string; name: string; role: string; status: string; model: string | null;
  card: AgentRec["card"];
  /** The company's own language is Dutch; absent: English. */
  nl?: boolean;
}

export async function phoneCardData(sql: Sql, tenantId: string, agent: string): Promise<PhoneCardData | null> {
  const company = await sql.first<{ name: string; language: string }>("SELECT name, language FROM tenants WHERE id = ? AND closed_at IS NULL", [tenantId]);
  const a = ((await agentsOf(new TenantDb(sql, tenantId))).agents as AgentRec[]).find((x) => x.id === agent);
  if (!company || !a) return null;
  const roster = ROSTER.find((r) => r.id === agent);
  return { company: company.name, demo: isDemoTenant(tenantId), agent, name: a.name, role: a.role, status: a.status, model: roster?.model ?? a.models[0] ?? null, card: a.card, nl: company.language === "nl" };
}

/** The design the console showed, from the link's query: each part checked, anything else dropped. */
export function designFromQuery(q: URLSearchParams, agent: string, stored: CardDesign): CardDesign {
  const s = q.get("s"), c = q.get("c"), i = q.get("i");
  const styles = { ...stored.styles };
  if (s && (CARD_PRESETS as readonly string[]).includes(s)) styles[agent] = s as CardPreset;
  return cleanDesign({ ...stored, styles, color: c && /^[0-9a-f]{6}$/i.test(c) ? `#${c}` : stored.color, initials: i && /^[A-Z0-9]{1,3}$/.test(i) ? i : stored.initials });
}

/** A link to the agent's card view, and its QR; null when the company's records name no such agent. */
export async function phoneCardLink(sql: Sql, sessionSecret: string, tenantId: string, agent: string, origin: string, now: Date, design: unknown): Promise<{ url: string; expires_at: string; qr_svg: string } | null> {
  if (!/^[a-z0-9_]{1,40}$/.test(agent) || !(await phoneCardData(sql, tenantId, agent))) return null;
  const exp = (now.getTime() + PHONE_LINK_DAYS * 86_400_000).toString(36);
  const body = `${TAG}.${tenantId}.${agent}.${exp}`;
  const d = cleanDesign(design);
  const q = new URLSearchParams();
  const s = d.styles[agent];
  if (s) q.set("s", s);
  if (d.color) q.set("c", d.color.slice(1));
  if (d.initials) q.set("i", d.initials);
  const url = `${origin.replace(/\/+$/, "")}/card/${body}.${await linkMac(sessionSecret, body)}${q.size ? `?${q}` : ""}`;
  return { url, expires_at: new Date(parseInt(exp, 36)).toISOString(), qr_svg: qrSvg(url, { margin: 2 }) };
}

/** The company and agent a link names, while it is good; null otherwise. */
export async function phoneCardLinkOpen(sessionSecret: string, token: string, now: Date): Promise<{ tenantId: string; agent: string; expires_at: string } | null> {
  const m = /^pcd\.(t_[A-Za-z0-9_-]{6,64})\.([a-z0-9_]{1,40})\.([0-9a-z]{1,12})\.([A-Za-z0-9_-]{22})$/.exec(token);
  if (!m || !sameString(await linkMac(sessionSecret, `${TAG}.${m[1]}.${m[2]}.${m[3]}`), m[4]!)) return null;
  const exp = parseInt(m[3]!, 36);
  if (exp <= now.getTime()) return null;
  return { tenantId: m[1]!, agent: m[2]!, expires_at: new Date(exp).toISOString() };
}

// ---- The page ----

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** An amount as the company's language writes it: €60.00, in Dutch €60,00. */
const plain = (d: PhoneCardData, cur: string, v: string | null) => (v === null ? "—" : `${cur === "EUR" ? "€" : `${cur} `}${d.nl ? Number(v).toFixed(2).replace(".", ",") : Number(v).toFixed(2)}`);
/** The page's words, in the company's language (26 Dec 2026). */
const WORDS = {
  en: { months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], active: "Active", paused: "Paused", revoked: "Revoked", none: "No card of its own", per: "Per purchase", month: "Per month", may: "May pay for",
    a_month: "a month", turn: "{who}, {co}: card ending {n}, {st}. Turn the card over", sim: "Simulated card · test money", box: "Sandbox card · test money", spent: "Spent in {m}", spent0: "Spent", of: "{a} of {b}", card: "Card", via: "{n}, Visa through Airwallex", pays: "None: this agent pays nothing on a card",
    model: "AI model", code: "Code only", wal: "Add to Apple Wallet", wal0: "Apple Wallet: this agent has no card to carry", wal1: "Apple Wallet: waiting for the pass certificate", demo: "Demo company · made-up data · test money", test: "Purser · test money · Airwallex sandbox",
    read: "Read only: this page cannot pay, freeze or change anything. The CFO acts in Purser Cloud, with Face ID.", until: "This link works until {d}, {t} UTC.", made: "How this page is made" },
  nl: { months: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"], active: "Actief", paused: "Gepauzeerd", revoked: "Ingetrokken", none: "Geen eigen kaart", per: "Per aankoop", month: "Per maand", may: "Mag betalen",
    a_month: "per maand", turn: "{who}, {co}: kaart eindigt op {n}, {st}. Draai de kaart om", sim: "Gesimuleerde kaart · testgeld", box: "Sandboxkaart · testgeld", spent: "Uitgegeven in {m}", spent0: "Uitgegeven", of: "{a} van {b}", card: "Kaart", via: "{n}, Visa via Airwallex", pays: "Geen: deze agent betaalt niets met een kaart",
    model: "AI-model", code: "Alleen code", wal: "Zet in Apple Wallet", wal0: "Apple Wallet: deze agent heeft geen kaart", wal1: "Apple Wallet: wacht op het pascertificaat", demo: "Demobedrijf · verzonnen gegevens · testgeld", test: "Purser · testgeld · Airwallex-sandbox",
    read: "Alleen lezen: deze pagina kan niets betalen, bevriezen of veranderen. De CFO doet dat in Purser Cloud, met Face ID.", until: "Deze link werkt tot {d}, {t} UTC.", made: "Hoe deze pagina is gemaakt" },
} as const;
const wordsOf = (d: PhoneCardData) => WORDS[d.nl ? "nl" : "en"];
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => v[k] ?? "");
const nameOf = (d: PhoneCardData) => (d.nl && AGENT_NAMES_NL[d.agent]) || d.name;
const statusOf = (d: PhoneCardData) => ({ active: wordsOf(d).active, paused: wordsOf(d).paused, revoked: wordsOf(d).revoked } as Record<string, string>)[d.status] ?? d.status;
/** Its job in one sentence, as the Agents page says it; for another agent, its role in the records. */
const jobOf = (d: PhoneCardData) => (REGISTRY_WORDS[d.nl ? "nl" : "en"].jobs as Record<string, string>)[d.agent] ?? d.role;

/** The card's face as markup: the same classes the console draws with (CARD_ART_CSS); every value escaped. 26 Nov (the
 * owner: "far too busy"): on the card only the name, one mark, the last four and the network; the rest is under it. */
export function cardFaceHtml(d: PhoneCardData, design: CardDesign): string {
  const c = d.card;
  // No card, no picture of one: an empty place in a card's shape.
  if (!c || !c.last4) return noCardHtml(wordsOf(d).none, esc);
  const w = wordsOf(d), name = nameOf(d), frozen = d.status !== "active";
  const facts: [string, string][] = [...(c.per_purchase ? [[w.per, plain(d, c.currency, c.per_purchase)] as [string, string]] : []), ...(c.per_month ? [[w.month, plain(d, c.currency, c.per_month)] as [string, string]] : []), ...(c.pays_for ? [[w.may, c.pays_for] as [string, string]] : [])];
  // The art is a few <use> of the page's shared shapes (CARD_ART_DEFS); Purser's name stands at the top right until the
  // company sets its own initials or logo. It turns over without a script (turnCardHtml).
  const front = `<span class="acard p-${styleOf(design, d.agent)}${frozen ? " frozen" : ""}">${cardSvg({ agent: d.agent, name, last4: c.last4, logo: design.logo, initials: design.initials, frozen, style: styleOf(design, d.agent), month: c.per_month ? { amount: plain(d, c.currency, c.per_month).replace(/[.,]00$/, ""), words: w.a_month } : null }, esc)}</span>`;
  return turnCardHtml({ id: "turn", front, back: cardBackHtml(name, facts, honest(d), esc), label: fill(w.turn, { who: name, co: d.company, n: c.last4, st: statusOf(d) }), facts }, esc);
}
const honest = (d: PhoneCardData): string => (d.demo ? wordsOf(d).sim : wordsOf(d).box);

/** Under the card: whether it works, and that it is test money. What it spent stands in the lines under that. */
export function cardMetaHtml(d: PhoneCardData): string {
  return `<p class="st"><i class="${esc(d.status.replace(/[^a-z]/g, ""))}"></i><b>${esc(statusOf(d))}</b>${d.card ? `<span class="hon">${honest(d)}</span>` : ""}</p>`;
}

const DAY = FAMILY.light, NIGHT = FAMILY.dark;
const tones = (x: typeof DAY | typeof NIGHT) => `--ground:${x.ground};--ink:${x.ink};--soft:${x.soft};--line:${x.line};--teal:${x.teal};--link:${x.tealText};--on:${x.on};--red:${x.red}`;
/** 26 Dec 2026: the look of the Agents page, by day and by night: the card, a sentence, a few lines. No small grey words. */
const PAGE_CSS = `:root{color-scheme:light dark;${tones(DAY)}}@media (prefers-color-scheme:dark){:root{${tones(NIGHT)}}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--ground);color:var(--ink);font:16px/1.45 "Mona Sans",Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;padding:max(24px,env(safe-area-inset-top)) 20px 36px}
main{max-width:420px;margin:0 auto}p{margin:0}h1{margin:0;font-size:22px;line-height:1.25;letter-spacing:-.02em}.band{margin:4px 0 22px}
.st{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin:22px 0 0}.st i{width:8px;height:8px;border-radius:50%;background:var(--red)}.st i.active{background:var(--teal)}.st .hon::before{content:"·";margin-right:10px}
.job{margin:10px 0 22px;font-size:24px;line-height:1.2;font-weight:660;letter-spacing:-.025em;text-wrap:balance}
.row{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:4px 16px;padding:13px 0;border-top:1px solid var(--line)}.row b{font-weight:600}.row span{overflow-wrap:anywhere}.rows{border-bottom:1px solid var(--line)}
.wal{display:block;margin:26px 0 0;padding:15px 20px;border-radius:12px;background:var(--ink);color:var(--on);font-size:17px;font-weight:640;text-align:center;text-decoration:none}.wal.off{padding:0;background:none;color:inherit;font-size:16px;font-weight:400;text-align:left}
.fine{margin-top:16px}a{color:var(--link);text-underline-offset:3px}`;

export function phoneCardPage(nonce: string, d: PhoneCardData, design: CardDesign, o: { expires_at: string; wallet: string | null; walletConfigured: boolean }): string {
  const c = d.card, w = wordsOf(d), name = nameOf(d);
  const brand = design.color ? `.acard{--brand:${design.color}}` : "";
  const row = (k: string, v: string) => `<div class="row"><b>${k}</b><span>${esc(v)}</span></div>`;
  const month = c?.month && /^\d{4}-\d{2}$/.test(c.month) ? `${w.months[Number(c.month.slice(5, 7)) - 1]} ${c.month.slice(0, 4)}` : null;
  const rows = [
    c && c.per_purchase ? row(w.per, plain(d, c.currency, c.per_purchase)) : "",
    c && c.per_month && c.spent_month === null ? row(w.month, plain(d, c.currency, c.per_month)) : "",
    c && c.per_month && c.spent_month !== null ? row(month ? fill(w.spent, { m: month }) : w.spent0, fill(w.of, { a: plain(d, c.currency, c.spent_month), b: plain(d, c.currency, c.per_month) })) : "",
    row(w.card, c ? fill(w.via, { n: `•••• ${c.last4}` }) : w.pays),
    row(w.model, d.model ? modelShort(d.model) : w.code),
  ].join("");
  const wallet = o.wallet ? `<a class="wal" href="${esc(o.wallet)}">${w.wal}</a>` : `<p class="wal off">${o.walletConfigured ? w.wal0 : w.wal1}.</p>`;
  const until = `${Number(o.expires_at.slice(8, 10))} ${w.months[Number(o.expires_at.slice(5, 7)) - 1]} ${o.expires_at.slice(0, 4)}`;
  return `<!doctype html><html lang="${d.nl ? "nl" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta name="theme-color" content="${DAY.ground}" media="(prefers-color-scheme: light)"><meta name="theme-color" content="${NIGHT.ground}" media="(prefers-color-scheme: dark)"><title>${esc(name)} · ${esc(d.company)} · Purser</title>
<style nonce="${nonce}">
${PAGE_CSS}
${CARD_ART_CSS}${CARD_LIVE_CSS}${brand}
</style></head><body><main>
<h1>${esc(d.company)}</h1>
<p class="band">${d.demo ? w.demo : w.test}</p>
${CARD_ART_DEFS}
${cardFaceHtml(d, design)}
${cardMetaHtml(d)}
<p class="job">${esc(jobOf(d))}</p>
<div class="rows">${rows}</div>
${wallet}
<p class="fine">${w.read} ${fill(w.until, { d: until, t: o.expires_at.slice(11, 16) })}</p>
<p class="fine"><a href="${esc(REPO_BLOB)}cloud/src/agentPhoneCard.ts" rel="noopener noreferrer">${w.made}</a></p>
</main></body></html>`;
}

export const phoneCardCsp = (n: string) => `default-src 'none'; style-src 'nonce-${n}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** GET /card/{link}: the view while the link is good; a plain 404 otherwise. */
export async function phoneCardResponse(url: URL, env: { sql: Sql; sessionSecret: string; origin: string; walletPass?: PassConfig }, now: Date): Promise<Response> {
  const notFound = () => new Response("This card link is not valid or has expired. Open the agent's card in Purser Cloud for a new one.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  // A link that is not even valid percent-encoding (a scanner's /card/%ZZ) opens nothing: the same 404, never a URIError.
  let link: string;
  try { link = decodeURIComponent(url.pathname.slice("/card/".length)); } catch { return notFound(); }
  const open = await phoneCardLinkOpen(env.sessionSecret, link, now);
  if (!open) return notFound();
  const d = await phoneCardData(env.sql, open.tenantId, open.agent);
  if (!d) return notFound();
  const stored = isDemoTenant(open.tenantId) ? EMPTY_DESIGN : (await designOf(env.sql, open.tenantId)).design;
  const design = designFromQuery(url.searchParams, open.agent, stored);
  const wallet = env.walletPass && d.card ? (await walletPassLink(env.walletPass, env.sql, env.sessionSecret, open.tenantId, open.agent, env.origin, now))?.url ?? null : null;
  const b = crypto.getRandomValues(new Uint8Array(18));
  const n = btoa(String.fromCharCode(...b));
  return new Response(phoneCardPage(n, d, design, { expires_at: open.expires_at, wallet, walletConfigured: !!env.walletPass }), { status: 200, headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
    "strict-transport-security": "max-age=31536000; includeSubDomains", "content-security-policy": phoneCardCsp(n) } });
}

// ---- The Sourcing agent's negotiation, for the Agents page ----

/** The recorded negotiation (src/negotiate/negotiate.ts: written in advance, the rails computed now), turn by turn. */
export async function negotiationPreview(today: string): Promise<{ label: string; supplier: string; invoice_no: string; currency: string; amount: string; outcome: string; turns: { who: string; amount: string; discount_pct: string; ok: boolean; accept: boolean; refused: string | null }[] }> {
  const n = await recordedNegotiation(today, "shown on the Agents page");
  return {
    label: "Recorded negotiation: written in advance, not a live model call; the rails' answers are computed",
    supplier: `${n.scene.supplier.name} (simulated supplier)`, invoice_no: n.scene.invoice_no, currency: n.scene.currency, amount: (n.scene.amount_cents / 100).toFixed(2), outcome: n.outcome,
    turns: n.turns.map((t) => ({ who: t.who, amount: t.proposed.amount, discount_pct: t.proposed.discount_pct, ok: t.rails.ok, accept: t.accept, refused: t.rails.refusals[0]?.says ?? null })),
  };
}
