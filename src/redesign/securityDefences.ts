// /security's layered defences, what is still classical, and how to report a vulnerability (4 December 2026, owner:
// "put the security page on our site, where the Purser logo turns into a shield, animated, with visuals"). Four
// layers, each in the docs' own words (every quote checked word for word against its doc: a doc that no longer says it
// is an error, never a guess), one figure from its record (an item of ./securityEvidence.ts, or post-quantum's TLS
// measurement read by ./securityHero.ts) and the evidence it rests on, each a link to the file in the repository. Then
// the honest part: what is still classical, in post-quantum.md's words; and how to report, in SECURITY.md's.

import { outLink, repoHref, repoText } from "./productPage.js";
import { EV_TAG_WORDS, evidenceItems, itemHref, securityEvidence, type EvGroup, type EvItem } from "./securityEvidence.js";
import { PQ_DOC, intentHybrid, pqFacts, type PqFacts } from "./securityHero.js";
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
      fig: { fig: countOf(f.tlsHosts, f.tlsOf), label: `workers.dev hosts measured on ${f.tlsGroup}; audit checkpoints signed ${f.schemeWords}`, tag: "Measured", href: repoHref(PQ_DOC, PQ_TLS_ANCHOR), rec: PQ_DOC },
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
      id: "d-ai", icon: "agent", title: "AI-model defences",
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
const evidenceHtml = (e: { text: string; to: string }) => `<li><a href="${esc(repoHref(e.to))}" target="_blank" rel="noopener">${esc(e.text)}</a></li>`;

export function defencesHtml(ds: Defence[] = securityDefences()): string {
  return `<section class="sd" id="defences" aria-labelledby="defences-h">
<h2 id="defences-h">${esc("Four layers of defence")}</h2>
<div class="sd-grid">${ds.map((d) => `<article class="sd-c" id="${esc(d.id)}" aria-labelledby="${esc(d.id)}-h">
  <h3 id="${esc(d.id)}-h">${esc(d.title)}</h3>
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
export function stillClassical(f: PqFacts = pqFacts(), doc: string = repoText(PQ_DOC)): { intro: { doc: string; says: string }; rows: Classical[]; library: Quote } {
  const others = otherClassical(doc);
  // Since 4 Dec 2026 a money row's intent is hybrid (post-quantum.md's table, read by pqFacts): no longer a row here. A doc
  // that says it is classical again is refused, so this list is put back by a person, in the doc's words, not left short.
  if (!intentHybrid(f)) throw new Error(`${PQ_DOC} says a money row's intent is ${f.intent} alone: /security's list of what is still classical needs its row back`);
  return {
    // 22 Dec 2026: in our own words (it was a quote with a quote in it); the document's own denial stays what it rests on.
    intro: { doc: PQ_DOC, says: "These parts still use today's cryptography. We call nothing here quantum-proof." },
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
  return `<section class="two sk" id="classical" aria-labelledby="classical-h">
<div class="two-h"><h2 id="classical-h">${esc("What is still classical")}</h2><p>${esc(c.intro.says)}</p><p>${outLink(repoHref(c.intro.doc), "post-quantum.md")}</p></div>
<div><ul class="sk-rows">${c.rows.map((r) => `<li><div class="sk-w"><b>${esc(r.what)}</b><code>${esc(r.alg)}</code></div><div class="sk-y"><p>${quoted(r.why)} ${outLink(repoHref(PQ_DOC, r.anchor), "post-quantum.md")}</p>
<details class="fold"><summary>${esc(r.then ? "What holds meanwhile, and what changes it" : "What holds meanwhile")}</summary><ul class="pl"><li>${quoted(r.meanwhile)}</li>${r.then ? `<li><span class="sk-m">${esc("When platforms ship it:")}</span> ${quoted(r.then)}</li>` : ""}</ul></details></div></li>`).join("")}</ul>
<p class="sk-lib">${esc("The post-quantum library, in its own words:")} ${quoted(c.library)} ${source(c.library)}</p></div>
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
  return `<section class="two sr" id="report" aria-labelledby="report-h">
<div class="two-h"><h2 id="report-h">${esc("Report a vulnerability")}</h2><p>${esc("Privately, through GitHub's private vulnerability reporting.")} ${quoted(never)}</p></div>
<div><ol class="rows sr-steps">${steps.map(([when, what]) => `<li class="row"><span class="t"><b>${esc(`Within ${when}`)}</b><span>${esc(what)}</span></span></li>`).join("")}</ol>
<p class="sr-go"><a class="btn primary" href="${esc(ADVISORY_NEW)}" target="_blank" rel="noopener">${esc("Report privately on GitHub")}</a>${outLink(repoHref(SECURITY_DOC), "SECURITY.md: scope and handling")}${outLink(`${SITE_URL}/.well-known/security.txt`, "security.txt")}</p></div>
</section>`;
}
