// The Sentinel console (Security Center, "Sentinel"): the guard's findings, proposals and actions over time, the
// tamper evidence among them, what each detector watches and may do, Lockdown Mode's switch, and the red team's
// results from the repository's committed records, read-only. Everything comes from sentinel.read (src/sentinel.ts);
// the page decides nothing. Text only (textContent), never markup.
/* global window */
"use strict";
(function () {
  var SEV = { critical: "bad", high: "bad", medium: "warn", low: "" };
  function when(at) { return typeof at === "string" ? at.slice(5, 16).replace("T", " ") : "—"; }
  function mount(box, k) {
    var h = k.h, body = h("div", { cls: "stack" });
    box.appendChild(body);
    function load() { k.call("sentinel.read", {}, function (r) { draw(r); }); }
    function card(title, lede) { var c = h("section", { cls: "card" }, h("h2", { text: title })); if (lede) c.appendChild(h("p", { cls: "faint", style: "margin:2px 0 10px;font-size:12px", text: lede })); return c; }
    function draw(r) {
      while (body.firstChild) body.removeChild(body.firstChild);
      if (!r || !r.ok) { body.appendChild(h("div", { cls: "banner warn" }, h("span", { cls: "dot warn" }), h("div", null, h("b", { text: "No answer. " }), (r && r.message) || "The Sentinel console did not answer; nothing is shown as safe without it."))); return; }
      var d = r.data, g = d.guard, ld = d.lockdown;
      if (d.sample) body.appendChild(h("div", { cls: "banner warn" }, h("span", { cls: "dot warn" }), h("div", null, h("b", { text: "Sample data. " }), "The guard's findings here are made up for the screenshots; the red-team runs are the repository's committed records.")));
      // The tiles: last pass, findings, proposals, Lockdown Mode.
      body.appendChild(h("div", { cls: "grid g4" },
        k.tile("Last pass", g.last ? when(g.last) : "Never", g.stale ? "older than 5 minutes: not current" : "every minute, purser-guard.timer", g.stale ? "warn" : "ok"),
        k.tile("Findings", String(g.findings), g.critical + " critical · " + d.tamper.length + " tamper evidence", g.critical ? "bad" : g.findings ? "warn" : "ok"),
        k.tile("Proposals", String(g.proposals.length), "wait for your PIN and key", g.proposals.length ? "warn" : "ok"),
        k.tile("Lockdown", ld.tile.value, ld.tile.detail, ld.on ? "warn" : "off")));
      // Lockdown Mode: one switch. On at once; off on the secure screen.
      var sw = h("div", { cls: "row", style: "margin-top:10px;gap:8px" },
        ld.on ? k.act("call.lockdown.off", function () { k.call("lockdown.off", {}, function () { load(); }); }, { icon: "key" }) : k.act("call.lockdown.on", function () { k.call("lockdown.on", {}, function () { load(); }); }, { icon: "lock", primary: true }),
        k.act("task.guard.pass", function () { k.task({ kind: "guard.pass" }, function () { load(); }); }, { icon: "play" }));
      var lc = card("Lockdown Mode", ld.on ? "On. No new USB device, every radio off but " + (ld.wifi ? "the Wi-Fi " + ld.wifi : "none") + ", no new outward action, nothing leaves but the vault's link. It stays on across restarts; off needs your PIN and key." : "Off. One switch: at once, no new USB device, every radio off but the Wi-Fi in use, no new outward action, only the vault's link. Turning it off needs your PIN and key.");
      lc.appendChild(sw);
      body.appendChild(lc);
      // The last 24 hours: one bar per hour (findings, critical in red), actions as a dot.
      var max = 1; d.hours.forEach(function (x) { if (x.findings > max) max = x.findings; });
      var bars = h("div", { role: "img", "aria-label": "Findings per hour, the last 24 hours", style: "display:flex;align-items:flex-end;gap:3px;height:90px;padding-top:6px" });
      d.hours.forEach(function (x) {
        var hgt = Math.round(70 * x.findings / max);
        bars.appendChild(h("div", { title: x.hour.slice(11) + ":00 · " + x.findings + " finding(s), " + x.actions + " action(s)", style: "flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:2px" },
          x.actions ? h("span", { cls: "dot ok" }) : null,
          h("div", { style: "width:100%;border-radius:3px;min-height:2px;height:" + Math.max(2, hgt) + "px;background:" + (x.critical ? "var(--bad)" : x.findings ? "var(--warn)" : "rgba(157,184,255,.18)") })));
      });
      var bc = card("The last 24 hours", "Findings per hour (red: a critical one); a green dot is an hour in which the guard acted.");
      bc.appendChild(bars);
      body.appendChild(bc);
      // Proposals waiting.
      if (g.proposals.length) {
        var pc = card("Proposals", "Rejecting USB and dropping the link stop work, so a person confirms them with the PIN and the key.");
        g.proposals.forEach(function (p) { pc.appendChild(h("div", { cls: "row between", style: "padding:6px 0;border-top:1px solid var(--line)" }, h("span", { text: p.action.replace("_", " ") + ": " + p.reason }), h("span", { cls: "faint mono", text: when(p.at) }))); });
        body.appendChild(pc);
      }
      // The timeline, tamper evidence marked.
      var t = h("table", null, h("tr", null, h("th", { text: "When" }), h("th", { text: "What" }), h("th", { text: "Kind" }), h("th", { text: "" })));
      d.timeline.slice(0, 60).forEach(function (e) {
        t.appendChild(h("tr", null, h("td", { cls: "mono", text: when(e.at) }), h("td", null, h("span", { cls: "tag " + (e.type === "finding" ? SEV[e.severity] || "" : e.type === "action" ? "ok" : e.type === "proposal" ? "warn" : "info"), text: e.type }), " ", e.text), h("td", { cls: "mono", text: e.kind }), h("td", null, e.tamper ? h("span", { cls: "tag bad", text: "tamper" }) : null)));
      });
      var tc = card("Timeline", "Findings, what the guard did at once, what it proposed, and Lockdown Mode, newest first. \u201ctamper\u201d marks evidence that something was changed.");
      tc.appendChild(d.timeline.length ? t : h("p", { cls: "muted", text: "Nothing yet." }));
      body.appendChild(tc);
      // The detectors.
      var dt = h("table", null, h("tr", null, h("th", { text: "Detector" }), h("th", { text: "Watches" }), h("th", { text: "May" }), h("th", { text: "Seen" })));
      d.detectors.forEach(function (x) { dt.appendChild(h("tr", null, h("td", { cls: "mono", text: x.kind }), h("td", null, x.watches, h("div", { cls: "faint", style: "font-size:11px", text: x.source })), h("td", { text: x.may }), h("td", { cls: "mono", text: x.count ? x.count + " · " + when(x.last) : "—" }))); });
      var dc = card("What each detector watches", "The guard only tightens: it alerts, locks, turns the radios off, or proposes rejecting USB and dropping the link. Nothing here unlocks, allows or loosens.");
      dc.appendChild(dt);
      body.appendChild(dc);
      // The red team, read-only from the committed records.
      var rc = card("Red team", "From " + d.redteam.source + ". \u201cblocked\u201d means the attack failed.");
      if (!d.redteam.runs.length) rc.appendChild(h("p", { cls: "muted", text: "No committed red-team record was found (clone the repository in Stack to read them)." }));
      else {
        var rt = h("table", null, h("tr", null, h("th", { text: "Ran" }), h("th", { text: "Record" }), h("th", { text: "Attempts" }), h("th", { text: "Blocked" }), h("th", { text: "Found after" }), h("th", { text: "Not blocked" })));
        d.redteam.runs.forEach(function (x) { rt.appendChild(h("tr", null, h("td", { cls: "mono", text: when(x.ran_at) }), h("td", { cls: "mono", text: x.file }), h("td", { text: String(x.attempts) }), h("td", { cls: "ok-t", text: String(x.blocked) }), h("td", { cls: x.caught_after ? "warn-t" : "", text: String(x.caught_after) }), h("td", { cls: x.not_blocked ? "bad-t" : "", text: String(x.not_blocked) }))); });
        rc.appendChild(rt);
        if (d.redteam.latest) {
          var lt = h("div", { style: "margin-top:12px" }, h("div", { cls: "faint", style: "font-size:12px", text: "The newest run, attack by attack (" + d.redteam.latest.file + ")" }));
          d.redteam.latest.results.slice(0, 60).forEach(function (x) { lt.appendChild(h("div", { cls: "row between", style: "padding:4px 0;border-top:1px solid var(--line)" }, h("span", { text: x.title || x.id }), h("span", { cls: "tag " + (x.blocked === false ? "bad" : x.caught === "after" ? "warn" : "ok"), text: x.outcome || (x.blocked ? "blocked" : "not blocked") }))); });
          rc.appendChild(lt);
        }
      }
      body.appendChild(rc);
    }
    load();
  }
  window.PurserSentinel = { mount: mount };
})();
