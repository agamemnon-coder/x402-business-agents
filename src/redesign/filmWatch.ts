// /watch: the demo, as a product page (the owner, 12 Nov: "the watch page needs an upgrade, heavily"). A dark,
// cinematic hero with the poster (a real frame of Purser's film: Home's hero, src/film/stills/) and its play button; the
// honest labels; a strip of runs, each linking its own record; the other published video; and the next step, try it
// yourself. Calm and short.
// 30 Nov (buyer review, on the live site): the page said "The film · 4:43", "Film coming" and "Metal" while Home, the
// README and /proof link the published demo (3:15, YouTube). It now plays that same demo (src/config/brand.ts DEMO_URL),
// says its length, and names Alta (formerly Metal). The longer walkthrough (src/film/cuts.ts, about 4:43) is not
// published, so its chapters and transcript are no longer shown here; filmFacts() keeps them for when it is.
// The site cannot serve the video itself (a Worker answers with at most a few MB), so the player is youtube-nocookie.com's,
// loaded only on click (the page's CSP allows that frame and its one script, nothing more).
// Motion (the poster's slow drift, the play button's pulse) stops under prefers-reduced-motion (src/redesign/ui.ts).

import { DEMO_URL, PROMO_LINK, PROMO_URL } from "../config/brand.js";
import { filmId } from "../config/film.js";
import { WALKTHROUGH, chapters, narration, resolveCut, total, type Placed } from "../film/cuts.js";
import { ALTA, LABELS, runsSeen, type RunShown } from "../film/key.js";
import { filmStills, stillAsset } from "../film/stills.js";
import { esc, icon, page, TRY_URL } from "./ui.js";

const EMBED = "https://www.youtube-nocookie.com";

/** The published demo /watch plays: the video Home, the README and /proof link (DEMO_URL), and its length. */
export const WATCH_VIDEO = { id: /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(DEMO_URL)![1]!, url: DEMO_URL, length: "3:15" } as const;

