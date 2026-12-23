// 22 Dec 2026, looking for every model field that decides a permission: a second account named on a line that asks to be
// paid there holds the invoice, except when that number is the invoice's own reference. The reference was the model's, so
// one that called the second account "the reference" took the hold away. Only a reference the document's own lines label
// excuses a number.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import type { Asker } from "../src/ap/read.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const OTHER = "012-345678-001";
const ASKS = `Please transfer the payment into our Hong Kong bank account ${OTHER}`;

const labelled = (reference: string) => EN.replace("Payment reference: BTX-2026-21", `Payment reference: ${reference}`);

async function read(text: string, reference: string) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const reader = { ask: async (a: { task: string }, fallback: () => unknown) => {
    const own = fallback();
    if (!/^ap\.(re)?read:/.test(a.task)) return { value: own, source: "fallback", model: null, note: "no key" };
    return { value: { ...(own as object), reference }, source: "claude", model: "stand-in" };
  } } as unknown as Asker;
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Reference Co", lang: "en" }, vault: null, feed: null,
  });
  await host.seed();
  const inv = (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!;
  return { status: inv.status, second: inv.findings.some((f) => f.code === "bank_change_language" && f.message.includes("another account, number ending 8001")) };
}

describe("a second account the model calls the reference", () => {
  it("still holds the invoice, whatever reference the model gives", async () => {
    for (const reference of ["", OTHER, OTHER.replaceAll("-", ""), "BTX-2026-21"]) {
      const got = await read(`${EN}\n${ASKS}`, reference);
      expect(got.second, reference).toBe(true);
      expect(got.status, reference).not.toBe("ready");
    }
  });

  it("a number the document's own lines label as the reference is still no second account, also where the label's value has spaces", async () => {
    expect((await read(`${labelled(OTHER)}\n${ASKS}`, OTHER)).second).toBe(false);
    const spaced = OTHER.replaceAll("-", " ");
    expect((await read(`${labelled(spaced)}\nPlease transfer the payment into our Hong Kong bank account ${spaced}`, spaced)).second).toBe(false);
  });
});
