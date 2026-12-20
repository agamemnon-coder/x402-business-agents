// The Cockpit (Home): the owner's day from Purser Cloud, read only (cockpit.read, src/cockpit.ts). One tile per
// question an owner asks in the morning; each says where its figures came from (live, sample, not read, refused) and
// opens the app where a person acts. No approve or pay button exists here: approvals happen on the CFO's phone (Face
// ID) or on the vault's screen with the Purser Key. The morning brief is the tiles' own sentences, read aloud by the
// machine's local voice (Web Speech, a local voice only; nothing is sent anywhere). createElement only.
/* global window */
"use strict";
(function () {
  var STATE = { live: "LIVE", sample: "SAMPLE", not_read: "NOT READ", refused: "REFUSED" };

  function speaker() {
    var synth = window.speechSynthesis, U = window.SpeechSynthesisUtterance;
    if (!synth || !U) return null;
    return {
      /** A local voice only (localService): a network voice would send the brief off this machine. */
      say: function (text, lang) {
        var voices = (synth.getVoices && synth.getVoices()) || [], local = voices.filter(function (v) { return v.localService; });
        if (!local.length) return "No local voice is installed on this machine, so the brief is not read aloud.";
        var pick = local.filter(function (v) { return (v.lang || "").indexOf(lang) === 0; })[0] || local[0];
        synth.cancel(); var u = new U(text); u.voice = pick; u.lang = pick.lang || lang; u.rate = 1; synth.speak(u); return null;
      },
      stop: function () { synth.cancel(); },
    };
  }

  function tile(k, t, i) {
    var h = k.h;
    var foot = k.can(t.open)
      ? k.ui("nav", t.open_label, function () { k.go(t.open); }, { cls: "btn ck-open", title: "Opens " + t.open + "; the Cockpit itself changes nothing" })
      : h("span", { cls: "faint", text: "Your role does not open " + t.open + " here" });
    return h("section", { cls: "card ck-tile " + t.flag + " st-" + t.state, style: "animation-delay:" + (i * 45) + "ms", "data-tile": t.id },
      h("div", { cls: "row between" }, h("span", { cls: "ck-k", text: t.title }), h("span", { cls: "ck-state " + t.state, text: STATE[t.state] || "?" })),
      h("b", { cls: "ck-head", text: t.headline }),
      h("ul", { cls: "ck-lines" }, t.lines.map(function (l) { return h("li", { text: l }); })),
      h("div", { cls: "ck-foot" }, foot));
  }

  function mount(box, k) {
    var h = k.h, ui = k.ui, voice = speaker();
    var root = h("div", { cls: "ck" }); box.appendChild(root);
    function draw(v) {
      root.textContent = "";
      if (v.sample) root.appendChild(h("div", { cls: "ck-sample", role: "note" }, h("b", { text: "SAMPLE DATA" }), h("span", { text: v.source + ". Connect Purser Cloud in Welcome and Settings to see your own." })));
      else root.appendChild(h("p", { cls: "faint ck-src", text: "From " + v.source + " · read " + v.at.slice(0, 16).replace("T", " ") + " UTC" }));
      var grid = h("div", { cls: "ck-grid" });
      v.tiles.forEach(function (t, i) { grid.appendChild(tile(k, t, i)); });
      root.appendChild(grid);
      // The brief.
      var said = h("p", { cls: "faint ck-said", text: "" });
      var acts = h("div", { cls: "row", style: "gap:8px" },
        ui("pick", "Read aloud", function () { if (!voice) { said.textContent = "This machine has no speech engine, so the brief is shown, not read."; return; } var r = voice.say(v.brief.speech, "en"); said.textContent = r || "Reading with the machine's own voice; nothing leaves this machine."; }),
        ui("pick", "Stop", function () { if (voice) voice.stop(); said.textContent = ""; }),
        ui("pick", "Refresh", function () { load(); }));
      root.appendChild(h("section", { cls: "card ck-brief" },
        h("div", { cls: "row between" }, h("h2", { text: v.brief.title }), h("span", { cls: "ck-state " + (v.sample ? "sample" : "live"), text: "NO MODEL CALLED" })),
        h("ol", null, v.brief.lines.map(function (l) { return h("li", { text: l }); })), acts, said));
    }
    function load() {
      root.textContent = ""; root.appendChild(h("p", { cls: "faint", text: "Reading Purser Cloud, read only…" }));
      k.call("cockpit.read", {}, function (r) {
        if (!r || !r.ok || !r.data || !Array.isArray(r.data.tiles)) { root.textContent = ""; root.appendChild(h("p", { cls: "bad-t", text: (r && r.message) || "The Cockpit did not answer." })); return; }
        draw(r.data);
      });
    }
    load();
  }

  window.PurserCockpit = { mount: mount };
})();
