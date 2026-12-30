// What Purser says of a pilot company's own invoice (24 Dec 2026), in place of "Blocked". A sandbox company never pays a
// real bank account, so an invoice of its own is blocked for that alone (src/engine/host.ts, sandbox_real_iban) and its
// supplier is never on file. This judges it without that stop, against the supplier list the company imported
// (POST /v1/suppliers/import):
//
//   pay     every check passed and the whole account is the one on the list: "Checked. Pay this one at your own bank."
//   check   nothing else was found, but the account is not known to be the supplier's: check it with the supplier first
//   hold    any other finding: that finding, the most serious first; or its supplier collects it itself, said by this bill
//           or by another copy of it (direct_debit); or its last check was not made against the company's bills as they are
//           now (not_checked): what is not known is looked at first
//
// What an owner looked at and carried on over with their passkey (src/ap/holdClearance.ts), or released
// (src/policy/debitHold.ts), is answered: it holds the bill no more. Everything else still does.
//
// Words only. The engine never sees the list or this answer: the invoice stays blocked, its supplier stays off file, and
// nothing here can file, sign or pay it or put it in a bank file (test/own-invoice.test.ts). Only a match on the whole
// account (its hash) says "pay": never the last four digits, never the name alone.
import { z } from "zod";
import { CLEARED_FINDING } from "../../src/lib/holdClear.js";
import { isAccountFingerprint } from "../../src/lib/accountForm.js";
import { ACCOUNT_TOKEN, sameAccountToken } from "../../src/lib/accountToken.js";
import { sameStoredAccount } from "./accountMarks.js";
import { paymentLogOf, readLog } from "./paymentLog.js";
import type { TenantDb } from "./tenant.js";

/** What it is judged by: the invoice as the engine or the read model holds it. */
export interface OwnBill {
  status: string; vendor: string; credit?: boolean;
  findings: readonly { code?: string | undefined; level?: string | undefined; detail?: string | undefined; cleared?: string | boolean | undefined }[];
  /** The fingerprint of the account the invoice asks to be paid to (src/lib/accountForm.ts), or its token (src/lib/accountToken.ts); none when it was not read whole. */
  account_sha256?: string | null | undefined;
  /** Its last check was made against the company's bills as they are now (src/ap/ownBills.ts). Anything but true is no. */
  checked?: boolean | undefined;
  /** What says that its supplier collects it itself, on it or on another copy of it, not released; null for nothing. Not known is held. */
  debit?: { says?: string | undefined } | null | undefined;
}
export interface OwnListed { iban_sha256: string | null; iban_last4: string }
export type OwnAnswer =
  | { say: "pay" }
  | { say: "check"; because: "not_listed" | "other_account" | "last4_only" | "no_account" | "not_compared" }
  | { say: "hold"; code: string | null; detail?: string };

/** Whether a stored value stands for a whole account: a fingerprint in either form, or a token. */
const isKept = (v: string): boolean => isAccountFingerprint(v) || ACCOUNT_TOKEN.test(v);

/** The stop itself, and what always comes with it: a supplier with a real account cannot be on file here. */
const OF_THE_SANDBOX = new Set(["sandbox_real_iban", "new_supplier"]);
const ORDER = ["block", "review", "wait"];
const rank = (level: string | undefined) => { const n = ORDER.indexOf(level ?? ""); return n < 0 ? ORDER.length : n; };

/**
 * Whether a person answered this finding already. The engine puts the note of a clearance on a bill only while the
 * clearance stands, and marks what it was about; a collection by the supplier is a note only once it was released.
 */
const answered = (b: OwnBill) => {
  const stands = b.findings.some((f) => f.code === CLEARED_FINDING && f.level === "warn");
  return (f: OwnBill["findings"][number]): boolean => f.level === "warn" && (f.code === CLEARED_FINDING || (stands && !!f.cleared) || (f.code === "direct_debit" && b.debit === null));
};

/**
 * The answer for one invoice; null for one that is not blocked for its real account. Pure. `same`: whether the listed
 * account is the one it asks for, where the two are kept in another form (./accountMarks.ts); null: that cannot be told now.
 */
