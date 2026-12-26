// Purser OS Workstation's look, shared by every app page (ROADMAP P0 26, P1 41/48/49, P2 483):
//   - the network ground behind every page: the site's network over a dotted Earth (src/ui/netGlobe.ts, placement
//     "page"), served inside /globe.js under the desk's strict CSP (script-src 'self', no inline script); it pauses off
//     screen and in a hidden window, stands still under reduced motion, and never takes a click (aria-hidden, CSS
//     pointer-events: none)
//   - a fine grain over the page's gradients so they do not band on the OLED panel: drawn once per size on a canvas
//     (the CSP allows no data: image), still, below the apps, never takes a click
//   - verdict(): the Security Center's one verdict (all good, attention, act now, no live answer) from the live state
//     only; "all good" (green) needs a live answer in which every check holds, never a sample, a missing or a stale one
//   - waitView(): what the Approvals app says while a payment waits on the CFO's Face ID, and after; this machine never
//     approves, so no outcome of the wait is ever shown as approved or green
// Pure functions on window.__purserLook; the DOM work below runs only where the page has the canvases.
/* global document, window, requestAnimationFrame */
"use strict";
(function () {
  var own = Object.prototype.hasOwnProperty;
  function str(v, n) { return typeof v === "string" ? v.slice(0, n || 120) : ""; }

  /** The one verdict. d is the security read's data (untrusted shape: every field is checked); o.live is true only for
   *  a live backend (the renderer's sample says false). Returns { level, tone, title, line, reasons[] }, each reason
   *  { level: "act" | "attention", text, app, sub } naming where to act. */
  function verdict(d, o) {
    var live = !!(o && o.live === true);
    var none = { level: "unknown", tone: "off", title: "No live answer", line: "Purser shows nothing as safe until this machine's own checks answer.", reasons: [] };
    if (!d || typeof d !== "object" || Array.isArray(d)) return none;
    var st = d.state && typeof d.state === "object" ? d.state : {}, reasons = [];
    function why(level, text, app, sub) { reasons.push({ level: level, text: text, app: app, sub: sub || "" }); }
    var img = d.image && typeof d.image === "object" ? d.image : null;
    var vault = st.vault && typeof st.vault === "object" ? str(st.vault.state, 20) : "", n1 = str(st.n1, 20);
    var guard = st.guard && typeof st.guard === "object" ? st.guard : {};
    var defs = Array.isArray(d.defences) ? d.defences.filter(function (x) { return x && typeof x === "object"; }) : [];
    var findings = d.guard && Array.isArray(d.guard.findings) ? d.guard.findings : [];
    var keys = Array.isArray(d.keys) ? d.keys : [];
    // Act now: what is refused or broken.
    if (img && img.signed === false) why("act", "The running image is not verified", "security", "updates");
    if (guard.state === "incident") why("act", (Number(guard.incidents) || 1) + " open guard incident" + (Number(guard.incidents) === 1 ? "" : "s"), "security", "guard");
    else if (findings.some(function (f) { return f && (f.severity === "critical" || f.severity === "high"); })) why("act", "A high-severity guard finding", "security", "guard");
    if (vault === "degraded" || vault === "down") why("act", "The vault is " + (vault === "down" ? "not running" : "degraded"), "approvals", "");
    if (n1 === "down") why("act", "The link to notary N1 is down", "status", "uptime");
    if (st.uptime && Array.isArray(st.uptime.down) && st.uptime.down.length) why("act", st.uptime.down.length + " probe" + (st.uptime.down.length === 1 ? "" : "s") + " down", "status", "uptime");
    if (st.integrity && st.integrity.state === "changed") why("act", "A file or the tamper seal changed", "status", "security");
    defs.forEach(function (x) { if (x.level === "bad") why("act", str(x.name, 40) + ": " + str(x.value, 60), "status", "security"); });
    // Attention: what waits for the owner, nothing refused.
    defs.forEach(function (x) { if (x.level === "warn") why("attention", str(x.name, 40) + ": " + str(x.value, 60), "status", "security"); });
    if (vault === "sealed") why("attention", "The vault is sealed", "approvals", "");
    if (n1 === "connecting") why("attention", "The N1 link is connecting", "status", "uptime");
    if (n1 === "not_configured") why("attention", "Notary N1 is not set up", "welcome", "");
    if (st.update && st.update.due === true) why("attention", "An update is ready", "security", "updates");
    if ((st.keys && st.keys.rotation_due === true) || keys.some(function (k) { return k && k.due === true; })) why("attention", "A key rotation is due", "security", "keys");
    var waiting = st.approvals && typeof st.approvals === "object" ? st.approvals.waiting : null;
    if (typeof waiting === "number" && waiting > 0) why("attention", waiting + " approval" + (waiting === 1 ? "" : "s") + " waiting for the CFO", "approvals", "");
    if (findings.length && !reasons.some(function (r) { return r.sub === "guard"; })) why("attention", findings.length + " guard finding" + (findings.length === 1 ? "" : "s") + " to read", "security", "guard");
    var overall = d.overall;
    if (guard.state === "unknown" && (overall === "attention" || reasons.length)) why("attention", "The guard is not checked: its last pass is too old, or none is on record", "security", "guard");
    if (overall === "alert" && !reasons.some(function (r) { return r.level === "act"; })) why("act", "The state reports an alert", "security", "guard");
    var acts = reasons.filter(function (r) { return r.level === "act"; }).length, attn = reasons.length - acts;
    if (acts) return { level: "act", tone: "bad", title: "Act now", line: acts + " thing" + (acts === 1 ? "" : "s") + " refused or broken" + (attn ? ", " + attn + " more waiting" : "") + ". Each line opens where to act.", reasons: reasons };
    if (overall === "attention" || attn) return { level: "attention", tone: "warn", title: "Attention", line: (attn || 1) + " thing" + (attn === 1 ? "" : "s") + " wait" + (attn === 1 ? "s" : "") + " for you; nothing is refused.", reasons: reasons };
    // All good: a live answer, the server's own state "ok", the image signed, and every defence answered and holding.
    var allHold = overall === "ok" && img !== null && img.signed === true && defs.length > 0 && defs.every(function (x) { return x.level === "ok"; }) && guard.state === "ok" && vault === "ready" && n1 === "authenticated";
    if (allHold && live) return { level: "ok", tone: "ok", title: "All good", line: "Every check answered live and holds: the signed image, the vault, the N1 link, the guard and " + defs.length + " defences.", reasons: [] };
    if (allHold) return { level: "unknown", tone: "info", title: "All good in the sample", line: "Sample data, not a live answer: nothing here is shown green.", reasons: [] };
    var silent = defs.filter(function (x) { return x.level !== "ok"; }).map(function (x) { return str(x.name, 40); });
    if (guard.state === "unknown") silent.push("the guard");
    return { level: "unknown", tone: "off", title: "No live answer", line: silent.length ? "Not answered: " + silent.join(", ") + ". Nothing is shown as safe until it answers." : none.line, reasons: reasons };
  }

  /** The Approvals app's words while a payment waits on the CFO, and after (the outcomes of src/phoneWait.ts). No
   *  outcome is green: this machine cannot verify an approval, it only sees the entry leave Purser Cloud's queue. */
  var WAIT = {
    waiting: { tone: "info", title: "Waiting for Face ID on your iPhone", line: "Or a touch on your Purser Key, wherever the CFO signs. This window only watches Purser Cloud's queue; it cannot approve.", again: false },
    left_queue: { tone: "info", title: "It left the queue", line: "Signed with Face ID on the phone, or cancelled: Purser Cloud says which. Open it there to see.", again: false },
    terms_changed: { tone: "bad", title: "Its terms changed while it waited", line: "What was shown is not what waits now. Look at it again before the phone signs anything.", again: false },
    not_waiting: { tone: "off", title: "Not waiting in Purser Cloud", line: "Purser Cloud has no such payment waiting.", again: false },
    cloud_unreadable: { tone: "warn", title: "Purser Cloud did not answer", line: "Nothing is assumed approved. Wait again once the Cloud answers.", again: true },
    timeout: { tone: "warn", title: "Still waiting for Face ID", line: "The CFO has not signed yet. Wait again, or open it in Purser Cloud.", again: true },
    failed: { tone: "warn", title: "The wait could not start", line: "Nothing is assumed approved.", again: true },
  };
  function waitView(outcome) { var k = typeof outcome === "string" && own.call(WAIT, outcome) ? outcome : "failed"; var w = WAIT[k]; return { key: k, tone: w.tone, title: w.title, line: w.line, again: w.again }; }

  window.__purserLook = { verdict: verdict, waitView: waitView };

  // ---------------------------------------------------------------------------------------------------------------
  // The page's ground and grain (only where the page has their canvases: the desk's index.html).
  if (typeof document === "undefined" || !document.getElementById) return;
  var ground = document.getElementById("desk-ground");
  if (ground && typeof window.__purserPageNet === "function") { try { window.__purserPageNet(); } catch (e) { void e; } }
  var grain = document.getElementById("desk-grain");
  if (!grain || !grain.getContext) return;
  // A seeded noise tile, the same on every visit, repeated over the window at device pixels (sharp at 4K).
  var seed = 11; function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  var tile = document.createElement("canvas"); tile.width = tile.height = 128;
  var tx = tile.getContext("2d");
  if (!tx) return;
  var img = tx.createImageData(128, 128);
  for (var i = 0; i < img.data.length; i += 4) { var v = rnd() < .5 ? 0 : 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = Math.round(rnd() * 255); }
  tx.putImageData(img, 0, 0);
  var W = 0, H = 0, queued = false;
  function paint() {
    queued = false;
    var d = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(window.innerWidth * d), h = Math.round(window.innerHeight * d);
    if (w === W && h === H) return;
    W = w; H = h; grain.width = w; grain.height = h;
    var g = grain.getContext("2d"); if (!g) return;
    g.fillStyle = g.createPattern(tile, "repeat"); g.fillRect(0, 0, w, h);
  }
  paint();
  window.addEventListener("resize", function () { if (!queued) { queued = true; requestAnimationFrame(paint); } });
})();
