// /security, upgraded 19 Nov (the owner: an enterprise-grade, visually strong security page): "How a payment is guarded"
// (src/redesign/securityArch.ts), the layers and trust boundaries a payment passes with every security control where it
// sits, and "What we did, with evidence" (src/redesign/securityEvidence.ts), each item with its figure and its committed
// record. The page is served with 200 and one h1, every link reaches a file or a page that exists, and every figure is
// the evidence wall's (docs/evidence/evidence-wall.json, as src/redesign/evidenceWallData.ts computes it) or is read
// again here from its own record.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { committedWall } from "../src/redesign/evidenceWall.js";
import { evidenceWall } from "../src/redesign/evidenceWallData.js";
import { ARCH_BOUNDARIES, ARCH_CSS, ARCH_LAYERS, archFiles, archHtml } from "../src/redesign/securityArch.js";
import { EVIDENCE_CSS, evidenceItems, formalModel, itemHref, mutation, PRODUCT_LOCKFILES, securityEvidence, vex as vexFigures, wallTile } from "../src/redesign/securityEvidence.js";
import { CALM_CSS, securityPage } from "../src/redesign/security.js";
import { COPPER, MARK_ART_CSS, SITE_HERO_CSS, markArt, pqFacts, securityLayers, siteFigureHtml } from "../src/redesign/securityHero.js";
import { INVARIANTS, checkInvariants, hybridLayouts } from "../src/redesign/securityInvariants.js";
import { ADVISORY_NEW, DEFENCES_CSS, otherClassical, quoteOk, reportTimeline, securityDefences, stillClassical } from "../src/redesign/securityDefences.js";
import { countOf, esc, icon } from "../src/redesign/ui.js";
import { FACTS as ROOT_FACTS } from "../scripts/page-heroes/root.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { scriptBlocks } from "./support/scriptBlocks.js";
import { cardsData, globeAlt, GLOBE, SECURITY_VISUALS } from "../src/redesign/securityVisuals.js";
import { BACKDROP_CSS, BASIS, CHAIN, backdropSvg } from "../src/redesign/securityBackdrop.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const json = <T>(p: string) => JSON.parse(read(p)) as T;
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const textOf = (html: string) => decode(html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const REPO = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

describe("/security: served, one h1, every link reaches something that exists", () => {
  const pages = buildPages() as Pages;
  const html = pages.security!;

  // 21 Nov (Max: "security page is still not upgraded"): one script, the site's wave behind the heading, hashed.
  // 11 Dec 2026: one script again, the network behind the hero (src/ui/netGlobe.ts), by its hash.
  it("responds 200 with its own policy (the script and the style, by hash), and has exactly one h1", async () => {
    const res = pageResponse(new Request("https://x.test/security"), pages)!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toMatch(/^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-[A-Za-z0-9+/=]+';/);
    const body = await res.text();
    expect((body.match(/<h1\b/g) ?? []).length).toBe(1);
    expect(scriptBlocks(body)).toHaveLength(1);
    expect(body).not.toMatch(/\sstyle="/);
  });

  it("links only to repository files that exist", () => {
    const files = [...html.matchAll(/href="https:\/\/github\.com\/agamemnon-coder\/x402-business-agents\/blob\/main\/([^"#]+)/g)].map((m) => m[1]!);
    expect(files.length).toBeGreaterThan(40);
    for (const f of files) expect({ f, exists: exists(f) }).toEqual({ f, exists: true });
    for (const f of archFiles()) expect({ f, exists: exists(f) }).toEqual({ f, exists: true });
    for (const i of evidenceItems()) expect({ id: i.id, rec: i.rec, exists: exists(i.rec) }).toEqual({ id: i.id, rec: i.rec, exists: true });
  });

  it("links to pages of this site that the site serves", () => {
    // 21 Nov (Max): every link in <main>, the hero, the architecture and the six categories.
    const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
    const local = [...main.matchAll(/href="([^"]+)"/g)].map((m) => decode(m[1]!)).filter((h) => !/^https?:/.test(h));
    expect(local.length).toBeGreaterThan(3);
    for (const h of local) {
      const path = `/${h.replace(/^\//, "").replace(/#.*$/, "")}`;
      if (h.startsWith("#")) { expect({ h, here: main.includes(`id="${h.slice(1)}"`) }).toEqual({ h, here: true }); continue; }
      expect({ h, status: pageResponse(new Request(`https://x.test${path}`), pages)?.status }).toEqual({ h, status: 200 });
    }
  });
});

describe("How a payment is guarded: the layers, the trust boundaries and where each control sits", () => {
  const html = archHtml(), text = textOf(html);

  it("draws the five layers in order, with a trust boundary between every two", () => {
    expect(ARCH_LAYERS.map((l) => l.id)).toEqual(["ar-agent", "ar-rules", "ar-sign", "ar-locks", "ar-proof"]);
    expect([...html.matchAll(/<li class="(ar-band z-[a-z]+|ar-tb)"/g)].map((m) => (m[1] === "ar-tb" ? "tb" : "layer"))).toEqual(["layer", "tb", "layer", "tb", "layer", "tb", "layer", "tb", "layer"]);
    expect(ARCH_BOUNDARIES).toHaveLength(4);
    expect(text).toContain("Claude reads the invoice");
    expect(text).toMatch(/If Claude fails or answers outside its schema, code's own parser reads the invoice instead\./);
    expect(ARCH_LAYERS[1]!.rules!.map((r) => r.name)).toEqual(["Limits", "Payee allowlist", "Duplicates", "Cash floor"]);
    expect(text).toContain("signs the SHA-256 of the canonical terms");
    expect(ARCH_LAYERS[3]!.locks!.map((k) => k.name)).toEqual(["Airwallex card controls", "Alta mandate on chain", "CFO passkey"]);
    expect(text).toContain("A proof file anyone can verify offline");
    // A schematic, said so, and the live parts labelled.
    expect(html).toContain('<span class="pill">Schematic</span>');
    expect(text).toContain("(sandbox)");
    expect(text).toContain("(testnet)");
  });

  it("puts every control where it sits, each linked to the code that enforces it", () => {
    const at = Object.fromEntries(ARCH_LAYERS.map((l) => [l.id, l.controls.map((c) => c.name)]));
    expect(at).toEqual({
      "ar-agent": ["CSP and headers", "Rate limits", "zod validation"],
      "ar-rules": ["Hash first", "Each company apart", "Sealed secrets"],
      "ar-sign": ["/health tamper alarm"],
      "ar-locks": ["Idempotency", "HMAC webhooks"],
      "ar-proof": ["Hash-chained audit log", "Offline verifier"],
    });
    for (const l of ARCH_LAYERS) for (const c of l.controls) expect(html).toContain(`href="${REPO}${c.code}"`);
    // The code says what the drawing says.
    expect(read("src/ops/health.ts")).toContain("approved_terms_changed");
    expect(read("src/policy/hashFirst.ts")).toContain("before anything outside");
    expect(read("src/agents/toolSchema.ts")).toMatch(/\bzod\b/);
    expect(read("src/policy/airwallexEvents.ts")).toMatch(/hmac|HMAC/);
    expect(read("worker/src/core.ts")).toContain("underRateLimit");
  });

  it("moves with CSS only, and stands still for a reader who asks for reduced motion", () => {
    expect(scriptBlocks(html)).toEqual([]);
    expect(html).not.toMatch(/\sstyle="/);
    expect(ARCH_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.ar-card \{ animation: none !important; \}\n {2}\.ar-dot \{ animation: none !important; display: none; \}\n\}$/);
    expect(ARCH_CSS).toContain("@keyframes ar-run-l");
    expect(ARCH_CSS).toContain("@keyframes ar-stop");
    // Only the theme's tokens: no colour of its own, so light and dark both follow the site.
    expect(ARCH_CSS.match(/#[0-9a-f]{3,6}\b/gi) ?? []).toEqual([]);
    expect(EVIDENCE_CSS.match(/#[0-9a-f]{3,6}\b/gi) ?? []).toEqual([]);
    // No text under 14 px.
    for (const css of [ARCH_CSS, EVIDENCE_CSS]) for (const m of css.matchAll(/font-size: ([\d.]+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(14);
  });
});

describe("What we did, with evidence: every figure from the wall or its own record", () => {
  const wall = committedWall()!, fresh = evidenceWall();
  const items = evidenceItems();
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));

  it("lists the sixteen measures, each with a figure, where it ran and its record", () => {
    expect(items.map((i) => i.id)).toEqual(["e-zerotrust", "e-hostile", "e-redteam", "e-chaos", "e-fuzz", "e-tamper", "e-formal", "e-mutation", "e-scan", "e-pinned", "e-stride", "e-mapping", "e-requirements", "e-openssf", "e-continuity", "e-report"]);
    // 21 Nov (Max: "security page is still not upgraded"): each measure is a tile of one of the six categories, the
    // whole tile one link to its record, once on the page; the categories come after the architecture.
    const page = securityPage();
    for (const i of items) {
      expect(page).toContain(`<li id="${i.id}"><a class="sc-t" href="${itemHref(i)}" target="_blank" rel="noopener" data-rec="${i.rec}">`);
      expect({ id: i.id, n: page.split(`<li id="${i.id}">`).length - 1 }).toEqual({ id: i.id, n: 1 });
    }
    expect(page.indexOf('id="c-approval"')).toBeGreaterThan(page.indexOf('id="arch"'));
  });

  it("takes the wall's figures as the wall has them, and the wall is its records' (evidenceWallData)", () => {
    const fromWall = items.filter((i) => i.wall);
    expect(fromWall.map((i) => [i.id, i.wall])).toEqual([["e-hostile", "hostile-model"], ["e-redteam", "redteam-api"], ["e-chaos", "chaos-money"], ["e-fuzz", "fuzzing"], ["e-tamper", "tamper-matrix"], ["e-scan", "ci"], ["e-openssf", "openssf"]]);
    for (const i of fromWall) {
      const t = wallTile(i.wall!, wall), f = wallTile(i.wall!, fresh);
      expect({ id: i.id, fig: i.fig, tag: i.tag }).toEqual({ id: i.id, fig: t.fig, tag: t.tag });
      expect({ id: i.id, fig: t.fig, label: t.label, note: t.note }).toEqual({ id: i.id, fig: f.fig, label: f.label, note: f.note });
      expect(i.label.startsWith(t.label)).toBe(true);
      expect(i.note.startsWith(t.note)).toBe(true);
    }
    // The owner's list, as the wall states it.
    expect(byId["e-redteam"]!.fig).toBe("127"); // 10 Dec: 127 (terms v3: a re-signed copy missing a field cannot be hashed). 2 Dec: no "All N"
    expect(byId["e-chaos"]!.fig).toBe("0");
    expect(byId["e-chaos"]!.label).toBe("money invariants broken in 317 chaos scenarios");
    expect(byId["e-fuzz"]!.fig).toBe("17"); // 2 Dec: no "All N"
    expect(byId["e-tamper"]!.fig).toBe("894");
    expect(byId["e-openssf"]!.fig).toBe("Silver");
  });

  it("reads every other figure from its own record", () => {
    const fm = read("docs/evidence/formal-model.md");
    expect(byId["e-formal"]!.fig).toBe(/\*\*([\d,]+) distinct states\*\*/.exec(fm)![1]);
    expect(formalModel()).toEqual({ states: "3,725,769", caught: 4, planted: 4 });
    expect(() => formalModel(fm.replace("**No error.**", "**Error.**"))).toThrow(/No error/);
    // 30 Nov audit: the headline is the whole run, every group of the record (detected by the run + caught by a named
    // test, of the mutants that can change what the code does; equivalent and unreachable ones apart), computed here
    // from the JSON on its own; the proof verifier's figure stays in the note.
    type Counts = { killed: number; timeout: number; survived: number; no_coverage: number };
    const rec = json<{ status: string; groups: Record<string, { before: Record<string, Counts>; after: Record<string, Counts>; left_after: { class: string }[] }>; proof_verifier: { before: { score: number }; after: { killed: number; total: number; score: number } } }>("docs/evidence/mutation-testing.json");
    const all = (side: "before" | "after", f: (c: Counts) => number) => Object.values(rec.groups).flatMap((g) => Object.values(g[side])).reduce((n, c) => n + f(c), 0);
    const det = (c: Counts) => c.killed + c.timeout, val = (c: Counts) => c.killed + c.timeout + c.survived + c.no_coverage;
    const left = Object.values(rec.groups).flatMap((g) => g.left_after.map((l) => l.class));
    const byRun = all("after", det), byHand = left.filter((c) => c === "uncovered").length, defects = left.filter((c) => c === "real defect").length;
    const n = (x: number) => x.toLocaleString("en-US");
    expect(byId["e-mutation"]!.fig).toBe(defects ? `${n(byRun + byHand)} of ${n(byRun + byHand + defects)}` : n(byRun + byHand));
    expect(byId["e-mutation"]!.label).toContain(`mutation testing, ${Object.keys(rec.groups).length} module groups`);
    expect(byId["e-mutation"]!.note).toContain(`${n(byRun)} by the run, ${n(byHand)} more by a named test`);
    expect(byId["e-mutation"]!.note).toContain(`Stryker's score ${(Math.round((1000 * all("before", det)) / all("before", val)) / 10).toFixed(1)}% before the new tests, ${(Math.round((1000 * byRun) / all("after", val)) / 10).toFixed(1)}% after.`);
    expect(byId["e-mutation"]!.note).toContain(`${n(left.filter((c) => c === "equivalent" || c === "unreachable").length)} left out`);
    const pv = rec.proof_verifier;
    expect(byId["e-mutation"]!.note).toContain(`The proof verifier: ${pv.after.killed} of ${pv.after.total}, ${pv.after.score}% after its new tests, ${pv.before.score}% before.`);
    expect(byId["e-mutation"]!.note).toMatch(/ Offline\.$/);
    expect(rec.status.startsWith("complete")).toBe(true);
    expect(byId["e-mutation"]!.note).not.toContain("A partial run");
    // As the record states it on 30 Nov: 4,404 by the run + 98 by hand, Stryker 83.9% to 95.0%.
    expect(mutation()).toMatchObject({ caught: 4502, killable: 4502, byRun: 4404, byHand: 98, equivalent: 102, unreachable: 30, groups: 16, scoreBefore: 83.9, scoreAfter: 95 });
    const broken = structuredClone(rec) as unknown as NonNullable<Parameters<typeof mutation>[0]>;
    broken.groups!.terms!.left_after = [];
    expect(() => mutation(broken)).toThrow(/group terms left 1 mutants but classes 0/);
    type St = { vulnerability: { name: string }; status: string; justification?: string; impact_statement?: string; action_statement?: string };
    const open = json<{ statements: St[] }>("docs/security/vex/purser.openvex.json").statements.filter((s) => s.status !== "fixed");
    // Since 4 December one open statement is an informational notice on a compile-time macro under a product lockfile
    // (RUSTSEC-2026-0173, vulnerable_code_not_present). Since 5 December the Rust research builds' findings (MPC-TLS and
    // zk prototypes, the Purser Key firmware; OpenSSF Scorecard counts them) have statements too, one still affected
    // there: the note says how many are where, and none is in the product. Since 10 December RUSTSEC-2026-0220 (ruint) is
    // not_affected too, with serde_json's two (raw_value is off everywhere), so one is still affected (RUSTSEC-2026-0387).
    const product = [...read(".github/workflows/osv-scanner.yml").split("--output=osv-product.sarif")[1]!.split("--output=osv-tooling.sarif")[0]!.matchAll(/--lockfile=(\S+)/g)].map((m) => m[1]);
    expect([...PRODUCT_LOCKFILES].sort()).toEqual(product.sort());
    const text = (s: St) => `${s.impact_statement ?? ""} ${s.action_statement ?? ""}`;
    const research = open.filter((s) => /\b(?:mpctls|verified|hardware)\/[\w./-]*Cargo\.lock/.test(text(s)) && !PRODUCT_LOCKFILES.some((l) => new RegExp(`(?:^|[\\s(])${l.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`).test(text(s))));
    expect(research.map((s) => s.vulnerability.name)).toContain("RUSTSEC-2026-0387");
    expect(research.filter((s) => s.status === "affected").map((s) => s.vulnerability.name).sort()).toEqual(["RUSTSEC-2026-0387"]);
    const buildOnly = open.filter((s) => !research.includes(s) && s.justification === "vulnerable_code_not_present").map((s) => s.vulnerability.name);
    expect(buildOnly).toEqual(["RUSTSEC-2026-0173"]);
    expect(open.filter((s) => !research.includes(s)).every((s) => s.status === "not_affected" && ["component_not_present", "vulnerable_code_not_present"].includes(s.justification ?? ""))).toBe(true);
    expect(vexFigures()).toMatchObject({ statements: open.length, notInProduct: true, buildOnly: 1, research: research.length, researchAffected: 1 });
    expect(byId["e-scan"]!.note).toContain(`its ${open.length} findings: ${open.length - 1 - research.length} in CI tooling and test fixtures, ${research.length} in the Rust research builds off the payment path (1 still affected there), 1 a build-time macro's notice; none in the product, each with an OpenVEX statement.`);
    // The refusals: a statement that names no lockfile, or names a product lockfile, and is not "not present" stops the page.
    expect(vexFigures({ statements: [{ status: "not_affected", justification: "vulnerable_code_not_in_execute_path" }] }).notInProduct).toBe(false);
    expect(vexFigures({ statements: [{ status: "affected", action_statement: "in mpctls/Cargo.lock and stark/Cargo.lock" }] }).notInProduct).toBe(false);
    expect(vexFigures({ statements: [{ status: "affected", action_statement: "in package-lock.json" }] }).notInProduct).toBe(false);
    expect(vexFigures({ statements: [{ status: "affected", action_statement: "in mpctls/Cargo.lock" }] })).toMatchObject({ notInProduct: true, research: 1, researchAffected: 1 });
    const wf = readdirSync(new URL("../.github/workflows", import.meta.url)).map((f) => read(`.github/workflows/${f}`)).join("\n");
    const uses = [...wf.matchAll(/^\s*(?:-\s+)?uses:\s*([^\s#]+)/gm)].map((m) => m[1]!).filter((u) => !u.startsWith("./"));
    // Every Action pinned to a full commit SHA, with one exception (the owner's decision, 19 November 2026): the SLSA
    // project's generic generator in release.yml, which its README says MUST be referenced by a release tag
    // (@vX.Y.Z), not by SHA. Exactly that reusable workflow, exactly once, by a full version tag; nothing else by tag.
    const byTag = uses.filter((u) => !/@[0-9a-f]{40}$/.test(u));
    expect(byTag).toHaveLength(1);
    expect(byTag[0]).toMatch(/^slsa-framework\/slsa-github-generator\/\.github\/workflows\/generator_generic_slsa3\.yml@v\d+\.\d+\.\d+$/);
    expect(read(".github/workflows/release.yml")).toContain(`    uses: ${byTag[0]}\n`);
    expect(byId["e-pinned"]!.fig).toBe(`${uses.length - 1} of ${uses.length}`);
    expect(byId["e-pinned"]!.note).toContain("The other is the SLSA generator, by its release tag as its README requires.");
    expect(byId["e-pinned"]!.note).toContain(`Harden-Runner on ${uses.filter((u) => u.startsWith("step-security/harden-runner@")).length} of ${(wf.match(/^\s+runs-on:/gm) ?? []).length} CI jobs`);
    // Since 30 November the release, publish and deploy jobs block egress, so the note no longer says it blocks nothing.
    expect(wf).toMatch(/egress-policy: block/);
    expect(byId["e-pinned"]!.note).not.toContain("it blocks nothing yet");
    expect(byId["e-pinned"]!.note).toContain(`${json<{ components: unknown[] }>("docs/security/sbom.cdx.json").components.length} components; v1.2.0 the first release with Sigstore-signed attestations, SLSA Build Level 3 provenance on every release after it`);
    expect(read("docs/security/README.md")).toContain("SLSA Build Level 3 provenance, for releases after `v1.2.0` only");
    expect(read("docs/security/openssf-silver.md")).toContain("First signed release: https://github.com/agamemnon-coder/x402-business-agents/releases/tag/v1.2.0");
    expect(byId["e-stride"]!.fig).toBe(String(read("docs/security.md").split("\n").filter((l) => /^\| \d+[a-z]? \| .* \| [STRIDE](, [STRIDE])* \| /.test(l)).length));
    expect(byId["e-mapping"]!.fig).toBe(String((read("docs/security/SECURITY-MAPPING.md").match(/^\| C\d+ \|/gm) ?? []).length));
    expect(byId["e-mapping"]!.note.startsWith("Mapped, not certified")).toBe(true);
    expect(byId["e-requirements"]!.fig).toBe(String((read("docs/security/requirements.md").match(/^\| SR\d+ \|/gm) ?? []).length));
    expect(byId["e-continuity"]!.fig).toBe(String((read("GOVERNANCE.md").match(/\| In place since/g) ?? []).length));
    expect(byId["e-report"]!.fig).toBe(`${/Within (\d+) working days of the report \| We acknowledge it/.exec(read("SECURITY.md").replace(/\s+/g, " "))![1]}`);
  });

  it("says where each ran, claims nothing it did not run, and keeps the site's word rules", () => {
    // 21 Nov (Max: "security page is still not upgraded"): the page as it stands up to its limits (the hero, the
    // architecture and the six categories with every fold); the limits, with the judges' questions, are held elsewhere.
    const page = securityPage(), text = textOf(page.slice(page.indexOf("<main"), page.indexOf('id="limits"')));
    expect(items.filter((i) => i.tag === "doc").map((i) => i.id)).toEqual(["e-stride", "e-mapping", "e-requirements", "e-continuity", "e-report"]);
    expect(text).toContain("Test money only.");
    expect(text).not.toMatch(/stand-in|unsafe-inline/i);
    expect(text).not.toMatch(/\b\d+\s*\/\s*\d+\b/);
    expect(text.replace(/\bMapped, not certified\b/g, "")).not.toMatch(/\b(certified|certification|endorsed|approved by|compliant|audited by|partnered with)\b/i);
    expect(text).not.toMatch(/\bVisa\b/);
    expect(() => securityEvidence({ ...wall, groups: wall.groups.map((g) => ({ ...g, tiles: g.tiles.filter((t) => t.key !== "fuzzing") })) })).toThrow(/no tile fuzzing/);
  });

  it("is indexed, with the same records, in docs/security/README.md", () => {
    const readme = read("docs/security/README.md");
    const rel = (p: string) => (p.startsWith("docs/security/") ? p.slice("docs/security/".length) : `../../${p}`).replace(/^\.\.\/\.\.\/docs\//, "../");
    for (const i of items) expect({ id: i.id, linked: readme.includes(`(${rel(i.rec)}`) }).toEqual({ id: i.id, linked: true });
    expect(readme).toMatch(/^## How to verify$/m);
    // Its figures are the page's, each in bold in its row.
    for (const i of items) expect({ id: i.id, fig: readme.includes(`**${i.fig}**`) }).toEqual({ id: i.id, fig: true });
  });
});

// 4 Dec 2026 (owner: "put the security page on our site, where the Purser logo turns into a shield, animated, with
// visuals"): the hero's animated mark beside the heading with the four layers it names (src/redesign/securityHero.ts),
// then four layers of defence, what is still classical, and at the end how to report a vulnerability
// (src/redesign/securityDefences.ts). Every quote is the doc's, word for word; every figure is its record's.
describe("the mark turns into a shield; four layers of defence; what is still classical; how to report", () => {
  const page = securityPage(), main = /<main[\s\S]*<\/main>/.exec(page)![0], text = textOf(main);

  it("shows the animated mark in the hero, as an image with its own words, with no style or script of its own", () => {
    // 13 Dec 2026 (the owner on the live page: "make it much cleaner and better"): the shield alone beside the heading;
    // the four layers it names sit on the grid under the hero, with the four figures.
    const hero = main.slice(main.indexOf('<section class="sxh"'), main.indexOf('<ul class="sxstats"'));
    expect(hero).toContain(markArt("sxa"));
    expect(siteFigureHtml(icon, esc)).toContain(markArt("sxa"));
    expect(hero).toMatch(/<svg viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="Purser's mark turns into a shield[^"]+\(animated\)">/);
    expect(hero).not.toMatch(/<style|<script|\sstyle="/);
    for (const l of securityLayers()) expect(text).toContain(`${l.title} ${l.line}`);
    expect(page).toContain(MARK_ART_CSS);
    expect(SITE_HERO_CSS).toContain("@media (prefers-reduced-motion: reduce) { .sxm-lock, li.sxm-l { animation: none; } }");
    // The mark's colours follow the site's theme selectors, both ways.
    expect(SITE_HERO_CSS).toContain('@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .sxm {');
    expect(SITE_HERO_CSS).toContain(':root[data-theme="dark"] .sxm {');
    for (const css of [SITE_HERO_CSS, DEFENCES_CSS]) for (const m of css.matchAll(/font-size: ([\d.]+)px/g)) expect(Number(m[1])).toBeGreaterThanOrEqual(14);
  });

  it("runs: the hero, the four layers, what is still classical, the architecture, the categories, the limits, then how to report", () => {
    const order = ['class="sxm sxm-solo"', 'class="sxstats"', 'id="invariants"', 'id="defences"', 'id="hybrid"', 'id="classical"', 'id="arch"', 'id="c-approval"', 'id="s-notyet"', 'id="not-finished"', 'id="report"'].map((s) => page.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const id of ["defences", "classical", "report", "invariants"]) expect(main).toMatch(new RegExp(`<a (?:class="[^"]*" )?href="#${id}">`));
  });

  it("gives each layer in its doc's words, one figure from its record, and the evidence it rests on", () => {
    const ds = securityDefences(), items = evidenceItems(), f = pqFacts();
    expect(ds.map((d) => [d.id, d.title])).toEqual([["d-money", "The money path"], ["d-pq", "Post-quantum"], ["d-ai", "AI-model defences"], ["d-supply", "Supply chain"]]);
    for (const d of ds) {
      for (const q of d.quotes) { expect(quoteOk(q)).toBe(q); expect(text).toContain(`“${q.quote}”`); }
      expect(d.evidence.length).toBeGreaterThanOrEqual(3);
      for (const e of d.evidence) expect(main).toContain(`href="${REPO}${e.to}"`);
      expect(main).toContain(`<b>${esc(d.fig.fig)}</b><span>${esc(d.fig.label)}</span>`);
    }
    const fig = (id: string) => ds.find((d) => d.id === id)!.fig.fig;
    expect(fig("d-money")).toBe(items.find((i) => i.id === "e-chaos")!.fig);
    expect(fig("d-ai")).toBe(items.find((i) => i.id === "e-hostile")!.fig);
    expect(fig("d-supply")).toBe(items.find((i) => i.id === "e-pinned")!.fig);
    expect(fig("d-pq")).toBe(countOf(f.tlsHosts, f.tlsOf));
    expect(() => quoteOk({ doc: "docs/assurance.md", quote: "A model approves a payment." })).toThrow(/no longer says/);
  });

  it("says plainly what is still classical, in post-quantum.md's words, with the algorithms read from it", () => {
    const c = stillClassical(), f = pqFacts();
    // Since 4 Dec 2026 a money row's intent is hybrid (post-quantum.md's table): no longer on the list; a doc that says it
    // is classical again is refused until the list has its row back.
    expect(c.rows.map((r) => [r.what, r.alg])).toEqual([["Passkeys, on every approval", f.passkey], ["Web Push, partners' tokens, the testnet chain", "ECDH P-256 · RSA · secp256k1"]]);
    expect([f.passkey, f.intent]).toEqual(["ES256", "Ed25519 + ML-DSA-65"]);
    expect(() => stillClassical({ ...f, intent: "Ed25519" })).toThrow(/money row's intent is Ed25519 alone/);
    for (const q of [c.intro, c.library, ...c.rows.flatMap((r) => [r.why, r.meanwhile, ...(r.then ? [r.then] : [])])]) { expect(quoteOk(q)).toBe(q); expect(text).toContain(`“${q.quote}”`); }
    expect(read("docs/security/cbom.cdx.json")).toMatch(/secp256k1/);
    expect(() => otherClassical(read("docs/security/post-quantum.md").replace("ECDH P-256, RSA, secp256k1 | Classical", "ECDH P-256 | Hybrid"))).toThrow(/other classical/);
  });

  it("says how to report, with SECURITY.md's own timeline and GitHub's private form; refuses a SECURITY.md that changed it", () => {
    const t = reportTimeline();
    expect(t).toEqual({ ack: ROOT_FACTS.security.ackDays, assess: ROOT_FACTS.security.assessDays, disclose: ROOT_FACTS.security.discloseDays });
    const report = main.slice(main.indexOf('id="report"'));
    expect(report).toContain(`href="${ADVISORY_NEW}"`);
    expect(report).toContain(`href="${REPO}SECURITY.md"`);
    expect(report).toContain('href="https://kit11.max-31b.workers.dev/.well-known/security.txt"');
    expect(read("SECURITY.md")).toContain("https://kit11.max-31b.workers.dev/.well-known/security.txt");
    expect(textOf(report)).toContain(`Within ${t.ack} working days`);
    expect(textOf(report)).toContain("“Never report a vulnerability in a public issue, pull request or discussion.”");
    expect(() => reportTimeline(read("SECURITY.md").replace("| Within 3 working days of the report |", "| Soon |"))).toThrow(/acknowledged/);
  });
});

// 4 Dec 2026 (owner: Purser Security its own place on the site): the trust globe, the seven layers, the six cards and their
// PDF, every file served by the site itself. 13 Dec 2026 (the owner on the live page: "make it much cleaner and better":
// green and orange everywhere, a clipped wordmark and a hard black band): those rendered pictures carry the green, the
// orange and the clipped wordmark, so the page no longer shows them; the site still serves every file (the README and
// the docs link them). In their place, the seven money-path invariants as layers, each with the function that holds it
// and its tests, and the post-quantum hybrid as a drawing.
describe("/security's visuals: the files still served; the money path as seven layers on the page", () => {
  const pages = buildPages() as Pages;
  const html = pages.security!;
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";

  it("shows the seven invariants, each with the function that holds it (defined in its file) and its tests (that exist)", () => {
    expect(INVARIANTS).toHaveLength(7);
    expect(checkInvariants()).toBe(INVARIANTS);
    for (const i of INVARIANTS) {
      expect(read(i.file)).toMatch(new RegExp(`export (?:async )?(?:function|class|const) ${i.fn}\\b`));
      expect(main).toContain(`id="${i.id}"`);
      expect(main).toContain(`href="${REPO}${i.file}"`);
      for (const t of i.tests) { expect(exists(t)).toBe(true); expect(main).toContain(`href="${REPO}${t}"`); }
    }
    // A function that moved is an error where the page is built, never a stale link.
    expect(() => checkInvariants([{ ...INVARIANTS[0]!, fn: "approveByModel" }])).toThrow(/no longer defines approveByModel/);
    expect(() => checkInvariants([{ ...INVARIANTS[0]!, tests: ["test/no-such.test.ts"] }])).toThrow(/no test file/);
  });

  it("draws the hybrid with the scheme's names from post-quantum.md, and keeps the passkeys said as classical", () => {
    const f = pqFacts(), h = hybridLayouts(f);
    expect(h.wide.nodes.map((n) => n.title)).toEqual(["A record", ...f.schemeWords.split(" + "), "Both verify"]);
    expect(h.label).toContain(`still classical (${f.passkey})`);
    expect(main).toContain('id="hybrid"');
  });

  it("serves every visual from the site, with its type, though the page no longer shows the rendered pictures", async () => {
    for (const [name, v] of Object.entries(SECURITY_VISUALS)) {
      const res = pageResponse(new Request(`https://x.test/assets/${name}`), pages);
      expect({ name, status: res?.status, type: res?.headers.get("content-type")?.split(";")[0] }).toEqual({ name, status: 200, type: v.type });
      expect(exists(v.file)).toBe(true);
    }
    expect(main).not.toMatch(/security-trust-globe|security-card-|sxv-globe/);
    expect(main).not.toMatch(/<iframe|three(\.module)?\.js|cdn\.jsdelivr/);
    const d = cardsData();
    expect(d.cards.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(globeAlt()).toMatch(/integrated, not live/);
  });

  it("uses Purser's colours: no orange, and the green of the design system set to Purser's blue on the page", () => {
    expect(COPPER).toEqual({ light: "#57627a", dark: "#8494b8" });
    expect(CALM_CSS).toContain("main.secp { --ok: #6ea0ff;");
    expect(html).not.toMatch(/#e3a06a|#a0581f|52,211,153|14,159,110|#f5b544/);
  });
});

/** A WebP's width and height, from its header (lossy VP8, lossless VP8L or extended VP8X). */
function webpSize(b: Buffer): [number, number] {
  const kind = b.toString("ascii", 12, 16);
  if (kind === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === "VP8L") { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  if (kind === "VP8X") return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  throw new Error(`not a WebP (${kind})`);
}

// 4 Dec 2026, later (owner: the hero "should get its own background that clearly fits the theme of security,
// post-quantum and passkeys"; the trust globe "looks low quality, blurry or soft on a large screen").
describe("/security's own hero background and a sharp globe", () => {
  const pages = buildPages() as Pages;
  const main = /<main[\s\S]*<\/main>/.exec(pages.security!)?.[0] ?? "";
  const hero = main.slice(main.indexOf('class="sxh"'), main.indexOf("</section>", main.indexOf('class="sxh"')));

  // 13 Dec 2026 (the owner: "make it much cleaner"): the shield stands alone; the lattice and hash chain stay in the
  // README's picture (src/redesign/securityHero.ts siteFigureHtml), not in the page's hero.
  it("draws the lattice, the hash chain and the glow as one inline SVG, hidden from readers, no words, no script; the hero shows the shield alone", () => {
    const svg = backdropSvg("sxb");
    expect(siteFigureHtml(icon, esc)).toContain(`<span class="sxm-sv">${svg}<svg viewBox="0 0 200 200"`);
    expect(hero).not.toContain(svg);
    expect(svg).toMatch(/^<svg class="sxb" width="1" height="1" overflow="visible" aria-hidden="true" focusable="false">/);
    expect(svg).not.toMatch(/<text|<image|<foreignObject|href=|<script/);
    expect(svg).toContain(`patternTransform="matrix(${BASIS.b1[0]} ${BASIS.b1[1]} ${BASIS.b2[0]} ${BASIS.b2[1]} `);
    expect((svg.match(/class="sxb-blk/g) ?? []).length).toBe(CHAIN.length);
    // 13 Dec 2026: no network behind the hero; the site's silk light, outside <main>, is the page's one canvas.
    expect(main.match(/<canvas\b[^>]*>/g)).toBeNull();
    expect(pages.security!.match(/<canvas\b[^>]*>/g)).toEqual(['<canvas class="silk" aria-hidden="true">']);
    expect(main).not.toMatch(/sx-wave/);
  });

  it("stands still for a reader who asks for reduced motion, and has its colours for light and dark", () => {
    expect(BACKDROP_CSS).toContain("@media (prefers-reduced-motion: reduce) { .sxm-sv > svg.sxb, .sxb-glow, .sxb-run { animation: none; } }");
    expect(BACKDROP_CSS).toContain('@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .sxm-sv > svg.sxb {');
    expect(BACKDROP_CSS).toContain(':root[data-theme="dark"] .sxm-sv > svg.sxb {');
    expect(pages.security).toContain(BACKDROP_CSS);
  });

  it("serves the globe at 1x and 2x of each shape, each file the size its srcset says, from the same render", () => {
    for (const [name, w] of [...GLOBE.wide, ...GLOBE.phone]) {
      const v = SECURITY_VISUALS[name]!;
      const [fw, fh] = webpSize(readFileSync(new URL(`../${v.file}`, import.meta.url)));
      expect({ name, w: fw }).toEqual({ name, w });
      expect({ name, ratio: fh / fw }).toEqual({ name, ratio: name.includes("x1800") || name.includes("x900") ? 9 / 16 : 1 });
    }
  });
});
