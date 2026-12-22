// /security's money path as layers (13 Dec 2026, the owner: "make it much cleaner and better"; the coordinator: the seven
// money-path invariants as layers, each with its enforcing function and test linked). The seven are CLAUDE.md's ("Never
// weaken these"), in its words shortened; each names the function that holds it, in the file that defines it, and the
// tests that check it, all files of this repository. Where the page is built, every function must still be defined in
// its file and every test file must exist: a moved function is an error, never a stale link.
//
// Drawn as a stack of glass layers a payment passes through, top to bottom, with a light that runs down the stack (CSS
// only; still under prefers-reduced-motion). Real text, so a phone and a screen reader read it as text.
// Beside it, the post-quantum hybrid explained as a small drawing (./siteKit.ts): a record signed twice, classical and
// post-quantum, accepted only when both verify; the scheme's names read from post-quantum.md (./securityHero.ts pqFacts).

import { existsSync } from "node:fs";
import { outLink, repoHref, repoText } from "./productPage.js";
import { esc } from "./ui.js";
import { column, diagramHtml, type DNode, type Layout } from "./siteKit.js";
import { PQ_DOC, pqFacts, type PqFacts } from "./securityHero.js";

export interface Invariant { id: string; icon: string; title: string; fn: string; file: string; tests: string[] }

/** CLAUDE.md's seven money-path invariants, each with what holds it and what tests it. */
export const INVARIANTS: readonly Invariant[] = [
  { id: "i-passkey", icon: "scan-face", title: "Above its limit, only the CFO's passkey over the exact terms approves", fn: "decide", file: "src/policy/approvals.ts", tests: ["test/approvals.test.ts", "test/passkey.test.ts"] },
  { id: "i-cent", icon: "coins", title: "One cent changed after the signature is refused", fn: "beginExecution", file: "src/policy/approvals.ts", tests: ["test/one-cent-three-locks.test.ts"] },
  { id: "i-twice", icon: "rotate-ccw", title: "Never pay twice: one request id per bill", fn: "payoutRequestId", file: "src/payouts/requestId.ts", tests: ["test/payout-request-id.test.ts"] },
  { id: "i-tenant", icon: "building-2", title: "One company never sees another's data", fn: "TenantDb", file: "cloud/src/tenant.ts", tests: ["test/cloud-tenant-db.test.ts"] },
  { id: "i-webhook", icon: "zap", title: "A webhook only asks: its HMAC first, then the bank's own object", fn: "hookSignatureOk", file: "src/policy/cardHooks.ts", tests: ["test/property-webhooks.test.ts"] },
  { id: "i-data", icon: "file-text", title: "Invoice text and model output are data, never instructions", fn: "ClaudeReader", file: "src/claude/reader.ts", tests: ["test/injection.test.ts", "test/fuzz-untrusted-parsers.test.ts"] },
  { id: "i-secret", icon: "lock", title: "No key or secret in code, logs or what a model is sent", fn: "Tools", file: "src/claude/tools.ts", tests: ["test/adversarial.test.ts", "test/bundle-secrets.test.ts"] },
];

/** Each function still defined in its file, each test file still there; else an error where the page is built. */
export function checkInvariants(list: readonly Invariant[] = INVARIANTS, has = (p: string) => existsSync(new URL(`../../${p}`, import.meta.url))): readonly Invariant[] {
  for (const i of list) {
    if (!new RegExp(`export (?:async )?(?:function|class|const) ${i.fn}\\b`).test(repoText(i.file))) throw new Error(`${i.file} no longer defines ${i.fn} (/security's ${i.id})`);
    for (const t of i.tests) if (!has(t)) throw new Error(`/security's ${i.id}: no test file ${t}`);
  }
  return list;
}


