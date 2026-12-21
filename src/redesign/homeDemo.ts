// Home's live demo (21 Dec 2026, the owner: "a kind of /try on the homepage, but much cleaner"). A limit, three invoices,
// one signature, one changed cent. It drives the real engine of the hands-on demo (cloud/src/try/, passed on by the
// site's Worker: worker/src/tryEngine.ts), on the same origin, so the passkey belongs to this address:
//
//   Sign      POST /v1/try/start            a test company of the visitor's own (24 hours, made-up data, test money)
//             POST /v1/engine/samples/clean the invoice, through the engine's inbox
//             POST /v1/engine/invoices/…/pay, GET …/terms   the exact terms, stored before anything is signed
//             POST /v1/engine/passkey/…     a passkey made in this browser, for this company only
//             POST /v1/engine/passkey/pq/…  where the passkey can (its PRF), an ML-DSA-87 key bound to it: from then on the
//                                           engine asks for both signatures over the same terms, and refuses one alone
//             POST /v1/engine/proposals/…/approve, …/pay    the signature, or both, over those terms, then the payment
//   Cheat     POST …/pay with one cent more and the same signature: the engine refuses it
//
// What it does not do: no company, no request and no Claude call before the visitor presses Sign. The limit is worked out
// in the page with the engine's own rule (an invoice within the limit, from a supplier on file, needs nobody) and says
// "would pay", because nothing is paid by moving it. The engine's own limit for a test company is TRY_ALONE_LIMIT; the one
// invoice that can be signed is above it, and is only signable here while it is above the limit shown.
//
// Every word from the server goes on the page as text (textContent), never as markup. The state is kept in this tab in the
// shape the full demo reads (sessionStorage "purser.try", cloud/src/tryPage.ts), so its books open on the same payment.

import { PQ_LEG_JS } from "../../cloud/src/pqHybridUi.js";
import { SAMPLES } from "../../cloud/src/engine/samples.gen.js";
import { BOT_SOLVER_JS } from "../../cloud/src/try/botCheck.js";
import { FILM_URL } from "../config/brand.js";
import { TRY_ALONE_LIMIT } from "../config/policy.js";
import { TRY_FULL_URL, esc, icon } from "./ui.js";

export const DEMO_ID = "demo";
/** The slider: euros. It starts at the engine's own limit for a test company. */
export const DEMO_LIMIT = { min: 0, max: 2500, step: 50, start: Number(TRY_ALONE_LIMIT.amount) } as const;

