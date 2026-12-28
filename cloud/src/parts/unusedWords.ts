// Words of the console's catalogue that nothing in the portal says any more, or that only another page says (the site's own,
// the approval screen): they are left out of what the portal is served (./page.ts). A name is here only when no script or
// markup of the portal and no code of the cloud says it, in full, as a beginning or without its _one/_other. A word the
// script names again is served again without touching this file; test/browser/portal-parts.check.ts fails on any screen
// that shows a word's key instead of the word.
export const UNUSED_WORDS: ReadonlySet<string> = new Set([
  "res.passed", "res.not_checked", "top.possible_fraud", "top.duplicate", "top.iban_invalid", "top.sum_mismatch",
  "top.bank_details_invalid", "top.payee_blocked", "check.document", "check.fields", "check.duplicate",
  "check.supplier", "check.bank", "check.fraud", "check.amount", "check.route", "check.due", "check.other",
  "action.filed", "action.paid", "action.rejected", "action.status", "action.only_needs_vendor", "action.waits_cfo",
  "action.rejected_already", "tl.received", "tl.received.detail", "tl.checked", "tl.read_by_code", "tl.read_by_model",
  "tl.ready_again", "tl.note", "tl.note.by_code", "tl.note.by_model", "tl.corrected", "tl.typed",
  "tl.corrected.detail", "tl.cleared", "tl.cleared.detail", "source.upload", "source.email", "source.folder",
  "source.api", "src.upload", "src.email", "src.folder", "src.api", "dt.in_batch_waiting_one",
  "dt.in_batch_waiting_other", "dt.in_batch_one", "dt.in_batch_other", "dt.all", "dt.invoice", "dt.was_due", "dt.due",
  "dt.no_due", "dt.pay", "dt.request_supplier", "dt.reject", "dt.files_payment", "dt.nothing_moves", "dt.on_phone",
  "dt.pay_closed", "dt.paid_on", "dt.payment", "dt.paid_sandbox", "dt.cfo_on_phone", "dt.never_paid", "dt.reject_why",
  "dt.reject_this", "dt.reject_head", "dt.filed_as", "dt.not_filed", "dt.requested", "dt.open_pdf", "dt.more_pages",
  "dt.not_drawn", "dt.read", "dt.read_by_code", "dt.read_by", "dt.scan.title", "dt.scan.agree", "dt.scan.person",
  "dt.scan.agreed", "dt.scan.one", "dt.scan.differ", "dt.scan.field.vendor", "dt.scan.field.invoice_no",
  "dt.scan.field.issue_date", "dt.scan.field.due_date", "dt.scan.field.currency", "dt.scan.field.subtotal",
  "dt.scan.field.tax", "dt.scan.field.total", "dt.scan.field.iban", "dt.scan.field.bic",
  "dt.scan.field.account_number", "dt.scan.field.reference", "dt.invoice_number", "dt.on_invoice", "dt.pay_to",
  "dt.bank_country", "dt.passed_of", "dt.note_by_model", "dt.note_by_code", "dt.timeline", "dt.note_nothing",
  "dt.banner", "dt.no_invoice", "dt.load_failed", "flag.no_approval", "flag.no_booking", "flag.no_proof",
  "flag.amount_mismatch", "flag.booked_not_moved", "flag.ok", "tx.not_booked", "tx.differ", "tx.tile.in",
  "tx.tile.out", "tx.tile.fees", "tx.no_money_in", "tx.nothing_paid", "tx.rails_charged", "tx.all_matched",
  "tx.moved_no_approval", "tx.all_approved", "tx.empty", "tx.empty_sub", "tx.no_match", "tx.between_own",
  "tx.money_in", "tx.money_out", "tx.movement", "tx.when", "tx.counterparty", "tx.in_euro", "tx.fee", "tx.approval",
  "tx.authority", "tx.proposal", "tx.decision", "tx.with", "tx.passkey", "tx.none_on_file", "tx.terms_hash",
  "tx.entries", "tx.accounts", "tx.bank_lines", "tx.from_rail", "tx.register_id", "tx.none", "tx.load_failed",
  "decision.approved", "decision.rejected", "cs.nav.books",
  "cs.dash.decisions_fallback_demo",
  "cs.trust_works",
  "cs.sign_in", "cs.sign_in_passkey", "cs.sign_in_lede",

  "cs.last_update",


  "cs.cx.title", "cs.cx.lede", "cs.cx.rule",
  "cs.cx.group.rails", "cs.cx.group.ai", "cs.cx.group.api", "cs.cx.group.no_code", "cs.cx.group.accounting",
  "cs.cx.group.more", "cs.cx.kind.live", "cs.cx.kind.sandbox", "cs.cx.kind.testnet", "cs.cx.kind.format_export",
  "cs.cx.kind.built_not_tested_live", "cs.cx.kind.built_run_once_in_a_sandbox", "cs.cxp.setup", "cs.cxp.setup_sub",
  "cs.cx.sum.here", "cs.cx.sum.live", "cs.cx.sum.test", "cs.cx.sum.file",
  "cs.cx.sum.built", "cs.cx.sum.planned", "cs.cx.kind.planned", "cs.cx.more", "cs.cx.here.connected",
  "cs.cx.here.not_connected",





  "av.title", "av.trusted",
  "av.loading", "av.noscript", "av.not_found", "av.back", "av.amount", "av.total", "av.currency",
  "av.payee", "av.account", "av.invoice", "av.vendor", "av.expires", "av.kind", "av.reference", "av.payments",
  "av.payments_h", "av.facts_h", "av.policy", "av.test_money", "av.tenant", "av.policy_version",
  "av.attempt", "av.w.attempt", "av.bank_unknown", "av.all_fields", "av.o.from", "av.o.exchange", "av.o.exchanged", "av.o.costs", "av.o.fee", "av.o.fee_to",
  "av.o.way", "av.o.way_bic", "av.o.way_only", "av.o.bic", "av.o.pay_on", "av.o.until", "av.o.each", "av.terms_sub", "av.hash", "av.account_only", "av.checked",
  "av.mismatch", "av.why.form", "av.why.hash", "av.why.challenge", "av.why.proposal", "av.approve",
  "av.approve_plain", "av.touch_key", "av.working", "av.holder", "av.not_waiting", "av.copy_held",
  "av.supplier_collects", "av.cfo_only", "av.no_webauthn", "av.no_passkey", "av.signed_first", "av.blocked",
  "av.b.amount_form", "av.b.currency_form", "av.b.batch", "av.b.batch_line", "av.b.payee_hidden", "av.w.mixed_script",
  "av.w.lookalike", "av.w.space", "av.w.compat", "av.w.digits", "av.w.fields", "av.waits",
]);
