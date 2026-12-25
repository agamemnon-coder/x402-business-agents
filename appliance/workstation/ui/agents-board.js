// The agent army board in the Agents hub (ROADMAP-AGENTS P0 1, 2, 11, 12, 16, 17, 21, 23, 29, 30): every agent of the
// registry (src/agentRegistry.ts) as a card, its status from the run ledger (src/agentRuns.ts), never from what a model
// says about itself; the runs with filters; the kill switch per agent and for all (src/agentControl.ts).
//
// Untrusted text as text (P0 31): run summaries and every other string from the ledger are model output or derived from
// it, so they go into the page as text nodes only (h's text, never markup). A refusal is a guard working, shown as such.
/* global window */
"use strict";
(function () {
  var LEVEL = { running: "info", idle: "ok", done: "ok", paused: "warn", stopped: "bad", failed: "bad", refused: "warn", retired: "", no_owner: "warn" };
  var REASON_WORDS = { model_error: "model error", tool_refused: "tool refused by code", schema_refused: "schema refused", timeout: "timeout", budget: "budget hit", kill_switch: "kill switch", loop: "loop stopped", output_too_large: "output too large", rate_limited: "rate limited", egress_refused: "host refused", not_registered: "not in the registry", retired: "retired", no_owner: "no owner", ended: "ended", role_refused: "role may not start it", gate_refused: "refused at the gate", task_failed: "the task failed" };
  function when(iso) { return iso ? iso.slice(0, 16).replace("T", " ") + " UTC" : "never"; }
  function mount(box, k) {
    var h = k.h, act = k.act, call = k.call, peek = k.peek, filter = { limit: 100 }, st = null;
    var root = h("section", { cls: "stack agents-army", "aria-label": "The agent army" });
    box.appendChild(root);
    function chip(text, level) { return h("span", { cls: "tag " + (level || ""), text: text }); }
    function label(t) { return h("div", { cls: "faint", style: "font-size:11px;letter-spacing:.1em;text-transform:uppercase;margin:8px 0 4px", text: t }); }
    function select(name, options, value, onPick) {
      var s = h("select", { "aria-label": name });
      s.appendChild(h("option", { value: "", text: name + ": all" }));
      options.forEach(function (o) { var e = h("option", { value: o[0], text: o[1] }); if (o[0] === value) e.setAttribute("selected", ""); s.appendChild(e); });
      s.addEventListener("change", function () { onPick(s.value); });
      return s;
    }
    function setFilter(key, v) { if (v) filter[key] = v; else delete filter[key]; load(); }
    function timeline(a) {
      var t = h("div", { cls: "army-dots", role: "img", "aria-label": a.runs_30d + " runs in 30 days" });
      a.timeline.slice(0, 60).reverse().forEach(function (x) { t.appendChild(h("i", { cls: "army-dot " + (LEVEL[x.outcome] || ""), title: when(x.at) + " · " + x.outcome })); });
      if (!a.timeline.length) t.appendChild(h("span", { cls: "faint", text: "no runs in 30 days" }));
      return t;
    }
    function card(a) {
      var stopBtn = a.status === "paused" || a.status === "stopped" || a.status === "retired" || a.status === "no_owner" ? null : act("call.agents.pause", function () { call("agents.pause", { agent: a.id, reason: "paused from the board" }, function () { load(); }); }, { label: "Pause" });
      var goBtn = a.status === "paused" ? act("call.agents.resume", function () { call("agents.resume", { agent: a.id }, function () { load(); }); }, { label: "Resume (PIN and key)" }) : null;
      var last = a.last_run;
      return h("article", { cls: "card army-card", "data-agent": a.id },
        h("div", { cls: "row", style: "justify-content:space-between;gap:8px" }, h("div", null, h("b", { text: a.name }), " ", h("span", { cls: "faint mono", style: "font-size:11px", text: a.id })), chip(a.status.replace("_", " "), LEVEL[a.status])),
        h("p", { cls: "muted", style: "margin:4px 0", text: a.job }),
        h("div", { cls: "row", style: "flex-wrap:wrap;gap:6px" }, chip(a.role, "info"), chip(a.model === "none" ? "code only" : a.model), a.may_touch_money ? chip("may propose money", "warn") : chip("no money")),
        a.stop_reason ? h("p", { cls: "faint", style: "margin:6px 0 0", text: a.stop_reason }) : null,
        label("Never"), h("ul", { cls: "army-never" }, a.never.map(function (n) { return h("li", { text: n }); })),
        label("Tools (granted by name)"), h("div", { cls: "row", style: "flex-wrap:wrap;gap:4px" }, a.tools.length ? a.tools.map(function (t) { return h("code", { cls: "army-tool", text: t }); }) : h("span", { cls: "faint", text: "none" })),
        label("Reads · reaches"), h("div", { cls: "faint", text: a.data.join(", ") + " · " + (a.egress.length ? a.egress.join(", ") : "no host") }),
        label("Budget per run"), h("div", { cls: "faint", text: (a.budget.tokens ? a.budget.tokens.toLocaleString("en") + " tokens · " : "") + a.budget.tool_calls + " tool calls · " + Math.round(a.budget.wall_ms / 60000) + " min · " + a.rate_per_minute + " calls/min per tool" }),
        label("Last 30 days"), timeline(a),
        h("div", { cls: "faint", style: "margin-top:6px", text: "Last run " + (last ? when(last.ended || last.started) + " · " + last.outcome + (last.reason ? " (" + (REASON_WORDS[last.reason] || last.reason) + ")" : "") : "never") + " · today " + a.runs_today + " · error rate " + (a.error_rate_30d || "no runs") }),
        h("div", { cls: "faint", style: "margin-top:2px", text: "Owner " + (a.owner || "none: paused by code") + (a.schedule ? " · " + a.schedule : " · on " + a.trigger) + " · definition " + a.definition_sha256.slice(0, 12) }),
        stopBtn || goBtn ? h("div", { cls: "row", style: "gap:8px;margin-top:8px" }, stopBtn, goBtn) : null);
    }
    function table(runs) {
      var t = h("table", { cls: "army-runs" }, h("tr", null, ["Ended", "Agent", "Outcome", "Why", "Trigger", "Tools", "Tokens", "Summary"].map(function (c) { return h("th", { text: c }); })));
      runs.forEach(function (r) {
        t.appendChild(h("tr", null,
          h("td", { cls: "mono", text: when(r.ended || r.started) }),
          h("td", { text: r.agent }),
          h("td", null, chip(r.outcome, LEVEL[r.outcome])),
          h("td", { text: r.reason ? (r.outcome === "refused" || r.reason === "tool_refused" ? "guard held: " : "") + (REASON_WORDS[r.reason] || r.reason) : "" }),
          h("td", { cls: "faint", text: r.trigger.kind + " · " + r.trigger.ref }),
          h("td", { cls: "faint", text: r.tools_called.join(", ") + (r.tools_refused.length ? " · refused: " + r.tools_refused.join(", ") : "") }),
          h("td", { cls: "mono", text: r.tokens === null ? "—" : String(r.tokens) }),
          // Model output: text only.
          h("td", { cls: "army-summary", text: r.summary })));
      });
      if (!runs.length) t.appendChild(h("tr", null, h("td", { colspan: "8", cls: "faint", text: "No runs match." })));
      return t;
    }
    function paint(r) {
      if (r && r.ok && r.data) st = r.data;
      root.textContent = "";
      if (!st) { root.appendChild(h("div", { cls: "card faint", text: "The agent army board did not answer." })); return; }
      var t = st.totals;
      root.appendChild(h("div", { cls: "card stack army-head" },
        h("div", { cls: "row", style: "justify-content:space-between;flex-wrap:wrap;gap:8px" }, h("h2", { style: "margin:0", text: "The agent army" + (st.sample ? " (sample)" : "") }),
          h("div", { cls: "row", style: "gap:8px" }, t.stopped ? act("call.agents.resume", function () { call("agents.resume", { agent: "all" }, function () { load(); }); }, { label: "Resume every agent (PIN and key)" }) : act("call.agents.pause", function () { call("agents.pause", { agent: "all", reason: "stopped from the board" }, function () { load(); }); }, { label: "Stop every agent" }))),
        h("p", { cls: "army-rule", text: st.rule }),
        h("p", { cls: "faint", style: "margin:0", text: st.test_money }),
        h("div", { cls: "row", style: "flex-wrap:wrap;gap:8px" }, chip(t.stopped ? "every agent stopped" : t.running + " running", t.stopped ? "bad" : "info"), chip(t.paused + " paused", t.paused ? "warn" : ""), chip(t.runs_today + " runs today"), chip(t.refused_today + " refused by code today", t.refused_today ? "warn" : ""), chip(t.failed_today + " failed today", t.failed_today ? "bad" : ""), chip(st.ledger.verified ? "ledger chain verified · " + st.ledger.rows + " rows" : "ledger chain broken: " + st.ledger.problem, st.ledger.verified ? "ok" : "bad"))));
      root.appendChild(h("div", { cls: "army-grid" }, st.agents.map(card)));
      var byReason = Object.keys(st.by_reason);
      var bar = h("div", { cls: "row", style: "flex-wrap:wrap;gap:8px" },
        select("Agent", st.agents.map(function (a) { return [a.slug, a.name]; }), filter.agent, function (v) { setFilter("agent", v); }),
        select("Outcome", [["running", "running"], ["done", "done"], ["failed", "failed"], ["refused", "refused by code"]], filter.outcome, function (v) { setFilter("outcome", v); }),
        select("Why", st.reasons.map(function (x) { return [x, REASON_WORDS[x] || x]; }), filter.reason, function (v) { setFilter("reason", v); }),
        select("Trigger", [["person", "a person"], ["schedule", "a schedule"], ["event", "an event"], ["agent", "another agent"]], filter.trigger, function (v) { setFilter("trigger", v); }));
      root.appendChild(h("div", { cls: "card stack" }, h("h2", { style: "margin:0", text: "Every run is a row" }),
        h("p", { cls: "faint", style: "margin:0", text: "Append-only and hash-chained; a refusal is a guard working, not an error to retry. Failures in 30 days by cause: " + (byReason.length ? byReason.map(function (x) { return (REASON_WORDS[x] || x) + " " + st.by_reason[x]; }).join(" · ") : "none") + "." }),
        bar, h("div", { style: "overflow:auto" }, table(st.runs))));
    }
    function load() { peek("agents.board", filter, paint); }
    load();
    var seen = false, timer = window.setInterval(function () { if (root.isConnected) seen = true; else if (seen) return window.clearInterval(timer); load(); }, 10000);
  }
  // What the money agents decided (X-591-119), from Purser Cloud's own record through this laptop's read-only key
  // (src/cloudRead.ts), read again every minute. An old list says so in words and is drawn faded; it is never the newest.
  // Every word comes from Cloud's answer and is data: text nodes only.
  var BY = { agent: "an agent", cfo: "the CFO", code: "Purser's checks", rail: "the bank" };
  function clock(iso) { var d = new Date(iso); return isFinite(d) ? d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""; }
  function decisions(box, k) {
    var h = k.h, all = false, last = null, root = h("section", { cls: "card dc", "data-decisions": "loading", "aria-label": "What the money agents decided", "aria-live": "polite" });
    box.appendChild(root);
    function paint(r) {
      last = r; root.textContent = "";
      var d = r && r.ok && r.data ? r.data : { items: [], read_at: null, stale: true, line: "Not read: " + ((r && r.message) || "Purser's service did not answer") + "." }, state = d.read_at === null ? "none" : d.stale ? "old" : "live";
      root.setAttribute("data-decisions", state);
      root.appendChild(h("div", { cls: "row dc-top" }, h("h2", { text: "What the money agents decided" }), h("span", { cls: "pill" }, h("span", { cls: "dot " + (state === "live" ? "ok" : state === "old" ? "bad" : "off") }), state === "live" ? (d.sample ? "Sample" : "Live") : state === "old" ? "Old" : "Not read")));
      root.appendChild(h("p", { cls: "dc-line", text: d.line + (d.read_at ? " Read " + clock(d.read_at) + "." : "") }));
      if (d.items.length) root.appendChild(h("ol", { cls: "dc-list" }, d.items.slice(0, all ? 100 : 6).map(function (x) {
        return h("li", null, h("time", { datetime: x.at, text: clock(x.at) }), h("b", { text: x.who }), h("span", { text: x.text }), h("em", { text: "by " + (BY[x.by] || "someone") }));
      })));
      if (d.items.length > 6) root.appendChild(k.ui("pick", all ? "Show fewer" : "Show all " + d.items.length, function () { all = !all; paint(last); }));
    }
    function load() { k.peek("agents.decisions", {}, paint); }
    load();
    var seen = false, timer = window.setInterval(function () { if (root.isConnected) seen = true; else if (seen) return window.clearInterval(timer); load(); }, 60000);
  }
  window.PurserAgentsBoard = { mount: mount, decisions: decisions };
})();
