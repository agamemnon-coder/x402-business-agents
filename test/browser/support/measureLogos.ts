// What test/browser/pilot-tour.check.ts and site-logos.check.ts measure in a page: every logo (a picture) keeps its own
// shape and can be read, every payment card is a card's shape (1.586), at most 420 px wide, and shows four digits at most.
export interface Measured { out: string[]; logos: number; cards: number; over: number }

/** What is measured on a screen, in the page (its own frames too). */
export const MEASURE = `(() => {
  const out = [], seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility(); };
  let logos = 0, cards = 0;
  for (const i of document.images) {
    if (!seen(i) || !i.naturalWidth || i.matches(".dk-qri, .qr")) continue;
    logos++;
    const s = getComputedStyle(i), r = i.getBoundingClientRect(), n = i.naturalWidth / i.naturalHeight;
    const w = i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), h = i.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
    const fits = s.objectFit === "contain" || s.objectFit === "scale-down" || s.objectFit === "none";
    if (!fits && Math.abs(w / h / n - 1) > .03) out.push("squashed: " + (i.alt || i.className || i.src.slice(0, 60)) + " " + Math.round(w) + "x" + Math.round(h) + ", its own shape is " + n.toFixed(2));
    const drawn = fits ? Math.min(h, w / n) : h;
    if (drawn < 8) out.push("too small to read: " + (i.alt || i.className) + " is " + drawn.toFixed(1) + " px high");
  }
  for (const v of document.querySelectorAll('svg[preserveAspectRatio="none"][role="img"], svg[preserveAspectRatio="none"][class*="logo"]')) {
    const b = v.viewBox.baseVal, r = v.getBoundingClientRect();
    if (!seen(v) || !b || !b.height || !/logo|mark/i.test(v.getAttribute("class") + " " + v.getAttribute("aria-label"))) continue;
    logos++;
    if (Math.abs(r.width / r.height / (b.width / b.height) - 1) > .03) out.push("squashed: " + v.getAttribute("class"));
  }
  for (const k of document.querySelectorAll(".acard, .pcbk, .nocard")) {
    if (!seen(k)) continue;
    cards++;
    const w = k.offsetWidth, h = k.offsetHeight;
    if (Math.abs(w / h - 1.586) > .02) out.push("a card of " + w + "x" + h + " is not 1.586");
    if (w > 421) out.push("a card " + w + " px wide");
    if (/\\d{5,}|(\\d{4}[ \\u00a0]){2,}/.test(k.textContent)) out.push("a card shows more than four digits");
  }
  return { out, logos, cards, over: document.documentElement.scrollWidth - innerWidth };
})()`;
