// Data loss prevention on what leaves Purser (P15-011). One rule per kind of channel, applied where the text leaves:
//
//   model    a model's prompt: ./modelMinimise.ts minimiseForModel (credentials, IBANs to their last four, card
//            numbers, e-mail addresses, phone numbers); every call site is held to it by test/model-minimise.test.ts.
//   alert    a message to a third party's service (Slack, Teams, ntfy, WhatsApp, e-mail; cloud/src/alerts.ts): the
//            same as a model's prompt. An alert says that a payment waits; it never needs an account or an address.
//   message  the whole of any message at the place it leaves (e-mail, WhatsApp, Slack, Teams, ntfy, the company's webhook;
//            25 Dec 2026): no credential of a known form, no full account, no card number, whoever wrote the words and
//            whatever was forgotten before. Its own links stay as they are (one carries the key that opens it), and so do
//            an address or a phone number a notice is about. OUTBOUND_SITES below names every place that sends.
//   export   the company's own data, handed to its owner (cloud/src/exports.ts, cloud/src/privacy.ts exportTenant).
//            An export is also the backup cloud/src/restore.ts restores, and it re-checks the audit and ledger hash
//            chains: so the rule touches ONLY the free-text columns no hash, chain or book record covers
//            (EXPORT_DLP_COLUMNS), and every other column leaves byte for byte. There, no credential of a known form
//            and no card number (PCI DSS: a full card number is never kept, so it never leaves either).
//
// Pure (no Node module): the Worker, the runner and Purser OS share it. Strings are rewritten, never dropped: a field
// keeps its place with [redacted], [card] or a masked account, so what was withheld is visible.
import { accountsMasked } from "./personalData.js";
import { withoutSchemeCards } from "./cards.js";
import { minimiseForModel } from "./modelMinimise.js";
import { withoutSecretForms } from "./secretForms.js";

export type DlpChannel = "model" | "alert" | "message" | "export";

