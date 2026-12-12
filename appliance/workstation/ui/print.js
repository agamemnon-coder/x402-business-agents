// Purser Print (PRINT.md): reports of the OS made from its own reads, shown as paper and printed, or saved as a PDF
// from the print dialog. A report is built from calls the desk already answers (the brain's command centre, its weak
// spots, the agents, the servers, the files, the documents); nothing new is read and nothing leaves the machine. Bars
// are drawn as boxes (the desk's CSP loads no image), and every text is set as text, never parsed.
/* global document, window, setTimeout, clearTimeout */
"use strict";
(function () {
  var h = null;

  function kv(rows) { var t = h("table", { cls: "pr-kv" }); rows.forEach(function (r) { t.appendChild(h("tr", null, h("th", { text: r[0] }), h("td", { text: String(r[1]) }))); }); return t; }
  function table(head, rows) {
    var t = h("table", { cls: "pr-table" }), hr = h("tr"); head.forEach(function (c) { hr.appendChild(h("th", { text: c })); }); t.appendChild(hr);
    rows.forEach(function (r) { var tr = h("tr"); r.forEach(function (c) { tr.appendChild(h("td", { text: c === null || c === undefined ? "" : String(c) })); }); t.appendChild(tr); });
    if (!rows.length) t.appendChild(h("tr", null, h("td", { text: "None.", colspan: String(head.length) })));
    return t;
  }
  function bars(items) {
    var max = Math.max.apply(null, [1].concat(items.map(function (i) { return i[1]; }))), box = h("div", { cls: "pr-bars" });
    items.forEach(function (i) { box.appendChild(h("div", { cls: "pr-bar" }, h("span", { text: i[0] }), h("i", null, h("b", { cls: i[2] || "", style: "width:" + Math.round(100 * i[1] / max) + "%" })), h("em", { text: String(i[1]) }))); });
    return box;
  }
  function sec(title, body, lede) { var s = h("section", { cls: "pr-sec" }, h("h2", { text: title })); if (lede) s.appendChild(h("p", { cls: "pr-lede", text: lede })); (Array.isArray(body) ? body : [body]).forEach(function (b) { if (b) s.appendChild(b); }); return s; }
  function stamp() { var d = new Date(); return d.toISOString().slice(0, 16).replace("T", " ") + " UTC"; }

  /** The reports: each asks the desk, then lays out paper. `call(id, body)` answers a promise of the data or null. */
  var REPORTS = [
    { id: "brain", title: "Brain report", hint: "The posture, its reasons, the weak spots by sector, the gates and what the agents did", build: function (call) {
      return Promise.all([call("brain.command"), call("brain.health")]).then(function (x) {
        var c = x[0], hl = x[1], out = [];
        if (!c) return [sec("Brain report", h("p", { text: "The brain did not answer." }))];
        out.push(sec("Posture", [h("p", { cls: "pr-big", text: c.threat.posture.toUpperCase() + " · " + c.threat.level + " / 100" }), h("p", { text: c.sentence }), h("ul", null, c.threat.why.map(function (w) { return h("li", { text: w }); }))], "From the weak spots by severity, the agents' bad and warning events, and what the brain itself doubts."));
        out.push(sec("Counts", kv(c.tiles.map(function (t) { return [t.label, t.value + (t.of !== null ? " of " + t.of : "") + " — " + t.says]; }))));
        out.push(sec("Weak spots by sector", bars(c.sectors.map(function (s) { return [s.label, s.weak, s.worst || ""]; }))));
        if (hl) {
          out.push(sec("Weak spots, worst first", table(["Severity", "Where", "What", "Fix"], hl.weak.slice(0, 60).map(function (w) { return [w.severity, w.at, w.title, w.fix]; })), hl.weak.length > 60 ? "The first 60 of " + hl.weak.length + "." : hl.sentence));
          out.push(sec("Dead zones", table(["Kind", "Where", "What"], hl.dead.slice(0, 40).map(function (z) { return [z.kind, z.at, z.title]; }))));
        }
        out.push(sec("Money-path gates", table(["Gate", "Function"], c.gates.map(function (g) { return [g.label, g.fn]; })), "Each stands between a proposal and a payment, and each has its refusal test."));
        out.push(sec("Notes, 28 days", bars(c.pulse.filter(function (p) { return p.learned + p.changed; }).map(function (p) { return [p.day, p.learned + p.changed]; }))));
        out.push(sec("Feed", table(["When", "Who", "What"], c.feed.slice(0, 30).map(function (e) { return [(e.at || "").slice(0, 16).replace("T", " "), e.who, e.text]; }))));
        return out;
      });
    } },
    { id: "agents", title: "Agents report", hint: "Which agent does what, what each hands the next, the gates between them", build: function (call) {
      return call("brain.flow").then(function (f) {
        if (!f) return [sec("Agents report", h("p", { text: "The flow did not answer." }))];
        return [
          sec("In one sentence", h("p", { text: f.sentence })),
          sec("Agents", table(["Agent", "Lane", "Thinks with", "Does", "Runs", "State"], f.agents.map(function (a) { return [a.label, a.lane, a.mind, a.does, a.runs, a.state]; }))),
          sec("Hand-offs", table(["From", "To", "What", "Gates"], f.links.map(function (l) { return [l.from, l.to, l.data, l.gates.join(", ")]; }))),
          sec("Gates", table(["Gate", "Invariant", "File", "Function"], f.gates.map(function (g) { return [g.label, g.invariant, g.file, g.fn]; }))),
          sec("A payment, step by step", table(["Step", "Kind", "Says", "Outcome"], f.journey.pay.map(function (s) { return [s.title, s.kind, s.says, s.outcome]; })), "The design, not a payment; no figure."),
          sec("One cent changed after the signature", table(["Step", "Kind", "Says", "Outcome"], f.journey.tamper.map(function (s) { return [s.title, s.kind, s.says, s.outcome]; }))),
          sec("Events", table(["When", "Agent", "What", "Level"], f.events.slice(0, 40).map(function (e) { return [(e.at || "").slice(0, 16).replace("T", " "), e.agent, e.text, e.level]; }))),
        ];
      });
    } },
    { id: "servers", title: "Servers report", hint: "The VPS servers at Contabo and their snapshots", build: function (call) {
      return call("vps.list").then(function (list) {
        if (!list) return [sec("Servers", h("p", { text: "Contabo is not connected, or did not answer." }))];
        return Promise.all(list.map(function (s) { return call("vps.snapshots", { instance: s.id }); })).then(function (snaps) {
          return [sec("Servers", table(["Name", "Status", "OS", "Product", "Region", "CPU", "RAM GB", "Disk GB", "Address"], list.map(function (s) { return [s.name, s.status, s.os, s.product, s.region, s.cpu, s.ramGb, s.diskGb, s.ip]; })))].concat(list.map(function (s, i) {
            return sec("Snapshots · " + s.name, table(["Name", "Made", "Deleted on"], (snaps[i] || []).map(function (x) { return [x.name, (x.created || "").slice(0, 10), (x.autoDelete || "").slice(0, 10)]; })));
          }));
        });
      });
    } },
    { id: "files", title: "Files inventory", hint: "Every sealed file: name, folder, size, type, SHA-256", build: function (call) {
      return call("files.list").then(function (f) {
        var items = f ? f.files || f : [];
        return [sec("Files", table(["Name", "Folder", "Size", "Type", "SHA-256"], items.map(function (x) { return [x.name, x.folder || "", x.size, x.type, (x.sha256 || "").slice(0, 16) + "…"]; })), "Each sealed on its own with Purser's post-quantum envelope; the hash is checked when it opens.")];
      });
    } },
    { id: "office", title: "Documents list", hint: "Docs, sheets and decks in Office", build: function (call) {
      return call("office.list").then(function (f) {
        var items = f ? f.files || f : [];
        return [sec("Documents", table(["Title", "Kind", "Changed"], items.map(function (x) { return [x.title, x.kind, (x.updated || x.changed || "").slice(0, 16).replace("T", " ")]; })))];
      });
    } },
  ];

  /** Lay a report out as paper: a head with what it is and when, the sections, a foot that says what it is not. */
  function paper(rep, sections) {
    var p = h("article", { cls: "pr-paper" });
    p.appendChild(h("header", { cls: "pr-head" }, h("div", null, h("b", { text: "Purser OS" }), h("span", { text: " · " + rep.title })), h("span", { text: stamp() })));
    p.appendChild(h("h1", { text: rep.title }));
    p.appendChild(h("p", { cls: "pr-lede", text: rep.hint + ". Made on this machine from its own reads." }));
    sections.forEach(function (s) { p.appendChild(s); });
    p.appendChild(h("footer", { cls: "pr-foot", text: "Printed from Purser OS. Test money only: no figure here is a payment. Counts are of what this machine read at " + stamp() + "." }));
    return p;
  }
  /** Print only the paper (desk.css, @media print); the print dialog offers "Save as PDF". */
  function printPaper(p) {
    var area = h("div", { cls: "print-area" }); area.appendChild(p.cloneNode(true));
    document.body.appendChild(area); document.body.classList.add("printing");
    var done = function () { document.body.classList.remove("printing"); area.remove(); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done); window.print(); setTimeout(done, 60000);
  }
  /** A call as a promise of its data, or null: refused, failed, or not allowed for this role (then it never answers, so a time limit). */
  function asker(call) { return function (id, body) { return new Promise(function (res) { var t = setTimeout(function () { res(null); }, 20000); call(id, body || {}, function (r) { clearTimeout(t); res(r && r.ok ? r.data : null); }); }); }; }

  /** Build one report and print it at once (the Brain's "Print / PDF"). */
  function printReport(k, id) { h = k.h; var rep = REPORTS.filter(function (r) { return r.id === id; })[0]; rep.build(asker(k.call)).then(function (s) { printPaper(paper(rep, s)); }); }

  function mount(box, k) {
    h = k.h; var ui = k.ui, ask = asker(k.call), cur = null, pap = null;
    var list = h("nav", { cls: "pr-list", "aria-label": "Reports" }), view = h("div", { cls: "pr-view" }), bar = h("div", { cls: "row pr-bar-top" });
    box.appendChild(h("div", { cls: "pr" }, list, h("div", { cls: "pr-main" }, bar, view)));
    function open(rep) {
      cur = rep; view.textContent = ""; view.appendChild(h("p", { cls: "faint", text: "Making the " + rep.title.toLowerCase() + "…" }));
      Array.prototype.forEach.call(list.children, function (b) { b.classList.toggle("on", b.getAttribute("data-id") === rep.id); });
      rep.build(ask).then(function (s) {
        if (cur !== rep) return;
        pap = paper(rep, s); view.textContent = ""; view.appendChild(pap);
        bar.textContent = "";
        bar.appendChild(ui("pick", "Print / Save as PDF", function () { printPaper(pap); }));
        bar.appendChild(ui("pick", "Refresh", function () { open(rep); }));
        bar.appendChild(h("span", { cls: "faint", text: "In the print dialog choose “Save as PDF” for a file." }));
      });
    }
    REPORTS.forEach(function (rep) {
      var b = h("button", { cls: "pr-item", type: "button", "data-id": rep.id, on: { click: function () { open(rep); } } }, h("b", { text: rep.title }), h("span", { text: rep.hint }));
      list.appendChild(b);
    });
    open(REPORTS[0]);
  }

  window.PurserPrint = { mount: mount, printReport: printReport, REPORTS: REPORTS.map(function (r) { return r.id; }) };
})();
