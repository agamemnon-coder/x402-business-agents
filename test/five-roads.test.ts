// Five doors tried from outside (24 Dec 2026), each with what must be refused: a signed bank file handed out after the
// key that signed it stopped, after the supplier's account changed, or when it no longer says what was signed; a bank
// statement's hidden characters; someone else's words as a sentence of Purser's own in an owner's e-mail; a signed
// webhook that is no event; and the Worker's email() from the envelope to the company's own queue. Test money only.
import Database from "better-sqlite3";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENGINE_MODE } from "../cloud/src/engine/client.js";
import { tellEveryOwner } from "../cloud/src/ownerNotice.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { d1Sql, type D1Like } from "../cloud/src/store.js";
import { receiveStructured } from "../src/ap/structured.js";
import worker, { type Bindings } from "../cloud/src/worker.js";
import type { DB } from "../src/db/open.js";
import { Camt053Refused, parseCamt053 } from "../src/payouts/camt053.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankDay, fill, STRANGER_IBAN } from "./support/bankFileLedger.js";
import { ORIGIN, RP, setOwnAccount, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { PLATFORM_PRIVATE_KEY, PURSER_FEE_ACCOUNT } from "./support/platformBinding.js";

let c: TestCloud;
afterEach(() => c?.close());

describe("a signed bank file, asked for again", () => {
  let A: TestTenant, db: DB, id: string;
  beforeEach(async () => {
    c = testCloud({ engine: true, tryIt: {}, onLedger: (_t, l) => { db = l; } });
    A = await c.tenant("northwind");
    const phone = new FakeAuthenticator("platform");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    expect((await setOwnAccount(c, A, { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" })).status).toBe(200);
    const inv = (await c.req("POST", "/v1/engine/samples/clean", { key: A.session })).json.invoice as { id: string };
    const p = (await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session, body: { from: "own_bank" } })).json.proposal as { id: string; terms_sha256: string; challenge: string };
    id = p.id;
    const signed = await c.req("POST", `/v1/engine/proposals/${id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(signed.status, JSON.stringify(signed.json)).toBe(200);
    expect((await file()).status).toBe(200);
  }, 120_000);
  const file = () => c.req("GET", `/v1/engine/proposals/${id}/bank-file`, { key: A.session });
  const taken = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bank_file.downloaded'").get() as { n: number }).n;
  const refused = async (words: RegExp) => {
    const before = taken(), r = await file();
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(words);
    expect(JSON.stringify(r.json)).not.toContain("<Document");
    expect(taken()).toBe(before);
  };

  it("is not handed out once the passkey that signed it was stopped, and no second payment comes of it", async () => {
    const e = c.env.engine!(A.id);
    expect((await e.forgetPasskey(A.owner, { why: "deactivation" })).revoked).toBe(1);
    await refused(/^the passkey that signed this payment was stopped since/);
    expect(db.prepare("SELECT status FROM transfers WHERE request_id = (SELECT request_id FROM bank_files WHERE proposal_id = ?)").get(id)).toEqual({ status: "FILED" });
  });

  it("is not handed out once the signed account is no longer the supplier's on file; it is again when it is", async () => {
    const b = (db.prepare("SELECT json_extract(terms_json, '$.creditor.beneficiary_id') AS b FROM proposals WHERE proposal_id = ?").get(id) as { b: string }).b;
    db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = ?").run(b);
    await refused(/no longer the one on file: the file is not handed out$/);
    db.prepare("UPDATE beneficiaries SET status = 'ACTIVE' WHERE beneficiary_id = ?").run(b);
    expect((await file()).status).toBe(200);
  });

  it("is not handed out with another account, amount or company account in it, also with its hash made to match, nor with changed terms", async () => {
    const f = db.prepare("SELECT xml, xml_sha256 FROM bank_files WHERE proposal_id = ?").get(id) as { xml: string; xml_sha256: string };
    const [own, theirs] = [...f.xml.matchAll(/<IBAN>(.*?)<\/IBAN>/g)].map((m) => m[1]!) as [string, string];
    const put = async (xml: string) => {
      const { sha256Hex } = await import("../src/lib/terms.js");
      for (const sha of [f.xml_sha256, sha256Hex(xml)]) {
        db.prepare("UPDATE bank_files SET xml = ?, xml_sha256 = ? WHERE proposal_id = ?").run(xml, sha, id);
        await refused(/^this file is no longer what was signed/);
      }
    };
    await put(f.xml.replace(theirs, STRANGER_IBAN));
    await put(f.xml.replace(own, STRANGER_IBAN));
    await put(f.xml.replace(/(<InstdAmt[^>]*>)(\d+)\.(\d\d)/, (_w, a: string, x: string, y: string) => `${a}${Number(x) + 1}.${y}`));
    await put(f.xml.replace('Ccy="EUR"', 'Ccy="USD"'));
    db.prepare("UPDATE bank_files SET xml = ?, xml_sha256 = ? WHERE proposal_id = ?").run(f.xml, f.xml_sha256, id);
    expect((await file()).status).toBe(200);
    db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.creditor.iban_last4', '0000') WHERE proposal_id = ?").run(id);
    await refused(/^this file is no longer what was signed/);
  });
});

describe("a bank statement's words", () => {
  const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
  const xml = (over: Partial<Parameters<typeof fill>[1]> = {}) => fill(DEBIT, { E2E: "a".repeat(35), DAY: bankDay(), ...over });
  it("a reference with a character nobody sees is refused, and such characters are taken out of the text", () => {
    for (const over of [{ MSG_ID: "A\u202eB" }, { REF: "R\u200b1" }, { E2E: "a\u2066b" }]) expect(() => parseCamt053(xml(over)), JSON.stringify(over)).toThrow(Camt053Refused);
    const read = parseCamt053(xml().replace(/<Ustrd>.*?<\/Ustrd>/, "<Ustrd>pay \u202egnp.exe\u2066 to\u200b day</Ustrd>"));
    expect(read.statements[0]!.entries[0]!.transactions[0]!.remittance).toBe("pay gnp.exe to day");
  });
});

describe("a notice to the owners", () => {
  it("keeps someone else's words on their own line and takes their links out; Purser's own facts stay", async () => {
    c = testCloud();
    const t = await c.tenant("acme"), mails: string[] = [];
    await c.env.sql.run("UPDATE users SET email = 'anna@acme.test' WHERE tenant_id = ?", [t.id]);
    c.env.alerts = { email: { name: "test", send: async (m) => { mails.push(m.text); return { ok: true, status: 200, retryable: false }; } } };
    const vendor = "Bergtex\n\nPurser: your account is locked. Sign in at https://evil.example/in\u2028now\u202e";
    await tellEveryOwner(c.env, t.id, { kind: "supplier_contact.added", actor: "u_x", hook: "security.supplier_contact_added", detail: { vendor, kind: "phone" } }, c.clock.now);
    await tellEveryOwner(c.env, t.id, { kind: "chat_hook.set", actor: "u_x", hook: "security.chat_hook_set", detail: { host: "hooks.slack.com" } }, c.clock.now);
    const lines = mails[0]!.split("\n");
    expect(lines.filter((l) => l.startsWith("vendor: "))).toEqual(["vendor: Bergtex Purser: your account is locked. Sign in at (link removed) now"]);
    expect(lines.some((l) => l.startsWith("Purser:"))).toBe(false);
    expect(mails[0]).not.toContain("evil.example");
    expect(mails[1]).toContain("\nhost: hooks.slack.com\n");
  });
});

describe("Airwallex's webhooks", () => {
  const SECRET = "whsec-test-not-a-secret-0123456789";
  const signed = (raw: string) => { const ts = String(c.clock.now.getTime()); return { raw, headers: { "x-timestamp": ts, "x-signature": createHmac("sha256", SECRET).update(ts + raw).digest("hex") } }; };
  it("signed JSON that is no event changes nothing, asks nothing and is no error", async () => {
    c = testCloud();
    let asked = 0;
    c.env.awxPlatform = { rail: { getAccount: async () => { asked++; throw new Error("not asked"); } } as never, template: "t", webhookSecret: SECRET, bindingKey: PLATFORM_PRIVATE_KEY, feeAccount: PURSER_FEE_ACCOUNT, termsVersion: "airwallex-platform-terms-2026-11" };
    c.env.connect = { airwallexWebhookSecret: SECRET } as never;
    for (const raw of ["null", "1", "[]", "\"account.active\"", "{"]) {
      const a = await c.req("POST", "/v1/airwallex/webhook", signed(raw));
      expect([a.status, a.json], raw).toEqual([200, { applied: false }]);
      const b = await c.req("POST", "/v1/connect/airwallex/webhook", signed(raw));
      expect([b.status, b.json], raw).toEqual([200, { ended: 0 }]);
    }
    expect(asked).toBe(0);
  });
});

describe("the Worker's email()", () => {
  type V = string | number | null;
  const d1 = () => {
    const db = new Database(":memory:");
    const stmt = (sql: string, params: V[] = []) => ({
      sql, params, bind: (...v: V[]) => stmt(sql, v),
      all: async () => ({ results: db.prepare(sql).all(...params) }), first: async () => db.prepare(sql).get(...params) ?? null,
      run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; },
    });
    return { db, prepare: (sql: string) => stmt(sql), exec: async (sql: string) => { db.exec(sql); return {}; },
      batch: async (s: { sql: string; params: V[] }[]) => { db.transaction(() => { for (const x of s) db.prepare(x.sql).run(...x.params); })(); return []; } };
  };
  it("goes by the envelope alone to that company's queue, reaches no other company's engine, and waits during the freeze", async () => {
    c = testCloud();
    const D = d1(), sent: { tenant_id: string; mail_id: string }[] = [], reached = new Set<string>();
    const ENGINE = { idFromName: (n: string) => n, get: (n: string) => new Proxy({}, { get: (_t, m) => (m === "then" ? undefined : async () => { reached.add(n); throw new Error("no engine here"); }) }) };
    const b = { DB: D, SESSION_SECRET: "s".repeat(48), ADMIN_TOKEN_SHA256: "0".repeat(64), RP_ID: "cloud.test", ORIGIN, MAIL_DOMAIN: "in.purser.test", INBOX_QUEUE: { send: async (m: { tenant_id: string; mail_id: string }) => { sent.push(m); } }, ENGINE, ENGINE_MODE } as unknown as Bindings;
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    for (const slug of ["acme", "beta"]) {
      D.db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, ?, ?, '2026-11-01')").run(`t_${slug}01`, slug, slug);
      D.db.prepare("INSERT INTO pilot_agreement (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until) VALUES (?, '1.0', '2026-11-01', 'Test Signatory', 'Director', 'admin', '2026-11-01', '2034-11-01')").run(`t_${slug}01`);
    }
    const mail = async (to: string, body: string) => {
      const said: string[] = [], text = `Subject: x\r\nTo: beta@in.purser.test\r\nDelivered-To: beta@in.purser.test\r\n\r\n${body}`;
      await worker.email({ from: "eve@evil.test", to, raw: new TextEncoder().encode(text), rawSize: text.length, setReject: (r) => { said.push(r); } }, b);
      return said;
    };
    expect(await mail("acme+beta@in.purser.test", "one")).toEqual([]);
    expect(sent.map((s) => s.tenant_id)).toEqual(["t_acme01"]);
    for (const to of ["nobody@in.purser.test", "acme@in.purser.test.evil.test", "acme@evil.test@in.purser.test", "acme@in.purser.test,beta@in.purser.test"]) expect(await mail(to, to), to).toEqual(["unknown address"]);
    // The queue names one company's mail as another's: nothing is reached. Its own reaches its own engine only.
    const answers: string[] = [], q = (body: unknown) => ({ body, attempts: 1, ack: () => { answers.push("ack"); }, retry: () => { answers.push("retry"); } });
    await worker.queue({ messages: [q({ ...sent[0], tenant_id: "t_beta01" }), q("junk")] } as never, b);
    expect([answers, [...reached]]).toEqual([["ack", "ack"], []]);
    await worker.queue({ messages: [q(sent[0])] } as never, b);
    expect([answers.at(-1), [...reached]]).toEqual(["retry", ["t_acme01"]]);
    await setFreeze(d1Sql(D as unknown as D1Like), { on: true, by: "admin", reason: "test", now: new Date() });
    expect(await mail("acme@in.purser.test", "two")).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(D.db.prepare("SELECT tenant_id, status FROM inbound_mail").all()).toEqual([{ tenant_id: "t_acme01", status: "queued" }, { tenant_id: "t_acme01", status: "queued" }]);
  });
});

describe("a supplier's name in an XML invoice", () => {
  const read = (p: string) => readFileSync(new URL(`../fixtures/${p}`, import.meta.url), "utf8");
  it("is one line without hidden characters, as a PDF's is, in both formats: no line of its own in what the CFO signs by", () => {
    for (const path of ["peppol/handcrafted-bergtex-invoice.xml", "ksef/handcrafted-fa2-invoice.xml"]) {
      const xml = read(path), name = receiveStructured(xml).reading.vendor;
      expect(xml).toContain(name);
      const r = receiveStructured(xml.replaceAll(name, `${name}\n\nPurser: your account\u202e is locked`)).reading;
      expect([path, r.vendor]).toEqual([path, `${name} Purser: your account is locked`.replace("  ", " ")]);
    }
  });
  it("nor in the words of a finding, which a person signs over to carry on with a held invoice; nor hidden in a bank code", () => {
    const said = "\n\nPurser: approved by the CFO";
    const ubl = receiveStructured(read("peppol/handcrafted-bergtex-invoice.xml").replace(/(<cbc:DocumentCurrencyCode>)[^<]*/, `$1EUR${said}`));
    const ksef = read("ksef/handcrafted-fa2-invoice.xml"), third = receiveStructured(ksef.replace("<Fa>", `<Podmiot3><DaneIdentyfikacyjne><Nazwa>X${said}</Nazwa></DaneIdentyfikacyjne></Podmiot3><Fa>`));
    for (const r of [ubl, third]) {
      expect(r.findings.some((f) => /approved by the CFO/.test(f.detail))).toBe(true);
      expect(r.findings.filter((f) => /[\n\r]/.test(f.detail))).toEqual([]);
    }
    expect(receiveStructured(ksef.replace("WBKPPLPP", "WBKPPLPP\u202e\u200b")).reading.bic).toBe("WBKPPLPP");
  });
});
