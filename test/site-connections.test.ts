// /connections and Home's "Connects to" (22 Dec 2026): every name with its true state, read from the one list Purser
// Cloud's Connections and the hub already use (cloud/src/connections.ts). This fails when a page says another state, or
// when a connection is in the list and not on the page. A visitor must not think Xero, Slack or Teams ran live.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { connectionsCatalogue, HUB_DOC, REPO_BLOB, type ConnectionKind, type ConnectionsCatalogue } from "../cloud/src/connections.js";
import { runAskTool } from "../cloud/src/ask/tools.js";
import { MONEY_OUT_NEVER } from "../cloud/src/claude/mcp.js";
import { testCloud } from "./support/cloud.js";
import { AI_EXAMPLE, BANK_FILE_DOC, bankFile, CONNECT_GROUPS, connectGroups, connectsHtml, demoAnswer, HOME_GROUPS, inShort, moneybirdRun, connectionsPage, NO_ENDORSEMENT, STATE_WORDS, statusLine } from "../src/redesign/connectionsPage.js";
import { homePage } from "../src/redesign/home.js";
import { FOOTER_COLUMNS } from "../src/ui/footerNav.js";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";
import { esc } from "../src/redesign/ui.js";

const cat = connectionsCatalogue("");
const all = [...cat.money, ...cat.connections, ...cat.planned.map((p) => ({ ...p, kind: "planned" as const }))];
const words = (h: string) => h.replace(/<\/?span[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the list", () => {
  it("holds every connection of the catalogue once, each with the catalogue's own state", () => {
    const got = connectGroups().flatMap((g) => g.items).filter((c) => c.id !== "bank-file");
    expect(got.map((c) => c.id).sort()).toEqual(all.map((c) => c.id).sort());
    for (const c of all) expect({ id: c.id, state: got.find((x) => x.id === c.id)!.state }).toEqual({ id: c.id, state: STATE_WORDS[c.kind] });
    expect(CONNECT_GROUPS.map((g) => g.title)).toEqual(["Payments", "Your books", "Your own bank", "Your own AI", "Mail and chat", "Developers"]);
  });

  it("stops the build for a connection without a group, or a group's name that is no connection", () => {
    const extra: ConnectionsCatalogue = { ...cat, connections: [...cat.connections, { ...cat.connections[0]!, id: "new-one", name: "New one" }] };
    expect(() => connectGroups(extra)).toThrow(/new-one/);
    expect(() => connectGroups({ ...cat, connections: cat.connections.filter((c) => c.id !== "xero") })).toThrow(/xero/);
  });

  it("says live only where a run is on record or it runs on this site today", () => {
    const said = (k: ConnectionKind | "planned") => STATE_WORDS[k];
    expect(said("sandbox")).toBe("ran live in a sandbox"); expect(said("testnet")).toBe("ran live on a test network");
    expect(said("built, not tested live")).toBe("built, not tried live yet"); expect(said("format export")).toBe("file export"); expect(said("planned")).toBe("planned");
    for (const c of connectGroups().flatMap((g) => g.items)) if (/^(ran|live)/.test(c.state)) {
      const from = [...cat.money, ...cat.connections].find((x) => x.id === c.id)!;
      expect({ id: c.id, ok: from.kind === "live" || Boolean(c.record && existsSync(new URL(`../${c.record.href.slice(REPO_BLOB.length)}`, import.meta.url))) }).toEqual({ id: c.id, ok: true });
    }
    for (const id of ["xero", "xero-csv", "xero-runner", "quickbooks", "exact", "slack-teams", "alerts", "chatgpt"]) expect(connectGroups().flatMap((g) => g.items).find((x) => x.id === id)!.state).not.toMatch(/live in|ran|^live/);
  });
});

describe("/connections", () => {
  const html = connectionsPage();
  it("says of each what it does, its state, and its record or what is missing", () => {
    for (const c of all) {
      const at = html.indexOf(`data-conn="${c.id}"`), row = html.slice(at, html.indexOf("</li>", at));
      expect({ id: c.id, there: at > 0 }).toEqual({ id: c.id, there: true });
      expect(row).toContain(`data-state="${c.kind}"`); expect(words(row).toLowerCase()).toContain(STATE_WORDS[c.kind]); expect(row).toContain(esc(c.name)); expect(row).toContain(esc(inShort(c.what))); expect(c.what.startsWith(inShort(c.what))).toBe(true); expect(row).toContain(esc("doc" in c ? c.doc : ""));
      const rec = "record" in c ? c.record : undefined;
      expect({ id: c.id, ok: rec ? row.includes(esc(rec)) : row.includes(esc(c.needs)) }).toEqual({ id: c.id, ok: true });
    }
  });
  it("promises nothing: no endorsement, no partner, test money", () => {
    expect(html).toContain(NO_ENDORSEMENT); const main = words(html.slice(html.indexOf("<main"), html.indexOf("</main>")));
    expect(main).not.toMatch(/\bpartner/i); expect(main).toMatch(/test money/i); expect(html).not.toMatch(/logo-visa/);
  });
  it("is found from Home, the footer, /docs, the sitemap and llms.txt", async () => {
    expect(connectsHtml()).toContain('href="/connections"'); expect(homePage()).toContain(connectsHtml());
    expect(FOOTER_COLUMNS.flatMap((c) => c.links.map((l) => l[0]))).toContain("/connections"); expect(INDEXABLE_PATHS).toContain("/connections");
    const { docsPage } = await import("../src/redesign/docs.js"); expect(docsPage()).toMatch(/href="\/?connections"/);
    expect(readFileSync(new URL("../llms.txt", import.meta.url), "utf8")).toContain("/connections");
  });
});

