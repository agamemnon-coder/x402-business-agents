// The console's "Calendar and spreadsheet" card and the webhook card's deliveries (cloud/src/consoleFeeds.ts), run with
// a small stand-in for the page: the warning about who can read a link stands there before the link is made, the address
// is shown once and is in no list, hostile text stays text, and a person who is no signed-in owner gets no card.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { FEEDS_JS } from "../cloud/src/consoleFeeds.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { FakeDocument, type FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

interface Page { feedsCard(): Promise<FakeElement>; deliveriesList(rows: Record<string, unknown>[], again: (d: unknown, b: unknown) => void): FakeElement }
type Api = (path: string, o?: { method?: string; body?: Record<string, unknown> }) => Promise<Record<string, unknown>>;
function page(api: Api, lang: "en" | "nl" = "en"): Page {
  const document = new FakeDocument() as unknown as { createElement(t: string): FakeElement };
  const el = (tag: string, cls = "", kids: unknown = "") => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of Array.isArray(kids) ? kids : [kids]) if (k) e.append(k as never); return e; };
  const t = (k: string, v: Record<string, string> = {}) => { const m = (MESSAGES[lang] as Record<string, string>)[k]; if (!m) throw new Error(`no words for ${k}`); return m.replace(/\{(\w+)\}/g, (_, n: string) => v[n]!); };
  const btn = (label: string, cls: string) => el("button", `btn ${cls}`, label);
  const note = (text: string, tone = "info") => el("p", `note-${tone}`, text);
  return new Function("el", "t", "btn", "note", "ic", "api", "stamp", "Expired", "location", "navigator", `${FEEDS_JS}; return { feedsCard, deliveriesList };`)(
    el, t, btn, note, () => null, api, (x: string) => x, class Expired extends Error {}, { origin: "https://cloud.test" }, { clipboard: { writeText: async () => undefined } }) as Page;
}
const press = async (card: FakeElement, words: string) => { const b = card.querySelectorAll("button").find((x) => x.textContent === words)!; await (b as unknown as { onclick(): Promise<void> }).onclick(); };

describe("the calendar and spreadsheet card", () => {
  const TOKEN = `pcfl_${"x".repeat(43)}`;
  const cloud = () => {
    const calls: [string, unknown][] = []; const links: Record<string, unknown>[] = [];
    const api: Api = async (path, o = {}) => {
      calls.push([`${o.method ?? "GET"} ${path}`, o.body]);
      if (o.method === "POST") { links.unshift({ id: "fl_1", kind: o.body!.kind, with_names: !!o.body!.with_names, created_at: "2026-12-24", last_used_at: null, revoked_at: null }); return { url: `https://cloud.test/v1/feeds/${TOKEN}/${o.body!.kind === "sheet" ? "invoices.csv" : "due.ics"}` }; }
      if (o.method === "DELETE") { links[0]!.revoked_at = "now"; return { stopped: true }; }
      return { links };
    };
    return { api, calls };
  };

  it("warns before a spreadsheet link is made, shows its formula once, and stops it", async () => {
    const w = cloud(), card = await page(w.api).feedsCard();
    expect(card.textContent).toContain("Everyone who can open the spreadsheet can see this link");
    expect(card.textContent).toContain("No links yet.");
    expect(card.textContent).not.toContain("pcfl_");
    await press(card, "Make a spreadsheet link (Face ID)");
    expect(card.textContent).toContain(`=IMPORTDATA("https://cloud.test/v1/feeds/${TOKEN}/invoices.csv")`);
    expect(card.textContent.split(TOKEN)).toHaveLength(2);
    await press(card, "Stop (Face ID)");
    expect(card.textContent).toContain("The link no longer works.");
    expect(card.textContent).not.toContain(TOKEN);
    expect(w.calls.map((c) => c[0])).toEqual(["GET /v1/feeds", "POST /v1/feeds", "GET /v1/feeds", "DELETE /v1/feeds/fl_1", "GET /v1/feeds"]);
  });

  it("makes a calendar link without suppliers' names unless the owner ticks it", async () => {
    const w = cloud(), card = await page(w.api).feedsCard();
    await press(card, "Make a calendar link (Face ID)");
    (card.querySelector("#feed-names") as unknown as { checked: boolean }).checked = true;
    await press(card, "Make a calendar link (Face ID)");
    expect(w.calls.filter((c) => c[0].startsWith("POST")).map((c) => (c[1] as { with_names?: boolean }).with_names ?? false)).toEqual([false, true]);
  });

  it("says what the cloud said when it refuses, and has every word in Dutch", async () => {
    const card = await page(async (_p, o) => { if (o?.method) throw new Error("only an owner"); return { links: [] }; }, "nl").feedsCard();
    await press(card, "Maak een agendalink (Face ID)");
    expect(card.textContent).toContain("only an owner");
    expect(card.textContent).toContain("Iedereen die de spreadsheet kan openen, ziet deze link");
  });
});

