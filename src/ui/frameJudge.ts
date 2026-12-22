/**
 * One judge of speed for everything that moves on Home (22 Dec 2026): the seal, the note, the scenes and the globe. It
 * looks at the gaps between thirty frames and at the middle one, never at a single late frame. A phone that saves power
 * shows a steady 30 frames a second (a gap of 33 ms) and is left as it is; before, that alone made the globe soft for good.
 *
 * Slow, or uneven: a step less sharp. The next thirty frames show whether that helped; if not, the pixels were not the
 * cause and the sharpness comes back for good. A sharp screen never goes under 1.5 pixels to a CSS pixel. Still far too
 * slow after that, or four gaps of a quarter of a second in a row: stop, and the still drawing stands there.
 *
 * Plain script, printed into each file that needs it (src/ui/sealMotion.ts, src/ui/engravedGlobe.ts); it defines one name.
 */
export const FRAME_JUDGE_JS = `const frameJudge = (sharp) => {
  const MANY = 30, LEAST = sharp >= 2 ? 1.5 : Math.min(1, sharp); let ratio = sharp, gaps = [], late = 0, before = 0, cost = 0, settled = false;
  return {
    ratio: () => ratio,
    /** One gap between two frames, in ms. Answers "ratio" when the sharpness changed, "stop" when this machine cannot follow, else "". */
    see: (ms) => {
      late = ms > 240 ? late + 1 : 0; if (late > 3) return "stop";
      gaps.push(ms); if (gaps.length < MANY) return "";
      const s = gaps.sort((a, b) => a - b), mid = s[MANY / 2], high = s[MANY * .8], now = Math.max(mid, high * .65); gaps = [];
      if (before) { const helped = now < cost * .85, was = before; before = 0; if (!helped) { ratio = was; settled = true; return mid > 80 ? "stop" : "ratio"; } }
      if (mid <= 40 && high <= 60) return "";
      if (settled || ratio <= LEAST) return mid > 80 ? "stop" : "";
      cost = now; before = ratio; ratio = Math.max(LEAST, ratio * .75); return "ratio";
    },
  };
};`;
