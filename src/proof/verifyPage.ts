// /verify (15 Nov, "Verify it yourself"): drop or paste a /try proof bundle, and this browser checks it with WebCrypto,
// on this device. The checks are src/proof/bundle.ts's PROOF_VERIFY_JS, the very text `npm run verify-bundle` runs in
// Node. The page makes no server call at all (its CSP says connect-src 'none'); the sample bundles are in the page
// itself (docs/proof/, from a /try run). Every check is one line: pass or fail, with the values it compared.
// 4 Dec: Purser's signature on a bundle (Ed25519 + ML-DSA). 21 Dec: this page checks both halves, and the post-quantum
// signature beside the passkey's (pq_approval), with the site's own ML-DSA worker (/assets/pq-approval-worker.mjs, code
// of this origin). Where the worker cannot start, that half is shown NOT CHECKED, never a pass; npm run verify-bundle
// checks it.
// 24 Dec 2026 (the owner: "the buttons look ugly", "miss the visuals"): one sheet of white paper with the coloured engraved
// wave of the agents' cards (cloud/src/cardArtBuild.ts). You drop the file on it, and the answer comes back on it as a
// stamp: the verdict, who is paid, how much. The checks, the paste box, the samples to keep and "What this proves" wait
// behind closed lines. A file that fails is stamped in solid red, and its wave goes grey.
// 24 Dec 2026, later (two people who had never seen it): one word on the stamp (SIGNED, REFUSED, NOT VALID). The checks in
// plain sentences, the failed ones only when any fails; the hashes wait behind "For your IT and your auditor". A file
// that is not Purser's gets one line and no stamp. The full verdict stays in the status line a screen reader hears.

import { absoluteLinks } from "../ui/absoluteLinks.js";
import { ribbonPath } from "../../cloud/src/cardArtBuild.js";
import { esc, icon, iconSet, page } from "../redesign/ui.js";
import { webMcpJs } from "../redesign/webMcp.js";
import { PQ_WORKER_PATH } from "../../cloud/src/pqHybridUi.js";
import { REPO_URL } from "../submission/deck.js";
import { PROOF_BUNDLE_MAX_BYTES, PROOF_FORMAT, PROOF_MEANS, PROOF_REFUSAL_MEANS, PROOF_SAMPLES, PROOF_SIGNED_MEANS, PROOF_VERIFY_JS, proofSamplePath, type ProofResult } from "./bundle.js";

/** The line under the heading, word for word. */
export const VERIFY_BUNDLE_LEAD = "Purser gives you a file for each payment you sign. Check it here.";
/** What "What this proves" begins with, word for word. */
export const VERIFY_BUNDLE_LOCAL = "Your browser checks the file and sends nothing to us.";
/** The verdicts, word for word. */
export const VERIFY_BUNDLE_VERDICT = {
  valid: "VALID", validRefused: "Proof valid · payment refused", invalid: "NOT VALID", count: "every check passes ({n} of {n})",
  /** 4 Dec: a bundle whose ML-DSA signature this browser could not check (21 Dec: only when the worker cannot start). */
  partial: "{p} of {n} checks pass; the ML-DSA signature is NOT checked in this browser (npm run verify-bundle checks it)",
  /** 24 Dec: this page pins no key, so of a signed file it cannot say by whom: added to the headline, and the line. */
  signer: " · by whom is not known", unpinned: "{p} of {n} checks pass; whose keys signed this file is NOT checked here (npm run verify-bundle checks it, with --trust)",
  /** 24 Dec: more than one check, or another one than those two (a STARK proof), was not made here: named. */
  others: "{p} of {n} checks pass; NOT checked in this browser: {c} (npm run verify-bundle checks it)",
  failed: "{f} of {n} checks fail",
} as const;
/** The one word on the stamp (24 Dec 2026). "SIGNED" when every check that ran passes and the file records a payment. Never "PAID"
 *  (26 Dec 2026): anyone can make such a file with keys of their own, and this page cannot see whether money moved. */
