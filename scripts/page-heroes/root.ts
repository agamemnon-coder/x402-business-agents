// The root group's page pictures (2 December 2026, owner, on the GitHub iPhone app: every page in the README's contents
// "strakker, betere visuals, architectuur, animerend"; the app shows Mermaid as raw code). One animated picture per page,
// dark and light, drawn for a phone first with scripts/page-kit.ts, each showing what the page's Mermaid blocks show:
// - governance: how a change gets into main (propose, the 11 required checks, the maintainer's review, merge), and the
//   three other paths the page draws: a release, a second maintainer, continuity.
// - roadmap: the releases so far, the five intents, and real customer money only after the go-live list.
// - security: a private report's five steps, from acknowledgement to the published advisory and the credit.
// - judges: the 2-minute path: /judge, /try (the agent pays alone; above the limit you sign; one cent changed is refused),
//   /proof, and the offline check.
// - airwallex: the main run's P-0005 at Airwallex: the quote for the shortfall, the CFO's signature, the payout carrying
//   the signed hash, read back three days later.
// Every name and number comes from FACTS, which test/page-heroes-root.test.ts checks against the code and the records.
// `npx tsx scripts/page-heroes/root.ts` writes docs/assets/pages/<slug>-{dark,light}.svg.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { C, esc, FONT, frame, eyebrow, icon, mono, MONO, pageFile, type Pal, type Theme, type Tone } from "../page-kit.js";

/** What the pictures state, each checked against the code or a record by test/page-heroes-root.test.ts. */
export const FACTS = {
  governance: {
    /** The checks the ruleset on main requires (GOVERNANCE.md), each a job in .github/workflows. */
    requiredChecks: ["test", "judge", "firefox", "webkit", "security", "secrets", "formal", "formal-dafny", "reuse", "sign-off", "threat-model", "Dependency review", "verify-windows"],
    /** The one code owner in .github/CODEOWNERS. */
    owner: "@agamemnon-coder",
    /** dco.yml's BLOCKING. */
    dcoBlocking: false,
  },
  roadmap: {
    /** The releases in ROADMAP.md's "Shipped so far" table: the versions a row names, and its date cell. */
    releases: [
      { versions: ["v1.0-submission"], date: "8 Nov 2026" },
      { versions: ["v1.1-submission"], date: "15 Nov 2026" },
      { versions: ["v1.2.0"], date: "19 Nov 2026" },
      { versions: ["v1.3.0", "v1.3.2"], date: "20 Nov 2026" },
      { versions: ["v1.4.0"], date: "21 Nov 2026" },
      { versions: ["v1.5.0"], date: "26 Nov 2026" },
      { versions: ["v1.5.1", "v1.5.4"], date: "26 and 27 Nov 2026" },
      { versions: ["v1.6.0"], date: "1 Dec 2026" },
      { versions: ["v1.6.1"], date: "1 and 2 Dec 2026" },
      { versions: ["v1.7.0", "v1.7.1"], date: "2 and 3 Dec 2026" },
      // v1.8.0 has no chip: tagged on 5 Dec 2026 but never published (its release gate failed); v1.8.1 ships its work.
      { versions: ["v1.8.1"], date: "5 Dec 2026" },
    ],
    /** The numbered intents under "What the project intends to do", in order, as their bold titles begin. */
    intents: ["Close the list before real money", "Make the record checkable offline", "Release properly", "Grow beyond one maintainer", "Keep the evidence honest"],
  },
  security: { ackDays: 3, assessDays: 10, discloseDays: 90 },
  judges: { tourStops: 7, commands: ["judge", "verify-approval"] },
  airwallex: {
    proposal: "P-0005", invoice: "SLL-2026-11", amount: "240.00", currency: "EUR", method: "SWIFT",
    buy: "110.00", sell: "124.29", approvedAt: "11:31:18", hash: "797d4483594fc4f6585466f39bb3f9e4ad4200c85b82d5b7dc078527dcababcd",
    fee: "13.42", readBackOn: "2026-11-06",
  },
} as const;

