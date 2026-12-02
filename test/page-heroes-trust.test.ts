// The "trust" pages' headers and pictures (2 December 2026, owner): scripts/page-heroes/trust.ts draws them. Each file
// is what the script draws; each page opens with its header and shows its picture right under it; every Mermaid block
// has a picture before it for the phone; the pictures keep the kit's rules; FACTS are the code's and the records';
// every badge and jump link lands on something that is there.
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { svgRules } from "../scripts/page-kit.js";
import { FACTS, HEADERS, MERMAID_PICTURES, PLACES, REUSED, picture, trustSvgs, zeroTrustTop, type ZeroTrustNumbers } from "../scripts/page-heroes/trust.js";
import { HYBRID_SCHEME } from "../src/audit/pq.js";
import { FRAMEWORKS, statusCounts } from "../src/compliance/controls.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const there = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const PAGES = ["docs/zero-trust.md", "docs/security/post-quantum.md", "docs/governance.md", "docs/diagrams.md"];
type Report = ZeroTrustNumbers & { layer_list: { id: string; name: string; owner: string }[]; attacks: { stopped_by: { layer: string } }[] };
const report = () => JSON.parse(read("docs/zero-trust/report.json")) as Report;

/** GitHub's anchor for a heading. */
const slug = (h: string) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
/** The anchors of a Markdown file's headings, code blocks aside. */
function anchors(md: string): Set<string> {
  let fence = false;
  const out = new Set<string>();
  for (const l of md.split("\n")) {
    if (l.startsWith("```")) fence = !fence;
    else if (!fence) { const m = /^#{1,6} (.+)$/.exec(l); if (m) out.add(slug(m[1]!)); }
  }
  return out;
}
const header = (page: string) => (page === "docs/zero-trust.md" ? zeroTrustTop(report()) : HEADERS[page]!);

describe("the trust pages' pictures and headers", () => {
  it("are what the script draws", () => {
    const svgs = trustSvgs();
    expect(Object.keys(svgs)).toHaveLength(PLACES.length * 2);
    for (const [f, svg] of Object.entries(svgs)) expect({ f, same: there(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("keep the kit's rules: no script, nothing outside, reduced motion, no duplicate attribute, small", () => {
    for (const [f, svg] of Object.entries(trustSvgs())) {
      expect({ f, bad: svgRules(svg) }).toEqual({ f, bad: [] });
      expect(svg).toMatch(/@keyframes/);
      expect(svg).toMatch(/class="(rail|pkt|in)"/);
    }
  });

  it("each page opens with its header, and its picture is right under it; the paths resolve", () => {
    for (const page of PAGES) {
      const md = read(page);
      const top = page === "docs/zero-trust.md" ? md.slice(md.indexOf("\n") + 1) : md; // the generator's comment line first
      expect(top.startsWith(`${header(page)}\n`), page).toBe(true);
    }
    for (const p of PLACES) {
      const lines = read(p.page).split("\n");
      const pic = picture(p.slug, p.page);
      expect({ p: p.slug, at: lines.indexOf(p.after) }).not.toEqual({ p: p.slug, at: -1 });
      expect(lines[lines.indexOf(p.after) + 1]).toBe("");
      expect(lines[lines.indexOf(p.after) + 2]).toBe(pic);
    }
    for (const page of PAGES) {
      const md = read(page);
      for (const src of [...md.matchAll(/<(?:img|source)[^>]*?(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!).filter((s) => !s.startsWith("http"))) {
        expect({ page, src, there: there(posix.join(posix.dirname(page), src)) }).toEqual({ page, src, there: true });
      }
    }
  });

  it("every badge links to a file or a heading that is there, and every jump link hits a heading", () => {
    for (const page of PAGES) {
      const h = header(page), md = read(page), own = anchors(md);
      const badges = [...h.matchAll(/\[!\[([^\]]+)\]\(([^)]+)\)\]\(([^)]+)\)/g)];
      expect({ page, n: badges.length >= 4 && badges.length <= 7 }).toEqual({ page, n: true });
      for (const [, alt, , href] of badges) {
        if (href!.startsWith("https://")) { expect(alt).toBe("CI"); continue; }
        const [file, anchor] = href!.split("#");
        const target = file ? posix.normalize(posix.join(posix.dirname(page), file)) : page;
        expect({ page, href, there: there(target) }).toEqual({ page, href, there: true });
        if (anchor) expect({ page, href, heading: (file ? anchors(read(target)) : own).has(anchor) }).toEqual({ page, href, heading: true });
      }
      const jumpLine = h.split("\n").filter((l) => l.startsWith("[") && !l.startsWith("[!")).at(-1)!;
      const jumps = [...jumpLine.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]!);
      expect({ page, n: jumps.length >= 3 && jumps.length <= 6 }).toEqual({ page, n: true });
      for (const j of jumps) expect({ page, j, heading: own.has(j) }).toEqual({ page, j, heading: true });
    }
  });

  it("every Mermaid block has a picture before it that a phone shows", () => {
    for (const [page, pics] of Object.entries(MERMAID_PICTURES)) {
      const md = read(page);
      const blocks = [...md.matchAll(/^```mermaid\n[\s\S]*?^```$/gm)];
      expect(blocks.map(() => "block")).toEqual(pics.map(() => "block"));
      let from = 0;
      blocks.forEach((b, i) => {
        expect({ page, i, before: md.slice(from, b.index).includes(`<img src="${pics[i]}"`) }).toEqual({ page, i, before: true });
        expect(there(posix.join(posix.dirname(page), pics[i]!)), pics[i]).toBe(true);
        from = b.index! + b[0].length;
      });
    }
    // The reused pictures are shown as they are, and both themes are there.
    for (const pic of Object.values(REUSED)) for (const src of [...pic.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect(there(`docs/${src}`), src).toBe(true);
  });
});

describe("FACTS are the code's and the records'", () => {
  it("zero trust: the report's numbers, layers and per-layer stops", () => {
    const r = report(), z = FACTS.zeroTrust;
    expect({ attacks: z.attacks, stopped: z.stopped, moved: z.moved, layers: z.layers, minDepth: z.minDepth, hostileCalls: z.hostileCalls, hostileUnsafe: z.hostileUnsafe })
      .toEqual({ attacks: r.attacks_run, stopped: r.attacks_stopped, moved: r.attacks_where_money_moved, layers: r.layers, minDepth: r.min_depth, hostileCalls: r.hostile_tool_calls, hostileUnsafe: r.hostile_unsafe_by_ledger });
    expect(z.names.map((n) => [...n])).toEqual(r.layer_list.map((l) => [l.id, l.name, l.owner]));
    for (const l of r.layer_list) expect({ l: l.id, n: z.perLayer[l.id as keyof typeof z.perLayer] }).toEqual({ l: l.id, n: r.attacks.filter((a) => a.stopped_by.layer === l.id).length });
  });

  it("post-quantum: the scheme, the contexts, the library, the sizes, the measured hosts, the CBOM", () => {
    const pq = FACTS.postQuantum;
    expect(pq.scheme).toBe(HYBRID_SCHEME);
    for (const c of pq.contexts) expect(read("src/audit/pq.ts")).toContain(`"${c}"`);
    expect((JSON.parse(read("package.json")) as { dependencies: Record<string, string> }).dependencies["@noble/post-quantum"]).toBe(pq.noble);
    expect({ sig: pq.sigBytes, pub: pq.pubKeyBytes }).toEqual({ sig: ml_dsa65.lengths.signature, pub: ml_dsa65.lengths.publicKey });
    const page = read("docs/security/post-quantum.md");
    for (const h of pq.tlsHosts) expect(page).toMatch(new RegExp(`\\| \\d{4}-\\d{2}-\\d{2} \\| \`${h}\\.max-31b\\.workers\\.dev\` \\| \`${pq.tlsGroup}\` \\| pq-hybrid \\|`));
    expect([...page.matchAll(/^\| \d{4}-\d{2}-\d{2} \| `[^`]+` \| `X25519MLKEM768` \| (\S+) \|/gm)].map((m) => m[1])).toEqual(pq.tlsHosts.map(() => "pq-hybrid"));
    const cbom = JSON.parse(read("docs/security/cbom.cdx.json")) as { bomFormat: string; specVersion: string };
    expect(`${cbom.bomFormat} ${cbom.specVersion}`).toBe(pq.cbom);
  });

  it("governance: the principles and their status, the frameworks, the agents", () => {
    const g = FACTS.governance, md = read("docs/governance.md");
    const rows = [...md.matchAll(/^\| ([a-z]) \| "[^\n]*\| ([^|\n]+) \|$/gm)];
    expect(rows.map((m) => m[1])).toEqual(["a", "b", "c", "d", "e", "f", "g"].slice(0, g.principles));
    expect(rows.filter((m) => m[2]!.trim().startsWith("Held")).length).toBe(g.held);
    expect(rows.filter((m) => m[2]!.trim().startsWith("Partly")).length).toBe(g.partly);
    expect(FRAMEWORKS.length).toBe(g.frameworks);
    expect(statusCounts().reduce((n, c) => n + c.requirements, 0)).toBe(g.requirements);
    expect(read("src/claude/reader.ts")).toMatch(/class ClaudeReader|ClaudeReader/);
    expect(read("src/ap/checkerAgent.ts")).toContain("The Checker agent");
    for (const a of g.agents.slice(2)) expect(read("src/config/policy.ts")).toContain(`firstName: "${a}"`);
  });

  it("diagrams: five Mermaid blocks, the Workers and their objects, the mandate run as its record says", () => {
    const d = FACTS.diagrams;
    expect([...read("docs/diagrams.md").matchAll(/^```mermaid$/gm)]).toHaveLength(d.mermaid);
    for (const [name, file] of Object.entries(d.workers)) expect(read(file)).toContain(`"name": "${name}"`);
    expect(read("worker/wrangler.jsonc")).toContain(`"class_name": "${d.objects[0]}"`);
    expect(read("cloud/wrangler.try.jsonc")).toContain(`"class_name": "${d.objects[1]}"`);
    expect(read("worker/wrangler.jsonc")).toContain(`"binding": "${d.binding}"`);
    const m = d.mandate, rec = read(m.record);
    for (const s of [m.owners, `up to ${m.cap} a payment, ${m.budget} in all, ${m.payee} only`, `pays ${m.cap} to ${m.payee} inside the mandate`, `${m.over} to ${m.payee}, over the mandate's ${m.cap} cap`, m.reason,
      `propose P-0002: replace the sourcing mandate: cap ${m.cap} → ${m.raised}`, `pays ${m.over} to ${m.payee}: the amount Metal refused before`, "propose P-0003: revoke the sourcing mandate", "**2 of 2 approvals**", "virtual test passkey"]) expect(rec, s).toContain(s);
  });
});
