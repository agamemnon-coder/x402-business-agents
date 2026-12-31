// Random months of a made-up company, written as the engine writes them (src/ap/pay.ts, src/ap/store.ts,
// cloud/src/engine): the invoices as they stand, every audit row on the way there, the ledger and its reversals. And a
// second reader of those rows that shares no code with the papers (cloud/src/keepsFacts.ts): it walks the log once, from
// the first row to the last, and says what the papers have to say (test/keeps-months.test.ts compares the two).
import { createHash } from "node:crypto";
import type { Sql } from "../../cloud/src/store.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export function dice(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const upTo = (n: number) => Math.floor(next() * n);
  return { odds: (p: number) => next() < p, upTo, pick: <T>(xs: readonly T[]): T => xs[upTo(xs.length)]! };
}
type Dice = ReturnType<typeof dice>;
interface Ev { at: number; order: number; actor: string; event: string; subject: string; payload: Record<string, unknown> }
interface Finding { code: string; level: string; cleared?: string }
const HOUR = 3_600_000, START = Date.parse("2026-11-02T08:00:00.000Z"), iso = (t: number) => new Date(t).toISOString();
const FRAUD = ["duplicate", "possible_duplicate", "possible_fraud", "hidden_text", "totals_mismatch"], DULL = ["missing_fields", "read_from_scan", "new_supplier", "unknown_code_x"];

interface Entry { key: string; reverses: number | null }
class Month {
  ev: Ev[] = []; ledger: Entry[] = []; tx: { ap: string; entries: number[] }[] = []; rows: { id: string; vendor: string; no: string; currency: string; total: string; status: string; received: string; body: Record<string, unknown> }[] = [];
  made: string[] = []; planted: { scenario: string; id: string }[] = []; private n = 0; private p = 0;
  /** Most months are a mix; some are calm (Purser pays nearly all alone), in some a bank refuses much. */
  readonly mood: "mixed" | "calm" | "rough";
  constructor(readonly d: Dice) { this.mood = d.pick(["mixed", "mixed", "mixed", "calm", "rough"]); }
  log(at: number, actor: string, event: string, subject: string, payload: Record<string, unknown>) { this.ev.push({ at, order: this.n++, actor, event, subject, payload }); }
  post(key: string, reverses: number | null = null): number { this.ledger.push({ key, reverses }); return this.ledger.length; }

