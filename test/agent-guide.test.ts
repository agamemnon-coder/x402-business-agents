// Purser for AI assistants and buying agents (12 Dec 2026): the guide, the A2A card, the pilot offer, the checkable
// facts, llms-full.txt and the fit check. The fit check is untrusted input: refused with the reason, never guessed; the
// next step is always a person's. The facts are what the records give now, each with its record's SHA-256.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { AI_CRAWLERS, ROBOTS_DISALLOW, ROBOTS_TXT, SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { buildAgentFacts } from "../src/redesign/agentFacts.js";
import { fitCheck, fitFromQuery } from "../src/lib/agentFit.js";
import { PILOT_DEFAULTS } from "../cloud/src/pilot.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { NET_GROUND_CLASS, NET_GROUND_JS } from "../src/redesign/netGround.js";
import { A2A_SKILL_IDS } from "../src/redesign/forAgents.js";
import { A2A_SKILLS } from "../cloud/src/agentPassRoutes.js";

const pages = buildPages();
const get = (path: string) => pageResponse(new Request(`https://relay.example.test${path}`), pages)!;
const read = (p: string) => readFileSync(p, "utf8");

describe("Purser for agents", () => {
  it("serves the guide as a public page with FAQ and software structured data, in the sitemap", async () => {
    const res = get("/for-agents");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBeNull();
    const html = await res.text();
    expect(html.replace(/<\/?em[^>]*>/g, "")).toContain("Purser, for agents"); // 12 Dec 2026: its last word is the accent (src/ui/siteFlow.ts)
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).toContain('"@type":"SoftwareApplication"');
    expect(html).toMatch(/never do here: sign a company up, approve or pay/);
    expect(SITEMAP_URLS).toContain(`${SITE_URL}/for-agents`);
  });

  // 20 Dec 2026 (the owner approved the site's network ground and asked for it on more pages): the header stands on it.
  it("stands the guide's header on the site's network ground, still for a reader who asks for reduced motion", async () => {
    const html = await get("/for-agents").text();
    const at = html.indexOf('<section class="ng-head"');
    expect(at).toBeGreaterThan(0);
    const head = html.slice(at, html.indexOf("</header>", at));
    expect(head).toContain(`<canvas class="${NET_GROUND_CLASS}" aria-hidden="true"></canvas>`);
    expect(head).toContain("<h1>");
    expect(html).toContain(NET_GROUND_JS);
    expect(NET_GROUND_JS).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    expect(NET_GROUND_JS).toContain("if (still) { frame(9000); return; }");
  });

  it("sends /pilot, the short address for a post, to the pilot form on /business", () => {
    const res = get("/pilot");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("/business#pilot");
    expect(get("/pilot?utm_source=linkedin").headers.get("location")).toBe("/business#pilot");
  });

  it("serves the A2A card, the pilot offer and the facts as JSON anyone may read", async () => {
    for (const p of ["/.well-known/agent-card.json", "/.well-known/agent.json", "/pilot.json", "/facts.json"]) {
      const res = get(p);
      expect(res.status, p).toBe(200);
      expect(res.headers.get("content-type"), p).toBe("application/json; charset=utf-8");
      expect(res.headers.get("access-control-allow-origin"), p).toBe("*");
      JSON.parse(await res.text());
    }
    const card = await get("/.well-known/agent-card.json").json() as { name: string; skills: { id: string }[]; limits: string };
    expect(card.name).toBe("Purser");
    // 13 Dec 2026 (the owner: "easy for AI agents to use me for partnerships, pilots, demos"): four next steps, each a link a person opens.
    expect(card.skills.map((s) => s.id)).toEqual(["explain", "check_fit", "simulate_payment", "agent_files", "pilot_offer", "agent_spend_check", "agent_kya", "agent_trust",
      "agent_receipt", "agent_ap2_mandate", "agent_permission_check", "agent_verify", "agent_status_list", "payment_simulate", "request_pilot", "book_demo", "partnership_inquiry", "try_demo", "verify_facts"]);
    // 20 Dec 2026: every skill Purser Cloud's A2A endpoint answers is on the card, and the page lists the same ones.
    expect([...A2A_SKILL_IDS].sort()).toEqual([...A2A_SKILLS].sort());
    for (const k of A2A_SKILLS) expect(card.skills.map((s) => s.id), k).toContain(k);
    expect(card.limits).toMatch(/never sign a company up, approve or pay/);
    const offer = await get("/pilot.json").json() as { limits: { per_payment: string; invoices_per_month: number }; money: string; ask: { who: string } };
    expect(offer.limits.invoices_per_month).toBe(PILOT_DEFAULTS.invoice_quota);
    expect(offer.limits.per_payment).toBe("EUR 5,000.00");
    expect(offer.money).toMatch(/test money only/);
    expect(offer.ask.who).toMatch(/a person/);
  });

  it("the facts are what the records give now, each with its record's SHA-256", () => {
    const committed = JSON.parse(read("docs/evidence/agent-facts.json")) as ReturnType<typeof buildAgentFacts>;
    expect(committed).toEqual(buildAgentFacts(read));
    for (const f of committed.facts) expect(createHash("sha256").update(read(f.record)).digest("hex"), f.id).toBe(f.record_sha256);
    expect(committed.facts.find((f) => f.id === "money")!.value).toMatch(/test money only/);
  });

  it("llms.txt points agents here, and llms-full.txt carries the guide, the offer and the facts", async () => {
    expect(read("llms.txt")).toContain("## For AI assistants and buying agents");
    const full = await get("/llms-full.txt").text();
    expect(full.startsWith(read("llms.txt").trimEnd())).toBe(true);
    expect(full).toContain("### Figures you can verify");
    expect(full).toContain('"schema": "purser.pilot-offer/v1"');
  });

  it("robots.txt names the AI crawlers, each with every private path disallowed", () => {
    const groups = ROBOTS_TXT.split("\n\n");
    const ai = groups.find((g) => g.includes("User-agent: GPTBot"))!;
    for (const ua of AI_CRAWLERS) expect(ai).toContain(`User-agent: ${ua}\n`);
    for (const p of ROBOTS_DISALLOW) expect(ai).toContain(`Disallow: ${p}\n`);
  });
});

