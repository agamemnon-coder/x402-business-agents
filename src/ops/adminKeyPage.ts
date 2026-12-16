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
import { KIT_CSS, heroHtml } from "../redesign/siteKit.js";

export const ADMIN_KEY_PATH = "/tools/admin-key";
/** The CLI's default life, in days (cloud/scripts/adminKey.ts --days). */
export const ADMIN_KEY_DEFAULT_DAYS = 30;

/** The scopes ticked when the page opens: what an operator running pilots needs (make a company, see the list). */
export const ADMIN_KEY_DEFAULT_SCOPES: readonly AdminScope[] = ["tenants", "read"];
/** Where the key is used next: Purser Cloud's Platform page (it registers the admin's passkey on first use). */
export const ADMIN_KEY_PLATFORM_URL = "https://app.purseragent.com/#/platform";

/** What each scope lets its key do, word for word as cloud/src/adminKeys.ts and the runbook say it. */
export const ADMIN_SCOPE_WORDS: Record<AdminScope, string> = {
  tenants: "make a company",
  recovery: "ask for, or approve, an owner's recovery (it takes two keys, held by two different people)",
  read: "the operator's read-only views",
  try: "the hands-on deployment's controls",
};

/** The Cloudflare dashboard's steps, word for word (each a list item). */
export const ADMIN_KEY_DASHBOARD_STEPS = [
  "Open dash.cloudflare.com, then Workers & Pages, then purser-cloud.",
  "Settings, then Variables and Secrets.",
  "No ADMIN_KEYS yet: Add, Type Secret, Name ADMIN_KEYS, Value: the line above.",
  "ADMIN_KEYS already there: Edit, and paste your old lines and the new one, one per line. Cloudflare hides the old value, so keep your lines in a note (they hold no secret).",
  "Deploy. The key works once the new value is live; a line you leave out stops its key.",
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

const CSS = `${KIT_CSS}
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
.box { margin-left: 0; margin-right: auto; max-width: 760px; }
.box { padding: 22px; border-radius: 18px; }
.box h2 { display: flex; gap: 10px; align-items: center; } .box h2 .n { flex: none; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; font-size: 14px; font-weight: 700; background: var(--accent-soft); color: var(--accent-ink); }
#k-make { min-height: 52px; padding: 0 26px; font-size: 17px; }
details.opts { border: 1px solid var(--border); border-radius: 12px; padding: 10px 14px; } details.opts summary { cursor: pointer; font-weight: 600; color: var(--muted); } details.opts[open] summary { margin-bottom: 12px; } details.opts > * + * { margin-top: 12px; }
.next { display: flex; flex-wrap: wrap; gap: 10px; }
@media (max-width: 640px) { .box { padding: 14px; } .btn { width: 100%; justify-content: center; white-space: normal; height: auto; min-height: 48px; } .row { width: 100%; } }
main.sk.ak { padding: 0 0 96px; }
main.sk.ak .sk-hero { align-items: center; min-height: min(72vh, 720px); }
main.sk.ak .sk-hero h1 { font-weight: 200; letter-spacing: -.045em; font-size: clamp(60px, 9vw, 124px); line-height: .95; }
main.sk.ak .sk-lead { font-weight: 300; }
.rail { list-style: none; margin: 0; padding: 0; position: relative; display: grid; gap: 34px; max-width: 460px; width: 100%; }
.rail::before { content: ""; position: absolute; left: 25px; top: 26px; bottom: 26px; width: 1px; background: linear-gradient(180deg, rgba(124,196,255,0), rgba(124,196,255,.7) 18%, rgba(124,196,255,.7) 82%, rgba(124,196,255,0)); }
.st { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 18px; align-items: start; position: relative; }
.pic { width: 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; color: #dcecff; border: 1px solid rgba(160,205,255,.42); background: radial-gradient(circle at 32% 24%, rgba(170,215,255,.42), rgba(40,90,190,.28) 46%, rgba(6,16,38,.9)); box-shadow: 0 0 34px -8px rgba(110,170,255,.75), inset 0 1px 0 rgba(255,255,255,.35), inset 0 -8px 14px -8px rgba(90,150,255,.5); }
.stb { display: grid; gap: 10px; padding-top: 4px; min-width: 0; }
.stb h2 { margin: 0; font-size: 13px; font-weight: 500; letter-spacing: .16em; text-transform: uppercase; color: #9fb6dc; line-height: 44px; height: 44px; }
main.sk.ak .btn.pill { border-radius: 999px; font-weight: 500; min-height: 46px; padding: 0 24px; font-size: 15.5px; gap: 8px; width: auto; }
main.sk.ak .btn.pill:not(.primary) { background: rgba(255,255,255,.06); border: 1px solid rgba(160,205,255,.3); color: #e6f0ff; }
main.sk.ak details.opts { border: 0; padding: 0; } main.sk.ak details.opts summary { cursor: pointer; font-size: 13px; font-weight: 400; color: #8fa6cc; width: max-content; } main.sk.ak details.opts[open] summary { margin-bottom: 10px; } main.sk.ak details.opts > * + * { margin-top: 10px; }
main.sk.ak input[type=text], main.sk.ak input[type=number] { font: 400 14.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 8px 2px; border: 0; border-bottom: 1px solid rgba(160,205,255,.35); border-radius: 0; background: transparent; color: #edf3ff; max-width: 260px; }
main.sk.ak input:focus { outline: none; border-bottom-color: #8ccbff; }
main.sk.ak .field > span, main.sk.ak fieldset legend { font-weight: 400; font-size: 12.5px; color: #8fa6cc; }
main.sk.ak .scope { font-size: 13.5px; color: #c6d6f0; } main.sk.ak .scope code { font-weight: 500; background: transparent; padding: 0; }
main.sk.ak .out, main.sk.ak .out.secret { padding: 0; border: 0; background: transparent; gap: 8px; font-size: 14px; color: #c6d6f0; }
main.sk.ak .value { font-weight: 400; font-size: 13px; background: transparent; border-radius: 0; padding: 8px 0; border-top: 1px solid rgba(160,205,255,.25); border-bottom: 1px solid rgba(160,205,255,.25); color: #edf3ff; }
main.sk.ak .out.secret .value { border-color: rgba(255,150,160,.5); }
main.sk.ak ol.steps { font-size: 13.5px; color: #c6d6f0; padding-left: 18px; }
@media (max-width: 860px) { main.sk.ak .sk-hero { min-height: 0; } .rail { margin-top: 28px; } }`;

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
  // Defaults that fit a pilot (16 Dec 2026): an id from today's quarter, and the two scopes that make a company and list
  // them. Both can be changed under Options; nothing is ticked that the holder did not see.
  var now = new Date(), q = Math.floor(now.getUTCMonth() / 3) + 1;
  if (!$("k-id").value) $("k-id").value = "admin-" + now.getUTCFullYear() + "q" + q;
  D.defaults.forEach(function (sc) { if ($("k-scope-" + sc)) $("k-scope-" + sc).checked = true; });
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
  // 16 Dec 2026 (the owner: "copy the design from Purser Cloud; no boxes; pictograms, architecture"): a thin title on the
  // flow, and beside it the three steps as round glass pictograms on one line of light: make the key, give Cloudflare its
  // line, open the Platform page. What a step needs shows inside it; everything else is folded.
  const rail = `<ol class="rail" aria-label="Three steps">
<li class="st"><span class="pic">${icon("lock", 22)}</span><div class="stb" aria-labelledby="k-h-make">
  <h2 id="k-h-make">Make</h2>
  <div><button class="btn primary pill" type="button" id="k-make">Make my admin key</button></div>
  <p class="status" id="k-status" aria-live="polite"></p>
  <details class="opts"><summary>Options</summary>
  <label class="field" for="k-id"><span>Id</span><input type="text" id="k-id" placeholder="max-2026q4" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="40"></label>
  <fieldset><legend>Scopes</legend>
    ${scopes}
  </fieldset>
  <label class="field" for="k-days"><span>Days</span><input type="number" id="k-days" min="1" max="${ADMIN_KEY_MAX_DAYS}" step="1" value="${ADMIN_KEY_DEFAULT_DAYS}" inputmode="numeric"><span class="small muted" id="k-last"></span></label>
  </details>
  <div class="out secret" id="k-secret" hidden aria-live="polite">
    <p><b>Your key, shown once.</b> Save it in your password manager. Never paste it in a chat.</p>
    <code class="value" id="k-key"></code>
    <div class="row"><button class="btn primary pill" type="button" id="k-copy-key">Copy the key</button><button class="btn pill" type="button" id="k-saved">${icon("check", 16)}Saved, clear it</button></div>
    <p class="status" id="k-key-status"></p>
  </div>
  <p class="done" id="k-done" hidden>The key is cleared from this page.</p>
  <p class="small muted" id="k-none" hidden></p>
</div></li>
<li class="st"><span class="pic">${icon("database", 22)}</span><div class="stb" aria-labelledby="k-h-cf">
  <h2 id="k-h-cf">Cloudflare</h2>
  <div class="out" id="k-entry-box" hidden aria-live="polite">
    <p><b>Its line.</b> No secret in it. Good until <span id="k-until"></span>.</p>
    <code class="value" id="k-entry"></code>
    <div class="row"><button class="btn pill" type="button" id="k-copy-entry">Copy the line</button></div>
    <p class="status" id="k-entry-status"></p>
  </div>
  <details class="opts"><summary>Where it goes</summary>
  <ol class="steps">${ADMIN_KEY_DASHBOARD_STEPS.map((l) => `<li>${esc(l)}</li>`).join("")}</ol>
  </details>
</div></li>
<li class="st"><span class="pic">${icon("users", 22)}</span><div class="stb">
  <h2>Platform</h2>
  <div><a class="btn pill" href="${ADMIN_KEY_PLATFORM_URL}">Open the Platform page${icon("arrow-right", 16)}</a></div>
</div></li>
</ol>`;
  const body = `<main class="sk ak"><div class="wrap">
${heroHtml({ eyebrow: "Purser Cloud", h1: "Admin key.", lead: "Made in this browser. Nothing is sent.", actions: [], side: rail })}
</div></main>`;
  const html = page({
    title: "Make an admin key", description: "Make a Purser Cloud platform admin key in your own browser with WebCrypto, and the ADMIN_KEYS entry to paste into the Cloudflare dashboard. No server call.",
    tab: null, css: CSS, body, js: JS, stage: false,
    data: { scopes: ADMIN_SCOPES, maxDays: ADMIN_KEY_MAX_DAYS, defaults: ADMIN_KEY_DEFAULT_SCOPES },
    flow: { invite: false },
    source: "Source: src/ops/adminKeyPage.ts (the key and its entry by cloud/src/adminKeys.ts adminKeyOf, the code of npm run cloud:admin-key).",
    real: ["Real: the key is made in your browser with WebCrypto; nothing is sent to any server."],
  });
  return html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
