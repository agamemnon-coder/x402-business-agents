// The confirmation channel before a payment goes to a person (30 November, security review finding 2: secure defaults).
// Layer 4 (src/policy/cooldown.ts) sends what a person signed to a second channel the approval page's script does not
// control, so a swapped page is seen and the payment cancelled. Without a channel that confirmation reaches nobody. Now a
// supplier payment that needs a person (no limit to pay alone, or above it) is not filed while the deployment has
// recorded no confirmation channel, unless the company opted out:
//   approval.confirmation  required (the default) or opted_out. Opting out loosens the policy: the CFO signs it with the
//                          passkey (src/policy/loosens.ts), and the policy shows it.
// The deployment records its channels in the ledger when it starts: the runner's relay its Slack or Teams webhook
// (src/cli/relay.ts, src/integrations/approvalNotify.ts). A ledger no deployment ever recorded channels in (a library
// caller, a test of something else) is not gated. A payment code may pay alone, within the CFO's limit, has no person's
// signature to confirm and is not held here.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { aloneLimitInForce } from "./aloneLimit.js";
import { policyValue } from "./rules.js";
import { aloneDecision } from "./withinLimit.js";
import { BATCH_KIND } from "./batchLines.js";

export const CONFIRMATION_KEY = "approval.confirmation";
export const CONFIRMATION_CHANNELS_EVENT = "confirmation.channels";
/** The kinds that pay a supplier (as the cancel window's, src/policy/cooldown.ts COOLDOWN_KINDS). */
// v1.7.0: and a bank file payment (src/payouts/bankFile.ts), as the cancel window counts it.
const PAYMENT_KINDS = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", BATCH_KIND]);
const TABLE = "CREATE TABLE IF NOT EXISTS confirmation_channels (id INTEGER PRIMARY KEY CHECK (id = 1), channels TEXT NOT NULL, recorded_at TEXT NOT NULL)";

/** What the deployment said it confirms on, e.g. ["slack"]; recorded (and audited) when it changes. */
export function recordConfirmationChannels(db: DB, channels: string[], now = new Date()): void {
  db.exec(TABLE);
  const list = [...new Set(channels)].sort().join(",");
  const before = db.prepare("SELECT channels FROM confirmation_channels WHERE id = 1").get() as { channels: string } | undefined;
  if (before?.channels === list) return;
  db.transaction(() => {
    db.prepare("INSERT INTO confirmation_channels (id, channels, recorded_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET channels = excluded.channels, recorded_at = excluded.recorded_at").run(list, now.toISOString());
    audit(db, "system", CONFIRMATION_CHANNELS_EVENT, null, { channels: list ? list.split(",") : [] }, now);
  })();
}

/** The channels the deployment recorded; null when none was ever recorded here. */
export function confirmationChannels(db: DB): string[] | null {
  // Read without making the table: a ledger no deployment recorded channels in stays as it is.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'confirmation_channels'").get()) return null;
  const row = db.prepare("SELECT channels FROM confirmation_channels WHERE id = 1").get() as { channels: string } | undefined;
  return row ? row.channels.split(",").filter(Boolean) : null;
}

/** Why these terms may not be filed for a person now, or null. Runs inside createProposal's write lock. */
export function confirmationRefusal(db: DB, terms: { kind?: unknown; amount?: unknown; currency?: unknown }): string | null {
  if (typeof terms.kind !== "string" || !PAYMENT_KINDS.has(terms.kind)) return null;
  const channels = confirmationChannels(db);
  if (channels === null || channels.length > 0) return null;
  if (policyValue(db, CONFIRMATION_KEY) === "opted_out") return null;
  const limit = aloneLimitInForce(db);
  if (limit && aloneDecision(terms.amount, terms.currency, limit) === "within") return null;
  return "no confirmation channel is set up, so a payment for a person to approve is not filed: set PURSER_NOTIFY_SLACK_WEBHOOK or PURSER_NOTIFY_TEAMS_WEBHOOK (Purser Cloud: an alert target), or have the CFO opt out (approval.confirmation, signed with the passkey)";
}
