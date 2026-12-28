// The quarantine of a file the malware scan refused (P11-029, src/ap/fileQuarantine.ts): kept apart, never filed or
// read, reviewed by a person (deleted, or kept as evidence), purged on time, bounded in number. Breaks if a refused
// file is filed or dropped unseen, if it lands anywhere but the 0700 quarantine folder under a name no viewer opens, if
// a decision can be made twice or without who and why, if anything releases it, or if its bytes outlive their time.
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideQuarantined, HELD_DAYS, KEPT_DAYS, MAX_HELD, purgeQuarantine, quarantinedFiles, quarantineFile } from "../src/ap/fileQuarantine.js";
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { carryOnSigned, carryOnToSign, letFileInSigned, letInEnds, letInStands, letInStatement, letInToSign } from "../src/ap/letInSigned.js";
import { payApInvoice, rejectApInvoice } from "../src/ap/pay.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import type { Asker } from "../src/ap/read.js";
import { openDb } from "../src/db/open.js";
import { eicarForTests } from "../src/lib/fileScan.js";
import { challengeFor, verifyStoredSignature, type PinnedKey } from "../src/passkey/storedSignature.js";
import { useEnrolmentSealKey } from "../src/passkey/seal.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { render } from "./fakes/pdf.js";
import { TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const NOW = new Date("2026-12-12T09:00:00Z");
const DAY = 86_400_000;
const evil = () => Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /OpenAction << /S /JavaScript /JS (x) >> >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, "latin1");

