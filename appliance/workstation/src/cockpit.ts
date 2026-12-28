// The Cockpit (Home): the business owner's day in one screen, read from Purser Cloud through the sealed read-only
// connector (company_overview, cash_position, what_needs_attention, pending_approvals, agent_decisions), the pilot's
// committed record and the guard's state on this machine. ROADMAP.md P3 (functions and apps for owners).
//
// The rules it is held to (test/purser-os-ws-cockpit.test.ts):
//   - every figure comes from one of those answers, or from sampleCockpitInput, and then every tile and the brief say
//     "sample"; a source that was not read, or whose answer is not in the expected form, shows no figure at all
//     (never a zero, never a guess) and says why;
//   - money is integer cents: Cloud's decimal strings ("1234.56") are read digit by digit, never through a float, and
//     summed as integers; a string that is not exact cents is refused;
//   - Cloud's answers are data (CLAUDE.md invariant 6): parsed with zod, supplier text shown only as text, never read
//     aloud in the brief;
//   - nothing here approves or pays: each tile only opens the app where a person acts (Approvals, Purser Cloud, the
//     Agents hub, Pilot, the Security Center). Above the CFO's limit only the CFO's passkey over the exact terms does.
//   - the daily brief is built from the same tiles only; no model is called for it.
import { z } from "zod";
import { cloudWaiting, type Waiting } from "./approvalsView.js";
import { guardNow, lastPass } from "./guardAge.js";

// ---------------------------------------------------------------------------------------------------------------
// Money: integer cents, exact.

const DECIMAL = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/;
/** Cloud's decimal string as integer cents, exactly; null for anything that is not at most two decimals. */
export function toCents(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = DECIMAL.exec(s);
  if (!m) return null;
  const v = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] && v !== 0 ? -v : v;
}

/** Integer cents for display: "EUR 1,234.56", "-EUR 0.05". No float on the way. */
export function formatCents(cents: number, currency: string | null): string {
  if (!Number.isSafeInteger(cents)) return "—";
  const a = Math.abs(cents), whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ","), frac = String(a % 100).padStart(2, "0");
  return `${cents < 0 ? "-" : ""}${currency ? `${currency} ` : ""}${whole}.${frac}`;
}

/** Per-currency integer cents, summed exactly; a sum that leaves safe integers is refused. */
function addTo(m: Record<string, number>, cur: string, c: number): void {
  const n = (m[cur] ?? 0) + c;
  if (!Number.isSafeInteger(n)) throw new Error("a sum beyond what cents can hold exactly");
  m[cur] = n;
}
const perCurrency = (m: Record<string, number>) => Object.keys(m).sort().map((k) => formatCents(m[k]!, k)).join(" + ") || "nothing";

// ---------------------------------------------------------------------------------------------------------------
// Cloud's answers, as the cockpit reads them (unknown fields ignored; a wrong one refuses the whole answer).

const Money = z.string().refine((s) => toCents(s) !== null, "not exact cents");
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}(T[0-9:.]{2,15}Z?)?$/);
const Cur = z.string().regex(/^[A-Z]{3,4}$/);
const Count = z.number().int().min(0).max(1_000_000);
const CentsMap = z.record(Cur, z.number().int()).refine((m) => Object.keys(m).length <= 40);