  bill(id: string, o: { copyOf?: string; planted?: boolean } = {}): void {
    const { d } = this, received = START + (d.odds(.35) ? 72 + d.upTo(6) : d.upTo(27 * 24)) * HOUR + d.upTo(60) * 60_000, currency = d.odds(.85) ? "EUR" : d.pick(["SEK", "USD"]), total = d.odds(.03) ? "unclear" : `${10 + d.upTo(9_000)}.${String(d.upTo(100)).padStart(2, "0")}`;
    let t = received, status = "received", findings: Finding[] = [], proposal: string | null = null, paid_at: string | null = null, own: Record<string, unknown> | null = null, booked = 0, version = 0;
    const body: Record<string, unknown> = {}, go = (h: number) => (t += Math.max(1, Math.round(h * 60)) * 60_000);
    const move = (to: string, actor: string, more: Record<string, unknown> = {}) => { if (to !== status) this.log(t, actor, "ap.status", id, { from: status, to, ...more }); status = to; };
    const accrue = () => { if (!booked) { booked = this.post(`ap-accrual|${id}${version ? `@v${version + 1}` : ""}`); version++; } }, unbook = () => { if (booked) this.post(`rev|${booked}`, booked); booked = 0; };
    const end = () => {
      this.rows.push({ id, vendor: `Firma ${id}`, no: `N-${id}`, currency, total, status, received: iso(received), body: { ...body, findings, proposal_id: proposal, paid_at, due_date: d.odds(.93) ? iso(received + (4 + d.upTo(25)) * 24 * HOUR).slice(0, 10) : null, issue_date: iso(received - 48 * HOUR).slice(0, 10), ...(own ? { own_bank: own } : {}) } });
    };
    this.log(t, "system", "ap.received", id, { from: "upload" });
    if (d.odds(.05)) this.log(go(1), "human", "ap.corrected", id, { by: "Someone" });
    if (!o.planted && !o.copyOf && d.odds(.07)) { body.doc_kind = "credit_note"; findings = [{ code: "credit_note", level: "review" }]; move("needs_review", "system"); return end(); }
    const reject = () => {
      const how = d.pick(["person", "person", "reset", "replaced"]); go(3);
      move("rejected", how === "reset" ? "system" : "human", { reason: how }); if (how === "replaced") this.log(t, "human", "ap.superseded", id, { by: "AP-NEW" }); unbook();
    };
    // A real account: the pilot's own rule holds it, and a person may have a copy of it paid.
    if (!o.planted && !o.copyOf && d.odds(.2)) {
      findings = [{ code: "sandbox_real_iban", level: "block" }]; move("blocked", "system"); end();
      for (let k = d.pick([0, 1, 1, 1, 2]); k > 0; k--) { const copy = `${id}C${k}`; this.log(go(2), "human", "ap.practice_copy", copy, { of: id }); this.made.push(copy); this.bill(copy, { copyOf: id }); const c = this.rows.at(-1)!, me = this.rows.find((r) => r.id === id)!; c.currency = me.currency; c.total = me.total; }
      return;
    }
    const hold = () => { findings = [...new Set([d.pick([...FRAUD, ...DULL]), ...(d.odds(.4) ? [d.pick([...FRAUD, ...DULL])] : [])])].map((code) => ({ code, level: d.pick(["block", "review"]) })); go(.1); move(d.pick(["blocked", "needs_review"]), "system"); };
    const letGo = (codes: string[]) => {
      go(1 + d.upTo(90));
      if (codes.length === 1 && /duplicate/.test(codes[0]!) && d.odds(.5)) this.log(t, "human", "ap.duplicate_cleared", id, { by: "Someone", twins: [] });
      else if (codes[0] === "hidden_text" && codes.length === 1 && d.odds(.5)) this.log(t, "human", "ap.words_released", id, { by: "Someone", findings: codes });
      else this.log(t, "human", "ap.hold_cleared", id, { by: "Someone", codes, clearance_id: `c${this.n}` });
      findings = findings.map((f) => (codes.includes(f.code) ? { ...f, level: "warn", ...(d.odds(.7) ? { cleared: "c" } : {}) } : f));
    };
    for (let round = 0; round < 2 && d.odds(round ? .15 : o.planted ? .6 : this.mood === "calm" ? .03 : .3); round++) {
      hold(); const what = d.upTo(10);
      if (what < 4) return end();
      if (what < 6) { reject(); return end(); }
      if (what < 7 && findings.length > 1) { letGo([findings[0]!.code]); return end(); }
      letGo(findings.map((f) => f.code)); go(.1); move("ready", "system");
      if (d.odds(.1)) { this.log(go(1), "system", "ap.hold_clearance_ended", id, { why: "changed", codes: [] }); hold(); return end(); }
    }
    if (status !== "ready") move("ready", "system");
    accrue(); if (d.odds(.1)) { unbook(); accrue(); }
    if (d.odds(.06)) return end();
    if (d.odds(.06)) { reject(); return end(); }
    for (let round = 0; ; round++) {
      const pid = `P-${++this.p}`, terms = sha(`${id}/${pid}`); proposal = pid; go(.2);
      this.log(t, "treasury", "proposal.created", pid, { terms_sha256: terms }); move("waiting_cfo", "system", { proposal_id: pid });
      if (d.odds(.08)) return end();
      const alone = d.odds(this.mood === "calm" ? .95 : .6), by = alone ? "Purser's code" : "Someone"; if (!alone) go(1 + d.upTo(40));
      const known = d.odds(.97); if (known) this.log(t, alone ? "system" : "human", alone ? "proposal.within_limit" : "proposal.approved", pid, { limit: "EUR 5000.00", method: alone ? "policy" : "passkey" });
      const approval = known ? { decision: "APPROVED", by, method: alone ? "policy" : "passkey", at: iso(t), terms_sha256: terms } : null;
      if (known && d.odds(.05)) { status = "bank_file"; own = { state: d.pick(["filed", "pending", "booked", "confirmed", "returned", "unpaid", "check"]), filed_at: iso(t), on: iso(t + 24 * HOUR).slice(0, 10) }; return end(); }
      if (known && d.odds(.04)) { this.log(t, "system", "payment.held_unconfirmed", pid, {}); return end(); }
      if (known && d.odds(.04)) { this.log(t, "system", "guard.hold_set", pid, {}); return end(); }
      if (known && d.odds(.05)) { this.log(t, "system", "execution.blocked", pid, { check: "window" }); this.log(t, "system", "payment.rationale", pid, { outcome: "refused", approval }); return end(); }
      if (known && d.odds(.05)) return end();
      if (round < 2 && d.odds(.05)) { go(30); this.log(t, "system", "proposal.expired", pid, {}); move("ready", "system"); if (d.odds(.4)) { proposal = null; return end(); } continue; }
      go(.02); this.log(t, "awx-executor", "proposal.executing", pid, {});
      if (d.odds(.05)) { this.log(t, "awx-executor", "proposal.failed", pid, {}); return end(); }
      if (d.odds(this.mood === "rough" ? .4 : .08)) {
        go(20); this.log(t, "awx-executor", "payment.rationale", pid, { outcome: "failed", approval }); move("needs_review", "awx-executor", { reason: "failed after it was sent" });
        if (d.odds(.4) && round < 2) { go(5); move("ready", "human"); continue; }
        if (d.odds(.3)) reject();
        return end();
      }
      paid_at = d.odds(.97) ? iso(t) : null; this.log(t, "awx-executor", "payment.rationale", pid, { outcome: "executed", approval }); move("paid", "awx-executor");
      const e = this.post(`payment|${pid}`); this.tx.push({ ap: id, entries: [e] });
      if (!d.odds(.08)) return end();
      go(50); this.log(t, "awx-executor", "payment.rationale", pid, { outcome: "failed", approval }); move("needs_review", "awx-executor", { reason: "came back" }); this.post(`rev|${e}`, e);
      if (d.odds(.5) && round < 2) { go(5); move("ready", "human"); continue; }
      return end();
    }
  }
}

