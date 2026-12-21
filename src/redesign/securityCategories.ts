// /security by category (21 Nov, Max: "security page is still not upgraded"; the design language of /proof): six
// categories, each one short line, its figures as tiles (each tile one link to its committed record, a ring where the
// figure is a share of a whole), its controls as chips linked to the code, and its depth folded. Nothing is typed in:
// every figure is an item of ./securityEvidence.ts (read from its record there), a tile of the committed evidence wall
// (docs/evidence/evidence-wall.json), or read below from its doc; every quoted line is checked word for word against
// its doc (docLine), so a doc that no longer says it is an error, never a guess.

import { outLink, repoHref, repoText } from "./productPage.js";
import { committedWall, type EvidenceWall } from "./evidenceWall.js";
import { EV_TAG_WORDS, evidenceItems, fromWall, itemHref, securityEvidence, type EvGroup, type EvItem } from "./securityEvidence.js";
import { CI_CSS, ciChecksHtml } from "./ciChecks.js";
import { esc } from "./ui.js";

/** A doc as running text: bold and code marks out, line breaks as spaces. */
const flat = (path: string) => repoText(path).replace(/\*\*|`/g, "").replace(/\s+/g, " ");
/** A sentence a doc says, word for word, with a link to it; a doc that no longer says it: an error. */
export function says(doc: string, quote: string, anchor = ""): string {
  if (!flat(doc).includes(quote)) throw new Error(`${doc} no longer says: ${quote}`);
  return `“${esc(quote)}” ${outLink(repoHref(doc, anchor), doc.split("/").pop()!)}`;
}

export const OPA_DOC = "docs/policy-opa.md";
export const OPA_TEST = "test/policy-rego.test.ts";
/** The cases on which the Rego export and Purser's own code agree, as docs/policy-opa.md states them. */
export function opaCases(text: string = flat(OPA_DOC)): string {
  const m = /holds them equal on ([\d,]+) cases, every one identical/.exec(text);
  if (!m) throw new Error(`${OPA_DOC} no longer says on how many cases the Rego and Purser's code agree`);
  return m[1]!;
}

/** A control or rule, in a few words, linked to the code or doc that holds it (a repository path, or a page of the site). */
export interface SecPoint { text: string; to: string }
/** One category: its figures (each an evidence item), its controls, and its depth (folds, each a summary and its lines). */
export interface SecCategory { id: string; icon: string; nav: string; title: string; line: string; pill?: string; items: EvItem[]; points: SecPoint[]; folds: { id?: string; summary: string; html: string }[] }

const pointHref = (p: SecPoint) => (/^(src|cloud|worker|docs|test|policy|formal)\/|^[A-Z]+\.md$/.test(p.to) ? repoHref(p.to.split("#")[0]!, p.to.includes("#") ? `#${p.to.split("#")[1]}` : "") : p.to);

/** The "If the approver is unavailable" lines, passed in by ./security.ts (they are read there from docs/security.md). */
export interface CategoryInputs { away: string[]; awayLink: string; groups?: EvGroup[]; wall?: EvidenceWall | null }

