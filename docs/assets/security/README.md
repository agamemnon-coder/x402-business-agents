# Purser Security: visual assets

The visuals for Purser Security: the trust architecture, the trust globe and six layer cards. Every statement they
make, and its status, comes from one data file, [`scripts/security-visuals/status.ts`](../../../scripts/security-visuals/status.ts),
kept in step with [docs/security/post-quantum.md](../../security/post-quantum.md) and the docs and branches it names.
Nothing is drawn as live that no committed record shows. Test money only.

*24 December 2026.*

## The statuses

| Status | Drawn as | Means |
|---|---|---|
| Live | green, solid | running on Purser's public hosts, or a committed record shows it (a measurement, a log entry, a run) |
| Integrated, not live | blue, solid | in the code on this branch and tested offline; not running live |
| In progress | amber, solid | being built on a named branch, not merged here |
| Planned | grey, dashed | designed or named, not started |

The colour of a dot or pill is its status. In the architecture, a square is a cryptographic family (lattice, hash-based,
code-based, classical) and a circle is a status.

## The assets

| Asset | Files | Made by | Reads |
|---|---|---|---|
| **Trust architecture**: seven layers from the AI proposal to the bank (agents, policy and execution guard, CFO approval, notary quorum, key transparency and witnesses, code transparency, bank rails), what holds in each with its status, the cryptographic families per layer, the trust zones (Purser Cloud, the CFO's device, outside Cloudflare, the bank). Animated: a payment travels down the spine and lights each layer; `prefers-reduced-motion` shows the still picture. CSS only, no script, nothing loaded from outside, so GitHub shows it in an `<img>`. | `trust-architecture-{dark,light}.svg` (1600 wide, about 29 KB), `trust-architecture-tall-{dark,light}.svg` (640 wide, for phones, about 29 KB) | `npx tsx scripts/security-visuals/architecture.ts` | `LAYERS` in status.ts |
| **Trust globe, stills**: a dark Earth drawn as a dot matrix from Natural Earth land (no texture), the notary and witness network with each node's status, the messages between them, the Purser Security lockup. | `trust-globe-3200x1800.png` (16:9, 1.7 MB), `trust-globe-2160x2160.png` (square, for LinkedIn, 1.1 MB) | `npx tsx scripts/security-visuals/globe.ts --render` | `NETWORK`, `ARCS` in status.ts; `land-mask.json` |
| **Trust globe, interactive**: the same scene in three.js r170: drag to turn it, a slow sway, the messages moving along the arcs, the labels following their nodes; reduced motion shows a still you can still drag. `?layout=wide` (with the copy), `square`, or `embed` (the globe, its labels and the legend only); with no `layout` it picks by the window's shape. | `trust-globe.html`, `trust-globe-data.js` | `npx tsx scripts/security-visuals/globe.ts` | as above |
| **Layer cards**: six 1200 × 1200 cards, one per layer of defence, each a three.js illustration in one material language (dark steel, glass, copper, the brand's blue-to-green light), a title, two or three lines of copy and the status of each part. 01 passkeys, 02 post-quantum families, 03 notary network, 04 transparency, 05 AI defence, 06 the appliance. | `cards/purser-security-0N-<id>.png` (about 0.6 MB each), `cards/purser-security-cards.pdf` (the six as a carousel), `cards/cards.html` + `cards-data.js` (the page they are rendered from, `?card=<id>`) | `npx tsx scripts/security-visuals/cards.ts --render --pdf` | `CARDS` in cards.ts, each pill resolved to its statement in status.ts |
| **Status data** for the site: the same statements as JSON. | `status.json` | `npx tsx scripts/security-visuals/status.ts` | status.ts |

What the globe shows, and what it does not: N1 (Windows VPS) and N2 (Linux appliance) are drawn at their countries,
France and the Netherlands. Purser Cloud runs on Cloudflare's edge and the public logs (Sigstore Rekor, OpenTimestamps)
are global services: they float or orbit and have no place. The partner notaries are planned, and their places are
illustrative; the caption on the picture says so. The arcs say what each carries: the notaries' co-signatures are
Ed25519 + ML-DSA-65 (integrated, not live); the anchor head in Rekor is ECDSA P-256 (live, entry 4128274903).

## Regenerate

```sh
npx tsx scripts/security-visuals/status.ts --check     # every source still says it; writes status.json
npx tsx scripts/security-visuals/architecture.ts       # the four SVGs (checked with scripts/page-kit.ts svgRules, 200 KB cap)
npx tsx scripts/security-visuals/globe.ts --render     # the globe page and both stills
npx tsx scripts/security-visuals/cards.ts --render --pdf
```

- **When a status changes** (a branch merges, something goes live): edit the statement in `status.ts`, run `--check`,
  then all three generators. `--check` fails when a quoted phrase is no longer in its doc, a heading anchor is gone, or a
  branch named "in progress" has been merged here.
- **The renders** need three@0.170.0 on disk (the pages load it from jsDelivr; the renderer serves the same files
  locally): `node_modules/three`, or `npm i --no-save three@0.170.0 --prefix <dir>` and `THREE_DIR=<dir>`. Chromium
  with SwiftShader WebGL (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`). One render at a time:
  the renderer waits for 2.5 GB of free memory and retries a lost page. `--only=<id>` renders one; `--preview=<folder>`
  writes 1× previews there instead.
- **The land mask**: `land-mask.json` is Natural Earth 1:50m land v5.1.2 (public domain) on a 0.5° grid, run-length
  encoded. To rebuild: download `geojson/ne_50m_land.geojson` from nvkelso/natural-earth-vector at v5.1.2, then
  `npx tsx scripts/security-visuals/land-mask.ts <that file>`.

## Embed them

Paths below are from the repository root; adjust them to the page's folder.

**The trust architecture, in Markdown (GitHub follows the reader's theme):**

```html
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/security/trust-architecture-dark.svg"><img src="docs/assets/security/trust-architecture-light.svg" alt="Purser Security's trust architecture: seven layers from an AI proposal to the bank, each with its status and cryptographic families (animated)" width="100%"></picture>
```

**On the site, wide on a desktop and tall on a phone:**

```html
<picture>
  <source media="(max-width: 720px) and (prefers-color-scheme: dark)" srcset="/assets/security/trust-architecture-tall-dark.svg">
  <source media="(max-width: 720px)" srcset="/assets/security/trust-architecture-tall-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="/assets/security/trust-architecture-dark.svg">
  <img src="/assets/security/trust-architecture-light.svg" width="1600" height="1234" style="width:100%;height:auto"
       alt="Purser Security's trust architecture: seven layers from an AI proposal to the bank, each with its status and cryptographic families">
</picture>
```

The SVGs set Inter first and fall back to the system font; their own `aria-label` lists every statement and status.
In an `<img>` the CSS animation runs and honours reduced motion.

**The globe, as a still** (both stills are dark; there is no light variant):

```html
<img src="/assets/security/trust-globe-3200x1800.png" width="1600" height="900" style="width:100%;height:auto"
     alt="The trust network Purser is building: notaries in France and the Netherlands (integrated, not live), Purser Cloud and Sigstore Rekor (live), OpenTimestamps (integrated, not live), partner notaries (planned)">
```

**The globe, interactive** (keep `trust-globe-data.js` beside the page):

```html
<iframe src="/assets/security/trust-globe.html?layout=embed" title="Purser Security's trust network, an interactive globe"
        loading="lazy" style="width:100%;aspect-ratio:16/9;border:0;border-radius:16px;background:#04060c"></iframe>
```

- `layout=wide` shows the copy and legend beside the globe (a 16:9 hero); `embed` shows the globe, its labels and the
  legend only, for a section with its own heading.
- It loads three.js r170 from `cdn.jsdelivr.net`: allow that in the site's CSP (`script-src`), or self-host the same
  version and point the import map at the top of `trust-globe.html` at it.
- Show the still to visitors without WebGL or JavaScript (a `<noscript>` line inside says so) and as a poster while it
  loads. A same-origin page can stop and start the animation when the iframe scrolls out of view:
  `frame.contentWindow.__globe.pause()` and `.resume()`.

**The cards**: use the PNGs as they are (1200 × 1200, dark). For a LinkedIn carousel, post
`cards/purser-security-cards.pdf` as a document. Suggested alt text is each card's title and copy, in
[`scripts/security-visuals/cards.ts`](../../../scripts/security-visuals/cards.ts).
