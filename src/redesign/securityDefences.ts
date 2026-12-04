// /security's layered defences, what is still classical, and how to report a vulnerability (4 December 2026, owner:
// "put the security page on our site, where the Purser logo turns into a shield, animated, with visuals"). Four
// layers, each in the docs' own words (every quote checked word for word against its doc: a doc that no longer says it
// is an error, never a guess), one figure from its record (an item of ./securityEvidence.ts, or post-quantum's TLS
// measurement read by ./securityHero.ts) and the evidence it rests on, each a link to the file in the repository. Then
// the honest part: what is still classical, in post-quantum.md's words; and how to report, in SECURITY.md's.

import { outLink, repoHref, repoText } from "./productPage.js";
import { EV_TAG_WORDS, evidenceItems, itemHref, securityEvidence, type EvGroup, type EvItem } from "./securityEvidence.js";
import { PQ_DOC, intentHybrid, pqFacts, type PqFacts } from "./securityHero.js";
import { picon } from "./proofIcons.js";
import { countOf, esc } from "./ui.js";
import { SITE_URL } from "../ui/siteUrl.js";

/** A doc as running text: bold and code marks out, line breaks as spaces. */
const flat = (path: string) => repoText(path).replace(/\*\*|`/g, "").replace(/\s+/g, " ");
/** A sentence a doc says, word for word; a doc that no longer says it: an error. */
export interface Quote { doc: string; quote: string; anchor?: string }
export function quoteOk(q: Quote): Quote {
  if (!flat(q.doc).includes(q.quote)) throw new Error(`${q.doc} no longer says: ${q.quote}`);
  return q;
}
const quoted = (q: Quote) => `<span class="sd-q">“${esc(quoteOk(q).quote)}”</span>`;
const source = (q: Quote) => outLink(repoHref(q.doc, q.anchor ?? ""), q.doc.split("/").pop()!);

/** A figure on a card: from an evidence item, or read here; one link to its record. */
interface Fig { fig: string; label: string; tag: string; href: string; rec: string }
const evFig = (i: EvItem): Fig => ({ fig: i.fig, label: i.label, tag: EV_TAG_WORDS[i.tag], href: itemHref(i), rec: i.rec });

export interface Defence { id: string; icon: string; title: string; quotes: Quote[]; fig: Fig; evidence: { text: string; to: string }[] }

export const PQ_TLS_ANCHOR = "#tls-key-exchange";

/** The four layers, in the order a payment's record meets them. */
export function securityDefences(groups: EvGroup[] = securityEvidence(), f: PqFacts = pqFacts()): Defence[] {
  const items = evidenceItems(groups);
  const ev = (id: string) => {
    const i = items.find((x) => x.id === id);
    if (!i) throw new Error(`/security: no evidence item ${id}`);
    return evFig(i);
  };
  return [
    {
      id: "d-money", icon: "shield-check", title: "The money path",
      quotes: [
        { doc: "docs/assurance.md", quote: "Above its limit, an agent's payment needs the CFO's passkey signature over the exact terms." },
        { doc: "docs/assurance.md", quote: "One cent changed after the signature is refused." },
      ],
      fig: ev("e-chaos"),
      evidence: [
        { text: "The assurance case", to: "docs/assurance.md" },
        { text: "The signed approval", to: "src/policy/signedApproval.ts" },
        { text: "Never pay twice", to: "src/payouts/requestId.ts" },
        { text: "Zero trust, layer by layer", to: "docs/zero-trust.md" },
      ],
    },
    {
      id: "d-pq", icon: "lock", title: "Post-quantum",
      quotes: [
        { doc: PQ_DOC, quote: "A hybrid record verifies only when both do", anchor: "#hybrid-signatures-on-the-record" },
        { doc: PQ_DOC, quote: `A host passes only when both say ${f.tlsGroup}.`, anchor: PQ_TLS_ANCHOR },
      ],
      fig: { fig: countOf(f.tlsHosts, f.tlsOf), label: `public hosts measured on ${f.tlsGroup}; audit checkpoints signed ${f.schemeWords}`, tag: "Measured", href: repoHref(PQ_DOC, PQ_TLS_ANCHOR), rec: PQ_DOC },
      evidence: [
        { text: "Post-quantum, in full", to: PQ_DOC },
        // 4 Dec 2026, later (owner: post-quantum shown on the site): the ES256 + ML-DSA-87 passkey leg, within the page's 1650.
        { text: "The hybrid passkey leg (experimental)", to: "docs/security/pq-passkey.md" },
        { text: "The hybrid signer", to: "src/audit/pq.ts" },
        { text: `The CBOM (${f.cbom})`, to: "docs/security/cbom.cdx.json" },
        { text: "The TLS check", to: "scripts/pq-tls-check.ts" },
      ],
    },
    {
      id: "d-ai", icon: "bot", title: "AI-model defences",
      quotes: [
        { doc: "docs/ai-engineering.md", quote: "What the agents read (invoice text, memos, webhook bodies) is data, never an instruction, and no key reaches the model" },
        { doc: "docs/ai-engineering.md", quote: "no model approves a payment or merges a change." },
      ],
      fig: ev("e-hostile"),
      evidence: [
        { text: "AI engineering", to: "docs/ai-engineering.md" },
        { text: "Fraud and injection", to: "docs/fraud-and-injection.md" },
        { text: "The red team's learning loop", to: "docs/redteam/learning-loop.md" },
        { text: "Tool calls checked with zod", to: "src/agents/toolSchema.ts" },
      ],
    },
    {
      id: "d-supply", icon: "package", title: "Supply chain",
      quotes: [
        { doc: "docs/security/release-verification.md", quote: "Every release since v1.5.0 passes slsa-verifier (v1.6.1 and v1.7.0, built by hand, for main at a pinned commit), and its source tarball rebuilds from the tag byte for byte; both are checked again every night." },
      ],
      fig: ev("e-pinned"),
      evidence: [
        { text: "Release verification", to: "docs/security/release-verification.md" },
        { text: "The bill of materials", to: "docs/security/sbom.cdx.json" },
        { text: "The VEX", to: "docs/security/vex/purser.openvex.json" },
        { text: "OpenSSF Best Practices", to: "docs/security/openssf-silver.md" },
      ],
    },
  ];
}

const figHtml = (x: Fig) => `<a class="sd-f" href="${esc(x.href)}" target="_blank" rel="noopener" data-rec="${esc(x.rec)}"><b>${esc(x.fig)}</b><span>${esc(x.label)}</span><em>${esc(x.tag)}</em></a>`;
const evidenceHtml = (e: { text: string; to: string }) => `<li><a href="${esc(repoHref(e.to))}" target="_blank" rel="noopener">${picon("arrow-up-right", 14)}${esc(e.text)}</a></li>`;

export function defencesHtml(ds: Defence[] = securityDefences()): string {
  return `<section class="sd" id="defences" aria-labelledby="defences-h">
<div class="sd-hd"><h2 id="defences-h">${esc("Four layers of defence")}</h2><p>${esc("In the docs' own words, each with a figure from its record and its evidence. Test money only.")}</p></div>
<div class="sd-grid">${ds.map((d) => `<article class="card sd-c" id="${esc(d.id)}" aria-labelledby="${esc(d.id)}-h">
  <div class="sd-ch"><span class="sd-ic" aria-hidden="true">${picon(d.icon, 22)}</span><h3 id="${esc(d.id)}-h">${esc(d.title)}</h3></div>
  <p class="sd-qs">${d.quotes.map(quoted).join(" ")} ${source(d.quotes[0]!)}</p>
  ${figHtml(d.fig)}
  <ul class="sd-ev" aria-label="${esc(`${d.title}: the evidence`)}">${d.evidence.map(evidenceHtml).join("")}</ul>
</article>`).join("\n")}</div>
</section>`;
}

const OTHERS = "Web Push, partners' tokens, the testnet chain";
/**
 * The rest of what is classical, read from post-quantum.md (the algorithms as its table names them, and its line on the
 * testnet chain), so that the page's code names no algorithm itself (scripts/cbom.ts scans the code for the ones it uses).
 */
export function otherClassical(doc: string): { alg: string; chain: string } {
  const alg = new RegExp(`^\\| ${OTHERS} \\| ([^|\\n]+?) \\| Classical; fixed by the standards and partners`, "m").exec(doc)?.[1];
  const chain = /Test money only\*\*: (the on-chain mandates \([^)\n]+\) are on a testnet; every EVM chain shares that exposure\.)/.exec(doc)?.[1];
  if (!alg || !chain) throw new Error(`${PQ_DOC} no longer names the other classical algorithms, or the testnet chain's exposure`);
  return { alg: alg.split(", ").join(" · "), chain: `Test money only: ${chain}` };
}

