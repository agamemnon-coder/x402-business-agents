// Mail from strangers and a pilot's invoices (24 Dec 2026, security review; cloud/src/edge/newSenders.ts). A free mailbox
// passes SPF, DKIM and DMARC for its own domain, so before this five e-mails of twenty PDFs used up a pilot's hundred
// invoices and its own uploads and suppliers were refused. Held to here: a sender the company does not know never counts
// against its invoices and has a small allowance a day, also with many e-mails at once; past it an e-mail waits, is never
// refused (not at the pilot's limits either), is shown to the company with its sender, and is filed on a later day: at the
// next daily job for a sender that passed the checks, whatever pile of junk waits from others; mail that the
// company's own mailbox forwards, and mail of a supplier on file, is not in the strangers' part; members and the senders of
// paid invoices are counted, and never held up; no quota, no change.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { parseEml } from "../src/lib/eml.js";
import { senderAddressOf } from "../src/lib/mailAuth.js";
import { ingestDocument, ingestEmail } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { setStatus } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { fileMail, MAIL_ATTACHMENTS_FILED, requeueWaitingMail } from "../cloud/src/edge/inbox.js";
import { mostInvoices, NEW_SENDERS_A_DAY } from "../cloud/src/edge/newSenders.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { extendPilotWindow, openPilotWindow } from "../cloud/src/pilotWindow.js";
import { intakeUsage, NEW_SENDER_MAIL_NOTE, reserveIntake } from "../cloud/src/pilot.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";

/** `box`: whose mailbox is on the envelope; a mail straight from a mail service has the sender's own there, without his dots and "+" parts. */
const results = (domain: string, r = "pass", box = "x") => `ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=${r} header.d=${domain}; dmarc=${r} header.from=${domain}; spf=${r} smtp.mailfrom=${box}@${domain}\r\n`;
/** A supplier's mail as the company's mailbox forwards it: the server in between is the company's, the From line still the supplier's. */
const forwarded = (from: string, envelope: string, spf = "pass") => `ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=x.gappssmtp.com; dmarc=none header.from=${from.split("@")[1]}; spf=${spf} smtp.mailfrom=${envelope}\r\n`;
/** An e-mail with this many PDFs attached. */
const withPdfs = (n: number, of: string) => [`MIME-Version: 1.0`, `Content-Type: multipart/mixed; boundary="b1"`, "", "--b1", "Content-Type: text/plain", "", `Hello,\r\n\r\nour invoice.pdf is attached.\r\n-- \r\n${of}`,
  ...Array.from({ length: n }, (_, k) => `--b1\r\nContent-Type: application/pdf; name="${of}-${k}.pdf"\r\nContent-Disposition: attachment; filename="${of}-${k}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0x`), "--b1--", ""].join("\r\n");

