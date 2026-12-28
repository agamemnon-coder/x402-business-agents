// A crowd on one Purser Cloud, on this machine (npm run cloud:soak; docs/ops/capacity.md): many companies, each with
// many invoices, and two of everything at the same moment. For every invoice the same file is handed in twice, the
// payment is asked for twice, the same terms are signed twice, a sent payment is tried again twice, and another
// company asks for it by its number. After each round, and at the end, soakFaults() reads the records and says what is wrong:
//   paid twice    what the stand-in bank was asked to pay (its own list, not Purser's), against Purser's ledger;
//   crossed       another company's marker in any answer a company got, or in a row kept under its name;
//   chains        every company's audit log and ledger, in its engine and in the hosted copy, from their first row.
// It runs the Worker's own request handler and engine over SQLite in memory: no network, no Cloudflare, no model, test
// money on the stand-in bank. So its times say how fast this code is on this machine, and nothing of a deployment.
import { pdfOf } from "../../src/e2e/documents.js";
import { verifyChains } from "../../cloud/src/restore.js";
import type { DB } from "../../src/db/open.js";
import { verifyAuditChain } from "../../src/audit/log.js";
import { verifyLedger } from "../../src/ledger/core.js";
import { FakeAirwallex } from "../../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

export interface SoakPlan { companies: number; /** Invoices per company in one round. */ invoices: number; rounds: number; /** Go on with new rounds until so many seconds have passed (0: the rounds alone). */ seconds?: number }
/** A transfer the stand-in bank made, as the bank was asked: kept beside the ledger, so the two can be compared. */
export interface BankTransfer { slug: string; request_id: string; invoice_no: string; cents: number }
interface Firm { slug: string; mark: string; t: TestTenant; key: string; phone: FakeAuthenticator; counter: number; db: DB | null; filed: string[]; paid: number }
export interface Round { n: number; ms: number; /** Processor time of this process: on a busy machine it says more than the clock. */ cpu_ms: number; payments: number; heap_mb: number; rss_mb: number; faults: string[] }
export interface SoakReport {
  plan: Required<SoakPlan>; companies: number; rounds: Round[]; ms: number;
  requests: number; per_second: number; answers: Record<string, number>; routes: Record<string, { n: number; p50: number; p95: number; max: number }>;
  invoices: number; paid: number; refused_second: Record<string, number>; /** Refused for the company's own floor of money before the bank was asked: in which words, and how often. */ signed_not_sent: Record<string, number>; other_company_asked: number;
  bank_transfers: number; rows: Record<string, number>; database_bytes: number; faults: string[];
}

const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]! : 0; };
const money = (cents: number) => `${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
/** A company's own mark: it stands in its slug and in every invoice number of its suppliers, and in no other company's. */
const markOf = (n: number) => `SK${String(n).padStart(3, "0")}X`;
const slugOf = (n: number) => `soak-${markOf(n).toLowerCase()}`;

/** One bill of a supplier this cloud knows (Bergtex), its number carrying the company's mark. Each total is 1.3 percent
 * above the one before: a total within 1 percent of an earlier bill's is held as a possible copy, as it should be. About 300
 * bills a company then fit its test money. */
function bill(no: string, k: number, now: Date): string {
  const net = Math.round(500 * 1.013 ** k), vat = Math.round(net * 0.19), day = (d: number) => new Date(now.getTime() + d * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${no}`, `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`, `Subtotal EUR ${money(net)}`, `VAT 19% EUR ${money(vat)}`, `Total due EUR ${money(net + vat)}`, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", `Payment reference: ${no}`].join("\n");
}

/**
 * What is wrong in the records, in words; empty when nothing is. `bank`: the transfers the bank was asked for.
 * `slugs`: every company by its id. It only reads, and it takes the records as they are: the tests change one and see it named.
 */
