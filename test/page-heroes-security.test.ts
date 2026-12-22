// The Purser Security mark and its animated picture (4 December 2026, owner: "put the security page on our site, where
// the Purser logo turns into a shield, animated, with visuals; and also on our repo and README"). scripts/page-heroes/
// security.ts draws them from src/redesign/securityHero.ts. Each file is what the script draws; the mark is the header's
// own feather inside the reference shield, and the animation starts from Purser's own mark; it stands still in its end
// state for a reader who asks for reduced motion; every layer it names is read from the records, and a record that no
// longer says it is refused; the picture is where PLACES says, and every path it uses resolves.
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { svgRules } from "../scripts/page-kit.js";
import { ALT, BRAND, CARD_DOCS, PLACES, README_SECURITY_END, README_SECURITY_START, SECURITY_MD_END, SECURITY_MD_START, SITE, SLUG, WIDE_SLUG, alt, classicalLine, globeLegend, picture, place, placeSecurityMd, readmeSecurityBlock, securityMdBlock, securitySvgs } from "../scripts/page-heroes/security.js";
import { cardsData } from "../src/redesign/securityVisuals.js";
import { README_IN_FULL, readmeInFull, rootLinks } from "../scripts/readme-in-full.js";
import { readmeFull } from "./readmeFull.js";
import { stripFigures } from "../scripts/readme-proof-strip.js";
import { FACTS as TRUST } from "../scripts/page-heroes/trust.js";
import { HYBRID_SCHEME } from "../src/audit/pq.js";
import { CBOM, FEATHER, GEOMETRY, GRADIENT, MARK_ART_CSS, PQ_DOC, SHIELD, TILE, intentHybrid, markArt, pqFacts, securityLayers, securityMarkSvg } from "../src/redesign/securityHero.js";
import { countOf } from "../src/redesign/ui.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const there = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);