describe("a pilot company's inbox", () => {
  const { invoices: ALL, one_sender: ONE } = NEW_SENDERS_A_DAY, SLOW = 60_000;
  let c: TestCloud, k = 0;
  interface Mail { from: string; pdfs?: number; auth?: string; headers?: string; nothing?: "duplicate_document" | "no_invoice" }
  /** A pilot of its own for each test: its company, what its engine knows, and what it was given to read. */
  const pilot = async (o: { quota?: boolean } = {}) => {
    const P: TestTenant = await c.tenant(`strangers-${++k}`, o.quota === false ? {} : { pilot: true });
    const paid: string[] = [], onFile: string[] = [], nothing = new Map<string, Mail["nothing"]>();
    let n = 0, read = 0, uploads = 0;
    const engine = () => ({
      upload: async (d: { bytes: Uint8Array; filename: string }) => {
        const filed = Math.min(parseEml(Buffer.from(d.bytes)).attachments.length, 20), no = nothing.get(d.filename);
        uploads += 1; read += filed;
        await new Promise((r) => setTimeout(r, 2));
        return { kind: no === "duplicate_document" ? no : "email", invoice: no ? null : { id: "AP-1" }, filed };
      },
      knownMailSender: async (a: string) => (paid.includes(a) ? "paid" : onFile.includes(a) ? "on_file" : null),
    }) as unknown as EngineApi;
    const env = { sql: c.env.sql, blobs: c.env.blobs, engine };
    const file = (id: string) => fileMail(env, { tenant_id: P.id, mail_id: id }, 1);
    const store = async (m: Mail) => {
      const id = `m_${++n}`, raw = Buffer.from(`${m.headers ?? results(m.from.split("@")[1]!, m.auth, m.from.split("@")[0]!.split("+")[0]!.replaceAll(".", ""))}From: Billing <${m.from}>\r\nSubject: Invoice ${id}\r\n${withPdfs(m.pdfs ?? 1, id)}`);
      await c.env.blobs.put(`t/${P.id}/mail/${id}.eml`, raw);
      await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [P.id, id, `t/${P.id}/mail/${id}.eml`, id, raw.length, new Date(Date.now() + n).toISOString()]);
      if (m.nothing) nothing.set(`${id}.eml`, m.nothing);
      return id;
    };
    const send = async (m: Mail) => { const id = await store(m); return { id, ...(await file(id)) }; };
    const row = (id: string) => c.env.sql.first<{ status: string; note: string | null }>("SELECT status, note FROM inbound_mail WHERE tenant_id = ? AND id = ?", [P.id, id]);
    const usage = () => intakeUsage(c.env.sql, P.id, new Date());
    /** The daily job, and what it puts on the queue filed in the order it comes out. */
    const nextDay = async () => {
      const jobs: string[] = [];
      await requeueWaitingMail(c.env.sql, { send: async (b) => { if (b.tenant_id === P.id) jobs.push(b.mail_id); } }, new Date());
      for (const id of jobs) await file(id);
      return jobs;
    };
    return { P, paid, onFile, store, file, send, row, usage, nextDay, used: async () => (await usage()).used, read: () => read, uploads: () => uploads };
  };
  beforeAll(() => { c = testCloud(); });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(() => c.close());

  it("attack: a stranger's mailbox mails 6 x 20 invoices; none counts, and the company's own upload is still taken in", async () => {
    const p = await pilot();
    for (let i = 0; i < 6; i++) await p.send({ from: "junk@stranger.example", pdfs: 20 });
    expect(await p.used()).toBe(0);
    expect(p.uploads(), "read once, then kept waiting before anything is read").toBe(1);
    await expect(reserveIntake(c.env.sql, p.P.id, "upload", new Date())).resolves.toBeTypeOf("function");
    expect(await p.used()).toBe(1);
  }, SLOW);

  it("one sender uses up his own part, whatever subdomain he writes from; another new supplier's first invoice is still filed", async () => {
    const p = await pilot();
    expect(await p.send({ from: "a@one.stranger.example", pdfs: 20 })).toMatchObject({ outcome: "filed" });
    const kept = await p.send({ from: "b@two.stranger.example" });
    expect(kept).toMatchObject({ outcome: "waiting" });
    expect(kept.note).toMatch(/files it on a later day.*upload the invoice, or forward the e-mail from your own address/);
    // It stays in the inbox with the reason: the sender was told it arrived, so it is never refused for good.
    expect(await p.row(kept.id)).toMatchObject({ status: "queued", note: kept.note });
    expect(await p.send({ from: "billing@newsupplier.nl" })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(0);
  }, SLOW);

  it("many strangers are bounded together; a member's, the company's and a paid supplier's mail still come in, and count one for each invoice", async () => {
    const p = await pilot();
    await c.env.sql.run("UPDATE users SET email = 'Owner@Pilot.nl' WHERE tenant_id = ?", [p.P.id]);
    p.paid.push("billing@bergtex.example");
    // ".example" is one label here, so each is a domain of its own.
    for (let i = 0; i < 5; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10 });
    expect(p.read()).toBe(ALL);
    expect(await p.send({ from: "x@more-junk.example" })).toMatchObject({ outcome: "waiting" });
    expect(await p.used()).toBe(0);
    expect(await p.send({ from: "owner@pilot.nl", pdfs: 3 })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(3);
    expect(await p.send({ from: "billing@bergtex.example", pdfs: 20 })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(23);
    // The company's own mailbox (its domain in the identity check) writes: its own.
    expect(await p.send({ from: "boekhouding@pilot.example", pdfs: 2 })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(25);
    expect(await p.send({ from: "boekhouding@notpilot.example" })).toMatchObject({ outcome: "waiting" });
  }, SLOW);

  it("attack: ten e-mails of twenty at once, from one sender or from ten, file no more than the day's bound", async () => {
    const one = await pilot(), ten = await pilot();
    for (const [p, from] of [[one, () => "x@junk.example"], [ten, (i: number) => `x@junk${i}.example`]] as const) {
      const ids: string[] = [];
      for (let i = 0; i < 10; i++) ids.push(await p.store({ from: from(i), pdfs: 20 }));
      await Promise.all(ids.map((id) => p.file(id)));
      expect(await p.used()).toBe(0);
    }
    expect(one.read()).toBe(ONE);
    expect(ten.read()).toBeGreaterThan(0);
    expect(ten.read()).toBeLessThanOrEqual(ALL);
    // One after another, small ones fill what is left to the last place, and no further.
    for (let i = 0; i < 12; i++) await ten.send({ from: `y@small${i}.example` });
    expect(ten.read()).toBe(ALL);
  }, SLOW);

  it("mail the company's own mailbox forwards is not in the strangers' part: 14 suppliers in a day are filed, after a stranger's 20 too", async () => {
    const p = await pilot();
    await c.env.sql.run("UPDATE users SET email = 'owner@gmail.com' WHERE tenant_id = ?", [p.P.id]);
    // Strangers use up all that is theirs, with mail that fails the checks and mail that passes them.
    for (let i = 0; i < 6; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10, auth: i % 2 ? "fail" : "pass" });
    expect(await p.send({ from: "billing@supplier.example", auth: "fail" })).toMatchObject({ outcome: "waiting" });
    for (let i = 0; i < 13; i++) expect(await p.send({ from: `facturen@supplier${i}.example`, headers: forwarded(`f@supplier${i}.example`, "SRS0=a1=b2=supplier.example=f@pilot.example") }), `supplier ${i}`).toMatchObject({ outcome: "filed" });
    // Gmail's own way of forwarding a member's mailbox.
    expect(await p.send({ from: "facturen@supplier13.example", headers: forwarded("f@supplier13.example", "owner+caf_=northwind=in.purser.example@gmail.com") })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(0);
    // Not shown to come through it: another's mailbox, a server that may not send for it, a result nobody trusted wrote.
    for (const headers of [forwarded("f@s.example", "x@evil.example"), forwarded("f@s.example", "x@pilot.example", "softfail"), forwarded("f@s.example", "someone@gmail.com"),
      `Authentication-Results: mx.evil.example; spf=pass smtp.mailfrom=x@pilot.example\r\n`, `${forwarded("f@s.example", "x@evil.example")}Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=x@pilot.example\r\n`])
      expect(await p.send({ from: "f@s.example", headers }), headers).toMatchObject({ outcome: "waiting" });
  }, SLOW);

  it("a supplier on file is not in the strangers' part either, and has a bound of its own", async () => {
    const p = await pilot();
    p.onFile.push("billing@bergtex.example");
    for (let i = 0; i < 5; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10 });
    expect(await p.send({ from: "billing@bergtex.example", pdfs: 20 })).toMatchObject({ outcome: "filed" });
    expect(await p.send({ from: "billing@bergtex.example" })).toMatchObject({ outcome: "waiting" });
    // His address, and the checks did not pass: anyone's to type.
    expect(await p.send({ from: "billing@bergtex.example", auth: "fail" })).toMatchObject({ outcome: "waiting" });
    expect(await p.used()).toBe(0);
  }, SLOW);

  it("after five junk domains a new supplier's first mail waits and is filed the next day, before the junk that waits too", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T09:00:00Z") });
    const p = await pilot();
    for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) await p.send({ from: `x@junk${i}.example`, pdfs: j ? 20 : 10 });
    expect(p.read()).toBe(ALL);
    const first = await p.send({ from: "billing@newsupplier.nl" });
    expect(first).toMatchObject({ outcome: "waiting" });
    expect((await p.usage()).mail_waiting_new_senders).toBeGreaterThan(1);
    // The new day's own strangers come first and use up their part; what waited has its own.
    vi.setSystemTime(new Date("2026-12-25T00:01:00Z"));
    for (let i = 0; i < 5; i++) await p.send({ from: `x@more${i}.example`, pdfs: 10 });
    vi.setSystemTime(new Date("2026-12-25T03:00:00Z"));
    const before = p.read(), jobs = await p.nextDay();
    expect(jobs).toContain(first.id);
    expect(await p.row(first.id)).toMatchObject({ status: "done" });
    expect(p.read() - before).toBeLessThanOrEqual(ALL);
    // Asked twice in a day, the job files no more than the day's part of what waits.
    await p.nextDay();
    expect(p.read() - before).toBeLessThanOrEqual(ALL);
    // The oldest of what waits is always among them (m_6, twenty PDFs), so a large e-mail is filed in the end as well.
    expect(jobs).toContain("m_6");
    expect(await c.env.sql.first("SELECT id FROM inbound_mail WHERE tenant_id = ? AND status = 'refused'", [p.P.id])).toBeNull();
  }, SLOW);

  describe("no pile of junk keeps an invoice whose sender passed the checks waiting past the next daily job", () => {
    const at = (iso: string) => vi.setSystemTime(new Date(iso));
    const start = async () => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T09:00:00Z") }); return pilot(); };

    it("attack: 60 e-mails of 20 from one free mailbox; another person's invoice from the same free mail service", async () => {
      const p = await start();
      for (let i = 0; i < 60; i++) await p.send({ from: i % 2 ? "junk@gmail.com" : `j.unk+${i}@gmail.com`, pdfs: 20 });
      expect(p.read(), "one mailbox, however he writes it").toBe(ONE);
      for (let i = 0; i < 4; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10 });
      const jan = await p.send({ from: "jan@gmail.com" });
      expect(jan).toMatchObject({ outcome: "waiting" });
      at("2026-12-25T03:17:00Z");
      const before = p.read(), jobs = await p.nextDay();
      expect(await p.row(jan.id)).toMatchObject({ status: "done" });
      expect(jobs, "the oldest has its turn as well").toContain("m_2");
      expect(p.read() - before).toBeLessThanOrEqual(ALL);
    }, SLOW);

    it("attack: the same at a mail service that no list names, and at a company under co.uk", async () => {
      const p = await start();
      for (let i = 0; i < 30; i++) await p.send({ from: "junk@mailboxes.example", pdfs: 20 });
      for (let i = 0; i < 4; i++) await p.send({ from: `x@junk${i}.co.uk`, pdfs: i ? 20 : 10 });
      const jan = await p.send({ from: "jan@mailboxes.example" }), uk = await p.send({ from: "billing@supplier.co.uk" });
      expect([jan.outcome, uk.outcome]).toEqual(["waiting", "waiting"]);
      at("2026-12-25T03:17:00Z");
      await p.nextDay();
      for (const m of [jan, uk]) expect(await p.row(m.id)).toMatchObject({ status: "done" });
    }, SLOW);

    it("attack: 500 forged e-mails from 500 typed domains; then a supplier's that passes, and the same behind 2,100 older ones", async () => {
      for (const [forged, more] of [[500, 0], [51, 2_100]] as const) {
        const p = await start();
        let last = "";
        for (let i = 0; i < forged; i++) last = (await p.send({ from: `x@typed${i}.example`, auth: "fail" })).id;
        // Older days' junk, as the inbox keeps it.
        for (let i = 0; i < more; i++) await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) SELECT tenant_id, ?, blob_key, ?, size, '2026-12-20T00:00:00.000Z', status, note FROM inbound_mail WHERE tenant_id = ? AND id = ?", [`m_old${i}`, `o${i}`, p.P.id, last]);
        const real = await p.send({ from: "billing@newsupplier.nl" });
        expect(real).toMatchObject({ outcome: "waiting" });
        at("2026-12-25T03:17:00Z");
        await p.nextDay();
        expect(await p.row(real.id), `${more} more`).toMatchObject({ status: "done" });
      }
    }, 110_000);

    it("attack: twenty mailboxes with a pile each; a supplier's one invoice does not wait for the piles", async () => {
      const p = await start();
      await p.send({ from: "x@junk.example", pdfs: 2 });
      for (let j = 0; j < 4; j++) for (let i = 0; i < 20; i++) await p.send({ from: `junk${i}@outlook.com`, pdfs: 3 });
      const real = await p.send({ from: "billing@newsupplier.nl", pdfs: 3 });
      expect(real).toMatchObject({ outcome: "waiting" });
      at("2026-12-25T03:17:00Z");
      await p.nextDay();
      expect(await p.row(real.id)).toMatchObject({ status: "done" });
    }, SLOW);

    it("a large e-mail among many small ones, and mail that failed the checks, have their turn too", async () => {
      const p = await start();
      for (let i = 0; i < 5; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10 });
      const large = await p.send({ from: "x@large.example", pdfs: 20 }), failed = await p.send({ from: "billing@badly-set-up.example", auth: "fail" });
      for (let i = 0; i < 60; i++) await p.send({ from: `x@small${i}.example` });
      at("2026-12-25T03:17:00Z");
      await p.nextDay();
      for (const m of [large, failed]) expect(await p.row(m.id)).toMatchObject({ status: "done" });
    }, SLOW);

    it("the company sees who waits, and whose name nobody has shown", async () => {
      const p = await start();
      for (let i = 0; i < 5; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10 });
      await p.send({ from: "Jan.Jansen@gmail.com" });
      for (let i = 0; i < 2; i++) await p.send({ from: `billing${i}@newsupplier.nl` });
      await p.send({ from: "billing@bergtex.example", auth: "fail" });
      const said = (await c.req("GET", "/v1/usage", { key: p.P.key })).json;
      expect(said).toMatchObject({ mail_waiting_new_senders: 4, mail_waiting_from: [{ sender: "janjansen@gmail.com", checked: true, emails: 1 }, { sender: "newsupplier.nl", checked: true, emails: 2 }, { sender: "bergtex.example", checked: false, emails: 1 }] });
    }, SLOW);
  });

  describe("an e-mail that was told it waits is never lost to the pilot's limits", () => {
    const waitsOne = async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T09:00:00Z") });
      const p = await pilot();
      await openPilotWindow(c.env.sql, p.P.id, new Date());
      for (let i = 0; i < 5; i++) await p.send({ from: `x@junk${i}.example`, pdfs: 10 });
      const kept = await p.send({ from: "billing@newsupplier.nl" });
      expect(kept).toMatchObject({ outcome: "waiting" });
      return { p, kept };
    };
    const useUp = (tenantId: string, n = 100) => c.env.sql.run("INSERT INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, '2026-12', 'upload', ?, '') ON CONFLICT DO UPDATE SET n = excluded.n", [tenantId, n]);

    it.each([["its 100 invoices are used", "2026-12-02T03:17:00Z", true, "invoices"], ["its 30 days are over", "2027-01-05T03:17:00Z", false, "days"]] as const)("%s: it stays, is told, and is filed once the pilot is extended", async (_, day, used, ended) => {
      const { p, kept } = await waitsOne();
      if (used) await useUp(p.P.id);
      vi.setSystemTime(new Date(day));
      const read = p.read();
      expect(await p.nextDay(), "nothing goes on the queue while the pilot stands still").toEqual([]);
      // Also when the queue brings it, and for one that comes now.
      expect(await p.file(kept.id)).toMatchObject({ outcome: "waiting" });
      const late = await p.send({ from: "billing@another.nl" });
      expect(late).toMatchObject({ outcome: "waiting", note: expect.stringMatching(/files it once the pilot is extended/) });
      for (const id of [kept.id, late.id]) expect(await p.row(id)).toMatchObject({ status: "queued" });
      expect(p.read()).toBe(read);
      expect(await p.usage()).toMatchObject({ mail_waiting_new_senders: 2, mail_refused_at_quota: 0, intake_ended: ended });
      await extendPilotWindow(c.env.sql, p.P.id, { days: 30, invoices: 100 }, "owner", new Date());
      vi.setSystemTime(new Date(Date.now() + 86_400_000));
      await p.nextDay();
      for (const id of [kept.id, late.id]) expect(await p.row(id)).toMatchObject({ status: "done" });
      expect((await p.usage()).intake_ended).toBeNull();
    }, SLOW);

    it("the month's quota, against which it never counts, does not hold it", async () => {
      const { p, kept } = await waitsOne();
      await c.env.sql.run("UPDATE company_modes SET invoice_quota = 1 WHERE tenant_id = ?", [p.P.id]);
      await useUp(p.P.id, 1);
      vi.setSystemTime(new Date("2026-12-02T03:17:00Z"));
      await p.nextDay();
      expect(await p.row(kept.id)).toMatchObject({ status: "done" });
      expect(await p.used()).toBe(1);
    }, SLOW);

    it("one that waits, whose sender the company has paid since, is not refused at the limit either", async () => {
      const { p, kept } = await waitsOne();
      p.paid.push("billing@newsupplier.nl");
      await useUp(p.P.id);
      expect(await p.file(kept.id)).toMatchObject({ outcome: "waiting" });
      expect(await p.row(kept.id)).toMatchObject({ status: "queued" });
    }, SLOW);

    it("the company's own mail refused at the 100 invoices or after the 30 days is counted, also in the next month", async () => {
      const { p } = await waitsOne();
      p.paid.push("billing@bergtex.example");
      await useUp(p.P.id);
      expect(await p.send({ from: "billing@bergtex.example" })).toMatchObject({ outcome: "refused" });
      const was = c.clock.now;
      c.clock.now = new Date();
      expect((await c.req("GET", "/v1/usage", { key: p.P.key })).json).toMatchObject({ mail_refused_at_quota: 1, intake_ended: "invoices" });
      c.clock.now = was;
      vi.setSystemTime(new Date("2027-01-05T09:00:00Z"));
      expect(await p.send({ from: "billing@bergtex.example" })).toMatchObject({ outcome: "refused" });
      expect(await p.usage()).toMatchObject({ mail_refused_at_quota: 2, intake_ended: "days" });
    }, SLOW);
  });

  it("one company's pile of waiting junk takes no other company's place in the daily job", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T09:00:00Z") });
    const p = await pilot(), other = await pilot();
    for (let i = 0; i < 60; i++) await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, ?, 'k', ?, 1, '2026-12-23T00:00:00.000Z', 'queued', ?)", [p.P.id, `m_j${i}`, `j${i}`, `${NEW_SENDER_MAIL_NOTE}s01${String(i).padStart(16, "0")}00000000:junk${i}.example: x`]);
    const agreement = await other.store({ from: "a@b.example" });
    vi.setSystemTime(new Date("2026-12-25T03:00:00Z"));
    const sent: { tenant_id: string; mail_id: string }[] = [];
    await requeueWaitingMail(c.env.sql, { send: async (b) => { sent.push(b); } }, new Date(), 3);
    expect(sent).toContainEqual({ tenant_id: other.P.id, mail_id: agreement });
    expect(sent.filter((x) => x.tenant_id === p.P.id).length).toBeLessThanOrEqual(3);
  }, SLOW);

  describe("the daily job shares its 200 e-mails between the companies whose mail can be filed now", () => {
    let live: string, others: string[];
    const row = (tenant: string, id: string, kind: "s" | "t", day: number) => c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, ?, 'k', ?, 1, ?, 'queued', ?)",
      [tenant, id, id, `2026-12-${day}T00:00:00.000Z`, `${NEW_SENDER_MAIL_NOTE}${kind}01${id.padStart(16, "0")}00000000:${id}.example: x`]);
    /** What the job of 25 December sends for a company, in its order; `only` these pilots still run. */
    const job = async (tenant: string, only: string[]) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T03:17:00Z") });
      for (const t of [live, ...others]) {
        await openPilotWindow(c.env.sql, t, new Date());
        await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [only.includes(t) ? "2027-01-20T00:00:00.000Z" : "2026-12-20T00:00:00.000Z", t]);
      }
      const sent: string[] = [];
      await requeueWaitingMail(c.env.sql, { send: async (b) => { if (b.tenant_id === tenant) sent.push(b.mail_id); } }, new Date());
      return sent;
    };
    beforeAll(async () => {
      // One pilot made as the platform makes it, and twenty like it.
      live = (await c.tenant("share", { pilot: true, bare: true })).id;
      others = Array.from({ length: 20 }, (_, i) => `t_share${i}`);
      const MODE = "id, sandbox, pilot, invoice_quota, invoice_max_cents, day_cents, month_cents, budget_cents, set_at, set_by";
      for (const t of others) {
        await c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at) SELECT ?, ?, name, created_at FROM tenants WHERE id = ?", [t, t.replace("_", "-"), live]);
        await c.env.sql.run(`INSERT INTO company_modes (tenant_id, ${MODE}) SELECT ?, ${MODE} FROM company_modes WHERE tenant_id = ?`, [t, live]);
        await recordTestAgreement(c.env.sql, t, c.clock.now);
      }
    }, SLOW);
    // Other tests' mail, in the same database, is out of the way.
    beforeEach(() => c.env.sql.run("DELETE FROM inbound_mail"));

    it("attack: twenty pilots that have ended, each with an e-mail that waits, take nothing from one that runs", async () => {
      for (const t of others) await row(t, "m1", "s", 20);
      for (let i = 0; i < 40; i++) await row(live, `s${i}`, "s", 24);
      expect((await job(live, [live])).length).toBe(40);
    }, SLOW);

    it("twenty pilots that run and have one e-mail waiting each leave the rest of the day's to one that has forty", async () => {
      for (const t of others) await row(t, "m1", "s", 20);
      for (let i = 0; i < 40; i++) await row(live, `s${i}`, "s", 24);
      expect((await job(live, [live, ...others])).length).toBe(40);
    }, SLOW);

    it("attack: twenty pilots that run, with typed names waiting at each: every sender that passed the checks goes before them", async () => {
      for (const t of others) {
        for (let i = 0; i < 10; i++) await row(t, `t${i}`, "t", 20);
        for (let i = 0; i < 8; i++) await row(t, `s${i}`, "s", 24);
      }
      const sent = await job(others[0]!, others);
      expect(sent.map((id) => id[0]).join("")).toBe("sssssssstt");
    }, SLOW);
  });

  it("the company is told how many e-mails wait, from the first, on GET /v1/usage", async () => {
    const p = await pilot();
    expect((await c.req("GET", "/v1/usage", { key: p.P.key })).json).toMatchObject({ mail_waiting_new_senders: 0 });
    await p.send({ from: "x@junk.example", pdfs: 20 });
    const kept = await p.send({ from: "x@junk.example" });
    expect(kept).toMatchObject({ outcome: "waiting" });
    expect((await c.req("GET", "/v1/usage", { key: p.P.key })).json).toMatchObject({ used: 0, mail_refused_at_quota: 0, mail_waiting_new_senders: 1 });
    // Another company's is not this one's.
    expect((await (await pilot()).usage()).mail_waiting_new_senders).toBe(0);
  }, SLOW);

  it("a member's or a supplier's address that did not pass the checks is a stranger's, and never holds up the real one", async () => {
    const p = await pilot();
    await c.env.sql.run("UPDATE users SET email = 'owner@pilot.nl' WHERE tenant_id = ?", [p.P.id]);
    p.paid.push("billing@bergtex.example");
    expect(await p.send({ from: "billing@bergtex.example", auth: "fail", pdfs: ONE })).toMatchObject({ outcome: "filed" });
    expect(await p.send({ from: "billing@bergtex.example", auth: "fail" })).toMatchObject({ outcome: "waiting" });
    expect(await p.send({ from: "owner@pilot.nl", auth: "fail" })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(0);
    expect(await p.send({ from: "billing@bergtex.example" })).toMatchObject({ outcome: "filed" });
    expect(await p.used()).toBe(1);
  }, SLOW);

  it("mail that filed nothing new gives its places back", async () => {
    const p = await pilot();
    for (let i = 0; i < 4; i++) expect(await p.send({ from: "news@letters.example", pdfs: 20, nothing: i % 2 ? "duplicate_document" : "no_invoice" })).toMatchObject({ outcome: "filed" });
    expect(await p.send({ from: "news@letters.example", pdfs: 20 })).toMatchObject({ outcome: "filed" });
  }, SLOW);

  it("a company without a quota is not limited", async () => {
    const o = await pilot({ quota: false });
    for (let i = 0; i < 4; i++) expect(await o.send({ from: "a@stranger.example", pdfs: 20 })).toMatchObject({ outcome: "filed" });
    expect(o.uploads()).toBe(4);
  }, SLOW);
});