const CSS = `.film { padding: 0 0 48px; }
.film .wrap { max-width: 1160px; }
/* The hero is dark in both themes: a cinema, not a card. */
.hero { background: radial-gradient(90% 70% at 70% 0%, #1a263a 0%, #0a0c11 60%); color: #eef1f6; padding: 34px 0 30px; border-bottom: 1px solid #1d2230; }
.hero .eyebrow { color: #a0c4ff; margin: 0 0 8px; }
.hero h1 { font-size: clamp(30px, 4vw, 52px); font-weight: 780; letter-spacing: -.035em; margin: 0 0 20px; max-width: 18em; }
.player { position: relative; aspect-ratio: 16 / 9; border-radius: 22px; overflow: hidden; background: #0a0c11; box-shadow: 0 30px 80px -30px rgba(0,0,0,.8), 0 0 0 1px rgba(255,255,255,.07); isolation: isolate; }
.player iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.poster { position: absolute; inset: 0; display: block; padding: 0; border: 0; margin: 0; width: 100%; color: #eef1f6; text-decoration: none; background: #0a0c11; cursor: default; text-align: left; font: inherit; }
button.poster, a.poster { cursor: pointer; }
.poster img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .55; transform-origin: 60% 40%; animation: drift 26s ease-in-out infinite alternate; }
.poster::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(10,12,17,.15) 0%, rgba(10,12,17,.35) 45%, rgba(10,12,17,.92) 100%); }
@keyframes drift { from { transform: scale(1.02); } to { transform: scale(1.09) translate(-1.5%, -1%); } }
.poster .over { position: absolute; z-index: 1; right: clamp(12px, 3vw, 36px); bottom: clamp(12px, 3vw, 32px); }
.pb { position: absolute; z-index: 1; left: 50%; top: 50%; width: clamp(64px, 9vw, 104px); height: clamp(64px, 9vw, 104px); transform: translate(-50%, -50%); border-radius: 50%; background: #eef1f6; color: #0a0c11; display: grid; place-items: center; box-shadow: 0 10px 40px rgba(0,0,0,.5); transition: transform .25s ease; }
.pb .i { width: 40%; height: 40%; margin-left: 6%; }
.pb::before { content: ""; position: absolute; inset: 0; border-radius: 50%; border: 2px solid rgba(238,241,246,.6); animation: ping 2.4s cubic-bezier(.2,.6,.3,1) infinite; }
@keyframes ping { from { transform: scale(1); opacity: .9; } to { transform: scale(1.65); opacity: 0; } }
button.poster:hover .pb, button.poster:focus-visible .pb { transform: translate(-50%, -50%) scale(1.06); }
.len { font: 650 15px/1 Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums; padding: 8px 12px; border-radius: 999px; background: rgba(10,12,17,.6); white-space: nowrap; }
ul.labels { list-style: none; display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 0; padding: 0; }
ul.labels li { font: 600 13.5px/1 Inter, system-ui, sans-serif; color: #c3c9d6; padding: 8px 12px; border-radius: 999px; border: 1px solid #2c3242; background: rgba(18,21,29,.7); }
/* The runs behind it, each with its record. */
ul.runs { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); }
ul.runs a { display: grid; gap: 6px; height: 100%; padding: 16px 16px 14px; border-radius: 16px; background: var(--surface); border: 1px solid var(--border); text-decoration: none; color: var(--text); transition: border-color .2s ease, transform .2s ease; }
ul.runs a:hover, ul.runs a:focus-visible { border-color: var(--accent); transform: translateY(-2px); }
ul.runs .rl { display: flex; align-items: center; gap: 8px; font: 700 14px/1 Inter, system-ui, sans-serif; }
ul.runs .rl .i { color: var(--ok); }
ul.runs .rl time { margin-left: auto; font-weight: 600; color: var(--faint); font-size: 13.5px; }
ul.runs span.tx { font-size: 15px; color: var(--muted); line-height: 1.45; }
ul.runs span.go { font: 650 13.5px/1 Inter, system-ui, sans-serif; color: var(--accent); margin-top: auto; padding-top: 4px; }
.sec { margin-top: 30px; }
.sec h2 { font-size: 15px; font-weight: 750; letter-spacing: .04em; color: var(--faint); text-transform: uppercase; margin: 0 0 12px; }
.hero .about { color: #c3c9d6; font-size: 16px; line-height: 1.5; margin: 14px 0 0; max-width: 60em; }
.hero .about a { color: #a0c4ff; }
.fnext { margin: 26px 0 0; }
@media (max-width: 640px) {
  .hero { padding: 24px 0 22px; } .len { font-size: 13.5px; padding: 8px 11px; }
  /* On a phone the labels and the runs are rails too: one row each, swiped, so the page stays short. Each is its own
     scroller and the containing block of what it holds (position: relative), so the cards' visually hidden "(opens in
     a new tab)", absolutely positioned, is clipped with them and never widens the page (site audit, 2 Dec). */
  ul.labels, ul.runs { position: relative; max-width: none; margin-left: calc(-1 * var(--gut)); margin-right: calc(-1 * var(--gut)); padding: 0 var(--gut) 8px; display: grid; grid-auto-flow: column; overflow-x: auto; scroll-snap-type: x mandatory; scroll-padding: 0 var(--gut); scrollbar-width: none; }
  ul.labels { grid-auto-columns: max-content; } ul.runs { grid-template-columns: none; grid-auto-columns: 82%; }
  ul.labels li, ul.runs li { scroll-snap-align: start; }
}`;

const JS = `(function () {
  var box = document.getElementById("player"), id = box.getAttribute("data-id");
  function play(t) {
    var f = document.createElement("iframe");
    f.src = "${EMBED}/embed/" + id + "?autoplay=1&rel=0&start=" + Math.max(0, t | 0);
    f.title = "Purser: the demo"; f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen"; f.setAttribute("allowfullscreen", "");
    box.textContent = ""; box.appendChild(f);
  }
  document.getElementById("play").addEventListener("click", function () { play(0); });
})();`;

/** A chapter's thumbnail: its first shot's still (the first of its shots that has one), or a tile for the owner's footage. */
export interface ChapterCard { at: number; title: string; still: string | null; tile: { icon: string; label: string } | null }

/** The film's facts for the page: its length, chapters with their thumbnails, and transcript, as it is cut today. */
export function filmFacts(placed: Placed[] = resolveCut(WALKTHROUGH), stills: Record<string, unknown> = filmStills()) {
  const lines = narration(placed);
  const rows = placed.filter((p) => p.row.words).map((p) => ({ at: Math.round(lines.find((l) => l.row === p.row.id)!.at), who: p.row.kind === "cam" ? "Max" : "Voice-over", text: p.row.words }));
  const cards: ChapterCard[] = chapters(placed).map((c) => {
    const first = placed.find((p) => Math.round(p.start) === c.at && p.row.chapter === c.title)!.segs[0]!;
    const still = (first.shot ?? []).map((s) => stillAsset(`${s}.webp`)).find((a) => a in stills) ?? null;
    const tile = still ? null : first.own?.startsWith("P") ? { icon: "scan-face", label: "On the phone" } : first.own ? { icon: "play", label: "Max on camera" } : { icon: "sparkles", label: "Coming" };
    return { ...c, still, tile };
  });
  return { seconds: total(placed), chapters: cards, rows, poster: stillAsset("poster.webp") in stills ? stillAsset("poster.webp") : null };
}

