// /proof puts the strongest proof first (Max's last round, item 2): each partner card opens with its strongest claim,
// one link from its proof, and every number in it read from its record, never typed in (as
// test/proof-sentences.test.ts does for PROOF_SENTENCES). TAP stays on /visa only
// (12 Nov, jury panel: the footer link went from Proof and Home; Visa is a section of its own, /judge links the Visa run).
// Since the jury of 12 Nov the page opens with "What Purser guarantees", then the partners (one claim each in sight),
// then the main run's numbers (four tiles, one of them Airwallex's, the stops with their breakdown), then the folds,
// and the utility links last: the last describe blocks hold that order, the tiles, the folds, the anchors and the words.
import { withoutAccent } from "../src/ui/siteFlow.js";
import { countOf } from "../src/redesign/ui.js";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PACK_LINK, PACK_NAME } from "../src/accounting/monthPack.js";
import { CFO_VIEW_LINK, CFO_VIEW_URL, FILM_LINK, FILM_URL, PROMO_LINK, PROMO_URL, PROOF_SENTENCES, SPLIT_LINE } from "../src/config/brand.js";
import { AWX_CONTROLS_ID, AWX_HASH_ID, awxCardId, cardControlRows, cardsReadback, hashTravel, transferReadback } from "../src/redesign/airwallexProof.js";
import { QUESTIONS } from "../src/redesign/proofQuestions.js";
import { evalRounds } from "../src/redesign/proofCharts.js";
import { FLOW_CSS, FLOW_JS, FLOW_STEPS, flowHtml, flowSteps, partial, recordHref, stageLinks, whole } from "../src/redesign/proofFlow.js";
import { ARCH_NODES, HERO_STATS, PROOF_TOP_CSS, PROOF_WAVE_JS, archTiles } from "../src/redesign/proofArch.js";
import { committedWall } from "../src/redesign/evidenceWall.js";
import { metalStory } from "../src/redesign/metalStory.js";
import { proofLeads, reliabilityFix, RELIABILITY_CASE } from "../src/redesign/proofLead.js";
import { PROOF_INDEX_FILE, PROOF_INDEX_LINK, PROOF_LEAD, partnerCards, proofPage, stopBreakdown } from "../src/redesign/proof.js";
import { agentRun, faceIdDecisions, loadRecord, longRun, split, stopFigure, stopStory } from "../src/redesign/run.js";
import { TRACE_LINK, TRACE_URL } from "../src/redesign/trace.js";
import { VIC2_RUN_ID } from "../src/redesign/vic2Run.js";
import { REPO_BLOB } from "../src/redesign/metalStory.js";
import { buildPages } from "../src/relay/assets.js";
import { OG_TITLE } from "../src/ui/meta.js";
import { visibleWords } from "./support/visibleWords.js";
import { scriptBlocks, scriptBody, textOutsideTags, withoutBlocks } from "./support/scriptBlocks.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const { record } = loadRecord();
const leads = proofLeads(record);
const sentence = (partner: string) => PROOF_SENTENCES.find((p) => p.partner === partner)!.text;
const decode = (s: string) => s.split("&#39;").join("'").split("&quot;").join('"').split("&gt;").join(">").split("&lt;").join("<").split("&amp;").join("&");
// 12 Dec 2026: the page with its headings' accent words taken out (src/ui/siteFlow.ts), so each block reads as built.
const html = withoutAccent(proofPage());

/** One partner card of /proof, found by position: from its <article …id="…"> (its records after the id) to its </article>. */
function cardOf(page: string, id: string): string {
  const a = page.indexOf(`<article class="pcard card" id="${id}"`);
  expect({ id, found: a >= 0 }).toEqual({ id, found: true });
  return page.slice(a, page.indexOf("</article>", a) + "</article>".length);
}
/** What follows a card's header row (logo, name, More): the first thing a reader sees in it. */
const afterHeader = (card: string) => card.slice(card.indexOf("</div>") + "</div>".length);
/** Visible words: markup tags dropped by position, so no HTML-filtering pattern is needed. */
function words(page: string): string {
  let out = "", depth = 0;
  for (const ch of page) { if (ch === "<") depth++; else if (ch === ">" && depth) { depth--; out += " "; } else if (!depth) out += ch; }
  return decode(out).replace(/\s+/g, " ");
}
/** The page without its <script> and <style> blocks, cut out by position (test/support/scriptBlocks.ts's way). */
function dropBlocks(page: string): string {
  let out = page;
  for (const tag of ["script", "style"]) {
    for (;;) {
      const low = out.toLowerCase(), a = low.indexOf(`<${tag}`);
      if (a < 0) break;
      const b = low.indexOf(`</${tag}`, a), end = b < 0 ? out.length : low.indexOf(">", b) + 1 || out.length;
      out = out.slice(0, a) + out.slice(end);
    }
  }
  return out;
}

describe("/proof's Airwallex card opens with the hash and the cards, each linked to its anchor on /airwallex", () => {
  it("says the signed hash is in Airwallex's own record of the SWIFT payment, from the two records", () => {
    const h = hashTravel(record)!;
    expect([h.match, h.transferMethod]).toEqual([true, "SWIFT"]);
    expect(leads.airwallex[0]).toMatchObject({ text: `The hash the CFO signed is in Airwallex's own record of the ${h.transferMethod} payment`, href: `airwallex#${AWX_HASH_ID}` });
    expect(leads.airwallex[0]!.text).toBe("The hash the CFO signed is in Airwallex's own record of the SWIFT payment");
  });

  it("says 3 of 3 cards carry the CFO's policy, counted from the card read-back, with each card's own anchor", () => {
    const rows = cardControlRows(record);
    const n = rows.filter((r) => r.match).length;
    expect([n, rows.length]).toEqual([3, 3]);
    expect(leads.airwallex[1]).toMatchObject({ text: `${countOf(n, rows.length)} cards carry the CFO's policy`, href: `airwallex#${AWX_CONTROLS_ID}` });
    expect(leads.airwallex[1]!.text).toBe("3 cards carry the CFO's policy"); // 2 Dec: no "All N"
    expect(leads.airwallex[1]!.links!.map((l) => l.href)).toEqual(rows.map((r) => `airwallex#${awxCardId(r.agent)}`));
    expect(leads.airwallex[1]!.links!.map((l) => l.label)).toEqual(rows.map((r) => `${r.name.replace(/ agent$/, "")} ····${r.last4}`));
  });

  it("drops a claim its record does not carry: no hash claim when Airwallex returns another hash", () => {
    const rb = transferReadback()!;
    const other = { ...rb, rec: { ...rb.rec, transfer: { ...rb.rec.transfer, metadata: { approval_sha256: "0".repeat(64) } } } };
    expect(hashTravel(record, other)!.match).toBe(false);
    expect(proofLeads(record, { transfer: other }).airwallex.map((l) => l.href)).toEqual([`airwallex#${AWX_CONTROLS_ID}`]);
    // A card that differs is counted as such, never as matching.
    const cards = cardsReadback()!;
    const off = { ...cards, rec: { ...cards.rec, cards: cards.rec.cards.map((c, i) => (i ? c : { ...c, controls: { ...c.controls, allowed_currencies: ["USD"] } })) } };
    expect(proofLeads(record, { cards: off }).airwallex[1]!.text).toBe("2 of 3 cards carry the CFO's policy");
  });

  it("links each claim to an anchor that exists on /airwallex", () => {
    const awx = buildPages().airwallex!;
    for (const id of [AWX_HASH_ID, AWX_CONTROLS_ID, ...cardControlRows(record).map((r) => awxCardId(r.agent))]) expect({ id, on: awx.includes(` id="${id}"`) }).toEqual({ id, on: true });
  });
});