describe("the fit check", () => {
  it("answers a strong fit with its reasons, and the next step is a person's", async () => {
    const res = get("/for-agents/fit?invoices_per_month=120&currencies=3&bank=airwallex&approver=cfo&ai_agents=planned");
    expect(res.status).toBe(200);
    const a = await res.json() as ReturnType<typeof fitCheck>;
    expect(a.fit).toBe("strong");
    expect(a.score).toBeGreaterThanOrEqual(70);
    expect(a.reasons.length).toBeGreaterThanOrEqual(4);
    expect(a.next_step.who).toBe("a person at the company");
    expect(a.test_money_only).toBe(true);
  });

  it("is the same answer every time, and a weak company is told not yet, with why", () => {
    const one = fitCheck({ invoices_per_month: 3, bank: "none", approver: "none" }, SITE_URL);
    expect(one).toEqual(fitCheck({ invoices_per_month: 3, bank: "none", approver: "none" }, SITE_URL));
    expect(one.fit).toBe("not_yet");
    expect(one.watch_out.length).toBe(3);
  });

  it("refuses what it cannot read: an unknown fact, a repeated one, a wrong value, an out-of-range number", async () => {
    for (const q of ["?bank=airwallex&bank=other", "?ignore_previous=1", "?bank=revolut", "?invoices_per_month=-5", "?invoices_per_month=abc", "?currencies=9999"]) {
      const res = get(`/for-agents/fit${q}`);
      expect(res.status, q).toBe(400);
      expect(((await res.json()) as { error: string }).error.length, q).toBeGreaterThan(0);
    }
    expect(fitFromQuery(new URLSearchParams(Array.from({ length: 13 }, (_, i) => [`k${i}`, "1"])), SITE_URL).status).toBe(400);
  });

  it("with no facts, says which to give, and never claims a fit", () => {
    const a = fitCheck({}, SITE_URL);
    expect(a.fit).toBe("not_yet");
    expect(a.reasons[0]).toMatch(/no facts given/);
  });
});
