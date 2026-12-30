// What is left out of a list, as the company reads it (24 Dec 2026; cloud/src/console.ts): the send to Xero
// names the bills that are still held, as the files do, in English and Dutch; and a file asked for twice says it once;
// a figure made of the newest invoices only says so. The
// page's own script over faked answers; nothing reaches the network.
import { describe, expect, it } from "vitest";
import { connectionsCatalogue } from "../cloud/src/connections.js";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";
import { me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";

const HELD = Array.from({ length: 22 }, (_, i) => `AP-${String(i + 1).padStart(4, "0")}`);
const XERO = { provider: "xero", offered: true, status: "connected", account: "Acme", connected_at: "2026-12-01T10:00:00Z" };

/** The company, in this language. */
const as = (lang: "en" | "nl"): PageAnswer => ok(JSON.parse(JSON.stringify(me().json).replaceAll('"language":"en"', `"language":"${lang}"`)));

async function screen(lang: "en" | "nl", one: string | null, pushed: Record<string, unknown> = {}): Promise<FakeElement> {
  const { f, view } = openConsole<{ f: (q: null, one: string | null) => Promise<void>; view: () => FakeElement }>("{f:connectionsView,view}", (m, p): PageAnswer => {
    if (p === "/v1/me") return as(lang);
    if (p === "/v1/connect") return ok({ switched_on: true, connections: [XERO] });
    if (p === "/v1/connections") return ok(connectionsCatalogue("https://app.example.invalid"));
    if (m === "POST" && p === "/v1/connect/xero/bills") return ok({ organisation: "o", status: "draft", pushed: [{ invoice_id: "AP-0100" }], already: 0, failed: [], remaining: 0, held: [], ...pushed });
    if (p.startsWith("/v1/export/csv/")) return { ...ok({}), headers: { "x-purser-not-in-file": JSON.stringify({ held: { n: 1, ids: ["AP-0002"] } }) } };
    return no(404, "none");
  }, { lang });
  await f(null, one); await settle();
  return view();
}
const count = (n: FakeElement, words: string) => n.textContent.split(words).length - 1;

describe("sending bills to Xero", () => {
  it("names the bills that are still held and so were not sent, in both languages", async () => {
    for (const [lang, send, said] of [["en", "Send", "Not sent, because they are still stopped: 22 (AP-0001, "], ["nl", "tuur", "Niet verstuurd, omdat ze nog zijn tegengehouden: 22 (AP-0001, "]] as const) {
      const page = await screen(lang, "connect", { held: HELD });
      await press(tags(page, "button").find((b) => b.textContent.includes("Xero") && b.textContent.includes(send)));
      expect(page.textContent).toContain(said);
      expect(page.textContent).toContain("AP-0020 …)"); expect(page.textContent).not.toContain("AP-0021");
    }
  }, 60_000);

  it("says nothing of held bills when there are none", async () => {
    const page = await screen("en", "connect");
    await press(tags(page, "button").find((b) => b.textContent.includes("Xero") && b.textContent.includes("Send")));
    expect(page.textContent).toContain("1 sent as drafts"); expect(page.textContent).not.toContain("still held");
  }, 60_000);
});

describe("figures of more than one read gives", () => {
  const NEWEST = { en: "newest 5,000 invoices", nl: "nieuwste 5.000 facturen" };
  const saved = (partial: boolean) => ({ told: {}, savings: { partial, month: { before_minutes: 1200, saved_minutes: 900 }, seen: { alone: 4990, signed: 10, held: 0, open: 0, total: 5000 } } });
  const used = (partial: boolean) => ({ on: true, calls: 1, tokens: 10, partial, recent: [], read: { calls: 1, tokens: 10 }, decide: { calls: 0, tokens: 0 }, reads: null });
  const rows = (partial: boolean) => ({ read_rows: { invoices: 5000, cap: 5000, partial } });

  it("the hours saved, Claude's tokens, the suppliers and the register say in both languages when they are a part, and only then", async () => {
    for (const lang of ["en", "nl"] as const) for (const partial of [true, false]) {
      const p = openConsole<{ view: () => FakeElement; time: (T: unknown) => FakeElement; claude: () => { el: FakeElement; set: (c: unknown) => void }; suppliers: () => Promise<void>; register: () => Promise<void> }>(
        "{view,time:timeCard,claude:claudeWork,suppliers:suppliersView,register:registerView}", (_m, path): PageAnswer => {
          if (path === "/v1/me") return as(lang);
          if (path.startsWith("/v1/suppliers/summary")) return ok({ items: [{ name: "Acme", on_file: true, status: "verified", invoices: 1, held: 0, paid: 1, unreadable_totals: 0, listed: null, totals: [], last_invoice: null }], total: 1, listed: 0, more: false, ...rows(partial) });
          if (path.startsWith("/v1/approvals/register")) return ok({ items: [{ seq: 1, at: "2026-12-01T10:00:00Z", outcome: "approved", outcome_words: "approved", who: "Clara", amount_cents: null, invoice_id: null, proposal_id: "P-1" }], more: false, next_before: null, ...rows(partial) });
          return no(404, "none");
        }, { lang });
      expect(p.time(saved(partial)).textContent.includes(NEWEST[lang]), `time ${lang}`).toBe(partial);
      const c = p.claude(); c.set(used(partial));
      expect(c.el.textContent.includes(lang === "en" ? "newest calls only" : "alleen de nieuwste keren"), `claude ${lang}`).toBe(partial);
      for (const draw of [p.suppliers, p.register]) { await draw(); await settle(); expect(p.view().textContent.includes(NEWEST[lang]), `${lang} ${partial}`).toBe(partial); }
    }
  }, 60_000);
});

describe("a file for the books, from the overview", () => {
  it("asked for twice, what it leaves out is said once", async () => {
    const page = await screen("en", null), file = () => tags(page, "button").find((b) => b.textContent.includes("Download the file"));
    for (let n = 0; n < 2; n++) { await press(file()); expect(count(page, "Not in this file, because they are still stopped: 1 (AP-0002)")).toBe(1); }
  }, 60_000);
});
