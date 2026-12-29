// "What is encrypted" (24 Dec 2026; the page #/encrypted under Settings, ./consoleEncrypted.ts): for one company, counted
// from its own rows when an owner asks, never a fixed claim. Of each kind of thing Purser keeps: how much is encrypted, how
// much still stands readable and what it waits for, and how much does not open. "Does not open" is tried, not assumed: the
// newest of each kind are opened here and let go; nothing of them is in the answer. What stays readable by design is said
// too (STAYS_READABLE), in the same words on the page.
//
// Every query names the company; the route is an owner's (./app.ts GET /v1/security/encrypted). It changes nothing: a value
// that does not open is reported as wherever else one is met (./sealedFields.ts reportUnopenable).
import type { LedgerSealed, SealedCount } from "../../src/db/sealedCount.js";
import { accountsCounted } from "./accountMarks.js";
import { isFixedStop } from "./headless/stopAsk.js";
import { logEvent } from "./log.js";
import { kybOf, KybRefused } from "./pilotKyb.js";
import { aadOf, SealError } from "./sealed.js";
import { openContents } from "./sealedContent.js";
import { OWN_CONTENT, SEALED_CONTENT, type ContentTable } from "./sealedContentColumns.js";
import { fieldKeyring, openFieldOrNull, papersUnderOwnKey, SEALED_FIELDS, type SealedTable } from "./sealedFields.js";
import { filesAtRest } from "./sealedFilesView.js";
import type { Blobs, Sql } from "./store.js";
import { openPlatform } from "./tenantDek.js";
import { customerKeyOf, openForTenant } from "./tenantKeys.js";

export const KINDS = ["files", "texts", "scans", "record_keys", "papers", "asks", "secrets", "check"] as const;
/**
 * What readable values wait for: `daily` the daily job encrypts them; `switch` Purser has not switched it on for this
 * company's engine; `engine` the company's engine encrypts them as it works; `never` they stand in a record that cannot be
 * rewritten, so they stay as they are; `key` this Purser Cloud has no key to encrypt with; null: nothing waits.
 */
export type WaitsFor = "daily" | "switch" | "engine" | "never" | "key" | null;
export interface EncryptedKind {
  id: (typeof KINDS)[number];
  /** Null: it could not be counted now. */
  encrypted: number | null;
  readable: number | null;
  does_not_open: number | null;
  waits_for: WaitsFor;
}
/**
 * What Purser does not encrypt itself, whatever is counted above: each kind, with the tables it stands in (`ledger_*`: every
 * table so named). Each has its words on the page (./consoleEncrypted.ts), and together they are what docs/privacy/
 * data-inventory.md marks **No** (test/encrypted-view.test.ts holds both to it).
 */
export const STAYS_READABLE = {
  books: ["invoices", "vendors", "payments", "transactions", "object_history", "ledger_*", "supplier_list", "ap_invoices", "ap_codings", "beneficiaries", "bank_statement_entries"],
  signed: ["proposals", "headless_delegations"],
  signed_accounts: ["proposals"],
  own_account: ["settings"],
  people: ["users", "identity_links"],
  contacts: ["supplier_contacts", "callback_tasks"],
  agreement: ["pilot_agreement", "own_read_consents"],
  agents: ["disputes", "dispute_decisions", "inbox", "ai_provenance", "world_events"],
  notes: ["approvals", "ap_duplicate_clearances", "ap_hold_clearances", "headless_quarantine", "legal_holds", "pilot_feedback", "note_answers"],
  file_names: ["documents", "cloud_blobs", "sealed_files", "ap_documents"],
  answers: ["idempotency_keys", "pending_changes", "pilot_five_reports"],
  test_bank: ["do_state"],
  history: ["audit_log", "audit_rows", "security_events"],
} as const;

export interface Encrypted {
  counted_at: string;
  /** Whose key encrypts, and whether it can be used now; none: this Purser Cloud has no key. */
  key: { whose: "purser" | "company"; state: "here" | "away" | "none" };
  kinds: EncryptedKind[];
  /** Fingerprints of account numbers: under a key of the company, or a plain SHA-256; null: not counted now. */
  accounts: { keyed: number; plain: number } | null;
  stays_readable: (keyof typeof STAYS_READABLE)[];
}