export interface DemoInvoice { key: string; vendor: string; no: string; cents: number; due: string; /** Why it waits whatever the limit is; none: the limit decides. */ held?: string }
/** The three invoices: samples the engine really has (cloud/src/engine/samples.gen.ts), with what it does with each. */
export const DEMO_INVOICES: readonly DemoInvoice[] = (["within", "clean", "unknown"] as const).map((key) => {
  const s = SAMPLES.find((x) => x.key === key), r = s?.row;
  if (!s || !r || r.currency !== "EUR") throw new Error(`the home demo has no sample ${key}`);
  const due = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${r.due_date}T12:00:00Z`));
  if (s.expect.status !== "ready" && s.expect.finding !== "new_supplier") throw new Error(`the home demo has no words for ${key}`);
  return { key, vendor: r.vendor, no: r.invoice_no, cents: Math.round(Number(r.amount) * 100), due, ...(s.expect.status === "ready" ? {} : { held: "New supplier, bank account not checked yet" }) };
});
const SIGNED = DEMO_INVOICES.find((i) => i.key === "clean")!;

export const euros = (cents: number) => `€${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const euro = (n: number) => `€${n.toLocaleString("en-US")}`;

/** Every word the demo shows, in one place (held to the site's plain-words rules by test/home-demo.test.ts). */
export const DEMO_COPY = {
  limit: "Your limit", live: "Live demo, test money", alone: "Agents pay alone up to", above: "Anything above this waits for your signature.", invoices: "Today's invoices",
  would: "Would pay itself", held: "Held", needs: "Needs your signature",
  sign: { ios: "Sign with Face ID", mac: "Sign with Touch ID", windows: "Sign with Windows Hello", other: "Sign with passkey" },
  method: { ios: "Face ID", mac: "Touch ID", windows: "Windows Hello", other: "a passkey" },
  first: "The first time, your browser asks to create a test passkey. It works on this site only.",
  twice: "If your device can, it asks once more to add a second key, built to withstand quantum computers.",
  steps: { start: "Opening a test company for you", read: "Reading the invoice", terms: "Checking it and writing down the exact terms" },
  preparing: "Preparing",
  makeHead: "First, create your test passkey", make: "Create passkey",
  waitHead: "Waiting for your passkey", wait: "Confirm in the window your browser opened.", cancel: "Cancel",
  saving: "Saving your passkey",
  legHead: "Now the second signature", leg: "A key built to withstand quantum computers, locked by the same passkey. Confirm once more to add it.", legGo: "Add the second key", legSkip: "Sign with the passkey alone",
  legBusy: "Adding the second key", both: "Both signatures are given at once, with one confirmation.", noLeg: "This device can't add the post-quantum signature yet, so your passkey signs alone.",
  signHead: "You sign {amount} to {vendor}", signLine: "Invoice {no}, account ending {iban}. Change any of it and your signature no longer counts.",
  cancelled: "Nothing was signed. The window was closed or timed out.",
  paying: "Signed. Paying now", payingLine: "Purser checks your signature against the exact terms first.",
  paidSandbox: "Paid in sandbox", paidTest: "Paid on a test bank", signedBoth: "Signed with {method} and a post-quantum key", signedNoLeg: "Signed with your passkey. This device can't add the post-quantum signature yet", signedAlone: "Signed with your passkey alone", signedNative: "Signed with a post-quantum passkey on this device",
  cheatHead: "Now try to cheat", cheatLine: "Your signature covers exactly {amount}.", cheat: "Pay {more} instead",
  trying: "Asking for {more}", tryingLine: "With the signature you gave for {amount}.",
  refusedHead: "Refused. Nothing was paid.", refusedLine: "You signed {amount}. Someone asked for {more}.",
  again: "Start again", proof: "Save the proof", check: "Check it yourself", books: "See the books",
  noKeyHead: "This browser can't use passkeys", noKey: "Open this page in Safari, Chrome or Edge to sign, or watch the recording.",
  limitedHead: "The demo is taking a break", downHead: "The live demo isn't available right now", down: "Nothing was signed and nothing was paid.",
  film: "Watch the recording", retry: "Try again",
  usedHead: "This invoice is already paid", used: "Purser pays an invoice once. Start again for a new test company.",
  goneHead: "Your test company was deleted", gone: "Test companies last 24 hours. Start again for a new one.",
  failedHead: "That didn't go through",
  noscript: "The live demo needs JavaScript.",
} as const;

const IC = {
  ok: [["path", { d: "m5 12 5 5L20 7" }]],
  hold: [["path", { d: "M12 8v5M12 16.5v.01" }], ["circle", { cx: "12", cy: "12", r: "9" }]],
  face: [["path", { d: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1M15 9v1M9 15c1.7 1.3 4.3 1.3 6 0" }]],
} as const;
const svg = (k: keyof typeof IC) => `<svg class="i" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[k].map(([t, a]) => `<${t} ${Object.entries(a).map(([n, v]) => `${n}="${v}"`).join(" ")}/>`).join("")}</svg>`;

function rowHtml(i: DemoInvoice): string {
  const sub = i.held ?? `${i.no}, due ${i.due}`;
  const st = i.held ? `<span class="d-st warn">${svg("hold")}<span>${esc(DEMO_COPY.held)}</span></span>`
    : i.cents <= DEMO_LIMIT.start * 100 ? `<span class="d-st">${svg("ok")}<span>${esc(DEMO_COPY.would)}</span></span>`
    : `<button class="btn accent d-sign" type="button" id="d-sign">${svg("face")}<span>${esc(DEMO_COPY.sign.other)}</span></button>`;
  return `<div class="row d-row" data-inv="${esc(i.key)}"><div class="t"><b>${esc(i.vendor)}</b><span class="d-sub">${esc(sub)}</span></div><span class="amt">${esc(euros(i.cents))}</span><div class="d-act">${st}</div></div>${i === SIGNED ? '<div class="d-x" id="d-x" role="status" aria-live="polite" hidden></div>' : ""}`;
}

/** The demo as served: complete and readable before any script runs. */
export function demoHtml(): string {
  const C = DEMO_COPY;
  return `<div class="demo" id="${DEMO_ID}">
<div class="lab"><h2 class="lab-h" id="d-lim-h">${esc(C.limit)}</h2><span>${esc(C.live)}</span></div>
<div class="card d-lim"><div><b>${esc(C.alone)}</b><p id="d-lim-p">${esc(C.above)}</p></div><output for="d-range" id="d-out">${esc(euro(DEMO_LIMIT.start))}</output><input type="range" id="d-range" aria-label="${esc(C.alone)}" aria-describedby="d-lim-p" aria-valuetext="${esc(euro(DEMO_LIMIT.start))}" min="${DEMO_LIMIT.min}" max="${DEMO_LIMIT.max}" step="${DEMO_LIMIT.step}" value="${DEMO_LIMIT.start}"></div>
<div class="lab"><h2 class="lab-h">${esc(C.invoices)}</h2></div>
<div class="card rows d-rows">${DEMO_INVOICES.map(rowHtml).join("")}</div>
<noscript><p class="d-no">${esc(C.noscript)} <a href="${esc(FILM_URL)}">${esc(C.film)}</a></p></noscript>
</div>`;
}

export const DEMO_CSS = `
/* The live demo (src/redesign/homeDemo.ts). */
.demo { min-width: 0; scroll-margin-top: 16px; }
.lab { display: flex; justify-content: space-between; gap: 16px; margin: 24px 4px 8px; font-size: 14px; color: var(--muted); }
.lab:first-child { margin-top: 0; }
.lab-h { margin: 0; font-size: 14px; line-height: 1.5; letter-spacing: 0; color: var(--muted); }
:root .lab .lab-h { font-weight: 400; }
.d-lim { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 20px; padding: 20px 22px; }
.d-lim b { display: block; } .d-lim p { margin: 0; font-size: 14px; color: var(--muted); }
.d-lim output { font-size: 24px; line-height: 1.2; font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.d-lim input { grid-column: 1 / -1; -webkit-appearance: none; appearance: none; width: 100%; height: 44px; margin: 6px 0 -6px; background: none; cursor: pointer; --f: ${(DEMO_LIMIT.start / DEMO_LIMIT.max) * 100}%; }
/* The slider's track: two flat colours that meet at the thumb. */
.d-lim input::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(90deg, var(--accent) var(--f), var(--track) var(--f)); }
.d-lim input::-moz-range-track { height: 6px; border-radius: 3px; background: var(--track); }
.d-lim input::-moz-range-progress { height: 6px; border-radius: 3px; background: var(--accent); }
.d-lim input::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 28px; height: 28px; margin-top: -11px; border-radius: 50%; background: #fff; border: 1px solid var(--track); }
.d-lim input::-moz-range-thumb { width: 26px; height: 26px; border-radius: 50%; background: #fff; border: 1px solid var(--track); }
.d-lim input:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; border-radius: 12px; }
.rows > .d-row { display: grid; grid-template-columns: minmax(0, 1fr) auto 214px; gap: 4px 20px; }
.d-act { display: flex; justify-content: flex-end; min-width: 0; }
.d-st { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; color: var(--muted); }
.d-st.warn { color: var(--warn); }
.d-sign { width: 100%; }
.d-x { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 18px 22px; background: color-mix(in srgb, var(--raise) 45%, var(--card)); }
.d-x[hidden] { display: none; }
.d-x > div:first-child { min-width: 0; }
.d-x b { display: flex; align-items: flex-start; gap: 8px; } .d-x b .i { flex: none; margin-top: 3px; } .d-x b.warn { color: var(--warn); }
.d-x p { margin: 2px 0 0; font-size: 14px; color: var(--muted); }
.d-x .d-links { display: flex; flex-wrap: wrap; gap: 0 18px; margin-top: 4px; }
.d-x .d-links :is(a, button) { display: inline-flex; align-items: center; min-height: 44px; padding: 0; border: 0; background: none; font: 400 14px/1.4 Inter, system-ui, sans-serif; color: var(--text); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.d-x .btn { flex: none; min-width: 168px; }
.d-x .btn:not(.accent) { background: var(--card); border: 1px solid var(--line); }
/* The steps while the invoice is prepared: the one that runs, the ones done. */
.d-steps { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; font-size: 14px; color: var(--muted); }
.d-steps li { display: flex; align-items: center; gap: 8px; } .d-steps li .i { width: 16px; height: 16px; } .d-steps li.on { color: var(--text); }
.d-dot { width: 16px; height: 16px; flex: none; display: grid; place-items: center; } .d-dot::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--track); }
.d-steps li.on .d-dot::before { width: 8px; height: 8px; background: var(--text); }
@media (prefers-reduced-motion: no-preference) { .d-steps li.on .d-dot::before { animation: d-wait 1.2s ease-in-out infinite alternate; } }
@keyframes d-wait { from { opacity: .3; } to { opacity: 1; } }
.d-no { margin: 12px 4px 0; font-size: 14px; color: var(--muted); }
@media (max-width: 760px) {
  .d-lim { padding: 16px; }
  .rows > .d-row { grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 10px 14px; min-height: 0; }
  .d-act { grid-column: 1 / -1; justify-content: flex-start; }
  .d-x { flex-direction: column; align-items: stretch; gap: 14px; padding: 16px; } .d-x .btn { width: 100%; }
}
`;

/** The page's script for it: plain, no library, one state at a time. */
export const DEMO_JS = `(() => {
  const root = document.getElementById(${JSON.stringify(DEMO_ID)});
  if (!root || !window.fetch) return;
  const C = ${JSON.stringify(DEMO_COPY)}, IC = ${JSON.stringify(IC)}, INV = ${JSON.stringify(DEMO_INVOICES.map((i) => ({ key: i.key, cents: i.cents, held: !!i.held })))};
  const SIGNED = ${JSON.stringify({ vendor: SIGNED.vendor, no: SIGNED.no, cents: SIGNED.cents, sub: `${SIGNED.no}, due ${SIGNED.due}` })}, FILM = ${JSON.stringify(FILM_URL)}, FULL = ${JSON.stringify(TRY_FULL_URL)}, MAX = ${DEMO_LIMIT.max};
  const $ = (s) => root.querySelector(s), range = $("#d-range"), out = $("#d-out"), box = $("#d-x"), row = $('[data-inv="clean"]');
  const euros = (c) => "€" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fill = (s, v) => s.replace(/\\{(\\w+)\\}/g, (_, k) => String(v[k] ?? ""));
  const V = { amount: euros(SIGNED.cents), more: euros(SIGNED.cents + 1), vendor: SIGNED.vendor, no: SIGNED.no };

  // Links from before the demo moved here (/try): an event's start token, the second approver's invite, agent to agent.
  let token = null;
  { const h = location.hash, m = /^#[ej]=([A-Za-z0-9_.~-]{1,256})$/.exec(h);
    if (/^#second=|^#agents$/.test(h)) { location.replace(FULL + h); return; }
    if (m) { token = m[1]; history.replaceState(null, "", location.pathname + location.search); }
    if (/[?&]from=try(&|$)/.test(location.search)) { history.replaceState(null, "", location.pathname + location.hash); if (innerWidth <= 1080) root.scrollIntoView(); } }

  // --- the device's own word for its passkey ---
  const ua = navigator.userAgent || "", touch = navigator.maxTouchPoints > 1;
  const kind = /iPhone/.test(ua) ? "ios" : /Macintosh/.test(ua) && !touch ? "mac" : /Windows/.test(ua) ? "windows" : "other";
  V.method = C.method[kind];

  // --- elements ---
  const NS = "http://www.w3.org/2000/svg";
  const icon = (k) => { const s = document.createElementNS(NS, "svg"); for (const [a, v] of Object.entries({ class: "i", viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(a, v); for (const [t, at] of IC[k]) { const e = document.createElementNS(NS, t); for (const n in at) e.setAttribute(n, at[n]); s.append(e); } return s; };
  const el = (t, cls, ...kids) => { const e = document.createElement(t); if (cls) e.className = cls; e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
  const button = (label, fn, accent, ic) => { const b = el("button", "btn" + (accent ? " accent" : ""), ic ? icon(ic) : null, el("span", "", label)); b.type = "button"; b.addEventListener("click", fn); return b; };
  const link = (label, href, ext) => { const a = el("a", "", label); a.href = href; if (ext) { a.target = "_blank"; a.rel = "noopener"; } return a; };
  const status = (k, words, warn) => el("span", "d-st mo-in" + (warn ? " warn" : ""), icon(k), el("span", "", words));
  function panel(head, line, o = {}) {
    const t = el("div", "", el("b", o.warn ? "warn" : "", o.warn ? icon("hold") : null, el("span", "", head)), line ? el("p", "", line) : null, o.more ?? null, o.links ? el("div", "d-links", ...o.links) : null);
    const inner = [t, ...(o.act ? [o.act] : [])]; inner.forEach((n) => n.classList.add("mo-in"));
    box.replaceChildren(...inner); box.hidden = false;
  }
  const act = (...n) => row.querySelector(".d-act").replaceChildren(...n);
  const sub = (t) => { row.querySelector(".d-sub").textContent = t; };
  const waits = () => el("span", "d-st", el("span", "", C.needs));
  const film = () => link(C.film, FILM, true);

  // --- the state, kept in this tab in the full demo's shape ---
  const KEY = "purser.try";
  let S = {}, step = "idle", run = 0, eng = null, terms = null, making = null, abort = null, proof = null, leg = "none";
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
  const forget = () => { S = {}; eng = terms = making = proof = null; leg = "none"; PQ_WRAPS = null; try { sessionStorage.removeItem(KEY); } catch (e) {} };

  // --- the limit: the rows change at once, by the engine's rule ---
  function paint() {
    const v = Number(range.value), words = "€" + v.toLocaleString("en-US");
    out.textContent = words; range.setAttribute("aria-valuetext", words); range.style.setProperty("--f", v / MAX * 100 + "%");
    for (const i of INV) {
      if (i.held || i.key === "clean" && step !== "idle") continue;
      const alone = i.cents <= v * 100, a = root.querySelector('[data-inv="' + i.key + '"] .d-act'), now = alone ? "would" : "sign";
      if (a.dataset.now === now) continue;
      a.dataset.now = now;
      if (alone) a.replaceChildren(status("ok", C.would));
      else if (i.key === "clean") { const b = button(C.sign[kind], begin, true, "face"); b.classList.add("d-sign", "mo-in"); b.id = "d-sign"; a.replaceChildren(b); }
      else a.replaceChildren(waits());
    }
  }
  range.addEventListener("input", paint);

  // --- requests: the session renewed once on a 401 ---
  async function call(method, path, body) {
    const headers = {}; if (S.session) headers.authorization = "Bearer " + S.session; if (body !== undefined) headers["content-type"] = "application/json";
    let r; try { r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); } catch (e) { return { status: 0, json: {} }; }
    let json = null; try { json = await r.json(); } catch (e) {}
    return { status: r.status, json: json && typeof json === "object" ? json : {} };
  }
  async function api(method, path, body) {
    const r = await call(method, path, body);
    if (r.status !== 401 || !S.visitor_token) return r;
    const n = await call("POST", "/v1/try/session", { tenant_id: S.tenant, visitor_token: S.visitor_token });
    if (n.status !== 200 || typeof n.json.session !== "string") return n.status === 200 ? r : n;
    S.session = n.json.session; S.expires_at = n.json.expires_at ?? null; save();
    return call(method, path, body);
  }
  class Stop extends Error { constructor(r) { super(r.json && (r.json.message || r.json.error) || "stop"); this.r = r; } }
  const need = (r, ok) => { if (!ok) throw new Stop(r); return r.json; };
  const P = (id) => "/v1/engine/proposals/" + encodeURIComponent(id);

  // --- 1. Sign pressed: a test company, the invoice, its exact terms ---
  function preparing(at) {
    act(el("span", "d-st", el("span", "", C.preparing)));
    const ids = ["start", "read", "terms"], n = ids.indexOf(at);
    const list = el("ol", "d-steps", ...ids.map((k, i) => el("li", i === n ? "on" : "", i < n ? icon("ok") : el("span", "d-dot"), C.steps[k])));
    if (box.querySelector(".d-steps")) box.querySelector(".d-steps").replaceWith(list); else panel(C.preparing, C.first, { more: list });
  }
  async function begin() {
    if (step !== "idle") return;
    if (!(window.PublicKeyCredential && navigator.credentials)) { step = "nokey"; act(waits()); panel(C.noKeyHead, C.noKey, { warn: true, act: button(C.retry, reset), links: [film()] }); return; }
    step = "prep"; const me = ++run;
    try {
      preparing("start");
      await start(); if (me !== run) return;
      preparing("read");
      const filed = await api("POST", "/v1/engine/samples/clean"), inv = need(filed, filed.status === 200 && filed.json.invoice && filed.json.invoice.id).invoice;
      if (me !== run) return;
      preparing("terms");
      const made = await api("POST", "/v1/engine/invoices/" + encodeURIComponent(inv.id) + "/pay"), p = need(made, made.status === 200 && made.json.proposal && made.json.proposal.id).proposal;
      const [t, e, k] = await Promise.all([api("GET", P(p.id) + "/terms"), api("GET", "/v1/engine"), api("POST", "/v1/engine/passkey/start")]);
      terms = need(t, t.status === 200 && t.json.terms).terms; eng = need(e, e.status === 200); making = k.status === 200 && k.json.user ? { at: Date.now(), json: k.json } : null;
      S.proposal = { id: p.id, challenge: p.challenge, terms_sha256: p.terms_sha256, invoice: inv.id }; S.screen = "approve"; save();
      if (me !== run) return;
      ready();
    } catch (e) { if (me === run) stopped(e); }
  }
  async function start() {
    const body = token ? { token } : {};
    let r = await call("POST", "/v1/try/start", body);
    if (r.status === 403 && r.json.code === "bot_check") {
      const c = await call("POST", "/v1/try/challenge", {});
      const n = c.status === 200 && c.json.required ? solveProof(c.json.challenge, c.json.difficulty) : null;
      r = await call("POST", "/v1/try/start", Object.assign({}, body, n ? { proof: { challenge: c.json.challenge, nonce: n.nonce } } : {}));
    }
    need(r, (r.status === 201 || r.status === 200) && typeof r.json.session === "string");
    S = { t0: Date.now(), passed: [], after: 0 };
    for (const k of ["tenant", "session", "visitor_token", "expires_at", "pool", "mode"]) S[k] = r.json[k] ?? null;
    if (S.tenant && S.tenant.id) S.tenant = S.tenant.id;
    save();
  }

  // --- 2. The passkey: made once, in its own press, so the browser sees the press ---
  const passkey = () => eng && eng.passkey && eng.passkey.credential_id;
  function ready(said) {
    act(waits());
    if (!passkey()) { step = "make"; panel(said || C.makeHead, C.first + " " + C.twice, { warn: !!said, act: button(C.make, make, true, "face") }); focusAct(); return; }
    if (leg === "offer") {
      step = "leg"; const skip = el("button", "", C.legSkip); skip.type = "button"; skip.addEventListener("click", () => { leg = "skipped"; ready(); });
      panel(said || C.legHead, C.leg, { warn: !!said, act: button(C.legGo, addLeg, true, "face"), links: [skip] }); focusAct(); return;
    }
    step = "sign";
    const line = fill(C.signLine, Object.assign({}, V, { iban: String(terms.iban_last4 ?? "") })), more = leg === "bound" ? el("p", "", C.both) : leg === "none" ? el("p", "", C.noLeg) : null;
    panel(said || fill(C.signHead, V), line, { warn: !!said, act: button(C.sign[kind], sign, true, "face"), more }); focusAct();
  }
  const focusAct = () => { const b = box.querySelector(".btn"); if (b) b.focus({ preventScroll: true }); if (b && b.getBoundingClientRect().bottom > innerHeight) b.scrollIntoView({ block: "center" }); };
  const b64u = (buf) => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); };
  const bytes = (s) => { const n = String(s).replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(n + "===".slice((n.length + 3) % 4)), (c) => c.charCodeAt(0)); };
  const credOf = (c, response) => Object.assign({ id: c.id, rawId: b64u(c.rawId), type: c.type, response, clientExtensionResults: noPrfResults(c.getClientExtensionResults()) }, c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {});
  const signedOf = (c) => { const r = c.response; return credOf(c, Object.assign({ clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature) }, r.userHandle ? { userHandle: b64u(r.userHandle) } : {})); };
  // The post-quantum leg: the console's own helper (cloud/src/pqHybridUi.ts PQ_LEG_JS), given what it asks for.
  const fromB64u = bytes, CFG = { rpId: location.hostname }, Expired = Stop, engineStale = () => {}, t = (k) => k;
  const engineCall = async (path, o = {}) => { const r = await api(o.method || "GET", path, o.body); if (r.status < 200 || r.status > 299) { if (r.status === 0 || r.status === 410 || r.status >= 500) throw new Stop(r); throw new Error(r.json.message || r.json.error || "refused"); } return r.json; };
  ${PQ_LEG_JS}
  async function prompt(fn) {
    abort = new AbortController(); const t = setTimeout(() => abort.abort(), 120000), ac = abort;
    act(waits()); panel(fill(C.waitHead, V), C.wait, { act: button(C.cancel, () => ac.abort()) });
    try { return await fn(ac.signal); } finally { clearTimeout(t); abort = null; }
  }
  async function make() {
    if (step !== "make") return; step = "making"; const me = run;
    try {
      // The start was asked for while the terms were written, so the prompt opens on the press; asked again when old.
      if (!making || Date.now() - making.at > 180000) { const k = await api("POST", "/v1/engine/passkey/start"); need(k, k.status === 200 && k.json.user); making = { at: Date.now(), json: k.json }; }
      const s = making.json; making = null; let made;
      try {
        made = await prompt((signal) => navigator.credentials.create({ signal, publicKey: { rp: { id: s.rp.id, name: s.rp.name }, user: { id: new TextEncoder().encode(s.user.id), name: s.user.name, displayName: s.user.displayName }, challenge: bytes(s.challenge),
          pubKeyCredParams: [-50, -49, -48, -7, -257].map((alg) => ({ type: "public-key", alg })), excludeCredentials: (s.exclude || []).map((id) => ({ type: "public-key", id: bytes(id) })),
          authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none", timeout: 120000, extensions: pqExt() } }));
      } catch (e) { if (me === run) ready(C.cancelled); return; }
      panel(C.saving, "");
      const r = made.response, f = await api("POST", "/v1/engine/passkey/finish", { code: s.code, credential: credOf(made, { clientDataJSON: b64u(r.clientDataJSON), attestationObject: b64u(r.attestationObject), transports: typeof r.getTransports === "function" ? r.getTransports() : [] }) });
      need(f, f.status === 200 && f.json.credential_id);
      eng = Object.assign({}, eng, { passkey: { credential_id: f.json.credential_id } });
      if (me !== run) return;
      // A device whose passkey is itself post-quantum (ML-DSA) signs with that; the engine binds no second key to it.
      const alg = typeof r.getPublicKeyAlgorithm === "function" ? r.getPublicKeyAlgorithm() : 0;
      leg = alg <= -48 && alg >= -50 ? "native" : prfReported(made) ? "offer" : "none";
      if (leg === "offer") { step = "leg"; return addLeg(true); }
      ready();
    } catch (e) { if (me === run) stopped(e); }
  }
  // The second key, bound to the passkey by one more confirmation. Asked for at once; a browser that wants a press of its
  // own for each prompt (Safari) refuses that, and then the button asks again. What cannot be bound is never claimed.
  async function addLeg(atOnce) {
    if (step !== "leg") return; step = "legging"; const me = run;
    act(waits()); panel(C.legHead, C.leg, { more: el("p", "", C.wait) });
    try { await pqEnrol(); leg = "bound"; if (me === run) ready(); }
    catch (e) {
      if (me !== run) return;
      if (e instanceof Stop) { stopped(e); return; }
      if (e && e.message === "cs.pq.no_prf") leg = "none"; else if (!(e && e.name === "NotAllowedError")) leg = "skipped"; else leg = "offer";
      ready(leg === "offer" && atOnce !== true ? C.cancelled : undefined);
    }
  }

  // --- 3. The signature over the exact terms, then the payment ---
  async function sign() {
    if (step !== "sign") return; step = "signing"; const me = run; let c;
    try { c = await prompt((signal) => navigator.credentials.get({ signal, publicKey: { challenge: bytes(S.proposal.challenge), rpId: location.hostname, allowCredentials: [{ type: "public-key", id: bytes(passkey()) }], userVerification: "required", timeout: 120000, extensions: pqExt() } })); }
    catch (e) { if (me === run) ready(C.cancelled); return; }
    panel(C.paying, C.payingLine);
    try {
      // One confirmation, both signatures: the passkey's and, where a second key is bound, that key's (approvalBody).
      const body = await approvalBody(c, { terms_sha256: S.proposal.terms_sha256, challenge: S.proposal.challenge }), cred = body.credential;
      const a = await api("POST", P(S.proposal.id) + "/approve", body);
      need(a, a.status === 200 && a.json.status === "approved");
      S.cred = cred; S.pq = body.pq ?? null; S.leg = body.pq ? "bound" : leg === "native" || leg === "skipped" ? leg : "none"; S.passed = ["sign"]; save();
      if (a.json.held === true) {
        const y = await api("POST", P(S.proposal.id) + "/pay", withPq({ terms, credential: cred }));
        need(y, y.status === 200 && (y.json.outcome === "paid" || y.json.outcome === "paid_once"));
        S.settled = y.json.settled ?? {}; S.awx = y.json.airwallex_payout ?? null; if (y.json.proof) S.proof = y.json.proof;
      } else S.settled = a.json.settled ?? {};
      S.terms = terms; S.screen = "books"; save();
      if (me === run) paid();
    } catch (e) { if (me === run) stopped(e); }
  }
  const withPq = (b) => (S.pq ? Object.assign(b, { pq: S.pq }) : b);
  const signedWords = () => (S.leg === "bound" ? fill(C.signedBoth, V) : S.leg === "native" ? C.signedNative : S.leg === "skipped" ? C.signedAlone : C.signedNoLeg);
  function paid(quiet) {
    step = "paid"; sub(signedWords());
    act(status("ok", S.awx && S.awx.source === "airwallex-sandbox" ? C.paidSandbox : C.paidTest));
    panel(C.cheatHead, fill(C.cheatLine, V), { act: button(fill(C.cheat, V), cheat), links: quiet ? [link(C.books, FULL), again()] : null });
    if (!quiet) focusAct();
  }
  const again = () => { const b = el("button", "", C.again); b.type = "button"; b.addEventListener("click", reset); return b; };

  // --- 4. One cent more, with the same signature ---
  async function cheat() {
    if (step !== "paid") return; step = "cheating"; const me = run;
    panel(fill(C.trying, V), fill(C.tryingLine, V));
    try {
      const r = await api("POST", P(S.proposal.id) + "/pay", withPq({ terms: Object.assign({}, terms, { amount: ((SIGNED.cents + 1) / 100).toFixed(2) }), credential: S.cred }));
      need(r, r.status === 200 && r.json.outcome === "refused" && Number(r.json.transfers_after) === Number(r.json.transfers_before));
      proof = r.json.proof ?? null; S.refusedProof = proof; S.passed = ["sign", "refuse"]; save();
      if (me === run) refused();
    } catch (e) { if (me === run) stopped(e); }
  }
  function refused() {
    step = "refused";
    const dl = () => { const a = el("a"), u = URL.createObjectURL(new Blob([JSON.stringify(proof, null, 2)], { type: "application/json" })); a.href = u; a.download = "purser-proof.json"; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000); };
    const save = el("button", "", C.proof); save.type = "button"; save.addEventListener("click", dl);
    panel(C.refusedHead, fill(C.refusedLine, V), { warn: true, act: button(C.again, reset), links: [...(proof ? [save, link(C.check, "/verify")] : []), link(C.books, FULL)] }); focusAct();
  }

  // --- what can go wrong, said as it is ---
  function stopped(e) {
    const r = e instanceof Stop ? e.r : { status: 0, json: {} }, j = r.json || {}, said = typeof j.message === "string" && j.message ? j.message : typeof j.error === "string" && /\\s/.test(j.error) ? j.error : "";
    const failed = step; step = "error"; act(waits());
    const go = button(C.again, reset);
    if (r.status === 410) panel(C.goneHead, C.gone, { warn: true, act: go });
    else if (r.status === 429) panel(C.limitedHead, said, { warn: true, act: button(C.retry, reset), links: [film()] });
    else if (j.outcome === "paid_once" || r.status === 409) panel(C.usedHead, C.used, { warn: true, act: go });
    else if (failed === "prep" || r.status === 0 || r.status >= 500 || r.status === 404) panel(C.downHead, r.status === 503 && said ? said : C.down, { warn: true, act: button(C.retry, reset), links: [film()] });
    else panel(C.failedHead, said || C.down, { warn: true, act: go, links: [film()] });
    focusAct();
  }
  function reset() {
    run++; if (abort) abort.abort(); forget(); step = "idle"; box.hidden = true; box.replaceChildren(); sub(SIGNED.sub);
    delete row.querySelector(".d-act").dataset.now; paint();
    const b = $("#d-sign"); if (b) b.focus({ preventScroll: true });
  }

  // A payment already signed in this tab (a reload, Back): shown as it stands, not offered again.
  try {
    const o = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (o && o.settled && o.cred && o.terms && o.proposal && o.terms.reference === SIGNED.no) { S = o; terms = o.terms; if (o.refusedProof) { proof = o.refusedProof; act(status("ok", S.awx && S.awx.source === "airwallex-sandbox" ? C.paidSandbox : C.paidTest)); sub(signedWords()); refused(); if (document.activeElement) document.activeElement.blur(); } else paid(true); }
  } catch (e) {}
  delete row.querySelector(".d-act").dataset.now; paint();
  ${BOT_SOLVER_JS}
})();`;