const CashAnswer = z.object({ currency: Cur, as_of: Day, cash: Money, projection: z.array(z.object({ week_to: Day, expected_in: Money, due_out: Money, projected_net_cash: Money })).min(1).max(13) });
const OverviewAnswer = z.object({ currency: Cur, as_of: Day.nullable(), cash: z.array(z.object({ day: Day, in: Money, out: Money })).max(5000), invoices: z.object({ paid: z.object({ count: Count, amount: Money }) }) });
const AttentionAnswer = z.object({ as_of: Day, due_7_days_cents: CentsMap, overdue_cents: CentsMap, waiting: z.object({ for_cfo: Count, for_supplier_check: Count, for_a_person: Count }), blocked_by_reason: z.record(z.string().regex(/^[a-z_]{2,60}$/), Count).refine((m) => Object.keys(m).length <= 60) });
const DecisionsAnswer = z.object({ items: z.array(z.object({ at: Day, who: z.string().max(120), text: z.string().max(600), by: z.enum(["agent", "cfo", "code", "rail"]) })).max(100) });
const PilotAnswer = z.object({ acceptance: z.object({ verdict: z.enum(["PASS", "FAIL", "NO RECORD"]), passed: Count, total: Count, stale: z.boolean() }), progress: z.object({ read: z.boolean(), done: Count, steps: z.array(z.object({ from: z.enum(["records", "by hand"]) })).max(30) }).optional() });
const GuardAnswer = z.object({ findings: z.array(z.unknown()).max(10_000).optional() });

/** The codes Purser Cloud holds an invoice under when the bank details it names are not the ones on file. */
export const BANK_CODES = ["bank_details_changed", "possible_fraud", "bank_change_language"] as const;

// ---------------------------------------------------------------------------------------------------------------
// The view.

/** One answer as fetched: raw is null (with why) when it was not read. */
export interface Fetched { raw: unknown; why: string | null }
export interface CockpitInput {
  sample: boolean;
  host: string;
  now: Date;
  overview: Fetched; cash: Fetched; attention: Fetched; approvals: Fetched; decisions: Fetched;
  /** The Pilot app's own answer (pilot.ts with its progress), and the guard's state file, both on this machine. */
  pilot: Fetched; guard: Fetched;
}

export type TileId = "cash" | "week" | "upcoming" | "approvals" | "bank" | "agents" | "pilot" | "guard";
export type OpenApp = "approvals" | "cloud" | "agents" | "pilot" | "security";
export interface Tile {
  id: TileId;
  title: string;
  /** live: from Purser Cloud's (or this machine's) answer; sample: from sampleCockpitInput; never both. */
  state: "live" | "sample" | "not_read" | "refused";
  flag: "ok" | "warn" | "bad" | "off";
  headline: string;
  lines: string[];
  /** The figures behind the headline, integer cents or counts; null when not read. */
  figures: Record<string, number | null>;
  /** The sentence the daily brief takes from this tile (figures only, never supplier text). */
  brief: string;
  open: OpenApp;
  open_label: string;
  why: string | null;
}
export interface CockpitView { sample: boolean; source: string; at: string; tiles: Tile[]; brief: Brief; answers: Answers }

/** The first screen after sign-in answers three questions, and nothing else above the fold (22 Dec 2026, the owner):
 *  what waits for my signature, is this laptop safe, what did the agents do; and, where there is room, one quiet row of
 *  the day's money. Each is read from the same answers as the tiles, with the same rules (no figure from an answer that
 *  was not read or was refused), written the way people write: "€3,120.00", "due 25 Dec", "Payer proposed paying".
 *  "Ready" counts only what can be signed: an entry Purser Cloud sent that could not be read is said under the list and
 *  left out of the count. That count is the one number for it everywhere (readyToSign: the top bar, the status line,
 *  the Security Center); this laptop's card is about the laptop only (the page joins the guard with the Security
 *  Center's own verdict, less what waits on payments). */
export interface SignItem { proposal_id: string; what: string; amount: string | null; due: string | null; terms_sha256: string | null }
export interface DayCell { id: "cash" | "week" | "due"; label: string; value: string; line: string }
export interface Answers {
  sample: boolean;
  sign: { state: Tile["state"]; ready: number | null; unreadable: number; items: SignItem[]; line: string; unreadableLine: string | null };
  agents: { state: Tile["state"]; count: number | null; items: { at: string; who: string; text: string; by: string }[]; line: string };
  guard: { state: Tile["state"]; incidents: number | null; line: string };
  day: DayCell[];
}
interface DayInput { cash: { cents: number; currency: string; asOf: string } | null; week: { inCents: number; outCents: number; currency: string } | null; due: { due: Record<string, number>; overdue: Record<string, number> } | null }

