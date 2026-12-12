// Purser VPN: the connection state at a glance, each VPN and WireGuard connection with its switch, and adding a
// WireGuard file from your provider (the secure screen asks your PIN and key first; the file goes to NetworkManager).
/* global window, FileReader */
"use strict";
(function () {
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call, seen = false;
    var ipBox = h("div", { cls: "vp-ip" }, h("span", { cls: "faint", text: "Not checked yet." })), ks = h("div", { cls: "vp-ks" });
    var state = h("div", { cls: "vp-state" }), list = h("div", { cls: "vp-list" }), file = h("input", { type: "file", accept: ".conf", "aria-label": "WireGuard file" }), msg = h("p", { cls: "faint" });
    box.appendChild(h("div", { cls: "vp" }, h("section", { cls: "sc-hero vp-hero" }, state, h("div", { cls: "vp-side" }, h("div", { cls: "sc-h", text: "WHAT THE INTERNET SEES" }), ipBox, ui("pick", "Check now", function () { var check = function () { call("vpn.ip", {}, function (r) { ipBox.textContent = ""; if (r && r.ok) { ipBox.appendChild(h("b", { cls: "mono", text: r.data.ip })); ipBox.appendChild(h("span", { text: (r.data.country || "?") + (r.data.warp ? " · Cloudflare WARP" : "") + (r.data.sample ? " · sample" : "") + " · asked of cloudflare.com just now" })); } else if (r && r.code === "off") { ipBox.appendChild(h("span", { cls: "faint", text: "Checking asks www.cloudflare.com once each time; it is off until you allow it." })); ipBox.appendChild(ui("pick", "Allow and check", function () { call("settings.set", { vpn: { ip_check: true } }, function () { check(); }); }, { cls: "sc-run" })); } else ipBox.appendChild(h("span", { cls: "faint", text: (r && r.message) || "No answer." })); }); }; check(); }, { cls: "sc-ghost" }))), ks, h("div", { cls: "sk-grid" },
      h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "CONNECTIONS" }), list),
      h("section", { cls: "sc-card" }, h("div", { cls: "sc-h", text: "ADD A WIREGUARD CONNECTION" }), h("p", { cls: "faint", text: "The .conf file from your VPN provider (Mullvad, Proton, your own server). Its name becomes the connection's: at most 15 letters, digits, - or _. The secure screen asks your PIN and key; the private key in the file stays in NetworkManager." }), file, ui("pick", "Add (PIN and key)", function () { add(); }, { cls: "sc-run" }), msg))));
    function add() {
      var f = file.files && file.files[0]; if (!f) { msg.textContent = "Choose a .conf file first."; return; }
      var rd = new FileReader(); rd.onload = function () { call("vpn.import", { file: f.name, conf: String(rd.result) }, function (r) { msg.textContent = r && r.ok ? "Added." : (r && r.message) || "Refused."; file.value = ""; load(); }); }; rd.readAsText(f);
    }
    function load() {
      if (box.isConnected) seen = true; else if (seen) return window.clearInterval(timer);
      call("vpn.list", {}, function (r) {
        if (!r || !r.ok) return; var cs = r.data.connections, on = cs.filter(function (c) { return c.active; })[0];
        state.textContent = ""; state.className = "vp-state " + (on ? "on" : "off");
        state.appendChild(h("div", { cls: "vp-orb" }, h("i"))); state.appendChild(h("div", null, h("b", { text: on ? "Protected" : "Not connected" }), h("span", { text: on ? on.name + " · " + (on.type === "wireguard" ? "WireGuard" : "VPN") + (on.device ? " · " + on.device : "") : cs.length ? "Pick a connection to turn it on" : "No VPN set up yet: add a WireGuard file" }), r.data.sample ? h("em", { text: "sample machine" }) : null));
        var kon = r.data.killswitch; ks.textContent = ""; ks.className = "vp-ks sc-card " + (kon ? "on" : "off");
        ks.appendChild(h("div", null, h("b", { text: kon ? "Kill switch on" : "Kill switch off" }), h("span", { text: kon ? "Traffic leaves only through the VPN. If the VPN drops, nothing leaves until it is back." : r.data.endpointsKnown ? "When on, traffic leaves only through the VPN; if it drops, nothing leaves." : "Add your WireGuard file first: the kill switch allows only its VPN servers." })));
        ks.appendChild(ui("pick", kon ? "Turn off (PIN and key)" : "Turn on (PIN and key)", function () { call("vpn.killswitch", { on: !kon }, load); }, { cls: kon ? "sc-ghost" : "sc-run" }));
        list.textContent = ""; if (!cs.length) list.appendChild(h("p", { cls: "faint", text: r.data.note || "No VPN or WireGuard connection in NetworkManager." }));
        cs.forEach(function (c) { list.appendChild(h("div", { cls: "vp-row" + (c.active ? " on" : "") }, h("i", { cls: "vp-dot" }), h("div", null, h("b", { text: c.name }), h("span", { text: (c.type === "wireguard" ? "WireGuard" : "VPN") + (c.active ? " · connected" : "") })), ui("pick", c.active ? "Disconnect" : "Connect", function () { call(c.active ? "vpn.down" : "vpn.up", { uuid: c.uuid }, load); }, { cls: c.active ? "sc-ghost" : "sc-run" }))); });
      });
    }
    var timer = window.setInterval(load, 5000); load();
  }
  window.PurserVPN = { mount: mount };
})();
