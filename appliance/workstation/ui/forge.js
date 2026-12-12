// Purser Forge (IDEAS.md): small tools on this machine, each a card: hashes, encodings, UUIDs, a JWT taken apart (never
// called verified), CIDR ranges and Unix time. Every answer comes from the desk (forge.*); a copy button on each line.
/* global window, navigator */
"use strict";
(function () {
  function mount(box, k) {
    var h = k.h, ui = k.ui, call = k.call;
    var copyBtn = function (get) { return ui("pick", "Copy", function () { if (navigator.clipboard) navigator.clipboard.writeText(get()).catch(function () {}); }); };
    var out = function () { return h("div", { cls: "fg-out" }); };
    var line = function (k2, v) { return h("div", { cls: "fg-line" }, h("span", { text: k2 }), h("code", { text: v }), copyBtn(function () { return v; })); };
    var err = function (o, r) { o.textContent = ""; o.appendChild(h("div", { cls: "fg-err", text: (r && r.message) || "Refused" })); };
    var card = function (title, sub, body) { return h("section", { cls: "fg-card" }, h("h2", { text: title }), h("p", { cls: "faint", text: sub }), body); };
    // Hash
    var ht = h("textarea", { cls: "fg-in", placeholder: "Text to hash", "aria-label": "Text to hash", spellcheck: "false" }), ho = out();
    var doHash = function () { call("forge.hash", { text: ht.value }, function (r) { if (!r || !r.ok) return err(ho, r); ho.textContent = ""; ho.appendChild(h("div", { cls: "faint", text: r.data.bytes + " bytes" })); ["sha256", "sha512", "sha3-256", "sha3-512", "blake2b512"].forEach(function (a) { ho.appendChild(line(a.toUpperCase(), r.data[a])); }); }); };
    ht.addEventListener("input", doHash);
    // Encode
    var et = h("textarea", { cls: "fg-in", placeholder: "Text", "aria-label": "Text to encode", spellcheck: "false" }), eo = out(), as = h("select", { cls: "fg-sel", "aria-label": "Encoding" });
    ["base64", "base64url", "hex", "url"].forEach(function (x) { as.appendChild(h("option", { value: x, text: x })); });
    var enc = function (dir) { call("forge.encode", { text: et.value, as: as.value, dir: dir }, function (r) { if (!r || !r.ok) return err(eo, r); eo.textContent = ""; eo.appendChild(line(dir === "encode" ? "Encoded" : "Decoded", r.data.out)); }); };
    // UUID
    var uo = out(); var doU = function () { call("forge.uuid", { count: 5 }, function (r) { if (!r || !r.ok) return; uo.textContent = ""; r.data.v7.forEach(function (u) { uo.appendChild(line("v7", u)); }); r.data.v4.slice(0, 3).forEach(function (u) { uo.appendChild(line("v4", u)); }); }); };
    // JWT
    var jt = h("textarea", { cls: "fg-in", placeholder: "eyJhbGciOi…", "aria-label": "JWT", spellcheck: "false" }), jo = out();
    jt.addEventListener("input", function () { if (!jt.value.trim()) { jo.textContent = ""; return; } call("forge.jwt", { token: jt.value }, function (r) { if (!r || !r.ok) return err(jo, r); jo.textContent = ""; jo.appendChild(h("div", { cls: "fg-warn", text: r.data.note })); jo.appendChild(h("pre", { cls: "fg-pre", text: JSON.stringify(r.data.header, null, 2) })); jo.appendChild(h("pre", { cls: "fg-pre", text: JSON.stringify(r.data.claims, null, 2) })); Object.keys(r.data.times).forEach(function (t) { if (r.data.times[t]) jo.appendChild(line(t, r.data.times[t])); }); }); });
    // CIDR
    var ci = h("input", { cls: "fg-in", placeholder: "10.0.0.0/24", "aria-label": "CIDR range", value: "10.0.0.0/24" }), co = out();
    var doC = function () { call("forge.cidr", { range: ci.value }, function (r) { if (!r || !r.ok) return err(co, r); co.textContent = ""; ["network", "broadcast", "first", "last", "mask"].forEach(function (x) { co.appendChild(line(x, r.data[x])); }); co.appendChild(line("hosts", String(r.data.hosts))); }); };
    ci.addEventListener("input", doC);
    // Time
    var ti = h("input", { cls: "fg-in", placeholder: "1700000000, 1700000000000 or 2026-12-12T10:00:00Z (empty: now)", "aria-label": "Time" }), to = out();
    var doT = function () { call("forge.time", { value: ti.value }, function (r) { if (!r || !r.ok) return err(to, r); to.textContent = ""; to.appendChild(line("ISO", r.data.iso)); to.appendChild(line("Seconds", String(r.data.seconds))); to.appendChild(line("Millis", String(r.data.millis))); }); };
    ti.addEventListener("input", doT);
    box.appendChild(h("div", { cls: "fg" },
      card("Hash", "SHA-2, SHA-3 and BLAKE2b of a text, as you type.", h("div", null, ht, ho)),
      card("Encode", "base64, base64url, hex or URL; a decode that is not valid is refused.", h("div", null, et, h("div", { cls: "row fg-acts" }, as, ui("pick", "Encode", function () { enc("encode"); }), ui("pick", "Decode", function () { enc("decode"); })), eo)),
      card("UUIDs", "v7 sorts by time; v4 is random.", h("div", null, ui("pick", "New UUIDs", doU), uo)),
      card("JWT", "Header and claims, decoded only. The signature is never checked here.", h("div", null, jt, jo)),
      card("CIDR", "An IPv4 range taken apart.", h("div", null, ci, co)),
      card("Unix time", "Seconds or milliseconds to a date, and back.", h("div", null, ti, to))));
    doHash(); doU(); doC(); doT();
  }
  window.PurserForge = { mount: mount };
})();
