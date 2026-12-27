// The root group's pages (GOVERNANCE.md, ROADMAP.md, SECURITY.md, JUDGES.md, docs/airwallex.md), 2 December 2026, owner
// on the GitHub iPhone app: a tight centred header with true badges, and an animated picture under it that shows what the
// page's Mermaid blocks show (the app draws Mermaid as code). scripts/page-heroes/root.ts draws the pictures; this file
// holds that the files are what it draws, that each page shows its picture right under the header, that every number
// and name in a picture is the code's or a record's, that the header's badges and jump links lead somewhere real, and
// that the pictures keep the kit's rules (no script, nothing outside, reduced motion, small).
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { C, pagePicture, stripTags, svgRules } from "../scripts/page-kit.js";
import { FACTS, INTENT_LINES, ROOT_PAGES, chipDate, rootSvgs } from "../scripts/page-heroes/root.js";
import { TOUR_STOPS } from "../src/redesign/tour.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

/** A page with its badges as shields.io's addresses: the notation these rules are written in (src/ui/ownBadges.ts). */
const read = (p: string) => shieldsForm(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const json = <T>(p: string) => JSON.parse(read(p)) as T;

/** GitHub's heading anchors in a Markdown page (outside code fences). */
function anchors(md: string): Set<string> {
  const out = new Set<string>(), seen = new Map<string, number>();
  for (const line of md.replace(/^```[\s\S]*?^```/gm, "").split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*$/.exec(line);
    if (!h) continue;
    const base = stripTags(h[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")).replace(/[*`]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    out.add(k ? `${base}-${k}` : base);
  }
  return out;
}
/** The centred header: everything before its closing </div>. */
const header = (md: string) => md.slice(0, md.indexOf("\n</div>\n"));
/** A badge in the header: [![alt](image)](target). */
const badges = (head: string) => [...head.matchAll(/\[!\[([^\]]+)\]\((https:\/\/[^)]+)\)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1]!, img: m[2]!, href: m[3]! }));
/** The jump row: the header's last line, links to the page's own headings. */
const jumps = (head: string) => [...head.trim().split("\n").at(-1)!.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => ({ text: m[1]!, href: m[2]! }));
/** Where a link in a page leads: a file, and a heading in it (if any). */
function resolves(page: string, href: string): boolean {
  if (/^https:\/\//.test(href)) return /^https:\/\/(github\.com\/agamemnon-coder\/x402-business-agents\/|www\.bestpractices\.dev\/projects\/16923$|scorecard\.dev\/viewer\/\?uri=github\.com\/agamemnon-coder\/x402-business-agents$)/.test(href);
  const [file, anchor] = href.split("#", 2) as [string, string | undefined];
  const dest = file ? posix.join(posix.dirname(page), file) : page;
  if (!exists(dest)) return false;
  return !anchor || !dest.endsWith(".md") || anchors(read(dest)).has(anchor);
}

describe("the root group's page pictures", () => {
  it("are what the generator draws", () => {
    const svgs = rootSvgs();
    expect(Object.keys(svgs)).toHaveLength(ROOT_PAGES.length * 2);
    for (const [f, svg] of Object.entries(svgs)) expect({ f, same: exists(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("keep the kit's rules: no script, nothing outside, reduced motion, an animation, a label, under 16 KB", () => {
    for (const [f, svg] of Object.entries(rootSvgs())) {
      expect({ f, broken: svgRules(svg) }).toEqual({ f, broken: [] });
      expect({ f, animated: /@keyframes/.test(svg) && /class="(rail|pkt)"/.test(svg) }).toEqual({ f, animated: true });
    }
  });

  for (const p of ROOT_PAGES) it(`${p.page}: shows its picture right under the header, and its paths resolve`, () => {
    const lines = read(p.page).split("\n"), dir = posix.dirname(p.page);
    const pic = pagePicture(p.slug, dir, p.alt);
    expect(lines[lines.indexOf(p.after) + 1]).toBe("");
    expect(lines[lines.indexOf(p.after) + 2]).toBe(pic);
    for (const src of [...pic.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: exists(posix.join(dir, src)) }).toEqual({ src, there: true });
    // Every Mermaid block on the page comes after the picture that shows it (the app shows Mermaid as code).
    const md = read(p.page);
    expect(md.indexOf("```mermaid") === -1 || md.indexOf(pic) < md.indexOf("```mermaid")).toBe(true);
  });

  for (const p of ROOT_PAGES) it(`${p.page}: the header has 3 to 12 badges, each leading somewhere real, and 3 to 6 jump links to real headings`, () => {
    const md = read(p.page), head = header(md), b = badges(head), j = jumps(head), own = anchors(md);
    // 2 Dec (owner: "voeg badges toe"): up to two rows of badges; the second row holds CI, Scorecard and the like.
    expect({ page: p.page, n: b.length, ok: b.length >= 3 && b.length <= 12 }).toEqual({ page: p.page, n: b.length, ok: true });
    for (const x of b) expect({ badge: x.alt, href: x.href, resolves: resolves(p.page, x.href) }).toEqual({ badge: x.alt, href: x.href, resolves: true });
    expect({ page: p.page, n: j.length, ok: j.length >= 3 && j.length <= 6 }).toEqual({ page: p.page, n: j.length, ok: true });
    for (const x of j) expect({ jump: x.text, to: x.href, heading: x.href.startsWith("#") && own.has(x.href.slice(1)) }).toEqual({ jump: x.text, to: x.href, heading: true });
  });
});

// 22 Dec 2026 (the owner: the README in the site's look): these five, the README's architecture picture
// (scripts/docs-anim.ts, architecture-live) and its small demo in the site's ink and teal (the kit's C); none of the old
// navy, blues or greens; red only for a refusal.
const OLD_LOOK = /#(?:5996f9|6ea0ff|a8c6ff|2b5bd7|071433|34d399|3ccf82|0b7d43|5ee0a0|14935a|0a7a46|10b981|047857|15803d|22c55e|16a34a|059669|6ee7b7|4ade80|86efac|a7f3d0|1a7f37|3fb950)\b/i;
describe("the site's colours, none of the old look", () => {
  it("the root group's pictures, the README's architecture picture and the small demo use the kit's teal; red only where a refusal is drawn", () => {
    for (const [f, svg] of Object.entries(rootSvgs())) {
      expect({ f, old: OLD_LOOK.exec(svg)?.[0] ?? null }).toEqual({ f, old: null });
      expect({ f, teal: svg.includes(C[f.endsWith("-dark.svg") ? "dark" : "light"].ok) }).toEqual({ f, teal: true });
    }
    for (const t of ["dark", "light"]) expect({ t, old: OLD_LOOK.exec(read(`docs/assets/anim/architecture-live-${t}.svg`))?.[0] ?? null }).toEqual({ t, old: null });
    // The README's small demo and its step cards (scripts/readme-demo-svg.ts): paid in teal, refused in red.
    for (const f of ["demo-light", "demo-dark", "demo-narrow-light", "demo-narrow-dark", "step-try", "step-proof"]) expect({ f, old: OLD_LOOK.exec(read(`docs/assets/readme/${f}.svg`))?.[0] ?? null }).toEqual({ f, old: null });
    // Red (the kit's "bad") only for a refusal: JUDGES.md's "Change one cent: refused" and ROADMAP.md's "real customer
    // money only after the go-live list"; none in the pictures that draw no refusal.
    for (const t of ["dark", "light"] as const) for (const slug of ["governance", "airwallex"]) expect(rootSvgs()[`docs/assets/pages/${slug}-${t}.svg`]).not.toMatch(/fill="url\(#icr\)"/);
  });
});

describe("what the pictures and the badges state is the code's and the records'", () => {
  it("GOVERNANCE.md: the 14 required checks are CI jobs, as the record of the settings names them, one code owner, the DCO check advisory, the second maintainer vacant", () => {
    const md = read("GOVERNANCE.md").replace(/\s+/g, " ");
    const g = FACTS.governance;
    expect(md).toContain(`requires ${g.requiredChecks.length} checks: ${g.requiredChecks.slice(0, -1).map((c) => `\`${c}\``).join(", ")} and \`${g.requiredChecks.at(-1)}\``);
    // A check is named by its job's id, or by its name: where one is set (dependency-review.yml's "Dependency review").
    const jobs = ["ci", "dco", "threat-model", "change-ticket", "dependency-review", "windows"].flatMap((w) => [...read(`.github/workflows/${w}.yml`).matchAll(/^ {2}([a-z0-9_-]+):\s*$|^ {4}name: (.+)$/gm)].map((m) => (m[1] ?? m[2])!.trim()));
    expect(g.requiredChecks).toHaveLength(14);
    expect([...g.requiredChecks].sort()).toEqual([...(JSON.parse(read("docs/evidence/github-settings.json")) as { main: { required_checks: string[] } }).main.required_checks].sort());
    for (const c of g.requiredChecks) expect({ c, job: jobs.includes(c) }).toEqual({ c, job: true });
    const owners = new Set(read(".github/CODEOWNERS").split("\n").filter((l) => l.trim() && !l.startsWith("#")).flatMap((l) => l.trim().split(/\s+/).slice(1)));
    expect([...owners]).toEqual([g.owner]);
    expect(read("GOVERNANCE.md")).toContain("[![Maintainers: 1]");
    expect(/BLOCKING: "(true|false)"/.exec(read(".github/workflows/dco.yml"))![1]).toBe(String(g.dcoBlocking));
    expect(read("GOVERNANCE.md")).toContain("sign--off-DCO_1.1%2C_advisory");
    expect(md).toContain("| **Second maintainer** | vacant |");
    expect(read("LICENSE")).toMatch(/^MIT License/);
  });

  it("ROADMAP.md: each release shown is a row of the table with that date, and the intents are the page's, in order, with their status", () => {
    const md = read("ROADMAP.md");
    const rows = md.split("\n").filter((l) => /^\| [^|]*`v[^|]*\| /.test(l)).map((l) => l.split("|").map((c) => c.trim()));
    // A chip may join two releases of consecutive days (v1.8.0, 4 Dec 2026: v1.7.0 and v1.7.1, so the picture stays
    // under the kit's 16 KB): each has its own row, and the chip's date runs from the first row's day to the last's date.
    for (const r of FACTS.roadmap.releases) {
      const dates = r.versions.map((v) => rows.find((c) => c[1]!.includes(`\`${v}\``))?.[2]);
      for (const [i, v] of r.versions.entries()) expect({ v, row: dates[i] !== undefined }).toEqual({ v, row: true });
      const want = dates.length === 2 && dates[0] !== dates[1] ? `${dates[0]!.replace(/ [A-Z][a-z]{2} \d{4}$/, "")} and ${dates[1]}` : dates[0];
      expect({ v: r.versions.join(", "), date: want }).toEqual({ v: r.versions.join(", "), date: r.date });
      expect({ v: r.versions.join(", "), chip: chipDate(r.date).length <= 9 }).toEqual({ v: r.versions.join(", "), chip: true });
    }
    const intents = md.slice(md.indexOf("## What the project intends to do"), md.indexOf("## What the project does not intend to do")).split("\n").filter((l) => /^\d\. /.test(l));
    expect(intents).toHaveLength(FACTS.roadmap.intents.length);
    const status: Record<string, string> = { "🔜": "next", "🔁": "every release", "🙋": "needs a second person" };
    FACTS.roadmap.intents.forEach((t, i) => {
      expect(intents[i]).toContain(`**${t}`);
      expect(INTENT_LINES[i]!.endsWith(`· ${status[intents[i]!.split(" ")[1]!]}`)).toBe(true);
    });
    expect(md).toContain("[docs/go-live.md](docs/go-live.md)");
    expect(md).toMatch(/Merkle-tree transparency log with inclusion and consistency proofs/);
  });

  it("SECURITY.md: 3, 10 and 90 days, as the disclosure timeline says", () => {
    const md = read("SECURITY.md").replace(/\s+/g, " "), s = FACTS.security;
    expect(md).toContain(`| Within ${s.ackDays} working days of the report | We acknowledge it`);
    expect(md).toContain(`| Within ${s.assessDays} working days | We tell you whether it is in scope`);
    expect(md).toContain(`| Within ${s.discloseDays} days of the report at the latest | Coordinated public disclosure`);
    expect(md).toContain(`acknowledged-within_${s.ackDays}_working_days`);
    expect(md).toContain(`disclosure-within_${s.discloseDays}_days`);
  });

  it("JUDGES.md: the tour has 7 stops, and the offline commands are the package's", () => {
    expect(TOUR_STOPS).toHaveLength(FACTS.judges.tourStops);
    const scripts = json<{ scripts: Record<string, string> }>("package.json").scripts;
    for (const c of FACTS.judges.commands) expect({ c, there: c in scripts && read("JUDGES.md").includes(`npm run ${c}`) }).toEqual({ c, there: true });
    const t = json<{ passed: number }>("docs/assets/test-summary.json");
    expect(read("JUDGES.md")).toContain(`-${t.passed}_passing-`);
  });

  it("docs/airwallex.md: P-0005 in the main run's record and Airwallex's read-back: terms, quote, signature, the same hash, the fee", () => {
    const a = FACTS.airwallex;
    type Ev = { seq: number; ts: string; event: string; subject: string; payload: Record<string, unknown> };
    const run = json<{ ledger: { events: Ev[]; proposals: { proposal_id: string; terms: Record<string, string> & { conversion: Record<string, string> } }[] } }>("docs/demo/main-run.json");
    const terms = run.ledger.proposals.find((p) => p.proposal_id === a.proposal)!.terms;
    expect({ inv: terms.invoice_no, amount: terms.amount, cur: terms.currency, method: terms.method, buy: terms.conversion.buy_amount, sell: terms.conversion.sell_amount })
      .toEqual({ inv: a.invoice, amount: a.amount, cur: a.currency, method: a.method, buy: a.buy, sell: a.sell });
    const approved = run.ledger.events.find((e) => e.event === "proposal.approved" && e.subject === a.proposal)!;
    expect(approved.ts.slice(11, 19)).toBe(a.approvedAt);
    expect(approved.payload.terms_sha256).toBe(a.hash);
    const conv = run.ledger.events.find((e) => e.event === "fx.converted" && e.payload.approval_sha256 === a.hash)!;
    const tr = run.ledger.events.find((e) => e.event === "transfer.created" && e.payload.approval_sha256 === a.hash)!;
    expect(conv.seq).toBeLessThan(tr.seq);
    const rb = json<{ read_at: string; method: string; transfer: { status: string; fee_amount: number; metadata: { approval_sha256: string } } }>("docs/runs/airwallex-transfer-approval-2026-11-06.json");
    expect({ on: rb.read_at.slice(0, 10), status: rb.transfer.status, fee: rb.transfer.fee_amount.toFixed(2), hash: rb.transfer.metadata.approval_sha256 })
      .toEqual({ on: a.readBackOn, status: "PAID", fee: a.fee, hash: a.hash });
    expect(rb.method).toContain("GET /api/v1/transfers/{id}");
    const code = ["client.ts", "adapter.ts"].map((f) => read(`src/airwallex/${f}`)).join("\n");
    for (const ep of ["/fx/quotes/create", "/transfers/create"]) expect({ ep, inCode: code.includes(ep) }).toEqual({ ep, inCode: true });
    // The endpoints badge says its record's figure (docs/badges/airwallex-endpoints.json, from the coverage record).
    const cov = json<{ message: string; record: string }>("docs/badges/airwallex-endpoints.json");
    expect(read("docs/airwallex.md")).toContain(`-${encodeURIComponent(cov.message)}-`);
    const totals = json<{ totals: { endpoints: number; live: number } }>(cov.record).totals;
    expect(cov.message).toBe(`${totals.live}/${totals.endpoints}`);
  });
});