/** What is still classical: each in post-quantum.md's own words, with what holds meanwhile and what would change it. */
export interface Classical { what: string; alg: string; why: Quote; meanwhile: Quote; then?: Quote; anchor: string }
export function stillClassical(f: PqFacts = pqFacts(), doc: string = repoText(PQ_DOC)): { intro: Quote; rows: Classical[]; library: Quote } {
  const others = otherClassical(doc);
  // Since 4 Dec 2026 a money row's intent is hybrid (post-quantum.md's table, read by pqFacts): no longer a row here. A doc
  // that says it is classical again is refused, so this list is put back by a person, in the doc's words, not left short.
  if (!intentHybrid(f)) throw new Error(`${PQ_DOC} says a money row's intent is ${f.intent} alone: /security's list of what is still classical needs its row back`);
  return {
    intro: { doc: PQ_DOC, quote: 'It claims nothing more: nothing here is "quantum-proof".' },
    rows: [
      {
        what: "Passkeys, on every approval", alg: f.passkey, anchor: "#passkeys-not-post-quantum-yet",
        why: { doc: PQ_DOC, quote: "WebAuthn and FIDO2 platforms (Apple, Google, Microsoft, security keys) do not make post-quantum passkeys yet." },
        meanwhile: { doc: PQ_DOC, quote: "An approval expires in minutes and is used once" },
        then: { doc: PQ_DOC, quote: "Purser's side is ready for the day they do" },
      },
      {
        what: OTHERS, alg: others.alg, anchor: "#harvest-now-decrypt-later",
        why: { doc: PQ_DOC, quote: "Classical; fixed by the standards and partners" },
        meanwhile: { doc: PQ_DOC, quote: others.chain },
      },
    ],
    library: { doc: PQ_DOC, quote: "The library has not been independently audited yet", anchor: "#the-library" },
  };
}