describe("/proof's Alta card opens with #24 refused on chain and the 86 payments", () => {
  it("reads both from the main run's record, each linked to Alta's testnet explorer", () => {
    const m = metalStory(record);
    expect(leads.metal.map((l) => l.text)).toEqual([`#${m.refusal!.seq} refused on chain`, `${m.payments.total} payments, each its own tx`]);
    expect(leads.metal.map((l) => l.text)).toEqual(["#24 refused on chain", "86 payments, each its own tx"]);
    expect(leads.metal.map((l) => l.href)).toEqual([m.refusal!.proof.href, m.payments.account.href]);
    for (const l of leads.metal) expect(l.href).toMatch(/^https:\/\/testnet\.metalntwx\.com\/(tx\/0x[0-9a-f]{64}|address\/0x[0-9a-fA-F]{40})$/);
  });
});

describe("/proof's Claude card: all decisions by Claude, and the reliability fix", () => {
  it("all N decisions by Claude, 0 fallbacks, from the main run's agent_stats (no pass-rate fraction, judge run 13 Nov)", () => {
    const sp = split(record);
    const stats = record.snapshot.agent_stats;
    expect([sp.byClaude, sp.decisions, sp.fallbacks]).toEqual([stats.reduce((n, a) => n + a.by_claude, 0), stats.reduce((n, a) => n + a.decisions, 0), stats.reduce((n, a) => n + a.fallback, 0)]);
    // 2 Dec (one set of headline numbers): the card leads with the 20 Nov long run, in the words Home and the README use.
    const lr = longRun()!;
    expect(leads.claude[0]!.text).toBe(`${lr.byClaude} decisions by Claude in the 20 Nov long run, ${lr.fallbacks} fallbacks`);
  });

  it("the rebuilt eval now passes every run: rel-1's moment, before and after the fix; rel-1b then passed every step (no pass-rate fraction, judge run 13 Nov)", () => {
    const rf = reliabilityFix()!;
    expect(RELIABILITY_CASE).toBe("treasury-card-raise");
    // Before: the reliability log's eval table; after: the eval record itself; the fix's commit in both.
    const log = read("docs/runs/reliability-2026-11.md");
    const row = log.split("\n").find((l) => l.startsWith(`| \`${RELIABILITY_CASE}\` |`))!;
    expect(row).toContain(`${rf.before.passed}/${rf.before.runs} before the fix.`);
    const evals = JSON.parse(read("docs/evals/agents.json")) as { rows: { case: string; passed: number; runs: number; commit: string }[] };
    const after = evals.rows.find((r) => r.case === RELIABILITY_CASE)!;
    expect([rf.after.passed, rf.after.runs]).toEqual([after.passed, after.runs]);
    expect(after.commit.startsWith(rf.commit)).toBe(true);
    expect(log).toContain(`The fix** is commit ${rf.commit}`);
    const rel = JSON.parse(read("docs/demo/reliability.json")) as { run: string; passed: boolean }[];
    expect(rel.find((r) => r.run === rf.run)!.passed).toBe(false);
    expect(rel.find((r) => r.run === rf.next)!.passed).toBe(true);
    expect(rf).toMatchObject({ run: "rel-1", next: "rel-1b", commit: "856cb64", before: { passed: 6, runs: 10 }, after: { passed: 10, runs: 10 } });
    // Max's line, word for word, with the numbers from the records; the exact reading in a note under it.
    expect(leads.claude[1]!.text).toBe(rf.after.passed === rf.after.runs ? "a reliability run found a hand-off fault; the rebuilt eval now passes every run" : "a reliability run found a hand-off fault; fixed");
    expect(leads.claude[1]!.text).toBe("a reliability run found a hand-off fault; the rebuilt eval now passes every run");
    // Jargon out (10 Nov); no pass-rate fraction (judge run, 13 Nov): the note says what was rebuilt, not the counts.
    expect(leads.claude[1]!.note).toBe(`The eval rebuilt from the reliability run's moment, before and after the fix (commit ${rf.commit}); the next reliability run passed every step.`);
    expect(leads.claude[1]!.href).toBe("https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/runs/reliability-2026-11.md");
  });
});

describe("the claims say what PROOF_SENTENCES says (src/config/brand.ts)", () => {
  it("each short claim is the matching sentence's fact, in fewer words", () => {
    const awx = sentence("Airwallex"), metal = sentence("Alta"), claude = sentence("Claude");
    expect(awx).toContain("the hash of the exact terms the CFO signed with Face ID is in Airwallex's own record of the EUR 240.00 SWIFT payment");
    // The page says "All 3" (no N/N fraction, 13 Nov); so does the sentence for the submission, as "all 3".
    const head = leads.airwallex[1]!.text.split(" cards")[0]!;
    expect(awx).toContain(`${head.replace(/^All /, "all ")} agent cards carry the CFO's policy`);
    expect(metal).toContain(`purchase ${leads.metal[0]!.text}`);
    expect(metal).toContain(`${leads.metal[1]!.text.replace(/ tx$/, " transaction")}`);
    const sp = split(record), rf = reliabilityFix()!;
    // Since 13 Nov (judge run): no pass-rate fraction in the words; "all" and "every run" only where the record says so.
    expect(sp.byClaude).toBe(sp.decisions);
    expect(rf.after.passed).toBe(rf.after.runs);
    expect(claude).toContain(`all ${sp.decisions} decisions in the main run by Claude, ${sp.fallbacks} fallbacks`);
    expect(claude).toContain(`a reliability run (${rf.run}) found a fault in how the agents hand off a card raise`);
    expect(claude).toContain(`now passes every run, and the next run (${rf.next}) passed every step`);
  });
});

