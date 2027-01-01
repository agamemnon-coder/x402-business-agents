// A company whose CFO signed a rule for invoices that are paid by themselves (src/engine/selfPay.ts), with a supplier on
// file that mails its invoices: the cloud's own routes, its own mail handler and its own engine, test money, no network.
import Database from "better-sqlite3";
import { receiveEmail } from "../../cloud/src/mail.js";
import { fileMail, type Filed } from "../../cloud/src/edge/inbox.js";
import type { EngineApi, InvoiceView } from "../../cloud/src/engine/api.js";
import type { SelfPayRow } from "../../cloud/src/selfPayRun.js";
import { MANUFACTURER } from "../../src/config/payees.js";
import type { Asker } from "../../src/ap/read.js";
import type { DocStore } from "../../src/ap/docStore.js";
import type { DB } from "../../src/db/open.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { writeSelfPay } from "../../src/policy/selfPayRule.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { pdfOf } from "../fakes/pdf.js";
import { ORIGIN, RP, stepUpHeaders, TEST_CLOUD_DEFAULTS, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

export const KEY = "ap.self_pay", RULE = writeSelfPay("250.00", 5, "1000.00");
export const SUPPLIER = { name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic };
export const PASS = "dkim=pass header.d=bergtex.example; spf=pass smtp.mailfrom=billing@bergtex.example; dmarc=pass header.from=bergtex.example";

export interface Bill { no: string; total?: string; iban?: string; bic?: string; vendor?: string; currency?: string; /** Lines beside the usual ones. */ more?: string[]; heading?: string }
/** An invoice as its text reads: net and 21% VAT that add up, due in two weeks. */
export function billText(b: Bill, now: Date): string {
  const cents = Math.round(Number(b.total ?? "121.00") * 100), net = Math.round(cents / 1.21), c = b.currency ?? "EUR", m = (x: number) => (x / 100).toFixed(2), day = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
  return [b.vendor ?? SUPPLIER.name, "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `${b.heading ?? "INVOICE"} ${b.no}`, `Invoice date: ${day(0)}`, `Due date: ${day(14)}`, `Subtotal ${c} ${m(net)}`, `VAT 21% ${c} ${m(cents - net)}`, `Total due ${c} ${m(cents)}`,
    `IBAN: ${(b.iban ?? SUPPLIER.iban).replace(/(.{4})/g, "$1 ").trim()}`, `BIC: ${b.bic ?? SUPPLIER.bic}`, `Payment reference: ${b.no}`, ...(b.more ?? [])].join("\n");
}
export interface Mail { from?: string; auth?: string | null; bills: Bill[]; files?: { /** "": a part without a name. */ name: string; type: string; bytes: Buffer }[]; body?: string; id?: string; subject?: string }
export async function mailOf(m: Mail, now: Date): Promise<Buffer> {
  const b = "=_purser_self_pay", parts: string[] = [];
  const attach = (name: string, type: string, bytes: Buffer) => parts.push(`--${b}`, ...(name ? [`Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`] : [`Content-Type: ${type}`]), "Content-Transfer-Encoding: base64", "", bytes.toString("base64").replace(/.{76}/g, "$&\r\n"));
  for (const x of m.bills) attach(`${x.no}.pdf`, "application/pdf", await pdfOf(billText(x, now)));
  for (const f of m.files ?? []) attach(f.name, f.type, f.bytes);
  return Buffer.from([...(m.auth === null ? [] : [`ARC-Authentication-Results: i=1; mx.cloudflare.net; ${m.auth ?? PASS}`]), `From: Bergtex <${m.from ?? "billing@bergtex.example"}>`, "To: payables@northwind.example", `Subject: ${m.subject ?? `Invoice ${m.bills.map((x) => x.no).join(", ")}`}`, `Message-ID: <${m.id ?? m.bills.map((x) => x.no).join("-")}@bergtex.example>`, `Date: ${now.toUTCString()}`, "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${b}"`, "",
    `--${b}`, "Content-Type: text/plain; charset=utf-8", "", m.body ?? "Please find our invoice attached.", ...parts, `--${b}--`, ""].join("\r\n"));
}

export interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
export interface SelfPayWorld {
  c: SelfPayCloud; t: TestTenant; phone: FakeAuthenticator;
  db(): DB;
  engine(): EngineApi;
  /** Stored as the mail handler stores it, and filed as the queue files it. */
  mail(m: Mail, wrap?: (e: EngineApi) => EngineApi): Promise<Filed & { mail_id: string }>;
  file(mailId: string, wrap?: (e: EngineApi) => EngineApi): Promise<Filed>;
  store(m: Mail): Promise<string>;
  sign(p: Proposal): Promise<{ status: number; json: Record<string, unknown> }>;
  /** A change on the Security page; a loosening is signed with the CFO's passkey when `signed` is not false. */
  set(key: string, to: string, signed?: boolean): Promise<Proposal | null>;
  invoice(no: string): Promise<InvoiceView>;
  row(no: string): Promise<SelfPayRow | null>;
  /** Payouts on record for this invoice's payment, and every payout there is. */
  payouts(): number;
  /** The supplier's first invoice by mail, paid by the CFO's own signature: from then on its address is known. */
  firstPaid(no?: string, m?: Partial<Mail>): Promise<void>;
  rows(event: string): { subject: string; payload: Record<string, unknown> }[];
}

/** No test runner in here: a picture of the page is made on it too (test/browser/self-pay.check.ts). */
function must(holds: boolean, what: unknown): void { if (!holds) throw new Error(JSON.stringify(what).slice(0, 600)); }

export interface SelfPayCloud extends TestCloud {
  db(tenantId: string): DB;
  /** The ledger as it is now, to put back later. */
  copy(tenantId: string): Buffer;
  /** The engines start again: on the ledgers they had, and the named company's on this older copy. */
  restart(older?: { tenant: string; copy: Buffer }): void;
}
export function selfPayCloud(o: { secureDefaults?: boolean; /** A model that reads the invoices. */ reader?: (db: DB) => Asker } = {}): SelfPayCloud {
  const c = testCloud({ engine: true }), ledgers = new Map<string, DB>(), again = new Map<string, DB>(), kept = new Map<string, Buffer>();
  const docs: DocStore = { put: (sha, b) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => { const b = kept.get(p); if (!b) throw new Error(`no document at ${p}`); return b; } };
  const engines = () => nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, now: () => new Date(), ...(o.secureDefaults ? {} : { companyDefaults: TEST_CLOUD_DEFAULTS }), onLedger: (id, l) => { ledgers.set(id, l); }, ledgerFor: (id) => again.get(id) ?? null, docsFor: () => docs, ...(o.reader ? { reader: o.reader } : {}) });
  c.env.engine = engines();
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  const bytes = (id: string): Buffer => (ledgers.get(id) as unknown as { serialize(): Buffer }).serialize();
  return Object.assign(c, {
    db: (id: string) => ledgers.get(id)!, copy: bytes,
    restart(older?: { tenant: string; copy: Buffer }) {
      for (const id of ledgers.keys()) again.set(id, new Database(older?.tenant === id ? older.copy : bytes(id)) as unknown as DB);
      c.env.engine = engines();
    },
  });
}

export async function selfPayWorld(c: SelfPayCloud, slug: string, o: { tenant?: Parameters<TestCloud["tenant"]>[1]; alone?: string | null; rule?: string | null; first?: boolean; /** The member's address; null: none. */ email?: string | null } = {}): Promise<SelfPayWorld> {
  const t = await c.tenant(slug, o.tenant), phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  must(fin.status === 200, fin.json);
  let counter = 0;
  const engine = (): EngineApi => c.env.engine!(t.id), db = (): DB => c.db(t.id);
  const w: SelfPayWorld = {
    c, t, phone, db, engine,
    async store(m) {
      const raw = await mailOf(m, new Date());
      const got = await receiveEmail(c.env.sql, c.env.blobs, { from: m.from ?? "billing@bergtex.example", to: `${slug}@mail.test`, raw: new Uint8Array(raw), rawSize: raw.length, setReject: (why) => { throw new Error(why); } }, { domain: "mail.test", now: new Date() });
      if (!got.id) throw new Error("the mail was not stored");
      return got.id;
    },
    file: (mailId, wrap = (e) => e) => fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: (id) => wrap(c.env.engine!(id)) }, { tenant_id: t.id, mail_id: mailId }, 1),
    async mail(m, wrap) { const mail_id = await w.store(m); return { ...(await w.file(mail_id, wrap)), mail_id }; },
    async sign(p) { return c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } }); },
    async set(key, to, signed = true) {
      const r = await c.req("POST", "/v1/engine/policy/security", { key: t.session, body: { changes: [{ key, to }] }, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
      must(r.status === 200, r.json);
      const p = r.json.proposal as Proposal | null;
      if (p && signed) { const a = await w.sign(p); must(a.json.status === "approved", a.json); }
      return p;
    },
    async invoice(no) { const v = (await engine().invoices()).find((x) => x.invoice_no === no); if (!v) throw new Error(`no invoice ${no}`); return v; },
    async row(no) { return c.env.sql.first<SelfPayRow>("SELECT * FROM self_pay_runs WHERE tenant_id = ? AND invoice_id = ?", [t.id, (await w.invoice(no)).id]).catch(() => null); },
    payouts: () => (db().prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n,
    async firstPaid(no = "BTX-1", m = {}) {
      await w.mail({ bills: [{ no }], ...m });
      const inv = await w.invoice(no), r = await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: t.session, body: {} });
      must(r.status === 200, r.json);
      if (!r.json.alone) { const a = await w.sign(r.json.proposal as Proposal); must(a.json.status === "approved", a.json); }
      must((await w.invoice(no)).status === "paid", await w.invoice(no));
    },
    rows: (event) => (db().prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[]).map((r) => ({ subject: r.subject, payload: JSON.parse(r.payload_json) as Record<string, unknown> })),
  };
  await engine().status();
  // Whose mail a company's own is has to be known before anything is paid by itself (cloud/src/selfPayRun.ts ownMail).
  await c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND email IS NULL", [o.email === undefined ? "cfo@northwind.example" : o.email, t.id]);
  if (o.first !== false) await w.firstPaid();
  if (o.alone !== null) await w.set("ap.alone_eur", o.alone ?? "900.00");
  if (o.rule !== null) await w.set(KEY, o.rule ?? RULE);
  return w;
}
