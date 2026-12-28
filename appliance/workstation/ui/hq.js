// Agent HQ (hq.js): Purser's agents as little characters in an office, each where its real state puts it. Purser's own
// figures (round, chubby, big eyes, one accessory per agent, a colour per role), drawn on one canvas; nothing here is
// anyone else's character or art.
//   - The state comes from the run ledger and the kill switch only (agents.board: src/agentOps.ts, agentRuns.ts board),
//     never from what a model says about itself: idle and working at its desk, waiting for a person at the CFO's door,
//     held by a guard (a red lamp on its desk), stopped by the kill switch (the break room, greyed), drafting outreach
//     (the mail room). Each agent's desk is in its team's cubicle (Money desk, Security, Ops, Outreach, Other); the
//     connectors (Claude, Grok, Turnstone) are visitors at the connectors desk, on or off as the gate's state has them.
//   - When a state changes the agent walks there: a path planned on the floor's grid around every desk, wall and piece
//     of furniture (A*, then pulled straight where the floor is clear), depth-sorted against the desks it passes.
//   - Zoom (wheel, pinch, double-click, + and -, 1 to 6 for a cubicle): far, the characters and the counts; close, each
//     desk's monitor shows what the ledger says it does now (the task, the step, the time, the last tool, the budget,
//     what comes next), as text drawn with fillText, shortened and marked untrusted.
//   - HQ shows; it cannot approve, pay, resume or loosen anything. Its one control is the kill switch's pause, which
//     only takes away (agents.pause through the gate's agents.control: only a tighter state is written).
//   - Names, summaries and every other string from the ledger are data: set with textContent in the page (h's text) and
//     drawn with fillText on the canvas; never markup.
//   - One canvas, requestAnimationFrame only, at the display's rate; devicePixelRatio capped at 2; the floor, walls and
//     furniture cached in offscreen layers; no allocation in a frame (typed arrays, and strings made when the data
//     arrives); no layout read in a frame (the size comes from a ResizeObserver); no frame while hidden or once the view
//     is gone; one still frame under prefers-reduced-motion.
/* global window, document, performance */
"use strict";
(function () {
  // ---- state and place ------------------------------------------------------------------------------------------
  /** A run's reason that is a guard of the runner holding (agentRuns.ts): the red lamp. */
  var GUARD = { tool_refused: 1, schema_refused: 1, budget: 1, loop: 1, output_too_large: 1, rate_limited: 1, egress_refused: 1, not_registered: 1, role_refused: 1, gate_refused: 1, timeout: 1 };
  /** Board statuses that mean the agent may not run now (agentControl.ts mayRun). */
  var HELD = { paused: 1, stopped: 1, retired: 1, no_owner: 1 };
  var STATES = ["idle", "working", "waiting", "blocked", "failed", "stopped", "outreach"];
  var PLACE = { idle: "desk", working: "desk", waiting: "door", blocked: "desk", failed: "desk", stopped: "break", outreach: "mail" };
  var WORDS = {
    idle: "Idle at its desk", working: "Working at its desk", waiting: "Waiting for a person at the CFO's door (only the CFO's key approves)",
    blocked: "Held by a guard: the red lamp on its desk", failed: "Its last run failed", stopped: "Stopped by the kill switch: in the break room",
    outreach: "Drafting outreach in the mail room (a person sends, never the agent)",
  };
  var SHORT = { idle: "idle", working: "working", waiting: "waiting for a person", blocked: "held by a guard", failed: "failed", stopped: "stopped", outreach: "drafting outreach" };
  var REASON_WORDS = { model_error: "model error", tool_refused: "tool refused by code", schema_refused: "schema refused", timeout: "timeout", budget: "budget hit", kill_switch: "kill switch", loop: "loop stopped", output_too_large: "output too large", rate_limited: "rate limited", egress_refused: "host refused", not_registered: "not in the registry", retired: "retired", no_owner: "no owner", ended: "ended", role_refused: "role may not start it", gate_refused: "refused at the gate", task_failed: "the task failed" };

  function isOutreach(a) { var t = a.tools || []; return /^outreach/.test(a.slug || "") || t.indexOf("draft.outreach") >= 0 || t.indexOf("draft.message") >= 0; }
  /** One agent of the board to its state: from its status (the kill switch, the registry) and its last run, in code. */
  function stateOf(a, everyStopped) {
    if (everyStopped || HELD[a.status]) return "stopped";
    if (a.status === "running") return isOutreach(a) ? "outreach" : "working";
    var r = a.last_run;
    if (r && ((r.outcome === "refused" && r.reason !== "kill_switch") || (r.reason && GUARD[r.reason]) || (r.outcome === "failed" && r.tools_refused && r.tools_refused.length))) return "blocked";
    if (a.status === "failed" || (r && r.outcome === "failed")) return "failed";
    if (r && r.outcome === "done" && r.proposals && r.proposals.length) return "waiting";
    return "idle";
  }
  function placeOf(a, everyStopped) { var s = stateOf(a, everyStopped); return { state: s, place: PLACE[s] }; }

  // ---- the office: rooms, cubicles by team, furniture (tile units; u to the right and down, v to the left and down) -----
  var U = 30, V = 20;
  var TEAM_OF = {
    reader: "money", checker: "money", coder: "money", payer: "money",
    "sentinel-briefing": "security", "sentinel-helper": "security", "defense-research": "security", "ci-doctor": "security", "dependency-watcher": "security", "crypto-steward": "security",
    "docs-freshness": "ops", "inbox-triage": "ops", "ask-purser": "ops", "morning-check": "ops", "ops-watch": "ops", "release-notes": "ops", "local-advisor": "ops", "hub-tasks": "ops", "stack-builder": "ops", "research-note": "ops", "research-brief": "ops",
    "outreach-draft": "outreach", "outreach-drafter": "outreach", "socials-draft": "outreach",
  };
  /** The cubicle of an agent by its slug; one the office does not know sits in Other. */
  function teamOf(slug) { return Object.prototype.hasOwnProperty.call(TEAM_OF, slug) ? TEAM_OF[slug] : "other"; }
  function row(us, v) { return us.map(function (u) { return [u, v]; }); }
  /** Each cubicle: its floor (u0, v0, u1, v1), its desks, its low glass walls [axis, at, from, to, gaps]. */
  var TEAMS = [
    { id: "money", name: "Money desk", colour: "#f5b544", tint: "rgba(245,181,68,.09)", r: [0.3, 0.3, 8.6, 5.8], desks: row([2.6, 6.2], 2.1).concat(row([2.6, 6.2], 4.5)), walls: [["u", 8.6, 0.3, 5.8, []], ["v", 5.8, 0.3, 8.6, [[3.6, 5.0]]]], plate: [4.45, 5.8] },
    { id: "security", name: "Security", colour: "#6ea8ff", tint: "rgba(110,168,255,.09)", r: [9.6, 0.3, 19.7, 5.8], desks: row([11.6, 14.6, 17.6], 2.1).concat(row([11.6, 14.6, 17.6], 4.5)), walls: [["u", 9.6, 0.3, 5.8, []], ["v", 5.8, 9.6, 19.7, [[12.6, 13.8]]]], plate: [16.2, 5.8] },
    { id: "ops", name: "Ops", colour: "#8b93ff", tint: "rgba(139,147,255,.09)", r: [0.3, 7.2, 12.4, 12.7], desks: row([2.4, 5.2, 8.0, 10.8], 8.55).concat(row([2.4, 5.2, 8.0, 10.8], 10.35), row([2.4, 5.2, 8.0, 10.8], 12.15)), walls: [["v", 7.2, 0.3, 12.4, [[3.2, 4.4]]], ["u", 12.4, 7.2, 12.7, [[9.0, 10.2]]]], plate: [8.4, 7.2] },
    { id: "outreach", name: "Outreach", colour: "#2dd4bf", tint: "rgba(45,212,191,.09)", r: [13.4, 7.2, 19.7, 10.0], desks: row([14.9, 16.75, 18.6], 8.75), walls: [["v", 7.2, 13.4, 19.7, []], ["u", 13.4, 7.2, 10.0, [[7.4, 8.6]]], ["v", 10.0, 13.4, 19.7, []]], plate: [16.55, 7.2] },
    { id: "other", name: "Other", colour: "#94a3b8", tint: "rgba(148,163,184,.08)", r: [13.4, 10.0, 19.7, 12.7], desks: row([14.9, 16.75, 18.6], 11.9), walls: [["u", 13.4, 10.0, 12.7, [[10.4, 11.4]]]], plate: [16.55, 12.7] },
    { id: "connectors", name: "Connectors", colour: "#c6e2ff", tint: "rgba(198,226,255,.05)", r: [0.3, 13.3, 19.7, 19.7], desks: [], walls: [], plate: [10.0, 19.7] },
  ];
  var TEAM_IX = {}; TEAMS.forEach(function (t, i) { TEAM_IX[t.id] = i; });
  var ROOMS = [
    { id: "door", name: "The CFO's door", r: [20, 0, 30, 6.5], tint: "rgba(245,181,68,.07)", plate: [25, 6.5] },
    { id: "mail", name: "Mail room", r: [20, 6.5, 30, 13], tint: "rgba(45,212,191,.07)", plate: [25, 13] },
    { id: "break", name: "Break room", r: [20, 13, 30, 20], tint: "rgba(148,163,184,.08)", plate: [25, 19.75] },
  ];
  /** The tall glass between the rooms, with its doorways. */
  var ROOM_WALLS = [["u", 20, 0, 20, [[5.1, 7.9], [16.2, 17.6]]], ["v", 13, 0, 20, [[12.4, 13.4]]], ["v", 6.5, 20.6, 30, [[21.2, 22.6]]], ["v", 13, 20, 30, [[23.6, 24.8]]]];
  var DESKS = []; TEAMS.forEach(function (t, ti) { t.desks.forEach(function (d) { DESKS.push([d[0], d[1], ti]); }); });
  var FURN = [
    { id: "cfo", u: 28.2, v: 3.4, a: 0.9, b: 0.55, z: 0.55, c: ["#2a2340", "#1d1830", "#16122a"] },
    { id: "table", u: 24.5, v: 9.8, a: 2.0, b: 0.55, z: 0.45, c: ["#123b44", "#0d2b33", "#0a2229"], kind: "table" },
    { id: "shelf", u: 28.9, v: 8.4, a: 0.35, b: 1.3, z: 1.1, c: ["#123b44", "#0d2b33", "#0a2229"], kind: "shelf" },
    { id: "sofa1", u: 22.0, v: 14.1, a: 1.4, b: 0.35, z: 0.4, c: ["#3a4562", "#29314a", "#20273b"], kind: "sofa" },
    { id: "sofa2", u: 26.4, v: 14.1, a: 1.4, b: 0.35, z: 0.4, c: ["#3a4562", "#29314a", "#20273b"], kind: "sofa" },
    { id: "coffee", u: 29.45, v: 16.2, a: 0.32, b: 0.32, z: 1.0, c: ["#4a5570", "#333c55", "#2a3247"], kind: "coffee" },
    { id: "counter", u: 10.0, v: 15.6, a: 4.2, b: 0.45, z: 0.55, c: ["#24285a", "#1a1d45", "#141737"] },
    { id: "bench", u: 4.4, v: 19.2, a: 1.9, b: 0.3, z: 0.35, c: ["#283049", "#1d2438", "#171d2e"] },
    { id: "plant1", u: 0.8, v: 0.8, a: 0.3, b: 0.3, z: 0.4, c: ["#173a3a", "#11302f", "#0c2424"], kind: "plant" },
    { id: "plant2", u: 19.2, v: 0.8, a: 0.3, b: 0.3, z: 0.4, c: ["#173a3a", "#11302f", "#0c2424"], kind: "plant" },
    { id: "plant3", u: 0.8, v: 12.6, a: 0.3, b: 0.3, z: 0.4, c: ["#173a3a", "#11302f", "#0c2424"], kind: "plant" },
    { id: "plant4", u: 20.7, v: 19.3, a: 0.3, b: 0.3, z: 0.4, c: ["#173a3a", "#11302f", "#0c2424"], kind: "plant" },
    { id: "plant5", u: 29.3, v: 19.3, a: 0.3, b: 0.3, z: 0.4, c: ["#173a3a", "#11302f", "#0c2424"], kind: "plant" },
    { id: "plant6", u: 29.3, v: 13.6, a: 0.3, b: 0.3, z: 0.4, c: ["#173a3a", "#11302f", "#0c2424"], kind: "plant" },
  ];
  var SPOTS = {
    door: [[22.0, 2.2], [23.5, 2.2], [25.0, 2.2], [22.0, 3.7], [23.5, 3.7], [25.0, 3.7], [22.0, 5.2], [23.5, 5.2], [25.0, 5.2]],
    mail: [[22.4, 8.6], [24.2, 8.6], [26.0, 8.6], [27.6, 8.6], [22.4, 11.1], [24.2, 11.1], [26.0, 11.1], [27.6, 11.1]],
    break: (function () { var s = []; for (var r = 0; r < 5; r++) for (var c = 0; c < 7; c++) s.push([21.3 + c * 1.2 + (r % 2) * 0.3, 14.9 + r * 1.1]); return s; })(),
    visitor: [[7.6, 16.9], [10.0, 16.9], [12.4, 16.9]],
    away: [[3.2, 18.4], [4.4, 18.4], [5.6, 18.4]],
    // an agent of a full cubicle stands in the hall by Other
    spare: [[13.0, 11.5], [13.0, 12.1], [12.9, 10.9]],
  };
  function seatOf(j) { return [DESKS[j][0] - 0.75, DESKS[j][1] - 0.75]; }

  // ---- the floor's obstacles, rasterised once: a coarse grid for A*, a fine one for "is this straight line clear" ------
  var OB = [], WALLS = [];
  function ob(u0, v0, u1, v1) { OB.push(u0, v0, u1, v1); }
  DESKS.forEach(function (d) { ob(d[0] - 0.75, d[1] - 0.42, d[0] + 0.75, d[1] + 0.42); });
  FURN.forEach(function (f) { ob(f.u - f.a, f.v - f.b, f.u + f.a, f.v + f.b); });
  function wall(w, tall) {
    var axis = w[0], at = w[1], cuts = [w[2]];
    w[4].forEach(function (g) { cuts.push(g[0], g[1]); });
    cuts.push(w[3]);
    for (var i = 0; i < cuts.length; i += 2) {
      var a = cuts[i], b = cuts[i + 1]; if (b - a < 0.01) continue;
      WALLS.push(axis === "u" ? [at, a, at, b, tall] : [a, at, b, at, tall]);
      if (axis === "u") ob(at - 0.05, a, at + 0.05, b); else ob(a, at - 0.05, b, at + 0.05);
    }
  }
  TEAMS.forEach(function (t) { t.walls.forEach(function (w) { wall(w, 0); }); });
  ROOM_WALLS.forEach(function (w) { wall(w, 1); });
  ob(-1, -1, U + 1, 0.02); ob(-1, -1, 0.02, V + 1); ob(U - 0.02, -1, U + 1, V + 1); ob(-1, V - 0.02, U + 1, V + 1);
  var GW = U * 2, GH = V * 2, GN = GW * GH, BLK = new Uint8Array(GN), RW = U * 10, RH = V * 10, HARD = new Uint8Array(RW * RH);
  function raster(grid, w, hh, res, pad) {
    for (var k = 0; k < OB.length; k += 4) {
      var x0 = Math.max(0, Math.floor((OB[k] - pad) * res)), x1 = Math.min(w - 1, Math.ceil((OB[k + 2] + pad) * res)), y0 = Math.max(0, Math.floor((OB[k + 1] - pad) * res)), y1 = Math.min(hh - 1, Math.ceil((OB[k + 3] + pad) * res));
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { var cu0 = (x + 0.5) / res, cv0 = (y + 0.5) / res; if (cu0 >= OB[k] - pad && cu0 <= OB[k + 2] + pad && cv0 >= OB[k + 1] - pad && cv0 <= OB[k + 3] + pad) grid[y * w + x] = 1; }
    }
  }
  // A* walks between cell centres 0.22 tiles clear of everything; a pulled straight line stays 0.12 clear (0.19 with
  // the raster's half diagonal), so a path never crosses a desk, a wall or a piece of furniture.
  raster(BLK, GW, GH, 2, 0.22); raster(HARD, RW, RH, 10, 0.19);
  function hard(u, v) { var x = Math.floor(u * 10), y = Math.floor(v * 10); if (x < 0 || y < 0 || x >= RW || y >= RH) return true; return HARD[y * RW + x] === 1; }
  function los(u0, v0, u1, v1) { var du = u1 - u0, dv = v1 - v0, n = Math.ceil(Math.sqrt(du * du + dv * dv) / 0.05); for (var s = 1; s < n; s++) if (hard(u0 + (du * s) / n, v0 + (dv * s) / n)) return false; return true; }
  var G = new Float32Array(GN), F = new Float32Array(GN), CAME = new Int32Array(GN), SEEN = new Uint32Array(GN), SHUT = new Uint32Array(GN), HEAP = new Int32Array(GN * 8 + 8), CELLS = new Int32Array(GN), DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
  var gen = 0, hn = 0;
  function cu(c) { return ((c % GW) + 0.5) / 2; }
  function cv(c) { return (((c / GW) | 0) + 0.5) / 2; }
  function oct(a, b) { var dx = Math.abs((a % GW) - (b % GW)), dy = Math.abs(((a / GW) | 0) - ((b / GW) | 0)); return dx + dy - 0.5858 * Math.min(dx, dy); }
  function hpush(c) { var i = hn++; HEAP[i] = c; while (i > 0) { var p = (i - 1) >> 1; if (F[HEAP[p]] <= F[c]) break; HEAP[i] = HEAP[p]; HEAP[p] = c; i = p; } }
  function hpop() {
    var top = HEAP[0]; hn--;
    if (hn > 0) { HEAP[0] = HEAP[hn]; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < hn && F[HEAP[l]] < F[HEAP[m]]) m = l; if (r < hn && F[HEAP[r]] < F[HEAP[m]]) m = r; if (m === i) break; var tmp = HEAP[i]; HEAP[i] = HEAP[m]; HEAP[m] = tmp; i = m; } }
    return top;
  }
  function cellAt(u, v) { var x = Math.max(0, Math.min(GW - 1, Math.floor(u * 2))), y = Math.max(0, Math.min(GH - 1, Math.floor(v * 2))); return y * GW + x; }
  function freeNear(c) {
    if (!BLK[c]) return c;
    var cx = c % GW, cy = (c / GW) | 0;
    for (var r = 1; r < 8; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
      var x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
      if (!BLK[y * GW + x]) return y * GW + x;
    }
    return c;
  }
  /** A walk from (u0, v0) to (u1, v1), written into PU/PV from off (at most max points); returns how many. No allocation. */
  function planPath(u0, v0, u1, v1, PU, PV, off, max) {
    var s = freeNear(cellAt(u0, v0)), g = freeNear(cellAt(u1, v1)), found = false, m = 0, n, i;
    gen++; hn = 0; G[s] = 0; F[s] = oct(s, g); SEEN[s] = gen; CAME[s] = -1; hpush(s);
    while (hn > 0) {
      var c = hpop(); if (c === g) { found = true; break; }
      if (SHUT[c] === gen) continue; SHUT[c] = gen;
      var cx = c % GW, cy = (c / GW) | 0;
      for (var d = 0; d < 8; d++) {
        var x = cx + DI[d], y = cy + DJ[d]; if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
        var k = y * GW + x; if (BLK[k] || SHUT[k] === gen) continue;
        if (d >= 4 && (BLK[cy * GW + x] || BLK[y * GW + cx] || !los(cu(c), cv(c), cu(k), cv(k)))) continue;
        var ng = G[c] + (d >= 4 ? 1.4142 : 1); if (SEEN[k] === gen && ng >= G[k]) continue;
        SEEN[k] = gen; G[k] = ng; F[k] = ng + oct(k, g); CAME[k] = c; if (hn < HEAP.length) hpush(k);
      }
    }
    if (found) for (var q = g; q !== -1 && m < GN; q = CAME[q]) CELLS[m++] = q;
    PU[off] = u0; PV[off] = v0; n = 1;
    var au = u0, av = v0;
    for (i = m - 1; i >= 0; i--) {
      var nu = i > 0 ? cu(CELLS[i - 1]) : u1, nv = i > 0 ? cv(CELLS[i - 1]) : v1;
      if (!los(au, av, nu, nv)) { var ku = cu(CELLS[i]), kv = cv(CELLS[i]); if (n < max - 1) { PU[off + n] = ku; PV[off + n] = kv; n++; } au = ku; av = kv; }
    }
    PU[off + n] = u1; PV[off + n] = v1; n++;
    return n;
  }
  /** The same walk as a list of points (for tests and tools; allocates). */
  function pathOf(u0, v0, u1, v1) { var a = new Float32Array(64), b = new Float32Array(64), n = planPath(u0, v0, u1, v1, a, b, 0, 64), out = []; for (var i = 0; i < n; i++) out.push([a[i], b[i]]); return out; }

  // ---- the look: a colour per role, one accessory per agent -------------------------------------------------------------
  var ROLE_COLOUR = { reader: "#6ea8ff", researcher: "#8b93ff", drafter: "#2dd4bf", proposer: "#f5b544", operator: "#a8c6ff" };
  var ACC = { glasses: 1, magnifier: 2, headphones: 3, card: 4, shield: 5, envelope: 6, wrench: 7, book: 8, key: 9, bubble: 10, cup: 11, antenna: 12, hardhat: 13, pencil: 14, badge: 15 };
  var ACC_OF = { reader: "glasses", checker: "magnifier", coder: "headphones", payer: "card", "sentinel-briefing": "shield", "sentinel-helper": "shield", "outreach-draft": "envelope", "outreach-drafter": "envelope", "ci-doctor": "wrench", "dependency-watcher": "wrench", "research-note": "book", "research-brief": "book", "release-notes": "book", "crypto-steward": "key", "ask-purser": "bubble", "socials-draft": "bubble", "morning-check": "cup", "defense-research": "antenna", "ops-watch": "antenna", "local-advisor": "antenna", "stack-builder": "hardhat", "hub-tasks": "hardhat", "docs-freshness": "pencil", "inbox-triage": "pencil" };
  var ACC_ROLE = { reader: "glasses", researcher: "book", drafter: "pencil", proposer: "card", operator: "hardhat" };
  var VISITOR_COLOUR = { claude: "#ffb38a", grok: "#c6cfdf", turnstone: "#5ee3a0" };
  var STATE_DOT = ["#a8c6ff", "#6ea8ff", "#f5b544", "#ff5d6c", "#f5b544", "#64708a", "#2dd4bf"];
  function shade(hex, f) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return hex;
    var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    function c(x) { x = f < 0 ? x * (1 + f) : x + (255 - x) * f; return Math.max(0, Math.min(255, Math.round(x))); }
    return "rgb(" + c(r) + "," + c(g) + "," + c(b) + ")";
  }
  /** Text from the ledger for the canvas: one line, no control characters, at most n characters. */
  function clip(s, n) { var t = String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "\u2026" : t; } // eslint-disable-line no-control-regex
  /** The light of the hour (the window, the floor's patches): from the local clock. */
  function lightPhase(hour) { return hour < 6 || hour >= 20 ? "night" : hour < 8 ? "dawn" : hour < 17 ? "day" : "dusk"; }
  var CODEW = new Float32Array(24); (function () { var x = 0.37; for (var i = 0; i < 24; i++) { x = (x * 9301 + 0.49297) % 1; CODEW[i] = 0.25 + x * 0.7; } })();
  /** The last frames' times in ms (a ring), for the 120 Hz budget test. */
  var FT = new Float32Array(240), ftN = 0;
  function frameTimes() { var out = []; for (var i = 0; i < Math.min(ftN, FT.length); i++) out.push(FT[i]); return out; }

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, peek = k.peek, go = k.go || function () {};
    var still = !!(window.__purserMotion ? window.__purserMotion.reduced() : (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches));
    var hasRaf = typeof window.requestAnimationFrame === "function", hasPerf = typeof performance !== "undefined" && typeof performance.now === "function";

    var st = null, chars = [], selected = -1, focused = -1, hovered = -1, first = true, alive = true, seen = false, looping = false, everyStopped = false, wasStopped = false, lockPending = false;
    var root = h("section", { cls: "stack ahq", "aria-label": "Agent HQ" });
    var top = h("div", { cls: "card stack ahq-head" });
    var crumbs = h("nav", { cls: "row ahq-crumbs", "aria-label": "Where the view is", style: "gap:6px;flex-wrap:wrap;font-size:13px" });
    var tools = h("div", { cls: "row ahq-tools", style: "gap:6px;flex-wrap:wrap" });
    var canvas = h("canvas", { cls: "ahq-canvas", role: "img", tabindex: "0", "aria-label": "Agent HQ: loading", style: "display:block;width:100%;aspect-ratio:1.66;border-radius:14px;background:#050c1c;cursor:grab;touch-action:none;outline-offset:2px" });
    var say = h("div", { cls: "ahq-say", "aria-live": "polite", style: "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap" });
    var ticker = h("ol", { cls: "ahq-ticker", "aria-label": "The ledger's last 20 events, newest first", style: "list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:2px;max-height:220px;overflow:auto" });
    var roster = h("div", { cls: "row ahq-roster", role: "group", "aria-label": "Agents and visitors in HQ: Tab to one, Enter for its panel", style: "flex-wrap:wrap;gap:6px;margin-top:10px" });
    var panel = h("aside", { cls: "card stack ahq-panel", "aria-label": "The selected agent", style: "flex:1 1 320px;max-width:420px;min-width:260px;align-self:flex-start" });
    var stage = h("div", { cls: "card ahq-stage", style: "flex:3 1 560px;min-width:0;padding:12px;position:relative" },
      h("div", { cls: "row", style: "justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px" }, crumbs, tools), canvas, say,
      h("div", { cls: "faint", style: "font-size:11px;letter-spacing:.1em;text-transform:uppercase;margin:12px 0 0", text: "Activity · from the ledger" }), ticker, roster);
    root.appendChild(top);
    root.appendChild(h("div", { cls: "row ahq-body", style: "align-items:flex-start;gap:12px;flex-wrap:wrap" }, stage, panel));
    box.appendChild(root);
    var ctx = canvas.getContext ? canvas.getContext("2d") : null;

    // ---- sizes (from a ResizeObserver; never read in a frame) ----------------------------------------------------------
    var W = 960, H = 578, DPR = Math.min(window.devicePixelRatio || 1, 2), HW = 20, HH = 10, OX = 0, OY = 0, WALL = 32, S = 10, SC = 1, zb = 1;
    var bg = null, bgOk = false, sprOk = false, phase0 = "", fx0 = 0, fx1 = 0, fy0 = 0, fy1 = 0, MW = 150, MH = 90;
    function layout(w, hgt) {
      W = Math.max(320, Math.round(w)); H = Math.max(200, Math.round(hgt));
      DPR = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
      var m = 14;
      HW = Math.min((W - 2 * m) / (U + V), (H - 2 * m) / ((U + V) / 2 + 2.8));
      HH = HW / 2; WALL = HW * 2.8; S = HW * 0.6;
      OX = W / 2 - ((U - V) * HW) / 2;
      OY = m + WALL + (H - 2 * m - HW * ((U + V) / 2 + 2.8)) / 2;
      fx0 = X(0, V); fx1 = X(U, 0); fy0 = Y(0, 0) - WALL; fy1 = Y(U, V);
      MW = Math.min(180, Math.max(110, W * 0.14)); MH = (MW * H) / W;
      bgOk = false; sprOk = false; fonts(); if (st) measure();
      if (first) { cz = tz = 1; ccx = tcx = W / 2; ccy = tcy = H / 2; offX = 0; offY = 0; }
    }
    function X(u, v) { return OX + (u - v) * HW; }
    function Y(u, v) { return OY + (u + v) * HH; }
    /** Base coordinates back to the floor (tile units). */
    function tileU(x, y) { return ((x - OX) / HW + (y - OY) / HH) / 2; }
    function tileV(x, y) { return ((y - OY) / HH - (x - OX) / HW) / 2; }
    var ro = typeof window.ResizeObserver === "function" ? new window.ResizeObserver(function (es) {
      var e = es[0], b = e && e.contentRect; if (!b || !b.width) return;
      if (Math.abs(b.width - W) > 0.5 || Math.abs(b.height - H) > 0.5) { var f0 = first, rx = b.width / W, ry = b.height / H; layout(b.width, b.height); if (!f0) { ccx *= rx; tcx *= rx; ccy *= ry; tcy *= ry; } camAttrs(); kick(); }
    }) : null;
    if (ro) ro.observe(canvas);

    // fonts per zoom level (far, mid, close): made when the size changes, never in a frame
    var NAME_F = ["", "", ""], PLATE_F = ["", "", ""], BUB_F = ["", "", ""], MON_F = "", MON_S = "", WB_F = "", SIGN_F = "", ZS = [10, 7, 4.4];
    function px(n, w, fam) { return w + " " + n.toFixed(2) + "px " + (fam || "Inter, system-ui, sans-serif"); }
    function fonts() {
      for (var l = 0; l < 3; l++) { NAME_F[l] = px(ZS[l], 600); PLATE_F[l] = px([11, 8, 5.2][l], 800); BUB_F[l] = px(ZS[l], 500); }
      MON_F = px(HW * 0.152, 600, "ui-monospace, SFMono-Regular, Menlo, monospace"); MON_S = px(HW * 0.115, 700, "ui-monospace, SFMono-Regular, Menlo, monospace");
      WB_F = px(HW * 0.3, 700); SIGN_F = px(HW * 0.5, 800);
    }

    // ---- the camera ---------------------------------------------------------------------------------------------------
    var cz = 1, ccx = W / 2, ccy = H / 2, tz = 1, tcx = W / 2, tcy = H / 2, offX = 0, offY = 0, camMoving = false, crumbTeam = -1, crumbAgent = -1;
    function clampZ(z) { return Math.max(0.8, Math.min(3.6, z)); }
    function clampCx(x) { return Math.max(fx0, Math.min(fx1, x)); }
    function clampCy(y) { return Math.max(fy0, Math.min(fy1, y)); }
    function level(z) { return z < 1.3 ? 0 : z < 2.2 ? 1 : 2; }
    function camAttrs() {
      canvas.setAttribute("data-zoom", tz.toFixed(2)); canvas.setAttribute("data-level", ["far", "mid", "close"][level(tz)]);
      canvas.setAttribute("data-center", Math.round(tcx) + "," + Math.round(tcy));
    }
    /** Set where the camera goes (eased there, or at once under reduced motion or when `now`). */
    function camTo(z, x, y, now) { tz = clampZ(z); tcx = clampCx(x); tcy = clampCy(y); if (now || still) { cz = tz; ccx = tcx; ccy = tcy; } camAttrs(); kick(); }
    function zoomAt(sx, sy, f) {
      var z2 = clampZ(tz * f), bx = (sx - offX) / cz, by = (sy - offY) / cz;
      camTo(z2, bx - (sx - W / 2) / z2, by - (sy - H / 2) / z2, true); crumbFromView();
    }
    function fit() { crumbTeam = -1; crumbAgent = -1; camTo(1, W / 2, H / 2); crumbPaint(); }
    /** A cubicle's box in base coordinates, with room above its back row for the monitors of close zoom. */
    function teamBox(ti) { var r = TEAMS[ti].r; return [X(r[0], r[3]), X(r[2], r[1]), Y(r[0], r[1]) - HW * 4.2, Y(r[2], r[3])]; }
    function focusTeam(ti) {
      if (ti < 0 || ti >= TEAMS.length) return;
      var b = teamBox(ti), bw = b[1] - b[0], bh = b[3] - b[2];
      crumbTeam = ti; crumbAgent = -1;
      camTo(Math.min((W * 0.94) / bw, (H * 0.9) / bh, 3.6), (b[0] + b[1]) / 2, (b[2] + b[3]) / 2); crumbPaint();
    }
    function focusAgent(i) {
      if (i < 0 || i >= N) return;
      var c = chars[i]; crumbAgent = i; crumbTeam = c.kind === "visitor" ? TEAM_IX.connectors : c.team;
      camTo(2.9, X(tu[i], tv[i]), Y(tu[i], tv[i]) - S * 1.6); select(i, false); crumbPaint();
    }
    /** After a wheel or a drag: the cubicle at the middle of the view, when close enough to read it. */
    function crumbFromView() {
      var u = tileU(tcx, tcy), v = tileV(tcx, tcy), was = crumbTeam;
      crumbTeam = -1;
      if (tz >= 1.5) for (var ti = 0; ti < TEAMS.length; ti++) { var r = TEAMS[ti].r; if (u >= r[0] && u <= r[2] && v >= r[1] && v <= r[3]) crumbTeam = ti; }
      if (crumbTeam !== was) { crumbAgent = -1; crumbPaint(); }
    }
    function stepOut() { if (crumbAgent >= 0 && crumbTeam >= 0) focusTeam(crumbTeam); else if (crumbTeam >= 0 || tz !== 1) fit(); else if (selected >= 0) { selected = -1; panelPaint(); kick(); } }
    function crumbPaint() {
      crumbs.textContent = "";
      crumbs.appendChild(ui("nav", "HQ", function () { fit(); }, { "aria-label": "The whole office", "aria-current": crumbTeam < 0 ? "location" : "false" }));
      if (crumbTeam >= 0) { crumbs.appendChild(h("span", { cls: "faint", "aria-hidden": "true", text: " \u203a " })); crumbs.appendChild(ui("nav", TEAMS[crumbTeam].name, function () { focusTeam(crumbTeam); }, { "aria-current": crumbAgent < 0 ? "location" : "false" })); }
      if (crumbAgent >= 0 && chars[crumbAgent]) { crumbs.appendChild(h("span", { cls: "faint", "aria-hidden": "true", text: " \u203a " })); crumbs.appendChild(h("span", { "aria-current": "location", text: chars[crumbAgent].full })); }
      crumbs.appendChild(h("span", { cls: "faint", style: "font-size:11px;margin-left:6px", text: crumbTeam >= 0 || crumbAgent >= 0 ? "Esc steps out" : "1 to 6: a cubicle · + and -: zoom" }));
    }
    tools.appendChild(ui("pick", "\u2212", function () { zoomAt(W / 2, H / 2, 0.8); }, { "aria-label": "Zoom out", cls: "btn" }));
    tools.appendChild(ui("pick", "+", function () { zoomAt(W / 2, H / 2, 1.25); }, { "aria-label": "Zoom in", cls: "btn" }));
    tools.appendChild(ui("pick", "Fit", function () { fit(); }, { "aria-label": "Fit the whole office", cls: "btn" }));

    // ---- the characters: typed arrays, filled when the data arrives -------------------------------------------------------
    var NMAX = 64, PMAX = 40, N = 0;
    var pu = new Float32Array(NMAX), pv = new Float32Array(NMAX), tu = new Float32Array(NMAX), tv = new Float32Array(NMAX), hu = new Float32Array(NMAX), hv = new Float32Array(NMAX);
    var PU = new Float32Array(NMAX * PMAX), PV = new Float32Array(NMAX * PMAX), pn = new Uint8Array(NMAX), pi = new Uint8Array(NMAX);
    var deskOf = new Int16Array(NMAX), phase = new Float32Array(NMAX), stateIx = new Uint8Array(NMAX), lookX = new Float32Array(NMAX), walkT = new Float32Array(NMAX), budgetF = new Float32Array(NMAX);
    var NW = [new Float32Array(NMAX), new Float32Array(NMAX), new Float32Array(NMAX)], BW = [new Float32Array(NMAX), new Float32Array(NMAX), new Float32Array(NMAX)];
    var deskBusy = new Int16Array(DESKS.length).fill(-1), monShown = new Uint8Array(NMAX);
    function route(i, u, v) {
      tu[i] = u; tv[i] = v;
      if (still) { pu[i] = u; pv[i] = v; pn[i] = 0; pi[i] = 0; return; }
      pn[i] = planPath(pu[i], pv[i], u, v, PU, PV, i * PMAX, PMAX); pi[i] = 1;
    }
    function walking(i) { return pi[i] < pn[i]; }
    function short(n) { return n.length > 24 ? n.slice(0, 23) + "\u2026" : n; }
    function ago(iso) {
      var ms = Date.now() - Date.parse(iso || ""); if (!(ms >= 0)) return "";
      var m = Math.round(ms / 60000); return m < 1 ? "just now" : m < 60 ? m + " min" : m < 2880 ? Math.round(m / 60) + " h" : Math.round(m / 1440) + " d";
    }
    function nextOf(a) { return a.schedule ? "next: " + a.schedule : a.trigger === "event" ? "next: on the next event" : a.trigger === "agent" ? "next: after the agent before it" : "next: when a person asks"; }
    /** What its monitor says at close zoom, from its ledger row only (shortened; drawn as text, never markup). */
    function monitorOf(c) {
      var a = c.a, r = a.last_run, b = a.budget || {};
      var tools0 = r && r.tools_called ? r.tools_called : [];
      c.m1 = clip(r ? r.trigger ? r.trigger.kind + ": " + r.trigger.ref : r.outcome : "no runs yet", 27);
      c.m2 = clip(!r ? SHORT[c.state] : r.outcome === "running" ? "step " + tools0.length + "/" + (b.tool_calls || 0) + " \u00b7 " + ago(r.started) : r.outcome + (r.reason ? " (" + (REASON_WORDS[r.reason] || r.reason) + ")" : "") + " \u00b7 " + ago(r.ended || r.started), 27);
      c.m3 = clip("last tool: " + (tools0.length ? tools0[tools0.length - 1] : "none"), 27);
      c.m4 = r && r.summary ? "\u201c" + clip(r.summary, 25) + "\u201d" : "";
      c.m5 = clip(nextOf(a), 27);
      var used = r ? (b.tokens ? (r.tokens || 0) / b.tokens : b.tool_calls ? tools0.length / b.tool_calls : 0) : 0;
      return Math.max(0, Math.min(1, used));
    }
    function bubbleOf(c) {
      var t = c.kind === "visitor" ? (c.c.on ? "Reads Purser through the read-only MCP surface" : "Off: turned on only with the PIN and key") : c.a.last_run && c.a.last_run.summary ? clip(c.a.last_run.summary, 70) : "No runs in the ledger yet";
      var cut = t.length > 36 ? t.lastIndexOf(" ", 36) : -1;
      c.b1 = cut > 10 ? t.slice(0, cut) : t.slice(0, 36); c.b2 = cut > 10 ? clip(t.slice(cut + 1), 36) : clip(t.slice(36), 36);
      c.bh = c.kind === "visitor" ? "visitor" : "last run \u00b7 from the ledger \u00b7 untrusted text";
      c.sayText = c.full + ": " + (c.kind === "visitor" ? t : "last run, from the ledger (untrusted text): " + t);
    }
    var sTargetKey = "", sIdx = -1, sMode = 0, sTarget = -1, sUntil = 0, sNext = 0, sLast = -1, lockT = -1, dimA = 0;
    var WB = ["", "", "", "", ""], waitingN = 0;
    function setData(d) {
      var stopped = !!(d.totals && d.totals.stopped), agents = (d.agents || []).slice(0, NMAX - 4), cons = d.connectors || [];
      everyStopped = stopped;
      var old = Object.create(null); chars.forEach(function (c, i) { old[c.key] = i; });
      // the walk each character is on, kept by key (the data arrives every few seconds; never in a frame)
      var was0 = { pu: pu.slice(0, N), pv: pv.slice(0, N), tu: tu.slice(0, N), tv: tv.slice(0, N), PU: PU.slice(0, N * PMAX), PV: PV.slice(0, N * PMAX), pn: pn.slice(0, N), pi: pi.slice(0, N), ph: phase.slice(0, N) }, next = [];
      agents.forEach(function (a) {
        var s = stateOf(a, stopped), colour = ROLE_COLOUR[a.role] || "#6ea8ff", grey = s === "stopped", body = grey ? "#5d6984" : colour;
        var tm = TEAM_IX[teamOf(a.slug)];
        next.push({ key: "a:" + a.id, kind: "agent", a: a, state: s, place: PLACE[s], team: tm, full: String(a.name || a.slug || "Agent"), name: short(String(a.name || a.slug || "Agent")), body: body, dark: shade(body, -0.45), light: shade(body, 0.45), acc: ACC[ACC_OF[a.slug] || ACC_ROLE[a.role] || "glasses"] });
      });
      cons.slice(0, 3).forEach(function (c) {
        var colour = c.on ? (VISITOR_COLOUR[c.id] || "#c6e2ff") : "#5d6984";
        next.push({ key: "c:" + c.id, kind: "visitor", c: c, state: c.on ? "visitor" : "away", place: c.on ? "visitor" : "away", team: TEAM_IX.connectors, full: String(c.name || c.id) + (c.on ? "" : " (off)"), name: short(String(c.name || c.id)) + (c.on ? "" : " (off)"), body: colour, dark: shade(colour, -0.45), light: shade(colour, 0.45), acc: ACC.badge, letter: String(c.name || c.id).charAt(0).toUpperCase() });
      });
      chars = next; N = chars.length; sIdx = -1;
      var used = { door: 0, mail: 0, break: 0, visitor: 0, away: 0, spare: 0 }, j, i;
      for (j = 0; j < DESKS.length; j++) deskBusy[j] = -1;
      // each agent its team's next free desk (a full cubicle sends the rest to Other, then to the hall)
      for (i = 0; i < N; i++) {
        var c = chars[i]; deskOf[i] = -1; if (c.kind !== "agent") continue;
        for (var pass = 0; pass < 2 && deskOf[i] < 0; pass++) { var want = pass === 0 ? c.team : TEAM_IX.other; for (j = 0; j < DESKS.length; j++) if (DESKS[j][2] === want && deskBusy[j] < 0) { deskOf[i] = j; deskBusy[j] = i; break; } }
        if (c.a.slug === "sentinel-helper" || (sIdx < 0 && /^sentinel/.test(c.a.slug || ""))) sIdx = i;
      }
      for (i = 0; i < N; i++) {
        var ch = chars[i], was = old[ch.key], spot;
        phase[i] = was === undefined ? ((i * 0.618) % 1) * 6.28 : was0.ph[was];
        stateIx[i] = ch.kind === "agent" ? STATES.indexOf(ch.state) : ch.state === "away" ? 5 : 0;
        if (ch.place === "desk") spot = deskOf[i] >= 0 ? seatOf(deskOf[i]) : SPOTS.spare[used.spare++ % SPOTS.spare.length];
        else { var list = SPOTS[ch.place] || SPOTS.break, n = used[ch.place] || 0; used[ch.place] = n + 1; spot = list[n % list.length]; }
        hu[i] = spot[0]; hv[i] = spot[1];
        if (first || was === undefined) { pu[i] = spot[0]; pv[i] = spot[1]; tu[i] = spot[0]; tv[i] = spot[1]; pn[i] = 0; pi[i] = 0; }
        else {
          pu[i] = was0.pu[was]; pv[i] = was0.pv[was];
          if (Math.abs(was0.tu[was] - spot[0]) > 0.01 || Math.abs(was0.tv[was] - spot[1]) > 0.01) route(i, spot[0], spot[1]);
          else { tu[i] = spot[0]; tv[i] = spot[1]; pn[i] = was0.pn[was]; pi[i] = was0.pi[was]; for (var w = 0; w < PMAX; w++) { PU[i * PMAX + w] = was0.PU[was * PMAX + w]; PV[i * PMAX + w] = was0.PV[was * PMAX + w]; } }
        }
        if (ch.kind === "agent") budgetF[i] = monitorOf(ch);
        bubbleOf(ch);
      }
      // the Sentinel's check goes on across a refresh; it ends when the data says otherwise
      sTarget = -1;
      if (sMode !== 0) {
        for (i = 0; i < N; i++) if (chars[i].key === sTargetKey) sTarget = i;
        if (sTarget < 0 || stateIx[sTarget] !== 3 || sIdx < 0 || (stateIx[sIdx] !== 0 && stateIx[sIdx] !== 1)) { sMode = 0; sTarget = -1; if (sIdx >= 0) route(sIdx, hu[sIdx], hv[sIdx]); }
      }
      waitingN = count("waiting");
      WB[0] = "TODAY"; WB[1] = "at work: " + (count("working") + count("outreach")); WB[2] = "waiting: " + waitingN; WB[3] = "held: " + count("blocked"); WB[4] = "break room: " + count("stopped");
      TEAMS.forEach(function (t, ti) {
        var n2 = 0, alert = 0;
        chars.forEach(function (c) { if (c.team === ti) { n2++; if (c.state === "waiting" || c.state === "blocked" || c.state === "failed") alert++; } });
        t.text = t.name.toUpperCase() + " \u00b7 " + n2 + (alert ? " \u00b7 " + alert + " need a look" : "");
      });
      ROOMS.forEach(function (r) { var n3 = 0; chars.forEach(function (c) { if (c.place === r.id) n3++; }); r.text = r.name.toUpperCase() + (n3 ? " \u00b7 " + n3 : ""); });
      measure();
      first = false;
    }
    /** Every width the canvas needs, measured once per data and size (measureText makes an object: never in a frame). */
    var PL_W = new Float32Array((TEAMS.length + ROOMS.length) * 3);
    function measure() {
      if (!ctx) return;
      for (var l = 0; l < 3; l++) {
        ctx.font = NAME_F[l]; for (var i = 0; i < N; i++) NW[l][i] = ctx.measureText(chars[i].name).width;
        ctx.font = BUB_F[l]; for (var i2 = 0; i2 < N; i2++) BW[l][i2] = Math.max(ctx.measureText(chars[i2].b1).width, ctx.measureText(chars[i2].b2).width, ctx.measureText(chars[i2].bh).width * 0.92);
        ctx.font = PLATE_F[l]; for (var p = 0; p < TEAMS.length; p++) PL_W[p * 3 + l] = ctx.measureText(TEAMS[p].text || TEAMS[p].name).width; for (var q = 0; q < ROOMS.length; q++) PL_W[(TEAMS.length + q) * 3 + l] = ctx.measureText(ROOMS[q].text || ROOMS[q].name).width;
      }
    }

    // ---- the cached layers: the room (floor, walls, windows, signs) and one sprite per kind of furniture --------------------
    function quad(c, u0, v0, u1, v1, lift) {
      c.beginPath(); c.moveTo(X(u0, v0), Y(u0, v0) - lift); c.lineTo(X(u1, v0), Y(u1, v0) - lift); c.lineTo(X(u1, v1), Y(u1, v1) - lift); c.lineTo(X(u0, v1), Y(u0, v1) - lift); c.closePath();
    }
    /** An iso box: centre (u, v), half sizes (a along u, b along v), height z px. */
    function boxAt(c, u, v, a, b, z, top, left, right) {
      c.fillStyle = left; c.beginPath(); c.moveTo(X(u - a, v + b), Y(u - a, v + b)); c.lineTo(X(u + a, v + b), Y(u + a, v + b)); c.lineTo(X(u + a, v + b), Y(u + a, v + b) - z); c.lineTo(X(u - a, v + b), Y(u - a, v + b) - z); c.closePath(); c.fill();
      c.fillStyle = right; c.beginPath(); c.moveTo(X(u + a, v - b), Y(u + a, v - b)); c.lineTo(X(u + a, v + b), Y(u + a, v + b)); c.lineTo(X(u + a, v + b), Y(u + a, v + b) - z); c.lineTo(X(u + a, v - b), Y(u + a, v - b) - z); c.closePath(); c.fill();
      c.fillStyle = top; quad(c, u - a, v - b, u + a, v + b, z); c.fill();
      c.strokeStyle = "rgba(124,196,255,.28)"; c.lineWidth = 1; c.stroke();
    }
    /** Text on the back walls: along u (the right wall, sh = .5) or along v (the left wall, sh = -.5). */
    function wallText(c, text, x, y, sh, font, colour) { c.save(); c.transform(1, sh, 0, 1, x, y); c.font = font; c.fillStyle = colour; c.textAlign = "center"; c.fillText(text, 0, 0); c.restore(); }
    function pane(c, u0, u1, z0, z1) { c.beginPath(); c.moveTo(X(u0, 0), Y(u0, 0) - WALL * z0); c.lineTo(X(u1, 0), Y(u1, 0) - WALL * z0); c.lineTo(X(u1, 0), Y(u1, 0) - WALL * z1); c.lineTo(X(u0, 0), Y(u0, 0) - WALL * z1); c.closePath(); }
    function background() {
      if (!bg) bg = document.createElement("canvas");
      bg.width = Math.round(W * SC); bg.height = Math.round(H * SC);
      var c = bg.getContext && bg.getContext("2d"); if (!c) { bgOk = true; return; }
      var hr = new Date().getHours(), ph = lightPhase(hr); phase0 = ph;
      c.setTransform(SC, 0, 0, SC, 0, 0); c.clearRect(0, 0, W, H);
      // back walls: navy, with the network ground's dots
      c.fillStyle = "#0f2347"; c.beginPath(); c.moveTo(X(0, 0), Y(0, 0)); c.lineTo(X(0, V), Y(0, V)); c.lineTo(X(0, V), Y(0, V) - WALL); c.lineTo(X(0, 0), Y(0, 0) - WALL); c.closePath(); c.fill();
      c.fillStyle = "#14305e"; c.beginPath(); c.moveTo(X(0, 0), Y(0, 0)); c.lineTo(X(U, 0), Y(U, 0)); c.lineTo(X(U, 0), Y(U, 0) - WALL); c.lineTo(X(0, 0), Y(0, 0) - WALL); c.closePath(); c.fill();
      c.fillStyle = "rgba(124,196,255,.2)";
      for (var a = 0.5; a < U; a += 0.75) for (var z = 0.12; z < 0.97; z += 0.2) c.fillRect(X(a, 0) - 0.8, Y(a, 0) - WALL * z - 0.8, 1.6, 1.6);
      for (var b2 = 0.5; b2 < V; b2 += 0.75) for (var z2 = 0.12; z2 < 0.97; z2 += 0.2) c.fillRect(X(0, b2) - 0.8, Y(0, b2) - WALL * z2 - 0.8, 1.6, 1.6);
      // windows on the right wall: the sky of the hour (the sample: its fixed clock)
      var sky0 = ph === "day" ? "rgba(124,196,255,.42)" : ph === "dusk" ? "rgba(255,160,110,.36)" : ph === "dawn" ? "rgba(255,196,150,.3)" : "rgba(10,20,48,.9)";
      var sky1 = ph === "day" ? "rgba(198,226,255,.22)" : ph === "dusk" ? "rgba(139,147,255,.25)" : ph === "dawn" ? "rgba(168,198,255,.25)" : "rgba(20,40,84,.8)";
      for (var wnd = 1.4; wnd < 18.5; wnd += 3.4) {
        var gr = c.createLinearGradient(0, Y(wnd, 0) - WALL * 0.85, 0, Y(wnd, 0) - WALL * 0.3); gr.addColorStop(0, sky0); gr.addColorStop(1, sky1);
        c.fillStyle = gr; pane(c, wnd, wnd + 2.4, 0.3, 0.85); c.fill(); c.strokeStyle = "rgba(198,226,255,.35)"; c.lineWidth = 1; c.stroke();
        c.beginPath(); c.moveTo(X(wnd + 1.2, 0), Y(wnd + 1.2, 0) - WALL * 0.3); c.lineTo(X(wnd + 1.2, 0), Y(wnd + 1.2, 0) - WALL * 0.85); c.stroke();
        if (ph === "night") { c.fillStyle = "rgba(230,240,255,.8)"; for (var s2 = 0; s2 < 5; s2++) c.fillRect(X(wnd + 0.3 + s2 * 0.45, 0), Y(wnd + 0.3 + s2 * 0.45, 0) - WALL * (0.45 + ((s2 * 37) % 30) / 100), 1.2, 1.2); }
      }
      c.strokeStyle = "rgba(124,196,255,.45)"; c.lineWidth = 1.2; c.beginPath(); c.moveTo(X(0, V), Y(0, V) - WALL); c.lineTo(X(0, 0), Y(0, 0) - WALL); c.lineTo(X(U, 0), Y(U, 0) - WALL); c.stroke();
      // the network board on the left wall: nodes and links, as the site's ground has them
      var nodes = [[1.2, 0.4], [3.2, 0.66], [5.2, 0.34], [6.8, 0.6]];
      c.strokeStyle = "rgba(110,168,255,.5)"; c.lineWidth = 1; c.beginPath();
      for (var n1 = 0; n1 < nodes.length - 1; n1++) { c.moveTo(X(0, nodes[n1][0]), Y(0, nodes[n1][0]) - WALL * nodes[n1][1]); c.lineTo(X(0, nodes[n1 + 1][0]), Y(0, nodes[n1 + 1][0]) - WALL * nodes[n1 + 1][1]); }
      c.stroke(); c.fillStyle = "#7cc4ff";
      for (var n2 = 0; n2 < nodes.length; n2++) { c.beginPath(); c.arc(X(0, nodes[n2][0]), Y(0, nodes[n2][0]) - WALL * nodes[n2][1], 2.6, 0, 6.283); c.fill(); }
      // the whiteboard on the left wall (its live counts are written each frame)
      c.fillStyle = "#e9f1ff"; c.beginPath(); c.moveTo(X(0, 7.8), Y(0, 7.8) - WALL * 0.88); c.lineTo(X(0, 12.6), Y(0, 12.6) - WALL * 0.88); c.lineTo(X(0, 12.6), Y(0, 12.6) - WALL * 0.22); c.lineTo(X(0, 7.8), Y(0, 7.8) - WALL * 0.22); c.closePath(); c.fill();
      c.strokeStyle = "#9db8e8"; c.lineWidth = 2; c.stroke();
      wallText(c, "PURSER \u00b7 AGENT HQ", X(10.5, 0), Y(10.5, 0) - WALL * 0.92, 0.5, SIGN_F, "#cfe2ff");
      // the CFO's door, shut: it opens on the CFO's phone, never here; the sign by it
      c.fillStyle = "#1a2d52"; pane(c, 24.2, 25.8, 0, 0.8); c.fill(); c.strokeStyle = "#f5b544"; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = "#f5b544"; c.beginPath(); c.arc(X(25.5, 0), Y(25.5, 0) - WALL * 0.38, 2.2, 0, 6.283); c.fill();
      c.fillStyle = "#1b1630"; pane(c, 26.2, 29.6, 0.56, 0.78); c.fill(); c.strokeStyle = "rgba(245,181,68,.7)"; c.lineWidth = 1; c.stroke();
      wallText(c, "CFO \u00b7 Face ID only", X(28.0, 0), Y(28.0, 0) - WALL * 0.635, 0.5, px(HW * 0.28, 700), "#ffd58a");
      // floor: rooms and cubicles, each its tint; the tile grid's points
      c.fillStyle = "#081329"; quad(c, 0, 0, U, V, 0); c.fill();
      for (var ri = 0; ri < ROOMS.length; ri++) { var R = ROOMS[ri].r; c.fillStyle = ROOMS[ri].tint; quad(c, R[0], R[1], R[2], R[3], 0); c.fill(); }
      for (var ti = 0; ti < TEAMS.length; ti++) { var T = TEAMS[ti].r; c.fillStyle = TEAMS[ti].tint; quad(c, T[0], T[1], T[2], T[3], 0); c.fill(); c.strokeStyle = TEAMS[ti].colour; c.globalAlpha = 0.28; c.lineWidth = 1; c.stroke(); c.globalAlpha = 1; }
      c.fillStyle = "rgba(124,196,255,.16)";
      for (var gu = 1; gu < U; gu++) for (var gv = 1; gv < V; gv++) c.fillRect(X(gu, gv) - 0.7, Y(gu, gv) - 0.7, 1.4, 1.4);
      // the light of the hour on the floor, under the windows
      if (ph !== "night") { c.fillStyle = ph === "day" ? "rgba(198,226,255,.05)" : "rgba(255,170,120,.05)"; for (var lw = 1.4; lw < 18.5; lw += 3.4) { c.beginPath(); c.moveTo(X(lw, 0.1), Y(lw, 0.1)); c.lineTo(X(lw + 2.4, 0.1), Y(lw + 2.4, 0.1)); c.lineTo(X(lw + 3.6, 2.6), Y(lw + 3.6, 2.6)); c.lineTo(X(lw + 1.2, 2.6), Y(lw + 1.2, 2.6)); c.closePath(); c.fill(); } }
      // glass: low around the cubicles (team colour), tall between the rooms
      for (var wi = 0; wi < WALLS.length; wi++) {
        var wl = WALLS[wi], tall = wl[4] === 1, hgt = tall ? HW * 0.75 : HW * 0.38;
        c.fillStyle = tall ? "rgba(124,196,255,.10)" : "rgba(124,196,255,.07)";
        c.beginPath(); c.moveTo(X(wl[0], wl[1]), Y(wl[0], wl[1])); c.lineTo(X(wl[2], wl[3]), Y(wl[2], wl[3])); c.lineTo(X(wl[2], wl[3]), Y(wl[2], wl[3]) - hgt); c.lineTo(X(wl[0], wl[1]), Y(wl[0], wl[1]) - hgt); c.closePath(); c.fill();
        c.strokeStyle = tall ? "rgba(124,196,255,.5)" : "rgba(124,196,255,.34)"; c.lineWidth = 1; c.beginPath(); c.moveTo(X(wl[0], wl[1]), Y(wl[0], wl[1]) - hgt); c.lineTo(X(wl[2], wl[3]), Y(wl[2], wl[3]) - hgt); c.stroke();
      }
      c.strokeStyle = "rgba(124,196,255,.6)"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(X(0, V), Y(0, V)); c.lineTo(X(0, 0), Y(0, 0)); c.lineTo(X(U, 0), Y(U, 0)); c.moveTo(X(0, 0), Y(0, 0)); c.lineTo(X(0, 0), Y(0, 0) - WALL); c.stroke();
      bgOk = true;
    }
    var SPR_DESK = null, SPR_F = [];
    /** One sprite: the box at (u, v) drawn once at the cache's scale; drawn each frame with drawImage at its place. */
    function sprite(old, u, v, a, b, zpx, draw) {
      var x0 = X(u - a, v + b) - 6, x1 = X(u + a, v - b) + 6, y0 = Y(u - a, v - b) - zpx - HW * 1.3, y1 = Y(u + a, v + b) + 4;
      var cvs = old ? old.cv : document.createElement("canvas");
      cvs.width = Math.max(1, Math.ceil((x1 - x0) * SC)); cvs.height = Math.max(1, Math.ceil((y1 - y0) * SC));
      var c = cvs.getContext && cvs.getContext("2d");
      if (c) { c.setTransform(SC, 0, 0, SC, -x0 * SC, -y0 * SC); draw(c); }
      return { cv: cvs, x: x0 - X(u, v), y: y0 - Y(u, v), w: x1 - x0, h: y1 - y0 };
    }
    function sprites() {
      var d0 = DESKS[0];
      SPR_DESK = sprite(SPR_DESK, d0[0], d0[1], 0.75, 0.42, HW * 0.55, function (c) {
        var u = d0[0], v = d0[1];
        boxAt(c, u, v, 0.75, 0.42, HW * 0.55, "#1d2b4a", "#142039", "#0f1930");
        // the laptop, its lid towards the agent behind the desk; a mug
        var lx = X(u - 0.1, v + 0.15) - HW * 0.55, ly = Y(u - 0.1, v + 0.15) - HW * 0.55;
        c.fillStyle = "#0b1224"; c.fillRect(lx - HW * 0.22, ly - HW * 0.34, HW * 0.44, HW * 0.3);
        c.strokeStyle = "rgba(124,196,255,.5)"; c.lineWidth = 1; c.strokeRect(lx - HW * 0.22, ly - HW * 0.34, HW * 0.44, HW * 0.3);
        var mx = X(u + 0.45, v + 0.1), my = Y(u + 0.45, v + 0.1) - HW * 0.55;
        c.fillStyle = "#cfe2ff"; c.fillRect(mx - HW * 0.07, my - HW * 0.16, HW * 0.14, HW * 0.16);
      });
      for (var f = 0; f < FURN.length; f++) {
        SPR_F[f] = sprite(SPR_F[f], FURN[f].u, FURN[f].v, FURN[f].a, FURN[f].b, HW * FURN[f].z * 2, furnDraw(FURN[f]));
      }
      sprOk = true;
    }
    function furnDraw(fu) {
      return function (c) {
        var u = fu.u, v = fu.v, z = HW * fu.z;
        if (fu.kind === "plant") {
          boxAt(c, u, v, fu.a, fu.b, z, fu.c[0], fu.c[1], fu.c[2]);
          var px0 = X(u, v), py0 = Y(u, v) - z;
          c.fillStyle = "#1f9e8e"; c.beginPath(); c.ellipse(px0 - HW * 0.16, py0 - HW * 0.22, HW * 0.13, HW * 0.28, -0.5, 0, 6.283); c.ellipse(px0 + HW * 0.16, py0 - HW * 0.22, HW * 0.13, HW * 0.28, 0.5, 0, 6.283); c.fill();
          c.fillStyle = "#2dd4bf"; c.beginPath(); c.ellipse(px0, py0 - HW * 0.34, HW * 0.13, HW * 0.34, 0, 0, 6.283); c.fill();
          return;
        }
        if (fu.kind === "sofa") { boxAt(c, u, v, fu.a, fu.b, z, fu.c[0], fu.c[1], fu.c[2]); boxAt(c, u, v - fu.b * 0.7, fu.a, fu.b * 0.3, z * 2.0, "#46527a", fu.c[1], fu.c[2]); return; }
        boxAt(c, u, v, fu.a, fu.b, z, fu.c[0], fu.c[1], fu.c[2]);
        if (fu.kind === "coffee") { c.fillStyle = "#0b1224"; c.fillRect(X(u + 0.1, v + fu.b) - HW * 0.14, Y(u + 0.1, v + fu.b) - z * 0.75, HW * 0.28, HW * 0.22); c.fillStyle = "#f5b544"; c.fillRect(X(u + 0.1, v + fu.b) - HW * 0.05, Y(u + 0.1, v + fu.b) - z * 0.6, HW * 0.1, HW * 0.1); }
        if (fu.kind === "table" || fu.kind === "shelf") { c.fillStyle = "#f3f8ff"; for (var e = 0; e < 5; e++) { var eu = u - fu.a + 0.3 + e * ((fu.a * 2 - 0.6) / 4), ev = fu.kind === "shelf" ? v - fu.b + 0.3 + e * ((fu.b * 2 - 0.6) / 4) : v; c.fillRect(X(fu.kind === "shelf" ? u : eu, ev) - HW * 0.12, Y(fu.kind === "shelf" ? u : eu, ev) - z - HW * 0.1, HW * 0.24, HW * 0.14); } }
      };
    }

    // ---- drawing one frame: furniture and characters in depth order, then what floats over them ------------------------
    var ND = DESKS.length, NF = FURN.length, IMAX = ND + NF + NMAX;
    var iu = new Float32Array(IMAX), iv = new Float32Array(IMAX), ia = new Float32Array(IMAX), ib = new Float32Array(IMAX), ord = new Int16Array(IMAX), ordN = 0;
    (function () { for (var j = 0; j < ND; j++) { iu[j] = DESKS[j][0]; iv[j] = DESKS[j][1]; ia[j] = 0.75; ib[j] = 0.42; } for (var f = 0; f < NF; f++) { iu[ND + f] = FURN[f].u; iv[ND + f] = FURN[f].v; ia[ND + f] = FURN[f].a; ib[ND + f] = FURN[f].b; } })();
    /** Is item p behind item q? Footprints apart along u or v decide; else the sum of their centres. */
    function behind(p, q) {
      if (iu[p] + ia[p] <= iu[q] - ia[q]) return true;
      if (iu[q] + ia[q] <= iu[p] - ia[p]) return false;
      if (iv[p] + ib[p] <= iv[q] - ib[q]) return true;
      if (iv[q] + ib[q] <= iv[p] - ib[p]) return false;
      return iu[p] + iv[p] < iu[q] + iv[q];
    }
    function sortItems() {
      var M = ND + NF + N, j;
      if (ordN !== M) { for (j = 0; j < M; j++) ord[j] = j; ordN = M; }
      for (j = 0; j < N; j++) { iu[ND + NF + j] = pu[j]; iv[ND + NF + j] = pv[j]; ia[ND + NF + j] = 0.18; ib[ND + NF + j] = 0.18; }
      for (j = 1; j < M; j++) { var x = ord[j], q = j - 1; while (q >= 0 && behind(x, ord[q])) { ord[q + 1] = ord[q]; q--; } ord[q + 1] = x; }
      return M;
    }
    function deskExtras(c, j, t, lvl) {
      var u = DESKS[j][0], v = DESKS[j][1], i = deskBusy[j], s = i >= 0 ? stateIx[i] : 0, here = i >= 0 && !walking(i) && chars[i].place === "desk";
      var lx = X(u - 0.1, v + 0.15) - HW * 0.55, ly = Y(u - 0.1, v + 0.15) - HW * 0.55;
      if (here && s === 1) {
        c.globalAlpha = still ? 0.85 : 0.6 + 0.3 * Math.sin(t * 6 + j); c.fillStyle = "#7cc4ff"; c.fillRect(lx - HW * 0.2, ly - HW * 0.38, HW * 0.4, 2); c.globalAlpha = 1;
        if (lvl < 2) codePanel(c, X(u + 0.55, v - 0.3), Y(u + 0.55, v - 0.3) - HW * 0.6, t, j);
      }
      if (here && s === 3) {
        // the guard's red lamp on the desk
        var rx = X(u + 0.55, v - 0.25), ry = Y(u + 0.55, v - 0.25) - HW * 0.55;
        c.fillStyle = "#3b1016"; c.fillRect(rx - 1, ry - HW * 0.5, 2, HW * 0.5);
        c.globalAlpha = still ? 0.45 : 0.2 + 0.3 * (0.5 + 0.5 * Math.sin(t * 5 + j)); c.fillStyle = "#ff5d6c"; c.beginPath(); c.arc(rx, ry - HW * 0.55, HW * 0.36, 0, 6.283); c.fill();
        c.globalAlpha = 1; c.beginPath(); c.arc(rx, ry - HW * 0.5, HW * 0.15, 3.14, 6.283); c.closePath(); c.fill(); c.fillStyle = "#ffd0d5"; c.fillRect(rx - HW * 0.05, ry - HW * 0.6, HW * 0.04, HW * 0.06);
      }
    }
    /** The floating screen over a working desk: faint lines of code scrolling (the texture only, no text). */
    function codePanel(c, x, y, t, j) {
      var w = HW * 0.95, hh = HW * 0.66, lh = HW * 0.09, off = still ? 0 : (t * HW * 0.35 + j * 7) % lh;
      c.fillStyle = "rgba(20,60,120,.55)"; c.fillRect(x, y - hh, w, hh); c.strokeStyle = "rgba(124,196,255,.7)"; c.lineWidth = 1; c.strokeRect(x, y - hh, w, hh);
      c.save(); c.beginPath(); c.rect(x + 1, y - hh + 1, w - 2, hh - 2); c.clip();
      c.fillStyle = "rgba(168,214,255,.75)";
      for (var k2 = 0; k2 < 9; k2++) { var ly = y - hh + 2 + k2 * lh - off, ind = (k2 + j) % 3; c.fillRect(x + 3 + ind * HW * 0.06, ly, (w - 8 - ind * HW * 0.06) * CODEW[(k2 + j * 5) % 24], Math.max(1, lh * 0.45)); }
      c.restore();
    }
    /** Close zoom: the desk's monitor, with what the ledger says it does (text, shortened, marked untrusted). */
    function monitor(c, i, t) {
      var j = deskOf[i]; if (j < 0) return;
      // over its head, like a thought: the agents of a row stand far enough apart for theirs not to cover a face
      var ch = chars[i], w = HW * 2.8, hh = HW * 1.74, fs = HW * 0.162, p = HW * 0.08, x0 = X(pu[i], pv[i]), x = x0 - w / 2, y = Y(pu[i], pv[i]) - S * 2.75;
      c.fillStyle = "rgba(5,14,32,.93)"; c.fillRect(x, y - hh, w, hh);
      c.strokeStyle = i === selected || i === hovered ? "#7cc4ff" : stateIx[i] === 3 ? "#ff5d6c" : stateIx[i] === 2 ? "#f5b544" : "rgba(124,196,255,.6)"; c.lineWidth = i === selected ? 1.4 : 0.8; c.strokeRect(x, y - hh, w, hh);
      c.fillStyle = "rgba(5,14,32,.93)"; c.beginPath(); c.moveTo(x0 - fs * 0.6, y); c.lineTo(x0, y + fs * 0.9); c.lineTo(x0 + fs * 0.6, y); c.closePath(); c.fill();
      c.textAlign = "left"; c.font = NAME_F[2]; c.fillStyle = "#ffffff"; c.fillText(ch.name, x + p, y - hh + p + fs * 0.85);
      c.font = MON_S; c.fillStyle = "rgba(245,181,68,.9)"; c.fillText("LEDGER \u00b7 UNTRUSTED TEXT", x + p, y - hh + p + fs * 1.85);
      c.font = MON_F; c.fillStyle = "#e6f0ff"; c.fillText(ch.m1, x + p, y - hh + p + fs * 3.1);
      c.fillStyle = "#a8c6ff"; c.fillText(ch.m2, x + p, y - hh + p + fs * 4.3);
      c.fillText(ch.m3, x + p, y - hh + p + fs * 5.5);
      c.fillStyle = "#cfd8ea"; c.fillText(ch.m4, x + p, y - hh + p + fs * 6.7);
      // the budget bar (tokens, or tool calls for code)
      var bx = x + p, by = y - hh + p + fs * 7.45, bw = w - 2 * p;
      c.fillStyle = "rgba(124,196,255,.18)"; c.fillRect(bx, by, bw, fs * 0.45); c.fillStyle = budgetF[i] >= 0.9 ? "#f87171" : budgetF[i] >= 0.6 ? "#f5b544" : "#6ea8ff"; c.fillRect(bx, by, bw * budgetF[i], fs * 0.45);
      c.fillStyle = "#8b95aa"; c.fillText(ch.m5, x + p, y - hh + p + fs * 9.0);
      if (!still && stateIx[i] === 1) { c.globalAlpha = 0.5 + 0.5 * Math.sin(t * 6); c.fillStyle = "#7cc4ff"; c.fillRect(x + w - p - fs * 0.5, y - hh + p, fs * 0.5, fs * 0.5); c.globalAlpha = 1; }
    }
    function furnExtras(c, f, t) {
      if (FURN[f].kind !== "coffee" || still) return;
      var x = X(FURN[f].u + 0.1, FURN[f].v + FURN[f].b), y = Y(FURN[f].u + 0.1, FURN[f].v + FURN[f].b) - HW * FURN[f].z;
      c.strokeStyle = "rgba(230,240,255,.35)"; c.lineWidth = 1.2;
      for (var k2 = 0; k2 < 2; k2++) { var r = (t * 0.6 + k2 * 0.5) % 1; c.globalAlpha = 1 - r; c.beginPath(); c.arc(x + Math.sin(t * 2 + k2) * 2, y - r * HW * 0.9, HW * 0.08, 0, 3.14); c.stroke(); }
      c.globalAlpha = 1;
    }
    function eyes(c, x, y, s, t, i, dim) {
      var blink = !still && ((t + phase[i]) % 4.3) < 0.13, lk = lookX[i] * s * 0.06;
      for (var e = -1; e <= 1; e += 2) {
        var ex = x + e * s * 0.34;
        if (blink) { c.strokeStyle = "#0b1224"; c.lineWidth = Math.max(1.2, s * 0.09); c.beginPath(); c.moveTo(ex - s * 0.2, y); c.quadraticCurveTo(ex, y + s * 0.1, ex + s * 0.2, y); c.stroke(); continue; }
        c.fillStyle = dim ? "#c9cfdb" : "#ffffff"; c.beginPath(); c.ellipse(ex, y, s * 0.24, s * 0.29, 0, 0, 6.283); c.fill();
        c.fillStyle = "#0b1224"; c.beginPath(); c.ellipse(ex + lk, y + s * 0.05, s * 0.14, s * 0.17, 0, 0, 6.283); c.fill();
        c.fillStyle = "#ffffff"; c.beginPath(); c.arc(ex + lk + s * 0.05, y - s * 0.04, s * 0.055, 0, 6.283); c.fill();
      }
    }
    function accessory(c, ch, x, y, s, hy, working) {
      var a = ch.acc;
      c.lineWidth = Math.max(1.2, s * 0.09); c.lineCap = "round";
      if (a === 1) { c.strokeStyle = "#e6f0ff"; c.beginPath(); c.arc(x - s * 0.34, hy, s * 0.3, 0, 6.283); c.moveTo(x + s * 0.64, hy); c.arc(x + s * 0.34, hy, s * 0.3, 0, 6.283); c.moveTo(x - s * 0.06, hy); c.lineTo(x + s * 0.06, hy); c.stroke(); }
      else if (a === 2) { c.strokeStyle = "#e6f0ff"; c.beginPath(); c.arc(x + s * 1.05, y - s * 0.95, s * 0.3, 0, 6.283); c.moveTo(x + s * 0.85, y - s * 0.72); c.lineTo(x + s * 0.6, y - s * 0.45); c.stroke(); c.fillStyle = "rgba(124,196,255,.35)"; c.fill(); }
      else if (a === 3) { c.strokeStyle = "#1b2440"; c.lineWidth = s * 0.16; c.beginPath(); c.arc(x, y - s * 1.2, s * 0.92, 3.5, 5.92); c.stroke(); c.fillStyle = "#1b2440"; c.beginPath(); c.ellipse(x - s * 0.9, y - s * 1.05, s * 0.18, s * 0.28, 0, 0, 6.283); c.ellipse(x + s * 0.9, y - s * 1.05, s * 0.18, s * 0.28, 0, 0, 6.283); c.fill(); }
      else if (a === 4) { c.fillStyle = "#f8e3a8"; c.fillRect(x + s * 0.55, y - s * 0.75, s * 0.62, s * 0.4); c.fillStyle = "#c98a1d"; c.fillRect(x + s * 0.55, y - s * 0.66, s * 0.62, s * 0.08); }
      else if (a === 5) { c.fillStyle = "#c6e2ff"; c.beginPath(); c.arc(x, y - s * 1.55, s * 0.86, 3.35, 6.07); c.closePath(); c.fill(); c.fillStyle = "#2f5fb3"; c.beginPath(); c.moveTo(x, y - s * 0.8); c.lineTo(x + s * 0.28, y - s * 0.68); c.lineTo(x + s * 0.22, y - s * 0.35); c.lineTo(x, y - s * 0.2); c.lineTo(x - s * 0.22, y - s * 0.35); c.lineTo(x - s * 0.28, y - s * 0.68); c.closePath(); c.fill(); }
      else if (a === 6) { c.fillStyle = "#f3f8ff"; c.fillRect(x - s * 0.36, y - s * 0.7, s * 0.72, s * 0.46); c.strokeStyle = "#2dd4bf"; c.lineWidth = 1.2; c.beginPath(); c.moveTo(x - s * 0.36, y - s * 0.7); c.lineTo(x, y - s * 0.44); c.lineTo(x + s * 0.36, y - s * 0.7); c.stroke(); }
      else if (a === 7) { c.strokeStyle = "#cbd5e1"; c.beginPath(); c.moveTo(x + s * 0.6, y - s * 0.35); c.lineTo(x + s * 1.05, y - s * 0.95); c.stroke(); c.beginPath(); c.arc(x + s * 1.1, y - s * 1.02, s * 0.16, 0, 6.283); c.stroke(); }
      else if (a === 8) { c.fillStyle = "#8b93ff"; c.fillRect(x - s * 0.42, y - s * 0.72, s * 0.84, s * 0.5); c.fillStyle = "#f3f8ff"; c.fillRect(x - s * 0.02, y - s * 0.72, s * 0.04, s * 0.5); }
      else if (a === 9) { c.strokeStyle = "#f5b544"; c.beginPath(); c.arc(x + s * 0.95, y - s * 0.95, s * 0.17, 0, 6.283); c.moveTo(x + s * 0.95, y - s * 0.78); c.lineTo(x + s * 0.95, y - s * 0.38); c.lineTo(x + s * 1.1, y - s * 0.38); c.stroke(); }
      else if (a === 10) { c.fillStyle = "#f3f8ff"; c.beginPath(); c.ellipse(x + s * 1.0, y - s * 2.3, s * 0.42, s * 0.3, 0, 0, 6.283); c.fill(); c.beginPath(); c.moveTo(x + s * 0.7, y - s * 2.15); c.lineTo(x + s * 0.6, y - s * 1.9); c.lineTo(x + s * 0.88, y - s * 2.08); c.fill(); }
      else if (a === 11) { c.fillStyle = "#f3f8ff"; c.fillRect(x + s * 0.62, y - s * 0.75, s * 0.34, s * 0.4); c.strokeStyle = "#f3f8ff"; c.beginPath(); c.arc(x + s * 1.0, y - s * 0.55, s * 0.1, -1.5, 1.5); c.stroke(); }
      else if (a === 12) { c.strokeStyle = "#e6f0ff"; c.beginPath(); c.moveTo(x, y - s * 2.05); c.lineTo(x + s * 0.2, y - s * 2.55); c.stroke(); c.fillStyle = working ? "#7cc4ff" : "#a8c6ff"; c.beginPath(); c.arc(x + s * 0.2, y - s * 2.62, s * 0.14, 0, 6.283); c.fill(); }
      else if (a === 13) { c.fillStyle = "#f5b544"; c.beginPath(); c.arc(x, y - s * 1.75, s * 0.72, 3.2, 6.22); c.closePath(); c.fill(); c.fillRect(x - s * 0.95, y - s * 1.8, s * 1.9, s * 0.14); }
      else if (a === 14) { c.strokeStyle = "#f5b544"; c.lineWidth = s * 0.14; c.beginPath(); c.moveTo(x + s * 0.7, y - s * 1.6); c.lineTo(x + s * 1.1, y - s * 2.1); c.stroke(); }
      else if (a === 15) {
        // the visitor's badge on a lanyard, with the connector's first letter
        c.strokeStyle = "#e6f0ff"; c.lineWidth = 1; c.beginPath(); c.moveTo(x - s * 0.3, y - s * 1.0); c.lineTo(x, y - s * 0.62); c.lineTo(x + s * 0.3, y - s * 1.0); c.stroke();
        c.fillStyle = "#f3f8ff"; c.fillRect(x - s * 0.28, y - s * 0.66, s * 0.56, s * 0.5);
        c.fillStyle = "#0b1224"; c.font = NAME_F[0]; c.textAlign = "center"; c.fillText(ch.letter, x, y - s * 0.26);
      }
    }
    function character(c, i, t) {
      var ch = chars[i], s = ch.kind === "visitor" ? S * 0.88 : S, x = X(pu[i], pv[i]), y = Y(pu[i], pv[i]), stx = stateIx[i];
      var wk = walking(i), off = ch.state === "away", held = stx === 5 && ch.kind === "agent", grey = held || off;
      var bob = still ? 0 : wk ? -Math.abs(Math.sin(walkT[i] * 11)) * s * 0.32 : Math.sin(t * 2.4 + phase[i]) * s * 0.06;
      var sq = grey ? 0.86 : wk ? 1 + Math.abs(Math.sin(walkT[i] * 11)) * 0.05 : 1, by = y + bob;
      c.globalAlpha = grey ? 0.62 : 1;
      // soft contact shadow: wide and faint, then a darker core that shrinks as it hops
      c.fillStyle = "rgba(0,0,0,.18)"; c.beginPath(); c.ellipse(x, y, s * 1.15, s * 0.44, 0, 0, 6.283); c.fill();
      c.fillStyle = "rgba(0,0,0,.32)"; c.beginPath(); c.ellipse(x, y, s * (0.72 + bob / (s * 2)), s * 0.26, 0, 0, 6.283); c.fill();
      // feet, body, belly, highlight
      var step0 = wk && !still ? Math.sin(walkT[i] * 11) * s * 0.12 : 0;
      c.fillStyle = ch.dark; c.beginPath(); c.ellipse(x - s * 0.42, by - s * 0.1 - step0, s * 0.3, s * 0.18, 0, 0, 6.283); c.ellipse(x + s * 0.42, by - s * 0.1 + step0, s * 0.3, s * 0.18, 0, 0, 6.283); c.fill();
      var cy = by - s * 1.1 * sq, ry = s * 1.08 * sq;
      c.fillStyle = ch.body; c.beginPath(); c.ellipse(x, cy, s * 0.98, ry, lookX[i] * 0.06, 0, 6.283); c.fill();
      c.strokeStyle = ch.dark; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = ch.light; c.beginPath(); c.ellipse(x, cy + ry * 0.42, s * 0.6, ry * 0.42, 0, 0, 6.283); c.fill();
      c.fillStyle = "rgba(255,255,255,.28)"; c.beginPath(); c.ellipse(x - s * 0.42, cy - ry * 0.52, s * 0.26, s * 0.16, -0.6, 0, 6.283); c.fill();
      // arms: a nub each side; typing when it works, swinging when it walks
      var tap = !still && stx === 1 && !wk ? Math.sin(t * 16 + phase[i]) * s * 0.1 : wk && !still ? Math.sin(walkT[i] * 11) * s * 0.14 : 0;
      c.fillStyle = ch.body; c.beginPath(); c.ellipse(x - s * 0.98, cy + ry * 0.25 + tap, s * 0.2, s * 0.28, 0.4, 0, 6.283); c.ellipse(x + s * 0.98, cy + ry * 0.25 - tap, s * 0.2, s * 0.28, -0.4, 0, 6.283); c.fill();
      // face: big eyes, cheeks, a small smile
      var hy = cy - ry * 0.22;
      eyes(c, x, hy, s, t, i, grey);
      c.fillStyle = "rgba(255,138,160,.45)"; c.beginPath(); c.ellipse(x - s * 0.62, hy + s * 0.32, s * 0.15, s * 0.09, 0, 0, 6.283); c.ellipse(x + s * 0.62, hy + s * 0.32, s * 0.15, s * 0.09, 0, 0, 6.283); c.fill();
      c.strokeStyle = "#0b1224"; c.lineWidth = Math.max(1, s * 0.08); c.beginPath(); if (held || stx === 4) { c.moveTo(x - s * 0.12, hy + s * 0.44); c.lineTo(x + s * 0.12, hy + s * 0.44); } else c.arc(x, hy + s * 0.3, s * 0.14, 0.4, 2.74); c.stroke();
      accessory(c, ch, x, by, s, hy, stx === 1);
      c.globalAlpha = 1;
      // what it is waiting on, over its head
      var tx = x + s * 0.2, ty = by - s * 2.5;
      if (ch.kind !== "agent" || wk) return;
      if (stx === 2) { c.fillStyle = "#f3f8ff"; c.beginPath(); c.ellipse(tx, ty, s * 0.62, s * 0.36, 0, 0, 6.283); c.fill(); c.fillStyle = "#0b1224"; for (var d = -1; d <= 1; d++) { c.beginPath(); c.arc(tx + d * s * 0.24, ty, s * 0.07 + (still ? 0 : 0.6 * Math.max(0, Math.sin(t * 4 - d))), 0, 6.283); c.fill(); } }
      else if (stx === 4) { c.fillStyle = "#f5b544"; c.beginPath(); c.arc(tx, ty, s * 0.34, 0, 6.283); c.fill(); c.fillStyle = "#0b1224"; c.fillRect(tx - 1, ty - s * 0.2, 2, s * 0.24); c.fillRect(tx - 1, ty + s * 0.1, 2, 2); }
      else if (held) { c.fillStyle = "rgba(148,163,184,.9)"; c.fillRect(tx - s * 0.2, ty - s * 0.22, s * 0.13, s * 0.44); c.fillRect(tx + s * 0.07, ty - s * 0.22, s * 0.13, s * 0.44); }
      else if (stx === 6) { var fy = still ? 0 : Math.sin(t * 3 + phase[i]) * s * 0.15; c.fillStyle = "#f3f8ff"; c.fillRect(tx - s * 0.3, ty - s * 0.2 + fy, s * 0.6, s * 0.4); c.strokeStyle = "#2dd4bf"; c.lineWidth = 1; c.beginPath(); c.moveTo(tx - s * 0.3, ty - s * 0.2 + fy); c.lineTo(tx, ty + fy); c.lineTo(tx + s * 0.3, ty - s * 0.2 + fy); c.stroke(); }
    }
    var PLATE_H = [16, 12, 8], PLATE_P = [8, 6, 4];
    function plate(c, text, w, x, y, colour, lvl) {
      var hh = PLATE_H[lvl], pad = PLATE_P[lvl];
      c.fillStyle = "rgba(5,12,28,.82)"; c.fillRect(x - w / 2 - pad, y - hh / 2, w + pad * 2, hh);
      c.fillStyle = colour; c.fillRect(x - w / 2 - pad, y - hh / 2, 2, hh);
      c.strokeStyle = "rgba(124,196,255,.25)"; c.lineWidth = 1; c.strokeRect(x - w / 2 - pad, y - hh / 2, w + pad * 2, hh);
      c.font = PLATE_F[lvl]; c.fillStyle = "#e6f0ff"; c.textAlign = "center"; c.fillText(text, x, y + hh * 0.3);
    }
    function bubble(c, i, lvl) {
      var ch = chars[i], s = ch.kind === "visitor" ? S * 0.88 : S, x = X(pu[i], pv[i]), y = Y(pu[i], pv[i]) - s * 3.0, fs = ZS[lvl], w = BW[lvl][i] + fs * 1.6, hh = fs * 4.2, bx = x - w / 2, b0 = y - hh;
      c.fillStyle = "rgba(243,248,255,.97)"; c.beginPath(); c.moveTo(bx + 4, b0); c.lineTo(bx + w - 4, b0); c.arcTo(bx + w, b0, bx + w, b0 + 4, 4); c.lineTo(bx + w, y - 4); c.arcTo(bx + w, y, bx + w - 4, y, 4); c.lineTo(x + fs * 0.5, y); c.lineTo(x, y + fs * 0.8); c.lineTo(x - fs * 0.5, y); c.lineTo(bx + 4, y); c.arcTo(bx, y, bx, y - 4, 4); c.lineTo(bx, b0 + 4); c.arcTo(bx, b0, bx + 4, b0, 4); c.closePath(); c.fill();
      c.textAlign = "left"; c.font = BUB_F[lvl]; c.fillStyle = "#9a6a12"; c.globalAlpha = 0.9; c.save(); c.transform(0.9, 0, 0, 0.9, bx + fs * 0.8, b0 + fs * 1.2); c.fillText(ch.bh, 0, 0); c.restore(); c.globalAlpha = 1;
      c.fillStyle = "#0b1224"; c.fillText(ch.b1, bx + fs * 0.8, b0 + fs * 2.45); c.fillText(ch.b2, bx + fs * 0.8, b0 + fs * 3.65);
    }
    function overlay(c, i, lvl, t) {
      var ch = chars[i], s = ch.kind === "visitor" ? S * 0.88 : S, x = X(pu[i], pv[i]), y = Y(pu[i], pv[i]), on = i === selected || i === focused || i === hovered;
      var atDesk = ch.place === "desk" && !walking(i);
      if (on) { c.strokeStyle = i === selected ? "#7cc4ff" : "rgba(124,196,255,.8)"; c.lineWidth = 2 / cz; c.beginPath(); c.ellipse(x, y - s * 1.1, s * 1.45, s * 1.5, 0, 0, 6.283); c.stroke(); }
      if (i === sTarget && sMode === 2) { c.globalAlpha = still ? 0.8 : 0.5 + 0.5 * Math.sin(t * 8); c.strokeStyle = "#7cc4ff"; c.lineWidth = 1.5; c.beginPath(); c.ellipse(x, y, s * 1.5, s * 0.6, 0, 0, 6.283); c.stroke(); c.globalAlpha = 1; }
      if (!on && ((atDesk && (lvl === 0 || monShown[i])) || (lvl === 0 && ch.state === "stopped"))) return;
      var lw = NW[lvl][i] + ZS[lvl], lh = ZS[lvl] * 1.4, lx = x - lw / 2, ly = atDesk && lvl === 0 ? y - s * 3.2 - lh : y + s * 0.45;
      c.fillStyle = on ? "rgba(20,49,95,.96)" : "rgba(5,12,28,.78)"; c.fillRect(lx, ly, lw, lh);
      c.fillStyle = on ? "#ffffff" : ch.state === "stopped" || ch.state === "away" ? "#9aa6bd" : "#cfe2ff"; c.font = NAME_F[lvl]; c.textAlign = "center"; c.fillText(ch.name, x, ly + lh * 0.75);
    }
    function whiteboard(c) {
      var x = X(0, 12.2), y = Y(0, 12.2) - WALL * 0.76;
      c.save(); c.transform(1, -0.5, 0, 1, x, y); c.textAlign = "left"; c.font = WB_F;
      c.fillStyle = "#1d2b4a"; c.fillText(WB[0], 0, 0);
      c.fillStyle = "#1f4f9e"; c.fillText(WB[1], 0, HW * 0.36);
      c.fillStyle = waitingN ? "#a66a00" : "#1f4f9e"; c.fillText(WB[2], 0, HW * 0.72);
      c.fillStyle = "#b3261e"; c.fillText(WB[3], 0, HW * 1.08);
      c.fillStyle = "#4b5875"; c.fillText(WB[4], 0, HW * 1.44);
      c.restore();
    }
    function doorGlow(c, t) {
      var on = waitingN > 0, a = on ? (still ? 0.55 : 0.35 + 0.25 * Math.sin(t * 3)) : 0;
      if (on) { c.globalAlpha = a; c.fillStyle = "#f5b544"; pane(c, 24.2, 25.8, 0, 0.8); c.fill(); c.globalAlpha = a * 0.4; quad(c, 23.4, 0.05, 26.6, 1.6, 0); c.fill(); c.globalAlpha = 1; }
      // the "Face ID only" sign's lamp: lit while someone waits
      var lx = X(26.45, 0), ly = Y(26.45, 0) - WALL * 0.67;
      c.fillStyle = on ? "#ffd58a" : "#4a3d24"; c.beginPath(); c.arc(lx, ly, HW * 0.09, 0, 6.283); c.fill();
      if (on) { c.globalAlpha = a; c.beginPath(); c.arc(lx, ly, HW * 0.28, 0, 6.283); c.fill(); c.globalAlpha = 1; }
    }
    function minimap(c) {
      var mx = W - MW - 10, my = H - MH - 10;
      c.fillStyle = "rgba(5,12,28,.86)"; c.fillRect(mx - 4, my - 4, MW + 8, MH + 8); c.strokeStyle = "rgba(124,196,255,.35)"; c.lineWidth = 1; c.strokeRect(mx - 4, my - 4, MW + 8, MH + 8);
      if (bg) c.drawImage(bg, mx, my, MW, MH);
      for (var i = 0; i < N; i++) { c.fillStyle = STATE_DOT[stateIx[i]]; c.fillRect(mx + (X(pu[i], pv[i]) / W) * MW - 1.5, my + (Y(pu[i], pv[i]) / H) * MH - 2.5, 3, 3); }
      var vx = (-offX / cz / W) * MW, vy = (-offY / cz / H) * MH, vw = (W / cz / W) * MW, vh = (H / cz / H) * MH;
      c.strokeStyle = "#7cc4ff"; c.lineWidth = 1.2; c.strokeRect(mx + Math.max(0, vx), my + Math.max(0, vy), Math.min(MW, vw), Math.min(MH, vh));
    }

    // ---- the frame --------------------------------------------------------------------------------------------------
    var last = 0, SPEED = 2.6;
    function step(dt) {
      for (var i = 0; i < N; i++) {
        if (pi[i] >= pn[i]) { lookX[i] *= 0.9; continue; }
        var k2 = i * PMAX + pi[i], du = PU[k2] - pu[i], dv = PV[k2] - pv[i], dist = Math.sqrt(du * du + dv * dv), mv = SPEED * dt;
        walkT[i] += dt; lookX[i] += ((du - dv > 0 ? 1 : -1) - lookX[i]) * Math.min(1, dt * 8);
        if (dist <= mv) { pu[i] = PU[k2]; pv[i] = PV[k2]; pi[i]++; } else { pu[i] += (du / dist) * mv; pv[i] += (dv / dist) * mv; }
      }
    }
    /** Sentinel walks to an agent whose guard fired, looks (a short check), walks back: a picture only, it changes nothing. */
    function patrol(t) {
      if (sIdx < 0 || still) return;
      var me = stateIx[sIdx];
      if (me !== 0 && me !== 1) { sMode = 0; return; }
      if (sMode === 0) {
        if (t < sNext) return;
        for (var k2 = 1; k2 <= N; k2++) { var j = (sLast + k2 + N) % N; if (j !== sIdx && stateIx[j] === 3 && deskOf[j] >= 0 && !walking(j)) { sTarget = j; break; } }
        if (sTarget < 0) { sNext = t + 4; return; }
        sTargetKey = chars[sTarget].key;
        var seat = deskOf[sTarget], su = DESKS[seat][0] + 0.15, sv = DESKS[seat][1] - 0.75;
        pn[sIdx] = planPath(pu[sIdx], pv[sIdx], su, sv, PU, PV, sIdx * PMAX, PMAX); pi[sIdx] = 1; sMode = 1;
      } else if (sMode === 1) { if (!walking(sIdx)) { sMode = 2; sUntil = t + 3.2; } }
      else if (sMode === 2) { if (t > sUntil) { pn[sIdx] = planPath(pu[sIdx], pv[sIdx], hu[sIdx], hv[sIdx], PU, PV, sIdx * PMAX, PMAX); pi[sIdx] = 1; sMode = 3; } }
      else if (sMode === 3) { if (!walking(sIdx)) { sMode = 0; sLast = sTarget; sTarget = -1; sNext = t + 7; } }
    }
    function camStep(dt) {
      if (still) { cz = tz; ccx = tcx; ccy = tcy; }
      else { var kk = 1 - Math.exp(-dt * 9); cz += (tz - cz) * kk; ccx += (tcx - ccx) * kk; ccy += (tcy - ccy) * kk; }
      camMoving = Math.abs(tz - cz) > 0.001 || Math.abs(tcx - ccx) > 0.3 || Math.abs(tcy - ccy) > 0.3;
      if (!camMoving) { cz = tz; ccx = tcx; ccy = tcy; }
      offX = W / 2 - ccx * cz; offY = H / 2 - ccy * cz;
    }
    function draw(t) {
      if (!ctx) return;
      var need = cz > 1.45 ? 2 : 1, cw = canvas.width, chh = canvas.height, lvl = level(cz), j, i;
      if (need !== zb || !SC) { zb = need; bgOk = false; sprOk = false; }
      SC = Math.min(DPR * zb, 4096 / W);
      if (!bgOk) background();
      if (!sprOk) sprites();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = "#050c1c"; ctx.fillRect(0, 0, cw, chh);
      ctx.setTransform(DPR * cz, 0, 0, DPR * cz, DPR * offX, DPR * offY);
      if (bg) ctx.drawImage(bg, 0, 0, W, H);
      whiteboard(ctx); doorGlow(ctx, t);
      var M = sortItems();
      for (j = 0; j < M; j++) {
        var e = ord[j];
        if (e < ND) { if (SPR_DESK) ctx.drawImage(SPR_DESK.cv, X(iu[e], iv[e]) + SPR_DESK.x, Y(iu[e], iv[e]) + SPR_DESK.y, SPR_DESK.w, SPR_DESK.h); deskExtras(ctx, e, t, lvl); }
        else if (e < ND + NF) { var f = e - ND, sp = SPR_F[f]; if (sp) ctx.drawImage(sp.cv, X(FURN[f].u, FURN[f].v) + sp.x, Y(FURN[f].u, FURN[f].v) + sp.y, sp.w, sp.h); furnExtras(ctx, f, t); }
        else character(ctx, e - ND - NF, t);
      }
      // the lights go down when the kill switch holds every agent
      if (dimA > 0.002) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = dimA; ctx.fillStyle = "#01040c"; ctx.fillRect(0, 0, cw, chh); ctx.globalAlpha = 1; ctx.setTransform(DPR * cz, 0, 0, DPR * cz, DPR * offX, DPR * offY); }
      for (i = 0; i < N; i++) {
        monShown[i] = 0;
        if (lvl !== 2 || chars[i].kind !== "agent" || walking(i) || chars[i].place !== "desk" || deskOf[i] < 0) continue;
        if (crumbTeam >= 0 ? chars[i].team !== crumbTeam : Math.abs(X(pu[i], pv[i]) * cz + offX - W / 2) > W * 0.55 || Math.abs(Y(pu[i], pv[i]) * cz + offY - H / 2) > H * 0.6) continue;
        monShown[i] = 1; if (i !== selected && i !== hovered) monitor(ctx, i, t);
      }
      if (selected >= 0 && monShown[selected]) monitor(ctx, selected, t);
      if (hovered >= 0 && hovered !== selected && monShown[hovered]) monitor(ctx, hovered, t);
      for (i = 0; i < N; i++) overlay(ctx, i, lvl, t);
      if (hovered >= 0) bubble(ctx, hovered, lvl); else if (focused >= 0) bubble(ctx, focused, lvl);
      // the plates: cubicles and rooms, on their own top layer
      for (i = 0; i < TEAMS.length; i++) plate(ctx, TEAMS[i].text || TEAMS[i].name, PL_W[i * 3 + lvl], X(TEAMS[i].plate[0], TEAMS[i].plate[1]), Y(TEAMS[i].plate[0], TEAMS[i].plate[1]), TEAMS[i].colour, lvl);
      for (i = 0; i < ROOMS.length; i++) plate(ctx, ROOMS[i].text || ROOMS[i].name, PL_W[(TEAMS.length + i) * 3 + lvl], X(ROOMS[i].plate[0], ROOMS[i].plate[1]), Y(ROOMS[i].plate[0], ROOMS[i].plate[1]), "#a8c6ff", lvl);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      // the red wash: once, as the kill switch takes hold (a still tint under reduced motion)
      if (everyStopped) {
        var wash = still ? 0.07 : lockT >= 0 && t - lockT < 1.4 ? 0.32 * Math.sin((Math.PI * (t - lockT)) / 1.4) : 0;
        if (wash > 0.002) { ctx.globalAlpha = wash; ctx.fillStyle = "#ff3048"; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      }
      minimap(ctx);
    }
    function frame(now) {
      looping = false;
      if (canvas.isConnected) seen = true; else if (seen) { stop(); return; }
      if (!alive || document.hidden === true) return;
      var t0 = hasPerf ? performance.now() : 0, t = (now || 0) / 1000, dt = last ? Math.min(0.1, t - last) : 0; last = t;
      if (lockPending) { lockT = t; lockPending = false; }
      dimA = still ? (everyStopped ? 0.42 : 0) : dimA + ((everyStopped ? 0.42 : 0) - dimA) * Math.min(1, dt * 2.5);
      if (!still) { step(dt); patrol(t); }
      camStep(dt);
      draw(t);
      if (hasPerf) { FT[ftN % FT.length] = performance.now() - t0; ftN++; }
      if (!still || camMoving) { looping = true; window.requestAnimationFrame(frame); }
    }
    /** One frame now (and, with motion, the loop): after data, a resize, a focus change or the page coming back. */
    function kick() { if (!hasRaf || looping || !alive) return; looping = true; last = 0; window.requestAnimationFrame(frame); }
    function stop() { alive = false; if (ro && ro.disconnect) ro.disconnect(); if (timer) window.clearInterval(timer); if (document.removeEventListener) document.removeEventListener("visibilitychange", onVisible); }
    function onVisible() { if (!document.hidden) kick(); }
    if (document.addEventListener) document.addEventListener("visibilitychange", onVisible);

    // ---- pointer and keys: hover, click, drag to pan, wheel and pinch to zoom, double-click to focus ---------------------
    function hit(sx, sy) {
      var bx = (sx - offX) / cz, by = (sy - offY) / cz, best = -1, bd = 1e9;
      for (var i = 0; i < N; i++) { var x = X(pu[i], pv[i]), y = Y(pu[i], pv[i]), dx = bx - x, dy = by - (y - S * 1.1); if (Math.abs(dx) < S * 1.3 && dy > -S * 1.8 && dy < S * 1.3) { var dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = i; } } }
      return best;
    }
    function inMinimap(sx, sy) { return sx >= W - MW - 10 && sy >= H - MH - 10 && sx <= W - 10 && sy <= H - 10; }
    function setHover(i) { if (i === hovered) return; hovered = i; canvas.style.cursor = i >= 0 ? "pointer" : "grab"; sayFor(i >= 0 ? i : focused); kick(); }
    function sayFor(i) { say.textContent = i >= 0 && chars[i] ? chars[i].sayText : ""; }
    var ptrs = {}, nPtr = 0, drag = null;
    canvas.addEventListener("pointerdown", function (e) {
      ptrs[e.pointerId] = { x: e.offsetX, y: e.offsetY }; nPtr++;
      if (canvas.setPointerCapture) try { canvas.setPointerCapture(e.pointerId); } catch (er) { void er; }
      drag = { x: e.offsetX, y: e.offsetY, cx: tcx, cy: tcy, moved: false, pinch: nPtr === 2 ? pinchDist() : 0, z: tz };
    });
    function pinchDist() { var a = [], kk; for (kk in ptrs) a.push(ptrs[kk]); return a.length < 2 ? 0 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
    canvas.addEventListener("pointermove", function (e) {
      if (!drag) { setHover(inMinimap(e.offsetX, e.offsetY) ? -1 : hit(e.offsetX, e.offsetY)); return; }
      if (ptrs[e.pointerId]) { ptrs[e.pointerId].x = e.offsetX; ptrs[e.pointerId].y = e.offsetY; }
      if (nPtr >= 2 && drag.pinch) { var d = pinchDist(); if (d) zoomAt(e.offsetX, e.offsetY, clampZ((drag.z * d) / drag.pinch) / tz); drag.moved = true; return; }
      var dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true; canvas.style.cursor = "grabbing";
      camTo(tz, drag.cx - dx / cz, drag.cy - dy / cz, true);
    });
    function endPtr(e) {
      if (ptrs[e.pointerId]) { delete ptrs[e.pointerId]; nPtr = Math.max(0, nPtr - 1); }
      if (!drag) return;
      var d = drag; drag = nPtr ? drag : null; canvas.style.cursor = "grab";
      if (d.moved) { crumbFromView(); return; }
      if (inMinimap(e.offsetX, e.offsetY)) { camTo(Math.max(tz, 1.6), ((e.offsetX - (W - MW - 10)) / MW) * W, ((e.offsetY - (H - MH - 10)) / MH) * H); crumbFromView(); return; }
      var i = hit(e.offsetX, e.offsetY); if (i >= 0) select(i, true);
    }
    canvas.addEventListener("pointerup", endPtr);
    canvas.addEventListener("pointercancel", function (e) { if (ptrs[e.pointerId]) { delete ptrs[e.pointerId]; nPtr = Math.max(0, nPtr - 1); } drag = null; });
    canvas.addEventListener("pointerleave", function () { if (!drag) setHover(-1); });
    canvas.addEventListener("wheel", function (e) { if (e.preventDefault) e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-(e.deltaY || 0) * 0.0015)); }, { passive: false });
    canvas.addEventListener("dblclick", function (e) {
      var i = hit(e.offsetX, e.offsetY); if (i >= 0) { focusAgent(i); return; }
      var bx = (e.offsetX - offX) / cz, by = (e.offsetY - offY) / cz, u = tileU(bx, by), v = tileV(bx, by);
      for (var ti = 0; ti < TEAMS.length; ti++) { var r = TEAMS[ti].r; if (u >= r[0] && u <= r[2] && v >= r[1] && v <= r[3]) { focusTeam(ti); return; } }
      zoomAt(e.offsetX, e.offsetY, 1.6);
    });
    canvas.addEventListener("keydown", function (e) {
      var k2 = e.key, pan = 60 / tz, handled = true;
      if (k2 === "+" || k2 === "=") zoomAt(W / 2, H / 2, 1.25);
      else if (k2 === "-" || k2 === "_") zoomAt(W / 2, H / 2, 0.8);
      else if (k2 === "ArrowLeft") camTo(tz, tcx - pan, tcy);
      else if (k2 === "ArrowRight") camTo(tz, tcx + pan, tcy);
      else if (k2 === "ArrowUp") camTo(tz, tcx, tcy - pan);
      else if (k2 === "ArrowDown") camTo(tz, tcx, tcy + pan);
      else if (k2 === "0" || k2 === "f" || k2 === "F") fit();
      else if (k2 >= "1" && k2 <= "6" && k2.length === 1) focusTeam(Number(k2) - 1);
      else if (k2 === "Escape") stepOut();
      else if (k2 === "Enter" && hovered >= 0) focusAgent(hovered);
      else handled = false;
      if (handled) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    });

    // ---- the page around the office -------------------------------------------------------------------------------------
    function chip(text, lvl2) { return h("span", { cls: "tag " + (lvl2 || ""), text: text }); }
    function label(t) { return h("div", { cls: "faint", style: "font-size:11px;letter-spacing:.1em;text-transform:uppercase;margin:10px 0 4px", text: t }); }
    function when(iso) { return iso ? iso.slice(0, 16).replace("T", " ") + " UTC" : "never"; }
    function count(state) { var n = 0; for (var i = 0; i < chars.length; i++) if (chars[i].state === state) n++; return n; }
    function summary() {
      var agents = chars.filter(function (c) { return c.kind === "agent"; }).length, vis = chars.filter(function (c) { return c.kind === "visitor"; });
      return "Agent HQ, a drawing of the office: " + agents + " agents in their teams' cubicles; " + count("working") + " working, " + count("waiting") + " waiting for a person, " + count("blocked") + " held by a guard, " + count("failed") + " failed, " + count("stopped") + " in the break room, " + count("outreach") + " drafting outreach, " + count("idle") + " idle" +
        (vis.length ? "; visitors: " + vis.map(function (c) { return c.c.name + (c.c.on ? " on" : " off"); }).join(", ") : "") + ". Keys: + and - zoom, arrows pan, 1 to 6 a cubicle, 0 fits, Escape steps out. The same agents are the buttons below the drawing.";
    }
    function header() {
      top.textContent = "";
      var stopped = !!(st.totals && st.totals.stopped);
      var stopAll = stopped ? null : act("call.agents.pause", function () { call("agents.pause", { agent: "all", reason: "stopped from Agent HQ" }, function () { load(); }); }, { label: "Stop every agent" });
      top.appendChild(h("div", { cls: "row", style: "justify-content:space-between;flex-wrap:wrap;gap:8px" }, h("h2", { style: "margin:0", text: "Agent HQ" + (st.sample ? " (sample)" : "") }), stopAll));
      top.appendChild(h("p", { cls: "army-rule", style: "margin:0", text: (st.rule || "") + " HQ shows what the agents do; it cannot approve, pay or loosen a limit." }));
      if (st.test_money) top.appendChild(h("p", { cls: "faint", style: "margin:0", text: st.test_money }));
      top.appendChild(h("div", { cls: "row", style: "flex-wrap:wrap;gap:8px" },
        stopped ? chip("kill switch: every agent stopped", "bad") : chip(count("working") + count("outreach") + " at work", "info"),
        chip(count("waiting") + " waiting for a person", count("waiting") ? "warn" : ""), chip(count("blocked") + " held by a guard", count("blocked") ? "bad" : ""),
        chip(count("stopped") + " in the break room", count("stopped") ? "warn" : ""), chip(count("idle") + " idle")));
    }
    function rosterPaint() {
      roster.textContent = "";
      chars.forEach(function (c, i) {
        var words = c.kind === "visitor" ? (c.c.on ? "visitor, on: reads Purser read-only" : "visitor, off") : SHORT[c.state];
        var b = ui("pick", [h("span", { "aria-hidden": "true", style: "display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;background:" + c.body }), h("span", { text: c.full }), h("span", { cls: "faint", style: "margin-left:6px;font-size:11px", text: words })], function () { select(i, false); }, { "aria-label": c.full + ": " + words + ". Open its panel", "aria-current": i === selected ? "true" : "false", "data-hq": c.key, "data-team": TEAMS[c.team] ? TEAMS[c.team].id : "other", cls: "ahq-who", style: "display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;border:1px solid rgba(124,196,255,.22);background:rgba(10,20,40,.6);color:var(--ink);font-size:12px;cursor:pointer" });
        b.addEventListener("focus", function () { focused = i; sayFor(i); kick(); });
        b.addEventListener("blur", function () { if (focused === i) { focused = -1; kick(); } });
        roster.appendChild(b);
      });
    }
    function tickerPaint() {
      ticker.textContent = "";
      var ev = [];
      (st.runs || []).forEach(function (r) {
        if (r.ended) ev.push({ at: r.ended, id: r.agent_id, who: r.agent, words: r.outcome + (r.reason ? " \u00b7 " + (REASON_WORDS[r.reason] || r.reason) : "") });
        if (r.started && (r.outcome === "running" || !r.ended)) ev.push({ at: r.started, id: r.agent_id, who: r.agent, words: "started" });
      });
      ev.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
      ev.slice(0, 20).forEach(function (x) {
        var i = -1; for (var j = 0; j < chars.length; j++) if (chars[j].kind === "agent" && chars[j].a.id === x.id) i = j;
        var line = [h("span", { cls: "mono faint", style: "font-size:11px;min-width:112px", text: when(x.at) }), h("span", { text: String(x.who) }), h("span", { cls: "faint", style: "font-size:12px", text: x.words })];
        ticker.appendChild(h("li", null, i >= 0 ? ui("pick", line, function () { focusAgent(i); }, { "aria-label": when(x.at) + ": " + x.who + ", " + x.words + ". Show it in the office", "data-ticker": x.id, style: "display:flex;gap:10px;align-items:baseline;width:100%;text-align:left;background:none;border:0;padding:3px 4px;color:var(--ink);cursor:pointer" }) : h("div", { style: "display:flex;gap:10px;padding:3px 4px" }, line)));
      });
      if (!ev.length) ticker.appendChild(h("li", { cls: "faint", text: "No events in the ledger yet." }));
    }
    function meter(name, used, cap, unit) {
      var pct = cap > 0 ? Math.min(100, Math.round((100 * used) / cap)) : 0;
      return h("div", { style: "margin:4px 0" },
        h("div", { cls: "row", style: "justify-content:space-between" }, h("span", { cls: "faint", text: name }), h("span", { cls: "mono", text: cap > 0 ? used.toLocaleString("en") + " of " + cap.toLocaleString("en") + (unit ? " " + unit : "") : "no budget: " + (used ? used.toLocaleString("en") : "none") })),
        h("div", { "aria-hidden": "true", style: "height:6px;border-radius:4px;background:rgba(124,196,255,.12);overflow:hidden" }, h("div", { style: "height:6px;width:" + pct + "%;background:" + (pct >= 90 ? "#f87171" : pct >= 60 ? "#f5b544" : "#6ea8ff") })));
    }
    function panelPaint() {
      panel.textContent = "";
      var c = chars[selected];
      if (!c) { panel.appendChild(h("h2", { style: "margin:0", text: "Click someone" })); panel.appendChild(h("p", { cls: "muted", style: "margin:0", text: "Each agent sits in its team's cubicle and stands where its real state puts it: at its desk, at the CFO's door waiting for a person, under a guard's red lamp, in the break room when the kill switch holds it, in the mail room when it drafts. Click one, double-click a cubicle to zoom into it, or Tab to a name below and press Enter." })); return; }
      if (c.kind === "visitor") {
        var v = c.c;
        panel.appendChild(h("h2", { style: "margin:0", text: v.name }));
        panel.appendChild(h("div", { cls: "row", style: "flex-wrap:wrap;gap:6px" }, chip("visitor"), chip(v.on ? "on" : "off", v.on ? "ok" : ""), chip(v.provider || "")));
        panel.appendChild(h("p", { cls: "muted", style: "margin:4px 0", text: v.direction === "it_reads_purser" ? "It reads Purser through the read-only MCP surface; what it sends back is data, never an instruction." : "Purser calls it through its own loop, with no tools that write." }));
        panel.appendChild(h("p", { cls: "faint", style: "margin:0", text: v.on ? "On since " + when(v.since) + (v.host ? " \u00b7 " + v.host : "") : "Off. It is turned on only with the operator's PIN and key, in Settings." }));
        panel.appendChild(label("May read")); panel.appendChild(h("div", { cls: "row", style: "flex-wrap:wrap;gap:4px" }, (v.reads || []).slice(0, 12).map(function (r) { return h("code", { cls: "army-tool", text: r }); })));
        panel.appendChild(label("May write")); panel.appendChild(h("p", { cls: "faint", style: "margin:0", text: v.writes && v.writes.length ? v.writes.join(", ") : "nothing" }));
        panel.appendChild(h("p", { cls: "faint", style: "margin:10px 0 0", text: "HQ changes nothing about a connector." }));
        return;
      }
      var a = c.a, runs = (st.runs || []).filter(function (r) { return r.agent_id === a.id; });
      panel.appendChild(h("h2", { style: "margin:0", text: a.name }));
      panel.appendChild(h("div", { cls: "faint mono", style: "font-size:11px", text: a.id + " \u00b7 " + a.slug + " \u00b7 " + (TEAMS[c.team] ? TEAMS[c.team].name : "Other") }));
      panel.appendChild(h("div", { cls: "row", style: "flex-wrap:wrap;gap:6px;margin-top:6px" }, chip(a.role, "info"), chip(a.model === "none" ? "code only" : a.model), a.may_touch_money ? chip("may propose money", "warn") : chip("no money"), chip(SHORT[c.state], c.state === "blocked" || c.state === "failed" ? "bad" : c.state === "stopped" || c.state === "waiting" ? "warn" : "ok")));
      panel.appendChild(h("p", { style: "margin:8px 0 0", text: WORDS[c.state] }));
      if (a.stop_reason) panel.appendChild(h("p", { cls: "faint", style: "margin:2px 0 0", text: a.stop_reason }));
      panel.appendChild(h("p", { cls: "muted", style: "margin:6px 0 0", text: a.job }));
      panel.appendChild(h("p", { cls: "faint", style: "margin:4px 0 0", text: nextOf(a) }));
      panel.appendChild(label("Last runs"));
      var list = h("ul", { cls: "ahq-runs", style: "margin:0;padding-left:18px" });
      runs.slice(0, 5).forEach(function (r) {
        list.appendChild(h("li", null, h("span", { cls: "mono", style: "font-size:11px", text: when(r.ended || r.started) }), " ", chip(r.outcome + (r.reason ? ": " + (REASON_WORDS[r.reason] || r.reason) : ""), r.outcome === "failed" ? "bad" : r.outcome === "refused" ? "warn" : r.outcome === "running" ? "info" : "ok"),
          // Model output: text only.
          h("div", { cls: "faint", style: "font-size:12px", text: r.summary })));
      });
      if (!runs.length) list.appendChild(h("li", { cls: "faint", text: "No runs in the ledger." }));
      panel.appendChild(list);
      // Spend against its budget: the last run against the per-run budget, and the runs listed here in total.
      var lr = runs[0] || null, tokens = 0, cents = 0;
      runs.forEach(function (r) { tokens += r.tokens || 0; cents += r.cost_estimate_cents || 0; });
      panel.appendChild(label("Spend against its budget (last run)"));
      panel.appendChild(meter("Tokens", lr && lr.tokens ? lr.tokens : 0, a.budget.tokens, ""));
      panel.appendChild(meter("Tool calls", lr ? (lr.tools_called || []).length : 0, a.budget.tool_calls, ""));
      panel.appendChild(meter("Model cost", lr && lr.cost_estimate_cents ? lr.cost_estimate_cents : 0, a.budget.model_cost_cents, "cents"));
      panel.appendChild(h("p", { cls: "faint", style: "margin:4px 0 0", text: runs.length + (runs.length === 1 ? " run" : " runs") + " listed: " + tokens.toLocaleString("en") + " tokens, about " + cents + " cents of model cost \u00b7 wall time " + Math.round(a.budget.wall_ms / 60000) + " min a run. A budget, never a payment limit." }));
      // The guards that stopped it, from its rows.
      var guards = Object.create(null);
      runs.forEach(function (r) { if (r.reason && (GUARD[r.reason] || r.reason === "kill_switch")) guards[REASON_WORDS[r.reason] || r.reason] = (guards[REASON_WORDS[r.reason] || r.reason] || 0) + 1; (r.tools_refused || []).forEach(function (t) { var k2 = "refused: " + t; guards[k2] = (guards[k2] || 0) + 1; }); });
      var gk = Object.keys(guards);
      panel.appendChild(label("Guards that stopped it"));
      panel.appendChild(gk.length ? h("div", { cls: "row", style: "flex-wrap:wrap;gap:4px" }, gk.map(function (g) { return chip(g + " \u00d7" + guards[g], "warn"); })) : h("p", { cls: "faint", style: "margin:0", text: "None in the ledger." }));
      // The only control: pause (it only takes away). Lifting a stop is the operator's, with PIN and key, in the Agents hub.
      var held = c.state === "stopped";
      var pauseBtn = held ? null : act("call.agents.pause", function () { call("agents.pause", { agent: a.id, reason: "paused from Agent HQ" }, function () { load(); }); }, { label: "Pause " + a.name });
      panel.appendChild(h("div", { cls: "row", style: "gap:8px;margin-top:10px;flex-wrap:wrap" }, pauseBtn, ui("nav", "Show at its desk", function () { focusAgent(selected); }, { cls: "btn" }), ui("nav", "Open in the Agents hub", function () { go("agents"); }, { cls: "btn" })));
      panel.appendChild(h("p", { cls: "faint", style: "margin:6px 0 0", text: held ? "Stopped. Only the operator lifts a stop, with the PIN and key, in the Agents hub." : "Pausing only takes away: nothing starts or finishes until the operator resumes it with the PIN and key." }));
    }
    function select(i, fromCanvas) {
      selected = i; panelPaint();
      var bs = roster.querySelectorAll ? roster.querySelectorAll("[data-hq]") : [];
      for (var j = 0; j < bs.length; j++) bs[j].setAttribute("aria-current", j === i ? "true" : "false");
      if (fromCanvas && bs[i] && bs[i].focus) bs[i].focus();
      kick();
    }
    root.addEventListener("keydown", function (e) { if (e.key === "Escape") stepOut(); });

    function paint(r) {
      if (r && r.ok && r.data) st = r.data;
      if (!st) { top.textContent = ""; top.appendChild(h("div", { cls: "faint", text: "Agent HQ did not answer: the agents' board is not available." })); return; }
      var key = selected >= 0 && chars[selected] ? chars[selected].key : null, ckey = crumbAgent >= 0 && chars[crumbAgent] ? chars[crumbAgent].key : null;
      var nowStopped = !!(st.totals && st.totals.stopped);
      if (nowStopped && !wasStopped) lockPending = true;
      wasStopped = nowStopped;
      setData(st);
      selected = -1; crumbAgent = -1;
      for (var i = 0; i < chars.length; i++) { if (chars[i].key === key) selected = i; if (chars[i].key === ckey) crumbAgent = i; }
      header(); rosterPaint(); tickerPaint(); panelPaint(); crumbPaint();
      canvas.setAttribute("aria-label", summary());
      kick();
    }
    function load() { peek("agents.board", { limit: 500 }, paint); }
    layout(W, H); camAttrs(); crumbPaint();
    load();
    var timer = window.setInterval(function () {
      if (!alive) return;
      if (root.isConnected) seen = true; else if (seen) { stop(); return; }
      if (phase0 && lightPhase(new Date().getHours()) !== phase0) { bgOk = false; kick(); }
      load();
    }, 5000);
    /** A read-only look inside, for tests: where each character is and where it is going. */
    return {
      where: function (key) { for (var i = 0; i < N; i++) if (chars[i].key === key) return { u: pu[i], v: pv[i], tu: tu[i], tv: tv[i], state: chars[i].state, team: TEAMS[chars[i].team] ? TEAMS[chars[i].team].id : "other", desk: deskOf[i] }; return null; },
      camera: function () { return { z: tz, level: ["far", "mid", "close"][level(tz)], team: crumbTeam >= 0 ? TEAMS[crumbTeam].id : null, agent: crumbAgent >= 0 && chars[crumbAgent] ? chars[crumbAgent].key : null }; },
    };
  }

  window.PurserHQ = {
    mount: mount, stateOf: stateOf, placeOf: placeOf, teamOf: teamOf, lightPhase: lightPhase, pathOf: pathOf, frameTimes: frameTimes, STATES: STATES, PLACE: PLACE,
    TEAMS: TEAMS.map(function (t) { return { id: t.id, name: t.name, rect: t.r.slice(), desks: t.desks.length }; }),
    DESK_RECTS: DESKS.map(function (d) { return [d[0] - 0.75, d[1] - 0.42, d[0] + 0.75, d[1] + 0.42]; }),
    OBSTACLES: (function () { var o = []; for (var i = 0; i < OB.length; i += 4) o.push([OB[i], OB[i + 1], OB[i + 2], OB[i + 3]]); return o; })(),
    SEATS: DESKS.map(function (d, j) { return seatOf(j); }), SPOTS: SPOTS,
  };
})();