export interface Brief { title: string; lines: string[]; speech: string; model: "none" }

const OPEN_LABEL: Record<OpenApp, string> = { approvals: "Open Approvals", cloud: "Open Purser Cloud", agents: "Open the Agents hub", pilot: "Open Pilot", security: "Open the Security Center" };
export const NO_APPROVAL = "Nothing here approves or pays: above the limit only the CFO's passkey over the exact terms (Face ID, or the Purser Key on the vault's screen).";

function make(id: TileId, title: string, open: OpenApp, sample: boolean, f: Fetched, schema: z.ZodType, fill: (d: never) => Omit<Tile, "id" | "title" | "state" | "open" | "open_label" | "why">): Tile {
  const base = { id, title, open, open_label: OPEN_LABEL[open] };
  if (f.raw === null || f.raw === undefined) {
    const why = f.why ?? "not read";
    return { ...base, state: "not_read", flag: "off", headline: "Not read", lines: [why], figures: {}, brief: `${title}: not read (${why}).`, why };
  }
  const p = schema.safeParse(f.raw);
  let filled: ReturnType<typeof fill> | null = null;
  if (p.success) { try { filled = fill(p.data as never); } catch { filled = null; } }
  if (!filled) {
    const why = "Purser Cloud's answer was not in the form the Cockpit reads, so no figure from it is shown";
    return { ...base, state: "refused", flag: "bad", headline: "Answer refused", lines: [why], figures: {}, brief: `${title}: the answer was refused, not shown.`, why };
  }
  return { ...base, ...filled, state: sample ? "sample" : "live", why: null };
}