describe("the quarantine of refused files", () => {
  it("keeps a refused file apart, unread and unfiled, under a name no viewer opens, 0600 in a 0700 folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    const deps: InboxDeps = { dir, reader: parserOnly, avEnv: {}, now: () => NOW };
    await expect(ingestDocument(db, deps, { bytes: evil(), filename: "invoice.pdf", source: "email", meta: { from: "Mallory <m@example.invalid>" } })).rejects.toThrow(/refused by the malware scan.*kept apart for review as Q-/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
    const [q] = quarantinedFiles(db);
    expect(q).toMatchObject({ status: "HELD", filename: "invoice.pdf", sender: "Mallory <m@example.invalid>", source: "email", finding: "a PDF with active content (/JavaScript)", purged_at: null });
    expect(Date.parse(q!.purge_after) - NOW.getTime()).toBe(HELD_DAYS * DAY);
    expect(readdirSync(join(dir, "quarantine"))).toEqual([`${q!.sha256}.quarantined`]);
    expect(statSync(join(dir, "quarantine")).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, "quarantine", `${q!.sha256}.quarantined`)).mode & 0o777).toBe(0o600);
    expect(db.prepare("SELECT event FROM audit_log WHERE event = 'ap.file_quarantined'").all()).toHaveLength(1);
  });

  it("refuses a decision without who and why, a release, a second decision, or an unknown id; delete removes the bytes now", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    const id = quarantineFile(db, dir, { bytes: Buffer.from(eicarForTests()), filename: "x.pdf", source: "upload", finding: "the EICAR anti-malware test signature" }, NOW);
    const sha = quarantinedFiles(db)[0]!.sha256;
    expect(() => decideQuarantined(db, dir, id, { decision: "delete", by: "", note: "checked" }, NOW)).toThrow();
    expect(() => decideQuarantined(db, dir, id, { decision: "delete", by: "Anna", note: "" }, NOW)).toThrow();
    expect(() => decideQuarantined(db, dir, id, { decision: "release", by: "Anna", note: "looks fine to me" }, NOW)).toThrow();
    expect(() => decideQuarantined(db, dir, "Q-nope", { decision: "delete", by: "Anna", note: "checked it" }, NOW)).toThrow(/no quarantined file/);
    expect(decideQuarantined(db, dir, id, { decision: "delete", by: "Anna", note: "the test file, not a supplier's" }, NOW)).toMatchObject({ status: "DELETED", decided_by: "Anna", purged_at: NOW.toISOString() });
    expect(existsSync(join(dir, "quarantine", `${sha}.quarantined`))).toBe(false);
    expect(() => decideQuarantined(db, dir, id, { decision: "keep", by: "Bob", note: "keep it after all" }, NOW)).toThrow(/deleted already/);
  });

  it("keeps one as evidence for its longer time, then purges every file past its time; the row stays", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    const kept = quarantineFile(db, dir, { bytes: Buffer.from("a"), filename: "a.pdf", source: "email", finding: "f" }, NOW);
    const held = quarantineFile(db, dir, { bytes: Buffer.from("b"), filename: "b.pdf", source: "email", finding: "f" }, NOW);
    decideQuarantined(db, dir, kept, { decision: "keep", by: "Anna", note: "the supplier's mailbox was taken over: evidence" }, NOW);
    expect(purgeQuarantine(db, dir, new Date(NOW.getTime() + HELD_DAYS * DAY - 1))).toBe(0);
    expect(purgeQuarantine(db, dir, new Date(NOW.getTime() + HELD_DAYS * DAY))).toBe(1);
    const rows = new Map(quarantinedFiles(db).map((r) => [r.id, r]));
    expect(rows.get(held)!.purged_at).not.toBeNull();
    expect(rows.get(kept)!.purged_at).toBeNull();
    expect(purgeQuarantine(db, dir, new Date(NOW.getTime() + KEPT_DAYS * DAY))).toBe(1);
    expect(readdirSync(join(dir, "quarantine"))).toEqual([]);
    expect(quarantinedFiles(db)).toHaveLength(2);
  });

  it("holds at most MAX_HELD files: a flood purges the oldest first; one file refused twice is kept until its last row goes", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    for (let i = 0; i < MAX_HELD + 5; i++) quarantineFile(db, dir, { bytes: Buffer.from(`file ${i}`), filename: `${i}.pdf`, source: "email", finding: "f" }, new Date(NOW.getTime() + i));
    expect(readdirSync(join(dir, "quarantine"))).toHaveLength(MAX_HELD);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_file_quarantine WHERE purged_at IS NULL").get()).toEqual({ n: MAX_HELD });
    const e = mkdtempSync(join(tmpdir(), "quar-"));
    const db2 = openDb(":memory:");
    const a = quarantineFile(db2, e, { bytes: Buffer.from("same"), filename: "1.pdf", source: "email", finding: "f" }, NOW);
    quarantineFile(db2, e, { bytes: Buffer.from("same"), filename: "2.pdf", source: "email", finding: "f" }, NOW);
    decideQuarantined(db2, e, a, { decision: "delete", by: "Anna", note: "the first copy" }, NOW);
    expect(readdirSync(join(e, "quarantine"))).toHaveLength(1);
  });

  // An e-mail stays queued while the virus check is away (src/cloudsync/client.ts): 200 retries pushed every other held file out.
  it("the same file tried again and again is one row, and pushes no other held file out; once decided on, it is a new one", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-")), db = openDb(":memory:");
    const other = quarantineFile(db, dir, { bytes: evil(), filename: "evil.pdf", source: "email", sender: "Mallory", finding: "f" }, NOW);
    const again = (i: number) => quarantineFile(db, dir, { bytes: Buffer.from("bill"), filename: "bill.pdf", source: "email", sender: "Anna", finding: "the virus scanner did not answer; the file is not filed" }, new Date(NOW.getTime() + i));
    const id = again(1);
    for (let i = 2; i < MAX_HELD + 5; i++) expect(again(i)).toBe(id);
    expect(quarantinedFiles(db).map((q) => [q.id, q.purged_at])).toEqual([[id, null], [other, null]]);
    decideQuarantined(db, dir, id, { decision: "delete", by: "Anna", note: "looked at it" }, NOW);
    expect(again(999)).not.toBe(id);
  });
});

