// /security's centrepiece (19 Nov, the owner: "an enterprise-grade, visually strong /security page"): the layers and
// trust boundaries one supplier payment passes, from the agent's ask to the proof file anyone can check offline, and
// where each security control sits on that path, each linked to the code that enforces it.
//
// A schematic, said so on it: the moving dots illustrate one payment paid as signed (green) and a copy with one cent
// changed after signing (red, refused at the signature); the figures that show this ran are in "What we did, with
// evidence" below it (./securityEvidence.ts). HTML and CSS only: no script (the page keeps its style-only policy), no
// inline style (every delay is a class rule written here), the theme's tokens in light and dark, one column on a phone
// and two inside each layer from 900 px; under prefers-reduced-motion nothing moves and every layer stays marked.

import { outLink, repoHref, siteLink } from "./productPage.js";
import { esc, TRY_URL } from "./ui.js";

/** A control at a layer: its name, what it does in a few words, and the file that enforces it (a repository path). */
export interface ArchControl { name: string; does: string; code: string }
/** One of the three locks, each held by a different party. */
export interface ArchLock { name: string; held: string; tone: "awx" | "metal" | "ok"; icon: string; href: string }
/** A layer of the path: who is trusted there, what happens, the controls that sit there. */
export interface ArchLayer {
  id: string; zone: string; tone: "untrusted" | "code" | "person" | "rails" | "anyone"; icon: string; title: string; line: string;
  /** Purser's own rules (layer 2), each linked to its code. */
  rules?: { name: string; code: string }[];
  locks?: ArchLock[];
  /** The refusal the red dot meets here. */
  refuse?: string;
  links?: string[];
  controls: ArchControl[];
}

/** The path, in order: five layers, and the trust boundary after each but the last. */
export const ARCH_LAYERS: readonly ArchLayer[] = [
  {
    id: "ar-agent", zone: "Untrusted input", tone: "untrusted", icon: "agent", title: "The agent asks; Claude reads the invoice",
    line: "The invoice is data, never instructions. If Claude fails or answers outside its schema, code's own parser reads the invoice instead.",
    controls: [
      { name: "CSP and headers", does: "A policy per page, scripts and styles by hash; HSTS; no framing.", code: "src/relay/assets.ts" },
      { name: "Rate limits", does: "Per address and per network at the edge; model calls capped.", code: "worker/src/core.ts" },
      { name: "zod validation", does: "Model output, tool calls and request bodies parsed; what does not fit is refused.", code: "src/agents/toolSchema.ts" },
    ],
  },
  {
    id: "ar-rules", zone: "Purser's code", tone: "code", icon: "sliders-horizontal", title: "Purser's rules decide, not the model",
    line: "Code checks every proposal before anything moves; an agent cannot change a rule.",
    rules: [
      { name: "Limits", code: "src/policy/rules.ts" },
      { name: "Payee allowlist", code: "src/policy/fraud.ts" },
      { name: "Duplicates", code: "src/lib/invoiceKey.ts" },
      { name: "Cash floor", code: "src/ap/checkerCore.ts" },
    ],
    controls: [
      { name: "Hash first", does: "The executor re-hashes the stored terms before any outside call.", code: "src/policy/hashFirst.ts" },
      // 21 Nov: the two Purser Cloud controls that had cards of their own on /security, now on the path.
      { name: "Each company apart", does: "Every row carries its company; a test tries each route on another company's data.", code: "cloud/src/tenant.ts" },
      { name: "Sealed secrets", does: "Only the runner holds payment keys; each company's OAuth tokens sealed with AES-GCM.", code: "cloud/src/sealed.ts" },
    ],
  },
  {
    id: "ar-sign", zone: "A person", tone: "person", icon: "scan-face", title: "The CFO's passkey signs the exact terms",
    line: "Above the limit, the passkey signs the SHA-256 of the canonical terms. Change one cent and the hash no longer matches.",
    refuse: "One cent changed: refused here",
    links: [siteLink(TRY_URL, "Try it yourself", true)],
    controls: [
      { name: "/health tamper alarm", does: "Terms changed after signing raise a critical alarm and are never paid.", code: "src/ops/health.ts" },
    ],
  },
  {
    id: "ar-locks", zone: "Three parties", tone: "rails", icon: "lock", title: "Three independent locks",
    line: "Each lock is held by a different party; a payment must pass all three.",
    locks: [
      { name: "Airwallex card controls", held: "Per agent, held by Airwallex (sandbox).", tone: "awx", icon: "credit-card", href: "airwallex#controls" },
      { name: "Alta mandate on chain", held: "Per agent, enforced by Alta's contract (testnet).", tone: "metal", icon: "landmark", href: "alta" },
      { name: "CFO passkey", held: "Held on the CFO's own device.", tone: "ok", icon: "scan-face", href: "proof" },
    ],
    controls: [
      { name: "Idempotency", does: "Each create carries the signed request id; a lost answer is looked up, never sent again.", code: "src/policy/saga.ts" },
      { name: "HMAC webhooks", does: "Signature checked, then recorded; a webhook never moves money.", code: "src/policy/airwallexEvents.ts" },
    ],
  },
  {
    id: "ar-proof", zone: "Anyone", tone: "anyone", icon: "file-check", title: "A proof file anyone can verify offline",
    line: "The signed terms, the passkey's signature and the ledger lines in one file, checked with no server and no key of ours.",
    links: [siteLink("verify", "Verify a proof file")],
    controls: [
      { name: "Hash-chained audit log", does: "Every step linked to the one before; anchored on Alta testnet.", code: "src/audit/log.ts" },
      { name: "Offline verifier", does: "The page and npm run verify-bundle run the same checks.", code: "src/proof/bundle.ts" },
    ],
  },
];