export function ownAnswer(b: OwnBill, listed: OwnListed | null, same: boolean | null = !!listed?.iban_sha256 && listed.iban_sha256 === b.account_sha256): OwnAnswer | null {
  if (b.status !== "blocked" || !b.findings.some((f) => f.code === "sandbox_real_iban")) return null;
  // First among what a person looks at: paid by hand as well, it is paid twice.
  const collected = b.debit ? [{ code: "direct_debit", level: "review", detail: b.debit.says }] : [], done = answered(b);
  const f = [...collected, ...b.findings].filter((x) => !OF_THE_SANDBOX.has(x.code ?? "") && !done(x)).sort((x, y) => rank(x.level) - rank(y.level))[0];
  // 29 Dec 2026: only a note (warn, info) on a bill of somebody who is not on the list: whoever it is comes first, and the note
  // stands on the invoice's own page. With the supplier listed a note still holds it: "pay" is said of a clean bill alone.
  if (f && rank(f.level) >= ORDER.length && !listed && !b.credit && b.checked === true && b.debit === null) return { say: "check", because: "not_listed" };
  if (f) return { say: "hold", code: f.code || null, ...(f.detail ? { detail: f.detail } : {}) };
  if (b.credit) return { say: "hold", code: "credit_note" };
  if (b.checked !== true || b.debit !== null) return { say: "hold", code: "not_checked" };
  if (!listed) return { say: "check", because: "not_listed" };
  if (!b.account_sha256) return { say: "check", because: "no_account" };
  // Null, or the note that a full account was given and only its last four are kept (./valueRoutes.ts FULL_GIVEN).
  if (!listed.iban_sha256 || !isKept(listed.iban_sha256)) return { say: "check", because: "last4_only" };
  if (same === null) return { say: "check", because: "not_compared" };
  return same ? { say: "pay" } : { say: "check", because: "other_account" };
}

export const OWN_WORDS = {
  en: {
    pay: "Checked. Pay this one at your own bank.", check: "Check this account with the supplier first", hold: "Look at this one first",
    not_listed: "This supplier is not on your supplier list yet.", other_account: "It is not the account on your supplier list.", last4_only: "Your supplier list has only the last four characters of the account.", no_account: "Purser could not read the whole account number.", not_compared: "Purser could not compare the account with your supplier list now.",
  },
  nl: {
    pay: "Gecontroleerd. Betaal deze bij je eigen bank.", check: "Controleer deze rekening eerst bij de leverancier", hold: "Kijk hier eerst naar",
    not_listed: "Deze leverancier staat nog niet op je leverancierslijst.", other_account: "Het is niet de rekening op je leverancierslijst.", last4_only: "Op je leverancierslijst staan alleen de laatste vier tekens van de rekening.", no_account: "Purser kon het rekeningnummer niet helemaal lezen.", not_compared: "Purser kon de rekening nu niet met je leverancierslijst vergelijken.",
  },
} as const;

/** A supplier's name as it is compared: case and spaces do not matter. */
export const supplierKey = (name: string): string => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const opt = <T extends z.ZodTypeAny>(t: T) => t.optional().catch(undefined);
/** An invoice's body as stored or as the engine gives it: data, each field on its own (invariant 6). One that does not read is a finding without a name, so it never says "pay". */
const Shape = z.object({
  id: z.string(), status: z.string(), vendor: opt(z.string()), doc_kind: opt(z.string()), credit_note: opt(z.object({}).passthrough()),
  findings: z.array(z.object({ code: opt(z.string()), level: opt(z.string()), detail: opt(z.string()), message: opt(z.string()), cleared: opt(z.union([z.string().min(1), z.literal(true)])) }).catch({})),
  own_checked: opt(z.boolean()), own_debit: opt(z.object({ says: opt(z.string()) }).nullable()), account_sha256: opt(z.string().refine(isAccountFingerprint)), reading: opt(z.object({ account_sha256: opt(z.string().refine(isAccountFingerprint)), account_token: opt(z.string().regex(ACCOUNT_TOKEN)) })),
});