/** /watch. `id`: the YouTube id to play (default: the published demo); null or invalid: the poster links to the demo. */
export function filmWatchPage(o: { id?: string | null; runs?: RunShown[] } = {}): string {
  const id = o.id === undefined ? WATCH_VIDEO.id : o.id === null ? null : filmId(o.id);
  const f = filmFacts();
  // "Alta (formerly Metal)" on the first Alta card only, "Alta" after it: the former name once per page, the first time
  // (test/formerly.test.ts; 30 Nov, the merge of the buyer-review fixes).
  const runs = (o.runs ?? runsSeen()).map((r, i, all) => (r.rail === ALTA && all.findIndex((x) => x.rail === ALTA) < i ? { ...r, rail: "Alta" } : r));
  const len = WATCH_VIDEO.length;
  const img = f.poster ? `<img src="assets/${f.poster}" alt="" width="1600" height="900" fetchpriority="high">` : "";
  const over = (right: string) => `<span class="over">${right}</span>`;
  const poster = id
    ? `<button class="poster" id="play" type="button" aria-label="Play the demo (${len})">${img}<span class="pb">${icon("play", 40)}</span>${over(`<span class="len">${len}</span>`)}</button><noscript><a class="poster" href="https://youtu.be/${id}">${img}${over(`<span class="len">Watch on YouTube ↗</span>`)}</a></noscript>`
    : `<a class="poster" href="${esc(WATCH_VIDEO.url)}" target="_blank" rel="noopener" aria-label="Watch the demo on YouTube (${len}, opens in a new tab)">${img}${over(`<span class="len">Watch on YouTube ↗</span>`)}</a>`;
  const body = `<main class="film">
<section class="hero"><div class="wrap">
  <p class="eyebrow">The demo · ${len}</p>
  <h1>Purser, the demo in ${len}</h1>
  <div class="player" id="player"${id ? ` data-id="${id}"` : ""}>${poster}</div>
  <ul class="labels" aria-label="What is real and what is simulated">${LABELS.map((l) => `<li>${esc(l.text)}</li>`).join("")}</ul>
  <p class="about">The video in the hackathon submission, the same one Home, /proof and the README link. Also on YouTube: <a href="${esc(PROMO_URL)}" target="_blank" rel="noopener">${esc(PROMO_LINK)}&nbsp;↗</a>.</p>
</div></section>
<div class="wrap">
  <section class="sec" aria-labelledby="h-runs"><h2 id="h-runs">The runs behind it, each with its record</h2><ul class="runs">${runs.map((r) => `<li><a href="${esc(r.href)}" target="_blank" rel="noopener"><span class="rl">${icon("circle-check", 16)}${esc(r.rail)}<time>${esc(r.day)}</time></span><span class="tx">${esc(r.text)}</span><span class="go">The record ↗<span class="vh"> (GitHub, opens in a new tab)</span></span></a></li>`).join("")}</ul></section>
  <p class="fnext"><a class="btn primary nextstep" href="${TRY_URL}" data-next="try">${icon("scan-face", 18)}Now try it yourself</a></p>
</div>
</main>`;
  return page({
    title: "The demo", description: `Purser in ${len}: AI agents pay company bills only within limits the CFO signs with Face ID. The demo, and the runs behind it with their records.`,
    tab: "watch", css: CSS, body, ...(id ? { js: JS, stage: false } : {}),
    source: "Source: the demo on YouTube (src/config/brand.ts DEMO_URL) and the run records each entry links (src/film/key.ts).",
  });
}

/** The page's CSP: no script and no frame without a film; with one, its script and youtube-nocookie.com's player only. */
export function filmWatchCsp(html: string, hasFilm: boolean, cspFor: (p: string) => string, styleOnly: (p: string) => string): string {
  return hasFilm ? `${cspFor(html)}; frame-src ${EMBED}` : styleOnly(html);
}
