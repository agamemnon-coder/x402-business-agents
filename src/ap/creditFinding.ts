// The one sentence for a bill that its supplier credited, wherever it is found: by the checks (./fraudChecks.ts), before a
// payment is planned and when a request for one ends (./pay.ts), and on the approval page (../policy/creditHold.ts). An
// owner's passkey is bound to these very words, so they are written once.
import type { Finding } from "./checkerCore.js";
import { moneyForPeople } from "./lineFacts.js";

const MONEY = /^\d+\.\d{2}$/;

/** `n`: the credit note, with its amount; `pays`: what the bill asks. */
export const creditedFinding = (n: { id: string; currency: string; total: string }, pays: { currency: string; total: string }): Finding => ({
  code: "credited_by_note", level: "review", of: n.id, detail: `Credit note ${n.id}${MONEY.test(n.total) ? ` (${moneyForPeople(n.currency, n.total)})` : ""} from this supplier names this bill. Check how much is still owed before you pay: carrying on pays the full ${moneyForPeople(pays.currency, pays.total)}.` });
/** Which credit note it is about, with its amount: what an owner's answer is about, whatever stands around it. */
export const creditHead = (detail: string): string => /Credit note .+? from this supplier names this bill/.exec(detail)?.[0] ?? detail;
