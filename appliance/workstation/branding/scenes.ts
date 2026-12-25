// What GNOME draws with Purser's shell (the extension's stylesheet.css by night, stylesheet-light.css by day), as HTML:
// GNOME cannot run where these pictures are made. The colours, corners and sizes are the stylesheets' own; the layout is
// GNOME's (the panel, the lock's clock, GDM's prompt) as near as a page gets. Each picture says "Render" in its corner:
// what the real shell shows is the ThinkPad's to confirm.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lockStatus } from "../rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { pinnedApps } from "../rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";
import { symbolicMark } from "./icons.js";

const ROOTFS = join(import.meta.dirname, "../rootfs");
export type Look = "day" | "night";
const C = {
  night: { panel: "rgba(7,18,29,.92)", line: "rgba(165,184,197,.18)", ink: "#eef4f6", muted: "#a5b8c5", teal: "#3fd0bf", tint: "rgba(63,208,191,.12)", edge: "rgba(63,208,191,.22)", bar: "rgba(11,24,38,.86)", card: "#0b1826", ground: "#07121d", shadow: "rgba(0,0,0,.5)" },
  day: { panel: "rgba(238,243,244,.92)", line: "rgba(70,89,106,.18)", ink: "#0b1c2c", muted: "#46596a", teal: "#00706a", tint: "rgba(0,112,106,.12)", edge: "rgba(0,112,106,.22)", bar: "rgba(255,255,255,.86)", card: "#ffffff", ground: "#eef3f4", shadow: "rgba(11,28,44,.2)" },
} as const;
const MONA = "'Mona Sans',Inter,sans-serif", SHELL = "Inter,sans-serif";
const b64 = (f: string) => readFileSync(f).toString("base64");
const uri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const picture = (name: string) => `<img src="data:image/jpeg;base64,${b64(join(ROOTFS, `usr/share/backgrounds/purser/${name}.jpg`))}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">`;
const face = () => `<style>@font-face{font-family:"Mona Sans";src:url(data:font/woff2;base64,${b64(join(import.meta.dirname, "../../../src/ui/mona-sans.woff2"))}) format("woff2");font-weight:200 900;font-stretch:75% 125%}</style>`;
const tag = (look: Look, what: string) => `<div style="position:absolute;right:18px;bottom:12px;z-index:99;font:500 12px ${SHELL};color:${C[look].muted}">Render: ${what}</div>`;
const mark = (colour: string, px: number) => `<img src="${uri(symbolicMark().replace("#bebebe", colour))}" width="${px}" height="${px}">`;
const sys = (colour: string) => ["M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01", "M3 8h16v8H3zM21 11v2", "M12 3v8M6.4 6.4a8 8 0 1 0 11.2 0"].map((d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round"><path d="${d}"/></svg>`).join("");

/** The top bar; on the lock screen only the system's own icons, on nothing. */
export function topbar(look: Look, locked = false): string {
  const c = C[look];
  return `<div style="position:absolute;left:0;right:0;top:0;height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;${locked ? "" : `background:${c.panel};border-bottom:1px solid ${c.line};`}color:${c.ink};font:600 14px ${SHELL};z-index:20;font-feature-settings:'tnum'">
    <div style="display:flex;align-items:center;gap:8px">${locked ? "" : `${mark(c.ink, 16)}Purser`}</div>
    ${locked ? "" : `<div style="position:absolute;left:50%;transform:translateX(-50%)">Fri 4 Dec  ${look === "day" ? "15:08" : "20:08"}</div>`}
    <div style="display:flex;align-items:center;gap:14px">${locked ? "" : `<span style="display:flex;align-items:center;gap:8px"><span style="width:8px;height:8px;border-radius:4px;background:${c.teal}"></span><span style="font-size:10px;font-weight:700;color:${c.ground};background:${c.ink};border-radius:8px;padding:1px 6px">2</span></span>`}${sys(c.ink)}</div>
  </div>`;
}

/** The Purser bar (the extension's bar.js): the mark, the image's pins, the three status dots. */
export function dock(look: Look): string {
  const c = C[look];
  const favs = (/^favorite-apps=\[([^\]]*)\]/m.exec(readFileSync(join(ROOTFS, "etc/dconf/db/local.d/00-purser"), "utf8"))?.[1] ?? "").match(/'([^']+)'/g)?.map((x) => x.slice(1, -1)) ?? [];
  const tile = (d: string) => {
    let svg: string;
    try { svg = readFileSync(join(ROOTFS, "usr/share/icons/hicolor/scalable/apps", `${d.replace(/\.desktop$/, "")}.svg`), "utf8"); } catch { return ""; }
    const on = d === "os.purser.SecurityCenter.desktop";
    return `<div style="width:52px;height:58px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px"><img src="${uri(svg)}" width="44" height="44"><span style="height:3px;border-radius:2px;width:22px;background:${on ? c.teal : "transparent"}"></span></div>`;
  };
  const sep = `<div style="width:1px;height:28px;background:${c.line};margin:0 4px"></div>`, dot = `<span style="width:10px;height:10px;border-radius:5px;background:${c.teal}"></span>`;
  return `<div style="position:absolute;left:50%;bottom:12px;transform:translateX(-50%);display:flex;gap:6px;align-items:center;padding:6px 10px;border-radius:22px;background:${c.bar};border:1px solid ${c.edge};box-shadow:0 14px 40px ${c.shadow};z-index:15">
    <div style="width:44px;height:44px;border-radius:14px;display:grid;place-items:center;background:${c.tint}">${mark(c.teal, 22)}</div>${sep}<div style="display:flex;gap:4px">${pinnedApps(favs).map(tile).join("")}</div>${sep}<div style="display:flex;gap:8px;padding:0 6px">${dot}${dot}${dot}</div></div>`;
}