const dayOf = (s: string) => s.slice(0, 10);
const words = (d: string) => { const t = Date.parse(`${dayOf(d)}T00:00:00Z`); return Number.isFinite(t) ? new Date(t).toUTCString().slice(0, 11).replace(",", "") : d; };
/** Monday of the ISO week that holds `day` (YYYY-MM-DD). */
export function mondayOf(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`), wd = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - wd * 86_400_000).toISOString().slice(0, 10);
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function cockpitView(input: CockpitInput): CockpitView {
  const S = input.sample, today = input.now.toISOString().slice(0, 10);
  // The day row's figures, as the tiles below read them (declared before them: their fill() writes here).
  const day: DayInput = { cash: null, week: null, due: null };

  const cash = make("cash", "Cash position", "cloud", S, input.cash, CashAnswer, (d: z.infer<typeof CashAnswer>) => {
    const c = toCents(d.cash)!, last = d.projection.at(-1)!, proj = toCents(last.projected_net_cash)!;
    day.cash = { cents: c, currency: d.currency, asOf: dayOf(d.as_of) };
    return { flag: proj < 0 ? "warn" : "ok", headline: formatCents(c, d.currency), figures: { cash_cents: c, projected_cents: proj, weeks: d.projection.length },
      lines: [`As of ${words(d.as_of)}`, `Projected ${formatCents(proj, d.currency)} by ${words(last.week_to)}, from due days in the books (not a forecast model)`],
      brief: `Cash is ${formatCents(c, d.currency)} as of ${words(d.as_of)}, projected ${formatCents(proj, d.currency)} by ${words(last.week_to)} from due days.` };
  });

  const week = make("week", "Money in and out this week", "cloud", S, input.overview, OverviewAnswer, (d: z.infer<typeof OverviewAnswer>) => {
    const end = d.as_of ? dayOf(d.as_of) : today, from = mondayOf(end);
    let inC = 0, outC = 0, days = 0;
    for (const x of d.cash) if (x.day >= from && x.day <= end) { inC += toCents(x.in)!; outC += toCents(x.out)!; days++; if (!Number.isSafeInteger(inC) || !Number.isSafeInteger(outC)) throw new Error("overflow"); }
    day.week = { inCents: inC, outCents: outC, currency: d.currency };
    return { flag: "ok", headline: `In ${formatCents(inC, d.currency)} · out ${formatCents(outC, d.currency)}`, figures: { in_cents: inC, out_cents: outC, net_cents: inC - outC, days_with_movements: days, paid_invoices: d.invoices.paid.count },
      lines: [`${words(from)} to ${words(end)}, ${d.currency} only, fees in the money out`, `Net ${formatCents(inC - outC, d.currency)} · ${plural(d.invoices.paid.count, "supplier invoice")} paid in all`],
      brief: `This week so far, ${formatCents(inC, d.currency)} came in and ${formatCents(outC, d.currency)} went out.` };
  });

  let waiting: Waiting[] | null = null;
  let decided: z.infer<typeof DecisionsAnswer>["items"] | null = null;
  const approvals = make("approvals", "Approvals waiting", "approvals", S, input.approvals, z.unknown(), (raw: unknown) => {
    const w = cloudWaiting(raw, input.host); waiting = w;
    const sums: Record<string, number> = {}; let unpriced = 0;
    for (const x of w) { const c = toCents(x.amount); if (c !== null && x.currency) addTo(sums, x.currency, c); else if (x.kind === "invoice") unpriced++; }
    const inv = w.filter((x) => x.kind === "invoice").length;
    return { flag: w.length ? "warn" : "ok", headline: w.length ? `${w.length} waiting for Face ID / your Purser Key` : "Nothing waiting", figures: { waiting: w.length, invoices: inv, proposals: w.length - inv, ...Object.fromEntries(Object.entries(sums).map(([k, v]) => [`total_${k}_cents`, v])) },
      lines: [w.length ? `${plural(inv, "invoice")} (${perCurrency(sums)}${unpriced ? `; ${unpriced} without a readable amount` : ""}), ${plural(w.length - inv, "other proposal")}` : "Purser Cloud holds nothing for the CFO", NO_APPROVAL],
      brief: w.length ? `${plural(w.length, "item")} ${w.length === 1 ? "waits" : "wait"} for your Face ID or Purser Key, ${perCurrency(sums)} in invoices.` : "Nothing waits for your Face ID." };
  });

  const upcoming = make("upcoming", "Upcoming payments", "approvals", S, input.attention, AttentionAnswer, (d: z.infer<typeof AttentionAnswer>) => {
    const due = d.due_7_days_cents, over = d.overdue_cents, n = Object.keys(over).length;
    day.due = { due, overdue: over };
    const next = (waiting ?? []).filter((x) => x.kind === "invoice" && x.due).sort((a, b) => a.due!.localeCompare(b.due!)).slice(0, 5)
      .map((x) => `${dayOf(x.due!)} · ${(x.payee ?? "supplier not read").slice(0, 60)} · ${toCents(x.amount) !== null && x.currency ? formatCents(toCents(x.amount)!, x.currency) : "amount not read"}`);
    return { flag: n ? "warn" : "ok", headline: `Due within 7 days: ${perCurrency(due)}`, figures: { ...Object.fromEntries(Object.entries(due).map(([k, v]) => [`due7_${k}_cents`, v])), ...Object.fromEntries(Object.entries(over).map(([k, v]) => [`overdue_${k}_cents`, v])) },
      lines: [`Overdue: ${perCurrency(over)}`, ...(next.length ? ["Next waiting for the CFO (supplier names are the supplier's own text):", ...next] : [])],
      brief: `Due within seven days: ${perCurrency(due)}${n ? `; overdue: ${perCurrency(over)}` : "; nothing overdue"}.` };
  });

  const bank = make("bank", "Suppliers with changed bank details", "cloud", S, input.attention, AttentionAnswer, (d: z.infer<typeof AttentionAnswer>) => {
    const held = BANK_CODES.reduce((k, c) => k + (d.blocked_by_reason[c] ?? 0), 0), fresh = d.waiting.for_supplier_check;
    return { flag: held ? "bad" : fresh ? "warn" : "ok", headline: held ? `${plural(held, "invoice")} held: bank details changed` : "No changed bank details", figures: { bank_changes: held, new_suppliers: fresh },
      lines: [held ? "Flagged: a person confirms the account with the supplier on a number already on file; only then can the CFO sign" : "Every invoice names the account on file", `${plural(fresh, "new supplier")} waiting for a person's check`],
      brief: held ? `Warning: ${plural(held, "invoice")} ${held === 1 ? "is" : "are"} held because the bank details changed; confirm by phone on a number already on file.` : "No supplier's bank details changed." };
  });

  const agents = make("agents", "Agents' proposals today", "agents", S, input.decisions, DecisionsAnswer, (d: z.infer<typeof DecisionsAnswer>) => {
    decided = d.items;
    const mine = d.items.filter((x) => x.by === "agent" && dayOf(x.at) === today);
    return { flag: "ok", headline: plural(mine.length, "proposal or decision", "proposals and decisions"), figures: { today: mine.length, in_answer: d.items.length },
      lines: [mine.length ? "The newest (Purser's own words):" : `None by an agent on ${words(today)} among the newest ${d.items.length}`, ...mine.slice(0, 3).map((x) => `${x.at.slice(11, 16) || "--:--"} · ${x.who.slice(0, 40)}: ${x.text.slice(0, 140)}`)],
      brief: `The agents made ${plural(mine.length, "proposal or decision", "proposals and decisions")} today; each one still passes Purser's checks.` };
  });

  const pilot = make("pilot", "Pilot status", "pilot", S, input.pilot, PilotAnswer, (d: z.infer<typeof PilotAnswer>) => {
    const a = d.acceptance, recs = d.progress?.read ? d.progress.steps.filter((x) => x.from === "records").length : null;
    const steps = d.progress?.read ? `${d.progress.done} of ${recs} onboarding steps done` : "onboarding progress not read from Purser Cloud";
    return { flag: a.verdict === "PASS" && !a.stale ? "ok" : a.verdict === "PASS" ? "warn" : "bad", headline: a.verdict === "NO RECORD" ? "No acceptance record" : `Acceptance ${a.verdict}: ${a.passed} of ${a.total}${a.stale ? " (older than a week)" : ""}`,
      figures: { passed: a.passed, total: a.total, onboarding_done: d.progress?.read ? d.progress.done : null, onboarding_steps: recs }, lines: [steps],
      brief: a.verdict === "NO RECORD" ? "The pilot has no acceptance record yet." : `Pilot acceptance ${a.verdict === "PASS" ? "passes" : "fails"}, ${a.passed} of ${a.total}${a.stale ? ", but the record is older than a week" : ""}; ${steps}.` };
  });

  // An old "nothing found" is no answer about now (guardAge.ts): the tile then says the guard was not read, with why.
  const gn = guardNow(input.guard.raw, input.now.getTime()), silent = !S && input.guard.raw !== null && input.guard.raw !== undefined && gn.state === "unknown";
  const guard = make("guard", "Guard", "security", S, silent ? { raw: null, why: `the guard did not answer${lastPass(gn) ? `; ${lastPass(gn)}` : ""}` } : input.guard, GuardAnswer, (d: z.infer<typeof GuardAnswer>) => {
    const n = (d.findings ?? []).length;
    return { flag: n ? "bad" : "ok", headline: n ? `${plural(n, "open incident")}` : "No open incident", figures: { incidents: n }, lines: [n ? "Open the Security Center before you type a PIN" : "The guard on this machine holds"], brief: n ? `The guard has ${plural(n, "open incident")}: open the Security Center first.` : "The guard has no open incident." };
  });

  const tiles = [approvals, cash, week, upcoming, bank, agents, pilot, guard];
  // A tile from a sample answer never reads as live (make): the whole view is one or the other.
  const view: CockpitView = { sample: S, source: S ? "Sample data, not your company's: nothing here is live" : `Purser Cloud (${input.host || "no host set"}), read only`, at: input.now.toISOString(), tiles, brief: { title: "", lines: [], speech: "", model: "none" }, answers: { sample: S, sign: { state: "not_read", ready: null, unreadable: 0, items: [], line: "", unreadableLine: null }, agents: { state: "not_read", count: null, items: [], line: "" }, guard: { state: "not_read", incidents: null, line: "" }, day: [] } };
  view.brief = dailyBrief(view, input.now);
  view.answers = answers(view, waiting, decided, day);
  return view;
}

