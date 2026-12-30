// The page where the files for the bookkeeping package are made, and the question about a credit note (30 Dec 2026;
// cloud/src/consoleBookFiles.ts, consoleCredit.ts), as the page runs them over faked answers, in English and Dutch: what is
// left out is named with whose it is, no file is made while a code is missing, and only who may is offered a button.
import { describe, expect, it } from "vitest";
import { BOOK_FILES_WORDS } from "../cloud/src/consoleBookFiles.js";
import { CREDIT_WORDS } from "../cloud/src/consoleCredit.js";
import type { FakeElement } from "./support/fakeDom.js";
import type { PageAnswer } from "./support/pageScript.js";
import { me, no, ok, openConsole, press, settle, tags } from "./support/consoleRun.js";

const FORMATS = { xero: ["bills", "journals", "all"], quickbooks: ["bills"], exact: ["bills", "journals", "all"], lines: ["bills"], ubl: ["bills"] };
const FILE = { n: 1, at: "2026-12-30T10:00:00Z", by: "Ada", format: "exact", what: "bills", scope: "new", from: null, to: null, bills: 2, credits: 1, entries: 0, name: "purser-exact-bills-2026-12-30-1.csv", left: { held: { n: 1, ids: ["AP-9"] } } };
const as = (lang: "en" | "nl", scopes?: string[]): PageAnswer => { const m = JSON.parse(JSON.stringify(me().json).replaceAll('"language":"en"', `"language":"${lang}"`)) as { scopes: string[] }; if (scopes) m.scopes = scopes; return ok(m); };
const button = (n: FakeElement, words: string) => tags(n, "button").find((b) => b.textContent.includes(words)) as (FakeElement & { disabled?: boolean }) | undefined;

async function files(lang: "en" | "nl", preview: Record<string, unknown>, o: { scopes?: string[]; sent?: [string, unknown][] } = {}): Promise<FakeElement> {
  const { f, view } = openConsole<{ f: (q: null) => Promise<void>; view: () => FakeElement }>("{f:bookFilesView,view}", (m, p, body): PageAnswer => {
    if (p === "/v1/me") return as(lang, o.scopes);
    if (m === "POST") { o.sent?.push([p, body]); return ok({ journal: {}, suppliers: [] }); }
    if (p.startsWith("/v1/books/files/preview")) return ok({ bills: 0, credits: 0, entries: 0, first: false, left: {}, names: {}, also: {}, asks: { journal: null, suppliers: [] }, ...preview });
    if (p === "/v1/books/files") return ok({ formats: FORMATS, files: [FILE], more: false });
    return no(404, "none");
  }, { lang });
  await f(null); await settle(); return view();
}

describe("the words", () => {
  it("are the same set in both languages", () => {
    for (const w of [BOOK_FILES_WORDS, CREDIT_WORDS]) { expect(Object.keys(w.nl).sort()).toEqual(Object.keys(w.en).sort()); for (const k of Object.keys(w.en) as (keyof typeof w.en)[]) expect([...String(w.nl[k]).matchAll(/\{\w+\}/g)].map(String).sort(), k).toEqual([...String(w.en[k]).matchAll(/\{\w+\}/g)].map(String).sort()); }
  });
});