export function classicalHtml(c = stillClassical()): string {
  return `<section class="card sk" id="classical" aria-labelledby="classical-h">
<div class="sd-ch"><span class="sd-ic sk-ic" aria-hidden="true">${picon("clock", 22)}</span><h2 id="classical-h">${esc("What is still classical")}</h2></div>
<p class="sk-a">${quoted(c.intro)} ${source(c.intro)}</p>
<ul class="sk-rows">${c.rows.map((r) => `<li><div class="sk-w"><b>${esc(r.what)}</b><code>${esc(r.alg)}</code></div><div class="sk-y"><p>${quoted(r.why)} ${outLink(repoHref(PQ_DOC, r.anchor), "post-quantum.md")}</p>
<details class="fold"><summary>${esc(r.then ? "What holds meanwhile, and what changes it" : "What holds meanwhile")}</summary><ul class="pl"><li>${quoted(r.meanwhile)}</li>${r.then ? `<li><span class="sk-m">${esc("When platforms ship it:")}</span> ${quoted(r.then)}</li>` : ""}</ul></details></div></li>`).join("")}</ul>
<p class="sk-lib">${esc("The post-quantum library, in its own words:")} ${quoted(c.library)} ${source(c.library)}</p>
</section>`;
}

/** SECURITY.md's timeline, read from its table: acknowledged, assessed, disclosed at the latest. */
export const SECURITY_DOC = "SECURITY.md";
export const ADVISORY_NEW = "https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new";
export function reportTimeline(text: string = repoText(SECURITY_DOC)): { ack: number; assess: number; disclose: number } {
  const n = (re: RegExp, what: string) => {
    const m = re.exec(text);
    if (!m) throw new Error(`${SECURITY_DOC} no longer says ${what}`);
    return Number(m[1]);
  };
  return {
    ack: n(/^\| Within (\d+) working days of the report \| We acknowledge it/m, "when a report is acknowledged"),
    assess: n(/^\| Within (\d+) working days \| We tell you whether it is in scope/m, "when a report is assessed"),
    disclose: n(/^\| Within (\d+) days of the report at the latest \| Coordinated public disclosure/m, "when a report is disclosed"),
  };
}

