// The site's moving ground, one module any page mounts. Since 11 Dec 2026 (the owner: "take this format over") it is
// the network over a dotted Earth (src/ui/netGlobe.ts); it was three silk ribbons of points in WebGL (21 Nov, git keeps it).
//
// waveScript(o) is the script for one canvas (put it in the page's own script, under its CSP hash or nonce):
//   selector   the canvas
//   intensity  brightness, as a share of the default; default 1
//   placement  "hero": the Earth large at the right; "page": fainter, behind a whole page
//   density    kept for the callers; the network sets its own
// WAVE_CANVAS_CSS gives a page-wide canvas (class "pw-wave") fixed behind the page's content.

import { netScript } from "./netGlobe.js";

export interface WaveOptions { selector: string; density?: number; intensity?: number; placement?: "hero" | "page" }

export const WAVE_CANVAS_HTML = `<canvas class="pw-wave" aria-hidden="true"></canvas>`;
export const WAVE_CANVAS_CSS = `
canvas.pw-wave { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 0; pointer-events: none; opacity: .85;
  -webkit-mask-image: linear-gradient(180deg, #000 0%, rgba(0,0,0,.55) 55%, rgba(0,0,0,.25) 100%); mask-image: linear-gradient(180deg, #000 0%, rgba(0,0,0,.55) 55%, rgba(0,0,0,.25) 100%); }
@media print { canvas.pw-wave { display: none; } }
`;

/** 11 Dec 2026 (Max: "I don't want to see this any more"): every page that mounted the wave now gets the network over a
 * dotted Earth (src/ui/netGlobe.ts); the silk wave's WebGL code is gone (git history keeps it). */
export const waveScript = (o: WaveOptions): string => netScript({ selector: o.selector, placement: o.placement === "page" ? "page" : "hero", ...(o.intensity === undefined ? {} : { intensity: o.intensity }) });