export type Step = { n: string; ic: string; title: string; code: string; tone?: Tone; sub?: string };
export const X = 52;
const CX = 88, W = 522;

/** Numbered steps on a lit rail (as in the developer pages' pictures): a card per step, a title and one line of code. */
export function rail(c: Pal, steps: readonly Step[], top: number, h = 84, gap = 12): { svg: string; end: number } {
  const y = (i: number) => top + i * (h + gap);
  const r0 = y(0) + h / 2, r1 = y(steps.length - 1) + h / 2;
  const cards = steps.map((s, i) => {
    const yy = y(i), col = s.tone === "green" ? c.ok : s.tone === "red" ? c.bad : c.accent, lit = s.tone === "green" || s.tone === "red";
    const is = Math.round(h * 0.5);
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${h}" rx="18" fill="${c.card}" stroke="${lit ? col : c.line}" stroke-opacity="${lit ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 18, yy + (h - is) / 2, is, s.tone ?? "blue") +
      `<text x="${CX + 34 + is}" y="${yy + h / 2 - 5}" font-family="${FONT}" font-size="18" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      mono(c, CX + 34 + is, yy + h / 2 + 19, s.code, col, 13, 600) +
      `<circle cx="${X}" cy="${yy + h / 2}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + h / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${esc(s.n)}</text>`;
  }).join("");
  const svg = `<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}`;
  return { svg, end: y(steps.length - 1) + h };
}

/** A full-width card with an icon, a bold line and a line of code: the closing rule, or a path beside the main one. */
export function note(c: Pal, y: number, ic: string, title: string, line: string, tone: Tone = "blue", x = 30, w = 580): string {
  const col = tone === "green" ? c.ok : tone === "red" ? c.bad : c.line;
  return `<rect x="${x}" y="${y}" width="${w}" height="62" rx="16" fill="${c.card}" stroke="${col}" stroke-opacity="${tone === "blue" ? 1 : 0.5}"/>` +
    icon(ic, x + 14, y + 13, 36, tone) +
    `<text x="${x + 64}" y="${y + 27}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(title)}</text>` +
    mono(c, x + 64, y + 48, line, c.sub, 12.5, 500);
}

export const label = (c: Pal, y: number, t: string) => `<text x="30" y="${y}" font-family="${MONO}" font-size="12" font-weight="700" letter-spacing="2" fill="${c.faint}">${esc(t)}</text>`;
export const foot = (c: Pal, y: number, t: string) => `<text x="30" y="${y}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(t)}</text>`;
export const halo = (cy: number, ry: number) => `<ellipse class="halo" cx="330" cy="${cy}" rx="320" ry="${ry}" fill="url(#h)"/>`;

// ---------------------------------------------------------------- GOVERNANCE.md

export function governanceSvg(theme: Theme): string {
  const c = C[theme], g = FACTS.governance, chk = g.requiredChecks;
  const r = rail(c, [
    { n: "1", ic: "doc", title: "Propose", code: "an issue, or a pull request + template" },
    { n: "2", ic: "shield", title: `${chk.length} required checks in CI`, code: `${chk.slice(0, 5).join(" · ")} …` },
    { n: "3", ic: "face", title: "The maintainer reviews", code: `against CONTRIBUTING.md · ${g.owner}` },
    { n: "4", ic: "flow", title: "Merge", code: "squash or merge commit · npm run changelog", tone: "green" },
  ], 104);
  const p = r.end + 46;
  const body = `
${eyebrow(c, "GOVERNANCE · ONE MAINTAINER", "How a change gets into main")}
${halo((104 + r.end) / 2, 240)}
${r.svg}
${label(c, r.end + 32, "AND THE THREE OTHER PATHS")}
${note(c, p, "bolt", "A release", "version → notes → signed tag → release.yml → Sigstore")}
${note(c, p + 74, "plug", "A second maintainer (vacant)", "a month of work → public issue → access → review rule")}
${note(c, p + 148, "lock", "If the maintainer is gone", "sealed note → GitHub, Cloudflare, statement → a week", "green")}
${foot(c, p + 238, `Anyone proposes; only the maintainer merges. AI drafts, never merges.`)}`;
  return frame(c, 640, p + 262, `How a change gets into main: 1, propose an issue or a pull request with the template; 2, CI runs the ${chk.length} checks the ruleset requires (${chk.join(", ")}); 3, the maintainer, ${g.owner}, reviews against CONTRIBUTING.md; 4, merge, the changelog generated. The three other paths: a release (version, notes, a signed tag, release.yml, attested through Sigstore); a second maintainer, vacant (a month of work, a public issue, access, then a code owner's review required); if the maintainer is gone, the sealed note reaches GitHub, Cloudflare and the written statement, so the project goes on within a week. Anyone proposes; only the maintainer merges; AI assistants draft and never merge.`, body);
}

