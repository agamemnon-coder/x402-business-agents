// Purser OS Workstation: the laptop panel at its fastest rate and a sharp scale (roadmap 38 and 39), planned as a pure
// function over Mutter's own answer (org.gnome.Mutter.DisplayConfig GetCurrentState, GNOME 49) so it can be tested
// without a screen. extension.js applies the plan with ApplyMonitorsConfig (method 2, persistent: Mutter keeps it in
// ~/.config/monitors.xml) once on the first login, and again only when the owner picks "Sharp screen and highest
// refresh". It plans nothing, and changes nothing, unless all of these hold:
//   - Mutter says configuration may be applied (ApplyMonitorsConfigAllowed);
//   - exactly one logical monitor, showing exactly one monitor, and that monitor is built in (the laptop panel):
//     with an external screen, a mirror or a dock attached, the owner's own arrangement is left alone;
//   - the new mode is one Mutter listed for the panel, at the resolution it runs now, not interlaced, with the same
//     refresh-rate mode (fixed or variable) as now; the new scale is one Mutter lists as supported for that mode.

const BUILTIN = /^(eDP|LVDS|DSI)-/;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * @param state GetCurrentState's answer, unpacked: [serial, monitors, logicalMonitors, properties].
 * @param opts  { scale: the wanted scale on a HiDPI panel (1.75 or 2), hidpiWidth: the width from which a panel is HiDPI }
 * @returns null (not safe: leave the screen alone), or { change, serial, logical, connector, mode, refresh, scale, from };
 *          change is false when the panel already runs its fastest rate at the wanted scale.
 */
export function planDisplay(state, opts = {}) {
  if (!Array.isArray(state) || state.length < 4) return null;
  const [serial, monitors, logical, props] = state;
  if (!Number.isInteger(serial) || !Array.isArray(monitors) || !Array.isArray(logical)) return null;
  if (logical.length !== 1) return null;
  const [x, y, curScale, transform, , specs] = logical[0] ?? [];
  if (!Array.isArray(specs) || specs.length !== 1 || !Array.isArray(specs[0])) return null;
  const connector = specs[0][0];
  if (typeof connector !== "string") return null;
  const mon = monitors.find((m) => Array.isArray(m) && Array.isArray(m[0]) && m[0][0] === connector);
  if (!mon) return null;
  const monProps = mon[2] && typeof mon[2] === "object" ? mon[2] : {};
  if (monProps["is-builtin"] !== true && !BUILTIN.test(connector)) return null;
  const modes = (Array.isArray(mon[1]) ? mon[1] : [])
    .filter((m) => Array.isArray(m) && typeof m[0] === "string" && num(m[1]) && num(m[2]) && num(m[3]))
    .map(([id, w, h, refresh, preferred, scales, p]) => ({ id, w, h, refresh, preferred: num(preferred), scales: Array.isArray(scales) ? scales.filter((s) => num(s) && s > 0) : [], props: p && typeof p === "object" ? p : {} }));
  const cur = modes.find((m) => m.props["is-current"] === true);
  if (!cur || num(curScale) === null) return null;
  const rateMode = (m) => (m.props["refresh-rate-mode"] === "variable" ? "variable" : "fixed");
  const best = modes
    .filter((m) => m.w === cur.w && m.h === cur.h && m.props["is-interlaced"] !== true && rateMode(m) === rateMode(cur))
    .reduce((a, b) => (b.refresh > a.refresh + 0.01 ? b : a), cur);
  const physical = props && typeof props === "object" && props["layout-mode"] === 2;
  const want = num(opts.scale) ?? 1.75;
  const hidpi = best.w >= (num(opts.hidpiWidth) ?? 2560);
  let scale = curScale;
  if (hidpi) {
    const allowed = best.scales.filter((s) => !physical || Number.isInteger(s));
    if (allowed.length) scale = allowed.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  } else if (!best.scales.some((s) => Math.abs(s - curScale) < 0.001) && best.scales.length) {
    scale = best.preferred ?? best.scales[0];
  }
  return {
    change: best.id !== cur.id || Math.abs(scale - curScale) >= 0.001,
    serial,
    connector,
    mode: best.id,
    refresh: Math.round(best.refresh * 100) / 100,
    scale,
    from: { mode: cur.id, refresh: Math.round(cur.refresh * 100) / 100, scale: curScale },
    // ApplyMonitorsConfig's logical monitors: a(iiduba(ssa{sv})); the panel stays primary at its place.
    logical: [[Number.isInteger(x) ? x : 0, Number.isInteger(y) ? y : 0, scale, Number.isInteger(transform) ? transform : 0, true, [[connector, best.id, {}]]]],
  };
}