describe("the Purser Security files", () => {
  it("are what the script draws", () => {
    const files = securitySvgs();
    // 5 Dec 2026: and the wide variant SECURITY.md shows (WIDE_SLUG), the same picture 1000 wide.
    expect(Object.keys(files).sort()).toEqual([...Object.keys(BRAND), ...[SLUG, WIDE_SLUG].flatMap((s) => [`docs/assets/pages/${s}-dark.svg`, `docs/assets/pages/${s}-light.svg`])].sort());
    for (const [f, svg] of Object.entries(files)) expect({ f, same: there(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("keep the kit's rules: no script, nothing loaded from outside, reduced motion, a name, small", () => {
    for (const [f, svg] of Object.entries(securitySvgs())) {
      if (f.startsWith("docs/assets/pages/")) {
        expect({ f, bad: svgRules(svg) }).toEqual({ f, bad: [] });
        expect(svg).toMatch(/@keyframes sxa-draw/);
      } else {
        expect({ f, bad: svgRules(svg).filter((b) => b !== "no prefers-reduced-motion") }).toEqual({ f, bad: [] });
        expect(svg).not.toMatch(/animation|@keyframes/); // the brand files stand still
      }
    }
  });
});

describe("the mark: the header's feather inside the reference shield", () => {
  const nav = read("src/ui/nav.ts"), header = /const MARK = '([^']+)'/.exec(nav)![1]!;

  it("draws the feather of the site header and of purser-mark.svg, and Lucide's shield as /proof's icons have it", () => {
    expect(FEATHER).toEqual(paths(header));
    expect(FEATHER).toEqual(paths(read("docs/assets/brand/purser-mark.svg")));
    expect(read("src/redesign/proofIcons.ts")).toContain(`shield: [["path", { d: "${SHIELD}" }]]`);
  });

  it("keeps the reference geometry: a 30-unit tile, the shield in translate(3 3), the feather at 0.48 inside it, the gradient", () => {
    for (const theme of ["light", "dark"] as const) {
      const svg = securityMarkSvg(theme);
      expect(svg).toContain('viewBox="0 0 30 30"');
      expect(svg).toContain(`<rect width="30" height="30" rx="9" fill="${TILE[theme]}"/>`);
      expect(svg).toContain('<g transform="translate(3 3) scale(1)" fill="none" stroke-linecap="round" stroke-linejoin="round">');
      expect(svg).toContain(`<path d="${SHIELD}" stroke="url(#psm${theme === "dark" ? "d" : "l"})" stroke-width="1.6"/>`);
      expect(svg).toContain('<g transform="translate(6.25 6.6) scale(0.48)" stroke="#ffffff" stroke-width="3.1">');
      expect(paths(svg).slice(1)).toEqual([...FEATHER]);
      for (const [o, c] of GRADIENT) expect(svg).toContain(`<stop offset="${o}" stop-color="${c}"/>`);
    }
    expect(GRADIENT.map(([, c]) => c)).toEqual(["#a8c6ff", "#6ea0ff", "#5996f9"]);
    expect([TILE.light, TILE.dark]).toEqual(["#0b1220", "#121a2e"]);
  });

  it("turns Purser's own mark into the shield: the feather starts where purser-mark.svg draws it and ends where the mark has it", () => {
    const mark = read("docs/assets/brand/purser-mark.svg");
    const P = GEOMETRY.purser, S = GEOMETRY.security;
    expect(mark).toContain(`transform="translate(${P.at[0]} ${P.at[1]}) scale(${P.scale})"`);
    expect(mark).toContain(`stroke-width="${P.stroke}"`);
    // Inside the shield's translate(3 3) group, so the start is Purser's place less (3, 3).
    expect(MARK_ART_CSS).toContain(`0%, 30% { transform: translate(${P.at[0] - S.shieldAt[0]}px, ${P.at[1] - S.shieldAt[1]}px) scale(${P.scale}); stroke-width: ${P.stroke}; }`);
    expect(MARK_ART_CSS).toContain(`100% { transform: translate(${S.at[0]}px, ${S.at[1]}px) scale(${S.scale}); stroke-width: ${S.stroke}; }`);
    const art = markArt("t");
    expect(art).toContain(`class="sxa-fe" transform="translate(${S.at[0]} ${S.at[1]}) scale(${S.scale})"`);
    // The shield draws itself: a path length of 100, from all dash to none.
    expect((art.match(/pathLength="100"/g) ?? []).length).toBe(2);
    expect(MARK_ART_CSS).toMatch(/@keyframes sxa-draw \{ 0% \{ stroke-dasharray: 100 100; stroke-dashoffset: 100;[^}]*\}[^}]*\} 100% \{ stroke-dasharray: 100 100; stroke-dashoffset: 0;/);
  });

  it("stands still in its end state for a reader who asks for reduced motion", () => {
    const animated = [...MARK_ART_CSS.matchAll(/^(\.[a-z-]+) \{[^}]*\banimation:/gm)].map((m) => m[1]!);
    expect(animated.sort()).toEqual([".sxa-fe", ".sxa-glow", ".sxa-halo", ".sxa-node", ".sxa-pop", ".sxa-ring", ".sxa-scan", ".sxa-sh"]);
    const still = /@media \(prefers-reduced-motion: reduce\) \{ ([^{]+) \{ animation: none; \} \}/.exec(MARK_ART_CSS)![1]!.split(", ");
    expect(still.sort()).toEqual(animated);
    // Without the animations: the shield whole (no dash of its own), the feather where the attribute puts it, the scan gone.
    expect(MARK_ART_CSS).not.toMatch(/^\.sxa-sh \{[^}]*stroke-dash/m);
    expect(MARK_ART_CSS).not.toMatch(/^\.sxa-fe \{[^}]*transform:/m);
    expect(MARK_ART_CSS).toMatch(/^\.sxa-scan \{ opacity: 0;/m);
    for (const t of ["dark", "light"]) expect(read(`docs/assets/pages/${SLUG}-${t}.svg`)).toContain("@media (prefers-reduced-motion: reduce) { .sxl, .sxw { animation: none; } }");
  });
});

describe("what the picture says: the records' words, and a refusal when they change", () => {
  it("reads each layer from post-quantum.md and the CBOM, the same as the code and the post-quantum picture", () => {
    const f = pqFacts();
    // Since 4 Dec 2026 a money row's intent is hybrid (post-quantum.md's table), so only the passkeys are still classical.
    expect(f).toEqual({ passkey: "ES256", leg: "ML-DSA-87", scheme: HYBRID_SCHEME, schemeWords: "Ed25519 + ML-DSA-65", tlsGroup: TRUST.postQuantum.tlsGroup, tlsHosts: TRUST.postQuantum.tlsHosts.length, tlsOf: TRUST.postQuantum.tlsHosts.length, cbom: TRUST.postQuantum.cbom, intent: "Ed25519 + ML-DSA-65" });
    expect(intentHybrid(f)).toBe(true);
    expect(classicalLine(f)).toBe("Still classical: passkeys (ES256); a money row's intent is now hybrid.");
    expect(securityLayers(f).map((l) => [l.title, l.line])).toEqual([
      ["Passkey over exact terms", "ES256 (classical) · SHA-256 of the terms"],
      ["Hybrid ML-DSA signatures", "Ed25519 + ML-DSA-65 · audit checkpoints"],
      ["ML-KEM TLS", `X25519MLKEM768 · ${countOf(f.tlsHosts, f.tlsOf, true)} public hosts`],
      ["Crypto inventory", "CBOM · CycloneDX 1.7"],
    ]);
    for (const t of ["dark", "light"]) for (const slug of [SLUG, WIDE_SLUG]) {
      const svg = read(`docs/assets/pages/${slug}-${t}.svg`);
      for (const l of securityLayers(f)) { expect(svg).toContain(`>${l.title}</text>`); expect(svg).toContain(`>${l.line}</text>`); }
      expect(svg).toContain(classicalLine(f)); // the generator leaves its apostrophe as it is
      expect(svg).toContain(`aria-label="${alt(f).replace(/"/g, "&quot;")}"`);
    }
    // The honest line is post-quantum.md's: the passkeys stay classical, a money row's intent is hybrid; nothing is quantum-proof.
    const doc = read(PQ_DOC);
    expect(doc).toContain("| A money row's intent (written per money row) | Ed25519 **and** ML-DSA-65, both must verify |");
    expect(doc).toContain('nothing here is\n"quantum-proof"');
  });

  it("refuses a doc that no longer says what a label states, and counts a host that fails", () => {
    const doc = read(PQ_DOC), cbom = read(CBOM);
    expect(() => pqFacts(doc.replace("Every approval is a WebAuthn passkey signature", "An approval is a signature"), cbom)).toThrow(/passkey/);
    // Across a line break too (the proof-bundle section writes `sig_scheme:` at the end of a line).
    expect(() => pqFacts(doc.replace(/sig_scheme:\s+"[^"]+"/g, "sig_scheme: x"), cbom)).toThrow(/sig_scheme/);
    expect(() => pqFacts(doc.replace("verifies only\n  when **both** do", "verifies when either does"), cbom)).toThrow(/both signatures/);
    expect(() => pqFacts(doc.replace(/^\| A money row's intent .*\n/m, ""), cbom)).toThrow(/intent/);
    // A doc that says the intent is classical again: the picture says so, it does not keep calling it hybrid.
    const classical = pqFacts(doc.replace("| A money row's intent (written per money row) | Ed25519 **and** ML-DSA-65, both must verify |", "| A money row's intent (written per money row) | Ed25519 |"), cbom);
    expect([classical.intent, intentHybrid(classical), classicalLine(classical)]).toEqual(["Ed25519", false, "Still classical: passkeys (ES256) and a money row's intent (Ed25519)."]);
    expect(() => pqFacts(doc, cbom.replace('"CycloneDX"', '"SPDX"'))).toThrow(/CycloneDX/);
    expect(() => pqFacts(doc.replace(/^\| \d{4}-\d\d-\d\d \| `[^\n]*\n/gm, ""), cbom)).toThrow(/no TLS measurement/);
    const failed = pqFacts(doc.replace("| `X25519MLKEM768` | pq-hybrid |", "| `X25519MLKEM768` | classical |"), cbom);
    expect([failed.tlsHosts, failed.tlsOf]).toEqual([1, 2]);
    expect(securityLayers(failed)[2]!.line).toBe("X25519MLKEM768 · 1 of 2 public hosts");
  });
});

describe("where the picture is shown", () => {
  it("each page shows it two lines under its place, and the paths resolve; placing it again changes nothing", () => {
    for (const p of PLACES) {
      const md = read(p.page), lines = md.split("\n"), at = lines.indexOf(p.after);
      expect({ page: p.page, at: at >= 0 }).toEqual({ page: p.page, at: true });
      expect(lines.slice(at + 1, at + 3)).toEqual(["", picture(p.page)]);
      expect(place(md, p.page, p.after)).toBe(md);
      for (const src of [...picture(p.page).matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: there(posix.join(posix.dirname(p.page), src)) }).toEqual({ src, there: true });
    }
    // 13 Dec 2026: the README's block is in docs/readme-in-full.md (the README a two-minute front page).
    expect(picture(README_IN_FULL)).toBe(`<a href="${SITE}"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/${SLUG}-dark.svg"><img src="assets/pages/${SLUG}-light.svg" alt="${ALT}" width="100%"></picture></a>`);
  });

  it("the README's Security section says what the records say, and links what exists", () => {
    // 13 Dec 2026: the section is in docs/readme-in-full.md, read with its links from the root (test/readmeFull.ts).
    const readme = readmeFull(), f = pqFacts();
    // 4 Dec 2026 (owner: "the README still looks the same"): "## Security" and "## Post-quantum" are one section,
    // "## Security and post-quantum"; the shield moved to the Purser Security block under the badges (test below); that
    // block under the contents since 4 Dec 2026, later still (owner: too high under the pitch).
    expect(readme.indexOf("\n## Security and post-quantum\n")).toBeGreaterThan(0);
    const block = readme.slice(readme.indexOf("\n## Security and post-quantum\n"), readme.indexOf("\n## The proof\n"));
    expect(block).toContain(`TLS to ${countOf(f.tlsHosts, f.tlsOf, true)} public hosts uses ${f.tlsGroup}`);
    expect(block).toContain(`audit checkpoints carry ${f.schemeWords.replace(" + ", " and ")} signatures, both must verify`);
    expect(block).toContain(`Since 4 December a money row's intent is hybrid too (${f.intent.replace(" + ", " and ")}). Still classical: the passkeys (${f.passkey}); nothing here is quantum-proof.`);
    for (const h of [...block.matchAll(/\]\(([^)#]+)\)/g)].map((m) => m[1]!).filter((x) => !x.startsWith("http"))) expect({ h, there: there(h) }).toEqual({ h, there: true });
    expect(block).toContain(`](${SITE})`);
  });

  // 4 Dec 2026 (owner: a first screen that shows Purser Security and post-quantum): a block under the badges, the shield
  // (PLACES) and what is new in v1.8.0, one line each with its doc. The figures in its title are their records': the
  // full vector run's log, the CBOM's assets, the zero-trust harness (the proof strip's).
  // 4 Dec 2026, later (owner, screenshots of GitHub on a phone: the two-column table left a narrow strip with a tiny
  // shield beside a long, cramped text column): no table; the shield card full width, then the title line and the five
  // points as Markdown under it, left aligned.
  // 4 Dec 2026, later still (owner: too high under the pitch): the block under the contents, after the demo and the
  // three steps; its place is checked in test/first-screen.test.ts.
  it("the README's Purser Security block: v1.8.0's five points, each linking its doc, and figures from their records", () => {
    // 13 Dec 2026: the block is in docs/readme-in-full.md, read here with its links from the root, as the README had them.
    const readme = readmeInFull(), block = readmeSecurityBlock(readme), text = block.join("\n");
    expect(block[0]).toBe(README_SECURITY_START);
    expect(block.slice(1, 7)).toEqual(["", rootLinks(picture(README_IN_FULL)), "", '<div align="left">', "", block[6]]);
    expect(block[6]).toMatch(/^\*\*Purser Security · new in \[v1\.8\.0\]\(docs\/releases\/v1\.8\.0\.md\)\*\* · /);
    expect(block.slice(7, 12).every((l) => l.startsWith("- **"))).toBe(true);
    expect(block.slice(12)).toEqual(["", README_SECURITY_END]);
    // No table and no cell widths: on a phone a column would shrink the shield to a strip.
    expect(text).not.toMatch(/<\/?(?:table|tr|td)\b/);
    expect(picture(README_IN_FULL)).toContain('width="100%"');
    const points = block.filter((l) => l.startsWith("- **")).map((l) => /^- \*\*([^:*]+):?\*\*/.exec(l)?.[1]);
    expect(points).toEqual(["Hybrid post-quantum passkeys (experimental)", "Post-quantum on every channel Purser owns", "AI defence", "Formal proofs", "Purser OS"]);
    for (const doc of ["docs/security/pq-passkey.md", "docs/security/post-quantum.md", "docs/security/sentinel-guard.md", "docs/security/agent-separation.md", "docs/evidence/formal-proofs.md", "docs/security/verified-core.md", "docs/security/purser-os.md", "docs/releases/v1.8.0.md"]) expect(text).toContain(`](${doc}`);
    for (const h of [...text.matchAll(/\]\(([^)#]+)(#[^)]*)?\)/g)].map((m) => m[1]!).filter((x) => !x.startsWith("http"))) expect({ h, there: there(h) }).toEqual({ h, there: true });
    // The honesty labels: the leg is experimental, Purser OS not booted, test money.
    expect(text).toContain("(experimental)");
    expect(text).toMatch(/Purser OS:\*\*[^\n]*not booted yet/);
    expect(text).toContain("test money only");
    const vectors = [...read("docs/runs/2026-12-04-pq-vectors-full.log").matchAll(/all cases: (\d+)\/(\d+) pass/g)].reduce((a, m) => [a[0]! + Number(m[1]), a[1]! + Number(m[2])], [0, 0]);
    expect(read("docs/runs/2026-12-04-pq-vectors-full.log")).toContain("EXIT=0");
    expect(text).toContain(`${vectors[0]!.toLocaleString("en-GB")} of ${vectors[1]!.toLocaleString("en-GB")} post-quantum test vectors pass`);
    expect(text).toContain(`a CBOM of ${(JSON.parse(read(CBOM)) as { components: unknown[] }).components.length} assets`);
    const a = stripFigures().attacks;
    expect(text).toContain(`${a.stopped} of ${a.run} attacks stopped before money moved`); // 21 Dec 2026: one count of attacks everywhere
  });

  // 5 Dec 2026 (owner, on PR #574: "Purser Security is about security, not how to report a bug. The globe and the
  // connect stuff is cool"): SECURITY.md opens with Purser Security itself, every part of it from a committed file.
  it("SECURITY.md's Purser Security section: the wide shield, the README's figures, the globe and its statuses, the architecture, the six cards", () => {
    const md = read("SECURITY.md"), lines = md.split("\n"), block = securityMdBlock(), text = block.join("\n");
    // It is what the script writes, right under its heading, before the report flow; writing it again changes nothing.
    expect(placeSecurityMd(md)).toBe(md);
    expect(lines.slice(lines.indexOf("## Purser Security") + 1, lines.indexOf("## Purser Security") + 3)).toEqual(["", SECURITY_MD_START]);
    expect(lines.indexOf(SECURITY_MD_END)).toBeLessThan(lines.indexOf("## Reporting a vulnerability"));
    // In this order: the shield (linked to /security), the figures line, the globe, the architecture, the cards.
    const at = (s: string) => text.indexOf(s);
    const order = [`<a href="${SITE}"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/${WIDE_SLUG}-dark.svg">`, "**Purser Security · new in", "trust-globe-3200x1800.png", "trust-architecture-light.svg", "<table>", "purser-security-cards.pdf"];
    for (const s of order) expect({ s, there: at(s) >= 0 }).toEqual({ s, there: true });
    expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
    // The figures line is the README's own, which the test above holds to its records.
    expect(block).toContain(readmeSecurityBlock(readmeInFull())[6]);
    // The globe's legend is status.json's network, each node under its status.
    expect(text).toContain(globeLegend());
    const net = (JSON.parse(read("docs/assets/security/status.json")) as { network: { label: string; status: string }[] }).network;
    expect(globeLegend()).toContain("**Live:** Purser Cloud, Sigstore Rekor");
    for (const n of net) expect({ n: n.label, shown: globeLegend().includes(n.label) }).toEqual({ n: n.label, shown: true });
    // Six cards, each the deck's file, linking a doc that exists, its alt the card's own title and statuses.
    const d = cardsData(), cells = [...text.matchAll(/<td><a href="([^"]+)"><img src="([^"]+)" alt="([^"]+)" width="260"><\/a><\/td>/g)];
    expect(cells.map((m) => m[2])).toEqual(d.cards.map((k) => `docs/assets/security/cards/purser-security-0${k.n}-${k.id}.png`));
    for (const [i, m] of cells.entries()) {
      const k = d.cards[i]!;
      expect(m[1]).toBe(CARD_DOCS[k.id]);
      expect({ doc: m[1], there: there(m[1]!.split("#")[0]!), img: there(m[2]!) }).toEqual({ doc: m[1], there: true, img: true });
      expect(m[3]).toContain(k.title);
      for (const p of k.pills) expect(m[3]).toContain(`${p.text}: ${d.status[p.status]!.label.toLowerCase()}`);
    }
    expect(text).toContain("test money only");
    expect(text).toContain("Nothing here is quantum-proof.");
  });

  it("the brand README names each file and shows it", () => {
    const brand = read("docs/assets/brand/README.md");
    for (const f of Object.keys(BRAND)) expect({ f, shown: brand.includes(`<img src="${f.split("/").pop()}"`) }).toEqual({ f, shown: true });
    expect(brand).toContain("`scripts/page-heroes/security.ts`");
  });
});