export const VERIFY_STAMP = { paid: "SIGNED", refused: "REFUSED", valid: "VALID", invalid: "NOT VALID" } as const;
/** Under every stamp but the one of a file that fails: the page has no key to compare with. */
export const VERIFY_WHO = "This page cannot tell who signed.";
/** Each check in a plain sentence: when it passes, when it fails, and when this browser could not make it. */
export const VERIFY_PLAIN: Readonly<Record<string, readonly [string, string, string?]>> = {
  format: ["The file has the form of a Purser file.", "The file does not have the form of a Purser file."],
  "terms hash": ["This is the payment that was signed.", "The payment is not the one that was signed."],
  challenge: ["The signature belongs to this payment.", "The signature belongs to another payment."],
  "client data": ["It was signed on the page the file names.", "It was not signed on the page the file names."],
  "rp id": ["The key belongs to that page.", "The key belongs to another page."],
  "user verified": ["The signer's device asked for a face, a finger or a PIN.", "The signer's device asked for no face, finger or PIN."],
  signature: ["The signature is real.", "The signature is not real."],
  "post-quantum signature": ["The second signature is real.", "The second signature is not real.", "This browser could not check the second signature."],
  decision: ["What the file says Purser did fits the signature.", "What the file says Purser did does not fit the signature."],
  "asked terms": ["The payment that was asked is another one, so it was refused.", "The payment that was asked does not fit the refusal."],
  "ledger balance": ["The books in the file add up.", "The books in the file do not add up."],
  "ledger chain": ["The lines of those books fit together.", "A line in the books was changed."],
  "ledger payment": ["The payment is in those books.", "The payment in the file is not the one in the books."],
  "purser signature": ["Purser signed this file, and nothing changed since.", "Purser's own signature does not fit this file.", "This browser could not check Purser's own signature."],
  /** Both halves fit, by keys nobody pinned (this page pins none): never called Purser's. */
  "purser signature unpinned": ["", "", "This file was signed, and nothing in it changed since. This page cannot tell who signed it."],
  "stark proof": ["The payment fits the company's rules.", "The proof about the company's rules does not hold.", "This browser could not check the company's rules."],
  error: ["The file can be read.", "The file could not be read."],
};

/**
 * 19 Nov 2026 (live review: a big green "VALID 11 of 11" over a refused payment): the headline. A bundle whose decision
 * records a refusal (decision.outcome "refused", as src/proof/bundle.ts's checks read it) says the proof is valid and the
 * payment refused. Words only: the checks and their verdict are unchanged. The page runs this function's own text.
 */
export function verdictWords(ok: boolean, b: unknown, v: { valid: string; validRefused: string; invalid: string; signer: string }): string {
  if (!ok) return v.invalid;
  const d = b && typeof b === "object" ? (b as { decision?: unknown }).decision : null, by = b && typeof b === "object" && (b as { purser_signature?: unknown }).purser_signature !== undefined ? v.signer : "";
  return (d && typeof d === "object" && (d as { outcome?: unknown }).outcome === "refused" ? v.validRefused : v.valid) + by;
}
/**
 * The line beside the headline when some check was not made: which, and never the ML-DSA signature when that one was checked,
 * or when the browser could not check Ed25519 either (`purser`: the result's purser). The page runs this function's own text.
 */
export function uncheckedLine(checks: { check: string; ok: boolean; unchecked?: boolean }[], purser: Pick<ProofResult["purser"], "state" | "ml_dsa_only">, v: { partial: string; unpinned: string; others: string }): string {
  const names = checks.filter((c) => c.unchecked).map((c) => c.check);
  const mlDsa = names.every((n) => n === "post-quantum signature" || (n === "purser signature" && purser.ml_dsa_only === true));
  const line = mlDsa ? v.partial : names.length === 1 && names[0] === "purser signature" && purser.state === "unpinned" ? v.unpinned : v.others;
  return line.split("{p}").join(String(checks.filter((c) => c.ok).length)).split("{n}").join(String(checks.length)).split("{c}").join(names.join(", "));
}
/** The largest file the page reads. */
export const VERIFY_BUNDLE_MAX = PROOF_BUNDLE_MAX_BYTES;

