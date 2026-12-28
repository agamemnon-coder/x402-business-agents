/**
 * One judge of speed for everything that moves on Home (22 Dec 2026): the seal, the note, the scenes and the globe. It
 * looks at the gaps between frames, half a second of them at a time, never at a single late one.
 *
 * What is slow depends on the screen. The judge learns the screen's own beat from the shortest steady gaps it has seen
 * (probe asks for a few empty frames before anything is drawn): 8.3 ms at 120 Hz, 16.7 where the screen or the browser
 * gives 60 (Safari on an iPhone does by default), 33 where a phone saves power. A drawing that keeps that beat is left as
 * it is. A faster screen than 120 Hz is held to 120.
 *
 * A steady 60 on a screen that gave 120 before can be either of two things, and the gaps alone do not tell them apart: a
 * drawing that needs more than 8.3 ms and so waits for every second beat, or a phone that lowered its screen's rate by
 * itself. So the judge tries once, for half a second, with fewer pixels: the drawing's own weight goes away with them, the
 * system's choice does not. It tries once for each drawing (fresh says that another one began), so a light drawing never
 * speaks for a heavier one that follows it.
 *
 * Slow, or uneven: a step less sharp, so that the sharpness goes before the frame rate does. The next look shows whether
 * that helped; if not, one more step where there is one (a steady 60 stays 60 until a frame fits into one beat), and then
 * the pixels were not the cause and the sharpness comes back, and stays while the same drawings move: it never goes to and
 * fro. A sharp screen never goes under 1.5 pixels to a CSS pixel. Still far too slow after that, or four gaps of a quarter of a
 * second in a row: stop, and the still drawing stands there.
 *
 * Plain script, printed into each file that needs it (src/ui/sealMotion.ts, src/ui/engravedGlobe.ts); it defines one name.
 */
export const FRAME_JUDGE_JS = `const frameJudge = (sharp) => {
  const FULL = 1000 / 120, MANY = 30, LOOK = 400, LEAST = sharp >= 2 ? 1.5 : Math.min(1, sharp); let ratio = sharp, gaps = [], sum = 0, late = 0, before = 0, cost = 0, settled = false, screen = 0, doubt = false;
  ${/** The shortest gap that comes back: a few of them within a tenth of each other. */ ""}
  const steady = (s) => { const n = Math.max(3, s.length >> 3); for (let i = 0; i + n <= s.length; i++) if (s[i] > 2 && s[i + n - 1] <= s[i] * 1.12) return s[i + (n >> 1)]; return 0; };
  const learn = (s) => { const v = steady(s); if (v && (!screen || v < screen)) screen = v; return v; };
  return {
    ratio: () => ratio, screen: () => screen,
    ${/** Another drawing begins: what was found out about the ones before it does not speak for it. A try under way is taken back. */ ""}
    fresh: () => { if (before) ratio = before; before = 0; settled = doubt = false; gaps = []; sum = 0; },
    ${/** The screen's beat with nothing drawn: a dozen empty frames. */ ""}
    probe: () => { let last = 0, n = 0; const s = [], f = (at) => { if (last) s.push(at - last); last = at; if (++n < 14) requestAnimationFrame(f); else learn(s.sort((a, b) => a - b)); }; requestAnimationFrame(f); },
    ${/** One gap between two frames, in ms. Answers "ratio" when the sharpness changed, "stop" when this machine cannot follow, else "". */ ""}
    see: (ms) => {
      late = ms > 240 ? late + 1 : 0; if (late > 3) return "stop";
      gaps.push(ms); sum += ms; if (gaps.length < MANY || sum < LOOK) return "";
      const s = gaps.sort((a, b) => a - b), n = s.length, mid = s[n >> 1], high = s[Math.floor(n * .8)], now = Math.max(mid, high * .65), even = s[Math.floor(n * .9)] - s[Math.floor(n * .1)] <= mid * .15, aim = Math.max(FULL, Math.min((learn(s), screen) || 34, 34)); gaps = []; sum = 0;
      if (before && now >= cost * .85) { if (even && mid <= 40 && ratio > LEAST) { ratio = Math.max(LEAST, ratio * .75); return "ratio"; } ratio = before; before = 0; settled = true; return mid > 80 ? "stop" : "ratio"; }
      before = 0;
      if (mid <= aim * 1.25 && high <= aim * 1.7) { doubt = false; return ""; }
      if (settled || ratio <= LEAST) return mid > 80 ? "stop" : "";
      // A little slow must be so twice: half a second in which the screen changed its rate is not the drawing's doing.
      if (mid <= 40 && high <= 60 && !doubt) { doubt = true; return ""; }
      cost = now; before = ratio; ratio = Math.max(LEAST, ratio * .75); doubt = false; return "ratio";
    },
  };
};`;