/** How many values of one column are opened to see that they do. */
const TRY = 25;
const missingTable = (e: unknown) => /no such table/i.test(e instanceof Error ? e.message : String(e));
/** A stored value in one of the sealed formats (./sealedFields.ts isSealed), told by SQL. */
const SEALED = (c: string) => `(${c} GLOB 'v[1-4].*')`;

async function column(sql: Sql, tenantId: string, table: string, col: string): Promise<{ encrypted: number; readable: number }> {
  try {
    const r = await sql.first<{ n: number; s: number | null }>(`SELECT COUNT(*) AS n, SUM(${SEALED(col)}) AS s FROM ${table} WHERE tenant_id = ? AND ${col} IS NOT NULL AND ${col} <> ''`, [tenantId]);
    return { encrypted: r?.s ?? 0, readable: (r?.n ?? 0) - (r?.s ?? 0) };
  } catch (e) { if (missingTable(e)) return { encrypted: 0, readable: 0 }; throw e; }
}

const newest = async (sql: Sql, tenantId: string, table: string, col: string, key = "id", which = SEALED(col)) => {
  try { return await sql.all<{ id: string; v: string }>(`SELECT ${key} AS id, ${col} AS v FROM ${table} WHERE tenant_id = ? AND ${which} ORDER BY rowid DESC LIMIT ${TRY}`, [tenantId]); } catch (e) { if (missingTable(e)) return []; throw e; }
};

/** The values of a paper's column that are not under the company's own key. */
const notUnderOwnKey = async (sql: Sql, tenantId: string, table: string, col: string) => {
  try { return await sql.all<{ v: string }>(`SELECT ${col} AS v FROM ${table} WHERE tenant_id = ? AND ${col} IS NOT NULL AND ${col} <> '' AND NOT (${col} GLOB 'v3.*')`, [tenantId]); } catch (e) { if (missingTable(e)) return []; throw e; }
};

/** The tables one kind of paper or text stands in: counted, and the newest tried. `ownOnly`: only what is under the company's own key is its own (./sealedFields.ts papersUnderOwnKey). */
async function content(sql: Sql, tenantId: string, id: "papers" | "asks", table: ContentTable, waits: WaitsFor, ownOnly: boolean): Promise<EncryptedKind> {
  const k: EncryptedKind = { id, encrypted: 0, readable: 0, does_not_open: 0, waits_for: null };
  for (const col of SEALED_CONTENT[table]) {
    const n = await column(sql, tenantId, table, col);
    const other = ownOnly ? await notUnderOwnKey(sql, tenantId, table, col) : null;
    // A stop asked without a key is readable and waits; anything else here is refused by every reader.
    const stops = other?.filter((r) => isFixedStop(table, col, r.v)).length ?? 0;
    k.encrypted! += other ? n.encrypted + n.readable - other.length : n.encrypted;
    k.readable! += other ? stops : n.readable;
    k.does_not_open! += other ? other.length - stops : 0;
    k.does_not_open! += (await openContents(sql, table, col as never, tenantId, await newest(sql, tenantId, table, col, "id", ownOnly ? `${col} GLOB 'v3.*'` : undefined))).filter((v) => v === null).length;
  }
  return { ...k, waits_for: k.readable ? waits : null };
}

async function secrets(sql: Sql, tenantId: string, waits: WaitsFor): Promise<EncryptedKind> {
  const k = { id: "secrets" as const, encrypted: 0, readable: 0, does_not_open: 0 };
  for (const [table, col] of Object.entries(SEALED_FIELDS) as [SealedTable, string][]) {
    const n = await column(sql, tenantId, table, col);
    k.encrypted += n.encrypted; k.readable += n.readable;
    for (const r of await newest(sql, tenantId, table, col)) if ((await openFieldOrNull(table, tenantId, r.id, r.v, sql)) === null) k.does_not_open++;
  }
  const ring = await fieldKeyring().catch(() => null);
  for (const table of ["oauth_connections", "books_connections"]) {
    for (const [col, field] of [["access_sealed", "access"], ["refresh_sealed", "refresh"]] as const) {
      const n = await column(sql, tenantId, table, col);
      k.encrypted += n.encrypted; k.readable += n.readable;
      for (const r of await newest(sql, tenantId, table, col, "provider")) {
        const aad = aadOf(tenantId, r.id, field);
        try {
          await openForTenant(tenantId, "oauth", r.v, aad, async () => { if (!ring) throw new SealError("no key"); return openPlatform(sql, ring, tenantId, "oauth", r.v, aad); });
        } catch (e) { if (!(e instanceof SealError)) throw e; k.does_not_open++; }
      }
    }
  }
  return { ...k, waits_for: k.readable ? waits : null };
}

