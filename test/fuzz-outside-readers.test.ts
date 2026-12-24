// The fuzz targets for files and tokens that come from outside (fuzz/targets/einvoice.ts, bank-statement.ts, mail.ts,
// files.ts, id-token.ts), run in CI over their seeds and a fixed set of changed seeds; Jazzer.js runs them
// coverage-guided (fuzz/run.sh, docs/evidence/fuzzing-coverage-guided.md). And the same invoice or statement written
// in other ways XML allows, or with an amount no reader may guess at: the reader gives the amount and the account
// written, or refuses. Breaks if a reader throws anything but its refusal, or reads another amount as certain.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fuzz as bankStatement } from "../fuzz/targets/bank-statement.js";
import { fuzz as einvoice } from "../fuzz/targets/einvoice.js";
import { fuzz as files } from "../fuzz/targets/files.js";
import { fuzz as idToken } from "../fuzz/targets/id-token.js";
import { fuzz as mail } from "../fuzz/targets/mail.js";
import { PeppolRefused } from "../src/ap/peppol.js";
import { receiveStructured } from "../src/ap/structured.js";
import { Camt053Refused, parseCamt053 } from "../src/payouts/camt053.js";

const seeds = (t: string) => readdirSync(join("fuzz/corpus", t)).sort().map((f) => [f, readFileSync(join("fuzz/corpus", t, f))] as const);
/** A fixed pseudo-random stream (xorshift32), so CI runs the same inputs each time. */
function stream(seed: number): (n: number) => number {
  let x = seed >>> 0;
  return (n) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
}
/** `n` changed copies of the target's seeds: a byte changed, a run dropped, repeated or taken from another seed. */
function changed(target: string, n: number, seed: number): Buffer[] {
  const all = seeds(target).map(([, b]) => b), r = stream(seed);
  return Array.from({ length: n }, () => {
    let b = all[r(all.length)]!;
    for (let k = 1 + r(3); k > 0; k--) {
      const at = r(b.length + 1), len = 1 + r(40), other = all[r(all.length)]!, from = r(other.length);
      const mid = [Buffer.from([r(256)]), Buffer.alloc(0), Buffer.concat([b.subarray(at, at + len), b.subarray(at, at + len)]), other.subarray(from, from + len)][r(4)]!;
      b = Buffer.concat([b.subarray(0, at), mid, b.subarray(at + len)]);
    }
    return b;
  });
}

describe("each target passes its seeds and changed copies of them", () => {
  for (const [name, target, n] of [["einvoice", einvoice, 600], ["bank-statement", bankStatement, 1500], ["mail", mail, 1500], ["files", files, 2000], ["id-token", idToken, 500]] as const) {
    it(`${name}: its seeds and ${n} changed copies`, { timeout: 60_000 }, async () => {
      expect(seeds(name).length).toBeGreaterThanOrEqual(2);
      for (const [f, b] of seeds(name)) await expect((async () => target(b))(), f).resolves.toBeUndefined();
      for (const b of changed(name, n, 0x5eed0001)) await expect((async () => target(b))(), b.toString("base64")).resolves.toBeUndefined();
    });
  }
});

const UBL = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8");
const DEBIT = readFileSync("fuzz/corpus/bank-statement/statement-debit.xml", "utf8");
const swap = (s: string, from: string, to: string) => { expect(s).toContain(from); return s.replaceAll(from, to); };
const ubl = (xml: string) => { try { const { total, iban, currency } = receiveStructured(xml).reading; return `${currency} ${total} ${iban}`; } catch (e) { if (e instanceof PeppolRefused) return "refused"; throw e; } };
const camt = (xml: string) => { try { const e = parseCamt053(xml).statements[0]!.entries[0]!; return `${e.creditDebit} ${e.amountCents} ${e.currency}`; } catch (e) { if (e instanceof Camt053Refused) return "refused"; throw e; } };

/** One number written in ways XML reads as the same characters. */
const SAME: Record<string, (v: string) => string> = {
  "a comment inside": (v) => `${v.slice(0, 1)}<!-- 9 -->${v.slice(1)}`,
  "CDATA": (v) => `${v.slice(0, 2)}<![CDATA[${v.slice(2)}]]>`,
  "character references": (v) => [...v].map((c) => `&#${c.charCodeAt(0)};`).join(""),
  "white space around": (v) => `\n  ${v}\t`,
};
/** What is no plain decimal: refused or held, never turned into some number. */
const NOT_PLAIN = ["7,97.30", "797,30", "1.797,30", "1e3", "7 97.30", "\u0667\u0669\u0667.30", "0x31D", "NaN", "INF", "", "797.30.00", "797.305"];

