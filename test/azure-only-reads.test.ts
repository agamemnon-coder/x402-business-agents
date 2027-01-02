// The owner's yes of 1 January 2027 is for one thing: what comes in as an invoice is read by Azure OpenAI. So everything that goes to
// it for a whole bill that is held is caught here and set beside the words its row in the register says (third-parties.json): the
// bill's own text, to ask what it is and to read it, and nothing that Purser found, or knows of another bill. The note about a held
// one is code's. Every service here is played.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ingestDocument, recheck } from "../src/ap/inbox.js";
import { writeReviewNote, ReviewSchema } from "../src/ap/review.js";
import { parseApFallback } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { azureAsker } from "../src/azure/readers.js";
import { openDb, type DB } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { NL } from "./fakes/apInvoices.js";
import { azureFetch, BOTH, LARGE, said, settingsOf, SMALL, tokens, type Answer, type Sent } from "./fakes/azure.js";
import { pdfOf } from "./fakes/pdf.js";

let dir: string, db: DB;
beforeEach(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "azure-only-")); db = openDb(":memory:"); });
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

/** Its second answer does not fit, so the stronger model is asked too; a note is answered, were it ever asked for. */
function azure() {
  let read = 0;
  const answer: Answer = (s) => { const t = JSON.stringify(s.body?.text ?? {}), model = s.body!.model as string; return said(/"note"/.test(t) ? { note: "Look at it." } : /"kind"/.test(t) ? { kind: "invoice" } : { ...parseApFallback(NL), ...(read++ % 2 ? {} : { total: "1.00" }) }, { model }); };
  const f = azureFetch(Array.from({ length: 40 }, () => answer));
  return { ...f, reader: azureAsker(db, settingsOf(), { openai: tokens(), documents: tokens() }, { budget: actionBudget(1e9), evaluated: BOTH, fetcher: f.fetcher, sleep: async () => undefined }) };
}
const words = (s: Sent) => (s.body!.input as { content: { text: string }[] }[])[0]!.content.map((c) => c.text).join("\n");

for (const behind of [false, true]) it(`a whole held bill, its note ${behind ? "behind the answer" : "at once"}: only its own text goes to Azure, to be told what it is and to be read, as the row says`, async () => {
  const w = azure(), work: Promise<boolean>[] = [], now = () => new Date("2026-11-09T10:00:00Z"), deps = { dir, reader: w.reader, now, ...(behind ? { notes: { run: (p: Promise<boolean>) => { work.push(p); }, now } } : {}) };
  // Another bill of this supplier first, so what is found about the second one names it.
  const first = await ingestDocument(db, deps, { bytes: await pdfOf(NL.replace(/ZV-4471/g, "ZV-OTHER-1")), filename: "a.pdf", source: "upload" });
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(NL), filename: "SECRET-NAME.pdf", source: "upload" });
  if (out.kind !== "invoice" || first.kind !== "invoice") throw new Error(`${first.kind} ${out.kind}`);
  await recheck(db, deps);
  await writeReviewNote(db, w.reader, out.invoice.id, now());
  await Promise.all(work);
  const inv = apInvoice(db, out.invoice.id)!;
  expect(["ready", "paid"]).not.toContain(inv.status);
  expect(inv.review_by).toBe("code");
  expect(inv.review_note).toContain(inv.findings[0]!.detail.slice(0, 40));
  // All of it, by what each asks for: what kind of paper it is, and its fields.
  const asks = w.sent.map((s) => Object.keys(((s.body!.text as { format: { schema: { properties: object } } }).format.schema.properties)).sort().join());
  const fields = Object.keys(parseApFallback(NL)).sort().join();
  expect(new Set(asks)).toEqual(new Set(["kind", fields]));
  expect(new Set(w.sent.map((s) => s.body!.model))).toEqual(new Set([SMALL, LARGE]));
  // The document between its marks is the bill's own, and around it stands nothing of Purser's: no finding, no number of its own, no other bill.

  for (const s of w.sent) {
    const all = JSON.stringify(s.body), text = words(s), other = text.includes("ZV-OTHER-1");
    for (const f of inv.findings) expect(all).not.toContain(f.detail.slice(0, 30));
    for (const x of [inv.id, first.invoice.id, "SECRET-NAME", inv.doc_sha256, "Needs a person", "Blocked"]) expect([x, all.includes(x)]).toEqual([x, false]);
    if (!other) expect(text).not.toContain("OTHER");
    expect(text).toMatch(/<document>\n[\s\S]+\n<\/document>/);
  }
  // And that is what the register says goes there.
  const row = (JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers?: { id: string; functions: string[]; data_shared: { what: string }[] }[] } & Record<string, unknown>);
  const it = (Object.values(row).filter(Array.isArray).flat() as { id?: string; functions: string[]; data_shared: { what: string }[] }[]).find((r) => r.id === "microsoft-azure")!;
  expect(it.data_shared[1]!.what).toBe("To Azure OpenAI: the text of what comes in as an invoice at a made-up company, the (test) account numbers on it included. A paper that turns out to be none was sent too, to ask what it is");
  expect(it.functions[1]).toMatch(/^Azure OpenAI reads the text of what comes in as an invoice/);
});

it("any other question put to it is not sent: the asker's own answer stands", async () => {
  const w = azure(), r = await w.reader.ask({ task: "ap.review:AP-1", role: "review", actor: "treasury", schema: ReviewSchema, instruction: "Say why", document: "{}" }, () => ({ note: "code's" }));
  expect([r.source, r.value, r.held, w.sent.length]).toEqual(["fallback", { note: "code's" }, undefined, 0]);
});