/** Purser's own check of who the company is (./pilotKyb.ts): one row, under Purser's key; not for a company that has none. */
async function ownCheck(sql: Sql, tenantId: string, waits: WaitsFor): Promise<EncryptedKind | null> {
  const k = { id: "check" as const, encrypted: 0, readable: 0, does_not_open: 0 };
  for (const col of OWN_CONTENT.pilot_kyb) { const n = await column(sql, tenantId, "pilot_kyb", col); k.encrypted += n.encrypted; k.readable += n.readable; }
  if (!k.encrypted && !k.readable) return null;
  try { await kybOf(sql, tenantId); } catch (e) { if (!(e instanceof KybRefused)) throw e; k.does_not_open = 1; }
  return { ...k, waits_for: k.readable ? waits : null };
}

export async function encrypted(sql: Sql, blobs: Blobs, tenantId: string, o: { now: Date; ledger?: () => Promise<LedgerSealed> }): Promise<Encrypted> {
  const ring = await fieldKeyring().catch(() => null);
  const own = (await customerKeyOf(tenantId)).mode !== "platform";
  const daily: WaitsFor = ring || own ? "daily" : "key";
  const files = await filesAtRest(sql, blobs, tenantId, { engine: !!o.ledger, now: o.now });
  const kept = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM sealed_files WHERE tenant_id = ? AND live = 1", [tenantId]))?.n ?? 0;
  const engineFiles = o.ledger ? (await sql.first<{ n: number | null }>("SELECT engine_encrypted AS n FROM file_seal_state WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.n ?? 0 : 0;
  // The company's engine keeps its own ledger; when it cannot answer, that is said, and nothing is taken for encrypted.
  let ledger: LedgerSealed | null | undefined;
  if (o.ledger) {
    try { ledger = await o.ledger(); } catch (e) {
      ledger = null;
      logEvent("warn", "encrypted_ledger_not_counted", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }
  const ownOnly = own && (await papersUnderOwnKey(tenantId));
  const inLedger = (id: "texts" | "scans" | "record_keys", of: (l: LedgerSealed) => SealedCount, waits: WaitsFor): EncryptedKind | null => {
    if (ledger === undefined) return null;
    if (ledger === null) return { id, encrypted: null, readable: null, does_not_open: null, waits_for: null };
    const c = of(ledger);
    return { id, encrypted: c.sealed, readable: c.readable, does_not_open: c.does_not_open, waits_for: c.readable ? waits : null };
  };
  const kinds: (EncryptedKind | null)[] = [
    { id: "files", encrypted: kept + engineFiles, readable: files.waiting, does_not_open: files.unopenable, waits_for: files.waiting === 0 ? null : files.state === "off" ? "key" : files.waiting ? "daily" : null },
    inLedger("texts", (l) => l.texts, daily === "key" ? "key" : "switch"),
    inLedger("scans", (l) => l.scans, daily === "key" ? "key" : "engine"),
    inLedger("record_keys", (l) => l.record_keys, "never"),
    await content(sql, tenantId, "papers", "headless_kyb", daily, ownOnly),
    await content(sql, tenantId, "asks", "headless_asks", daily, ownOnly),
    await secrets(sql, tenantId, daily),
    await ownCheck(sql, tenantId, ring ? "daily" : "key"),
  ];
  const cloud = await accountsCounted(sql, tenantId);
  // Asked last: opening the values above is what finds out that the company's own key refuses Purser.
  const away = own ? !!(await customerKeyOf(tenantId)).unavailable_since : files.state === "key_missing";
  return {
    counted_at: o.now.toISOString(),
    key: { whose: own ? "company" : "purser", state: away ? "away" : own || ring ? "here" : "none" },
    kinds: kinds.filter((k): k is EncryptedKind => k !== null),
    accounts: ledger === null ? null : { keyed: cloud.keyed + (ledger?.accounts.keyed ?? 0), plain: cloud.plain + (ledger?.accounts.plain ?? 0) },
    stays_readable: Object.keys(STAYS_READABLE) as (keyof typeof STAYS_READABLE)[],
  };
}
