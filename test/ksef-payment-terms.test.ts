// What a KSeF FA(2) invoice says about its own payment (Fa/Platnosc). Breaks if one that says it was paid already, paid
// in part, is to be paid some other way than by transfer, or is to be paid to a factor's account, lands ready with
// nothing for a person to see. Element names and values: the Ministry's FA(2) schema (wzór 2023/06/29/12648).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ingestDocument } from "../src/ap/inbox.js";
import { receiveKsef } from "../src/ap/ksef.js";
import type { Asker } from "../src/ap/read.js";
import { openDb } from "../src/db/open.js";
import { holdWays } from "../src/lib/holdClear.js";

const KSEF = readFileSync(new URL("../fixtures/ksef/handcrafted-fa2-invoice.xml", import.meta.url), "utf8");
const changed = (from: string, to: string, base = KSEF) => { expect(base).toContain(from); return base.replace(from, to); };
const before = (xml: string) => changed("<TerminPlatnosci>", `${xml}<TerminPlatnosci>`);
const codes = (xml: string) => receiveKsef(xml).findings.filter((f) => f.level === "review").map((f) => f.code);
const FACTOR = "<RachunekBankowyFaktora><NrRB>PL27114020040000300201355387</NrRB></RachunekBankowyFaktora>";
const TERM = "<TerminPlatnosci>\n        <Termin>2026-12-04</Termin>\n      </TerminPlatnosci>";

describe("a KSeF invoice's own payment terms", () => {
  it("the plain transfer has nothing to say", () => expect(codes(KSEF)).toEqual([]));

  it("paid already (Zaplacono 1) is held, also without a due date or an account", () => {
    const paid = before("<Zaplacono>1</Zaplacono><DataZaplaty>2026-11-20</DataZaplaty>");
    expect(codes(paid)).toEqual(["paid_claim"]);
    expect(codes(changed(TERM, "", paid))).toContain("paid_claim");
  });

  it("paid in part (ZnacznikZaplatyCzesciowej 1, or a ZaplataCzesciowa alone) is held", () => {
    const part = "<ZaplataCzesciowa><KwotaZaplatyCzesciowej>300.00</KwotaZaplatyCzesciowej><DataZaplatyCzesciowej>2026-11-20</DataZaplatyCzesciowej></ZaplataCzesciowa>";
    expect(codes(before(`<ZnacznikZaplatyCzesciowej>1</ZnacznikZaplatyCzesciowej>${part}`))).toEqual(["ksef_part_paid"]);
    expect(codes(before(part))).toEqual(["ksef_part_paid"]);
  });

  it("a second payment block is read too", () => {
    expect(codes(changed("</Platnosc>", "</Platnosc><Platnosc><Zaplacono>1</Zaplacono></Platnosc>"))).toEqual(["ksef_rule", "paid_claim"]);
    expect(codes(changed("</Platnosc>", "</Platnosc><Platnosc><FormaPlatnosci>1</FormaPlatnosci></Platnosc>"))).toEqual(["ksef_rule", "ksef_not_a_transfer"]);
    expect(codes(changed("</Platnosc>", "</Platnosc><Platnosc><RachunekBankowy><NrRB>27114020040000300201355387</NrRB></RachunekBankowy></Platnosc>"))).toEqual(["ksef_rule", "ksef_several_accounts"]);
    expect(codes(changed("</Platnosc>", `</Platnosc><Platnosc>${FACTOR}</Platnosc>`))).toEqual(["ksef_rule", "ksef_third_party"]);
  });

  it("a mark with a value the schema does not have is held too: it is not known to say no", () => {
    expect(codes(before("<Zaplacono>true</Zaplacono>"))).toEqual(["paid_claim"]);
  });

  it.each(["1", "2", "3", "4", "5", "7", "06"])("a payment form that is not a transfer (FormaPlatnosci %s) is held", (form) => {
    expect(codes(changed("<FormaPlatnosci>6</FormaPlatnosci>", `<FormaPlatnosci>${form}</FormaPlatnosci>`))).toEqual(["ksef_not_a_transfer"]);
  });

  it("another form in words (PlatnoscInna) is held", () => {
    expect(codes(changed("<FormaPlatnosci>6</FormaPlatnosci>", "<PlatnoscInna>1</PlatnoscInna><OpisPlatnosci>kompensata</OpisPlatnosci>"))).toEqual(["ksef_not_a_transfer"]);
  });

  it("no form at all, with an account, is as before: the schema leaves it out", () => {
    expect(codes(changed("<FormaPlatnosci>6</FormaPlatnosci>", ""))).toEqual([]);
  });

  it("a factor's account is held, beside the seller's or in its place, and never read as the seller's", () => {
    const beside = receiveKsef(changed("</RachunekBankowy>", `</RachunekBankowy>${FACTOR}`));
    expect(beside.findings.map((f) => f.code)).toEqual(["ksef_third_party"]);
    expect(beside.reading.iban).toBe("PL61109010140000071219812874");
    const alone = receiveKsef(KSEF.replace(/<RachunekBankowy>[\s\S]*<\/RachunekBankowy>/, FACTOR));
    expect(alone.findings.map((f) => f.code)).toContain("ksef_third_party");
    expect(alone.reading.iban).toBe("");
  });

  it("one paid in part is not cleared: that would pay the whole total again; one marked paid takes a person's passkey", () => {
    expect(holdWays([{ code: "ksef_part_paid", level: "review", detail: "x" }])).toMatchObject({ clear: false, next: "reject" });
    expect(holdWays([{ code: "paid_claim", level: "review", detail: "x" }])).toMatchObject({ clear: true });
  });

  it("a credit note is not held a second time for how it was paid", () => {
    expect(codes(changed("<RodzajFaktury>VAT</RodzajFaktury>", "<RodzajFaktury>KOR</RodzajFaktury>", before("<Zaplacono>1</Zaplacono>")))).not.toContain("paid_claim");
  });

  it("filed in the inbox, one paid already is not ready", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ksef-paid-"));
    try {
      const reader: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
      const out = await ingestDocument(openDb(":memory:"), { dir, reader, now: () => new Date("2026-11-21T10:00:00Z") }, { bytes: Buffer.from(before("<Zaplacono>1</Zaplacono><DataZaplaty>2026-11-20</DataZaplaty>")), filename: "f.xml", source: "upload" });
      if (out.kind !== "invoice") throw new Error(out.kind);
      expect(out.invoice.status).not.toBe("ready");
      expect(out.invoice.findings.map((f) => f.code)).toContain("paid_claim");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
