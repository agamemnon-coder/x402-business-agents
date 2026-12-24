// What a leak could reach at one company, as numbers only (cloud/src/breach/affected.ts counts it): kinds of data, how
// many people and suppliers, the period, whether it was encrypted. Never a name, an address or an account number. What
// could not be counted is null here and "unknown" on every page and paper, never 0.
import { z } from "zod";
import type { Kind } from "./cases.js";
import type { Words } from "./law.js";

export const GROUPS = ["people", "suppliers", "accounts", "invoices", "payments", "files", "mail", "ledger"] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_WORDS: Record<Group, Words> = {
  people: { en: "People with a login: name, e-mail address, role", nl: "Mensen met een login: naam, e-mailadres, rol" },
  suppliers: { en: "Suppliers: name", nl: "Leveranciers: naam" },
  accounts: { en: "Suppliers with an account number", nl: "Leveranciers met een rekeningnummer" },
  invoices: { en: "Invoices: number, date, amount, supplier", nl: "Facturen: nummer, datum, bedrag, leverancier" },
  payments: { en: "Payments: amount, date, payee", nl: "Betalingen: bedrag, datum, ontvanger" },
  files: { en: "Invoice files as they were received", nl: "Factuurbestanden zoals ze binnenkwamen" },
  mail: { en: "E-mails with invoices", nl: "E-mails met facturen" },
  ledger: { en: "Bookkeeping entries", nl: "Boekingen" },
};

export const UNKNOWNS = ["since", "engine_not_counted", "names_inside_files", "log_partial", "log_year", "files_not_counted", "key_country", "whether_read", "own_data_not_counted"] as const;
export type Unknown = (typeof UNKNOWNS)[number];
export const UNKNOWN_WORDS: Record<Unknown, Words> = {
  since: { en: "When it started. All data held then is counted.", nl: "Wanneer het begon. Alle gegevens van toen zijn meegeteld." },
  engine_not_counted: { en: "What the payment part of Purser holds: it did not answer the count.", nl: "Wat het betaaldeel van Purser heeft: dat gaf geen antwoord bij het tellen." },
  names_inside_files: { en: "How many people are named inside the invoice files and e-mails. Code did not read them for this.", nl: "Hoeveel mensen in de factuurbestanden en e-mails staan. Die zijn hiervoor niet gelezen." },
  log_partial: { en: "The exact number of reads: the log keeps at most 30 of a kind per network per minute, so more may have happened.", nl: "Het precieze aantal keren lezen: het log bewaart per netwerk hooguit 30 van een soort per minuut. Het kunnen er meer zijn." },
  log_year: { en: "Reads of more than a year ago: the log is kept one year.", nl: "Lezen van meer dan een jaar geleden: het log blijft een jaar bewaard." },
  files_not_counted: { en: "How many older files are not encrypted yet: not all were counted.", nl: "Hoeveel oudere bestanden nog niet zijn versleuteld: nog niet alles is geteld." },
  key_country: { en: "From which country a key was used: the log did not keep that for every use.", nl: "Vanuit welk land een sleutel is gebruikt: het log bewaarde dat niet altijd." },
  whether_read: { en: "Whether someone really read or copied the data.", nl: "Of iemand de gegevens echt heeft gelezen of gekopieerd." },
  own_data_not_counted: { en: "How many people are in Purser's own data (site, pilot requests, log). Count them by hand.", nl: "Hoeveel mensen er in Pursers eigen gegevens staan (site, pilotaanvragen, log). Tel die met de hand." },
};

const count = z.number().int().min(0).nullable();
export const ImpactShape = z.object({
  format: z.literal("purser.breach-impact/v1"),
  /** Counted at; the period looked at in the log: from (null: unknown) to. */
  at: z.string(), from: z.string().nullable(), to: z.string(),
  groups: z.record(z.enum(GROUPS), count),
  /** Invoices received in the period, and the first and last day of all invoices held. */
  invoices_in_period: count, oldest: z.string().nullable(), newest: z.string().nullable(),
  encryption: z.object({
    /** Files: every one encrypted, some, none, or not known. */
    files: z.enum(["all", "some", "none", "no_files", "unknown"]), plain: count,
    /** The key they are encrypted with: Purser's platform key or the customer's own; its versions, never the key. */
    key: z.enum(["purser", "customer"]).nullable(), key_versions: z.array(z.string().max(80)).max(20),
    /** Names, amounts and dates in the database: no encryption of their own beyond Cloudflare's disks. */
    rows: z.literal("disk_only"),
  }).strict(),
  log: z.object({ reads: count, exports: count, sign_ins: count, networks: count, countries: z.array(z.string().length(2)).max(40) }).strict(),
  /** What was added at the company in the period and may be a way back in: keys still live, people, passkeys, invitations
   *  still open, and addresses that get its events. Whoever had a session could have made them; so could a colleague. */
  left_behind: z.object({ keys: count, people: count, passkeys: count, invitations: count, addresses: count }).strict(),
  unknown: z.array(z.enum(UNKNOWNS)),
}).strict();
export type Impact = z.infer<typeof ImpactShape>;

/**
 * Whether encryption keeps the data from whoever has it. A session, a key or an account opens files for its holder, so
 * there it helps nothing; a stolen copy of the store is unreadable without the key, which is only so while the key is
 * known to be safe. Never "yes" by code alone.
 */
export const encryptionHelps = (kind: Kind): "no" | "if_key_safe" => (kind === "supplier" || kind === "unknown" ? "if_key_safe" : "no");
