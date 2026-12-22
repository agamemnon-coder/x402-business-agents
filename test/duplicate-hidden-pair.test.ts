// Money-path review, 22 Dec 2026, must fix 2: an invoice held as a possible copy was no candidate for the next one, and
// a check looked only at invoices that came before. So B, held against A, hid itself from its own copy C; once a person
// cleared B against A, B and C were both payable and nobody had been asked about that pair. A held invoice hides no
// pair: it stays a candidate, and when it is cleared or checked again it is compared with the later invoices of the
// same supplier that are ready, wait for the CFO or are paid. And one clearing covers every twin the person was shown,
// recorded pair by pair, and never one that was not on the screen.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { clearPossibleDuplicate, recheck } from "../src/ap/inbox.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

type F = { code: string; level: string; detail: string; twin_of?: string; of?: string };
const undated = (text: string) => text.split("\n").filter((l) => !/date:/i.test(l)).join("\n");
/** EUR 1,850.00 of one supplier: its number, and the date it prints (none: no date on it at all). */
const bill = (no: string, date: string | null) => {
  const t = EN.replaceAll("BTX-2026-21", no);
  return date === null ? undated(t) : t.replace("2 November 2026", date).replace("16 November 2026", "31 December 2026");
};
const A = bill("BTX-2026-21", "2 November 2026"), B = bill("BTX-2026-58", null), C = bill("BTX-2026-94", "21 December 2026");
const NOW = new Date("2026-12-22T10:00:00Z");

async function engine() {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  let t = NOW.getTime();
  const now = () => new Date(t += 1000);
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Pairs Co", lang: "en" }, vault: null, feed: null,
  });
  await host.seed();
  const upload = async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!.id;
  const clear = (id: string, twins: string[]) => clearPossibleDuplicate(db, { now }, id, { by: "Max", note: "monthly rent, a new invoice", actor: "human", twins });
  return { db, host, upload, clear, now };
}
const found = (db: DB, id: string) => (JSON.parse((db.prepare("SELECT findings_json FROM ap_invoices WHERE id = ?").get(id) as { findings_json: string }).findings_json) as F[]).filter((f) => f.code === "possible_duplicate");
const twins = (db: DB, id: string) => found(db, id).map((f) => f.twin_of);
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM ap_invoices WHERE id = ?").get(id) as { status: string }).status;
const pairs = (db: DB) => (db.prepare("SELECT invoice_id, twin_id FROM ap_duplicate_clearances ORDER BY rowid").all() as { invoice_id: string; twin_id: string }[]).map((p) => `${p.invoice_id}/${p.twin_id}`);
/** Puts an invoice where it stood before this fix: past the checks, ready, filed or paid. */
const force = (db: DB, id: string, to: string) => db.prepare("UPDATE ap_invoices SET status = ?, findings_json = '[]' WHERE id = ?").run(to, id);

describe("a held invoice never hides a pair", () => {
  it("A, B undated, C the copy of B: C is held against B although B is held itself", async () => {
    const e = await engine();
    const [a, b, c] = [await e.upload(A), await e.upload(B), await e.upload(C)];
    expect(status(e.db, a)).toBe("ready");
    expect(twins(e.db, b)).toEqual([a]);
    expect(twins(e.db, c)).toEqual([b]);
    expect(status(e.db, c)).toBe("needs_review");
    // B cleared against A: B is payable, and C still waits on its own pair.
    await e.clear(b, [a]);
    expect([status(e.db, b), status(e.db, c)]).toEqual(["ready", "needs_review"]);
    await e.clear(c, [b]);
    expect(status(e.db, c)).toBe("ready");
    expect(pairs(e.db)).toEqual([`${b}/${a}`, `${c}/${b}`]);
  });

  it("the other order: C cleared against B first, then B against A; a pair a person answered is not asked again from the other side", async () => {
    const e = await engine();
    const [a, b, c] = [await e.upload(A), await e.upload(B), await e.upload(C)];
    await e.clear(c, [b]);
    expect([status(e.db, b), status(e.db, c)]).toEqual(["needs_review", "ready"]);
    expect(twins(e.db, b)).toEqual([a]);
    await e.clear(b, [a]);
    expect(status(e.db, b)).toBe("ready");
  });

  it.each([["ready", /ready to pay/], ["waiting_cfo", /waiting for the CFO/], ["paid", /already paid/]] as const)("C got past before (%s): B, cleared against A, stays held against C and says why", async (state, why) => {
    const e = await engine();
    const [a, b, c] = [await e.upload(A), await e.upload(B), await e.upload(C)];
    force(e.db, c, state);
    await e.clear(b, [a]);
    expect(status(e.db, b)).toBe("needs_review");
    expect(twins(e.db, b)).toEqual([c]);
    expect(found(e.db, b)[0]!.detail).toMatch(why);
    expect(found(e.db, b)[0]!.detail).toContain(c);
    // The person is asked about that pair too, and only then is B payable.
    await e.clear(b, [c]);
    expect(status(e.db, b)).toBe("ready");
    expect(pairs(e.db)).toEqual([`${b}/${a}`, `${b}/${c}`]);
  });

  it("the same when it is only checked again, and for a later one with the same number", async () => {
    const e = await engine();
    const b = await e.upload(B), c = await e.upload(C);
    force(e.db, b, "blocked"); force(e.db, c, "paid");
    await recheck(e.db, { now: e.now }, [b]);
    expect(twins(e.db, b)).toEqual([c]);
    const e2 = await engine();
    const first = await e2.upload(B), again = await e2.upload(bill("BTX-2026-58", "21 December 2026"));
    force(e2.db, first, "needs_review"); force(e2.db, again, "paid");
    await recheck(e2.db, { now: e2.now }, [first]);
    expect(status(e2.db, first)).toBe("blocked");
  });

  it("a credit note waiting for a person is no invoice's twin: nothing is ever paid on it", async () => {
    const e = await engine();
    const note = await e.upload(bill("BTX-2026-58", "2 December 2026").replace("INVOICE", "CREDIT NOTE"));
    expect(status(e.db, note)).toBe("needs_review");
    const id = await e.upload(C);
    expect([status(e.db, id), twins(e.db, id)]).toEqual(["ready", []]);
  });

  it("a later one that is held itself does not hold the earlier one: the original goes on, the copy waits", async () => {
    const e = await engine();
    const b = await e.upload(B), c = await e.upload(C);
    await recheck(e.db, { now: e.now }, [b]);
    expect([status(e.db, b), status(e.db, c)]).toEqual(["ready", "needs_review"]);
  });
});

