// A Verification of Payee provider for tests (src/policy/vop.ts VopProvider): a stand-in for the payee's bank, answering in
// the EPC scheme's four outcomes from a table of accounts. No network. Each answer is recorded, so a test sees what was asked.

import type { VopProvider, VopRequest } from "../../src/policy/vop.js";

export class FakeVop implements VopProvider {
  readonly id = "fake";
  readonly asked: VopRequest[] = [];
  private n = 0;
  /** iban -> the name the bank holds and whether it can answer. */
  constructor(private readonly accounts: Record<string, { holder: string; reachable?: boolean }> = {}, private readonly raw?: unknown) {}

  async verify(r: VopRequest): Promise<unknown> {
    this.asked.push(r);
    if (this.raw !== undefined) return this.raw;
    const ref = `fake-vop-${++this.n}`;
    const a = this.accounts[r.iban];
    if (!a || a.reachable === false) return { result: "not_possible", matchedName: null, reason: a ? "RESPONDER_UNAVAILABLE" : "UNKNOWN_ACCOUNT", providerRef: ref };
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (norm(a.holder) === norm(r.name)) return { result: "match", matchedName: null, reason: null, providerRef: ref };
    // Close: one name contains the other (a trading name, a missing legal form), as banks' matching treats it.
    if (norm(a.holder).includes(norm(r.name).slice(0, 6)) || norm(r.name).includes(norm(a.holder).slice(0, 6))) return { result: "close_match", matchedName: a.holder, reason: null, providerRef: ref };
    return { result: "no_match", matchedName: null, reason: null, providerRef: ref };
  }
}