/** The sheet's wave: fine lines in Purser's four inks, fading out towards the words. Drawn here once, never at random. */
const WAVE = `<svg class="wave" viewBox="0 0 900 560" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><defs>`
  + `<linearGradient id="vw-ink" gradientUnits="userSpaceOnUse" x1="120" y1="0" x2="900" y2="0"><stop offset=".04" stop-color="#1f3fd6"/><stop offset=".18" stop-color="#7429cf"/><stop offset=".36" stop-color="#cc1f73"/><stop offset=".72" stop-color="#cc1f73"/><stop offset=".86" stop-color="#1f3fd6"/><stop offset="1" stop-color="#007f78"/></linearGradient>`
  + `<linearGradient id="vw-fade"><stop offset=".14" stop-color="#fff" stop-opacity="0"/><stop offset=".44" stop-color="#fff"/></linearGradient>`
  + `<mask id="vw-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="900" height="560"><rect width="900" height="560" fill="url(#vw-fade)"/></mask></defs>`
  + `<g mask="url(#vw-mask)"><path d="${ribbonPath({ y: 280, tall: 262, n: 34, waves: 1.5, swell: 1.5, phase: 0.15, twist: 2.6 }, 900)}" fill="none" stroke="url(#vw-ink)" stroke-width="1.1" stroke-opacity=".62"/></g></svg>`;

