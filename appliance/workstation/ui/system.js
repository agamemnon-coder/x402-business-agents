// Purser Settings for the whole machine (ROADMAP P1 206 to 225): Wi-Fi, Bluetooth, Display, Sound, Power, Keyboard
// and language, Users and sign-in, Privacy and lock, Updates, Apps and About, at #settings/<page>. Each page reads the
// machine now (system.read, src/systemSettings.ts) and changes it only through a registry action: every button is
// ctl("<control>", "<action>"), and test/purser-os-ws-settings2.test.ts holds each pair to CONTROLS. A radio on and
// Lockdown Mode off go through the gate (PIN and key on the secure screen); the microphone is turned on only by Meet.
// What a page does not change itself opens GNOME's exact panel ("Advanced system settings"). Settings (desk.js) lists
// these pages in its sidebar and hands each page its kit: the head, sections of rows, the switch, the Danger zone's red
// button. DOM by createElement and textContent only; nothing becomes HTML.
/* global window, document */
"use strict";
(function () {
  var PAGES = [
    ["wifi", "Wi-Fi", "Networks near you, saved networks, the radio", ["M5 12.5a10 10 0 0 1 14 0", "M8.5 16a5 5 0 0 1 7 0", "M2 9a15 15 0 0 1 20 0", "M12 19.5h.01"]],
    ["bluetooth", "Bluetooth", "Paired devices, battery levels, the radio", ["M7 7l10 10-5 5V2l5 5L7 17"]],
    ["display", "Display", "Day and night, refresh rate, scale", ["M3 4h18v12H3z", "M8 20h8", "M12 16v4"]],
    ["sound", "Sound", "Volume, output, the microphone", ["M11 5 6 9H2v6h4l5 4z", "M15.5 8.5a5 5 0 0 1 0 7", "M19 5a10 10 0 0 1 0 14"]],
    ["power", "Power and battery", "Power profile, battery, time left", ["M13 2 3 14h9l-1 8 10-12h-9z"]],
    ["keyboard", "Keyboard and language", "Layouts, language, clock, every shortcut", ["M3 7h18v10H3z", "M7 11h.01", "M11 11h.01", "M15 11h.01", "M8 14h8"]],
    ["users", "Users and sign-in", "Fingerprints, the Purser Key, password", ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4 21a8 8 0 0 1 16 0"]],
    ["signin", "Users and sign-in", "Fingerprints, login keys, the gate's PIN and key", ["M12 3a5 5 0 0 0-5 5v3", "M17 11V8a5 5 0 0 0-3-4.6", "M9 13v3a3 3 0 0 0 6 0v-1", "M12 11v5", "M5 20c1.5-1 2-2.5 2-4.5", "M19 16c0 2-1 4-3 5"]],
    ["yourkey", "Your key", "What your security key opens, a spare, a lost key", ["M7.5 21a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z", "M10.7 13.3 20 4", "M16 8l3 3"]],
    ["privacy", "Privacy and lock", "Lock timers, what policy locks, Lockdown", ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"]],
    ["updates", "Updates", "The signed image: booted, staged, rollback", ["M21 12a9 9 0 1 1-3-6.7L21 8", "M21 3v5h-5"]],
    ["apps", "Apps", "Flathub's verified apps, installed apps", ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"]],
    ["about", "About this machine", "Purser OS version, image digest, signature, hardware", ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 16v-4", "M12 8h.01"]],
  ];
  var BY = Object.create(null);
  PAGES.forEach(function (p) { BY[p[0]] = p; });
  function has(page) { return typeof page === "string" && Object.prototype.hasOwnProperty.call(BY, page); }
  var NS = "http://www.w3.org/2000/svg";
  function glyph(paths) { var g = document.createElementNS(NS, "svg"); g.setAttribute("viewBox", "0 0 24 24"); g.setAttribute("class", "i"); g.setAttribute("aria-hidden", "true"); paths.forEach(function (d) { var p = document.createElementNS(NS, "path"); p.setAttribute("d", d); g.appendChild(p); }); return g; }

  /** A control: the registry action's button (absent when the role may not take it), marked with its control id. */
  function ctl(k, id, action, run, o) { var b = k.act(action, run, o); if (b) b.setAttribute("data-control", id); return b; }
  function panel(k, id, name, label) { return ctl(k, id, "call.system.panel", function () { k.call("system.panel", { panel: name }); }, { label: label }); }
  function known(v, f) { return v === null || v === undefined ? "not known" : f ? f(v) : String(v); }

  /** A page for Settings' sidebar: its name, a line on what it holds, its glyph. */
  function info(page) { var p = BY[page]; return p ? { id: p[0], title: p[1], desc: p[2], glyph: glyph(p[3]) } : null; }
  /** The way to GNOME Settings for everything these pages do not change (a row on Settings' Advanced page). */
  function advanced(k) { return panel(k, "system.advanced", "all", "Open GNOME Settings"); }

  /** One page: read now, drawn from the answer; each change answers with the page read again. */
  function view(page, k) {
    var h = k.h, p = BY[page], body = h("div", { cls: "stack st-body" });
    var box = h("div", { cls: "stack sys", "data-page": page }, k.head(p[1], LEDE[page]), body);
    var draw = function (d) { body.textContent = ""; DRAW[page](d, body, k, set, reload); };
    var reload = function () { k.call("system.read", { page: page }, function (r) { if (r && r.ok) draw(r.data); else { body.textContent = ""; body.appendChild(k.fail(r || {})); } }); };
    var set = function (b) { k.call("system.set", b, function (r) { if (r && r.ok && r.data) draw(r.data); }); };
    reload();
    return Promise.resolve(box);
  }

  var LEDE = {
    wifi: "NetworkManager's last scan and this machine's saved networks. A new or hidden network is joined in GNOME's Wi-Fi panel; open networks are marked.",
    bluetooth: "The paired devices and their battery. Pairing a new device happens in GNOME's Bluetooth panel while you watch; this machine is never made discoverable from here.",
    display: "Mutter's own state for the laptop's panel. A rate or scale is applied only when the panel is the one screen; with more attached, arrange them in GNOME's Displays panel.",
    sound: "The default output and input from PipeWire. The microphone can be muted here; Meet turns it on when a meeting starts.",
    power: "What the battery says now, and how hard the laptop works. Its health, its charge limit and how long it lasts are in Devices.",
    keyboard: "The system language and keymap (localectl), your input sources and the clock.",
    users: "How you sign in: the password, your Purser Key, your fingerprints (fprintd).",
    signin: "How you sign in, read now: your fingers (fprintd), your login keys (pam_u2f) and the gate's PIN and key. Removing goes through the gate, which only removes. A login key is set up on the page Your key; a finger in a terminal.",
    yourkey: "What your security key does on this laptop, read just now.",
    privacy: "The screen lock as GNOME has it now, and which settings Purser OS locks, with the reason.",
    updates: "bootc's own status: the image booted now, the one staged for the next restart and the one to roll back to.",
    apps: "Apps come from Flathub's verified subset only; installed apps and where each came from.",
    about: "This machine as it reports itself. The serial number is never read here.",
  };

  function card(h, title, right) { var c = h("div", { cls: "card stack" }, h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: title }), right || null)); return c; }
  function radioRow(k, d, radio, name, reload) {
    var h = k.h, r = d.radio, off = function () { k.call("radios.off", { radio: radio }, reload); }, on = function () { k.call("radios.on", { radio: radio }, reload); };
    if (!r) return h("p", { cls: "faint", text: "The radio could not be read (rfkill)." });
    if (!r.present) return h("p", { cls: "faint", text: "No " + name + " radio on this machine." });
    if (r.hardBlocked) return h("p", { cls: "muted", text: name + " is off by the hardware switch." });
    return h("div", { cls: "row between" }, k.pill(r.on ? "ok" : "off", r.on ? name + " on" : name + " off"),
      r.on ? (radio === "wlan" ? ctl(k, "wifi.off", "call.radios.off", off, { label: "Turn off" }) : ctl(k, "bluetooth.off", "call.radios.off", off, { label: "Turn off" }))
        : radio === "wlan" ? ctl(k, "wifi.on", "call.radios.on", on, { label: "Turn on" }) : ctl(k, "bluetooth.on", "call.radios.on", on, { label: "Turn on" }));
  }
  var SIGNIN_RULE = [
    "A fingerprint unlocks the screen only. It never approves money, never confirms an outward action and never opens the gate.",
    "There is no face unlock on this machine.",
    "With a key enrolled, login and the lock screen need your password and a touch of the key. The last key cannot be removed here: without it the password alone would sign in.",
  ];
  function bars(n) { return n >= 75 ? "▂▄▆█" : n >= 50 ? "▂▄▆_" : n >= 25 ? "▂▄__" : "▂___"; }

  // Day and night (src/dayNight.ts): who decides, the two times, and the look right now.
  function dayNight(k, n, set) {
    var h = k.h;
    if (!n) return k.section("Day and night", [k.row("Light by day, dark by night", "The setting could not be read.", k.pill("off", "not known"))]);
    var by = h("select", { "aria-label": "Who decides day and night" }, [["sun", n.city ? "The sun in " + n.city : "The sun"], ["clock", "The clock"], ["off", "I choose myself"]].map(function (o) { return h("option", { value: o[0], text: o[1], selected: o[0] === n.mode ? "selected" : null }); }));
    // Typed as 24-hour text: an <input type="time"> follows the browser's language and showed "04:28 PM" beside "16:28".
    var at = function (v, label) { return h("input", { type: "text", cls: "ds-hhmm", value: v, inputmode: "numeric", maxlength: "5", size: "5", pattern: "([01][0-9]|2[0-3]):[0-5][0-9]", placeholder: "07:00", title: "24-hour time, like 07:00 or 19:30", "aria-label": label }); };
    var day = at(n.day, "Day starts, 24-hour time"), night = at(n.night, "Night starts, 24-hour time");
    var times = h("div", { cls: "row" }, h("span", { cls: "muted", text: "Day from" }), day, h("span", { cls: "muted", text: "Night from" }), night);
    function show() { times.hidden = by.value !== "clock"; }
    by.addEventListener("change", show); show();
    var next = n.next ? new Date(n.next).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "";
    var says = n.mode === "off" ? "The look stays as you set it." : (n.mode === "sun" && !n.city ? "Your time zone names no city, so the two times on the clock count. " : "") + (next ? (n.phase === "day" ? "Night" : "Day") + " starts at " + next + "." : "No change in the next two days.");
    var look = h("div", { cls: "row" }, [["day", "Day"], ["night", "Night"]].map(function (o) { return ctl(k, "display.look", "call.system.set", function () { set({ control: "display.look", look: o[0] }); }, { label: o[1], primary: n.look === o[0] }); }));
    return k.section("Day and night", [
      k.row("Light by day, dark by night", says + " The city is your time zone's own; no location is asked for. The lock screen is always dark.", h("div", { cls: "row" }, by, times, ctl(k, "display.day_night", "call.system.set", function () { set({ control: "display.day_night", mode: by.value, day: day.value, night: night.value }); }, { label: "Save" }))),
      k.row("The look now", n.mode === "off" ? "Stays until you change it." : "What you choose here stays until the next change.", n.look === null ? k.pill("off", "not known") : look)]);
  }

  var DRAW = {
    wifi: function (d, body, k, set, reload) {
      var h = k.h;
      body.appendChild(card(h, "Wi-Fi", panel(k, "wifi.panel", "wifi", "Other network…")));
      body.lastChild.appendChild(radioRow(k, d, "wlan", "Wi-Fi", reload));
      var saved = d.saved || [], t = h("table", null, h("tr", null, h("th", { text: "Network" }), h("th", { text: "Security" }), h("th", { text: "Signal" }), h("th", { text: "" })));
      if (!d.networks) body.appendChild(h("div", { cls: "card low muted", text: "The networks around you could not be read (nmcli)." }));
      else {
        d.networks.forEach(function (n) {
          var s = saved.filter(function (x) { return x.name === n.ssid; })[0], here = !n.inUse && d.networks.some(function (y) { return y.inUse && y.ssid === n.ssid; });
          if (here) return; // another access point of the network in use: one row per network
          t.appendChild(h("tr", null, h("td", null, h("b", { text: n.ssid })), h("td", null, n.open ? h("span", { cls: "tag warn", text: "open: readable by anyone" }) : h("span", { cls: "muted", text: n.security })), h("td", { cls: "mono", text: bars(n.signal) + " " + n.signal + "%" }),
            h("td", null, n.inUse ? (s ? ctl(k, "wifi.disconnect", "call.system.set", function () { set({ control: "wifi.disconnect", uuid: s.uuid }); }, { label: "Disconnect" }) : k.pill("ok", "connected"))
              : s ? ctl(k, "wifi.connect", "call.system.set", function () { set({ control: "wifi.connect", uuid: s.uuid }); }, { label: "Connect" }) : h("span", { cls: "faint", text: "not saved" }))));
        });
        body.appendChild(h("div", { cls: "card" }, h("h2", { text: "Networks near you" }), t));
      }
      var sv = h("ul", { cls: "plain stack" });
      (d.saved || []).forEach(function (x) { sv.appendChild(h("li", { cls: "row between" }, h("span", null, h("b", { text: x.name }), h("span", { cls: "faint", text: x.active ? "  · connected" : x.autoconnect ? "  · joins by itself" : "  · joins when you ask" })), ctl(k, "wifi.forget", "call.system.set", function () { set({ control: "wifi.forget", uuid: x.uuid }); }, { label: "Forget" }))); });
      body.appendChild(h("div", { cls: "card stack" }, h("h2", { style: "margin:0", text: "Saved networks" }), d.saved === null ? h("p", { cls: "faint", text: "Not known." }) : d.saved.length ? sv : h("p", { cls: "faint", text: "None saved." })));
    },
    bluetooth: function (d, body, k, set, reload) {
      var h = k.h, c = card(h, "Bluetooth", panel(k, "bluetooth.panel", "bluetooth", "Pair a new device…"));
      c.appendChild(radioRow(k, d, "bluetooth", "Bluetooth", reload));
      if (d.controller && d.controller.present) c.appendChild(k.kv([["Name", known(d.controller.name)], ["Discoverable", d.controller.discoverable ? "yes" : "no", d.controller.discoverable ? "warn" : "ok"]]));
      if (d.controller && d.controller.discoverable) c.appendChild(h("div", { cls: "row" }, ctl(k, "bluetooth.hide", "call.system.set", function () { set({ control: "bluetooth.discoverable", on: false }); }, { label: "Stop being discoverable" })));
      body.appendChild(c);
      var t = h("table", null, h("tr", null, h("th", { text: "Device" }), h("th", { text: "State" }), h("th", { text: "Battery" }), h("th", { text: "" })));
      (d.devices || []).forEach(function (x) {
        t.appendChild(h("tr", null, h("td", null, h("b", { text: x.name || x.mac }), h("div", { cls: "mono faint", text: x.mac })), h("td", null, k.pill(x.connected ? "ok" : "off", x.connected ? "connected" : "paired")), h("td", { cls: "mono", text: x.battery === null ? "—" : x.battery + "%" }),
          h("td", null, h("div", { cls: "row" }, x.connected ? ctl(k, "bluetooth.disconnect", "call.system.set", function () { set({ control: "bluetooth.disconnect", mac: x.mac }); }, { label: "Disconnect" }) : ctl(k, "bluetooth.connect", "call.system.set", function () { set({ control: "bluetooth.connect", mac: x.mac }); }, { label: "Connect" }),
            ctl(k, "bluetooth.remove", "call.system.set", function () { set({ control: "bluetooth.remove", mac: x.mac }); }, { label: "Remove" })))));
      });
      body.appendChild(h("div", { cls: "card" }, h("h2", { text: "Paired devices" }), d.devices === null ? h("p", { cls: "faint", text: "Not known (bluetoothctl)." }) : d.devices.length ? t : h("p", { cls: "faint", text: "None paired." })));
    },
    display: function (d, body, k, set) {
      var h = k.h, st = d.state, c = card(h, "Laptop panel", panel(k, "display.panel", "display", "Arrange screens…"));
      if (!st) c.appendChild(h("p", { cls: "faint", text: "Mutter's display state could not be read." }));
      else if (st.monitors.length !== 1 || st.logical.length !== 1) c.appendChild(h("p", { cls: "muted", text: st.monitors.length + " screens are attached: arrange them in GNOME's Displays panel. Purser changes the laptop's panel only when it is the one screen." }));
      else {
        var m = st.monitors[0], cur = m.current, lm = st.logical[0];
        c.appendChild(k.kv([["Screen", m.name + " (" + m.connector + ")"], ["Resolution", cur ? cur.width + " × " + cur.height : "not known"], ["Refresh rate", cur ? cur.refresh + " Hz" + (cur.vrr ? " (variable)" : "") : "not known"], ["Scale", Math.round(lm.scale * 100) + "%"]]));
        if (cur && m.builtin) {
          var same = m.modes.filter(function (x) { return x.width === cur.width && x.height === cur.height; });
          var rate = h("select", { "aria-label": "Refresh rate" }, same.map(function (x) { return h("option", { value: x.id, text: x.refresh + " Hz", selected: x.id === cur.id ? "selected" : null }); }));
          var scale = h("select", { "aria-label": "Scale" }, cur.scales.filter(function (s) { return !st.layoutPhysical || s % 1 === 0; }).map(function (s) { return h("option", { value: String(s), text: Math.round(s * 100) + "%", selected: Math.abs(s - lm.scale) < 0.001 ? "selected" : null }); }));
          c.appendChild(h("div", { cls: "row" }, h("span", { cls: "muted", text: "Rate" }), rate, h("span", { cls: "muted", text: "Scale" }), scale, ctl(k, "display.apply", "call.system.set", function () { set({ control: "display.apply", connector: m.connector, mode: rate.value, scale: Number(scale.value) }); }, { label: "Apply", primary: true })));
        }
      }
      body.appendChild(c);
      body.appendChild(dayNight(k, d.dayNight, set));
      body.appendChild(k.section("Comfort", [
        k.row("Night Light", "Warmer colours in the evening" + (d.nightTemperature ? " (" + d.nightTemperature + " K)" : "") + ". The schedule is set in GNOME's Displays panel.",
          d.nightLight === null ? k.pill("off", "not known") : k.toggle(ctl(k, "display.night_light", "call.system.set", function () { set({ control: "display.night_light", on: !d.nightLight }); }, { label: "" }), d.nightLight, "Night Light")),
        k.row("Text size", "Set in GNOME's Accessibility panel.", h("span", { cls: "mono st-val", text: known(d.textScale, function (v) { return Math.round(v * 100) + "%"; }) }))]));
    },
    sound: function (d, body, k, set) {
      var h = k.h, o = d.output, c = card(h, "Output", panel(k, "sound.panel", "sound", "Balance and per-app volume…"));
      if (!o) c.appendChild(h("p", { cls: "faint", text: "The output could not be read (wpctl)." }));
      else {
        c.appendChild(h("div", { cls: "sys-meter", role: "meter", "aria-valuenow": String(o.volume), "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": "Volume" }, h("span", { style: "width:" + Math.min(100, o.volume) + "%" })));
        c.appendChild(h("div", { cls: "row" }, h("b", { text: o.volume + "%" + (o.muted ? " · muted" : "") }),
          ctl(k, "sound.volume", "call.system.set", function () { set({ control: "sound.volume", level: Math.max(0, o.volume - 10) }); }, { label: "− 10" }),
          ctl(k, "sound.volume", "call.system.set", function () { set({ control: "sound.volume", level: Math.min(100, o.volume + 10) }); }, { label: "+ 10" }),
          ctl(k, "sound.mute", "call.system.set", function () { set({ control: "sound.mute", muted: !o.muted }); }, { label: o.muted ? "Unmute" : "Mute" })));
      }
      if (d.outputs && d.outputs.length) {
        var sel = h("select", { "aria-label": "Output" }, d.outputs.map(function (x) { return h("option", { value: x.name, text: x.description, selected: x.name === d.defaultOutput ? "selected" : null }); }));
        c.appendChild(h("div", { cls: "row" }, h("span", { cls: "muted", text: "Plays on" }), sel, ctl(k, "sound.output", "call.system.set", function () { set({ control: "sound.output", name: sel.value }); }, { label: "Use" })));
      }
      body.appendChild(c);
      var i = d.input, mc = card(h, "Microphone", i ? k.pill(i.muted ? "ok" : "warn", i.muted ? "muted" : "on") : null);
      mc.appendChild(i === null ? h("p", { cls: "faint", text: "The microphone could not be read." }) : i.muted ? h("p", { cls: "muted", style: "margin:0", text: "Muted. Meet turns the microphone on when a meeting starts, and off again when it ends." }) : h("div", { cls: "row" }, ctl(k, "mic.mute", "call.system.set", function () { set({ control: "mic.mute", muted: true }); }, { label: "Mute the microphone", primary: true })));
      body.appendChild(mc);
    },
    power: function (d, body, k, set) {
      var h = k.h, b = d.battery, c = card(h, "Battery", panel(k, "power.panel", "power", "Lid and idle times…"));
      c.appendChild(!b ? h("p", { cls: "faint", text: "UPower could not be read." }) : !b.present ? h("p", { cls: "faint", text: "No battery: on mains power." }) : k.kv([["Charge", known(b.percent, function (v) { return v + "%"; }), b.percent !== null && b.percent < 20 ? "warn" : ""], ["Now", { discharging: "running on the battery", charging: "charging", "fully-charged": "full", "pending-charge": "plugged in, held at its limit", "pending-discharge": "on the battery soon", empty: "empty" }[b.state] || b.state], ["Time left", known(b.timeLeft)]]));
      body.appendChild(c);
      var pc = card(h, "Power profile", d.profiles ? k.pill("info", d.profiles.active) : null), row = h("div", { cls: "row" });
      if (!d.profiles) pc.appendChild(h("p", { cls: "faint", text: "power-profiles-daemon could not be read." }));
      else d.profiles.profiles.forEach(function (p) { row.appendChild(ctl(k, "power.profile", "call.system.set", function () { set({ control: "power.profile", profile: p }); }, { label: { performance: "Performance", balanced: "Balanced", "power-saver": "Power saver" }[p], primary: p === d.profiles.active })); });
      pc.appendChild(row);
      body.appendChild(pc);
    },
    keyboard: function (d, body, k, set) {
      var h = k.h, l = d.locale, c = card(h, "Language and keyboard", h("div", { cls: "row" }, panel(k, "region.panel", "region", "Language and formats…"), panel(k, "keyboard.panel", "keyboard", "Layouts and shortcuts…")));
      c.appendChild(k.kv([["Language", l ? known(l.lang) : "not known"], ["Console keymap", l ? known(l.keymap) : "not known"], ["Layout", l ? known(l.layout) : "not known"], ["Input sources", d.sources ? d.sources.map(function (x) { return x.id; }).join(", ") || "none" : "not known"]]));
      body.appendChild(c);
      body.appendChild(k.section("Clock", [
        k.row("24-hour clock", d.clock === null ? "Not known." : d.clock === "24h" ? "The top bar shows 14:08." : "The top bar shows 2:08 PM.",
          d.clock === null ? k.pill("off", "not known") : k.toggle(ctl(k, "keyboard.clock", "call.system.set", function () { set({ control: "keyboard.clock", format: d.clock === "24h" ? "12h" : "24h" }); }, { label: "" }), d.clock === "24h", "24-hour clock")),
        k.row("Date, time and time zone", "In GNOME's Date and Time panel.", panel(k, "datetime.panel", "datetime", "Open"))]));
      // Every shortcut (src/shortcuts.ts, as /api/actions sent it; not read from the machine): Super+/ opens this page from
      // anywhere; ? or Ctrl+/ shows the same list in any Purser app.
      if (k.shortcuts) body.appendChild(h("div", { cls: "card stack", "data-card": "shortcuts" }, h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: "Keyboard shortcuts" }), h("span", { cls: "faint", text: "Super+/ anywhere · ? in any Purser app" })), k.shortcuts()));
    },
    users: function (d, body, k, set) {
      var h = k.h, f = d.fingerprints, c = card(h, "Fingerprints", panel(k, "users.panel", "users", "Enrol a fingerprint…"));
      c.appendChild(h("p", { cls: "muted", style: "margin:0", text: "Enrolling happens in GNOME's Users panel, where fprintd asks you to confirm. Removing is one press." }));
      c.appendChild(!f ? h("p", { cls: "faint", text: "fprintd could not be read." }) : !f.reader ? h("p", { cls: "faint", text: "No fingerprint reader found." }) : k.kv([["Reader", f.reader], ["Enrolled", f.fingers.length ? f.fingers.join(", ") : "none"]]));
      if (f && f.fingers.length) c.appendChild(h("div", { cls: "row" }, ctl(k, "users.fingerprints_delete", "call.system.set", function () { set({ control: "users.fingerprints_delete" }); }, { label: "Remove my fingerprints" })));
      body.appendChild(c);
      body.appendChild(h("div", { cls: "card stack" }, h("h2", { style: "margin:0", text: "Purser Key and password" }),
        h("p", { cls: "muted", style: "margin:0", text: "Signed in as " + d.user + ". Your Purser Key unlocks the session and confirms what goes outside; its state is in Devices. The password is changed in GNOME's Users panel." }),
        h("div", { cls: "row" }, ctl(k, "users.key", "call.key.enrol", function () { k.call("key.enrol", { "for": "unlock" }); }, { label: "Enrol a key for sign-in" }), k.ui("nav", "The Purser Key in Devices", function () { k.go("devices", "key"); }))));
    },
    signin: function (d, body, k, set, reload) {
      var h = k.h, f = d.fingerprints, ks = d.keys, op = d.operator;
      var remove = function (what) { k.call("signin.remove", what, reload); };
      body.appendChild(h("div", { cls: "card stack", "data-signin": "rule" }, h("h2", { style: "margin:0", text: "The rule" }),
        h("ul", { cls: "plain stack" }, SIGNIN_RULE.map(function (t) { return h("li", { cls: "muted", text: t }); }))));
      var fc = card(h, "Fingerprints", f && f.reader ? k.pill(f.fingers.length ? "ok" : "off", f.fingers.length ? f.fingers.length + " enrolled" : "none enrolled") : null);
      fc.appendChild(h("div", { cls: "row" }, panel(k, "users.panel", "users", "Enrol a fingerprint…")));
      fc.appendChild(!f ? h("p", { cls: "faint", text: "fprintd could not be read." }) : !f.reader ? h("p", { cls: "faint", text: "No fingerprint reader found." }) : k.kv([["Reader", f.reader], ["Fingers", f.fingers.length ? f.fingers.join(", ") : "none"]]));
      var cmd = "fprintd-enroll", copy = k.ui("pick", "Copy", function () { var nav = window.navigator; if (nav && nav.clipboard) nav.clipboard.writeText(cmd).then(function () { copy.textContent = "Copied"; }, function () {}); }, { "aria-label": "Copy the command" });
      fc.appendChild(h("div", { cls: "row" }, h("span", { cls: "muted", text: "Enrol in a terminal:" }), h("code", { cls: "mono", text: cmd }), copy));
      fc.appendChild(h("div", { cls: "row" }, f && f.reader ? ctl(k, "signin.enrol_finger", "call.terminal.open", function () { k.call("terminal.open", { run: "fprintd-enroll" }); }, { label: "Enrol a finger" }) : null,
        f && f.fingers.length ? ctl(k, "signin.fingerprints_remove", "call.signin.remove", function () { remove({ kind: "fingerprints" }); }, { label: "Remove fingerprints" }) : null));
      body.appendChild(fc);
      var kc = card(h, "Security keys for login and unlock", ks ? k.pill(ks.required ? "ok" : "warn", ks.required ? "password and key" : "password alone") : null);
      if (!ks) kc.appendChild(h("p", { cls: "faint", text: "The login keys could not be read (/etc/security/purser-u2f-keys)." }));
      else if (!ks.count) kc.appendChild(h("p", { cls: "muted", style: "margin:0", text: "No key enrolled: the password alone signs in. Set one up on the page Your key." }));
      else {
        var t = h("table", null, h("tr", null, h("th", { text: "Key" }), h("th", { text: "Type" }), h("th", { text: "Asks for" }), h("th", { text: "" })));
        ks.keys.forEach(function (x) {
          t.appendChild(h("tr", { "data-key": x.id }, h("td", { cls: "mono", text: x.id.slice(0, 8) + "…" + x.id.slice(-4) }), h("td", { cls: "mono", text: x.type }), h("td", { text: x.pinOrUv ? "touch and PIN" : x.presence ? "touch" : "nothing" }),
            h("td", null, ks.count > 1 ? ctl(k, "signin.key_remove", "call.signin.remove", function () { remove({ kind: "u2f", id: x.id }); }, { label: "Remove a security key" }) : h("span", { cls: "faint", text: "the last key stays" }))));
        });
        kc.appendChild(t);
        kc.appendChild(h("p", { cls: "faint", style: "margin:0;font-size:12px", text: "Each key by a short id (SHA-256 of its handle); the handle and the public key are never shown. " + (ks.count === 1 ? "Enrol a spare before you can remove this one." : "") }));
      }
      kc.appendChild(h("div", { cls: "row" }, k.ui("nav", "The Purser Key in Devices", function () { k.go("devices", "key"); })));
      body.appendChild(kc);
      var oc = card(h, "The gate's PIN and key", op ? k.pill(op.key && op.pin ? "ok" : "warn", op.key && op.pin ? "enrolled" : "not enrolled") : null);
      oc.appendChild(!op ? h("p", { cls: "faint", text: "Not known on this machine." }) : k.kv([["Operator key", op.key ? "enrolled" : "not enrolled", op.key ? "ok" : "warn"], ["Operator PIN", op.pin ? "enrolled" : "not enrolled", op.pin ? "ok" : "warn"]]));
      oc.appendChild(h("p", { cls: "faint", style: "margin:0;font-size:12px", text: "Kept by purser-gated, out of the desktop's reach. Every outward action asks for this PIN and a touch on the secure screen; the fingerprint never does. Replacing them is done on purpose from a terminal: run0 /usr/libexec/purser/purser-operator-setup." }));
      body.appendChild(oc);
    },
    yourkey: function (d, body, k) { window.PurserYourKey.draw(body, k); },
    privacy: function (d, body, k, set, reload) {
      var h = k.h;
      body.appendChild(k.lock(d));
      body.appendChild(k.section("Lockdown Mode", [k.row("Lockdown Mode", "At once: no new USB device, every radio off but the Wi-Fi in use, no new outward action. Turning it off asks for your PIN and key.",
        ctl(k, "privacy.lockdown_on", "call.lockdown.on", function () { k.call("lockdown.on", null, reload); }, { label: "Turn Lockdown Mode on", primary: true }))]));
      // Turnstone's sandbox (src/turnstone.ts): stop it at once (no key); after Lockdown Mode (or root) stopped it, only the gate lets it start again.
      var ts = h("span", { text: "Reading Turnstone's sandbox…" });
      k.call("turnstone.status", null, function (r) { var x = r && r.ok ? r.data : null; ts.textContent = !x ? "Turnstone's sandbox could not be read." : (x.running ? "Running, as purser-turnstone. " : "Not running. ") + (x.stopped_by ? "Stopped by " + x.stopped_by.by + ": " + x.stopped_by.reason + ". " : "") + "It may reach " + x.hosts.length + " hosts (HTTPS only) and " + x.mcp_tools.length + " of Purser's read tools." + (x.app ? " App SHA-256 " + x.app.sha256.slice(0, 12) + "…" + (x.app.changes.length ? ", changed " + x.app.changes.length + " time(s)" : "") + "." : "") + (x.blocked_last_run ? " Its last run tried " + x.blocked_last_run.packets + " connection(s) that its sandbox blocked." : ""); });
      body.appendChild(k.section("Turnstone sandbox", [k.row("Turnstone", ts, ctl(k, "privacy.turnstone_stop", "call.turnstone.stop", function () { k.call("turnstone.stop", null, reload); }, { label: "Stop Turnstone now", primary: true }))],
        { note: "Turnstone runs as its own user: no home, no vault, no keys, no devices; only the hosts on its allowlist and Purser's read tools. Stopping needs no key; after Lockdown Mode (or root) stopped it, starting again asks for your PIN and key." }));
      // Filtered DNS through Cloudflare Gateway (src/filteredDns.ts): opt-in, off in the image; on and off ask for the PIN and key.
      var dns = h("span", { text: "Reading the resolver…" });
      var dot = h("input", { type: "text", style: "min-width:16em", placeholder: "<location>.cloudflare-gateway.com", "aria-label": "Your Gateway DNS over TLS hostname", autocomplete: "off", spellcheck: "false", maxlength: "80" });
      k.call("dns.status", null, function (r) { var x = r && r.ok ? r.data : null; dns.textContent = !x ? "The resolver's settings could not be read." : !x.known ? "A resolver file Purser did not write is in its place: not changed from here." : x.on ? "On: every lookup goes over TLS to your Gateway location (" + x.host + ")." : "Off: the image's default resolver."; });
      body.appendChild(k.section("Filtered DNS (Cloudflare Gateway)", [
        k.row("Filtered DNS", dns, ctl(k, "privacy.dns_filter_off", "call.dns.filter", function () { k.call("dns.filter", { on: false }, reload); }, { label: "Turn it off" })),
        k.row("Your DNS location", dot, ctl(k, "privacy.dns_filter_on", "call.dns.filter", function () { k.call("dns.filter", { on: true, host: dot.value }, reload); }, { label: "Turn it on", primary: true }))],
        { note: "Paste the DNS over TLS hostname of a DNS location in your own Cloudflare Zero Trust account. Every name this machine looks up then goes to Cloudflare over TLS, and your Gateway rules block malware, phishing and the like. Cloudflare sees the names you look up; set your location to log only blocks, with personal data redacted. On and off ask for your PIN and key." }));
      body.appendChild(k.section("Danger zone", [
        k.row("Turn Lockdown Mode off", "USB devices, the radios and outward actions come back. Asks for your PIN and key on the secure screen; the radios stay off until you turn each on.", k.danger(ctl(k, "privacy.lockdown_off", "call.lockdown.off", function () { k.call("lockdown.off", null, reload); }, { label: "Turn it off" }))),
        k.row("Let Turnstone start again", "After Lockdown Mode (or root) stopped it, only the gate lifts the stop: your PIN and key on the secure screen.", k.danger(ctl(k, "privacy.turnstone_resume", "call.turnstone.resume", function () { k.call("turnstone.resume", null, reload); }, { label: "Let it start again" })))], { danger: true }));
      body.appendChild(k.section("More in GNOME", [k.row("Location, files and trash", "GNOME's Privacy panel: location services, recent files, emptying the trash.", panel(k, "privacy.panel", "privacy", "Open"))]));
    },
    updates: function (d, body, k, set, reload) {
      var h = k.h, b = d.bootc, img = function (title, x, lvl) { return h("div", { cls: "card low stack" }, h("div", { cls: "row between" }, h("b", { text: title }), x ? k.pill(x.signed === "not known" || x.signed === "insecure" ? "warn" : "ok", x.signed === "insecure" ? "not verified" : x.signed === "not known" ? "signature not known" : "signature checked") : k.pill(lvl, "none")), x ? k.kv([["Version", known(x.version)], ["Digest", x.digest.slice(0, 19) + "…" + x.digest.slice(-6)], ["Built", known(x.built)]]) : null); };
      var c = card(h, "Purser OS image", k.pill(d.auto ? "ok" : "warn", d.auto ? "staged by itself every 6 h" : "automatic staging is off"));
      c.appendChild(!b ? h("p", { cls: "faint", text: "bootc could not be read." }) : h("div", { cls: "grid g3" }, img("Running now", b.booted, "bad"), img("At the next restart", b.staged, "off"), img("Rollback", b.rollback, "off")));
      c.appendChild(h("div", { cls: "row" }, ctl(k, "updates.check", "call.update.check", function () { k.call("update.check", null, reload); }, { primary: true }), ctl(k, "updates.stage", "call.update.stage", function () { k.call("update.stage", null, reload); })));
      body.appendChild(c);
      body.appendChild(k.section("Danger zone", [k.row("Roll back", "The previous image, the exact one shown under Rollback, at the next restart. Asks for your PIN and key on the secure screen.", k.danger(ctl(k, "updates.rollback", "call.update.rollback", function () { k.call("update.rollback", null, reload); })))], { danger: true }));
    },
    apps: function (d, body, k) {
      var h = k.h, c = card(h, "Where apps come from", d.verifiedOnly === null ? k.pill("off", "not known") : k.pill(d.verifiedOnly ? "ok" : "warn", d.verifiedOnly ? "Flathub: verified apps only" : "Flathub: not limited to verified"));
      c.appendChild(h("ul", { cls: "plain" }, (d.remotes || []).map(function (r) { return h("li", null, h("b", { text: r.name }), h("span", { cls: "mono faint", text: "  " + r.url + (r.subset ? "  · " + r.subset : "") })); })));
      c.appendChild(h("div", { cls: "row" }, ctl(k, "apps.software", "call.system.panel", function () { k.call("system.panel", { panel: "software" }); }, { label: "Get apps", primary: true }), panel(k, "apps.panel", "apps", "App permissions…")));
      body.appendChild(c);
      var t = h("table", null, h("tr", null, h("th", { text: "App" }), h("th", { text: "Version" }), h("th", { text: "From" })));
      (d.apps || []).forEach(function (a) { t.appendChild(h("tr", null, h("td", null, h("b", { text: a.name }), h("div", { cls: "mono faint", text: a.id })), h("td", { cls: "mono", text: a.version }), h("td", { text: a.origin }))); });
      body.appendChild(h("div", { cls: "card" }, h("h2", { text: "Installed" }), d.apps === null ? h("p", { cls: "faint", text: "Not known (flatpak)." }) : t));
    },
    about: function (d, body, k) {
      var h = k.h, b = d.bootc && d.bootc.booted, hw = d.hardware || {};
      body.appendChild(h("div", { cls: "card stack" }, h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: d.os ? d.os.name : "Purser OS" }), panel(k, "about.panel", "about", "System details…")),
        k.kv([["Version", d.os ? d.os.version : "not known"], ["Image", b ? b.ref : "not known"], ["Digest", b ? b.digest : "not known"], ["Signature", b ? (b.signed === "insecure" ? "not verified" : b.signed === "not known" ? "not known" : "checked (" + b.signed + ")") : "not known", b && b.signed !== "insecure" && b.signed !== "not known" ? "ok" : "warn"], ["Name on the network", known(d.host)]])));
      body.appendChild(h("div", { cls: "card stack" }, h("h2", { style: "margin:0", text: "Hardware" }), k.kv([["Maker", known(hw.vendor)], ["Model", known(hw.model)], ["Firmware", known(hw.firmware)], ["Processor", known(hw.cpu)], ["Memory", known(hw.memoryGb, function (v) { return v + " GB"; })]]),
        h("p", { cls: "faint", style: "margin:0;font-size:12px", text: "The serial number is not read here." })));
    },
  };

  window.PurserSystem = { has: has, info: info, advanced: advanced, view: view, pages: PAGES.map(function (p) { return p[0]; }) };
})();
