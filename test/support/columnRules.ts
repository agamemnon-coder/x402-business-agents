// Which columns must be named, table by table, in test/data/stored-columns.json (test/data-guard.test.ts), and which
// need no more than their name. The rule fails closed: a name nobody has judged must be named for its own table.
import { CREDENTIAL, PERSONAL_OR_FINANCIAL } from "./columnNames.js";

/** Names that say nothing about what is in them, or that say a person, a party, an address, an account or a credential. */
const BROAD = /_json$|^(json|value|key|label|ref|text|note|detail|what|why|source|content|words|reason|explanation|error|last_error|comments|title|summary|answer|raw|xml|payload|reference|remittance|counterparty|payee|vendor|party|holder|owner|sender|receiver|person|by_[a-z]+|signatory_[a-z_]+|contact_[a-z]+|company|company_[a-z]+|registration_number|phone|masked|subject|actor|device|user_agent|cidrs|matched_name|invoice_no|filename|path|statement|data|blob_key|sealed|seal|wrapped|meta|body[a-z_]*|value_[a-z]+|requested_name|created_with|token[a-z0-9_]*|secret[a-z_]*|credential[a-z_]*|fp|[a-z]+_fp|email[a-z_]*|[a-z_]*iban[a-z0-9_]*|[a-z_]*account[a-z0-9_]*|[a-z_]*last4|[a-z_]*addr(ess)?|name_key|file_text|prefix|k|v|request_[a-z]+|domain[a-z_]*|link_url|[a-z_]*bic|customer[a-z_]*|residence|x|y|session[a-z_]*|nonce|verifier|salt|[a-z_]*note|[a-z_]*reason|[a-z_]*why|old|new|number|object|result|draft|headline|originator|principal|bank|claim|report|choice|destination|dest|failure|issuer|client_data|recovery_key|server_name|material[a-z_]*|[a-z_]*private[a-z_]*|wrapped_[a-z]+)$/;
/** Endings that say what a column is, whatever its table: a time, a count, an id, a fingerprint of something. */
const SAYS_ITSELF = /^(id|seq|n|version|status|state|kind|tenant_id|created|updated|day|month|hash|currency)$|(_at|_id|_ids|_sha256|_hash|_count|_ms|_version|_kref|_until|_seq|_days|_fingerprint)$/;

export const mustBeNamed = (column: string): boolean => PERSONAL_OR_FINANCIAL.test(column) || CREDENTIAL.test(column) || BROAD.test(column);
export const saysItself = (column: string): boolean => !mustBeNamed(column) && SAYS_ITSELF.test(column);
