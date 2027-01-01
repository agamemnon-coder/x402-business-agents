// A paying company for the tests of the payment day (cloud/src/payday.ts): the Worker's own routes over a fresh database, the
// stand-in bank, a passkey that signs, and invoices with the due dates a test asks for, each through the real inbox. What goes
// out is caught here; nothing reaches the network.
import "./fieldSealKey.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import type { DB } from "../../src/db/open.js";
import { pdfOf } from "../fakes/pdf.js";
import { signInAssertion, ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

export interface Out { url: string; body: string; /** ntfy's title, the message's first line elsewhere. */ title: string }
export interface PaydayWorld {
  c: TestCloud; A: TestTenant; out: Out[];
  /** The company's own ledger, once its engine opened it. */
  ledger(t?: TestTenant): DB;
  /** One invoice of the supplier on file, ready to pay when nothing is wrong with it. */
  bill(o: { no: string; amount: string; due: string; to?: TestTenant; vendor?: string; iban?: string; bic?: string }): Promise<{ id: string; status: string; findings: { code: string; level: string }[] }>;
  batch(ids: string[]): Promise<{ status: number; json: Record<string, unknown> }>;
  sign(proposalId: string): Promise<{ status: number; json: Record<string, unknown> }>;
  target(channel: string, target: string, t?: TestTenant): Promise<void>;
  /** Puts the supplier of this invoice on file as a person does: checked, and signed with the passkey. */
  supplier(invoiceId: string): Promise<void>;
  /** The clock goes on by so many minutes. */
  later(minutes: number): void;
  settled(): Promise<void>;
  /** The owner signs in again: a session ends after minutes, and a test may take days. */
  signIn(t?: TestTenant): Promise<void>;
  sent(host: string): string[];
}
const EN = (d: string) => { const [y, m, n] = d.split("-").map(Number); return `${n} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m! - 1]} ${y}`; };
const eur = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d)(?=\.))/g, ",");

/** The words of an English invoice: a net amount, 19% VAT, and the total they make. */
export function billText(o: { no: string; amount: string; due: string; issued: string; vendor?: string; iban?: string; bic?: string; currency?: string }): string {
  const total = Number(o.amount), net = Math.round(total / 1.19 * 100) / 100, c = o.currency ?? "EUR";
  return [o.vendor ?? "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${o.no}`, `Invoice date: ${EN(o.issued)}`, ...(o.due ? [`Due date: ${EN(o.due)}`] : []),
    `Subtotal ${c} ${eur(net)}`, `VAT 19% ${c} ${eur(total - net)}`, `Total due ${c} ${eur(total)}`, `IBAN: ${o.iban ?? "DE89 3704 0044 0532 0130 00"}`, `BIC: ${o.bic ?? "COBADEFFXXX"}`, `Payment reference: ${o.no}`].join("\n");
}

export async function paydayWorld(slug: string, o: { events?: boolean; now?: string; /** Moves the machine's clock too: the engine reads that one. */ clock?: (d: Date) => void; /** False: the owner makes no approval key, as in a company whose CFO signs. */ key?: boolean } = {}): Promise<PaydayWorld> {
  const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, engineEvents: o.events ?? true, onLedger: (id, db) => { ledgers.set(id, db); } });
  // The engine reads the machine's clock and the cloud its own: a test that moves the time moves both.
  const at = (d: Date) => { c.clock.now = d; o.clock?.(d); };
  if (o.now) at(new Date(o.now));
  const A = await c.tenant(slug), phone = new FakeAuthenticator("platform"), out: Out[] = [];
  let counter = 0;
  c.env.retryDelayMs = 0;
  c.env.outbound = async (url, init) => { out.push({ url, body: String(init.body), title: (init.headers as Record<string, string> | undefined)?.title ?? "" }); return new Response("{}"); };
  if (o.key !== false) {
    const start = (await c.req("POST", "/v1/engine/passkey/start", { key: A.session })).json;
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.code, credential: phone.register({ challenge: start.challenge as string, origin: ORIGIN, rpId: RP }) } });
    if (fin.status >= 300) throw new Error(JSON.stringify(fin.json));
  }
  const slugs = new Map([[A.id, slug]]);
  const w: PaydayWorld = {
    signIn: async (t = A) => {
      const tenant = slugs.get(t.id) ?? (await c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [t.id]))!.slug, ch = (await c.req("POST", "/v1/auth/challenge", { body: { tenant } })).json;
      const r = await c.req("POST", "/v1/auth/login", { body: { tenant, challenge_id: ch.challenge_id, credential_id: t.ownerPasskey.credential_id, assertion: signInAssertion(t.ownerPasskey, ch.challenge as string) } });
      if (r.status !== 200) throw new Error(JSON.stringify(r.json));
      t.session = r.json.session as string;
    },
    c, A, out, ledger: (t = A) => ledgers.get(t.id)!,
    bill: async (b) => {
      const issued = new Date(c.clock.now.getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
      const r = await c.req("POST", "/v1/engine/documents", { key: (b.to ?? A).session, body: { filename: `${b.no}.pdf`, base64: (await pdfOf(billText({ ...b, issued }))).toString("base64") } });
      if (!r.json.invoice) throw new Error(`${b.no}: ${JSON.stringify(r.json).slice(0, 300)}`);
      // As the console does after an upload: the lists are brought up to date.
      await c.env.engine!((b.to ?? A).id).sync();
      return r.json.invoice as Awaited<ReturnType<PaydayWorld["bill"]>>;
    },
    supplier: async (id) => {
      const r = await c.req("POST", `/v1/engine/invoices/${id}/supplier`, { key: A.session, body: { how: "Called the number on their contract, spoke to accounts.", street: "Kade 1", city: "Delft", postcode: "2611 AA" } });
      if (r.status >= 300) throw new Error(JSON.stringify(r.json));
      const s = await w.sign((r.json.proposal as { id: string }).id); if (s.json.status !== "approved") throw new Error(JSON.stringify(s.json));
      await c.env.engine!(A.id).sync();
    },
    batch: (ids) => c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } }),
    sign: async (id) => {
      const p = (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as { terms_sha256: string; challenge: string };
      return c.req("POST", `/v1/engine/proposals/${id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    },
    target: async (channel, target, t = A) => {
      const r = await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel, target } });
      if (r.status >= 300) throw new Error(JSON.stringify(r.json));
    },
    later: (m) => { at(new Date(c.clock.now.getTime() + m * 60_000)); },
    settled: async () => { for (let i = 0; i < 20; i++) await new Promise((r) => { setTimeout(r, 10); }); },
    sent: (host) => out.filter((x) => new URL(x.url).host === host).map((x) => x.body),
  };
  return w;
}