/** The six categories, in the page's order. Every evidence item of ./securityEvidence.ts is in exactly one. */
export function securityCategories(o: CategoryInputs): SecCategory[] {
  const w = o.wall === undefined ? committedWall() : o.wall;
  const items = evidenceItems(o.groups ?? securityEvidence(w));
  const ev = (id: string) => {
    const i = items.find((x) => x.id === id);
    if (!i) throw new Error(`/security: no evidence item ${id}`);
    return i;
  };
  const opa: EvItem = { id: "c-opa", fig: opaCases(), label: "policy cases where the OPA (Rego) export decides as Purser's code", note: "An export, not a second engine: Purser enforces in its own code and at the rails. The test runs every case through both, in CI on every change; the count as the doc states it.", tag: "ci", rec: OPA_DOC, also: [repoHref(OPA_TEST), OPA_TEST.split("/").pop()!] };
  return [
    {
      id: "c-approval", icon: "scan-face", nav: "Approval", title: "Approval and signatures",
      line: "Above the limits, the CFO's passkey (Face ID) signs the SHA-256 of the exact terms. Change one cent and the signature no longer matches.",
      items: [fromWall("c-try-cent", "try-cent", w), fromWall("c-soak-cent", "soak-negatives", w), fromWall("c-hash", "approval-hash", w), ev("e-tamper")],
      points: [
        { text: "Terms re-hashed before any call", to: "src/policy/hashFirst.ts" },
        { text: "Changed terms raise an alarm", to: "src/ops/health.ts" },
        { text: "The private key stays on the phone", to: "docs/security/key-management.md#roles" },
        { text: "Check a proof file yourself", to: "verify" },
      ],
      folds: [{ id: "unavailable", summary: "If the approver is unavailable", html: `<ul class="pl">${[...o.away.map((l) => esc(l)), o.awayLink].map((l) => `<li>${l}</li>`).join("")}</ul>` }],
    },
    {
      id: "c-limits", icon: "sliders-horizontal", nav: "Limits", title: "Limits and policy",
      line: "The CFO's policy is code: it checks every proposal before anything moves, and an agent cannot change a rule.",
      items: [fromWall("c-worst", "worst-case", w), fromWall("c-alta-refused", "alta-series-refused", w), fromWall("c-held", "try-held", w), opa],
      points: [
        { text: "Limits", to: "src/policy/rules.ts" },
        { text: "Payee allowlist", to: "src/policy/fraud.ts" },
        { text: "Duplicates", to: "src/lib/invoiceKey.ts" },
        { text: "Cash floor", to: "src/ap/checkerCore.ts" },
        { text: "The policy in Rego", to: "policy/purser.rego" },
      ],
      folds: [{ summary: "The policy in OPA (Rego)", html: `<ul class="pl"><li>${says(OPA_DOC, "It is an export, not a second engine.", "#what-it-is")}</li><li>${says(OPA_DOC, "Purser still enforces in its own code and at the rails, whatever OPA answers: Purser never reads the Rego, and changing a rule in it changes nothing Purser does.", "#what-it-is")}</li><li>${outLink(repoHref(OPA_TEST), OPA_TEST)} ${outLink(repoHref("docs/cfo-policy.md"), "The CFO policy")}</li></ul>` }],
    },
    {
      id: "c-agents", icon: "agent", nav: "Agents", title: "Agents and keys",
      line: "Each agent pays under its own mandate and card limits and holds only its own key; a model holds none.",
      items: [ev("e-hostile"), fromWall("c-card-cent", "card-cent", w), fromWall("c-mandate", "alta-refusals", w), fromWall("c-passkeys", "passkeys-onchain", w)],
      points: [
        { text: "One mandate per agent", to: "docs/security.md#least-privilege" },
        { text: "No agent can use an owner key", to: "test/no-owner-key.test.ts" },
        { text: "A pause revokes the mandate", to: "src/policy/pause.ts" },
        { text: "Keys rotated and revoked", to: "docs/security/key-management.md#rotation" },
      ],
      folds: [{ summary: "Least privilege, in the docs' words", html: `<ul class="pl"><li>${says("docs/security.md", "No agent has or can use an owner key", "#least-privilege")}</li><li>${says("docs/security.md", "Models: no key, URL, credential or tool.", "#least-privilege")}</li><li>${says("docs/security/key-management.md", "Each person: their passkey's private key, which never leaves their device; Purser holds the public key only.", "#roles")}</li><li>${says("docs/security/key-management.md", "API keys, admin keys and enrolment secrets as SHA-256 only", "#storage-and-distribution")}</li></ul>` }],
    },
    {
      id: "c-money", icon: "arrow-left-right", nav: "Money", title: "Money movement", pill: "Test money only",
      line: "Each payment takes an atomic hold, runs once under its signed request id, and moves test money only: the Airwallex sandbox and Alta testnet.",
      items: [fromWall("c-holds", "holds-at-once", w), ev("e-formal"), fromWall("c-two-locks", "two-locks", w), fromWall("c-replay", "awx-replay", w)],
      points: [
        { text: "Idempotent creates", to: "src/policy/saga.ts" },
        { text: "A webhook never moves money", to: "src/policy/airwallexEvents.ts" },
        { text: "Hash-chained audit log", to: "src/audit/log.ts" },
        { text: "Three independent locks", to: "#ar-locks" },
      ],
      folds: [],
    },
    {
      id: "c-testing", icon: "flask-conical", nav: "Testing", title: "Testing and assurance",
      line: "Attacked, fuzzed, model-checked and proven on purpose; every change runs the checks in CI.",
      items: [ev("e-attacks"), ev("e-zerotrust"), ev("e-redteam"), ev("e-chaos"), ev("e-fuzz"), fromWall("c-dafny", "formal-dafny", w), ev("e-mutation"), ev("e-scan"), ev("e-pinned")],
      points: [],
      folds: [{ id: "ci-fold", summary: "Checked on every change", html: ciChecksHtml() }],
    },
    {
      id: "c-data", icon: "database", nav: "Data", title: "Data, privacy and governance",
      line: "Each company's data is kept apart and its tokens sealed; audit evidence is never rewritten. The threat model and the controls are written down.",
      items: [ev("e-stride"), ev("e-mapping"), ev("e-requirements"), ev("e-openssf"), ev("e-continuity"), ev("e-report")],
      points: [
        { text: "Each company apart", to: "cloud/src/tenant.ts" },
        { text: "Tokens sealed (AES-256-GCM)", to: "cloud/src/sealed.ts" },
        { text: "GDPR rights in the product", to: "privacy" },
        { text: "Report a vulnerability", to: "SECURITY.md" },
      ],
      folds: [{ summary: "Retention, in the doc's words", html: `<ul class="pl"><li>${says("docs/privacy/retention.md", "Never rewrite audit evidence.", "#principles")}</li><li>${says("docs/privacy/retention.md", "Touch one company only.", "#principles")}</li><li>${says("docs/privacy/data-inventory.md", "An engineering inventory, not legal advice.")}</li></ul>` }],
    },
  ];
}

