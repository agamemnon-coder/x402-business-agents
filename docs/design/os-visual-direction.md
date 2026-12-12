# Purser OS: visual direction (next step, after the pilot)

The owner's reference, 12 December 2026: screenshots of "instrument panel" style work seen on TikTok. Not to be
copied: the direction only, in Purser's own identity (navy, cyan to violet, the feather), with Purser's own data.

## What it should feel like

- **An instrument, not an app.** Dense, calm, precise: every pixel a reading. No cards or boxes; hairlines, ticks and
  small-caps monospace labels carry the structure.
- **Readout rows along the top.** Six to eight live figures in a row, each a tiny label over a monospace value
  (e.g. PAYMENTS TODAY · HELD · SIGNED · PQ LEGS · CHAIN HEAD · SYNC MS), separated by hairlines.
- **One hero object in the middle, made of thousands of lines.** A wireframe form (the globe, or the payment flow as a
  twisted ribbon) drawn from fine strands in cyan with amber accents, slowly turning; small orbit rings with markers.
- **Side instrument panels.** Right edge: small labelled plots stacked (curvature, torsion, a heat grid of values in
  amber cells, a displacement field of tiny vectors). Each a real Purser measure: approval latency, holds by reason,
  the audit chain's growth, the PQ readiness ring, the money SLIs.
- **A bottom band of mini panels.** Four to five strips: principal modes as crossing curves, layer history as stacked
  waves, a transformation log (step · value · VALID), a stream of events.
- **A pipeline stepper at the top.** Numbered stages with dots on a line (1 INVOICE · 2 AGENTS · 3 CHECKS · 4 CFO ·
  5 BANK), the current stage filled, the rest open circles.
- **Radial and tree diagrams for decisions.** A proposal's checks as a fan/tree from the invoice at the root (HOOK →
  PROOF → PAYOFF in the reference; for Purser: invoice → checks → hold or propose → signature → payout), each leaf a
  small labelled box, the failing branch in red.
- **A light "technical drawing" variant.** White paper, black hairlines, grey hatching, one accent colour (orange) for
  live items; the same layout as the dark one.
- **Motion:** slow and continuous (rotation, strands drifting, values ticking), never flashy; all of it off under
  prefers-reduced-motion.

## Where it goes

- Purser OS desk (appliance/workstation): the Brain view, the Status panel, the boot screen.
- Purser Cloud console: the Security and Post-quantum pages, the pilot's progress page.
- The next release picture and promo video.

## Rules that stay

- Every figure on screen from a record or a live reading; nothing invented, test money labelled.
- Contrast and font sizes still pass the console's accessibility checks; reduced motion respected.