describe("how many invoices an e-mail can file, before it is read", () => {
  const most = (raw: string) => mostInvoices(Buffer.from(raw, "latin1")), filed = (raw: string) => Math.min(20, parseEml(Buffer.from(raw, "latin1")).attachments.length);
  it("is never less than the engine finds, however the e-mail is written", () => {
    const part = (head: string, body = "JVBERi0x") => `--b\r\n${head}\r\n\r\n${body}\r\n`, mixed = (...parts: string[]) => `Content-Type: multipart/mixed; boundary=b\r\n\r\n${parts.join("")}--b--\r\n`;
    const image = "A".repeat(12_000);
    const cases: [string, number][] = [
      [mixed(part("Content-Type: application/pdf"), part("CONTENT-TYPE:\r\n application/PDF"), part('Content-Type: text/plain; name="a.PDF"')), 3],
      [mixed(part('Content-Disposition: attachment;\r\n filename*="a.pdf"'), part("Content-Type: application/octet-stream; name=b.pdf")), 2],
      [`Content-Type: multipart/mixed; boundary=b\n\n${"--b\nContent-Type: application/pdf\n\nx".repeat(3)}--b--`, 3],
      [mixed(`--b\r\nContent-Type: multipart/mixed; boundary=c\r\n\r\n--c\r\nContent-Type: application/pdf\r\n\r\nx--c\r\nContent-Type: application/pdf\r\n\r\nx--c--\r\n`), 2],
      ["Content-Type: application/pdf\r\n\r\nJVBERi0x", 1],
      [mixed(part('Content-Type: image/jpeg; name="scan.jpg"\r\nContent-Disposition: attachment; filename="scan.jpg"', image)), 1],
      [mixed(part(`X-Pad: ${"x".repeat(200_000)}\r\nContent-Type: application/pdf\r\nX-More: ${"y".repeat(65_520)}`)), 1],
      [mixed(...Array.from({ length: 30 }, () => part("Content-Type: application/pdf"))), 20],
    ];
    for (const [raw, n] of cases) { expect(filed(raw), raw.slice(0, 200)).toBe(n); expect(most(raw), raw.slice(0, 200)).toBeGreaterThanOrEqual(n); }
  });
  it("attack: 25 MB of blank lines is counted in a moment, and never as fewer than the engine finds", () => {
    const spent = (raw: Uint8Array) => { const t = process.cpuUsage(); const n = mostInvoices(raw); return { n, ms: process.cpuUsage(t).user / 1_000 }; };
    const MB25 = 25 * 1024 * 1024, head = `Content-Type: multipart/mixed; boundary=b\r\n\r\n`, tail = `\r\n--b\r\nContent-Type: application/pdf\r\n\r\nx\r\n--b--`;
    for (const [what, junk] of [["x and a blank line", "x\n\n"], ["blank lines only", "\n"], ["short lines", "x\n"], ["no line at all", "A"], ["pieces of 5 kB", `${"a".repeat(5_000)}\n\n`]] as const) {
      const r = spent(Buffer.concat([Buffer.from(head), Buffer.alloc(MB25 - 200, junk), Buffer.from(tail)]));
      expect(r.n, what).toBeGreaterThanOrEqual(1);
      // About 0.16 s; counting coverage makes it six times that, a busy machine more. Work that grows with its square takes minutes.
      expect(r.ms, what).toBeLessThan(6_000);
    }
    // Where it stops counting, it says as many as one e-mail can file.
    expect(most(`${head}${"x\n\n".repeat(20_000)}${tail}`)).toBe(20);
  }, 60_000);
  it("is one for an ordinary e-mail with one PDF and a logo", () => {
    expect(NEW_SENDERS_A_DAY.one_sender, "as many as one e-mail files, so a large one has its turn").toBe(MAIL_ATTACHMENTS_FILED);
    expect(most(emlWith(Buffer.from("%PDF-1.4 x")).toString("latin1"))).toBe(1);
    expect(most(`Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/html\r\n\r\n<p>Hi\r\n\r\n--b\r\nContent-Type: image/png; name="logo.png"\r\nContent-ID: <logo>\r\nContent-Disposition: inline\r\n\r\nx\r\n--b\r\nContent-Type: application/pdf\r\n\r\nx\r\n--b--`)).toBe(1);
  });
});