// The sheet is paper in light and in dark, as the cards are, so its inks are fixed; the lines under it follow the page.
const CSS = `main.vfy { padding: 8px 0 32px; }
.sheet { --text: #0b1c2c; --muted: #46596a; --accent: #00706a; --btn-bg: #0b1c2c; --btn-ink: #fff; position: relative; isolation: isolate; overflow: hidden; display: grid; grid-template: 1fr auto auto 1fr / minmax(0, 1fr) minmax(0, 1fr); column-gap: 56px; min-height: clamp(440px, calc(100svh - 252px), 610px); padding: 32px 72px; border: 1px solid var(--line); border-radius: 12px; background: #fff; color: #0b1c2c; }
.wave { position: absolute; z-index: -1; inset: 0 0 0 auto; width: 72%; height: 100%; transition: opacity var(--dur-2) var(--ease), filter var(--dur-2) var(--ease); }
.head { grid-area: 2 / 1; } .head h1 { font-size: 64px; } .head .lead { margin-top: 20px; max-width: 17em; color: #0b1c2c; }
.act { grid-area: 3 / 1; margin-top: 32px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; }
${/* With no file yet, a sample is the one thing everyone can do; with one on the sheet, the next file is. */""}
.act::before { content: ""; order: 1; flex: 0 0 100%; } .act .lnk { order: 2; } .has .pick { order: 0; } .act .lnk + .lnk { margin-left: 12px; }
.act input[type=file] { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
.act .btn:has(input:focus-visible) { outline: 3px solid var(--accent); outline-offset: 3px; }
.act .lnk { min-height: 44px; padding: 0; border: 0; background: none; color: inherit; font: 560 17px/1.3 var(--font); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 5px; cursor: pointer; } .act .lnk:hover { text-decoration-thickness: 2px; }
.status { order: 3; flex: 0 0 100%; margin: 8px 0 0; font-size: 17px; font-weight: 640; overflow-wrap: anywhere; } .status:not(.bad) { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.slot { grid-area: 1 / 2 / -1; align-self: center; justify-self: end; width: min(100%, 460px); min-width: 0; }
.here { display: grid; place-content: center; justify-items: center; gap: 14px; min-height: 300px; border: 2px dashed #0b1c2c; border-radius: 12px; background: #fff; font-size: 21px; font-weight: 640; cursor: pointer; transition: transform var(--dur-2) var(--ease); }
.over .here { transform: scale(1.04); border-style: solid; }
.slip { display: grid; justify-items: start; padding: 34px 36px 36px; border: 1px solid #c5d1d6; border-radius: 12px; background: #fff; }
.slip p { margin: 0; max-width: 100%; overflow-wrap: anywhere; } .slip [hidden], .slip[hidden], .here[hidden] { display: none; }
.says { font-size: 17px; } .who { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-size: 24px; line-height: 1.25; font-weight: 640; }
.sum { margin-top: 6px !important; font-size: 50px; line-height: 1.05; font-weight: 720; font-stretch: 112%; letter-spacing: -.045em; } .why { margin-top: 12px !important; font-size: 18px; } .none .slip { padding-block: 34px; } .none .why { margin: 0 !important; font-size: 21px; line-height: 1.35; font-weight: 640; text-wrap: balance; }
.vv { margin-top: 28px; max-width: 100%; padding: 12px 20px 13px; border: 4px solid; border-radius: 12px; outline: 1.5px solid; outline-offset: 3px; transform: rotate(-4deg); overflow-wrap: anywhere; } .vv[hidden] { display: none; }
.vv b { display: block; text-wrap: balance; font-size: 30px; line-height: 1.1; font-stretch: 112%; font-weight: 720 !important; letter-spacing: -.03em; }
.vv.ok { color: #00706a; } .vv.part { color: #0b1c2c; } .vv.no, .vv.bad { color: #c42f08; } .vv.bad { border-color: #c42f08; background: #c42f08; } .vv.bad > * { color: #fff; }
@keyframes stamp { from { opacity: 0; transform: rotate(-9deg) scale(1.5); } } .vv { animation: stamp .32s var(--ease) both; }
.sheet.bad .wave { filter: grayscale(1); opacity: .4; }
.more { margin-top: 20px; }
.more details { border-top: 1px solid var(--line); } .more details:last-child { border-bottom: 1px solid var(--line); }
.more summary { display: flex; align-items: center; justify-content: space-between; min-height: 56px; font-size: 18px; cursor: pointer; list-style: none; } .more summary::-webkit-details-marker { display: none; }
.more summary .i { transition: transform var(--dur) var(--ease); } .more details[open] > summary .i { transform: rotate(180deg); }
.in { display: grid; gap: 16px; max-width: 860px; padding: 4px 0 28px; } .in:has(> #v-raw) { max-width: none; padding-bottom: 0; } .more #v-raw { border-bottom: 0; } .in > * { min-width: 0; margin: 0; } .in ul { padding-left: 20px; } .in li + li { margin-top: 8px; }
textarea { width: 100%; min-height: 120px; padding: 12px; font: 400 16px/1.45 var(--mono) !important; resize: vertical; }
.in > ul.plain { display: grid; padding: 0; list-style: none; font-size: 18px; } .in > ul.plain li { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 12px; padding: 8px 0; margin: 0; } ul.plain .i { margin-top: 3px; } ul.plain li.ok .i { color: var(--ok); } ul.plain li.bad { font-weight: 640; } ul.plain li.bad .i { color: var(--bad); }
ol.checks { display: grid; padding: 0; list-style: none; } ol.checks li.bad { order: -2; } ol.checks li.unk { order: -1; } ol.checks li { display: grid; grid-template-columns: 20px 118px minmax(0, 1fr); gap: 10px; padding: 10px 0; font-size: 16px; } ol.checks li + li { margin: 0; }
ol.checks li .i { margin-top: 3px; } ol.checks li.ok .i, ol.checks li.ok b { color: var(--ok); } ol.checks li.bad .i, ol.checks li.bad b { color: var(--bad); }
ol.checks li span { overflow-wrap: anywhere; min-width: 0; } ol.checks li em { font-style: normal; font-weight: 640; } :is(.purser, .nego, .pay):empty { display: none; }
code { font: 560 16px/1.45 var(--mono); overflow-wrap: anywhere; }
@media (min-width: 861px) and (max-width: 1180px) { .sheet { padding: 36px 40px; column-gap: 32px; } .head h1 { font-size: 50px; } }
@media (min-width: 861px) and (max-height: 760px) { .head h1 { font-size: 54px; } .sheet { padding-block: 24px; } }
@media (max-width: 860px) {
  main.vfy { padding-top: 0; } .sheet { display: flex; flex-direction: column; min-height: calc(100svh - 216px); padding: 28px 24px 26px; } .sheet.has { min-height: 0; }
  .head h1 { font-size: 42px; } .head .lead { margin-top: 14px; } .act { margin-top: 24px; row-gap: 10px; } .act::before { margin-top: -18px; } .act .btn { width: 100%; }
  .wave { position: relative; order: 3; flex: 1 1 0; inset: auto; width: calc(100% + 48px); height: auto; min-height: 0; margin: 14px -24px -26px; } .here { display: none; } .slot { width: 100%; align-self: stretch; }
  .has .head h1 { font-size: 22px; letter-spacing: -.03em; } .has .head .lead { display: none; } .has .slot { order: 1; margin-top: 18px; } .has .act { order: 2; margin-top: 24px; } .has .wave { position: absolute; inset: 96px 0 auto; width: 100%; height: 440px; margin: 0; } .none .wave { height: 210px; }
  .slip { padding: 24px 20px 28px; } .who { font-size: 21px; } .sum { font-size: 40px; } .vv { margin-top: 24px; padding: 10px 16px; } .vv b { font-size: 25px; }
  .in .btn { width: 100%; } ol.checks li { grid-template-columns: 20px minmax(0, 1fr); } ol.checks li span { grid-column: 1 / -1; }
}`;