describe("/proof as served: each card shows its strongest claim as its one link in sight, the rest in its fold (jury, 12 Nov)", () => {
  for (const [id, name] of [["airwallex", "Airwallex"], ["metal", "Alta"], ["claude", "Claude"]] as const) {
    it(`${id}: the name, then the partner's first lead (text and href); the 2–3 facts, the other claims in order, the sentence and the list in the fold`, () => {
      const card = cardOf(html, id), first = afterHeader(card), lead0 = leads[id][0]!, out = lead0.href.startsWith("https://");
      // The name as text, never a logo; then the first lead of proofLeads(record) as the card's main link, and nothing
      // else in sight: no other link above the fold.
      // 12 Nov (owner): each card's partner mark beside its name (alt empty: the name is the heading).
      // 14 Nov (owner): Alta's wordmark (logo-alta.svg) and Claude's press-kit SVG (logo-claude-slate.svg).
      const file = { airwallex: "airwallex\\.png", metal: "alta\\.svg", claude: "claude-slate\\.svg" }[id];
      expect(card).toMatch(new RegExp(`^<article class="pcard card" id="${id}" data-rec="[^"]+"><div class="ph">(<span class="logo( dark)?"><img src="assets/logo-${file}(\\?v=[0-9a-f]{12})?" alt="" width="\\d+" height="15"></span>)?<h3>${name}</h3></div>`));
      const sight = first.slice(0, first.indexOf('<details class="fold">'));
      expect(decode(sight)).toBe(`<ul class="lead"><li><a class="c" href="${lead0.href}"${out ? ' target="_blank" rel="noopener"' : ""}>${lead0.text}${out ? " ↗" : ""}</a></li></ul>`);
      expect(card.replace(/<span class="logo( dark)?"><img [^>]*><\/span>/, "")).not.toMatch(/<img /);
      // The fold, closed: the facts first, each a bold number and plain words.
      const fold = card.slice(card.indexOf('<details class="fold">'));
      expect(fold.startsWith('<details class="fold"><summary>Show the live proof</summary><div class="facts">')).toBe(true);
      const facts = [...fold.slice(0, fold.indexOf("</div>")).matchAll(/<span class="fact"><b>([^<]+)<\/b> ([^<]+)<\/span>/g)];
      expect(facts.length).toBeGreaterThanOrEqual(2);
      expect(facts.length).toBeLessThanOrEqual(3);
      for (const f of facts) expect({ id, fact: f[0], plain: /^(?:[\d][\d ,.ofx/]*|All \d+|Both)$/.test(f[1]!) && !/[()]|four eyes|rel-\d|eval/i.test(f[2]!) }).toEqual({ id, fact: f[0], plain: true });
      // Then the partner's other claims, in order, each a link; the first claim's own note is kept there.
      const rest = leads[id].slice(1), at = fold.indexOf('<ul class="lead">');
      const list = fold.slice(at, fold.indexOf("</ul>", at));
      expect([...list.matchAll(/<a class="c" href="([^"]+)"/g)].map((m) => decode(m[1]!))).toEqual(rest.map((l) => l.href));
      for (const l of rest) expect(decode(list)).toContain(l.text);
      if (lead0.note) expect(decode(fold)).toContain(lead0.note);
      expect(fold.indexOf('<p class="what">')).toBeGreaterThan(at);
      // The partner's page, last in the fold.
      expect(fold.endsWith("</a></details></article>")).toBe(true);
      expect(fold.slice(fold.lastIndexOf("<a "))).toContain(`<a class="open" href="${id === "metal" ? "alta" : id}">More<span class="vh"> about ${name}</span>`);
    });
  }

  it("gives the three main claims one visible link affordance: the accent colour and an accent underline (review 12 Nov, DC-7)", () => {
    // Two of the three read as bold headings (body text colour, an underline in the border colour); the Alta claim alone
    // had an arrow. One rule, for the main claim of every card (the claims in the folds keep theirs), existing tokens only.
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    const rule = /\.pcard > ul\.lead a\.c \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/(^|;)\s*color: var\(--accent\)/);
    expect(rule).toMatch(/text-decoration-color: color-mix\(in srgb, var\(--accent\) \d+%, transparent\)/);
    expect(css.match(/\.pcard > ul\.lead a\.c \{/g)).toHaveLength(1);
    for (const id of ["airwallex", "metal", "claude"]) expect(afterHeader(cardOf(html, id)).startsWith('<ul class="lead"><li><a class="c" href="'), id).toBe(true);
  });

  it("uses no gendered pronoun for the CFO or anyone else, folds included (rule 1; seen by the review of 12 Nov)", () => {
    const pronoun = /\b(he|she|his|her|hers|him|himself|herself)\b/i;
    const pagesText = [html, buildPages({ ...process.env, TRY_SIGN_ENABLED: "on" }).runs!].map((p) => decode(textOutsideTags(withoutBlocks(p, ["script", "style"], " "))));
    for (const t of pagesText) expect(pronoun.exec(t)?.[0]).toBeUndefined();
    expect(decode(html)).toContain("Proposals the CFO decided on the phone");
  });

  it("a card whose partner has no lead shows its fold only", () => {
    const cards = partnerCards(agentRun(), { airwallex: [], metal: leads.metal, claude: [] });
    for (const id of ["airwallex", "claude"]) expect(afterHeader(cardOf(cards, id)).startsWith('<details class="fold"><summary>Show the live proof</summary>')).toBe(true);
    expect(afterHeader(cardOf(cards, "metal")).startsWith('<ul class="lead"><li><a class="c" href="')).toBe(true);
    // 12 Nov (wire-in, owner): five cards, Airwallex, Visa, Alta, T:0, Claude; Visa and T:0 from their own records.
    expect((cards.match(/<article class="pcard card"/g) ?? []).length).toBe(5);
  });

  it("a first claim with links of its own (each card's anchor) keeps them: it is said again in the fold, with them", () => {
    // What the Airwallex card shows when Airwallex returns another hash: the cards' claim comes first.
    const cardsLead = leads.airwallex[1]!;
    const card = cardOf(partnerCards(agentRun(), { airwallex: [cardsLead], metal: [], claude: [] }), "airwallex");
    const sight = afterHeader(card).slice(0, afterHeader(card).indexOf('<details class="fold">'));
    expect(decode(sight)).toBe(`<ul class="lead"><li><a class="c" href="${cardsLead.href}">${cardsLead.text}</a></li></ul>`);
    const fold = card.slice(card.indexOf('<details class="fold">'));
    expect(decode(fold)).toContain(`<a class="c" href="${cardsLead.href}">${cardsLead.text}</a><span class="ks">`);
    for (const l of cardsLead.links!) expect(fold).toContain(`href="${l.href}"`);
  });

  it("the Airwallex card links each card to its own anchor, and the Claude card says the exact reading under Max's line", () => {
    const awx = cardOf(html, "airwallex");
    for (const r of cardControlRows(record)) expect(awx).toContain(`href="airwallex#${awxCardId(r.agent)}"`);
    expect(decode(cardOf(html, "claude"))).toContain(leads.claude[1]!.note!);
  });

  it("an external claim opens in a new tab, an anchor on our site does not", () => {
    for (const l of [...leads.metal, leads.claude[1]!]) expect(html).toContain(`href="${l.href}" target="_blank" rel="noopener"`);
    for (const l of leads.airwallex) expect(html).not.toContain(`href="${l.href}" target="_blank"`);
  });
});

describe("TAP on /proof: nowhere (Max's last round, item 2; the footer link went on 12 Nov, jury panel)", () => {
  it("has no TAP remark under the figures or anywhere else on the page", () => {
    expect(html).not.toContain('class="septest"');
    // (The red team's night batch of 2 November stays: it is not the TAP run.) Since 13 Nov the live-runs list ends with
    // one link, "Visa TAP run → /visa" (src/redesign/proofRuns.ts), the only TAP on the page; the fold stays off /proof.
    // Judge panel, 15 Nov: the first of the three facts is Airwallex's own LIMIT_EXCEEDED decline of 7 Nov (awx-1, not TAP);
    // the one-cent-over card test's block (Airwallex's own LIMIT_EXCEEDED, test/card-cent.test.ts) is not TAP either.
    expect(words(dropBlocks(html.replace(/<ol class="pfirst"[\s\S]*?<\/ol>/, "").replace(/<div class="card" id="awx-cent"[^>]*>[\s\S]*?<\/div>/, ""))).replace("Visa TAP run → /visa", "")).not.toMatch(/\bTAP\b|LIMIT_EXCEEDED|card limit/);
  });

  // 12 Nov (merge of #148 into #157): main kept this footer link on Proof; #157 removes it, as Visa is a section of its
  // own now and /judge links the Visa run. So the test that it stays became the test that it is gone.
  it("no longer carries the footer link \"Extra, not an award entry\"; /visa is reached from the Airi run's block", () => {
    expect(html).not.toMatch(/Extra, not an award entry|<a class="flink" href="visa"/);
    expect(html).toMatch(/<a class="open" href="visa#vic-flow">/);
  });
});

const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));