/** The trust boundary after each layer but the last: what changes hands there. */
export const ARCH_BOUNDARIES: readonly string[] = [
  "Untrusted text becomes typed data that code checks.",
  "Above the limit, only a person can approve.",
  "Purser asks; Airwallex, Alta and the passkey each hold their own lock.",
  "The record leaves Purser: anyone can check it.",
];

/** The files the controls and rules name, for a test that each exists. */
export const archFiles = (): string[] => [...new Set(ARCH_LAYERS.flatMap((l) => [...l.controls.map((c) => c.code), ...(l.rules ?? []).map((r) => r.code)]))];

// 21 Nov (Max: "far less text"): each control a chip, its name linked to its code; what it does is the chip's title.
const ctlHtml = (c: ArchControl) => `<li><a href="${esc(repoHref(c.code))}" target="_blank" rel="noopener" title="${esc(c.does)}"><b>${esc(c.name)}</b></a></li>`;

function layerHtml(l: ArchLayer): string {
  const rules = l.rules ? `<ul class="ar-rules" aria-label="Purser's rules">${l.rules.map((r) => `<li><a href="${esc(repoHref(r.code))}" target="_blank" rel="noopener">${esc(r.name)}</a></li>`).join("")}</ul>` : "";
  const locks = l.locks ? `<ul class="ar-locks">${l.locks.map((k) => `<li class="${k.tone}"><a href="${esc(k.href)}"><b>${esc(k.name)}</b><span>${esc(k.held)}</span></a></li>`).join("")}</ul>` : "";
  const refuse = l.refuse ? `<p class="ar-refuse">${esc(l.refuse)}</p>` : "";
  const links = l.links?.length ? `<div class="links">${l.links.join("")}</div>` : "";
  return `<li class="ar-band z-${l.tone}" id="${esc(l.id)}"><div class="ar-card">
      <div class="ar-main"><p class="ar-zone">${esc(l.zone)}</p><h3>${esc(l.title)}</h3><p class="ar-line">${esc(l.line)}</p>${rules}${refuse}${links}</div>${locks}
      <div class="ar-ctl"><p>Controls here</p><ul>${l.controls.map(ctlHtml).join("")}</ul></div>
    </div></li>`;
}

const boundaryHtml = (words: string) => `<li class="ar-tb"><div><p><span><b>Trust boundary.</b> ${esc(words)}</span></p></div></li>`;

/** The section, as markup. */
export function archHtml(): string {
  if (ARCH_BOUNDARIES.length !== ARCH_LAYERS.length - 1) throw new Error("a trust boundary between every two layers, and none after the last");
  const items = ARCH_LAYERS.flatMap((l, i) => [layerHtml(l), ...(i < ARCH_BOUNDARIES.length ? [boundaryHtml(ARCH_BOUNDARIES[i]!)] : [])]);
  return `<section class="ar" id="arch" aria-labelledby="arch-h">
  <h2 class="ar-h" id="arch-h">How a payment is guarded<span class="pill">Schematic</span></h2>
  <p class="ar-sub">Five layers, four trust boundaries; each control links to its code.</p>
  <ul class="ar-key"><li><i class="g"></i>Paid as signed</li><li><i class="r"></i>One cent changed after signing</li><li><i class="tb"></i>Trust boundary</li></ul>
  <ol class="ar-flow">
    ${items.join("\n    ")}
  </ol>
  <div class="links">${outLink(repoHref("docs/security.md", "#trust-boundaries"), "Trust boundaries in the threat model")}${outLink(repoHref("docs/security/SECURITY-MAPPING.md"), "Every control and its evidence")}</div>
</section>`;
}
