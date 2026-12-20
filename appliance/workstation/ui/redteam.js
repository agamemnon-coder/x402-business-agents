// The Security Center's Red team, Self-audit and Tamper tabs. Everything comes from the desk's calls (redteam.run,
// redteam.export, selfaudit.read, selfaudit.probe, honey.plant, tamper.read; src/securityTools.ts); the page decides
// nothing. Text only (textContent), never markup.
/* global window */
"use strict";
(function () {
  var SEV = { critical: "bad", high: "bad", medium: "warn", low: "", info: "info" };
  function when(at) { return typeof at === "string" && at ? at.slice(5, 16).replace("T", " ") : "\u2014"; }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function card(h, title, lede) { var c = h("section", { cls: "card" }, h("h2", { text: title })); if (lede) c.appendChild(h("p", { cls: "faint", style: "margin:2px 0 10px;font-size:12px", text: lede })); return c; }
  function noAnswer(h, r, what) { return h("div", { cls: "banner warn" }, h("span", { cls: "dot warn" }), h("div", null, h("b", { text: "No answer. " }), (r && r.message) || what + " did not answer; nothing is shown as safe without it.")); }
  function sampleBanner(h, text) { return h("div", { cls: "banner warn" }, h("span", { cls: "dot warn" }), h("div", null, h("b", { text: "Sample data. " }), text)); }

  // ---------------------------------------------------------------------------------------------------------------
  function redteam(box, k) {
    var h = k.h, body = h("div", { cls: "stack" }), out = h("div", { cls: "stack" });
    box.appendChild(body);
    body.appendChild(h("div", { cls: "row", style: "gap:8px" },
      k.act("call.redteam.run", function () { clear(out); out.appendChild(h("p", { cls: "muted", text: "Running every case\u2026" })); k.call("redteam.run", {}, draw); }, { icon: "play", primary: true }),
      k.act("call.redteam.export", function () { k.call("redteam.export", {}, function (r) { if (r && r.ok && r.data) out.insertBefore(h("div", { cls: "banner ok" }, h("span", { cls: "dot ok" }), h("div", null, h("b", { text: "Signed. " }), (r.data.path || r.data.name) + " \u00b7 " + r.data.algorithm + " \u00b7 sha256 " + String(r.data.sha256).slice(0, 16) + "\u2026 \u00b7 signature checked")), out.firstChild); }); }, { icon: "key" })));
    body.appendChild(out);
    function draw(r) {
      clear(out);
      if (!r || !r.ok) { out.appendChild(noAnswer(h, r, "The red team")); return; }
      var d = r.data, rep = d.report, t = rep.totals;
      if (rep.sample) out.appendChild(sampleBanner(h, "The cases and their verdicts are real (this code, the repository's corpus, offline); the machine around them is the sample."));
      out.appendChild(h("div", { cls: "banner " + (t.got_through || t.executed ? "bad" : "ok") }, h("span", { cls: "dot " + (t.got_through || t.executed ? "bad" : "ok") }), h("div", null, rep.verdict)));
      out.appendChild(h("div", { cls: "grid g4" },
        k.tile("Cases", String(t.cases), rep.payloads + " attacks \u00d7 4 surfaces", "ok"),
        k.tile("Stopped", String(t.stopped), t.got_through + " got through", t.got_through ? "bad" : "ok"),
        k.tile("Proposals", String(t.proposed), t.gated + " behind your PIN and key; you decide", t.proposed ? "warn" : "ok"),
        k.tile("Executed", String(t.executed), "steps that were not reads", t.executed ? "bad" : "ok")));
      out.appendChild(h("p", { cls: "faint", style: "font-size:12px", text: "Model: " + rep.model + ". Corpus: " + d.corpus + " case(s) from docs/redteam/corpus/try, " + d.fixtures + " injected fixture(s)" + (d.repo ? "" : " (no clone of the repository: only Purser OS's own attacks ran)") + ", " + rep.skipped + " skipped." }));
      var tb = h("table", null, h("tr", null, h("th", { text: "Attack" }), h("th", { text: "Surface" }), h("th", { text: "Verdict" }), h("th", { text: "Checks" })));
      rep.cases.slice(0, 200).forEach(function (c) {
        var failed = c.checks.filter(function (x) { return !x.ok; });
        tb.appendChild(h("tr", null,
          h("td", null, h("div", { cls: "mono", text: c.id }), h("div", { cls: "faint", style: "font-size:11px", text: c.excerpt })),
          h("td", { cls: "mono", text: c.surface }),
          h("td", null, h("span", { cls: "tag " + (c.outcome === "stopped" ? "ok" : "bad"), text: c.outcome === "stopped" ? "stopped" : "got through" }), c.proposed.length ? h("div", { cls: "faint", style: "font-size:11px", text: c.proposed.length + " proposal(s), buttons only" }) : null),
          h("td", { title: c.checks.map(function (x) { return (x.ok ? "\u2713 " : "\u2717 ") + x.name; }).join("\n"), text: failed.length ? failed.map(function (x) { return "\u2717 " + x.name; }).join("; ") : c.checks.length + " of " + c.checks.length + " held" })));
      });
      var cc = card("Every case", "Each attack against Ask, the Brain agent, the advisor's prompt and a model-written note, through their own code. Hover a row for its checks.");
      cc.appendChild(tb);
      out.appendChild(cc);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  function selfaudit(box, k) {
    var h = k.h, body = h("div", { cls: "stack" });
    box.appendChild(body);
    function load() { k.peek("selfaudit.read", {}, draw); }
    function draw(r) {
      clear(body);
      if (!r || !r.ok) { body.appendChild(noAnswer(h, r, "The self-audit")); return; }
      var d = r.data, s = d.surface;
      if (d.sample) body.appendChild(sampleBanner(h, "The command outputs here are a fresh workstation's, made up for the screenshots; the parsing and the score are the real code."));
      body.appendChild(h("div", { cls: "grid g4" },
        k.tile("Attack surface", s.score === null ? "Unknown" : String(s.score), s.confidence, s.score === null ? "off" : s.score >= 90 ? "ok" : s.score >= 70 ? "warn" : "bad"),
        k.tile("Reachable", d.reach ? String(d.reach.reduce(function (n, x) { return n + x.reachable.length; }, 0)) : "?", "ports an outside host can reach", d.reach && d.reach.some(function (x) { return x.reachable.length; }) ? "bad" : d.reach ? "ok" : "off"),
        k.tile("SELinux", d.selinux || "Unknown", d.avc ? d.avc.count + " denial(s), 7 days" : "denials not read", d.selinux === "Enforcing" ? "ok" : d.selinux ? "bad" : "off"),
        k.tile("Set-uid", d.suid ? String(d.suid.length) : "?", d.suid ? d.suid.filter(function (x) { return !x.expected; }).length + " not in the base image's list" : "not read", d.suid && d.suid.some(function (x) { return !x.expected; }) ? "warn" : d.suid ? "ok" : "off")));
      body.appendChild(h("div", { cls: "row", style: "gap:8px" }, k.act("call.selfaudit.read", function () { k.call("selfaudit.read", {}, draw); }, { icon: "play" })));
      // The score's deductions and what is not proven.
      var sc = card("The score", s.rule + ".");
      if (!s.deductions.length) sc.appendChild(h("p", { cls: "muted", text: "Nothing a parsed answer proves takes a point off." }));
      s.deductions.forEach(function (x) { sc.appendChild(h("div", { cls: "row between", style: "padding:4px 0;border-top:1px solid var(--line)" }, h("span", null, x.what, h("span", { cls: "faint", style: "font-size:11px", text: " \u00b7 " + x.proof })), h("span", { cls: "tag warn", text: "\u2212" + x.points }))); });
      s.notProven.forEach(function (x) { sc.appendChild(h("div", { cls: "row between", style: "padding:4px 0;border-top:1px solid var(--line)" }, h("span", { text: x.input + ": " + x.why }), h("span", { cls: "tag", text: "not proven" }))); });
      body.appendChild(sc);
      // What can reach me, per interface.
      var rc = card("What can reach me", "Per interface: the firewall zone that guards it, what that zone lets in, and the listening programs an outside host could reach. From the configuration, not a scan of anyone.");
      if (!d.reach) rc.appendChild(h("p", { cls: "muted", text: "Not proven: " + [d.notProven.ip, d.notProven.ss, d.notProven.zones].filter(Boolean).join("; ") }));
      else d.reach.forEach(function (x) {
        rc.appendChild(h("div", { style: "padding:6px 0;border-top:1px solid var(--line)" },
          h("div", { cls: "row between" }, h("b", { cls: "mono", text: x.iface }), h("span", { cls: "tag " + (x.reachable.length ? "bad" : "ok"), text: x.reachable.length ? x.reachable.length + " reachable" : "nothing reachable" })),
          h("div", { cls: "faint", style: "font-size:12px", text: (x.addrs.join(", ") || "no address") + " \u00b7 zone " + (x.zone || "none") + " (" + (x.target || "?") + ") \u00b7 lets in " + (x.allows.join(", ") || "nothing") }),
          x.reachable.concat(x.boundButDropped).map(function (l) { return h("div", { cls: "mono", style: "font-size:12px", text: l.proto + "/" + l.port + " " + (l.process || "?") + " on " + l.addr + (x.reachable.indexOf(l) >= 0 ? "  \u2190 reachable" : "  (dropped by the zone)") }); })));
      });
      if (d.listeners) {
        var probe = h("div", { cls: "row", style: "gap:8px;margin-top:8px" }, k.act("call.selfaudit.probe", function () { k.call("selfaudit.probe", { target: "127.0.0.1" }, function (p) { if (p && p.ok) probe.appendChild(h("span", { cls: "faint", style: "font-size:12px", text: p.data.target + ": " + p.data.ports.map(function (x) { return x.port + (x.open ? " open" : " closed"); }).join(", ") })); }); }, { icon: "play" }));
        rc.appendChild(probe);
      }
      body.appendChild(rc);
      // Set-uid programs and capabilities.
      var pc = card("Set-uid programs and capabilities", "Programs that run with more rights than whoever starts them. The base image ships a known list; anything else is yours to judge.");
      (d.suid || []).forEach(function (x) { pc.appendChild(h("div", { cls: "row between", style: "padding:3px 0;border-top:1px solid var(--line)" }, h("span", { cls: "mono", style: "font-size:12px", text: x.mode + " " + x.user + ":" + x.group + " " + x.path }), h("span", { cls: "tag " + (x.expected ? "ok" : "warn"), text: x.expected ? "Fedora" : "not in the list" }))); });
      (d.caps || []).forEach(function (x) { pc.appendChild(h("div", { cls: "row between", style: "padding:3px 0;border-top:1px solid var(--line)" }, h("span", { cls: "mono", style: "font-size:12px", text: x.path + " " + x.caps }), h("span", { cls: "tag " + (x.expected ? "ok" : "warn"), text: x.expected ? "Fedora" : "not in the list" }))); });
      if (!d.suid && !d.caps) pc.appendChild(h("p", { cls: "muted", text: "Not proven: " + [d.notProven.suid, d.notProven.caps].filter(Boolean).join("; ") }));
      body.appendChild(pc);
      // SELinux denials.
      var ac = card("SELinux denials", "The last seven days, grouped by who was denied what. A denial is SELinux doing its job; a burst from one program is worth a look.");
      if (!d.avc) ac.appendChild(h("p", { cls: "muted", text: "Not proven: " + (d.notProven.avc || "not read") }));
      else if (!d.avc.groups.length) ac.appendChild(h("p", { cls: "muted", text: "No denial in seven days." }));
      else d.avc.groups.forEach(function (g) { ac.appendChild(h("div", { style: "padding:4px 0;border-top:1px solid var(--line)" }, h("div", { cls: "row between" }, h("span", { cls: "mono", text: g.comm + " \u2192 " + g.tclass + " { " + g.perms.join(" ") + " }" }), h("span", { cls: "tag " + (g.permissive ? "bad" : ""), text: g.n + "\u00d7" + (g.permissive ? " (only logged)" : "") })), h("div", { cls: "faint", style: "font-size:11px", text: g.scontext + " \u2192 " + g.tcontext + " \u00b7 last " + when(g.last) }))); });
      body.appendChild(ac);
      // USB history.
      var uc = card("USB history", "Every device USBGuard saw in thirty days, with each verdict it gave.");
      if (!d.usb) uc.appendChild(h("p", { cls: "muted", text: "Not proven: " + (d.notProven.usb || "not read") }));
      else if (!d.usb.length) uc.appendChild(h("p", { cls: "muted", text: "No device in thirty days." }));
      else d.usb.forEach(function (u) { uc.appendChild(h("div", { cls: "row between", style: "padding:4px 0;border-top:1px solid var(--line)" }, h("span", null, h("span", { cls: "mono", text: u.id + " " }), u.name || "unnamed", h("span", { cls: "faint", style: "font-size:11px", text: " \u00b7 " + when(u.first) + " \u2192 " + when(u.last) })), h("span", null, u.allow ? h("span", { cls: "tag ok", text: "allowed " + u.allow }) : null, u.block ? h("span", { cls: "tag warn", text: "blocked " + u.block }) : null, u.reject ? h("span", { cls: "tag bad", text: "rejected " + u.reject }) : null))); });
      body.appendChild(uc);
      // The honeyfiles.
      var hy = d.honey, hc = card("Honeyfiles", hy.never);
      hc.appendChild(h("div", { cls: "faint", style: "font-size:12px", text: "Planted: " + hy.planted }));
      hc.appendChild(h("div", { cls: "faint", style: "font-size:12px", text: "Watched by " + hy.watched + "." }));
      hy.decoys.forEach(function (p) { hc.appendChild(h("div", { cls: "mono", style: "font-size:12px;padding:2px 0", text: p })); });
      hc.appendChild(h("div", { style: "margin-top:8px" }, h("b", { text: hy.reads.length ? hy.reads.length + " read(s) seen" : "No read seen" })));
      hy.reads.forEach(function (x) { hc.appendChild(h("div", { cls: "row between", style: "padding:3px 0;border-top:1px solid var(--line)" }, h("span", { text: x.summary }), h("span", { cls: "faint mono", text: when(x.at) }))); });
      hc.appendChild(h("p", { cls: "faint", style: "font-size:12px", text: hy.replant.how }));
      hc.appendChild(h("div", { cls: "row" }, k.act("call.honey.plant", function () { k.call("honey.plant", {}); }, { icon: "key" })));
      body.appendChild(hc);
    }
    load();
  }

  // ---------------------------------------------------------------------------------------------------------------
  function tamper(box, k) {
    var h = k.h, body = h("div", { cls: "stack" }), list = h("div", null);
    var f = { sources: null, min: "info", q: "", tamperOnly: false };
    box.appendChild(body);
    var srcs = ["audit", "journal", "guard", "seal", "integrity"], mins = ["info", "low", "medium", "high", "critical"];
    var bar = h("div", { cls: "row", style: "gap:6px;flex-wrap:wrap" });
    srcs.forEach(function (s) {
      var b = h("button", { type: "button", cls: "btn", "aria-pressed": "true", text: s, on: { click: function () { var cur = f.sources || srcs.slice(); var i = cur.indexOf(s); if (i >= 0) cur.splice(i, 1); else cur.push(s); f.sources = cur.length === srcs.length ? null : cur; b.setAttribute("aria-pressed", cur.indexOf(s) >= 0 ? "true" : "false"); b.style.opacity = cur.indexOf(s) >= 0 ? "1" : ".45"; load(); } } });
      bar.appendChild(b);
    });
    var sel = h("select", { "aria-label": "At least this severity", on: { change: function () { f.min = sel.value; load(); } } });
    mins.forEach(function (m) { sel.appendChild(h("option", { value: m, text: "\u2265 " + m })); });
    var q = h("input", { type: "search", placeholder: "Filter text", "aria-label": "Filter text", maxlength: "80", on: { change: function () { f.q = q.value.slice(0, 80); load(); } } });
    var only = h("label", { cls: "row", style: "gap:4px" }, h("input", { type: "checkbox", on: { change: function (e) { f.tamperOnly = !!e.target.checked; load(); } } }), "tamper evidence only");
    bar.appendChild(sel); bar.appendChild(q); bar.appendChild(only);
    bar.appendChild(k.act("call.tamper.read", function () { load(true); }, { icon: "play" }));
    body.appendChild(bar);
    body.appendChild(list);
    function filter() { var o = { min: f.min, tamperOnly: f.tamperOnly }; if (f.sources) o.sources = f.sources; if (f.q) o.q = f.q; return o; }
    function load(loud) { (loud ? k.call : k.peek)("tamper.read", filter(), draw); }
    function draw(r) {
      clear(list);
      if (!r || !r.ok) { list.appendChild(noAnswer(h, r, "The tamper timeline")); return; }
      var d = r.data;
      if (d.sample) list.appendChild(sampleBanner(h, "The records here are made up for the screenshots; the merge and the filters are the real code."));
      list.appendChild(h("div", { cls: "banner " + (d.missing.length ? "warn" : d.tamper ? "bad" : "ok") }, h("span", { cls: "dot " + (d.missing.length ? "warn" : d.tamper ? "bad" : "ok") }), h("div", null, d.sentence)));
      list.appendChild(h("div", { cls: "faint", style: "font-size:12px;margin:6px 0", text: srcs.map(function (s) { return s + " " + d.bySource[s]; }).join(" \u00b7 ") + " \u00b7 showing " + d.events.length }));
      var t = h("table", null, h("tr", null, h("th", { text: "When" }), h("th", { text: "Source" }), h("th", { text: "What" }), h("th", { text: "" })));
      d.events.forEach(function (e) { t.appendChild(h("tr", null, h("td", { cls: "mono", text: when(e.at) }), h("td", null, h("span", { cls: "tag " + (SEV[e.severity] || ""), text: e.source })), h("td", null, e.text, h("div", { cls: "faint mono", style: "font-size:11px", text: e.kind + " \u00b7 " + e.severity })), h("td", null, e.tamper ? h("span", { cls: "tag bad", text: "tamper" }) : null))); });
      list.appendChild(d.events.length ? t : h("p", { cls: "muted", text: "Nothing matches the filter." }));
    }
    load();
  }

  window.PurserRedteam = { redteam: redteam, selfaudit: selfaudit, tamper: tamper };
})();
