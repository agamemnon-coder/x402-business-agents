// 18 Dec 2026, the live bench: a supplier not yet on file sent a second invoice asking for another IBAN than its first,
// and only "new supplier" was said. Now the person who verifies the supplier is told the two accounts differ.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { parserOnly } from "../src/engine/host.js";
import { NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const codes = (r: Awaited<ReturnType<typeof ingestDocument>>) => ((r as { invoice?: { findings: { code: string; level: string }[] } }).invoice?.findings ?? []);
const second = (no: string, iban: string) => NL.replace(/ZV-4471/g, no).replace("NL91 ABNA 0417 1643 00", iban).replace("Subtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00", "Subtotaal € 100,00\nBTW 21% € 21,00\nTotaal te betalen € 121,00");

describe("a supplier not on file, its second invoice", () => {
  const setup = async () => {
    const db = openDb(":memory:");
    const deps: InboxDeps = { dir: mkdtempSync(join(tmpdir(), "ubc-")), reader: parserOnly, now: () => new Date("2026-11-10T09:00:00Z"), agents: false };
    await ingestDocument(db, deps, { bytes: await pdfOf(NL), filename: "a.pdf", source: "upload" });
    return { db, deps };
  };
  it("held for a person when it asks for another account than the first did", async () => {
    const { db, deps } = await setup();
    const r = await ingestDocument(db, deps, { bytes: await pdfOf(second("ZV-4490", "NL02 ABNA 0123 4567 89")), filename: "b.pdf", source: "upload" });
    const f = codes(r).find((x) => x.code === "bank_details_changed");
    expect(f?.level).toBe("review");
    expect((f as unknown as { detail: string }).detail).toMatch(/earlier invoice AP-0001 .*ending 4300.*ending 6789/);
  });
  it("not said when it asks for the same account", async () => {
    const { db, deps } = await setup();
    const r = await ingestDocument(db, deps, { bytes: await pdfOf(second("ZV-4491", "NL91 ABNA 0417 1643 00")), filename: "c.pdf", source: "upload" });
    expect(codes(r).map((x) => x.code)).not.toContain("bank_details_changed");
    expect(codes(r).map((x) => x.code)).toContain("new_supplier");
  });
});
