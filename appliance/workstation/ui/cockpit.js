// The Cockpit (Home): the owner's day from Purser Cloud, read only (cockpit.read, src/cockpit.ts). One tile per
// question an owner asks in the morning; each says where its figures came from (live, sample, not read, refused) and
// opens the app where a person acts. No approve or pay button exists here: approvals happen on the CFO's phone (Face
// ID) or on the vault's screen with the Purser Key. The morning brief is the tiles' own sentences, read aloud by the
// machine's local voice (Web Speech, a local voice only; nothing is sent anywhere). createElement only.
/* global window, PurserSeal */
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

  /** The first screen after sign-in: three answers and one main action (22 Dec 2026). What waits for my signature, is
   *  this laptop safe (the same answer as the Security Center's "Is it safe?"), what did the agents do; and the day's money in one quiet row where there is room. Nothing here signs: the one main action
   *  opens Purser Cloud, where the passkey on the owner's phone signs the exact terms. */
  var two = function (n) { return ("0" + n).slice(-2); };
  /** Local time, as the owner reads a clock; UTC belongs in the audit pages. */
  var WHEN = function (iso) { var t = Date.parse(iso); if (!isFinite(t)) return ""; var d = new Date(t); return two(d.getHours()) + ":" + two(d.getMinutes()); };
  /** The mark of a payment's exact terms, behind this one function: today the site's seal in its unsigned state (plain
   *  rings, never an engraved pattern); the site's blank metal plate goes here when it is ready. A missing or failing
   *  drawing leaves the card as it is, every word still there. */
  function signatureMark(el, sha) {
    var Seal = typeof PurserSeal !== "undefined" ? PurserSeal : window.PurserSeal;
    if (!el || !sha || !Seal || typeof Seal.seal !== "function") return false;
    try { Seal.seal(el, { sha: sha, signatures: "passkey", state: "waiting" }); return true; } catch (e) { void e; return false; }
  }
  function dayRow(h, cells, cls) {
    return cells.length ? h("div", { cls: "ck3-day " + cls, "data-day": "row" }, cells.map(function (c) { return h("div", { cls: "ck3-dcell", "data-cell": c.id }, h("span", { cls: "ck3-q", text: c.label }), h("b", { text: c.value }), h("span", { cls: "ck3-dline", text: c.line })); })) : null;
  }
  function answers(k, v) {
    var h = k.h, a = v.answers, wrap = h("div", { cls: "ck3" });
    if (!a) return wrap;
    // 1. What waits for my signature.
    var s = a.sign, first = s.items.filter(function (x) { return x.terms_sha256; })[0] || null;
    var mark = first ? h("div", { cls: "ck3-seal", role: "img", "aria-label": "The mark of " + first.proposal_id + "'s exact terms, not signed yet" }) : null;
    var main = s.ready && k.act ? k.act("call.approvals.send_to_vault", function () { k.call("approvals.send_to_vault", { proposal_id: s.items[0].proposal_id, kind: "invoice" }); }, { primary: true, label: "Open in Purser Cloud to sign" }) : null;
    wrap.appendChild(h("section", { cls: "ck3-card ck3-sign" + (s.ready ? " has" : ""), "data-answer": "sign" },
      h("div", { cls: "ck3-q", text: "Waiting for your signature" }),
      h("div", { cls: "ck3-big" }, h("b", { text: s.ready === null ? "—" : String(s.ready) }), h("span", { text: s.ready === null ? "not read" : s.ready === 1 ? "payment" : "payments" })),
      mark,
      s.items.length ? h("ul", { cls: "ck3-list" }, s.items.map(function (x) { return h("li", null, h("span", { cls: "ck3-who", text: x.what }), h("span", { cls: "ck3-amt", text: x.amount || "" }), h("span", { cls: "ck3-due", text: x.due || "" })); })) : null,
      s.unreadableLine ? h("p", { cls: "ck3-line ck3-unread", text: s.unreadableLine }) : null,
      h("p", { cls: "ck3-line", text: s.line }),
      main));
    if (mark) signatureMark(mark, first.terms_sha256);
    // 2. Is this laptop safe: the safe page's own answer (safe.js), so the two never say different things.
    var safe = h("section", { cls: "ck3-card ck3-safe", "data-answer": "safe" }, h("div", { cls: "ck3-q", text: "Is this laptop safe?" }), h("div", { cls: "ck3-word", text: "Checking…" }));
    wrap.appendChild(safe);
    if (k.safe) k.safe(function (r) {
      window.PurserSafe.card(safe, k, r);
      if (k.can("security")) safe.appendChild(k.ui("nav", "Open the whole answer", function () { k.go("security", "safe"); }, { cls: "btn" }));
    });
    // 3. What the agents did.
    var g = a.agents;
    wrap.appendChild(h("section", { cls: "ck3-card ck3-agents", "data-answer": "agents" },
      h("div", { cls: "ck3-q", text: "What the agents did" }),
      g.items.length ? h("ol", { cls: "ck3-log" }, g.items.map(function (x) { return h("li", null, h("time", { text: WHEN(x.at) }), h("span", null, h("b", { text: x.who }), " " + x.text)); })) : h("div", { cls: "ck3-word", text: g.count === null ? "Not read" : "Nothing yet" }),
      h("p", { cls: "ck3-line", text: g.line }),
      k.can("agents") ? k.ui("nav", "Open the Agents hub", function () { k.go("agents"); }, { cls: "btn" }) : null));
    return wrap;
  }

  function mount(box, k) {
    var h = k.h, ui = k.ui, voice = speaker();
    var root = h("div", { cls: "ck" }); box.appendChild(root);
    function draw(v) {
      root.textContent = "";
      var hour = new Date(v.at).getHours();
      root.appendChild(h("div", { cls: "ck3-head" }, h("h1", { text: hour < 12 ? "Good morning." : hour < 18 ? "Good afternoon." : "Good evening." }),
        h("p", { cls: "lede" }, v.sample ? [h("b", { cls: "ck3-sample", text: "Sample" }), " Not your company's figures. Connect Purser Cloud in Welcome to see your own."] : "From " + v.source + ", read at " + WHEN(v.at) + ". Nothing here approves or pays.")));
      root.appendChild(answers(k, v));
      // The day's money in one quiet row where the screen has room; on a small screen it is in the fold below.
      var row = dayRow(h, (v.answers && v.answers.day) || [], "ck3-day-wide");
      if (row) root.appendChild(row);
      // The rest of the day, one click away: the tiles as before.
      var grid = h("div", { cls: "ck-grid" });
      v.tiles.filter(function (t) { return ["approvals", "agents", "guard", "cash", "week", "upcoming"].indexOf(t.id) < 0; }).forEach(function (t, i) { grid.appendChild(tile(k, t, i)); });
      var more = h("details", { cls: "ck3-more" }, h("summary", { text: "More of your day: bank changes, the pilot, the morning brief" }), dayRow(h, (v.answers && v.answers.day) || [], "ck3-day-narrow"), grid);
      root.appendChild(more);
      // The brief.
      var said = h("p", { cls: "faint ck-said", text: "" });
      var acts = h("div", { cls: "row", style: "gap:8px" },
        ui("pick", "Read aloud", function () { if (!voice) { said.textContent = "This machine has no speech engine, so the brief is shown, not read."; return; } var r = voice.say(v.brief.speech, "en"); said.textContent = r || "Reading with the machine's own voice; nothing leaves this machine."; }),
        ui("pick", "Stop", function () { if (voice) voice.stop(); said.textContent = ""; }),
        ui("pick", "Refresh", function () { load(); }));
      more.appendChild(h("section", { cls: "card ck-brief" },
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
