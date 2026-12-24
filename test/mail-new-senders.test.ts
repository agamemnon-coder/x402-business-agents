// Mail from strangers and a pilot's invoices (24 Dec 2026, security review; cloud/src/edge/newSenders.ts). A free mailbox
// passes SPF, DKIM and DMARC for its own domain, so before this five e-mails of twenty PDFs used up a pilot's hundred
// invoices and its own uploads and suppliers were refused. Held to here: a sender the company does not know never counts
// against its invoices and has a small allowance a day; its first invoice still arrives and is filed; members and the
// senders of paid invoices are counted, and never held up by the strangers' allowance; no quota, no change.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ingestEmail } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { setStatus } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { NEW_SENDERS_A_DAY } from "../cloud/src/edge/newSenders.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { intakeUsage, reserveIntake } from "../cloud/src/pilot.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const results = (domain: string, r = "pass") => `ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=${r} header.d=${domain}; dmarc=${r} header.from=${domain}; spf=${r} smtp.mailfrom=x@${domain}\r\n`;

describe("a pilot company's inbox", () => {
  let c: TestCloud, P: TestTenant, n = 0;
  /** What the engine answers for each e-mail: as many invoices as it says; `paid`: the addresses whose invoice was paid. */
  let answer: { kind: string; invoice: unknown; filed: number }, paid: string[], uploads: number;
  const engine = () => ({ upload: async () => { uploads += 1; return answer; }, knownMailSender: async (a: string) => paid.includes(a) }) as unknown as EngineApi;
  const mail = async (t: TestTenant, from: string, o: { filed?: number; auth?: string; kind?: string; invoice?: unknown } = {}) => {
    const id = `m_${++n}`, domain = from.split("@")[1]!, raw = Buffer.from(`${results(domain, o.auth)}From: Billing <${from}>\r\nSubject: Invoice\r\n\r\nmail ${id}\r\n`);
    await c.env.blobs.put(`t/${t.id}/mail/${id}.eml`, raw);
    await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [t.id, id, `t/${t.id}/mail/${id}.eml`, id, raw.length, c.clock.now.toISOString()]);
    answer = { kind: o.kind ?? "invoice", invoice: o.invoice === undefined ? { id: "AP-1" } : o.invoice, filed: o.filed ?? 1 };
    return fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine }, { tenant_id: t.id, mail_id: id }, 1);
  };
  const used = async (t: TestTenant) => (await intakeUsage(c.env.sql, t.id, new Date())).used;
  let k = 0;
  const pilot = async () => { paid = []; uploads = 0; return c.tenant(`strangers-${++k}`, { pilot: true }); };
  beforeAll(() => { c = testCloud(); });
  afterAll(() => c.close());

  it("attack: a stranger's mailbox mails 6 x 20 invoices; none counts, and the company's own upload is still taken in", async () => {
    P = await pilot();
    for (let i = 0; i < 6; i++) await mail(P, "junk@stranger.example", { filed: 20 });
    expect(await used(P)).toBe(0);
    expect(uploads, "read once, then refused for the day before anything is read").toBe(1);
    await expect(reserveIntake(c.env.sql, P.id, "upload", new Date())).resolves.toBeTypeOf("function");
    expect(await used(P)).toBe(1);
  });

  it("one sender uses up his own part, whatever subdomain he writes from; another new supplier's first invoice is still filed", async () => {
    P = await pilot();
    expect(await mail(P, "a@one.stranger.example", { filed: 20 })).toMatchObject({ outcome: "filed" });
    const refused = await mail(P, "b@two.stranger.example");
    expect(refused).toMatchObject({ outcome: "refused" });
    expect(refused.note).toMatch(/nothing of this e-mail was filed.*Upload its invoice, or ask the sender/);
    expect(await c.env.sql.first("SELECT status, note FROM inbound_mail WHERE tenant_id = ? AND id = ?", [P.id, `m_${n}`])).toMatchObject({ status: "refused", note: refused.note });
    expect(await mail(P, "billing@newsupplier.nl")).toMatchObject({ outcome: "filed" });
    expect(await used(P)).toBe(0);
  });

  it("many strangers are bounded together; a member's, the company's and a paid supplier's mail still come in, and count one for each invoice", async () => {
    P = await pilot();
    await c.env.sql.run("UPDATE users SET email = 'Owner@Pilot.nl' WHERE tenant_id = ?", [P.id]);
    paid = ["billing@bergtex.example"];
    const parts = NEW_SENDERS_A_DAY.invoices / NEW_SENDERS_A_DAY.one_sender;
    for (let i = 0; i < parts; i++) expect(await mail(P, `x@junk${i}.example`, { filed: 20 })).toMatchObject({ outcome: "filed" });
    // ".example" is one label here, so each is a domain of its own.
    expect(await mail(P, "x@more-junk.example")).toMatchObject({ outcome: "refused" });
    expect(await used(P)).toBe(0);
    expect(await mail(P, "owner@pilot.nl", { filed: 3 })).toMatchObject({ outcome: "filed" });
    expect(await used(P)).toBe(3);
    expect(await mail(P, "billing@bergtex.example", { filed: 20 })).toMatchObject({ outcome: "filed" });
    expect(await used(P)).toBe(23);
    // The company's own mailbox (its domain in the identity check) forwards invoices: its own.
    expect(await mail(P, "boekhouding@pilot.example", { filed: 2 })).toMatchObject({ outcome: "filed" });
    expect(await used(P)).toBe(25);
    expect(await mail(P, "boekhouding@notpilot.example")).toMatchObject({ outcome: "refused" });
  }, 60_000);

  it("a member's or a supplier's address that did not pass the checks is a stranger's; all of those share one part", async () => {
    P = await pilot();
    await c.env.sql.run("UPDATE users SET email = 'owner@pilot.nl' WHERE tenant_id = ?", [P.id]);
    paid = ["billing@bergtex.example"];
    expect(await mail(P, "owner@pilot.nl", { auth: "fail", filed: NEW_SENDERS_A_DAY.one_sender })).toMatchObject({ outcome: "filed" });
    expect(await mail(P, "billing@bergtex.example", { auth: "fail" })).toMatchObject({ outcome: "refused" });
    expect(await used(P)).toBe(0);
    // The supplier's own, real mail is not held up by it.
    expect(await mail(P, "billing@bergtex.example")).toMatchObject({ outcome: "filed" });
    expect(await used(P)).toBe(1);
  });

  it("mail that filed nothing new gives its place back", async () => {
    P = await pilot();
    for (let i = 0; i < NEW_SENDERS_A_DAY.one_sender + 2; i++) expect(await mail(P, "news@letters.example", i % 2 ? { kind: "duplicate_document" } : { invoice: null })).toMatchObject({ outcome: "filed" });
    expect(await mail(P, "news@letters.example")).toMatchObject({ outcome: "filed" });
  });

  it("a company without a quota is not limited, and its engine is not asked", async () => {
    const O = await c.tenant("ordinary-mail");
    paid = []; uploads = 0;
    for (let i = 0; i < 4; i++) expect(await mail(O, "a@stranger.example", { filed: 20 })).toMatchObject({ outcome: "filed" });
    expect(uploads).toBe(4);
  });
});