describe('Home\'s "Connects to"', () => {
  const html = connectsHtml();
  it("shows the owner's three groups and no more, each as what the reader gets", () => {
    expect([...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1])).toEqual(["Your books", "Your own bank", "Your own AI"]);
    // Nothing is built for these, and Purser sends booked bills to the books: it does not fetch them from there.
    expect(words(`${html} ${connectionsPage()}`)).not.toMatch(/revolut|stripe|(fetch|import|pull|sync)(es|s)? (your )?bills from/i);
  });
  it("says beside the names how far each one is: no name without its state", () => {
    const of = new Map(connectGroups().flatMap((g) => g.items.map((c) => [c.id, c] as const)));
    for (const g of HOME_GROUPS) {
      const items = g.ids.map((id) => of.get(id)!), line = statusLine(items); expect(items.every(Boolean)).toBe(true); expect(html).toContain(esc(line));
      expect(html).toContain(`data-conn="${g.ids.join(" ")}"`);
      // Every state in the group is said, and a name that is further than the rest is named with its own.
      for (const c of items) expect({ id: c.id, said: line.toLowerCase().includes(c.kind === "format export" ? "takes a file you import" : STATE_WORDS[c.kind]) }).toEqual({ id: c.id, said: true });
    }
    expect([...html.matchAll(/data-conn="([^"]+)"/g)].map((m) => m[1])).toEqual(HOME_GROUPS.map((g) => g.ids.join(" ")));
    // No other connection's name stands there without a state.
    for (const n of ["Xero", "Slack", "Teams", "QuickBooks", "Copilot", "Peppol", "Zapier", "Business Central"]) if (n !== "Xero") expect({ n, there: words(html).includes(n) }).toEqual({ n, there: false });
    const at = (id: string) => statusLine(HOME_GROUPS.find((g) => g.id === id)!.ids.map((i) => of.get(i)!));
    expect(at("books")).toBe("Moneybird ran once in a sandbox. The rest is built, not tried live yet.");
    expect(at("bank")).toBe("Built, not tried live yet."); expect(at("ai")).toBe("Claude and MCP are live, with test data. The rest is built, not tried live yet.");
  });
  it("says every state the hub says", () => {
    // The hub's own table, so that the three never say different things.
    const hub = readFileSync(new URL(`../${HUB_DOC}`, import.meta.url), "utf8");
    for (const c of [...cat.money, ...cat.connections]) expect({ c: c.name, hub: hub.includes(`| ${c.name} | ${c.kind} |`) }).toEqual({ c: c.name, hub: true });
  });
});

describe("the company's own bank, and its own AI", () => {
  it("takes the bank file's state from its guide, which the hub repeats; without the label it is not shown", () => {
    const hub = readFileSync(new URL(`../${HUB_DOC}`, import.meta.url), "utf8"), b = bankFile()!;
    expect(b.kind).toBe("built, not tested live"); expect(hub).toMatch(/format export, built, not tested live\):\*\* `npm run bank-file/);
    expect(bankFile("# Bank file\nNo label here.")).toBeNull();
    expect(connectionsPage()).toContain(`${REPO_BLOB}${BANK_FILE_DOC}`); expect(words(connectionsPage())).toMatch(/no bank has taken one/i);
    for (const h of [connectionsPage(), connectsHtml()]) expect(words(h)).toMatch(/you upload it/i);
  });
  it("says Moneybird was read back only while the record says 0 differences", () => {
    const rec = JSON.parse(readFileSync(new URL("../docs/runs/2026-11-12-moneybird-sandbox.json", import.meta.url), "utf8")) as { reconciliation: { documents: number; differences: number } };
    expect(moneybirdRun(rec)).toEqual({ documents: 6, day: "12 November 2026" });
    expect(moneybirdRun({ reconciliation: { ...rec.reconciliation, differences: 1 } })).toBeNull();
  });
  it("answers the example from the demo company as its own tool answers it", async () => {
    const c = testCloud();
    try {
      await c.req("GET", "/v1/health");
      const read = async (status: string) => (await runAskTool({ sql: c.env.sql, ...(c.env.blobs ? { blobs: c.env.blobs } : {}), origin: "", now: new Date() }, "list_invoices", { status }, 1)).text;
      const a = demoAnswer(), waiting = await read("waiting_cfo");
      expect(new Set(waiting.match(/\bAP-\d{4}\b/g)).size).toBe(a.length);
      for (const w of a) { expect(waiting).toContain(w.vendor); expect(waiting).toContain(w.amount); }
      for (const h of [connectionsPage(), connectsHtml()]) { expect(h).toContain(esc(AI_EXAMPLE)); expect(words(h)).toContain(a[0]!.amount); expect(words(h)).toMatch(/demo company, made-up data/i); }
    } finally { c.close(); }
  }, 60_000);
  it("says the limit as the servers keep it: an AI reads and reports, never approves or pays", () => {
    expect(MONEY_OUT_NEVER).toMatch(/^No MCP tool moves money, converts currency or approves, for any token/);
    expect(words(connectsHtml())).toMatch(/It can never approve or pay\./);
    // The runner's Agent API pays with a card inside the CFO's limits: it stands with the payments, not here.
    expect(connectGroups().find((g) => g.id === "ai")!.items.map((c) => c.id)).not.toContain("agent-api");
  });
});

describe("the offline copy of the site", () => {
  it("serves /connections, which Home links to, and checks it with the other pages", async () => {
    const { CHECK_PATHS, startJudge } = await import("../src/cli/judge.js");
    expect(CHECK_PATHS).toContain("/connections");
    const judge = await startJudge(0);
    try { const r = await fetch(`${judge.url}/connections`); expect(r.status).toBe(200); expect(await r.text()).toContain("Your own bank"); } finally { judge.server.close(); }
  }, 60_000);
});