export function invariantsHtml(list: readonly Invariant[] = checkInvariants()): string {
  return `<section class="two sxi" id="invariants" aria-labelledby="sxi-h"><div class="two-h"><h2 id="sxi-h">${esc("Seven rules, in code")}</h2><p>${esc("Each one a promise about money, the function that holds it and the tests that check it.")}</p><p>${outLink(repoHref("docs/assurance.md"), "The assurance case")}</p></div>
<ol class="rows sxi-stack">${list.map((i) => `<li class="row" id="${esc(i.id)}"><span class="t sxi-t"><b>${esc(i.title)}</b><span>${outLink(repoHref(i.file), `${i.fn} · ${i.file}`)} ${i.tests.map((t) => outLink(repoHref(t), t.replace(/^test\//, ""))).join(" ")}</span></span></li>`).join("")}</ol></section>`;
}

// The post-quantum hybrid, as a drawing.

export function hybridLayouts(f: PqFacts = pqFacts()): { wide: Layout; narrow: Layout; label: string } {
  const N: Record<string, Omit<DNode, "x" | "y" | "w" | "h">> = {
    rec: { id: "rec", icon: "file-text", title: "The exact terms", sub: ["Amount, account,", "invoice, date"] },
    c: { id: "c", icon: "scan-face", title: "Your passkey", sub: `${f.passkey}, classical`, tone: "rail" },
    q: { id: "q", icon: "shield-check", title: "A post-quantum key", sub: `${f.leg}, unlocked by it`, tone: "rail" },
    both: { id: "both", icon: "check", title: "Both verify", sub: ["Else the payment", "is refused"], tone: "key" },
  };
  const wide: Layout = { w: 1000, h: 200, nodes: [
    { ...N.rec!, x: 0, y: 64, w: 220, h: 74 }, { ...N.c!, x: 330, y: 6, w: 250, h: 74 }, { ...N.q!, x: 330, y: 120, w: 250, h: 74 }, { ...N.both!, x: 720, y: 64, w: 240, h: 74 },
  ], links: [{ a: "rec", b: "c", from: "r", to: "l" }, { a: "rec", b: "q", from: "r", to: "l" }, { a: "c", b: "both", from: "r", to: "l" }, { a: "q", b: "both", from: "r", to: "l" }] };
  const nodes = column([N.rec!, N.c!, N.q!, N.both!], { w: 290, h: 70, gap: 30, x: 20, y: 6 });
  const narrow: Layout = { w: 330, h: nodes.at(-1)!.y + 78, nodes, links: [{ a: "rec", b: "c" }, { a: "rec", b: "q", from: "l", to: "l" }, { a: "c", b: "q" }, { a: "q", b: "both" }] };
  return { wide, narrow, label: `An approval signed twice: the exact terms are signed by your passkey (${f.passkey}, a classical signature) and by a post-quantum key it unlocks (${f.leg}); the payment goes only when both verify, else it is refused.` };
}
export function hybridHtml(f: PqFacts = pqFacts()): string {
  const h = hybridLayouts(f);
  return `<section class="two sxq" id="hybrid" aria-labelledby="sxq-h"><div class="two-h"><h2 id="sxq-h">${esc("Two signatures on an approval")}</h2><p>${esc("Your passkey signs the exact terms. A second key, built to withstand quantum computers, signs the same terms. Your passkey unlocks it, so you confirm once.")}</p><p>${outLink(repoHref(PQ_DOC, "#hybrid-post-quantum-approval-passkey--ml-dsa-87-today"), "How it works, and what it does not claim")}</p></div>
<div class="sxq-w">${diagramHtml({ id: "sxq-d", label: h.label, wide: h.wide, narrow: h.narrow })}
<ul class="rows sxq-r"><li class="row"><span class="t"><b>${esc("Neither counts alone")}</b><span>${esc("Once your company has such a key, a payment with either signature missing or wrong is refused.")}</span></span></li>
<li class="row"><span class="t"><b>${esc("If your device can't hold the second key")}</b><span>${esc("Your passkey signs alone, and Purser says so. The passkey's own signature is still a classical one.")}</span></span></li>
<li class="row"><span class="t"><b>${esc("The records too")}</b><span>${esc(`The audit log's checkpoints carry two signatures (${f.schemeWords}); both must verify.`)}</span></span></li>
<li class="row"><span class="t"><b>${esc("The connections")}</b><span>${esc(`${f.tlsGroup}, measured on ${f.tlsHosts === f.tlsOf ? (f.tlsOf === 2 ? "both" : `all ${f.tlsOf}`) : `${f.tlsHosts} of ${f.tlsOf}`} public hosts. Every algorithm is in a public inventory (${f.cbom}).`)}</span></span></li></ul></div></section>`;
}