describe("the sender a mail is kept under", () => {
  const of = (from: string) => senderAddressOf(Buffer.from(`${from}\r\nTo: x@y.example\r\n\r\nhello`, "utf8"));
  it("is the one address of the whole From line, also behind a long, folded or encoded name", () => {
    for (const from of ["billing@bergtex.example", "<Billing@Bergtex.example>", "Bergtex <billing@bergtex.example>", '"Bergtex, Invoices" <billing@bergtex.example>', '"billing@bergtex.example" <billing@bergtex.example>', "=?utf-8?q?Caf=C3=A9_Bergtex?= <billing@bergtex.example>", "=?UTF-8?B?Q2Fmw6k=?= <billing@bergtex.example>",
      "Café Bergtex <billing@bergtex.example>", "Bergtex Textil GmbH,\r\n".replace(",", "") + "  Invoices <billing@bergtex.example>", `${"Bergtex ".repeat(40)}<billing@bergtex.example>`]) expect(of(`From: ${from}`), from).toBe("billing@bergtex.example");
  });
  it("is nobody where the line is not plainly one address", () => {
    const known = "billing@bergtex.example", other = "<a@other.example>";
    for (const from of ["", "Bergtex", `"${known}"`, `"${known}" ${other}`, `"Bergtex (${known})" ${other}`, `${known} ${other}`, `<${known}> ${other}`, `${known}, a@other.example`, `"A" ${other}, <${known}>`, `Bergtex: ${other};`, `Bergtex: ${other}`, `(${known}) a@other.example`, `a@other.example (${known})`, `Bergtex (invoices) ${other}`,
      `=?utf-8?q?billing=40bergtex=2Eexample?= ${other}`, `=?utf-8?b?${Buffer.from(known).toString("base64")}?= ${other}`, `=?utf-8?q?Bergtex_=3C?= ${other}`, `=?no-such-set?q?Bergtex?= ${other}`, `billing\uFF20bergtex.example ${other}`, `=?utf-8?q?billing=EF=BC=A0bergtex.example?= ${other}`, "<billing@berg\r\n tex.example>", "<billing\r\n @bergtex.example>", `"Bergtex ${other}`, `"billing"@bergtex.example`, `"${known}"@other.example`,
      `${"x".repeat(2_001)} ${other}`, `${" ".repeat(170)}${known}${" ".repeat(40)}${other}`, `"${"x".repeat(150)}" <${known}>${" ".repeat(60)}${other}`]) expect(of(`From: ${from}`), from.slice(0, 120)).toBe("");
    expect(of(`From: ${known}\r\nFrom: ${known}`), "two From lines").toBe("");
    expect(of("Subject: none"), "no From line").toBe("");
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
    // The supplier is on file and the bill is to its account on file: known, and not as one the company paid.
    expect(knows("billing@bergtex.example")).toBe("on_file");
    setStatus(db, real, "paid", "system");
    expect(knows("billing@bergtex.example")).toBe("paid");
    for (const a of ["ling@bergtex.example", "other@bergtex.example", "billing@bergtex.exam", "%", ""]) expect(knows(a), a).toBeNull();
    // Paid, but the sender was never shown (the invoice held, then cleared by a person): still not known by that address.
    setStatus(db, await file("BTX-2026-77", "ceo@bergtex.example", "fail"), "paid", "system");
    expect(knows("ceo@bergtex.example")).toBeNull();
    // The name beside the address is the sender's to choose, and so is its length: what is kept is the address of the whole line.
    const far = ["BTX-2026-80", `billing2@bergtex.example${"\u2003".repeat(190)}<stranger@bergtex.example>`, "BTX-2026-82", `<billing2@bergtex.example>${" x".repeat(95)} <stranger@bergtex.example>`, "BTX-2026-83", `billing2@bergtex.example${" ".repeat(190)}<stranger@bergtex.example>`];
    for (let i = 0; i < far.length; i += 2) setStatus(db, await file(far[i]!, far[i + 1]!, "pass"), "paid", "system");
    for (const a of ["billing2@bergtex.example", "stranger@bergtex.example"]) expect(knows(a), a).toBeNull();
    const behind = await file("BTX-2026-81", `${"Bergtex ".repeat(30)}<behind@bergtex.example>`, "pass"); setStatus(db, behind, "paid", "system");
    expect(knows("behind@bergtex.example")).toBe("paid");
    // A mail kept before the address was: read from the line as it was kept, unless that may have been cut off.
    const kept = (from: string) => db.prepare("UPDATE ap_documents SET meta_json = json_set(json_remove(meta_json, '$.from_address'), '$.from', ?) WHERE sha256 = (SELECT doc_sha256 FROM ap_invoices WHERE id = ?)").run(from, behind);
    kept("Bergtex <older@bergtex.example>"); expect(knows("older@bergtex.example")).toBe("paid");
    kept(`${"x".repeat(200 - " <older@bergtex.example>".length)} <older@bergtex.example>`); expect(knows("older@bergtex.example")).toBeNull();
    // One that a person turned away, and one whose account is not the supplier's on file: unknown.
    setStatus(db, await file("BTX-2026-78", "old@bergtex.example", "pass"), "rejected", "system");
    expect(knows("old@bergtex.example")).toBeNull();
    // The company uploads the bill itself: the address the supplier prints on it is on file, not yet paid.
    const upload = await ingestDocument(db, { dir, reader, now: () => new Date("2026-11-08T10:00:00Z") }, { bytes: await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-79") + "\nQuestions: invoices@bergtex.example"), filename: "a.pdf", mime: "application/pdf", source: "upload" } as never);
    expect((upload as { kind: string }).kind).toBe("invoice");
    expect(knows("invoices@bergtex.example")).toBe("on_file");
    db.prepare("UPDATE beneficiaries SET iban_sha256 = 'another'").run();
    expect(knows("invoices@bergtex.example")).toBeNull();
  }, 60_000);
});
