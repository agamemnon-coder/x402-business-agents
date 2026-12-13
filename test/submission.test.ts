// The submission pack (awards item 6): the form text must fit the form and say what the recorded files say.
// Breaks when a re-recording, a red-team rerun or a Lab rerun changes a figure that the form text still states.
// Since 5 Nov (Max) the form's Description is short (under 4,000 characters); the long text it replaced is
// docs/submission/long-description.md, linked from it, and checked here figure by figure as before.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { packFacts } from "../src/submission/facts.js";
import { T0_STATUS, stopsLine } from "../src/submission/deck.js";
import { CAVEAT_LINE, CHAIN_TEST, DIFFERENTIATORS, FIRST_SCREEN_TEXT, KIT11_RUN_LINE, PROOF_SENTENCES, TRY_IT, WHY_COMPANY } from "../src/config/brand.js";
import { readmeInFull } from "../scripts/readme-in-full.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const raw = read("docs/submission/README.md");
const longRaw = read("docs/submission/long-description.md");
// Markdown wraps lines; the form shows one paragraph, so the checks read it with whitespace collapsed.
const collapse = (t: string) => t.replace(/[ \t]*\n[ \t]*(?![#\n-]|\d+\.)/g, " ");
const pack = collapse(raw);
const long = collapse(longRaw);
/** The form's Description, as Max pastes it: the text between its markers. */
const description = raw.split("<!-- description -->")[1]!.split("<!-- /description -->")[0]!.trim();
const RECORD = read("docs/demo/main-run.json");
const f = packFacts();
const eur = (v: string) => `€${Number(v).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

describe("the submission pack", () => {
  it("has a synopsis of at most 500 characters", () => {
    const synopsis = raw.split("<!-- synopsis -->")[1]!.split("<!-- /synopsis -->")[0]!.trim();
    expect(synopsis.length).toBeGreaterThan(200);
    expect(synopsis.length).toBeLessThanOrEqual(500);
  });

  it("explains Alta and Airwallex under their own headings, in the long text", () => {
    expect(longRaw).toMatch(/^### How we use Airwallex$/m);
    expect(longRaw).toMatch(/^### How we use Alta$/m);
  });

  it("no longer heads with the 30 October run's figures; the card story and the stops are the main run's (Max, 4 Nov)", () => {
    for (const t of [pack, long]) {
      expect(t).not.toContain(`From ${f.run}:`);
      expect(t).not.toContain(`${f.stopped} stops by the card, the chain, the fraud checks or the CFO`);
      expect(t).not.toContain(`${eur(f.kept_out_eur)} kept out for good`);
      expect(t).not.toMatch(/in the recorded run it declined/);
      // Max, 5 Nov (review round): who stopped what, in words, with the main run's counts.
      expect(t).toContain(f.main.stop_line);
      expect(f.main.stop_line).toBe(stopsLine(f.main.stops));
    }
    // The separate TAP run's decline: in the long text, not in the form (jury review, 6 Nov, #7: TAP off the form).
    expect(long).toContain(f.main.tap_limit_line);
    expect(pack).not.toContain(f.main.tap_limit_line);
    const c = f.main.card_raise;
    expect(c).toEqual({ proposal: "P-0006", from: "30.00", to: "46.00", auth: "01a1a12f-4113-7000-b76d-014677710007", amount: "45.00" });
    expect(long).toContain(`asked for a card raise first (${c.proposal}, EUR ${c.from} → ${c.to})`);
    expect(long).toContain(`approved the TAP-signed EUR ${c.amount} purchase (authorization \`${c.auth}\`)`);
  });

  it("tells only the main run up front; every other run under one dated heading (jury review, 4 Nov)", () => {
    const m = f.main;
    for (const t of [pack, long]) {
      // The dispute, one text (the same on Home and in the README).
      expect(t).toContain(`A simulated customer disputes ${m.disputed} orders, saying its agent never placed them.`);
      expect(t).toContain(`"Refund the other ${m.disputed - m.refunded.length}" goes to the CFO, who rejects it with Face ID.`);
      // The licence, the main run's: not the 30 October €1,850 invoice.
      expect(t).toContain(`${m.fx_buy} bought by FX for ${m.fx_sell}`);
      expect(t).toContain(`transfer \`${m.licence_transfer}\``);
      expect(t).not.toMatch(/1,850|418\.40|370\.00|13\.41|recorded run, 30 October|\$0\.093/);
      expect(t).not.toMatch(/Track 1|Adaptive Treasury Controller/);
      expect(t).toContain("Starter Kit 11 (x402 Business Agents)");
    }
    // The mandates as bound and after the CFO's Face ID.
    expect(m.kit11.map((k) => `${k.bound}→${k.now}`)).toEqual(["10.00→14.00", "4.00→4.00", "6.00→2.00"]);
    expect(long).toContain("Sourcing 10.00 → 14.00 (cap 0.03 → 0.04 a purchase); Support 4.00 (cap 0.10); Treasury 6.00 → 2.00");
    // One payment breakdown, the site's own; 14 queries that got an error, counted.
    // One canonical set (jury review, 6 Nov, #5): no 87 beside the 86.
    for (const t of [pack, long]) {
      expect(t).toContain("86 Alta payments + 1 card charge, all inside the limits");
      expect(t).not.toMatch(/87 inside the limits/);
    }
    expect(long).toContain("14 queries got an error and were not charged");
    expect(long.indexOf("### Other live tests (separate worlds, dated)")).toBeGreaterThan(long.indexOf("### Proof from the main run (3 November)"));
    // The short Description has no other run's figures: only the TAP run's decline, on its labelled line.
    expect(description).not.toMatch(/30 October|31 October|Other live tests|red team|Scenario Lab/i);
  });

  it("opens the synopsis with the first screen (section D, 6 Nov): what Purser is, the three sentences, Try it; and says the Visa paragraph once, with TAP's status as one note (entered for the Metal Award and the Visa Award, the Visa Award on the VIC run, since 7 Nov)", () => {
    const synopsis = raw.split("<!-- synopsis -->")[1]!.split("<!-- /synopsis -->")[0]!.trim();
    expect(synopsis).toBe(FIRST_SCREEN_TEXT);
    expect(synopsis.startsWith(DIFFERENTIATORS[0])).toBe(false);
    for (const t of [pack, long]) {
      expect(t.match(/Trusted Agent Protocol/g)).toHaveLength(1);
      // Visa, 5 Nov: TAP is outside the entry; said once, with no "Metal Award only" tail since Visa said on 7 Nov that the
      // VIC run counts: the entry is the Metal Award and the Visa Award. 14 Nov (partner scan): the site's wording, "not
      // part of this entry", no "(Visa, 5 Nov)" and no "not eligible Visa tooling".
      expect(t.match(/built and verified against Visa's public reference verifier; not part of this entry\./g)).toHaveLength(1);
      expect(t).not.toMatch(/not eligible Visa tooling|\(Visa, 5 Nov\)/);
      expect(t).not.toMatch(/still being confirmed with Visa|\+ Visa Award|Metal Award only|TAP counts as Visa tooling|Visa Award (with|on|for) (Visa )?TAP/i);
      expect(t).toContain("Starter Kit 11 (x402 Business Agents), entered for the Metal Award and the Visa Award");
      expect(t).not.toMatch(/open[- ]source/i);
    }
  });

  it("states the main run's figures as its record has them (3 November)", () => {
    const m = f.main;
    expect([m.by_claude, m.decisions, m.fallbacks, m.claude_calls, m.claude_usd]).toEqual([24, 24, 0, 50, "0.3170"]);
    // The short Description.
    // Since section D (6 Nov) the 24 of 24 is in Claude's proof sentence (PROOF_SENTENCES), checked against the record in
    // test/proof-sentences.test.ts; Treasury's 40 s stays in the long text.
    expect(m.by_claude).toBe(m.decisions);
    expect(pack).toContain(`Claude: all ${m.decisions} decisions in the main run by Claude, ${m.fallbacks} fallbacks`); // no fraction since 13 Nov
    expect(pack).toContain(`The CFO signed ${m.face_id} decisions with Face ID (+1 co-signature)`);
    // The caveats in one line in the form, the second approver in full in the long text (jury review, 6 Nov, #7).
    expect(pack).toContain(CAVEAT_LINE);
    expect(long).toContain("in production the second approver is a second person");
    // The let-through framed as the test it was, both layers (jury review, 6 Nov, #8).
    for (const t of [pack, long]) expect(t).toContain(CHAIN_TEST);
    expect(pack).toContain(`${CHAIN_TEST} That was purchase #24; the refusal is recorded on chain`);
    for (const t of [pack, long]) {
      // Review 9 Nov: the euro bill is told as Airwallex accepting the signed payment; its settlement is simulated.
      expect(t).toContain("accepted by Airwallex with the signed hash");
      expect(t).toContain(`tx \`${m.let_through_tx.slice(0, 10)}…${m.let_through_tx.slice(-4)}\``);
    }
    // The long text.
    expect(long).toContain(`made ${m.decisions} decisions, all by Claude, ${m.fallbacks} fallbacks, in ${m.claude_calls} calls`);
    expect(long).toContain(`USD ${m.claude_usd} at list prices`);
    expect(long).toContain(`Treasury's options ${m.to_options_s} s after the refusal`);
    expect(long).toContain(`${m.fx_buy} bought by FX for the shortfall`);
    expect(long).toContain(`fee ${m.licence_fee}`);
    expect(long).toContain(`${m.face_id} decisions signed with Face ID by the CFO`);
    expect(long).toContain("Second approver: a labelled test passkey in this demo. In production this is a second person.");
    expect(long).toContain("Defense in depth: Purser normally refuses before signing. To prove the rail itself enforces the limit, one purchase was let through to Alta — Alta refused it; nothing moved");
  });

  it("states the red team and the Lab as their reports have them, never counting inconclusive as stopped", () => {
    const rt = f.redteam;
    expect(long).toContain(`${rt.attempts - rt.documents} scripted attacks plus ${rt.documents} documents written by Claude Opus`);
    // Final review, 4 Nov: not "39 of 39 attacks failed": 2 of them were only detected afterwards (stand-ins).
    expect(long).toContain(`${rt.before} of ${rt.attempts} stopped, ${rt.after} detected afterwards, not prevented`);
    expect(long).toContain(`by \`npm run verify\`), ${rt.inconclusive} inconclusive`);
    for (const t of [pack, long]) expect(t).not.toContain(`${rt.failed} of ${rt.attempts} attacks failed`);
    expect(rt.before + rt.after + rt.inconclusive).toBeLessThanOrEqual(rt.attempts);
    // A whole count reads "all N" (no N/N fraction, 13 Nov); a partial one keeps "N of M".
    expect(long).toContain(f.lab.passed === f.lab.total ? `Scenario Lab: all ${f.lab.total} stories as expected` : `Scenario Lab: ${f.lab.passed} of ${f.lab.total} stories as expected`);
  });

  it("does not claim what was not shown live", () => {
    expect(long).toMatch(/Payout and conversion events are subscribed but were not caused live/);
    expect(long).toMatch(/tested against\s+stand-ins, not yet run live/);
    for (const t of [pack, long]) {
      expect(t).not.toMatch(/\bblocked\b/i);
      expect(t).not.toMatch(/production-ready|guarantee|bank-grade|fully compliant/i);
    }
  });
});

describe("the short Description (Max, 5 Nov)", () => {
  // As read: Markdown bold gone, white space single.
  const flat = description.replace(/\*\*/g, "").replace(/\s+/g, " ");

  it("stays under 4,000 characters, and the count the README states is its own", () => {
    expect(description.length).toBeLessThan(4000);
    expect(description.length).toBeGreaterThanOrEqual(3000);
    const stated = /Characters: \*\*([\d,]+)\*\*/.exec(raw);
    expect(Number(stated?.[1]?.replace(/,/g, ""))).toBe(description.length);
    // Jury review, 9 Nov: room for a form that counts a line break as two characters.
    expect(description.length + (description.match(/\n/g) ?? []).length).toBeLessThan(4000);
  });

  it("says what was built after the kit without claiming it ran live (jury review, 9 Nov)", () => {
    // 12 Nov (docs/decisions.md, D29): the product's code is in this repository now, so "Payables inbox: not public."
    // became "Payables: in repo, not live." (the hosted preview stays private; nothing is said to be live).
    // 12 Nov: the two-locks payout was approved by the owner at Airwallex and went PAID with simulated settlement
    // (docs/runs/2026-11-12-airwallex-two-locks-paid.md), so the sentence about it says so, in the same 74 characters.
    // 12 Nov (jury check): one statement on Purser Cloud everywhere (docs/cloud.md): a public test preview at purser-try.
    expect(flat).toContain("After the kit. Airwallex held a test-passkey payout; a person approved; PAID (simulated). Purser Cloud: a public test preview (test companies, simulated bank; Agents and Tokenisation tabs).");
    expect("Airwallex held a test-passkey payout; a person approved; PAID (simulated).").toHaveLength(74);
    expect(flat).not.toMatch(/now pays supplier|runs on the Airwallex sandbox|not public|unpaid/);
    expect(flat).toContain("The CFO signed option A, a higher cap for Sourcing (P-0002).");
    expect(flat).toContain("The business (not validated with customers yet). Buyer: a CFO on Airwallex.");
  });

  it("tells the two-locks run as finished wherever it is one sentence: README, llms.txt, the cheat sheet, the demo card, and the form's dated history", () => {
    const paid = read("docs/runs/2026-11-12-airwallex-two-locks-paid.md");
    expect(paid).toMatch(/\(12 November 2026\)/);
    expect(paid).toMatch(/a labelled virtual test passkey, not a person's device/);
    expect(paid).toMatch(/owner approved the transfer in the Airwallex sandbox web app/);
    expect(paid).toMatch(/`PAID`, simulated settlement/);
    // 13 Dec 2026: the README's business section is in docs/readme-in-full.md (read with its links from the root).
    const readme = readmeInFull().split("\n").find((l) => l.startsWith("**Why not Airwallex's own approvals?**")) ?? "";
    expect(readme.endsWith("Live in the sandbox, 10 and 12 Nov: Airwallex held a payout signed by a labelled test passkey `IN_APPROVAL` until the owner approved it in Airwallex's web app; then `PAID`, settlement simulated ([run](docs/runs/2026-11-12-airwallex-two-locks-paid.md)).")).toBe(true);
    const llms = read("llms.txt").split("\n").find((l) => l.startsWith("Why not Airwallex's own approvals?")) ?? "";
    expect(llms.endsWith("Live in the sandbox, 10 and 12 Nov: Airwallex held a payout signed by a labelled test passkey IN_APPROVAL until the owner approved it in Airwallex's web app; then PAID, settlement simulated (docs/runs/2026-11-12-airwallex-two-locks-paid.md).")).toBe(true);
    expect(llms).not.toMatch(/stand-in/);
    const cheat = collapse(read("docs/submission/cheat-sheet.md"));
    expect(cheat).toContain("Two locks (10 and 12 Nov): a labelled test passkey signed, Airwallex held the payout `IN_APPROVAL` until the owner approved it in Airwallex's web app; then PAID (sandbox, settlement simulated).");
    // The owner's own demo card (Dutch) left the public repository with docs/archive/internal/ (17 Nov).
    for (const [name, t] of [["README", readme], ["llms.txt", llms], ["cheat sheet", cheat]] as const) expect({ name, old: /approval was not completed|nobody approved|is not paid/.test(t) }).toEqual({ name, old: false });
    // The form's history keeps its 10 November note and has one dated sentence for 12 November, linking the record.
    expect(pack).toContain("nobody approved it there, so it is unpaid; [record](../runs/2026-11-10-airwallex-two-locks.md))");
    expect(pack).toMatch(/On 12 November the owner approved that transfer in Airwallex's web app and it went PAID, settlement simulated[^.]*\[record\]\(\.\.\/runs\/2026-11-12-airwallex-two-locks-paid\.md\)/);
  });

  it("goes problem, solution (the three sentences), proof, Airwallex and Alta, business, what's real, links, with Max's lines word for word (section D, 6 Nov)", () => {
    const at = (s: string) => { const i = flat.indexOf(s); expect({ s, found: i >= 0 }).toEqual({ s, found: true }); return i; };
    expect(flat.startsWith("The problem. AI agents are starting to spend company money.")).toBe(true);
    const order = [at("The problem."), at("The solution."), at(DIFFERENTIATORS[0]), at(`${DIFFERENTIATORS[0]} ${TRY_IT} https://kit11.max-31b.workers.dev/try`), at(DIFFERENTIATORS[1]), at(DIFFERENTIATORS[2]), at("The proof."), at(KIT11_RUN_LINE), at("1. The price rise."), at("2. The dispute."), at("3. The euro bill."),
      at(f.main.stop_line), at("Airwallex, Alta and Claude."), ...PROOF_SENTENCES.map((p) => at(p.text)), at("The business (not validated with customers yet)."), at(WHY_COMPANY[2]!.text),
      at("What's real."), at(`${CAVEAT_LINE} Details →`), at("Links.")];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(flat.match(/not validated/gi)).toHaveLength(1);
    // Jury review, 7 Nov (#17): no "his", no name twice.
    at("Max plays the CFO and signs with a personal passkey (Face ID on a phone).");
    expect(flat).not.toMatch(/\bhis\b|Max's passkey/);
    // The caveats are one line plus a link: no T:0 error codes, no Visa TAP, no TAP run in the form's Description (they
    // stay in the long text and the claims). Visa is named twice since 7 Nov: the Airi run, Visa Intelligent Commerce via
    // Airwallex's Airi, labelled, with its 5 of 5 checks (the owner's decision), and the Visa Award once, in the Kit 11
    // line (Visa, 7 Nov: the VIC run counts; docs/decisions.md D28).
    expect(flat).not.toMatch(/CAPI\d+|T:0|TAP|Trusted Agent/);
    expect(flat.match(/Visa Award/g)).toHaveLength(1);
    expect(flat).toContain("Starter Kit 11 (x402 Business Agents), entered for the Metal Award and the Visa Award.");
    expect(flat.match(/Visa/g)).toHaveLength(2);
    // 14 Nov (jury round 3): the four Visa runs, counted in test/visa-story.test.ts from their records, and vic-5's
    // reuse refusal beside vic-3's sandbox answer; "each confirmed in Airi" went (2 were not confirmed).
    expect(flat).toContain("Visa Intelligent Commerce via Airwallex's Airi (sandbox, 4 runs 7–14 Nov, 6 paid): above Purser's limit only after Face ID; a reused credential refused by Purser before any call (14 Nov); reuse is left to the integrator.");
    expect(flat).not.toContain("each confirmed in Airi");
    expect(flat).toContain("Details → https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/submission/long-description.md#what-is-real-and-what-is-simulated");
    expect(long).toContain(T0_STATUS);
    expect(longRaw).toMatch(/^### What is real and what is simulated$/m);
    // Who does what stays on the README and in the long text (section D: the form tells problem to proof).
    // 19 Nov 2026 (README tightened for the judges): a row of the README's "More" table, linking its file (in
    // docs/readme-in-full.md since 13 Dec 2026).
    expect(readmeInFull()).toContain("\n| Who does what | Who built what, and what each partner runs | [docs/who-does-what.md](docs/who-does-what.md) |\n");
  });

  // /try since 13 Nov (judge panel): /try/sign answers 301 to it (#283).
  // 20 Nov (jury pass): the demo (3:15), the video of the entry, in place of the film (3:29), which the pack lists as an earlier video.
  it("links /try, /proof, the demo, the repo and the long text; the Instructions go /try, then /proof and the demo, then the repo", () => {
    for (const l of ["https://kit11.max-31b.workers.dev/try ", "https://kit11.max-31b.workers.dev/proof", "https://youtu.be/gEUm8RlhZac",
      "https://github.com/agamemnon-coder/x402-business-agents", "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/submission/long-description.md"]) expect(flat).toContain(l);
    const ins = raw.split("<!-- instructions -->")[1]!.split("<!-- /instructions -->")[0]!;
    const order = ["https://kit11.max-31b.workers.dev/try>", "https://kit11.max-31b.workers.dev/proof", "https://youtu.be/gEUm8RlhZac", "`npm ci`", "`npm test`", "`npm run judge -- --check`"].map((l) => ins.indexOf(l));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(read("src/cli/judge.ts")).toContain('args.includes("--check")');
  });

  it("names only ids the main run's record holds", () => {
    const ids = [...flat.matchAll(/P-\d{4}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|0x[0-9a-f]{8}(?=…)/g)].map((m) => m[0]);
    expect(ids.length).toBeGreaterThanOrEqual(3);
    for (const id of ids) expect({ id, inRecord: RECORD.includes(id) }).toEqual({ id, inRecord: true });
    // The refunded orders, as the record has them.
    expect(flat).toContain(`Refunds #${f.main.refunded.slice(0, -1).join(", #")} and #${f.main.refunded.at(-1)}, each on chain`);
  });

  it("claims no status and nothing absolute", () => {
    expect(flat).not.toMatch(/code decides|shortlisted|finalist|certified|guarantee|unhackable|bank-grade|\bsafe\b|\bsecure\b|cannot be|never fails/i);
  });
});
