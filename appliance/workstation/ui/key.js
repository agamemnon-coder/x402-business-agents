// Purser Key (ROADMAP-AGENTS.md #412, #413, #415): the security keys plugged in and what each says about itself
// (CTAP getInfo: no touch, nothing signed), whether a key is enrolled for login and unlock and as the gate's key, and the
// guided enrol buttons (a terminal opens; run0 asks for the admin; the key blinks for a touch). Never a credential id,
// key handle, public key or PIN: fingerprints only. Money is not here: payments are approved in the vault.
/* global window */
"use strict";
(function () {
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, seen = false;
    var keysBox = h("div", { cls: "ky-keys" }), unlock = h("div", { cls: "ky-en" }), gate = h("div", { cls: "ky-en" }), note = h("p", { cls: "faint" });
    box.appendChild(h("div", { cls: "ky" },
      h("section", { cls: "sc-card ky-hero" }, h("div", { cls: "sc-h", text: "SECURITY KEYS PLUGGED IN" }), keysBox, note),
      h("div", { cls: "sk-grid" },
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "LOGIN AND UNLOCK (PAM_U2F)" }), unlock),
        h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "THE GATE (OUTWARD ACTIONS)" }), gate)),
      h("p", { cls: "faint ky-money", text: "Payments are never approved here. Above the CFO's limit only the CFO's signature over the exact terms approves, on the vault's trusted screen." })));
    function kv(rows) { return h("dl", { cls: "ky-kv" }, rows.map(function (r) { return [h("dt", { text: r[0] }), h("dd", { cls: r[2] || "", text: r[1] })]; })); }
    function chip(t, cls) { return h("span", { cls: "ky-chip " + (cls || ""), text: t }); }
    function drawKey(x) {
      var i = x.info, head = h("div", { cls: "ky-head" }, h("i", { cls: "ky-dot " + (i ? (i.purserFirmware ? "ok" : "warn") : "bad") }), h("div", null, h("b", { text: x.name }), h("span", { text: x.vid + ":" + x.pid + " · " + x.dev + (x.purserUsb ? " · Purser USB ids" : "") })));
      if (!i) return h("div", { cls: "ky-key" }, head, h("p", { cls: "ky-err", text: x.error || "Not read." }));
      var algs = h("div", { cls: "ky-chips" }, i.algorithms.map(function (a) { return chip(a.name + " (" + a.alg + ")" + (a.pq ? " · post-quantum" : ""), a.pq ? "pq" : ""); }));
      var exts = h("div", { cls: "ky-chips" }, i.extensions.length ? i.extensions.map(function (e) { return chip(e, e.indexOf("purser") === 0 ? "pq" : ""); }) : [chip("none")]);
      var opts = Object.keys(i.options).map(function (o) { return o + (i.options[o] ? " ✓" : " ✗"); }).join(" · ") || "—";
      return h("div", { cls: "ky-key" }, head, kv([
        ["Firmware", i.purserFirmware ? "Purser firmware (AAGUID matches)" : "not Purser firmware", i.purserFirmware ? "ok" : "warn"],
        ["AAGUID", i.aaguid, "mono"], ["CTAP", i.versions.join(", ")], ["Firmware version", i.firmwareVersion === null ? "not reported" : String(i.firmwareVersion)],
        ["Options", opts], ["Largest message", i.maxMsgSize === null ? "—" : i.maxMsgSize + " bytes"], ["PIN protocols", i.pinProtocols.join(", ") || "—"],
        ["Post-quantum", i.postQuantum ? "yes: an ML-DSA credential can be made" : "no post-quantum algorithm", i.postQuantum ? "ok" : "warn"],
        ["Approval extension", i.purserExtensions ? "purser-approval: shows and checks the terms before it signs" : "absent", i.purserExtensions ? "ok" : ""]]),
        h("div", { cls: "ky-sub", text: "ALGORITHMS" }), algs, h("div", { cls: "ky-sub", text: "EXTENSIONS" }), exts);
    }
    function load() {
      if (box.isConnected) seen = true; else if (seen) return window.clearInterval(timer);
      call("key.read", {}, function (r) {
        if (!r || !r.ok) return; var d = r.data;
        keysBox.textContent = ""; if (!d.keys.length) keysBox.appendChild(h("p", { cls: "faint", text: "No FIDO security key is plugged in. Plug in the Purser Key." }));
        d.keys.forEach(function (x) { keysBox.appendChild(drawKey(x)); });
        note.textContent = (d.sample ? "Sample machine. " : "") + d.note + " Relying party for approvals: " + d.rp + ".";
        var u = d.unlock; unlock.textContent = "";
        unlock.appendChild(kv([["You", u.user], ["Status", !u.file ? "no mappings file yet" : u.credentials.length ? u.credentials.length + " key" + (u.credentials.length > 1 ? "s" : "") + " enrolled" : "not enrolled", u.credentials.length ? "ok" : "warn"], ["Other users with a key", String(u.otherUsers)]]));
        u.credentials.forEach(function (c, n) { unlock.appendChild(h("div", { cls: "ky-cred" }, chip(c.type), chip(c.presence ? "touch" : "no touch", c.presence ? "pq" : ""), c.pinOrUv ? chip("PIN") : null, h("span", { cls: "mono faint", text: "key " + (n + 1) + " · " + c.id }))); });
        unlock.appendChild(h("p", { cls: "faint", text: u.credentials.length ? "Login and the lock screen need your password and a touch. Enrol a spare the same way." : "Enrol a key and login and the lock screen will need your password and a touch of it." }));
        unlock.appendChild(ui("pick", u.credentials.length ? "Enrol a spare key" : "Enrol this key for unlock", function () { call("key.enrol", { "for": "unlock" }); }, { cls: "sc-run" }));
        var g = d.gate; gate.textContent = "";
        gate.appendChild(kv(g.enrolled ? [["Status", "enrolled", "ok"], ["Relying party", g.rp], ["Algorithm", g.type], ["Credential", g.id, "mono"]] : [["Status", "not enrolled", "bad"]]));
        gate.appendChild(h("p", { cls: "faint", text: g.enrolled ? "Releases, posts, settings and other outward actions need the operator's PIN and a touch of this key on the secure screen. Replacing it is done on purpose from a terminal." : g.note }));
        if (!g.enrolled) gate.appendChild(ui("pick", "Enrol the operator PIN and key", function () { call("key.enrol", { "for": "gate" }); }, { cls: "sc-run" }));
      });
    }
    var timer = window.setInterval(load, 8000); load();
  }
  window.PurserKey = { mount: mount };
})();