// ---------------------------------------------------------------- ROADMAP.md

/** A release's chip text: "v1.3.0 – v1.3.2", and its date without the year: "26–27 Nov". */
export const chipVersion = (v: readonly string[]) => v.join(" – ");
export const chipDate = (d: string) => d.replace(/ 2026$/, "").replace(/^(\d+) (?:and|to) (\d+)/, "$1–$2");

/** Under each intent: what it is, then its status as ROADMAP.md marks it (next, ongoing with every release, or needs a second person). */
export const INTENT_LINES = ["docs/go-live.md, then accepted risks · next", "a Merkle log with offline proofs · next", "SemVer · attested artefacts · every release", "a second maintainer · needs a second person", "every figure from a run record · every release"];

export function roadmapSvg(theme: Theme): string {
  const c = C[theme], rm = FACTS.roadmap;
  const cw = 185, ch = 58, top = 120;
  const chips = [...rm.releases.map((r) => ({ d: chipDate(r.date), v: chipVersion(r.versions), now: false })), { d: "today", v: "test money only", now: true }].map((k, i) => {
    const x = 30 + (i % 3) * (cw + 12), y = top + Math.floor(i / 3) * (ch + 10);
    const col = k.now ? c.accent : c.ok;
    return `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="14" fill="${c.card}" stroke="${k.now ? col : c.line}" stroke-opacity="${k.now ? 0.5 : 1}"/>` +
      (k.now ? `<circle class="ping" cx="${x + 18}" cy="${y + 20}" r="5" fill="${col}"/>` : "") +
      `<circle cx="${x + 18}" cy="${y + 20}" r="4" fill="${col}"/>` +
      mono(c, x + 30, y + 24, k.d, c.faint, 12, 600) +
      `<text x="${x + 14}" y="${y + 45}" font-family="${FONT}" font-size="14.5" font-weight="800" fill="${k.now ? col : c.title}">${esc(k.v)}</text>`;
  }).join("");
  const rows = Math.ceil((rm.releases.length + 1) / 3); // every chip's row (four: eleven chips, v1.7.0 and v1.7.1 sharing one since v1.8.0, and today)
  const gridEnd = top + rows * ch + (rows - 1) * 10;
  const r = rail(c, rm.intents.map((t, i) => ({ n: String(i + 1), ic: ["shield", "log", "bolt", "plug", "book"][i]!, title: t.replace("Make the record checkable offline", "A record checkable offline"), code: INTENT_LINES[i]! })), gridEnd + 52, 72, 10);
  const nb = r.end + 16;
  const body = `
${eyebrow(c, "ROADMAP · INTENT, NOT DATES", "Shipped so far, and what comes next")}
${label(c, top - 10, "SHIPPED · NOVEMBER 2026")}
${chips}
${label(c, gridEnd + 34, "NEXT · FROM NOW TO THE END OF 2027")}
${halo((gridEnd + r.end) / 2, 260)}
${r.svg}
${note(c, nb, "bank", "Only then: real customer money", "after the go-live list and an outside security audit", "red")}`;
  return frame(c, 640, nb + 92, `Shipped so far, and what comes next. Shipped so far in 2026: ${rm.releases.map((x) => `${chipVersion(x.versions)} (${chipDate(x.date)})`).join(", ")}; today, test money only. Next, intent and not dates: ${rm.intents.map((t, i) => `${i + 1}, ${t.toLowerCase()} (${INTENT_LINES[i]!.replace(/ · /g, ", ")})`).join("; ")}. Only then real customer money: after the go-live list and an outside security audit.`, body);
}