/**
 * /verify's WebMCP tools (21 Dec 2026, src/redesign/webMcp.ts), inside the page's function: verify_payment_proof checks
 * the file's text an agent passes with this page's own verifyProofBundle, shows the result here as a dropped file's
 * would be, and sends nothing anywhere (the page's policy allows no connection).
 */
export const VERIFY_WEBMCP_JS = webMcpJs({ tools: ["verify_payment_proof", "get_facts"],
  hooks: `{ verify: verifyProofBundle, verdict: function (ok, b) { return verdictWords(ok, b, D.verdict); }, show: function (b) { show(b, "the file your AI agent passed"); } }` });

/**
 * The ML-DSA checks PROOF_VERIFY_JS takes from its caller, by the site's own worker: loaded when a file needs it, given
 * public data only. No answer (no worker, an error, 20 seconds) is "not checked".
 */
export const VERIFY_PQ_JS = `var pqw = null, pqn = 0, pqa = {};
  function pqAsk(name, pub, sig, data, context) {
    return new Promise(function (done) {
      try {
        if (!pqw) {
          pqw = new Worker("${PQ_WORKER_PATH}", { type: "module", name: "purser-verify" });
          pqw.onmessage = function (e) { var f = pqa[e.data.id]; delete pqa[e.data.id]; if (f) f(e.data.ok ? e.data.value === true : null); };
          pqw.onerror = function () { pqw = null; Object.keys(pqa).forEach(function (k) { var f = pqa[k]; delete pqa[k]; f(null); }); };
        }
        var id = ++pqn; pqa[id] = done;
        setTimeout(function () { if (pqa[id]) { delete pqa[id]; done(null); } }, 20000);
        pqw.postMessage({ id: id, op: "verify", name: name, public_key: pub, signature: sig, data: data, context: context });
      } catch (e) { done(null); }
    });
  }
  function pvMlDsaVerify(name, pub, sig, data) { return pqAsk(name, pub, sig, data).then(function (v) { if (v === null) throw new Error("not checked"); return v; }); }
  function pvPurserVerify(context, message, sig, pub, scheme) {
    return pqAsk((PV_HYBRIDS[scheme] || [""])[0], pvB64u(pub), pvB64u(sig), pvUtf8(message), context).then(function (v) { return v === null ? "unavailable" : v; });
  }`;

