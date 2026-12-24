// "Your key" in Settings (#settings/yourkey): what the owner's security key does on this laptop, as read just now, and
// one button for each thing to set up. A step runs on Purser's own key screen, never in this window: no PIN, paper key
// or touch is asked for here. What could not be read says so. createElement and textContent only.
/* global window */
"use strict";
(function () {
  var STATE = { on: "On", off: "Not yet", wait: "One more step", unknown: "Could not read this" };
  var SIGNED = { yours: "Signed by your key", changed: "Not right: the file or its signature changed", unsigned: "Not signed", unknown: "Could not check this" };
  function draw(body, k) {
    var h = k.h, box = h("div", { cls: "yk", "aria-busy": "true" }, h("p", { cls: "yk-say", role: "status", text: "Reading your key…" })), again = 0;
    body.appendChild(box);
    function start(flow) { return function () { k.call("yourkey.start", { flow: flow }, function () { look(); }); }; }
    /** After a step was started, look again when the owner is back at this window. */
    function look() { if (again) return; again = 1; window.addEventListener("focus", function f() { if (!box.isConnected) { window.removeEventListener("focus", f); return; } load(); }); }
    function row(title, state, say, button) {
      return h("li", { cls: "yk-row" }, h("div", { cls: "yk-t" }, h("h3", { text: title }), h("p", { text: say })), state ? h("span", { cls: "yk-state yk-" + state, text: STATE[state] }) : null, button || null);
    }
    function part(title, rows, note) { return h("section", { cls: "yk-part" }, h("h2", { text: title }), note ? h("p", { cls: "yk-say", text: note }) : null, h("ul", { cls: "yk-list" }, rows)); }
    function load() {
      k.call("yourkey.read", null, function (r) {
        box.textContent = ""; box.removeAttribute("aria-busy");
        if (!r || !r.ok) { box.appendChild(h("p", { cls: "yk-say", role: "status", text: "Could not read this." })); box.appendChild(k.act("call.yourkey.read", load, { label: "Try again", primary: true })); return; }
        var d = r.data, next = d.steps.filter(function (s) { return s.id === d.next; })[0];
        var putBack = function (first) { return k.act("call.yourkey.vault_open", function () { k.call("yourkey.vault_open", null, load); }, { label: "Put the lock back", primary: first }); };
        if (d.warning) box.appendChild(h("p", { cls: "yk-warn", role: "alert", text: d.warning }));
        if (next) {
          var b = next.id === "vault" && d.lockCopy ? putBack(true) : k.act("call.yourkey.start", start(next.flow), { label: next.button, primary: true });
          box.appendChild(h("section", { cls: "yk-next" }, h("p", { cls: "yk-turn", text: d.lost ? "Your lost key is off. Next:" : "Next" }), h("h2", { text: next.title }), h("p", { cls: "yk-say", text: next.say }), b));
        }
        box.appendChild(part("Now", [
          d.plugged === null ? row("In the laptop", "unknown", "Look again in a moment.") : d.plugged.length ? d.plugged.map(function (x) { return row(x.name, null, x.say); }) : row("In the laptop", null, "No key is in."),
          row("A second key", d.spare.state === "off" || d.spare.state === "wait" ? null : d.spare.state, d.spare.say),
          row("Last used", null, d.used),
        ]));
        box.appendChild(part("What your key does", d.steps.map(function (s) {
          var b = s.button && s.id !== d.next ? k.act("call.yourkey.start", start(s.flow), { label: s.button }) : null;
          return row(s.title, s.id === "disk-off" || s.id === "drop" ? null : s.state, s.say, b);
        }), "Each step opens the key screen. Esc cancels, and nothing hurries you."));
        if (d.vaultOpen !== null) box.appendChild(part("Passwords now", [row(d.vaultOpen ? "Open" : "Closed", null, d.lockCopy ? "They came from another laptop, with a copy of their lock. Put it back with this laptop's paper key and the old paper or a key." : d.vaultOpen ? "They close when you lock the screen, take a key out, or leave them ten minutes." : "Your key or your paper key opens them.",
          d.vaultOpen ? k.act("call.yourkey.vault_close", function () { k.call("yourkey.vault_close", null, load); }, { label: "Close them" }) : d.lockCopy ? (d.next === "vault" ? null : putBack(false)) : k.act("call.yourkey.vault_open", function () { k.call("yourkey.vault_open", null, load); }, { label: "Open with my key" }))]));
        if (d.signPub) { var sg = h("div"); box.appendChild(sg); signed(sg, d); }
        box.appendChild(h("section", { cls: "yk-part" }, h("h2", { text: "If you lose your key" }), h("ol", { cls: "yk-ol" },
          h("li", { text: "Take your recovery key on paper, or your spare key." }),
          h("li", { text: "With the spare: sign in as always, choose A key is lost on this page, and then add a new spare." }),
          h("li", { text: "Without a spare: at the sign-in screen, hold Ctrl and Alt and press F5. If nothing happens, hold Fn too. Then type the key from your paper." }),
          h("li", { text: "Your password then signs you in without a key. Then come back to this page: it says what the lost key still opens, and how to stop that." }))));
        box.appendChild(part("Take the key out", [
          row(d.away.title, null, d.away.say),
          row("Sound when it is your turn", d.sound === null ? "unknown" : null, d.sound ? "On: one soft tone." : "Off.", d.sound === null ? null : k.act("call.yourkey.sound", function () { k.call("yourkey.sound", { on: !d.sound }, load); }, { label: d.sound ? "Switch sound off" : "Switch sound on" })),
        ]));
        box.appendChild(h("p", { cls: "yk-never", text: d.never }));
      });
    }
    function signed(at, d) {
      k.call("yourkey.signed", null, function (r) {
        at.textContent = "";
        if (!r || !r.ok) { at.appendChild(part("Signed by your key", [row("Could not read this", null, "Try again in a moment.")])); return; }
        var x = r.data, line = function (name, s, b) { return h("li", { cls: "yk-row" }, h("div", { cls: "yk-t" }, h("h3", { text: name }), h("p", { cls: "yk-sig yk-" + s, text: SIGNED[s] })), b || null); };
        at.appendChild(part("Signed by your key", x.files.slice(0, 6).map(function (f) {
          var b = f.state === "yours" ? null : k.act("call.yourkey.sign_file", function () { k.call("yourkey.sign_file", { dir: f.dir, name: f.name }, function () { signed(at, d); }); }, { label: "Sign" });
          if (b) b.setAttribute("aria-label", "Sign " + f.name);
          return line(f.name, f.state, b);
        }).concat(x.commits === null ? [row("Code changes", "unknown", "")] : x.commits.slice(0, 3).map(function (c) { return line(c.subject, c.state); }), [
          row("Sign code by itself", x.git === null ? "unknown" : x.git ? "on" : "off", "Git asks your key for each change you save.", x.git === null ? null : k.act("call.yourkey.git", function () { k.call("yourkey.git", { on: !x.git }, function () { signed(at, d); }); }, { label: x.git ? "Stop signing code" : "Sign my code" })),
        ]), "A signature says it was your key and that nothing changed since."));
      });
    }
    load();
  }
  window.PurserYourKey = { draw: draw };
})();
