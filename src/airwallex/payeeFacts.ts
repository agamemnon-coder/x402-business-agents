// What the Airwallex sandbox answers where Purser relies on it, as plain facts (24 Dec 2026): one payee per kind of
// account (GET /beneficiaries/{id}, the read src/policy/payeeAtBank.ts makes before every create), a transfer booked from
// a batch, a line of a batch still being drafted, and an ordinary transfer looked up by its request_id. Reads only: the port has no way to write. The words printed are
// fixed here; nothing of an answer is ever in them but the names of its fields, so never a name, a number, an id or a key.

import { payeeUnusable, payeeVerdict, maskedAccount } from "../policy/payeeAtBank.js";
import type { DB } from "../db/open.js";
import { payeeOf, type RawPayee } from "./adapter.js";

/** GET only. */
export type ReadOnlyGet = <T>(path: string, query?: Record<string, string>) => Promise<T>;

export const SHAPES = ["IBAN", "US", "GB", "CN"] as const;
export type Shape = (typeof SHAPES)[number];

/** Refuses any address that is not Airwallex's sandbox. */
export function sandboxOnly(env: Record<string, string | undefined>): void {
  // Tokens over OAuth come from a Purser Cloud address this check does not know: only the sandbox's own key is used here.
  if (env.AIRWALLEX_OAUTH && !/^(off|0|false)$/i.test(env.AIRWALLEX_OAUTH)) throw new Error("AIRWALLEX_OAUTH is on, so the token would come from another address than Airwallex's sandbox: switch it off for this check; nothing was read");
  for (const [k, v] of Object.entries(env)) {
    if (!v || !/^AIRWALLEX_.*URL$/.test(k) ) continue;
    let u: URL;
    try { u = new URL(v); } catch { throw new Error(`${k} is not an address; nothing was read`); }
    if (/(^|\.)airwallex\.com$/i.test(u.hostname) && (u.protocol !== "https:" || !/^(api|files)\.sandbox\.airwallex\.com$/i.test(u.hostname))) throw new Error(`${k} is not Airwallex's sandbox; nothing was read`);
    if (k === "AIRWALLEX_BASE_URL" && u.hostname !== "api.sandbox.airwallex.com") throw new Error(`${k} is not Airwallex's sandbox; nothing was read`);
  }
}

const yn = (b: boolean) => (b ? "yes" : "no");
/** Why a read failed, without a word of the answer. */
const failed = (e: unknown): string => { const s = (e as { status?: unknown }).status; return typeof s === "number" ? `Airwallex answered ${s}` : "no usable answer"; };
/** The names Airwallex documents for bank details. */
const FIELDS = new Set(["account_currency", "account_name", "account_name_type", "account_number", "account_routing_type1", "account_routing_type2", "account_routing_value1", "account_routing_value2", "bank_account_category",
  "bank_branch", "bank_country_code", "bank_name", "bank_state", "bank_street_address", "bank_city", "bank_postal_code", "binding_mobile_number", "fingerprint", "iban", "intermediary_bank_name", "intermediary_bank_swift_code", "local_clearing_system", "swift_code", "transaction_reference"]);
/** Only a name on that list is printed; anything else (a value used as a name too) is only counted. */
function fieldNames(o: Record<string, unknown>): string {
  const all = Object.keys(o).filter((k) => o[k] !== null && o[k] !== undefined && o[k] !== "").sort(), named = all.filter((k) => FIELDS.has(k));
  return (named.join(", ") || "none") + (all.length > named.length ? ` (and ${all.length - named.length} not on Purser's list)` : "");
}

function shapeOf(p: RawPayee): Shape | null {
  const k = p.beneficiary?.bank_details, land = String(k?.bank_country_code ?? "").toUpperCase();
  if (!k) return null;
  return land === "US" || land === "GB" || land === "CN" ? land : k.iban ? "IBAN" : null;
}

const PAGES = 10;
async function listed<T>(get: ReadOnlyGet, path: string, seen: (items: T[]) => boolean): Promise<void> {
  for (let page = 0; page < PAGES; page++) {
    const r = await get<{ items?: T[]; has_more?: boolean } | null>(path, { page_num: String(page), page_size: "100" });
    if (!Array.isArray(r?.items)) throw new Error("a list without items");
    if (seen(r.items) || !r.has_more) return;
  }
}

async function payeeFacts(get: ReadOnlyGet, db: DB | null, shape: Shape, id: string): Promise<string[]> {
  let raw: RawPayee;
  try { raw = await get<RawPayee>(`/beneficiaries/${encodeURIComponent(id)}`); } catch (e) { return [`${shape}: could not be read (${failed(e)}); the check would say: unreadable`]; }
  const k = raw?.beneficiary?.bank_details ?? {};
  const accounts = [k.iban, k.account_number].filter((x): x is string => typeof x === "string" && !!x);
  const say = (): string => {
    try {
      const at = payeeOf(id, raw);
      const file = db?.prepare("SELECT * FROM beneficiaries WHERE beneficiary_id = ?").get(id) as Parameters<typeof payeeVerdict>[0] | undefined;
      if (!file && payeeUnusable(at)) return "unreadable";
      const v = file ? payeeVerdict(file, at) : null;
      return file ? (!v ? "same" : "differs" in v ? "different" : "unreadable") : "readable, but same or different is not known: this payee is not in the ledger here";
    } catch { return "unreadable"; }
  };
  return [
    `${shape}: fields that came back: ${fieldNames(k)}`,
    `${shape}: account number whole: ${accounts.length ? yn(!accounts.some(maskedAccount)) : "no account number came back"}`,
    `${shape}: transfer_methods there: ${yn(Array.isArray(raw.transfer_methods) && raw.transfer_methods.length > 0)}`,
    `${shape}: the check would say: ${say()}`,
  ];
}