describe("one amount and one account, written in other ways", () => {
  const paid = `EUR 797.30 DE89370400440532013000`;
  it("a UBL invoice: the same characters give the same reading, with any namespace prefix", () => {
    expect(ubl(UBL)).toBe(paid);
    for (const [how, f] of Object.entries(SAME)) {
      expect(ubl(swap(UBL, ">797.30</cbc:PayableAmount>", `>${f("797.30")}</cbc:PayableAmount>`)), how).toBe(paid);
      expect(ubl(swap(UBL, "<cbc:ID>DE89370400440532013000<", `<cbc:ID>${f("DE89370400440532013000")}<`)), how).toBe(paid);
    }
    expect(ubl(swap(swap(UBL, "cbc:", "x1:"), "xmlns:cbc=", "xmlns:x1="))).toBe(paid);
  });
  it("a UBL invoice: an amount that is no plain decimal is never read as one", () => {
    for (const v of NOT_PLAIN) {
      let r: ReturnType<typeof receiveStructured>;
      try { r = receiveStructured(swap(UBL, ">797.30</cbc:PayableAmount>", `>${v}</cbc:PayableAmount>`)); } catch (e) { expect(e, v).toBeInstanceOf(PeppolRefused); continue; }
      expect(r.findings.some((f) => f.level !== "warn"), `${v} read as ${r.reading.total}`).toBe(true);
    }
  });
  it("a UBL invoice: a second amount to pay and a DOCTYPE are refused, and an amount inside an extension is not the amount to pay", () => {
    const pay = '<cbc:PayableAmount currencyID="EUR">797.30</cbc:PayableAmount>';
    expect(ubl(swap(UBL, pay, `${pay}${pay.replace("797.30", "7.30")}`))).toBe("refused");
    const ext = `<ext:UBLExtensions xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><ext:UBLExtension><ext:ExtensionContent>${pay.replace("797.30", "7.30")}</ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>`;
    expect([paid, "refused"]).toContain(ubl(UBL.replace("<cbc:CustomizationID>", `${ext}<cbc:CustomizationID>`)));
    expect(ubl(UBL.replace(/^(<\?xml[^>]*\?>)/, "$1<!DOCTYPE Invoice>"))).toBe("refused");
  });
  it("a statement: the same characters give the same entry; another sum, sign or currency is refused", () => {
    const amt = '<Amt Ccy="EUR">1850.00</Amt>';
    expect(camt(DEBIT)).toBe("DBIT 185000 EUR");
    for (const [how, f] of Object.entries(SAME)) expect(camt(swap(DEBIT, ">1850.00<", `>${f("1850.00")}<`)), how).toBe("DBIT 185000 EUR");
    for (const v of [...NOT_PLAIN, "-1850.00", "+1850.00", "1850.001", "99999999999999999.00"]) expect(camt(swap(DEBIT, ">1850.00<", `>${v}<`)), v).toBe("refused");
    expect(camt(DEBIT.replace(amt, amt.replace("1850.00", "1850.01")))).toBe("refused"); // its transaction says 1850.00
    expect(camt(DEBIT.replace(amt, amt.replace("EUR", "USD")))).toBe("refused");
    for (const v of ["DBIT ", "dbit", "D", "CRDT DBIT"]) expect(camt(DEBIT.replace("<CdtDbtInd>DBIT<", `<CdtDbtInd>${v}<`)), v).toBe(v === "DBIT " ? "DBIT 185000 EUR" : "refused");
  });
  it("a statement: a batch's transactions add up to their entry, or nothing is read", () => {
    const tx = /<TxDtls>[\s\S]*?<\/TxDtls>/.exec(DEBIT)![0];
    const batch = (a: string, b: string) => DEBIT.replace(tx, `${tx.replace("1850.00", a)}${tx.replace("1850.00", b)}`);
    expect(camt(batch("1000.00", "850.00"))).toBe("DBIT 185000 EUR");
    for (const [a, b] of [["1000.00", "850.01"], ["1850.00", "1850.00"], ["1850.00", "-0.00"]] as const) expect(camt(batch(a, b)), `${a} + ${b}`).toBe("refused");
    expect(camt(DEBIT.replace(tx, `${tx}${tx.replace(/<Amt Ccy="EUR">1850.00<\/Amt>/, "")}`))).toBe("refused");
  });
});
