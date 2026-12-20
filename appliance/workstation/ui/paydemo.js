// Agent payments demo: the Turnstone proposal's story, step by step, from Purser's own passport code (paydemo.run runs
// examples/turnstone-agent-payments.ts offline, on fresh test keys, with test money).
//   - It shows: there is no control here that approves, pays, resumes or loosens anything. Its one action is to run the
//     demo again, which moves no money (src/payDemo.ts).
//   - The CFO's Face ID in the story is the test passkey fake: the page says so on every step where it signs.
//   - Every text is set with textContent (h's text); what the call answers is read as data, never as markup.
//   - Steps appear one after another; under prefers-reduced-motion they are all there at once, with no transition.
/* global window */
"use strict";
(function () {
  /** What each outcome means for a person: allowed, waits for the CFO, or stopped. Anything not named is stopped. */
  var KIND = { kya_verified: "ok", within: "ok", "within+receipt": "ok", cfo_approved: "ok", vc_verified: "ok", active: "ok", needs_cfo: "wait" };
  var COLOR = { ok: ["#6ea8ff", "rgba(110,168,255,.12)", "rgba(110,168,255,.45)"], wait: ["#b8a2ff", "rgba(167,139,250,.14)", "rgba(167,139,250,.5)"], stop: ["#fb8a9c", "rgba(251,113,133,.12)", "rgba(251,113,133,.45)"] };
  /** Plain words for each step the demo records; the code Purser answered is shown next to it. */
  var SAYS = {
    a_passport_kya: "Passport issued; its KYA card checks out",
    b_within: "Small payment allowed, with a signed receipt",
    b_payee_not_listed: "A payee the passport does not list: refused",
    c_over_limit: "Over the limit: waits for the CFO",
    c_after_cfo: "The CFO signed these exact terms: allowed once",
    c_one_cent_changed: "One cent more: waits for the CFO again",
    d_sub_within: "Sub-agent within its own, narrower limits: allowed",
    d_sub_exceeds_parent: "A sub-passport wider than its parent: refused",
    e_revoked: "Passport revoked: the next ask is refused",
    e_sub_revoked: "Its sub-agent is refused too",
    f_vc: "The credential verifies without asking Purser",
    f_vc_tampered: "The credential changed by one cent: refused",
    f_status_list: "The signed status list says: revoked",
  };
  var STEP_GAP_MS = 650;

  function kindOf(outcome) { return Object.prototype.hasOwnProperty.call(KIND, outcome) ? KIND[outcome] : "stop"; }
  function reducedMotion() {
    try { return !!(window.__purserMotion ? window.__purserMotion.reduced() : (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)); } catch (e) { void e; return true; }
  }
  function str(x, max) { return typeof x === "string" ? x.slice(0, max || 400) : ""; }

  /** The call's answer, checked: six sections of strings, or null. */
  function readRun(d) {
    if (!d || typeof d !== "object" || !Array.isArray(d.sections)) return null;
    var out = [];
    for (var i = 0; i < d.sections.length && i < 12; i++) {
      var s = d.sections[i];
      if (!s || typeof s !== "object" || !Array.isArray(s.lines) || !Array.isArray(s.outcomes)) return null;
      out.push({
        key: str(s.key, 4), title: str(s.title, 240),
        lines: s.lines.filter(function (l) { return typeof l === "string"; }).slice(0, 40).map(function (l) { return l.slice(0, 400); }),
        outcomes: s.outcomes.filter(function (o) { return o && typeof o.step === "string" && typeof o.outcome === "string"; }).slice(0, 12).map(function (o) { return { step: o.step.slice(0, 60), outcome: o.outcome.slice(0, 60) }; }),
      });
    }
    return { sample: !!d.sample, rule: str(d.rule), simulated: str(d.simulated_cfo), sections: out };
  }

  function mount(box, k) {
    var h = k.h, act = k.act, call = k.call, peek = k.peek;
    var timers = [];
    function clearTimers() { timers.forEach(function (t) { window.clearTimeout(t); }); timers = []; }

    // ---- the flow, as the one-pager draws it ------------------------------------------------------------------------
    function node(title, sub, c) {
      return h("div", { cls: "pd-node", style: "border:1px solid " + c[2] + ";background:" + c[1] + ";border-radius:14px;padding:10px 12px;min-width:0" },
        h("div", { style: "font-weight:700;font-size:14px", text: title }), h("div", { cls: "faint", style: "font-size:12px;margin-top:2px", text: sub }));
    }
    var arrow = function () { return h("div", { "aria-hidden": "true", style: "align-self:center;color:#8390ad;font-size:18px", text: "→" }); };
    var flow = h("section", { cls: "sc-card pd-flow", "aria-label": "How a payment flows" },
      h("div", { cls: "sc-h", text: "HOW IT WORKS" }),
      h("div", { style: "display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1.2fr) auto minmax(0,1.5fr);gap:10px;align-items:center" },
        node("Agent (e.g. Turnstone's)", "wants to pay", COLOR.wait),
        arrow(),
        node("Purser spend check", "passport · limits · KYA", COLOR.ok),
        arrow(),
        h("div", { style: "display:grid;gap:6px" },
          node("Within limits: pay", "plus a signed receipt", COLOR.ok),
          node("Over a limit: the CFO", "Face ID on the exact terms", COLOR.wait),
          node("Revoked or odd: stopped", "refused, with the reason", COLOR.stop))));

    // ---- the header: what this is, and the one action -------------------------------------------------------------
    var title = h("h2", { style: "margin:0", text: "The story" });
    var rule = h("p", { cls: "army-rule", style: "margin:0", text: "Offline demo, test money only: nothing is paid and nothing leaves this machine." });
    var sim = h("p", { cls: "faint", style: "margin:0", text: "The CFO's Face ID is simulated with Purser's test passkey fake." });
    var run = act("call.paydemo.run", function () { start(call); }, { label: "Run the demo again", primary: true });
    var head = h("section", { cls: "sc-card pd-head" },
      h("div", { cls: "row", style: "justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center" }, title, run), rule, sim);

    // ---- the steps ------------------------------------------------------------------------------------------------
    var nav = h("div", { cls: "row pd-nav", role: "list", "aria-label": "Steps", style: "gap:6px;flex-wrap:wrap" });
    var grid = h("div", { cls: "pd-steps", "aria-live": "polite", style: "display:grid;grid-template-columns:repeat(auto-fill,minmax(440px,1fr));gap:12px" },
      h("p", { cls: "faint", text: "Running Purser's passport code…" }));

    function chip(o) {
      var c = COLOR[kindOf(o.outcome)];
      return h("div", { cls: "pd-out", "data-kind": kindOf(o.outcome), "data-step": o.step, style: "display:flex;gap:8px;align-items:center;justify-content:space-between;border:1px solid " + c[2] + ";background:" + c[1] + ";border-radius:10px;padding:7px 10px" },
        h("span", { style: "font-size:12.5px;font-weight:600", text: Object.prototype.hasOwnProperty.call(SAYS, o.step) ? SAYS[o.step] : o.step }),
        h("code", { style: "font-size:11px;color:" + c[0] + ";white-space:nowrap", text: o.outcome }));
    }
    function card(s, still) {
      var simulated = s.lines.some(function (l) { return /test passkey fake|simulated/i.test(l); });
      var kinds = s.outcomes.map(function (o) { return kindOf(o.outcome); });
      var lead = COLOR[kinds.indexOf("stop") >= 0 ? "stop" : kinds.indexOf("wait") >= 0 ? "wait" : "ok"];
      var details = h("ul", { cls: "pd-lines", style: "margin:8px 0 0;padding-left:18px;display:grid;gap:3px" });
      s.lines.forEach(function (l) { details.appendChild(h("li", { cls: "faint", style: "font-size:12px;line-height:1.4", text: l })); });
      var outs = h("div", { style: "display:grid;gap:6px;margin-top:10px" });
      s.outcomes.forEach(function (o) { outs.appendChild(chip(o)); });
      var el = h("article", { cls: "sc-card pd-step", "data-key": s.key, style: "border-color:" + lead[2] + (still ? "" : ";opacity:0;transform:translateY(8px);transition:opacity .35s ease,transform .35s ease") },
        h("div", { cls: "row", style: "gap:10px;align-items:center;flex-wrap:wrap" },
          h("span", { "aria-hidden": "true", style: "width:26px;height:26px;border-radius:8px;display:grid;place-items:center;font-weight:800;color:#0b1220;background:" + lead[0], text: s.key.toUpperCase() }),
          h("h3", { style: "margin:0;font-size:14.5px;flex:1 1 200px", text: s.title }),
          simulated ? h("span", { cls: "pd-sim", style: "font-size:10.5px;letter-spacing:.08em;border:1px solid rgba(245,185,90,.5);color:#f5c97a;border-radius:999px;padding:2px 8px", text: "CFO FACE ID SIMULATED" }) : null),
        outs, details);
      nav.appendChild(h("span", { role: "listitem", cls: "pd-dot", style: "font-size:12px;border:1px solid " + lead[2] + ";border-radius:999px;padding:3px 10px", text: s.key.toUpperCase() + " · " + (s.outcomes[0] ? s.outcomes[0].outcome : "") }));
      return el;
    }

    function show(r) {
      clearTimers();
      grid.textContent = ""; nav.textContent = "";
      if (!r || !r.ok) { grid.appendChild(h("p", { cls: "faint", text: (r && r.message) || "The demo did not answer." })); return; }
      var d = readRun(r.data);
      if (!d) { grid.appendChild(h("p", { cls: "faint", text: "The demo's answer could not be read." })); return; }
      title.textContent = "The story" + (d.sample ? " (sample)" : "");
      if (d.rule) rule.textContent = d.rule;
      if (d.simulated) sim.textContent = d.simulated;
      var still = reducedMotion();
      d.sections.forEach(function (s, i) {
        var el = card(s, still);
        grid.appendChild(el);
        if (!still) timers.push(window.setTimeout(function () { if (!box.isConnected && box.isConnected !== undefined) { clearTimers(); return; } el.style.opacity = "1"; el.style.transform = "none"; }, 60 + i * STEP_GAP_MS));
      });
    }
    function start(runner) {
      grid.textContent = ""; nav.textContent = "";
      grid.appendChild(h("p", { cls: "faint", text: "Running Purser's passport code…" }));
      runner("paydemo.run", {}, show);
    }

    box.appendChild(h("div", { cls: "pd stack" }, head, flow, nav, grid,
      h("p", { cls: "faint", style: "margin:0", text: "Today Purser moves test money only (Airwallex sandbox, Alta testnet). This is a proposal demo, not a partnership." })));
    start(peek || call);
  }

  window.PurserPayDemo = { mount: mount, KIND: KIND, SAYS: SAYS, kindOf: kindOf, readRun: readRun };
})();
