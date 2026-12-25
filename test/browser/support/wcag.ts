// What test/browser/wcag-aa.check.ts measures in a page. Strings run in the page as they are: the runner's transform would
// put helpers around a function that the page does not have.
import type { Page } from "playwright";

const NAME = `const nameOf = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\\s+/).join(".") : "") + " '" + (e.getAttribute("aria-label") || e.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 30) + "'";`;
/** Colours as [r, g, b, a], drawn on a canvas so that every notation is read; the fill behind an element; WCAG's ratio. */
const COLOR = `const cv = document.createElement("canvas"); cv.width = cv.height = 1; const cx = cv.getContext("2d", { willReadFrequently: true });
const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat(1);
const behind = (e) => { const l = []; for (let x = e; x; x = x.parentElement) { const c = rgba(getComputedStyle(x).backgroundColor); if (c[3]) l.push(c); if (c[3] > .99) break; } let c = rgba("canvas"); while (l.length) c = over(l.pop(), c); return c; };
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };`;

/** What makes the page scroll sideways. */
export const OVER = `(() => { ${NAME} const d = document.documentElement; if (d.scrollWidth <= innerWidth) return [];
  return ["the page is " + d.scrollWidth + " px wide", ...[...document.body.querySelectorAll("*")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1 && ![...e.children].some((c) => c.getBoundingClientRect().right > innerWidth + 1)).map(nameOf)]; })()`;
/** Text that is cut off: wider or taller than a box that hides the rest. */
export const CUT = `(() => { ${NAME} return [...document.querySelectorAll("body *")].filter((e) => { if (e.closest(".vh,.sr,.skip,svg,[aria-hidden=true],[hidden],[inert]") || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) return false;
  const r = document.createRange(), own = [...e.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()); const bs = own.map((n) => { r.selectNodeContents(n); return r.getBoundingClientRect(); }), t = { left: Math.min(...bs.map((b) => b.left)), right: Math.max(...bs.map((b) => b.right)), bottom: Math.max(...bs.map((b) => b.bottom)) }; if (t.right - t.left < 2) return false;
  for (let x = e; x && x !== document.body; x = x.parentElement) { const s = getComputedStyle(x), b = x.getBoundingClientRect(); if (b.width <= 2) return false; if (["hidden", "clip"].includes(s.overflowX) && (t.right > b.right + 3 || t.left < b.left - 3)) return true; if (["hidden", "clip"].includes(s.overflowY) && t.bottom > b.bottom + 6) return true; if (s.position === "fixed" || ["auto", "scroll"].includes(s.overflowX) || ["auto", "scroll"].includes(s.overflowY)) return false; }
  return false; }).map(nameOf); })()`;
/** Targets under 24 px with another target inside their 24 px circle (2.5.8); a link inside a sentence is excepted. */
export const SMALL = `(() => { ${NAME} const T = [...document.querySelectorAll("a[href],button,input,select,textarea,summary,[role=button],[role=tab],[role=switch]")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest(".vh,.sr,.skip,[aria-hidden=true],[inert]")), R = T.map((e) => e.getBoundingClientRect()), lab = (e) => e.labels && [...e.labels].some((l) => l.getBoundingClientRect().height >= 24);
  return T.filter((e, i) => { const r = R[i]; if (!r.width || r.width >= 24 && r.height >= 24 || lab(e)) return false; if (e.tagName === "A" && getComputedStyle(e).display === "inline" && [...e.parentElement.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) return false; const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return T.some((o, j) => { if (o === e || o.contains(e) || e.contains(o) || !R[j].width) return false; const q = R[j]; return Math.hypot(Math.max(q.x - x, 0, x - q.right), Math.max(q.y - y, 0, y - q.bottom)) < 12; }); }).map(nameOf); })()`;
