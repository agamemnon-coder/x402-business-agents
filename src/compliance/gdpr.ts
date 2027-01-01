// The GDPR record of processing activities (26 Nov; Art. 30): each processing activity Purser performs, with its
// purpose, legal basis, data subjects, data, recipients, transfers, retention and security. Its tables come from the
// inventory of docs/security/data-classification.md: test/compliance-gdpr.test.ts holds every Secret and Restricted row
// of that inventory to exactly one activity, and each activity's recipients to the providers of the third-party
// register (docs/compliance/third-parties.json), whose locations give the transfers. docs/compliance/gdpr.md shows the
// record between its markers (npm run compliance:controls writes it).

import { readFileSync } from "node:fs";
import { chapterV, loadRegister, type ChapterV, type Provider, type Register } from "./thirdParties.js";
import { PILOT_BASIS, PILOT_INVOICE_KEEP_DAYS, PILOT_PURPOSE, PILOT_RETENTION_WORDS } from "../business/pilotRequest.js";

export const CLASSIFICATION = "docs/security/data-classification.md";

/** One row of the classification inventory: its tables, its level and its personal, financial or credential columns. */
export interface InventoryRow { tables: string[]; level: string; columns: string[] }

export function inventory(md = readFileSync(CLASSIFICATION, "utf8")): InventoryRow[] {
  const at = md.indexOf("## Inventory");
  return md.slice(at).split("\n").filter((l) => /^\| `/.test(l)).map((l) => {
    const cells = l.split("|").map((c) => c.trim());
    const ticks = (c: string) => [...c.matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1]!);
    return { tables: ticks(cells[1]!), level: cells[2]!, columns: ticks(cells[3]!) };
  });
}

export interface Activity {
  id: string;
  /**
   * Who decides (30 Nov, compliance review items 1 and 2): "customer", the company that uses Purser (the controller;
   * Purser Cloud's operator its processor, Art. 30(2)), or "purser", Purser itself as controller (Art. 30(1), Art. 13).
   */
  controller: "customer" | "purser";
  name: string;
  purpose: string;
  basis: string;
  /** For an activity on Art. 6(1)(f): the legitimate interests, named (Art. 13(1)(d)); weighed in docs/compliance/legitimate-interest.md. */
  interests?: string;
  subjects: string;
  data: string;
  /** Inventory rows, by their first table. */
  rows: string[];
  /** Provider ids of the third-party register that receive this data. */
  recipients: string[];
  /**
   * Where the data comes from when not only from the person (Art. 14(2)(f)), for an activity Purser controls (21 Dec
   * 2026): the pilot form's sign-in, where the provider the person chose sends their name and e-mail address.
   */
  sources?: string;
  retention: string;
}

// 30 Nov (compliance review item 4): a departed company's books are no longer kept seven years on Purser's own
// authority. The default is export, then deletion 30 days later; the seven years only when the company instructs it.
const BOOKS = "the books: while the company uses Purser; when it leaves, deleted 30 days after its export, or archived to 31 December of the seventh year when the company instructs it ([retention](retention.md), [Cloud](../privacy/retention.md))";

export const ACTIVITIES: readonly Activity[] = [
  {
    id: "R1", controller: "customer", name: "Accounts and sign-in to Purser Cloud", purpose: "Let the company's people sign in, with roles, and keep their access safe",
    basis: "Art. 6(1)(b) contract with the company; (f) security", interests: "Keeping the company's account safe: spotting a stolen session or a sign-in from an unusual network", subjects: "The company's staff (owners, CFO, accountants, viewers)",
    data: "Name, e-mail, role, passkeys' public keys, sessions, linked sign-in accounts (subject, e-mail), network (cut)",
    // tenant_keys (4 Dec): which customer-held key protects the company's secrets (BYOK/HYOK; no key material).
    // tenant_deks (10 Dec): the company's own data keys, kept only wrapped by Purser's key (P04-003; cloud/src/tenantDek.ts).
    // sync_channel_keys (4 Dec): the runner's public keys pinned to a sync API key (cloud/src/syncChannel.ts).
    // pending_changes (5 Dec): a person, key, invite or erasure an API key proposed, until an owner confirms or refuses it.
    // people_access (12 Dec): whether a person was deactivated, by whom and when, and their last sign-in (cloud/src/people.ts).
    // sealed_files (22 Dec): the keys of the company's files, kept only wrapped (cloud/src/sealedFiles.ts); its row names the engine's too.
    // cfo_old_passkeys (26 Dec): the public half of a CFO's passkey an owner removed, so the CFO can still say no (cloud/src/cfoStop.ts).
    rows: ["users", "identity_links", "api_keys", "tenant_keys", "tenant_deks", "sealed_files", "sync_channel_keys", "pending_changes", "platform_admin_passkeys", "admin_keys_seen", "people_access", "cfo_old_passkeys", "sign_in_places", "key_renewals"], recipients: ["cloudflare", "google", "microsoft", "github", "apple"],
    retention: "while the person has access; erased or pseudonymised at once on erasure or offboarding ([Cloud](../privacy/retention.md))",
  },
  {
    id: "R2", controller: "customer", name: "Payment approvals", purpose: "Let the CFO and a second person approve the exact terms of a payment with a passkey, and keep the proof; let a colleague in a call prove with theirs that it is them",
    basis: "Art. 6(1)(c) bookkeeping and (f) the company's interest in proving who approved", interests: "The company's interest in proving, to its auditor and in a dispute, who approved which exact payment terms, and in being protected against somebody who poses as a colleague", subjects: "Approvers (CFO, second approver); who asks a colleague for their key, and who is asked",
    data: "A label per passkey, its public key, each signature over a terms hash, the approver's name on the approval; of a question asked with Ask for the key: who asked whom and when, an amount if one was named, and how it ended",
    // 4 Dec: the post-quantum legs' wrapped seeds and the approval channel, the second channel's devices and its
    // confirmations, the approver-key log and the rotation of approval keys.
    // key_checks (1 Jan 2027): a colleague asked in a call whether it is really them, and what their passkey signed (cloud/src/askKey.ts).
    rows: ["passkeys", "pq_channels", "pq_leg_wraps", "second_channel_devices", "second_channel_challenges", "keylog_entries", "approval_log_entries", "rotation_keys", "pq_leg_recoveries", "notary_reenrolments", "engine_refused_open", "awx_proof_keys", "engine_passkey_vouches", "approval_browsers", "key_checks"], recipients: ["cloudflare"], retention: `${BOOKS}; a question asked with Ask for the key 30 days`,
  },
  {
    id: "R3", controller: "customer", name: "Accounts payable and bookkeeping", purpose: "Read supplier invoices, check them, pay them and keep the books",
    basis: "Art. 6(1)(b) contracts with suppliers; (c) bookkeeping (Art. 2:10 BW, Art. 52 AWR)", subjects: "Suppliers who are natural persons (sole traders), the suppliers' contacts",
    data: "Names, addresses, bank details (IBAN, BIC; on the runner the last four and a hash where the full number is not needed; in the audit log, which goes to Purser Cloud, an account's last four only), invoices, documents and the e-mails they came in (an inbox sender named in the audit log by the domain only)",
    // 30 Nov (the merge): the AP clerk's work on held invoices, the ERP's approved bills, the money routes' replays.
    // 4 Dec: a changed payee's cooling-off and the shared fraud-intelligence checks of a payment.
    // 12 Dec (the pilot for a real company's records): the company's own supplier list (names, country, an account's last
    // four and hash, never the full IBAN; the importing person's internal id) and what it did with each invoice in its own
    // process (marks and its payments file: invoice numbers, amounts, the day paid; who marked it, an internal id).
    // 22 Dec: the company's own accounts and codes, and each change of a booking: who, when, why, before and after.
    // 21 Dec: two invoices that look like copies of each other: their ids, who released the pair and that person's note.
    // 22 Dec: what a person corrected in an invoice's reading, by the name they sign in with (src/ap/correct.ts).
    // 24 Dec: rows a sync key wrote into a company's books, taken out by the platform and set aside.
    // 24 Dec: a bill already paid another way: who said so (an internal id), and why it was opened again.
    // 31 Dec: that a supplier was asked for a better invoice: who (an internal id), when and about what; no text of the mail.
    rows: ["invoices", "books_set_aside", "pilot_program", "documents", "do_sealed_docs", "ap_invoices", "ap_finder_facts", "account_token_key", "finder_answers", "ap_corrections", "ap_file_quarantine", "beneficiaries", "account_marks", "erp_sync", "books_connections", "oauth_revocations", "invoice_work", "supplier_questions", "erp_master_bills", "idempotency_keys", "payee_cooling", "fraud_intel_checks", "supplier_contacts", "callback_restarts", "bill_calls", "bill_call_withdrawals", "anomaly_models", "purchase_orders", "recon_exceptions", "supplier_list", "shadow_marks", "a2a_tasks", "engine_events", "a2a_corrections", "ap_clone_holds", "ap_booking_changes", "month_end_answers", "month_end_waiting", "ap_paid_elsewhere"],
    recipients: ["anthropic", "airwallex", "cloudflare", "t0", "moneybird", "xero", "intuit", "exact", "odoo", "microsoft", "google"],
    retention: BOOKS,
  },
  {
    id: "R4", controller: "customer", name: "Agent payments, cards and refunds", purpose: "Let the agents pay within the CFO's limits, on cards, on chain and by transfer, and refund customers",
    basis: "Art. 6(1)(b) contracts; (c) bookkeeping", subjects: "Customers who are refunded, payees, the agents' cardholders (placeholders in the sandbox)",
    data: "Amounts, payees, wallet addresses (public testnet), card transactions (merchant, last four), refund recipients; v1.7.0: a bank file's names and IBANs, an open-banking initiation's redirect, a held MCP call's arguments",
    // 4 Dec: the agents' payment mandates (src/ap2/: issuer keys, attestations, each payment's mandate chain).
    // 12 Dec: agent passports (the CFO's limits for an agent, the CFO's name and passkey id), Purser's spend counter for
    // them and the asks over a passport (the payee as the agent wrote it, amounts, who decided).
    rows: ["headless_asks", "proposals", "cards", "sales", "metal_accounts", "agent_tokens", "task_tokens", "principals", "bank_files", "bank_statements", "bank_statement_clears", "pis_payments", "mcp_firewall_calls", "mcp_firewall_reviews", "ap2_issuer_keys", "bank_key_manifests", "agent_passports", "agent_spend_nonces", "agent_spend_asks", "agent_delegations", "awx_proof_calls", "awx_proof_moves"],
    recipients: ["airwallex", "visa-airi", "alta", "cloudflare"], retention: BOOKS,
  },
  {
    id: "R5", controller: "customer", name: "Disputes and the agents' work", purpose: "Handle customer disputes and keep what the agents said and did",
    basis: "Art. 6(1)(b) contract; (f) investigating a disputed payment", interests: "The company's interest in resolving a disputed payment and in being able to show what its agents did and why", subjects: "Customers in a dispute, suppliers quoted in a message",
    data: "Claims and evidence, agents' messages (may quote invoice data), the relay's inbox and webhook bodies, the owners' monthly report",
    // 30 Nov (the merge): the company's own evidence sink, where the record of what its agents did is copied.
    // 2 Dec: an agent's own words and a person's message from new audit rows, sealed beside the chain, erasable.
    // 4 Dec: the record of each AI step on an invoice (ai_provenance).
    // 22 Dec: the monthly report kept for the owners (payees, amounts, who signed; cloud/src/monthlyDigest.ts). Its e-mail
    // carries counts and totals only, no name.
    rows: ["disputes", "agent_messages", "inbox", "do_state", "authority_maps", "compliance_summaries", "monthly_digests", "evidence_sinks", "audit_blob_keys", "ai_provenance"], recipients: ["anthropic", "cloudflare", "airwallex"],
    retention: "disputes with the books; the agents' messages a year ([retention](retention.md)); the words in audit rows, sealed beside the chain, until erased ([crypto-shredding](../privacy/crypto-shredding.md))",
  },
  {
    id: "R6", controller: "purser", name: "Security monitoring", purpose: "Detect and slow attacks, and keep the security log",
    basis: "Art. 6(1)(f) security of the service (Recital 49)", interests: "Keeping Purser and the companies' books safe from attacks and abuse, and being able to investigate an incident afterwards (Recital 49: network and information security)", subjects: "Users and visitors",
    // 25 Dec: how each person, key and agent normally acts, as counts of days (src/guard/behaviour.ts).
    data: "Network address (cut to its network where kept), route, outcome, user agent; how a person normally acts, as counts only (hours, country, kinds of act, class of the highest amount)",
    rows: ["security_log", "hits", "guard_actions", "key_uses"], recipients: ["cloudflare"], retention: "the platform's security log a year; how often each key was used 400 days, an approval key's last use until the company's purge; rate windows a day; the counts of how a person normally acts over 56 days, made anew daily ([Cloud](../privacy/retention.md))",
  },
  {
    id: "R7", controller: "customer", name: "Approval alerts", purpose: "Tell the approver a payment waits, with a link and nothing that approves",
    basis: "Art. 6(1)(b) contract (an alert the company switched on)", subjects: "The people the company names as alert targets",
    data: "Phone number, e-mail address, chat webhook; the alert's message (amount, payee, link)",
    rows: ["alert_targets", "chat_hooks", "headless_channel_links"], recipients: ["resend", "twilio", "slack", "ntfy", "microsoft", "cloudflare"],
    retention: "until an owner removes them, sealed at rest in Purser Cloud; deleted at offboarding, and an e-mail target that is an erased person's own address on erasure ([Cloud](../privacy/retention.md))",
  },
  {
    id: "R8", controller: "purser", name: "The hands-on demo", purpose: "Run the public demo with made-up companies and limit its abuse",
    basis: "Art. 6(1)(f) running and protecting a public demo", interests: "Letting anyone try Purser without an account, while keeping one visitor from exhausting the demo or abusing it", subjects: "Visitors of the demo",
    data: "A salted hash of the visitor's address for the day, a visitor token's hash, optional feedback (up to 200 characters), a one-time second-approver invite's hashes (10 minutes); for the trial (the pilot in 5 minutes, since 21 Dec 2026) also the invoices the visitor uploads and what Purser read of them, a keyed hash of the signed-in account's id at its provider (never the e-mail), the company name typed and the terms version accepted, read by Claude unless the visitor chose the reader without AI",
    rows: ["try_companies", "try_second_invites", "pilot_five"], recipients: ["cloudflare", "anthropic"], retention: "the demo companies 24 hours; a trial 7 days, its report link with it, or at once on delete (a rate counter a day, D1 Time Travel up to 30 days, and a sealed off-site copy once that job is switched on, which no code of Purser deletes); the day's salt a day; feedback 180 days ([Cloud](../privacy/retention.md))",
  },
  {
    id: "R9", controller: "customer", name: "Accounts receivable", purpose: "Send the company's invoices, match the payments that come in, and remind customers who have not paid",
    basis: "Art. 6(1)(b) contracts with customers; (c) bookkeeping", subjects: "Customers who are natural persons (sole traders), the customers' contacts",
    data: "Customers' names and contact e-mail, payers' names and payment references (these on the runner only: Purser Cloud receives invoice numbers and amounts, and a reference to review without the names, accounts and e-mail addresses in it), invoice amounts, payments received and how they were matched, reminders sent",
    rows: ["ar_invoices", "money_loops"], recipients: ["airwallex", "cloudflare"], retention: BOOKS,
  },
  {
    // 30 Nov (the owner): /business's form posts to the site's Worker (worker/src/pilotDesk.ts); src/business/pilotRequest.ts
    // holds the purpose, the basis and the period, which /privacy and the privacy docs say too.
    id: "R10", controller: "purser", name: "Pilot requests", purpose: `${PILOT_PURPOSE} sent from /business`,
    basis: PILOT_BASIS, subjects: "People who ask for a pilot for their company",
    // 10 Dec (the owner): only the name and the work e-mail address, and one notice of each to the owner's own channel.
    // 15 Dec (the owner): a phone number, where the person is based and a comment, each optional; and the owner's e-mail.
    // 21 Dec 2026 (GDPR review): the sample invoice (15 Dec) and the sign-in's profile (20 Dec) named; the owner's
    // notice channels (worker/src/pilotDesk.ts pilotMessengers) are recipients when set. No model reads a request: the
    // Workers AI guess of 15 Dec was removed the same day with its table (test/pilot-no-ai.test.ts).
    data: "Name and work e-mail address, the time it came in, and a phone number, where the person is based, a comment and a sample invoice (one PDF, up to 2 MB, which may show a supplier's and the company's details) when given; when the person signs in to fill in the form, the name of the provider (GitHub, Google or Microsoft), never a token, and the account's name and verified e-mail address the provider sends, which fill in the form and send the request at once; for ten minutes a key per request against duplicates and the network address against abuse (R6), and for one day a key in place of the address, and of its IPv6 /48, for each stored request; only its reference and a link to the owner's own address by e-mail through Cloudflare and to each other channel the owner set (ntfy, Telegram, WhatsApp through CallMeBot, Discord); a confirmation e-mail to the person; no AI model reads a request",
    rows: ["pilot_requests"], recipients: ["cloudflare", "ntfy", "telegram", "callmebot", "discord"],
    sources: "The person, through the form; or, when they choose to sign in to fill it in, GitHub, Google or Microsoft (the provider they pick), which sends the account's name and verified e-mail address (GitHub: the primary verified address); nothing else of the account is read",
    retention: `${PILOT_RETENTION_WORDS}, then deleted by the hourly job; a sample invoice ${PILOT_INVOICE_KEEP_DAYS} days at most; erased sooner on request ([inventory](../privacy/data-inventory.md#pilot-requests-the-sites-worker))`,
  },
  {
    // 30 Nov (compliance review): the public demo's Ask Purser (cloud/src/ask/) sends the visitor's question, and a file
    // they attach (cloud/src/ask/attach.ts), to Claude with ENGINE_CLAUDE on (cloud/wrangler.try.jsonc); the page says so
    // under its input. Purser keeps neither; no table holds them.
    id: "R11", controller: "purser", name: "Ask Purser on the public demo", purpose: "Answer a visitor's question about Purser and the demo company, from the docs and the demo's records",
    basis: "Art. 6(1)(f) running a public demo a visitor asks", interests: "Answering the question the visitor chose to ask about Purser, with a model that can read the docs and the demo records", subjects: "Visitors of the public demo who ask a question",
    data: "The question's text and any file the visitor attaches (a PDF, CSV, text or picture, up to 5 MB); the visitor is told not to upload real personal data or real invoices",
    rows: [], recipients: ["cloudflare", "anthropic"],
    retention: "not stored by Purser (the file only in the request that asks); Anthropic deletes API inputs and outputs within 30 days, except content its safety systems flag (up to 2 years) or what the law requires",
  },
  {
    // 30 Nov (compliance review item 1): the public site itself; the pages set no cookie (test/privacy-page.test.ts). 27 Dec 2026: no script of another
    // company on any page (src/lib/pageAsMade.ts); the site counts two pages itself, by name and day.
    id: "R12", controller: "purser", name: "Serving the public website", purpose: "Serve the site's pages, keep the request logs needed to run and fix it, and count how often two pages are opened",
    basis: "Art. 6(1)(f) running the website", interests: "Delivering the pages a visitor asks for, finding faults and abuse in the logs of those requests, and knowing how many people read the public pages", subjects: "Visitors of the website",
    // 21 Dec 2026 (GDPR review): every Worker's Cloudflare invocation logs are off (worker/wrangler.jsonc, as Purser
    // Cloud's since 30 Nov): no full URL, header or request.cf location of a visitor is logged; the site Worker's own
    // request line (worker/src/requestLine.ts) holds the method, the path, the status and the time.
    data: "One log line per request: the method, the path without its query, the status and the time taken (Cloudflare's invocation logs, which held the full URL, the headers and the visitor's approximate location, are off in every Worker's configuration since 21 December 2026, in effect from each Worker's next deploy); a daily count of how often Home and the trial's page are opened, by the page's name and the day; Cloudflare sees the network address each request comes from, as whoever serves a page does; no cookie, no browser storage, no advertising or cross-site tracking",
    rows: [], recipients: ["cloudflare"],
    retention: "Workers Logs at most 7 days (Cloudflare's documented maximum, read 21 December 2026; the plan's own period to be confirmed by the owner); the daily counts hold nothing of a person ([inventory](../privacy/data-inventory.md#purser-cloud-logs))",
  },
  {
    // 30 Nov (compliance review item 1): a question or a data-subject request sent to the contact /privacy publishes.
    // 21 Dec 2026: that contact is privacy@purseragent.com, routed by Cloudflare Email Routing to the owner's mailbox
    // (Microsoft Outlook.com). No period was set before; the one below is a proposal.
    id: "R13", controller: "purser", name: "Privacy questions and data-subject requests", purpose: "Answer a person's question or request about their data, and show it was answered",
    basis: "Art. 6(1)(c) answering a request under Arts. 12 to 22", subjects: "People who write to the privacy contact",
    data: "The sender's e-mail address and name, the message, how their identity was checked (against what Purser already holds, never an ID document) and what was done about it",
    rows: [], recipients: ["cloudflare", "microsoft"],
    retention: "proposed: until answered and a year after, to show it was answered (the owner to confirm); the log of requests in docs/privacy/data-subject-requests.md holds no more than the date, the right asked, the answer and its date",
  },
  {
    // 11 Dec (X-591-074): a pilot user's feedback button in Purser Cloud (POST /v1/feedback).
    id: "R14", controller: "purser", name: "Pilot feedback and figures", purpose: "Improve Purser during a company's pilot from what its users tell us and from a count of the steps their company took (cloud/src/pilotKpis.ts: how many, when, on how many days; no supplier, amount or person), and answer their notes, and them when they ask to go on or to talk",
    basis: "Art. 6(1)(f) improving the service during a pilot", interests: "Learning, during a company's pilot, what works and what does not, from what its users choose to tell us",
    subjects: "Users of a pilot company",
    data: "The text the user wrote (at most 2,000 characters), who sent it (an internal id) and when; what Purser answered under it; at the end of the pilot, if they ask to go on or to talk: the e-mail address or phone number they give, a time that suits and a question, and their answers to three questions; for a note that waits for an answer: the address they sign in with",
    rows: ["pilot_feedback", "note_answers", "pilot_next", "pilot_answers"], recipients: ["cloudflare"],
    retention: "Kept until the company is purged; how to reach them is deleted when the company leaves or the person is erased (a request nobody answered before Purser closed the company: with its data, 30 days later); read only by the platform operator",
  },
  {
    // 11 Dec (P15-017): a legal hold on a company's records (POST /v1/admin/tenants/{id}/legal-hold).
    id: "R15", controller: "purser", name: "Legal holds", purpose: "Keep a company's records, and the personal data in them, while a court, a regulator or an auditor requires it",
    basis: "Art. 6(1)(c) a legal obligation to keep the records", subjects: "People whose data is in the held company's records",
    data: "Which company is held, the reason (the order or request, never personal data), who set it and when; the held records themselves stay where they are",
    rows: ["legal_holds"], recipients: ["cloudflare"],
    retention: "Until the hold is released; then the company's ordinary retention applies again",
  },
  {
    // 21 Dec 2026 (GDPR review): the security contact (security@purseragent.com in security.txt, routed by Cloudflare
    // Email Routing to the owner's mailbox) and GitHub's private vulnerability reports (SECURITY.md).
    id: "R16", controller: "purser", name: "Security reports", purpose: "Receive, check and fix the vulnerabilities people report, and tell them what was done",
    basis: "Art. 6(1)(f) security of the service (Recital 49)", interests: "Hearing about a weakness from the person who found it, fixing it, and crediting or answering them, so that Purser and the companies' books stay safe",
    subjects: "People who report a vulnerability",
    data: "The reporter's e-mail address or GitHub account, the name they give, the report and what was done about it",
    rows: [], recipients: ["cloudflare", "microsoft", "github"],
    retention: "proposed: while the report is open and a year after it is closed, then only the advisory as published (the owner to confirm)",
  },
  {
    // 21 Dec 2026 (pilot KYB-lite, docs/pilot/kyb.md): the platform owner's business identity check of a company before
    // it becomes a pilot, with the sanctions screening of the company and its signatory (cloud/src/pilotKyb.ts).
    id: "R17", controller: "purser", name: "Pilot customer checks and agreements", purpose: "Check who a company is, who signs for it and that neither is on the official sanctions list, before it becomes a pilot; and record which agreement it signed, or that an owner of it ticked that Purser and Claude may read the invoices it uploads, before its own invoices are taken in",
    basis: "Art. 6(1)(b) steps before the pilot agreement the company asked for, and that agreement (the identity check, the record of who signed); Art. 6(1)(c) the EU sanctions regulations, which bind everyone in the EU (the screening)",
    subjects: "The person who signs for a company that asks for a pilot, the person it names to call about a data leak, the person who read a subprocessor's agreement for Purser, and anyone the sanctions list names in a hit",
    data: "The company's name, registration number as given and country, the signatory's name and only the domain of their e-mail address (never the address) and whether it matched the company's, the screening (result, list version and SHA-256, the listed names and ids of any hit), the owner's words for a potential hit or a domain mismatch, who confirmed it and when; screened on the owner's machine against the committed list, so no name is sent to any list's publisher; of the signed agreement, its version, the day and the name and role of who signed (never the signed file); of the tick, who gave it, when, the language, the version and hash of its text and when it was withdrawn; the name, e-mail address and phone number of whom to call at the company when its data may have leaked; and of Purser's own agreement with each subprocessor, who read it for Purser",
    rows: ["pilot_kyb", "pilot_agreement", "own_read_consents", "pilot_leak_contacts", "subprocessor_agreements"], recipients: ["cloudflare"],
    retention: "Until 31 December of the seventh year after the check, or after the agreement was recorded (and as long as the company is open), then deleted by the daily job; whom to call about a leak and the tick as long as Purser holds the company's data; Purser's own agreements as long as Purser Cloud runs ([retention](../privacy/retention.md))",
  },
  {
    // 21 Dec 2026 (the owner: agents for lead generation): the Growth desk behind /inbox (worker/src/growthDesk.ts), under
    // the outreach rules of docs/compliance/marketing-outreach.md. It drafts; the owner sends by hand.
    id: "R18", controller: "purser", name: "Writing to companies", purpose: "Find out whether a pilot may fit a company, write to it about that by hand, and remember who asked not to be written to",
    basis: "Art. 6(1)(f) offering a business product to companies it may fit", interests: "Telling a company that is likely to have the problem Purser solves that a free test exists, with one personal message and at most two follow-ups",
    subjects: "People reached at a company's published contact address, and people who invited contact",
    data: "The company's name and website, facts read on its own page with their passage, the one address the owner typed in and where it was found, the legal form, the messages sent and their dates; with the desk's agents switched on, the words of that page (e-mail addresses, phone numbers and account numbers taken out) and the company's name are read by Claude; an answer is read once by code for a request to stop and not kept, unless the owner chooses to keep that message, sealed; in the owner's record of a company its people (name, role, address and where it was found), one-line notes of calls and answers, files and the next step; after a stop only the SHA-256 of the address and of the company's domain, and the day",
    rows: ["growth_leads", "crm_companies", "crm_links"], recipients: ["cloudflare", "anthropic"],
    sources: "The company's own website, its listing in the Dutch trade register (KvK), LinkedIn as the owner read it by hand, or the person's own invitation; each first message says which",
    retention: "90 days when nothing was sent, 12 months after the last message or answer, and while a pilot or contract runs, erased at once on a stop or on request; the do-not-contact hashes as long as Purser writes to companies ([inventory](../privacy/data-inventory.md#the-growth-desk-the-sites-worker))",
  },
  {
    // 24 Dec 2026 (cloud/src/breach/): the register the GDPR asks of whoever holds data, and what a touched company was told.
    id: "R19", controller: "purser", name: "Register of data breaches", purpose: "Write down every possible data leak, what was decided and why, and tell each company whose data it touched",
    basis: "Art. 6(1)(c) legal obligation (GDPR Art. 33(2) and 33(5))", subjects: "The platform admin who decides, by the id of their key; nobody whose data leaked is named",
    data: "Which company, how many people, suppliers and invoices, times, decisions with their reasons and the admin's id; the forms refuse e-mail addresses, account numbers, phone numbers and keys",
    rows: ["breach_notices", "breach_events"], recipients: ["cloudflare"],
    retention: "The register has no end set yet (the owner to choose); what a company was told goes with that company's data",
  },
  {
    // 24 Dec 2026: Records, Incidents (cloud/src/incidents.ts). The company decides and reports; Purser keeps its lines.
    id: "R20", controller: "customer", name: "The company's record of data breaches", purpose: "Write down each breach of personal data, count the hours to tell the authority, and keep what was decided",
    basis: "Art. 6(1)(c) the duty to document and report a breach (Art. 33(1) and 33(5))", subjects: "The people a breach is about, as far as the company writes them down; the owner or CFO who wrote the line",
    data: "What happened, what it may lead to and what was done, in the company's words (the page asks for no names and no account numbers), rough numbers, kinds of data and of people, the times, the authority's reference, an internal id of who wrote it",
    rows: ["incident_entries"], recipients: ["cloudflare"],
    retention: "while the company uses Purser: no line is changed or removed; deleted with the company ([retention](../privacy/retention.md))",
  },
  {
    // 25 Dec 2026: apart from R7, because these services get no alert's words (cloud/src/headless/push.ts, worker/src/core.ts pushMessage).
    id: "R21", controller: "customer", name: "Push messages to a person's own browser", purpose: "Tell someone on their own phone or computer that something waits for their Face ID",
    basis: "Art. 6(1)(b) contract (a message the person switched on)", subjects: "The company's people who switched push messages on in their browser",
    data: "The push address and keys of the person's own browser; a message sealed to that browser, which the push service cannot read: that something waits, and how many or its number, never what it is or whom it is for",
    rows: ["push_subs", "headless_push_subs"], recipients: ["google", "apple", "mozilla", "microsoft", "cloudflare"],
    retention: "until the person removes it, sealed at rest in Purser Cloud; deleted when the person is erased and when the company closes ([Cloud](../privacy/retention.md))",
  },
];

/** The record's activities by who decides: the company using Purser (Purser its processor) or Purser itself. */
export const PROCESSOR_ACTIVITIES = ACTIVITIES.filter((a) => a.controller === "customer");
export const CONTROLLER_ACTIVITIES = ACTIVITIES.filter((a) => a.controller === "purser");

/**
 * Where each recipient is, from the register (30 Nov, compliance review item 5): a third country is a recipient outside
 * the EEA in a country without an adequacy decision (./thirdParties.ts chapterV), no longer "anything in the United States".
 */
export function transfers(r: Register = loadRegister()): { id: string; name: string; location: string; chapter_v: ChapterV; third_country: boolean; mechanism: string }[] {
  return r.providers.map((p) => { const c = chapterV(p); return { id: p.id, name: p.name, location: p.location, chapter_v: c, third_country: c === "third-country", mechanism: p.transfer?.mechanism ?? "none recorded" }; });
}

/** An activity's transfers in words, from its recipients' Chapter V class and the register's mechanism. */
export function activityTransfers(a: Activity, r: Register = loadRegister()): string {
  const out = a.recipients.map((id) => r.providers.find((p) => p.id === id)).filter((p): p is Provider => !!p);
  const third = out.filter((p) => chapterV(p) === "third-country");
  const unknown = out.filter((p) => chapterV(p) === "not-recorded");
  // Outside the EEA under an adequacy decision (for the United States: listed under the Data Privacy Framework on that day).
  const adequate = out.filter((p) => chapterV(p) === "adequate");
  const parts: string[] = [];
  if (third.length) parts.push(`${third.map((p) => `${p.name.split(" (")[0]} (${p.transfer?.data_country ?? "?"})`).join(", ")}: outside the EEA without adequacy; safeguard: ${third.every((p) => p.transfer?.mechanism === "none recorded") ? "none recorded yet (gap, Art. 46)" : third.map((p) => p.transfer?.mechanism).join(", ")}`);
  if (adequate.length) parts.push(`${adequate.map((p) => `${p.name.split(" (")[0]} (${p.transfer!.data_country})`).join(", ")}: outside the EEA with an adequacy decision; recorded: ${[...new Set(adequate.map((p) => p.transfer!.mechanism))].join(", ")}`);
  if (unknown.length) parts.push(`${unknown.map((p) => p.name.split(" (")[0]).join(", ")}: country not recorded yet`);
  return parts.length ? parts.join("; ") : "none: kept in the EEA";
}

// A Markdown table cell: pipes escaped, newlines folded (split/join, as in controls.ts, so no regex half-escapes).
const cell = (s: string) => s.split("|").join("\\|").split("\n").join(" ");

/** The record of processing activities and the transfers, as Markdown, for docs/compliance/gdpr.md. */
export function ropaMarkdown(r: Register = loadRegister()): string {
  const name = (id: string) => r.providers.find((p) => p.id === id)?.name ?? id;
  const inv = inventory();
  const L: string[] = ["<!-- ropa:start: generated by npm run compliance:controls from src/compliance/gdpr.ts; do not edit by hand -->", ""];
  L.push("| Id | Controller | Activity | Purpose | Legal basis | Data subjects | Personal data | Tables (data-classification.md) | Recipients | Kept |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const a of ACTIVITIES) {
    const tables = a.rows.flatMap((first) => inv.find((x) => x.tables[0] === first)?.tables ?? [first]);
    const where = tables.length ? `${tables.length} tables: ${tables.slice(0, 6).map((t) => `\`${t}\``).join(", ")}${tables.length > 6 ? ", …" : ""}` : "none: not stored";
    L.push(`| ${a.id} | ${a.controller === "purser" ? "Purser" : "the company (Purser processes)"} | **${cell(a.name)}** | ${cell(a.purpose)} | ${cell(a.basis)} | ${cell(a.subjects)} | ${cell(a.data)} | ${where} | ${cell(a.recipients.map(name).join(", "))} | ${a.retention} |`);
  }
  L.push("", "Transfers, per recipient: a transfer is a recipient outside the EEA in a country without an adequacy decision (GDPR Chapter V). Each provider's contracting entity, its country and the Data Privacy Framework check are in the [third-party register](third-parties.md#transfers-gdpr-chapter-v):", "");
  L.push("| Recipient | Location | Outside the EEA and not adequate | Transfer mechanism recorded |", "|---|---|---|---|");
  const used = new Set(ACTIVITIES.flatMap((a) => a.recipients));
  const OUT: Record<ChapterV, string> = { "third-country": "**yes**", "not-recorded": "not known: a country is not recorded", "public-chain": "public chain: everywhere its nodes run", adequate: "no: adequate", eea: "no: in the EEA" };
  for (const t of transfers(r).filter((x) => used.has(x.id))) {
    L.push(`| ${t.name} | ${cell(t.location)} | ${OUT[t.chapter_v]} | ${t.mechanism !== "none recorded" ? cell(t.mechanism) : t.third_country ? "**none** (gap: GDPR Art. 44)" : "none recorded"} |`);
  }
  L.push("", "<!-- ropa:end -->");
  return L.join("\n");
}

/** Purser itself, as controller: who it is, as /privacy says it (src/redesign/privacy.ts controllerLine), without the address (21 Dec 2026: the eenmanszaak, KvK 99470160). */
export const PURSER_CONTROLLER = "Purser, a sole proprietorship (eenmanszaak) in the Netherlands registered with the Chamber of Commerce (KvK 99470160); an eenmanszaak has no separate legal personality, so its owner is the controller in person; contact: the privacy address published on /privacy";

/**
 * Purser as controller (Art. 30(1); the facts Art. 13 asks for), for docs/compliance/gdpr.md: per activity Purser
 * decides, its purpose, basis, the legitimate interests where the basis is (f), recipients, transfers and safeguards,
 * and retention. /privacy says the same from the same rows.
 */
export function controllerRecordMarkdown(r: Register = loadRegister()): string {
  const name = (id: string) => r.providers.find((p) => p.id === id)?.name ?? id;
  const L: string[] = ["<!-- controller-record:start: generated by npm run compliance:controls from src/compliance/gdpr.ts; do not edit by hand -->", ""];
  L.push(`Controller: ${PURSER_CONTROLLER}. No data protection officer is appointed: Art. 37(1) does not require one for this processing ([the assessment](gdpr.md#data-protection-officer-art-37); Counsel: open). The supervisory authority is the Autoriteit Persoonsgegevens.`, "");
  L.push("| Id | Activity | Purpose | Legal basis | Legitimate interests (Art. 6(1)(f)) | Data subjects | Personal data | Source (Art. 14) | Recipients | Transfers and safeguards | Kept |", "|---|---|---|---|---|---|---|---|---|---|---|");
  for (const a of CONTROLLER_ACTIVITIES) {
    L.push(`| ${a.id} | **${cell(a.name)}** | ${cell(a.purpose)} | ${cell(a.basis)} | ${a.interests ? `${cell(a.interests)} ([assessment](legitimate-interest.md#${a.id.toLowerCase()}))` : "not on (f)"} | ${cell(a.subjects)} | ${cell(a.data)} | ${cell(a.sources ?? "the person")} | ${cell(a.recipients.map(name).join(", "))} | ${cell(activityTransfers(a, r))} | ${a.retention} |`);
  }
  L.push("", "<!-- controller-record:end -->");
  return L.join("\n");
}

/**
 * Purser Cloud's operator as processor (Art. 30(2)), for docs/compliance/gdpr.md: the processor, each controller it
 * processes for (none yet: no customer), the categories of processing carried out for each, the transfers and the
 * security measures. One row per customer is added when a data processing agreement is signed.
 */
export function processorRecordMarkdown(r: Register = loadRegister()): string {
  const name = (id: string) => r.providers.find((p) => p.id === id)?.name ?? id;
  const L: string[] = ["<!-- processor-record:start: generated by npm run compliance:controls from src/compliance/gdpr.ts; do not edit by hand -->", ""];
  L.push("| Art. 30(2) | Record |", "|---|---|");
  L.push(`| (a) The processor | ${PURSER_CONTROLLER}; no representative or data protection officer appointed |`);
  L.push("| (a) The controllers it processes for | **None yet: no customer, no signed data processing agreement.** Each customer is added below when its agreement ([templates/dpa.md](templates/dpa.md)) is signed |");
  L.push(`| (b) Categories of processing for each controller | ${PROCESSOR_ACTIVITIES.map((a) => `${a.id} ${a.name}`).join("; ")} |`);
  L.push(`| (c) Transfers to third countries | ${cell(PROCESSOR_ACTIVITIES.map((a) => `${a.id}: ${activityTransfers(a, r)}`).join("; "))} |`);
  L.push("| (d) Security measures (Art. 32(1)) | [templates/dpa.md, Annex II](templates/dpa.md#annex-ii-technical-and-organisational-measures); [data-classification.md](../security/data-classification.md) |", "");
  L.push("Per customer (one row each, once signed):", "");
  L.push("| Customer (controller) | Its contact | Agreement signed | Categories (from those above) | Subprocessors authorised | Transfers it instructed | Archive instruction (offboarding) |", "|---|---|---|---|---|---|---|");
  L.push("| *none yet* | | | | | | |", "");
  L.push(`Subprocessors for these categories: ${[...new Set(PROCESSOR_ACTIVITIES.flatMap((a) => a.recipients))].map(name).join(", ")} ([Annex III](templates/dpa.md#annex-iii-subprocessors)).`, "");
  L.push("<!-- processor-record:end -->");
  return L.join("\n");
}
