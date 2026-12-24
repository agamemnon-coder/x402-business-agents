// What a security event may say outside Purser Cloud (24 Dec 2026; docs/security/sealed-export.md, "What a message
// says"): in the owners' e-mail, the company's webhook and its evidence bucket. The event as it stands in Purser names
// the supplier or the account; a copy outside names the event, the ids and the times, and which fields were left out,
// so whoever has the message knows where to look and has nothing else. A bucket with a retention lock can never take a
// name back, so none goes in.
type Detail = Record<string, unknown>;

/** Fields that hold a name, an account, an address or a person's own words, whatever the event. */
const NEVER = new Set(["vendor", "account", "account_ending", "account_last4", "iban", "payee_name", "gmail", "email", "phone", "printed_on", "not_reached"]);
/** And per event, a field that is harmless elsewhere. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  "own_account.set": ["name"],
  "callback.refused": ["reason"],
  "accountant_key.added": ["label"], "accountant_key.mismatch": ["label"], "accountant_key.checked": ["label"], "accountant_key.removed": ["label"],
  "mail.forwarding_confirmation": ["code"],
};

/** The detail without those fields, and `left_out` naming them when there were any. */
export function outwardDetail<T>(kind: string, detail: Record<string, T>): Record<string, T | string> {
  const gone = Object.keys(detail).filter((k) => NEVER.has(k) || (ALSO[kind]?.includes(k) ?? false));
  if (!gone.length) return detail;
  return { ...Object.fromEntries(Object.entries(detail).filter(([k]) => !gone.includes(k))), left_out: gone.sort().join(" ") };
}

/** The same of a stored event's detail_json: an object's fields; anything else (never written by Purser) is not repeated. */
export function outwardJson(kind: string, detailJson: string): Detail {
  try {
    const d = JSON.parse(detailJson) as unknown;
    if (d && typeof d === "object" && !Array.isArray(d)) return outwardDetail(kind, d as Detail);
  } catch { /* below */ }
  return { left_out: "detail" };
}
