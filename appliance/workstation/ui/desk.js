// Purser OS Workstation's apps, one page per app (purser-app opens /#<app> in its own window). No framework, nothing
// from elsewhere; the DOM is built with createElement and textContent only (the CSP requires Trusted Types and allows
// none, so no string ever becomes HTML). Every button is either a registry action (act(): data-action, an id from
// purser-desk's /api/actions, so the palette, the server and the page agree) or a local control (ui(): tabs, the
// palette, a note in a list), and test/purser-os-workstation.test.ts holds both lists. Status is shown as the device
// says it; nothing is green without a live answer.
/* global document, window, location, fetch, setInterval, clearInterval, setTimeout, matchMedia, Event, URLSearchParams, performance */
"use strict";
(function () {
  var ACTIONS = Object.create(null), SHORTCUTS = [], ROLE = "operator", SAMPLE = false, APP = "security", SUB = "", CACHE = {}, reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var main = document.getElementById("main");

  // ---------------------------------------------------------------------------------------------------------------
  // DOM helpers: elements, text, icons (SVG paths through createElementNS; no markup strings)
  function h(tag, attrs) {
    var el = document.createElement(tag), i, a = attrs || {};
    for (var k in a) {
      if (k === "text") el.textContent = a[k];
      else if (k === "cls") el.className = a[k];
      else if (k === "style") el.style.cssText = a[k];
      else if (k === "on") for (var ev in a.on) el.addEventListener(ev, a.on[ev]);
      else if (a[k] !== null && a[k] !== undefined && a[k] !== false) el.setAttribute(k, a[k] === true ? "" : a[k]);
    }
    for (i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) c.forEach(function (x) { add(el, x); }); else el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); }
  var NS = "http://www.w3.org/2000/svg";
  function s(tag, attrs) { var el = document.createElementNS(NS, tag); for (var k in attrs || {}) el.setAttribute(k, attrs[k]); for (var i = 2; i < arguments.length; i++) if (arguments[i]) el.appendChild(arguments[i]); return el; }
  var ICON = {
    security: ["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z", "m9 12 2 2 4-4"],
    status: ["M3 12h4l3-8 4 16 3-8h4"],
    approvals: ["M9 11l3 3L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"],
    cloud: ["M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"],
    ask: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z", "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7", "M12 15.5h.01"],
    agents: ["M12 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M5 16.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M19 16.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M12 7.5v4", "M12 11.5 6.2 16.8", "M12 11.5l5.8 5.3"],
    releases: ["M6 3v12", "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M18 9a9 9 0 0 1-9 9"],
    kb: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"],
    docs: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M8 13h8", "M8 17h8", "M8 9h2"],
    sheets: ["M3 3h18v18H3z", "M3 9h18", "M3 15h18", "M9 3v18", "M15 3v18"],
    slides: ["M3 4h18v12H3z", "M8 20h8", "M12 16v4", "M7 8h6", "M7 11h10"],
    files: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M12 11v5", "M10 13h4"],
    apps: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"],
    pulse: ["M4 19h16", "M4 15l4-5 4 3 4-7 4 4"],
    net: ["M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0", "M5 5l5 5", "M19 5l-5 5", "M5 19l5-5", "M19 19l-5-5", "M4 4h2v2h-2z", "M18 4h2v2h-2z", "M4 18h2v2h-2z", "M18 18h2v2h-2z"],
    journal: ["M5 4h14v16H5z", "M8 8h8", "M8 12h8", "M8 16h5"],
    scan: ["M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2", "M7 12h10"],
    u_kbd: ["M3 7h18v10H3z", "M7 11h.01", "M11 11h.01", "M15 11h.01", "M8 14h8"],
    u_disk: ["M6 3h9l3 3v15H6z", "M9 3v5h6V3"],
    u_cam: ["M4 7h4l2-2h4l2 2h4v12H4z", "M12 10a3 3 0 1 0 0 6a3 3 0 0 0 0-6z"],
    u_hub: ["M12 3v18", "M12 8l-5 4v3", "M12 8l5 4v3", "M5 15h4v4H5z", "M15 15h4v4h-4z"],
    u_key: ["M14 3a5 5 0 1 1-4.6 7L3 16.4V21h4v-2h2v-2h2l1.4-1.4A5 5 0 0 1 14 3z", "M16 7h.01"],
    u_net: ["M4 8h16", "M4 16h16", "M8 4l-4 4 4 4", "M16 12l4 4-4 4"],
    u_dev: ["M6 4h12v16H6z", "M10 17h4"],
    meet: ["M3 7h12v10H3z", "M15 10l6-3v10l-6-3"],
    taskman: ["M3 4h18v12H3z", "M7 20h10", "M12 16v4", "M6 12l3-4 3 3 3-5 3 4"],
    vpn: ["M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z", "M9.5 11.5h5v3.5h-5z", "M10.5 11.5V10a1.5 1.5 0 0 1 3 0v1.5"],
    ai: ["M12 3v3", "M12 18v3", "M3 12h3", "M18 12h3", "M7 7h10v10H7z", "M10 10h4v4h-4z"],
    stack: ["M12 3l9 5-9 5-9-5z", "M3 13l9 5 9-5", "M3 17.5l9 5 9-5"],
    terminal: ["M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "m7 9 3 3-3 3", "M13 15h4"],
    hq: ["M12 3 3 8l9 5 9-5z", "M3 8v8l9 5 9-5V8", "M12 13v8", "M8.5 10.5a1.5 1.5 0 1 0 0-.01", "M15.5 10.5a1.5 1.5 0 1 0 0-.01"],
    paydemo: ["M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M2 10h20", "M6 15h4", "m14 15 2 2 3-3"],
    observe: ["M3 5h18", "M3 12h18", "M3 19h18", "M6 3.5v3", "M10 10.5v3", "M15 17.5v3", "M6 5h7", "M10 12h9", "M15 19h4"],
    devices: ["M7 3h10v8H7z", "M9 11v4", "M15 11v4", "M6 15h12v3a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z"],
    forge: ["M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"],
    passwords: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4", "M12 15v2"],
    pilot: ["M4 21V4", "M4 4h13l-2 4 2 4H4", "M9 16l2 2 4-4"],
    cockpit: ["M4 13a8 8 0 1 1 16 0", "M12 13l4-4", "M11 13a1 1 0 1 0 2 0a1 1 0 1 0-2 0", "M4 19h16"],
    print: ["M6 9V3h12v6", "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2", "M6 14h12v7H6z"],
    vps: ["M3 4h18v6H3z", "M3 14h18v6H3z", "M7 7h.01", "M7 17h.01", "M11 7h6", "M11 17h6"],
    office: ["M4 8h16v11H4z", "M9 8V5h6v3", "M4 13h16", "M11 13v2h2v-2"],
    brain: ["M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18", "M12 3v7", "M12 14v7", "M3 12h7", "M14 12h7"],
    socials: ["M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z", "M2 9h4v12H2z", "M4 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"],
    settings: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 8 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.6 14H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 8a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 3.6V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.82 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"],
    welcome: ["M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 16.8l-6.2 4.5 2.4-7.4L2 9.4h7.6z"],
    migrate: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M15 17h6", "M18 14l3 3-3 3"],
    audit: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M9 15l2 2 4-4"],
    search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.3-4.3"],
    key: ["M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z"],
    play: ["M6 4l14 8-14 8z"],
    ext: ["M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", "M15 3h6v6", "M10 14 21 3"],
    lock: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"],
    s_radio: ["M4.9 19.1a10 10 0 0 1 0-14.2", "M19.1 4.9a10 10 0 0 1 0 14.2", "M7.8 16.2a6 6 0 0 1 0-8.4", "M16.2 7.8a6 6 0 0 1 0 8.4", "M12 12h.01"],
    s_plug: ["M9 2v6", "M15 2v6", "M6 8h12v3a6 6 0 0 1-12 0z", "M12 17v5"],
    s_sliders: ["M4 6h10", "M18 6h2", "M16 4v4", "M4 12h4", "M12 12h8", "M10 10v4", "M4 18h12", "M18 16v4"],
  };
  /** Four families: security, Purser's money and agents, the work apps, the system. The tiles' colours by day and by night
   *  are paper.css's (.fam-*, the same as branding/icons.ts FAMILY and FAMILY_DAY); here the name and the page's accent. */
  var FAMILY = {
    red: { name: "Security", accent: ["#00706a", "#3fd0bf"] },
    navy: { name: "Money and agents", accent: ["#0b1c2c", "#46596a"] },
    black: { name: "Work", accent: ["#0b1c2c", "#46596a"] },
    white: { name: "System", accent: ["#00706a", "#46596a"] },
  };
  var FAMILY_OF = { security: "red", status: "red", audit: "red", passwords: "red", approvals: "navy", cloud: "navy", pilot: "navy", cockpit: "navy", agents: "navy", brain: "navy", ask: "navy", kb: "navy", docs: "black", sheets: "black", slides: "black", office: "black", files: "black", print: "black", settings: "white", pulse: "white", net: "red", journal: "white", devices: "red", scan: "red", stack: "navy", terminal: "white", hq: "navy", paydemo: "navy", observe: "white", ai: "navy", taskman: "white", vpn: "red", meet: "black", forge: "black", welcome: "white", migrate: "white", releases: "white", socials: "white", vps: "white", apps: "navy" };
  var famName = function (name) { return Object.prototype.hasOwnProperty.call(FAMILY_OF, name) ? FAMILY_OF[name] : "navy"; };
  var famOf = function (name) { return FAMILY[famName(name)]; };
  var LOGO_N = 0;
  /** An app's logo, the app grid's own tile: its family's two colours, a gloss, a hairline edge, its glyph (drawn in when
   *  it appears). Every colour is a class the stylesheet fills, so it turns from day to night with the page. */
  function logo(name, size) {
    var id = "lg" + (++LOGO_N), g = s("svg", { viewBox: "0 0 48 48", width: String(size), height: String(size), class: "logo fam-" + famName(name), "aria-hidden": "true" });
    var defs = s("defs"), stop = function (el, o, c, op) { el.appendChild(s("stop", { offset: o, "stop-color": c, "stop-opacity": op || "1" })); }, own = function (el, o, cls) { el.appendChild(s("stop", { offset: o, class: cls })); };
    var bg = s("linearGradient", { id: id, x1: "0", y1: "0", x2: ".4", y2: "1" }); own(bg, "0", "ic-b1"); own(bg, "1", "ic-b2"); defs.appendChild(bg);
    var ed = s("linearGradient", { id: id + "e", x1: "0", y1: "0", x2: "0", y2: "1" }); own(ed, "0", "ic-e1"); own(ed, ".45", "ic-e2"); own(ed, "1", "ic-e3"); defs.appendChild(ed);
    // In the glyph's own 24 x 24 space: per path, a straight line has no height and its gradient would paint nothing.
    var gl = s("linearGradient", { id: id + "g", gradientUnits: "userSpaceOnUse", x1: "0", y1: "0", x2: "24", y2: "24" }); own(gl, "0", "ic-g1"); own(gl, "1", "ic-g2"); defs.appendChild(gl);
    var sheen = s("radialGradient", { id: id + "r", cx: ".3", cy: "0", r: ".9" }); stop(sheen, "0", "#ffffff", ".22"); stop(sheen, "1", "#ffffff", "0"); defs.appendChild(sheen);
    g.appendChild(defs);
    // A squircle, not a box: the corners as round as an app icon's.
    var sq = "M24 2C38 2 46 10 46 24S38 46 24 46S2 38 2 24S10 2 24 2Z";
    g.appendChild(s("path", { d: sq, fill: "url(#" + id + ")" }));
    g.appendChild(s("path", { d: sq, fill: "url(#" + id + "r)" }));
    g.appendChild(s("path", { d: "M24 2.6C37.6 2.6 45.4 10.4 45.4 24S37.6 45.4 24 45.4S2.6 37.6 2.6 24S10.4 2.6 24 2.6Z", fill: "none", stroke: "url(#" + id + "e)", "stroke-width": "1" }));
    var gly = s("g", { transform: "translate(12 12)", class: "logo-g" });
    (ICON[name] || []).forEach(function (d) { gly.appendChild(s("path", { d: d, fill: "none", stroke: "url(#" + id + "g)", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round", pathLength: "1" })); });
    g.appendChild(gly);
    return g;
  }
  /** The page takes the app's colours: background, accents (desk.css reads --app-a and --app-b). */
  function paintTheme(app) { var c = famOf(app).accent, el = document.documentElement, r = el && el.style; if (!r || !r.setProperty) return; r.setProperty("--app-a", c[0]); r.setProperty("--app-b", c[1]); }
  function icon(name) { var g = s("svg", { viewBox: "0 0 24 24", class: "i", "aria-hidden": "true" }); (ICON[name] || []).forEach(function (d) { g.appendChild(s("path", { d: d })); }); return g; }

  // ---------------------------------------------------------------------------------------------------------------
  // The server: only this page asks (the header); answers are data
  function api(path, body) {
    var o = { headers: { "X-Purser-Desk": "1" } };
    if (body !== undefined) { o.method = "POST"; o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(body); }
    return fetch(path, o).then(function (r) { return r.json(); }).catch(function () { return { ok: false, code: "unavailable", message: "purser-desk did not answer" }; });
  }
  function read(what) { return api("/api/read/" + what).then(function (r) { if (r.ok) CACHE[what] = r.data; return r; }); }

  /** Opened as one app's own window (purser-app <app> loads /?window=<app>): that app alone, no rail of every app. */
  var WINDOW = (function () { try { var w = new URLSearchParams(location.search).get("window"); return w && /^[a-z]{2,20}$/.test(w) ? w : null; } catch { return null; } })();
  // App by app, as on a phone or a modern OS: no side menu. Each app fills the screen with its own mark in the bar;
  // Home and All apps sit at the top left (and the Windows key or Ctrl+Space opens every app).
  document.documentElement.classList.add("single");
  var LOCAL = { tab: 1, palette: 1, nav: 1, note: 1, node: 1, close: 1, cite: 1, pick: 1 };
  /** A local control (not an action of the registry): tabs, the palette, a note or node to look at. */
  function ui(kind, label, fn, extra) { if (!LOCAL[kind]) throw new Error("unknown local control " + kind); var b = h("button", Object.assign({ type: "button", "data-ui": kind, on: { click: fn } }, extra || {})); add(b, label); return b; }
  /** A registry action's button: absent when the role may not take it; gated ones say so on the button. */
  function act(id, run, o) {
    var a = ACTIONS[id]; o = o || {};
    if (!a) return null;
    var b = h("button", { type: "button", cls: "btn" + (o.primary ? " primary" : "") + (a.gate === "pin+key" ? " gated" : ""), "data-action": id, title: a.hint, on: { click: function () { run(b); } } });
    if (o.icon) b.appendChild(icon(o.icon));
    if (o.label === "") b.setAttribute("aria-label", a.label); else add(b, o.label || a.label);
    return b;
  }
  function toast(msg, kind) { var t = h("div", { cls: "toast " + (kind || ""), role: "status", text: msg }); document.body.appendChild(t); setTimeout(function () { t.remove(); }, 5200); }
  /** Run a registry call; a gated one first says where to confirm (the secure screen, VT 9). */
  function call(id, body, done) {
    var a = ACTIONS["call." + id]; if (!a) return;
    var gate = a.gate === "pin+key" ? secure(a.label) : null;
    api("/api/call", { id: id, body: body || null }).then(function (r) { if (gate) gate.remove(); finish(r, done); });
  }
  /** A background read of an ungated call for a widget: no toast either way (the widget shows its own state). */
  function peek(id, body, done) { var a = ACTIONS["call." + id]; if (!a || a.gate !== "none") return; api("/api/call", { id: id, body: body || null }).then(done); }
  /** Hand a file to a call that takes one (/api/upload, larger than other requests): Files, and Office's open. */
  function upload(id, body, done) { var a = ACTIONS["call." + id]; if (!a) return; api("/api/upload", { id: id, body: body }).then(function (r) { finish(r, done); }); }
  function task(t, done) {
    var a = ACTIONS["task." + t.kind]; if (!a) return;
    var gate = a.gate === "pin+key" ? secure(a.label) : null;
    pulse(t.kind, "running");
    api("/api/task", { task: t }).then(function (r) { if (gate) gate.remove(); pulse(t.kind, r.ok ? "done" : "failed"); finish(r, done); });
  }
  function finish(r, done) {
    if (r.ok) { if (r.message || r.summary) toast(r.message || r.summary, "ok"); if (r.open) window.open(r.open, "_blank", "noopener"); }
    else toast((r.message || r.reason || "Refused") + "", "bad");
    if (done) done(r);
  }
  /** The secure-screen notice: PIN and touch happen on Purser's own screen, never in this window. */
  function secure(what) {
    var o = document.getElementById("overlay");
    var d = h("div", { cls: "dialog", role: "dialog", "aria-modal": "true" },
      h("div", { cls: "row" }, icon("lock"), h("h2", { text: "Confirm on the secure screen", style: "margin:0" })),
      h("p", { cls: "muted", text: "“" + what + "” changes something outside this machine. Purser switches to its own secure screen: check what it shows and your three words, type your PIN there and touch your security key. This window never sees the PIN." }),
      h("div", { cls: "row" }, h("span", { cls: "dot info" }), h("span", { cls: "faint", text: "Waiting for the secure screen…" })));
    o.textContent = ""; o.appendChild(d); o.hidden = false;
    return { remove: function () { o.hidden = true; o.textContent = ""; } };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The frame: rail of apps (the role's), palette, clock
  var APPS = [["cockpit", "Cockpit", "HOME"], ["security", "Security Center", "SECURITY"], ["status", "Status", ""], ["approvals", "Approvals", ""], ["cloud", "Purser Cloud", ""], ["audit", "Audit log", ""], ["agents", "Agents hub", "WORK"], ["hq", "Agent HQ", ""], ["paydemo", "Agent payments demo", ""], ["ask", "Ask Purser", ""], ["kb", "Knowledge", ""], ["brain", "Brain", ""], ["docs", "Docs", ""], ["sheets", "Sheets", ""], ["slides", "Slides", ""], ["files", "Files", ""], ["vps", "VPS", ""], ["passwords", "Passwords", ""], ["pulse", "Pulse", ""], ["net", "Net", ""], ["journal", "Journal", ""], ["devices", "Devices", ""], ["scan", "Scan", ""], ["meet", "Meet", ""], ["taskman", "Task Manager", ""], ["vpn", "VPN", ""], ["ai", "Local AI", ""], ["stack", "Stack", ""], ["terminal", "Terminal", ""], ["observe", "Observability", ""], ["forge", "Forge", ""], ["pilot", "Pilot", ""], ["print", "Print", ""], ["office", "Office", ""], ["releases", "Release centre", ""], ["socials", "Socials", ""], ["settings", "Settings", "SYSTEM"], ["migrate", "Move from Windows", ""], ["welcome", "Welcome", ""]];
  function rail() {
    var r = document.getElementById("rail"); r.textContent = "";
    var tn = document.getElementById("top-nav"); if (tn) { tn.textContent = ""; if (!WINDOW) { tn.appendChild(ui("nav", [icon("apps")], launcher, { title: "All apps (Windows key or Ctrl+Space)", "aria-label": "All apps", cls: "tn-btn" })); tn.appendChild(ui("nav", [h("img", { src: "/mark.svg", alt: "", width: "16", height: "16" })], home, { title: "Home", "aria-label": "Home", cls: "tn-btn" })); } }
    if (WINDOW) return;
    r.appendChild(ui("nav", [h("img", { src: "/mark.svg", alt: "", width: "26", height: "26" }), "Home"], home, { title: "Home", "aria-label": "Home", cls: "rail-home" }));
    r.appendChild(ui("nav", [logo("apps", 28), "All apps"], launcher, { title: "All apps", "aria-label": "All apps", cls: "rail-apps" }));
    APPS.forEach(function (a) {
      if (!ACTIONS["open." + a[0]]) return;
      if (a[2]) r.appendChild(h("div", { cls: "sec", text: a[2] }));
      r.appendChild(ui("nav", [logo(a[0], 28), a[1]], function () { go(a[0]); }, { "aria-current": APP === a[0] ? "page" : null, "data-app": a[0], title: a[1], "aria-label": a[1] }));
    });
    r.appendChild(h("div", { cls: "spacer" }));
    r.appendChild(h("div", { cls: "foot" }, h("b", { text: "Purser OS Workstation" }), h("br"), "45.2026.12 · signed image", h("br"), h("span", { cls: "tm", text: "Test money only" })));
  }
  function frame() {
    var p = document.getElementById("palette-btn"); p.textContent = ""; p.setAttribute("data-ui", "palette");
    add(p, [icon("search"), "Search apps and actions", h("kbd", { text: "Ctrl K" })]);
    p.onclick = palette;
    var role = document.getElementById("role"); role.textContent = ""; add(role, [h("span", { cls: "dot info" }), ROLE.charAt(0).toUpperCase() + ROLE.slice(1)]);
    var smp = document.getElementById("sample"); smp.hidden = !SAMPLE; smp.textContent = "Sample data";
    sbar();
    var c = document.getElementById("clock"); var tick = function () { c.textContent = new Date().toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); }; tick(); setInterval(tick, 30000);
  }
  /** The status bar: what the hub's own state read says, word for word, and UTC to the second. Nothing is assumed: a part the read lacks is not shown. */
  function sbar() {
    var b = document.getElementById("sbar"); if (!b) return;
    var cells = h("div", { cls: "sb-cells" }), clock = h("span", { cls: "sb-clock" });
    b.textContent = ""; b.appendChild(h("span", { cls: "sb-mark", text: "Purser OS" })); b.appendChild(cells);
    // UTC to the second belongs to the audit pages; everywhere else the top bar's local clock is the one clock.
    if (APP === "audit") b.appendChild(clock);
    function cell(k, v, lv) { cells.appendChild(h("span", { cls: "sb-cell" }, h("i", { cls: "sb-dot " + lv }), h("span", { cls: "sb-k", text: k }), h("b", { text: String(v) }))); }
    function paint() {
      read("state").then(function (r) {
        cells.textContent = "";
        var d = r && r.ok ? r.data : null;
        // In words, the way the owner says them; a dot never speaks alone.
        if (!d) { cell("Purser's service", "not answering", "bad"); return; }
        if (d.guard) { var gw = window.PurserSafe.guardWords(d.guard); cell("Guard", gw.text, gw.level); }
        if (d.vault) cell("Vault", d.vault.state + (d.vault.pending ? ", " + d.vault.pending + " on its screen" : ""), d.vault.state === "ready" ? "ok" : "warn");
        if (typeof d.n1 === "string") cell("Link to Purser Cloud", d.n1 === "authenticated" ? "up" : d.n1.replace(/_/g, " "), d.n1 === "authenticated" ? "ok" : "warn");
        if (d.approvals) { var ww = window.PurserSafe.waitingWords(d.approvals.waiting); cell("Waiting for your signature", ww.text, ww.level); }
        if (d.update) { var uw = window.PurserSafe.updateWords(d.update); cell("Updates", uw.text, uw.level); }
        // A connection whose last answer failed is named here on every page: what came from it may be old.
        (d.connections && d.connections.stale || []).forEach(function (c) { cell(c.name, c.label.toLowerCase(), "warn"); });
        if (d.keys) cell("Keys", d.keys.rotation_due ? "a rotation is due" : "in date", d.keys.rotation_due ? "warn" : "ok");
      });
    }
    var tick = function () { clock.textContent = new Date().toISOString().slice(11, 19) + " UTC"; };
    paint(); tick(); setInterval(paint, 15000); setInterval(tick, 1000);
  }
  function go(app, sub) { location.hash = app + (sub ? "/" + sub : ""); }
  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); palette(); }
    // ? (when no field has the keyboard) or Ctrl+/: every shortcut (src/shortcuts.ts, through /api/actions).
    var typing = /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "") || !!(document.activeElement && document.activeElement.isContentEditable);
    if ((e.key === "?" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.ctrlKey && e.key === "/")) { e.preventDefault(); shortcutsSheet(); }
    if (e.key === "Escape") { var o = document.getElementById("overlay"); if (!o.hidden && o.querySelector(".palette, .launcher, .sc-sheet")) { o.hidden = true; o.textContent = ""; } }
  });
  /** Every keyboard shortcut, grouped and searchable (ROADMAP P1 113): the desktop's, the windows', the apps'. Reads
   *  only the list the server sent; nothing here runs an action. */
  function shortcutGroups(groups, q) {
    var box = h("div", { cls: "sc-groups" }), shown = 0, n = (q || "").trim().toLowerCase();
    groups.forEach(function (g) {
      var rows = g.rows.filter(function (r) { return !n || (r.keys + " " + r.does + " " + g.group).toLowerCase().indexOf(n) >= 0; });
      if (!rows.length) return;
      shown += rows.length;
      box.appendChild(h("section", { cls: "sc-group" }, h("h3", { text: g.group }), h("dl", null, rows.map(function (r) {
        return h("div", { cls: "sc-row" }, h("dt", null, r.keys.split(/( or | to | and | \/ )/).map(function (part) { return /^( or | to | and | \/ )$/.test(part) ? h("span", { cls: "faint", text: part }) : h("kbd", { cls: "kbd", text: part }); })), h("dd", { text: r.does }));
      }))));
    });
    if (!shown) box.appendChild(h("p", { cls: "muted", text: "No shortcut matches." }));
    return box;
  }
  function shortcutsSheet() {
    var o = document.getElementById("overlay");
    if (!o.hidden && o.querySelector(".sc-sheet")) { o.hidden = true; o.textContent = ""; return; }
    var input = h("input", { type: "search", placeholder: "Find a shortcut…", "aria-label": "Find a shortcut" }), list = h("div");
    var draw = function () { list.textContent = ""; list.appendChild(shortcutGroups(SHORTCUTS, input.value)); };
    input.addEventListener("input", draw);
    draw();
    o.textContent = "";
    o.appendChild(h("div", { cls: "sc-sheet", role: "dialog", "aria-modal": "true", "aria-label": "Keyboard shortcuts" },
      h("div", { cls: "row between" }, h("h2", { text: "Keyboard shortcuts" }), h("span", { cls: "faint", text: "Super+/ shows them anywhere · Esc closes" })), input, list));
    o.hidden = false; input.focus();
    o.onclick = function (e) { if (e.target === o) { o.hidden = true; o.textContent = ""; } };
  }

  /** The command palette: every action of the role, searchable; Enter takes it. */
  /** The opening screen: quiet. The time, a greeting, one command-centre widget (the hub's state, what waits on the owner,
   *  the last things the audit log saw), the site's network behind, a dock. Every app is one press away: the start
   *  button, the Windows (Super) key or Ctrl+Space open the app drawer. */
  var DOCK = ["security", "approvals", "brain", "passwords", "files", "office"];
  function home() {
    var o = document.getElementById("overlay"), timers = [];
    var close = function () { timers.forEach(clearInterval); o.hidden = true; o.textContent = ""; o.classList.remove("home-on"); document.removeEventListener("keydown", keys); };
    var open = function (app) { close(); go(app); };
    var hr = new Date().getHours(), greet = hr < 6 ? "Good night" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
    var clock = h("div", { cls: "hq-clock" }), date = h("div", { cls: "hq-date" }), utc = h("span", { cls: "hq-utc" });
    var tick = function () { var d = new Date(); clock.textContent = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); date.textContent = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); utc.textContent = d.toISOString().slice(11, 19) + " UTC"; };
    // The world clock: the team's and the partners' cities (Airwallex in Singapore), local time only, nothing fetched.
    var CITIES = [["Amsterdam", "Europe/Amsterdam"], ["London", "Europe/London"], ["New York", "America/New_York"], ["Singapore", "Asia/Singapore"], ["Tokyo", "Asia/Tokyo"]], world = h("div", { cls: "hq-world" });
    var wtick = function () { var d = new Date(); world.textContent = ""; CITIES.forEach(function (c) { var t; try { t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: c[1] }); } catch { return; } var hh = Number(t.slice(0, 2)), day = hh >= 7 && hh < 19; world.appendChild(h("div", { cls: "hq-city" + (day ? " day" : "") }, h("i"), h("span", { text: c[0].toUpperCase() }), h("b", { text: t }))); }); };
    wtick(); tick(); timers.push(setInterval(function () { if (o.hidden) return close(); tick(); if (new Date().getSeconds() === 0) wtick(); }, 1000));
    // The command centre: one widget. Its line is the answer of "Is this laptop safe?" in that page's own words.
    var post = h("span", { cls: "cc-post", role: "status", text: "Asking this laptop…" }), head = h("div", { cls: "cc-head" }, h("span", { cls: "cc-title", text: "COMMAND CENTRE" }), post);
    var cells = h("div", { cls: "cc-cells" }), next = h("div", { cls: "cc-next" }), feed = h("div", { cls: "cc-feed" });
    var cell = function (lv, k, v) { cells.appendChild(h("div", { cls: "cc-cell " + lv }, h("span", { cls: "cc-k" }, h("i"), k), h("b", { text: String(v) }))); };
    read("state").then(function (r) {
      var d = r && r.ok ? r.data : null;
      if (!d) { cell("bad", "Purser's service", "not answering"); return; }
      if (d.guard) { var gw = window.PurserSafe.guardWords(d.guard); cell(gw.level, "Guard", gw.text); }
      if (d.vault) cell(d.vault.state === "ready" ? "ok" : "warn", "Vault", d.vault.state);
      if (typeof d.n1 === "string") cell(d.n1 === "authenticated" ? "ok" : "warn", "N2 → N1", d.n1);
      if (d.approvals) { var ww = window.PurserSafe.waitingWords(d.approvals.waiting); cell(ww.level, "Approvals", ww.level === "off" ? ww.text : ww.text + " waiting"); }
      if (d.update) { var uw = window.PurserSafe.updateWords(d.update); cell(uw.level, "Updates", uw.text); }
      if (d.keys) cell(d.keys.rotation_due ? "warn" : "ok", "Keys", d.keys.rotation_due ? "rotation due" : "in date");
      if (d.approvals && d.approvals.waiting && ACTIONS["open.approvals"]) next.appendChild(ui("pick", [logo("approvals", 30), h("span", null, h("b", { text: d.approvals.waiting + " approval" + (d.approvals.waiting === 1 ? "" : "s") + " waiting" }), h("em", { text: "Sign with your passkey" })), h("span", { cls: "cc-go", text: "→" })], function () { open("approvals"); }, { cls: "cc-next-btn" }));
    });
    read("audit").then(function (r) {
      var es = r && r.ok && r.data && r.data.entries ? r.data.entries.slice(-3).reverse() : [];
      es.forEach(function (e) { feed.appendChild(h("div", { cls: "cc-ev " + (e.outcome === "done" ? "ok" : e.outcome === "refused" || e.outcome === "failed" ? "bad" : "info") }, h("i"), h("b", { text: String(e.at || "").slice(11, 16) }), h("span", { text: String(e.action || "") }), h("em", { text: String(e.outcome || "") }))); });
    });
    if (window.PurserSafe) peek("laptop.read", {}, function (r) { window.PurserSafe.post(post, r, SAMPLE); }); else post.textContent = "Not asked";
    // The firewall's last hour as a line in the widget.
    var fwc = h("canvas", { cls: "cc-fw", role: "img", "aria-label": "Firewall refusals, last hour" }), fwn = h("b", { text: "—" }), fwRow = ACTIONS["call.firewall.read"] ? h("div", { cls: "cc-fwrow" }, h("span", { cls: "cc-k" }, h("i"), "FIREWALL · 1 H"), fwc, fwn) : null;
    if (fwRow) peek("firewall.read", {}, function (r) {
      if (!r || !r.ok) { fwn.textContent = "not readable"; return; } var t0 = performance.now();
      if (!r || !r.ok) return; var pm = r.data.perMinute, n = 0; fwn.textContent = r.data.total + " refused";
      var draw = function () { if (!fwc.isConnected && n > 2) return; n++; var R = (window.__purserBox ? window.__purserBox(fwc) : fwc.getBoundingClientRect()), dp = window.devicePixelRatio || 1; fwc.width = R.width * dp; fwc.height = R.height * dp; var g = fwc.getContext("2d"); g.setTransform(dp, 0, 0, dp, 0, 0); var W = R.width, H = R.height, max = Math.max.apply(null, pm.concat([3])), k2 = Math.min(1, (performance.now() - t0) / 800);
        g.clearRect(0, 0, W, H); g.beginPath(); pm.forEach(function (v, i) { var x = W * i / 59, y = H - 2 - (H - 4) * v / max * k2; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.strokeStyle = "#ff8a8e"; g.lineWidth = 1.5; g.stroke(); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fillStyle = "rgba(255,107,112,.12)"; g.fill();
        if (k2 < 1) window.requestAnimationFrame(draw); };
      window.requestAnimationFrame(draw);
    });
    var kill = ACTIONS["call.panic.now"] ? ui("pick", [h("span", { cls: "cc-kill-dot" }), "Kill switch", h("em", { text: "radios off · screen locked" })], function () { call("panic.now", {}, function () { read("state"); }); }, { cls: "cc-kill" }) : null;
    var widget = h("section", { cls: "cc" }, head, cells, fwRow, next, kill, h("div", { cls: "cc-sub", text: "AUDIT · LAST THREE" }), feed, ACTIONS["open.security"] ? ui("pick", ["Open the Security Center", h("span", { text: "→" })], function () { open("security"); }, { cls: "cc-more" }) : null);
    // The dock: the start button, then six apps.
    var dock = h("nav", { cls: "hq-dock", "aria-label": "Dock" });
    dock.appendChild(ui("pick", [logo("apps", 46)], function () { close(); launcher(); }, { cls: "hq-start", title: "All apps (Windows key or Ctrl+Space)", "aria-label": "All apps" }));
    dock.appendChild(h("span", { cls: "hq-sep" }));
    DOCK.forEach(function (k) { if (ACTIONS["open." + k]) dock.appendChild(ui("pick", [logo(k, 46), h("span", { cls: "hq-dock-l", text: TITLES[k].replace(/^Purser /, "") })], function () { open(k); }, { cls: "hq-dock-app", title: TITLES[k], "aria-label": TITLES[k] })); });
    var keys = function (e) { if (e.key === "Escape") close(); };
    o.textContent = "";
    o.appendChild(h("div", { cls: "hq", role: "dialog", "aria-label": "Purser OS" },
      h("canvas", { id: "home-net", cls: "hq-net", "aria-hidden": "true" }),
      h("header", { cls: "hq-strip" }, h("span", { cls: "hq-brand" }, h("img", { src: "/mark.svg", alt: "", width: "16", height: "16" }), "PURSER OS"), h("span", { cls: "hq-mid", text: "WORKSTATION" }), ui("pick", [icon("search"), "Search", h("kbd", { text: "Ctrl K" })], function () { close(); palette(); }, { cls: "hq-search" }), utc, ui("pick", "Enter the desk", close, { cls: "hq-enter" })),
      h("section", { cls: "hq-time" }, clock, date, h("div", { cls: "hq-hello", text: greet + "." }), world),
      widget,
      h("div", { cls: "hq-foot" }, dock, h("div", { cls: "hq-hint", text: "⊞ Windows key or Ctrl+Space: every app · Ctrl K: every action · Esc: the desk" }))));
    o.classList.add("home-on"); o.hidden = false;
    document.addEventListener("keydown", keys);
    setTimeout(function () { if (window.__purserHomeNet) window.__purserHomeNet(); }, 0);
  }
  /** Every app of the role as a launcher grid, by section: the desk's own app drawer (each is also an app of the OS). */
  function launcher() {
    var o = document.getElementById("overlay"), grid = h("div", { cls: "lx-grid" }), tiles = [], sec = null, n = 0;
    var close = function () { o.hidden = true; o.textContent = ""; o.onclick = null; o.classList.remove("lx-on"); };
    // By cluster: security, money and agents, work, system; each cluster in its own colour.
    ["red", "navy", "black", "white"].forEach(function (fam) {
      var apps = APPS.filter(function (a) { return ACTIONS["open." + a[0]] && (FAMILY_OF[a[0]] || "navy") === fam; }); if (!apps.length) return;
      sec = h("div", { cls: "lx-sec lx-" + fam }, h("h3", { text: FAMILY[fam].name.toUpperCase() }), h("div", { cls: "lx-row" })); grid.appendChild(sec);
      apps.forEach(function (a) {
        var act2 = ACTIONS["open." + a[0]];
        var b = ui("pick", [logo(a[0], 58), h("span", { text: a[1] })], function () { close(); go(a[0]); }, { cls: "lx-app", title: act2.hint || a[1], style: "animation-delay:" + (n++ * 14) + "ms" });
        tiles.push({ el: b, key: (a[1] + " " + a[0] + " " + (act2.hint || "")).toLowerCase(), app: a[0] }); sec.lastChild.appendChild(b);
      });
    });
    var q = h("input", { cls: "lx-q", type: "search", placeholder: "Find an app", "aria-label": "Find an app" });
    var filter = function () { var v = q.value.toLowerCase().trim(), first = null; tiles.forEach(function (t) { var hit = !v || t.key.indexOf(v) >= 0; t.el.hidden = !hit; if (hit && !first) first = t; }); Array.prototype.forEach.call(grid.children, function (sx) { sx.hidden = !Array.prototype.some.call(sx.lastChild.children, function (c) { return !c.hidden; }); }); return first; };
    q.addEventListener("input", filter);
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") { var f = filter(); if (f) { close(); go(f.app); } } if (e.key === "Escape") close(); });
    o.textContent = ""; o.classList.add("lx-on");
    o.appendChild(h("div", { cls: "lx", role: "dialog", "aria-label": "All apps" }, h("div", { cls: "lx-head" }, h("b", { text: "All apps" }), q), grid));
    o.hidden = false; q.focus();
    o.onclick = function (e) { if (e.target === o) close(); };
  }
  // The Windows (Super) key alone, or Ctrl+Space, opens the app drawer; in an app's own window GNOME keeps Super for itself.
  (function () { var lone = false;
    document.addEventListener("keydown", function (e) { lone = e.key === "Meta" || e.key === "OS"; if (e.ctrlKey && e.code === "Space") { e.preventDefault(); if (!WINDOW) launcher(); } });
    document.addEventListener("keyup", function (e) { if ((e.key === "Meta" || e.key === "OS") && lone && !WINDOW) launcher(); lone = false; });
  })();
  function palette() {
    var o = document.getElementById("overlay"), list = h("ul", { role: "listbox" }), sel = 0, shown = [];
    var input = h("input", { type: "search", placeholder: "Type an app or an action…", "aria-label": "Search actions" });
    var take = function (a) { o.hidden = true; o.textContent = ""; if (a.kind === "open") go(a.app); else { go(a.app); setTimeout(function () { var b = document.querySelector('[data-action="' + a.id + '"]'); if (b) { b.scrollIntoView({ block: "center" }); b.focus(); if (!a.needs) b.click(); } }, 400); } };
    var draw = function () {
      var q = input.value.toLowerCase().trim(); list.textContent = "";
      shown = Object.keys(ACTIONS).map(function (k) { return ACTIONS[k]; }).filter(function (a) { return !q || (a.label + " " + a.hint + " " + a.app).toLowerCase().indexOf(q) >= 0; }).slice(0, 40);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      shown.forEach(function (a, i) { list.appendChild(h("li", null, ui("pick", [icon(a.kind === "open" ? a.app : a.kind === "task" ? "play" : "key"), h("span", null, h("div", { text: a.label }), h("div", { cls: "hint", text: a.hint })), a.gate === "pin+key" ? h("span", { cls: "tag warn", text: "PIN + key" }) : h("span", { cls: "kbd", text: a.kind === "open" ? "Open" : "Run" })], function () { take(a); }, { "aria-selected": i === sel ? "true" : "false", "data-id": a.id }))); });
    };
    input.addEventListener("input", function () { sel = 0; draw(); });
    input.addEventListener("keydown", function (e) { if (e.key === "ArrowDown") { sel = Math.min(sel + 1, shown.length - 1); draw(); e.preventDefault(); } if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); } if (e.key === "Enter" && shown[sel]) take(shown[sel]); });
    o.textContent = ""; o.appendChild(h("div", { cls: "palette", role: "dialog", "aria-label": "Command palette" }, input, list)); o.hidden = false; draw(); input.focus();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Shared pieces
  function lvl(x) { return x === "ok" || x === "ready" || x === "authenticated" || x === "success" || x === "enforcing" || x === true ? "ok" : x === "warn" || x === "sealed" || x === "connecting" || x === "running" || x === "waiting" ? "warn" : x === "bad" || x === "down" || x === "degraded" || x === "failure" || x === "incident" ? "bad" : "off"; }
  function pill(level, text) { return h("span", { cls: "pill" }, h("span", { cls: "dot " + level }), text); }
  function kv(rows) { var d = h("dl", { cls: "kv" }); rows.forEach(function (r) { d.appendChild(h("dt", { text: r[0] })); d.appendChild(h("dd", { cls: r[2] ? r[2] + "-t" : "", text: r[1] })); }); return d; }
  function head(title, lede, right) { return h("div", { cls: "row between", style: "align-items:flex-start;margin-bottom:6px" }, h("div", null, h("h1", { text: title }), lede ? h("p", { cls: "lede", text: lede }) : null), right || null); }
  function ring(value, color, label) {
    var r = 26, c = 2 * Math.PI * r, g = s("svg", { viewBox: "0 0 66 66", class: "ring", role: "img", "aria-label": label + " " + value });
    g.appendChild(s("circle", { cx: 33, cy: 33, r: r, fill: "none", stroke: "rgba(157,184,255,.14)", "stroke-width": 6 }));
    g.appendChild(s("circle", { cx: 33, cy: 33, r: r, fill: "none", stroke: color, "stroke-width": 6, "stroke-linecap": "round", "stroke-dasharray": (c * value / 100) + " " + c, transform: "rotate(-90 33 33)" }));
    var t = s("text", { x: 33, y: 38, "text-anchor": "middle", fill: "#f3f6fc", "font-size": "17", "font-weight": "700", "font-family": "Inter" }); t.textContent = String(value); g.appendChild(t);
    return h("div", { style: "text-align:center" }, g, h("div", { cls: "tag", style: "border:0;padding:2px 0", text: label }));
  }
  /** The companion's face (the shield with the feather), drawn as in the top bar: its mood's colour. */
  function pet(mood) {
    var col = { calm: "#34d399", alert: "#f87171", note: "#f5b544", nudge: "#6ea8ff", sleep: "#94a3b8" }[mood] || "#94a3b8";
    var g = s("svg", { viewBox: "0 0 48 48", "aria-hidden": "true" });
    g.appendChild(s("circle", { cx: 24, cy: 24, r: 22, fill: col, opacity: ".12" }));
    g.appendChild(s("path", { d: "M37 26c0 8-5.6 12-12.3 14.3a1.6 1.6 0 0 1-1.1 0C17 38 11 34 11 26V14.4a1.6 1.6 0 0 1 1.6-1.6c3.2 0 7.2-1.9 10-4.4a1.9 1.9 0 0 1 2.4 0c2.8 2.5 6.8 4.4 10 4.4a1.6 1.6 0 0 1 1.6 1.6z", fill: "#121a2e", stroke: col, "stroke-width": "2" }));
    g.appendChild(s("circle", { cx: 19.5, cy: 24, r: mood === "sleep" ? 0.9 : 1.9, fill: "#f3f6fc" }));
    g.appendChild(s("circle", { cx: 28.5, cy: 24, r: mood === "sleep" ? 0.9 : 1.9, fill: "#f3f6fc" }));
    g.appendChild(s("path", { d: mood === "alert" ? "M20 31.5q4-2.5 8 0" : mood === "calm" || mood === "note" ? "M20 30q4 3 8 0" : "M20.5 30.5h7", stroke: "#f3f6fc", "stroke-width": "1.7", fill: "none", "stroke-linecap": "round" }));
    g.appendChild(s("path", { d: "M31 9.5c3.5-1 6 .5 7 3-2.6.1-4.4-.3-7-3z", fill: col, opacity: ".9" }));
    return g;
  }
  function tabs(list, cur, onPick) { var t = h("div", { cls: "tabs", role: "tablist" }); list.forEach(function (x) { t.appendChild(ui("tab", x[1], function () { onPick(x[0]); }, { role: "tab", "aria-selected": x[0] === cur ? "true" : "false" })); }); return t; }
  function empty(msg) { return h("div", { cls: "card low muted", text: msg }); }
  function fail(r) { return h("div", { cls: "banner warn" }, h("span", { cls: "dot warn" }), h("div", null, h("b", { text: "No answer. " }), r.message || "purser-desk did not answer; nothing is shown as safe without it.")); }

  // ---------------------------------------------------------------------------------------------------------------
  // Security Center
  /** The globe's ring (src/ui/globe.ts, console): each remote end of an established connection once, by scope and
   *  service; the firewall's top refused sources. Loopback is left out; nothing is geolocated. */
  function orbitOf(n, f) {
    if (!n || !n.ok) return { ends: [], refused: [], note: "Connections not read: " + String((n && n.message) || "no answer").slice(0, 80) };
    var seen = Object.create(null), ends = [], order = { internet: 0, local: 1 };
    n.data.conns.forEach(function (c) { if (c.state !== "established" || c.scope === "loopback") return; var k = c.remote + ":" + c.rport; if (seen[k]) return; seen[k] = 1; ends.push({ k: k, s: c.scope, v: c.service, e: c.encrypted, p: c.process }); });
    ends.sort(function (a, b) { return (order[a.s] - order[b.s]) || String(a.v).localeCompare(String(b.v)) || a.k.localeCompare(b.k); });
    var fw = f && f.ok ? f.data : null;
    return { ends: ends.slice(0, 28), refused: fw ? fw.sources.slice(0, 6).map(function (x) { return { k: x.key, n: x.n }; }) : [], note: ends.length + " endpoints · " + (fw ? fw.total + " refused in the last hour" : "firewall not read") + " · placed by scope and service, not by location" };
  }
  function viewSecurity(sub) {
    sub = sub || "home";
    if (sub === "safe") {
      // ui/safe.js: asked and drawn on its own, so it still answers (or says it cannot) when the Security Center's read fails.
      var sb = h("div", { cls: "stack" }, h("div", { cls: "row between" }, h("h1", { text: "Is this laptop safe?" }), ui("nav", "All of the Security Center", function () { go("security"); }, { cls: "btn" })));
      window.PurserSafe.mount(sb, { h: h, ui: ui, call: peek, go: go, sample: SAMPLE, can: function (app) { return !!ACTIONS["open." + app]; } });
      return Promise.resolve(sb);
    }
    return read("security").then(function (r) {
      var box = h("div", { cls: "stack" });
      add(box, verdictBand(r.ok ? r.data : null));
      box.appendChild(tabs([["home", "Home"], ["safe", "Is it safe?"], ["guard", "Guard"], ["sentinel", "Sentinel"], ["redteam", "Red team"], ["selfaudit", "Self-audit"], ["tamper", "Tamper"], ["defense", "Defense"], ["updates", "Updates"], ["keys", "Keys"], ["activity", "Activity"]], sub, function (x) { go("security", x); }));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data;
      if (sub === "home") {
        var st = d.state, live = JSON.stringify([st.vault.state === "ready" ? "up" : st.vault.state === "unknown" ? "unknown" : "down", st.n1 === "authenticated" ? "up" : st.n1 === "down" ? "down" : "unknown"]);
        var globeC = h("canvas", { id: "globe", "data-live": live, "aria-label": "Trust network: this ThinkPad and N1, and this machine's live connections" });
        var hero = h("section", { cls: "card hero" },
          h("div", { cls: "copy" },
            h("div", { cls: "eyebrow" }, h("span", { cls: "dot " + (d.overall === "ok" ? "ok" : d.overall === "alert" ? "bad" : "warn") }), "Purser OS Workstation"),
            h("h1", null, "Your own world,", h("br"), h("span", { cls: "grad", text: "verified." })),
            h("p", { cls: "muted", style: "max-width:360px", text: "The desktop runs the signed image; the vault holds the CFO's key and notary N2 behind a VM boundary. Each tile is a live answer: green only when it says so." }),
            h("div", { cls: "tiles" },
              tile("Image", d.image.signed ? "Signed, verified" : "NOT verified", d.image.booted + " · " + d.image.digest, d.image.signed ? "ok" : "bad"),
              tile("Vault", { ready: "Ready, measured", sealed: "Sealed", degraded: "Degraded", down: "Not running", unknown: "Not checked" }[st.vault.state], "Firecracker microVM · vsock API only", lvl(st.vault.state)),
              tile("N2 → N1", { authenticated: "Authenticated", connecting: "Connecting", down: "Down", not_configured: "Not set up", unknown: "Not checked" }[st.n1], "TLS 1.3 + X25519MLKEM768, dial-out only", lvl(st.n1)))),
          globeC);
        box.appendChild(hero);
        var defs = h("div", { cls: "grid g4" });
        // Each defence a tile that opens where its own command reports it (Status), or the Updates tab.
        d.defences.forEach(function (x) {
          var lv = lvl(x.level), upd = /^updates?$/i.test(String(x.name)), can = upd || !!ACTIONS["open.status"];
          var body = [h("div", { cls: "row between" }, h("span", { cls: "lk-tk", text: x.name }), h("span", { cls: "dot " + lv })), h("div", { cls: "lk-tv " + lv + "-t", text: x.value }), h("div", { cls: "lk-ts", text: x.detail }), can ? h("span", { cls: "lk-tgo", text: upd ? "Updates →" : "Status →" }) : null];
          defs.appendChild(can ? ui("nav", body, function () { if (upd) go("security", "updates"); else go("status", "security"); }, { cls: "card low lk-tile " + lv, title: upd ? "Open Updates" : "Open Status: every protection as its own command reports it" }) : h("div", { cls: "card low lk-tile " + lv }, body));
        });
        box.appendChild(defs);
        box.appendChild(h("div", { cls: "grid g2" },
          h("div", { cls: "card" }, h("h2", { text: "Guard" }), kv([["Now", window.PurserSafe.guardWords(st.guard).text, window.PurserSafe.guardWords(st.guard).level], ["Proposals", String(st.guard.proposals || 0), st.guard.proposals ? "warn" : ""], ["Last pass", d.guard.last || "never"]]), h("div", { cls: "row", style: "margin-top:12px" }, act("task.guard.pass", function () { task({ kind: "guard.pass" }, function () { route(); }); }, { icon: "play" }))),
          h("div", { cls: "card" }, h("h2", { text: "Companion" }), h("div", { cls: "companion" }, pet(d.pet.mood), h("div", null, h("div", { style: "font-weight:600", text: d.pet.says }), h("div", { cls: "faint", style: "font-size:12px", text: "Click the companion in the top bar to open Ask Purser. Turn it off in Settings." }))))));
        setTimeout(function () { if (window.__purserGlobe) window.__purserGlobe(); }, 0);
        // The console around the globe: net.read and firewall.read every 5 s while the globe is on the page.
        var gSeen = false, gTimer = setInterval(orbit, 5000);
        function orbit() {
          if (globeC.isConnected) gSeen = true; else if (gSeen) { clearInterval(gTimer); return; }
          peek("net.read", {}, function (n) { peek("firewall.read", {}, function (f) { var o = orbitOf(n, f); globeC.setAttribute("data-orbit", JSON.stringify(o)); globeC.setAttribute("aria-label", "Trust network: this ThinkPad and N1. " + o.note); }); });
        }
        orbit();
      } else if (sub === "sentinel") {
        box.appendChild(head("Sentinel", "The guard over time: what it found, did and proposed, the tamper evidence, what each detector watches, Lockdown Mode, and the red team's committed results. It only tightens."));
        if (window.PurserSentinel) window.PurserSentinel.mount(box, { h: h, call: call, act: act, task: task, tile: tile, icon: icon });
      } else if (sub === "redteam" || sub === "selfaudit" || sub === "tamper") {
        // ui/redteam.js: the red team against this machine's own surfaces, the self-audit, the tamper timeline.
        box.appendChild(head(sub === "redteam" ? "Red team" : sub === "selfaudit" ? "Self-audit" : "Tamper timeline", sub === "redteam" ? "The repository's prompt-injection corpus against Ask, the Brain agent, the advisor and notes, through their own code, offline. Code judges each case; nothing injected may become an action." : sub === "selfaudit" ? "This machine as its networks see it, from what its own configuration proves: listening ports per interface, set-uid programs, SELinux, USB history, the honeyfiles. Nothing here reaches another host." : "Every sign that something was changed, refused or forced: the audit log, the journal, the guard, the seal and integrity checks, on one line."));
        // Each view named, never looked up by the route's text (CodeQL: no method chosen by a user-controlled name).
        var rt = window.PurserRedteam, rtView = rt && (sub === "redteam" ? rt.redteam : sub === "selfaudit" ? rt.selfaudit : rt.tamper);
        if (typeof rtView === "function") rtView(box, { h: h, call: call, peek: peek, act: act, tile: tile, icon: icon });
      } else if (sub === "guard") {
        box.appendChild(head("Guard", "This machine's own detectors: USBGuard blocks, wrong PINs, the journal's seal, a self-test that regressed, firewall bursts, the link to N1, Defense findings. It only tightens; undoing is the operator's."));
        box.appendChild(act("task.guard.pass", function () { task({ kind: "guard.pass" }, function () { route(); }); }, { icon: "play", primary: true }));
        var t = h("table", null, h("tr", null, h("th", { text: "When" }), h("th", { text: "Kind" }), h("th", { text: "Severity" }), h("th", { text: "What" })));
        d.guard.findings.forEach(function (f) { t.appendChild(h("tr", null, h("td", { cls: "mono", text: f.at.slice(5, 16).replace("T", " ") }), h("td", { text: f.kind }), h("td", null, h("span", { cls: "tag " + (f.severity === "critical" || f.severity === "high" ? "bad" : "warn"), text: f.severity })), h("td", { text: f.summary }))); });
        box.appendChild(h("div", { cls: "card" }, d.guard.findings.length ? t : h("p", { cls: "muted", text: d.state && d.state.guard && d.state.guard.state === "unknown" ? "Not checked: the guard's last pass is " + (d.guard.last ? "too old to speak for now (" + String(d.guard.last).slice(0, 16).replace("T", " ") + ")" : "not on record") + ". Start a pass." : "No findings." })));
      } else if (sub === "defense") {
        box.appendChild(head("Defense", "Read-only research on your own systems only, in the Firecracker sandbox, with your own Claude connection. Off until you switch it on; every scan needs your PIN and key."));
        if (d.defense.available === false) { box.appendChild(h("div", { cls: "card" }, h("p", { cls: "muted", text: d.defense.why }))); return box; }
        var tg = h("select", { "aria-label": "Target" }); d.defense.targets.forEach(function (x) { tg.appendChild(h("option", { value: x[0], text: x[1] })); });
        box.appendChild(h("div", { cls: "card row" }, h("span", { cls: "muted", text: "Target" }), tg, act("task.defense.scan", function () { task({ kind: "defense.scan", target: tg.value }); }, { icon: "play", primary: true })));
        var ft = h("table", null, h("tr", null, h("th", { text: "Severity" }), h("th", { text: "Target" }), h("th", { text: "Finding" })));
        d.defense.findings.forEach(function (f) { ft.appendChild(h("tr", null, h("td", null, h("span", { cls: "tag " + (f.severity === "high" ? "bad" : f.severity === "medium" ? "warn" : "info"), text: f.severity })), h("td", { cls: "mono", text: f.target }), h("td", { text: f.title }))); });
        box.appendChild(h("div", { cls: "card" }, h("h2", { text: "Findings (advice: nothing changes a setting)" }), ft));
      } else if (sub === "updates") {
        box.appendChild(head("Updates", "bootc pulls the signed Workstation image from GitHub's registry; containers-policy checks its sigstore signature against the owner's key before anything is staged. Staging and the restart wait for AC power or a charged battery and never happen during a call; bootc's own timer is masked, so nothing restarts unasked. Rolling back takes your PIN and key."));
        var upHealth = h("div", null), upBox = h("div", { cls: "sc-stack" }, h("p", { cls: "muted", text: "Reading bootc…" }));
        box.appendChild(upHealth); box.appendChild(upBox);
        peek("update.view", null, function (r) { upBox.textContent = ""; updatesView(upBox, r, d.updates); });
        peek("update.health", null, function (r) {
          if (!r.ok || !r.data || !r.data.updated || r.data.healthy) return;
          var bl = h("ul"); r.data.bad.slice(0, 8).forEach(function (x) { bl.appendChild(h("li", { text: x })); });
          upHealth.appendChild(h("div", { cls: "card", role: "alert" }, h("h2", { cls: "bad-t", text: "The new image failed purser doctor" }), bl,
            r.data.offerRollback ? h("div", { cls: "row" }, h("span", { cls: "muted", text: "Roll back to the previous image, with your PIN and key:" }), act("call.update.rollback", function () { call("update.rollback", null, function () { route(); }); })) : h("p", { cls: "muted", text: "No verified previous image to roll back to: open Status." })));
        });
      } else if (sub === "keys") {
        box.appendChild(head("Keys", "Where every key lives. Secrets are sealed to the TPM (systemd-creds) or held in the vault; none is ever shown again."));
        var kt = h("table", null, h("tr", null, h("th", { text: "Key" }), h("th", { text: "Where" }), h("th", { text: "State" }), h("th", { text: "Rotation" })));
        d.keys.forEach(function (k) { kt.appendChild(h("tr", null, h("td", { text: k.name }), h("td", { cls: "muted", text: k.where }), h("td", null, pill(lvl(k.level), k.state)), h("td", { cls: k.due ? "warn-t" : "muted", text: k.rotation }))); });
        box.appendChild(h("div", { cls: "card" }, kt));
        box.appendChild(h("div", { cls: "row" }, act("call.vault.status", function () { call("vault.status", null, function (r2) { if (r2.ok) toast("Vault: " + r2.data.vault + ", key host " + r2.data.key_host + ", N2 " + r2.data.n2, "ok"); }); }), act("open.settings", function () { go("settings"); }, { label: "Seal a token in Settings" })));
      } else {
        box.appendChild(head("Activity", "The security log: Purser's units, the vault, USBGuard, firewalld, SELinux denials, from the journal. Read-only."));
        var at = h("table", null, h("tr", null, h("th", { text: "When" }), h("th", { text: "Unit" }), h("th", { text: "Message" })));
        d.activity.forEach(function (e) { at.appendChild(h("tr", null, h("td", { cls: "mono", text: e.at }), h("td", null, h("span", { cls: "dot " + lvl(e.level), style: "display:inline-block;margin-right:8px" }), e.unit), h("td", { cls: "muted", text: e.message }))); });
        box.appendChild(h("div", { cls: "card" }, at));
      }
      return box;
    });
  }
  /** The Updates center (src/updates.ts): the three images with their signature verdicts, the staged image's notes
   *  (text from the image, never followed), the power and call rules, and the four actions, each with why it may not run. */
  function updatesView(box, r, u) {
    if (!r || !r.ok) {
      box.appendChild(h("div", { cls: "card" }, h("h2", { text: "bootc's status could not be read" }), h("p", { cls: "bad-t", text: (r && (r.message || r.reason)) || "no answer" }),
        u && u.booted ? kv([["Booted", u.booted.version + " · " + u.booted.digest], ["Signature", u.booted.signed ? "verified" : "NOT verified", u.booted.signed ? "ok" : "bad"]]) : null));
      box.appendChild(h("div", { cls: "card row" }, act("call.update.check", function () { call("update.check", null, function () { route(); }); })));
      return;
    }
    var v = r.data;
    function card(title, c, none) {
      if (!c) return h("div", { cls: "card" }, h("h2", { text: title }), h("p", { cls: "muted", text: none }));
      return h("div", { cls: "card" }, h("h2", { text: title }),
        kv([["Version", c.version || "not named"], ["Digest", c.digest.slice(0, 23) + "…"], ["Built", c.built ? c.built.slice(0, 10) : "not named"], ["Security version", c.svn === null ? "not named" : String(c.svn)], ["Signature", c.trust.verified ? "owner's key, verified" : "REFUSED", c.trust.verified ? "ok" : "bad"]]),
        h("p", { cls: c.trust.verified ? "faint" : "bad-t", text: c.trust.why }),
        c.rolledBackAt ? h("p", { cls: "warn-t", text: "This version failed its health check here on " + c.rolledBackAt.slice(0, 10) + " and was rolled back. It is not staged again by itself." }) : null);
    }
    box.appendChild(h("div", { cls: "grid g3" }, card("Booted", v.booted, ""), card("Staged", v.staged, "Nothing staged."), card("Rollback", v.rollback, v.rollbackQueued ? "Queued for the next restart." : "No previous image.")));
    if (v.assessment && v.assessment.why.length) {
      var al = h("ul"); v.assessment.why.forEach(function (x) { al.appendChild(h("li", { text: x })); });
      box.appendChild(h("div", { cls: "card" }, h("h2", { cls: v.assessment.level === "refuse" ? "bad-t" : "warn-t", text: v.assessment.level === "refuse" ? "Refused: this image will not be started" : "Before you restart" }), al));
    }
    if (v.notes) {
      var nl = h("ul"); if (v.notes.ok) v.notes.notes.notes.forEach(function (x) { nl.appendChild(h("li", { text: x })); });
      box.appendChild(h("div", { cls: "card" }, h("h2", { text: v.notes.ok ? "What is new: " + v.notes.notes.title : "Release notes" }), v.notes.ok ? nl : h("p", { cls: "muted", text: v.notes.reason }), h("p", { cls: "faint", text: "From the staged image's own files; shown as text." })));
    }
    box.appendChild(h("div", { cls: "card" }, kv([["Power", v.power.why, v.power.ok ? "ok" : "warn"], ["Call", v.call.why, v.call.ok ? "ok" : "warn"], ["Stage", v.can.stage.ok ? "may run now" : v.can.stage.why, v.can.stage.ok ? "ok" : "warn"], ["Restart to update", v.can.restart.ok ? "may run now" : v.can.restart.why, v.can.restart.ok ? "ok" : "warn"], ["Roll back", v.can.rollback.why, v.can.rollback.ok ? "" : "warn"]])));
    box.appendChild(h("div", { cls: "card row" }, h("span", { cls: "muted", text: "Automatic staging: " + (u && u.auto ? "every 6 hours, signed images only, same rules" : "off") + (u ? " · last check " + u.last_check : "") }), h("span", { style: "flex:1" }),
      act("call.update.check", function () { call("update.check", null, function () { route(); }); }),
      act("call.update.stage", function () { call("update.stage", null, function () { route(); }); }, { primary: !v.staged }),
      v.staged ? act("call.update.restart", function () { call("update.restart"); }, { primary: v.can.restart.ok }) : null,
      v.rollback ? act("call.update.rollback", function () { call("update.rollback", { to: v.rollback.digest }, function () { route(); }); }) : null));
  }
  /** The Security Center's one verdict (ui/look.js verdict(): all good only on a live answer where every check holds;
   *  a sample is never green). Each reason opens where to act; with none, a guard pass and a fresh read. */
  function verdictBand(d) {
    var L = window.__purserLook; if (!L || typeof L.verdict !== "function") return null;
    var v = L.verdict(d, { live: !SAMPLE }), list = h("div", { cls: "lk-reasons" });
    v.reasons.slice(0, 6).forEach(function (x) {
      var label = [h("span", { cls: "dot " + (x.level === "act" ? "bad" : "warn") }), h("span", { cls: "lk-rt", text: x.text })];
      list.appendChild(ACTIONS["open." + x.app] ? ui("nav", label.concat(h("span", { cls: "lk-go", text: "→" })), function () { go(x.app, x.sub); }, { cls: "lk-reason " + x.level }) : h("div", { cls: "lk-reason " + x.level }, label));
    });
    if (v.reasons.length > 6) list.appendChild(h("div", { cls: "lk-more faint", text: "+" + (v.reasons.length - 6) + " more in the tabs below" }));
    var side = v.reasons.length ? list : h("div", { cls: "lk-reasons" }, act("task.guard.pass", function () { task({ kind: "guard.pass" }, function () { route(); }); }, { icon: "play" }), ui("nav", "Read again", function () { route(); }, { cls: "btn" }));
    return h("section", { cls: "lk-verdict " + v.tone, role: "status", "aria-live": "polite", "data-verdict": v.level },
      h("div", { cls: "lk-orb", "aria-hidden": "true" }, icon("security")),
      h("div", { cls: "lk-vcopy" }, h("div", { cls: "lk-vk", text: "Security verdict · " + (SAMPLE ? "sample data" : "live") }), h("div", { cls: "lk-vt", text: v.title }), h("div", { cls: "lk-vl", text: v.line })),
      side);
  }
  function tile(k, v, sub, level) { return h("div", { cls: "tile" }, h("div", { cls: "row between" }, h("div", { cls: "k", text: k }), h("span", { cls: "dot " + level })), h("div", { cls: "v " + level + "-t", text: v }), h("div", { cls: "s", text: sub })); }

  // ---------------------------------------------------------------------------------------------------------------
  // Status: the security panel (every protection, as its own command reports it) and the owner's own uptime monitor
  // (purser-uptime: Purser's public hosts, the N1 link, N2, the witness and the vault, seen from this laptop)
  function stateLevel(x) { return x === "up" ? "ok" : x === "degraded" ? "warn" : x === "down" ? "bad" : "off"; }
  function pctText(x) { return x === null || x === undefined ? "—" : (Math.round(x * 100) / 100).toFixed(2) + " %"; }
  function msText(x) { return x === null || x === undefined ? "—" : Math.round(x) + " ms"; }
  // purser doctor's last result (first boot's, or the last `purser doctor --save`): the problems first, each with its fix.
  function doctorCard(doc, compact) {
    if (!doc) return h("div", { cls: "card low", "data-doctor": "none" }, h("h2", { style: "margin:0", text: "Self-check (purser doctor)" }), h("p", { cls: "muted", style: "margin:6px 0 0", text: "No result yet. Run purser doctor --save in a terminal; first boot runs it once by itself." }));
    var lv = function (x) { return x === "bad" ? "bad" : x === "warn" ? "warn" : "ok"; };
    var title = { ok: "Everything checks out", warn: "Works, with something to look at", bad: "Something is broken" }[doc.overall] || "Not known";
    var list = h("ul", { cls: "plain" }, doc.problems.slice(0, compact ? 5 : 30).map(function (x) { return h("li", { style: "margin:8px 0", "data-check": x.id }, pill(lv(x.level), x.label), h("div", { cls: "muted", style: "font-size:13px;margin-top:2px", text: x.detail }), x.fix ? h("div", { cls: "mono faint", style: "font-size:12px;margin-top:2px", text: "fix: " + x.fix }) : null); }));
    return h("div", { cls: "card", "data-doctor": doc.overall }, h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: "Self-check (purser doctor)" }), pill(lv(doc.overall), title)),
      h("p", { cls: "faint", style: "margin:6px 0 0;font-size:12px", text: doc.summary.ok + " fine · " + doc.summary.warn + " to look at · " + doc.summary.bad + " broken · " + (doc.as === "root" ? "first boot" : "your session") + " · " + String(doc.at).slice(0, 16).replace("T", " ") + " UTC · run again: purser doctor --save" }),
      doc.problems.length ? list : null);
  }
  // Settings, Privacy and lock: the lock's timers now, which ones Purser's policy locks and why (read-only), as rows.
  function lockCard(l) {
    var note = "Locked by policy means Purser OS sets it, for the reason beside it. Read-only here.";
    if (!l) return settingsSection("Screen lock", [settingsRow("Screen lock", "Not known on this machine.")], { card: "lock", note: note });
    var rows = l.rows.map(function (r) {
      var row = settingsRow(r.label, r.why || null, [h("span", { cls: "mono st-val", text: r.value }), r.locked === null ? pill("off", "not known") : r.locked ? pill("info", "locked by policy") : pill("ok", "yours to change")]);
      row.setAttribute("data-lock", r.id);
      return row;
    });
    rows.push(h("p", { cls: "st-card-foot", text: "Always at once: " + l.instant.join(", ") + ". " + l.policy }));
    return settingsSection("Screen lock", rows, { card: "lock", note: note });
  }
  function viewStatus(sub) {
    sub = sub === "uptime" ? "uptime" : "security";
    return read("status").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(tabs([["security", "Security"], ["uptime", "Uptime"]], sub, function (x) { go("status", x); }));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data;
      if (sub === "security") {
        var p = d.posture;
        box.appendChild(head("Security", "Each line is what this laptop's own commands report now: the monitor, the firewall, Secure Boot and the TPM (bootctl), the kernel's lockdown, updates, the vault, USB, the audit, file integrity and the tamper seal. Green only on a live, good answer."));
        box.appendChild(h("div", { cls: "banner" + (p.overall === "alert" ? " bad" : p.overall === "attention" ? " warn" : "") }, h("span", { cls: "dot " + (p.overall === "ok" ? "ok" : p.overall === "alert" ? "bad" : p.overall === "attention" ? "warn" : "off") }), h("div", null, h("b", { text: { ok: "All protections hold. ", attention: "Something waits for you. ", alert: "Needs attention now. ", unknown: "No live answer. " }[p.overall] }), p.rows.filter(function (x) { return x.level === "bad" || x.level === "warn"; }).map(function (x) { return x.label; }).join(" · "))));
        var grid = h("div", { cls: "grid g4" });
        p.rows.forEach(function (x) { grid.appendChild(h("div", { cls: "card low", "data-row": x.id }, h("div", { cls: "row between" }, h("span", { cls: "faint", style: "font-size:12px;letter-spacing:.08em;text-transform:uppercase", text: x.label }), h("span", { cls: "dot " + x.level })), h("div", { cls: x.level + "-t", style: "font-weight:650;font-size:16px;margin-top:4px", text: x.value }), h("div", { cls: "faint", style: "font-size:12px", text: x.detail }))); });
        box.appendChild(grid);
        box.appendChild(doctorCard(d.doctor, false));
      } else {
        var u = d.uptime;
        box.appendChild(head("Uptime", "Purser's public hosts, the notary link, N2, the witness and the vault, probed every minute from this laptop: the owner's own vantage point, independent of any cloud-side monitor. Down after two failed rounds in a row; a notification when something goes down and when it recovers."));
        if (!u) { box.appendChild(empty("purser-uptime has not reported yet (systemctl status purser-uptime).")); return box; }
        var t = h("table", null, h("tr", null, h("th", { text: "Probe" }), h("th", { text: "Now" }), h("th", { text: "Since" }), h("th", { text: "24 h" }), h("th", { text: "7 days" }), h("th", { text: "Latency" }), h("th", { text: "Median 24 h" })));
        u.probes.forEach(function (x) { t.appendChild(h("tr", { "data-probe": x.id }, h("td", { text: x.label }), h("td", null, pill(stateLevel(x.state), x.state === "off" ? "not here" : x.state)), h("td", { cls: "mono faint", text: x.since ? x.since.slice(5, 16).replace("T", " ") : "—" }), h("td", { cls: "mono", text: pctText(x.uptime_24h) }), h("td", { cls: "mono", text: pctText(x.uptime_7d) }), h("td", { cls: "mono", text: msText(x.last_ms) }), h("td", { cls: "mono", text: msText(x.p50_ms_24h) }))); });
        box.appendChild(h("div", { cls: "card" }, h("h2", { text: "Probes · last round " + u.at.slice(11, 16) + " UTC" }), t));
        var it = h("table", null, h("tr", null, h("th", { text: "From" }), h("th", { text: "To" }), h("th", { text: "Probe" }), h("th", { text: "What" })));
        u.incidents.forEach(function (x) { it.appendChild(h("tr", null, h("td", { cls: "mono", text: x.from.slice(5, 16).replace("T", " ") }), h("td", { cls: x.to ? "mono" : "mono bad-t", text: x.to ? x.to.slice(5, 16).replace("T", " ") + " (" + x.minutes + " min)" : "still down" }), h("td", { text: x.label }), h("td", { cls: "muted", text: x.detail }))); });
        box.appendChild(h("div", { cls: "card" }, h("h2", { text: "Last incidents" }), u.incidents.length ? it : h("p", { cls: "muted", text: "No incident in the last 7 days." })));
      }
      return box;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Approvals
  function viewApprovals() {
    return read("approvals").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(head("Approvals", "These payments wait for the CFO. Face ID on the phone signs the exact terms you see here, and only those are paid. This laptop cannot approve.", act("call.approvals.refresh", function () { route(); })));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data;
      if (d.waiting.length) box.appendChild(h("ol", { cls: "xt-steps" }, h("li", { text: "Open the request in Purser Cloud on the CFO's phone." }), h("li", { text: "Compare the amount, who is paid and the account with these." }), h("li", { text: "Sign there with Face ID. This laptop only watches." })));
      if (!d.waiting.length) box.appendChild(empty("No approvals waiting."));
      d.waiting.forEach(function (p, nth) {
        // P2 483: wait for the CFO's Face ID (approvals.wait follows the entry in Purser Cloud's queue); display only.
        var slot = h("div", { cls: "lk-wait-slot" }), terms = h("div", { cls: "xt" }), shown = null, said = p;
        var big = p.amount ? h("div", { cls: "amount", text: ((p.currency || "") + " " + p.amount).trim() }) : h("div", { cls: "muted", text: "Amount: in Purser Cloud" }), to = h("div", { cls: "xt-payee", text: p.payee ? "to " + p.payee : "" }), memo = h("div", { cls: "muted", text: p.memo });
        // The exact terms, hashed again on this laptop (src/exactTerms.ts): every signed field, or why they are not shown.
        // The first eight at once; a longer queue is read one by one, when asked.
        var readTerms = function () {
          terms.textContent = ""; terms.appendChild(h("p", { cls: "xt-say", text: "Reading the exact terms\u2026" }));
          peek("approvals.terms", { proposal_id: p.proposal_id }, function (r3) {
            terms.textContent = "";
            if (!r3 || !r3.ok || !r3.data || !Array.isArray(r3.data.rows)) { terms.appendChild(h("p", { cls: "xt-say xt-no", role: "alert", text: "The exact terms are not shown: " + ((r3 && r3.message) || "no answer") })); return; }
            shown = r3.data.terms_sha256;
            // The large line is what Face ID signs: the list's own figure can be the invoice's total, before a credit.
            if (r3.data.amount) { big.className = "amount"; big.textContent = r3.data.amount; }
            if (r3.data.payee) to.textContent = "to " + r3.data.payee;
            // The signed description stands below now: "the supplier's text is not shown here" would no longer be true.
            if (p.kind === "invoice") memo.textContent = "";
            said = Object.assign({}, p, { terms_sha256: shown, payee: r3.data.payee || p.payee }, r3.data.amount ? { currency: "", amount: r3.data.amount } : {});
            var row = function (x) { return h("div", null, h("dt", { text: x.label, title: x.path }), h("dd", { text: x.path === "expires_at" ? localWhen(x.value) : x.value })); }, first = r3.data.rows.filter(function (x) { return x.first; }), rest = r3.data.rows.filter(function (x) { return !x.first; });
            add(terms, [h("h3", { text: "What Face ID signs" }), h("dl", { cls: "xt-rows" }, first.map(row)),
              rest.length ? h("details", null, h("summary", { text: "Also signed: " + rest.length + " more field" + (rest.length === 1 ? "" : "s") }), h("dl", { cls: "xt-rows" }, rest.map(row))) : null,
              h("p", { cls: "xt-say" }, "This laptop worked out the hash of these terms itself. The phone signs the same one: ", h("code", { cls: "xt-hash", text: shown.replace(/(.{8})(?=.)/g, "$1 ") }))]);
          });
        };
        if (!/^unreadable-/.test(p.proposal_id)) { if (nth < 8) readTerms(); else terms.appendChild(act("call.approvals.terms", readTerms)); }
        var startWait = function (btn) {
          if (btn) btn.disabled = true;
          slot.textContent = ""; slot.appendChild(waitPanel("waiting", said, null));
          call("approvals.wait", { proposal_id: p.proposal_id, terms_sha256: shown || undefined }, function (r2) {
            if (btn) btn.disabled = false;
            var out = r2 && r2.ok && r2.data && typeof r2.data.outcome === "string" ? r2.data.outcome : "failed";
            slot.textContent = ""; slot.appendChild(waitPanel(out, said, act("call.approvals.wait", function (b) { startWait(b); }, { label: "Wait again", icon: "key" })));
          });
        };
        box.appendChild(h("section", { cls: "card appr", "data-proposal": p.proposal_id },
          h("div", null, h("div", { cls: "row" }, h("span", { cls: "tag", text: "Waits for Face ID" }), h("span", { cls: "xt-id", text: p.proposal_id + (p.expires_at ? " \u00b7 sign before " + localWhen(p.expires_at) : p.due ? " \u00b7 due " + p.due : p.filed_at ? " \u00b7 filed " + localWhen(p.filed_at) : "") })),
            big, to, memo),
          h("div", { cls: "lk-appr-acts" },
            act("call.approvals.wait", function (b) { startWait(b); }, { icon: "key", primary: true }),
            act("call.approvals.send_to_vault", function () { call("approvals.send_to_vault", { proposal_id: p.proposal_id, kind: p.kind || "invoice" }); }, { icon: "ext" })),
          slot,
          terms));
      });
      box.appendChild(h("div", { cls: "banner" }, h("span", { cls: "dot " + lvl(d.vault.vault) }), h("div", null, h("b", { text: "Vault " + d.vault.vault + ". " }), "Key host " + d.vault.key_host + " · security key " + d.vault.fido2 + " · N2 " + d.vault.n2 + " · " + d.vault.pending + " on its screen now. The strongest setup is still N2 on separate hardware.")));
      return box;
    });
  }

  /** A moment in this laptop's own time, as a person writes it. */
  function localWhen(iso) { var t = new Date(iso); return isFinite(t) ? t.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : String(iso); }
  /** What the Approvals app shows while a payment waits on the CFO, and after (ui/look.js waitView: no outcome is ever
   *  green, this machine cannot verify an approval). The amount, payee and terms hash are the ones shown, as data. */
  function waitPanel(key, p, again) {
    var L = window.__purserLook, w = L && typeof L.waitView === "function" ? L.waitView(key) : { key: "failed", tone: "warn", title: "Waiting", line: "This window cannot approve.", again: false };
    var phone = s("svg", { viewBox: "0 0 40 64", class: "lk-phone", "aria-hidden": "true" }, s("rect", { x: "3", y: "2", width: "34", height: "60", rx: "8" }), s("path", { d: "M12 28v-4h4M24 24h4v4M28 36v4h-4M16 40h-4v-4M17 29v2M23 29v2M17 35q3 2 6 0", class: "lk-face" }));
    return h("div", { cls: "lk-wait " + w.tone + (w.key === "waiting" ? " on" : ""), role: "status", "aria-live": "polite", "data-wait": w.key },
      h("div", { cls: "lk-wait-dev" }, w.key === "waiting" ? [h("i", { cls: "lk-ring" }), h("i", { cls: "lk-ring r2" })] : null, phone),
      h("div", { cls: "lk-wait-copy" }, h("div", { cls: "lk-vk", text: "Display only · this machine cannot approve" }), h("div", { cls: "lk-vt", text: w.title }), h("div", { cls: "lk-vl", text: w.line }),
        h("div", { cls: "hash", text: ((p.currency || "") + " " + (p.amount || "amount in Purser Cloud")).trim() + (p.payee ? " to " + p.payee : "") + (p.terms_sha256 ? " · terms " + String(p.terms_sha256).slice(0, 12) + "…" : "") })),
      w.again ? again : null);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Purser Cloud
  function viewCloud() {
    return read("cloud").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(head("Purser Cloud", "Live from your Cloud: its health, Sentinel's scores, approvals waiting. The console opens in its own confined browser profile, which reaches only the Cloud host; you sign in with your passkey.", h("div", { cls: "row" }, act("call.cloud.sign_in", function () { call("cloud.sign_in"); }), act("call.cloud.open_console", function () { call("cloud.open_console"); }, { primary: true, icon: "ext" }))));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data;
      box.appendChild(h("div", { cls: "grid g4" },
        h("div", { cls: "card" }, h("div", { cls: "faint", text: "Health" }), h("div", { style: "margin-top:8px" }, pill(lvl(d.health.state), d.health.label)), h("div", { cls: "faint mono", style: "margin-top:8px", text: d.host })),
        h("div", { cls: "card row", style: "justify-content:space-around" }, d.sentinel.design === null ? h("div", null, h("div", { cls: "faint", text: "Sentinel scores" }), h("p", { cls: "muted", style: "font-size:12.5px", text: "Not available on this machine: the console shows them." })) : ring(d.sentinel.design, "#6ea8ff", "Design"), d.sentinel.operation === null ? null : ring(d.sentinel.operation, "#34d399", "Operation")),
        h("div", { cls: "card" }, h("div", { cls: "faint", text: "Approvals waiting" }), h("div", { style: "font-size:40px;font-weight:720;letter-spacing:-.03em", cls: d.approvals_waiting ? "warn-t" : "", text: d.approvals_waiting === null || d.approvals_waiting === undefined ? "Not read" : String(d.approvals_waiting) }), act("open.approvals", function () { go("approvals"); })),
        h("div", { cls: "card" }, h("div", { cls: "faint", text: "Session" }), h("div", { style: "margin-top:8px" }, d.session ? pill(d.session.signed_in ? "ok" : "off", d.session.signed_in ? "Signed in with a passkey" : "Not signed in") : pill("off", "Not known from here")), h("div", { cls: "faint", style: "font-size:12px;margin-top:8px", text: d.session ? d.session.note : "The confined browser profile holds the session; this machine does not read it." }))));
      var sg = h("table", null, h("tr", null, h("th", { text: "Signal" }), h("th", { text: "State" }), h("th", { text: "Detail" })));
      if (!d.signals.length) sg.appendChild(h("tr", null, h("td", { colspan: "3", cls: "muted", text: "None reported to this machine." })));
      d.signals.forEach(function (x) { sg.appendChild(h("tr", null, h("td", { text: x.name }), h("td", null, pill(lvl(x.level), x.state)), h("td", { cls: "muted", text: x.detail }))); });
      box.appendChild(h("div", { cls: "grid g2" }, h("div", { cls: "card" }, h("h2", { text: "Runtime signals" }), sg), h("div", { cls: "card" }, h("h2", { text: "Sentinel's next steps" }), h("ol", { cls: "muted" }, d.sentinel.next.map(function (n) { return h("li", { text: n, style: "margin-bottom:6px" }); })), act("task.cloud.status", function () { task({ kind: "cloud.status" }, function () { route(); }); }))));
      return box;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Ask Purser
  function viewAsk() {
    // Ask Purser, second generation (askpurser.js): streamed, Claude or Local AI, private data only to Local AI.
    if (window.PurserAsk) { var ak = h("div", { cls: "stack" }, head("Ask Purser", "Answers from this machine's state and your notes, citing each, streamed as they are written. Private questions stay on this machine with Local AI; nothing here approves, pays or changes anything.")); window.PurserAsk.mount(ak, { h: h, ui: ui, act: act, call: call, peek: peek, go: go, icon: icon }); return Promise.resolve(ak); }
    var q = h("textarea", { placeholder: "Ask about this machine, the vault, an approval or your notes…", style: "min-height:90px", "aria-label": "Question" });
    var out = h("div", { cls: "stack" });
    var box = h("div", { cls: "stack", style: "max-width:980px" }, head("Ask Purser", "Claude explains this machine's state and answers from your notes, citing each. It has no tools and changes nothing; machine state and notes go in as data."),
      h("div", { cls: "card stack" }, q, h("div", { cls: "row between" }, h("span", { cls: "faint", style: "font-size:12px", text: "Uses your Claude connection (Settings). The question and the notes it cites are sent; your keys never are." }), act("call.ask.question", function (b) { b.disabled = true; call("ask.question", { question: q.value }, function (r) { b.disabled = false; if (r.ok) showAnswer(out, r.data); }); }, { primary: true, label: "Ask" }))), out);
    if (CACHE.lastAnswer) showAnswer(out, CACHE.lastAnswer, CACHE.lastQuestion);
    return Promise.resolve(box);
  }
  function showAnswer(out, a, question) {
    out.textContent = "";
    out.appendChild(h("div", { cls: "card stack" }, question ? h("div", { cls: "row" }, h("span", { cls: "tag info", text: "You asked" }), h("span", { cls: "muted", text: question })) : null, h("div", { cls: "answer", text: a.text }),
      a.citations.length ? h("div", { cls: "row", style: "flex-wrap:wrap" }, h("span", { cls: "faint", style: "font-size:12px", text: "From your notes:" }), a.citations.map(function (c) { return ui("cite", [icon("kb"), c.replace(/\.md$/, "")], function () { go("kb", encodeURIComponent(c)); }, { cls: "cite" }); })) : null,
      a.flagged.length ? h("div", { cls: "faint", text: "Dropped: " + a.flagged.join(", ") }) : null));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Agents hub
  function viewAgents(sub) {
    return read("agents").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(head("Agents hub", "What Purser's agents decided, and what runs now. Anything that changes something outside this laptop asks for your PIN and key. No agent approves a payment: only the CFO's passkey does."));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      if (window.PurserAgentsBoard && ACTIONS["call.agents.decisions"]) window.PurserAgentsBoard.decisions(box, { h: h, ui: ui, peek: peek });
      var d = r.data, selId = sub || "guard";
      var side = h("div", { cls: "card stack" });
      var g = window.PurserGraph.agents(d, selId, reduced, function (id) { go("agents", id); });
      box.appendChild(h("div", { cls: "hub" }, h("div", { cls: "card", style: "padding:6px" }, g), side));
      var n = d.nodes.filter(function (x) { return x.id === selId; })[0] || d.nodes[0];
      side.appendChild(h("div", null, h("div", { cls: "eyebrow" }, h("span", { cls: "dot " + lvl(n.state) }), n.group), h("h2", { style: "font-size:20px;margin:6px 0 4px", text: n.label }), h("p", { cls: "muted", style: "margin:0", text: n.desc })));
      side.appendChild(kv([["State", n.state, lvl(n.state)], ["Last run", n.last || "never"], ["Runs today", n.runs === null ? "not known" : String(n.runs)]]));
      var tasksFor = d.tasks.filter(function (t) { return t.node === n.id; });
      if (tasksFor.length) side.appendChild(h("div", { cls: "stack", style: "gap:8px" }, h("div", { cls: "faint", style: "font-size:12px;letter-spacing:.1em;text-transform:uppercase", text: "Tasks (from the catalogue)" }), tasksFor.map(function (t) { return taskButton(t, d); })));
      else side.appendChild(h("p", { cls: "faint", text: n.id === "vault" ? "No task: approvals happen on the vault's own screen (Approvals)." : "No task from here: it runs inside Purser Cloud's engine." }));
      if (n.id === "vault") side.appendChild(act("open.approvals", function () { go("approvals"); }));
      side.appendChild(h("div", null, h("div", { cls: "faint", style: "font-size:12px;letter-spacing:.1em;text-transform:uppercase;margin-bottom:6px", text: "Log" }), h("div", { cls: "log", text: n.log.join("\n") || "Nothing yet." })));
      // The agent army: the registry's cards, the run ledger with filters, the kill switch (agents-board.js).
      if (window.PurserAgentsBoard) window.PurserAgentsBoard.mount(box, { h: h, ui: ui, act: act, call: call, peek: peek });
      return box;
    });
  }
  function taskButton(t, d) {
    var id = "task." + t.kind;
    if (t.kind === "defense.scan") { var sel = h("select", { "aria-label": "Target", style: "width:100%" }); d.targets.forEach(function (x) { sel.appendChild(h("option", { value: x[0], text: x[1] })); }); return h("div", { cls: "stack", style: "gap:8px" }, sel, act(id, function () { task({ kind: t.kind, target: sel.value }); })); }
    if (/^release\./.test(t.kind)) { var tg = h("select", { "aria-label": "Tag", style: "width:100%" }); d.tags.forEach(function (x) { tg.appendChild(h("option", { value: x, text: x })); }); return h("div", { cls: "stack", style: "gap:8px" }, tg, act(id, function () { task({ kind: t.kind, tag: tg.value }); })); }
    if (t.kind === "kb.summary") return act(id, function () { task({ kind: t.kind }); });
    if (t.kind === "social.publish" || t.kind === "kb.sync") return act(id, function () { go(t.kind === "kb.sync" ? "kb" : "socials"); }, { label: t.label + "…" });
    return act(id, function () { task({ kind: t.kind }, function () { route(); }); }, { icon: "play" });
  }
  function pulse(kind, state) { if (window.PurserGraph) window.PurserGraph.activity(kind, state); }

  // ---------------------------------------------------------------------------------------------------------------
  // Release centre
  function viewReleases() {
    return read("releases").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(head("Release centre", "Tags, releases and CI from GitHub (a read-only token); notes drafted from the merged pull requests. Starting a workflow is a dispatch with a token that can do only that, after your PIN and key."));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data, tag = h("select", { "aria-label": "Tag" });
      d.view.tags.forEach(function (t) { tag.appendChild(h("option", { value: t.name, text: t.name })); });
      box.appendChild(h("div", { cls: "card row", style: "flex-wrap:wrap" }, h("span", { cls: "muted", text: "Tag" }), tag, h("span", { style: "flex:1" }),
        act("task.release.dry_run", function () { task({ kind: "release.dry_run", tag: tag.value }, function (x) { if (x.ok && x.data) { CACHE.dry = x.data; route(); } }); }, { icon: "play" }),
        act("task.release.publish_dry_run", function () { task({ kind: "release.publish_dry_run", tag: tag.value }); }),
        act("task.release.dispatch", function () { task({ kind: "release.dispatch", tag: tag.value }); }, { primary: true }),
        act("task.release.publish", function () { task({ kind: "release.publish", tag: tag.value }); })));
      var dry = CACHE.dry || d.dry_run;
      var rel = h("table", null, h("tr", null, h("th", { text: "Release" }), h("th", { text: "Published" }), h("th", { text: "" })));
      d.view.releases.forEach(function (x) { rel.appendChild(h("tr", null, h("td", null, h("b", { text: x.tag }), " ", h("span", { cls: "muted", text: x.name !== x.tag ? x.name : "" })), h("td", { cls: "mono", text: (x.published || "").slice(0, 10) }), h("td", null, x.prerelease ? h("span", { cls: "tag warn", text: "pre" }) : h("span", { cls: "tag ok", text: "signed" })))); });
      var ci = h("table", null, h("tr", null, h("th", { text: "Workflow on main" }), h("th", { text: "State" }), h("th", { text: "Commit" })));
      d.view.ci.forEach(function (x) { ci.appendChild(h("tr", null, h("td", { text: x.workflow }), h("td", null, pill(lvl(x.state), x.state)), h("td", { cls: "mono", text: x.sha }))); });
      box.appendChild(h("div", { cls: "grid g2" }, h("div", { cls: "card" }, h("h2", { text: "Releases" }), rel), h("div", { cls: "card" }, h("h2", { text: "CI" }), ci, h("div", { style: "margin-top:10px" }, act("task.ci.status", function () { task({ kind: "ci.status" }, function () { route(); }); })))));
      var checks = h("div", { cls: "stack", style: "gap:8px" });
      (dry ? dry.checks : []).forEach(function (c) { checks.appendChild(h("div", { cls: "row" }, h("span", { cls: "dot " + (c.ok ? "ok" : "bad") }), h("b", { text: c.name }), h("span", { cls: "muted", text: c.detail }))); });
      box.appendChild(h("div", { cls: "grid g2" }, h("div", { cls: "card" }, h("h2", { text: "Dry run for " + (dry ? dry.tag : "—") }), dry ? checks : h("p", { cls: "muted", text: "Run the dry run to see what release.yml's gate and publish.yml would check." })),
        h("div", { cls: "card" }, h("h2", { text: "Release notes, drafted from merged pull requests" }), h("pre", { cls: "log", style: "max-height:260px", text: d.notes.markdown }))));
      return box;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Brain (brain.js): every note as one picture; the helpers it gets are this page's, so its buttons are registry
  // actions or local controls like every other view's.
  function viewBrain() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Brain" }), h("p", { cls: "lede", style: "margin:0", text: "Every note of your vault as one picture: by time, space and link. Faded: superseded, disputed or unconfirmed for a year. Notes a model wrote are marked; private notes never go to a model." })));
    window.PurserBrain.mount(box, { h: h, ui: ui, act: act, call: call, read: read, reduced: reduced });
    return Promise.resolve(box);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Office (office.js): documents, sheets and slides made here, in the sealed home; nothing is sent.
  function viewOffice() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Office" }), h("p", { cls: "lede", style: "margin:0", text: "Documents, sheets and slides, made on this machine and kept in the sealed home. Formulas are calculated by Purser, never run; exports load nothing and run nothing." })));
    window.PurserOffice.mount(box, { h: h, ui: ui, act: act, call: call, upload: upload, reduced: reduced });
    return Promise.resolve(box);
  }

  /** Radios: airplane mode, Bluetooth, Wi-Fi, mobile data. Off is one press; on asks for PIN and key on the secure screen. */
  function radiosCard() {
    var wrap = h("div", { cls: "st-secs radios" }), NAMES = { bluetooth: "Bluetooth", wlan: "Wi-Fi", wwan: "Mobile data" };
    var draw = function (d) {
      wrap.textContent = "";
      var rows = [settingsRow("Airplane mode", d.airplane ? "Every radio is off. Leaving airplane mode asks for your PIN and key." : "Turns every radio off at once, in one press.",
        settingsSwitch(d.airplane ? act("call.radios.on", function () { call("radios.on", { radio: "all" }, function (r) { if (r.ok) draw(r.data); }); }, { label: "" }) : act("call.radios.off", function () { call("radios.off", { radio: "all" }, function (r) { if (r.ok) draw(r.data); }); }, { label: "" }), d.airplane, "Airplane mode"))];
      d.radios.filter(function (r) { return r.present; }).forEach(function (r) {
        rows.push(settingsRow(NAMES[r.radio], r.hardBlocked ? "Off by the hardware switch." : r.on ? "On: this machine can be reached over the air." : "Off. Turning it on asks for your PIN and key.",
          r.hardBlocked ? pill("off", "hardware switch") : settingsSwitch(r.on ? act("call.radios.off", function () { call("radios.off", { radio: r.radio }, function (x) { if (x.ok) draw(x.data); }); }, { label: "" }) : act("call.radios.on", function () { call("radios.on", { radio: r.radio }, function (x) { if (x.ok) draw(x.data); }); }, { label: "" }), r.on, NAMES[r.radio])));
      });
      wrap.appendChild(settingsSection("Radios", rows, { note: "Turning a radio off is one press. Turning one on asks for your PIN and key on the secure screen: the machine is reachable over the air again only when you say so." }));
    };
    call("radios.status", {}, function (r) { if (r && r.ok) draw(r.data); else wrap.appendChild(settingsSection("Radios", [settingsRow("Radios", "The radios could not be read.")])); });
    return wrap;
  }

  // Docs, Sheets, Slides: each its own app, on the same sealed store as Office.
  function viewOfficeKind(kind, title) {
    var lede = { doc: "Documents in Markdown with the page beside them: templates, outline, find and replace, print or save as PDF.", sheet: "Sheets with Purser's own formula engine (never run as code): sort, fill, paste from other sheets, charts, CSV defused.", slides: "Decks with layouts, speaker notes and a timer; present full screen, print each slide as a page." }[kind];
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: title }), h("p", { cls: "lede", style: "margin:0", text: lede })));
    window.PurserOffice.mount(box, { h: h, ui: ui, act: act, call: call, upload: upload, reduced: reduced, only: kind });
    return Promise.resolve(box);
  }
  function viewDocs() { return viewOfficeKind("doc", "Docs"); }
  function viewSheets() { return viewOfficeKind("sheet", "Sheets"); }
  function viewSlides() { return viewOfficeKind("slides", "Slides"); }
  // Pulse (pulse.js) and Forge (forge.js): this machine live, and small local tools.
  function viewPulse() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Pulse" }), h("p", { cls: "lede", style: "margin:0", text: "This machine, live: read from /proc and /sys as you, every second and a half. Nothing is run and nothing leaves." })));
    window.PurserPulse.mount(box, { h: h, call: call });
    return Promise.resolve(box);
  }
  function viewNet() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Net" }), h("p", { cls: "lede", style: "margin:0", text: "Who this machine talks to, who can reach it, and the Wi-Fi around it. Read from /proc and NetworkManager; nothing is sent." })));
    window.PurserNet.mount(box, { h: h, call: call });
    return Promise.resolve(box);
  }
  function viewJournal() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Journal" }), h("p", { cls: "lede", style: "margin:0", text: "The system log, as journalctl gives it to you: by priority, by unit, by words." })));
    window.PurserJournal.mount(box, { h: h, call: call, ui: ui });
    return Promise.resolve(box);
  }
  function viewDevices() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Devices" }), h("p", { cls: "lede", style: "margin:0", text: "What is plugged in and what USBGuard said about it, the battery's health, how long the boot took; your Purser Key; what on this machine is post-quantum. Read only." })));
    // Three pages in one app: the machine, the Purser Key (ui/key.js), post-quantum (ui/pqc.js). Each mounts afresh.
    var pane = h("div", { cls: "stack" }), tabs = h("div", { cls: "dv-tabs", role: "tablist" }), kit = { h: h, ui: ui, call: call, icon: icon };
    var pages = [["Machine", "PurserDevices"], ["Purser Key", "PurserKey"], ["Post-quantum", "PurserPqc"]];
    // A fresh element per visit: the page left behind is detached, so its timers stop (they check isConnected).
    var show = function (n) { pane.textContent = ""; Array.prototype.forEach.call(tabs.children, function (b, i) { b.setAttribute("aria-selected", String(i === n)); }); var sub = h("div", { cls: "stack" }); pane.appendChild(sub); window[pages[n][1]].mount(sub, kit); };
    pages.forEach(function (p, n) { tabs.appendChild(ui("tab", p[0], function () { show(n); }, { role: "tab" })); });
    box.appendChild(tabs); box.appendChild(pane); show(/key/.test(location.hash) ? 1 : /pq/.test(location.hash) ? 2 : 0);
    return Promise.resolve(box);
  }
  function viewScan() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Scan" }), h("p", { cls: "lede", style: "margin:0", text: "A security scan of this machine: its protections, its network, its devices, your passwords and your session. Every answer is read now; what cannot be read is said, never assumed." })));
    window.PurserScan.mount(box, { h: h, ui: ui, call: call, go: go, icon: icon, titles: TITLES });
    return Promise.resolve(box);
  }
  function viewStack() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Stack" }), h("p", { cls: "lede", style: "margin:0", text: "How it all hangs together, live: your repository and its CI on GitHub, Purser Cloud's Workers and database on Cloudflare, the schema, the terminal. Read only." })));
    window.PurserStack.mount(box, { h: h, ui: ui, call: call, peek: peek, icon: icon });
    return Promise.resolve(box);
  }
  // Terminal (terminal.js): the commands Purser documents, read-only, each one Copy away; the system terminal (Purser Terminal)
  // through the registry's terminal.open. Nothing here runs a command: it is copied, or a terminal is opened for you.
  function viewTerminal() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Terminal" }), h("p", { cls: "lede", style: "margin:0", text: "The commands Purser documents, each read-only and one Copy away, and the system terminal in your home or the repository. Nothing on this page runs a command for you." })));
    window.PurserTerminal.mount(box, { h: h, ui: ui, act: act, call: call, peek: peek, toast: toast, icon: icon });
    return Promise.resolve(box);
  }
  // Agent HQ (hq.js): the agents as characters in an office, placed by the run ledger and the kill switch; it shows,
  // and its one control is the pause (only takes away). Nothing here approves, pays, resumes or loosens a limit.
  function viewHQ() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Agent HQ" }), h("p", { cls: "lede", style: "margin:0", text: "Purser's agents at work: each one stands where its real state puts it. Click one, or Tab to its name, for its runs, its spend against its budget and the guards that stopped it." })));
    window.PurserHQ.mount(box, { h: h, ui: ui, act: act, call: call, peek: peek, go: go });
    return Promise.resolve(box);
  }
  // Agent payments demo (paydemo.js): the Turnstone proposal's story, step by step, from Purser's own passport code run
  // offline on test keys (paydemo.run). It shows; nothing on it approves or pays, and the CFO's Face ID is simulated.
  function viewPayDemo() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Agent payments demo" }), h("p", { cls: "lede", style: "margin:0", text: "How an agent team (such as Turnstone's) can spend only what a person allowed: Purser's real passport code, run here offline with test money. The CFO's Face ID is simulated." })));
    window.PurserPayDemo.mount(box, { h: h, ui: ui, act: act, call: call, peek: peek });
    return Promise.resolve(box);
  }
  function viewMeet() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Meet" }), h("p", { cls: "lede", style: "margin:0", text: "Video calls from a closed-off place. Camera and microphone are off for every app until a meeting starts here, and off again when it ends." })));
    window.PurserMeet.mount(box, { h: h, ui: ui, call: call });
    return Promise.resolve(box);
  }
  function viewObserve(sub) {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Observability" }), h("p", { cls: "lede", style: "margin:0", text: "See and inspect everything: every agent run as OpenTelemetry spans with Purser's checks in the waterfall, the desk's own requests, the doctor's history, Purser's services and this machine's resources. Read only; an export stays on this machine unless you configured a collector." })));
    window.PurserObserve.mount(box, { h: h, ui: ui, call: call, peek: peek, act: act, sub: sub });
    return Promise.resolve(box);
  }
  function viewTaskman() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Task Manager" }), h("p", { cls: "lede", style: "margin:0", text: "Every process on this machine: CPU, memory, threads and command. You can end your own; Purser's and the session's are not yours to end here." })));
    window.PurserTaskman.mount(box, { h: h, ui: ui, call: call });
    return Promise.resolve(box);
  }
  function viewVPN() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "VPN" }), h("p", { cls: "lede", style: "margin:0", text: "Your VPN and WireGuard connections through NetworkManager. Connect and disconnect here; a new connection only after your PIN and key." })));
    window.PurserVPN.mount(box, { h: h, ui: ui, call: call });
    return Promise.resolve(box);
  }
  function viewAI() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Local AI" }), h("p", { cls: "lede", style: "margin:0", text: "Qwen3 on this machine: weights pinned by commit and SHA-256, fetched only after your PIN and key, answering on 127.0.0.1 only. It reads; it never approves, pays or changes anything." })));
    window.PurserAI.mount(box, { h: h, ui: ui, call: call });
    if (window.PurserModels) window.PurserModels.mount(box, { h: h, ui: ui, act: act, call: call, peek: peek });
    return Promise.resolve(box);
  }
  function viewForge() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Forge" }), h("p", { cls: "lede", style: "margin:0", text: "Hashes, encodings, UUIDs, a JWT taken apart, CIDR ranges and Unix time. All on this machine." })));
    window.PurserForge.mount(box, { h: h, ui: ui, call: call });
    return Promise.resolve(box);
  }
  // Passwords (passwords.js): the sealed vault; a secret only when asked for one entry.
  function viewPasswords() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Passwords" }), h("p", { cls: "lede", style: "margin:0", text: "Logins, one-time codes and secure notes, sealed with the post-quantum envelope on this machine. The list never holds a password; a copied one leaves the clipboard after 30 seconds." })));
    window.PurserPasswords.mount(box, { h: h, ui: ui, act: act, call: call, toast: toast });
    return Promise.resolve(box);
  }
  // Cockpit (cockpit.js): the owner's day from Purser Cloud, read only; every tile opens where a person acts.
  function viewCockpit() {
    var box = h("div", { cls: "stack" });
    // "Is this laptop safe?" is asked where the safe page asks it (laptop.read) and drawn by the same module.
    var safe = function (done) { peek("laptop.read", {}, done); };
    window.PurserCockpit.mount(box, { h: h, ui: ui, act: act, call: call, go: go, safe: safe, sample: SAMPLE, can: function (app) { return !!ACTIONS["open." + app]; } });
    return Promise.resolve(box);
  }
  // Pilot (pilot.js): where the pilot stands, from the committed records.
  function viewPilot() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Pilot" }), h("p", { cls: "lede", style: "margin:0", text: "The seven acceptance tests from the committed record, the eleven onboarding steps, the rollback. Test money only." })));
    window.PurserPilot.mount(box, { h: h, ui: ui, call: call });
    return Promise.resolve(box);
  }
  // Print (print.js): reports of the OS from its own reads, printed or saved as a PDF.
  function viewPrint() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Print" }), h("p", { cls: "lede", style: "margin:0", text: "Reports of this machine, made from its own reads: the brain, the agents, the servers, the files, the documents. Print them, or save them as a PDF from the print dialog." })));
    window.PurserPrint.mount(box, { h: h, ui: ui, call: call });
    return Promise.resolve(box);
  }
  // VPS (vps.js): the owner's servers at Contabo; power and snapshots after PIN and key.
  function viewVps() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "VPS" }), h("p", { cls: "lede", style: "margin:0", text: "Your servers at Contabo: status, size, address and snapshots; a remote-desktop file for Windows. Start, stop, restart and snapshots ask for your PIN and key on the secure screen." })));
    window.PurserVps.mount(box, { h: h, ui: ui, act: act, call: call, pill: pill });
    return Promise.resolve(box);
  }
  // Files (files.js): each file sealed on its own, in the sealed home.
  function viewFiles() {
    var box = h("div", { cls: "stack" });
    box.appendChild(h("div", null, h("h1", { text: "Files" }), h("p", { cls: "lede", style: "margin:0", text: "Your home, Purser's folders and your drives, confined: nothing outside them is opened, a link that leads out is never followed, keys are never read. The sealed vault keeps each file under Purser's post-quantum envelope." })));
    window.PurserFiles.mount(box, { h: h, ui: ui, act: act, call: call, upload: upload, toast: toast });
    return Promise.resolve(box);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Knowledge
  function viewKb(sub) {
    return read("kb").then(function (r) {
      var box = h("div", { cls: "stack" });
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data, cur = sub ? decodeURIComponent(sub) : d.home;
      var q = h("input", { type: "search", placeholder: "Search notes", "aria-label": "Search notes", style: "flex:1;min-width:0" });
      var list = h("div", { cls: "notes-list" });
      var drawList = function (items) { list.textContent = ""; items.forEach(function (n) { list.appendChild(ui("note", [n.title, n.readOnly ? h("span", { cls: "faint", style: "font-size:11px", text: "  docs" }) : null], function () { go("kb", encodeURIComponent(n.id || n.path)); }, { "aria-current": (n.id || n.path) === cur ? "true" : "false" })); }); };
      var linked = {}; d.graph.edges.forEach(function (e) { linked[e.to] = true; });
      var mine = d.graph.nodes.filter(function (n) { return !n.readOnly; }), docs = d.graph.nodes.filter(function (n) { return n.readOnly && linked[n.id]; });
      drawList(mine);
      var docsList = h("div", { cls: "notes-list" }); docs.forEach(function (n) { docsList.appendChild(ui("note", [n.title], function () { go("kb", encodeURIComponent(n.id)); }, { "aria-current": n.id === cur ? "true" : "false" })); });
      var searchBtn = act("call.kb.search", function () { call("kb.search", { q: q.value }, function (x) { if (x.ok) drawList(x.data.map(function (m) { return { path: m.path, title: m.title }; })); }); }, { icon: "search", label: "" });
      q.addEventListener("keydown", function (e) { if (e.key === "Enter" && searchBtn) searchBtn.click(); });
      var left = h("div", { cls: "card stack", style: "gap:10px" }, h("div", { cls: "row" }, q, searchBtn), h("div", { cls: "row", style: "flex-wrap:wrap;gap:8px" }, act("call.kb.new_note", function () { call("kb.new_note", { title: "Untitled" }, function (x) { if (x.ok) go("kb", encodeURIComponent(x.data.path)); }); }), act("task.kb.sync", function () { task({ kind: "kb.sync" }); }, { label: "Sync" })), h("div", { cls: "faint", style: "font-size:11px;letter-spacing:.12em;text-transform:uppercase;margin-top:6px", text: "Your notes" }), list, docs.length ? h("div", { cls: "faint", style: "font-size:11px;letter-spacing:.12em;text-transform:uppercase;margin-top:6px", text: "Linked from the repository (read-only)" }) : null, docsList);
      var mid = h("div", { cls: "card md" }), right = h("div", { cls: "stack" });
      box.appendChild(h("div", { cls: "row between" }, h("div", null, h("h1", { text: "Knowledge" }), h("p", { cls: "lede", style: "margin:0", text: "Plain Markdown in ~/Purser/Knowledge, Obsidian-compatible, encrypted at rest with the disk. The repository's docs are linked read-only." })), act("task.kb.summary", function () { task({ kind: "kb.summary", note: cur }); })));
      box.appendChild(h("div", { cls: "kb" }, left, mid, right));
      api("/api/call", { id: "kb.open", body: { path: cur } }).then(function (x) {
        if (!x.ok) { mid.appendChild(h("p", { cls: "muted", text: x.message })); return; }
        var n = x.data;
        mid.appendChild(h("div", { cls: "fm" }, n.tags.map(function (t) { return h("span", { cls: "tag info", text: "#" + t }); }), n.readOnly ? h("span", { cls: "tag", text: "read-only: repository docs" }) : null, h("span", { cls: "tag", text: n.path })));
        mid.appendChild(markdown(n.body, n.resolved));
        right.appendChild(h("div", { cls: "card" }, h("h2", { text: "Backlinks (" + n.backlinks.length + ")" }), n.backlinks.length ? h("div", { cls: "notes-list" }, n.backlinks.map(function (b) { return ui("note", b.replace(/\.md$/, ""), function () { go("kb", encodeURIComponent(b)); }); })) : h("p", { cls: "faint", text: "No note links here yet." })));
        right.appendChild(h("div", { cls: "card", style: "padding:8px" }, h("h2", { style: "margin:8px 10px", text: "Graph" }), window.PurserGraph.notes(d.graph, cur, function (id) { go("kb", encodeURIComponent(id)); })));
      });
      return box;
    });
  }
  /** A small Markdown reader: headings, lists, fenced code, paragraphs; inline code, bold and [[wikilinks]]. Text only. */
  function markdown(src, resolved) {
    var root = h("div"), lines = src.split("\n"), i = 0, para = [];
    var flush = function () { if (para.length) { root.appendChild(inline(h("p"), para.join(" "), resolved)); para = []; } };
    while (i < lines.length) {
      var l = lines[i];
      if (/^```/.test(l)) { flush(); var code = []; i++; while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]); root.appendChild(h("pre", { text: code.join("\n") })); i++; continue; }
      var hm = /^(#{1,3})\s+(.*)$/.exec(l);
      if (hm) { flush(); root.appendChild(inline(h("h" + hm[1].length), hm[2], resolved)); i++; continue; }
      if (/^\s*[-*]\s+/.test(l)) { flush(); var ul = h("ul"); while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) ul.appendChild(inline(h("li"), lines[i++].replace(/^\s*[-*]\s+/, ""), resolved)); root.appendChild(ul); continue; }
      if (!l.trim()) { flush(); i++; continue; }
      para.push(l.trim()); i++;
    }
    flush();
    return root;
  }
  function inline(el, text, resolved) {
    var re = /(\[\[[^\]]+\]\]|`[^`]+`|\*\*[^*]+\*\*)/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
      var t = m[0];
      if (t[0] === "`") el.appendChild(h("code", { text: t.slice(1, -1) }));
      else if (t[0] === "*") el.appendChild(h("strong", { text: t.slice(2, -2) }));
      else { var inner = t.slice(2, -2), target = inner.split("|")[0].split("#")[0].trim(), label = inner.indexOf("|") >= 0 ? inner.split("|")[1] : target, to = resolved[target]; el.appendChild(ui("note", label, function (x) { return function () { if (x) go("kb", encodeURIComponent(x)); }; }(to), { cls: "wl" + (to ? "" : " missing"), title: to ? to : "No note yet" })); }
      last = m.index + t.length;
    }
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
    return el;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Socials
  function viewSocials(sub) {
    return read("socials").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(head("Socials", "Draft posts with Claude, LinkedIn first. Claude proposes, you edit. Nothing is ever posted without your confirmation on the secure screen (PIN and key); there is no scheduling, no automated posting or engagement, and no scraping."));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data, cur = d.drafts.filter(function (x) { return x.id === sub; })[0] || d.drafts[0];
      var brief = h("input", { type: "text", placeholder: "What is the post about? (a brief for Claude)", style: "flex:1", "aria-label": "Brief" });
      box.appendChild(h("div", { cls: "card row" }, brief, act("call.social.draft", function (b) { b.disabled = true; call("social.draft", { brief: brief.value }, function (x) { b.disabled = false; if (x.ok) go("socials", x.data.id); }); }, { primary: true })));
      var listCol = h("div", { cls: "card notes-list" }, h("h2", { text: "Drafts" }), d.drafts.map(function (x) { return ui("note", [h("span", { cls: "tag " + (x.state === "published" ? "ok" : x.state === "confirmed" ? "info" : "") , text: x.state }), "  " + x.text.slice(0, 46) + "…"], function () { go("socials", x.id); }, { "aria-current": cur && x.id === cur.id ? "true" : "false" }); }));
      if (!cur) { box.appendChild(h("div", { cls: "grid", style: "grid-template-columns:300px 1fr" }, listCol, empty("No drafts yet: write a brief above."))); return box; }
      var ta = h("textarea", { "aria-label": "Post text", style: "min-height:260px" }); ta.value = cur.text;
      var preview = h("div", { cls: "card", style: "background:#f3f2ef;color:#1d2226;border-radius:12px" },
        h("div", { cls: "row" }, h("img", { src: "/mark.svg", width: "44", height: "44", alt: "" }), h("div", null, h("div", { style: "font-weight:650", text: d.author }), h("div", { style: "font-size:12px;color:#666", text: "Preview · not posted" }))),
        h("p", { style: "white-space:pre-wrap;font-size:14px;line-height:1.5", text: cur.text }),
        cur.visual ? h("div", { style: "border-radius:8px;height:180px;background:radial-gradient(400px 200px at 70% 30%,rgba(61,107,255,.5),transparent),linear-gradient(135deg,#05070d,#0a1020);display:grid;place-items:center;color:#a8c6ff;font:600 12px Inter;letter-spacing:.2em", text: "VISUAL · " + cur.visual.toUpperCase() }) : null);
      box.appendChild(h("div", { cls: "grid", style: "grid-template-columns:300px 1fr 420px" }, listCol,
        h("div", { cls: "card stack" }, h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: "Edit" }), h("span", { cls: "faint", style: "font-size:12px", text: ta.value.length + " / 3000" })), ta,
          h("div", { cls: "banner warn" }, h("span", { cls: "dot warn" }), h("div", null, h("b", { text: "Check every figure. " }), "Only numbers from Purser's committed records; Purser moves test money only. Editing clears a confirmation.")),
          h("div", { cls: "row", style: "flex-wrap:wrap" }, act("call.social.edit", function () { call("social.edit", { id: cur.id, text: ta.value }, function () { route(); }); }), act("call.social.discard", function () { call("social.discard", { id: cur.id }, function () { go("socials"); }); }), h("span", { style: "flex:1" }),
            act("task.social.publish", function () { task({ kind: "social.publish", draft: cur.id }, function () { route(); }); }, { primary: true, label: d.linkedin.connected ? "Publish to LinkedIn" : "Open in the browser to post" }))),
        preview));
      return box;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Settings building blocks: a page head, sections of rounded cards, and in each card a row per setting (its name in
  // bold, one line on what it does, its control at the right). Other panes reuse them (system.js gets them in its kit).
  var ST_N = 0;
  /** The page's title and one line under it; a control (a status pill) at the right. */
  function settingsHead(title, sub, right) { return h("div", { cls: "st-head" }, h("div", { cls: "st-head-t" }, h("h1", { text: title }), sub ? h("p", { cls: "st-sub", text: sub }) : null), right || null); }
  /** One setting: name and description at the left, its control (a switch, a select, a button; or several) at the right.
   *  o.stack puts the control under the text (a long field); o.id marks the row (data-row). */
  function settingsRow(title, desc, control, o) {
    o = o || {};
    return h("div", { cls: "st-row" + (o.stack ? " st-stack" : ""), "data-row": o.id || null },
      h("div", { cls: "st-row-t" }, h("div", { cls: "st-row-title" }, title), desc ? h("div", { cls: "st-row-desc" }, desc) : null),
      control ? h("div", { cls: "st-row-c" }, control) : null);
  }
  /** A small muted heading over one card of rows. o.danger: the red Danger zone; o.note: a line under the heading. */
  function settingsSection(label, rows, o) {
    o = o || {};
    var id = label ? "st-h" + (++ST_N) : null;
    return h("section", { cls: "st-sec" + (o.danger ? " st-dz" : ""), "aria-labelledby": id, "data-card": o.card || null },
      label ? h("h2", { cls: "st-sec-h", id: id, text: label }) : null,
      o.note ? h("p", { cls: "st-sec-note", text: o.note }) : null,
      h("div", { cls: "card st-card" }, rows));
  }
  /** A registry action's button drawn as a switch (role="switch", aria-checked). It shows what the machine answered,
   *  never a guess: a press runs the action and the page is drawn again from the answer. A role that may not take the
   *  action sees the state as a pill; a gated action says PIN + key beside the switch. */
  function settingsSwitch(b, on, name) {
    if (!b) return pill(on ? "ok" : "off", on ? "On" : "Off");
    var gated = / gated/.test(b.className);
    b.className = "st-switch"; b.textContent = "";
    b.setAttribute("role", "switch"); b.setAttribute("aria-checked", on ? "true" : "false"); b.setAttribute("aria-label", name);
    b.appendChild(h("span", { cls: "st-knob", "aria-hidden": "true" }));
    return gated ? [h("span", { cls: "tag warn", text: "PIN + key" }), b] : b;
  }
  /** A button of the Danger zone: red. */
  function settingsDanger(b) { if (b) b.className += " st-danger"; return b; }

  // The Settings app's own pages (the machine's are ui/system.js's): title, one line, icon, words a search finds, and
  // the name in the sidebar when it is not the title.
  var SET_PAGES = Object.assign(Object.create(null), {
    general: ["General", "Your role, the companion, what Purser is connected to", "settings", "role operator approver auditor companion shield overview status account"],
    radios: ["Radios", "Airplane mode, Wi-Fi, Bluetooth, mobile data", "s_radio", "airplane wireless rfkill wifi bluetooth mobile"],
    claude: ["Claude", "The API key and the model", "ai", "anthropic model api key sealed tpm ask defense agents knowledge"],
    integrations: ["Connections", "What each connection may do, and if it still works", "s_plug", "integrations github linkedin contabo cloudflare claude cloud token sealed rights scope stale revoked egress network hosts firewall"],
    cloud: ["Purser Cloud", "The Cloud's host, sign-in and console", "cloud", "purser cloud passkey console host sign in connection", "Connection"],
    advanced: ["Advanced", "Labs, the test environment, GNOME Settings", "s_sliders", "labs beta test environment gnome advanced system"],
  });
  // One door to signing in (the owner, 22 Dec 2026: two were one too many): the sign-in page holds fingers, keys and the
  // gate; the older users page stays reachable by its address only.
  var SET_GROUPS = [["You", ["general", "signin", "yourkey"]], ["This computer", ["wifi", "bluetooth", "radios", "display", "sound", "power", "keyboard", "@devices"]], ["Privacy and security", ["privacy", "updates", "apps"]], ["Integrations", ["claude", "integrations"]], ["Purser Cloud", ["cloud"]]];
  var SET_FOOT = ["advanced", "about"];
  var SET_KEYS = { wifi: "network wireless internet ssid", bluetooth: "pair headphones mouse radio", display: "screen resolution refresh scale night light", sound: "volume audio speakers microphone mute", power: "battery profile charge", keyboard: "language layout clock time locale", users: "fingerprint password purser key account", signin: "fingerprint security key pin gate login unlock", yourkey: "security key solo fido spare lost paper recovery touch sign passwords disk", privacy: "screen lock lockdown turnstone sandbox danger", updates: "image bootc rollback restart staged danger", apps: "flathub flatpak software install", about: "version hardware digest signature machine" };
  var SET_Q = "";

  /** The sidebar (search, the pages in their groups) beside the page's content. The search keeps its words from page
   *  to page; it narrows the list of pages and hides the rows of this page that do not match. */
  function settingsShell(page, sys) {
    var content = h("div", { cls: "st-main" }), none = h("p", { cls: "st-none", role: "status", hidden: true }), items = [], seen = Object.create(null), pageKeys = "";
    var input = h("input", { type: "search", placeholder: "Search settings…", "aria-label": "Search settings", autocomplete: "off", spellcheck: "false" });
    input.value = SET_Q;
    var entry = function (id) {
      var b, keys;
      if (id === "@devices") {
        if (!ACTIONS["open.devices"]) return null;
        b = ui("nav", [h("span", { cls: "st-nav-ico" }, icon("devices")), h("span", { cls: "st-nav-l", text: "Devices" }), icon("ext")], function () { go("devices"); }, { cls: "st-nav-i", title: "Opens the Devices app" });
        items.push([b, "devices usb purser key battery charge limit"]);
        return b;
      }
      var loc = SET_PAGES[id], inf = !loc && sys && sys.has(id) ? sys.info(id) : null;
      if (!loc && !inf) return null;
      seen[id] = 1;
      keys = (loc ? loc[0] + " " + loc[1] + " " + loc[3] : inf.title + " " + inf.desc + " " + (SET_KEYS[id] || "")).toLowerCase();
      if (id === page) pageKeys = keys;
      b = ui("nav", [h("span", { cls: "st-nav-ico" }, loc ? icon(loc[2]) : inf.glyph), h("span", { cls: "st-nav-l", text: loc ? loc[4] || loc[0] : inf.title })], function () { go("settings", id === "general" ? "" : id); }, { cls: "st-nav-i", title: loc ? loc[1] : inf.desc, "aria-current": id === page ? "page" : null });
      items.push([b, keys]);
      return b;
    };
    var group = function (label, ids, cls) { var list = ids.map(entry).filter(Boolean); return list.length ? h("div", { cls: "st-grp" + (cls || ""), role: "group", "aria-label": label }, cls ? null : h("div", { cls: "st-grp-h", "aria-hidden": "true", text: label }), list) : null; };
    var groups = SET_GROUPS.map(function (g) { return group(g[0], g[1]); });
    // A page of the machine's that no group names still has its place in the list.
    var rest = (sys ? sys.pages : []).filter(function (id) { return !seen[id] && id !== "users" && SET_FOOT.indexOf(id) < 0; });
    if (rest.length) groups.push(group("More", rest));
    var foot = group("Advanced and about", SET_FOOT, " st-foot");
    var filter = function () {
      var q = SET_Q = input.value.trim().toLowerCase(), all = !q || pageKeys.indexOf(q) >= 0, shown = 0, pages = 0;
      items.forEach(function (x) { x[0].hidden = !!q && x[1].indexOf(q) < 0; if (!x[0].hidden) pages++; });
      groups.concat([foot]).forEach(function (g) { if (g) g.hidden = !!q && !g.querySelector(".st-nav-i:not([hidden])"); });
      var hit = function (el) { var m = all || el.textContent.toLowerCase().indexOf(q) >= 0; el.hidden = !m; if (m) shown++; };
      content.querySelectorAll(".st-row").forEach(hit);
      content.querySelectorAll(".st-body > .card").forEach(hit);
      content.querySelectorAll(".st-sec").forEach(function (s) { s.hidden = !all && !s.querySelector(".st-row:not([hidden])"); });
      none.hidden = !q || all || shown > 0;
      none.textContent = "Nothing on this page matches \u201c" + q + "\u201d." + (pages ? " The pages that do are in the list." : " No page matches either.");
    };
    input.addEventListener("input", filter);
    input.addEventListener("keydown", function (e) { if (e.key === "Escape" && input.value) { input.value = ""; filter(); } });
    // A machine page draws itself once it has read the machine: the search is applied again to what it drew.
    var MO = window.MutationObserver;
    if (MO) new MO(function () { if (SET_Q) filter(); }).observe(content, { childList: true, subtree: true });
    var side = h("nav", { cls: "st-side", "aria-label": "Settings" }, h("div", { cls: "st-search", role: "search" }, icon("search"), input), h("div", { cls: "st-groups" }, groups), foot);
    return { box: h("div", { cls: "st", "data-settings": page }, side, h("div", { cls: "st-wrap" }, content, none)), content: content, filter: filter };
  }
  /** Purser Cloud's line of the egress rules: its host, and whether Purser may reach it. */
  function cloudRule(d) { return (d.egress || []).filter(function (x) { return /^Purser Cloud/.test(x.why); })[0] || null; }

  // ---------------------------------------------------------------------------------------------------------------
  // Settings
  function viewSettings(sub) {
    // The whole machine's pages (ui/system.js): #settings/wifi, #settings/display and the rest, in the sidebar with this
    // app's own pages (#settings for General, #settings/claude and the rest below).
    var sys = window.PurserSystem, skit = { h: h, ui: ui, act: act, call: call, kv: kv, pill: pill, head: settingsHead, fail: fail, go: go, icon: icon, row: settingsRow, section: settingsSection, toggle: settingsSwitch, danger: settingsDanger, lock: function (d) { return lockCard(d.lock); }, shortcuts: function () { return shortcutGroups(SHORTCUTS, ""); } };
    var machine = !!(sys && sub && sys.has(sub)), page = machine ? sub : Object.prototype.hasOwnProperty.call(SET_PAGES, sub) ? sub : "general", shell = settingsShell(page, sys);
    if (sys && sub && sys.has(sub)) return sys.view(sub, skit).then(function (el) { shell.content.appendChild(el); shell.filter(); return shell.box; });
    if (page === "radios") { add(shell.content, [settingsHead("Radios", "Every radio this machine has, read now from rfkill."), radiosCard()]); shell.filter(); return Promise.resolve(shell.box); }
    return read("settings").then(function (r) {
      var meta = SET_PAGES[page];
      if (!r.ok) { add(shell.content, [settingsHead(meta[0], meta[1]), fail(r)]); return shell.box; }
      add(shell.content, settingsPage(page, r.data, sys, skit));
      shell.filter();
      return shell.box;
    });
  }
  /** One of the Settings app's own pages, from the settings Purser read now. */
  function settingsPage(page, d, sys, skit) {
    var set = function (patch) { call("settings.set", patch, function () { route(); }); };
    var open = function (sub, name) { return ui("nav", "Open", function () { go("settings", sub); }, { cls: "btn", "aria-label": "Open " + name }); };
    var cloud = cloudRule(d), staleNow = (d.connections || []).filter(function (c) { return c.state === "stale"; }), cloudKey = (d.connections || []).filter(function (c) { return c.id === "cloud"; })[0] || null;
    var conn = function (id) { return (d.connections || []).filter(function (c) { return c.id === id; })[0] || null; };
    // Never a green word over a connection whose last answer failed.
    var claudePill = function () { var c = conn("claude"); return c && c.state === "stale" ? pill(c.level, c.label) : pill(d.claude.connected ? "ok" : "off", d.claude.connected ? "Connected" : "Not connected"); };
    var cloudPill = function () { var c = conn("cloud"); return !cloud || !cloud.on ? pill("off", "Not set") : c ? pill(c.level, c.label) : pill("ok", "Allowed"); };
    if (page === "claude") {
      var model = d.claude.models && d.claude.models.length ? h("select", { "aria-label": "Model" }, d.claude.models.map(function (m) { return h("option", { value: m.id, text: m.name + "  (" + m.id + ")", selected: m.id === d.claude.model ? "selected" : null }); })) : h("input", { type: "text", value: d.claude.model || "", placeholder: "Model id, as your account lists it", "aria-label": "Model" });
      var key = h("input", { type: "password", cls: "st-field", placeholder: "Paste a new API key to seal it", "aria-label": "API key", autocomplete: "off", spellcheck: "false" });
      return [settingsHead("Claude", "One connection for Ask Purser, Defense, the agents hub and the knowledge base. The key is sealed to this machine's TPM; the model is your choice from the models your account offers.", claudePill()),
        settingsSection("API key", [
          settingsRow("Key", d.claude.key_sealed ? "Sealed to this machine's TPM. It is never shown again, here or anywhere." : "Not set: Ask Purser and the agents cannot reach Claude.", pill(d.claude.key_sealed ? "ok" : "off", d.claude.key_sealed ? "Sealed to the TPM" : "Not set")),
          settingsRow("Seal a new key", "Replaces the sealed key. Sealing asks for your PIN and key on the secure screen; the field is cleared after.", [key, act("call.settings.seal_secret", function () { call("settings.seal_secret", { name: "purser-claude", value: key.value }, function () { key.value = ""; route(); }); })], { stack: true })]),
        settingsSection("Model", [
          settingsRow("Model", "Now: " + (d.claude.model || "not chosen") + ". Used by every Purser app that asks Claude.", [model, act("call.settings.set", function () { set({ claude: { model: model.value } }); }, { label: "Use this model" })]),
          settingsRow("Models your account offers", d.claude.models && d.claude.models.length ? d.claude.models.length + " listed by your account." : "Not listed yet: ask your account for them.", act("call.settings.list_models", function () { call("settings.list_models", null, function () { route(); }); }))])];
    }
    if (page === "integrations") {
      var sealRow = function (c) {
        var f = h("input", { type: "password", cls: "st-field", placeholder: "Paste a new key", "aria-label": "New key for " + c.name, autocomplete: "off", spellcheck: "false" });
        return h("div", { cls: "row cx-seal" }, f, act("call.settings.seal_secret", function () { call("settings.seal_secret", { name: c.credential, value: f.value }, function () { f.value = ""; route(); }); }, { label: "Seal it" }));
      };
      var conns = d.connections || [], when = function (iso) { var t = new Date(iso); return isFinite(t) ? t.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""; };
      return [settingsHead("Connections", "What Purser on this laptop is connected to, what each may do, and when it last answered. None of them can approve a payment."),
        h("div", { cls: "cx-list" }, conns.map(function (c) {
          var sw = d.integrations.filter(function (x) { return x.key === c.id; })[0], bad = c.state === "stale";
          return h("section", { cls: "card cx" + (bad ? " cx-stale" : ""), "data-connection": c.id, "data-state": c.state },
            h("div", { cls: "cx-top" }, h("h2", { text: c.name }), pill(c.level, c.label), h("span", { style: "flex:1" }),
              sw ? settingsSwitch(act("call.settings.set", function () { var p = {}; p[c.id] = { enabled: !sw.enabled }; set(p); }, { label: "" }), sw.enabled, c.name) : c.id === "claude" || c.id === "cloud" ? open(c.id, c.name) : null),
            h("p", { cls: "cx-line", text: c.line }),
            h("p", { cls: "cx-when" }, c.ok_at ? "Last good answer: " + when(c.ok_at) + "." : c.state === "off" || c.state === "gate" ? null : "No good answer yet.", c.fail_at ? " Failed: " + when(c.fail_at) + "." : null),
            h("div", { cls: "cx-rights" },
              h("div", null, h("h3", { text: "May" }), h("ul", null, c.can.map(function (t) { return h("li", { text: t }); }))),
              h("div", null, h("h3", { text: "Never" }), h("ul", null, c.never.map(function (t) { return h("li", { text: t }); })))),
            h("p", { cls: "cx-held" }, h("b", { text: "What keeps it to that: " }), c.held),
            // Claude's and Purser Cloud's keys have a page of their own, Contabo's login the VPS app.
            ["github", "cloudflare", "linkedin"].indexOf(c.id) >= 0 && c.state !== "off" ? sealRow(c) : null);
        })),
        settingsSection("Where Purser may go (read-only)", d.egress.map(function (x) { return settingsRow(h("span", { cls: "mono", text: x.host + ":" + x.port }), x.why + " \u00b7 " + x.who, pill(x.on ? "ok" : "off", x.on ? "allowed" : "off")); }),
          { note: "Purser's own programs reach only these. The vault has no network device; N2 leaves through the broker's relay. Your browser and apps are not limited here." })];
    }
    if (page === "cloud") {
      var ckey = h("input", { type: "password", cls: "st-field", placeholder: "Paste this laptop's read-only key", "aria-label": "Purser Cloud key", autocomplete: "off", spellcheck: "false" });
      return [settingsHead("Purser Cloud", "Live status, the approvals waiting and posting a vault-signed approval go to one host. You sign in with your passkey, in a browser profile that reaches only that host.", cloudPill()),
        settingsSection("Connection", [
          settingsRow("Host", cloud && cloud.on ? h("span", { cls: "mono", text: cloud.host + ":" + cloud.port }) : "Not set on this workstation.", pill(cloud && cloud.on ? "ok" : "off", cloud && cloud.on ? "allowed" : "off")),
          cloudKey ? settingsRow("This laptop's key", cloudKey.line, pill(cloudKey.level, cloudKey.label), { id: "cloud-key" }) : null,
          settingsRow("Seal a new key", "A read-only key an owner makes in Purser Cloud for this laptop. It reads; it can never approve or pay. Sealing asks for your PIN and key.", [ckey, act("call.settings.seal_secret", function () { call("settings.seal_secret", { name: "purser-cloud", value: ckey.value }, function () { ckey.value = ""; route(); }); })], { stack: true }),
          settingsRow("Sign in", "Single sign-on with your passkey, in the confined browser profile.", act("call.cloud.sign_in", function () { call("cloud.sign_in"); }, { label: "Sign in" })),
          settingsRow("Console", "Purser Cloud's console, in the same confined profile.", act("call.cloud.open_console", function () { call("cloud.open_console"); }, { label: "Open console" })),
          ACTIONS["open.cloud"] ? settingsRow("Cloud app", "Its health, Sentinel's scores and the approvals waiting, on this workstation.", ui("nav", "Open the app", function () { go("cloud"); }, { cls: "btn" })) : null])];
    }
    if (page === "advanced") {
      var labs = d.labs || [];
      return [settingsHead("Advanced", "What is new and still in beta, the test environment, and GNOME's own settings for what these pages do not change."),
        settingsSection("Labs \u00b7 " + labs.length + " in beta", labs.map(function (l) { return settingsRow(l.label, l.what, pill(l.stage === "beta" ? "warn" : "off", l.stage)); }).concat([
          settingsRow("Test environment", "The same apps with every beta on, on a home of its own, at 127.0.0.1:8471: no key, no network beyond this machine, no way to the gate or the vault, nothing from your notes, Office or keys.", act("call.labs.open_test", function () { call("labs.open_test", {}, function () {}); }, { label: "Open the test environment", primary: true }))])),
        sys ? settingsSection("System", [settingsRow("Advanced system settings", "Everything else, in GNOME's own Settings. Admin changes ask through polkit there; turning a radio on or Lockdown Mode off asks for your PIN and key.", sys.advanced(skit))]) : null];
    }
    // General
    var roleSel = h("select", { "aria-label": "Role" }, ["operator", "approver", "auditor"].map(function (x) { return h("option", { value: x, text: x, selected: x === ROLE ? "selected" : null }); }));
    return [settingsHead("General", "Purser's settings on this workstation. Keys and tokens are sealed to the TPM and never shown again; turning on anything that reaches outside asks for your PIN and key on the secure screen."),
      settingsSection("At a glance", [
        settingsRow("Claude", d.claude.connected ? "The model: " + d.claude.model : "Not connected: seal an API key and choose a model.", [claudePill(), open("claude", "Claude")]),
        settingsRow("Purser Cloud", cloud && cloud.on ? cloud.host : "No host set.", [cloudPill(), open("cloud", "Purser Cloud")]),
        settingsRow("Connections", staleNow.length ? staleNow.map(function (c) { return c.name; }).join(", ") + ": the last answer failed. What came from there may be old." : "What each connection may do, and if it still works.", [staleNow.length ? pill("warn", staleNow.length + " stale") : null, open("integrations", "Connections")])]),
      settingsSection("Account", [settingsRow("Role", "Operator administers and ships; approver (the CFO) approves in the vault and reads the Cloud; auditor reads the signed audit and changes nothing.", [roleSel, act("call.role.switch", function () { call("role.switch", { role: roleSel.value }, function () { location.reload(); }); })])]),
      settingsSection("Companion", [settingsRow("Show the companion", "The small shield in the top bar: calm when all is green, alert on a guard incident, a note when approvals wait, a nudge when an update or a key rotation is due. Two frames, a few redraws a minute; still under reduced motion.",
        settingsSwitch(act("call.settings.set", function () { set({ companion: { enabled: !d.companion.enabled } }); }, { label: "" }), d.companion.enabled, "Show the companion"))])];
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Welcome, Move from Windows, Audit
  function viewWelcome() {
    return read("welcome").then(function (r) {
      var box = h("div", { cls: "stack wl", style: "max-width:1000px" });
      if (!r.ok) { box.appendChild(h("div", { cls: "card", style: "padding:34px 36px" }, h("h1", { style: "font-size:34px", text: "Welcome to Purser OS Workstation" }))); box.appendChild(fail(r)); return box; }
      var d = r.data, p = d.progress, pct = p.total ? Math.round((p.done / p.total) * 100) : 0, next = d.steps.filter(function (x) { return x.id === d.next; })[0];
      var STATE = { done: ["ok", "Done"], todo: ["info", "To do"], skipped: ["warn", "Skipped"], unavailable: ["off", "Not on this machine"] };
      box.appendChild(h("div", { cls: "card", "data-welcome": "hero", style: "padding:34px 36px;background:radial-gradient(600px 300px at 85% 0%,rgba(61,107,255,.22),transparent),var(--card)" },
        h("div", { cls: "eyebrow" }, h("span", { cls: "dot " + (p.done === p.total ? "ok" : "info") }), "Welcome to Purser OS Workstation"),
        h("h1", { style: "font-size:38px;margin-top:12px", text: p.done === p.total ? "Set up. Your own world, built and connected." : "The first five minutes, step by step." }),
        h("p", { cls: "muted", style: "max-width:680px", text: "Each step is checked on this machine itself: it turns green only when the machine shows it is done, never because a box was ticked. Skip any step; it stays here until you come back (Ctrl+K, \u201cWelcome\u201d)." }),
        h("div", { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(p.total), "aria-valuenow": String(p.done), "aria-label": "Setup progress", style: "height:8px;border-radius:99px;background:rgba(110,168,255,.14);overflow:hidden;margin-top:18px" },
          h("div", { style: "height:100%;width:100%;transform-origin:left;transform:scaleX(" + (pct / 100) + ");background:linear-gradient(90deg,#3d6bff,#34d399);transition:transform .4s ease" })),
        h("div", { cls: "row between", style: "margin-top:10px;font-size:13px" }, h("span", { cls: "muted", text: p.done + " of " + p.total + " done" + (p.skipped ? " · " + p.skipped + " skipped" : "") + (p.unavailable ? " · " + p.unavailable + " not on this machine" : "") }), next ? h("span", null, h("span", { cls: "faint", text: "Next: " }), h("b", { text: next.title })) : h("b", { style: "color:var(--ok)", text: "All done" }))));
      d.steps.forEach(function (st, i) {
        var s = STATE[st.state] || STATE.todo, cmd = st.command;
        var copy = cmd ? ui("pick", "Copy", function () { var nav = window.navigator; if (nav && nav.clipboard) nav.clipboard.writeText(cmd).then(function () { toast("Copied: run it in a terminal", "ok"); }, function () {}); }, { "aria-label": "Copy the command" }) : null;
        box.appendChild(h("div", { cls: "card stack", "data-step": st.id, "data-state": st.state, style: "gap:10px" + (st.id === d.next ? ";border-color:rgba(110,168,255,.55)" : "") },
          h("div", { cls: "row", style: "align-items:flex-start;gap:14px" },
            h("div", { "aria-hidden": "true", style: "flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;font-weight:700;background:" + (st.state === "done" ? "rgba(52,211,153,.15)" : "rgba(110,168,255,.12)") + ";color:" + (st.state === "done" ? "#34d399" : "#a8c6ff"), text: st.state === "done" ? "\u2713" : String(i + 1) }),
            h("div", { style: "flex:1;min-width:0" }, h("div", { cls: "row between" }, h("div", { style: "font-weight:640", text: st.title }), pill(s[0], s[1])),
              h("div", { cls: "muted", style: "font-size:13px;margin-top:2px", text: st.why }),
              h("div", { cls: "faint", "data-evidence": st.id, style: "font-size:12.5px;margin-top:6px", text: "Checked: " + st.evidence }))),
          cmd && st.state !== "done" ? h("div", { cls: "row", style: "gap:8px;padding:8px 10px;border-radius:10px;background:rgba(15,23,41,.6);border:1px solid var(--line)" }, h("code", { cls: "mono", style: "flex:1;font-size:12.5px;overflow-x:auto;white-space:nowrap", text: cmd }), copy) : null,
          st.id === "disk" && st.state !== "done" ? h("p", { cls: "faint", style: "margin:0;font-size:12px", text: "Purser never runs this for you. Run it in a terminal, enter the passphrase you set at install, choose a PIN; keep the passphrase as the recovery key. Then press Check." }) : null,
          h("div", { cls: "row", style: "gap:8px;justify-content:flex-end" },
            st.recheck ? act("call.welcome.check", function () { call("welcome.check", { step: st.id }, function () { route(); }); }, { label: "Check" }) : null,
            st.open && ACTIONS[st.open] ? act(st.open, function () { go(ACTIONS[st.open].app); }, { label: st.state === "done" ? "Review" : "Open", primary: st.id === d.next }) : null,
            st.skippable && st.state !== "done" ? act("call.welcome.skip", function () { call("welcome.skip", { step: st.id, skip: st.state !== "skipped" }, function () { route(); }); }, { label: st.state === "skipped" ? "Bring back" : "Skip for now" }) : null)));
      });
      if (r.data.doctor !== undefined) box.appendChild(doctorCard(r.data.doctor, true));
      box.appendChild(h("div", { cls: "row" }, act("call.welcome.done", function () { call("welcome.done", null, function () { go("security"); }); }, { primary: p.done === p.total, label: p.done === p.total ? "Finish setup" : "Close for now" }), h("span", { cls: "faint", style: "font-size:12.5px", text: p.done === p.total ? "" : "What is not done stays on this checklist." })));
      return box;
    });
  }
  function viewMigrate() {
    return read("migrate").then(function (r) {
      var box = h("div", { cls: "stack mw", style: "max-width:1100px" });
      box.appendChild(head("Move from Windows", "Dual-boot first. Purser reads the Windows partition, or the USB stick you filled in Windows, read-only and copies your documents, browser bookmarks and Wi-Fi networks into ~/Windows. Nothing on Windows is ever written; BitLocker is left untouched and Purser never asks for its recovery key.", act("call.migrate.scan", function () { call("migrate.scan", null, function () { route(); }); })));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data, size = function (b) { return b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : b >= 1e3 ? Math.round(b / 1e3) + " kB" : b + " B"; };
      var win = d.volumes.filter(function (v) { return v.state === "ntfs"; })[0], stick = (d.sticks || []).filter(function (s) { return s.state === "readable"; })[0];
      var src = h("div", { cls: "grid g3" });
      d.volumes.forEach(function (v) {
        src.appendChild(h("div", { cls: "card stack", "data-volume": v.state, style: "gap:8px" }, h("div", { cls: "row between" }, h("b", { text: (v.label || "Windows") }), v.state === "bitlocker" ? h("span", { cls: "tag warn", text: "BitLocker: untouched" }) : h("span", { cls: "tag ok", text: "Read-only" })), h("span", { cls: "mono faint", text: v.dev + " \u00b7 " + v.size }), h("div", { cls: "muted", style: "font-size:13px", text: v.note }),
          v.state === "bitlocker" ? h("ul", { cls: "plain", style: "font-size:12.5px;margin:0" }, (d.bitlocker_help || []).map(function (t) { return h("li", { cls: "faint", style: "margin:4px 0", text: t }); })) : act("call.migrate.inventory", function () { call("migrate.inventory", { source: "windows", dev: v.dev }, function () { route(); }); }, { label: "See what is there" })));
      });
      (d.sticks || []).forEach(function (s) {
        src.appendChild(h("div", { cls: "card stack", "data-stick": s.state, style: "gap:8px" }, h("div", { cls: "row between" }, h("b", { text: s.label || "USB stick" }), h("span", { cls: "tag " + (s.state === "readable" ? "ok" : "warn"), text: s.state === "readable" ? "Stick \u00b7 read-only" : "BitLocker To Go: untouched" })), h("span", { cls: "mono faint", text: s.dev + " \u00b7 " + s.size + " \u00b7 " + s.fstype }), h("div", { cls: "muted", style: "font-size:13px", text: s.note }),
          s.state === "readable" ? act("call.migrate.inventory", function () { call("migrate.inventory", { source: "stick", dev: s.dev }, function () { route(); }); }, { label: "See what is on it" }) : null));
      });
      if (!d.volumes.length && !(d.sticks || []).length) src.appendChild(h("div", { cls: "banner" }, h("span", { cls: "dot off" }), h("div", null, h("b", { text: "No Windows volume or stick found. " }), "Plug in the stick from Windows (INSTALL.md W0) and press Look for Windows.")));
      box.appendChild(src);
      var invRows = [["windows", d.inventory.windows, win ? win.dev : null], ["stick", d.inventory.stick, stick ? stick.dev : null]].filter(function (x) { return x[1].length; });
      invRows.forEach(function (x) {
        var t = h("table", null, h("tr", null, h("th", { text: x[0] === "stick" ? "On the stick" : "On Windows" }), h("th", { text: "Files" }), h("th", { text: "Size" })));
        x[1].forEach(function (it) { t.appendChild(h("tr", { "data-inventory": it.id }, h("td", { text: it.id === "bookmarks" ? "Bookmarks" : it.id === "wifi" ? "Wi-Fi networks" : it.id }), h("td", { cls: "mono", text: String(it.files) }), h("td", { cls: "mono", text: it.bytes ? size(it.bytes) : "\u2014" }))); });
        var has = function (w) { return x[1].some(function (it) { return it.what === w; }); };
        box.appendChild(h("div", { cls: "card stack", style: "gap:10px" }, t, h("div", { cls: "row", style: "gap:8px;flex-wrap:wrap" }, d.items.filter(function (it) { return has(it.id) && (x[0] === "stick" ? !!x[2] : true); }).map(function (it) {
          return act("call.migrate.import", function () { call("migrate.import", x[2] ? { what: it.id, source: x[0], dev: x[2] } : { what: it.id, source: x[0] }, function () { route(); }); }, { label: "Import " + it.title.toLowerCase() + (x[0] === "stick" ? " from the stick" : "") });
        }))));
      });
      var prog = h("div", { cls: "grid g3" });
      d.progress.forEach(function (g) {
        var it = d.items.filter(function (x) { return x.id === g.what; })[0] || { title: g.what, detail: "" }, pc = g.percent === null ? 0 : g.percent;
        prog.appendChild(h("div", { cls: "card stack", "data-progress": g.what, style: "gap:8px" }, h("div", { cls: "row between" }, h("h2", { style: "margin:0", text: it.title }), pill(g.state === "done" ? "ok" : g.state === "failed" ? "bad" : g.state === "running" ? "warn" : "off", g.state === "idle" ? "not yet" : g.state)), h("p", { cls: "muted", style: "margin:0;font-size:13px", text: it.detail }),
          h("div", { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pc), "aria-label": it.title + " import", style: "height:6px;border-radius:99px;background:rgba(110,168,255,.14);overflow:hidden" }, h("div", { style: "height:100%;width:100%;transform-origin:left;transform:scaleX(" + pc / 100 + ");background:" + (g.state === "failed" ? "var(--bad)" : "#3d6bff") })),
          h("div", { cls: "faint", style: "font-size:12.5px", text: g.state === "idle" ? "Nothing copied yet." : (g.files === null ? "" : g.files + " files, " + size(g.bytes || 0)) + (g.skipped ? " \u00b7 " + g.skipped + " skipped (links, unreadable)" : "") + (g.source ? " \u00b7 from " + (g.source === "stick" ? "the stick" : "Windows") : "") })));
      });
      box.appendChild(h("h2", { style: "margin:8px 0 0", text: "Imports" }));
      box.appendChild(prog);
      if (d.wifi && d.wifi.length) box.appendChild(h("div", { cls: "card stack", "data-card": "wifi" }, h("h2", { style: "margin:0", text: "Wi-Fi networks from Windows" }), h("ul", { cls: "plain" }, d.wifi.map(function (w) { return h("li", { style: "margin:6px 0" }, pill(w.ok ? "ok" : "warn", w.ssid || w.file), h("span", { cls: "muted", style: "font-size:13px", text: " " + (w.ok ? "ready to join (" + w.security + ")" : w.reason) })); })), h("p", { cls: "faint", style: "margin:0;font-size:12px", text: "The exports hold passwords in clear text: they are kept 0600 in ~/Windows/wifi. Join a network in Settings, Wi-Fi, then delete the export from the stick." })));
      if (d.summary && d.summary.length) box.appendChild(h("div", { cls: "card stack", "data-card": "summary" }, h("h2", { style: "margin:0", text: "Summary" }), h("ul", { cls: "plain" }, d.summary.map(function (s) { return h("li", { style: "margin:4px 0" }, pill(s.ok ? "ok" : "bad", s.what), h("span", { cls: "muted", style: "font-size:13px", text: " " + s.files + " files, " + size(s.bytes) + (s.skipped ? ", " + s.skipped + " skipped" : "") + " from " + (s.source === "stick" ? "the stick" : "Windows") + " \u00b7 " + String(s.at).slice(0, 16).replace("T", " ") })); })),
        h("p", { cls: "faint", style: "margin:0;font-size:12px", text: "Bookmarks: in Purser Browser, Bookmarks and lists, Import bookmarks and settings, Bookmarks HTML file, ~/Windows/bookmarks.html." })));
      if (d.progress.some(function (g) { return g.state === "running"; })) setTimeout(function () { if (APP === "migrate") peek("migrate.progress", null, function () { if (APP === "migrate") route(); }); }, 2000);
      return box;
    });
  }
  function viewAudit() {
    return read("audit").then(function (r) {
      var box = h("div", { cls: "stack" });
      box.appendChild(head("Audit log", "Every action started here, allowed or refused: hash-chained, each line signed with Ed25519 and ML-DSA-65 by purser-gated, whose key the desktop cannot reach. Parameters are kept as their SHA-256 only.", h("div", { cls: "row" }, act("call.audit.verify", function () { call("audit.verify"); }, { primary: true }), act("call.audit.export", function () { call("audit.export"); }))));
      if (!r.ok) { box.appendChild(fail(r)); return box; }
      var d = r.data;
      box.appendChild(h("div", { cls: "banner" }, h("span", { cls: "dot " + (d.verified ? "ok" : "bad") }), h("div", null, h("b", { text: d.verified ? d.count + " lines verify. " : "The log does NOT verify. " }), "Signing key " + d.key_id + " (Ed25519 + ML-DSA-65), sealed to the TPM.")));
      var t = h("table", null, h("tr", null, h("th", { text: "#" }), h("th", { text: "When" }), h("th", { text: "Role" }), h("th", { text: "Action" }), h("th", { text: "Gate" }), h("th", { text: "Outcome" }), h("th", { text: "Detail" })));
      d.entries.forEach(function (e) { t.appendChild(h("tr", null, h("td", { cls: "mono faint", text: String(e.seq) }), h("td", { cls: "mono", text: e.at.slice(5, 16).replace("T", " ") }), h("td", { text: e.role }), h("td", { cls: "mono", text: e.action }), h("td", null, e.gate === "pin+key" ? h("span", { cls: "tag warn", text: "PIN + key" }) : h("span", { cls: "faint", text: "—" })), h("td", null, pill(e.outcome === "done" ? "ok" : e.outcome === "refused" ? "bad" : e.outcome === "failed" ? "bad" : "info", e.outcome)), h("td", { cls: "muted", text: e.detail }))); });
      box.appendChild(h("div", { cls: "card" }, t));
      return box;
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Routing
  // The views are a Map and the titles a table with no prototype: a name from the location hash can only be one of
  // these keys, never "constructor", "__proto__" or another inherited name (CodeQL js/unvalidated-dynamic-method-call).
  var VIEWS = new Map([["cockpit", viewCockpit], ["security", viewSecurity], ["status", viewStatus], ["approvals", viewApprovals], ["cloud", viewCloud], ["ask", viewAsk], ["agents", viewAgents], ["releases", viewReleases], ["kb", viewKb], ["brain", viewBrain], ["office", viewOffice], ["docs", viewDocs], ["sheets", viewSheets], ["slides", viewSlides], ["files", viewFiles], ["vps", viewVps], ["passwords", viewPasswords], ["pulse", viewPulse], ["net", viewNet], ["journal", viewJournal], ["devices", viewDevices], ["scan", viewScan], ["meet", viewMeet], ["taskman", viewTaskman], ["vpn", viewVPN], ["ai", viewAI], ["stack", viewStack], ["terminal", viewTerminal], ["hq", viewHQ], ["paydemo", viewPayDemo], ["observe", viewObserve], ["forge", viewForge], ["pilot", viewPilot], ["print", viewPrint], ["socials", viewSocials], ["settings", viewSettings], ["welcome", viewWelcome], ["migrate", viewMigrate], ["audit", viewAudit]]);
  var TITLES = Object.assign(Object.create(null), { cockpit: "Cockpit", security: "Security Center", status: "Status", approvals: "Approvals", cloud: "Purser Cloud", ask: "Ask Purser", agents: "Agents hub", releases: "Release centre", kb: "Knowledge", brain: "Brain", office: "Office", docs: "Docs", sheets: "Sheets", slides: "Slides", files: "Files", vps: "VPS", passwords: "Passwords", pulse: "Pulse", net: "Net", journal: "Journal", devices: "Devices", scan: "Scan", stack: "Stack", terminal: "Terminal", hq: "Agent HQ", paydemo: "Agent payments demo", observe: "Observability", ai: "Local AI", taskman: "Task Manager", vpn: "VPN", meet: "Meet", forge: "Forge", pilot: "Pilot", print: "Print", socials: "Socials", settings: "Settings", welcome: "Welcome", migrate: "Move from Windows", audit: "Audit log" });
  /** The app a location hash names, or null: only an app of this page (an own key of VIEWS, never an inherited name)
   *  whose open action this role has (an own key of ACTIONS). */
  function appOf(name, views, actions) { var own = Object.prototype.hasOwnProperty; return typeof name === "string" && views.has(name) && own.call(actions, "open." + name) ? name : null; }
  function route() {
    var hsh = (location.hash || "#security").slice(1).split("/");
    var asked = appOf(hsh[0], VIEWS, ACTIONS);
    if (!asked && location.hash) toast("There is no app called \u201c" + hsh[0].slice(0, 40) + "\u201d here; the Security Center is shown.", "warn");
    APP = asked || "security"; SUB = hsh.slice(1).join("/");
    document.getElementById("app-title").textContent = TITLES[APP];
    paintTheme(APP); var al = document.getElementById("app-logo"); if (al) { al.textContent = ""; al.appendChild(logo(APP, 30)); }
    document.title = TITLES[APP] + " · Purser OS";
    rail();
    var view = VIEWS.get(APP) || viewSecurity;
    view(SUB).then(function (el) { main.textContent = ""; main.appendChild(el); if ((APP === "security" || APP === "cockpit") && window.PurserSafe) window.PurserSafe.news(main, { h: h, act: act, call: peek }); document.dispatchEvent(new Event("purser:rendered")); }, function (e) { main.textContent = ""; main.appendChild(fail({ message: "This view could not be drawn: " + String(e && e.message || e).slice(0, 160) })); document.dispatchEvent(new Event("purser:rendered")); });
  }
  // The registry, then the first view; but not before every app's script has run (they are deferred after this one, and
  // the answer can come first: the app's view then found its module missing).
  var asked = api("/api/actions");
  function boot() {
    asked.then(function (r) {
      if (r.ok) { ROLE = r.data.role; SAMPLE = r.data.sample; r.data.actions.forEach(function (a) { ACTIONS[a.id] = a; }); if (Array.isArray(r.data.shortcuts)) SHORTCUTS = r.data.shortcuts; }
      frame(); route();
      // The opening screen: on the desk (not in an app's own window) when no app was asked for.
      if (!WINDOW && !location.hash) { try { home(); } catch (e) { void e; } }
    });
  }
  // While deferred scripts run the document already says "interactive"; DOMContentLoaded comes after the last of them.
  if (document.readyState === "loading" || document.readyState === "interactive") document.addEventListener("DOMContentLoaded", boot); else boot();
  window.__purserDesk = { actions: function () { return ACTIONS; }, shortcuts: function () { return SHORTCUTS; }, shortcutGroups: shortcutGroups, showShortcuts: shortcutsSheet };
})();
