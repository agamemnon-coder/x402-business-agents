// Whether a credit note may count (src/ap/credits.ts on the ledger, cloud/src/ on the read model: one rule for both).
// Not rejected, and not blocked: a possible fraud is no credit. One exception: in a test company every document that names a
// real bank account is blocked for that alone, because it is never paid there. A credit note is never paid anywhere, so that
// block says nothing about it.

/** The stop of a test company for a real bank account (src/ap/checks.ts REAL_IBAN_FINDING). */
const REAL_ACCOUNT = "sandbox_real_iban";

export function creditStands(i: { doc_kind?: string | null | undefined; status: string; findings?: readonly { code: string; level: string }[] | undefined }): boolean {
  if (i.doc_kind !== "credit_note" || i.status === "rejected") return false;
  if (i.status !== "blocked") return true;
  const blocks = (i.findings ?? []).filter((f) => f.level === "block");
  return blocks.length > 0 && blocks.every((f) => f.code === REAL_ACCOUNT);
}
