// Purser Meet: the camera and the microphone at a glance (off unless a meeting runs), the devices, which program holds
// the camera right now, and starting a meeting in its own browser profile. Reads every two seconds on screen.
/* global window */
"use strict";
(function () {
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, seen = false;
    var hw = h("div", { cls: "mt-hw" }), users = h("div", { cls: "mt-users" }), devs = h("div", { cls: "mt-devs" }), url = h("input", { type: "text", cls: "jr-in", placeholder: "https://meet.jit.si/… or a Google Meet, Teams, Zoom or Whereby link", "aria-label": "Meeting link" }), msg = h("p", { cls: "faint" }), live = h("div", { cls: "mt-live" });
    box.appendChild(h("div", { cls: "mt" }, h("section", { cls: "sc-hero mt-hero" }, hw, live), h("div", { cls: "sk-grid" },
      h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "START A MEETING" }), h("p", { cls: "faint", text: "The link opens in a separate Purser Browser profile: no history, cookie or login shared with your everyday browsing, and only the extensions Purser lists. Camera and microphone turn on for it, and off again for every app when its window closes." }), h("div", { cls: "mt-start" }, url, ui("pick", "Start meeting", function () { call("meet.start", { url: url.value }, function (r) { msg.textContent = r && r.ok ? "" : (r && r.message) || "Refused"; load(); }); }, { cls: "sc-run" })), msg),
      h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "WHO HOLDS THE CAMERA" }), users, h("div", { cls: "sc-h", style: "margin-top:16px", text: "DEVICES" }), devs))));
    function sw(name, on) { return h("div", { cls: "mt-sw " + (on ? "on" : "off") }, h("i"), h("div", null, h("span", { text: name }), h("b", { text: on ? "ON" : "OFF" }))); }
    function load() {
      if (box.isConnected) seen = true; else if (seen) return window.clearInterval(timer);
      call("meet.state", {}, function (r) {
        if (!r || !r.ok) return; var d = r.data;
        hw.textContent = ""; hw.appendChild(sw("Camera", d.camera)); hw.appendChild(sw("Microphone", d.microphone));
        live.textContent = ""; live.appendChild(h("b", { text: d.meeting ? "In a meeting" : "No meeting" })); live.appendChild(h("span", { text: d.meeting ? d.meeting.url + " · since " + d.meeting.since.slice(11, 16) + " UTC" : "Camera and microphone stay off for every app." + (d.sample ? " Sample machine." : "") }));
        if (d.camera || d.microphone) live.appendChild(ui("pick", "Turn both off now", function () { call("meet.lock", {}, load); }, { cls: "sc-ghost" }));
        users.textContent = ""; if (!d.users.length) users.appendChild(h("p", { cls: "faint", text: "Nothing has the camera open." }));
        d.users.forEach(function (u) { users.appendChild(h("div", { cls: "mt-user" }, h("i"), h("b", { text: u.name }), h("span", { cls: "mono faint", text: "pid " + u.pid + " · " + u.device }))); });
        devs.textContent = ""; d.devices.cameras.forEach(function (c) { devs.appendChild(h("div", { cls: "mt-dev" }, h("span", { text: "Camera" }), h("b", { text: c }))); }); d.devices.microphones.forEach(function (c) { devs.appendChild(h("div", { cls: "mt-dev" }, h("span", { text: "Microphone" }), h("b", { text: c }))); });
      });
    }
    var timer = window.setInterval(load, 2000); load();
  }
  window.PurserMeet = { mount: mount };
})();