const JS = `
(function () {
  "use strict";
  var D = JSON.parse(document.getElementById("run-data").textContent);
  var $ = function (id) { return document.getElementById(id); };
  ${PROOF_VERIFY_JS}
  ${VERIFY_PQ_JS}
  var pvAll = verifyProofBundle;
  verifyProofBundle = function (b) { return pvAll(b, { pqVerify: pvPurserVerify }); };
  var verdictWords = ${verdictWords.toString()};
  var uncheckedLine = ${uncheckedLine.toString()};
  function el(tag, cls, kids) { var n = document.createElement(tag); if (cls) n.className = cls; (kids || []).forEach(function (k) { if (k !== null && k !== undefined) n.appendChild(typeof k === "string" ? document.createTextNode(k) : k); }); return n; }
  function ic(name) { var s = document.createElement("span"); s.innerHTML = D.icons[name]; var n = s.firstChild; n.setAttribute("class", "i"); return n; }
  ${/* Only what went wrong is shown; the rest of this line is for a screen reader, and for whoever reads the page by script. */""}
  function status(text, bad) { $("v-status").textContent = text; $("v-status").className = "status" + (bad ? " bad" : ""); }
  function look(cls, loaded) { $("v-drop").className = "sheet" + cls; $("v-sample").className = loaded ? "lnk" : "btn primary"; $("v-pick").className = "btn pick" + (loaded ? " primary" : ""); $("v-here").hidden = loaded; $("v-slip").hidden = !loaded; }
  function put(id, text) { $(id).textContent = text || ""; $(id).hidden = !text; }
  ${/* Not Purser's file: one line on the sheet, and no stamp, no red, no count: nobody forged anything. */""}
  function notOurs() { ["v-says", "v-who", "v-sum"].forEach(function (id) { put(id, ""); }); put("v-why", D.none); look(" has none", true); status(D.none); }
  ${/* Money as people read it: EUR 1,794.50. */""}
  function eur(cur, a) { var n = Number(a); if (a === undefined || a === null || a === "" || !isFinite(n)) return null; return (cur || "") + " " + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  ${/* 22 Dec 2026: a verdict is about the file on the page. A new file takes the old one's verdict away at once (also a file */""}
  ${/* that cannot be read), and only the newest check writes: a slower one of an earlier file says nothing. */""}
  var newest = 0;
  function clear() {
    $("v-verdict").hidden = true; ["ok", "failed", "unchecked"].forEach(function (k) { delete $("v-verdict").dataset[k]; });
    look("", false); $("v-more").hidden = true;
    ["v-checks", "v-plain"].forEach(function (k) { $(k).replaceChildren(); }); $("v-purser").textContent = ""; $("v-nego").textContent = ""; $("v-pay").textContent = ""; $("v-means-refusal").hidden = true; $("v-means-signed").hidden = true;
    return ++newest;
  }
  function show(b, name) {
    var mine = clear(); status("Checking " + (name || "the file") + "…");
    return verifyProofBundle(b).then(function (v) {
      if (mine !== newest) return;
      ${/* One line alone is the check of the file's form (or a file that cannot be read): it is no proof file at all. */""}
      if (!v.ok && v.checks.length === 1) { notOurs(); return; }
      var box = $("v-verdict"), bad = v.checks.filter(function (c) { return !c.ok && !c.unchecked; }), unk = v.checks.filter(function (c) { return c.unchecked; });
      var passed = v.checks.length - bad.length - unk.length;
      var t = b && typeof b.terms === "object" && b.terms ? b.terms : {}, d = b && b.decision ? b.decision : {}, asked = b && b.asked && b.asked.terms;
      ${/* Four stamps: every check passes (teal), some could not be made here (ink), a sound proof of a refused payment (red */""}
      ${/* on paper), and a file that fails (solid red, the wave grey). */""}
      var refused = v.ok && d.outcome === "refused";
      box.className = "vv " + (!v.ok ? "bad" : refused ? "no" : unk.length ? "part" : "ok");
      var said = !v.ok ? D.verdict.failed.split("{f}").join(String(bad.length)) : unk.length ? uncheckedLine(v.checks, v.purser, D.verdict) : D.verdict.count;
      said = verdictWords(v.ok, b, D.verdict) + " " + said.split("{n}").join(String(v.checks.length));
      box.replaceChildren(el("b", "", [!v.ok ? D.stamp.invalid : refused ? D.stamp.refused : d.outcome === "paid" ? D.stamp.paid : D.stamp.valid]));
      box.hidden = false; box.dataset.ok = String(v.ok); box.dataset.failed = bad.map(function (c) { return c.check; }).join(","); box.dataset.unchecked = unk.map(function (c) { return c.check; }).join(",");
      $("v-checks").replaceChildren.apply($("v-checks"), v.checks.map(function (c) {
        var li = el("li", c.unchecked ? "unk" : c.ok ? "ok" : "bad", [ic(c.unchecked ? "triangle-alert" : c.ok ? "check" : "octagon-x"), el("b", "", [c.unchecked ? "NOT CHECKED" : c.ok ? "pass" : "FAIL"]), el("span", "", [el("em", "", [c.check + ": "]), c.detail])]);
        li.dataset.check = c.check; return li;
      }));
      ${/* The same checks as people say them: all of them, or with a failure only what failed (and what was not checked). */""}
      var whose = v.purser && v.purser.state === "unpinned" ? unk.filter(function (c) { return c.check === "purser signature"; })[0] : null;
      var few = v.ok ? v.checks : bad.concat(unk), lines = few.map(function (c) {
        var w = D.plain[c === whose ? c.check + " unpinned" : c.check] || [c.check, c.check, c.check];
        return el("li", c.unchecked ? "unk" : c.ok ? "ok" : "bad", [ic(c.unchecked ? "triangle-alert" : c.ok ? "check" : "octagon-x"), el("span", "", [c.unchecked ? w[2] || "Not checked: " + c.check : c.ok ? w[0] : w[1]])]);
      });
      if (!v.ok && passed) lines.push(el("li", "ok", [ic("check"), el("span", "", [passed === 1 ? "1 other check passes." : "The other " + passed + " checks pass."])]));
      $("v-plain").replaceChildren.apply($("v-plain"), lines);
      ${/* A bundle without Purser's signature says so (4 Dec): made before hybrid bundles, or made or left without one. */""}
      ${/* And one without the post-quantum signature says the passkey signed alone (21 Dec). */""}
      var notes = v.checks.length > 1 ? [v.approval && v.approval.state === "passkey-alone" ? v.approval.words : "", v.purser && v.purser.state === "none" ? v.purser.words : ""] : [];
      $("v-purser").textContent = notes.filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1) + "."; }).join(" ");
      ${/* The slip: who is paid and how much, in the file's own words; under a file that fails they are only what it says. */""}
      var signed = eur(t.currency, t.amount), ask = refused && asked ? eur(asked.currency, asked.amount) : null, other = ask && ask !== signed;
      put("v-says", v.ok || !signed ? "" : "This file says:");
      put("v-who", String((refused && asked && (asked.beneficiary_name || asked.vendor)) || t.beneficiary_name || t.vendor || "").slice(0, 120)); put("v-sum", (other ? ask : signed || "").slice(0, 40));
      ${/* This page pins no key: whatever fits, it cannot say who signed, and says so beside the stamp. */""}
      var open = unk.some(function (c) { return c !== whose; });
      put("v-why", !v.ok ? "Do not trust it." : (other ? "Only " + signed + " was signed. " : refused && asked ? "This is not what was signed. " : refused || open ? "" : "Exactly this amount was signed. ") + (open ? "This browser could not check everything. " : "") + D.who);
      look(" has" + (v.ok ? "" : " bad"), true);
      $("v-more").hidden = false; $("v-more-t").textContent = v.ok ? "See every check" : "See what fails";
      ${/* A negotiated payment (15 Nov): what the agents agreed, beside the signed terms (not part of what is checked). */""}
      var g = b && b.negotiation;
      $("v-nego").textContent = g ? "Negotiated: invoice " + g.original_invoice_no + ", " + eur(g.currency, g.original_amount) + " to " + eur(g.currency, g.agreed_amount) + ", " + eur(g.currency, g.discount) + " off, in " + g.turns + " turns. Agreement SHA-256 " + g.agreement_sha256 + (g.superseded ? ". The original invoice is superseded." : ".") : "";
      $("v-pay").textContent = [b && b.proposal_id ? "Payment " + b.proposal_id : "", t.iban_last4 ? "account ending " + t.iban_last4 : "", b && b.rp_id ? "signed on " + b.rp_id : ""].filter(Boolean).join(", ") + (b && (b.proposal_id || b.rp_id) || t.iban_last4 ? "." : "");
      ${/* The refusal's line of "What this proves" only for a refusal's bundle (one with the asked terms). */""}
      $("v-means-refusal").hidden = !(b && b.asked);
      $("v-means-signed").hidden = !(b && b.purser_signature);
      status(said + "." + (name ? " Checked " + name + "." : ""));
    }, function () { if (mine === newest) status("This file could not be checked, so there is no verdict on it.", true); });
  }
  function load(text, name) {
    var b; clear();
    if (text.length > D.max) { notOurs(); return; }
    try { b = JSON.parse(text); } catch (e) { notOurs(); return; }
    show(b, name);
  }
  if (!window.crypto || !crypto.subtle) { status("This browser offers no WebCrypto here (it needs HTTPS), so it cannot check the signature.", true); $("v-file").disabled = true; return; }
  function take(f) { if (f) f.text().then(function (t) { load(t, f.name); }, function () { clear(); status("This file could not be read.", true); }); }
  $("v-file").addEventListener("change", function () { take($("v-file").files[0]); });
  $("v-here").addEventListener("click", function () { $("v-file").click(); });
  $("v-check").addEventListener("click", function () { var t = $("v-paste").value.trim(); $("v-drop").scrollIntoView({ block: "center" }); if (t) load(t, "the pasted text"); else { clear(); status("Paste the file's text first.", true); } });
  $("v-sample").addEventListener("click", function () { $("v-paste").value = JSON.stringify(D.samples.paid, null, 2); show(D.samples.paid, "the paid sample"); });
  $("v-sample-refused").addEventListener("click", function () { $("v-paste").value = JSON.stringify(D.samples.refused, null, 2); show(D.samples.refused, "the refused sample"); });
  ${/* The file may land anywhere on the page: a drop beside the sheet would otherwise open the file in place of the page. */""}
  function over(on) { $("v-drop").classList.toggle("over", on); }
  ["dragenter", "dragover"].forEach(function (e) { document.addEventListener(e, function (ev) { ev.preventDefault(); over(true); }); });
  document.addEventListener("dragleave", function (ev) { if (!ev.relatedTarget) over(false); });
  document.addEventListener("drop", function (ev) { ev.preventDefault(); over(false); take(ev.dataTransfer && ev.dataTransfer.files[0]); });
  ${VERIFY_WEBMCP_JS}
})();`;