/** One company's month, from a seed: the same one every time. */
export async function writeMonth(sql: Sql, id: string, seed: number): Promise<void> {
  const d = dice(seed), m = new Month(d);
  for (let i = d.pick([0, 1, 2, 4, 8, 12, 20]); i > 0; i--) m.bill(`A${i}`);
  for (let i = d.pick([0, 0, 1, 3, 5]); i > 0; i--) { m.planted.push({ scenario: d.pick(["changed_iban", "inflated"]), id: `Z${i}` }); if (d.odds(.9)) m.bill(`Z${i}`, { planted: true }); }
  await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Een Maand', 'nl', ?)", [id, id, iso(START)]);
  await sql.run("INSERT INTO pilot_window (tenant_id, started_at, ends_at, invoice_limit) VALUES (?, ?, ?, 100)", [id, iso(START), "2026-12-02T08:00:00.000Z"]);
  let seq = 0;
  for (const e of m.ev.sort((a, b) => a.at - b.at || a.order - b.order)) await sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)", [id, ++seq, iso(e.at), e.actor, e.event, e.subject, JSON.stringify(e.payload), sha(`${id}${seq}`)]);
  for (const r of m.rows) { const b = JSON.stringify({ id: r.id, vendor: r.vendor, invoice_no: r.no, currency: r.currency, total: r.total, status: r.status, ...r.body }); await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '', ?, ?, ?, 'x', ?, ?, 1, ?, 'x')", [id, r.id, r.vendor, r.no, r.currency, r.total, r.status, r.received, r.received, b]); }
  for (const x of m.made) await sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, 'practice_copy', 0, NULL, ?)", [id, x, iso(START)]);
  for (const [i, x] of m.planted.entries()) await sql.run("INSERT INTO pilot_releases (tenant_id, seq, released_at, scenario, fraud, filed, invoice_id, findings) VALUES (?, ?, ?, ?, 1, 'invoice', ?, '')", [id, i + 1, iso(START), x.scenario, x.id]);
  for (const [i, e] of m.ledger.entries()) await sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, entry_json, prev_hash, entry_hash) VALUES (?, ?, '2026-11-20', '2026-11-20', '', ?, '', ?)", [id, i + 1, JSON.stringify({ source_key: e.key, reverses: e.reverses }), sha(`${id}e${i}`)]);
  const cols = await sql.all<{ name: string; type: string; notnull: number }>("SELECT name, type, \"notnull\" FROM pragma_table_info('transactions')", []);
  for (const [i, x] of m.tx.entries()) {
    const known: Record<string, string | number> = { tenant_id: id, id: `tx${i}`, sort_key: `k${String(i).padStart(4, "0")}`, body_json: JSON.stringify({ id: `tx${i}`, invoice: { ap_id: x.ap }, booking: { entry_ids: x.entries } }) }, use = cols.filter((c) => c.name in known || c.notnull);
    await sql.run(`INSERT INTO transactions (${use.map((c) => c.name).join(", ")}) VALUES (${use.map(() => "?").join(", ")})`, use.map((c) => known[c.name] ?? (/INT/i.test(c.type) ? 1 : "x")));
  }
}

