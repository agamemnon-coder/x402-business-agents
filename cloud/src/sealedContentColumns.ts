// The papers and texts Purser Cloud keeps sealed (24 Dec 2026; ./sealedContent.ts seals and opens them), apart from the
// secrets of ./sealedFields.ts SEALED_FIELDS on purpose: a secret never leaves in an export, these do, in readable form,
// because they are the company's own; and a table here may have several sealed columns. Names only, so that every list
// that must not miss one (the daily job, a company's own key, both exports, the count under Settings) reads the same.

/** Of a company, under its own data key (or its own KMS key): the row's key column is `id`. */
export const SEALED_CONTENT = {
  /**
   * An ask's exact terms (./headless/asks.ts): a supplier's name and bank account, an amount, a memo. And their SHA-256:
   * it is made without a key, so whoever reads it can try account numbers against it until one fits.
   */
  headless_asks: ["terms_json", "terms_sha256"],
  /** The KYB form (./headless/kyb.ts): the company, its number and address; its owners' names and shares. */
  headless_kyb: ["company_json", "ubos_json"],
} as const satisfies Record<string, readonly string[]>;

/**
 * Of Purser itself, under a data key of its own (OWN_KEYS_ID), never a company's: the identity check of a pilot company
 * (./pilotKyb.ts) is Purser's record under the anti-money-laundering law and must open until 31 December of its seventh
 * year, also when the company and its keys are long deleted. One row per company, so its key column is tenant_id.
 */
export const OWN_CONTENT = {
  pilot_kyb: ["company_name", "registration_number", "country", "signatory_name", "signatory_email_domain", "company_domain", "domain_mismatch_reason", "screening_json", "potential_hit_review"],
} as const satisfies Record<string, readonly string[]>;

/** Whose data key seals OWN_CONTENT in tenant_deks. No company has it: a company's id holds letters and digits after "t_". */
export const OWN_KEYS_ID = "t_-purser-own-records-";

export type ContentTable = keyof typeof SEALED_CONTENT;
export type ContentColumn<T extends ContentTable> = (typeof SEALED_CONTENT)[T][number];
export type OwnTable = keyof typeof OWN_CONTENT;

/** Since when a company's papers are all under its own KMS key (./sealedFields.ts moveToCustomerKey). */
export const PAPER_SEAL_STATE_TABLE = "CREATE TABLE IF NOT EXISTS paper_seal_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), customer_key_at TEXT, PRIMARY KEY (tenant_id, id))";