export interface ProofSamples { paid: unknown; refused: unknown }

/** The page, its links and assets absolute. */
export function verifyBundlePage(samples: ProofSamples): string {
  const line = (words: string) => `<summary>${words}${icon("chevron-down", 22)}</summary>`;
  const body = `<main class="vfy"><div class="wrap">
<section class="sheet" id="v-drop">
  ${WAVE}
  <div class="head"><h1>Check a payment yourself</h1><p class="lead" id="v-lead">${esc(VERIFY_BUNDLE_LEAD)}</p></div>
  <div class="act">
    <button type="button" class="btn primary" id="v-sample">Try a paid one</button>
    <label class="btn pick" id="v-pick">Pick the file<input type="file" id="v-file" accept="application/json,.json"></label>
    <button type="button" class="lnk" id="v-sample-refused">Try a refused one</button>
    <p class="status" id="v-status" role="status"></p>
  </div>
  <div class="slot" aria-live="polite">
    <div class="here" id="v-here">${icon("file-check", 44)}Drop the file here</div>
    <div class="slip" id="v-slip" hidden><p class="says" id="v-says"></p><p class="who" id="v-who"></p><p class="sum" id="v-sum"></p><p class="why" id="v-why"></p><div class="vv" id="v-verdict" hidden></div></div>
  </div>
</section>
<div class="more">
  <details id="v-more" hidden>${line(`<span id="v-more-t">See every check</span>`)}<div class="in"><ul class="plain" id="v-plain"></ul>
    <details id="v-raw">${line("For your IT and your auditor")}<div class="in"><p class="pay" id="v-pay"></p><ol class="checks" id="v-checks"></ol><p class="nego" id="v-nego"></p><p class="purser" id="v-purser"></p></div></details></div></details>
  <details>${line("Paste the text instead")}<div class="in">
    <textarea id="v-paste" aria-label="The file's text" spellcheck="false" autocomplete="off"></textarea>
    <div><button class="btn" type="button" id="v-check">Check the text</button></div></div></details>
  <details>${line("What this proves")}<div class="in"><ul><li>${esc(VERIFY_BUNDLE_LOCAL)}</li>${PROOF_MEANS.map((l) => (l === PROOF_REFUSAL_MEANS ? `<li id="v-means-refusal" hidden>${esc(l)}</li>` : `<li>${esc(l)}</li>`)).join("")}<li id="v-means-signed" hidden>${esc(PROOF_SIGNED_MEANS)} This page checks both halves where this browser can, and pins no key.</li><li>The same checks, the same code, offline: <code>npm run verify-bundle -- purser-proof.json</code> in the repository, ${esc(REPO_URL.replace(/^https:\/\//, ""))}. The samples: <a href="${proofSamplePath("paid")}" download="${PROOF_SAMPLES.paid}">a paid one</a>, <a href="${proofSamplePath("refused")}" download="${PROOF_SAMPLES.refused}">a refused one</a>. Or make your own in <a href="/try/full">the live demo</a>: it hands you the proof file.</li></ul></div></details>
</div>
</div></main>`;
  const html = page({
    title: "Verify a payment", description: "Drop a payment's proof file and your browser checks the CFO's passkey signature, the exact terms and the ledger. Nothing is sent to a server.",
    tab: "proof", css: CSS, body, js: JS, stage: false, workers: [PQ_WORKER_PATH],
    data: { icons: iconSet(["octagon-x", "check", "triangle-alert"]), verdict: VERIFY_BUNDLE_VERDICT, stamp: VERIFY_STAMP, who: VERIFY_WHO, plain: VERIFY_PLAIN, none: "This is not a Purser file. Pick another one.", samples, max: VERIFY_BUNDLE_MAX, format: PROOF_FORMAT },
    source: "Source: src/proof/verifyPage.ts (the checks of src/proof/bundle.ts, in the browser).",
    real: ["Real: the checks run in your browser with WebCrypto, on the file you give; nothing is sent to any server. A test company: test money only."],
  });
  return absoluteLinks(html);
}