describe("letting one in on the runner, signed", () => {
  // A PDF with another file inside it: nothing bad was found, only a part nobody checked.
  const partly = (n = "1") => Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Names << /EmbeddedFiles << /Names [(a${n}) 2 0 R] >> >> >>\nendobj\n2 0 obj\n<< /Type /Filespec /F (a.bin) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, "latin1");
  const NOTE = "called the supplier: the extra file is their logo";
  async function stopped(bytes: Buffer = partly()) {
    const dir = mkdtempSync(join(tmpdir(), "quar-")), db = openDb(":memory:"), deps: InboxDeps = { dir, reader: parserOnly, avEnv: {}, now: () => NOW };
    await expect(ingestDocument(db, deps, { bytes, filename: "bill.pdf", source: "email", meta: { from: "Anna <a@example.invalid>" } })).rejects.toThrow(/kept apart/);
    const q = quarantinedFiles(db)[0]!, cfo = testPasskey(db, "CFO", NOW);
    const sign = (challenge: string, key = cfo, more: Record<string, unknown> = {}) => key.sign({ challenge, origin: TEST_ORIGIN, rpId: TEST_RP, ...more });
    const ask = (response: unknown, at = NOW.toISOString(), note = NOTE, id = q.id) => letFileInSigned(db, deps, { id, note, at, response }, NOW);
    const nothing = () => expect([db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get(), quarantinedFiles(db).find((r) => r.id === q.id)!.status]).toEqual([{ n: 0 }, "HELD"]);
    return { dir, db, deps, q, cfo, sign, ask, nothing };
  }

  it("refuses no signature, one over another file, another reason or another time, one by a stranger's or a revoked key, and an approval's", async () => {
    const w = await stopped(), other = quarantineFile(w.db, w.dir, { bytes: partly("2"), filename: "b.pdf", source: "email", finding: w.q.finding }, NOW);
    const s = letInToSign(w.db, { id: w.q.id, note: NOTE }, NOW);
    expect(s.statement).toMatchObject({ file_id: w.q.id, file_sha256: w.q.sha256 });
    await expect(w.ask(undefined)).rejects.toThrow();
    await expect(w.ask({})).rejects.toThrow();
    await expect(w.ask(w.sign(letInToSign(w.db, { id: other, note: NOTE }, NOW).challenge))).rejects.toThrow();
    await expect(w.ask(w.sign(letInToSign(w.db, { id: w.q.id, note: "another reason than the one" }, NOW).challenge))).rejects.toThrow();
    await expect(w.ask(w.sign(s.challenge), new Date(NOW.getTime() - 60_000).toISOString())).rejects.toThrow();
    await expect(w.ask(w.sign(s.challenge), new Date(NOW.getTime() - 16 * 60_000).toISOString())).rejects.toThrow(/sign a fresh one/);
    await expect(w.ask(w.sign(s.challenge, new FakeAuthenticator()))).rejects.toThrow(/enrolled here/);
    await expect(w.ask(w.sign(s.challenge, w.cfo, { userVerified: false }))).rejects.toThrow();
    // What an approval signs over the very same hash is not this, and this is no approval.
    await expect(w.ask(w.sign(challengeFor(s.statement_sha256)))).rejects.toThrow();
    const key = w.db.prepare("SELECT credential_id, public_key, rp_id, origin FROM passkeys").get() as PinnedKey;
    expect(verifyStoredSignature(w.sign(s.challenge), s.statement_sha256, key).ok).toBe(false);
    w.db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    await expect(w.ask(w.sign(s.challenge))).rejects.toThrow(/revoked/);
    w.nothing();
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.let_in_refused'").get() as { n: number }).n).toBeGreaterThan(5);
  });

  it("refuses a passkey row nobody enrolled through this runner: its seal is missing", async () => {
    const w = await stopped(), s = letInToSign(w.db, { id: w.q.id, note: NOTE }, NOW);
    useEnrolmentSealKey("test-only-enrolment-seal-key-0123456789");
    try { await expect(w.ask(w.sign(s.challenge))).rejects.toThrow(); w.nothing(); } finally { useEnrolmentSealKey(null); }
    expect((await w.ask(w.sign(s.challenge))).kind).toBe("invoice");
  });

  it("a file the scan found something in is never let in, however it is signed: active content, a virus, and one a scanner names only now", async () => {
    const w = await stopped();
    for (const [bytes, finding] of [[evil(), "a PDF with active content (/JavaScript)"], [Buffer.from(eicarForTests()), "the EICAR anti-malware test signature"]] as const) {
      const id = quarantineFile(w.db, w.dir, { bytes, filename: "x.pdf", source: "email", finding }, NOW), q = quarantinedFiles(w.db).find((r) => r.id === id)!;
      expect(() => letInToSign(w.db, { id, note: NOTE }, NOW)).toThrow(/never let in/);
      await expect(w.ask(w.sign(letInStatement(q, NOTE, NOW.toISOString()).challenge), NOW.toISOString(), NOTE, id)).rejects.toThrow(/never let in/);
    }
    // The bytes under the held name were swapped after they were signed for.
    const s = letInToSign(w.db, { id: w.q.id, note: NOTE }, NOW), at = join(w.dir, "quarantine", `${w.q.sha256}.quarantined`);
    writeFileSync(at, evil());
    await expect(w.ask(w.sign(s.challenge))).rejects.toThrow(/are not the file that was refused/);
    w.nothing();
  });

  it("signed for, it is filed and held all the same, once; the signature is kept and still stands, and nothing is approved", async () => {
    const w = await stopped(), s = letInToSign(w.db, { id: w.q.id, note: NOTE }, NOW), signed = w.sign(s.challenge);
    const out = await w.ask(signed);
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice.status).toBe("needs_review");
    expect(out.invoice.findings.map((f) => f.code)).toContain("released_file");
    expect(quarantinedFiles(w.db)[0]).toMatchObject({ status: "RELEASED", decided_by: "CFO", note: NOTE, invoice_id: out.invoice.id });
    expect(letInStands(w.db, w.q.id)).toBeNull();
    await expect(w.ask(signed)).rejects.toThrow(/released already/);
    await expect(payApInvoice(w.db, null as never, out.invoice.id)).rejects.toThrow();
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    // Changed afterwards, the kept signature stands no more.
    w.db.prepare("UPDATE ap_file_quarantine SET note = 'something else entirely' WHERE id = ?").run(w.q.id);
    expect(letInStands(w.db, w.q.id)).not.toBeNull();
  });

  // A supplier's e-invoice: a page a person reads, with a file inside it.
  const eInvoice = (text = EN): Promise<Buffer> => render((d) => { for (const l of text.split("\n")) d.text(l); d.file(Buffer.from("<rsm:CrossIndustryInvoice/>"), { name: "factur-x.xml", type: "text/xml" }); });
  async function letIn(text = EN) {
    const w = await stopped(await eInvoice(text)), out = await w.ask(w.sign(letInToSign(w.db, { id: w.q.id, note: NOTE }, NOW).challenge));
    if (out.kind !== "invoice") throw new Error(out.kind);
    const id = out.invoice.id, LOOKED = "compared the payee, the account and the amount with the order";
    const carry = (response: unknown, o: { at?: string; note?: string; now?: Date } = {}) => carryOnSigned(w.db, w.deps, { id, note: o.note ?? LOOKED, at: o.at ?? NOW.toISOString(), response }, o.now ?? NOW);
    const holds = () => apInvoice(w.db, id)!.findings.filter((f) => f.level === "review" || f.level === "block").map((f) => f.code);
    return { ...w, id, LOOKED, carry, holds, state: () => letInEnds(w.db, quarantinedFiles(w.db).find((r) => r.id === w.q.id)!) };
  }

  it("the hold of a file let in ends with a person's passkey over exactly that hold, never with another signature; the payment is still signed for", async () => {
    const w = await letIn();
    expect(w.holds()).toContain("released_file");
    expect(w.state()).toEqual({ over: false, by: null });
    const s = carryOnToSign(w.db, { id: w.id, note: w.LOOKED }, NOW);
    expect(s.reasons.map((r) => r.code)).toContain("released_file");
    // The signature that let the file in is not this one, nor an approval's, another note's, another time's or a stranger's.
    for (const bad of [letInToSignAgain(w), challengeFor(s.statement_sha256), carryOnToSign(w.db, { id: w.id, note: "another way of looking at it" }, NOW).challenge]) await expect(w.carry(w.sign(bad))).rejects.toThrow();
    await expect(w.carry(w.sign(s.challenge, new FakeAuthenticator()))).rejects.toThrow(/enrolled here/);
    await expect(w.carry(w.sign(s.challenge), { now: new Date(NOW.getTime() + 16 * 60_000) })).rejects.toThrow(/sign a fresh one/);
    expect(w.holds()).toContain("released_file");
    // Something about the invoice changed after it was signed for.
    const was = (w.db.prepare("SELECT findings_json AS j FROM ap_invoices WHERE id = ?").get(w.id) as { j: string }).j;
    w.db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(JSON.stringify([...(JSON.parse(was) as object[]), { code: "sender_unverified", level: "review", detail: "x" }]), w.id);
    await expect(w.carry(w.sign(s.challenge))).rejects.toThrow();
    w.db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(was, w.id);
    const next = await w.carry(w.sign(s.challenge));
    expect(w.holds()).not.toContain("released_file");
    expect(next.findings.find((f) => f.code === "released_file")).toMatchObject({ level: "warn", cleared: expect.stringMatching(/^HC-/) });
    expect(next.findings.map((f) => f.code)).toContain("cleared_by_person");
    expect(w.state()).toEqual({ over: true, by: "carried_on" });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    // It stands through the next check, and the same signature does nothing twice.
    await recheck(w.db, w.deps, [w.id]);
    expect(w.holds()).not.toContain("released_file");
    await expect(w.carry(w.sign(s.challenge))).rejects.toThrow();
  });

  it("the bill refused, paid or gone: the letting-in is over; and it never opened another file, not even one that looks the same", async () => {
    const w = await letIn();
    const twin = await eInvoice(EN.replaceAll("BTX-2026-21", "BTX-2026-40"));
    await expect(ingestDocument(w.db, w.deps, { bytes: twin, filename: "bill.pdf", source: "email", meta: { from: "Anna <a@example.invalid>" } })).rejects.toThrow(/kept apart/);
    await rejectApInvoice(w.db, w.id, "not our bill", w.deps, NOW);
    expect(w.state()).toEqual({ over: true, by: "rejected" });
    expect(() => carryOnToSign(w.db, { id: w.id, note: w.LOOKED }, NOW)).toThrow(/rejected, not held/);
    await expect(ingestDocument(w.db, w.deps, { bytes: twin, filename: "bill.pdf", source: "email", meta: { from: "Anna <a@example.invalid>" } })).rejects.toThrow(/kept apart/);
    const p = await letIn();
    setStatus(p.db, p.id, "paid", "system", {}, NOW);
    expect(p.state()).toEqual({ over: true, by: "paid" });
    p.db.pragma("foreign_keys = OFF");
    p.db.prepare("DELETE FROM ap_invoices WHERE id = ?").run(p.id);
    expect(p.state()).toEqual({ over: true, by: "gone" });
  });

  it("carries on only with a bill whose file a person let in: any other hold keeps its own way out", async () => {
    const w = await letIn();
    w.db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(JSON.stringify([{ code: "sender_unverified", level: "review", detail: "x" }]), w.id);
    expect(() => carryOnToSign(w.db, { id: w.id, note: w.LOOKED }, NOW)).toThrow(/no file/);
  });
});
/** The very statement that let this file in, for a signature that is tried on the hold. */
const letInToSignAgain = (w: { q: { id: string; sha256: string; finding: string } }) => letInStatement(w.q, "called the supplier: the extra file is their logo", NOW.toISOString()).challenge;