/** Fields whose edge and fill are both under 3:1 against what is behind them. */
export const EDGES = `(() => { ${NAME} ${COLOR} return [...document.querySelectorAll("input:not([type=hidden]):not([type=file]):not([type=radio]):not([type=checkbox]):not([type=range]),select,textarea")].filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest(".vh,.sr,[aria-hidden=true],[inert]") && !e.disabled && e.getBoundingClientRect().width > 2).map((e) => {
  const s = getComputedStyle(e), out = behind(e.parentElement), inn = behind(e); const sides = ["Top", "Right", "Bottom", "Left"].filter((k) => parseFloat(s["border" + k + "Width"]) >= 1 && s["border" + k + "Style"] !== "none").map((k) => ratio(over(rgba(s["border" + k + "Color"]), inn), out));
  let best = Math.max(ratio(inn, out), ...sides, 1); for (let x = e.parentElement, i = 0; best < 3 && x && i < 2; x = x.parentElement, i++) { const p = getComputedStyle(x), u = behind(x.parentElement || x); if (x.getBoundingClientRect().height < 90 && parseFloat(p.borderTopWidth) >= 1 && p.borderTopStyle !== "none") best = Math.max(best, ratio(over(rgba(p.borderTopColor), behind(x)), u)); }
  return best < 3 ? nameOf(e) + " " + best.toFixed(2) + ":1" : ""; }).filter(Boolean); })()`;
/** A document's drawing pressed lower than it is, so that a part of it is out of reach of the keyboard. */
export const PRESSED = `[...document.querySelectorAll("iframe.pdfframe")].filter((f) => f.offsetHeight + 1 < parseFloat(f.style.height)).map((f) => f.title + ": " + f.offsetHeight + " of " + f.style.height)`;
/** Every text twice as large, as a browser's "zoom text only" draws it. */
export const DOUBLE_TEXT = `(() => { const all = [...document.querySelectorAll("body *")].filter((e) => !e.closest("svg")), s = all.map((e) => [parseFloat(getComputedStyle(e).fontSize), getComputedStyle(e).lineHeight]); all.forEach((e, i) => { e.style.setProperty("font-size", s[i][0] * 2 + "px", "important"); if (s[i][1] !== "normal") e.style.setProperty("line-height", String(parseFloat(s[i][1]) / s[i][0]), "important"); }); })()`;

/** The stop that has the focus: its place, whether it is seen, and the ring or change that shows the focus. */
const STOP = `(() => { ${NAME} ${COLOR} const e = document.activeElement; if (!e || e === document.body || e === document.documentElement) return null; const r = e.getBoundingClientRect(), id = e.__wcag = e.__wcag || "n" + (window.__wcagN = (window.__wcagN || 0) + 1);
  const pts = [[.5,.5],[.05,.1],[.95,.1],[.05,.9],[.95,.9],[.5,.1],[.5,.9]].map(([x,y]) => [r.x + r.width * x, r.y + r.height * y]).filter(([x,y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
  const seen = pts.some(([x,y]) => { const t = document.elementFromPoint(x, y); return t && (e === t || e.contains(t) || t.contains(e) || (e.labels && [...e.labels].some((l) => l.contains(t)))); });
  // The ring may be drawn on the control, on its label or on a box around it.
  const near = [e, ...(e.labels || []), e.parentElement, e.parentElement && e.parentElement.parentElement, e.nextElementSibling].filter(Boolean); let best = 0;
  for (const x of near) { const s = getComputedStyle(x), out = behind(x.parentElement || x), inn = behind(x);
    if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1) best = Math.max(best, s.outlineStyle === "auto" ? 21 : ratio(over(rgba(s.outlineColor), out), parseFloat(s.outlineOffset) < 0 ? inn : out)); }
  const look = near.map((x) => { const s = getComputedStyle(x); return [s.boxShadow, s.borderColor, s.backgroundColor, s.textDecorationLine, s.outlineStyle].join(";"); });
  const pos = getComputedStyle(e).position; let fixed = false; for (let x = e; x; x = x.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(x).position)) fixed = true;
  return { id, name: nameOf(e), seen, ring: best, look, area: e.closest("header,nav,main,footer,dialog,[popover]")?.tagName + (fixed ? "*" : ""), x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height, pos }; })()`;
interface Stop { id: string; name: string; seen: boolean; ring: number; look: string[]; area: string; x: number; y: number; w: number; h: number }