export async function soakFaults(sql: TestCloud["env"]["sql"], firms: readonly { slug: string; mark: string; id: string; db: DB | null }[], bank: readonly BankTransfer[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of firms) {
    // Paid twice: by the bank's own list, one transfer per invoice number, and as many as the ledger holds.
    const mine = bank.filter((b) => b.slug === f.slug), per = new Map<string, number>();
    for (const b of mine) per.set(b.invoice_no, (per.get(b.invoice_no) ?? 0) + 1);
    for (const [no, n] of per) if (n > 1) out.push(`${f.slug}: ${no} was paid ${n} times at the bank`);
    if (f.db) {
      const live = f.db.prepare("SELECT invoice_no, amount FROM transfers WHERE status NOT IN ('CANCELLED', 'FAILED')").all() as { invoice_no: string; amount: string }[];
      const sum = live.reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0), sent = mine.reduce((n, r) => n + r.cents, 0);
      if (live.length !== mine.length || sum !== sent) out.push(`${f.slug}: the ledger holds ${live.length} transfers of ${sum} cents, the bank ${mine.length} of ${sent}`);
      const a = verifyAuditChain(f.db); if (!a.ok) out.push(`${f.slug}: the engine's audit log breaks at ${a.seq}: ${a.reason}`);
      const l = verifyLedger(f.db); if (!l.ok) out.push(`${f.slug}: the engine's ledger does not verify: ${JSON.stringify(l).slice(0, 160)}`);
    } else out.push(`${f.slug}: its engine never started`);
    // The hosted copy: its chains, and no row of it with another company's mark.
    const all = async (t: string) => sql.all<Record<string, unknown>>(`SELECT * FROM ${t} WHERE tenant_id = ?`, [f.id]);
    const audit_rows = await all("audit_rows"), ledger_entries = await all("ledger_entries");
    const broken = await verifyChains({ audit_rows, ledger_entries }); if (broken) out.push(`${f.slug}: the hosted copy's ${broken}`);
    const rows = [["invoices", await all("invoices")], ["transactions", await all("transactions")], ["payments", await all("payments")], ["audit_rows", audit_rows], ["ledger_entries", ledger_entries]] as const;
    for (const [t, rs] of rows) { const x = foreign(JSON.stringify(rs), f.mark); if (x) out.push(`${f.slug}: a row of ${x} stands in its ${t}`); }
    const paid = (rows[0][1] as { status: string }[]).filter((i) => i.status === "paid").length;
    if (paid !== mine.length) out.push(`${f.slug}: ${paid} invoices say paid, the bank made ${mine.length} transfers`);
  }
  return out;
}
/** The first mark in a text that is not this company's own; null when there is none. */
export function foreign(text: string, mark: string): string | null {
  for (const m of text.matchAll(/SK\d{3}X/gi)) if (m[0].toUpperCase() !== mark) return m[0].toUpperCase();
  return null;
}

