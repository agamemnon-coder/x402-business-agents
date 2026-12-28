// The stand-in bank of a company's engine: test money only. It is the in-memory Airwallex the tests and the red team
// use (src/redteam/airwallex.ts), which never reaches Airwallex. A host whose memory can be dropped (a Durable Object)
// keeps the bank's whole state as text in a store of its own, and takes it back from there the next time it starts:
// the balances, quotes, conversions, payees and transfers are then the ones the ledger already knows.
import { FakeAirwallex } from "../redteam/airwallex.js";

/** Where a host keeps the bank's state between two starts (one text value). */
export interface BankStore {
  load(): string | null;
  save(text: string): void;
}

type Fields = Record<string, unknown>;
const isKeptMap = (v: unknown): v is { __map: [unknown, unknown][] } => typeof v === "object" && v !== null && Array.isArray((v as { __map?: unknown }).__map);

/** The bank's whole state as text: every own field that is not a function; a Map as { __map: [...] }. */
export function bankToText(b: FakeAirwallex): string {
  const out: Fields = {};
  for (const [k, v] of Object.entries(b as unknown as Fields)) {
    if (typeof v === "function") continue;
    out[k] = v instanceof Map ? { __map: [...v.entries()] } : v;
  }
  return JSON.stringify(out);
}

/** A bank with the state bankToText wrote. */
export function bankFromText(text: string): FakeAirwallex {
  const bank = new FakeAirwallex();
  for (const [k, v] of Object.entries(JSON.parse(text) as Fields)) {
    // A function field (the bank's clock) is never taken from the text.
    if (typeof (bank as unknown as Fields)[k] === "function") continue;
    (bank as unknown as Fields)[k] = isKeptMap(v) ? new Map(v.__map) : v;
  }
  return bank;
}

/** The company's stand-in bank: the one the store holds, else a new one, with `eurCents` test euros when given. The host saves it after it moved money. */
export function standInBank(store: BankStore, eurCents?: number): FakeAirwallex {
  const kept = store.load();
  if (kept) return bankFromText(kept);
  const bank = new FakeAirwallex();
  if (eurCents !== undefined) bank.bal.EUR.availableCents = eurCents;
  return bank;
}

/**
 * The stand-in bank kept as it acts, as a bank outside the host keeps what it did (2 December, found in real workerd by
 * test/cloud-engine-resume-workerd.test.ts): each of its calls is saved to the store when it settles, before its
 * answer reaches the caller, also when it throws after acting (a lost answer). Saved only after a payment, a host that
 * died inside one (a Durable Object's crash) came back with a bank that had forgotten a conversion the ledger recorded,
 * and its resume found EUR under its floor and paid nothing. Fields read and set go to the bank itself.
 */
export function keptAsItActs(bank: FakeAirwallex, store: BankStore): FakeAirwallex {
  const save = () => store.save(bankToText(bank));
  return new Proxy(bank, {
    get: (t, k) => {
      const v = (t as unknown as Fields)[k as string];
      if (typeof v !== "function" || k === "constructor") return v;
      return (...a: unknown[]) => {
        let out: unknown;
        try { out = (v as (...x: unknown[]) => unknown).apply(t, a); } catch (e) { save(); throw e; }
        if (out instanceof Promise) return out.finally(save);
        save();
        return out;
      };
    },
  });
}
