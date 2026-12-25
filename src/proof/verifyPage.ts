// /verify (15 Nov, "Verify it yourself"): drop or paste a /try proof bundle, and this browser checks it with WebCrypto,
// on this device. The checks are src/proof/bundle.ts's PROOF_VERIFY_JS, the very text `npm run verify-bundle` runs in
// Node. The page makes no server call at all (its CSP says connect-src 'none'); the sample bundles are in the page
// itself (docs/proof/, from a /try run). Every check is one line: pass or fail, with the values it compared.
// 4 Dec: Purser's signature on a bundle (Ed25519 + ML-DSA). 21 Dec: this page checks both halves, and the post-quantum
// signature beside the passkey's (pq_approval), with the site's own ML-DSA worker (/assets/pq-approval-worker.mjs, code
// of this origin). Where the worker cannot start, that half is shown NOT CHECKED, never a pass; npm run verify-bundle
// checks it.

import { esc, icon, iconSet, page } from "../redesign/ui.js";
import { webMcpJs } from "../redesign/webMcp.js";
import { PQ_WORKER_PATH } from "../../cloud/src/pqHybridUi.js";
import { REPO_URL } from "../submission/deck.js";
import { PROOF_BUNDLE_MAX_BYTES, PROOF_FORMAT, PROOF_MEANS, PROOF_REFUSAL_MEANS, PROOF_SAMPLES, PROOF_SIGNED_MEANS, PROOF_VERIFY_JS, proofSamplePath, type ProofResult } from "./bundle.js";

/** The line under the heading, word for word. */
export const VERIFY_BUNDLE_LEAD = "Don't trust our server: check the payment yourself.";
/** The verdicts, word for word. */
export const VERIFY_BUNDLE_VERDICT = {
  valid: "VALID", validRefused: "Proof valid · payment refused", invalid: "NOT VALID", count: "every check passes ({n} of {n})",
  /** 4 Dec: a bundle whose ML-DSA signature this browser could not check (21 Dec: only when the worker cannot start). */
  partial: "{p} of {n} checks pass; the ML-DSA signature is NOT checked in this browser (npm run verify-bundle checks it)",
  /** 24 Dec: this page pins no key, so of a signed file it cannot say by whom: added to the headline, and the line. */
  signer: " · by whom is not known", unpinned: "{p} of {n} checks pass; whose keys signed this file is NOT checked here (npm run verify-bundle checks it, with --trust)",
  /** 24 Dec: more than one check, or another one than those two (a STARK proof), was not made here: named. */
  others: "{p} of {n} checks pass; NOT checked in this browser: {c} (npm run verify-bundle checks it)",
} as const;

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

