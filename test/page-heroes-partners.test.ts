// The partner and business pages' headers and pictures (2 December 2026, owner: every page in the README's contents
// tighter, with badges and an animated architecture picture the GitHub iPhone app shows): scripts/page-heroes/partners.ts
// draws them. Each file is what the script writes, each page opens with its header and shows its picture right under
// it, every picture keeps the kit's rules, every figure in FACTS is its record's or the code's, and every badge and
// jump link lands on a file or heading that exists.
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { FACTS, PAGES, headerOf, pictureOf, svgs, withHeader } from "../scripts/page-heroes/partners.js";
import { stripTags, svgRules } from "../scripts/page-kit.js";
import { READ_TOOLS, toolsFor } from "../cloud/src/claude/mcp.js";
import { NAV_GROUPS, SHELL_WORDS } from "../cloud/src/consoleShell.js";
import { ALERT_CHANNELS } from "../cloud/src/alerts.js";
import { visaRunsLine } from "../src/redesign/partners.js";
import type { Caller } from "../cloud/src/auth.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const there = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const json = <T>(p: string) => JSON.parse(read(p)) as T;

/** GitHub's heading anchors in a Markdown file (as test/docs-look.test.ts computes them). */
function anchors(md: string): Set<string> {
  const out = new Set<string>(), seen = new Map<string, number>();
  for (const line of md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const plain = stripTags(h[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")).replace(/[<>*`]/g, "");
    const base = plain.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    out.add(k ? `${base}-${k}` : base);
  }
  return out;
}

/** A link from a page lands: an outside URL is left alone; a file exists; an anchor is a heading of its file. */
function lands(page: string, href: string): boolean {
  if (/^https?:\/\//.test(href)) return true;
  const [raw, anchor] = href.split("#", 2) as [string, string | undefined];
  const dest = raw ? posix.join(posix.dirname(page), raw) : page;
  if (!there(dest)) return false;
  return !anchor || !dest.endsWith(".md") || anchors(read(dest)).has(anchor);
}

describe("the partner and business pages' pictures", () => {
  it("are what the script draws", () => {
    for (const [f, svg] of Object.entries(svgs())) expect({ f, same: there(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("keep the kit's rules: no script, nothing outside, reduced motion, no duplicate attribute, under 16 KB", () => {
    for (const [f, svg] of Object.entries(svgs())) expect({ f, bad: svgRules(svg) }).toEqual({ f, bad: [] });
  });

  it("each page opens with its header and shows its picture right under it, and the paths resolve", () => {
    for (const p of PAGES) {
      const md = read(p.page);
      expect({ page: p.page, asWritten: md === withHeader(p, md) }).toEqual({ page: p.page, asWritten: true });
      expect(md.startsWith(`${headerOf(p)}\n\n${pictureOf(p)}\n\n`)).toBe(true);
      const lines = md.split("\n");
      expect(lines[lines.indexOf("</div>") + 2]).toBe(pictureOf(p));
      expect(md.match(/^# /gm)).toHaveLength(1);
      for (const src of [...pictureOf(p).matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: there(posix.join(posix.dirname(p.page), src)) }).toEqual({ src, there: true });
    }
  });

  it("every badge and every jump link lands on a file or a heading that exists; 3 to 6 jumps, 3 to 6 badges", () => {
    for (const p of PAGES) {
      const head = headerOf(p);
      const badges = [...head.matchAll(/\[!\[[^\]]+\]\([^)]+\)\]\(([^)]+)\)/g)].map((m) => m[1]!);
      expect({ page: p.page, n: badges.length >= 3 && badges.length <= 6 }).toEqual({ page: p.page, n: true });
      for (const href of badges) expect({ page: p.page, href, lands: lands(p.page, href) }).toEqual({ page: p.page, href, lands: true });
      expect({ page: p.page, n: p.jumps.length >= 3 && p.jumps.length <= 6 }).toEqual({ page: p.page, n: true });
      for (const [, href] of p.jumps) expect({ page: p.page, href, lands: lands(p.page, href) }).toEqual({ page: p.page, href, lands: true });
    }
  });

  it("each Mermaid block on these pages comes after the picture, which shows the same thing", () => {
    for (const p of PAGES) {
      const md = read(p.page), pic = md.indexOf(pictureOf(p));
      for (const m of md.matchAll(/^```mermaid$/gm)) expect({ page: p.page, after: m.index! > pic }).toEqual({ page: p.page, after: true });
    }
  });
});

describe("FACTS are the records' and the code's", () => {
  it("Alta: the main run's transactions, mandates and the refusal on chain", () => {
    type Trace = { payments: { rail: string; kind: string }[]; mandates: { event: string; agent: string; cap: string; proposal_id: string | null }[] };
    const t = json<Trace>("docs/demo/main-run-trace.json");
    const alta = t.payments.filter((x) => x.rail === "metal"), n = (k: string) => alta.filter((x) => x.kind === k).length;
    const replaced = t.mandates.filter((m) => m.event === "mandate.replaced");
    expect({ altaTx: alta.length, sales: n("sale"), purchases: n("purchase"), refunds: n("refund"), sweeps: n("sweep"), bound: t.mandates.filter((m) => m.event === "mandate.bound").length, replaced: replaced.length })
      .toEqual({ altaTx: FACTS.metal.altaTx, sales: FACTS.metal.sales, purchases: FACTS.metal.purchases, refunds: FACTS.metal.refunds, sweeps: FACTS.metal.sweeps, bound: FACTS.metal.bound, replaced: FACTS.metal.replaced });
    expect(new Set(replaced.map((m) => m.proposal_id))).toEqual(new Set([FACTS.metal.replacedBy]));
    expect(t.mandates.find((m) => m.event === "mandate.bound" && m.agent === "sourcing")!.cap).toBe(FACTS.metal.refusal.cap);
    const r = FACTS.metal.refusal;
    const ins = json<{ abi: { reasons: string[] }; refusals: { purchase: string; tx: string; event: { name: string; arg_names: string[]; arg_values: (string | number)[] } }[] }>("docs/runs/2026-11-12-metal-inspector.json");
    const ref = ins.refusals.find((x) => x.tx === r.tx)!;
    const arg = (k: string) => ref.event.arg_values[ref.event.arg_names.indexOf(k)]!;
    expect({ purchase: ref.purchase, event: ref.event.name, reason: arg("reason"), amount: Number(arg("amount")) / 1e18 }).toEqual({ purchase: String(r.seq), event: "MandateRefused", reason: r.reason, amount: Number(r.amount) });
    expect(ins.abi.reasons[r.reason]).toBe(r.name);
    expect(read("docs/demo/main-run.json")).toContain(r.tx);
  });

  it("Visa: the runs' counts as /visa gives them, and the 14 November run's purchase and refusals", () => {
    const v = FACTS.visa;
    expect(visaRunsLine()).toBe(`${v.latestPaid} paid in the ${v.latestDay} run (${v.paidAll} paid across ${v.runs} Visa runs)`);
    type P = { step: string; request: { amount: string }; proposal_id: string; outcome: { status: string }; rail_choice: { chosen: string; by: string; offer: { why: string } }; read_back: { mandate: { equal: boolean; before_credential: boolean }; payment_intent: { equal: boolean } } };
    const run = json<{ purchases: P[]; checks: Record<string, { ok: boolean; detail: string }> }>("docs/runs/2026-11-14-vic-5.json");
    const b = run.purchases.find((p) => p.step === "B")!;
    expect({ amount: b.request.amount, status: b.outcome.status, rail: b.rail_choice.chosen, by: b.rail_choice.by, proposal: b.proposal_id, mandate: b.read_back.mandate.equal && b.read_back.mandate.before_credential, intent: b.read_back.payment_intent.equal })
      .toEqual({ amount: v.amount, status: "succeeded", rail: v.rail, by: "claude", proposal: v.proposal, mandate: true, intent: true });
    expect(b.rail_choice.offer.why).toContain(`above the ${v.alone} the agent may spend alone`);
    for (const [k, code] of [["f1_refused_by_credential_check_0_calls", v.refusals[0]], ["f2_refused_by_credential_check_0_calls", v.refusals[1]]] as const) {
      expect(run.checks[k]!.ok).toBe(true);
      expect(run.checks[k]!.detail).toContain(`refused ${code}; calls {"anthropic":0,"airwallex":0,"airi":0}`);
    }
  });

  it("claims: the page's own tables and rows, its 'Last checked' day, and the opening row the picture shows", () => {
    const md = read("docs/claims.md"), lines = md.split("\n");
    let tables = 0, rows = 0, run = 0;
    for (const l of lines) { if (l.startsWith("|")) { if (!run++) tables++; if (run > 2) rows++; } else run = 0; }
    const opening = md.slice(md.indexOf("## The main run (3 November) and the site as it stands"), md.indexOf("\n## ", md.indexOf("## The main run (3 November) and the site as it stands") + 4));
    const openRows = opening.split("\n").filter((l) => /^\| /.test(l) && !/^\| (Claim|---)/.test(l));
    const last = /Last checked on (\d{1,2}) November (\d{4})/.exec(md)!;
    expect({ rows, tables, openingRows: openRows.length, lastChecked: `${last[1]} Nov ${last[2]}` }).toEqual({ rows: FACTS.claims.rows, tables: FACTS.claims.tables, openingRows: FACTS.claims.openingRows, lastChecked: FACTS.claims.lastChecked });
    const main = json<{ proof: { alone: number }; snapshot: { tower: { money_out: { label: string; count: number }[] } } }>("docs/demo/main-run.json");
    const card = main.snapshot.tower.money_out.filter((f) => f.label === "Card spend").reduce((n, f) => n + f.count, 0);
    expect({ alone: main.proof.alone, alta: main.proof.alone - card, card }).toEqual(FACTS.claims.example);
    const row = openRows.find((l) => l.startsWith("| Payments within the limits, no approval at the time |"))!.split("|").map((c) => c.trim());
    const e = FACTS.claims.example;
    expect(row[2]).toBe(`${e.alone}: ${e.alta} Alta payments + ${e.card} card charge`);
    expect(row[3]).toContain("`snapshot.counts.alone`");
    expect(row[4]).toMatch(/docs\/in-depth\.md.*\/proof/);
  });

  it("enterprise: the MCP server's tools, the console's groups and the alert channels", () => {
    const all = toolsFor({ purpose: "claude-propose" } as unknown as Caller);
    expect({ read: READ_TOOLS.length, propose: all.length - READ_TOOLS.length }).toEqual({ read: FACTS.enterprise.readTools, propose: FACTS.enterprise.proposeTools });
    const en = SHELL_WORDS.en as Record<string, string>;
    expect(NAV_GROUPS.map(([g]) => en[`b_${g}`])).toEqual([...FACTS.enterprise.groups]);
    for (const ch of ["email", "slack", "teams"]) expect(ALERT_CHANNELS).toContain(ch);
    expect(read("docs/cloud.md")).toMatch(/\| E-mail \|[^\n]*not yet sent live \|\n\| Slack, Teams \|[^\n]*not yet sent live \|/);
  });

  it("go-live: its table's items by status, and the open ones with who does them", () => {
    const md = read("docs/go-live.md");
    const rows = md.split("\n").filter((l) => /^\| /.test(l) && !/^\| (Item|---)/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
    const by = (s: string) => rows.filter((r) => r[1] === s);
    expect({ items: rows.length, done: by("Done").length, doneNotExercised: by("Done (not exercised)").length, partly: by("Partly").length, open: by("Open").length })
      .toEqual({ items: FACTS.goLive.items, done: FACTS.goLive.done, doneNotExercised: FACTS.goLive.doneNotExercised, partly: FACTS.goLive.partly, open: FACTS.goLive.open });
    // The page names who does each; the picture says "the owner", never a person's name (22 Dec 2026).
    expect(by("Open").map((r) => [r[0], r[3]!.replace(/\bMax\b/g, "the owner").replace(/^Code\b/, "code")])).toEqual(FACTS.goLive.openItems);
  });
});
