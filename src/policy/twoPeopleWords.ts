// The two-people requirement in words, on the server (30 Nov): the same sentence the confirm screen writes
// (src/approve/client.ts twoPeopleWords), for refusals and messages. A copy, not an import: client.ts is the phone page's
// self-contained script (published with its hash) and pulls the DOM into anything that imports it, the relay Worker
// included. test/two-people-unusual-amount.test.ts holds the two to the same words.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
/** Thousands grouped, decimals untouched (as src/approve/client.ts money). */
const money = (s: unknown): string => {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(str(s));
  if (!m) return str(s);
  return `${m[1] ? "−" : ""}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
};

/** Why these terms need two people, in words; null when they do not ask for it. */
export function twoPeopleWords(t: Obj): string | null {
  if (t.two_people === undefined || t.two_people === null) return null;
  const tp = isObj(t.two_people) ? t.two_people : {};
  if (!str(tp.usual) || !str(tp.multiple)) return "its signed terms ask for two people";
  const cur = str(tp.currency) || str(t.currency);
  return `${cur} ${money(t.amount)} is more than ${str(tp.multiple)} times ${str(t.beneficiary_name) || str(t.vendor)}'s usual ${cur} ${money(tp.usual)} (the median of its last ${str(tp.median_of)} paid invoices)`;
}
