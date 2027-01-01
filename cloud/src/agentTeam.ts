// Who works for THIS company, from its own log (1 January 2027; docs/cloud.md "Agents"): what each agent did in the last thirty days,
// and where a person decided otherwise. An agent without a row is not here, and no figure is. Every row is the company's own (the
// caller's TenantDb); a row that only repeats an earlier answer counts for nothing.
import { workedOut, workerOf } from "./consoleData.js";

export interface TeamRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }
type TeamId = "reader" | "second_reader" | "checker" | "coder" | "payer" | "caseworker" | "controller";
interface TeamMember {
  id: TeamId;
  /** In those days: documents it read, invoices it decided on, booked, planned or worked out, months it looked over. */
  did: number;
  /** Ever, so one that did nothing lately is still of the team. */
  ever: number;
  last_at: string;
  /** Its models, as its own rows say. */
  models: string[];
  /** Where a person decided otherwise in those days, the newest first: at most ten named. */
  overruled: { n: number; invoices: { id: string; vendor: string }[] };
  /** Where Purser's own code was stricter, or used its own plan, in those days. */
  by_code: number;
  /** The Caseworker only: for how many of those Purser's own rules were enough, and no model was asked. */
  by_rules?: number;
}
const ORDER: readonly TeamId[] = ["reader", "second_reader", "checker", "coder", "payer", "caseworker", "controller"], NAMED = 10;
export const TEAM_DAYS = 30;
const load = (r: TeamRow): Record<string, unknown> => { try { const v = JSON.parse(r.payload_json) as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; } };

export function teamOf(audit: readonly TeamRow[], invoices: readonly { id: string; vendor: string }[], since: string): TeamMember[] {
  const vendor = new Map(invoices.map((i) => [i.id, i.vendor])), did = new Map<TeamId, { month: Set<string>; ever: Set<string>; last: string; models: Set<string>; no: string[]; code: Set<string> }>();
  const of = (id: TeamId) => { let m = did.get(id); if (!m) did.set(id, m = { month: new Set(), ever: new Set(), last: "", models: new Set(), no: [], code: new Set() }); return m; };
  const work = (id: TeamId, what: string, r: TeamRow, p: Record<string, unknown>, strict = false): void => {
    const m = of(id); m.ever.add(what); if (r.ts > m.last) m.last = r.ts; if (r.ts >= since) { m.month.add(what); if (strict) m.code.add(what); }
    if (typeof p["model"] === "string" && p["model"]) m.models.add(p["model"]);
  };
  // What the Checker last said of an invoice, for a person who then decided otherwise.
  const said = new Map<string, "pay" | "hold">();
  // And what the Caseworker last said of one, by its step and what that was about.
  const solved = new Map<string, { step: string; about: unknown }>(), ruled = new Set<string>();
  const no = (id: TeamId, subject: string | null, r: TeamRow): void => { if (did.has(id) && r.ts >= since && subject) of(id).no.push(subject); };
  for (const r of audit) {
    const p = load(r), s = r.subject ?? "", w = workerOf(r), model = p["source"] === "claude" && p["reused"] !== true;
    if (w === "reader" && /\.read$/.test(r.event)) work("reader", s.replace(/^ap\.[a-z]+:/, ""), r, p);
    else if (w === "second_reader" && r.event === "ap.scan_second_read" && typeof p["model"] === "string") work("second_reader", s, r, p);
    else if (r.event === "ap.coded" && w === "coder") work("coder", s, r, p, !!p["overridden_by"]);
    else if (r.event === "ap.checker_decided" && model) { work("checker", s, r, p, p["overridden"] === true); said.set(s, p["outcome"] === "pay" ? "pay" : "hold"); }
    else if (r.event === "ap.payer_proposed" && model) work("payer", s, r, p, p["overridden"] === true || p["plan_stands"] === true);
    // Its own rules and a model are one clerk here: what counts is that an invoice was worked out, whoever could tell.
    else if (r.event === "ap.case_made") { if (workedOut(p)) { work("caseworker", s, r, p); if (r.ts >= since) { if (p["by"] === "model") ruled.delete(s); else ruled.add(s); } solved.set(s, { step: String(p["step"]), about: p["about"] }); } }
    else if (r.event === "controller.reviewed" && model) work("controller", s, r, p);
    // A person, afterwards. One that typed what could not be read corrected nobody.
    else if (r.actor !== "human") continue;
    else if (r.event === "ap.corrected" && p["typed"] !== true) no("reader", s, r);
    else if (r.event === "ap.booking_changed") no("coder", s, r);
    // Another order than the one it named; or it said "the same bill", and an owner looked and carried on.
    else if (r.event === "po.linked" && solved.get(s)?.step === "link_order" && solved.get(s)!.about !== p["po_no"]) no("caseworker", s, r);
    else if (r.event === "ap.hold_cleared") { if (said.get(s) === "hold") no("checker", s, r); if (solved.get(s)?.step === "same_bill") no("caseworker", s, r); }
    else if (r.event === "ap.status" && p["to"] === "rejected" && said.get(s) === "pay") no("checker", s, r);
    else if (r.event === "month_end.answered" && p["by_model"] === true && p["answer"] === "leave") no("controller", Array.isArray(p["invoices"]) && typeof p["invoices"][0] === "string" ? p["invoices"][0] : null, r);
  }
  return ORDER.flatMap((id): TeamMember[] => {
    const m = did.get(id);
    return m && m.ever.size ? [{ id, did: m.month.size, ever: m.ever.size, last_at: m.last, models: [...m.models].sort(), by_code: m.code.size, ...(id === "caseworker" ? { by_rules: ruled.size } : {}),
      overruled: { n: m.no.length, invoices: [...new Set([...m.no].reverse())].filter((x) => vendor.has(x)).slice(0, NAMED).map((x) => ({ id: x, vendor: vendor.get(x)! })) } }] : [];
  });
}