describe("making a file", () => {
  it("says what is in it and what is not, by name, before it is made", async () => {
    const left = { gone: { n: 1, ids: ["AP-3"] }, unaccepted: { n: 1, ids: ["AP-4"] }, before: { n: 12, ids: ["AP-1"] } };
    for (const [lang, holds, gone, before, make] of [["en", "In the file: 2 invoices and 1 credit note.", "take them out of your package by hand: 1", "Were in an earlier file: 12", "Make the file"], ["nl", "In het bestand: 2 facturen en 1 creditnota.", "haal ze met de hand uit je pakket: 1", "Zaten al in een eerder bestand: 12", "Maak het bestand"]] as const) {
      const v = await files(lang, { bills: 2, credits: 1, left, names: { "AP-3": "Bergtex, BT-3", "AP-4": "Alfa, CN-4" }, also: { xero: 2 } });
      for (const words of [holds, gone, before, "Bergtex, BT-3", "Alfa, CN-4", "Xero"]) expect(v.textContent, lang).toContain(words);
      expect(button(v, make)!.disabled).toBe(false);
    }
  }, 60_000);

  it("waits for the code of Exact's journal, asks for it and for each supplier's, and sends only what was filled in", async () => {
    const sent: [string, unknown][] = [], v = await files("en", { bills: 1, asks: { journal: "purchase", suppliers: ["Bergtex", "Alfa"] } }, { sent });
    expect(button(v, "Make the file")!.disabled).toBe(true);
    const fields = tags(v, "input").filter((i) => !["radio", "checkbox", "date"].includes(String((i as unknown as { type: string }).type))) as unknown as { value: string }[];
    await press(button(v, "Save codes")); expect(sent).toEqual([]);
    fields[0]!.value = " 60 "; fields[2]!.value = "10015"; await press(button(v, "Save codes"));
    expect(sent.map(([p, b]) => [p, JSON.parse(String(b)) as unknown])).toEqual([["/v1/books/files/codes", { journals: { purchase: "60" }, suppliers: [{ name: "Alfa", code: "10015" }] }]]);
  }, 60_000);

  it("offers a reader the earlier files and no button to make one", async () => {
    const v = await files("en", { bills: 1 }, { scopes: ["read"] });
    expect(button(v, "Make the file")).toBeUndefined(); expect(button(v, "Download")).toBeDefined(); expect(v.textContent).toContain("An owner, the accountant or the AP clerk makes a file.");
  }, 60_000);
});

describe("the question about a credit note", () => {
  const card = (credit_note: unknown, may: boolean, findings: unknown[] = []) => { const { f } = openConsole<{ f: (v: unknown, o: unknown) => FakeElement | null }>("{f:creditCard}", () => no(404, "none"), { lang: "en" }); return f({ id: "AP-2", vendor: "Bergtex", status: "needs_review", credit_note, findings }, { may, moved: async () => undefined }); };
  it("is asked of who handles invoices, with what else was found; accepted it says so; a bill, and one that cannot be accepted, has none", () => {
    const asked = card({ of: "", accepted: null, can: true }, true, [{ code: "sum_mismatch", level: "review", detail: "x" }, { code: "credit_note", level: "review", detail: "y" }])!;
    expect(asked.textContent).toContain("Is this credit note right?"); expect(asked.textContent).toContain("What the checks found"); expect(button(asked, "Accept credit note")).toBeDefined();
    expect(button(card({ of: "", accepted: null, can: true }, false)!, "Accept")).toBeUndefined();
    const done = card({ of: "", accepted: "2026-12-30T10:00:00Z", can: false }, true)!; expect(done.textContent).toContain("Purser does not pay or collect it."); expect(button(done, "Take it out of the books")).toBeDefined();
    const tap = (n: FakeElement, words: string) => (button(n, words) as unknown as { onclick: () => void }).onclick();
    // Refusing it, open or accepted, says which bill keeps waiting and who ends that; nothing of it where no bill waits.
    for (const [c, go] of [[{ of: "BT-1", accepted: null, can: true, holds: ["AP-1"] }, "Refuse it"], [{ of: "BT-1", accepted: "2026-12-30T10:00:00Z", can: false, holds: ["AP-1"] }, "Take it out of the books"]] as const) {
      const v = card(c, true)!; expect(v.textContent).not.toContain("AP-1 is stopped"); tap(v, go);
      expect(v.textContent).toContain("AP-1 is stopped because this credit note names it. Refusing the note does not change that: an owner ends it with their passkey.");
    }
    const none = card({ of: "BT-1", accepted: null, can: true }, true)!; tap(none, "Refuse it"); expect(none.textContent).not.toContain("is stopped");
    expect(card(undefined, true)).toBeNull(); expect(card({ of: "", accepted: null, can: false }, true)).toBeNull();
  }, 60_000);
});