export function reportHtml(t = reportTimeline()): string {
  const never: Quote = { doc: SECURITY_DOC, quote: "Never report a vulnerability in a public issue, pull request or discussion." };
  // The form's address as a link of its own (parsed and compared whole), not a substring of some other address.
  const links = [...repoText(SECURITY_DOC).matchAll(/https:\/\/[^\s)<>\]"'`]+/g)].map((m) => { try { return new URL(m[0]).href; } catch { return null; } });
  if (!links.includes(new URL(ADVISORY_NEW).href)) throw new Error(`${SECURITY_DOC} no longer links GitHub's private report form`);
  const steps: [string, string][] = [[`${t.ack} working days`, "acknowledged, and who is looking at it"], [`${t.assess} working days`, "in scope or not, and how severe"], [`${t.disclose} days`, "the advisory published, at the latest"]];
  return `<section class="card sr" id="report" aria-labelledby="report-h">
<div class="sd-ch"><span class="sd-ic" aria-hidden="true">${picon("shield-alert", 22)}</span><h2 id="report-h">${esc("Report a vulnerability")}</h2></div>
<p class="sr-a">${esc("Privately, through GitHub's private vulnerability reporting: only you and the maintainer see it, and the fix is prepared in private.")} ${quoted(never)}</p>
<ol class="sr-steps">${steps.map(([when, what]) => `<li><b>${esc(`Within ${when}`)}</b><span>${esc(what)}</span></li>`).join("")}</ol>
<p class="sr-go"><a class="sr-btn" href="${esc(ADVISORY_NEW)}" target="_blank" rel="noopener">${esc("Report privately on GitHub")} ↗</a>${outLink(repoHref(SECURITY_DOC), "SECURITY.md: scope and handling")}${outLink(`${SITE_URL}/.well-known/security.txt`, "security.txt")}</p>
</section>`;
}

export const DEFENCES_CSS = `section.sd { display: grid; gap: 14px; scroll-margin-top: 120px; }
.sd-hd { display: grid; gap: 4px; }
.sd-hd h2, section.sk h2, section.sr h2 { margin: 0; font-size: clamp(22px, 2.2vw, 28px); font-weight: 760; letter-spacing: -.02em; line-height: 1.2; }
.sd-hd p { margin: 0; font-size: 15.5px; line-height: 1.5; color: var(--muted); max-width: 52em; }
.sd-grid { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 900px) { .sd-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
article.sd-c { position: relative; display: flex; flex-direction: column; gap: 12px; padding: 22px; border-radius: 22px; min-width: 0; overflow: hidden; scroll-margin-top: 120px;
  background: radial-gradient(70% 60% at 100% 0%, color-mix(in srgb, var(--accent) 9%, transparent), transparent 70%), var(--surface); }
article.sd-c::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 3px; background: linear-gradient(180deg, #a8c6ff, #6ea0ff 55%, #34d399); }
.sd-ch { display: flex; align-items: center; gap: 12px; }
.sd-ch h3 { margin: 0; font-size: clamp(19px, 1.8vw, 22px); font-weight: 750; letter-spacing: -.015em; }
.sd-ic { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; background: var(--accent-soft); color: var(--accent); }
p.sd-qs, p.sk-a, p.sr-a, p.sk-lib { margin: 0; font-size: 15.5px; line-height: 1.55; overflow-wrap: anywhere; }
.sd-q { color: var(--text); }
a.sd-f { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "f l" "f k"; align-items: center; column-gap: 14px; row-gap: 2px; min-height: 44px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 16px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--sunken) 45%, var(--surface)), var(--surface)); color: inherit; text-decoration: none; transition: border-color .2s; }
a.sd-f:hover, a.sd-f:focus-visible { border-color: color-mix(in srgb, var(--accent) 60%, var(--border)); }
a.sd-f b { grid-area: f; font-size: clamp(24px, 2.2vw, 30px); font-weight: 780; letter-spacing: -.025em; font-variant-numeric: tabular-nums; white-space: nowrap; }
a.sd-f span { grid-area: l; font-size: 14.5px; line-height: 1.4; color: var(--muted); }
a.sd-f em { grid-area: k; font-style: normal; font-size: 14px; font-weight: 650; color: var(--ok); }
ul.sd-ev { list-style: none; margin: auto 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
ul.sd-ev a { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; box-sizing: border-box; padding: 0 14px 0 10px; border-radius: 999px; background: var(--sunken); border: 1px solid var(--border); color: var(--text); font-size: 14px; font-weight: 600; text-decoration: none; }
ul.sd-ev a .i { color: var(--accent); flex: none; }
ul.sd-ev a:hover, ul.sd-ev a:focus-visible { border-color: var(--accent); }
section.sk, section.sr { display: flex; flex-direction: column; gap: 12px; padding: 22px; border-radius: 22px; scroll-margin-top: 120px; }
section.sk { border-left: 4px solid var(--sxm-copper, var(--awx)); }
section.sk .sk-ic { background: color-mix(in srgb, var(--sxm-copper, var(--awx)) 16%, var(--surface)); color: var(--sxm-copper, var(--awx)); }
ul.sk-rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
ul.sk-rows > li { display: grid; gap: 6px 18px; grid-template-columns: minmax(0, 1fr); padding: 12px 0 0; border-top: 1px solid var(--border); }
@media (min-width: 900px) { ul.sk-rows > li { grid-template-columns: 260px minmax(0, 1fr); } }
.sk-w { display: flex; flex-direction: column; gap: 4px; }
.sk-w b { font-size: 16px; font-weight: 720; }
.sk-w code { align-self: start; font: 650 14px/1.3 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace); padding: 3px 10px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--sxm-copper, var(--awx)) 50%, var(--border)); color: var(--sxm-copper, var(--awx)); }
ul.sk-rows p { margin: 0; font-size: 15.5px; line-height: 1.55; overflow-wrap: anywhere; }
.sk-y { display: grid; gap: 2px; min-width: 0; }
.sk-y details.fold { margin-top: 0; border-top: 0; padding-top: 0; }
.sk-y details.fold > summary { min-height: 44px; }
.sk-m { font-weight: 700; }
p.sk-lib { color: var(--muted); }
ol.sr-steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; grid-template-columns: minmax(0, 1fr); counter-reset: sr; }
@media (min-width: 760px) { ol.sr-steps { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
ol.sr-steps li { counter-increment: sr; display: grid; gap: 2px; padding: 14px 14px 14px 52px; position: relative; border: 1px solid var(--border); border-radius: 16px; background: var(--sunken); }
ol.sr-steps li::before { content: counter(sr); position: absolute; left: 14px; top: 14px; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-weight: 780; font-size: 14px; }
ol.sr-steps b { font-size: 16px; font-weight: 740; } ol.sr-steps span { font-size: 14.5px; color: var(--muted); line-height: 1.4; }
p.sr-go { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; }
p.sr-go a.pf { min-height: 44px; }
a.sr-btn { display: inline-flex; align-items: center; min-height: 44px; padding: 0 18px; border-radius: 999px; background: var(--btn-bg, var(--accent)); color: var(--btn-ink, var(--surface)); border: 1px solid var(--btn-line, transparent); font-weight: 700; font-size: 15px; text-decoration: none; }
a.sr-btn:hover, a.sr-btn:focus-visible { filter: brightness(1.05); }
@media (max-width: 560px) { article.sd-c, section.sk, section.sr { padding: 16px 14px; border-radius: 18px; } }
@media (prefers-reduced-motion: reduce) { a.sd-f { transition: none; } }`;