describe("/proof tells one story (Max, 21 Nov, his mockup): the head, the stages, the architecture, the evidence by category, the utility links last", () => {
  // The history of the order: 12 Nov, the guarantees first; 13 Nov, the band and the proof chain; 15 Nov, five facts;
  // 19 Nov, the evidence map and the wall; 21 Nov, the architecture and the questions a judge asks, then the evidence
  // flow. 21 Nov, later (Max's mockup: "divide it nicely per category, the numbers in a nice visual, and architecture"):
  // the heading over the wave with four figures, the eight stages (a strip, a list, the chosen stage's panel), how it
  // fits together, the categories as links, then one section per category; the business and the archive folded; the
  // utility links last. The guarantees are in sight in "Policy and limits" (test/guarantees.test.ts).
  it("has the head (heading, lead, film link, four figures), the stages, the architecture, the categories, then the sections", () => {
    // 12 Dec 2026 (the owner): the five lines for a CFO of 2 Dec are gone; the head opens the page, its pictogram beside the heading.
    expect(main).not.toContain('class="pcfo"');
    expect(main.replace(/\s+/g, " ")).toMatch(/^<main id="main" class="proofp sk"> <section class="pxh" aria-labelledby="pxh-h"> <canvas class="px-wave" aria-hidden="true"><\/canvas> <div class="wrap"> <div class="pxh-top"><span class="pxh-ic" aria-hidden="true"><svg [\s\S]*?<\/svg><\/span><h1 id="pxh-h">Proof<\/h1><p class="pwatch">[\s\S]*?<\/p><\/div> <p class="plead">[^<]+<\/p> <ul class="pstats"[\s\S]*?<\/ul> <\/div> <\/section> <div class="wrap"> <section class="pstage" id="stages"[\s\S]*?<\/section> <section class="prisk card" id="auditors"[\s\S]*?<\/section> <figure class="parch" id="architecture"[\s\S]*?<\/figure> <nav class="pq-nav"[\s\S]*?<\/nav> <div class="pqs" id="evidence"> <section class="ewall pq" id="q-live"/);
    expect(main).toContain(`<p class="plead">${PROOF_LEAD}</p>`);
    expect(PROOF_LEAD).toBe("What ran, when, and how to check it. Sandbox and testnet, test money.");
    expect(main).toContain(flowHtml().slice(0, 400));
    const at = QUESTIONS.map((q) => main.indexOf(`<section class="ewall pq" id="${q.id}"`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(QUESTIONS.map((q) => q.title)).toEqual(["Payments and rails", "Approvals and passkeys", "Policy and limits", "Books and T:0", "AI and evals", "Security and red team", "CI and formal methods", "Verify it yourself"]);
    // The nav links each section, in order.
    expect([...main.slice(main.indexOf('<nav class="pq-nav"'), main.indexOf("</nav>", main.indexOf('<nav class="pq-nav"'))).matchAll(/href="#([a-z-]+)"/g)].map((m) => m[1])).toEqual(QUESTIONS.map((q) => q.id));
    expect(main).not.toContain('<section class="pfacts"');
    expect(main).not.toContain('<figure class="emap"');
  });

  it("shows four figures under the heading, each the wall's own tile with its record and a link to it", () => {
    const all = new Map(committedWall()!.groups.flatMap((g) => g.tiles).map((t) => [t.key, t] as const));
    const stats = [...main.matchAll(/<li data-stat="([a-z-]+)" data-rec="([^"]+)"><a href="([^"]+)"[\s\S]*?<b class="pst-f">([^<]+)<\/b><span class="pst-l">([^<]+)<\/span>/g)].map((m) => ({ key: m[1]!, rec: m[2]!, href: decode(m[3]!), fig: decode(m[4]!), label: decode(m[5]!) }));
    expect(stats.map((x) => x.key)).toEqual(HERO_STATS.map((x) => x.key));
    for (const x of stats) {
      const t = all.get(x.key)!;
      expect(x).toEqual({ key: t.key, rec: t.rec, href: recordHref(t), fig: t.fig, label: t.label.charAt(0).toUpperCase() + t.label.slice(1) });
    }
  });

  it("draws the stages: a strip and a list that choose a panel, each panel with what was verified and four real links", () => {
    // 21 Nov (the owner's direction: "a progressive, interactive visualization ... whose nodes reveal the real evidence
    // tiles, sources, statuses and limitations"; Max: the one-cent demo one of the visible steps; Max's mockup: the strip,
    // the list with a chip each, the panel with Open run, View logs, See code, Verify yourself).
    expect(FLOW_STEPS.map((x) => x.title)).toEqual(["Invoice", "Checks", "Policy", "Passkey (Face ID)", "One cent changed", "Rail", "Books", "Check it yourself"]);
    // 30 Nov: the panels are sections (axe: role tabpanel is not allowed on an article), so the stages end where the architecture starts.
    const sec = /<section class="pstage"[\s\S]*?(?=<figure class="parch")/.exec(main)![0];
    expect(sec).not.toMatch(/style=| open[ >]/);
    expect(sec.toLowerCase()).not.toContain("<script");
    const wall = committedWall()!;
    const all = new Map(wall.groups.flatMap((g) => g.tiles).map((t) => [t.key, t] as const));
    const tabs = [...sec.matchAll(/<a role="tab" class="[a-z]+" id="pt-([a-z-]+)" href="#([a-z-]+)" aria-controls="([a-z-]+)" aria-selected="(true|false)"/g)];
    expect(tabs.map((m) => m[2])).toEqual(FLOW_STEPS.map((x) => x.id));
    expect(tabs.map((m) => m[4])).toEqual(FLOW_STEPS.map((_, i) => (i ? "false" : "true")));
    for (const p of flowSteps()) {
      // Every key a step names is a tile of the wall, and every one is drawn as the wall has it, with its record.
      expect({ id: p.step.id, missing: p.step.keys.filter((k) => !all.has(k)) }).toEqual({ id: p.step.id, missing: [] });
      expect(p.tiles.length).toBeGreaterThan(0);
      const panel = sec.slice(sec.indexOf(`<section class="ps-panel`, sec.indexOf(`id="${p.step.id}" role="tabpanel"`) - 80), sec.indexOf("</section>", sec.indexOf(`id="${p.step.id}" role="tabpanel"`)));
      expect(panel).toContain(`id="${p.step.id}" role="tabpanel" aria-labelledby="pt-${p.step.id}"`);
      for (const t of p.tiles) expect(panel).toContain(`data-flow="${t.key}" data-rec="${t.rec}"><a href="${recordHref(t).replace(/&/g, "&amp;")}"`);
      // The list's row: its line and its chip are the head tile's, the chip green when it is all of its whole.
      const h = p.tiles[0]!;
      // The chip is a link of its own, to the head tile's record (Max, 21 Nov: no dead zones; every figure to its source).
      expect(sec).toMatch(new RegExp(`<a class="ps-chip${whole(h) ? " all" : ""}" href="${recordHref(h).replace(/&/g, "&amp;").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]* data-rec="${h.rec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>${h.fig}</a>`));
      // Its section is on the page, once; its limits are said, in a fold.
      expect({ id: p.step.id, ids: html.split(` id="${p.step.href.slice(1)}"`).length - 1 }).toEqual({ id: p.step.id, ids: 1 });
      expect(p.step.limits.length).toBeGreaterThan(0);
      expect(panel).toMatch(/<details class="pp-lim"><summary>/);
      // The four links: a record and a log in this repository, a source file in this repository, /verify.
      const l = stageLinks(p);
      for (const k of ["run", "log", "code"] as const) {
        expect(l[k], `${p.step.id} ${k}`).toMatch(new RegExp(`^${REPO_BLOB.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}|^https://testnet\\.`));
        if (l[k].startsWith(REPO_BLOB)) expect({ id: p.step.id, k, exists: existsSync(new URL(`../${l[k].slice(REPO_BLOB.length).split("#")[0]}`, import.meta.url)) }).toEqual({ id: p.step.id, k, exists: true });
      }
      expect(l.log).toMatch(/\.md$/);
      expect(l.code).toMatch(/\/src\/.+\.ts$/);
      expect(l.verify).toBe("verify");
      for (const k of ["run", "log", "code", "verify"] as const) expect(panel).toContain(`<a class="pp-b" href="${l[k]}"`); // and an aria-label naming the stage (30 Nov)
    }
    // A figure short of all is said as the wall says it, never marked as a failure.
    expect(partial("66 of 67")).toBe(true);
    expect(partial("All 132")).toBe(false);
    expect(partial("3 of 3")).toBe(false);
    expect(sec).not.toMatch(/Fewer than all/);
    // The one-cent step, with a way to try it in the books, and what it proves and does not prove (the review, 21 Nov).
    expect(sec).toContain('<a class="pf-try" href="books#cent">');
    const cent = sec.slice(sec.indexOf('id="pf-cent" role="tabpanel"'));
    expect(cent).toMatch(/^[^]*?<h4>What it proves<\/h4>[\s\S]*?<h4>What it does not prove<\/h4>/);
    // A tile whose link is the folder of every run links its newest record instead; what is not finished is linked.
    const folder = flowSteps().flatMap((p) => p.tiles).find((t) => /\/tree\/main\/docs\/runs$/.test(t.href));
    if (folder) expect(recordHref(folder)).toMatch(/\/blob\/main\/docs\/runs\/.+\.(json|md)$/);
    expect(sec).not.toMatch(/href="[^"]*\/tree\/main\/docs\/runs"/);
    expect(sec).toContain('<a class="pf-nf" href="security#not-finished">What is not finished');
    // Motion only when allowed.
    expect(FLOW_CSS).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(FLOW_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ [^}]*animation: none/);
    expect(FLOW_JS).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    expect(html).toContain(FLOW_JS.trim().slice(0, 60));
  });

  it("draws how it fits together: agent, Purser, the rails, the books, each with the wall's evidence and a link to its section", () => {
    const fig = /<figure class="parch"[\s\S]*?<\/figure>/.exec(main)![0];
    expect(fig).not.toMatch(/style=|<script/);
    expect(ARCH_NODES.map((n) => n.title)).toEqual(["Agent", "Purser", "Rails", "Books"]);
    for (const n of ARCH_NODES) {
      expect(fig).toContain(`<a class="pa-head" href="${n.href}">`);
      expect(html.split(` id="${n.href.slice(1)}"`).length - 1).toBe(1);
      const tiles = archTiles(n);
      expect(tiles.length).toBe(n.keys.length);
      for (const t of tiles) expect(fig).toContain(`<li data-arch="${t.key}" data-rec="${t.rec}"><a href="${recordHref(t).replace(/&/g, "&amp;")}"`);
    }
    expect(fig).toMatch(/Airwallex[\s\S]*Alta[\s\S]*Visa via Airi[\s\S]*T:0/);
    // Every part is a link (no dead zones), to a section or a stage on this page, or to /claude.
    for (const n of ARCH_NODES) for (const [name, href] of n.parts) {
      expect(fig).toContain(`<li><a href="${href}">${name}</a></li>`);
      if (href.startsWith("#")) expect({ href, ids: html.split(` id="${href.slice(1)}"`).length - 1 }).toEqual({ href, ids: 1 });
    }
    expect(PROOF_TOP_CSS).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(PROOF_TOP_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ [^}]*animation: none/);
    // The site's wave behind the heading (src/ui/wave.ts), in the page's one script.
    expect(main).toContain('<canvas class="px-wave" aria-hidden="true"></canvas>');
    expect(html).toContain(PROOF_WAVE_JS.trim().slice(0, 80));
  });

  it("keeps the main run's label beside its numbers, in the live section's history, and every fold before the utility links", () => {
    const at = ['<section class="ewall pq" id="q-live"', '<h2 class="sec">The partners</h2>', '<div class="partners">', '<span class="pill run">', '<p class="split">', '<div class="nums">', '<section class="ewall pq" id="q-built"', '<nav class="util"'].map((x) => main.indexOf(x));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(words(main.slice(at[3], at[4]))).toContain(agentRun().label);
    expect(main).toContain(`<p class="split">${SPLIT_LINE}</p>`);
    // The main run's numbers are history, labelled with the run's day: inside the live section's history fold.
    const hist = main.slice(main.indexOf('id="q-live-history"'), main.indexOf('<section class="ewall pq" id="q-built"'));
    expect(hist).toContain('<div class="nums">');
    expect(words(hist)).toContain(`The main run, ${day(agentRun().recordedAt)}`);
    expect(main.lastIndexOf("</details>")).toBeLessThan(at[7]!);
    // 12 Dec 2026: then only the site's pilot invitation, which ends every page (src/ui/siteFlow.ts).
    expect(main.slice(at[7]).replace(/<section class="sf-invite"[\s\S]*?<\/section>/, "").replace(/\s+/g, "").endsWith("</nav></div>")).toBe(true);
  });

  it("is titled \"Purser · Proof\", the name not doubled in the link preview, and describes what it opens with, no number typed", () => {
    expect(html).toContain("<title>Purser · Proof</title>");
    // 30 Nov, the owner: each page previews with its own title (it was the site's one title, OG_TITLE, since 13 Nov), once.
    expect(html).toContain(`<meta property="og:title" content="Purser · Proof">`);
    expect(html).not.toContain(`<meta property="og:title" content="${OG_TITLE}">`);
    const d = /<meta name="description" content="([^"]+)">/.exec(html)![1]!;
    expect(d.startsWith("How Purser works")).toBe(true);
    expect(d).not.toMatch(/\d/);
    expect(d.split(/[.!?](?:\s|$)/).filter(Boolean)).toHaveLength(1);
  });
});