const SYMBOL: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };
/** Integer cents the way people write money: "€3,120.00", "-€0.05", "CHF 12.00" for a currency without a symbol. */
export function money(cents: number, currency: string | null): string {
  const s = formatCents(cents, null), sym = currency ? SYMBOL[currency] : undefined;
  if (s === "—") return s;
  const neg = s.startsWith("-"), body = neg ? s.slice(1) : s;
  return `${neg ? "-" : ""}${sym ?? (currency ? `${currency} ` : "")}${body}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-25" as people write it: "25 Dec". */
export function dayWords(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]!}` : iso.slice(0, 10);
}
/** A record's sentence after its actor: "Proposed paying" reads "proposed paying" after "Payer"; an id stays as written. */
const lowerFirst = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t);
/** The page says "Sample" once, at the top: the rows leave the "(sample)" of every line out. */
const unsample = (t: string, sample: boolean) => (sample ? t.replace(/\s*\(sample\)/g, "") : t);
const perMoney = (m: Record<string, number>) => Object.keys(m).sort().map((k) => money(m[k]!, k)).join(" + ") || "nothing";

/** What can be signed, of what Purser Cloud holds for the CFO: every entry it sent that could be read. The one count. */
export function readyToSign(w: readonly Waiting[]): Waiting[] {
  return w.filter((x) => !x.proposal_id.startsWith("unreadable-"));
}