/** copied: a practice copy of it was made and is not turned down, so what is left to do is done there, unless this one is held itself (./consoleToday.ts homeCount). */
export type WithOwn<T> = T & { own?: OwnAnswer & { words: string; copied?: true } };
/**
 * The invoices with `own` beside those that get an answer, against this company's own list; the others as they came.
 * `tokens`: the company's engine makes the tokens of hashes (src/ap/accountToken.ts), for its own invoices, which name the
 * account by its hash, beside a list that holds tokens. An engine that does not answer: not compared.
 */
export async function withOwn<T>(db: TenantDb, items: readonly T[], tokens?: (hashes: string[]) => Promise<string[]>): Promise<WithOwn<T>[]> {
  const asItCame = (i: T) => i as WithOwn<T>;
  const bills = items.map((i) => { const r = Shape.safeParse(i); return r.success && r.data.status === "blocked" && r.data.findings.some((f) => f.code === "sandbox_real_iban") ? r.data : null; });
  if (!bills.some(Boolean)) return items.map(asItCame);
  const list = new Map((await db.select<OwnListed & { name_key: string }>("supplier_list", {}, { limit: 1000 })).map((r) => [r.name_key, r] as const));
  // The practice copies made of these, without those that were turned down; D1 takes 100 values a statement.
  const log = await readLog(db, ["ap.practice_copy"]), { copyOf } = paymentLogOf(log), here = new Set(bills.map((b) => b?.id)), ids = [...new Set(log.map((r) => r.subject ?? ""))].filter((id) => here.has(copyOf(id) ?? ""));
  const copied = new Set<string | null>();
  for (let n = 0; n < ids.length; n += 90) for (const r of await db.select<{ id: string; status: string }>("invoices", { id: { in: ids.slice(n, n + 90) } }, { limit: 90 })) if (r.status !== "rejected") copied.add(copyOf(r.id));
  let marker: ReturnType<TenantDb["accountMarker"]> | undefined;
  const accountOf = (b: (typeof bills)[number]) => b?.account_sha256 ?? b?.reading?.account_token ?? b?.reading?.account_sha256;
  const plain = [...new Set(bills.map(accountOf))].filter((v): v is string => !!v && /^[0-9a-f]{64}$/.test(v));
  // Asked once, and only where the list holds tokens.
  const made = tokens && plain.length && [...list.values()].some((l) => ACCOUNT_TOKEN.test(l.iban_sha256 ?? "")) ? await tokens(plain).catch(() => []) : [];
  const tokenOf = new Map(plain.map((h, n) => [h, made[n] ?? ""]));
  /** Two tokens of one ledger, or two fingerprints (./accountMarks.ts); null where that cannot be told. */
  const same = async (listed: string, asked: string): Promise<boolean | null> => {
    if (!ACCOUNT_TOKEN.test(listed) && !ACCOUNT_TOKEN.test(asked)) return isKept(listed) ? sameStoredAccount(listed, asked, () => (marker ??= db.accountMarker())) : null;
    return sameAccountToken(listed, tokenOf.get(asked) ?? asked);
  };
  return Promise.all(items.map(async (i, n) => {
    const b = bills[n];
    if (!b) return asItCame(i);
    const listed = list.get(supplierKey(b.vendor ?? "")) ?? null, account = accountOf(b);
    const one = listed?.iban_sha256 && account ? await same(listed.iban_sha256, account) : undefined;
    const own = ownAnswer({ status: b.status, vendor: b.vendor ?? "", findings: b.findings.map((f) => ({ ...f, detail: f.message ?? f.detail })), credit: b.doc_kind === "credit_note" || !!b.credit_note, checked: b.own_checked, debit: b.own_debit, account_sha256: account }, listed, one);
    return own ? { ...i, own: { ...own, words: OWN_WORDS.en[own.say], ...(copied.has(b.id) ? { copied: true as const } : {}) } } : asItCame(i);
  }));
}

/** The engine's own invoice as a page or a key gets it: the hash of its account was for the comparison above, and goes no further (a hash can be tried back to the number). */
export function withoutAccountHash<T extends object>(i: T): T {
  const copy = { ...i } as T & { account_sha256?: unknown };
  delete copy.account_sha256;
  return copy;
}
