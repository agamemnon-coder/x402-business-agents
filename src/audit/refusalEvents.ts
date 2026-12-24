// The ledger events that are a refusal or a hold: the dashboard's refusals feed (src/dashboard/snapshot.ts, which
// re-exports this), the audit report and the audit pack's index (src/audit/pack.ts) read the one list. In
// src/dashboard/snapshot.ts until 2 December; here so the audit pack does not import the dashboard.
export const REFUSAL_EVENTS = new Set([
  "upstream.refused", "upstream.in_doubt", "sale.settle_failed", "claude.rejected", "proposal.rejected", "proposal.failed",
  "proposal.needs_reapproval", "proposal.expired", "approval.too_late", "refund.refused", "refund.held", "sweep.refused",
  "sweep.held", "invoice.escalated", "dispute.escalated", "invoice.fraud_suspected", "document.injection_flagged", "transfer.fee_over_ceiling", "passkey.refused", "passkey.enrol_refused",
  "transfer.refused", "transfer.retry_stopped", "transfer.held_before_create", "transfer.row_conflict", "transfer.found_after_close", "transfer.maybe_paid_twice", "bank_statement.after_thrown_away", "transfer.payee_unconfirmed", "transfer.left_open", "transfer.follow_refused", "transfer.terms_changed_at_airwallex", "transfer.refused_at_airwallex", "transfer.ledger_behind",
  "card.charge_declined", "card.charge_reversed", "sale.prepaid_undelivered", "velocity.tripped", "reconcile.difference",
  "execution.blocked",
]);