// ---------------------------------------------------------------- SECURITY.md

export function securitySvg(theme: Theme): string {
  const c = C[theme], s = FACTS.security;
  const top = 104;
  const head = note(c, top, "lock", "You report privately", "Security → Advisories → Report a vulnerability", "red");
  const r = rail(c, [
    { n: "1", ic: "chat", title: "Acknowledge", code: `within ${s.ackDays} working days` },
    { n: "2", ic: "shield", title: "Assess", code: `within ${s.assessDays} working days: in scope? severity?` },
    { n: "3", ic: "lock", title: "Fix in private", code: "private fork · a regression test, red first" },
    { n: "4", ic: "bolt", title: "Release a PATCH", code: "test preview redeployed if affected", tone: "green" },
    { n: "5", ic: "doc", title: "Disclose", code: `the advisory published, within ${s.discloseDays} days`, tone: "green" },
  ], top + 90, 80, 12);
  const end = r.end + 16;
  const body = `
${eyebrow(c, "PRIVATE REPORT · COORDINATED DISCLOSURE", "From your report to the advisory")}
${halo((top + r.end) / 2, 260)}
<path class="in" d="M${X} ${top + 62} V${top + 90 + 40}" stroke="${c.bad}" stroke-width="2" opacity=".7"/>
${head}
${r.svg}
${note(c, end, "book", "Credit, by name", "in the advisory and the release notes", "green")}
${foot(c, end + 90, "Never a public issue · test money only: do not test with real credentials")}`;
  return frame(c, 640, end + 112, `From your report to the advisory: you report privately through GitHub's private vulnerability reporting; 1, acknowledged within ${s.ackDays} working days; 2, assessed within ${s.assessDays} working days, in scope and how severe; 3, fixed in private in the advisory's private fork, with a regression test that fails before the fix; 4, a PATCH release, the test preview redeployed if affected; 5, the advisory published, normally within ${s.discloseDays} days; the reporter credited by name in the advisory and the release notes. Never a public issue; test money only.`, body);
}

// ---------------------------------------------------------------- JUDGES.md

export function judgesSvg(theme: Theme): string {
  const c = C[theme], j = FACTS.judges;
  const r = rail(c, [
    { n: "1", ic: "flow", title: "/judge: the tour", code: `${j.tourStops} stops, one sentence each` },
    { n: "2", ic: "ai", title: "/try: your test company", code: "a small invoice: the agent pays alone" },
    { n: "3", ic: "face", title: "Above the limit, you sign", code: "your passkey over the exact terms", tone: "green" },
    { n: "4", ic: "shield", title: "Change one cent", code: "refused · nothing paid", tone: "red" },
    { n: "5", ic: "log", title: "/proof: every figure", code: "each tile opens its run record", tone: "green" },
  ], 104);
  const nb = r.end + 16;
  const body = `
${eyebrow(c, "FOR JUDGES · 2 MINUTES · TEST MONEY", "The 2-minute path")}
${halo((104 + r.end) / 2, 280)}
${r.svg}
${note(c, nb, "lock", "Verify it yourself: offline, no keys", `npm run ${j.commands[0]} -- --check · npm run ${j.commands[1]}`)}
${foot(c, nb + 90, "Live calls on sandboxes and testnets · test money only")}`;
  return frame(c, 640, nb + 112, `The 2-minute path for judges: 1, /judge, the tour on Home, ${j.tourStops} stops with one sentence each; 2, /try, your own test company, where the agent pays a small invoice alone within its limit; 3, above the limit you sign the exact terms with your passkey; 4, change one cent and it is refused, nothing paid; 5, /proof, every figure with the run record it is read from. Verify it yourself offline with no keys: npm run ${j.commands[0]} -- --check and npm run ${j.commands[1]}. Test money only.`, body);
}

// ---------------------------------------------------------------- docs/airwallex.md