describe("/proof's numbers: four tiles, one of them Airwallex's, the stops with their breakdown", () => {
  // Since 12 Nov each tile's leading number counts up (a data-count span holding the same figure, src/redesign/stats.ts);
  // unwrapped here so the figure is read as before, and checked to hold the same number it shows.
  const countUp = /<span data-count="(\d+)" data-dec="0">(\d+)<\/span>/g;
  const tiles = [...main.matchAll(/<a class="num card ([a-z]*)" href="([^"]+)" data-rec="[^"]+">([\s\S]*?)<\/a>/g)].map((m) => {
    for (const c of m[3]!.matchAll(countUp)) expect(c[1]).toBe(c[2]);
    return { cls: m[1]!, href: m[2]!, inner: decode(m[3]!.replace(countUp, "$2")) };
  });

  it("shows exactly four: Claude's decisions, Airwallex's figure, the Alta payments and the card charge, the stops", () => {
    // In this order: on a phone the two short tiles share a row and the two with lines under them share the next.
    expect(tiles.map((t) => [t.cls, t.href])).toEqual([["claude", "#claude"], ["awx", `airwallex#${AWX_CONTROLS_ID}`], ["code", "#metal"], ["stop", "#stops"]]);
    // The Face ID decisions and the cost per decision left the row; the Face ID figure stays under #faceid, one N.
    const row = main.slice(main.indexOf('<div class="nums">'), main.indexOf('<details class="deep"'));
    expect(row).not.toMatch(/Face ID|cost per decision/);
    expect(words(main.slice(main.indexOf('<div class="card" id="faceid"')))).toContain(`${faceIdDecisions(record)} decisions signed with Face ID`);
  });

  it("Airwallex's tile: the cards that carry the CFO's policy as Airwallex's own controls, counted from the card read-back", () => {
    const rows = cardControlRows(record), n = rows.filter((r) => r.match).length;
    expect([n, rows.length]).toEqual([3, 3]);
    expect(tiles[1]!.inner).toBe(`<span class="v">${countOf(n, rows.length)}</span><span class="l">cards carry the CFO's policy as Airwallex's own controls</span>`);
    // The same count as the Airwallex card's claim, from the same read-back.
    expect(leads.airwallex[1]!.text).toBe(`${countOf(n, rows.length)} cards carry the CFO's policy`);
    expect(buildPages().airwallex).toContain(` id="${AWX_CONTROLS_ID}"`);
  });

  it("the stops tile: its headline and one part per cause, which sum to the headline and to the record's count", () => {
    const story = stopStory(record), parts = stopBreakdown(story);
    const shown = [...tiles[3]!.inner.matchAll(/<span><b>(\d+)<\/b> ([^<]+)<\/span>/g)].map((m) => [Number(m[1]), m[2]!]);
    const headline = /^<span class="v">((\d+) stops?)<\/span><span class="l">nothing paid over a limit<\/span><span class="parts">/.exec(tiles[3]!.inner)!;
    expect(headline[1]).toBe(stopFigure(story));
    const sum = shown.reduce((k, x) => k + Number(x[0]), 0), blocked = record.snapshot.counts.blocked;
    // The record's own count, its refusal rows, the headline and the parts in sight: one number.
    expect([Number(headline[2]), sum, parts.reduce((k, x) => k + x.value, 0), record.snapshot.refusals.length]).toEqual([blocked, blocked, blocked, blocked]);
    expect(shown).toEqual(parts.map((x) => [x.value, x.label]));
    expect(shown).toEqual([[story.claude, "by a buy rule Claude set"], [story.metal, "by Alta"], [story.cfo, "by the CFO"], [story.planted, "planted instruction flagged"]]);
    expect(shown.map((x) => x[0])).toEqual([12, 2, 1, 1]);
  });

  it("leaves out a cause that stopped nothing, and names what no cause explains as \"other\", so the parts always sum", () => {
    const story = stopStory(record);
    const odd = { ...story, total: story.total - story.cfo + 1 + 3, cfo: 0, planted: story.planted + 1, other: 3 };
    expect(stopBreakdown(odd)).toEqual([{ value: story.claude, label: "by a buy rule Claude set" }, { value: story.metal, label: "by Alta" }, { value: 2, label: "planted instructions flagged" }, { value: 3, label: "other" }]);
    expect(stopBreakdown(odd).reduce((k, x) => k + x.value, 0)).toBe(odd.total);
  });
});

