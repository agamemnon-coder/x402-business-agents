// The subprocessors the data processing agreement names (docs/compliance/templates/dpa.md, Annex III), by their id in the
// third-party register. The agreement gate asks for a recorded agreement with each one (cloud/src/pilotAgreement.ts). A
// list of its own, because the Worker reads no files; test/pilot-gate-records.test.ts holds it to the annex both ways, so
// a provider added there closes the gate until its agreement is recorded.
export const DPA_SUBPROCESSORS = ["airwallex", "visa-airi", "alta", "anthropic", "cloudflare", "github", "t0", "moneybird", "xero", "intuit", "exact", "odoo", "microsoft",
  "google", "apple", "slack", "ntfy", "telegram", "callmebot", "discord", "resend", "twilio"] as const;