export function answers(v: Pick<CockpitView, "tiles" | "sample">, waiting: Waiting[] | null, decided: { at: string; who: string; text: string; by: string }[] | null, day: DayInput = { cash: null, week: null, due: null }): Answers {
  const S = v.sample;
  const t = (id: TileId) => v.tiles.find((x) => x.id === id)!;
  const ap = t("approvals"), ag = t("agents"), gd = t("guard");
  const ok = (x: Tile) => x.state === "live" || x.state === "sample";
  const ready = ok(ap) && waiting ? readyToSign(waiting) : null, unreadable = ok(ap) && waiting ? waiting.length - (ready?.length ?? 0) : 0;
  const items: SignItem[] = ready ? [...ready].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999")).slice(0, 3).map((x) => {
    const c = toCents(x.amount);
    const what = x.kind === "proposal" ? "A proposal to sign (not a payment, so no amount)" : unsample(x.payee ?? "Supplier name not read", S).slice(0, 60);
    return { proposal_id: x.proposal_id, what, amount: c !== null && x.currency ? money(c, x.currency) : null, due: x.due ? `due ${dayWords(x.due)}` : null, terms_sha256: x.terms_sha256 && /^[0-9a-f]{64}$/.test(x.terms_sha256) ? x.terms_sha256 : null };
  }) : [];
  const n = ready ? ready.length : null;
  const did = ok(ag) && decided ? [...decided].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5).map((x) => ({ at: x.at, who: unsample(x.who, S).slice(0, 40), text: lowerFirst(unsample(x.text, S)).slice(0, 160), by: x.by })) : [];
  const incidents = ok(gd) ? (gd.figures.incidents ?? null) : null;
  const cells: DayCell[] = [];
  if (day.cash) cells.push({ id: "cash", label: "Cash", value: money(day.cash.cents, day.cash.currency), line: `on ${dayWords(day.cash.asOf)}` });
  if (day.week) cells.push({ id: "week", label: "This week", value: `${money(day.week.inCents, day.week.currency)} in`, line: `${money(day.week.outCents, day.week.currency)} out` });
  if (day.due) cells.push({ id: "due", label: "Due in 7 days", value: perMoney(day.due.due), line: Object.keys(day.due.overdue).length ? `${perMoney(day.due.overdue)} overdue` : "nothing overdue" });
  const it = (k: number) => (k === 1 ? "it" : "them");
  return {
    sample: S,
    sign: {
      state: ap.state, ready: n, unreadable, items,
      line: n === null ? ap.lines[0] ?? "Not read" : n ? `${n === 1 ? "It waits" : "They wait"} for your passkey. You sign in Purser Cloud, on your phone; this laptop cannot approve.` : "Nothing waits for your signature.",
      unreadableLine: unreadable ? `${unreadable === 1 ? "One payment" : `${unreadable} payments`} could not be read, so ${unreadable === 1 ? "it is" : "they are"} not counted. Open ${it(unreadable)} in Purser Cloud.` : null,
    },
    agents: { state: ag.state, count: ok(ag) && decided ? decided.length : null, items: did, line: ok(ag) ? (did.length ? "The newest, from Purser's own record. Each one still passed Purser's checks." : "No decision in the newest record.") : ag.lines[0] ?? "Not read" },
    guard: { state: gd.state, incidents, line: incidents === null ? gd.lines[0] ?? "Not read" : incidents ? `${plural(incidents, "open incident")}: open the Security Center before you type a PIN.` : "The guard on this laptop holds." },
    day: cells,
  };
}