/** One text as it may leave on this kind of channel. */
export function dlpText(channel: DlpChannel, text: string): string {
  if (channel === "export") return withoutSchemeCards(withoutSecretForms(text));
  // Between the links only: split with a group, every second piece is a link.
  if (channel === "message") return text.split(/(https:\/\/[^\s"'<>\\]+)/).map((x, i) => (i % 2 ? x : accountsMasked(withoutSchemeCards(withoutSecretForms(x))))).join("");
  return minimiseForModel(text);
}

/** The same over every string inside a JSON value: a chat card, a webhook's fields. */
export function dlpJson<T>(channel: DlpChannel, value: T): T {
  if (typeof value === "string") return dlpText(channel, value) as T;
  if (Array.isArray(value)) return value.map((v) => dlpJson(channel, v)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, dlpJson(channel, v)])) as T;
  return value;
}

/**
 * Every file of both Workers (Purser Cloud's and the website's) that sends something out by itself, and how what it sends is held to the rule. "message": the
 * words pass dlpText or dlpJson with that channel where they are sent. Any other value is the reason they do not, read by
 * a person in review. test/dlp-outbound.test.ts reads the code: a place that sends and is not here fails the build.
 */
export const OUTBOUND_SITES: Readonly<Record<string, string>> = {
  "cloud/src/alerts.ts": "message (e-mail, WhatsApp, Slack, Teams, ntfy)",
  "cloud/src/chatHooks.ts": "message",
  "cloud/src/monitor.ts": "message (the company's signed webhook: the rule runs before it is signed)",
  "cloud/src/app.ts": "message (the platform owner's topic: which company, never what it wrote)",
  "cloud/src/pilotEnd.ts": "message (the same topic)",
  "cloud/src/mailOut.ts": "message",
  "cloud/src/copiesElsewhere.ts": "a number of open tasks and fixed words, to the platform owner's topic; no company, no name",
  "cloud/src/alarmPush.ts": "fixed sentences, no word of anybody's (WORDS)",
  "cloud/src/headless/push.ts": "a number of waiting payments and fixed words, encrypted for the device (pushPayload)",
  "cloud/src/logShip.ts": "the platform's own security log to the log store its owner set (src/ops/logShip.ts sends it): events as recorded, with the rule not run on them",
  "cloud/src/evidenceSink.ts": "the company's own evidence store: records that a receiver checks by their signature, so they leave exactly as recorded",
  "cloud/src/ask/model.ts": "a model's prompt: src/lib/modelMinimise.ts MODEL_CALL_SITES",
  "cloud/src/books/xero.ts": "the company's own bills into its own bookkeeping: the supplier's account is part of the bill",
  "cloud/src/oidc.ts": "a sign-in's code to the provider that gave it; no company data",
  "cloud/src/mailRoute.ts": "a mail address of Purser's to Cloudflare; no company data",
  "cloud/src/try/turnstile.ts": "a visitor's bot check to Cloudflare; no company data",
  // The website's own Worker (26 Dec 2026). It holds no company's books; what it sends is this.
  "worker/src/index.ts": "hands the website's desks the request itself: checks of its own pages and status, its own security log to the store its owner set, and Cloudflare's public keys; no company's books are in this Worker",
  "worker/src/webBotAuth.ts": "signs requests to Purser's own addresses with the website's key; it adds a signature and no words",
  "worker/src/pilotMail.ts": "to the platform owner that a pilot request came (its reference and a link, no name), and a fixed confirmation to who asked",
  "worker/src/pilotSignin.ts": "a sign-in's code to the provider that gave it; no company data",
  "worker/src/webPush.ts": "a push to a phone that asked for it, encrypted for that device: which payment waits, never an account",
  "worker/src/awxGateway.ts": "Airwallex's sandbox only, test money: the reads its caller names",
  "worker/src/awxRead.ts": "Airwallex's sandbox only, test money: reads",
  "worker/src/awxCards.ts": "Airwallex's sandbox only, test money: a card action the company's owner signed",
  "worker/src/awxPayout.ts": "Airwallex's sandbox only, test money: a payout whose signed terms were checked first; the payee's account is part of it",
  "worker/src/fxQuote.ts": "Airwallex's sandbox only, test money: two currencies and an amount",
};

/**
 * The export columns the rule rewrites (table -> columns): free text that no hash, chain or book record covers. Not the
 * audit rows, the ledger entries, the documents, a body beside its SHA-256 or anything else a restore re-checks: those
 * leave exactly as stored, or a later backup would not restore.
 */
export const EXPORT_DLP_COLUMNS: Readonly<Record<string, readonly string[]>> = { security_events: ["detail_json"] };

/** One exported row: the rule on EXPORT_DLP_COLUMNS' columns of its table, every other column as it is. */
export function dlpExportRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const cols = EXPORT_DLP_COLUMNS[table];
  if (!cols) return row;
  const out = { ...row };
  for (const c of cols) if (typeof out[c] === "string") out[c] = dlpText("export", out[c] as string);
  return out;
}

/** One thing an export carries as recorded that the rule would have taken out elsewhere: where, what kind, in how many rows. Never the value. */
export interface DlpFinding { table: string; column: string; kind: "card" | "credential"; rows: number }
/**
 * What an export still holds of cards and credentials in the columns that must leave as recorded (a supplier's memo in a
 * chained audit row, an invoice's own words): counted over its rows, so the owner who takes the file is told. `counts` is
 * kept over all rows of all tables; dlpFindings lists it.
 */
export function dlpCount(counts: Map<string, DlpFinding>, table: string, row: Record<string, unknown>): void {
  for (const [column, v] of Object.entries(row)) {
    if (typeof v !== "string" || v.length < 15 || /(?:_sha256|_hash|^hash|^id)$/.test(column)) continue;
    for (const kind of ["card", "credential"] as const) {
      if ((kind === "card" ? withoutSchemeCards(v) : withoutSecretForms(v)) === v) continue;
      const key = `${table}.${column}.${kind}`, was = counts.get(key);
      counts.set(key, { table, column, kind, rows: (was?.rows ?? 0) + 1 });
    }
  }
}
export const dlpFindings = (counts: ReadonlyMap<string, DlpFinding>): DlpFinding[] => [...counts.values()];
