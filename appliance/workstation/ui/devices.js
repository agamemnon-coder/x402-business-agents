// Purser Devices (IDEAS.md): what is plugged in and what USBGuard said about it, the battery's health, how long the
// boot took. One battery block, in words (safe.js), with the power draw as a line under it once there are enough points
// (sampled every 5 s while the page is open).
/* global window, setInterval, clearInterval, requestAnimationFrame */
"use strict";
(function () {
  /** The page's own colours as they are now (paper by day, ink by night: paper.css), for what is drawn on a canvas. */
  function tones(el) { var c = window.getComputedStyle(el), v = function (n) { return c.getPropertyValue(n).trim() || "gray"; }; return { ink: v("--text"), muted: v("--muted"), teal: v("--accent"), track: v("--sunken"), bad: v("--warn"), face: v("--face") }; }
  var GLYPH = { keyboard: "u_kbd", input: "u_kbd", mouse: "u_dev", storage: "u_disk", "security key": "u_key", camera: "u_cam", hub: "u_hub", network: "u_net", wireless: "u_net" };
  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function grow(el, prop, v) { el.style[prop] = "0%"; requestAnimationFrame(function () { requestAnimationFrame(function () { el.style[prop] = v; }); }); }
  function mount(box, k) {
    var h = k.h, c = null, data = null, watts = [], seen = false;
    var tiles = h("div", { cls: "nt-tiles" }), usb = h("div", { cls: "dv-usb" }), spark = h("canvas", { cls: "dv-spark", role: "img", "aria-label": "Power draw" });
    var phases = h("div", { cls: "dv-phases" }), blame = h("div", { cls: "dv-blame" }), note = h("p", { cls: "faint nt-note" });
    var card = function (t, body, cls) { return h("section", { cls: "nt-card " + (cls || "") }, h("div", { cls: "nt-h", text: t }), body); };
    var say = h("div", { cls: "sf-saywrap" });
    box.appendChild(h("div", { cls: "nt" }, say, tiles, note, card("USB devices", usb), card("The last start, part by part", h("div", null, phases, blame))));
    /** Fewer points than this are a dot in an empty box, not a line: the words already say what it uses now. */
    var POINTS = 6;
    function drawSpark() {
      var f = fit(spark), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H); if (watts.length < POINTS) return;
      var max = Math.max.apply(null, watts.concat([1])) * 1.2, step = W / 59;
      var path = function () { g.beginPath(); watts.forEach(function (w, i) { var x = W - (watts.length - 1 - i) * step, y = H - 4 - (H - 8) * w / max; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); };
      path(); g.strokeStyle = c.teal; g.lineWidth = 2; g.stroke();
      g.fillStyle = c.muted; g.font = "460 13px " + c.face; g.textAlign = "left"; g.fillText("Uses " + watts[watts.length - 1] + " W now", 10, 18);
    }
    function paint(first) {
      c = tones(box); // read with each answer (every 5 s), never in a frame: day turns into night under an open page
      var d = data, blocked = d.usb.filter(function (u) { return u.policy !== "allow"; }), risky = d.usb.filter(function (u) { return u.risk; }), b = d.power.batteries[0];
      var tile = function (k2, v, lv, s) { return h("div", { cls: "nt-tile " + (lv || "") }, h("span", { text: k2 }), h("b", { text: String(v) }), h("em", { text: s })); };
      tiles.textContent = "";
      [tile("USB devices", d.usb.length, "", "seen by USBGuard"), tile("Blocked", blocked.length, blocked.length ? "bad" : "ok", blocked.length ? "not enrolled" : "none"), tile("Risky", risky.length, risky.length ? "bad" : "ok", risky.length ? risky[0].kinds.join(", ") : "none")].forEach(function (x) { tiles.appendChild(x); });
      if (b && b.watts !== null) { watts.push(b.watts); if (watts.length > 60) watts.shift(); }
      var ws = window.PurserSafe && window.PurserSafe.words(d.words, h, b, watts.length >= POINTS ? spark : null); say.textContent = ""; if (ws) say.appendChild(ws);
      note.textContent = (d.sample ? "Sample machine. " : "") + (d.usbNote || "");
      usb.textContent = ""; d.usb.forEach(function (u) {
        usb.appendChild(h("div", { cls: "dv-u " + u.policy + (u.risk ? " risk" : "") }, h("i", null, k.icon(GLYPH[["security key", "keyboard", "storage", "camera", "network", "mouse", "hub"].filter(function (x) { return u.kinds.indexOf(x) >= 0; })[0] || u.kinds[0]] || "u_dev")), h("div", null, h("b", { text: u.name }), h("span", { text: u.id + " · port " + (u.port || "—") + " · " + (u.kinds.join(", ") || "—") + (u.hotplug ? " · plugged in" : "") }), u.risk ? h("em", { text: u.risk }) : null), h("s", { text: u.policy })));
      });
      if (watts.length >= POINTS) drawSpark();
      if (!first) return;
      phases.textContent = ""; var tot = d.boot.phases.reduce(function (a, p) { return a + p.ms; }, 0) || 1;
      d.boot.phases.forEach(function (p) { var s = h("div", { cls: "dv-ph", title: p.phase + " " + (p.ms / 1000).toFixed(1) + " s" }, h("span", { text: p.phase }), h("b", { text: (p.ms / 1000).toFixed(1) + " s" })); phases.appendChild(s); grow(s, "width", (100 * p.ms / tot) + "%"); });
      blame.textContent = ""; var max = d.boot.blame.length ? d.boot.blame[0].ms : 1;
      d.boot.blame.slice(0, 14).forEach(function (x, i) { var s = h("s"); blame.appendChild(h("div", { cls: "dv-bl" }, h("span", { text: x.unit }), h("i", null, s), h("b", { text: x.ms >= 1000 ? (x.ms / 1000).toFixed(2) + " s" : x.ms + " ms" }))); s.style.transitionDelay = (i * 40) + "ms"; grow(s, "width", (100 * x.ms / max) + "%"); });
    }
    var load = function (first) { if (seen && !box.isConnected) return clearInterval(timer); k.call("devices.read", {}, function (r) { if (box.isConnected) seen = true; if (r && r.ok) { data = r.data; paint(first === true); } }); };
    var timer = setInterval(load, 5000); load(true);
  }
  window.PurserDevices = { mount: mount };
})();
