/* eslint-disable no-undef -- a browser script: the page and the script before it define these */
"use strict";
/* Direction "The bar". Slabs as tall as their amount drive to a bar that hangs at your limit. HTML and CSS 3D only; in a
   frame only transforms change. The tall one never goes by itself: it waits for a finger. */
(() => {
  const { W, nl, calm, eur, euro, clamp, near, loop, seal, fits, roll } = Lab, $ = (id) => document.getElementById(id);
  const scene = $("scene"), world = $("world"), lintel = $("lintel"), pull = $("pull"), range = $("range"), hold = $("sign"), fill = $("fill"), real = $("real"), posts = [...document.querySelectorAll(".post")];
  /** How tall an amount stands, in pixels: the same rule for the slabs and the bar. */
  const tall = (c) => 62 + 268 * Math.pow(c / W.big, .72), HEAD = 7;
  let limit = W.limit * 1, barH = tall(limit) + HEAD, lift = 0, held = 0, holding = false, passing = null, rest = 0, dirty = true;

  const make = (who, cents, wide) => { const el = document.createElement("div"); el.className = "slab" + (cents === W.big ? " tall" : ""); const h = tall(cents); el.style.setProperty("--w", wide + "px"); el.style.setProperty("--h", h.toFixed(1) + "px"); for (const c of ["g", "sd", "sr", "tp", "f"]) { const i = document.createElement("i"); i.className = c; el.append(i); } const f = el.lastElementChild, b = document.createElement("b"), s = document.createElement("strong"); b.textContent = who; s.textContent = eur(cents); f.append(b, s); world.prepend(el); return { el, cents, h, w: wide, x: 0, z: 0, v: 0, paid: false }; };
  const lane = [], FROM = -1050, TO = 1250, GATE = 90, SPEED = 210, GAP = 330; let next = 0;
  const ORDER = [4, 1, 8, 2, 6, 0, 5, 3, 7]; // small bills, in turn
  const put = (x) => { const b = W.bills[ORDER[next++ % ORDER.length]], s = make(b[0], b[1], 158); s.x = x; s.z = 74; lane.push(s); };
  const big = make(W.bills[11][0], W.big, 252); big.z = -62; big.x = GATE - 210; const HOME = GATE - 210;
  for (let x = 790; x > -760; x -= GAP) put(x);
  const ask = (s) => s.cents > limit;

  // Where the bar and the button stand on the screen: read from the drawing itself, only when it changed.
  const spot = () => { const a = scene.getBoundingClientRect(), l = lintel.firstElementChild.getBoundingClientRect(); pull.style.width = Math.max(150, l.width + 40) + "px"; pull.style.height = l.height + 24 + "px"; pull.style.transform = `translate(${l.left - a.left - 20}px, ${l.top - a.top - 12}px)`; const f = big.el.querySelector(".f").getBoundingClientRect(); hold.style.transform = `translate(${clamp(f.left - a.left + f.width / 2 - hold.offsetWidth / 2, 12, a.width - hold.offsetWidth - 12)}px, ${f.bottom - a.top - f.height * .46}px)`; };
  const label = document.createElement("span"); label.className = "lab"; lintel.append(label); // a layer of its own: a wide face with text is cut in tiles where a post crosses it
  const setLimit = (v) => { limit = clamp(Math.round(v / 50) * 50, 50, 2000) * 100; range.value = String(limit / 100); range.setAttribute("aria-valuetext", euro(limit)); label.textContent = euro(limit); dirty = true; go(); month(limit); };

  const frame = (dt) => {
    const quiet = calm.matches; barH = near(barH, tall(limit) + HEAD, 14, dt); const mine = passing || ask(big);
    // the bar goes up for the signed one only, and comes down behind it
    lift = near(lift, passing && passing.x < GATE + 200 ? Math.max(0, big.h + 8 - barH) : 0, 9, dt); lintel.style.transform = `translate3d(0, ${-(barH + lift)}px, 0)`; posts.forEach((p, i) => { p.style.transform = `translateZ(${i ? 150 : -150}px) scaleY(${(Math.max(280, barH + lift + 16) / 400).toFixed(4)})`; });
    let ahead = Infinity; if (!quiet) for (const s of lane) { // first in the lane first
      const stop = ask(s) && !s.paid ? GATE - 100 : Infinity, want = Math.min(stop, ahead - 210), to = s.x < want - 1 ? Math.min(SPEED, (want - s.x) * 4) : 0; s.v = near(s.v, to, 7, dt); s.x += s.v * dt; ahead = s.x; }
    for (const s of lane) if (!s.paid && !ask(s) && s.x > GATE + 10) { s.paid = true; s.el.classList.add("paid"); }
    if (lane[0].x > TO) lane.shift().el.remove(); if (lane[lane.length - 1].x > FROM + GAP) put(FROM);
    if (passing) { big.v = near(big.v, lift > 40 || big.x > GATE ? 330 : 0, 4, dt); if (!quiet) big.x += big.v * dt; else { big.x = GATE + (innerWidth <= 820 ? 110 : 330); rest += dt; } // less motion: it simply stands behind the bar for a while
      if (big.x > GATE + 10 && !big.paid) { big.paid = true; big.el.classList.add("paid"); } if (big.x > TO + 200 || rest > 5) { passing = null; rest = 0; big.paid = false; big.el.classList.remove("paid"); big.x = FROM - 200; big.v = 0; held = 0; } }
    else if (big.x < HOME - .5) { big.x = quiet ? HOME : near(big.x, HOME, 2.4, dt); dirty = true; } else if (!mine && !quiet) passing = big;
    held = holding ? Math.min(1, held + dt / .95) : passing ? 1 : Math.max(0, held - dt * 3); fill.style.transform = `scaleX(${held.toFixed(4)})`; if (held >= 1 && holding) signed();
    for (const s of [...lane, big]) s.el.style.transform = `translate3d(${s.x.toFixed(2)}px, 0, ${s.z}px)`;
    const shown = !passing && Math.abs(big.x - HOME) < 6; hold.classList.toggle("on", shown); if (dirty) { dirty = Math.abs(barH - tall(limit) - HEAD) > .2 || !shown; spot(); }
    return !quiet || holding || held > 0 && held < 1 || !!passing || dirty;
  };
  const signed = () => { holding = false; if (passing) return; passing = big; real.hidden = false; seal(W.big); go(); };
  const go = loop(scene, frame);
  hold.addEventListener("pointerdown", (e) => { if (e.button) return; hold.setPointerCapture(e.pointerId); holding = true; go(); }); for (const n of ["pointerup", "pointercancel"]) hold.addEventListener(n, () => { holding = false; });
  hold.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); holding = true; go(); } }); hold.addEventListener("keyup", () => { holding = false; }); hold.addEventListener("blur", () => { holding = false; }); hold.addEventListener("contextmenu", (e) => e.preventDefault());
  hold.addEventListener("click", (e) => { if (e.detail === 0 && !passing) signed(); }); // a screen reader's press

  // The bar by hand: up and down, from where it is.
  { let from = null; const inv = (h) => W.big * Math.pow(clamp((h - 62) / 268, 0, 1.1), 1 / .72); range.addEventListener("input", () => setLimit(Number(range.value)));
    pull.addEventListener("pointerdown", (e) => { e.preventDefault(); range.focus({ preventScroll: true }); from = { y: e.clientY, h: tall(limit) }; pull.setPointerCapture(e.pointerId); }); pull.addEventListener("pointermove", (e) => { if (from) setLimit(inv(from.h + (from.y - e.clientY) / (innerWidth <= 820 ? .66 : 1)) / 100); }); for (const n of ["pointerup", "pointercancel"]) pull.addEventListener(n, () => { from = null; }); }

  // ---- Section 2: the same limit on a whole month ----
  const bars = [...document.querySelectorAll(".bars i")], box = $("month"), cut = $("cut"), mr = $("mr"), part = (c) => 1.5 + 98.5 * Math.pow(clamp(c / W.big, 0, 1.09), .72) / 1.09; bars.forEach((b) => { b.style.height = part(Number(b.dataset.c)) + "%"; });
  function month(c) { const n = bars.filter((b) => { const me = Number(b.dataset.c) > c; b.classList.toggle("me", me); return me; }).length; $("cutn").textContent = euro(c); mr.value = String(c / 100); mr.setAttribute("aria-valuetext", euro(c)); cut.style.transform = `translateY(${-part(c) / 100 * box.clientHeight}px)`; $("count").textContent = nl ? `Purser betaalt ${bars.length - n}.\nJij tekent ${n}.` : `Purser pays ${bars.length - n}.\nYou sign ${n}.`; }
  { let on = false; const at = (e) => { const r = box.getBoundingClientRect(), p = clamp((r.bottom - e.clientY) / r.height * 100, 0, 100); setLimit(W.big / 100 * Math.pow(clamp((p - 1.5) * 1.09 / 98.5, 0, 1.09), 1 / .72)); }; box.addEventListener("pointerdown", (e) => { on = true; box.setPointerCapture(e.pointerId); at(e); }); box.addEventListener("pointermove", (e) => { if (on) at(e); }); for (const n of ["pointerup", "pointercancel"]) box.addEventListener(n, () => { on = false; }); mr.addEventListener("input", () => setLimit(Number(mr.value))); }

  // ---- Section 3: the amount, digit by digit, against a real signature ----
  { const box3 = $("digits"), verdict = $("verdict"), add = $("add"), text = eur(W.big); let d = [...text]; const cents = () => Number(d.filter((c) => /\d/.test(c)).join(""));
    const els = d.map((c, i) => { const b = document.createElement(/\d/.test(c) ? "button" : "span"); if (b.tagName === "BUTTON") { b.type = "button"; b.addEventListener("click", () => { d[i] = String((Number(d[i]) + 1) % 10); show(); }); } box3.append(b); return b; });
    const show = async () => { d.forEach((c, i) => { roll(els[i], c); els[i].classList.toggle("off", c !== text[i]); if (els[i].tagName === "BUTTON") els[i].setAttribute("aria-label", c); }); const same = d.join("") === text; add.textContent = same ? add.dataset.more : add.dataset.back; const ok = await fits(cents()); verdict.textContent = ok ? verdict.dataset.ok : verdict.dataset.no; verdict.classList.toggle("no", !ok); };
    add.addEventListener("click", () => { if (d.join("") === text) d[d.length - 1] = "1"; else d = [...text]; show(); }); show(); }

  addEventListener("resize", () => { dirty = true; month(limit); go(); }); document.fonts.ready.then(() => { dirty = true; go(); }); setLimit(limit / 100);
})();