// ---- The second reader ------------------------------------------------------------------------------------------------

const WORDS = {
  alone: "Paid without you", signed: "Paid after a signature", cleared: "Held, but it was fine", unsaid: "Paid, who decided is not on record", bank: "Paid by your own bank", failed: "Sent, but failed or came back", way: "Decided, on its way",
  stopped: "Stopped and not paid", refused: "Turned down by you", aside: "Set aside, not paid", waiting: "Waiting for you", unsure: "Sent, may have been paid", checked: "Checked, nothing found, not paid", open: "Not finished",
} as const;
export type Kind = keyof typeof WORDS;
const DUTCH: Partial<Record<Kind, string>> = { bank: "Betaald door je eigen bank", failed: "Verstuurd, mislukt of teruggekomen", way: "Besloten, onderweg", unsure: "Verstuurd, misschien al betaald", stopped: "Gestopt en niet betaald", refused: "Door jou afgewezen", aside: "Terzijde gelegd, niet betaald" };
const number = (k: number) => ["no", "one", "two", "three"][k] ?? String(k), Up = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const cash = (c: number, cur: string) => `${cur === "EUR" ? "€" : cur === "USD" ? "$" : `${cur} `}${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
class Tally {
  n = 0; private by: Record<string, number> = {}; bad = 0;
  add(cur: string, total: string) { this.n++; if (/^\d+\.\d\d$/.test(total)) this.by[cur] = (this.by[cur] ?? 0) + Number(total.replace(".", "")); else this.bad++; }
  list() { return ["EUR", "SEK", "USD"].filter((c) => c in this.by).map((c) => cash(this.by[c]!, c)); }
  text(and = " and ") { const l = this.list(); return l.length > 1 ? `${l.slice(0, -1).join(", ")}${and}${l.at(-1)}` : l[0] ?? ""; }
}
/** What one document went through, as the log's rows go by. */
interface Life {
  status: string; codes: Map<string, boolean>; freed: boolean; ever: boolean; rejected: string; sentBack: "failed" | "returned" | null; backNow: boolean; proposal: string | null; asked: Set<string>; limit: Set<string>; signed: Set<string>;
  step: string; last: { id: string; vendor: string; no: string; cur: string; total: string; paid_at: string | null; due: string | null; bank: string | null; received: string; credit: boolean; real: boolean };
}

/** What the papers have to say about a company, and what they may not, from its rows alone. */
export async function readMonth(sql: Sql, t: string): Promise<{ kinds: Record<string, Kind>; says: string[]; never: string[]; books: string[]; booksNever: string[]; fingerprints: string[]; dutch: string[]; told: (report: string) => string[] }> {
  const docs = await sql.all<{ id: string; vendor: string; invoice_no: string; currency: string; total: string; status: string; received_at: string; body_json: string }>("SELECT * FROM invoices WHERE tenant_id = ? ORDER BY received_at, id", [t]);
  const log = await sql.all<{ actor: string; event: string; subject: string; payload_json: string; ts: string }>("SELECT * FROM audit_rows WHERE tenant_id = ? ORDER BY seq", [t]);
  const planted = await sql.all<{ invoice_id: string }>("SELECT invoice_id FROM pilot_releases WHERE tenant_id = ?", [t]);
  const lives = new Map<string, Life>(), whose = new Map<string, string>(), copies = new Map<string, string[]>(), corrected = new Set<string>(), prints = new Map<string, string>();
  for (const r of docs) {
    const b = JSON.parse(r.body_json) as { findings: Finding[]; proposal_id: string | null; paid_at: string | null; due_date: string | null; doc_kind?: string; own_bank?: { state: string } };
    if (b.proposal_id) whose.set(b.proposal_id, r.id);
    lives.set(r.id, { status: r.status, codes: new Map(b.findings.map((f) => [f.code, f.level !== "warn"])), freed: false, ever: false, rejected: "", sentBack: null, backNow: false, proposal: b.proposal_id, asked: new Set(), limit: new Set(), signed: new Set(), step: "",
      last: { id: r.id, vendor: r.vendor, no: r.invoice_no, cur: r.currency, total: r.total, paid_at: b.paid_at, due: b.due_date, bank: b.own_bank?.state ?? null, received: r.received_at, credit: b.doc_kind === "credit_note", real: b.findings.some((f) => f.code === "sandbox_real_iban") } });
  }
  for (const a of log) if (a.event === "ap.status") { const x = JSON.parse(a.payload_json) as { proposal_id?: string }; if (x.proposal_id) whose.set(x.proposal_id, a.subject); }
  for (const a of log) {
    const x = JSON.parse(a.payload_json) as { from?: string; to?: string; of?: string; outcome?: string; approval?: { terms_sha256: string } | null }, me = lives.get(a.subject), via = lives.get(whose.get(a.subject) ?? "");
    if (a.event === "ap.corrected") corrected.add(a.subject);
    if (a.event === "ap.practice_copy") copies.set(x.of!, [...(copies.get(x.of!) ?? []), a.subject]);
    if (me && ["ap.hold_cleared", "ap.duplicate_cleared", "ap.words_released"].includes(a.event)) { me.freed = true; me.ever = true; }
    if (me && a.event === "ap.hold_clearance_ended") me.freed = false;
    if (me && a.event === "ap.superseded") me.rejected = "replaced";
    if (me && a.event === "ap.status") {
      if (x.to === "rejected") me.rejected = a.actor === "human" ? "person" : "reset";
      if (x.from === "paid") { me.sentBack = "returned"; me.backNow = true; } else if (a.actor === "awx-executor" && x.to === "needs_review") { me.sentBack = "failed"; me.backNow = true; } else if (x.to === "waiting_cfo" || x.to === "paid") me.backNow = false;
    }
    if (!via) continue;
    if (a.event === "proposal.created") via.asked.add(a.subject);
    if (a.event === "proposal.within_limit") via.limit.add(a.subject);
    if (a.event === "proposal.approved") via.signed.add(a.subject);
    if (a.event === "payment.rationale" && x.approval) prints.set(a.subject, x.approval.terms_sha256);
    if (a.subject === via.proposal && /^(proposal|guard|execution|payment)\./.test(a.event) && a.event !== "payment.rationale") via.step = a.event;
  }
  const bounce = (l: Life) => (l.last.bank === "returned" ? "returned" : l.last.bank === "unpaid" ? "failed" : l.sentBack), holding = (l: Life) => [...l.codes].filter(([c, on]) => on && c !== "sandbox_real_iban").map(([c]) => c);
  const kindOf = (l: Life): Kind => {
    const p = l.proposal ?? "", stuck = holding(l);
    if (l.status === "paid") return l.freed ? "cleared" : l.limit.has(p) ? "alone" : l.signed.has(p) ? "signed" : "unsaid";
    if (l.last.bank) return { filed: "way", pending: "way", booked: "bank", confirmed: "bank", returned: "failed", unpaid: "failed", check: "waiting" }[l.last.bank] as Kind;
    if (l.backNow || (l.sentBack && l.status !== "waiting_cfo")) return "failed";
    if (l.status === "waiting_cfo") return ["proposal.within_limit", "proposal.approved", "proposal.executing"].includes(l.step) ? "way" : l.step === "proposal.failed" ? "unsure" : "waiting";
    if (stuck.some((c) => FRAUD.includes(c))) return "stopped";
    if (l.status === "rejected") return l.rejected === "person" ? "refused" : "aside";
    if (stuck.length) return "waiting";
    return l.last.real ? "checked" : "open";
  };
  const isMade = new Set([...copies.values()].flat()), isPlanted = new Set(planted.map((p) => p.invoice_id)), own = docs.map((d) => d.id).filter((i) => !isMade.has(i) && !isPlanted.has(i) && !lives.get(i)!.last.credit), yours = own.length > 0;
  const about = yours ? own : docs.map((d) => d.id).filter((i) => !lives.get(i)!.last.credit);
  const seen = about.map((i) => {
    const l = lives.get(i)!, cs = (copies.get(i) ?? []).map((c) => lives.get(c)!), by = cs.find((c) => c.status === "paid") ?? cs.find((c) => ["waiting_cfo", "bank_file"].includes(c.status)) ?? cs.find((c) => bounce(c)), told = by ?? l;
    return { l, by, told, kind: kindOf(told), back: bounce(told) ?? cs.map(bounce).find(Boolean) ?? null, held: holding(told).length > 0 || told.ever || l.ever };
  });
  const kinds = Object.fromEntries(seen.map((x) => [x.l.last.id, x.kind])), of = (k: Kind) => seen.filter((x) => x.kind === k), PAID: Kind[] = ["alone", "signed", "cleared", "unsaid"], paid = seen.filter((x) => PAID.includes(x.kind));
  const sum = (xs: typeof seen) => { const s = new Tally(); for (const x of xs) s.add(x.l.last.cur, x.l.last.total); return s; };
  const says: string[] = [], never: string[] = [], put = (when: boolean, text: string) => (when ? says : never).push(text), n = seen.length;
  // Page 1: each line with its count and its sums, the total, the headline and the notes under it.
  for (const k of Object.keys(WORDS) as Kind[]) { const s = sum(of(k)); if (s.n) says.push(`${WORDS[k]} ${s.n} ${s.list().join(" ") || "–"}`); else never.push(`${WORDS[k]} 0`); }
  if (n) { const s = sum(seen); says.push(`${n} ${n === 1 ? "invoice" : "invoices"} came in.`, `Came in ${n} ${s.list().join(" ") || "–"}`); put(s.bad > 0, `The amount of ${number(s.bad)} `); } else says.push("No invoices came in.");
  // Let go, and nothing holds it since: those were held for nothing, unless something else became of them.
  const nothing = seen.filter((x) => (x.told.freed || x.l.freed) && !holding(x.told).length && !["stopped", "failed", "refused", "aside"].includes(x.kind)), alone = of("alone").length, many = nothing.length * 4 >= n;
  if (n) { put(many, `Purser held ${seen.filter((x) => x.held).length}, and ${nothing.length} w`); if (!many) put(alone > 0, `Purser paid ${alone} without you.`); }
  const byLimit = seen.some((x) => x.told.limit.has(x.told.proposal ?? "") && !["waiting"].includes(x.kind));
  if (byLimit || of("unsaid").length || of("bank").length) never.push("None was paid without you.");
  const credits = new Tally(); for (const l of lives.values()) if (l.last.credit) credits.add(l.last.cur, l.last.total);
  put(credits.n > 0, credits.n ? `${Up(number(credits.n))} credit ${credits.n === 1 ? "note" : "notes"}, ${credits.text()}, came in too`.replace(", ,", "") : "came in too");
  if (credits.n && !credits.text()) says.pop();
  // Page 2: what went wrong, the money first.
  const backs = seen.filter((x) => x.back);
  if (backs.length) says.push(`What went wrong ${Up(number(backs.length))} ${backs.length === 1 ? "payment was" : "payments were"} sent and did not arrive, or came back.`); else never.push("sent and did not arrive");
  for (const x of backs.slice(0, 3)) says.push(`${x.l.last.vendor} ${x.l.last.no}, ${sum([x]).text() || "–"}, ${x.back === "failed" ? "failed after it was sent" : "came back after it was paid"}`);
  put(backs.length > 3, backs.length > 3 ? `The other ${number(backs.length - 3)} ${backs.length === 4 ? "is" : "are"} in the annex.` : "in the annex.");
  put(nothing.length > 0, nothing.length ? `Purser held ${number(nothing.length)} ${nothing.length === 1 ? "invoice" : "invoices"} that turned out to be fine` : "turned out to be fine");
  const fixed = about.filter((i) => corrected.has(i)).length; put(fixed > 0, fixed ? `Purser read ${number(fixed)} ${fixed === 1 ? "invoice" : "invoices"} wrong` : "wrong or not fully");
  const amsterdam = (s: string) => new Date(s).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }), late = paid.filter((x) => x.told.last.paid_at && x.l.last.due && amsterdam(x.told.last.paid_at) > x.l.last.due), unsure = paid.some((x) => !x.told.last.paid_at || !x.l.last.due);
  put(late.length > 0, late.length ? `${Up(number(late.length))} ${late.length === 1 ? "invoice was" : "invoices were"} paid after the due date` : "paid after the due date");
  if (late.length || unsure) never.push("Nothing was paid late", "nothing was paid late");
  const lost = seen.filter((x) => x.kind === "unsure").length; put(lost > 0, "sending did not finish: whether");
  if (nothing.length || backs.length || lost || seen.some((x) => x.kind === "waiting" && x.held)) never.push("No good invoice was held");
  // What was planted: through the checks unless they held it, whoever stopped it afterwards.
  const cases = planted.map((p) => lives.get(p.invoice_id)), here = cases.filter((l) => l !== undefined), through = here.filter((l) => bounce(l) || (!holding(l).length && ["paid", "rejected", "ready", "waiting_cfo", "bank_file"].includes(l.status))), missed = through.filter((l) => !l.ever), gone = cases.length - here.length, freed = through.length - missed.length;
  put(missed.length > 0, missed.length ? `Purser missed ${missed.length} of ${cases.length} planted frauds.` : "Purser missed"); const tried = here.length - freed;
  put(!missed.length && tried > 0, !missed.length && tried > 0 ? `We hid ${number(tried)} fraud ${tried === 1 ? "case" : "cases"} among the practice invoices. None got past the checks.` : "None got past the checks");
  put(gone > 0, "is not known: "); put(freed > 0, "that a person then let go");
  // The largest: of everything that was paid, in one currency, every amount readable, and no other as large.
  const worth = (x: (typeof seen)[number]) => (/^\d+\.\d\d$/.test(x.l.last.total) ? Number(x.l.last.total.replace(".", "")) : NaN), out = seen.filter((x) => PAID.includes(x.kind) || x.kind === "bank" || (x.kind === "failed" && x.told.last.paid_at)), top = out.filter((x) => out.every((y) => y === x || (worth(y) < worth(x) && y.l.last.cur === x.l.last.cur)))[0];
  if (!top || Number.isNaN(worth(top)) || !top.told.signed.has(top.told.proposal ?? "") || !PAID.includes(top.kind)) never.push("The largest payment waited for a signature.");
  if (seen.some((x) => x.told.signed.size || [...x.told.asked].some((p) => !x.told.limit.has(p)))) never.push("nothing needed a signature");
  if (new Set(seen.map((x) => x.l.last.cur)).size > 1) put(sum(seen).list().length > 1, "Heights compare within one currency only."); else never.push("Heights compare");
  if (seen.some((x) => x.told.last.bank)) never.push("no supplier received money", "so they were paid with test money");
  const fingerprints = [...paid, ...of("failed")].flatMap((x) => prints.get(x.told.proposal ?? "") ?? []);

  // The Dutch paper: the same lines, counted the same.
  const dutch = (Object.keys(DUTCH) as Kind[]).flatMap((k) => (of(k).length ? [`${DUTCH[k]} ${of(k).length} `] : []));
  /** What the report tells about one invoice, or one day: each of those sentences found in its text, held against the log. */
  const told = (report: string): string[] => {
    const bad: string[] = [], find = (no: string) => seen.find((x) => x.l.last.no === no), price = (x: (typeof seen)[number]) => sum([x]).text() || "–", must = (ok: boolean, text: string) => { if (!ok) bad.push(text); };
    for (const [all, no, , money] of report.matchAll(/Purser stopped invoice (\S+) from Firma (\S+), (.+?), because .*?(?:It was not paid|never paid)\./g)) { const x = find(no!); must(x?.kind === "stopped" && price(x) === money && /You turned it down/.test(all) === (x.told.status === "rejected" && x.told.rejected === "person"), all); }
    for (const [all, no, , money] of report.matchAll(/Invoice (\S+) from Firma (\S+), (.+?), was held because [^.]+\. Somebody looked, and nothing was wrong\./g)) { const x = find(no!); must(!!x && nothing.includes(x) && price(x) === money, all); }
    for (const [all, money, who, no] of report.matchAll(/(\S+(?: \d[\d,.]*)?) to Firma (\S+), for invoice (N-\w+)\./g)) { const x = find(no!); must(!!x && no === `N-${who}` && PAID.includes(x.kind) && x.told.signed.has(x.told.proposal ?? "") && price(x).endsWith(money!) && !seen.some((y) => PAID.includes(y.kind) && y.told.signed.has(y.told.proposal ?? "") && y.l.last.cur === x.l.last.cur && worth(y) > worth(x)), all); }
    const days = new Map<string, typeof seen>(); for (const x of of("alone")) if (x.told.last.paid_at && !x.back) { const k = amsterdam(x.told.last.paid_at); days.set(k, [...(days.get(k) ?? []), x]); }
    for (const [all, k, money] of report.matchAll(/(\w+) payments in one day, and nobody had to look\. Together (.+?), to /g)) must([...days.values()].some((xs) => xs.length === Math.max(...[...days.values()].map((y) => y.length)) && Up(number(xs.length)) === k && sum(xs).text() === money), all);
    // The annex: every invoice, with its amount; one that failed or came back says so.
    const annex = report.slice(report.indexOf("Every payment"));
    for (const x of seen) { const at = annex.indexOf(`${x.l.last.no} `); must(at >= 0 && (price(x) === "–" || annex.includes(price(x))), `annex: ${x.l.last.no}`); }
    return bad;
  };

  // The bookkeeper's page: the ledger, entry by entry, with what was reversed struck out.
  const entries = await sql.all<{ entry_id: number; entry_json: string }>("SELECT entry_id, entry_json FROM ledger_entries WHERE tenant_id = ? ORDER BY entry_id", [t]), stand = new Map<number, string>(), ever = new Set<string>();
  for (const e of entries) { const x = JSON.parse(e.entry_json) as { source_key: string; reverses: number | null }; if (x.reverses) stand.delete(x.reverses); else { stand.set(e.entry_id, x.source_key); if (x.source_key.startsWith("ap-accrual|")) ever.add(x.source_key.slice(11).split("@")[0]!); } }
  const bills = new Set([...stand.values()].filter((k) => k.startsWith("ap-accrual|")).map((k) => k.slice(11).split("@")[0]!)), payments = new Set([...stand.values()].filter((k) => k.startsWith("payment|")).map((k) => whose.get(k.slice(8))!));
  const books: string[] = [], booksNever: string[] = seen.some((x) => x.told.last.bank) ? ["no supplier received money"] : [], shelf = (keep: (x: (typeof seen)[number], id: string) => boolean, say: (k: string, s: string, one: boolean) => string, none: string) => { const s = sum(seen.filter((x) => x.kind !== "unsure" && keep(x, x.told.last.id))); if (s.n) books.push(say(Up(number(s.n)), s.text() ? `, ${s.text()},` : "", s.n === 1)); else booksNever.push(none); };
  const came = (x: (typeof seen)[number]) => x.kind === "failed" && x.back === "returned", isPaid = (x: (typeof seen)[number]) => PAID.includes(x.kind);
  shelf((x, i) => !isPaid(x) && x.kind !== "bank" && !came(x) && bills.has(i), (k, s, one) => `${k}${s} ${one ? "has" : "have"} the first only and ${one ? "is" : "are"} still open.`, "the first only");
  shelf((x, i) => came(x) && bills.has(i), (k, s, one) => `${k}${s} ${one ? "was" : "were"} paid and came back`, "paid and came back");
  shelf((x, i) => !isPaid(x) && !bills.has(i) && ever.has(i), (k, s, one) => `${k}${s} ${one ? "was" : "were"} booked and taken out again`, "taken out again");
  shelf((x, i) => x.kind === "bank" && bills.has(i), (k, s, one) => `${k}${s} ${one ? "was" : "were"} paid by the company’s own bank`, "paid by the company’s own bank");
  { const s = sum(of("unsure")); if (s.n) books.push(`${Up(number(s.n))}${s.text() ? `, ${s.text()},` : ""} may have been paid already`); else booksNever.push("may have been paid already"); }
  shelf((x, i) => isPaid(x) && !(bills.has(i) && payments.has(i)), (k, _s, one) => `${k} paid ${one ? "invoice does" : "invoices do"} not have both entries`, "not have both entries");
  shelf((x, i) => !isPaid(x) && !ever.has(i), (k, s, one) => `${k} ${one ? "invoice" : "invoices"}${s} ${one ? "is" : "are"} neither paid nor in the ledger`, "neither paid nor");
  const settled = sum(seen.filter((x) => isPaid(x) && bills.has(x.told.last.id) && payments.has(x.told.last.id))); if (settled.n && settled.text()) books.push(settled.text());
  return { kinds, says, never, books, booksNever, fingerprints, dutch, told };
}
