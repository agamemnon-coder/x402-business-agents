// The phone's side of passkey approvals (tier 2 item 5), served as /assets/approve.js to the approval and
// enrolment pages. It trusts nothing it is sent: it canonicalises and hashes each proposal's terms itself
// (WebCrypto), refuses anything that does not hash to the hash it would sign, and builds every line of the approval
// view from those hashed terms, only after checking the runner signed them (the runner's key is pinned from the
// viewer link; a new run's key replaces it only on the person's press). Mis-tap prevention: the approval view shows
// the one proposal (or the one option chosen) with "Approve with Face ID", which arms after a moment; the passkey's
// challenge is derived from that proposal's hash under the approval tag (30 Nov: SHA-256("purser/approve/v1" ‖ hash)),
// and a sign-in's from the relay's nonce under the sign-in tag (SHA-256("purser/signin/v1" ‖ nonce)), both computed
// here: whatever the relay sends as a "sign-in" challenge, the passkey never signs it as is, so it cannot be an approval.
//
// No imports: the deploy step only strips the types (TypeScript transpileModule) and serves the result as is.

export interface PhoneProposal {
  proposal_id: string;
  kind: string;
  group: string;
  canonical: string;
  terms_sha256: string;
  expires_at: string;
  created_by: string;
  created_at: string;
  review: { model: string | null; recommendation: string; text: string } | null;
  /** Planted instructions code found in the proposal's documents (signed by the runner). */
  warnings?: string[];
  /** A batch only: what the runner's ledger warns about for one line, by the line's proposal id; the page shows it at that line. */
  line_warnings?: Record<string, string[]>;
  /**
   * E1: this one needs two different people; who has approved it so far (signed by the runner); and, when it is for an
   * amount far above what the payee is usually paid and its terms do not say so themselves, why (30 Nov).
   */
  four_eyes?: { approved_by: string[]; why?: string };
  /** With the agents on: the Treasury agent's recommendation for this price option, advisory (signed by the runner). */
  agent_advice?: { agent: string; model: string | null; recommends: boolean; text: string; verdict?: string };
  /**
   * A policy change only: the runner's replay of the last 30 days' payments under it (src/policy/simulate.ts), one line
   * (signed by the runner with the rest; never part of the terms the passkey signs).
   */
  simulation?: string;
  /**
   * Secure Payment Confirmation (src/passkey/spc.ts): what the browser's own dialog must show for these terms, computed by
   * the runner from the signed terms (signed with the state), and `required` when the company refuses a plain passkey
   * signature for it (approval.browser_confirmed_eur). The runner checks what the browser signed against the terms.
   */
  spc?: { payeeName: string; currency: string; value: string; displayName: string; required?: true };
}

/** What the runner's replay says a waiting policy change would have done (PhoneProposal.simulation); null for anything else. */
function simulationBox(o: PhoneProposal): HTMLElement | null {
  return typeof o.simulation === "string" && o.simulation ? el("div", "review", [txt("p", "eyebrow", "Purser's replay of past payments, not part of what you sign"), txt("p", "", o.simulation)]) : null;
}

