// /tools/admin-key: a platform admin key for Purser Cloud, made in the owner's own browser (docs/runbook.md, "Platform
// admin keys"). The same key and the same ADMIN_KEYS entry as `npm run cloud:admin-key`, for an owner with a browser and
// no terminal: the page runs the very text of cloud/src/adminKeys.ts adminKeyOf (and adminKeyEntry), the function the
// command line runs, so the two cannot drift. The 32 random bytes come from this browser's crypto.getRandomValues, the
// SHA-256 from crypto.subtle; the page makes no server call (its CSP says connect-src 'none'), keeps nothing (no
// storage, no URL: there is no form, the inputs are read by the script), and wipes the key from the page when its holder
// says it is saved or leaves the page (pagehide, so a page kept for the back button keeps no key either).
//
// What it shows: the key once, with a copy button, for the holder's password manager; the entry (id, SHA-256 of the
// key, scopes, last day: no secret) to paste into the Worker secret ADMIN_KEYS in the Cloudflare dashboard; and the
// dashboard's steps. test/admin-key-page.test.ts runs the page's own function text and checks a key it makes signs in.

import { ADMIN_KEY_MAX_DAYS, ADMIN_SCOPES, adminKeyEntry, adminKeyOf, type AdminScope } from "../../cloud/src/adminKeys.js";
import { esc, icon, page } from "../redesign/ui.js";

export const ADMIN_KEY_PATH = "/tools/admin-key";
/** The CLI's default life, in days (cloud/scripts/adminKey.ts --days). */
export const ADMIN_KEY_DEFAULT_DAYS = 30;

/** What each scope lets its key do, word for word as cloud/src/adminKeys.ts and the runbook say it. */
export const ADMIN_SCOPE_WORDS: Record<AdminScope, string> = {
  tenants: "make a company",
  recovery: "ask for, or approve, an owner's recovery (it takes two keys, held by two different people)",
  read: "the operator's read-only views",
  try: "the hands-on deployment's controls",
};

/** The Cloudflare dashboard's steps, word for word (each a list item). */
export const ADMIN_KEY_DASHBOARD_STEPS = [
  "Open dash.cloudflare.com, then Workers & Pages, then purser-cloud (the product cloud; purser-try is the hands-on deployment, which takes its own entry the same way).",
  "Settings, then Variables and Secrets.",
  "ADMIN_KEYS not there yet: Add, Type Secret, Name ADMIN_KEYS, Value the entry above.",
  "ADMIN_KEYS already there: edit it. Cloudflare never shows a secret's value, so what you type replaces it: paste every entry that should keep working (from your notes: entries hold no secret, so a note is a fine place for them) and the new one, one per line.",
  "Deploy. The key works once the new value is live; an entry removed from the list stops its key.",
] as const;

/**
 * The shared function's text as the page runs it. A bundler's helper (esbuild's __name for a function held in a
 * variable, a lowered __async) would be undefined in the page, so such text is refused at build rather than shipped.
 */
