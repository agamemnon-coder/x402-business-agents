// /proof's look (12 Dec 2026, the owner: "make the page as sleek as the homepage: liquid/glass design, an icon with thin
// light text, much less text, a clean, calm and tight layout"). Styles only, after every other /proof style: the head's
// pictogram beside a thin heading, every panel one pane of glass (the site's own --glass, --glass-line and --hi tokens,
// so dark and light follow the theme), headings and lines in light weights, tighter spacing. No markup, no figure, no
// record changes here; nothing moves (motion stays where it was, under prefers-reduced-motion).

export const PROOF_GLASS_CSS = `
/* The head: a pictogram on glass, the heading and its line thin. */
.proofp .pxh-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: 14px 18px; }
.proofp .pxh-ic { flex: none; display: grid; place-items: center; width: 56px; height: 56px; border-radius: 16px; color: var(--accent); background: var(--glass); border: 1px solid var(--glass-line); }
/* The site sets every heading at 460 with !important (src/ui/premium.ts); /proof's head and sections go lighter, as Home's hero. */
:root .proofp .pxh h1 { font-weight: 400 !important; letter-spacing: -.045em; margin: 0; }
.proofp .pxh .pwatch { margin: 0; flex-basis: 100%; }
@media (min-width: 900px) { .proofp .pxh .pwatch { margin: 0 0 0 auto; flex-basis: auto; } }
.proofp .pxh .pwatch a { background: var(--glass); border-color: var(--glass-line); color: var(--text); font-weight: 400; }
.proofp .pxh .pwatch a svg { color: var(--accent); }
.proofp .pxh .plead { margin: 14px 0 26px; font-weight: 400; color: var(--muted); }
.proofp .pst-f { font-weight: 400; letter-spacing: -.035em; }
.proofp .pst-l { font-weight: 400; }

/* One pane of glass for every panel. */
.proofp ul.pstats a, .proofp .pstage, .proofp .prisk.card, .proofp .parch, .proofp section.ewall.pq, .proofp .pq-nav a, .proofp details.sumd > summary {
  background: var(--glass); border: 1px solid var(--glass-line);}
.proofp .pq-nav { background: color-mix(in srgb, var(--bg) 78%, transparent); }
.proofp .pq-nav a { font-weight: 400; }
.proofp ul.pstats a, .proofp .prisk.card, .proofp .parch, .proofp section.ewall.pq { border-radius: 22px; }

/* Thin light type: the sections' headings and lines, the stage panel's title. */
.proofp section.ewall.pq { padding: 26px 28px 20px; margin: 0 0 18px; }
.proofp section.pq .pq-h { gap: 14px; }
.proofp section.pq .pq-ic { border-radius: 14px; background: var(--glass); border: 1px solid var(--glass-line); color: var(--accent); }
:root .proofp :is(section.pq h2, .prisk h2, .parch h2, .pstage h3) { font-weight: 400 !important; letter-spacing: -.025em; }
.proofp .parch figcaption b { font-weight: 400; letter-spacing: -.02em; }
.proofp .parch figcaption span { font-weight: 400; }
.proofp section.pq .pq-a { margin: 6px 0 16px; font-weight: 400; font-size: 16px; }
.proofp section.pq .pq-bh h3 { font-weight: 400; font-size: 14px; color: var(--muted); }
.proofp .ps-cap, .proofp .prisk .prisk-s, .proofp section.pq .pq-sup { font-weight: 400; }
.proofp .pq-band .pq-bl { font-weight: 400; font-size: 14px; color: var(--faint); }

@media (max-width: 640px) {
  .proofp .pxh-ic { width: 46px; height: 46px; border-radius: 14px; }
  .proofp section.ewall.pq { padding: 20px 16px 14px; border-radius: 18px; }
}
`;
