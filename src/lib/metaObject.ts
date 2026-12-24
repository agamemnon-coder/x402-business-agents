/**
 * What is kept with a document (ap_documents.meta_json) as an object, or null when it cannot be read. Unreadable is a state
 * of its own: it holds the bill for the CFO (src/policy/fetchedBill.ts, src/policy/debitHold.ts), so whoever adds to the
 * record writes nothing over it.
 */
export function metaObject(json: string | null | undefined): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}