/** The morning summary: the tiles' own sentences, in the order an owner reads them; no model, no supplier text. */
export function dailyBrief(v: Pick<CockpitView, "sample" | "tiles">, now: Date): Brief {
  const order: TileId[] = ["guard", "approvals", "bank", "cash", "week", "upcoming", "agents", "pilot"];
  const lines = [
    ...(v.sample ? ["Sample data, not your company's: nothing in this brief is live."] : []),
    `Good morning. Here is ${words(now.toISOString())}.`,
    ...order.map((id) => v.tiles.find((t) => t.id === id)?.brief).filter((x): x is string => !!x),
    NO_APPROVAL,
  ];
  return { title: `${v.sample ? "Sample brief" : "Morning brief"}, ${words(now.toISOString())}`, lines, speech: lines.join(" ").replace(/·/g, ",").replace(/\s+/g, " ").trim(), model: "none" };
}

// ---------------------------------------------------------------------------------------------------------------
// The indicator's part: what the state file carries for "payment executed" and "bank detail change" notifications.

export interface CockpitSignal { at: string; executed: number | null; bank_changes: number | null }
let lastSignal: CockpitSignal | null = null;
/** Remember the counts of a live read (a sample view is never remembered: the indicator shows only live answers). */
export function rememberCockpit(v: CockpitView): void {
  if (v.sample) return;
  const fig = (id: TileId, k: string) => { const t = v.tiles.find((x) => x.id === id); return t && t.state === "live" ? t.figures[k] ?? null : null; };
  lastSignal = { at: v.at, executed: fig("week", "paid_invoices"), bank_changes: fig("bank", "bank_changes") };
}
export const cockpitSignal = (): CockpitSignal | null => lastSignal;
export const forgetCockpit = (): void => { lastSignal = null; };

// ---------------------------------------------------------------------------------------------------------------
// Sample data: what the sample backend (branding/sample.ts) and the renders show. Shaped as Purser Cloud's answers so
// the same parser reads it; every view made from it says "sample" on each tile and in the brief.