export function adminKeyScriptCore(): string {
  const text = `${adminKeyEntry.toString()}\n${adminKeyOf.toString()}`;
  if (/\b__[A-Za-z]+\(/.test(text)) throw new Error("cloud/src/adminKeys.ts adminKeyOf no longer stands alone (a bundler helper in its text): the page cannot run it");
  return text;
}

const CSS = `main { padding: 22px 0 28px; }
.intro { max-width: 820px; margin-bottom: 16px; }
.intro .eyebrow { margin-bottom: 6px; } .intro h1 { margin-bottom: 8px; } .intro .lead { font-size: 19px; font-weight: 650; color: var(--text); }
.box { max-width: 820px; padding: 18px; display: grid; gap: 14px; margin-bottom: 16px; }
.box > * { min-width: 0; }
.box h2 { margin: 0; font-size: 19px; }
.field { display: grid; gap: 6px; }
.field > span { font-weight: 650; }
input[type=text], input[type=number] { width: 100%; max-width: 360px; box-sizing: border-box; font: 500 16px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px; }
fieldset { margin: 0; padding: 0; border: 0; display: grid; gap: 8px; }
fieldset legend { font-weight: 650; margin-bottom: 6px; padding: 0; }
.scope { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; align-items: start; font-size: 15.5px; }
.scope input { width: 18px; height: 18px; margin: 2px 0 0; }
.scope code { font-weight: 700; }
.muted { color: var(--muted); } .small { font-size: 15px; }
.status { margin: 0; font-size: 15px; color: var(--muted); } .status.bad { color: var(--bad); font-weight: 600; } .status:empty { display: none; }
.out { display: grid; gap: 10px; padding: 14px; border-radius: 14px; background: var(--sunken); border: 1px solid var(--border); }
.out.secret { background: var(--bad-soft); border-color: var(--bad); }
.out[hidden], .done[hidden] { display: none; }
.out p { margin: 0; }
.value { display: block; font: 600 14.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--surface); border-radius: 8px; padding: 10px; overflow-wrap: anywhere; word-break: break-all; user-select: all; -webkit-user-select: all; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.done { margin: 0; font-weight: 650; color: var(--ok); }
ol.steps { margin: 0; padding-left: 22px; display: grid; gap: 8px; font-size: 15.5px; }
code { font: 600 14px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--sunken); border-radius: 6px; padding: 1px 5px; overflow-wrap: anywhere; }
@media (max-width: 640px) { .box { padding: 14px; } .btn { width: 100%; justify-content: center; white-space: normal; height: auto; min-height: 48px; } .row { width: 100%; } }`;

const JS = `
(function () {
  "use strict";
  var D = JSON.parse(document.getElementById("run-data").textContent);
  var $ = function (id) { return document.getElementById(id); };
  ${adminKeyScriptCore()}
  var made = null;
  function status(id, text, bad) { $(id).textContent = text; $(id).className = "status" + (bad ? " bad" : ""); }
  function lastDay() { var d = Number($("k-days").value); return Number.isInteger(d) && d >= 1 && d <= D.maxDays ? new Date(Date.now() + d * 86400000).toISOString().slice(0, 10) : ""; }
  function showLastDay() { var l = lastDay(); $("k-last").textContent = l ? "Its last day: " + l + " (UTC)." : "1 to " + D.maxDays + " days."; }
  // The key leaves the page: its text, the bytes it came from, and the button that copies it.
  function wipeKey() {
    if (made) { made.random.fill(0); made = null; }
    $("k-key").textContent = "";
    $("k-secret").hidden = true;
  }
  function copy(text, statusId) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { status(statusId, "Copied."); }, function () { status(statusId, "This browser did not let the page copy: select the text above and copy it.", true); });
    } else status(statusId, "This browser did not let the page copy: select the text above and copy it.", true);
  }
  if (!window.crypto || !crypto.subtle || !crypto.getRandomValues) { status("k-status", "This browser offers no WebCrypto here (it needs HTTPS), so it cannot make a key.", true); $("k-make").disabled = true; return; }
  $("k-days").addEventListener("input", showLastDay);
  showLastDay();
  $("k-make").addEventListener("click", function () {
    wipeKey();
    $("k-entry-box").hidden = true; $("k-done").hidden = true; status("k-status", ""); status("k-key-status", ""); status("k-entry-status", "");
    var scopes = D.scopes.filter(function (s) { return $("k-scope-" + s).checked; });
    var random = crypto.getRandomValues(new Uint8Array(32));
    var id = $("k-id").value.trim();
    adminKeyOf({ id: id, scopes: scopes, days: Number($("k-days").value), now: Date.now(), random: random, allScopes: D.scopes, maxDays: D.maxDays }).then(function (k) {
      made = { random: random };
      $("k-key").textContent = k.key;
      $("k-entry").textContent = k.entry;
      $("k-until").textContent = k.expires;
      $("k-secret").hidden = false; $("k-entry-box").hidden = false; $("k-none").hidden = true;
      $("k-secret").scrollIntoView({ block: "start" });
    }, function (e) { random.fill(0); status("k-status", "Not made: " + e.message + ".", true); });
  });
  $("k-copy-key").addEventListener("click", function () { copy($("k-key").textContent, "k-key-status"); });
  $("k-copy-entry").addEventListener("click", function () { copy($("k-entry").textContent, "k-entry-status"); });
  $("k-saved").addEventListener("click", function () { wipeKey(); $("k-done").hidden = false; });
  // Leaving the page (closing it, following a link, going back): the key goes, so a page kept for the back button has none.
  window.addEventListener("pagehide", wipeKey);
})();`;

/** The page, its links and assets absolute. */
export function adminKeyPage(): string {
  const scopes = ADMIN_SCOPES.map((s) => `<label class="scope"><input type="checkbox" id="k-scope-${s}" value="${s}"><span><code>${s}</code>: ${esc(ADMIN_SCOPE_WORDS[s])}</span></label>`).join("\n    ");
  const body = `<main><div class="wrap">
<section class="intro">
  <p class="eyebrow">Purser Cloud · for its operators</p>
  <h1 class="h-sec">Make a platform admin key</h1>
  <p class="lead">The key is made here, in this browser, on this device. This page sends nothing anywhere.</p>
  <p class="muted">The same key and the same entry as <code>npm run cloud:admin-key</code>, by the same code. One key per person, named after them, with only the scopes they need, for 1 to ${ADMIN_KEY_MAX_DAYS} days. Purser Cloud keeps only the key's SHA-256.</p>
</section>
<section class="card box" aria-labelledby="k-h-make">
  <h2 id="k-h-make">1. The key's holder, scopes and life</h2>
  <label class="field" for="k-id"><span>Id: who holds it</span><input type="text" id="k-id" placeholder="max-2026q4" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="40"><span class="small muted">3 to 40 lowercase letters, digits and dashes: the holder and the quarter, e.g. <code>max-2026q4</code>.</span></label>
  <fieldset><legend>Scopes: what it may do</legend>
    ${scopes}
  </fieldset>
  <label class="field" for="k-days"><span>Days it works</span><input type="number" id="k-days" min="1" max="${ADMIN_KEY_MAX_DAYS}" step="1" value="${ADMIN_KEY_DEFAULT_DAYS}" inputmode="numeric"><span class="small muted" id="k-last"></span></label>
  <div><button class="btn primary" type="button" id="k-make">${icon("lock", 18)}Make the key</button></div>
  <p class="status" id="k-status" aria-live="polite"></p>
</section>
<section class="card box" aria-labelledby="k-h-out" aria-live="polite">
  <h2 id="k-h-out">2. The key, then its entry</h2>
  <div class="out secret" id="k-secret" hidden>
    <p><b>The key, shown once.</b> Put it in your password manager now, as the holder's. Never paste it into chat, a ticket, a doc or a commit, and not into Cloudflare: Cloudflare gets the entry below.</p>
    <code class="value" id="k-key"></code>
    <div class="row"><button class="btn primary" type="button" id="k-copy-key">${icon("file-text", 18)}Copy the key</button><button class="btn" type="button" id="k-saved">${icon("check", 18)}I saved it: clear it from this page</button></div>
    <p class="status" id="k-key-status"></p>
    <p class="small">This page keeps it nowhere: it goes when you press the button above or leave the page. Lost, it cannot be shown again; make a new one.</p>
  </div>
  <p class="done" id="k-done" hidden>The key is cleared from this page.</p>
  <div class="out" id="k-entry-box" hidden>
    <p><b>Its ADMIN_KEYS entry</b> (the id, the key's SHA-256, the scopes, the last day: no secret in it; good until <span id="k-until"></span>). This is what goes into Cloudflare.</p>
    <code class="value" id="k-entry"></code>
    <div class="row"><button class="btn" type="button" id="k-copy-entry">${icon("file-text", 18)}Copy the entry</button></div>
    <p class="status" id="k-entry-status"></p>
  </div>
  <p class="small muted" id="k-none">Nothing yet? Fill in step 1 and press Make the key.</p>
</section>
<section class="card box" aria-labelledby="k-h-cf">
  <h2 id="k-h-cf">3. Allow it: the Cloudflare dashboard</h2>
  <ol class="steps">${ADMIN_KEY_DASHBOARD_STEPS.map((l) => `<li>${esc(l)}</li>`).join("")}</ol>
  <p class="small muted">Rotate before the last day: make a new key here, add its entry, then remove the old entry and deploy again. An owner recovery takes two keys with the <code>recovery</code> scope, made by two different people, each on their own device.</p>
</section>
<p class="small muted"><a href="/security">${icon("arrow-right", 16)}Security</a></p>
</div></main>`;
  const html = page({
    title: "Make an admin key", description: "Make a Purser Cloud platform admin key in your own browser with WebCrypto, and the ADMIN_KEYS entry to paste into the Cloudflare dashboard. No server call.",
    tab: null, css: CSS, body, js: JS, stage: false,
    data: { scopes: ADMIN_SCOPES, maxDays: ADMIN_KEY_MAX_DAYS },
    source: "Source: src/ops/adminKeyPage.ts (the key and its entry by cloud/src/adminKeys.ts adminKeyOf, the code of npm run cloud:admin-key).",
    real: ["Real: the key is made in your browser with WebCrypto; nothing is sent to any server."],
  });
  return html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
