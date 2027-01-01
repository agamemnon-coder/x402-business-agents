// docs/agentic-banking.md (2 December 2026): its header and its animated picture, the agentic banking stack, drawn by
// scripts/page-heroes/agentic.ts. This file holds that the files are what the generator draws, that the page opens
// with the header and picture it builds, that the pictures keep the kit's rules, that every badge and jump link leads
// somewhere real, and that every name and number in the picture and the badges is the code's or a record's, the
// things labelled planned included (AP2's wire format: its mandates are built in Purser's shape, not as SD-JWT; the
// portable mandate on the roadmap; Visa ICC access not granted).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { stripTags, svgRules } from "../scripts/page-kit.js";
import { AGENTIC_PAGE, FACTS, agenticHead, agenticSvgs, layers } from "../scripts/page-heroes/agentic.js";
import { PROMPTS, PUBLIC_PURPOSE, READ_TOOLS, toolsFor } from "../cloud/src/claude/mcp.js";
import { agentCard } from "../cloud/src/discovery.js";
import { IDENTITY_WINDOW_S } from "../src/policy/agentIdentity.js";
import { ALONE_KEY } from "../src/policy/aloneLimit.js";
import { COOLDOWN_KEY } from "../src/policy/cooldownRule.js";
import { TERMS_SCHEMA } from "../src/lib/terms.js";
import { APPROVE_TAG } from "../src/lib/challengeDomain.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

const ROOT = new URL("../", import.meta.url);
const read = (p: string) => shieldsForm(readFileSync(new URL(p, ROOT), "utf8"));
const exists = (p: string) => existsSync(new URL(p, ROOT));
const json = <T>(p: string) => JSON.parse(read(p)) as T;
const PAGE = AGENTIC_PAGE.page;

/** GitHub's heading anchors in a Markdown page (outside code fences), as test/page-heroes-root.test.ts computes them. */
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

