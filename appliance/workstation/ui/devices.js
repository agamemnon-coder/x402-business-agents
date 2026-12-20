// Purser Devices (IDEAS.md): what is plugged in and what USBGuard said about it, the battery's health, how long the
// boot took. The battery ring and the bars grow in; the draw is sampled every 5 s into a line while the page is open.
/* global window, setInterval, clearInterval, requestAnimationFrame */
"use strict";
(function () {
  var PH = { firmware: "#8494b8", loader: "#a9c8f0", kernel: "#7cc4ff", initrd: "#2dd4bf", userspace: "#5ee3a0" };
  var GLYPH = { keyboard: "u_kbd", input: "u_kbd", mouse: "u_dev", storage: "u_disk", "security key": "u_key", camera: "u_cam", hub: "u_hub", network: "u_net", wireless: "u_net" };
  function fit(c) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()), d = window.devicePixelRatio || 1; if (c.width !== Math.round(r.width * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); } var g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, W: r.width, H: r.height }; }
  function grow(el, prop, v) { el.style[prop] = "0%"; requestAnimationFrame(function () { requestAnimationFrame(function () { el.style[prop] = v; }); }); }
  function mount(box, k) {
    var h = k.h, data = null, watts = [], seen = false, shown = 0;
    var tiles = h("div", { cls: "nt-tiles" }), usb = h("div", { cls: "dv-usb" }), ring = h("canvas", { cls: "dv-ring", role: "img", "aria-label": "Battery" }), bat = h("div", { cls: "dv-bat" }), spark = h("canvas", { cls: "dv-spark", role: "img", "aria-label": "Power draw" });
    var phases = h("div", { cls: "dv-phases" }), blame = h("div", { cls: "dv-blame" }), note = h("p", { cls: "faint nt-note" });
    var card = function (t, body, cls) { return h("section", { cls: "nt-card " + (cls || "") }, h("div", { cls: "nt-h", text: t }), body); };
    box.appendChild(h("div", { cls: "nt" }, tiles, note, h("div", { cls: "dv-top" }, card("USB · USBGUARD", usb), card("BATTERY", h("div", { cls: "dv-batwrap" }, ring, bat, spark))), card("BOOT", h("div", null, phases, blame))));
    function drawRing(t) {
      var b = data && data.power.batteries[0], f = fit(ring), g = f.g, W = f.W, H = f.H, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 12; g.clearRect(0, 0, W, H);
      if (!b) { g.fillStyle = "rgba(214,226,246,.5)"; g.font = "300 14px Inter, system-ui"; g.textAlign = "center"; g.fillText("No battery", cx, cy); return; }
      shown += (b.percent - shown) * (1 - Math.pow(0.94, dt * 60)); var a0 = Math.PI * 0.75, span = Math.PI * 1.5;
      g.lineCap = "round"; g.lineWidth = 10; g.strokeStyle = "rgba(124,196,255,.1)"; g.beginPath(); g.arc(cx, cy, R, a0, a0 + span); g.stroke();
      var gr = g.createLinearGradient(cx - R, cy, cx + R, cy), low = b.percent < 20; gr.addColorStop(0, low ? "#ff6b70" : "#2dd4bf"); gr.addColorStop(1, low ? "#f5b14c" : "#7cc4ff");
      g.strokeStyle = gr; g.shadowColor = low ? "#ff6b70" : "#2dd4bf"; g.shadowBlur = 12; g.beginPath(); g.arc(cx, cy, R, a0, a0 + span * shown / 100); g.stroke(); g.shadowBlur = 0;
      if (b.limit) { var la = a0 + span * b.limit / 100; g.strokeStyle = "#edf3ff"; g.lineWidth = 2; g.beginPath(); g.moveTo(cx + Math.cos(la) * (R - 9), cy + Math.sin(la) * (R - 9)); g.lineTo(cx + Math.cos(la) * (R + 9), cy + Math.sin(la) * (R + 9)); g.stroke(); }
      if (/Charging/.test(b.status)) { var u = (t / 1200) % 1, pa = a0 + span * shown / 100 * u; g.fillStyle = "#edf3ff"; g.beginPath(); g.arc(cx + Math.cos(pa) * R, cy + Math.sin(pa) * R, 3, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = "#edf3ff"; g.textAlign = "center"; g.font = "200 40px Inter, system-ui"; g.fillText(Math.round(shown) + "%", cx, cy + 10);
      g.font = "400 11px Inter, system-ui"; g.fillStyle = "rgba(214,226,246,.6)"; g.fillText(b.status.toUpperCase() + (b.limit ? " · LIMIT " + b.limit + "%" : ""), cx, cy + 32);
    }
    function drawSpark() {
      var f = fit(spark), g = f.g, W = f.W, H = f.H; g.clearRect(0, 0, W, H); if (watts.length < 2) return;
      var max = Math.max.apply(null, watts.concat([1])) * 1.2, step = W / 59;
      var path = function () { g.beginPath(); watts.forEach(function (w, i) { var x = W - (watts.length - 1 - i) * step, y = H - 4 - (H - 8) * w / max; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); };
      path(); g.lineTo(W, H); g.lineTo(W - (watts.length - 1) * step, H); g.closePath(); var gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, "rgba(124,196,255,.3)"); gr.addColorStop(1, "rgba(124,196,255,0)"); g.fillStyle = gr; g.fill();
      path(); g.strokeStyle = "#7cc4ff"; g.lineWidth = 2; g.stroke();
      g.fillStyle = "rgba(214,226,246,.6)"; g.font = "400 10.5px Inter, system-ui"; g.textAlign = "left"; g.fillText("DRAW · " + watts[watts.length - 1] + " W", 4, 12);
    }
    var last = 0, dt = 1 / 60; // eased by the clock: the same speed at 60, 120 or 144 Hz
    var still = !!(window.__purserMotion && window.__purserMotion.reduced()) || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches); // reduced motion: a still picture, redrawn once a second
    function frame(t) { if (box.isConnected) seen = true; else if (seen) return; if (still) { dt = 1; drawRing(0); window.setTimeout(function () { requestAnimationFrame(frame); }, 1000); return; } dt = last ? Math.min(0.1, (t - last) / 1000) : 1 / 60; last = t; drawRing(t); requestAnimationFrame(frame); }
    function paint(first) {
      var d = data, blocked = d.usb.filter(function (u) { return u.policy !== "allow"; }), risky = d.usb.filter(function (u) { return u.risk; }), b = d.power.batteries[0];
      var tile = function (k2, v, lv, s) { return h("div", { cls: "nt-tile " + (lv || "") }, h("span", { text: k2 }), h("b", { text: String(v) }), h("em", { text: s })); };
      tiles.textContent = "";
      [tile("USB devices", d.usb.length, "", "seen by USBGuard"), tile("Blocked", blocked.length, blocked.length ? "bad" : "ok", blocked.length ? "not enrolled" : "none"), tile("Risky", risky.length, risky.length ? "bad" : "ok", risky.length ? risky[0].kinds.join(", ") : "none"),
        tile("Battery", b ? b.percent + "%" : "—", b && b.percent < 20 ? "bad" : "", b ? (b.wear !== null ? b.wear + "% worn" : "") + (b.cycles !== null ? " · " + b.cycles + " cycles" : "") : "on mains"), tile("Boot", d.boot.totalMs ? (d.boot.totalMs / 1000).toFixed(1) + " s" : "—", "", "firmware to desktop")].forEach(function (x) { tiles.appendChild(x); });
      note.textContent = (d.sample ? "Sample machine. " : "") + (d.usbNote || "");
      usb.textContent = ""; d.usb.forEach(function (u) {
        usb.appendChild(h("div", { cls: "dv-u " + u.policy + (u.risk ? " risk" : "") }, h("i", null, k.icon(GLYPH[["security key", "keyboard", "storage", "camera", "network", "mouse", "hub"].filter(function (x) { return u.kinds.indexOf(x) >= 0; })[0] || u.kinds[0]] || "u_dev")), h("div", null, h("b", { text: u.name }), h("span", { text: u.id + " · port " + (u.port || "—") + " · " + (u.kinds.join(", ") || "—") + (u.hotplug ? " · plugged in" : "") }), u.risk ? h("em", { text: u.risk }) : null), h("s", { text: u.policy })));
      });
      bat.textContent = ""; if (b) [["Wear", b.wear, "%", 100], ["Cycles", b.cycles, "", 1000], ["Charge limit", b.limit, "%", 100]].forEach(function (r) { if (r[1] === null) return; var s = h("s"); bat.appendChild(h("div", { cls: "dv-meter" }, h("span", { text: r[0] }), h("i", null, s), h("b", { text: r[1] + r[2] }))); grow(s, "width", Math.min(100, 100 * r[1] / r[3]) + "%"); });
      if (b && b.watts !== null) { if (!watts.length) watts.push(b.watts); watts.push(b.watts); if (watts.length > 60) watts.shift(); } drawSpark();
      if (!first) return;
      phases.textContent = ""; var tot = d.boot.phases.reduce(function (a, p) { return a + p.ms; }, 0) || 1;
      d.boot.phases.forEach(function (p) { var s = h("div", { cls: "dv-ph", title: p.phase + " " + (p.ms / 1000).toFixed(1) + " s" }, h("span", { text: p.phase }), h("b", { text: (p.ms / 1000).toFixed(1) + " s" })); s.style.background = PH[p.phase] || "#7cc4ff"; phases.appendChild(s); grow(s, "width", (100 * p.ms / tot) + "%"); });
      blame.textContent = ""; var max = d.boot.blame.length ? d.boot.blame[0].ms : 1;
      d.boot.blame.slice(0, 14).forEach(function (x, i) { var s = h("s"); blame.appendChild(h("div", { cls: "dv-bl" }, h("span", { text: x.unit }), h("i", null, s), h("b", { text: x.ms >= 1000 ? (x.ms / 1000).toFixed(2) + " s" : x.ms + " ms" }))); s.style.transitionDelay = (i * 40) + "ms"; grow(s, "width", (100 * x.ms / max) + "%"); });
    }
    var load = function (first) { if (seen && !box.isConnected) return clearInterval(timer); k.call("devices.read", {}, function (r) { if (r && r.ok) { data = r.data; paint(first === true); } }); };
    var timer = setInterval(load, 5000); load(true); requestAnimationFrame(frame);
  }
  window.PurserDevices = { mount: mount };
})();