describe("the webhook's deliveries", () => {
  const row = { type: "payment.paid", created_at: "2026-12-24", next_at: "10:05", sends: 6, last_status: 500 };
  it("say how each stands, offer one more try only where the cloud does, and keep text as text", () => {
    const asked: string[] = [];
    const list = page(async () => ({})).deliveriesList([{ ...row, id: "a", status: "waiting" }, { ...row, id: "b", status: "delivered" }, { ...row, id: "c", status: "given_up", can_send_again: true }, { ...row, id: "d", status: "given_up", last_status: 0 }, { ...row, id: "e", status: "stopped", type: "<img src=x>" }], (d) => asked.push((d as { id: string }).id));
    const li = list.querySelectorAll("li").map((x) => x.textContent);
    expect(li[0]).toContain("retrying at 10:05 · last answer 500");
    expect(li[2]).toContain("given up after 6 tries");
    expect(li[3]).toContain("no answer");
    expect(li[4]).toContain("<img src=x>");
    expect(list.querySelectorAll("img")).toHaveLength(0);
    const again = list.querySelectorAll("button");
    expect(again).toHaveLength(1);
    (again[0] as unknown as { onclick(): void }).onclick();
    expect(asked).toEqual(["c"]);
  });
});

it("the page carries both, for a signed-in owner only", () => {
  const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "in.cloud.test" });
  expect(html).toContain("const feeds=one==='feeds'&&may?await feedsCard():null;");
  expect(html).toContain("api('/v1/webhook/test',{method:'POST'})");
  expect(html).toContain("deliveriesList(rows,again)");
});

it("both cards draw in the page's own script", async () => {
  const at = "2026-12-24T09:00:00.000Z";
  const p = runPage<{ hook(): Promise<FakeElement>; feeds(): Promise<FakeElement> }>(consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "" }), "({hook:webhookCard,feeds:feedsCard})", {
    origin: "https://app.example", meta: "purser-cloud",
    stored: { "purser.cloud.language": "en", "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) },
    answer: (_m: string, path: string) => ({ status: 200, json: path === "/v1/webhook" ? { url: "https://hooks.example/x", disabled_at: null, last_status: 500 } : path === "/v1/feeds" ? { links: [{ id: "fl_1", kind: "calendar", with_names: true, created_at: at, last_used_at: at, revoked_at: null }] }
      : { deliveries: [{ id: "evt_1", type: "payment.paid", status: "waiting", sends: 1, last_status: 500, created_at: at, next_at: at, can_send_again: false }] } }),
  });
  const hook = (await p.hook()).textContent, feeds = (await p.feeds()).textContent;
  expect(hook).toContain("Send a test");
  expect(hook).toMatch(/Last deliveriesretrying at .*2026.*last answer 500/);
  expect(feeds).toMatch(/Calendar · with suppliers' names · made .*2026/);
});
