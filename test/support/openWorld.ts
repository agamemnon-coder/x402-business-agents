// The open company with its real engine, on a clock that a test moves (cloud/node-host/azure/openCompany.ts): founded as its owner would
// found it, with suppliers on file, a passkey, a limit, and, where the rule for paying by itself is in the repository, that rule signed
// too. Made-up invoices, test money, no network. No test runner in here: the browser check walks a month on it
// (test/browser/open-company.check.ts).
import { existsSync } from "node:fs";
import { OpenClock, type PayByTheRule } from "../../cloud/node-host/azure/openCompanyClock.js";
import { momentsOf } from "../../cloud/node-host/azure/openCompanyDay.js";
import { useDeployment } from "../../cloud/src/aiReader.js";
import type { EngineApi } from "../../cloud/src/engine/api.js";
import { azureElsewhere } from "../../src/azure/elsewhere.js";
import { businessDay } from "../../src/lib/businessDay.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { SUPPLIERS, type SandboxInvoice } from "../../src/sandbox/generator.js";
import { ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

export const OPEN = "open-company";
/** Those the company starts without; each has an account of its own. */
export const MORE_SUPPLIERS = ["schoonhuis", "duinwater", "polderstroom", "nordlicht", "donaukanal", "atelierlumiere", "scheldefrigo"] as const;
const must = (holds: boolean, what: unknown): void => { if (!holds) throw new Error(JSON.stringify(what).slice(0, 900)); };

/** Every clock in this process at once: the engine, the cloud and the check all read Date. */
const Real = Date;
export function moveClock(to: string | number | null): void {
  if (to === null) { globalThis.Date = Real; return; }
  const from = Real.now(), at = new Real(to).getTime();
  globalThis.Date = new Proxy(Real, { construct: (T, a: unknown[]) => (a.length ? new (T as unknown as new (...x: unknown[]) => Date)(...a) : new T(at + (Real.now() - from))), get: (T, k) => (k === "now" ? () => at + (Real.now() - from) : Reflect.get(T, k) as unknown), apply: () => new Real(at).toString() });
}

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
export interface OpenWorld {
  c: TestCloud; t: TestTenant; clock: OpenClock; engine(): EngineApi;
  /** What the rule pays, for a clock of somebody else's. Null: the rule is not in this repository. */
  pay: PayByTheRule | null;
  /** Whether the rule for paying by itself is in this repository and signed here. */
  rule: boolean;
  to(at: number): void;
  /** Each moment of a day, one after another; `each` after every one. */
  day(day: string, o?: { until?: number; each?: (n: number | null, slot: number) => Promise<void> }): Promise<void>;
  /** The owner looks at one invoice and signs its payment with the passkey; within the limit Pay may be enough. */
  sign(invoiceId: string): Promise<void>;
  press(invoiceId: string): Promise<Proposal | null>;
}

export async function openWorld(o: { start: string; suppliers?: readonly string[]; rule?: boolean; limit?: string; c?: TestCloud; changed?: () => void; slug?: string; key?: string }): Promise<OpenWorld> {
  const slug = o.slug ?? OPEN;
  useDeployment({ ELSEWHERE: azureElsewhere(null, [slug]) });
  const c = o.c ?? testCloud({ engine: true });
  const to = (at: number): void => { moveClock(at); c.clock.now = new Real(at); };
  to(Real.parse(o.start));
  const t = await c.tenant(slug, { sandbox: true }), phone = new FakeAuthenticator("platform"), engine = (): EngineApi => c.env.engine!(t.id);
  // Room for its month, as the owner asks for when the company is made.
  await c.env.sql.run("UPDATE company_modes SET invoice_quota = 450 WHERE tenant_id = ?", [t.id]);
  let counter = 0, session = t.session;
  /** A session ends after a while: on a clock that runs for a month the owner signs in again. */
  const signedIn = async (): Promise<string> => { const r = await c.req("GET", "/v1/me", { key: session }); if (r.status === 401) session = await signIn(c, slug, t.ownerPasskey); return session; };
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session }), fin = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  must(fin.status === 200, fin.json);
  const approve = async (p: Proposal): Promise<void> => { const a = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: await signedIn(), body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } }); must(a.json.status === "approved" || a.json.status === "cosigned", a.json); if (a.json.status === "cosigned") console.log("asks for a second person:", p.id, JSON.stringify(a.json).slice(0, 300), JSON.stringify((p as unknown as { facts: unknown }).facts).slice(0, 900)); };
  const set = async (key: string, v: string): Promise<void> => { const r = await c.req("POST", "/v1/engine/policy/security", { key: await signedIn(), body: { changes: [{ key, to: v }] }, headers: await stepUpHeaders(c, session, t.ownerPasskey) }); must(r.status === 200, r.json); if (r.json.proposal) await approve(r.json.proposal as Proposal); };
  // Each supplier by one invoice of its own, which is turned down once the supplier is on file.
  for (const [n, k] of (o.suppliers ?? MORE_SUPPLIERS).entries()) {
    const x = SUPPLIERS.find((y) => y.key === k)!, day = businessDay(new Date());
    const inv: SandboxInvoice = { key: `found-${k}`, scenario: "clean", fraud: false, doc: "invoice", invoiceNo: `EERSTE-${n + 1}`, issueDate: day, dueDate: new Real(Real.now() + 40 * 86_400_000).toISOString().slice(0, 10), currency: "EUR", lines: [{ description: x.items[0]!.description, qty: 1, unitCents: 9_000 + n * 717 }], supplier: { name: x.name, street: x.street, city: x.city, country: x.country, vatId: x.vatId, iban: x.iban, bic: x.bic, lang: x.lang, kind: x.kind }, vat: { case: x.vat, pct: x.vatPct }, printedTotalCents: null, note: null, email: null, expect: { held: true, why: "" } };
    const filed = await engine().fileSandbox(inv, undefined, undefined, true), id = filed.invoice!.id, [postcode = "", ...city] = x.city.split(" ");
    const r = await c.req("POST", `/v1/engine/invoices/${id}/practice-supplier`, { key: await signedIn(), body: { how: "looked up in the made-up company's own record", street: x.street, city: city.join(" ") || "x", postcode: postcode || "0" }, headers: await stepUpHeaders(c, session, t.ownerPasskey) });
    must(r.status < 300, [k, r.status, r.json]);
    const no = await engine().rejectInvoice({ person: t.owner, invoice_id: id, reason: "only to put the supplier on file", frees: [] }); must(no.ok, [k, no]);
  }
  const rule = (o.rule ?? true) && existsSync("cloud/src/selfPayRun.ts");
  let pay: PayByTheRule | null = null;
  if (rule) {
    const at = ["../../cloud/src/selfPayRun.js", "../../src/policy/selfPayRule.js"], run = await import(at[0]!) as { afterFiled(e: unknown, t: string, ids: readonly string[], from: string): Promise<unknown> }, words = await import(at[1]!) as { writeSelfPay(a: string, b: number, c: string): string };
    await set("ap.alone_eur", o.limit ?? "2500.00");
    await set("ap.self_pay", words.writeSelfPay(o.limit ?? "2500.00", 12, "5000.00"));
    pay = (tenantId, ids) => run.afterFiled({ sql: c.env.sql, engine: (id: string) => c.env.engine!(id) }, tenantId, ids, "made_here");
  }
  const clock = new OpenClock({ settings: { company: slug, day: 12 }, sql: c.env.sql, engine: (id) => timed(c.env.engine!(id)), pay: pay && (async (t, ids) => { const from = performance.now(); try { return await pay!(t, ids); } finally { took.set("the rule", Math.max(took.get("the rule") ?? 0, performance.now() - from)); } }), key: o.key ?? "a month", ...(o.changed ? { changed: o.changed } : {}) });
  const w: OpenWorld = {
    c, t, clock, engine, pay, rule, to,
    async day(day, p = {}) { for (const m of momentsOf(o.key ?? "a month", day)) { if (p.until !== undefined && m.at > p.until) return; to(m.at + 1_000); const n = await clock.tick(); await p.each?.(n, m.slot); } },
    async press(id) { const r = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: await signedIn(), body: {} }); must(r.status === 200, r.json); return r.json.alone ? null : r.json.proposal as Proposal; },
    async sign(id) { const there = await engine().invoice(id), p = there?.status === "waiting_cfo" ? there.proposal as unknown as Proposal : await w.press(id); if (p) await approve(p); await engine().sync(); },
  };
  return w;
}
/** How long the engine took, by what it was asked: the longest of each. */
export const took = new Map<string, number>();
const timed = <T extends object>(e: T): T => new Proxy(e, { get: (t, k) => { const f = Reflect.get(t, k) as unknown; return typeof f !== "function" ? f : async (...a: unknown[]) => { const from = performance.now(); try { return await (f as (...x: unknown[]) => unknown).apply(t, a); } finally { took.set(String(k), Math.max(took.get(String(k)) ?? 0, performance.now() - from)); } }; } });