export interface SoakRecords { sql: TestCloud["env"]["sql"]; firms: { slug: string; mark: string; id: string; db: DB | null }[]; bank: BankTransfer[] }
/** `inspect`: handed the records of a finished run before they are thrown away (the tests change one and ask again). */
export async function runCloudSoak(p: SoakPlan, say: (line: string) => void = () => undefined, inspect?: (r: SoakRecords) => Promise<void>): Promise<SoakReport> {
  const plan = { ...p, seconds: p.seconds ?? 0 }, dbs = new Map<string, DB>();
  const c = testCloud({ engine: true, onLedger: (id, db) => { dbs.set(id, db); } });
  c.env.now = () => new Date();
  c.clock.now = new Date();
  // The bank's own list. Every company has a bank of its own; which company asked is read from the invoice's mark.
  const bank: BankTransfer[] = [], create = FakeAirwallex.prototype.createTransfer;
  FakeAirwallex.prototype.createTransfer = async function (this: FakeAirwallex, t) {
    const r = await create.call(this, t), no = /SK\d{3}X-\d+/.exec(JSON.stringify(t))?.[0] ?? "";
    bank.push({ slug: `soak-${no.slice(0, 6).toLowerCase()}`, request_id: t.requestId, invoice_no: no, cents: t.amountCents });
    return r;
  };
  const times = new Map<string, number[]>(), answers: Record<string, number> = {}, refused: Record<string, number> = {}, held: Record<string, number> = {}, faults: string[] = [], crossed = new Set<string>();
  let requests = 0, asked = 0;
  const wrong = (s: string) => { if (faults.length < 50) faults.push(s); };
  /** One request of a company, timed, its answer read for another company's mark; a 5xx is a fault. */
  const ask = async (f: Firm, method: string, path: string, body?: unknown) => {
    const at = performance.now(), r = await c.req(method, path, { key: f.key, ...(body !== undefined ? { body } : {}) });
    const route = `${method} ${path.replace(/\/(AP|P)-\d+/, "/{id}")}`;
    (times.get(route) ?? times.set(route, []).get(route)!).push(performance.now() - at); requests++;
    answers[r.status] = (answers[r.status] ?? 0) + 1;
    const x = foreign(JSON.stringify(r.json), f.mark);
    if (x && !crossed.has(`${f.slug}${route}`)) { crossed.add(`${f.slug}${route}`); wrong(`${f.slug} was shown a row of ${x} by ${route}`); }
    if (r.status >= 500) wrong(`${r.status} from ${route}: ${JSON.stringify(r.json).slice(0, 160)}`);
    return r;
  };
  /** The same request twice at once: how the second was answered is counted, and at most one may do the work. */
  const twice = async (f: Firm, what: string, path: string, body: () => unknown) => {
    const both = await Promise.all([ask(f, "POST", path, body()), ask(f, "POST", path, body())]);
    // An approval says in its answer that it was refused (200, status "refused"); the other routes by their status.
    const said = (r: { status: number; json: Record<string, unknown> }) => r.status >= 400 ? String(r.status) : typeof r.json.status === "string" && r.json.status !== "approved" ? String(r.json.status) : null;
    for (const r of both) { const s = said(r); if (s) refused[`${what}: ${s}`] = (refused[`${what}: ${s}`] ?? 0) + 1; }
    return both;
  };
  const began = performance.now(), firms: Firm[] = [], rounds: Round[] = [], kept = () => firms.map((f) => ({ slug: f.slug, mark: f.mark, id: f.t.id, db: f.db }));
  try {
    for (let n = 1; n <= plan.companies; n++) {
      const slug = slugOf(n), t = await c.tenant(slug), f: Firm = { slug, mark: markOf(n), t, key: t.session, phone: new FakeAuthenticator("platform"), counter: 0, db: null, filed: [], paid: 0 };
      if ((await ask(f, "POST", "/v1/company", { language: n % 2 ? "en" : "nl" })).status !== 200) wrong(`${slug}: its language was not set`);
      const s = await ask(f, "POST", "/v1/engine/passkey/start");
      const e = await ask(f, "POST", "/v1/engine/passkey/finish", { code: s.json.code, credential: f.phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) });
      if (e.status !== 200) throw new Error(`${slug}: ${JSON.stringify(e.json)}`);
      firms.push(f);
    }
    say(`${firms.length} companies stand after ${Math.round((performance.now() - began) / 1000)} s`);
    /** One invoice of one company, from the file to PAID, two of everything. */
    const walk = async (f: Firm, k: number) => {
      const no = `${f.mark}-${String(k).padStart(5, "0")}`, file = Buffer.from(await pdfOf(bill(no, k, new Date()))).toString("base64");
      await twice(f, "the same file", "/v1/engine/documents", () => ({ filename: `${no}.pdf`, mime: "application/pdf", base64: file }));
      const mine = ((await ask(f, "GET", "/v1/engine/invoices")).json.items as { id: string; invoice_no: string; status: string }[]).filter((i) => i.invoice_no === no);
      if (mine.length !== 1) { wrong(`${f.slug}: ${no}, handed in twice at once, is on the list ${mine.length} times`); if (!mine.length) return; }
      const id = mine[0]!.id; f.filed.push(id);
      const both = await twice(f, "the same payment", `/v1/engine/invoices/${id}/pay`, () => ({})), filed = both.filter((r) => r.status === 200);
      const pr = filed[0]?.json.proposal as { id: string; terms_sha256: string; challenge: string } | undefined;
      // The company's own floor of money it keeps (the treasury's rules): refused before anybody signs, with what to do. Nothing is wrong.
      const floor = /(\w{3}) would drop to [\d.]+, under its floor/.exec(JSON.stringify(both[0]!.json));
      if (!pr && floor) { const k = `not put to its approver: ${floor[1]} would drop under its floor`; held[k] = (held[k] ?? 0) + 1; return; }
      if (!pr) return wrong(`${f.slug}: ${no} was not put to its approver (${mine[0]!.status}): ${JSON.stringify(both[0]!.json).slice(0, 200)}`);
      // Another company asks for the same number, reads it and tries to sign it. Its own AP-… and P-… of that number may exist: never this one's.
      const other = firms[(firms.indexOf(f) + 1) % firms.length]!;
      if (other !== f) {
        asked += 3; await Promise.all([ask(other, "GET", `/v1/engine/proposals/${pr.id}`), ask(other, "GET", `/v1/engine/invoices/${id}/booking`),
          ask(other, "POST", `/v1/engine/proposals/${pr.id}/approve`, { terms_sha256: pr.terms_sha256, credential: other.phone.sign({ challenge: pr.challenge, origin: ORIGIN, rpId: RP, counter: ++other.counter }) }).then((r) => { if (r.status === 200 && r.json.status !== "refused") wrong(`${other.slug} signed ${f.slug}'s ${pr.id}`); })]);
      }
      const sign = () => ({ terms_sha256: pr.terms_sha256, credential: f.phone.sign({ challenge: pr.challenge, origin: ORIGIN, rpId: RP, counter: ++f.counter }) });
      // One phone signs for both hands, so a signature may arrive after a newer one: refused as a possible copy, which is right. A person signs again.
      const overtaken = (rs: { json: Record<string, unknown> }[]) => !rs.some((r) => r.json.status === "approved") && rs.some((r) => /^This signature is older than one/.test(String(r.json.message)));
      let signed: { status: number; json: Record<string, unknown> }[] = await twice(f, "the same signature", `/v1/engine/proposals/${pr.id}/approve`, sign);
      for (let again = 0; again < 3 && overtaken(signed); again++) signed = [await ask(f, "POST", `/v1/engine/proposals/${pr.id}/approve`, sign())];
      if (!signed.some((r) => r.json.status === "approved")) return wrong(`${f.slug}: ${no} was not signed: ${JSON.stringify(signed[0]!.json).slice(0, 200)}`);
      // Signed is not yet paid: the answer says where the payment stands, and one that did not go out is named with its reason.
      const yes = signed.find((r) => r.json.status === "approved")!.json as { message?: string; settled?: { invoice_status?: string; error?: string | null } | null };
      const why = yes.settled?.error ?? yes.message ?? "no reason";
      if (yes.settled?.invoice_status === "paid") f.paid++;
      // Two payments at once near the company's floor (src/agents/euroBill.ts): the second is refused before the bank is asked, and says so.
      else if (/under its floor/.test(why)) held[why] = (held[why] ?? 0) + 1;
      else wrong(`${f.slug}: ${no} was signed and not paid: ${why.slice(0, 300)}`);
      await twice(f, "a payment tried again", `/v1/engine/proposals/${pr.id}/retry`, () => ({}));
    };
    const total = (n: number) => firms.reduce((x, f) => x + (n ? f.paid : 0), 0);
    for (let n = 1; n <= plan.rounds || (plan.seconds > 0 && performance.now() - began < plan.seconds * 1000); n++) {
      const at = performance.now(), used = process.cpuUsage(), before = total(1);
      // A session ends when nobody acts for a while: each round signs in anew, as people do.
      await Promise.all(firms.map(async (f) => { f.key = await signIn(c, f.slug, f.t.ownerPasskey); }));
      // Every company at once; within a company two people work through the bills side by side.
      await Promise.all(firms.flatMap((f) => [0, 1].map(async (hand) => { for (let k = hand; k < plan.invoices; k += 2) await walk(f, (n - 1) * plan.invoices + k + 1); })));
      await Promise.all(firms.map((f) => twice(f, "the hosted copy", "/v1/engine/sync", () => ({}))));
      for (const f of firms) f.db = dbs.get(f.t.id) ?? null;
      const cpu = process.cpuUsage(used), wall = performance.now() - at;
      const wrongNow = await soakFaults(c.env.sql, kept(), bank);
      for (const x of wrongNow) if (!faults.includes(x)) wrong(x);
      (globalThis as { gc?: () => void }).gc?.();
      const m = process.memoryUsage(), r = { n, ms: Math.round(wall), cpu_ms: Math.round((cpu.user + cpu.system) / 1000), payments: total(1) - before, heap_mb: Math.round(m.heapUsed / 1e6), rss_mb: Math.round(m.rss / 1e6), faults: wrongNow };
      rounds.push(r); say(`round ${n}: ${r.payments} paid in ${r.ms} ms (${r.cpu_ms} ms of processor), heap ${r.heap_mb} MB, ${faults.length} faults`);
    }
    if (total(1) !== bank.length) wrong(`${total(1)} payments were answered as paid, the bank made ${bank.length} transfers`);
    const ms = Math.round(performance.now() - began), rows: Record<string, number> = {};
    for (const t of ["invoices", "transactions", "documents", "ledger_entries", "audit_rows", "object_history"]) rows[t] = Number((await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`, []))!.n);
    const size = await c.env.sql.first<{ b: number }>("SELECT page_count * page_size AS b FROM pragma_page_count(), pragma_page_size()", []).catch(() => null);
    if (inspect) await inspect({ sql: c.env.sql, firms: kept(), bank });
    return {
      plan, companies: firms.length, rounds, ms, requests, per_second: Math.round(requests / (ms / 1000)), answers,
      routes: Object.fromEntries([...times].sort((a, b) => b[1].length - a[1].length).map(([r, xs]) => [r, { n: xs.length, p50: Math.round(pct(xs, 0.5)), p95: Math.round(pct(xs, 0.95)), max: Math.round(Math.max(...xs)) }])),
      invoices: firms.reduce((x, f) => x + f.filed.length, 0), paid: total(1), refused_second: refused, signed_not_sent: held, other_company_asked: asked, bank_transfers: bank.length, rows, database_bytes: Number(size?.b ?? 0), faults,
    };
  } finally { FakeAirwallex.prototype.createTransfer = create; c.close(); }
}
