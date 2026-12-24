/* eslint-disable no-undef, @typescript-eslint/no-unused-vars -- a browser script: the page and the script before it define these */
"use strict";
/* What the three directions share: the page's words, one loop, a hand that signs, and a real signature. */
const Lab = (() => {
  const W = JSON.parse(document.getElementById("words").textContent), nl = W.lang === "nl", root = document.documentElement;
  const calm = matchMedia("(prefers-reduced-motion: reduce)"), night = matchMedia("(prefers-color-scheme: dark)");
  const dark = () => (root.dataset.theme ? root.dataset.theme === "dark" : night.matches);
  const eur = (c) => "€" + (c / 100).toLocaleString(nl ? "nl-NL" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), euro = (c) => "€" + Math.round(c / 100).toLocaleString(nl ? "nl-NL" : "en-US");
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), mix = (a, b, k) => a + (b - a) * k, ss = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  /** Follows a target by elapsed time, the same at 60 and 120 frames a second. */
  const near = (v, to, rate, dt) => to + (v - to) * Math.exp(-rate * dt);

  /** One loop for one drawing: runs while it is seen and has something to do (draw answers true), and sleeps otherwise. */
  const loop = (el, draw, judge) => {
    let id = 0, last = 0, seen = true;
    const step = (at) => { id = 0; const ms = last ? at - last : 16; last = at; const word = judge && ms < 1000 ? judge.see(ms) : ""; if (draw(Math.min(ms, 50) / 1000, word) && seen && !document.hidden) id = requestAnimationFrame(step); else last = 0; };
    const go = () => { if (!id && seen && !document.hidden) id = requestAnimationFrame(step); };
    new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; if (seen) go(); }).observe(el); document.addEventListener("visibilitychange", go);
    return go;
  };

  /* A hand's signature, for whoever presses the button or only taps. */
  const HAND = "M4 27C9 8 19 1 19 12C19 27 8 36 9 28C11 17 25 11 28 17C30 23 23 28 25 21C28 13 34 14 34 20C35 26 41 23 45 13C48 4 52 1 50 11C48 23 46 30 51 22C55 15 60 14 59 20C59 26 66 24 70 17C73 12 76 20 82 19C89 18 93 14 98 11";
  let hand = null;
  /** The signature in a box of w by h, as [x, y] points at an even distance. */
  const autograph = (w, h, n = 150) => { if (!hand) { const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", HAND); const L = p.getTotalLength(); hand = Array.from({ length: 200 }, (_, i) => { const q = p.getPointAtLength(L * i / 199); return [q.x / 100, q.y / 38]; }); } return Array.from({ length: n }, (_, i) => { const q = hand[Math.round(i / (n - 1) * 199)]; return [q[0] * w, q[1] * h]; }); };

  /**
   * Signing on an element: draw with mouse, pen or finger; a tap, Enter or a click by a screen reader writes one for you.
   * on.point(x, y, first), on.done(strokes) in the element's own pixels; box() says where the tapped signature goes.
   */
  const signs = (el, on, box) => {
    let strokes = [], cur = null, wait = 0, busy = false, drew = 0;
    const at = (e) => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * el.offsetWidth, (e.clientY - r.top) / r.height * el.offsetHeight]; };
    const len = (s) => s.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0);
    const finish = () => { const s = strokes; strokes = []; busy = true; on.done(s); };
    const write = () => { if (busy) return; busy = true; clearTimeout(wait); const [bx, by, w, h] = box(), pts = autograph(w, h).map(([x, y]) => [bx + x, by + y]); strokes = [pts];
      if (calm.matches) { pts.forEach((p, i) => on.point(p[0], p[1], !i)); finish(); return; }
      const t0 = performance.now(); let i = 0; const f = (t) => { const k = clamp((t - t0) / 1150, 0, 1), to = Math.floor((k * k * (3 - 2 * k) * .5 + k * .5) * (pts.length - 1)); for (; i <= to; i++) on.point(pts[i][0], pts[i][1], !i); if (k < 1) requestAnimationFrame(f); else { on.up?.(); setTimeout(finish, 260); } }; requestAnimationFrame(f); };
    el.addEventListener("pointerdown", (e) => { if (busy || e.button) return; clearTimeout(wait); el.setPointerCapture(e.pointerId); cur = [at(e)]; on.point(cur[0][0], cur[0][1], true); });
    el.addEventListener("pointermove", (e) => { if (!cur) return; for (const m of e.getCoalescedEvents?.() ?? [e]) { const p = at(m), q = cur[cur.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1.2) { cur.push(p); on.point(p[0], p[1], false); } } });
    const up = () => { if (!cur) return; strokes.push(cur); cur = null; on.up?.(); const L = strokes.reduce((a, s) => a + len(s), 0); if (L > 70) { drew = performance.now(); wait = setTimeout(finish, 620); } else { on.clear?.(); strokes = []; drew = performance.now(); write(); } };
    el.addEventListener("pointerup", up); el.addEventListener("pointercancel", () => { cur = null; strokes = []; on.clear?.(); });
    el.addEventListener("click", (e) => { if (e.detail === 0 || performance.now() - drew > 900) write(); });
    return { again: () => { busy = false; }, write };
  };

  /* A real signature: this browser makes a test key (P-256), signs SHA-256 of the exact terms, and checks it again. */
  const say = (cents) => new TextEncoder().encode(JSON.stringify({ for: W.bills[W.bills.length - 1][0], amount_cents: cents, currency: "EUR" }));
  const ALG = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" }; let kept = null;
  const seal = (cents) => (kept = (async () => { const k = await crypto.subtle.generateKey(ALG, false, ["sign", "verify"]); return { k, s: await crypto.subtle.sign(ALG, k.privateKey, say(cents)) }; })());
  const fits = async (cents) => { const { k, s } = await (kept ?? seal(W.big)); return crypto.subtle.verify(ALG, k.publicKey, s, say(cents)); };

  /** Digits that roll: only the ones that change. */
  const roll = (el, text) => { el.classList.add("roll"); const old = [...el.querySelectorAll("i")], now = [...text]; if (old.length !== now.length) { el.replaceChildren(...now.map((c) => { const i = document.createElement("i"), b = document.createElement("b"); b.textContent = c; i.append(b); return i; })); return; }
    now.forEach((c, n) => { const i = old[n], was = i.lastElementChild; if (was.textContent === c) return; const b = document.createElement("b"); b.textContent = c; i.append(b); if (calm.matches) { was.remove(); return; } const up = c > was.textContent ? 1 : -1, o = { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" }; for (const x of [...i.children].slice(0, -2)) x.remove(); was.animate([{ transform: "none" }, { transform: `translateY(${-100 * up}%)`, opacity: 0 }], o).finished.then(() => was.remove(), () => {}); b.animate([{ transform: `translateY(${100 * up}%)`, opacity: 0 }, { transform: "none" }], o); }); };
  const themed = (f) => { new MutationObserver(f).observe(root, { attributes: true, attributeFilter: ["data-theme"] }); night.addEventListener("change", f); };
  return { W, nl, calm, dark, eur, euro, clamp, mix, ss, near, loop, signs, autograph, seal, fits, roll, themed };
})();
