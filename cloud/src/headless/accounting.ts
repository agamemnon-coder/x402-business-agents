// The accounting sync adapters' status for Purser Cloud (src/accounting/syncAdapters.ts): every one "not connected".
// Purser Cloud holds no company's accounting credentials; connecting one is a company's own step (docs/headless.md).

import { unconnectedAdapters } from "../../../src/accounting/syncAdapters.js";

export function accountingStatus() {
  return unconnectedAdapters().map((a) => ({ provider: a.provider, label: a.label, status: a.status(), exports: "booked journal entries (integer cents, balanced)", note: "not connected: the company adds its own credentials; nothing is exported before" }));
}