export function airwallexSvg(theme: Theme): string {
  const c = C[theme], a = FACTS.airwallex;
  const r = rail(c, [
    { n: "1", ic: "ai", title: `Treasury agent plans ${a.proposal}`, code: `${a.invoice} · ${a.currency} ${a.amount} by ${a.method}` },
    { n: "2", ic: "flow", title: "A quote for the shortfall only", code: `fx/quotes/create · EUR ${a.buy} for USD ${a.sell}` },
    { n: "3", ic: "face", title: "The CFO signs with Face ID", code: `SHA-256 of the exact terms · ${a.approvedAt} UTC`, tone: "green" },
    { n: "4", ic: "bank", title: "Convert, then pay once", code: "transfers/create { metadata.approval_sha256 }" },
    { n: "5", ic: "doc", title: "PAID, and read back 6 Nov", code: `GET /transfers/{id} → ${a.hash.slice(0, 8)}… · fee ${a.fee}`, tone: "green" },
  ], 104);
  const nb = r.end + 16;
  const body = `
${eyebrow(c, "AIRWALLEX SANDBOX · MAIN RUN · 3 NOV", "The signed hash, in Airwallex's record")}
${halo((104 + r.end) / 2, 280)}
${r.svg}
${note(c, nb, "lock", "Same hash at Airwallex as the CFO signed", "npm run verify: also fails on amount, quote or fee", "green")}
${foot(c, nb + 90, "Sandbox only: PAID is the sandbox's simulation · test money")}`;
  return frame(c, 640, nb + 112, `The signed hash in Airwallex's own record, main run of 3 November: 1, the Treasury agent plans ${a.proposal}, invoice ${a.invoice}, ${a.currency} ${a.amount} by ${a.method}; 2, an FX quote for the shortfall only, EUR ${a.buy} for USD ${a.sell}; 3, the CFO signs the SHA-256 of the exact terms with Face ID at ${a.approvedAt} UTC; 4, Purser converts, then creates the transfer once with metadata.approval_sha256; 5, PAID (simulated by the sandbox), fee EUR ${a.fee}, and read back with GET /transfers/{id} on 6 November: the same hash, ${a.hash.slice(0, 8)}. npm run verify also fails on a different amount, quote or fee. Test money only.`, body);
}

// ---------------------------------------------------------------- registry

export const ROOT_PICTURES = {
  governance: governanceSvg, roadmap: roadmapSvg, security: securitySvg, judges: judgesSvg, airwallex: airwallexSvg,
} as const;
export type Slug = keyof typeof ROOT_PICTURES;

/** Where each page shows its picture: right under the line `after` (the header's closing tag), with its alt text. */
export const ROOT_PAGES: readonly { page: string; slug: Slug; after: string; alt: string }[] = [
  { page: "GOVERNANCE.md", slug: "governance", after: "</div>", alt: "How a change gets into main: propose, the required checks in CI, the maintainer's review, merge; and a release, a second maintainer and continuity if the maintainer is gone (animated)" },
  { page: "ROADMAP.md", slug: "roadmap", after: "</div>", alt: "Shipped so far, release by release, then the five intents; real customer money only after the go-live list and an outside security audit (animated)" },
  { page: "SECURITY.md", slug: "security", after: "</div>", alt: `From your private report to the advisory: acknowledged within ${FACTS.security.ackDays} working days, assessed within ${FACTS.security.assessDays}, fixed in private, a PATCH release, disclosed within ${FACTS.security.discloseDays} days, with credit (animated)` },
  { page: "JUDGES.md", slug: "judges", after: "</div>", alt: "The 2-minute path: the /judge tour, your own test company on /try, sign above the limit, one cent changed is refused, every figure on /proof; verify offline (animated)" },
  { page: "docs/airwallex.md", slug: "airwallex", after: "</div>", alt: "The main run at Airwallex: P-0005, a quote for the shortfall, the CFO's Face ID, the payout carrying the signed hash, read back (animated)" },
];

export function rootSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slug, draw] of Object.entries(ROOT_PICTURES)) for (const t of ["dark", "light"] as const) out[pageFile(slug, t)] = draw(t);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(rootSvgs())) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, s); }
}
