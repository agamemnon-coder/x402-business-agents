// "Connect Purser to anything" (20 Nov, the owner: "make it clear and possible that Purser connects to everything and
// everyone, findable in the docs and in Purser Cloud"). It holds: every connection the hub names is in the catalogue
// GET /v1/connections serves (cloud/src/connections.ts) with the same label, or is marked "planned" and is not there;
// every catalogue entry is in the hub, under its group; every link in the hub reaches a file in the repository (and an
// in-page anchor a heading); and Purser Cloud's Settings, Connections renders that list with each label and guide.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { CONNECTION_GROUPS, connectionsCatalogue, HUB_DOC, REPO_BLOB, type ConnectionGroup } from "../cloud/src/connections.js";
import { BRAND_LOGOS } from "../cloud/src/brandLogos.gen.js";
import { CONNECTIONS_LOGOS_JS, CONNECTIONS_VIEW_JS } from "../cloud/src/connectionsView.js";
import { createHash } from "node:crypto";
import { consolePage } from "../cloud/src/console.js";
import { CONNECT_HUB_DOC, CONNECT_HUB_LABEL, homePage } from "../src/redesign/home.js";
import { CONNECTION_PRODUCTS } from "../cloud/src/connectionProducts.js";
import { MESSAGES } from "../src/ui/i18n.js";

const ROOT = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const HUB = read(HUB_DOC);
const ORIGIN = "https://cloud.test";
const cat = connectionsCatalogue(ORIGIN);
const all = [...cat.money, ...cat.connections];

/** The hub's sections, by group, in its order (the headings the console's groups follow). */
const SECTION: Record<ConnectionGroup, string> = {
  rails: "## Payment rails", ai: "## AI agents over MCP", api: "## The API and webhooks", "no-code": "## No-code tools",
  accounting: "## Accounting", more: "## Peppol, ISO 20022, chat, workplace and the full export",
};
const LABELS = ["live", "sandbox", "testnet", "format export", "built, not tested live", "built, run once in a sandbox", "planned"];

/** Each row of the hub's connection tables, with the section it sits under. */
function hubRows(): { section: string; name: string; label: string; quickstart: string; guide: string }[] {
  const out: { section: string; name: string; label: string; quickstart: string; guide: string }[] = [];
  let section = "", inTable = false;
  for (const line of HUB.split("\n")) {
    if (line.startsWith("## ")) { section = line; inTable = false; continue; }
    if (line === "| Connection | Label | Quickstart | Guide |") { inTable = true; continue; }
    if (!inTable || line.startsWith("|---")) continue;
    if (!line.startsWith("| ")) { inTable = false; continue; }
    const cells = line.slice(2, -2).split(" | ");
    expect({ line, cells: cells.length }).toEqual({ line, cells: 4 });
    out.push({ section, name: cells[0]!, label: cells[1]!, quickstart: cells[2]!, guide: cells[3]! });
  }
  return out;
}