describe("every twin in one step", () => {
  const monthly = ["2 August 2026", "2 September 2026", "2 October 2026", "2 November 2026"];
  async function rent() {
    const e = await engine();
    const ids: string[] = [];
    for (const [i, d] of monthly.entries()) {
      const id = await e.upload(bill(`BTX-2026-1${i}`, d));
      if (status(e.db, id) === "needs_review") await e.clear(id, twins(e.db, id) as string[]);
      expect(status(e.db, id)).toBe("ready");
      ids.push(id);
    }
    return { e, ids, last: await e.upload(bill("BTX-2026-19", null)) };
  }

  it("an undated monthly invoice shows each earlier one with the same total; one clearing answers all of them, recorded pair by pair", async () => {
    const { e, ids, last } = await rent();
    expect(twins(e.db, last)).toEqual(ids);
    for (const [i, f] of found(e.db, last).entries()) expect(f.detail).toContain(ids[i]!);
    await e.clear(last, ids);
    expect(status(e.db, last)).toBe("ready");
    expect(pairs(e.db).filter((p) => p.startsWith(`${last}/`))).toEqual(ids.map((x) => `${last}/${x}`));
    const row = e.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.duplicate_cleared' AND subject = ?").get(last) as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ by: "Max", twins: ids });
  });

  it("never clears a pair that was not on the screen: that one stays held", async () => {
    const { e, ids, last } = await rent();
    await e.clear(last, ids.slice(0, 3));
    expect(status(e.db, last)).toBe("needs_review");
    expect(twins(e.db, last)).toEqual([ids[3]]);
    expect(pairs(e.db)).not.toContain(`${last}/${ids[3]}`);
  });

  it("refuses a clearing that names no pair, or only one this invoice does not wait on; nothing is written", async () => {
    const { e, ids, last } = await rent();
    const other = await e.upload(EN.replaceAll("BTX-2026-21", "BTX-2026-77").replace("1,554.62", "155.46").replace("295.38", "29.54").replace("1,850.00", "185.00"));
    const before = pairs(e.db);
    expect(() => e.clear(last, [])).toThrow(/which/);
    expect(() => e.clear(last, [other])).toThrow(/not/);
    // One of them unknown: the whole clearing is refused, since the person saw something else than what stands.
    expect(() => e.clear(last, [...ids, other])).toThrow(/not/);
    expect(pairs(e.db)).toEqual(before);
    expect(status(e.db, last)).toBe("needs_review");
  });

  it("the engine's own clearing passes what the page showed, and refuses one that says nothing about it", async () => {
    const { e, ids, last } = await rent();
    expect(await e.host.clearHold(last, [])).toMatchObject({ ok: false });
    expect(await e.host.clearHold(last, ids.slice(1))).toMatchObject({ ok: true, invoice: { status: "needs_review" } });
    expect(await e.host.clearHold(last, [ids[0]!])).toMatchObject({ ok: true, invoice: { status: "ready" } });
  });
});