const CSS = `main { padding: 22px 0 28px; }
.intro { max-width: 820px; margin-bottom: 16px; }
.intro .eyebrow { margin-bottom: 6px; } .intro h1 { margin-bottom: 8px; } .intro .lead { font-size: 18px; font-weight: 600; color: var(--text); }
.box { max-width: 820px; padding: 18px; display: grid; gap: 14px; }
.box > * { min-width: 0; }
.drop { display: grid; gap: 10px; justify-items: start; padding: 18px; border: 2px dashed var(--border); border-radius: 14px; background: var(--sunken); }
.drop.over { border-color: var(--track); background: var(--accent-soft); }
.drop p { margin: 0; }
.pick { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.pick input[type=file] { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
.pick label:focus-within, .pick label:has(+ input:focus-visible) { outline: 3px solid var(--accent); outline-offset: 3px; }
textarea { width: 100%; min-height: 96px; box-sizing: border-box; font: 400 14px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px; resize: vertical; }
.muted { color: var(--muted); } .small { font-size: 16px; }
.nofile { margin: 0; overflow-wrap: anywhere; } .nofile a { font-weight: 600; }
.vv { display: grid; grid-template-columns: 34px minmax(0, 1fr); align-items: center; gap: 12px; padding: 14px; border-radius: 14px; font-size: 24px; font-weight: 600; }
.vv svg { width: 34px; height: 34px; }
.vv[hidden] { display: none; }
.vv.ok { background: var(--sunken); color: var(--ok); } .vv.bad { background: var(--bad-soft); color: var(--bad); }
.vv span { overflow-wrap: anywhere; min-width: 0; }
.vv b { font-weight: 600; } .vv small { display: block; font-size: 14px; font-weight: 400; color: var(--muted); }
dl.terms { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 6px 12px; margin: 0; padding: 12px 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--sunken); font-size: 16px; }
dl.terms dt { color: var(--muted); } dl.terms dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; min-width: 0; }
dl.terms[hidden] { display: none; }
ol.checks { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; font-size: 14px; }
ol.checks li { display: grid; grid-template-columns: 20px 52px minmax(0, 1fr); gap: 8px; align-items: start; padding: 8px 10px; border-radius: 10px; background: var(--sunken); }
ol.checks li .i { margin-top: 2px; } ol.checks li.ok .i, ol.checks li.ok b { color: var(--ok); } ol.checks li.bad .i, ol.checks li.bad b { color: var(--bad); }
ol.checks li.bad { background: var(--bad-soft); }
ol.checks li.unk .i, ol.checks li.unk b { color: var(--muted); } ol.checks li.unk { border: 1px dashed var(--border); }
.purser { margin: 0; font-size: 14px; color: var(--muted); } .purser:empty { display: none; }
ol.checks li span { overflow-wrap: anywhere; min-width: 0; } ol.checks li em { font-style: normal; font-weight: 600; }
ol.checks:empty { display: none; }
details.more { font-size: 14px; color: var(--muted); }
details.more > summary { cursor: pointer; display: inline-flex; align-items: center; min-height: 32px; font-weight: 600; color: var(--text); }
details.more > ul { margin: 4px 0 0; }
.status { margin: 0; font-size: 16px; color: var(--muted); } .status.bad { color: var(--bad); font-weight: 600; } .status:empty { display: none; }
code { font: 600 14px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--sunken); border-radius: 6px; padding: 1px 5px; overflow-wrap: anywhere; }
@media (max-width: 640px) { .box { padding: 14px; } .btn { width: 100%; justify-content: center; white-space: normal; height: auto; min-height: 48px; } .pick { width: 100%; } .pick label { width: 100%; } dl.terms { grid-template-columns: 96px minmax(0, 1fr); } ol.checks li { grid-template-columns: 20px minmax(0, 1fr); } ol.checks li b { grid-column: 2; } ol.checks li span { grid-column: 1 / -1; } }`;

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
  function status(text, bad) { $("v-status").textContent = text; $("v-status").className = "status" + (bad ? " bad" : ""); }
  // Money as people read it: EUR 1,794.50.
  function eur(cur, a) { var n = Number(a); if (a === undefined || a === null || a === "" || !isFinite(n)) return null; return (cur || "") + " " + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function row(label, val) { return val === undefined || val === null || val === "" ? [] : [el("dt", "", [label]), el("dd", "", [String(val)])]; }
  // 22 Dec 2026: a verdict is about the file on the page. A new file takes the old one's verdict away at once (also a file
  // that cannot be read), and only the newest check writes: a slower one of an earlier file says nothing.
  var newest = 0;
  function clear() {
    $("v-verdict").hidden = true; ["ok", "failed", "unchecked"].forEach(function (k) { delete $("v-verdict").dataset[k]; });
    $("v-checks").replaceChildren(); $("v-purser").textContent = ""; $("v-terms").hidden = true; $("v-means-refusal").hidden = true; $("v-means-signed").hidden = true;
    return ++newest;
  }
  function show(b, name) {
    var mine = clear(); status("Checking " + (name || "the file") + "…");
    return verifyProofBundle(b).then(function (v) {
      if (mine !== newest) return;
      var box = $("v-verdict"), bad = v.checks.filter(function (c) { return !c.ok && !c.unchecked; }), unk = v.checks.filter(function (c) { return c.unchecked; });
      box.className = "vv " + (v.ok ? "ok" : "bad");
      box.replaceChildren(ic(v.ok ? "circle-check" : "octagon-x"), el("span", "", [el("b", "", [verdictWords(v.ok, b, D.verdict)]), " ", el("small", "", [!v.ok ? "failed: " + bad.map(function (c) { return c.check; }).join(", ")
        : unk.length ? uncheckedLine(v.checks, v.purser, D.verdict) : D.verdict.count.split("{n}").join(String(v.checks.length))])]));
      box.hidden = false; box.dataset.ok = String(v.ok); box.dataset.failed = bad.map(function (c) { return c.check; }).join(","); box.dataset.unchecked = unk.map(function (c) { return c.check; }).join(",");
      $("v-checks").replaceChildren.apply($("v-checks"), v.checks.map(function (c) {
        var li = el("li", c.unchecked ? "unk" : c.ok ? "ok" : "bad", [ic(c.unchecked ? "triangle-alert" : c.ok ? "check" : "octagon-x"), el("b", "", [c.unchecked ? "NOT CHECKED" : c.ok ? "pass" : "FAIL"]), el("span", "", [el("em", "", [c.check + ": "]), c.detail])]);
        li.dataset.check = c.check; return li;
      }));
      // A bundle without Purser's signature says so (4 Dec): made before hybrid bundles, or made or left without one.
      // And one without the post-quantum signature says the passkey signed alone (21 Dec).
      var notes = v.checks.length > 1 ? [v.approval && v.approval.state === "passkey-alone" ? v.approval.words : "", v.purser && v.purser.state === "none" ? v.purser.words : ""] : [];
      $("v-purser").textContent = notes.filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1) + "."; }).join(" ");
      var t = b && typeof b.terms === "object" && b.terms ? b.terms : {}, d = b && b.decision ? b.decision : {};
      $("v-terms").replaceChildren.apply($("v-terms"), [].concat(row("Decision", d.outcome), row("Payee", t.beneficiary_name || t.vendor), row("Amount", eur(t.currency, t.amount)),
        row("Account", t.iban_last4 ? "···· " + t.iban_last4 : null), row("Proposal", b && b.proposal_id), row("Site (rpId)", b && b.rp_id),
        b && b.asked && b.asked.terms ? row("Asked amount", eur(b.asked.terms.currency, b.asked.terms.amount)) : [],
        // A negotiated payment (15 Nov): what the agents agreed, beside the signed terms (not part of what is checked).
        b && b.negotiation ? [].concat(row("Negotiated", "invoice " + b.negotiation.original_invoice_no + ": " + eur(b.negotiation.currency, b.negotiation.original_amount) + " to " + eur(b.negotiation.currency, b.negotiation.agreed_amount)),
          row("Discount", eur(b.negotiation.currency, b.negotiation.discount)), row("Agreement SHA-256", b.negotiation.agreement_sha256), row("Turns", b.negotiation.turns),
          b.negotiation.superseded ? row("Original", "superseded by the negotiated terms") : []) : []));
      $("v-terms").hidden = false;
      // The refusal's line of "What this proves" only for a refusal's bundle (one with the asked terms).
      $("v-means-refusal").hidden = !(b && b.asked);
      $("v-means-signed").hidden = !(b && b.purser_signature);
      status(name ? "Checked " + name + " in this browser; nothing was sent anywhere." : "");
    }, function () { if (mine === newest) status("This file could not be checked, so there is no verdict on it.", true); });
  }
  function load(text, name) {
    var b; clear();
    if (text.length > D.max) { status("That is too large to be a proof bundle.", true); return; }
    try { b = JSON.parse(text); } catch (e) { status("That is not JSON: drop the " + D.file + " file the demo gave you, or paste its text.", true); return; }
    show(b, name);
  }
  if (!window.crypto || !crypto.subtle) { status("This browser offers no WebCrypto here (it needs HTTPS), so it cannot check the signature.", true); $("v-file").disabled = true; return; }
  $("v-file").addEventListener("change", function () { var f = $("v-file").files[0]; if (f) f.text().then(function (t) { load(t, f.name); }); });
  $("v-check").addEventListener("click", function () { var t = $("v-paste").value.trim(); if (t) load(t, "the pasted text"); else { clear(); status("Paste the bundle's text first.", true); } });
  $("v-sample").addEventListener("click", function () { $("v-paste").value = JSON.stringify(D.samples.paid, null, 2); show(D.samples.paid, "the sample paid bundle"); });
  $("v-sample-refused").addEventListener("click", function () { $("v-paste").value = JSON.stringify(D.samples.refused, null, 2); show(D.samples.refused, "the sample refused bundle"); });
  var drop = $("v-drop");
  ["dragenter", "dragover"].forEach(function (e) { drop.addEventListener(e, function (ev) { ev.preventDefault(); drop.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (e) { drop.addEventListener(e, function () { drop.classList.remove("over"); }); });
  drop.addEventListener("drop", function (ev) { ev.preventDefault(); var f = ev.dataTransfer && ev.dataTransfer.files[0]; if (f) f.text().then(function (t) { load(t, f.name); }); });
  ${VERIFY_WEBMCP_JS}
})();`;

export interface ProofSamples { paid: unknown; refused: unknown }

/** The page, its links and assets absolute. */
export function verifyBundlePage(samples: ProofSamples): string {
  const body = `<main class="vfy"><div class="wrap">
<section class="intro">
  <p class="eyebrow">Verify it yourself</p>
  <h1 class="h-sec">Check a payment's signature</h1>
  <p class="lead" id="v-lead">${esc(VERIFY_BUNDLE_LEAD)}</p>
  <p class="muted">Drop the proof file you saved from the live demo. Your browser checks both signatures, the passkey's and the post-quantum one, on this device. This page sends nothing to any server.</p>
</section>
<section class="card box" aria-live="polite">
  <div class="drop" id="v-drop">
    <p>Drop <code>${esc("purser-proof.json")}</code> here, or:</p>
    <div class="pick"><label class="btn primary" for="v-file">${icon("file-check", 18)}Pick the file</label><input type="file" id="v-file" accept="application/json,.json">
    <button class="btn" type="button" id="v-sample">${icon("receipt", 18)}Load a sample bundle</button><button class="btn" type="button" id="v-sample-refused">${icon("triangle-alert", 18)}Load the refused sample</button></div>
  </div>
  <p class="nofile small" id="v-nofile">No file yet? <a href="${proofSamplePath("paid")}" download="${PROOF_SAMPLES.paid}">Download a paid sample</a> · <a href="${proofSamplePath("refused")}" download="${PROOF_SAMPLES.refused}">Download the refused sample</a> · or make your own in <a href="/try/full">the live demo</a>: it hands you the proof file.</p>
  <label class="small muted" for="v-paste">Or paste the bundle's text</label>
  <textarea id="v-paste" spellcheck="false" autocomplete="off"></textarea>
  <div><button class="btn" type="button" id="v-check">${icon("shield-check", 18)}Check the pasted text</button></div>
  <p class="status" id="v-status"></p>
  <div class="vv" id="v-verdict" hidden></div>
  <dl class="terms" id="v-terms" hidden></dl>
  <ol class="checks" id="v-checks"></ol>
  <p class="purser" id="v-purser"></p>
  <details class="more"><summary>What this proves</summary><ul>${PROOF_MEANS.map((l) => (l === PROOF_REFUSAL_MEANS ? `<li id="v-means-refusal" hidden>${esc(l)}</li>` : `<li>${esc(l)}</li>`)).join("")}<li id="v-means-signed" hidden>${esc(PROOF_SIGNED_MEANS)} This page checks both halves where this browser can, and pins no key.</li><li>The same checks, the same code, offline: <code>npm run verify-bundle -- purser-proof.json</code> in the repository, ${esc(REPO_URL.replace(/^https:\/\//, ""))}. The samples are <code>docs/proof/</code> there.</li></ul></details>
</section>
<p class="small muted"><a href="/try/full">${icon("arrow-right", 16)}Make a payment in the live demo, then save its proof</a> · <a href="/proof">${icon("arrow-right", 16)}Proof</a></p>
</div></main>`;
  const html = page({
    title: "Verify a payment", description: "Drop a /try proof bundle and your browser checks the passkey signature, the terms hash, the rpId, user verification and the ledger, and the post-quantum signature when there is one. No server call.",
    tab: "proof", css: CSS, body, js: JS, stage: false, workers: [PQ_WORKER_PATH],
    data: { icons: iconSet(["circle-check", "octagon-x", "check", "triangle-alert"]), verdict: VERIFY_BUNDLE_VERDICT, samples, max: VERIFY_BUNDLE_MAX, file: "purser-proof.json", format: PROOF_FORMAT },
    source: "Source: src/proof/verifyPage.ts (the checks of src/proof/bundle.ts, in the browser).",
    real: ["Real: the checks run in your browser with WebCrypto, on the file you give; nothing is sent to any server. A test company: test money only."],
  });
  return html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
