# The site's motion and look: direction (12 Dec 2026)

The owner showed a screen recording of a landing page with flowing light: "compete on this level with our website, begin
with the globe but then this smooth flow". This file records the **style** asked for, in our own terms. It copies no
other product's words, layout or assets. Purser's own content, figures and records stay exactly as they are.

## What the style is

- **One continuous flow on scroll.** The hero starts with Purser's globe. As the visitor scrolls, thin luminous ribbons
  leave the globe and run down the page, behind the sections: the money's path, from the agent to the CFO's Face ID to
  the bank. The ribbons bend with the scroll (scroll-linked, never scroll-jacked), slow and smooth.
- **Purser's own colours, only.** The owner: "not green, keep the same colours; it is the level of detail and how clean it
  is, really enterprise grade". Dark navy surfaces, soft glows in Purser's light blue, from the site's existing tokens.
  Frosted glass cards with a hairline border. No hard blocks, and no new hue from the reference.
- **Thin type with one accent.** Headings in a light weight. One word per heading in an *italic* accent: "Agents
  *spend*. You *sign*." Body text is short; most sections have one line and a visual.
- **Numbers as calm figures.** Large and light, with a thin line or bar under them, each tied to its record as today.
- **A soft wipe between chapters.** At two or three key moments (for example "the CFO signs" → "agent to agent" →
  "start a pilot"), one full-width band in Purser's light blue or navy sweeps through. It is calm and quick, and only shown when
  prefers-reduced-motion is off.
- **/try as the climax.**
  - Two demos to choose from: "The CFO *signs*" and "Agent to *agent*".
  - Each is a short animated scene running on real sandbox calls.
  - Each ends in one clear invitation: "Run this on your own invoices: start a pilot". It moves smoothly into the
    pilot's scope page, so the visitor never feels a page change.

## Rules that do not bend

- Everything is drawn on the page: canvas or SVG, Purser's own code, no external asset, a valid CSP.
- With prefers-reduced-motion the ribbons stand still and the wipes become cross-fades.
- At 390 px wide nothing scrolls sideways. Animation never covers text the visitor must read.
- Accessible contrast in dark and light themes. Every figure still opens its record.
- Performance: one animation loop per page, paused when off screen. The ribbons are cheap: a few dozen curves, not a
  particle storm.