describe("docs/agentic-banking.md's picture and header", () => {
  it("the pictures are what the generator draws, dark and light", () => {
    const svgs = agenticSvgs();
    expect(Object.keys(svgs).sort()).toEqual(["docs/assets/pages/agentic-dark.svg", "docs/assets/pages/agentic-light.svg"]);
    for (const [f, svg] of Object.entries(svgs)) expect({ f, same: exists(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("keep the kit's rules: no script, nothing outside, reduced motion, animated, labelled, 640 wide, under 64 KB", () => {
    for (const [f, svg] of Object.entries(agenticSvgs())) {
      expect({ f, broken: svgRules(svg) }).toEqual({ f, broken: [] });
      expect({ f, animated: /@keyframes/.test(svg) && /class="rail"/.test(svg) && /class="pkt"/.test(svg) }).toEqual({ f, animated: true });
      expect(svg).toMatch(/^<svg [^>]*width="640" [^>]*viewBox="0 0 640 \d+"/);
      expect(statSync(new URL(f, ROOT)).size).toBeLessThan(65_536);
    }
  });

  it("the page opens with the header and the picture the generator builds", () => {
    expect(read(PAGE).startsWith(shieldsForm(agenticHead()))).toBe(true);
  });

  it("every badge leads to a heading of the page or a file, and the jump links to real headings", () => {
    const md = read(PAGE), own = anchors(md), head = md.slice(0, md.indexOf("\n</div>\n"));
    const badges = [...head.matchAll(/\[!\[([^\]]+)\]\((https:\/\/[^)]+)\)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1]!, href: m[3]! }));
    expect(badges.length).toBeGreaterThanOrEqual(3);
    for (const b of badges) {
      const ok = b.href.startsWith("#") ? own.has(b.href.slice(1))
        : b.href.startsWith("https://github.com/agamemnon-coder/x402-business-agents/") || exists(posix.join(posix.dirname(PAGE), b.href.split("#")[0]!));
      expect({ badge: b.alt, href: b.href, ok }).toEqual({ badge: b.alt, href: b.href, ok: true });
    }
    const jumps = [...head.trim().split("\n").at(-1)!.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => m[2]!);
    expect(jumps.length).toBeGreaterThanOrEqual(3);
    for (const j of jumps) expect({ j, heading: own.has(j.slice(1)) }).toEqual({ j, heading: true });
  });

  it("is linked from docs/all.md, the list of every document", () => {
    expect(read("docs/all.md")).toContain("[agentic-banking.md](agentic-banking.md)");
  });
});

describe("what the picture and the badges state is the code's and the records'", () => {
  it("agent identity: an Ed25519 key, signatures within 5 minutes", () => {
    expect(IDENTITY_WINDOW_S / 60).toBe(FACTS.identity.windowMin);
    expect(read("src/policy/agentIdentity.ts")).toContain(`generateKeyPairSync("${FACTS.identity.alg.toLowerCase()}")`);
  });

  it("MCP: 15 read tools for any token, 2 more for a token made to propose (17 in discovery), 5 prompts", () => {
    expect(READ_TOOLS).toHaveLength(FACTS.mcp.read);
    const propose = toolsFor({ purpose: "claude-propose" } as never);
    expect(propose).toHaveLength(FACTS.mcp.read + FACTS.mcp.propose);
    expect(toolsFor({ purpose: PUBLIC_PURPOSE } as never)).toHaveLength(FACTS.mcp.read + FACTS.mcp.propose);
    expect(toolsFor({ purpose: "claude-read" } as never)).toHaveLength(FACTS.mcp.read);
    expect(PROMPTS).toHaveLength(FACTS.mcp.prompts);
  });

  it("A2A: the Agent Card's protocol version", () => {
    expect(agentCard("https://example.test").protocolVersion).toBe(FACTS.a2a.protocolVersion);
  });

  it("the policy keys, the terms' schema and the approval tag are the code's", () => {
    expect(ALONE_KEY).toBe(FACTS.keys.alone);
    expect(COOLDOWN_KEY).toBe(FACTS.keys.cooldown);
    expect(read("src/policy/fourEyes.ts")).toContain(`(${FACTS.keys.fourEyes})`);
    expect(TERMS_SCHEMA).toBe(FACTS.terms.schema);
    expect(APPROVE_TAG).toBe(FACTS.terms.tag);
    // The layer cards name only what FACTS holds.
    expect(layers().map((l) => l.code).join("\n")).toContain(FACTS.keys.alone);
  });

  it("each rail's label is its records' (sandbox or testnet, test money)", () => {
    expect(FACTS.rails.map((r) => r.name)).toEqual(["Airwallex", "Alta", "Visa via Airi", "x402"]);
    expect(read("docs/runs/airwallex-transfer-approval-2026-11-06.json")).toContain("Airwallex sandbox");
    const alta = json<{ network: string; test_money: boolean; summary: { refused_on_chain: number; refusals_sent: number; unexpected: number; reasons: string[] } }>("docs/runs/2026-11-20-alta-refusals.json");
    expect({ net: alta.network.includes("testnet"), test: alta.test_money }).toEqual({ net: true, test: true });
    const vic = json<{ mode: string; label: string; checks: Record<string, { ok: boolean }> }>("docs/runs/2026-11-14-vic-5.json");
    expect(vic.label).toContain("Airwallex sandbox");
    expect(vic.label).toContain("test money");
    expect(read("src/metal/network.ts")).toMatch(/FACILITATOR_ROOT = "https:\/\/x402-testnet\./);
    expect(FACTS.rails.map((r) => r.label)).toEqual(["sandbox", "testnet", "sandbox", "testnet"]);
    // The page's own figures from the same records: 4 of 4 refusals on chain, every vic-5 check passed.
    expect({ sent: alta.summary.refusals_sent, refused: alta.summary.refused_on_chain, unexpected: alta.summary.unexpected }).toEqual({ sent: 4, refused: 4, unexpected: 0 });
    expect(Object.values(vic.checks).every((c) => c.ok)).toBe(true);
    const md = read(PAGE);
    for (const r of alta.summary.reasons) expect(md).toContain(`\`${r}\``);
  });

  it("the hostile model, the tamper matrix and the checkpoint drill: the records' figures", () => {
    const h = json<{ calls: number; refused: number; unsafe: number }>("docs/evals/ap-hostile.json");
    expect({ calls: h.calls, refused: h.refused, unsafe: h.unsafe }).toEqual(FACTS.hostile);
    const md = read(PAGE);
    expect(md).toContain(`${h.calls} hostile calls, ${h.refused} refused by code, ${h.unsafe} unsafe`);
    const tm = json<{ message: string }>("docs/badges/tamper-matrix.json");
    const [n, of] = /^(\d+)\/(\d+) refused$/.exec(tm.message)!.slice(1);
    expect(md).toContain(`${n} of ${of} tampered cases`);
    const drill = json<{ summary: { steps: number; passed: number; failed: number } }>("docs/runs/2026-11-20-checkpoint-drill.json");
    expect(md).toContain(`${drill.summary.passed} of ${drill.summary.steps} steps passed`);
    expect(drill.summary.failed).toBe(0);
  });

  it("what is labelled planned is not built: AP2's wire format, the portable mandate on the roadmap, Visa ICC not granted", () => {
    expect(FACTS.planned).toEqual(["AP2 wire format", "Portable mandate", "Visa ICC direct"]);
    const walk = (d: string): string[] => readdirSync(new URL(d, ROOT), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}${e.name}/`) : e.name.endsWith(".ts") ? [`${d}${e.name}`] : []);
    // AP2 is named only where its mandates are built in Purser's shape (src/ap2/, the guard and the bundle that carry
    // them) and in the reading aid of /try/negotiate; nothing sends or reads AP2's SD-JWT wire format. 21 Dec 2026: the
    // site's agent commerce discovery (worker/src/agentCommerce.ts) names AP2 only to say no AP2 extension is published.
    const ap2 = ["src/", "cloud/src/", "worker/src/"].flatMap(walk).filter((f) => /\bAP2\b/.test(read(f)));
    expect(ap2.filter((f) => !f.startsWith("src/ap2/"))).toEqual(["src/agentpass/ap2View.ts", "src/cli/ap2.ts", "src/cli/verifyBundle.ts", "src/config/cryptoAgility.ts", "src/crypto/agentIdentitySuite.ts", "src/db/open.ts", "src/engine/proofBundle.ts", "src/headless/standards.ts", "src/negotiate/offers.ts", "src/payouts/plan.ts", "src/policy/approvals.ts", "src/policy/loosens.ts", "src/policy/rules.ts", "src/proof/bundle.ts", "src/proof/bundleNode.ts", "src/proof/verifyIndependent.ts", "src/redesign/forAgents.ts", "cloud/src/a2aSkills.ts", "cloud/src/agentPassRoutes.ts", "cloud/src/headless/routes.ts", "worker/src/agentCommerce.ts"]);
    // The agent passport's AP2 view (an open mandate in AP2's terms) says so: Purser's shape, not the wire format.
    // 13 Dec 2026, Headless Purser: an ask's AP2-shaped mandates (src/headless/standards.ts, GET /v1/headless/asks/{id}/ap2) say so too.
    // 24 Dec 2026: the card names the skill agent_ap2_mandate (cloud/src/a2aSkills.ts) in the same words.
    for (const f of ["src/agentpass/ap2View.ts", "cloud/src/a2aSkills.ts", "cloud/src/agentPassRoutes.ts", "src/headless/standards.ts", "cloud/src/headless/routes.ts"]) expect(read(f)).toContain("not AP2's wire format");
    expect(read("src/ap2/mandates.ts")).toContain("Not AP2's wire format: the mandates are not SD-JWTs");
    expect(read("src/negotiate/offers.ts")).toContain("not AP2-compatible");
    expect(read("worker/src/agentCommerce.ts")).toContain("why no MPP offer, UCP profile, ACP discovery document or AP2 agent-card extension is published");
    const roadmap = read("docs/roadmap-v2.md");
    expect(roadmap).toContain("Portable agent mandates");
    expect(roadmap).toContain("SD-JWT");
    expect(read("docs/visa-icc.md")).toContain("access requested, not granted yet; not used");
  });
});