interface RawBatchRow { id?: string; status?: string }
interface RawLine { request_id?: string; transfer_id?: string | null }
interface RawTransfer { id?: string; request_id?: string; beneficiary_id?: string | null; beneficiary?: { bank_details?: { account_name?: string } } | null }
const NO_BATCH = "not known: no batch found";
const LOOKED = 20;

async function batchFacts(get: ReadOnlyGet): Promise<string[]> {
  const KEEPS = "a transfer booked from a batch keeps the line's own request_id", NAMES = "a transfer booked from a batch names its payee", DRAFT = "GET /transfers?request_id= lists a line of a batch still DRAFTING";
  const batches: RawBatchRow[] = [];
  try { await listed<RawBatchRow>(get, "/batch_transfers", (items) => { batches.push(...items); return false; }); } catch (e) { return [KEEPS, NAMES, DRAFT].map((w) => `${w}: not known: the batches could not be read (${failed(e)})`); }
  const lineOf = async (some: RawBatchRow[], ok: (l: RawLine) => boolean): Promise<RawLine | undefined> => {
    for (const b of some.slice(0, LOOKED)) {
      if (!b.id) continue;
      const r = await get<{ items?: RawLine[] } | null>(`/batch_transfers/${encodeURIComponent(b.id)}/items`, { page_size: "100" });
      const hit = r?.items?.find(ok);
      if (hit) return hit;
    }
    return undefined;
  };
  const out: string[] = [];
  try {
    const line = await lineOf(batches.filter((b) => b.status !== "DRAFTING"), (l) => !!l.transfer_id && !!l.request_id);
    if (!line) out.push(`${KEEPS}: ${NO_BATCH}`, `${NAMES}: ${NO_BATCH}`);
    else {
      const t = await get<RawTransfer>(`/transfers/${encodeURIComponent(line.transfer_id!)}`);
      out.push(`${KEEPS}: ${yn(t.request_id === line.request_id)}`, `${NAMES}: beneficiary id ${yn(!!t.beneficiary_id)}, name ${yn(!!t.beneficiary?.bank_details?.account_name)}`);
    }
  } catch (e) { out.push(...[KEEPS, NAMES].map((w) => `${w}: not known (${failed(e)})`)); }
  try {
    const line = await lineOf(batches.filter((b) => b.status === "DRAFTING"), (l) => !!l.request_id);
    if (!line) out.push(`${DRAFT}: ${NO_BATCH}`);
    else {
      const r = await get<{ items?: RawTransfer[] } | null>("/transfers", { request_id: line.request_id! });
      if (!Array.isArray(r?.items)) throw new Error("a list without items");
      // A list that holds other transfers was not filtered: it says nothing about this line, unless the line is in it.
      const hit = r.items.some((t) => t.request_id === line.request_id);
      out.push(`${DRAFT}: ${hit ? "yes" : r.items.length ? "not known: the list was not filtered by request_id" : "no"}`);
    }
  } catch (e) { out.push(`${DRAFT}: not known (${failed(e)})`); }
  return out;
}

/** Whether a transfer is found again under its own request_id, alone: one this ledger knows, else any the sandbox lists. */
async function ordinaryFact(get: ReadOnlyGet, db: DB | null): Promise<string> {
  const known = db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'transfers'").get()
    ? db.prepare("SELECT transfer_id FROM transfers WHERE transfer_id IS NOT NULL ORDER BY updated_at DESC LIMIT ?").all(LOOKED) as { transfer_id: string }[] : [];
  const FOUND = "GET /transfers?request_id= returns exactly the one transfer with that request_id";
  let which = "a transfer of this ledger", one: RawTransfer | undefined;
  try {
    for (const k of known) {
      let t: RawTransfer;
      try { t = await get<RawTransfer>(`/transfers/${encodeURIComponent(k.transfer_id)}`); } catch (e) { if ((e as { status?: unknown }).status === 404) continue; throw e; }
      if (t?.id === k.transfer_id && t.request_id) { one = t; break; }
    }
    if (!one) {
      which = "a transfer the sandbox lists, not known to be Purser's";
      await listed<RawTransfer>(get, "/transfers", (items) => !!(one = items.find((t) => t.id && t.request_id)));
    }
    if (!one) return `${FOUND}: no such transfer in this sandbox`;
    const r = await get<{ items?: RawTransfer[]; has_more?: boolean } | null>("/transfers", { request_id: one.request_id! });
    if (!Array.isArray(r?.items)) throw new Error("a list without items");
    return `${FOUND} (${which}): ${yn(r.items.length === 1 && !r.has_more && r.items[0]!.id === one.id && r.items[0]!.request_id === one.request_id)}`;
  } catch (e) { return `${FOUND}: not known (${failed(e)})`; }
}

/** Every fact, a line each. `db`: a ledger opened read-only, or null when there is none on this computer. */
export async function sandboxFacts(get: ReadOnlyGet, db: DB | null): Promise<string[]> {
  const first = new Map<Shape, string>(), out: string[] = [];
  let unread: string | null = null;
  try {
    await listed<RawPayee>(get, "/beneficiaries", (items) => {
      for (const p of items) { const s = shapeOf(p); if (s && p.id && !first.has(s)) first.set(s, p.id); }
      return first.size === SHAPES.length;
    });
  } catch (e) { unread = failed(e); }
  for (const s of SHAPES) {
    const id = first.get(s);
    out.push(...(id ? await payeeFacts(get, db, s, id) : [`${s}: ${unread ? `not known: the payees could not be read (${unread})` : "none on file"}`]));
  }
  return [...out, ...await batchFacts(get), await ordinaryFact(get, db)];
}