describe("which sender the engine knows", () => {
  it("is one whose checked e-mail brought an invoice the company has paid; a name in the From line is not enough", async () => {
    const db = openDb(":memory:"), dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "known-sender-"));
    const iban = "DE89370400440532013000";
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(iban.slice(-4), ibanSha(iban));
    const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
    const knows = (a: string) => EngineHost.prototype.knownMailSender.call({ deps: { db } } as unknown as EngineHost, a);
    const file = async (no: string, from: string, r: string) => {
      const eml = emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, no))).toString("latin1").replace("Accounts <accounts@supplier.example>", from);
      const [out] = await ingestEmail(db, { dir, reader, now: () => new Date("2026-11-08T10:00:00Z") }, Buffer.from(results("bergtex.example", r) + eml, "latin1"));
      return (out as { invoice: { id: string } }).invoice.id;
    };
    const real = await file("BTX-2026-21", "Bergtex <Billing@bergtex.example>", "pass");
    expect(knows("billing@bergtex.example")).toBe(false);
    setStatus(db, real, "paid", "system");
    expect(knows("billing@bergtex.example")).toBe(true);
    for (const a of ["ling@bergtex.example", "other@bergtex.example", "billing@bergtex.exam", "%", ""]) expect(knows(a), a).toBe(false);
    // Paid, but the sender was never shown (the invoice held, then cleared by a person): still not known by that address.
    setStatus(db, await file("BTX-2026-77", "ceo@bergtex.example", "fail"), "paid", "system");
    expect(knows("ceo@bergtex.example")).toBe(false);
  });
});