interface Approvals {
  proposals: PhoneProposal[];
  names: Record<string, string>;
  passkey: { rp_id: string; credentials: { id: string; label: string; enrolled_at: string }[] };
  relay: { synced_at: string; age_ms: number };
  enrolment_open: boolean;
  /** The company's language for the payables pages ("nl" or "en"): it only picks words, so the runner does not sign it. */
  language?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// ── The phone's words for payables payments (src/ui/i18n.ts, ph.*), shipped by the relay as PURSER_PHRASES ──

export type PhoneLang = "nl" | "en";
/** The company's language as the runner sends it beside the approvals: it only picks words, so it is not signed. */
export function phoneLang(a: { language?: unknown }): PhoneLang {
  return a.language === "en" ? "en" : "nl";
}
function ph(lang: PhoneLang, key: string, vars: Record<string, string | number> = {}): string {
  const all = (globalThis as { PURSER_PHRASES?: Record<string, Record<string, string>> }).PURSER_PHRASES;
  let s = all?.[lang]?.[key] ?? all?.en?.[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

// ── Canonical JSON and hashing (RFC 8785 for JSON without numbers, which the terms never contain) ──

/** RFC 8785: keys sorted by UTF-16 code units, no whitespace, strings escaped as JSON.stringify does. */
export function canonicalize(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("not JSON");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalize).join(",")}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(v[k])}`).join(",")}}`;
  throw new Error("not JSON");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The tags of what a passkey signs (src/lib/challengeDomain.ts; test/challenge-domain.test.ts holds them equal). */
export const APPROVE_TAG = "purser/approve/v1";
export const SIGNIN_TAG = "purser/signin/v1";

async function tagged(tag: string, payload: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const t = new TextEncoder().encode(tag);
  const u = new Uint8Array(t.length + payload.length);
  u.set(t, 0);
  u.set(payload, t.length);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", u));
}

/** The challenge that approves (or rejects, or takes a line out of) the decision over `hashHex`: never the raw hash. */
export async function approvalChallenge(hashHex: string): Promise<Uint8Array<ArrayBuffer>> {
  return tagged(APPROVE_TAG, hexToBytes(hashHex));
}

/** The challenge that signs in, for the relay's one-time nonce (base64url): derived here, never the nonce itself. */
export async function signInChallenge(nonceB64u: string): Promise<Uint8Array<ArrayBuffer>> {
  return tagged(SIGNIN_TAG, b64urlToBytes(nonceB64u));
}

/**
 * The hash a rejection is over: one derived from the terms hash (the runner's rejectionSha256), so a rejection can
 * never be replayed as an approval, whose challenge is derived from the terms hash itself.
 */
export async function rejectionHash(termsSha256: string): Promise<string> {
  return sha256Hex(`kit11 reject v1 ${termsSha256}`);
}

/** What the passkey signs to take one line out of a batch (the runner's batchRemovalSha256). */
export async function batchRemovalHash(batchSha256: string, line: string): Promise<string> {
  return sha256Hex(`kit11 batch-remove v1 ${batchSha256} ${line}`);
}

/** The lines of a batch whose embedded terms do not hash to the hash the batch lists for them (none on a sound batch). */
export async function badBatchLines(t: Obj): Promise<string[]> {
  const bad: string[] = [];
  for (const l of arr(t.lines).filter(isObj)) {
    if (!isObj(l.terms) || (await sha256Hex(canonicalize(l.terms))) !== str(l.terms_sha256)) bad.push(str(l.proposal_id));
  }
  return bad;
}

export interface OptionCheck {
  ok: boolean;
  terms: Obj | null;
  problem: string | null;
}

/** The terms must parse, be in canonical form, hash to the hash that would be signed, and belong to this proposal. */
export async function checkOption(p: PhoneProposal): Promise<OptionCheck> {
  const bad = (problem: string): OptionCheck => ({ ok: false, terms: null, problem });
  let terms: unknown;
  try {
    terms = JSON.parse(p.canonical);
  } catch {
    return bad("the terms are not readable");
  }
  if (!isObj(terms)) return bad("the terms are not readable");
  let canonical: string;
  try {
    canonical = canonicalize(terms);
  } catch {
    return bad("the terms are not readable");
  }
  if (canonical !== p.canonical) return bad("the terms are not in canonical form, so their hash cannot be checked");
  if ((await sha256Hex(p.canonical)) !== p.terms_sha256) return bad("the terms do not hash to the hash shown");
  if (terms.proposal_id !== p.proposal_id) return bad(`these terms belong to ${str(terms.proposal_id)}, not ${p.proposal_id}`);
  if (terms.expires_at !== p.expires_at) return bad("the expiry shown is not the one in the terms");
  // A call held by the MCP approval firewall: the arguments shown are the ones whose hash the terms bind.
  if (terms.kind === "mcp_firewall_call" && (typeof terms.arguments !== "string" || (await sha256Hex(terms.arguments)) !== terms.arguments_sha256)) {
    return bad("the arguments shown do not hash to the arguments hash in the terms");
  }
  // An owners_execute signs its on-chain digest as is: the phone works it out from the calls, nonce and deadline it
  // shows and signs only that, so no server can have the passkey sign other bytes (a passport, another approval).
  if (terms.kind === "owners_execute" && ownersExecuteDigest(terms) !== str(terms.onchain_digest)) {
    return bad("the on-chain digest does not follow from the calls, nonce and deadline shown");
  }
  return { ok: true, terms, problem: null };
}

// ── Words for the confirm screen, built from the hashed terms only ──

/** Thousands grouped, decimals untouched: money arrives as decimal strings and never goes through a float. */
export function money(s: unknown): string {
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(str(s));
  if (!m) return str(s);
  return `${m[1] ? "−" : ""}${m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}`;
}

/** A decimal amount in cents, or null; never through a float. */
function centsOf(s: unknown): number | null {
  const m = /^(\d+)\.(\d{2})$/.exec(str(s));
  return m ? Number(m[1]) * 100 + Number(m[2]) : null;
}
const fromCentsStr = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
/** Purser's cap on its own fee (src/airwallex/platform.ts FEE_BPS_CAP): above it the phone warns and nothing is signable. */
const FEE_CAP_BPS = 100;

/** What one payment takes from its currency's balance as signed: the amount and Purser's fee (red team 6). */
export function outflowOf(t: Obj): { currency: string; cents: number } | null {
  const amount = centsOf(t.amount);
  if (amount === null || !str(t.currency)) return null;
  const fee = isObj(t.platform_fee) ? centsOf(t.platform_fee.amount) : 0;
  if (fee === null) return null;
  return { currency: str(t.currency), cents: amount + fee };
}

/** The paying account's company name: terms signed before 9 November carried the "(Airwallex, through Purser)" too. */
const payingName = (a: Obj) => str(a.name).replace(/ \(Airwallex, through Purser\)$/, "");

/** Purser as a platform, in words: which account pays and where Purser's fee goes (never hidden, red team 6). */
function platformRows(t: Obj, cur: string): [string, string][] {
  const rows: [string, string][] = [];
  if (isObj(t.paying_account)) rows.push(["Paid from", `${payingName(t.paying_account)} (Airwallex, through Purser), ${str(t.paying_account.id)}`]);
  if (isObj(t.platform_fee)) {
    const f = t.platform_fee;
    rows.push(["Purser fee", `${str(f.currency)} ${money(f.amount)} (${(Number(str(f.bps)) / 100).toFixed(2)}%) to Purser's account ${str(f.to_account)}, taken from the paying account after the payment is paid`]);
    const out = outflowOf(t);
    // A supplier payment holds back fee_reserve; an invoice payment (SWIFT) fee_max.
    const held = t.fee_reserve !== undefined ? t.fee_reserve : t.fee_max;
    const reserve = centsOf(held);
    if (out) rows.push(["Total out", `${cur} ${money(fromCentsStr(out.cents))} (the amount and Purser's fee; ${reserve ? `Airwallex's own fee comes on top, at most ${cur} ${money(held)}` : "no Airwallex fee is expected on this route"})`]);
  }
  return rows;
}

function platformWarnings(t: Obj): string[] {
  if (!isObj(t.platform_fee)) return [];
  const bps = Number(str(t.platform_fee.bps));
  return !Number.isInteger(bps) || bps > FEE_CAP_BPS ? [`Purser's fee here is ${str(t.platform_fee.bps)} basis points, above its cap of ${FEE_CAP_BPS} (1.00%); do not approve`] : [];
}

/**
 * v1.7.0: the payee check (Verification of Payee) signed into v2 terms, in words: the row the CFO reads and the warning
 * for anything but a match. Nothing for v1 terms, which carry none. Execution refuses a no_match and a stale check
 * (src/policy/payeeCheck.ts); the page says so before the signature, and a no_match is not approvable here.
 */
export function payeeCheckFacts(t: Obj): { row: [string, string] | null; warning: string | null; blocks: boolean } {
  if (!isObj(t.payee_check)) return { row: null, warning: null, blocks: false };
  const c = t.payee_check;
  const result = str(c.result);
  const named = str(c.name_returned);
  const said: Record<string, string> = { match: "the name matches the account", close_match: `close match${named ? `: the bank holds "${named}"` : ""}`, no_match: "no match: the name does not belong to the account", not_checked: "not checked" };
  const row: [string, string] = ["Payee check", `${said[result] ?? result} (Verification of Payee, ${str(c.checked_at)}, ref ${str(c.provider_ref)})`];
  const payee = str(t.beneficiary_name) || str(isObj(t.creditor) ? t.creditor.name : "") || "the payee";
  const warning = result === "match" ? null
    : result === "no_match" ? "The payee's bank says the name does not match the account (no_match); do not approve: Purser refuses to pay it"
      : result === "close_match" ? `The payee's bank answered close_match${named ? ` ("${named}")` : ""}: the name on the account is not exactly ${payee}`
        : result === "not_checked" ? "The payee's name and account were not checked (Verification of Payee); approve only if you know this account"
          : `Unknown payee check result: ${result}; do not approve`;
  return { row, warning, blocks: result === "no_match" || !["match", "close_match", "not_checked"].includes(result) };
}
const payeeCheckRows = (t: Obj): [string, string][] => { const r = payeeCheckFacts(t).row; return r ? [r] : []; };
const payeeCheckWarnings = (t: Obj): string[] => { const w = payeeCheckFacts(t).warning; return w ? [w] : []; };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const shortAddr = (a: string) => (ADDRESS.test(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export interface Facts {
  approvable: boolean;
  title: string;
  sentence: string;
  amount: string;
  margin: string | null;
  /** One line: who receives money (names from the ledger beside the hashed addresses). */
  recipient: string;
  rows: [string, string][];
  /** How another option names this one: "option A: sell at 0.05 per query (margin 0.01)". */
  short: string;
  warnings: string[];
  /** What the amount row is called on the confirm screen (an amount of money, or a policy's new value). */
  amountLabel?: string;
  /** For the option card: a short name, and the one number that matters, big, with its unit. */
  label: string;
  big: string;
  unit: string;
}

/** When a change that makes a rule less strict starts (src/policy/loosenWait.ts): what the signed terms say of its waiting time. */
function startsRow(t: Obj): [string, string][] {
  const at = isObj(t.wait) ? str(t.wait.not_before) : "";
  return at ? [["Starts", `${at.slice(0, 16).replace("T", " ")} UTC, or at once if another owner or CFO asked for it or confirms it`]] : [];
}

/**
 * Whether a policy change makes it less strict; the same rule the runner enforces (src/policy/rules.ts loosens):
 * the phone may only tighten (review N2), so the page says so before Face ID instead of after.
 */
export function policyLoosens(c: { key: string; from: string; to: string }): boolean {
  const cents = (v: string) => (/^\d+\.\d{2}$/.test(v) ? Number(v.replace(".", "")) : null);
  const [from, to] = [cents(c.from), cents(c.to)];
  if (c.key.startsWith("cap.")) return from !== null && (to === null || to > from);
  // A card's hours, merchant categories and currencies (src/policy/cardHours.ts cardControlLoosens). Hours: the phone
  // reads only "set where there were none" as tightening; any other change of hours it leaves to the runner (a proposal
  // the CFO then signs), never calling tighter what the runner calls looser (a test keeps that). A new category or
  // currency loosens; unreadable values loosen.
  const control = /^card\.[^.]+\.(hours|mccs|currencies)$/.exec(c.key)?.[1];
  if (control === "hours") return c.from.trim() !== "" || c.to.trim() === "";
  if (control) {
    const items = (s: string) => s.split(",").map((x) => x.trim()).filter((x) => x !== "");
    const ok = control === "mccs" ? /^\d{4}$/ : /^[A-Z]{3}$/;
    const [was, now] = [items(c.from), items(c.to)];
    return !now.length || now.some((x, i) => !ok.test(x) || now.indexOf(x) !== i || !was.includes(x));
  }
  if (c.key.startsWith("card.")) return from !== null && (to === null || to > from);
  if (c.key === "approval.four_eyes_eur") return from !== null && (to === null || to > from);
  // Segregation of duties for the policy itself (src/policy/policySod.ts): off, or a higher amount, loosens.
  if (c.key === "approval.policy_sod_eur") return from !== null && (to === null || to > from);
  // The limit over every way of paying together (src/policy/allRails.ts): off, or higher, loosens.
  if (c.key === "limits.all_rails_day") return from !== null && (to === null || to > from);
  // A second key for high-risk payments (src/policy/secondKey.ts): off, or a higher amount, loosens.
  if (c.key === "approval.second_key_eur") return from !== null && (to === null || to > from);
  if (c.key.startsWith("approval.second_key_")) return c.from === "on" && c.to !== "on";
  // Browser-confirmed approvals (src/policy/browserConfirmed.ts): off, or a higher amount, loosens.
  if (c.key === "approval.browser_confirmed_eur") return from !== null && (to === null || to > from);
  // The post-quantum signature on large payments (src/policy/pqLarge.ts): off, or a higher amount, loosens.
  if (c.key === "approval.pq_large_eur") return from !== null && (to === null || to > from);
  // A second person for an unusual amount (src/policy/usualAmount.ts): off, or a higher multiple, loosens.
  if (c.key === "approval.two_people_multiple") return /^\d+$/.test(c.from) && (!/^\d+$/.test(c.to) || Number(c.to) > Number(c.from));
  // 30 Nov (src/policy/loosens.ts): the first-payment and new-payee amounts off or higher, opting out of the confirmation
  // channel, device-bound keys off, or any change to the allowlist of key models but its first setting, loosen.
  if (c.key === "approval.anomaly_first_eur" || c.key === "approval.anomaly_new_payee_eur") return from !== null && (to === null || to > from);
  if (c.key === "approval.confirmation") return c.from !== "opted_out" && c.to === "opted_out";
  if (c.key === "approval.device_bound") return c.from === "on" && c.to !== "on";
  if (c.key === "approval.aaguids") return c.from.trim() !== "";
  if (c.key.startsWith("approval.")) return from !== null && to !== null && to > from;
  if (c.key.endsWith("_floor")) return from !== null && (to === null || to < from);
  if (c.key.startsWith("counterparty:")) return c.from === "blocked" && c.to === "allowed";
  if (c.key === "freeze" || c.key.startsWith("stop.") || c.key.startsWith("pause.")) return c.from === "on" && c.to !== "on";
  return true;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "12 Nov 2026, 23:59 UTC": the same on every phone, whatever its time zone. */
function utcMinute(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/**
 * What a lift of a stop ends, for the person who signs it: which stop, what set it and when, as its terms name it
 * (lifts_stop, lifts_agent_stops: src/policy/emergencyStop.ts). One that names none is refused when it runs, and says so.
 */
export function stopsLifted(t: Record<string, unknown>, lang: "en" | "nl" = "en"): [string, string][] {
  const nl = lang === "nl", agents = isObj(t.lifts_agent_stops) ? t.lifts_agent_stops : {};
  return arr(t.changes).filter(isObj).filter((c) => (c.key === "freeze" || /^(stop|pause)\./.test(str(c.key))) && c.from === "on" && c.to !== "on").map((c) => {
    const ref = str(c.key === "freeze" ? t.lifts_stop : agents[str(c.key)]), i = ref.lastIndexOf("@"), by = ref.slice(0, i), when = utcMinute(ref.slice(i + 1));
    const how = by === "velocity" ? (nl ? "automatisch gestopt" : "stopped automatically") : by === "incident" ? (nl ? "gestopt na een incident" : "stopped after an incident")
      : by === "setting" ? (nl ? "gezet als instelling" : "set as a setting") : `${nl ? "getekend als" : "signed as"} ${by}`;
    const said = i < 1 ? (nl ? "niet genoemd, dus deze opheffing wordt geweigerd" : "not named, so this lift will be refused") : `${how}, ${nl ? when.replace(/ (Mar|May|Oct) /, (m) => ({ " Mar ": " mrt ", " May ": " mei ", " Oct ": " okt " })[m]!).replace(/ [A-Z][a-z]{2} /, (m) => m.toLowerCase()) : when}`;
    return [nl ? "Heft alleen deze stop op" : "Ends only this stop", `${str(c.label)}: ${said}`];
  });
}

/** A signed deadline in seconds, in words; a value that is no time is shown as it is (it is then also a problem above). */
function untilWords(seconds: string): string {
  const d = new Date(Number(seconds) * 1000);
  return Number.isFinite(d.getTime()) ? utcMinute(d.toISOString()) : seconds;
}

/** The account calls an owners_execute may carry (src/metal/ownersExecute.ts OWNER_CALL_SELECTORS; a test keeps them equal). */
export const OWNER_SELECTORS = { bind: "0x240c29bb", replace: "0x2f2c2052", revoke: "0xb75c7dc6" } as const;

/**
 * A warning when the amount to sign is not written in the invoice's own total line as shown (red team round 3: the line
 * said USD 2,400.00 while USD 24,000.00 was to be paid). Any notation counts ("2,400.00", "2.400,00", "2 400,00",
 * "2'400.00"): the digits of a number in the line, separators aside, are the amount's.
 */
function amountNotInLine(t: Obj, cur: string): string[] {
  if (t.document_total_line === undefined) return [];
  const want = str(t.amount).replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const numbers = (str(t.document_total_line).match(/\d[\d.,'\u2019\u02bc \u00a0\u202f]*\d/g) ?? []).map((n) => n.replace(/\D/g, "").replace(/^0+(?=\d)/, ""));
  return want && numbers.includes(want) ? [] : [`The amount ${cur} ${money(t.amount)} is not written in the invoice's own total line shown above; check the document before you approve`];
}

/** The fields a correction can name (src/ap/correct.ts), in English; any other name in the terms is shown as it is written. */
const CORRECTED: Record<string, string> = {
  vendor: "supplier", invoice_no: "invoice number", issue_date: "invoice date", due_date: "due date", currency: "currency", subtotal: "amount before VAT", tax: "VAT", total: "total",
  iban: "bank account", bic: "BIC", reference: "payment reference", credit_note: "credit note", credits_invoice_no: "invoice it credits",
};
/**
 * What a person changed in the invoice before the payment was filed, from the signed terms: each field as it is now and
 * as Purser read it, so the CFO sees whose word each one is before Face ID. `lang`: in the company's language, from the
 * page's catalogue; without it in English, as the rows of describeTerms are.
 */
function correctedRows(t: Obj, lang?: PhoneLang): [string, string][] {
  return arr(t.document_corrected).filter(isObj).map((x): [string, string] => {
    const f = str(x.field), known = Object.prototype.hasOwnProperty.call(CORRECTED, f);
    const words = (s: string) => (lang && f === "iban" ? s.replace("differs earlier in the number", ph(lang, "ph.corrected_earlier")) : s);
    const v = (s: unknown) => (str(s) ? `\u201c${words(str(s)).slice(0, 140)}\u201d` : lang ? ph(lang, "ph.corrected_none") : "nothing");
    const field = !known ? f.slice(0, 40) : lang ? ph(lang, `ph.corrected.${f}`) : CORRECTED[f]!;
    return lang ? [ph(lang, "ph.corrected", { field }), ph(lang, "ph.corrected_value", { now: v(x.now), read: v(x.read) })] : [`Changed by a person: ${field}`, `${v(x.now)}; Purser read ${v(x.read)}`];
  });
}

/**
 * What a kind's terms say, and (terms v3, P08-014) what they bind beyond it, as rows the person reads before signing:
 * the company they are for (tenant), the CFO policy they were filed under, and which payout of the bill this is.
 */
export function describeTerms(t: Obj, names: Record<string, string>): Facts {
  const f = describeKind(t, names);
  if (str(t.schema) !== "kit11.approval-terms/v3") return f;
  const rows: [string, string][] = [["Company", `ledger ${str(t.tenant)}`], ["Policy version", `filed under CFO policy ${str(t.policy_version).slice(0, 16)}…`]];
  if (t.attempt !== undefined) {
    rows.push(["Attempt", str(t.attempt) === "1" ? "1 (the first payout of this bill)" : `${str(t.attempt)} (an earlier payout of this bill was closed)`]);
  }
  const warnings = str(t.attempt) && str(t.attempt) !== "1" ? [...f.warnings, `This is attempt ${str(t.attempt)} of paying this bill: check that the earlier one was not paid`] : f.warnings;
  return { ...f, rows: [...f.rows, ...rows], warnings };
}

function describeKind(t: Obj, names: Record<string, string>): Facts {
  const nameOf = (a: string) => names[a.toLowerCase()] ?? null;
  const who = (a: string) => (nameOf(a) ? `${nameOf(a)} ${shortAddr(a)}` : shortAddr(a));
  const whoFull = (a: string) => (nameOf(a) ? `${nameOf(a)} ${a}` : a);
  const kind = str(t.kind);

  if (kind === "mandate_replace") {
    const steps = arr(t.steps).filter(isObj);
    const [q, u, m] = [str(t.query_price), str(t.upstream_price), str(t.margin)];
    const payeesOf = (s: Obj) => arr(s.payees).map(str);
    const warnings: string[] = [];
    for (const s of steps) {
      const payees = payeesOf(s);
      if (payees.length > 1) warnings.push(`The ${str(s.agent)} mandate may pay ${payees.length} addresses`);
      for (const p of payees) if (!nameOf(p)) warnings.push(`The ${str(s.agent)} mandate may pay an address the ledger has no name for: ${p}`);
    }
    const rows: [string, string][] = [["Price per query", `${q} USDZ`], ["Supplier price", `${u} USDZ`], ["Margin per sale", m]];
    for (const s of steps) {
      const spent = s.spent_at_proposal === undefined ? "" : ` (${str(s.spent_at_proposal)} already spent)`;
      rows.push([`Step ${str(s.order)}: ${str(s.agent)} mandate`, `up to ${str(s.cap)} per payment, ${str(s.budget)} in total${spent}`]);
      rows.push([`Step ${str(s.order)}: may pay`, arr(s.payees).map((p) => whoFull(str(p))).join(", ")]);
    }
    rows.push(["All agents' budgets", `${str(t.total_budget)} USDZ in total`]);
    return {
      approvable: true,
      title: `Option ${str(t.option)}: sell at ${q}`,
      sentence: `Sell each query at ${q} USDZ. The supplier now charges ${u}, so each sale earns ${m}.`,
      amount: `${q} USDZ per query`,
      margin: `${m} per sale`,
      recipient: steps.map((s) => `${payeesOf(s).map(who).join(", ")} (${str(s.agent)})`).join("; "),
      rows,
      short: `option ${str(t.option)}: sell at ${q} per query (margin ${m})`,
      warnings,
      label: `Option ${str(t.option)}`,
      big: q,
      unit: "USDZ per query",
    };
  }

  if (kind === "refund_batch") {
    const refunds = arr(t.refunds).filter(isObj);
    const n = refunds.length;
    const sales = `${n} sale${n === 1 ? "" : "s"}`;
    const customer = str(t.customer);
    const payees = [...new Set(refunds.map((r) => str(r.to).toLowerCase()))];
    const elsewhere = payees.filter((p) => p !== customer.toLowerCase());
    return {
      approvable: true,
      title: `Refund ${sales}`,
      sentence: `Refund ${sales} to ${nameOf(customer) ?? shortAddr(customer)}, ${str(t.total)} USDZ in total.`,
      amount: `${str(t.total)} USDZ`,
      margin: null,
      recipient: [customer, ...elsewhere].map(who).join("; "),
      rows: [
        ["Total", `${str(t.total)} USDZ`],
        ["Pays", whoFull(customer)],
        ["Sales", refunds.map((r) => `#${str(r.sale_id)} ${str(r.amount)}`).join(", ")],
        ["Reason", str(t.reason)],
        ...(t.dispute_id ? [["Dispute", str(t.dispute_id)] as [string, string]] : []),
      ],
      short: `refund ${sales}, ${str(t.total)} USDZ`,
      warnings: elsewhere.length ? [`Pays addresses other than the customer: ${elsewhere.join(", ")}`] : [],
      label: `Refund ${sales}`,
      big: money(t.total),
      unit: "USDZ",
    };
  }

  if (kind === "invoice_payment") {
    const cur = str(t.currency) || "EUR";
    const c = isObj(t.conversion) ? t.conversion : null;
    const recipient = `${str(t.beneficiary_name)}, IBAN …${str(t.iban_last4)}, BIC ${str(t.bic)}`;
    const fee = t.fee_max !== undefined ? `at most ${cur} ${money(t.fee_max)} (the real fee is recorded)` : `about ${cur} ${money(t.fee)}`;
    const after = isObj(t.after) ? t.after : {};
    const fx = c ? `${str(c.sell_currency)} ${money(c.sell_amount)} into ${str(c.buy_currency)} ${money(c.buy_amount)}` : null;
    const rows: [string, string][] = [
      ["Amount", `${cur} ${money(t.amount)}`],
      ["Bank fee", fee],
      // Purser as a platform: the account it pays from (red team 6), in the signed terms like a supplier payment's.
      ...platformRows(t, cur),
      ["Pays", recipient],
      ["Invoice", `${str(t.invoice_no)} from ${str(t.vendor)}, reference ${str(t.reference)}`],
      ["Method", str(t.method)],
      ["Conversion", fx ? `${fx} at rate ${str(c!.client_rate)}, quote valid until ${str(c!.valid_to)}` : "none: paid from free EUR"],
      ["After payment", `EUR free above the floor ${money(after.eur_free)}, USD ${money(after.usd_available)}`],
      // The supplier's own words beside the amount (payables inbox): a mismatch with the amount or currency above is visible.
      ...(t.document_total_line !== undefined ? [["On the invoice", `"${str(t.document_total_line).slice(0, 120)}" (currency read from that line: ${str(t.document_currency) || "none code knows"})`] as [string, string]] : []),
      ...correctedRows(t),
      ...payeeCheckRows(t),
    ];
    const docWarn = [
      ...(t.document_total_line !== undefined && str(t.document_currency) !== cur ? [`The invoice's own total line reads ${str(t.document_currency) || "no currency code knows"}, not ${cur}`] : []),
      ...amountNotInLine(t, cur),
    ];
    return {
      // Purser's fee rides on this route too (screenshot pass, 9 November): above its cap nothing is signable here.
      approvable: platformWarnings(t).length === 0 && !payeeCheckFacts(t).blocks,
      title: `Pay invoice ${str(t.invoice_no)}`,
      sentence: `Pay ${str(t.vendor)} ${cur} ${money(t.amount)} for invoice ${str(t.invoice_no)} by ${str(t.method) || "SWIFT"}${fx ? `, after converting ${fx}` : ", from free EUR"}.`,
      amount: `${cur} ${money(t.amount)}`,
      margin: null,
      recipient,
      rows,
      short: `pay ${cur} ${money(t.amount)} to ${str(t.beneficiary_name)}`,
      warnings: [...(str(t.vendor) && str(t.vendor) !== str(t.beneficiary_name) ? [`The account holder (${str(t.beneficiary_name)}) is not the vendor on the invoice (${str(t.vendor)})`] : []), ...docWarn, ...platformWarnings(t), ...payeeCheckWarnings(t)],
      label: `Invoice ${str(t.invoice_no)}`,
      big: money(t.amount),
      unit: cur,
    };
  }

  if (kind === "bank_file_payment") {
    // v1.7.0: a SEPA credit transfer the company's own bank executes from a file (pain.001.001.09, src/payouts/bankFile.ts).
    const cur = str(t.currency) || "EUR";
    const cr = isObj(t.creditor) ? t.creditor : {};
    const dr = isObj(t.debtor) ? t.debtor : {};
    const recipient = `${str(cr.name)}, IBAN …${str(cr.iban_last4)}, BIC ${str(cr.bic)}`;
    return {
      approvable: !payeeCheckFacts(t).blocks,
      title: `Pay invoice ${str(t.invoice_no)} by bank file`,
      sentence: `Pay ${str(t.vendor)} ${cur} ${money(t.amount)} for invoice ${str(t.invoice_no)} by SEPA credit transfer from ${str(dr.name)}'s account ${str(dr.iban)}, in one pain.001 file the company's own bank executes.`,
      amount: `${cur} ${money(t.amount)}`,
      margin: null,
      recipient,
      rows: [
        ["Amount", `${cur} ${money(t.amount)}`],
        ["Pays", recipient],
        ["Paid from", `${str(dr.name)}, IBAN ${str(dr.iban)}${str(dr.bic) ? `, BIC ${str(dr.bic)}` : ""}`],
        ["Invoice", `${str(t.invoice_no)} from ${str(t.vendor)}, reference ${str(t.reference)}`],
        // A bill of the payables inbox: the supplier's own words beside the amount, and what a person changed in them.
        ...(t.document_total_line !== undefined ? [["On the invoice", `"${str(t.document_total_line).slice(0, 120)}" (currency read from that line: ${str(t.document_currency) || "none code knows"})`] as [string, string]] : []),
        ...correctedRows(t),
        ["Rail", `bank file (${str(t.format) || "pain.001.001.09"}), requested execution ${str(t.requested_execution_date)}: Purser writes the file once, the company's bank sends it`],
        ...payeeCheckRows(t),
      ],
      short: `file ${cur} ${money(t.amount)} to ${str(cr.name)}`,
      warnings: [
        ...(str(t.vendor) && str(t.vendor) !== str(cr.name) ? [`The account holder (${str(cr.name)}) is not the vendor on the invoice (${str(t.vendor)})`] : []),
        ...(t.document_total_line !== undefined && str(t.document_currency) !== cur ? [`The invoice's own total line reads ${str(t.document_currency) || "no currency code knows"}, not ${cur}`] : []),
        ...amountNotInLine(t, cur),
        ...payeeCheckWarnings(t),
      ],
      label: `Invoice ${str(t.invoice_no)}`,
      big: money(t.amount),
      unit: cur,
    };
  }

  if (kind === "supplier_payment") {
    // A supplier paid in the invoice's own currency on its route (src/payouts/plan.ts).
    const cur = str(t.currency);
    const overCap = platformWarnings(t).length > 0 || payeeCheckFacts(t).blocks;
    const c = isObj(t.conversion) ? t.conversion : null;
    const fx = c ? `${str(c.sell_currency)} ${money(c.sell_amount)} into ${str(c.buy_currency)} ${money(c.buy_amount)}` : null;
    const recipient = `${str(t.beneficiary_name)}, ${str(t.account)}`;
    const how = `${str(t.method)}${str(t.clearing) ? ` (${str(t.clearing)})` : ""}`;
    return {
      approvable: !overCap,
      title: `Pay invoice ${str(t.invoice_no)}`,
      sentence: `Pay ${str(t.vendor)} ${cur} ${money(t.amount)} for invoice ${str(t.invoice_no)} by ${how}${fx ? `, after converting ${fx}` : `, from the ${cur} balance`}.`,
      amount: `${cur} ${money(t.amount)}`,
      margin: null,
      recipient,
      rows: [
        ["Amount", `${cur} ${money(t.amount)}`],
        // A route with no fee to hold back says so, rather than "at most USD 0.00 held back" (red team 6).
        ["Fee reserve", centsOf(t.fee_reserve) ? `at most ${cur} ${money(t.fee_reserve)} held back for Airwallex's fee (the real fee is recorded)` : "none: no Airwallex fee is expected on this route (the real fee is recorded)"],
        // Purser as an Airwallex platform (docs/airwallex-platform.md): which account pays, Purser's own fee and where it
        // goes, and the total, never hidden.
        ...platformRows(t, cur),
        ["Pays", recipient],
        ["Invoice", `${str(t.invoice_no)} from ${str(t.vendor)}, reference ${str(t.reference)}`],
        ["Method", how],
        ["Conversion", fx ? `${fx} at rate ${str(c!.client_rate)}, quote valid until ${str(c!.valid_to)}` : `none: paid from the ${cur} balance`],
        // The supplier's own words beside the amount (payables inbox): a mismatch with the amount or currency above is visible.
        ...(t.document_total_line !== undefined ? [["On the invoice", `"${str(t.document_total_line).slice(0, 120)}" (currency read from that line: ${str(t.document_currency) || "none code knows"})`] as [string, string]] : []),
        ...correctedRows(t),
        ...payeeCheckRows(t),
      ],
      short: `pay ${cur} ${money(t.amount)} to ${str(t.beneficiary_name)}`,
      warnings: [
        ...(str(t.vendor) && str(t.vendor) !== str(t.beneficiary_name) ? [`The account holder (${str(t.beneficiary_name)}) is not the vendor on the invoice (${str(t.vendor)})`] : []),
        ...(t.document_total_line !== undefined && str(t.document_currency) !== cur ? [`The invoice's own total line reads ${str(t.document_currency) || "no currency code knows"}, not ${cur}`] : []),
        ...amountNotInLine(t, cur),
        ...platformWarnings(t),
        ...payeeCheckWarnings(t),
      ],
      label: `Invoice ${str(t.invoice_no)}`,
      big: money(t.amount),
      unit: cur,
    };
  }

  if (kind === "policy_change") {
    const changes = arr(t.changes).filter(isObj);
    // Off is off for the rule by which invoices are paid by themselves (src/policy/selfPayRule.ts), and no "no limit".
    const shown = (v: unknown, key?: unknown) => str(v) || (key === "ap.self_pay" ? "off" : "no extra limit");
    const one = changes.length === 1 ? changes[0]! : null;
    return {
      approvable: true,
      title: "Policy change",
      sentence: `${one ? `Change ${str(one.label)} from ${shown(one.from, one.key)} to ${shown(one.to, one.key)}` : `Change ${changes.length} policy settings`}. Reason: ${str(t.reason)}.`,
      amount: one ? shown(one.to, one.key) : `${changes.length} settings`,
      margin: null,
      recipient: "nobody: no money moves",
      rows: [...changes.map((c) => [str(c.label), `${shown(c.from, c.key)} → ${shown(c.to, c.key)}`] as [string, string]), ...stopsLifted(t), ...startsRow(t), ["Reason", str(t.reason)]],
      short: "this policy change",
      // Switching segregation of duties off is said in so many words, not as one more setting that loosens.
      warnings: changes.filter((c) => policyLoosens({ key: str(c.key), from: str(c.from), to: str(c.to) })).map((c) => (str(c.key) === "approval.policy_sod_eur" && str(c.to) === ""
        ? "Turns off segregation of duties: one person alone could then loosen the CFO policy" : `This loosens ${str(c.label)}`)),
      amountLabel: "New value",
      label: "Policy change",
      big: one ? shown(one.to, one.key) : String(changes.length),
      unit: one ? str(one.label) : "settings",
    };
  }

  if (kind === "payee_change") {
    const v = (isObj(t.verification) ? t.verification : {}) as Obj;
    const iban = str(t.new_iban);
    return {
      approvable: true, title: "Supplier bank details",
      sentence: `Pay ${str(t.vendor)} from now on to IBAN ${iban.replace(/(.{4})/g, "$1 ").trim()} (BIC ${str(t.new_bic)}) instead of the account ending ${str(t.old_iban_last4)}. ${str(v.by)} recorded that the supplier confirmed it: ${str(v.how)}.`,
      amount: "0.00 (nothing moves now)", margin: null, recipient: `${str(t.vendor)}, account ending ${iban.slice(-4)}`,
      rows: [["Supplier", str(t.vendor)], ["Old account", `…${str(t.old_iban_last4)}`], ["New IBAN", iban], ["New BIC", str(t.new_bic)], ["Verified by", str(v.by)], ["How", str(v.how)]],
      short: "this bank-detail change",
      warnings: ["Changed bank details are how invoice fraud works. Approve only if the new IBAN matches what the supplier told you on a number you already had."],
      amountLabel: "Moves now", label: "Bank details", big: `…${iban.slice(-4)}`, unit: "new account",
    };
  }

  if (kind === "payee_add" && isObj(t.bank) && !str(t.bank.iban)) {
    // A supplier without an IBAN (US, China, UK): the full account number and routing code the CFO approves.
    const v = (isObj(t.verification) ? t.verification : {}) as Obj;
    const a = (isObj(t.address) ? t.address : {}) as Obj;
    const b = t.bank;
    const number = str(b.accountNumber);
    const routing = str(b.routingType) === "aba" ? `ABA ${str(b.routingValue)}` : str(b.routingType) === "sort_code" ? `sort code ${str(b.routingValue).replace(/^(\d\d)(\d\d)(\d\d)$/, "$1-$2-$3")}` : str(b.routingType) ? `${str(b.routingType)} ${str(b.routingValue)}` : "";
    const where = [routing, str(b.swiftCode) ? `BIC ${str(b.swiftCode)}` : ""].filter(Boolean).join(", ");
    return {
      approvable: true, title: "New supplier",
      sentence: `Add ${str(t.vendor)} as a supplier, paid in ${str(b.currency)} by ${str(b.method)} to account ${number} (${where}, ${str(b.country)}). ${str(v.by)} recorded that the supplier confirmed it: ${str(v.how)}.`,
      amount: "0.00 (nothing moves now)", margin: null, recipient: `${str(t.vendor)}, account ending ${number.slice(-4)}`,
      rows: [["Supplier", str(t.vendor)], ["Account number", number], ["Routing", where], ["Bank country", str(b.country)], ["Paid in", `${str(b.currency)} by ${str(b.method)}${str(b.clearing) ? ` (${str(b.clearing)})` : ""}`],
        ["Address", `${str(a.street)}, ${str(a.postcode)} ${str(a.city)}`], ["Verified by", str(v.by)], ["How", str(v.how)]],
      short: "this new supplier",
      warnings: ["A supplier's own invoice is how invoice fraud works. Approve only if the account matches what the supplier told you on a number you already had."],
      amountLabel: "Moves now", label: "New supplier", big: `…${number.slice(-4)}`, unit: "new supplier",
    };
  }

  if (kind === "payee_add") {
    const v = (isObj(t.verification) ? t.verification : {}) as Obj;
    const a = (isObj(t.address) ? t.address : {}) as Obj;
    const iban = str(t.iban);
    // Terms from the payout routes carry the currency and method the supplier is paid in; older ones only the IBAN.
    const b = (isObj(t.bank) ? t.bank : null) as Obj | null;
    const paidIn = b ? `${str(b.currency)} by ${str(b.method)}${str(b.clearing) ? ` (${str(b.clearing)})` : ""}` : "";
    return {
      approvable: true, title: "New supplier",
      sentence: `Add ${str(t.vendor)} as a supplier, paid${paidIn ? ` in ${paidIn}` : ""} to IBAN ${iban.replace(/(.{4})/g, "$1 ").trim()} (BIC ${str(t.bic) || "none"}). ${str(v.by)} recorded that the supplier confirmed it: ${str(v.how)}.`,
      amount: "0.00 (nothing moves now)", margin: null, recipient: `${str(t.vendor)}, account ending ${iban.slice(-4)}`,
      rows: [["Supplier", str(t.vendor)], ["IBAN", iban], ["BIC", str(t.bic)], ...(paidIn ? [["Paid in", paidIn] as [string, string]] : []), ["Address", `${str(a.street)}, ${str(a.postcode)} ${str(a.city)}`], ["Verified by", str(v.by)], ["How", str(v.how)]],
      short: "this new supplier",
      warnings: ["A supplier's own invoice is how invoice fraud works. Approve only if the IBAN matches what the supplier told you on a number you already had."],
      amountLabel: "Moves now", label: "New supplier", big: `…${iban.slice(-4)}`, unit: "new supplier",
    };
  }

  if (kind === "quarantine_release") {
    const back = str(t.action) === "return";
    return {
      approvable: true, title: back ? "Return a held payment" : "Accept a held payment",
      sentence: back
        ? `Send the ${str(t.amount)} test USD that Alta held in quarantine back to its sender ${str(t.originator)}. Nothing else moves.`
        : `Accept the ${str(t.amount)} test USD from ${str(t.originator)}, held by Alta in quarantine, into the sweep wallet. Only accept it if you know who sent it and why.`,
      amount: `${str(t.amount)} test USD`, margin: null, recipient: back ? str(t.originator) : `the sweep wallet ${str(t.to)}`,
      rows: [["From", str(t.originator)], ["Amount", `${str(t.amount)} test USD`], ["Goes to", back ? `its sender ${str(t.to)}` : `the sweep wallet ${str(t.to)}`], ["Held in", `transaction ${str(t.tx_hash).slice(0, 10)}…`]],
      short: back ? "returning it" : "accepting it", warnings: back ? [] : ["Money from someone you do not know can be a mistake or an attempt to mix funds with yours."],
      amountLabel: back ? "Returns" : "Accepts", label: "Held payment", big: str(t.amount), unit: "test USD",
    };
  }

  if (kind === "task_card") {
    const mccs = Array.isArray(t.merchant_categories) ? t.merchant_categories.map(str).join(", ") : "";
    const where = mccs === "4511" ? "an airline" : mccs === "7011" ? "a hotel" : mccs === "4112" ? "a railway" : mccs === "5734" ? "a software or data seller" : "a merchant";
    const ends = utcMinute(str(t.valid_until));
    const by = str(t.asked_by);
    // D22: one of Northwind's own agents may ask for a single-use card for a one-off purchase it chose to make.
    const own = by.startsWith("agent:") ? `the ${by.slice(6).charAt(0).toUpperCase()}${by.slice(7)} agent` : null;
    const asked = by === "cfo-at-runner" ? "you, at the runner" : own ?? (by.startsWith("ext:") ? `outside agent ${by}` : "someone with the dashboard link");
    const check = by === "cfo-at-runner" ? "Purser read this from your own message."
      : own ? `${own.charAt(0).toUpperCase()}${own.slice(1)} chose this purchase and asked for the card; it cannot pay before you approve, and the card pays once.`
      : by.startsWith("ext:") ? `An outside agent (${by}) asked for this card, not you. Approve only if you expect it.`
      : "This came from a chat message sent with the dashboard link: your phone, or anyone you gave the viewer link. Approve only if you sent it.";
    return {
      approvable: true, title: "Task card",
      sentence: `Issue a single-use virtual card at Airwallex for a ${str(t.label).toLowerCase()}: one purchase of at most ${money(t.amount)} EUR at ${where} (merchant category ${mccs}), until ${ends}. For: ${str(t.purpose)}.`,
      amount: `${money(t.amount)} EUR at most, once`, margin: null, recipient: `${where} (merchant category ${mccs})`,
      rows: [["For", str(t.purpose)], ["Asked by", asked], ["Most", `${money(t.amount)} EUR`], ["Pays", "one purchase, then Airwallex declines"], ["Merchant category", mccs], ["Ends", ends]],
      short: "this task card", warnings: [`${check} Check the amount and the end date before you approve.`],
      amountLabel: "Card limit", label: str(t.label), big: money(t.amount), unit: "EUR, one purchase",
    };
  }

  if (kind === "airi_purchase") {
    // The Airi rail (src/airi/purchase.ts): the CFO signs agent, amount, currency, merchant and items. Airi's own tap
    // (the wallet owner's passkey in Airi) comes after this, for the same mandate.
    const m = isObj(t.merchant) ? t.merchant : {};
    const items = arr(t.items).filter(isObj).map((i) => `${str(i.quantity)} × ${str(i.name)} at ${money(i.unit_price)}`).join("; ");
    const agent = str(t.agent);
    return {
      approvable: true, title: "Airi purchase",
      sentence: `Let the ${agent} agent pay ${str(t.currency)} ${money(t.amount)} to ${str(m.name)} (${str(m.url)}) with a card credential from Airi for this one purchase, for: ${str(t.description)}.`,
      amount: `${str(t.currency)} ${money(t.amount)}`, margin: null, recipient: `${str(m.name)}, ${str(m.country)}`,
      rows: [["Agent", agent], ["Amount", `${str(t.currency)} ${money(t.amount)}`], ["Merchant", `${str(m.name)} (${str(m.url)})`], ["Items", items], ["For", str(t.description)]],
      short: "this Airi purchase",
      warnings: ["After your Face ID, Airi asks the wallet owner to confirm the same purchase with a passkey; Purser re-checks these exact terms before it asks Airi for the card."],
      amountLabel: "Pays", label: "Airi purchase", big: money(t.amount), unit: str(t.currency),
    };
  }

  if (kind === "icc_purchase") {
    // The ICC rail (src/icc/purchase.ts): the CFO signs agent, amount, currency, merchant, items and the expiry. A
    // payment credential is requested within those terms and the flow stops before checkout: nothing is paid.
    const m = isObj(t.merchant) ? t.merchant : {};
    const items = arr(t.items).filter(isObj).map((i) => `${str(i.quantity)} × ${str(i.name)} at ${money(i.unit_price)}`).join("; ");
    const agent = str(t.agent);
    return {
      approvable: true, title: "Payment credential request",
      sentence: `Let the ${agent} agent request a payment credential (Purser uses it once) through Intelligent Commerce Connect (sandbox) for at most ${str(t.currency)} ${money(t.amount)} at ${str(m.name)} (${str(m.url)}), for: ${str(t.description)}. Nothing is paid: Purser stops before checkout.`,
      amount: `${str(t.currency)} ${money(t.amount)} at most`, margin: null, recipient: `${str(m.name)}, ${str(m.country)}`,
      rows: [["Agent", agent], ["At most", `${str(t.currency)} ${money(t.amount)}`], ["Merchant", `${str(m.name)} (${str(m.url)})`], ["Items", items], ["For", str(t.description)], ["Ends", str(t.expires_at)]],
      short: "this credential request",
      warnings: ["Purser builds the instruction from these exact terms and compares its own record of it with them before it asks for the credential."],
      amountLabel: "At most", label: "Credential request", big: money(t.amount), unit: str(t.currency),
    };
  }

  if (kind === "agent_onboard") {
    const c = isObj(t.card) ? t.card : {};
    return {
      approvable: true, title: "Company card for an outside agent",
      sentence: `Issue ${str(t.display_name)} (outside agent ${str(t.agent_id)}, connected through the agent API) a virtual company card at Airwallex: at most ${money(c.per_tx)} EUR per purchase and ${money(c.monthly)} EUR per month. For: ${str(t.purpose)}.`,
      amount: `${money(c.monthly)} EUR a month at most`, margin: null, recipient: "merchants the agent pays, within the card's limits",
      rows: [["Agent", `${str(t.display_name)} (${str(t.agent_id)})`], ["For", str(t.purpose)], ["Most per purchase", `${money(c.per_tx)} EUR`], ["Most per month", `${money(c.monthly)} EUR`]],
      short: "this card", warnings: ["This agent is not one of ours. Approve only if you know who runs it and what it buys; its limits then follow your policy, and the emergency stop freezes its card too."],
      amountLabel: "Spending limit", label: "Outside agent", big: money(c.per_tx), unit: "EUR per purchase",
    };
  }

  // Block 1: the approval is the on-chain signature. The passkey signs the account's Execute digest, and the Metal
  // account checks both Face IDs itself; no server key is an owner.
  if (kind === "owners_execute") {
    const a = isObj(t.action) ? t.action : {};
    const digest = str(t.onchain_digest);
    const calls = arr(t.calls).filter(isObj);
    const c = calls[0] ?? {};
    const exp = Math.floor(Date.parse(str(t.expires_at)) / 1000), until = Number(str(t.valid_until));
    let laneOk: boolean;
    try { laneOk = /^\d+$/.test(str(t.nonce)) && (BigInt(str(t.nonce)) >> BigInt(255)) === BigInt(0); } catch { laneOk = false; }
    // The three changes this page knows. Anything else is not approvable, and is never shown as one of them.
    const what = str(a.what);
    const verb = what === "bind" ? "Bind" : what === "replace" ? "Replace" : what === "revoke" ? "Revoke" : null;
    const selector = what === "bind" || what === "replace" || what === "revoke" ? OWNER_SELECTORS[what] : null;
    const amount = (v: unknown) => /^\d+\.\d{2}$/.test(str(v));
    // A replace names the mandate it ends and that mandate's limits, so the new ones can be read beside the old.
    const replaces = what === "replace" && /^0x[0-9a-fA-F]{64}$/.test(str(a.replaces)) && amount(a.was_cap) && amount(a.was_budget);
    // What the page itself can check without decoding the call (the runner decodes it and compares cap, budget, payee).
    // A change the page does not know has no list of its own: the one sentence below says it cannot be signed.
    const problems = [
      ...(/^0x[0-9a-f]{64}$/.test(digest) ? [] : ["The terms carry no valid on-chain digest"]),
      // The phone signs this digest as is, so it must be the one the calls, nonce and deadline it shows give.
      ...(!/^0x[0-9a-f]{64}$/.test(digest) || ownersExecuteDigest(t) === digest ? [] : ["The on-chain digest does not follow from the calls, nonce and deadline shown"]),
      ...(calls.length === 1 && str(c.target).toLowerCase() === str(t.account).toLowerCase() && str(c.value) === "0" ? [] : ["The call does not go to the account itself with no value"]),
      ...(!selector || str(c.call_data).slice(0, 10) === selector ? [] : ["The call is not the mandate change the words name"]),
      ...(what !== "replace" || replaces ? [] : ["The replace does not name the mandate it replaces and its earlier limits"]),
      ...(Number.isSafeInteger(until) && until >= exp && until <= exp + 300 ? [] : ["The signed deadline does not end with this proposal"]),
      ...(laneOk ? [] : ["The nonce is not a two-owner lane"]),
    ];
    const okDigest = verb !== null && problems.length === 0;
    const payee = str(a.payee);
    // "The second owner", never a second person: the other passkey may be a labelled virtual test passkey.
    const lead = `Your Face ID signs this on chain: the business account ${shortAddr(str(t.account))} is owned by two passkeys, yours and the second owner's, and runs this only with both.`;
    const cap = replaces ? `${str(a.cap)} USDZ (${str(a.was_cap)} before)` : `${str(a.cap)} USDZ`;
    const budget = replaces ? `${str(a.budget)} USDZ (${str(a.was_budget)} before)` : `${str(a.budget)} USDZ`;
    return {
      approvable: okDigest,
      title: verb ? `${verb} the ${str(a.agent)} mandate, signed on chain` : "An on-chain change this page does not know",
      sentence: !verb ? "This is not a bind, a replace or a revoke of a mandate. It cannot be signed on this page."
        : what === "revoke" ? `${lead} It ends the mandate that allowed up to ${str(a.cap)} per payment, ${str(a.budget)} in total, to ${str(a.payee_name)} only.`
        : replaces ? `${lead} It replaces the mandate in one step: up to ${str(a.cap)} per payment (${str(a.was_cap)} before), ${str(a.budget)} in total (${str(a.was_budget)} before), to ${str(a.payee_name)} only.`
        : `${lead} Up to ${str(a.cap)} per payment, ${str(a.budget)} in total, to ${str(a.payee_name)} only.`,
      // A replace changes the limit per payment first of all: that is the amount the first screen shows, old beside new.
      // A revoke approves no money: the first screen says which budget ends. An unknown change shows no amount at all.
      amount: !verb ? "" : replaces ? cap : what === "revoke" ? `${str(a.budget)} USDZ` : `${str(a.budget)} USDZ in total`, margin: null, recipient: `${str(a.payee_name)} ${shortAddr(payee)}`,
      rows: [["Account", str(t.account)], ["Mandate", str(a.mandate)], ...(replaces ? [["Replaces", str(a.replaces)] as [string, string]] : []), ["Per payment", cap], ["Budget", budget], ["May pay", whoFull(payee)],
        ["Signed on chain", "the account's Execute digest (what your passkey signs)"], ["Digest", digest], ["Valid until", untilWords(str(t.valid_until))]],
      short: "the on-chain mandate change", warnings: problems.map((w) => `${w}; this cannot be signed`),
      ...(replaces ? { amountLabel: "Per payment" } : what === "revoke" ? { amountLabel: "Ends a budget of" } : {}),
      label: "On chain", big: !verb ? "" : replaces ? str(a.cap) : str(a.budget), unit: !verb ? "" : replaces ? "USDZ per payment" : what === "revoke" ? "USDZ budget, ended" : "USDZ budget",
    };
  }

  if (kind === "payment_batch") {
    // One Face ID for many payments (src/policy/batch.ts): every line is shown, with each line's own warnings, which
    // account pays it and Purser's fee and where it goes (red team 6: the batch view hid both).
    const lines = arr(t.lines).filter(isObj).map((l) => ({ id: str(l.proposal_id), terms: isObj(l.terms) ? l.terms : {} as Obj }));
    const signedTotals = isObj(t.totals) ? Object.fromEntries(Object.entries(t.totals).map(([c, v]) => [c, str(v)])) : {};
    // The totals the lines add up to, Purser's fees included; any other total in the batch makes it unsignable here.
    const sums: Record<string, number> = {};
    let unreadable = false;
    for (const l of lines) {
      const o = outflowOf(l.terms);
      if (!o) { unreadable = true; continue; }
      sums[o.currency] = (sums[o.currency] ?? 0) + o.cents;
    }
    const computed = Object.fromEntries(Object.keys(sums).sort().map((c) => [c, fromCentsStr(sums[c]!)]));
    const totalsAgree = !unreadable && JSON.stringify(computed) === JSON.stringify(Object.fromEntries(Object.keys(signedTotals).sort().map((c) => [c, signedTotals[c]])));
    const totals = Object.entries(computed).map(([c, v]) => `${c} ${money(v)}`);
    const each = lines.map((l) => ({ ...l, f: describeTerms(l.terms, names) }));
    const n = lines.length;
    const lineWords = (lt: Obj, f: Facts) => {
      const fee = isObj(lt.platform_fee) ? ` + Purser-vergoeding ${str(lt.platform_fee.currency)} ${money(lt.platform_fee.amount)} (${(Number(str(lt.platform_fee.bps)) / 100).toFixed(2)}%) naar ${str(lt.platform_fee.to_account)}` : "";
      const from = isObj(lt.paying_account) ? `; betaald van ${payingName(lt.paying_account)} (Airwallex, via Purser), ${str(lt.paying_account.id)}` : "";
      return `${f.amount}${fee} aan ${str(lt.vendor) || str(lt.beneficiary_name)} (factuur ${ownInvoiceNo(lt)})${from}`;
    };
    return {
      approvable: n > 0 && totalsAgree && each.every((e) => e.f.approvable),
      title: `Betaal ${n} factu${n === 1 ? "ur" : "ren"} in één keer`,
      sentence: `Eén Face ID keurt deze ${n} betaling${n === 1 ? "" : "en"} goed, elk precies zoals hieronder; elke betaling wordt los uitgevoerd en los gecontroleerd.`,
      amount: totals.join(" · "), margin: null,
      recipient: [...new Set(each.map((e) => str(e.terms.beneficiary_name) || str(e.terms.vendor)))].join("; "),
      rows: each.map((e) => [e.id, lineWords(e.terms, e.f)] as [string, string]),
      short: `${n} betalingen`,
      warnings: [
        ...(totalsAgree ? [] : [`Niet goedkeuren: het totaal in deze batch (${Object.entries(signedTotals).map(([c, v]) => `${c} ${money(v)}`).join(" · ")}) is niet de som van de regels plus de Purser-vergoedingen (${totals.join(" · ")})`]),
        ...each.flatMap((e) => e.f.warnings.map((w) => `${ownInvoiceNo(e.terms) || e.id}: ${w}`)),
      ],
      amountLabel: "Totaal", label: `Batch van ${n}`, big: totals[0] ?? "", unit: "",
    };
  }

  if (kind === "mcp_firewall_call") {
    // A call to another finance MCP server, held by Purser's approval firewall (src/mcpFirewall/firewall.ts): every line
    // from the hashed terms, every argument it would forward included (signed into the terms in canonical form, checked
    // against their SHA-256 in checkOption, shown as text). Approvable only when the amount and the arguments are readable.
    const moves = str(t.action) === "money_out";
    const amountOk = moves ? /^\d+\.\d{2}$/.test(str(t.amount)) && /^[A-Z]{3}$/.test(str(t.currency)) : t.amount === null && t.currency === null;
    const amount = moves ? `${str(t.currency)} ${money(t.amount)}` : "0.00 (nothing moves now)";
    const args = firewallArguments(t);
    return {
      approvable: amountOk && args !== null && str(t.payee) !== "" && /^[0-9a-f]{64}$/.test(str(t.arguments_sha256)),
      title: moves ? `Pay through ${str(t.tool)}` : `Change a payee through ${str(t.tool)}`,
      sentence: `An AI client asked ${str(t.upstream)} to run ${str(t.tool)}; Purser's approval firewall held it. With your Face ID it is forwarded once, with exactly the arguments listed here, every argument and nothing else, and never again.`,
      amount, margin: null, recipient: shownText(str(t.payee)),
      rows: [["Tool", str(t.tool)], ["Upstream", str(t.upstream)], ["Payee", shownText(str(t.payee))], ...(t.reference === null ? [] : [["Reference", shownText(str(t.reference))] as [string, string]]),
        ...(args ?? []), ["Arguments (exactly as forwarded)", shownText(str(t.arguments))], ["Arguments (SHA-256)", str(t.arguments_sha256)]],
      short: `the held ${str(t.tool)} call`,
      warnings: [...(amountOk ? [] : ["The amount cannot be read; this cannot be signed"]),
        ...(args !== null ? [] : ["The arguments that would be forwarded are not in the signed terms in a form this page can show; this cannot be signed"]),
        ...(moves ? [] : ["Changed payee details are how payment fraud works. Approve only if the payee matches what they told you on a number you already had."])],
      ...(moves ? {} : { amountLabel: "Moves now" }),
      label: "MCP firewall", big: moves ? money(t.amount) : "0.00", unit: moves ? str(t.currency) : "nothing moves now",
    };
  }

  if (kind === "dev_test") {
    return {
      approvable: true, title: str(t.label), sentence: `${str(t.purpose)}. Approving it records the approval and moves no money.`,
      amount: "0.00 (nothing moves)", margin: null, recipient: "nobody", rows: [["Purpose", str(t.purpose)], ["Moves", "nothing"]],
      short: "the dev test", warnings: [], label: "Dev test", big: "0.00", unit: "nothing moves",
    };
  }

  return {
    approvable: false, title: `Proposal of kind ${kind || "unknown"}`, sentence: "This kind of proposal cannot be approved on the phone.",
    amount: "", margin: null, recipient: "", rows: [], short: kind, warnings: [], label: kind || "unknown", big: "", unit: "",
  };
}

const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The agent behind a proposal, for the first line of the approval view: from the hashed terms where they name one
 * (who asked for a task card, the agent an Airi purchase or a mandate is for), else who proposed it (runner-signed).
 */
export function agentOf(createdBy: string, t: Obj): string {
  const kind = str(t.kind);
  if (kind === "task_card") {
    const by = str(t.asked_by);
    if (by === "cfo-at-runner") return "None: you asked at the runner";
    if (by.startsWith("agent:")) return `${cap1(by.slice(6))} agent`;
    if (by.startsWith("ext:")) return `Outside agent ${by.slice(4)}`;
    return "None: a chat message with the dashboard link";
  }
  if (kind === "agent_onboard") return `${str(t.display_name)} (outside agent ${str(t.agent_id)})`;
  if ((kind === "airi_purchase" || kind === "icc_purchase") && str(t.agent)) return `${cap1(str(t.agent))} agent`;
  if (kind === "owners_execute" && isObj(t.action) && str(t.action.agent)) return `${cap1(str(t.action.agent))} agent`;
  // A payment the payables inbox filed (its terms carry the invoice's own total line): named as the inbox (S6).
  if ((kind === "invoice_payment" || kind === "supplier_payment") && (str(t.source) === "payables_inbox" || t.document_total_line !== undefined)) return "Payables inbox";
  if (createdBy === "human") return "None: a change made by a person";
  if (createdBy === "system" || createdBy === "") return "Purser";
  if (createdBy.startsWith("ext:")) return `Outside agent ${createdBy.slice(4)}`;
  return `${cap1(createdBy)} agent`;
}

/**
 * Why this waits for the CFO, in one line: the rule that sends it here, from the hashed terms and the runner-signed
 * policy; and when two people must approve it, that too.
 */
export function whyYou(t: Obj, policy: { key: string; value: string }[] = [], fourEyes?: { approved_by: string[]; why?: string }): string {
  const val = (k: string) => policy.find((e) => e.key === k)?.value ?? "";
  const kind = str(t.kind);
  const [each, perDispute, cardEur] = [val("approval.refund_each"), val("approval.refund_per_dispute"), val("approval.task_card_eur")];
  const why = kind === "mandate_replace" ? "It changes what agents may pay on chain, and a mandate changes only with your Face ID."
    : kind === "refund_batch" ? (each && perDispute ? `Your policy sends refunds above ${each} USDZ each, or ${perDispute} per dispute, to you.` : "Your policy sends refunds above its limits to you.")
    : kind === "invoice_payment" || kind === "supplier_payment" ? "A supplier is paid from the Airwallex account only with your Face ID."
    : kind === "policy_change" ? "The CFO policy changes only with your Face ID."
    : kind === "payee_change" ? "A supplier's bank details change only with your Face ID."
    : kind === "payee_add" ? "A new supplier is paid only after your Face ID."
    : kind === "quarantine_release" ? "Money Alta held in quarantine moves only with your Face ID."
    : kind === "task_card" ? (cardEur ? `Without your Face ID, a task card is issued only when you ask at the runner, up to ${cardEur} EUR.` : "A task card is issued only with your Face ID.")
    : kind === "airi_purchase" ? "An agent's purchase through Airi starts only with your Face ID."
    : kind === "icc_purchase" ? "A payment credential is requested for an agent only with your Face ID."
    : kind === "agent_onboard" ? "An outside agent gets a company card only with your Face ID."
    : kind === "owners_execute" ? "The business account on chain runs this only with both owners' passkeys."
    : kind === "dev_test" ? "It checks Face ID on this phone; nothing moves."
    : kind === "mcp_firewall_call" ? "The MCP approval firewall forwards a call that moves money or changes a payee only with your Face ID."
    : "This kind of proposal cannot be approved on the phone.";
  if (!fourEyes) return why;
  const so = fourEyes.approved_by.length ? ` Approved so far: ${fourEyes.approved_by.join(", ")}.` : "";
  // An owners_execute needs the account's two owners, which its own line says; the second may be a labelled virtual test passkey.
  if (kind === "owners_execute") return `${why}${so}`;
  // 30 Nov: an amount far above what the payee is usually paid says so, from the signed terms (else the runner's signed line).
  const unusual = twoPeopleWords(t) ?? (fourEyes.why ? str(fourEyes.why) : null);
  return unusual ? `${why} It needs two people: ${unusual}.${so}` : `${why} It needs two people (four eyes).${so}`;
}

/**
 * Why a supplier payment needs a second person, from its signed terms (two_people, which the runner's
 * src/policy/usualAmount.ts writes: more than the CFO's multiple of the median of what its payee was last paid); null
 * when the terms carry no such requirement.
 */
export function twoPeopleWords(t: Obj): string | null {
  if (t.two_people === undefined || t.two_people === null) return null;
  const tp = isObj(t.two_people) ? t.two_people : {};
  if (!str(tp.usual) || !str(tp.multiple)) return "its signed terms ask for two people";
  const cur = str(tp.currency) || str(t.currency);
  return `${cur} ${money(t.amount)} is more than ${str(tp.multiple)} times ${str(t.beneficiary_name) || str(t.vendor)}'s usual ${cur} ${money(tp.usual)} (the median of its last ${str(tp.median_of)} paid invoices)`;
}

/** The first line of the approval view: whose approval it needs. An owners_execute names the second owner, not a person. */
export function needsWords(t: Obj, fourEyes?: { approved_by: string[] }): string {
  if (!fourEyes) return "Needs your approval";
  return str(t.kind) === "owners_execute" ? "Needs your approval, and the second owner's" : "Needs your approval, and a second person's";
}

/** After the first of an owners_execute's two signatures: what it waits for, in the account's words (other kinds keep VERDICT's). */
export function cosignedLead(t: Obj): string | undefined {
  return str(t.kind) === "owners_execute" ? "Your Face ID counts. The account runs this only once the second owner's passkey has signed it too." : undefined;
}

const REASON_WORDS: Record<string, string> = { goods_purchased: "Goods purchased", professional_business_services: "Professional or business services" };
/** An Airwallex payout reason code in words ("goods_purchased" reads "Goods purchased"). */
export function reasonWords(code: string): string {
  // Own keys only (30 Nov, Jazzer.js): a code such as "constructor" read through the prototype gave a function.
  const w = Object.prototype.hasOwnProperty.call(REASON_WORDS, code) ? REASON_WORDS[code]! : String(code).replace(/_/g, " ");
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Whether the signed terms themselves say this is test money (the payables inbox's payments: S6). */
export function isTestMoney(t: Obj): boolean {
  return t.test_money === true;
}

/**
 * What the first screen adds for a payment the payables inbox filed, from the signed terms: the supplier's own total
 * line as the invoice wrote it, and the payout reason in words. Nothing for anything else: a Kit 11 invoice payment
 * carries a reason too (src/agents/euroBill.ts), and its first screen stays payee, agent and why (docs/phone-approval.md).
 */
export function firstScreenFacts(t: Obj): [string, string][] {
  // A call held by the MCP approval firewall: every argument it would forward, before Face ID (finding of 2 Dec).
  if (str(t.kind) === "mcp_firewall_call") return firewallArguments(t) ?? [];
  if (!isPayablesPayment(t) && !(str(t.kind) === "bank_file_payment" && t.document_total_line !== undefined)) return [];
  return [
    ...(t.document_total_line !== undefined ? [["On the invoice", `\u201c${str(t.document_total_line).slice(0, 120)}\u201d`] as [string, string]] : []),
    ...correctedRows(t),
    ...(str(t.reason) ? [["Reason", reasonWords(str(t.reason))] as [string, string]] : []),
  ];
}

/** The longest canonical arguments the page shows; the firewall files nothing longer (src/mcpFirewall/firewall.ts). */
const MAX_FIREWALL_ARGUMENTS = 4000;

/**
 * Untrusted text as it is shown: control, bidirectional, zero-width and separator characters written out as \u{…},
 * so nothing an AI client wrote can reorder, hide or break a line the CFO reads. Always drawn as text, never as HTML.
 */
function shownText(s: string): string {
  const hidden = (n: number) => n <= 0x1f || (n >= 0x7f && n <= 0x9f) || n === 0xad || n === 0x61c || n === 0x180e || (n >= 0x200b && n <= 0x200f)
    || (n >= 0x2028 && n <= 0x202e) || (n >= 0x2060 && n <= 0x206f) || n === 0xfeff || (n >= 0xfff9 && n <= 0xfffb);
  let out = "";
  for (const c of s) { const n = c.codePointAt(0)!; out += hidden(n) ? `\\u{${n.toString(16).toUpperCase().padStart(4, "0")}}` : c; }
  return out;
}

/**
 * Every argument of a call held by the MCP approval firewall, from its signed terms (`arguments`, canonical JSON), as
 * [`Argument <path>`, JSON value] lines, nested ones included; null when the terms do not carry readable, canonical
 * arguments (then the call cannot be signed here).
 */
function firewallArguments(t: Obj): [string, string][] | null {
  const a = t.arguments;
  if (typeof a !== "string" || a.length > MAX_FIREWALL_ARGUMENTS) return null;
  let v: unknown;
  try { v = JSON.parse(a); if (canonicalize(v) !== a) return null; } catch { return null; }
  if (!isObj(v)) return null;
  const seg = (k: string) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : JSON.stringify(k));
  const out: [string, string][] = [];
  const walk = (x: unknown, path: string): void => {
    if (Array.isArray(x) && x.length) { x.forEach((y, i) => walk(y, `${path}[${i}]`)); return; }
    if (isObj(x) && Object.keys(x).length) { for (const k of Object.keys(x).sort()) walk(x[k], path ? `${path}.${seg(k)}` : seg(k)); return; }
    out.push([`Argument ${shownText(path)}`, shownText(canonicalize(x))]);
  };
  walk(v, "");
  return out;
}

/** A payment the payables inbox filed (its signed terms say so, or carry the invoice's own total line). */
export function isPayablesPayment(t: Obj): boolean {
  const kind = str(t.kind);
  return (kind === "invoice_payment" || kind === "supplier_payment") && (str(t.source) === "payables_inbox" || t.document_total_line !== undefined);
}

export interface PayablesFacts {
  title: string;
  amount: string;
  /** What the first screen shows, before Face ID: who is paid, from which account, Purser's fee, the total out. */
  first: [string, string][];
  details: [string, string][];
  warnings: string[];
}

/** What the signed terms say of the document itself, in the company's language: its own total line, what a person changed, and what does not fit the amount. */
export function documentFacts(t: Obj, lang: PhoneLang): { facts: [string, string][]; warnings: string[] } {
  const cur = str(t.currency) || "EUR", warnings: string[] = [];
  if (t.document_total_line !== undefined && str(t.document_currency) !== cur) warnings.push(ph(lang, "ph.w_line_currency", { found: str(t.document_currency) || ph(lang, "ph.w_no_currency"), cur }));
  if (amountNotInLine(t, cur).length) warnings.push(ph(lang, "ph.w_amount_not_in_line", { amount: lang === "nl" ? nlMoney(`${cur} ${money(t.amount)}`) : `${cur} ${money(t.amount)}` }));
  return { facts: [...(t.document_total_line !== undefined ? [[ph(lang, "ph.on_invoice"), `\u201c${str(t.document_total_line).slice(0, 120)}\u201d`] as [string, string]] : []), ...correctedRows(t, lang)], warnings };
}

/**
 * A payables payment in the company's language, from its signed terms only (screenshot pass, 9 November: a single
 * payment was all English on a Dutch phone, and the paying account and Purser's fee were only under Details).
 */
export function payablesFacts(t: Obj, lang: PhoneLang): PayablesFacts {
  const cur = str(t.currency) || "EUR";
  const mon = (c: string, v: unknown) => (lang === "nl" ? nlMoney(`${c} ${money(v)}`) : `${c} ${money(v)}`);
  const pct = (bps: unknown) => { const p = (Number(str(bps)) / 100).toFixed(2); return lang === "nl" ? p.replace(".", ",") : p; };
  const supplier = str(t.kind) === "supplier_payment";
  const payee = supplier ? `${str(t.beneficiary_name)}, ${str(t.account)}` : `${str(t.beneficiary_name)}, IBAN …${str(t.iban_last4)}`;
  const doc = documentFacts(t, lang);
  const first: [string, string][] = [[ph(lang, "ph.payee"), payee], ...doc.facts];
  if (isObj(t.paying_account)) first.push([ph(lang, "ph.paid_from"), ph(lang, "ph.paid_from_value", { name: payingName(t.paying_account), id: str(t.paying_account.id) })]);
  if (isObj(t.platform_fee)) {
    const f = t.platform_fee;
    first.push([ph(lang, "ph.fee"), ph(lang, "ph.fee_value", { amount: mon(str(f.currency), f.amount), pct: pct(f.bps), to: str(f.to_account) })]);
    const out = outflowOf(t);
    if (out) first.push([ph(lang, "ph.total_out"), ph(lang, "ph.total_out_value", { amount: mon(cur, fromCentsStr(out.cents)) })]);
  }
  if (str(t.reason)) first.push([ph(lang, "ph.reason"), ph(lang, `ph.reason.${str(t.reason)}`) === `ph.reason.${str(t.reason)}` ? reasonWords(str(t.reason)) : ph(lang, `ph.reason.${str(t.reason)}`)]);
  const c = isObj(t.conversion) ? t.conversion : null;
  const reserve = supplier ? t.fee_reserve : t.fee_max;
  const details: [string, string][] = [
    [ph(lang, "ph.invoice"), ph(lang, "ph.invoice_value", { no: str(t.invoice_no), ref: str(t.reference) })],
    [ph(lang, "ph.method"), `${str(t.method)}${str(t.clearing) ? ` (${str(t.clearing)})` : ""}${!supplier && str(t.bic) ? `, BIC ${str(t.bic)}` : ""}`],
    [ph(lang, "ph.bank_fee"), centsOf(reserve) ? ph(lang, "ph.bank_fee_value", { amount: mon(cur, reserve) }) : ph(lang, "ph.bank_fee_none")],
    [ph(lang, "ph.conversion"), c ? ph(lang, "ph.conversion_value", { sell: mon(str(c.sell_currency), c.sell_amount), buy: mon(str(c.buy_currency), c.buy_amount), rate: str(c.client_rate) }) : ph(lang, "ph.conversion_none", { cur })],
  ];
  const warnings: string[] = [];
  // Terms v3 (P08-014): the company and the CFO policy the payment was filed under, and which payout of the bill it is.
  if (str(t.schema) === "kit11.approval-terms/v3") {
    details.push([ph(lang, "ph.company"), ph(lang, "ph.company_value", { tenant: str(t.tenant) })], [ph(lang, "ph.policy_version"), ph(lang, "ph.policy_version_value", { sha: str(t.policy_version).slice(0, 16) })]);
    if (t.attempt !== undefined) details.push([ph(lang, "ph.attempt"), ph(lang, "ph.attempt_value", { n: str(t.attempt) })]);
  }
  if (str(t.attempt) && str(t.attempt) !== "1") warnings.push(ph(lang, "ph.w_attempt", { n: str(t.attempt) }));
  if (str(t.vendor) && str(t.vendor) !== str(t.beneficiary_name)) warnings.push(ph(lang, "ph.w_holder", { holder: str(t.beneficiary_name), vendor: str(t.vendor) }));
  warnings.push(...doc.warnings);
  if (platformWarnings(t).length) warnings.push(ph(lang, "ph.w_fee_cap", { bps: str(isObj(t.platform_fee) ? t.platform_fee.bps : "") }));
  // v1.7.0: the payee check signed into v2 terms (Verification of Payee); anything but a match is a warning.
  if (isObj(t.payee_check)) {
    const pc = t.payee_check;
    first.push([ph(lang, "ph.payee_check"), `${ph(lang, `ph.payee_check.${str(pc.result)}`)} (${str(pc.checked_at)}, ${str(pc.provider_ref)})`]);
    if (str(pc.result) !== "match") warnings.push(ph(lang, "ph.w_payee_check", { result: str(pc.result) }));
  }
  // 30 Nov: far above what this payee is usually paid, so two people sign it (the signed terms' two_people).
  if (twoPeopleWords(t)) {
    const tp = isObj(t.two_people) ? t.two_people : {};
    warnings.push(str(tp.usual) && str(tp.multiple)
      ? ph(lang, "ph.w_two_people", { amount: mon(cur, t.amount), multiple: str(tp.multiple), payee: str(t.beneficiary_name) || str(t.vendor), usual: mon(str(tp.currency) || cur, tp.usual), n: str(tp.median_of) })
      : ph(lang, "ph.w_two_people_plain"));
  }
  return { title: ph(lang, "ph.pay_invoice", { no: str(t.invoice_no) }), amount: mon(cur, t.amount), first, details, warnings };
}

/** One line of a batch as its signed terms say it: who is paid, on which account (its last four), how much, and what the terms warn about. */
export interface BatchLineCard { id: string; invoice_no: string; payee: string; account: string; amount: string; fee?: string; warnings: string[] }
/** A batch as the CFO reads it before signing; `problem`: why it cannot be signed, in a sentence, and then no page offers a button. */
export interface BatchCard { problem?: string; count: number; totals: string[]; lines: BatchLineCard[] }

/**
 * A payment batch from the terms that are hashed, and from nothing else: every line's payee, amount and account, and the
 * total per currency added up here from those same lines (Purser's fee included). A line that cannot be read, a count or a
 * total in the terms that is not theirs: `problem`. Used by the engine (src/engine/host.ts), the phone page and the tests.
 */
export function batchCard(t: Obj, lang: PhoneLang): BatchCard {
  const mon = (c: string, v: unknown) => (lang === "nl" ? nlMoney(`${c} ${money(v)}`) : `${c} ${money(v)}`);
  const sums = new Map<string, number>();
  const raw = arr(t.lines);
  let unreadable = raw.length === 0;
  const lines = raw.map((l): BatchLineCard => {
    const lt = isObj(l) && isObj(l.terms) ? l.terms : {} as Obj, out = outflowOf(lt), fee = isObj(lt.platform_fee) ? lt.platform_fee : null;
    const payee = shownText(str(lt.beneficiary_name).trim()), account = shownText(lineAccount(lt));
    const kindOk = isObj(l) && str(l.kind) === str(lt.kind) && ["invoice_payment", "supplier_payment"].includes(str(lt.kind));
    if (!kindOk || !out || !/^[A-Z]{3}$/.test(str(lt.currency)) || (fee && str(fee.currency) !== str(lt.currency)) || !payee || !/…[0-9A-Za-z]{4}\b/.test(account)) unreadable = true;
    if (out) sums.set(out.currency, (sums.get(out.currency) ?? 0) + out.cents);
    return {
      id: isObj(l) ? str(l.proposal_id) : "", invoice_no: shownText(ownInvoiceNo(lt)), payee, account, amount: out ? mon(str(lt.currency), lt.amount) : "",
      ...(fee ? { fee: mon(str(fee.currency), fee.amount) } : {}),
      // What a person changed in its invoice is in its signed terms: whose word each field is, said at the line.
      warnings: [...(isPayablesPayment(lt) ? payablesFacts(lt, lang).warnings : describeTerms(lt, {}).warnings), ...correctedRows(lt, lang).map(([k, v]) => `${k}: ${v}`)],
    };
  });
  const signed = isObj(t.totals) ? t.totals : {}, currencies = [...sums.keys()].sort();
  const agree = str(t.count) === String(lines.length) && Object.keys(signed).length === currencies.length && currencies.every((c) => str(signed[c]) === fromCentsStr(sums.get(c)!));
  const problem = unreadable ? "ph.batch_unreadable" : agree ? null : "ph.batch_total_differs";
  return { ...(problem ? { problem: ph(lang, problem) } : {}), count: lines.length, totals: currencies.map((c) => mon(c, fromCentsStr(sums.get(c)!))), lines };
}

/** The same batch as [label, value] lines, for a reader of text: the total, the number of payments, then every line. */
export function batchFacts(card: BatchCard, lang: PhoneLang): [string, string][] {
  return [[ph(lang, "ph.total"), card.totals.join(" · ")], [ph(lang, "ph.batch_in"), ph(lang, card.count === 1 ? "ph.batch_count_one" : "ph.batch_count_other", { n: card.count })],
    ...card.lines.map((l): [string, string] => [ph(lang, "ph.line_invoice", { no: l.invoice_no }), [l.payee, l.account, l.fee ? ph(lang, "ph.batch_line_fee", { amount: l.amount, fee: l.fee }) : l.amount].join(", ")])];
}

/** "0,03" (a decimal comma, as many phones type it) reads as 0.03; nothing else is guessed. */
export function normalizeAmount(input: string): string {
  const v = input.trim();
  return /^\d+,\d+$/.test(v) ? v.replace(",", ".") : v;
}

/** Why an amount cannot be a policy value, checked before anything is signed; null when it can. */
export function amountProblem(kind: "money" | "optional_money" | "choice" | "text", value: string): string | null {
  // A text setting (a card's hours, merchant categories, currencies) is checked by the runner, which says why.
  if (kind === "choice" || kind === "text" || (kind === "optional_money" && value === "")) return null;
  if (value === "") return "write an amount";
  return /^\d{1,9}\.\d{2}$/.test(value) ? null : `write it with two decimals, like 0.03 (not ${JSON.stringify(value)})`;
}

/** The terms of a policy change made on the phone: its own id (C-…), ten minutes, the exact changes. */
export function buildPolicyTerms(changes: { key: string; label: string; from: string; to: string }[], reason: string, now: Date, randomHex: string): Obj {
  return {
    schema: "kit11.approval-terms/v1", kind: "policy_change", proposal_id: `C-${randomHex}`,
    expires_at: new Date(now.getTime() + 10 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z"), changes, reason,
  };
}

/** The alternatives a person did not tap, as the confirm screen lists them ("This is not …"). */
export function notList(chosen: PhoneProposal, all: PhoneProposal[], names: Record<string, string>): string[] {
  return all.filter((p) => p.group === chosen.group && p.proposal_id !== chosen.proposal_id).map((p) => {
    try {
      const t = JSON.parse(p.canonical) as unknown;
      return isObj(t) ? describeTerms(t, names).short : p.proposal_id;
    } catch {
      return p.proposal_id;
    }
  });
}

// ── Bytes ──

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error("not hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

// ── The account's Execute digest, worked out on the phone (no imports: Keccak-256, the ABI and EIP-712 here) ──

const M64 = (BigInt(1) << BigInt(64)) - BigInt(1);
const KECCAK_RC = [
  "0000000000000001", "0000000000008082", "800000000000808a", "8000000080008000", "000000000000808b", "0000000080000001",
  "8000000080008081", "8000000000008009", "000000000000008a", "0000000000000088", "0000000080008009", "000000008000000a",
  "000000008000808b", "800000000000008b", "8000000000008089", "8000000000008003", "8000000000008002", "8000000000000080",
  "000000000000800a", "800000008000000a", "8000000080008081", "8000000000008080", "0000000080000001", "8000000080008008",
].map((h) => BigInt(`0x${h}`));
const KECCAK_ROT = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
const KECCAK_PI = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];
const rotl64 = (v: bigint, n: number): bigint => ((v << BigInt(n)) | (v >> BigInt(64 - n))) & M64;

/** Keccak-256 (Ethereum's, padding 0x01), as the account computes it. */
export function keccak256(data: Uint8Array): Uint8Array {
  const rate = 136, s: bigint[] = new Array<bigint>(25).fill(BigInt(0));
  const padded = new Uint8Array(Math.floor(data.length / rate + 1) * rate);
  padded.set(data);
  padded[data.length] = (padded[data.length] ?? 0) ^ 0x01;
  padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) ^ 0x80;
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = BigInt(0);
      for (let b = 7; b >= 0; b--) lane = (lane << BigInt(8)) | BigInt(padded[off + 8 * i + b] ?? 0);
      s[i] = (s[i] ?? BigInt(0)) ^ lane;
    }
    for (let round = 0; round < 24; round++) {
      const c = [0, 1, 2, 3, 4].map((x) => s[x]! ^ s[x + 5]! ^ s[x + 10]! ^ s[x + 15]! ^ s[x + 20]!);
      for (let x = 0; x < 5; x++) {
        const d = c[(x + 4) % 5]! ^ rotl64(c[(x + 1) % 5]!, 1);
        for (let y = 0; y < 25; y += 5) s[y + x] = s[y + x]! ^ d;
      }
      let t = s[1]!;
      for (let i = 0; i < 24; i++) { const j = KECCAK_PI[i]!, b = s[j]!; s[j] = rotl64(t, KECCAK_ROT[i]!); t = b; }
      for (let y = 0; y < 25; y += 5) {
        const row = s.slice(y, y + 5);
        for (let x = 0; x < 5; x++) s[y + x] = row[x]! ^ (~row[(x + 1) % 5]! & M64 & row[(x + 2) % 5]!);
      }
      s[0] = s[0]! ^ KECCAK_RC[round]!;
    }
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number((s[i >> 3]! >> BigInt(8 * (i & 7))) & BigInt(255));
  return out;
}

const ACCOUNT_BATCH_MODE_HEX = "0100000000000000000000000000000000000000000000000000000000000000";
const word = (n: bigint): string => { if (n < BigInt(0) || n > (BigInt(1) << BigInt(256)) - BigInt(1)) throw new Error("out of range"); return n.toString(16).padStart(64, "0"); };
const hexOf = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const kHex = (hex: string): string => hexOf(keccak256(hexToBytes(hex)));
const kText = (text: string): string => hexOf(keccak256(new TextEncoder().encode(text)));
const uintOf = (v: unknown): bigint => { const t = str(v); if (!/^\d{1,78}$/.test(t)) throw new Error("not a number"); return BigInt(t); };

/**
 * The account's EIP-712 Execute digest ("0x" + 64 lowercase hex) for the calls, nonce and deadline in these terms,
 * exactly as src/metal/fourEyes.ts executeDigest computes it; null for terms it cannot read.
 */
export function ownersExecuteDigest(t: Obj): string | null {
  try {
    const addr = (v: unknown): string => { const a = str(v); if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error("not an address"); return a.slice(2).toLowerCase().padStart(64, "0"); };
    const calls = arr(t.calls);
    if (!calls.length || !calls.every(isObj)) return null;
    // abi.encode((address target, uint256 value, bytes callData)[]): one dynamic array of dynamic tuples.
    const tuples = (calls as Obj[]).map((c) => {
      const data = str(c.call_data);
      if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(data)) throw new Error("not call data");
      const body = data.slice(2).toLowerCase();
      return addr(c.target) + word(uintOf(c.value)) + word(BigInt(96)) + word(BigInt(body.length / 2)) + body.padEnd(Math.ceil(body.length / 64) * 64, "0");
    });
    let offset = BigInt(32 * tuples.length);
    const heads = tuples.map((x) => { const h = word(offset); offset += BigInt(x.length / 2); return h; });
    const executionData = word(BigInt(32)) + word(BigInt(tuples.length)) + heads.join("") + tuples.join("");
    const validUntil = uintOf(t.valid_until);
    if (validUntil >= BigInt(1) << BigInt(64)) return null;
    const domain = kText("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)") + kText("MetalAccount") + kText("1") + word(uintOf(t.chain_id)) + addr(t.account);
    const struct = kText("Execute(bytes32 mode,bytes executionData,uint256 nonce,uint64 validUntil)") + ACCOUNT_BATCH_MODE_HEX + kHex(executionData) + word(uintOf(t.nonce)) + word(validUntil);
    return `0x${kHex(`1901${kHex(domain)}${kHex(struct)}`)}`;
  } catch {
    return null;
  }
}

export function bytesToB64url(b: ArrayBuffer | Uint8Array): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ── The pages ──

/**
 * EU AI Act Art. 50(2) (v1.7.0): an element holding text a model wrote says so for machines, data-ai-generated="true";
 * code's own text says "false". The page takes no imports: the attribute is src/lib/aiMark.ts AI_GENERATED_ATTR, and
 * test/ai-marking-pages.test.ts holds the two equal.
 */
const AI_GENERATED_ATTR = "data-ai-generated";
function aiMarked(box: HTMLElement, byModel: boolean): HTMLElement {
  box.setAttribute(AI_GENERATED_ATTR, byModel ? "true" : "false");
  return box;
}

function el(tag: string, cls?: string, kids: (Node | string | null | false | undefined)[] = []): HTMLElement {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const k of kids) if (k !== null && k !== undefined && k !== false) n.appendChild(typeof k === "string" ? document.createTextNode(k) : k);
  return n;
}
const txt = (tag: string, cls: string, s: unknown) => el(tag, cls, [str(s)]);

/** The Face ID mark (the site's line icon), drawn from fixed paths here: presentation only, hidden from screen readers. */
const FACE_ID = ["M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2", "M8 14s1.5 2 4 2 4-2 4-2", "M9 9h.01", "M15 9h.01"];
/** A padlock (the same icon set): the guest card. */
const LOCK = ["M7 11V7a5 5 0 0 1 10 0v4", "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z", "M12 15v3"];
function glyph(cls: string, paths: string[]): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ class: cls, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(k, v);
  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

export function countdown(iso: string, lang = "en"): { text: string; soon: boolean; over: boolean } {
  const ms = Date.parse(iso) - Date.now();
  const nl = lang === "nl";
  if (Number.isNaN(ms)) return { text: "", soon: false, over: false };
  if (ms <= 0) return { text: nl ? "verlopen" : "expired", soon: true, over: true };
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const left = `${h ? `${h}h ` : ""}${m}m ${String(s % 60).padStart(2, "0")}s`;
  return { text: nl ? `verloopt over ${left}` : `expires in ${left}`, soon: ms < 120_000, over: false };
}

/** Amounts as the Dutch pages write them: "EUR 4,617.20" becomes "€ 4.617,20" (other currencies keep their code). */
export function nlMoney(text: string): string {
  return text.replace(/\b([A-Z]{3}) (-?)(\d{1,3}(?:,\d{3})*)\.(\d{2})\b/g, (_m, cur: string, sign: string, int: string, dec: string) =>
    `${cur === "EUR" ? "€" : cur} ${sign}${int.replace(/,/g, ".")},${dec}`);
}

/** Keeps every [data-expires] countdown on the page current. */
function tickCountdowns(): void {
  document.querySelectorAll<HTMLElement>("[data-expires]").forEach((n) => {
    const c = countdown(n.dataset.expires!, n.dataset.lang);
    n.textContent = c.text;
    n.classList.toggle("soon", c.soon);
  });
}

/**
 * The approvals the relay hands over were signed by the runner (security review M3). The phone checks that signature
 * against the runner's key, pinned from the viewer link, over exactly the part it decides on; anything the relay
 * changed or left unsigned fails.
 */
export async function verifyRunnerSignature(a: Obj, runnerSpki: string): Promise<boolean> {
  try {
    const sig = isObj(a.signature) ? str(a.signature.sig) : "";
    if (!sig || !runnerSpki) return false;
    const key = await crypto.subtle.importKey("spki", b64urlToBytes(runnerSpki), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const text = canonicalize({ proposals: a.proposals, names: a.names, passkey: a.passkey, policy: a.policy, ledger_seq: a.ledger_seq });
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64urlToBytes(sig), new TextEncoder().encode(text));
  } catch {
    return false;
  }
}

const VIEW_STORE = "kit11.view";
let viewKey = "";

/**
 * The relay answers only with its viewer key (security review M2). It arrives once as a link with #view=<key>
 * (a fragment never reaches a server), is kept on this device, and is removed from the address bar at once.
 */
export function takeViewKey(hash: string, store: Pick<Storage, "getItem" | "setItem"> | null): string {
  return takeFromLink(hash, store, "view", /^[0-9a-f]{32}$/, VIEW_STORE);
}

const RUNNER_STORE = "kit11.runner";
/** Another runner key a link brought to this device: kept apart, never used to verify until the person accepts it. */
const OFFER_STORE = "kit11.runner.offer";
const RUNNER_KEY = /^[A-Za-z0-9_-]{80,200}$/;
const SEQ_STORE = "kit11.seq";

/** The runner key this device has pinned, and another one a link offered (null when none). */
export interface RunnerPin {
  key: string;
  offered: string | null;
}

/**
 * The runner's public key from the same link (base64url SPKI), pinned on this device. A link never replaces a pinned
 * key by itself (review N3): another key in a link is kept apart as an offer. Each new run has its own key, so the
 * page then asks; only the person's press on "This is a new run: use the new key" makes the offer the pin
 * (useNewRunnerKey), and only when that key signed what the relay sends now (judgeRunnerKey).
 */
export function takeRunnerKey(hash: string, store: Pick<Storage, "getItem" | "setItem"> | null): RunnerPin {
  const get = (k: string) => { try { return store?.getItem(k) ?? ""; } catch { return ""; } };
  const set = (k: string, v: string) => { try { store?.setItem(k, v); } catch { /* private mode: this page only */ } };
  const raw = /(?:^#|&)runner=([^&]*)(?:&|$)/.exec(hash)?.[1];
  const fromLink = raw !== undefined && RUNNER_KEY.test(raw) ? raw : null;
  const pinned = get(RUNNER_STORE);
  if (!pinned) {
    // The first link on this device pins its key, as before.
    if (fromLink) { set(RUNNER_STORE, fromLink); set(OFFER_STORE, ""); }
    return { key: fromLink ?? "", offered: null };
  }
  if (fromLink === pinned) { set(OFFER_STORE, ""); return { key: pinned, offered: null }; }
  if (fromLink) { set(OFFER_STORE, fromLink); return { key: pinned, offered: fromLink }; }
  const kept = get(OFFER_STORE);
  return { key: pinned, offered: RUNNER_KEY.test(kept) && kept !== pinned ? kept : null };
}

export type RunnerVerdict =
  | { state: "signed"; key: string }
  | { state: "new_run"; pinned: string; offered: string }
  | { state: "unsigned" };

/**
 * Whose signature the relay's answer carries. The pinned key's: show it. Not the pinned key's but the key a link
 * offered: a new run, and the page asks before it uses that key. Neither: refuse it, whatever any link said.
 */
export async function judgeRunnerKey(a: Obj, pin: RunnerPin): Promise<RunnerVerdict> {
  if (pin.key && (await verifyRunnerSignature(a, pin.key))) return { state: "signed", key: pin.key };
  if (pin.key && pin.offered && pin.offered !== pin.key && (await verifyRunnerSignature(a, pin.offered))) {
    return { state: "new_run", pinned: pin.key, offered: pin.offered };
  }
  return { state: "unsigned" };
}

/**
 * The person's press on "This is a new run: use the new key": the offered key becomes the pin, and the ledger counter
 * starts again (a new run's ledger counts from its own start). Anything but a real press (a click the browser marks
 * as the user's, isTrusted) or a verdict other than new_run changes nothing and returns null.
 */
export function useNewRunnerKey(v: RunnerVerdict, press: { isTrusted: boolean } | null | undefined, store: Pick<Storage, "getItem" | "setItem"> | null): RunnerPin | null {
  if (v.state !== "new_run" || press?.isTrusted !== true || !RUNNER_KEY.test(v.offered)) return null;
  try {
    store?.setItem(RUNNER_STORE, v.offered);
    store?.setItem(OFFER_STORE, "");
    store?.setItem(SEQ_STORE, "0");
  } catch { /* private mode: the new key holds for this page only */ }
  return { key: v.offered, offered: null };
}

/** A runner key's fingerprint, as the runner prints it beside the viewer link: SHA-256 of the SPKI, first 16 hex. */
export async function runnerKeyFingerprint(spki: string): Promise<string> {
  try {
    return await passkeyFingerprint(b64urlToBytes(spki).buffer);
  } catch {
    return "unreadable";
  }
}

/** The newest ledger counter this phone has seen signed; an older signed set is a replay (review N4). */
export function freshEnough(seq: number, store: Pick<Storage, "getItem" | "setItem"> | null): boolean {
  if (!Number.isInteger(seq) || seq < 0) return false;
  let seen: number;
  try { seen = Number(store?.getItem(SEQ_STORE) ?? "0") || 0; } catch { seen = 0; }
  if (seq < seen) return false;
  try { store?.setItem(SEQ_STORE, String(seq)); } catch { /* keep going without memory */ }
  return true;
}

function takeFromLink(hash: string, store: Pick<Storage, "getItem" | "setItem"> | null, name: string, ok: RegExp, storeKey: string): string {
  const v = new RegExp(`(?:^#|&)${name}=([^&]*)(?:&|$)`).exec(hash)?.[1];
  if (v !== undefined && ok.test(v)) {
    try { store?.setItem(storeKey, v); } catch { /* private mode: keep it for this page only */ }
    return v;
  }
  try { return store?.getItem(storeKey) ?? ""; } catch { return ""; }
}

let runnerPin: RunnerPin = { key: "", offered: null };
let deviceStore: Pick<Storage, "getItem" | "setItem"> | null = null;
const REPLAYED = "The relay sent an older signed state than this phone already saw. Nothing can be signed here; tell Claude.";
const UNSIGNED = "What the relay sent is not signed by the runner this phone knows, nor by a key from a link opened on it. Nothing can be signed here. Open this run's viewer link from Claude on this phone: if it is a new run, this page then asks once to use its key. Tell Claude if this stays.";

/**
 * The relay's answer may be shown only when the pinned runner key signed it and it is not older than what this phone
 * saw. A new run's key, offered by a link, gets the question first (keyChangePanel); anything else is refused.
 */
async function trusted(app: HTMLElement, data: Obj, again: () => void): Promise<boolean> {
  const v = await judgeRunnerKey(data, runnerPin);
  if (v.state === "new_run") {
    keyChangePanel(app, v, again);
    return false;
  }
  if (v.state === "unsigned") {
    app.replaceChildren(txt("p", "alarm", UNSIGNED));
    return false;
  }
  if (!freshEnough(Number(data.ledger_seq), deviceStore)) {
    app.replaceChildren(txt("p", "alarm", REPLAYED));
    return false;
  }
  return true;
}

/**
 * The key changed because the run did: the old and new key's fingerprints, and one button. Only its press replaces
 * the pin (useNewRunnerKey checks the press is the person's); nothing is signed or approved by it.
 */
function keyChangePanel(app: HTMLElement, v: Extract<RunnerVerdict, { state: "new_run" }>, again: () => void): void {
  const oldFp = txt("dd", "mono fp", "…");
  const newFp = txt("dd", "mono fp", "…");
  void runnerKeyFingerprint(v.pinned).then((t) => { oldFp.textContent = t; });
  void runnerKeyFingerprint(v.offered).then((t) => { newFp.textContent = t; });
  const use = el("button", "confirm", ["This is a new run: use the new key"]) as HTMLButtonElement;
  use.type = "button";
  use.id = "use-new-key";
  const status = el("p", "sheet-status");
  use.addEventListener("click", (e) => {
    const next = useNewRunnerKey(v, e, deviceStore);
    if (!next) {
      status.textContent = "The key was not changed.";
      return;
    }
    runnerPin = next;
    use.disabled = true;
    status.textContent = "This phone now uses the new run's key. Loading…";
    again();
  });
  app.replaceChildren(el("section", "keychange", [
    txt("p", "eyebrow", "New run"),
    txt("h1", "", "This link is from a new run"),
    txt("p", "lead", "Each run of Purser has its own runner key, so this phone still knows the last run's key."),
    el("dl", "facts", [txt("dt", "", "This phone knows"), oldFp, txt("dt", "", "The new link has"), newFp]),
    txt("p", "muted small", "What the relay sends now is signed by the new key. Use it only if Claude just gave you this run's link. Switching signs and approves nothing."),
    use,
    status,
  ]));
}

const NEEDS_LINK = "This device needs the viewer link. Open the link Claude gave you once on this phone, then come back.";
/**
 * /enrol opened without the viewer key (14 Nov: the owner typed the code and only then met "needs its viewer link"):
 * said before anything is typed, with the one link that fixes it.
 */
export const ENROL_NEEDS_KEY = "This phone does not have this run's key yet. Open the enrol link the runner printed (it ends in #view=…): it carries the key, then type the code here.";

/**
 * A guest without the viewer link: say what this page is and where to look instead, without asking the relay (which
 * would only answer 401). On localhost the page may run without a key, so it asks as before.
 */
function guestWithoutLink(app: HTMLElement): boolean {
  if (viewKey || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return false;
  // One calm card: what to do, the same two places to go (the sign-in explained first), and the same words a check reads.
  const signin = el("a", "confirm", ["How the CFO signs in"]) as HTMLAnchorElement;
  signin.href = "/?signin";
  const rec = el("a", "secondary", ["The recorded CFO dashboard"]) as HTMLAnchorElement;
  rec.href = "/?recorded";
  app.replaceChildren(el("section", "guest", [
    el("div", "guest-ill", [glyph("lock", LOCK)]),
    txt("h1", "", "Open your private link once on this phone to approve"),
    txt("p", "muted", "This page is for the CFO and needs the private viewer link. As a guest:"),
    signin,
    rec,
  ]));
  return true;
}

/** D20: the relay asks for a passkey session before the CFO's actions (policy, policy text, Ask Purser). */
const SESSION_NEEDED = /^sign in with your passkey first/;

/** D20: signs in with the enrolled passkey (Face ID); the relay sets a session cookie the page itself cannot read. */
export async function passkeySignIn(): Promise<boolean> {
  const view = { "x-kit11-view": viewKey };
  const o = await fetch("/api/session/options", { method: "POST", cache: "no-store", headers: { "content-type": "application/json", accept: "application/json", ...view }, body: "{}" }).catch(() => null);
  if (!o || !o.ok) return false;
  const opt = (await o.json().catch(() => ({}))) as { challenge?: string; allow?: string[] };
  if (typeof opt.challenge !== "string") return false;
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.get({ publicKey: {
      challenge: await signInChallenge(opt.challenge), rpId: location.hostname, userVerification: "required", timeout: 60_000,
      allowCredentials: (opt.allow ?? []).map((id) => ({ type: "public-key" as const, id: b64urlToBytes(id) })),
    } })) as PublicKeyCredential | null;
  } catch {
    return false;
  }
  if (!cred) return false;
  const res = await fetch("/api/session", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "content-type": "application/json", accept: "application/json", ...view }, body: JSON.stringify({ challenge: opt.challenge, credential: serializeAssertion(cred) }) }).catch(() => null);
  return !!res && res.status === 200;
}

/** D20: the relay's word (in /api/approvals) that this device has no passkey session yet; null when it said nothing. */
let sessionMissing: boolean | null = null;
const SESSION_PATHS = new Set(["/api/policy", "/api/policy-text", "/api/ask"]);

export async function api(path: string, body?: unknown, retried = false): Promise<{ status: number; data: Obj }> {
  const view = { "x-kit11-view": viewKey };
  // D20: sign in first when the relay said this device has no session, so the CFO's action is not refused first.
  if (body !== undefined && !retried && sessionMissing === true && SESSION_PATHS.has(path)) {
    // One Face ID prompt per action: signed in or not, a 401 that follows does not ask again (security review, 1 Nov).
    if (await passkeySignIn()) sessionMissing = false;
    retried = true;
  }
  const res = await fetch(path, body === undefined
    ? { cache: "no-store", headers: { accept: "application/json", ...view } }
    : { method: "POST", cache: "no-store", headers: { "content-type": "application/json", accept: "application/json", ...view }, body: JSON.stringify(body) });
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (path === "/api/approvals" && isObj(data) && typeof data.session_active === "boolean") sessionMissing = !data.session_active;
  // D20: a session is needed first (it lapsed meanwhile): sign in with the passkey once, then send the same request again.
  if (body !== undefined && !retried && res.status === 401 && isObj(data) && typeof data.error === "string" && SESSION_NEEDED.test(data.error)) {
    if (await passkeySignIn()) return api(path, body, true);
  }
  return { status: res.status, data: isObj(data) ? data : {} };
}

/** The terms hash: the first 8 characters to compare, the rest on one line (the whole hash on hover and when copied). */
function hashCell(hash: string): Node {
  const dd = el("dd", "hash", [txt("strong", "mono", hash.slice(0, 8)), txt("span", "mono", hash.slice(8))]);
  dd.title = hash;
  return dd;
}

/** Every field of the hashed terms, nested, as text (the "All terms" section). */
function termsTable(v: unknown): Node {
  if (Array.isArray(v)) {
    if (v.length === 0) return txt("span", "muted", "(none)");
    const t = el("table", "terms");
    v.forEach((x, i) => t.appendChild(el("tr", "", [txt("th", "", `${i + 1}`), el("td", "", [termsTable(x)])])));
    return t;
  }
  if (isObj(v)) {
    const t = el("table", "terms");
    for (const [k, x] of Object.entries(v)) t.appendChild(el("tr", "", [txt("th", "", k), el("td", "", [termsTable(x)])]));
    return t;
  }
  return txt("span", "mono", v === null ? "null" : v);
}

export function serializeAssertion(c: PublicKeyCredential): Obj {
  const r = c.response as AuthenticatorAssertionResponse;
  return {
    id: c.id, rawId: bytesToB64url(c.rawId), type: c.type,
    response: {
      clientDataJSON: bytesToB64url(r.clientDataJSON), authenticatorData: bytesToB64url(r.authenticatorData), signature: bytesToB64url(r.signature),
      ...(r.userHandle ? { userHandle: bytesToB64url(r.userHandle) } : {}),
    },
    clientExtensionResults: c.getClientExtensionResults(),
    ...(c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {}),
  };
}

export function serializeRegistration(c: PublicKeyCredential): Obj {
  const r = c.response as AuthenticatorAttestationResponse;
  return {
    id: c.id, rawId: bytesToB64url(c.rawId), type: c.type,
    response: {
      clientDataJSON: bytesToB64url(r.clientDataJSON), attestationObject: bytesToB64url(r.attestationObject),
      transports: typeof r.getTransports === "function" ? r.getTransports() : [],
    },
    clientExtensionResults: c.getClientExtensionResults(),
    ...(c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {}),
  };
}

export function passkeyError(e: unknown, lang?: PhoneLang): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return lang ? ph(lang, "ph.cancelled") : "Not signed: the passkey was cancelled, timed out or did not recognise you. Nothing was paid. Try again; if Face ID keeps failing, use your phone's passcode when it asks, or your second key (a security key over USB or NFC).";
  if (name === "InvalidStateError") return "This phone already has a passkey for this site.";
  if (name === "SecurityError") return "The passkey cannot be used on this address.";
  return `The passkey did not answer: ${e instanceof Error ? e.message : String(e)}`;
}

const FINAL = new Set(["pending", "rejected", "executed", "failed", "refused", "too_late", "already", "enrolled", "drafted", "cosigned", "second_key", "answered"]);
const VERDICT: Record<string, { tone: string; head: string; lead: string }> = {
  queued: { tone: "wait", head: "Signed", lead: "Waiting for the runner to check your signature." },
  approved: { tone: "wait", head: "Approved", lead: "The runner checked your signature. Executing now." },
  rejected: { tone: "ok", head: "Rejected", lead: "Rejected with your passkey. Nothing will be paid." },
  executed: { tone: "ok", head: "Done", lead: "Approved with your passkey and executed." },
  failed: { tone: "bad", head: "Approved, but execution stopped", lead: "" },
  refused: { tone: "bad", head: "Refused", lead: "Nothing was approved." },
  too_late: { tone: "warn", head: "Too late", lead: "Nothing was approved." },
  already: { tone: "info", head: "Already decided", lead: "" },
  enrolled: { tone: "ok", head: "Passkey enrolled", lead: "From now on, approvals need this passkey." },
  // A high-risk payment (src/policy/secondKey.ts): the runner's message says why and which key is still to sign.
  second_key: { tone: "wait", head: "1 of 2 keys", lead: "Your Face ID counts. This payment is high-risk: it also needs your security key, in Purser Cloud. Nothing is paid until then." },
  cosigned: { tone: "wait", head: "1 of 2 approvals", lead: "Your Face ID counts. This one needs a second person (four eyes): it runs only once someone else approves it with their own passkey." },
  drafted: { tone: "ok", head: "Rules drafted", lead: "Opus turned your words into rules and the runner checked each one. Nothing has changed yet: review them and approve with Face ID." },
  answered: { tone: "info", head: "Purser", lead: "" },
  pending: { tone: "wait", head: "Confirm on the runner", lead: "Tell Claude the fingerprint above. The passkey counts once the runner confirms that same fingerprint." },
};

/**
 * The new passkey's fingerprint, computed on the phone from its own public key (SPKI SHA-256, first 16 hex): the
 * person on the runner confirms only this one, so a passkey slipped in by someone else does not count (M3).
 */
export async function passkeyFingerprint(spki: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", spki));
  const h = [...d.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return h.match(/.{4}/g)!.join("-");
}

/** Polls a ticket and shows the runner's verdict until it is final; returns the last answer. */
async function follow(ticket: string, into: HTMLElement, done: Node, what = "", queuedLead?: string, cosigned?: string): Promise<{ status: string; message: string }> {
  const icon = el("div", "verdict-icon");
  const head = el("h2", "verdict-head");
  const subject = txt("p", "verdict-what", what);
  const lead = el("p", "verdict-lead");
  const detail = el("p", "verdict-detail");
  const box = el("div", "verdict", [icon, head, what ? subject : null, lead, detail]);
  into.replaceChildren(box, done);
  const started = Date.now();
  for (;;) {
    const { status, data } = await api(`/api/tickets/${encodeURIComponent(ticket)}`).catch(() => ({ status: 0, data: {} as Obj }));
    const s = status === 200 ? str(data.status) : "queued";
    const v = VERDICT[s] ?? VERDICT.queued!;
    box.className = `verdict ${v.tone}`;
    head.textContent = v.head;
    lead.textContent = s === "queued" && queuedLead ? queuedLead : s === "cosigned" && cosigned ? cosigned : v.lead;
    detail.textContent = s === "queued" && Date.now() - started > 20_000
      ? "The runner has not picked it up yet. If it is offline, your signature waits for it (up to 30 minutes)."
      // The runner's own line for a first approval speaks of "a second person"; where the page has its own words for
      // what it waits for (an owners_execute: the second owner's passkey), those stand alone.
      : s === "cosigned" && cosigned ? "" : str(data.message);
    if (FINAL.has(s) || Date.now() - started > 5 * 60_000) return { status: s, message: str(data.message) };
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * Where a proposal stands when the answer to its signature was lost (docs/security/approval-resilience.md, case 2 and
 * open item B). The relay may have queued the signature before the answer was lost, and the runner decides each
 * proposal once, so the page never says "nothing was approved" then: it asks the relay what the runner last synced (the
 * proposals waiting, /api/approvals, and the latest decisions, /api/snapshot) at most `tries` times, 1 s, 2 s, 4 s, 8 s
 * apart, until the proposal reaches a final state. What it reads is not signed: it only picks the words below.
 */
export type Standing = { state: "waiting" | "gone" | "unknown" | "approved" | "executing" | "done" | "failed" | "rejected" | "expired" | "closed"; status: string };
const STANDING_OF: Record<string, Standing["state"]> = { APPROVED: "approved", EXECUTING: "executing", EXECUTED: "done", FAILED: "failed", REJECTED: "rejected", EXPIRED: "expired" };
const STILL_OPEN = new Set<Standing["state"]>(["waiting", "gone", "unknown", "approved", "executing"]);
export async function standing(id: string, tries: number): Promise<Standing> {
  let last: Standing = { state: "unknown", status: "" };
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * 2 ** (i - 1)));
    const [a, s] = await Promise.all([api("/api/approvals").catch(() => null), api("/api/snapshot").catch(() => null)]);
    const decided = s?.status === 200 ? arr(s.data.decisions).filter(isObj).find((d) => d.proposal_id === id) : undefined;
    const listed = a?.status === 200 ? arr(a.data.proposals).filter(isObj).find((x) => x.proposal_id === id) : undefined;
    if (decided) last = { state: STANDING_OF[str(decided.status)] ?? "closed", status: str(decided.status) };
    else if (listed) last = { state: Date.parse(str(listed.expires_at)) <= Date.now() ? "expired" : "waiting", status: "PENDING_APPROVAL" };
    else if (a?.status === 200) last = { state: "gone", status: "" };
    if (!STILL_OPEN.has(last.state)) break;
  }
  return last;
}

/** Whether the page can say for sure that the proposal no longer waits (decided or expired). */
export const decidedOrOver = (w: Standing): boolean => !["waiting", "gone", "unknown"].includes(w.state);

/**
 * The words for a lost answer ("lost") or a relay that says the proposal no longer waits ("gone"), and where it
 * stands. The payables pages pass their language (src/ui/i18n.ts ph.*); the Kit 11 pages stay English.
 */
export function standingWords(why: "lost" | "gone", w: Standing, lang?: PhoneLang): string {
  const say = (key: string, english: string, vars: Record<string, string> = {}) => (lang ? ph(lang, key, vars) : english.split("{status}").join(vars.status ?? ""));
  const again = "Signing again is safe: a proposal is decided once, and nothing is paid twice.";
  const head = why === "lost" ? say("ph.lost_head", "The answer did not arrive.") : say("ph.gone_head", "The relay says it no longer waits for approval.");
  const line = {
    waiting: () => say("ph.where_waiting", `The runner still has it waiting for approval. If your signature reached the relay, the runner handles it at its next sync. ${again}`),
    gone: () => say("ph.where_gone", `It no longer waits for approval, and the runner has not reported a decision yet; the dashboard shows it soon. ${again}`),
    unknown: () => say("ph.where_unknown", `The relay cannot be reached to check, so your signature may have gone through. Look again in a moment; ${again.charAt(0).toLowerCase()}${again.slice(1)}`),
    approved: () => say("ph.where_approved", "Where it stands: approved, not carried out yet."),
    executing: () => say("ph.where_executing", "Where it stands: approved, and being carried out now."),
    done: () => say("ph.where_done", "Where it stands: approved and carried out."),
    failed: () => say("ph.where_failed", "Where it stands: approved, but carrying it out stopped. Signing again changes nothing."),
    rejected: () => say("ph.where_rejected", "Where it stands: rejected. Nothing will be paid."),
    expired: () => say("ph.where_expired", "Where it stands: expired. Nothing more can be approved; a signature that reaches the runner too late approves nothing."),
    closed: () => say("ph.where_closed", "Where it stands: {status}. It no longer waits for approval.", { status: w.status }),
  }[w.state]();
  return `${head} ${line}`;
}

/**
 * After a signature was sent and no 202 came back: no answer at all (or a 5xx without the relay's own words, a
 * gateway's) is a lost answer, checked a few times; a 409 (the relay no longer lists it as waiting) is checked once.
 * Says on `status` where it stands and answers it; null when the relay's own refusal stands as it was (the caller says
 * it, as before).
 */
async function afterNoTicket(sent: { status: number; data: Obj }, id: string, status: HTMLElement, lang?: PhoneLang): Promise<Standing | null> {
  const lost = sent.status === 0 || (sent.status >= 500 && typeof sent.data.error !== "string");
  if (!lost && sent.status !== 409) return null;
  if (lost) status.textContent = lang ? ph(lang, "ph.lost_check") : "The answer did not arrive. Your signature may have reached the relay, which keeps it for the runner. Checking where it stands…";
  const w = await standing(id, lost ? 5 : 1);
  if (!lost && !decidedOrOver(w)) return null;
  status.textContent = standingWords(lost ? "lost" : "gone", w, lang);
  return w;
}

/** What the confirm screen needs besides the proposal: names, alternatives, the passkey, and where to send. */
interface SheetContext {
  names: Record<string, string>;
  nots: string[];
  enrolled: boolean;
  credentials: { id: string }[];
  /** The element to return focus to on Back. */
  from: HTMLElement;
  /** REJECTED: the sheet says so, and the passkey signs the rejection hash instead of the terms hash. */
  decision?: "APPROVED" | "REJECTED";
  /** Sends the signed assertion; 202 means queued for the runner. */
  send: (credential: Obj, decision: "APPROVED" | "REJECTED") => Promise<{ status: number; data: Obj }>;
}

/**
 * A loud line when the CFO is about to approve what Opus advises rejecting (Friday run 2: a refund batch Opus advised
 * against was approved, meant as a rejection). Advice only: it never stops the CFO.
 */
export function againstAdvice(decision: "APPROVED" | "REJECTED", review: { recommendation: string } | null | undefined): string[] {
  return decision === "APPROVED" && review?.recommendation === "reject"
    ? ["Opus advises rejecting this. \"Approve anyway\" means you are about to APPROVE it; to say no, tap Reject."]
    : [];
}

// ── Secure Payment Confirmation (W3C SPC; src/passkey/spc.ts) ──
// Where the browser has it (Chrome and Edge, on a computer or an Android phone; not Safari, Firefox or any browser on
// iOS), an approval of a payment is signed through the browser's own payment dialog: the browser, not this script, shows
// the payee, the amount and its currency, and writes them into what the passkey signs, so a modified page cannot show
// one proposal and have another signed. The runner refuses the signature unless they are the signed terms' exactly.
// Elsewhere the passkey signs as before, and the page says so (SPC_WORDS.passkey).

/** The icon the browser's dialog shows: our own app icon on this origin (src/passkey/spc.ts SPC_ICON_PATH; signed with the rest). */
export const SPC_ICON_PATH = "/assets/app-icon-192.png";
/** The page's words for SPC in English (the payables pages read src/ui/i18n.ts ph.spc_*). */
export const SPC_WORDS = {
  waiting: "Your browser shows the payee and amount itself: check them there, then confirm with your passkey…",
  label: "Confirmed by your browser: it shows the payee and amount you sign in its own window (Secure Payment Confirmation)",
  passkey: "Signed with your passkey: this browser cannot show the payment itself (Secure Payment Confirmation is in Chrome and Edge, not Safari or Firefox), so check the terms on this page",
  needed: "Not signed: your company requires this payment to be confirmed in the browser's own payment window (Secure Payment Confirmation), which this browser does not have. Open it in Chrome or Edge on a computer or an Android phone.",
  fallback: "Your browser did not confirm this payment itself (cancelled, or this passkey is not set up for it). Nothing was signed. Tap again to sign with your passkey alone, checking the terms on this page.",
} as const;
/** Proposals whose SPC dialog did not sign on this page: the next press signs with the passkey alone (unless required). */
const spcDeclined = new Set<string>();
let spcProbe: Promise<boolean> | null = null;

type SpcPaymentRequest = typeof PaymentRequest & { securePaymentConfirmationAvailability?: () => Promise<string> };

/**
 * Whether this browser can confirm a payment itself: PaymentRequest.securePaymentConfirmationAvailability() where the
 * browser has it (Chrome 139+), else canMakePayment() on a request for the method. Feature detection only: neither says
 * whether a credential on this device can sign (W3C SPC; MDN). Asked once per page.
 */
export function spcAvailable(): Promise<boolean> {
  spcProbe ??= (async () => {
    try {
      const PR = (globalThis as { PaymentRequest?: SpcPaymentRequest }).PaymentRequest;
      if (typeof PR !== "function") return false;
      if (typeof PR.securePaymentConfirmationAvailability === "function") return (await PR.securePaymentConfirmationAvailability()) === "available";
      const probe = new PR([{ supportedMethods: "secure-payment-confirmation", data: {
        challenge: new Uint8Array(32), rpId: location.hostname, credentialIds: [new Uint8Array(16)], payeeName: "Purser",
        instrument: { displayName: "Purser", icon: location.origin + SPC_ICON_PATH }, timeout: 60_000,
      } }], { total: { label: "Total", amount: { currency: "EUR", value: "0.01" } } });
      return await probe.canMakePayment();
    } catch {
      return false;
    }
  })();
  return spcProbe;
}

/**
 * The browser's payment dialog: it shows `s` (payee, total, instrument), and on the CFO's confirmation the passkey signs
 * `challenge` (the approval challenge of the terms hash) with the payment in its client data. Throws as
 * navigator.credentials.get would when nothing is signed.
 */
async function spcCredential(s: NonNullable<PhoneProposal["spc"]>, challenge: Uint8Array, credentials: { id: string }[]): Promise<PublicKeyCredential | null> {
  const request = new PaymentRequest([{ supportedMethods: "secure-payment-confirmation", data: {
    challenge, rpId: location.hostname, credentialIds: credentials.map((c) => b64urlToBytes(c.id)), payeeName: s.payeeName,
    instrument: { displayName: s.displayName, icon: location.origin + SPC_ICON_PATH, iconMustBeShown: true }, timeout: 60_000,
  } }], { total: { label: "Total", amount: { currency: s.currency, value: s.value } } });
  const response = await request.show();
  await response.complete("success").catch(() => undefined);
  return (response.details ?? null) as PublicKeyCredential | null;
}

/** Errors of a payment-extension enrolment that mean "not here", not "cancelled": then a passkey is made without it. */
const SPC_CREATE_UNSUPPORTED = new Set(["NotSupportedError", "TypeError", "SecurityError"]);

/**
 * Enrolment options for a passkey SPC can use (W3C SPC §3, Chrome's "Register a Secure Payment Confirmation"): the
 * payment extension (isPayment), on this device's own authenticator (platform), discoverable, user verification required.
 * The runner verifies the new passkey as any other (its clientDataJSON is webauthn.create).
 */
export function spcCapable(o: PublicKeyCredentialCreationOptions): PublicKeyCredentialCreationOptions {
  return {
    ...o,
    authenticatorSelection: { ...o.authenticatorSelection, authenticatorAttachment: "platform", residentKey: "required", requireResidentKey: true, userVerification: "required" },
    extensions: { ...o.extensions, payment: { isPayment: true } } as AuthenticationExtensionsClientInputs,
  };
}

/** How this approval will be signed, in words for the sheet: by the browser's own dialog, or by the passkey alone. */
export async function approvalMethodWords(o: PhoneProposal, lang?: PhoneLang): Promise<string | null> {
  if (!o.spc || o.kind === "owners_execute") return null;
  const spc = !spcDeclined.has(o.proposal_id) && await spcAvailable();
  if (!spc && o.spc.required) return lang ? ph(lang, "ph.spc_needed") : SPC_WORDS.needed;
  return spc ? (lang ? ph(lang, "ph.spc_label") : SPC_WORDS.label) : (lang ? ph(lang, "ph.passkey_label") : SPC_WORDS.passkey);
}

/**
 * Checks once more and asks the passkey (Face ID) to sign: an approval signs the terms hash (Block 1: an
 * owners_execute signs the account's Execute digest from the hashed terms), a rejection the rejection hash. Says on
 * `status` why not, with `retry` true when the same button may be pressed again.
 */
async function askPasskey(o: PhoneProposal, terms: Obj, decision: "APPROVED" | "REJECTED", credentials: { id: string }[], status: HTMLElement, lang?: PhoneLang):
  Promise<{ assertion: Obj; retry?: undefined } | { assertion: null; retry: boolean }> {
  const rejecting = decision === "REJECTED";
  // The payables pages pass their language; the Kit 11 pages stay English.
  const say = (key: string, english: string, vars: Record<string, string> = {}) => (lang ? ph(lang, key, vars) : english);
  status.textContent = rejecting ? say("ph.waiting_reject", "Waiting for Face ID to reject…") : say("ph.waiting_face_id", "Waiting for Face ID…");
  // Rejecting is always safe, so it does not need the terms to check out; approving does.
  const again = rejecting ? { ok: true, problem: "" } : await checkOption(o);
  if (!again.ok) {
    status.textContent = say("ph.not_signed", `Not signed: ${again.problem}.`, { problem: str(again.problem) });
    return { assertion: null, retry: false };
  }
  if (Date.parse(o.expires_at) - Date.now() < 3000) {
    status.textContent = say("ph.expired", "This proposal has expired. Nothing was signed.");
    return { assertion: null, retry: false };
  }
  // Secure Payment Confirmation: the browser itself shows the payee and amount the passkey signs (src/passkey/spc.ts).
  const spc = rejecting || str(terms.kind) === "owners_execute" ? undefined : o.spc;
  const useSpc = !!spc && !spcDeclined.has(o.proposal_id) && await spcAvailable();
  if (spc?.required && !useSpc) {
    status.textContent = say("ph.spc_needed", SPC_WORDS.needed);
    return { assertion: null, retry: false };
  }
  if (useSpc) status.textContent = say("ph.spc_waiting", SPC_WORDS.waiting);
  // A payment this browser cannot confirm itself: the passkey signs as before, and the page says so.
  else if (spc) status.textContent = `${status.textContent} ${say("ph.passkey_label", SPC_WORDS.passkey)}.`;
  let cred: PublicKeyCredential | null;
  try {
    if (useSpc) cred = await spcCredential(spc, await approvalChallenge(o.terms_sha256), credentials);
    else cred = (await navigator.credentials.get({
      publicKey: {
        // An owners_execute signs the account's on-chain Execute digest as is (the contract checks it so); every other
        // decision signs the approval challenge of its hash.
        // The digest comes from the terms checkOption just parsed and checked, never from the caller's copy.
        challenge: str(terms.kind) === "owners_execute" && !rejecting ? hexToBytes(str(("terms" in again && isObj(again.terms) ? again.terms : {}).onchain_digest).slice(2))
          : await approvalChallenge(rejecting ? await rejectionHash(o.terms_sha256) : o.terms_sha256),
        rpId: location.hostname,
        allowCredentials: credentials.map((c) => ({ type: "public-key" as const, id: b64urlToBytes(c.id) })),
        userVerification: "required",
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    // The browser's dialog did not sign (cancelled, or a passkey enrolled without the payment extension): unless the
    // company requires it, the next press signs with the passkey alone, labelled so.
    if (useSpc && !spc?.required) { spcDeclined.add(o.proposal_id); status.textContent = say("ph.spc_fallback", SPC_WORDS.fallback); return { assertion: null, retry: true }; }
    status.textContent = passkeyError(e, lang);
    return { assertion: null, retry: true };
  }
  if (!cred) {
    status.textContent = say("ph.cancelled", "Not signed: the passkey was cancelled, timed out or did not recognise you. Nothing was paid. Try again; if Face ID keeps failing, use your phone's passcode when it asks, or your second key (a security key over USB or NFC).");
    return { assertion: null, retry: true };
  }
  return { assertion: serializeAssertion(cred) };
}

/**
 * The full-screen summary of one change made on the phone (the policy editor): built only from its hashed terms; Confirm arms
 * after 0.8 s and only it starts the passkey, whose challenge is this proposal's hash; Back signs nothing.
 */
function openSheet(o: PhoneProposal, terms: Obj, x: SheetContext): void {
  const sheet = document.getElementById("sheet")!;
  const f = describeTerms(terms, x.names);
  const rejecting = x.decision === "REJECTED";
  const nots = rejecting ? [] : x.nots;
  const from = x.from;
  const cd = el("span", "countdown big");
  cd.dataset.expires = o.expires_at;
  // Approving what Opus advises rejecting is the slow, second choice: twice in live runs a CFO who meant to reject
  // tapped the proposal and approved it. The sheet then says "Approve anyway", arms after 3 s, and offers to reject.
  const against = !rejecting && o.review?.recommendation === "reject";
  const confirm = el("button", rejecting ? "confirm reject" : against ? "confirm against" : "confirm",
    [rejecting ? "Reject with Face ID" : against ? "Approve anyway with Face ID" : "Confirm with Face ID"]) as HTMLButtonElement;
  const backBtn = el("button", "secondary", ["Back"]) as HTMLButtonElement;
  const instead = against ? el("button", "confirm reject instead", ["Reject instead"]) as HTMLButtonElement : null;
  confirm.type = "button";
  backBtn.type = "button";
  // A double tap on the option must not land on Confirm: it arms after a moment.
  confirm.disabled = true;
  const arm = setTimeout(() => { confirm.disabled = !x.enrolled || countdown(o.expires_at).over; }, against ? 3000 : 800);
  const body = el("div", "sheet-body", [
    txt("p", "eyebrow", rejecting ? "You are rejecting" : "You are approving"),
    el("h2", "sheet-title", [f.title]),
    txt("p", "sentence", rejecting ? `Nothing of this will happen: ${f.sentence}` : f.sentence),
    ...againstAdvice(rejecting ? "REJECTED" : "APPROVED", o.review).map((w) => txt("p", "alarm big", w)),
    ...f.warnings.map((w) => txt("p", "alarm", w)),
    ...(o.warnings ?? []).map((w) => txt("p", "alarm", w)),
    el("dl", "facts", [
      ...(f.amount ? [txt("dt", "", f.amountLabel ?? "Amount"), txt("dd", "num", f.amount)] : []),
      ...(f.margin ? [txt("dt", "", "Margin"), txt("dd", "num", f.margin)] : []),
      txt("dt", "", "Recipient"), el("dd", "lines", f.recipient.split("; ").map((r) => txt("span", "", r))),
      txt("dt", "", "Expires"), el("dd", "", [cd]),
      txt("dt", "", "Hash"), hashCell(o.terms_sha256),
    ]),
    nots.length ? el("div", "nots", [txt("p", "eyebrow", "This is not"), el("ul", "", nots.map((n) => txt("li", "", n)))]) : null,
    o.agent_advice ? aiMarked(el("div", "review", [txt("p", "eyebrow", `${o.agent_advice.agent}${o.agent_advice.model ? ` (${modelWord(o.agent_advice.model)})` : ""}, advisory: ${o.agent_advice.verdict ?? (o.agent_advice.recommends ? "recommends this option" : "recommends the other option")}`), txt("p", "", o.agent_advice.text)]), !!o.agent_advice.model) : null,
    simulationBox(o),
    o.review ? aiMarked(el("div", "review", [txt("p", "eyebrow", o.review.recommendation === "drafted" ? "Drafted by Opus from your words, each rule checked by code" : reviewLabel(o.review)), txt("p", "", o.review.text)]), !!o.review.model) : null,
    el("details", "all", [txt("summary", "", "All terms (exactly what is hashed)"), el("dl", "rows", f.rows.flatMap(([k, v]) => [txt("dt", "", k), txt("dd", "", v)])), termsTable(terms)]),
  ]);
  const status = el("div", "sheet-status");
  // How it will be signed: by the browser's own payment dialog (SPC), or by the passkey alone, labelled (src/passkey/spc.ts).
  const method = el("p", "fine sign-method");
  if (!rejecting) void approvalMethodWords(o).then((w) => { if (w) method.textContent = w; });
  const actions = el("div", "sheet-actions", instead ? [backBtn, instead, confirm] : [backBtn, confirm]);
  sheet.replaceChildren(el("div", "sheet-card", [body, method, status, actions]));
  sheet.hidden = false;
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-label", `${rejecting ? "Reject" : "Confirm"} ${f.title}`);
  document.body.classList.add("locked");
  tickCountdowns();
  backBtn.focus();

  const close = () => {
    clearTimeout(arm);
    sheet.hidden = true;
    sheet.replaceChildren();
    document.body.classList.remove("locked");
    from.focus();
  };
  backBtn.addEventListener("click", close);
  instead?.addEventListener("click", () => { clearTimeout(arm); openSheet(o, terms, { ...x, decision: "REJECTED" }); });
  confirm.addEventListener("click", async () => {
    confirm.disabled = true;
    backBtn.disabled = true;
    const got = await askPasskey(o, terms, rejecting ? "REJECTED" : "APPROVED", x.credentials, status);
    if (!got.assertion) {
      backBtn.disabled = false;
      confirm.disabled = !got.retry;
      return;
    }
    status.textContent = "Sending the signature…";
    const sent = await x.send(got.assertion, rejecting ? "REJECTED" : "APPROVED")
      .catch(() => ({ status: 0, data: { error: "the relay cannot be reached" } as Obj }));
    if (sent.status !== 202) {
      if (!(await afterNoTicket(sent, o.proposal_id, status))) status.textContent = `Not accepted: ${str(sent.data.error) || `error ${sent.status}`}. ${rejecting ? "Nothing was rejected." : "Nothing was approved."}`;
      backBtn.disabled = false;
      return;
    }
    const home = el("a", "back", ["← Dashboard"]) as HTMLAnchorElement;
    home.href = "/";
    actions.remove();
    await follow(str(sent.data.ticket), body, home, f.title, undefined, cosignedLead(terms));
    status.textContent = "";
  });
}

/** The terms as sent, for the reject screen of a proposal whose terms did not check out (it still names what it is). */
export function parsedOrEmpty(canonical: string): Obj {
  try {
    const v: unknown = JSON.parse(canonical);
    return isObj(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * Automation bias (EU AI Act Art. 14(4)(b), 26 Nov): whether the person opened "Details" (the agent's reasons, the
 * review, the exact terms) of the view on screen before signing. Each view's Details fold is watched; drawing a view
 * again (another option chosen) starts it over. An approval sends it beside the signature as `rationale_viewed`, and the
 * runner records it next to the approval (src/passkey/process.ts RATIONALE_VIEWED). It is not signed and gates nothing:
 * the passkey signs exactly the same hash, and approving without opening Details works as before.
 */
export function watchRationale(details: HTMLElement, view: HTMLElement): HTMLElement {
  details.addEventListener("toggle", () => { if ((details as HTMLDetailsElement).open) view.dataset.rationale = "viewed"; });
  return details;
}
export const rationaleViewed = (view: HTMLElement): boolean => view.dataset.rationale === "viewed";

/**
 * The approval view (Max, 7 Nov: the first screen holds what he decides on). At 390 × 844 the first screen shows what
 * (amount, payee, agent), why it needs him in one line, "Approve with Face ID" and Reject; the rest (the exact terms,
 * the hash, the review, the options it is not) is behind one fold, "Details". Every line is built from the hashed
 * terms (the agent and the policy from the runner-signed part). Mis-tap prevention: the buttons arm only 0.8 s after
 * the view or the chosen option changes (3 s to approve against Opus's advice, where Reject comes first), alternatives
 * are chosen apart from signing and the button names the one chosen, and Face ID itself is the last confirmation.
 */
async function approvePage(attempt = 0): Promise<void> {
  const app = document.getElementById("app")!;
  if (guestWithoutLink(app)) return;
  const id = decodeURIComponent(location.pathname.split("/").pop() ?? "");
  const { status, data } = await api("/api/approvals").catch(() => ({ status: 0, data: {} as Obj }));
  if (status !== 200) {
    app.replaceChildren(txt("p", "alarm", status === 401 ? NEEDS_LINK : status === 503 ? "The runner has not connected yet. Try again in a moment." : "Cannot reach the approval relay."));
    return;
  }
  if (!(await trusted(app, data, () => void approvePage(attempt)))) return;
  const a = data as unknown as Approvals & { policy?: { key: string; value: string }[] };
  const p = a.proposals.find((x) => x.proposal_id === id);
  const back = el("a", "back", ["← Dashboard"]) as HTMLAnchorElement;
  back.href = "/";
  if (!p) {
    // A proposal made a moment ago reaches the relay at the runner's next sync. That is usually seconds, but can be
    // longer while the runner checks the books with Airwallex (dry-14 waited about 25 s): look again for 90 seconds.
    if (attempt < 36) {
      app.replaceChildren(txt("h1", "", id), txt("p", "", `Looking for ${id}: the runner sends new proposals as soon as it is free, usually within seconds.`), back);
      setTimeout(() => void approvePage(attempt + 1), 2500);
      return;
    }
    app.replaceChildren(txt("h1", "", id), txt("p", "", `${id} is not waiting for approval: it was decided, it expired, or it does not exist.`), back);
    return;
  }
  const group = a.proposals.filter((x) => x.group === p.group);
  const checked = await Promise.all(group.map(async (g) => ({ p: g, check: await checkOption(g) })));
  const enrolled = a.passkey.credentials.length > 0;
  const stale = a.relay.age_ms > 15_000;
  const many = checked.length > 1;
  let chosen = checked.find((c) => c.p.proposal_id === id) ?? checked[0]!;

  // Alternatives (price options): choosing one only changes what the view shows; nothing is signed by it.
  const choices = many ? checked.map((c) => {
    const f = c.check.terms ? describeTerms(c.check.terms, a.names) : null;
    const b = el("button", "option", [
      txt("span", "option-title", f ? f.label : c.p.proposal_id),
      f?.big ? el("span", "option-amount", [f.big, txt("small", "", ` ${f.unit}`)]) : null,
      f?.margin ? txt("span", "option-margin", `margin ${f.margin}`) : null,
      c.p.agent_advice?.recommends ? txt("span", "chip approve", `${c.p.agent_advice.agent} recommends this`) : null,
      c.check.ok ? null : txt("span", "chip reject", "Do not approve"),
    ]) as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", `${f ? f.title : c.p.proposal_id}. Shows it; signs nothing.`);
    b.addEventListener("click", () => { if (chosen !== c) { chosen = c; render(); } });
    return { c, b };
  }) : [];
  const view = el("div", "approval");
  app.replaceChildren(...[
    el("div", "toprow", [back, txt("span", "pid mono", group.map((g) => g.proposal_id).join(" · "))]),
    stale ? txt("p", "warn-box", `The runner last synced ${Math.round(a.relay.age_ms / 1000)} s ago. Your approval waits until it is back.`) : null,
    enrolled ? null : txt("p", "warn-box", "No passkey is enrolled yet, so nothing can be signed here."),
    many ? el("div", `choices n${choices.length}`, choices.map((x) => x.b)) : null,
    view,
  ].filter((n): n is HTMLElement => n !== null));
  if (many) choices[0]!.b.parentElement!.setAttribute("role", "radiogroup");
  if (many) choices[0]!.b.parentElement!.setAttribute("aria-label", "Options");

  let timers: ReturnType<typeof setTimeout>[] = [];
  function render(): void {
    for (const t of timers) clearTimeout(t);
    timers = [];
    // A view drawn again has its Details closed: the automation-bias signal starts over (watchRationale).
    view.dataset.rationale = "";
    for (const { c, b } of choices) {
      b.setAttribute("aria-checked", String(c === chosen));
      b.classList.toggle("chosen", c === chosen);
    }
    const o = chosen.p;
    const check = chosen.check;
    const f = check.terms ? describeTerms(check.terms, a.names) : null;
    const terms = check.terms ?? parsedOrEmpty(o.canonical);
    // One Face ID for many payments: its own view, every line listed, each line can be taken out first.
    if (str(terms.kind) === "payment_batch") { void batchView(app, view, o, terms, f, check, enrolled, a.passkey.credentials, phoneLang(a)); return; }
    // A payment the payables inbox filed: in the company's language, with the paying account and Purser's fee first.
    if (isPayablesPayment(terms)) { payablesView(app, view, o, terms, f, check, enrolled, a.passkey.credentials, phoneLang(a)); return; }
    const approvable = check.ok && !!f && f.approvable;
    // When Opus advises against it, saying no comes first, and approving is the slow, second choice (twice in live
    // runs a CFO who meant to reject approved by tapping the proposal).
    const against = o.review?.recommendation === "reject";
    const cd = el("span", "countdown");
    cd.dataset.expires = o.expires_at;
    const essentials = el("section", "essentials", [
      el("p", "eyebrow need", [needsWords(terms, o.four_eyes), " · ", cd]),
      isTestMoney(terms) ? txt("p", "testmoney", "Test money · Airwallex sandbox") : null,
      txt("h1", "what-title", f ? f.title : o.proposal_id),
      // No amount (a change this page does not know): no hero, so nothing reads as an amount being approved.
      f && f.amount ? el("p", "hero", [txt("span", "hero-label", f.amountLabel ?? "Amount"), txt("span", "hero-amount num", f.amount)]) : null,
      f ? el("dl", "key-facts", [
        txt("dt", "", "Payee"), el("dd", "lines", f.recipient.split("; ").map((r) => txt("span", "", r))),
        // Rows only for a payment the payables inbox filed, should one ever be drawn here (it has its own view,
        // above), and for a call held by the MCP approval firewall (every argument it would forward): a Kit 11
        // approval gets none, so its first screen stays payee, agent and why.
        ...firstScreenFacts(terms).flatMap(([k, v]) => [txt("dt", "", k), txt("dd", k === "On the invoice" ? "invoice-line" : "", v)]),
        txt("dt", "", "Agent"), txt("dd", "", agentOf(o.created_by, terms)),
        txt("dt", "", "Why you"), txt("dd", "why", whyYou(terms, a.policy ?? [], o.four_eyes)),
      ]) : null,
    ]);
    // The warnings stay in the first screen: they are what a person must see before Face ID.
    const warnings = [...(f?.warnings ?? []), ...(o.warnings ?? [])];
    const alarms = [
      check.ok ? null : txt("p", "alarm big", `Do not approve: ${check.problem}.`),
      check.ok && f && !f.approvable ? txt("p", "alarm", f.sentence) : null,
      ...againstAdvice("APPROVED", o.review).map((w) => txt("p", "alarm big", w)),
      warnings.length ? el("div", "alarm list", [el("ul", "", warnings.map((w) => txt("li", "", w)))]) : null,
    ];
    const name = many && f ? `${f.label.charAt(0).toLowerCase()}${f.label.slice(1)} ` : "";
    const approve = el("button", against ? "confirm against" : "confirm", [against ? `Approve ${name}anyway with Face ID` : `Approve ${name}with Face ID`]) as HTMLButtonElement;
    approve.id = "approve";
    approve.prepend(glyph("btn-ico", FACE_ID));
    const reject = el("button", against ? "confirm reject" : "reject-btn", [against ? "Reject (Opus advises this)" : "Reject"]) as HTMLButtonElement;
    reject.id = "reject";
    for (const b of [approve, reject]) b.type = "button";
    approve.setAttribute("aria-label", `Approve ${f ? f.title : o.proposal_id} with Face ID`);
    reject.setAttribute("aria-label", `Reject ${f ? f.title : o.proposal_id} with Face ID`);
    // A double tap (on the dashboard's link, or on an option) must not land on a button: they arm after a moment.
    approve.disabled = true;
    reject.disabled = true;
    const armApprove = () => { approve.disabled = !enrolled || !approvable || countdown(o.expires_at).over; };
    const armReject = () => { reject.disabled = !enrolled; };
    timers.push(setTimeout(armApprove, against ? 3000 : 800), setTimeout(armReject, 800));
    const signStatus = el("p", "sheet-status");
    signStatus.id = "sign-status";
    signStatus.setAttribute("role", "status");
    const actions = el("div", against ? "actions against" : "actions", against ? [reject, approve, signStatus] : [approve, reject, signStatus]);

    const cd2 = el("span", "countdown big");
    cd2.dataset.expires = o.expires_at;
    const nots = many ? notList(o, checked.filter((c) => c.check.ok).map((c) => c.p), a.names) : [];
    const details = watchRationale(el("details", "more", [
      txt("summary", "", "Details"),
      f ? txt("p", "sentence", f.sentence) : null,
      el("dl", "facts", [
        ...(f && f.amount ? [txt("dt", "", f.amountLabel ?? "Amount"), txt("dd", "num", f.amount)] : []),
        ...(f?.margin ? [txt("dt", "", "Margin"), txt("dd", "num", f.margin)] : []),
        ...(f ? [txt("dt", "", "Recipient"), el("dd", "lines", f.recipient.split("; ").map((r) => txt("span", "", r)))] : []),
        txt("dt", "", "Expires"), el("dd", "", [cd2]),
        txt("dt", "", "Hash"), hashCell(o.terms_sha256),
        txt("dt", "", "Proposal"), txt("dd", "mono", o.proposal_id),
      ]),
      nots.length ? el("div", "nots", [txt("p", "eyebrow", "This is not"), el("ul", "", nots.map((n) => txt("li", "", n)))]) : null,
      o.agent_advice ? aiMarked(el("div", "review", [txt("p", "eyebrow", `${o.agent_advice.agent}${o.agent_advice.model ? ` (${modelWord(o.agent_advice.model)})` : ""}, advisory: ${o.agent_advice.verdict ?? (o.agent_advice.recommends ? "recommends this option" : "recommends the other option")}`), txt("p", "", o.agent_advice.text)]), !!o.agent_advice.model) : null,
      simulationBox(o),
      o.review ? aiMarked(el("div", "review", [txt("p", "eyebrow", o.review.recommendation === "drafted" ? "Drafted by Opus from your words, each rule checked by code" : reviewLabel(o.review)), txt("p", "", o.review.text)]), !!o.review.model) : null,
      f ? el("details", "all", [txt("summary", "", "All terms (exactly what is hashed)"), el("dl", "rows", f.rows.flatMap(([k, v]) => [txt("dt", "", k), txt("dd", "", v)])), termsTable(terms)]) : null,
      // Block 1: an owners_execute is signed by its on-chain digest, not by the terms hash; the fine print says which.
      txt("p", "fineprint", str(terms.kind) === "owners_execute"
        ? "Your passkey signs the account's Execute digest written in these terms, not their SHA-256. This page checks the terms' SHA-256 against what the runner signed; it does not compute the digest itself: the runner relays only if the digest follows from these terms."
        : "Your passkey signs the SHA-256 of these exact terms. This page computes that hash itself, and the runner signed what the relay sent; any change to the terms makes the signature worthless."),
    ]), view);
    view.replaceChildren(...[essentials, ...alarms, actions, details].filter((n): n is HTMLElement => n !== null));
    tickCountdowns();

    const go = async (decision: "APPROVED" | "REJECTED") => {
      for (const t of timers) clearTimeout(t);
      approve.disabled = true;
      reject.disabled = true;
      for (const { b } of choices) b.disabled = true;
      const unlock = (retry: boolean) => {
        armReject();
        if (retry) armApprove();
        for (const { b } of choices) b.disabled = false;
      };
      const got = await askPasskey(o, terms, decision, a.passkey.credentials, signStatus);
      if (!got.assertion) {
        unlock(got.retry);
        return;
      }
      signStatus.textContent = "Sending the signature…";
      const sent = await api("/api/assertions", { proposal_id: o.proposal_id, terms_sha256: o.terms_sha256, decision, credential: got.assertion, ...(decision === "APPROVED" ? { rationale_viewed: rationaleViewed(view) } : {}) })
        .catch(() => ({ status: 0, data: { error: "the relay cannot be reached" } as Obj }));
      if (sent.status !== 202) {
        // No answer is not "nothing was approved": the relay may have queued it. The page checks and says where it stands.
        const w = await afterNoTicket(sent, o.proposal_id, signStatus);
        if (!w) signStatus.textContent = `Not accepted: ${str(sent.data.error) || `error ${sent.status}`}. ${decision === "REJECTED" ? "Nothing was rejected." : "Nothing was approved."}`;
        if (!w || !decidedOrOver(w)) unlock(true);
        return;
      }
      const home = el("a", "back", ["← Dashboard"]) as HTMLAnchorElement;
      home.href = "/";
      await follow(str(sent.data.ticket), app, home, f ? f.title : o.proposal_id, undefined, cosignedLead(terms));
    };
    approve.addEventListener("click", () => void go("APPROVED"));
    reject.addEventListener("click", () => void go("REJECTED"));
  }
  render();
}

/** A line's account, as the signed terms show it: the masked account, or the IBAN's last four. */
export function lineAccount(t: Obj): string {
  return str(t.account) || (str(t.iban_last4) ? `IBAN …${str(t.iban_last4)}` : "");
}

/** The supplier's own invoice number: the payment ledger files it as "number · supplier" (src/ap/ledgerKey.ts). */
export function ownInvoiceNo(t: Obj): string {
  const no = str(t.invoice_no);
  const suffix = ` · ${str(t.vendor)}`;
  return str(t.vendor) && no.endsWith(suffix) ? no.slice(0, -suffix.length) : no;
}

/** A payables page's frame in its language: the header, the page's language and the way back (Kit 11 pages stay English). */
function payablesFrame(app: HTMLElement, lang: PhoneLang): void {
  const sub = document.querySelector<HTMLElement>("header .sub");
  if (sub) sub.textContent = sub.textContent!.replace(/^Approvals\b/, ph(lang, "ph.header"));
  document.documentElement.lang = lang;
  for (const a of app.querySelectorAll<HTMLAnchorElement>("a.back")) a.textContent = ph(lang, "ph.back_payables");
}

/**
 * One payment the payables inbox filed, in the company's language (screenshot pass, 9 November): who is paid, the
 * invoice's own total line, the account it is paid from, Purser's fee and the total out are all on the first screen,
 * before Face ID; the method, conversion and every hashed field are under Details. Approve signs the terms hash.
 */
function payablesView(app: HTMLElement, view: HTMLElement, o: PhoneProposal, terms: Obj, f: Facts | null, check: OptionCheck, enrolled: boolean, credentials: { id: string }[], lang: PhoneLang): void {
  const p = payablesFacts(terms, lang);
  const approvable = check.ok && !!f && f.approvable;
  const against = o.review?.recommendation === "reject";
  payablesFrame(app, lang);
  const cd = el("span", "countdown");
  cd.dataset.expires = o.expires_at;
  cd.dataset.lang = lang;
  const why = `${ph(lang, "ph.why_single")}${o.four_eyes ? ` ${ph(lang, "ph.four_eyes")}${o.four_eyes.approved_by.length ? ` (${o.four_eyes.approved_by.join(", ")})` : ""}` : ""}`;
  const essentials = el("section", "essentials", [
    el("p", "eyebrow need", [ph(lang, o.four_eyes ? "ph.need_four" : "ph.need"), " · ", cd]),
    isTestMoney(terms) ? txt("p", "testmoney", ph(lang, "ph.test_money")) : null,
    txt("h1", "what-title", p.title),
    el("p", "hero", [txt("span", "hero-label", ph(lang, "ph.amount")), txt("span", "hero-amount num", p.amount)]),
    // "wide": the payables labels are longer ("Betaald van", "Purser-vergoeding"); Kit 11 approvals keep their column.
    el("dl", "key-facts wide", [
      ...p.first.flatMap(([k, v]) => [txt("dt", "", k), txt("dd", k === ph(lang, "ph.on_invoice") ? "invoice-line" : "", v)]),
      txt("dt", "", ph(lang, "ph.agent")), txt("dd", "", ph(lang, "ph.agent_inbox")),
      txt("dt", "", ph(lang, "ph.why")), txt("dd", "why", why),
    ]),
  ]);
  const warnings = [...p.warnings, ...(o.warnings ?? [])];
  const alarms = [
    check.ok ? null : txt("p", "alarm big", ph(lang, "ph.do_not", { problem: str(check.problem) })),
    ...againstAdvice("APPROVED", o.review).map((w) => txt("p", "alarm big", w)),
    warnings.length ? el("div", "alarm list", [el("ul", "", warnings.map((w) => txt("li", "", w)))]) : null,
  ];
  const approve = el("button", against ? "confirm against" : "confirm", [ph(lang, "ph.approve")]) as HTMLButtonElement;
  approve.id = "approve";
  approve.prepend(glyph("btn-ico", FACE_ID));
  const reject = el("button", against ? "confirm reject" : "reject-btn", [ph(lang, "ph.reject")]) as HTMLButtonElement;
  reject.id = "reject";
  for (const b of [approve, reject]) { b.type = "button"; b.disabled = true; }
  approve.setAttribute("aria-label", `${ph(lang, "ph.approve")}: ${p.title}`);
  reject.setAttribute("aria-label", `${ph(lang, "ph.reject")}: ${p.title}`);
  // A double tap must not land on a button: they arm after a moment (later still when the advice is to reject).
  const armApprove = () => { approve.disabled = !enrolled || !approvable || countdown(o.expires_at).over; };
  const armReject = () => { reject.disabled = !enrolled; };
  setTimeout(armApprove, against ? 3000 : 800);
  setTimeout(armReject, 800);
  const status = el("p", "sheet-status");
  status.id = "sign-status";
  status.setAttribute("role", "status");
  const cd2 = el("span", "countdown big");
  cd2.dataset.expires = o.expires_at;
  cd2.dataset.lang = lang;
  const review = o.review ? aiMarked(el("div", "review", [txt("p", "eyebrow", o.review.model ? ph(lang, "ph.review_model", { model: modelWord(o.review.model) }) : ph(lang, "ph.review_code")), txt("p", "", o.review.text)]), !!o.review.model) : null;
  view.replaceChildren(...[essentials, ...alarms, el("div", against ? "actions against" : "actions", against ? [reject, approve, status] : [approve, reject, status]),
    watchRationale(el("details", "more", [
      txt("summary", "", ph(lang, "ph.details")),
      el("dl", "facts", [
        ...p.details.flatMap(([k, v]) => [txt("dt", "", k), txt("dd", "", v)]),
        txt("dt", "", ph(lang, "ph.expires")), el("dd", "", [cd2]),
        txt("dt", "", ph(lang, "ph.hash")), hashCell(o.terms_sha256),
        txt("dt", "", ph(lang, "ph.proposal")), txt("dd", "mono", o.proposal_id),
      ]),
      review,
      el("details", "all", [txt("summary", "", ph(lang, "ph.all_terms")), termsTable(terms)]),
      txt("p", "fineprint", ph(lang, "ph.fineprint")),
    ]), view),
  ].filter((n): n is HTMLElement => n !== null));
  tickCountdowns();
  const go = async (decision: "APPROVED" | "REJECTED") => {
    approve.disabled = true;
    reject.disabled = true;
    const got = await askPasskey(o, terms, decision, credentials, status, lang);
    if (!got.assertion) { armReject(); if (got.retry) armApprove(); return; }
    status.textContent = ph(lang, "ph.sending");
    const sent = await api("/api/assertions", { proposal_id: o.proposal_id, terms_sha256: o.terms_sha256, decision, credential: got.assertion, ...(decision === "APPROVED" ? { rationale_viewed: rationaleViewed(view) } : {}) })
      .catch(() => ({ status: 0, data: { error: "the relay cannot be reached" } as Obj }));
    if (sent.status !== 202) {
      const w = await afterNoTicket(sent, o.proposal_id, status, lang);
      if (!w) status.textContent = ph(lang, "ph.not_accepted", { error: str(sent.data.error) || `${sent.status}` });
      if (!w || !decidedOrOver(w)) { armReject(); armApprove(); }
      return;
    }
    const home = el("a", "back", [ph(lang, "ph.back_payables")]) as HTMLAnchorElement;
    home.href = "/";
    await follow(str(sent.data.ticket), app, home, p.title);
  };
  approve.addEventListener("click", () => void go("APPROVED"));
  reject.addEventListener("click", () => void go("REJECTED"));
}

/**
 * A payment batch on the phone (src/policy/batch.ts), in the company's language: the count, the total per currency, and every line (who,
 * how much, which account, the invoice's own total line). Goedkeuren signs the batch hash once; Afwijzen rejects the
 * whole batch; Haal eruit signs the removal of that one line (a new batch of the rest then comes to this page). The page
 * recomputes each line's hash from its terms; a line that does not match makes the batch unsignable here.
 */
async function batchView(app: HTMLElement, view: HTMLElement, o: PhoneProposal, terms: Obj, f: Facts | null, check: OptionCheck, enrolled: boolean, credentials: { id: string }[], lang: PhoneLang): Promise<void> {
  const lines = arr(terms.lines).filter(isObj);
  const bad = await badBatchLines(terms);
  const card = batchCard(terms, lang);
  const approvable = check.ok && !!f && f.approvable && bad.length === 0 && !card.problem;
  const cd = el("span", "countdown");
  cd.dataset.expires = o.expires_at;
  cd.dataset.lang = lang;
  payablesFrame(app, lang);
  const mon = (text: string) => (lang === "nl" ? nlMoney(text) : text);
  const pct = (bps: unknown) => { const p = (Number(str(bps)) / 100).toFixed(2); return lang === "nl" ? p.replace(".", ",") : p; };
  const status = el("p", "sheet-status");
  status.setAttribute("role", "status");
  const list = el("ol", "batch-lines");
  const removers: HTMLButtonElement[] = [];
  for (const l of lines) {
    const t = isObj(l.terms) ? l.terms : {} as Obj;
    const lf = describeTerms(t, {});
    const out = el("button", "secondary small", [ph(lang, "ph.take_out")]) as HTMLButtonElement;
    out.type = "button";
    out.disabled = true;
    out.setAttribute("aria-label", ph(lang, "ph.take_out_label", { no: ownInvoiceNo(t) }));
    out.addEventListener("click", () => void removeLine(str(l.proposal_id), ownInvoiceNo(t)));
    removers.push(out);
    list.append(el("li", "batch-line", [
      el("div", "bl-head", [txt("span", "bl-who", str(t.beneficiary_name) || str(t.vendor)), txt("span", "bl-amount num", mon(lf.amount))]),
      txt("p", "bl-meta", [ph(lang, "ph.line_invoice", { no: ownInvoiceNo(t) }), lineAccount(t)].filter(Boolean).join(" · ")),
      // Purser as a platform (red team 6): which account pays this line, and Purser's fee and where it goes.
      isObj(t.paying_account) ? txt("p", "bl-meta bl-from", `${ph(lang, "ph.paid_from")} ${ph(lang, "ph.paid_from_value", { name: payingName(t.paying_account), id: str(t.paying_account.id) })}`) : null,
      isObj(t.platform_fee) ? txt("p", "bl-meta bl-fee", `${ph(lang, "ph.fee")} ${ph(lang, "ph.fee_value", { amount: mon(`${str(t.platform_fee.currency)} ${money(t.platform_fee.amount)}`), pct: pct(t.platform_fee.bps), to: str(t.platform_fee.to_account) })}`) : null,
      t.document_total_line !== undefined ? txt("p", "bl-line invoice-line", `${ph(lang, "ph.on_invoice")}: \u201c${str(t.document_total_line).slice(0, 120)}\u201d`) : null,
      ...correctedRows(t, lang).map(([k, v]) => txt("p", "bl-meta", `${k}: ${v}`)),
      ...[...(isPayablesPayment(t) ? payablesFacts(t, lang).warnings : lf.warnings), ...(o.line_warnings?.[str(l.proposal_id)] ?? [])].map((w) => txt("p", "alarm", w)),
      out,
    ]));
  }
  const approve = el("button", "confirm", [ph(lang, lines.length === 1 ? "ph.approve_n_one" : "ph.approve_n_other", { n: lines.length })]) as HTMLButtonElement;
  const reject = el("button", "reject-btn", [ph(lang, "ph.reject_batch")]) as HTMLButtonElement;
  for (const b of [approve, reject]) { b.type = "button"; b.disabled = true; }
  approve.id = "approve";
  approve.prepend(glyph("btn-ico", FACE_ID));
  reject.id = "reject";
  setTimeout(() => {
    approve.disabled = !enrolled || !approvable || countdown(o.expires_at).over;
    reject.disabled = !enrolled;
    for (const r of removers) r.disabled = !enrolled || lines.length < 1;
  }, 800);
  view.replaceChildren(...[
    el("section", "essentials", [
      el("p", "eyebrow need", [ph(lang, o.four_eyes ? "ph.need_four" : "ph.need"), " · ", cd]),
      isTestMoney(terms) ? txt("p", "testmoney", ph(lang, "ph.test_money")) : null,
      txt("h1", "what-title", ph(lang, lines.length === 1 ? "ph.batch_title_one" : "ph.batch_title_other", { n: lines.length })),
      f ? el("p", "hero", [txt("span", "hero-label", ph(lang, "ph.total")), txt("span", "hero-amount num", mon(f.amount))]) : null,
      el("dl", "key-facts wide", [
        txt("dt", "", ph(lang, "ph.payments")), txt("dd", "", String(lines.length)),
        txt("dt", "", ph(lang, "ph.agent")), txt("dd", "", ph(lang, "ph.agent_inbox")),
        txt("dt", "", ph(lang, "ph.why")), txt("dd", "why", `${ph(lang, "ph.why_batch")}${o.four_eyes ? ` ${ph(lang, "ph.four_eyes")}` : ""}`),
      ]),
    ]),
    check.ok ? null : txt("p", "alarm big", ph(lang, "ph.do_not", { problem: str(check.problem) })),
    bad.length ? txt("p", "alarm big", ph(lang, "ph.do_not_lines", { list: bad.join(", ") })) : null,
    // What cannot be read or does not add up has no working button, and says why in a sentence.
    card.problem ? txt("p", "alarm big", card.problem) : null,
    ...(o.warnings ?? []).map((w) => txt("p", "alarm", w)),
    el("section", "batch", [txt("h2", "", ph(lang, "ph.what_you_approve")), list]),
    el("div", "actions", [approve, reject, status]),
    watchRationale(el("details", "more", [
      txt("summary", "", ph(lang, "ph.details")),
      el("dl", "facts", [txt("dt", "", ph(lang, "ph.hash")), hashCell(o.terms_sha256), txt("dt", "", ph(lang, "ph.batch")), txt("dd", "mono", o.proposal_id)]),
      termsTable(terms),
      txt("p", "fineprint", ph(lang, "ph.fineprint_batch")),
    ]), view),
  ].filter((n): n is HTMLElement => n !== null));
  tickCountdowns();
  const lock = () => { approve.disabled = true; reject.disabled = true; for (const r of removers) r.disabled = true; };
  const unlock = () => { approve.disabled = !enrolled || !approvable; reject.disabled = !enrolled; for (const r of removers) r.disabled = !enrolled; };
  const send = async (body: Obj, what: string) => {
    status.textContent = ph(lang, "ph.sending");
    const sent = await api("/api/assertions", body).catch(() => ({ status: 0, data: { error: "the relay cannot be reached" } as Obj }));
    if (sent.status !== 202) {
      const w = await afterNoTicket(sent, o.proposal_id, status, lang);
      if (!w) status.textContent = ph(lang, "ph.not_accepted", { error: str(sent.data.error) || `${sent.status}` });
      if (!w || !decidedOrOver(w)) unlock();
      return;
    }
    const home = el("a", "back", [ph(lang, "ph.back_payables")]) as HTMLAnchorElement;
    home.href = "/";
    await follow(str(sent.data.ticket), app, home, what);
  };
  const go = async (decision: "APPROVED" | "REJECTED") => {
    lock();
    const got = await askPasskey(o, terms, decision, credentials, status, lang);
    if (!got.assertion) { unlock(); return; }
    await send({ proposal_id: o.proposal_id, terms_sha256: o.terms_sha256, decision, credential: got.assertion, ...(decision === "APPROVED" ? { rationale_viewed: rationaleViewed(view) } : {}) }, ph(lang, lines.length === 1 ? "ph.batch_title_one" : "ph.batch_title_other", { n: lines.length }));
  };
  async function removeLine(line: string, invoiceNo: string): Promise<void> {
    lock();
    status.textContent = ph(lang, "ph.taking_out", { no: invoiceNo });
    let cred: PublicKeyCredential | null;
    try {
      cred = (await navigator.credentials.get({ publicKey: {
        challenge: await approvalChallenge(await batchRemovalHash(o.terms_sha256, line)), rpId: location.hostname,
        allowCredentials: credentials.map((c) => ({ type: "public-key" as const, id: b64urlToBytes(c.id) })), userVerification: "required", timeout: 60_000,
      } })) as PublicKeyCredential | null;
    } catch (e) {
      status.textContent = passkeyError(e, lang);
      unlock();
      return;
    }
    if (!cred) { status.textContent = ph(lang, "ph.cancelled"); unlock(); return; }
    await send({ proposal_id: o.proposal_id, terms_sha256: o.terms_sha256, decision: "REMOVE_LINE", line, credential: serializeAssertion(cred) }, ph(lang, "ph.taken_out", { no: invoiceNo }));
  }
  approve.addEventListener("click", () => void go("APPROVED"));
  reject.addEventListener("click", () => void go("REJECTED"));
}

function enrolPage(): void {
  const app = document.getElementById("app")!;
  const input = el("input", "code") as HTMLInputElement;
  input.id = "code";
  input.autocomplete = "one-time-code";
  input.setAttribute("autocapitalize", "characters");
  input.spellcheck = false;
  input.maxLength = 12;
  input.placeholder = "XXXX-XXXX";
  const go = el("button", "confirm", [glyph("btn-ico", FACE_ID), "Create passkey with Face ID"]) as HTMLButtonElement;
  go.type = "button";
  const status = el("p", "sheet-status");
  const label = el("label", "", ["One-time code"]);
  label.setAttribute("for", "code");
  const box = el("div", "enrol", [label, input, go, status]);
  // The three steps and how far this phone is: presentation only (data-step drives the style; nothing reads it back).
  const steps = el("ol", "steps", ["Code", "Face ID", "Confirmed"].map((s) => el("li", "", [txt("span", "", s)])));
  steps.setAttribute("aria-label", "Steps");
  const flow = el("section", "enrol-flow", [
    el("div", "enrol-ill", [glyph("faceid", FACE_ID), el("span", "scan")]),
    txt("h1", "", "Enrol your passkey"),
    txt("p", "lead", "It signs every approval, after Face ID."),
    steps,
    box,
  ]);
  const step = (n: string) => { flow.dataset.step = n; };
  step("1");
  app.replaceChildren(flow);
  // Without the key every enrolment call is refused (401): say so now, not after the code is typed.
  if (!viewKey && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    status.textContent = ENROL_NEEDS_KEY;
    status.classList.add("alarm");
    go.disabled = true;
  }
  go.addEventListener("click", async () => {
    go.disabled = true;
    status.textContent = "Checking the code…";
    const opt = await api("/api/enrol/options", { code: input.value }).catch(() => ({ status: 0, data: { error: "the relay cannot be reached" } as Obj }));
    if (opt.status !== 200) {
      const left = opt.data.attempts_left === undefined ? "" : ` (${str(opt.data.attempts_left)} tries left)`;
      status.textContent = `${str(opt.data.error) || `error ${opt.status}`}${left}.`;
      go.disabled = false;
      step("1");
      return;
    }
    const o = opt.data as { challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string };
      pubKeyCredParams: { type: "public-key"; alg: number }[]; timeout: number; attestation: AttestationConveyancePreference;
      authenticatorSelection: AuthenticatorSelectionCriteria; excludeCredentials: { type: "public-key"; id: string }[] };
    status.textContent = "Waiting for Face ID…";
    step("2");
    let cred: PublicKeyCredential | null;
    const publicKey: PublicKeyCredentialCreationOptions = {
      challenge: b64urlToBytes(o.challenge), rp: o.rp,
      user: { id: b64urlToBytes(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: o.attestation, authenticatorSelection: o.authenticatorSelection,
      excludeCredentials: o.excludeCredentials.map((c) => ({ type: c.type, id: b64urlToBytes(c.id) })),
    };
    // Where the browser can confirm payments itself (SPC), the new passkey is made able to (the payment extension).
    const spc = await spcAvailable();
    try {
      try {
        cred = (await navigator.credentials.create({ publicKey: spc ? spcCapable(publicKey) : publicKey })) as PublicKeyCredential | null;
      } catch (e) {
        // A browser or device that cannot make a payment credential (no platform authenticator for it): a passkey as before.
        if (!spc || !SPC_CREATE_UNSUPPORTED.has(String((e as { name?: unknown } | null)?.name))) throw e;
        cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
      }
    } catch (e) {
      status.textContent = passkeyError(e);
      go.disabled = false;
      step("1");
      return;
    }
    if (!cred) {
      status.textContent = "Cancelled. No passkey was created.";
      go.disabled = false;
      step("1");
      return;
    }
    const att = cred.response as AuthenticatorAttestationResponse;
    const spki = typeof att.getPublicKey === "function" ? att.getPublicKey() : null;
    const fp = spki ? await passkeyFingerprint(spki) : "";
    const sent = await api("/api/enrol", { code: input.value, credential: serializeRegistration(cred) })
      .catch(() => ({ status: 0, data: { error: "the relay cannot be reached" } as Obj }));
    if (sent.status !== 202) {
      status.textContent = `Not accepted: ${str(sent.data.error) || `error ${sent.status}`}.`;
      go.disabled = false;
      step("1");
      return;
    }
    const home = el("a", "back", ["← Dashboard"]) as HTMLAnchorElement;
    home.href = "/";
    step("3");
    const following = follow(str(sent.data.ticket), box, home, fp ? `Fingerprint ${fp}` : "This browser cannot show the fingerprint; do not confirm it on the runner.");
    // The same words, drawn large in groups of four to compare with the runner's line (textContent stays "Fingerprint <fp>").
    const what = box.querySelector(".verdict-what");
    if (what && fp) {
      what.replaceChildren(txt("span", "fp-label", "Fingerprint "), el("span", "fp-code", fp.split("-").flatMap((g, i) => [i ? txt("span", "fp-dash", "-") : null, txt("span", "", g)])));
    }
    const end = await following;
    if (end.status === "enrolled") step("done");
    // The runner names the fingerprint of the passkey it received: it must be the one this phone made.
    if (end.status === "pending" && fp && !end.message.includes(fp)) {
      box.prepend(txt("p", "alarm", `The runner received another passkey than this phone made (${fp}). Do not confirm it; tell Claude.`));
    }
  });
}

interface PolicyRow {
  key: string;
  /** The agent the setting belongs to (the Agents page opens this page with ?agent=<id>). */
  agent?: string;
  label: string;
  unit: string;
  kind: "money" | "optional_money" | "choice" | "text";
  choices?: string[];
  value: string;
  display: string;
}

/**
 * The CFO policy editor: every setting with its value now; a change is written here, shown on the same full-screen
 * summary and signed with Face ID. The runner checks it again and applies it; nothing changes without the passkey.
 */
async function policyPage(): Promise<void> {
  const app = document.getElementById("app")!;
  if (guestWithoutLink(app)) return;
  const { status, data } = await api("/api/approvals").catch(() => ({ status: 0, data: {} as Obj }));
  if (status !== 200) {
    app.replaceChildren(txt("p", "alarm", status === 401 ? NEEDS_LINK : status === 503 ? "The runner has not connected yet. Try again in a moment." : "Cannot reach the relay."));
    return;
  }
  if (!(await trusted(app, data, () => void policyPage()))) return;
  const a = data as unknown as Approvals & { policy: PolicyRow[] };
  const enrolled = a.passkey.credentials.length > 0;
  const back = el("a", "back", ["← Dashboard"]) as HTMLAnchorElement;
  back.href = "/";
  const fields = a.policy.map((e, i) => {
    const id = `p${i}`;
    let input: HTMLInputElement | HTMLSelectElement;
    if (e.kind === "choice") {
      const sel = document.createElement("select");
      for (const c of e.choices ?? []) {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        sel.appendChild(opt);
      }
      sel.value = e.value;
      input = sel;
    } else if (e.kind === "text") {
      const inp = document.createElement("input");
      inp.value = e.value;
      inp.placeholder = "none";
      inp.autocomplete = "off";
      input = inp;
    } else {
      const inp = document.createElement("input");
      inp.inputMode = "decimal";
      inp.value = e.value;
      inp.placeholder = e.kind === "optional_money" ? "none" : "0.00";
      inp.autocomplete = "off";
      input = inp;
    }
    input.id = id;
    input.className = "policy-input";
    const label = el("label", "policy-label", [e.label, e.unit ? txt("span", "muted", ` (${e.unit})`) : null]);
    label.setAttribute("for", id);
    const row = el("div", "policy-row", [label, txt("span", "policy-now", `now: ${e.display}`), input]);
    const read = () => {
      const v = e.kind === "choice" ? input.value : e.kind === "text" ? input.value.trim() : normalizeAmount(input.value);
      return e.kind === "optional_money" && (v === "" || v.toLowerCase() === "none") ? "" : v;
    };
    return { e, row, read };
  });
  // The dashboard's emergency stop opens this page with ?freeze=on: the switch is set, the CFO reviews and signs.
  if (/[?&]freeze=on(&|$)/.test(location.search)) {
    const f = fields.find((x) => x.e.key === "freeze" && x.e.value !== "on");
    if (f) (f.row.querySelector("select") as HTMLSelectElement).value = "on";
  }
  // The Agents page opens this page for one agent (?agent=<id>), and with &stop=on to stop it: the switch is set, the
  // CFO reviews and signs. Only that agent's settings show; the rest of the policy is unchanged.
  const agentParam = /[?&]agent=([^&]+)/.exec(location.search);
  const agent = agentParam ? decodeURIComponent(agentParam[1]!) : null;
  const mine = agent ? fields.filter((f) => f.e.agent === agent) : fields;
  const wantStop = !!agent && /[?&]stop=on(&|$)/.test(location.search);
  if (wantStop) {
    const f = mine.find((x) => x.e.key === `stop.${agent}` && x.e.value !== "on");
    if (f) (f.row.querySelector("select") as HTMLSelectElement).value = "on";
  }
  // 4.2 &pause=on: the CFO pauses this one agent; the runner revokes its Metal mandate and freezes its card.
  const wantPause = !!agent && /[?&]pause=on(&|$)/.test(location.search);
  if (wantPause) {
    const f = mine.find((x) => x.e.key === `pause.${agent}` && x.e.value !== "on");
    if (f) (f.row.querySelector("select") as HTMLSelectElement).value = "on";
  }
  const reason = document.createElement("input");
  reason.id = "reason";
  reason.className = "policy-input";
  reason.maxLength = 300;
  reason.placeholder = "Why, in one line";
  if (/[?&]freeze=on(&|$)/.test(location.search)) reason.value = "Emergency stop";
  if (wantStop) reason.value = "Stop this agent";
  if (wantPause) reason.value = "Pause this agent";
  const reasonLabel = el("label", "policy-label", ["Reason"]);
  reasonLabel.setAttribute("for", "reason");
  const review = el("button", "confirm", ["Review change"]) as HTMLButtonElement;
  review.type = "button";
  const note = el("p", "sheet-status");
  // P2: the policy in the CFO's own words. Opus drafts rules on the runner; code checks them; from here they can only
  // tighten the policy. What comes back is a proposal like any other, approved with Face ID on its own page.
  const words = document.createElement("textarea");
  words.id = "words";
  words.className = "policy-input words";
  words.maxLength = 2000;
  words.rows = 4;
  words.placeholder = "For example: the sourcing agent's card at most €25 per purchase. Refunds above 0.05 I want to see.";
  const wordsLabel = el("label", "policy-label", ["In your own words"]);
  wordsLabel.setAttribute("for", "words");
  const draft = el("button", "secondary", ["Draft rules from my words"]) as HTMLButtonElement;
  draft.type = "button";
  const drafted = el("div", "drafted");
  const wordsBox = el("section", "policy-words", [
    wordsLabel, words,
    txt("p", "muted", "Opus turns your words into rules, the runner checks each one, and you approve the result with Face ID. From the phone, words can only tighten the policy."),
    draft, drafted,
  ]);
  draft.addEventListener("click", async () => {
    const text = words.value.trim();
    if (text === "") {
      drafted.replaceChildren(txt("p", "sheet-status", "Write the policy first."));
      return;
    }
    draft.disabled = true;
    const { status, data } = await api("/api/policy-text", { text }).catch(() => ({ status: 0, data: {} as Obj }));
    if (status !== 202) {
      drafted.replaceChildren(txt("p", "alarm", str(data.error) || "The relay did not take the text."));
      draft.disabled = false;
      return;
    }
    const open = el("a", "confirm", ["Review and approve"]) as HTMLAnchorElement;
    open.hidden = true;
    const out = await follow(str(data.ticket), drafted, open, `"${text.length > 120 ? `${text.slice(0, 120)}…` : text}"`, "Opus is reading your words on the runner. This takes up to a minute.");
    const id = /^(P-\d{4})\b/.exec(out.message)?.[1];
    if (out.status === "drafted" && id) {
      open.href = `/approve/${id}`;
      open.hidden = false;
    }
    draft.disabled = false;
  });
  // Ask Purser (G): a request in plain words; at most a task card proposal comes back, approved with Face ID.
  const ask = document.createElement("textarea");
  ask.id = "ask";
  ask.className = "policy-input words";
  ask.maxLength = 500;
  ask.rows = 2;
  ask.placeholder = "For example: book a flight to Berlin on 12 November, at most €250.";
  // "Task card", not "Ask Purser" (review, 21 Nov: that name is now the chat on Purser Cloud, cloud/src/ask/).
  const askLabel = el("label", "policy-label", ["Task card"]);
  askLabel.setAttribute("for", "ask");
  const askSend = el("button", "secondary", ["Ask"]) as HTMLButtonElement;
  askSend.type = "button";
  const asked = el("div", "drafted");
  const askBox = el("section", "policy-words", [
    askLabel, ask,
    txt("p", "muted", "For a flight, a hotel or a train: Purser proposes a card that can pay once, up to your amount, until the day you name. Nothing is issued before you approve it with Face ID."),
    askSend, asked,
  ]);
  askSend.addEventListener("click", async () => {
    const text = ask.value.trim();
    if (text === "") {
      asked.replaceChildren(txt("p", "sheet-status", "Write what you need first."));
      return;
    }
    askSend.disabled = true;
    const { status, data } = await api("/api/ask", { text }).catch(() => ({ status: 0, data: {} as Obj }));
    if (status !== 202) {
      asked.replaceChildren(txt("p", "alarm", str(data.error) || "The relay did not take the message."));
      askSend.disabled = false;
      return;
    }
    const open = el("a", "confirm", ["Review and approve"]) as HTMLAnchorElement;
    open.hidden = true;
    const out = await follow(str(data.ticket), asked, open, `"${text.length > 120 ? `${text.slice(0, 120)}…` : text}"`, "Purser is reading your message on the runner.");
    const id = /\bI proposed (P-\d{4})\b/.exec(out.message)?.[1];
    if (out.status === "answered" && id) {
      open.href = `/approve/${id}`;
      open.hidden = false;
    }
    askSend.disabled = false;
  });
  app.replaceChildren(...[
    el("div", "toprow", [back]),
    txt("h1", "", agent && mine.length ? `CFO policy: ${mine[0]!.e.label.split(/:|'s /)[0]}` : "CFO policy"),
    txt("p", "lead", agent && mine.length
      ? "This agent's settings. Tightening one needs your passkey and takes effect at once; loosening is a proposal from the runner."
      : "Limits the agents work within, inside their mandates on chain. A change needs your passkey and takes effect at once."),
    enrolled ? null : txt("p", "warn-box", "No passkey is enrolled yet, so no change can be signed here."),
    agent ? null : askBox,
    agent ? null : wordsBox,
    el("div", "policy", (mine.length ? mine : fields).map((f) => f.row)),
    el("div", "policy-row", [reasonLabel, reason]),
    review,
    note,
  ].filter((n): n is HTMLElement => n !== null));

  review.addEventListener("click", async () => {
    const changes = fields.filter((f) => f.read() !== f.e.value).map((f) => ({ key: f.e.key, label: f.e.label, from: f.e.value, to: f.read() }));
    if (changes.length === 0) {
      note.textContent = "Nothing changed.";
      return;
    }
    for (const f of fields) {
      const problem = f.read() === f.e.value ? null : amountProblem(f.e.kind, f.read());
      if (problem) {
        note.textContent = `${f.e.label}: ${problem}.`;
        return;
      }
    }
    if (reason.value.trim() === "") {
      note.textContent = "Say why, in one line.";
      return;
    }
    const looser = changes.filter((c) => policyLoosens(c));
    if (looser.length) {
      note.textContent = `${looser.map((c) => c.label).join(", ")}: this would loosen the policy. On the phone you can only tighten it; ask Claude to propose it on the runner, then approve it here with Face ID.`;
      return;
    }
    note.textContent = "";
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
    const now = new Date();
    const terms = buildPolicyTerms(changes, reason.value.trim(), now, hex);
    const canonical = canonicalize(terms);
    const hash = await sha256Hex(canonical);
    const o: PhoneProposal = {
      proposal_id: str(terms.proposal_id), kind: "policy_change", group: str(terms.proposal_id), canonical, terms_sha256: hash,
      expires_at: str(terms.expires_at), created_by: "human", created_at: now.toISOString(), review: null,
    };
    openSheet(o, terms, {
      names: a.names, nots: [], enrolled, credentials: a.passkey.credentials, from: review,
      send: (credential) => api("/api/policy", { canonical, terms_sha256: hash, credential }),
    });
  });
}

export function boot(): void {
  let store: Storage | null;
  try { store = localStorage; } catch { store = null; }
  viewKey = takeViewKey(location.hash, store);
  deviceStore = store;
  runnerPin = takeRunnerKey(location.hash, store);
  if (location.hash.includes("view=") || location.hash.includes("runner=")) history.replaceState(null, "", location.pathname + location.search);
  setInterval(tickCountdowns, 1000);
  // The installed app's service worker (src/pwa/sw.ts), where the relay's build linked the manifest. It never caches
  // /api/, this page or this script: the terms and the passkey ceremony always come from the network.
  if ("serviceWorker" in navigator && document.querySelector('link[rel="manifest"]')) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  if (document.body.dataset.page === "approve") void approvePage();
  if (document.body.dataset.page === "enrol") enrolPage();
  if (document.body.dataset.page === "policy") void policyPage();
}

if (typeof document !== "undefined") boot();

/** "claude-opus-5-5" → "Opus": the model's family name for a person. */
/**
 * Who wrote an advisory note, by its real source (screenshot pass S3): a model's review names the model; a note
 * Purser's code wrote (no model ran, or its answer was not used) says so.
 */
export function reviewLabel(r: { model: string | null; recommendation: string }): string {
  const rec = r.recommendation === "note" ? "" : `: ${r.recommendation.replace(/_/g, " ")}`;
  return r.model ? `${modelWord(r.model)} review, advisory${rec}` : `Purser's code (no model), advisory${rec}`;
}

function modelWord(model: string): string {
  return /opus/i.test(model) ? "Opus" : /sonnet/i.test(model) ? "Sonnet" : /haiku/i.test(model) ? "Haiku" : model;
}
