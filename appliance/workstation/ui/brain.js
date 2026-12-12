// Purser Brain, the page (appliance/workstation/src/brain/): every note of the vault as one picture.
//   - The panel: the form (wheel, spheres, bars, grid, stream), what groups and colours the notes, their size, the
//     time step, the filters (space, status, author, dates, words), links on or off, a list view for keyboards and
//     screen readers.
//   - The picture: a canvas (10,000 notes stay smooth), pan with a drag, zoom with the wheel, a note's links lit on
//     hover, a click opens its living file: each line with where it comes from. Faded notes are superseded, disputed
//     or stale (unconfirmed for a year).
//   - Time: a slider replays the brain growing, bucket by bucket (a play button, none under reduced motion).
//   - Beside it: today's digest, contradictions waiting on the owner, the most linked notes, each space's lifeline,
//     and "Remember" for the owner's own note.
// Everything from purser-desk's own API (brain.view, brain.living, brain.recall, brain.remember, brain.link,
// brain.confirm); nothing is fetched from elsewhere, no markup strings, the CSP's trusted types hold.
/* global document, window, setInterval, clearInterval, setTimeout */
"use strict";
(function () {
  var PALETTE = ["#6ea8ff", "#34d399", "#f5b544", "#f472b6", "#a78bfa", "#22d3ee", "#fb923c", "#a3e635", "#e879f9", "#94a3b8"];
  var FORMS = [["wheel", "Wheel"], ["spheres", "Spheres"], ["bars", "Bars"], ["grid", "Grid"], ["stream", "Stream"]];
  var GROUPS = [["space", "Space"], ["author", "Author"], ["status", "Status"], ["kind", "Kind"], ["confidence", "Confidence"]];

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, read = k.read, reduced = k.reduced;
    var opt = { form: "wheel", group: "space", colour: "space", size: "links", time: "month", edges: true };
    var filt = {}, view = null, colours = {}, hover = null, selected = null, cutoff = null, zoom = 1, panX = 0, panY = 0, listMode = false;

    // ---- the panel -------------------------------------------------------------------------------------------
    function select(label, items, cur, onChange) {
      var s = h("select", { cls: "field", "aria-label": label, on: { change: function () { onChange(s.value); } } });
      items.forEach(function (it) { var o = h("option", { value: it[0], text: it[1] }); if (it[0] === cur) o.selected = true; s.appendChild(o); });
      return h("label", { cls: "brain-field" }, h("span", { text: label }), s);
    }
    var formRow = h("div", { cls: "brain-forms", role: "tablist", "aria-label": "Form" });
    function drawForms() { formRow.textContent = ""; FORMS.forEach(function (f) { formRow.appendChild(ui("tab", f[1], function () { opt.form = f[0]; drawForms(); load(); }, { role: "tab", "aria-selected": opt.form === f[0] ? "true" : "false" })); }); }
    drawForms();
    var q = h("input", { cls: "field", type: "search", placeholder: "Words in the notes", "aria-label": "Words in the notes", on: { keydown: function (e) { if (e.key === "Enter") { filt.q = q.value || undefined; load(); } } } });
    var from = h("input", { cls: "field", type: "date", "aria-label": "From", on: { change: function () { filt.from = from.value || undefined; load(); } } });
    var to = h("input", { cls: "field", type: "date", "aria-label": "To", on: { change: function () { filt.to = to.value || undefined; load(); } } });
    var spaceList = h("div", { cls: "brain-spaces" });
    var statusSel = select("Status", [["", "Any"], ["current", "Current"], ["stale", "Stale"], ["superseded", "Superseded"], ["disputed", "Disputed"]], "", function (v) { filt.status = v || undefined; load(); });
    var panel = h("div", { cls: "card brain-panel" },
      h("h2", { text: "Arrangement" }), formRow,
      select("Group", GROUPS, opt.group, function (v) { opt.group = v; load(); }),
      select("Colour", GROUPS, opt.colour, function (v) { opt.colour = v; load(); }),
      select("Size", [["links", "Links"], ["words", "Words"], ["equal", "Equal"]], opt.size, function (v) { opt.size = v; load(); }),
      select("Time", [["month", "Month"], ["week", "Week"], ["year", "Year"]], opt.time, function (v) { opt.time = v; load(); }),
      h("h2", { text: "Filter" }), q, statusSel, h("div", { cls: "row" }, from, to),
      h("label", { cls: "check" }, h("input", { type: "checkbox", checked: true, on: { change: function (e) { opt.edges = e.target.checked; load(); } } }), " Links"),
      h("label", { cls: "check" }, h("input", { type: "checkbox", on: { change: function (e) { listMode = e.target.checked; paint(); } } }), " List view"),
      h("h2", { text: "Spaces" }), spaceList);

    // ---- the picture -----------------------------------------------------------------------------------------
    var canvas = h("canvas", { cls: "brain-canvas", role: "img", "aria-label": "The brain: every note as a point" });
    var tip = h("div", { cls: "brain-tip", hidden: true });
    var list = h("div", { cls: "brain-list", hidden: true });
    var status = h("p", { cls: "faint brain-status", role: "status" });
    var slider = h("input", { type: "range", min: "0", max: "0", value: "0", cls: "brain-slider", "aria-label": "Time: show the brain up to this point" });
    var playing = null;
    var play = ui("pick", "Play", function () {
      if (!view || reduced) return;
      if (playing) { clearInterval(playing); playing = null; play.textContent = "Play"; return; }
      slider.value = "0"; play.textContent = "Pause";
      playing = setInterval(function () { var v = Number(slider.value) + 1; if (v > Number(slider.max)) { clearInterval(playing); playing = null; play.textContent = "Play"; return; } slider.value = String(v); onSlide(); }, 450);
    });
    if (reduced) play.disabled = true;
    slider.addEventListener("input", onSlide);
    var stage = h("div", { cls: "brain-stage" }, canvas, tip, list);
    var centre = h("div", { cls: "card brain-centre" }, stage, h("div", { cls: "row brain-time" }, play, slider), status);

    // ---- beside it -------------------------------------------------------------------------------------------
    var living = h("div", { cls: "card brain-living" }, h("h2", { text: "Living file" }), h("p", { cls: "faint", text: "Click a note: each line with where it comes from." }));
    var side = h("div", { cls: "brain-side" }, living);

    box.appendChild(h("div", { cls: "brain" }, panel, centre, side));

    function colourOf(key) { if (!(key in colours)) colours[key] = PALETTE[Object.keys(colours).length % PALETTE.length]; return colours[key]; }

    function onSlide() {
      if (!view) return;
      var i = Number(slider.value);
      cutoff = i >= view.buckets.length - 1 ? null : view.buckets[i];
      status.textContent = cutoff ? "Up to " + cutoff : "";
      paint();
    }
    function visible(p) {
      if (!cutoff) return true;
      var n = view.notes[p.id]; if (!n || !n.date) return false;
      return n.date.slice(0, cutoff.length) <= cutoff;
    }

    function load() {
      var body = Object.assign({}, opt, filt);
      status.textContent = "Arranging…";
      call("brain.view", body, function (r) {
        if (!r || !r.ok) { status.textContent = (r && r.message) || "The brain did not answer"; return; }
        view = r.data; cutoff = null;
        slider.max = String(Math.max(0, view.buckets.length - 1)); slider.value = slider.max;
        status.textContent = view.shown + " of " + view.total + " notes";
        drawSpaces(); paint();
      });
    }
    function drawSpaces() {
      spaceList.textContent = "";
      view.groups.forEach(function (g) {
        var chip = ui("node", [h("span", { cls: "dot", style: "background:" + colourOf(g.name) }), " " + g.name + " ", h("span", { cls: "faint", text: String(g.count) })], function () {
          if (opt.group !== "space") return;
          filt.space = filt.space === g.name ? undefined : g.name; load();
        }, { "aria-pressed": filt.space === g.name ? "true" : "false" });
        spaceList.appendChild(chip);
      });
    }

    // Screen geometry: the -1..1 frame scaled to the canvas, then pan and zoom.
    function size() { var r = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; canvas.width = Math.max(1, r.width * dpr); canvas.height = Math.max(1, r.height * dpr); canvas.style.width = r.width + "px"; canvas.style.height = r.height + "px"; return { w: r.width, h: r.height, dpr: dpr }; }
    function toScreen(x, y, g) { var s = Math.min(g.w, g.h) * 0.46 * zoom; return [g.w / 2 + panX + x * s, g.h / 2 + panY + y * s]; }
    var grid = null, geo = null;

    function paint() {
      if (!view) return;
      list.hidden = !listMode; canvas.hidden = listMode;
      if (listMode) return drawList();
      geo = size();
      var c = canvas.getContext("2d"); c.setTransform(geo.dpr, 0, 0, geo.dpr, 0, 0); c.clearRect(0, 0, geo.w, geo.h);
      var pos = {}; grid = {};
      view.points.forEach(function (p) { if (!visible(p)) return; var s = toScreen(p.x, p.y, geo); pos[p.id] = s; var key = Math.floor(s[0] / 24) + ":" + Math.floor(s[1] / 24); (grid[key] = grid[key] || []).push(p); });
      var lit = hover || selected;
      var near = {};
      if (lit) view.edges.forEach(function (e) { if (e[0] === lit) near[e[1]] = 1; if (e[1] === lit) near[e[0]] = 1; });
      if (opt.edges) {
        c.lineWidth = 0.6;
        view.edges.forEach(function (e) {
          var a = pos[e[0]], b = pos[e[1]]; if (!a || !b) return;
          var on = lit && (e[0] === lit || e[1] === lit);
          c.strokeStyle = on ? "rgba(220,230,255,.75)" : "rgba(160,180,255,.07)";
          c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
        });
      }
      view.points.forEach(function (p) {
        var s = pos[p.id]; if (!s) return;
        var r = Math.max(1.2, p.r * Math.min(geo.w, geo.h) * 0.46 * Math.sqrt(zoom));
        c.globalAlpha = p.faded ? 0.28 : lit && !near[p.id] && p.id !== lit ? 0.35 : 0.95;
        c.fillStyle = colourOf(p.colour);
        c.beginPath(); c.arc(s[0], s[1], r, 0, 6.2832); c.fill();
        if (p.id === lit) { c.globalAlpha = 1; c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.stroke(); }
      });
      c.globalAlpha = 1; c.fillStyle = "rgba(220,228,255,.7)"; c.font = "11px system-ui, sans-serif"; c.textAlign = "center";
      view.labels.forEach(function (l) { var s = toScreen(l.x, l.y, geo); c.fillStyle = l.kind === "group" ? "rgba(255,255,255,.85)" : "rgba(200,210,240,.6)"; c.fillText(l.text, s[0], s[1]); });
    }
    function pick(x, y) {
      if (!grid) return null;
      var best = null, bd = 144, gx = Math.floor(x / 24), gy = Math.floor(y / 24);
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) (grid[(gx + dx) + ":" + (gy + dy)] || []).forEach(function (p) { var s = toScreen(p.x, p.y, geo), d = (s[0] - x) * (s[0] - x) + (s[1] - y) * (s[1] - y); if (d < bd) { bd = d; best = p; } });
      return best;
    }
    var drag = null;
    canvas.addEventListener("mousedown", function (e) { drag = { x: e.clientX, y: e.clientY, px: panX, py: panY, moved: false }; });
    window.addEventListener("mouseup", function () { setTimeout(function () { drag = null; }, 0); });
    canvas.addEventListener("mousemove", function (e) {
      var r = canvas.getBoundingClientRect();
      if (drag && e.buttons) { panX = drag.px + e.clientX - drag.x; panY = drag.py + e.clientY - drag.y; drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4; paint(); return; }
      var p = pick(e.clientX - r.left, e.clientY - r.top), id = p ? p.id : null;
      if (id !== hover) { hover = id; paint(); }
      if (p) { var n = view.notes[p.id]; tip.hidden = false; tip.textContent = n.title + " · " + n.space + (n.date ? " · " + n.date : "") + (n.status !== "current" ? " · " + n.status : "") + (n.untrusted ? " · written by a model" : ""); tip.style.left = (e.clientX - r.left + 12) + "px"; tip.style.top = (e.clientY - r.top + 12) + "px"; } else tip.hidden = true;
    });
    canvas.addEventListener("mouseleave", function () { hover = null; tip.hidden = true; paint(); });
    canvas.addEventListener("click", function (e) { if (drag && drag.moved) return; var r = canvas.getBoundingClientRect(), p = pick(e.clientX - r.left, e.clientY - r.top); if (p) openNote(p.id); });
    canvas.addEventListener("wheel", function (e) { e.preventDefault(); zoom = Math.max(0.4, Math.min(12, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); paint(); }, { passive: false });
    window.addEventListener("resize", function () { paint(); });

    function drawList() {
      list.textContent = "";
      var rows = view.points.filter(visible).map(function (p) { return view.notes[p.id]; }).sort(function (a, b) { return (b.date || "").localeCompare(a.date || "") || a.title.localeCompare(b.title); });
      var t = h("table", { cls: "brain-table" }, h("caption", { cls: "faint", text: rows.length + " notes, newest first" }), h("thead", null, h("tr", null, ["Note", "Space", "Date", "Status", "Links"].map(function (x) { return h("th", { scope: "col", text: x }); }))));
      var tb = h("tbody");
      rows.slice(0, 2000).forEach(function (n) { tb.appendChild(h("tr", null, h("td", null, ui("note", n.title, function () { openNote(n.id); })), h("td", { text: n.space }), h("td", { text: n.date || "" }), h("td", { text: n.status + (n.untrusted ? " (model)" : "") }), h("td", { text: String(n.links + n.backlinks) }))); });
      t.appendChild(tb); list.appendChild(t);
      if (rows.length > 2000) list.appendChild(h("p", { cls: "faint", text: "The first 2,000 of " + rows.length + " are listed; narrow the filter for the rest." }));
    }

    function openNote(id) {
      selected = id; paint();
      call("brain.living", { path: id }, function (r) {
        if (!r || !r.ok) return;
        var d = r.data;
        living.textContent = "";
        living.appendChild(h("h2", { text: d.title || d.path }));
        var SIG = { valid: ["sig-ok", "Signed: as Purser wrote it"], invalid: ["sig-bad", "Changed outside Purser: read it as untrusted"], unsigned: ["sig-none", "Not signed"], "read-only": ["sig-none", "The repository's docs, read-only"] };
        var sg = SIG[d.signature] || SIG.unsigned;
        living.appendChild(h("p", { cls: "sig " + sg[0], role: "note", text: sg[1] }));
        living.appendChild(h("p", { cls: "faint", text: Math.round(d.sourced * 100) + "% of its lines name a source · " + d.backlinks.length + " notes link here" }));
        var ol = h("ol", { cls: "brain-lines" });
        d.lines.slice(0, 400).forEach(function (l) {
          ol.appendChild(h("li", { cls: "from-" + l.from }, h("span", { cls: "line", text: l.text.replace(/^#+\s*/, "") }), h("span", { cls: "src faint", text: l.sources.length ? l.sources.join(" · ") : "no source" })));
        });
        living.appendChild(ol);
        // Suggested links: notes that share this one's rarer words (no model); one click writes the [[link]].
        if (d.related && d.related.length) {
          living.appendChild(h("h3", { text: "Related, not linked yet" }));
          var rl = h("ul", { cls: "plain" });
          d.related.forEach(function (x) {
            var b = act("call.brain.link", function () { call("brain.link", { from: d.path, to: x.path }, function () { openNote(d.path); load(); }); }, { label: "Link" });
            rl.appendChild(h("li", { cls: "row" }, ui("note", x.title, function () { openNote(x.path); }), h("span", { cls: "faint", text: " " + x.shared.slice(0, 4).join(", ") + " " }), b));
          });
          living.appendChild(rl);
        }
        // The note's history (the vault's git): each version, and what changed from it to now.
        if (d.versions && d.versions.length > 1) {
          living.appendChild(h("h3", { text: "Versions (" + d.versions.length + ")" }));
          var vl = h("ul", { cls: "plain" }), diffBox = h("div", { cls: "brain-diff" });
          d.versions.slice(1).forEach(function (ver) {
            vl.appendChild(h("li", null, ui("pick", ver.at.slice(0, 16).replace("T", " ") + " · " + ver.subject, function () {
              call("brain.version", { path: d.path, commit: ver.commit }, function (x) {
                diffBox.textContent = "";
                if (!x || !x.ok || x.data.text === null) { diffBox.appendChild(h("p", { cls: "faint", text: "That version is not in the history." })); return; }
                diffBox.appendChild(h("p", { cls: "faint", text: "Since " + ver.at.slice(0, 10) + ": added lines green, removed lines red." }));
                x.data.diff.forEach(function (l) { if (l.op !== "same") diffBox.appendChild(h("div", { cls: "diff-" + l.op, text: (l.op === "added" ? "+ " : "− ") + l.text })); });
              });
            })));
          });
          living.appendChild(vl); living.appendChild(diffBox);
        }
        var conf = act("call.brain.confirm", function () { call("brain.confirm", { path: d.path }, function () { load(); }); }, { label: "It still holds" });
        if (conf) living.appendChild(conf);
        living.appendChild(ui("close", "Close", function () { selected = null; living.textContent = ""; living.appendChild(h("h2", { text: "Living file" })); paint(); }));
      });
    }

    // ---- the summary: digest, contradictions, ranks, lifelines; Remember -------------------------------------------
    read("brain").then(function (r) {
      if (!r || !r.ok) return;
      var d = r.data, a = d.answers;
      var names = function (xs) { return xs.length ? h("ul", { cls: "plain" }, xs.slice(0, 8).map(function (n) { return h("li", null, ui("note", n.title, function () { openNote(n.id); })); })) : h("p", { cls: "faint", text: "None" }); };
      side.appendChild(h("div", { cls: "card" }, h("h2", { text: "Today, " + d.digest.day }), h("h3", { text: "Learned (" + d.digest.learned.length + ")" }), names(d.digest.learned), h("h3", { text: "Superseded (" + d.digest.superseded.length + ")" }), names(d.digest.superseded), h("h3", { text: "Waiting on you (" + d.digest.waiting.length + ")" }), names(d.digest.waiting)));
      side.appendChild(h("div", { cls: "card" }, h("h2", { text: "Contradictions (" + d.contradictions.length + ")" }),
        d.contradictions.length ? h("ul", { cls: "plain" }, d.contradictions.slice(0, 10).map(function (c) { return h("li", null, h("b", { text: c.space + " · " + c.subject + ": " }), c.claims.map(function (x) { return ui("note", x.claim, function () { openNote(x.path); }); })); })) : h("p", { cls: "faint", text: "No two current notes disagree." })));
      side.appendChild(h("div", { cls: "card" }, h("h2", { text: "Most linked" }), h("ol", null, a.ranks.slice(0, 8).map(function (x) { return h("li", null, ui("note", x.title + " (" + x.links + ")", function () { openNote(x.id); })); })),
        h("h2", { text: "Lifelines" }), h("ul", { cls: "plain" }, a.lifelines.slice(0, 12).map(function (l) { return h("li", { text: l.space + ": " + l.first + " → " + l.last + ", " + l.months + " months" }); }))));
      var rt = h("input", { cls: "field", placeholder: "Title", "aria-label": "Title" }), rs = h("input", { cls: "field", placeholder: "Space (a folder)", "aria-label": "Space" }), rb = h("textarea", { cls: "field", rows: "3", placeholder: "What to remember", "aria-label": "Text" }), rsrc = h("input", { cls: "field", placeholder: "Source (where it comes from)", "aria-label": "Source" });
      var rem = act("call.brain.remember", function () { call("brain.remember", { title: rt.value, space: rs.value, body: rb.value, source: rsrc.value || undefined }, function () { load(); }); }, { primary: true });
      if (rem) side.appendChild(h("div", { cls: "card stack" }, h("h2", { text: "Remember" }), rt, rs, rb, rsrc, rem));
    });

    load();
    // Live: the picture follows the vault (an agent's note, a change in Obsidian) every 30 s while the page is seen.
    var live = setInterval(function () { if (!document.body.contains(box)) { clearInterval(live); return; } if (!document.hidden && !playing && !drag) load(); }, 30000);
  }

  window.PurserBrain = { mount: mount };
})();