/** GitHub's anchor for a heading. */
const slug = (h: string) => h.replace(/^#+\s*/, "").toLowerCase().replace(/[`*]/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-");
const anchorsOf = (text: string) => new Set(text.split("\n").filter((l) => /^#{1,6} /.test(l)).map(slug));

describe("the hub, docs/integrations/README.md", () => {
  const rows = hubRows();

  it("is titled 'Connect Purser to anything', with its groups in order, each a table", () => {
    // The page opens with a centred header (mark, title, badges), like docs/mcp.md; its first H1 is the title.
    expect(HUB.split("\n").find((l) => l.startsWith("# "))).toBe("# Connect Purser to anything");
    const at = CONNECTION_GROUPS.map((g) => HUB.indexOf(`\n${SECTION[g]}\n`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const g of CONNECTION_GROUPS) expect({ g, rows: rows.filter((r) => r.section === SECTION[g]).length > 0 }).toEqual({ g, rows: true });
  });

  it("names each connection with the catalogue's label, or 'planned' for one the catalogue does not hold", () => {
    expect(rows.length).toBeGreaterThan(25);
    for (const r of rows) {
      expect({ name: r.name, label: LABELS.includes(r.label) }).toEqual({ name: r.name, label: true });
      const c = all.find((x) => x.name === r.name);
      if (r.label === "planned") expect({ name: r.name, inCatalogue: Boolean(c) }).toEqual({ name: r.name, inCatalogue: false });
      else expect({ name: r.name, label: c?.kind ?? "not in cloud/src/connections.ts" }).toEqual({ name: r.name, label: r.label });
      expect({ name: r.name, quickstart: r.quickstart.length > 10, guide: /\]\(/.test(r.guide) }).toEqual({ name: r.name, quickstart: true, guide: true });
    }
    expect(rows.filter((r) => r.label === "planned").map((r) => r.name)).toEqual(["Open banking payment initiation (PSD2)", "QuickBooks Online (API)", "Peppol network (an Access Point)"]);
  });

  it("holds every catalogue entry once, under its group's section", () => {
    for (const c of all) {
      const found = rows.filter((r) => r.name === c.name);
      expect({ name: c.name, n: found.length, section: found[0]?.section }).toEqual({ name: c.name, n: 1, section: SECTION[c.group] });
    }
  });

  it("links only to files in the repository (and in-page anchors to its own headings)", () => {
    const links = [...HUB.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(40);
    const own = anchorsOf(HUB);
    for (const l of links) {
      if (/^https?:/.test(l)) continue;
      const [path, anchor] = l.split("#") as [string, string | undefined];
      if (!path) { expect({ l, anchor: own.has(anchor!) }).toEqual({ l, anchor: true }); continue; }
      const file = new URL(path, new URL(HUB_DOC, ROOT));
      expect({ l, exists: existsSync(file) }).toEqual({ l, exists: true });
      if (anchor && file.pathname.endsWith(".md")) expect({ l, anchor: anchorsOf(readFileSync(file, "utf8")).has(anchor) }).toEqual({ l, anchor: true });
    }
  });

  it("says Alta (formerly Metal) at its first mention, implies no endorsement, and has 'Build your own connector'", () => {
    expect(HUB.indexOf("Alta (formerly Metal)")).toBe(HUB.search(/\bAlta\b/));
    expect(HUB).toMatch(/no endorsement implied/i);
    const own = HUB.slice(HUB.indexOf("## Build your own connector"), HUB.indexOf("\n## ", HUB.indexOf("## Build your own connector") + 5));
    for (const want of ["read and propose", "/v1/openapi.json", "x-purser-signature", "HMAC-SHA256", "/mcp"]) expect({ want, there: own.includes(want) }).toEqual({ want, there: true });
  });
});

describe("the catalogue, GET /v1/connections", () => {
  it("links each connection to a guide that is a file in the repository, with its anchor", () => {
    expect(cat.hub).toBe(`${REPO_BLOB}${HUB_DOC}`);
    for (const c of all) {
      expect({ name: c.name, doc: c.doc.startsWith(REPO_BLOB) }).toEqual({ name: c.name, doc: true });
      const [path, anchor] = c.doc.slice(REPO_BLOB.length).split("#") as [string, string | undefined];
      expect({ name: c.name, exists: existsSync(new URL(path, ROOT)) }).toEqual({ name: c.name, exists: true });
      if (anchor) expect({ name: c.name, anchor: anchorsOf(read(path)).has(anchor) }).toEqual({ name: c.name, anchor: true });
    }
  });

  it("has the console's words for every group and label, in Dutch and English", () => {
    const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const keys = [...CONNECTION_GROUPS.map((g) => `cs.cx.group.${keyOf(g)}`), ...new Set(all.map((c) => `cs.cx.kind.${keyOf(c.kind)}`))];
    const page = ["cs.cx.kind.planned", "cs.cx.more", "cs.cx.needs", "cs.cx.here.connected", "cs.cx.here.not_connected", "cs.cx.here.not_available",
      "cs.cx.sum.here", "cs.cx.sum.live", "cs.cx.sum.test", "cs.cx.sum.file", "cs.cx.sum.built", "cs.cx.sum.planned", "cs.nav.connections", "cs.cxp.lede", "cs.cxp.setup", "cs.cxp.setup_sub", "cs.cxp.setup_sub_reader"];
    for (const k of [...keys, ...page, "cs.cx.title", "cs.cx.lede", "cs.cx.hub", "cs.cx.guide", "cs.cx.rule"]) {
      expect({ k, en: k in MESSAGES.en, nl: k in MESSAGES.nl }).toEqual({ k, en: true, nl: true });
    }
    expect(MESSAGES.nl["cs.cx.title" as keyof typeof MESSAGES.nl]).toBe("Alle koppelingen");
  });

  it("gives every connection a unique id, what a company needs, the company's own rows it stands on, and a record that is a file", async () => {
    const ids = [...all.map((c) => c.id), ...cat.planned.map((p) => p.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of all) expect({ name: c.name, needs: c.needs.length > 10 }).toEqual({ name: c.name, needs: true });
    // The rows a card stands on are the ids GET /v1/connections/mine really returns.
    const { testCloud } = await import("./support/cloud.js");
    const c = testCloud();
    try {
      const t = await c.tenant("hub");
      const mine = new Set(((await c.req("GET", "/v1/connections/mine", { key: t.session })).json.items as { id: string }[]).map((x) => x.id));
      for (const x of all) for (const id of x.company) expect({ name: x.name, id, known: mine.has(id) }).toEqual({ name: x.name, id, known: true });
    } finally { c.close(); }
    // A record backs only a label that claims a run, and it is a file in the repository.
    for (const x of all.filter((y) => y.record)) {
      expect({ name: x.name, kind: ["live", "sandbox", "testnet", "built, run once in a sandbox"].includes(x.kind) }).toEqual({ name: x.name, kind: true });
      expect({ name: x.name, exists: existsSync(new URL(x.record!.slice(REPO_BLOB.length), ROOT)) }).toEqual({ name: x.name, exists: true });
    }
    // Every planned one is a "planned" row of the hub, under its group.
    const rows = hubRows();
    for (const p of cat.planned) expect(rows.find((r) => r.name === p.name)).toMatchObject({ label: "planned", section: SECTION[p.group] });
  });
});

describe("where the hub is linked", () => {
  it("from the README (next to Connect any AI, and its row in More), docs/README.md, llms.txt and Home's footer", () => {
    // 13 Dec 2026: Try it and More are in docs/readme-in-full.md, which the README links; read with its links from the root.
    const readme = readmeInFull();
    expect(readme.split(`](${HUB_DOC})`).length - 1).toBe(2);
    expect(readme).toMatch(/\(\[Connect any AI\]\(#more\)\)\. Everything else Purser connects to, each labelled: \[Connect Purser to anything\]\(docs\/integrations\/README\.md\)\./);
    expect(readme).toMatch(/\n\| Connect any AI \|[^\n]*\n\| Connect to anything \|[^\n]*\]\(docs\/integrations\/README\.md\) \|\n/);
    expect(read("docs/README.md")).toContain("[integrations/README.md](integrations/README.md): **Connect Purser to anything**");
    expect(read("llms.txt")).toContain(`- Connect Purser to anything: `);
    expect(read("llms.txt")).toContain(`${REPO_BLOB}${HUB_DOC}`);
    expect(CONNECT_HUB_DOC).toBe(HUB_DOC);
    const foot = /<footer class="foot">[\s\S]*?<\/footer>/.exec(homePage())![0];
    expect(foot).toContain(`<a class="flink" href="${REPO_BLOB}${HUB_DOC}">${CONNECT_HUB_LABEL}</a>`);
  });
});

/** A stand-in for the console's el(): a tree of plain objects, its text read back as a person would. */
type Node = { tag: string; cls: string; kids: (Node | string)[]; href?: string; target?: string; rel?: string };
const el = (tag: string, cls: string, kids?: unknown): Node => ({ tag, cls, kids: ([] as unknown[]).concat(kids ?? []).filter((k) => k !== null && k !== undefined && k !== false) as (Node | string)[] });
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const find = (n: Node | string, pick: (x: Node) => boolean, out: Node[] = []): Node[] => {
  if (typeof n === "string") return out;
  if (pick(n)) out.push(n);
  for (const k of n.kids) find(k, pick, out);
  return out;
};

describe("Purser Cloud's Connections page (its own tab since 21 Nov; rows since 22 Dec 2026)", () => {
  type View = (c: unknown, t: unknown, tk: unknown, e: typeof el, o?: unknown) => Node[];
  const view = () => new Function(`${CONNECTIONS_VIEW_JS}\nreturn connectionsViewOf;`)() as View;
  const render = (lang: "en" | "nl", o?: unknown) => {
    const m = MESSAGES[lang] as Record<string, string>;
    const t = (k: string, v?: Record<string, string>) => { let s = m[k] ?? k; for (const x in v ?? {}) s = s.split(`{${x}}`).join(v![x]!); return s; };
    const tk = (k: string, fallback: string) => (k in m ? m[k]! : fallback);
    return el("div", "card panel connections", view()(JSON.parse(JSON.stringify(cat)), t, tk, el, o));
  };
  const rows = (card: Node) => find(card, (n) => n.tag === "li" && n.cls.startsWith("cx-row"));
  const nameOf = (li: Node) => find(li, (n) => n.tag === "b").map(text)[0];
  // A row shows the page's own name for a connection where it has one (30 Dec 2026), else the catalogue's without its "(API)".
  const shownAs = (name: string, lang: "en" | "nl" = "en") => (MESSAGES[lang] as Record<string, string>)[`cs.cx.n.${everything.find((c) => c.name === name)?.id}`] ?? name.replace(/ \(API\)$/, "");
  const rowOf = (card: Node, name: string) => rows(card).find((li) => nameOf(li) === (name in PRODUCTS ? name : shownAs(name)))!;
  /** A way in of a product row (Xero, Exact Online, QuickBooks Online), by its catalogue name. */
  const wayOf = (card: Node, name: string) => find(card, (n) => n.tag === "li" && n.cls === "cx-way").find((li) => nameOf(li) === shownAs(name) && text(li).includes(everything.find((c) => c.name === name)!.what));
  /** The status said on a row (or on a product's way in), not those folded in its details. */
  const statusOf = (li: Node) => find(li.kids.find((k): k is Node => typeof k !== "string" && (k.cls === "cx-sts" || k.cls === "cx-wh"))!, (n) => n.cls.startsWith("cx-st ")).map(text);
  // 22 Dec 2026 (the owner: "clean, like Cloudflare's dashboard"): the catalogue's labels, said plainly.
  const SAID: Record<string, string> = { live: "Works", sandbox: "Works with test data", testnet: "Works with test data", "built, run once in a sandbox": "Works with test data", "format export": "File only", "built, not tested live": "Built, not tried live yet", planned: "Planned" };
  const everything = [...all, ...cat.planned.map((p) => ({ ...p, kind: "planned", record: undefined as string | undefined, company: [] as string[], steps: 0, technical: undefined as true | undefined }))];
  // The grouping shared with the site (cloud/src/connectionProducts.ts).
  const PRODUCTS: Record<string, string[]> = Object.fromEntries(CONNECTION_PRODUCTS.map((p) => [p.name, [...p.ids]]));
  const inProduct = new Set(Object.values(PRODUCTS).flat());

  it("puts every connection in the registry on the page with its status: its own row, or a way in on its product's row", () => {
    const card = render("en");
    expect(rows(card)).toHaveLength(everything.length - inProduct.size + Object.keys(PRODUCTS).length);
    for (const c of everything) {
      const li = inProduct.has(c.id) ? wayOf(card, c.name)! : rowOf(card, c.name);
      expect({ name: c.name, there: !!li }).toEqual({ name: c.name, there: true });
      const hrefs = find(li, (n) => n.tag === "a").map((a) => a.href);
      // The guide is English and for a developer: only what takes one links to it. A run on record is said, not linked.
      expect({ name: c.name, status: statusOf(li), doc: hrefs.includes(c.doc), links: hrefs.length, needs: text(find(li, (n) => n.cls === "cx-needs")[0] ?? el("p", "", "")).includes(c.needs ?? ""), what: text(li).includes(c.what) })
        .toEqual({ name: c.name, status: [SAID[c.kind]], doc: !!c.technical, links: c.technical ? 1 : 0, needs: true, what: true });
      if (!inProduct.has(c.id)) {
        const short = text(find(li, (n) => n.cls === "cx-short")[0]!);
        expect({ name: c.name, short: short.length > 0 && short.split(/\s+/).length <= 8 }).toEqual({ name: c.name, short: true });
      }
    }
    for (const a of find(card, (n) => n.tag === "a")) expect([a.target, a.rel]).toEqual(["_blank", "noopener"]);
  });

  it("says to somebody who does the books: whether it ever ran for real, how many things they do, and our advice, in both languages", () => {
    const day = (d: string) => `<${d}>`;
    for (const lang of ["en", "nl"] as const) {
      const card = render(lang, { day }), m = MESSAGES[lang] as Record<string, string>;
      const at = (name: string) => find(card, (n) => n.tag === "li" && (n.cls === "cx-way" || n.cls.startsWith("cx-row"))).filter((li) => nameOf(li) === shownAs(name, lang)).find((li) => text(li).includes(everything.find((c) => c.name === name)!.what))!;
      for (const c of everything) {
        const li = text(at(c.name)), on = /\d{4}-\d\d-\d\d/.exec(c.record ?? "")?.[0];
        const ran = on ? m["cs.cx.ran.on"]!.replace("{day}", day(on)) : m[`cs.cx.ran.${{ live: "works", "format export": "file", "built, not tested live": "built", planned: "planned" }[c.kind as string]!}`]!;
        expect({ lang, id: c.id, ran: li.includes(`${m["cs.cx.ran"]} ${ran}`) }).toEqual({ lang, id: c.id, ran: true });
        const steps = c.steps === 1 ? m["cs.cx.step_one"]!.replace("{n}", "1") : m["cs.cx.steps"]!.replace("{n}", String(c.steps));
        expect({ lang, id: c.id, steps: li.includes(steps) }).toEqual({ lang, id: c.id, steps: c.steps > 0 });
      }
      expect(text(at("Exact Online (API)"))).toContain(m["cs.cx.tip.exact"]!);
      expect(text(at("Invoices by e-mail (forwarded from Gmail or Outlook)"))).toContain(m["cs.cx.tip.inbox"]!);
    }
    expect(MESSAGES.en["cs.cx.tip.exact"]).toMatch(/separate user in Exact.*only the rights/);
    expect(MESSAGES.nl["cs.cx.tip.inbox"]).toMatch(/Outlook.*alleen voor facturen/);
    // No connection with a run on record says there was none, and none without says there was.
    for (const c of all) expect({ id: c.id, ran: ["sandbox", "testnet", "built, run once in a sandbox"].includes(c.kind) }).toEqual({ id: c.id, ran: /\d{4}-\d\d-\d\d/.test(c.record ?? "") });
  });

  it("uses no word of our own workshop on what a bookkeeper reads: no runner, scope, file or setting of ours", () => {
    const own = /\brunner\b|\bscopes?\b|\.md\b|docs\/|\bCSV\b|pacs\.|\bERP_|\bOAuth\b|\btoken/i;
    for (const lang of ["en", "nl"] as const) for (const [k, v] of Object.entries(MESSAGES[lang] as Record<string, string>)) {
      if (!/^cs\.(?:cx\.(?:short\.|p\.|n\.|ran|tip|st\.|step|it$|needs$|guide$|csv$|add|none|details|ways|own|bank)|int\.|conn\.)/.test(k) || /short\.(?:rest|sdks|alta|webhook)$/.test(k)) continue;
      expect({ lang, k, own: own.exec(v)?.[0] }).toEqual({ lang, k, own: undefined });
    }
  });

  it("one row per product, every way's status on it, the weaker never hidden by the better", () => {
    const card = render("en");
    for (const name of Object.keys(PRODUCTS)) expect(rows(card).filter((li) => nameOf(li) === name)).toHaveLength(1);
    expect(Object.keys(PRODUCTS)).toEqual(["Exact Online", "Xero", "QuickBooks Online", "Peppol invoices"]);
    expect(statusOf(rowOf(card, "Xero"))).toEqual(["File download works", "Live link built, not tried live yet"]);
    expect(statusOf(rowOf(card, "Exact Online"))).toEqual(["File download works", "Live link built, not tried live yet"]);
    // Nothing uses a QuickBooks connection yet: the file, and the link as planned.
    expect(statusOf(rowOf(card, "QuickBooks Online"))).toEqual(["File download works", "Planned"]);
    // No file beside it: the plain words, and the planned way said too.
    expect(statusOf(rowOf(card, "Peppol invoices"))).toEqual(["Built, not tried live yet", "Planned"]);
    // Each way's own button is in the product's view, not on its row.
    const card2 = render("en", { action: (x: { id: string }) => (x.id === "xero-csv" ? el("button", "btn", "Download the CSV") : null) });
    expect(find(rowOf(card2, "Xero"), (n) => n.tag === "button").map(text)).toEqual(["Download the CSV"]);
    expect(find(wayOf(card2, "Xero")!, (n) => n.tag === "button").map(text)).toEqual(["Download the CSV"]);
  });

  it("never lets an untried connection read as working, and never calls a catalogue row connected", () => {
    const untried = all.filter((c) => c.kind === "built, not tested live");
    expect(untried.length).toBeGreaterThan(10);
    const mine = [...new Set(untried.flatMap((c) => c.company))].map((id) => ({ id, status: "connected", detail: null }));
    for (const card of [render("en"), render("en", { mine })]) {
      const add = find(card, (n) => n.cls.includes("cx-add"))[0]!;
      for (const c of untried) {
        const li = inProduct.has(c.id) ? wayOf(add, c.name)! : rowOf(add, c.name);
        expect({ name: c.name, st: statusOf(li) }).toEqual({ name: c.name, st: ["Built, not tried live yet"] });
      }
      expect(find(add, (n) => n.cls.startsWith("cx-st s-connected"))).toEqual([]);
      for (const li of rows(add)) expect(statusOf(li).some((x) => /^Works/.test(x)) && statusOf(li).some((x) => /not tried/.test(x))).toBe(false);
    }
  });

  it("Connected is only what this company switched on or used, from its own rows, each with a way to manage it", () => {
    const mine = [
      { id: "mcp", status: "connected", detail: "1 connector token" }, { id: "api_keys", status: "not_connected", detail: null }, { id: "webhook", status: "connected", detail: null },
      { id: "sign_in_google", status: "not_available", detail: null }, { id: "inbox", status: "connected", detail: "acme@in.cloud.test" },
      { id: "slack", status: "not_connected", detail: null }, { id: "teams", status: "connected", detail: null },
    ];
    const card = render("en", { mine });
    const on = find(card, (n) => n.cls.includes("cx-on"))[0]!;
    expect(rows(on).map(nameOf)).toEqual(["Your AI (connector tokens)", "Signed webhook", "Microsoft Teams"]);
    expect(rows(on).map((li) => statusOf(li))).toEqual([["Connected"], ["Connected"], ["Connected"]]);
    expect(rows(on).map((li) => find(li, (n) => n.tag === "a" && n.cls === "btn").map((a) => a.href)[0])).toEqual(["#/connections/claude", "#/connections/webhook", "#/connections/chat"]);
    // Ended here and not confirmed by its provider yet: it stands there until it is, in words that do not say connected.
    const left = find(render("en", { mine: [{ id: "xero", name: "Xero", status: "not_connected", detail: null, ending: "trying" }] }), (n) => n.cls.includes("cx-on"))[0]!;
    const soon = find(render("en", { mine: [{ id: "exact", name: "Exact Online", status: "connected", detail: null, lapses_at: "2026-12-20T00:00:00Z" }] }), (n) => n.cls.includes("cx-on"))[0]!;
    expect(rows(soon).map((li) => [nameOf(li), ...statusOf(li)])).toEqual([["Exact Online", "Connected, ends soon if nobody uses it"]]);
    expect(rows(left).map((li) => [nameOf(li), ...statusOf(li)])).toEqual([["Xero", "Ended here, not confirmed there yet"]]);
    // The platform's mail domain is not the company's doing: the inbox is not "connected" here.
    expect(text(on)).not.toContain("acme@in.cloud.test");
    expect(text(find(render("en", { mine: [] }), (n) => n.cls === "sub cx-empty")[0]!)).toBe("Nothing connected yet. A good first step: connect your books, below.");
    expect(text(find(render("en"), (n) => n.cls === "sub cx-empty")[0]!)).toBe("An owner sees here what this company has connected.");
  });

  it("orders the page: Connected, Your books, Your bank, Your AI (MCP, Claude, ChatGPT; the rest folded, said untried), More folded", () => {
    const card = render("en", { action: (x: { id: string }) => (x.id === "rest" ? el("button", "btn", "Make a key") : null) });
    expect(find(card, (n) => n.tag === "h2").map(text)).toEqual(["Connected", "Add a connection"]);
    expect(find(card, (n) => n.tag === "h3").map(text)).toEqual(["Your books", "Your bank", "Your AI", "More"]);
    expect(find(card, (n) => n.tag === "h4").map(text)).toEqual(["Chat, e-mail and alerts", "Developers", "Sign-in", "Payment rails"]);
    const ai = find(card, (n) => n.tag === "section" && n.cls === "cx-g").find((g) => text(find(g, (n) => n.tag === "h3")[0]!) === "Your AI")!;
    const firstList = find(ai, (n) => n.tag === "ul")[0]!;
    expect(rows(firstList).map(nameOf)).toEqual(["MCP server (Connect any AI)", "Claude", "ChatGPT"]);
    const other = find(ai, (n) => n.tag === "details" && n.cls === "cx-fold cx-other")[0]!;
    expect(text(find(other, (n) => n.tag === "summary")[0]!)).toBe("Other AI appsSet up from their documentation, not tried live yet");
    for (const li of rows(other)) expect(statusOf(li)).toEqual(["Built, not tried live yet"]);
    expect(text(find(ai, (n) => n.cls === "sub cx-gn")[0]!)).toBe("Your AI can read your books and give you reports. It can never approve or pay.");
    // Inside each group, what works first, untried ones after, planned last (a product by its best way).
    const RANK: Record<string, number> = { Works: 0, "Works with test data": 1, "File only": 2, "File download works": 2, "Built, not tried live yet": 3, Planned: 4 };
    for (const g of find(card, (n) => n.tag === "ul" && n.cls === "plain cx-rows")) {
      if (find(g, (n) => n.cls === "cx-on").length) continue;
      const ranks = rows(g).map((li) => RANK[statusOf(li)[0]!]!);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
    expect(find(card, (n) => /cx-stat|cx-sum|cx-jump|\bpill\b|sub-h/.test(n.cls))).toEqual([]);
    expect(find(card, (n) => n.tag === "input" && n.cls.includes("cx-q"))).toHaveLength(1);
    expect(find(card, (n) => n.tag === "button").map((b) => text(b))).toEqual(["Make a key"]);
  });

  it("the company's own bank is a row under Your bank: its last four digits, Set it up or Change, and the bank line names it", () => {
    const own = (o: object) => { const card = render("en", { bank: "test", own: o }); return { card, row: rowOf(card, "Your own bank") }; };
    const none = own({ set: false, last4: null });
    expect(statusOf(none.row)).toEqual(["Not set up yet"]);
    expect(text(none.card)).not.toContain("your own account ending in");
    const set = own({ set: true, last4: "4300" });
    expect(statusOf(set.row)).toEqual(["File only"]);
    expect(text(set.row)).toContain("Account ending in 4300");
    expect(text(set.card)).toContain("Nothing is sent to Airwallex. You can also pay from your own account ending in 4300: Purser makes a test file, and no money moves.");
    // A cloud without the engine, or the demo, has no such row; the console opens the account's own form from it.
    expect(rows(render("en")).map(nameOf)).not.toContain("Your own bank");
    const page = consolePage("n0nce", { origin: ORIGIN, rpId: "cloud.test", mailDomain: "" });
    expect(page).toContain("to('own-bank',t(a.set?'cs.cx.own_change':'cs.cx.own_do'))");
    expect(page).toContain("'own-bank':ownCard}[one]");
  });

  it("says the bank this company's payments really run on, and never lets Airwallex read as used where they do not", () => {
    const bankNote = (card: Node) => text(find(find(card, (n) => n.tag === "section" && n.cls === "cx-g").find((g) => text(find(g, (n) => n.tag === "h3")[0]!) === "Your bank")!, (n) => n.cls === "sub cx-gn")[0]!);
    const awx = (card: Node) => statusOf(rowOf(card, "Airwallex"));
    expect(bankNote(render("en"))).toBe("Today Purser pays from the Airwallex sandbox, with test money only.");
    expect(awx(render("en"))).toEqual(["Works with test data"]);
    const test = render("en", { bank: "test" });
    expect(bankNote(test)).toBe("This company's payments run on Purser's own test bank, with test money. Nothing is sent to Airwallex.");
    expect(awx(test)).toEqual(["Works with test data", "Not used by this company yet"]);
    const both = render("en", { bank: "both" });
    expect(bankNote(both)).toBe("This company's payments run in the Airwallex sandbox or on Purser's own test bank, with test money only.");
    expect(awx(both)).toEqual(["Works with test data"]);
    // The console asks which: the engine's test bank, with the Airwallex sandbox beside it while its actions are on.
    expect(consolePage("n0nce", { origin: ORIGIN, rpId: "cloud.test", mailDomain: "" })).toContain("let bank='awx';if(ENG_ON){const v=await awxView();bank=v&&v.airwallex&&v.airwallex.on?'both':'test'}");
    // A row's title drops the catalogue's "(API)"; the hub link claims no more than it has.
    expect(rows(render("en")).map(nameOf).filter((n) => /\(API\)$/.test(n ?? ""))).toEqual([]);
    expect(MESSAGES.en["cs.cx.hub"]).toBe("All connections, with guides");
  });

  it("says each row's work in at most eight words, in English and in Dutch", () => {
    for (const lang of ["en", "nl"] as const) for (const id of [...everything.map((c) => c.id), ...CONNECTION_PRODUCTS.map((p) => `p.${p.id}`)]) {
      const w = (MESSAGES[lang] as Record<string, string>)[`cs.cx.short.${id}`];
      expect({ lang, id, ok: !!w && w.split(/\s+/).length <= 8 }).toEqual({ lang, id, ok: true });
    }
  });

  it("shows each product's own logo where one is on record, named for a screen reader, and letters or an icon where none is", () => {
    const logos = Object.fromEntries(Object.entries(BRAND_LOGOS).map(([k, v]) => [k, { name: v.name, uri: v.uri }]));
    const card = render("en", { logos: { ...logos, airwallex: { name: "Airwallex", uri: "data:image/png;base64,AA" } }, icon: (n: string) => el("span", `ic-${n}`) });
    const imgs = (name: string) => find(rowOf(card, name), (n) => n.tag === "img").map((i) => (i as Node & { alt: string }).alt);
    expect(imgs("Airwallex")).toEqual(["Airwallex"]);
    // Visa in text only (review, 21 Nov).
    expect(imgs("Visa via Airwallex Airi")).toEqual([]);
    expect(text(find(rowOf(card, "Visa via Airwallex Airi"), (n) => n.cls.includes("cx-letters"))[0]!)).toBe("Visa");
    expect(imgs("Slack and Microsoft Teams messages")).toEqual(["Slack", "Microsoft Teams"]);
    expect(imgs("Sign in with Google, Microsoft, GitHub and Apple")).toEqual(["Google", "Microsoft", "Apple"]);
    expect(imgs("Moneybird (API)")).toEqual(["Moneybird"]);
    expect(imgs("Business Central and Odoo (API)")).toEqual(["Microsoft", "Odoo"]);
    // No logo on record: T:0 keeps its letters; Purser's own webhook its icon.
    expect(imgs("T:0 (outside ledger)")).toEqual([]);
    expect(text(find(rowOf(card, "T:0 (outside ledger)"), (n) => n.cls.includes("cx-letters"))[0]!)).toBe("T:0");
    expect(find(rowOf(card, "Webhooks"), (n) => n.cls === "ic-zap")).toHaveLength(1);
    // Every logo is a data URL (the console's img-src allows data:, nothing is fetched from elsewhere).
    for (const [k, v] of Object.entries(BRAND_LOGOS)) expect({ k, data: v.uri.startsWith("data:image/svg+xml,") }).toEqual({ k, data: true });
    expect(CONNECTIONS_LOGOS_JS).not.toMatch(/https?:\/\/(?!www\.w3\.org|ns\.adobe\.com)/);
  });

  it("holds each logo to its file and its record in src/ui/logos/README.md", () => {
    const readme = read("src/ui/logos/README.md");
    for (const [k, v] of Object.entries(BRAND_LOGOS)) {
      const src = k === "alta" ? "src/ui/logos/alta.svg" : null;
      const file = src ?? readme.split("\n").map((l) => /^\| ([\w.-]+\.svg) \|.*`([0-9a-f]{64})` \|$/.exec(l)).find((m) => m && m[2]!.startsWith(v.sha256))?.[1];
      expect({ k, recorded: !!file }).toEqual({ k, recorded: true });
      const path = src ?? `src/ui/logos/brands/${file}`;
      expect({ k, sha: createHash("sha256").update(readFileSync(new URL(path, ROOT))).digest("hex").slice(0, 16) }).toEqual({ k, sha: v.sha256 });
    }
  });

  it("speaks Dutch in Dutch, keeps the names as they are, and links nothing but http(s)", () => {
    const card = render("nl");
    for (const w of ["Je boekhouding", "Je bank", "Je AI", "Gebouwd, nog niet live geprobeerd", "Werkt met testdata", "Een koppeling toevoegen"]) expect(text(card)).toContain(w);
    expect(text(card)).toContain("Alta (formerly Metal)");
    const bad = { ...cat, hub: "javascript:alert(1)", connections: [{ ...cat.connections[0]!, doc: "javascript:alert(1)", record: "javascript:alert(2)" }], money: [], planned: [] };
    const nodes = el("div", "", view()(bad, (k: string) => k, (_k: string, f: string) => f, el));
    expect(find(nodes, (n) => n.tag === "a").map((a) => a.href)).toEqual([]);
  });

  it("is its own tab, reads /v1/connections and the company's own rows, and Settings no longer repeats it", () => {
    const html = consolePage("n0nce", { origin: ORIGIN, rpId: "cloud.test", mailDomain: "in.cloud.test" });
    expect(html).toContain(CONNECTIONS_VIEW_JS.trim());
    expect(html).toContain('<a href="#/connections" data-tab="connections" data-t="cs.nav.connections">Connections</a>');
    const page = html.slice(html.indexOf("async function connectionsView(q,one){"), html.indexOf("// --- The router"));
    expect(page).toContain("api('/v1/connections')");
    expect(page).toContain("api('/v1/connections/mine')");
    expect(page).toContain("connectionsViewOf(cat,t,tk,el,{mine:");
    for (const card of ["claudeCard(m,owner)", "webhookCard()", "alertsCard()", "chatCard()", "drawConn()", "drawInts()", "drawAwx()"]) expect({ card, there: page.includes(card) }).toEqual({ card, there: true });
    // 22 Dec 2026 (the owner): each form in its own view, opened from its row; none on the overview; an old ?at= link lands on its form.
    expect(html).toContain("const CX_FORMS=['claude','webhook','chat','alerts','connect','integrations','awx','own-bank'];");
    expect(page).toContain("location.hash=CX_FORMS.includes(id)?'#/connections/'+id:'#/settings?at='+id");
    expect(page).toContain("if(!one&&CX_FORMS.includes(at0)){history.replaceState(null,'','#/connections/'+at0);one=at0}");
    expect(page).toContain("view().replaceChildren(head(t('cs.nav.connections'),t('cs.cxp.lede')),grid);");
    expect(html).toContain("const cxf=/^\\/connections\\/([a-z-]{2,20})$/.exec(path);");
    const settings = html.slice(html.indexOf("async function settingsView(q){"), html.indexOf("// --- Connections (21 Nov)"));
    // 21 Nov (the owner): "remove the Connections section from Settings since there is already a Connections tab".
    expect(settings).not.toContain("cx-pointer");
    expect(settings).not.toContain("connectionsViewOf");
    for (const card of ["youCard(m)", "policyCard()", "notifyCard(m)", "accessCard(m)", "dangerCard(m)"]) expect({ card, there: settings.includes(card) }).toEqual({ card, there: true });
    expect(view_free(CONNECTIONS_VIEW_JS)).toBe(true);
    expect(MESSAGES.nl["cs.nav.connections" as keyof typeof MESSAGES.nl]).toBe("Koppelingen");
  });
});

/** The view builds with el() only: no DOM, no network, no clock, no HTML from text. */
function view_free(js: string): boolean {
  return !/\b(document|window|fetch|Date|setTimeout|setInterval|innerHTML|outerHTML|insertAdjacentHTML|eval|Function)\b/.test(js);
}