describe("/proof's closed lines: the detail and the history of each question, the business and the archive", () => {
  const starts = [...main.matchAll(/<details class="deep"(?: id="([a-z-]+)")?><summary>([^<]+)<\/summary>/g)];
  const part = (i: number) => main.slice(starts[i]!.index, i + 1 < starts.length ? starts[i + 1]!.index : main.indexOf('<nav class="util"'));
  const sectionOf = (i: number) => QUESTIONS.map((q) => q.id).filter((id) => main.indexOf(`id="${id}"`) < starts[i]!.index).at(-1);

  it("are closed, each in its question's section, the business and the archive after the sections", () => {
    // 21 Nov, later (Max's mockup, the sections by category): "Payments and rails" first, so its folds come first.
    expect(starts.map((m) => decode(m[2]!))).toEqual(["Visa Intelligent Commerce via Airwallex's Airi", "Airwallex, read back", "The worst case: an AI that always says pay", "Check a signature yourself, in this browser", "Check it on chain: Alta testnet, read now", "Why this is a company", "Archive"]);
    // 26 Nov: "Check it on chain" (src/redesign/chainCheck.ts), closed, beside the signature check.
    expect(starts.slice(0, 5).map((_, i) => sectionOf(i))).toEqual(["q-live", "q-live", "q-ai", "q-verify", "q-verify"]);
    expect(main).not.toMatch(/<details class="deep"[^>]* open/);
    expect(main).not.toMatch(/<details class="sumd[^"]*"[^>]* open/);
    expect(starts[5]!.index).toBeGreaterThan(main.indexOf("</section>", main.indexOf('id="q-verify"')));
  });

  it("hold what was in a card or in sight before, folded: nothing of it is in sight", () => {
    const marks: [number, string[]][] = [[0, ['<div class="card airi" id="airi-run"', `<div class="card airi" id="${VIC2_RUN_ID}"`]], [1, ['id="airwallex-readback"']], [5, ['<ul class="company">']], [6, ['href="lab"']]];
    for (const [i, ms] of marks) for (const m of ms) expect({ m, inFold: part(i).includes(m) }).toEqual({ m, inFold: true });
    // The main run's stops and Face ID decisions: in the first question's history, labelled with the run's day.
    const hist = main.slice(main.indexOf('id="q-limits-history"'), main.indexOf('<section class="ewall pq" id="q-ai"'));
    for (const m of ['<div class="card" id="stops"', '<div class="card" id="faceid"', '<div class="card" id="redteam"']) expect({ m, inHistory: hist.includes(m) }).toEqual({ m, inHistory: true });
    expect(words(hist)).toContain(`The main run, ${day(agentRun().recordedAt)}`);
    // Each section's history is one closed line, labelled as such.
    for (const q of QUESTIONS.filter((x) => main.includes(`id="${x.id}-history"`))) expect(main).toContain(`<details class="sumd pq-fold pq-hist" id="${q.id}-history"><summary>History: earlier and superseded runs</summary>`);
  });

  it("show a superseded held-out eval round only in the history, labelled with the round that superseded it", () => {
    const newest = evalRounds().at(-1)!;
    const ai = main.slice(main.indexOf('<section class="ewall pq" id="q-ai"'), main.indexOf('<section class="ewall pq" id="q-security"'));
    const inSight = ai.slice(0, ai.indexOf('id="q-ai-history"'));
    expect(inSight).toContain(`data-wall="eval-v${newest.n}"`);
    expect(inSight.match(/data-wall="eval-v\d+"/g)).toEqual([`data-wall="eval-v${newest.n}"`]);
    const hist = ai.slice(ai.indexOf('id="q-ai-history"'));
    for (const r of evalRounds().slice(0, -1).filter((x) => x.n >= 3)) expect(words(hist), `v${r.n}`).toContain(`Superseded by eval v${newest.n}:`);
  });

  it("the archive is its own fold, last: the replay of the main run with its date from the record, then the archived pages", () => {
    expect(starts[6]![1]).toBe("archive");
    // Each with its record (data-rec), but the simulated month, which has none (20 Nov).
    const links = [...part(6).matchAll(/<li(?: data-rec="[^"]+")?><a class="pf" href="([^"]+)">([^<]+)<\/a><\/li>/g)].map((m) => [m[1]!, m[2]!]);
    expect(links.map((l) => l[0])).toEqual(["replay", "./?recorded", "metal/report", "film", "month", "lab"]);
    expect(links[0]![1]).toBe(`Replay of the main run, ${day(agentRun().recordedAt)}`);
    expect(links[0]![1]).toBe("Replay of the main run, 3 Nov");
    expect((main.match(/id="archive"/g) ?? []).length).toBe(1);
  });
});

describe("/proof's utility links: one quiet row at the end", () => {
  // Max, 14 Nov: the walkthrough is at the top, under the lead; the quiet row at the end keeps the other three.
  it("links the demo at the top; the CFO's view, the trace and the month-end pack at the end, in that order, and nowhere above", () => {
    expect(main).toContain(`<p class="pwatch"><a class="film" href="${FILM_URL}" target="_blank" rel="noopener">`);
    expect(words(main.slice(main.indexOf('<p class="pwatch">')))).toContain(FILM_LINK);
    // 29 Nov (owner): the Purser Cloud 1.5 film beside the demo, in the same row; the old trailer is linked nowhere.
    expect(main).toContain(`<a class="promo" href="${PROMO_URL}" target="_blank" rel="noopener">`);
    expect(words(main.slice(main.indexOf('<p class="pwatch">')))).toContain(PROMO_LINK);
    expect(main).not.toContain("youtu.be/n3HLVGROJc4");
    expect(main.indexOf('<p class="pwatch">')).toBeLessThan(main.indexOf('<ul class="ptiles"'));
    const at = main.indexOf('<nav class="util"'), util = main.slice(at);
    // 20 Nov (owner): the index of every figure on this page and its record, last (docs/evidence/proof-index.md).
    expect([...util.matchAll(/<a class="open" href="([^"]+)"/g)].map((m) => decode(m[1]!))).toEqual([CFO_VIEW_URL, TRACE_URL, `assets/${PACK_NAME}`, `${REPO_BLOB}${PROOF_INDEX_FILE}`]);
    const text = words(util), above = words(main.slice(0, at));
    let from = -1;
    for (const label of [CFO_VIEW_LINK, TRACE_LINK, PACK_LINK, PROOF_INDEX_LINK]) {
      const i = text.indexOf(label);
      expect({ label, after: i > from }).toEqual({ label, after: true });
      from = i;
      expect({ label, above: above.includes(label) }).toEqual({ label, above: false });
    }
    expect(util).toMatch(/<a class="open" href="assets\/[^"]+" download>/);
  });
});

describe("links into /proof land on something", () => {
  it("every proof#… anchor used in src/, the README and llms.txt is an id on /proof", () => {
    const src = (readdirSync(new URL("../src", import.meta.url), { recursive: true }) as string[]).filter((f) => /\.(ts|html|md|css|json)$/.test(f)).map((f) => `src/${f.split("\\").join("/")}`);
    const used = new Set<string>();
    // docs/in-depth.md holds the README's run sections since 12 November (the Airi run's link to proof#airi-run with them).
    for (const f of [...src, "README.md", "docs/in-depth.md", "llms.txt"]) for (const m of read(f).matchAll(/\bproof#([a-z0-9-]+)/g)) used.add(m[1]!);
    expect([...used].sort()).toEqual(expect.arrayContaining(["airi-run", "airwallex", "claude", "faceid", "guarantees", "metal", "stops"]));
    for (const id of used) expect({ id, ids: html.split(` id="${id}"`).length - 1 }).toEqual({ id, ids: 1 });
    // The page's own links to itself too (the tiles).
    for (const m of main.matchAll(/href="#([a-z0-9-]+)"/g)) expect({ id: m[1], ids: html.split(` id="${m[1]}"`).length - 1 }).toEqual({ id: m[1], ids: 1 });
  });

  it("the page's script opens every fold around the target, also a fold inside a fold, on load and when the hash changes", () => {
    const js = scriptBody(scriptBlocks(html)[0]!);
    expect(js).toContain('for (var d = t; d; d = d.parentElement) if (d.tagName === "DETAILS") d.open = true;');
    expect(js).toContain('open(); window.addEventListener("hashchange", open);');
  });
});

/**
 * The words outside every fold, a fold's header kept: counted by depth, so a fold inside a fold hides its whole parent
 * (visibleWords, the shared budget's count, cuts a fold at its first </details> and so still counts what follows a fold
 * nested in a closed line).
 */
function wordsOutsideFolds(page: string): number {
  const re = /<details\b[^>]*>(?:\s*<summary[^>]*>([\s\S]*?)<\/summary>)?|<\/details>/g;
  let out = "", depth = 0, last = 0;
  for (let m = re.exec(page); m; m = re.exec(page)) {
    if (depth === 0) out += page.slice(last, m.index);
    if (m[0].startsWith("</")) depth--;
    else { if (depth === 0) out += ` ${m[1] ?? ""} `; depth++; }
    last = re.lastIndex;
  }
  out += page.slice(last);
  // 30 Nov: words only a screen reader hears (span.vh: which stage a button opens, and where) are not in sight.
  let svg = out.replace(/<span class="vh">[^<]*<\/span>/g, " ");
  for (let prev = ""; prev !== svg;) { prev = svg; svg = svg.replace(/<svg\b[^>]*>(?:(?!<svg\b)[\s\S])*?<\/svg>/g, " "); }
  return words(svg).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

describe("/proof's words in sight", () => {
  it("stay within their budget: the figures in sight, the detail and the history folded", () => {
    // 12 Nov: 709 by the shared count before (budget 720 in test/site-v4.test.ts); 512 as built now, plus a margin of 8.
    // +25, 12 Nov wire-in (owner: "T:0 and Visa are missing"): the Visa and T:0 cards, a name and one line each (540 as built).
    // +12, 12 Nov: the rail cards went to one line each and their full account into a fold, whose header ("What each
    // rail did, in full") counts once per drawing (wide and tall).
    // Jury pass, 13 Nov ("far less visible text"): four cards in sight, everything else in one fold: 123 words as built,
    // counted with folds inside folds (wordsOutsideFolds). +27, the owner the same day: the scale band above the cards
    // (six figures, a few words each; 162 as built after the cards led with their strongest numbers). A margin of 8.
    // Jury, 13 Nov (second round): "the first screen is too thin", so the seven guarantees are in sight again under the
    // cards (each promise, who enforces it and its evidence; how folded), and the cards name their run: 322 as built.
    // Review, 13 Nov: the EUR 240.00 card says who signed it (a test passkey) and where the owner's own Face ID run
    // stands (IN_APPROVAL): 342 as built.
    // The owner, 13 Nov ("the proof is what we need"): every live run in sight, by partner, each with its day, its chip,
    // its id and how to verify it; the proof chain and the offline check above them; the four cards gone: 810 as built.
    // Visa judge, 14 Nov: the live vic-5 run in that list and one line on the Visa outcome to /visa: 837 as built.
    // 14 Nov: "Alta (formerly Metal)" at the first mention (Metal renamed itself): 841 as built.
    // 15 Nov (Max: "add the CI"): +115 for "Checked on every change", one line per CI job (111 words): 917 as built.
    // 19 Nov (the owner: "show all our data and proof, the stronger the technical case the better"): +214 for the
    // evidence wall, five headings and 27 tiles, each a figure, a short line, what was simulated and its tag (1,131 as built).
    // 19 Nov, second pass (the owner: "clearer and tighter"): the map (its words are in a drawing) and the compact wall
    // replace the five facts and the chain, "Checked on every change" goes into the fold: 688 as built, back under 960.
    // 21 Nov (the owner: "organise the data much better; visuals; every figure with its date"): the page by question, each
    // section's current figures in sight with their tag and day (57 tiles, about 600 words), the architecture's legend,
    // the guarantees, the charts' titles and legends (their notes and numbers folded), the commands: 1,572 as built, from
    // 1,751 with the charts' notes in sight. The history of each question and the main run's figures stay folded.
    // 21 Nov, the new direction (the owner: "a progressive, interactive visualization"): the evidence flow in place of the
    // architecture drawing, every step closed to its name, who acts and its headline figure, the one-cent step among
    // them (Max): 1,644 as built, +72 over the drawing's legend and caption (the drawing's own words were SVG).
    // 21 Nov, later (Max's mockup: "divide it per category, the numbers in a nice visual, and architecture"): the head's
    // four figures (50 words), the architecture with its evidence (179), the eight stages with their panels: all eight
    // panels are in the page and one is in sight at a time (the other seven, 690 words, hidden until chosen); the eight
    // category headings and lines. 2,693 as built, 2,003 of them in sight on load.
    // 21 Nov, later (owner: show what competitors advertise): the "Under load" block, six tiles of performance and
    // concurrency with their tags and days (their notes folded), and its name in the wall's nav: 2,817 as built.
    expect(wordsOutsideFolds(main)).toBeLessThanOrEqual(3300); // 2 Dec: +125, the five lines for a CFO at the top (site audit). // 1 Dec, later: +15, the red team corpus tile (attacks Claude invented, replayed on every change: a figure, a label, a tag and a day in sight, its note folded; 3,165 as built). 1 Dec: +57, four wall tiles from the records of 29 and 30 Nov (zero-trust, Mozilla Observatory, post-quantum TLS, mutation testing), each a figure, a label, a tag and a day in sight, its note folded (3,150 as built). 30 Nov (buyer review): +264, the table for auditors near the top (six risks, each control and its records) and the CI note on documentation-only pull requests (3,093 as built; words only a screen reader hears not counted). 29 Nov (owner): +6, the Purser Cloud 1.5 film beside the demo
    expect(visibleWords(html)).toBeLessThanOrEqual(3940); // 2 Dec: +125, the five lines for a CFO at the top (site audit). // 1 Dec, later: +15, the red team corpus tile (3,802 as built). 1 Dec: +57, the four wall tiles of 29 and 30 Nov (zero-trust, Mozilla Observatory, post-quantum TLS, mutation testing) (3,787 as built). 30 Nov (buyer review): +254, the table for auditors and the CI note (3,730 as built). 29 Nov (owner): +6, the Purser Cloud 1.5 film beside the demo. // 26 Nov: the closed "Check it on chain" fold, its header only (3,467 as built). // 21 Nov, later (owner: show what competitors advertise): the "Under load" block, six tiles (3,454 as built). // 21 Nov (merge): the one-cent figure's corrected wording ("All 66 attempted…; 1 walk stopped before that step") on the wall (3,356 as built). // 21 Nov, later (Max's mockup: the head's figures, the architecture, the eight stage panels in the page, one in sight at a time): 3,330 as built by this count, which reads past the first closing tag of a fold and counts the seven hidden panels too. 21 Nov (the evidence flow in place of the drawing, its steps closed): 2,281 as built. 21 Nov (the page by question, every figure dated): 2,209 as built; this count reads past the first closing tag of a fold with folds inside it. 1,830 until then. 19 Nov, night: 1,817 as built once the eval v5, status, gold, hardening and partner branches were merged together. 19 Nov, evening: 1,756 as built with the groups "Attacked and broken on purpose" and "Quality and supply chain" (red team v2, chaos, fuzzing, eval v3, site quality, WebKit, assurance, supply chain: 8 more tiles, OpenSSF moved there) and the map's row of checks. 19 Nov, later: 1,642 as built with the soak, Alta series, anchor, Alta-payments, Visa and OpenSSF tiles (36 on /proof). 19 Nov, second pass (the owner: "clearer and tighter"): 1,559 as built, from 1,895 with the first wall; not back under 1,345: this count reads past the first closing tag of a fold with folds inside it (about 880 words of the closed "Every live run" and "All the proof" folds count as visible), and the 29 tiles' figures, labels and tags are in sight. The count outside every fold (above) is back under its old limit. // 15 Nov (Max: "add the CI"): +115 for "Checked on every change", one line per CI job (111 words). // 1,230 since 14 Nov: the trailer link (1,223 as built). 720 until the live runs came into sight (1,186 as built); 1,214 with vic-5 (14 Nov)
    // The same count is what it says: a fold with nothing folded inside it adds only its header.
    expect(wordsOutsideFolds("<main><p>one two</p><details><summary>three</summary><p>four</p></details></main>")).toBe(3);
    expect(wordsOutsideFolds("<main><details><summary>one</summary><details><summary>two</summary>three</details>four five</details>six</main>")).toBe(2);
    // Outside every fold (a fold inside a closed line counted as closed too): 315 as built on 12 Nov, plus a margin of 8.
    // +28, 12 Nov wire-in: the Visa and T:0 cards (343 as built).
    // +10, 12 Nov: the rail cards' fold header, once per drawing (wide and tall); the cards themselves got shorter.
    // 14 Nov: "Alta (formerly Metal)" at the first mention (Metal renamed itself): 841 as built.
    // 19 Nov (the owner: "show all our data and proof, the stronger the technical case the better"): +214 for the
    // evidence wall, five headings and 27 tiles, each a figure, a short line, what was simulated and its tag (1,131 as built).
    // 19 Nov, second pass (the owner: "clearer and tighter"): the map (its words are in a drawing) and the compact wall
    // replace the five facts and the chain, "Checked on every change" goes into the fold: 688 as built, back under 960.
    expect(wordsOutsideFolds(main)).toBeGreaterThan(500); // the page says what it proves in sight. 960 since 15 Nov (Max: "add the CI"): +115 for "Checked on every change", one line per CI job (111 words); 357 until the live runs came into sight (the owner, 13 Nov; 810 as built); 837 with vic-5 and the Visa line (14 Nov)
  });
});