/** Every control that takes the focus, in the order Tab gives it, and what is wrong with it. */
export async function walk(p: Page): Promise<{ stops: number; bad: string[] }> {
  // Once down the page and back: some parts start only when they come into view.
  await p.evaluate("new Promise((r) => { let y = 0; const t = setInterval(() => { scrollTo(0, y += innerHeight); if (y > document.documentElement.scrollHeight) { clearInterval(t); r(); } }, 40); })");
  // And until what started has its size (an invoice is drawn once it is seen).
  await p.evaluate("new Promise((r) => { let h = 0, same = 0; const t = setInterval(() => { const n = document.documentElement.scrollHeight; same = n === h ? same + 1 : 0; h = n; if (same > 15 && ![...document.querySelectorAll('iframe')].some((f) => f.offsetHeight === 1)) { clearInterval(t); r(); } }, 60); setTimeout(() => { clearInterval(t); r(); }, 9000); })");
  // From the very top, also when the page put the focus somewhere itself.
  await p.evaluate(`(() => { const t = document.createElement("span"); t.tabIndex = -1; t.style.outline = "none"; (document.querySelector("dialog:modal,[popover]:popover-open") || document.body).prepend(t); t.focus(); scrollTo(0, 0); })()`);
  const bad: string[] = [], seen = new Map<string, Stop>(); let last: Stop | null = null, left = false;
  for (let i = 0; i < 400; i++) {
    await p.keyboard.press("Tab");
    // Two frames, as any person takes: what comes or goes with the scrolling has done so.
    await p.evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))))");
    const s = await p.evaluate(STOP) as Stop | null;
    if (!s) { left = true; break; }
    // A date field is one control with a stop for the day, the month, the year and its calendar.
    if (last?.id === s.id) continue;
    if (seen.has(s.id)) { left = seen.keys().next().value === s.id || (await p.evaluate(`!!document.querySelector("dialog:modal,[popover]:popover-open,[inert]")`) as boolean); if (!left) bad.push(`caught at ${s.name}`); break; }
    seen.set(s.id, s);
    if (!s.seen) bad.push(`behind something: ${s.name}`);
    // No ring at 3:1: then the look has to change when the focus leaves.
    if (s.ring < 3) {
      const now = s.look.join("|"), later = await p.evaluate(`(() => { const e = document.activeElement; e.blur(); const near = [e, ...(e.labels || []), e.parentElement, e.parentElement && e.parentElement.parentElement, e.nextElementSibling].filter(Boolean); const l = near.map((x) => { const s = getComputedStyle(x); return [s.boxShadow, s.borderColor, s.backgroundColor, s.textDecorationLine, s.outlineStyle].join(";"); }).join("|"); e.focus({ preventScroll: true }); return l; })()`) as string;
      if (now === later || s.ring > 0) bad.push(`focus not seen (${s.ring.toFixed(1)}:1): ${s.name}`);
    }
    if (last && s.area === last.area && !s.area.endsWith("*") && s.y + s.h < last.y - 400 && s.x < last.x + last.w) bad.push(`out of order: ${last.name} then ${s.name}`);
    last = s;
  }
  if (!left && !bad.some((b) => b.startsWith("caught"))) bad.push("Tab does not come out");
  // What can be pressed but is never reached with Tab: a set of radios or tabs is one stop, its arrows do the rest. A phone's
  // signing bar (.signbar) is the payment card's own button again, there only while that card is out of sight.
  const missed = await p.evaluate(`(() => { ${NAME} const modal = document.querySelector("dialog:modal,[popover]:popover-open"); return [...(modal || document).querySelectorAll("a[href],button,input,select,textarea,summary")].filter((e) => !e.__wcag && !e.disabled && e.type !== "radio" && e.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true }) && e.getBoundingClientRect().width > 0 && !e.closest("[inert],[aria-hidden=true],[role=tablist],[role=radiogroup],[role=listbox],[role=menu],.signbar")).map(nameOf); })()`) as string[];
  bad.push(...missed.map((m) => `never reached: ${m}`));
  return { stops: seen.size, bad };
}
