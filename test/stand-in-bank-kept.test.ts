// The stand-in bank of a company's Durable Object keeps what it did as it does it (src/engine/standInBank.ts
// keptAsItActs), as a bank outside the object would: found by test/cloud-engine-resume-workerd.test.ts in real workerd
// on 2 December. The object died inside a payment after the stand-in had converted EUR and before the host saved the
// bank (it saved only after the payment); the ledger kept the conversion, the bank forgot it, and the resume found EUR
// under its floor and paid nothing. Test money only.
import { describe, expect, it } from "vitest";
import { bankFromText, keptAsItActs, standInBank, type BankStore } from "../src/engine/standInBank.js";

const store = (): BankStore & { text: string | null; saves: number } => ({ text: null, saves: 0, load() { return this.text; }, save(t: string) { this.text = t; this.saves++; } });

describe("the stand-in bank kept as it acts", () => {
  it("each call that resolves is in the store before its answer is used: a bank started from the store has it", async () => {
    const s = store();
    const bank = keptAsItActs(standInBank(s), s);
    const eur = bank.bal.EUR.availableCents;
    const q = await bank.createQuote({ buyCurrency: "EUR", sellCurrency: "USD", buyAmountCents: 37_000, validity: "MIN_15" });
    await bank.createConversion({ requestId: "conv-req-1", quote: q, approvalSha256: "a".repeat(64) });
    // The object dies here: nothing else saves the bank.
    const again = bankFromText(s.text!);
    expect(again.conversions.map((c) => c.requestId)).toEqual(["conv-req-1"]);
    expect(again.bal.EUR.availableCents).toBe(eur + 37_000);
  });

  it("a call that throws after the bank acted (an answer lost) is kept too: the transfer is there to be found", async () => {
    const s = store();
    const bank = keptAsItActs(standInBank(s), s);
    const ben = await bank.createBeneficiary({ name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX", currency: "EUR", countryCode: "DE", bankName: "Test Bank", address: { street: "Teststrasse 1", city: "Berlin", postcode: "10115" } } as Parameters<typeof bank.createBeneficiary>[0]);
    bank.loseNextTransferAnswer = true;
    await expect(bank.createTransfer({ requestId: "tr-req-1", beneficiaryId: ben.id, amountCents: 1_000, currency: "EUR", sourceCurrency: "EUR", reference: "BTX", reason: "test", approvalSha256: "b".repeat(64) })).rejects.toThrow();
    expect(bankFromText(s.text!).transfers.map((t) => t.requestId)).toEqual(["tr-req-1"]);
  });

  it("reads are answered as before; fields are the bank's own", async () => {
    const s = store();
    const raw = standInBank(s);
    const bank = keptAsItActs(raw, s);
    expect(await bank.balances()).toEqual(await raw.balances());
    bank.bal.EUR.availableCents = 5;
    expect(raw.bal.EUR.availableCents).toBe(5);
  });
});