/** The desktop with one Purser app open on it (`png` is that app's own page, 1180 x 874). */
export function desktop(look: Look, png: Buffer, title: string): string {
  const c = C[look], w = 1180, h = 920;
  return `${picture(`purser-globe-${look}`)}${topbar(look)}<div style="position:absolute;left:84px;top:104px;width:${w}px;height:${h}px;border-radius:14px;overflow:hidden;box-shadow:0 24px 70px ${c.shadow},0 0 0 1px ${c.line};background:${c.card};z-index:10">
    <div style="height:46px;display:grid;place-items:center;background:${c.card};border-bottom:1px solid ${c.line};position:relative;font:700 14px ${SHELL};color:${c.ink}">${title}<div style="position:absolute;right:14px;top:11px;display:flex;gap:8px">${["–", "▢", "✕"].map((x) => `<span style="width:24px;height:24px;border-radius:12px;background:${c.tint};display:grid;place-items:center;font-size:11px">${x}</span>`).join("")}</div></div>
    <img src="data:image/png;base64,${png.toString("base64")}" style="display:block;width:${w}px;height:${h - 46}px;object-fit:cover;object-position:top left"></div>${dock(look)}${tag(look, "GNOME with Purser's shell")}`;
}

/** The lock screen, night at every hour; its line is state.js lockStatus over a healthy sample. */
export function lock(): string {
  const c = C.night, now = Date.parse("2026-12-04T14:08:00Z");
  const s = lockStatus({ at: new Date(now).toISOString(), guard: { state: "ok", incidents: 0, proposals: 0 }, vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: 2 }, update: { state: "staged", due: true, version: "45.212" }, keys: { rotation_due: false } }, now);
  const line = s.items.map((i) => `<span style="display:flex;align-items:center;gap:7px"><span style="width:7px;height:7px;border-radius:4px;background:${i.level === "ok" ? c.teal : i.level === "bad" ? "#ff7a52" : c.muted}"></span><span style="color:${c.muted}">${i.label}</span><span>${i.value}</span></span>`).join("");
  return `${face()}${picture("purser-login")}${topbar("night", true)}<div style="position:absolute;top:58px;left:0;right:0;display:flex;justify-content:center;gap:22px;font:460 15px ${MONA};color:${c.ink}">${line}</div>
    <div style="position:absolute;left:0;right:0;top:31%;text-align:center;font-family:${MONA};color:${c.ink}"><div style="font-size:117px;font-weight:640;letter-spacing:-.03em;line-height:1;font-feature-settings:'tnum'">14:08</div><div style="font-size:21px;font-weight:460;color:${c.muted};margin-top:14px">Friday 4 December</div><div style="font-size:15px;color:${c.muted};margin-top:64px">Click or press a key to unlock</div></div>${tag("night", "GNOME's lock screen")}`;
}

/** The login (GDM), on the same ground. */
export function login(): string {
  const c = C.night;
  return `${face()}${picture("purser-login")}${topbar("night", true)}<div style="position:absolute;left:50%;top:33%;transform:translateX(-50%);width:360px;text-align:center;font-family:${SHELL};color:${c.ink}"><div style="width:96px;height:96px;margin:0 auto 18px;border-radius:48px;background:#132536;box-shadow:inset 0 0 0 1px #24394d;display:grid;place-items:center">${mark(c.ink, 40)}</div>
    <div style="font-size:20px;font-weight:700">Owner</div><div style="margin-top:22px;height:46px;border-radius:14px;background:rgba(11,24,38,.92);border:1px solid ${c.teal};box-shadow:inset 0 0 0 1px ${c.teal};display:flex;align-items:center;padding:0 16px;color:${c.muted};font-size:15px">Password</div></div>
    <img src="data:image/png;base64,${b64(join(ROOTFS, "usr/share/pixmaps/purser-login-logo.png"))}" style="position:absolute;left:50%;bottom:40px;transform:translateX(-50%);height:52px">${tag("night", "GDM's login")}`;
}