/** A figure's tile: one link to its record (the whole tile), the figure, its words and where it ran. */
export const tileHtml = (i: EvItem) => `<li id="${esc(i.id)}"><a class="sc-t" href="${esc(itemHref(i))}" target="_blank" rel="noopener" data-rec="${esc(i.rec)}"><b class="sc-f">${esc(i.fig)}</b><span class="sc-l">${esc(i.label)}</span><span class="sc-tag t-${i.tag}">${esc(EV_TAG_WORDS[i.tag])}</span></a></li>`;

/** What each figure is: its note in its record's words, with its record and any second link. */
const notesHtml = (items: EvItem[]) => `<ul class="pl">${items.map((i) => `<li><b>${esc(i.fig)}</b> ${esc(i.label)}. ${esc(i.note)} ${outLink(repoHref(i.rec, i.anchor ?? ""), i.rec.split("/").pop()!)}${i.also ? ` ${outLink(i.also[0], i.also[1])}` : ""}</li>`).join("")}</ul>`;

const pointHtml = (p: SecPoint) => {
  const href = pointHref(p), out = /^https?:/.test(href);
  return `<li><a href="${esc(href)}"${out ? ' target="_blank" rel="noopener"' : ""}>${esc(p.text)}</a></li>`;
};

/** One category: a line of the list that opens in place, with its figures, its controls and its depth. */
export function categoryHtml(c: SecCategory): string {
  const folds = [{ summary: "What each figure is", html: notesHtml(c.items) }, ...c.folds];
  return `<details class="sc" id="${esc(c.id)}"><summary><span><b>${esc(c.title)}</b><small>${esc(c.line)}</small></span></summary><div class="sx-in">
  <ul class="sc-ts">${c.items.map(tileHtml).join("")}</ul>
  ${c.points.length ? `<ul class="sc-pts" aria-label="${esc("Controls, each linked to its code")}">${c.points.map(pointHtml).join("")}</ul>` : ""}
  <div class="sc-folds">${folds.map((f) => `<details class="fold"${f.id ? ` id="${esc(f.id)}"` : ""}><summary>${esc(f.summary)}</summary>${f.html}</details>`).join("")}</div></div></details>`;
}
