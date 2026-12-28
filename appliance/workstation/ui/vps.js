// Purser VPS (VPS.md): the owner's servers at Contabo. Each server a card: status, region, size, address; for a
// Windows server a remote-desktop file (address and user only). Start, stop, restart and snapshots ask for the PIN and
// key on the secure screen. Connecting seals the API credentials to the TPM; they are never shown again.
/* global document, window, setTimeout, Blob, URL */
"use strict";
(function () {
  var STATUS = { running: "ok", stopped: "off", provisioning: "warn", error: "bad", installing: "warn", unknown: "off" };

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, pill = k.pill;
    var list = h("div", { cls: "vps-grid" }), side = h("aside", { cls: "vps-side" }), status = h("p", { cls: "faint", role: "status" });
    box.appendChild(h("div", { cls: "vps" }, h("div", { cls: "vps-main" }, status, list), side));

    function load() {
      status.textContent = "Asking Contabo…";
      call("vps.list", {}, function (r) {
        list.textContent = "";
        if (!r || !r.ok) { status.textContent = ""; connect(r && r.message); return; }
        status.textContent = r.data.length + " server" + (r.data.length === 1 ? "" : "s") + " at Contabo";
        r.data.forEach(card);
        if (r.data[0]) details(r.data[0]);
      });
    }
    function card(s) {
      var c = h("div", { cls: "card vps-card" + (s.status === "running" ? " up" : "") },
        h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: s.name }), pill(STATUS[s.status] || "warn", s.status)),
        h("p", { cls: "muted", style: "margin:4px 0", text: (s.windows ? "Windows" : s.os) + " · " + s.product + " · " + s.region }),
        h("div", { cls: "vps-specs" }, spec("CPU", s.cpu + " cores"), spec("Memory", s.ramGb + " GB"), spec("Disk", s.diskGb + " GB"), spec("Address", s.ip || "none")),
        h("div", { cls: "row vps-acts" },
          s.status === "running" ? act("call.vps.power", function () { power(s, "restart"); }, { label: "Restart" }) : act("call.vps.power", function () { power(s, "start"); }, { label: "Start" }),
          s.status === "running" ? act("call.vps.power", function () { power(s, "shutdown"); }, { label: "Shut down" }) : null,
          s.windows ? act("call.vps.rdp", function () { rdp(s); }, { label: "Remote desktop (.rdp)" }) : null,
          s.windows ? act("call.vps.rdp", function () { rdp(s, { clipboard: true }); }, { label: "Remote desktop, sharing my clipboard" }) : null,
          ui("pick", "Snapshots", function () { details(s); })));
      list.appendChild(c);
    }
    function spec(k2, v) { return h("div", null, h("span", { cls: "faint", text: k2 }), h("b", { text: v })); }
    function power(s, action) { call("vps.power", { instance: s.id, action: action }, function () { setTimeout(load, 1500); }); }
    function rdp(s, share) { call("vps.rdp", share ? { instance: s.id, share: share } : { instance: s.id }, function (r) { if (!r || !r.ok) return; var url = URL.createObjectURL(new Blob([r.data.content], { type: "application/x-rdp" })), a = h("a", { href: url, download: r.data.filename }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 2000); }); }
    function details(s) {
      side.textContent = "";
      side.appendChild(h("h2", { text: s.name }));
      side.appendChild(h("p", { cls: "faint", text: "Created " + (s.created || "").slice(0, 10) + (s.user ? " · user " + s.user : "") }));
      side.appendChild(h("h3", { text: "Snapshots" }));
      var snaps = h("ul", { cls: "plain vps-snaps" }); side.appendChild(snaps);
      var nameIn = h("input", { cls: "bp-select", placeholder: "Snapshot name", "aria-label": "Snapshot name", value: "before-change" });
      side.appendChild(h("div", { cls: "row" }, nameIn, act("call.vps.snapshot", function () { call("vps.snapshot", { instance: s.id, name: nameIn.value }, function () { setTimeout(function () { details(s); }, 1200); }); }, { label: "Take a snapshot" }) || h("span")));
      call("vps.snapshots", { instance: s.id }, function (r) {
        if (!r || !r.ok) { snaps.appendChild(h("li", { cls: "faint", text: (r && r.message) || "Not read" })); return; }
        if (!r.data.length) snaps.appendChild(h("li", { cls: "faint", text: "No snapshot yet." }));
        r.data.forEach(function (x) { snaps.appendChild(h("li", null, h("b", { text: x.name }), h("span", { cls: "faint", text: " · " + (x.created || "").slice(0, 10) + (x.autoDelete ? " · deleted " + x.autoDelete.slice(0, 10) : "") }))); });
      });
      if (s.windows) door(s);
      side.appendChild(h("p", { cls: "faint", text: "Remote desktop: the file holds the address and the user only; Windows asks for the password. Keep it open to your own address only." }));
    }
    /** Who may reach the remote desktop, how to come back, and only then the button that narrows it to one address. */
    function door(s) {
      var part = h("div", { cls: "stack" }); side.appendChild(h("h3", { text: "Who may reach the remote desktop" })); side.appendChild(part);
      call("vps.door", { instance: s.id }, function (r) {
        part.textContent = "";
        if (!r || !r.ok) { part.appendChild(h("p", { text: (r && r.message) || "Not read" })); return; }
        var d = r.data, addr = h("input", { cls: "bp-select", placeholder: "Your address, such as 203.0.113.7", "aria-label": "Your internet address", autocomplete: "off" });
        part.appendChild(h("p", { text: d.open_to.length ? "Now: " + d.open_to.join("; ") + "." : "Now: nobody." }));
        part.appendChild(h("p", { text: d.back }));
        part.appendChild(h("div", { cls: "row" }, addr, act("call.vps.rdp_only", function () {
          call("vps.rdp_only", { instance: s.id, firewall: d.firewall, before: d.before, address: addr.value.trim() }, function (x) { if (x && x.ok) setTimeout(function () { details(s); }, 800); });
        }, { label: "Only from this address" }) || h("span")));
      });
    }
    /** Not connected yet: the four values from Contabo's Customer Control Panel, sealed to the TPM in one credential. */
    function connect(why) {
      side.textContent = "";
      var f = { client_id: "Client ID", client_secret: "Client secret", api_user: "API user (e-mail)", api_password: "API password" }, ins = {};
      var form = h("div", { cls: "card stack" }, h("h2", { style: "margin:0", text: "Connect Contabo" }), h("p", { cls: "muted", style: "margin:0", text: (why ? why + ". " : "") + "From Contabo's Customer Control Panel, API: the four values are sealed to this machine's TPM together and never shown again. Turn the VPS integration on in Settings so Purser may reach auth.contabo.com and api.contabo.com." }));
      Object.keys(f).forEach(function (key) { ins[key] = h("input", { cls: "bp-select", type: /secret|password/.test(key) ? "password" : "text", placeholder: f[key], "aria-label": f[key], autocomplete: "off" }); form.appendChild(ins[key]); });
      form.appendChild(act("call.settings.seal_secret", function () {
        var v = {}; Object.keys(f).forEach(function (key) { v[key] = ins[key].value.trim(); });
        var b64 = window.btoa(unescape(encodeURIComponent(JSON.stringify(v)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        Object.keys(ins).forEach(function (key) { ins[key].value = ""; });
        call("settings.seal_secret", { name: "purser-contabo", value: b64 }, function () { setTimeout(load, 800); });
      }, { label: "Seal and connect", primary: true }) || h("span"));
      list.appendChild(form);
    }
    load();
  }

  window.PurserVps = { mount: mount };
})();