export function sampleCockpitInput(now: Date): CockpitInput {
  const day = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
  const at = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const hex = (c: string) => c.repeat(64);
  const fetched = (raw: unknown): Fetched => ({ raw, why: null });
  const days = [-6, -5, -4, -3, -2, -1, 0].map((d, i) => ({ day: day(d), in: ["0.00", "1250.00", "0.00", "480.50", "0.00", "2200.00", "0.00"][i]!, out: ["312.40", "0.00", "1180.00", "95.99", "640.00", "0.00", "220.10"][i]!, net: "0.00" }));
  return {
    sample: true, host: "cloud.purser.example", now,
    overview: fetched({ currency: "EUR", as_of: now.toISOString(), since: day(-30), money: { in: "3930.50", out: "2448.49", net: "1482.01" }, cash: days, invoices: { paid: { count: 14, amount: "18240.00" }, waiting_cfo: { count: 2, amount: "4680.00" } }, agents: { decisions: 41, by_fallback: 0 }, feed: [] }),
    cash: fetched({ currency: "EUR", as_of: day(0), cash: "48210.37", opening_balance: "40000.00", net_cash: "8210.37", net_flow_last_30_days: "1482.01", open: { receivables: "6400.00", payables: "9120.00" }, projection: [{ week_from: day(1), week_to: day(7), expected_in: "2200.00", due_out: "4680.00", net: "-2480.00", projected_net_cash: "45730.37" }, { week_from: day(8), week_to: day(14), expected_in: "4200.00", due_out: "4440.00", net: "-240.00", projected_net_cash: "45490.37" }], basis: "due days" }),
    attention: fetched({ as_of: day(0), open_cents: { EUR: 912000 }, due_7_days_cents: { EUR: 468000 }, due_30_days_cents: { EUR: 912000 }, overdue_cents: {}, waiting: { for_cfo: 2, for_supplier_check: 1, for_a_person: 0 }, blocked_by_reason: { bank_details_changed: 1, duplicate: 1 } }),
    // Two invoices, and one proposal whose id is not text: what an entry Purser Cloud sent that cannot be read looks like.
    approvals: fetched({ invoices: [{ id: "AP-0007", vendor: "Kanaalweg Transport B.V. (sample)", invoice_no: "KT-2291", currency: "EUR", total: "3120.00", due_date: day(3), proposal_id: "P-0011", approve_in: "https://cloud.purser.example/approvals/P-0011" }, { id: "AP-0009", vendor: "Atelier Noord (sample)", invoice_no: "AN-118", currency: "EUR", total: "1560.00", due_date: day(6), proposal_id: "P-0012", approve_in: "https://cloud.purser.example/approvals/P-0012" }], proposals: [{ id: 13, kind: "new_supplier", filed_at: at(5), filed_by: "Checker", terms_sha256: hex("a"), approve_in: "https://cloud.purser.example/approvals/P-0013" }], how_to_approve: "Face ID in Purser Cloud" }),
    decisions: fetched({ agent_decisions: 41, by_fallback: 0, entries_total: 60, items: [{ at: at(1), who: "Payer", text: "Proposed paying AP-0009 by bank transfer (sample)", by: "agent", tone: "info" }, { at: at(2), who: "Checker", text: "Held AP-0008: the bank details changed (sample)", by: "agent", tone: "wait" }, { at: at(3), who: "Reader", text: "Read invoice AN-118 (sample)", by: "agent", tone: "info" }, { at: at(30), who: "CFO", text: "Approved P-0010 with Face ID (sample)", by: "cfo", tone: "ok" }] }),
    pilot: fetched({ acceptance: { verdict: "PASS", passed: 7, total: 7, stale: false }, progress: { read: true, done: 3, steps: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ from: [1, 2, 8, 9].includes(n) ? "by hand" : "records" })) } }),
    guard: fetched({ at: now.toISOString(), findings: [] }),
  };
}
