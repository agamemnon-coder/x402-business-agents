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
import { esc, icon } from "./ui.js";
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

export const INVARIANTS_CSS = `
.sxi { display: grid; gap: 18px; }
.sxi-head { display: grid; gap: 8px; max-width: 46em; }
.sxi-head h2 { margin: 0;  line-height: 1.1; letter-spacing: -.035em; }
.sxi-head p { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.5; }
ol.sxi-stack { position: relative; list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; counter-reset: inv; }
ol.sxi-stack::before { content: ""; position: absolute; left: 33px; top: 20px; bottom: 20px; width: 1px; background: var(--line); }
ol.sxi-stack::after { content: ""; position: absolute; left: 30px; top: 20px; width: 7px; height: 46px; border-radius: 4px; background: none; opacity: 0; }

ol.sxi-stack > li { counter-increment: inv; position: relative; display: grid; grid-template-columns: 68px minmax(0, 1fr) auto; gap: 6px 16px; align-items: center; padding: 14px 18px 14px 0; border-radius: 18px; min-width: 0;
  background: color-mix(in srgb, var(--surface) 62%, transparent); border: 1px solid var(--line); }
ol.sxi-stack > li:nth-child(2) { margin-left: 10px; } ol.sxi-stack > li:nth-child(3) { margin-left: 20px; } ol.sxi-stack > li:nth-child(4) { margin-left: 30px; }
ol.sxi-stack > li:nth-child(5) { margin-left: 20px; } ol.sxi-stack > li:nth-child(6) { margin-left: 10px; }
.sxi-n { position: relative; z-index: 1; justify-self: center; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; color: var(--muted); background: var(--card); border: 1px solid var(--line); }
.sxi-t { display: grid; gap: 4px; min-width: 0; }
.sxi-t b { font-size: 16px; line-height: 1.35; color: var(--text); }
.sxi-t span { font-size: 14px; color: var(--muted); overflow-wrap: anywhere; }
.sxi-t code { font: 400 14px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); }
.sxi-k { font-size: 14px; color: var(--muted); white-space: nowrap; }
.sxi-k::before { content: "0" counter(inv); }
.sxi-t a.pf { display: inline-flex; align-items: center; min-height: 28px; font-size: 14px; }
@media (max-width: 640px) { ol.sxi-stack > li { grid-template-columns: 54px minmax(0, 1fr); margin-left: 0 !important; padding-right: 14px; } .sxi-k { display: none; } ol.sxi-stack::before { left: 26px; } ol.sxi-stack::after { left: 23px; } }
.sxq { display: grid; gap: 16px; } ul.sxq-r { list-style: none; margin: 0; padding: 0; } .sxq-l { margin: 0; }
`;

export function invariantsHtml(list: readonly Invariant[] = checkInvariants()): string {
  return `<section class="sxi" id="invariants" aria-labelledby="sxi-h"><div class="sxi-head"><h2 id="sxi-h">${esc("Seven layers a payment passes")}</h2><p>${esc("Each one a promise about money, the function that holds it and the tests that check it.")} ${outLink(repoHref("docs/assurance.md"), "The assurance case")}</p></div>
<ol class="sxi-stack">${list.map((i) => `<li id="${esc(i.id)}"><span class="sxi-n" aria-hidden="true">${icon(i.icon, 19)}</span><span class="sxi-t"><b>${esc(i.title)}</b><span>${outLink(repoHref(i.file), `${i.fn} · ${i.file}`)} ${i.tests.map((t) => outLink(repoHref(t), t.replace(/^test\//, ""))).join(" ")}</span></span><span class="sxi-k" aria-hidden="true"></span></li>`).join("")}</ol></section>`;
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
  return `<section class="sxq" id="hybrid" aria-labelledby="sxq-h"><div class="sxi-head"><h2 id="sxq-h">${esc("Two signatures on an approval")}</h2><p>${esc("Your passkey signs the exact terms. A second key, built to withstand quantum computers, signs the same terms. Your passkey unlocks it, so you confirm once.")}</p></div>
${diagramHtml({ id: "sxq-d", label: h.label, wide: h.wide, narrow: h.narrow })}
<ul class="card rows sxq-r"><li class="row"><span class="t"><b>${esc("Neither counts alone")}</b><span>${esc("Once your company has such a key, a payment with either signature missing or wrong is refused.")}</span></span></li>
<li class="row"><span class="t"><b>${esc("If your device can't hold the second key")}</b><span>${esc("Your passkey signs alone, and Purser says so. The passkey's own signature is still a classical one.")}</span></span></li>
<li class="row"><span class="t"><b>${esc("The records too")}</b><span>${esc(`The audit log's checkpoints carry two signatures (${f.schemeWords}); both must verify.`)}</span></span></li></ul>
<p class="sxq-l">${outLink(repoHref(PQ_DOC, "#hybrid-post-quantum-approval-passkey--ml-dsa-87-today"), "How it works, and what it does not claim")}</p></section>`;
}
