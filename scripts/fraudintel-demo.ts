// npm run fraudintel:demo: shared fraud intelligence, offline (docs/security/fraud-intel.md). Two made-up companies and
// one made-up fraud account, in this process: Acme GmbH was defrauded through an account and reports it; Brightwater BV
// is about to pay the same account (a "change of bank details" letter it believed) and another, honest supplier. Test
// data only: accounts at bank code PSIX, which no bank has; fresh throwaway keys; no network.
//
// The demo lowers the list's minimum to one account from one participant, so two companies can show it; Purser's
// default serves no list below 25 accounts from 3 participants (src/fraudintel/store.ts), because a short list says
// who reported it.
import { approveWithinLimit } from "../src/policy/approvals.js";
import { checkProposal, contributeCase, fraudIntelChecks } from "../src/fraudintel/ledger.js";
import { normaliseAccount } from "../src/fraudintel/identifiers.js";
import { FraudIntelError } from "../src/fraudintel/errors.js";
import { addPayee, confirmedFraud, FRAUD_IBAN, fraudIntelWorld, HONEST_IBAN, LIMIT, makeIban, NOW, pendingPayment } from "../test/fakes/fraudIntel.js";

const say = (s = "") => console.log(s);
const last4 = (iban: string) => `…${iban.slice(-4)}`;

const w = fraudIntelWorld({ storeLimits: { minEntries: 1, minContributors: 1 }, participants: { "acme-gmbh": ["checker", "contributor"], "brightwater-bv": ["checker", "contributor"] } });
const acme = w.company("acme-gmbh");
const bright = w.company("brightwater-bv");

say("Shared fraud intelligence, offline: two made-up companies, one made-up fraud account (test data, bank code PSIX).");
say(`Suite: RFC 9497 VOPRF over ristretto255 (classical) carried in X-Wing HPKE (post-quantum in transit). Evaluator key id ${w.evaluator.publicKeys().kid.slice(0, 16)}…`);
say("Demo only: the list is served from 1 account and 1 participant; Purser's default is 25 accounts from 3 participants.");
say();

// 1. Acme: a payment it rejected, a person confirms it was fraud, and Acme reports the account.
addPayee(acme, "ben-mule", "Bergtex Textil GmbH (new bank details)", { iban: FRAUD_IBAN });
const fraudCase = confirmedFraud(acme, "ben-mule", "Bergtex Textil GmbH (new bank details)");
const reported = await contributeCase(acme, w.client("acme-gmbh"), fraudCase.id, { account: { iban: FRAUD_IBAN } }, "invoice_redirect", NOW);
say(`1. Acme GmbH: ${fraudCase.id} rejected, confirmed as fraud by a person; account ${last4(FRAUD_IBAN)} reported as invoice_redirect (${reported.added} tag stored).`);
say("   The store holds a tag and a sealed report; no account, no name. The evaluator saw one blinded element.");

// 2. Brightwater: two payments within its limit to pay alone, each checked before code may pay it alone.
addPayee(bright, "ben-bergtex", "Bergtex Textil GmbH", { iban: FRAUD_IBAN });
addPayee(bright, "ben-alpen", "Alpenwolle AG", { iban: HONEST_IBAN });
const toFraud = pendingPayment(bright, "ben-bergtex", "Bergtex Textil GmbH", "4200.00");
const toHonest = pendingPayment(bright, "ben-alpen", "Alpenwolle AG", "780.00");
const brightClient = w.client("brightwater-bv");
for (const [p, iban, who] of [[toFraud, FRAUD_IBAN, "Bergtex Textil GmbH"], [toHonest, HONEST_IBAN, "Alpenwolle AG"]] as const) {
  // The account as the supplier's letter wrote it: spaces, lower case. Normalised before it is blinded.
  const asWritten = iban.toLowerCase().replace(/(.{4})/g, "$1 ").trim();
  const r = await checkProposal(bright, brightClient, p.id, { account: { iban: asWritten } }, NOW);
  const alone = approveWithinLimit(bright, { proposalId: p.id, limit: LIMIT, rule: "within the limit", agent: "payer" }, NOW);
  const status = (bright.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id) as { status: string }).status;
  say(`2. Brightwater BV pays ${who} (${last4(iban)}), ${p.id}: ${r.status}${r.status === "match" ? ` (${r.matches.map((m) => `${m.kind}: ${m.category}, ${m.band}`).join("; ")})` : ""}.`);
  say(`   Code pays it alone? ${alone.ok ? "yes, as before: a no-match approves nothing the rules did not" : `no: ${alone.reason}`}. Status: ${status}.`);
}
say(`   Recorded on Brightwater's ledger for ${toFraud.id}: ${JSON.stringify(fraudIntelChecks(bright, toFraud.id).map((c) => ({ outcome: c.outcome, detail: c.detail })))}`);
say("   Brightwater learned: reported, as what, how long ago. Not by whom, and nothing about any other account on the list.");
say();

// 3. Enumeration: Brightwater runs its own client and tries to spend a payment on more guesses.
const p3 = pendingPayment(bright, "ben-alpen", "Alpenwolle AG", "120.00");
const guess = (n: number) => normaliseAccount({ iban: makeIban("NL", `PSIX${String(7000 + n).padStart(10, "0")}`) });
const tries: string[] = [];
for (let n = 0; n < 4; n++) {
  try { await brightClient.check(p3.sha, [guess(n)]); tries.push("evaluated"); } catch (e) { tries.push(e instanceof FraudIntelError ? e.code : "error"); }
}
let unbound = "evaluated";
try { await brightClient.check("ab".repeat(32), [guess(9)]); } catch (e) { unbound = e instanceof FraudIntelError ? e.code : "error"; }
let crossTenant = "evaluated";
try { await w.client("brightwater-bv", "acme-gmbh").check(p3.sha, [guess(10)]); } catch (e) { crossTenant = e instanceof FraudIntelError ? e.code : "error"; }
say(`3. Guessing: four guesses on one pending payment: ${tries.join(", ")}. Without a pending payment: ${unbound}. On another company's session: ${crossTenant}.`);
say(`   Brightwater's checks left today: ${w.evaluator.remaining("brightwater-bv", "check")} of 50.`);
say();
say("The evaluator's log (no account, no tag):");
for (const r of w.evaluator.log) say(`   ${r.at} ${r.tenant} ${r.purpose} ${r.outcome}${r.code ? ` (${r.code})` : ""}${r.binding ? ` binding ${r.binding}…` : ""}${r.elements ? ` x${r.elements}` : ""}`);
