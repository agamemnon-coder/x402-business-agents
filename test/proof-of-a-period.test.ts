// One file with all proof of a period (cloud/src/proofPeriod.ts): an owner with a fresh passkey gets one zip, built in
// parts; anyone can check it with sha256sum and a few lines of code, without Purser. Refused: every other role, a key, no
// fresh passkey, another company, a second download with the same link, and a file over an audit log that does not verify.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { jcs } from "@metalntwx/metal-pay/mandates";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { AUDIT_GUARDS } from "../src/audit/intact.js";
import { audit } from "../src/audit/log.js";
import { proofOutline } from "../src/audit/proofPeriod.js";
import { verifyManifest } from "../src/crypto/cloudExportManifest.js";
import type { DB } from "../src/db/open.js";
import { verifyDossier } from "../src/dossier/verify.js";
import { unzipStore } from "../src/lib/zip.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant, ledgers: Map<string, DB>, dir: string;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(async () => {
  vi.setSystemTime(new Date("2026-11-08T12:00:00Z"));
  dir = mkdtempSync(join(tmpdir(), "purser-proof-"));
  ledgers = new Map();
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  A = await c.tenant("northwind");
  B = await c.tenant("othercorp");
}, 60_000);
afterEach(() => { useCloudPqSecret(null); c.close(); rmSync(dir, { recursive: true, force: true }); });

type Filed = { id: string; terms_sha256: string; challenge: string };
/** The owner's approval passkey, enrolled; it signs what is filed. */
async function enrol(): Promise<(p: Filed) => Promise<void>> {
  await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } });
  const phone = new FakeAuthenticator();
  const st = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  let counter = 0;
  return async (p) => {
    const s = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
    expect(s.json, JSON.stringify(s.json)).toMatchObject({ status: "approved" });
  };
}
/** Two more invoices of the supplier on file. */
const invoice = (no: string, net: string, vat: string, total: string) => EN.replaceAll("BTX-2026-21", no).replace("1,554.62", net).replace("295.38", vat).replace("1,850.00", total);
const SMALL = invoice("BTX-2026-22", "336.13", "63.87", "400.00"), THIRD = invoice("BTX-2026-23", "1,000.00", "190.00", "1,190.00");
const upload = async (text: string) => c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "b.pdf", mime: "application/pdf", base64: (await pdfOf(text)).toString("base64") } });
const pay = async (invoice: string) => { const r = await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session }); expect(r.json.proposal, JSON.stringify(r.json)).toBeTruthy(); return r.json.proposal as Filed & { status: string }; };
/** One invoice, read, filed and signed by the owner's passkey. */
async function onePayment(): Promise<void> {
  const sign = await enrol();
  await upload(EN);
  await sign(await pay("AP-0001"));
}
const start = async (t: TestTenant, period = "2026-11", body: object = {}) => c.req("POST", "/v1/records/proof", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { period, ...body } });
async function make(t: TestTenant, period = "2026-11", body: object = {}) {
  const s = await start(t, period, body);
  expect(s.status, JSON.stringify(s.json)).toBe(201);
  for (let n = 0; n < 40; n++) {
    const r = await c.req("POST", `/v1/records/proof/${s.json.id as string}/next`, { key: t.session });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    if (r.json.status === "ready") return { id: s.json.id as string, steps: n + 1, ...r.json } as { id: string; steps: number; url: string; files: number; bytes: number; signed: boolean };
  }
  throw new Error("never ready");
}
const get = (url: string) => c.fetch(url, { method: "GET" });
const zipOf = async (url: string) => { const r = await get(url); expect(r.status).toBe(200); expect(r.headers.get("content-type")).toBe("application/zip"); return Buffer.from(await r.arrayBuffer()); };
/** Unpacked to disk, as an auditor would. */
function unpack(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const f of unzipStore(zip)) { expect(f.crcOk, f.path).toBe(true); files.set(f.path, f.content); const to = join(dir, f.path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, f.content); }
  return files;
}
const sums = () => spawnSync("sha256sum", ["-c", "--quiet", "SHA256SUMS.txt"], { cwd: dir, encoding: "utf8" });

describe("the file", () => {
  it("holds the payment with its signature, the rules, the reviews and the log, and is checked without Purser", async () => {
    await onePayment();
    const made = await make(A);
    const files = unpack(await zipOf(made.url));
    expect([...files.keys()].filter((p) => !p.startsWith("payments/")).sort()).toEqual(["HOW-TO-CHECK.txt", "SHA256SUMS.txt", "START-HERE.txt", "access-reviews.json", "audit/log-0001.jsonl", "cloud-events.csv", "held-and-refused.csv", "incidents.json", "monthly/2026-11.json", "payments.csv", "rules.csv"]);
    expect([made.files, made.signed]).toEqual([files.size, false]);
    // Every file is on the list but the list itself, and sha256sum agrees.
    expect(files.get("SHA256SUMS.txt")!.toString("utf8").trim().split("\n").length).toBe(files.size - 1);
    expect(sums().status).toBe(0);
    // An ordinary unzip reads it.
    writeFileSync(join(dir, "x.zip"), await zipOf((await make(A)).url));
    if (spawnSync("unzip", ["-v"]).status === 0) execFileSync("unzip", ["-tq", "x.zip"], { cwd: dir });
    // The payment, with the passkey's signature, checked by the offline verifier.
    const line = files.get("payments.csv")!.toString("utf8").trim().split("\r\n");
    expect(line).toHaveLength(2);
    expect(line[1]).toMatch(/^P-0001,.*Bergtex Textil GmbH,1850\.00,EUR,/);
    const d = JSON.parse(files.get("payments/P-0001/dossier.json")!.toString("utf8"));
    expect(verifyDossier(d).checks.filter((x) => !x.ok && !x.not_tied)).toEqual([]);
    expect(d.approvals[0].passkeys[0].receipt.assertion.signature).toBeTruthy();
    expect(files.get("payments/P-0001/dossier.pdf")!.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // The log, as HOW-TO-CHECK.txt says: SHA-256 of the previous hash and the row's own text in the fixed order.
    const how = files.get("HOW-TO-CHECK.txt")!.toString("utf8");
    expect(how).toContain("prev_hash");
    let prev: string | null = null;
    for (const r of files.get("audit/log-0001.jsonl")!.toString("utf8").trim().split("\n").map((x) => JSON.parse(x) as Record<string, string>)) {
      if (prev !== null) expect(r.prev_hash).toBe(prev);
      expect(createHash("sha256").update(r.prev_hash + jcs({ seq: r.seq as never, ts: r.ts!, actor: r.actor!, event: r.event!, subject: r.subject ?? null, payload: JSON.parse(r.payload_json!) })).digest("hex")).toBe(r.row_hash);
      prev = r.row_hash!;
    }
    const top = files.get("START-HERE.txt")!.toString("utf8");
    expect(top).toContain("hashes, not signed");
    expect(top).toContain("This is not an audit opinion.");
    expect(`${top}${how}`).not.toMatch(/certified|compliant/i);
  }, 90_000);

  it("one changed byte: the check fails and names the file", async () => {
    await onePayment();
    unpack(await zipOf((await make(A)).url));
    const p = join(dir, "payments/P-0001/dossier.json"), b = readFileSync(p);
    b[200] = b[200]! ^ 1;
    writeFileSync(p, b);
    const r = sums();
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain("payments/P-0001/dossier.json: FAILED");
  }, 90_000);

  it("with the cloud's signing key, the list is signed by the company's export key; in Dutch when asked", async () => {
    useCloudPqSecret("proof-test-secret-not-a-real-one-0123456789abcdef0123456789");
    const made = await make(A, "2026-Q4", { lang: "nl" });
    expect(made.signed).toBe(true);
    const files = unpack(await zipOf(made.url));
    const m = JSON.parse(files.get("signature.json")!.toString("utf8"));
    expect(verifyManifest(m)).toMatchObject({ ok: true });
    expect(Object.fromEntries(m.parts.map((x: { path: string; sha256: string }) => [x.path, x.sha256]))["START-HERE.txt"]).toBe(createHash("sha256").update(files.get("START-HERE.txt")!).digest("hex"));
    expect(verifyManifest({ ...m, period: "2026-Q3" }).ok).toBe(false);
    expect(files.get("START-HERE.txt")!.toString("utf8")).toContain("Dit is geen oordeel van een accountant.");
    expect([...files.keys()].filter((p) => p.startsWith("monthly/"))).toEqual(["monthly/2026-10.json", "monthly/2026-11.json"]);
  }, 90_000);

  it("every owner is told who made it, and it is no export that lets the company leave", async () => {
    const made = await make(A);
    await zipOf(made.url);
    expect(await c.env.sql.all("SELECT tenant_id, kind, actor FROM security_events WHERE kind = 'records.proof_made'")).toMatchObject([{ tenant_id: A.id, kind: "records.proof_made" }]);
    expect(await c.env.sql.all("SELECT DISTINCT kind FROM security_log WHERE route = 'POST /v1/records/proof'")).toEqual([{ kind: "data.export" }]);
    expect((await c.env.sql.first<{ downloaded_at: string | null }>("SELECT downloaded_at FROM exports WHERE id = ?", [made.id]))!.downloaded_at).toBeNull();
    // The staged export of the whole company is not held up by it, and does not show it.
    expect((await c.req("GET", `/v1/export/staged/${made.id}`, { key: A.key })).status).toBe(404);
    expect((await c.req("POST", "/v1/export/staged", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).status).toBe(201);
  }, 90_000);
});

describe("what a payment stands on, from the zip alone", () => {
  type Dossier = { terms: { terms: Record<string, unknown>; sha256: string }; approvals: { passkeys: { receipt: { public_key: object; assertion: { authenticatorData: string; clientDataJSON: string; signature: string } } | null }[] }[] };
  const sha = (x: string | Buffer) => createHash("sha256").update(x).digest();
  const b64 = (x: string) => Buffer.from(x, "base64url");
  /** As HOW-TO-CHECK.txt says: the terms as JSON, the keys sorted, no spaces. */
  const plain = (v: unknown): unknown => Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)])) : v;
  const hashOf = (terms: unknown) => sha(JSON.stringify(plain(terms))).toString("hex");
  /** The signature of a dossier over its own terms, by Node's crypto alone. */
  function signed(d: Dossier): boolean {
    const r = d.approvals.flatMap((a) => a.passkeys).find((k) => k.receipt)?.receipt;
    if (!r) return false;
    const client = JSON.parse(b64(r.assertion.clientDataJSON).toString("utf8")) as { challenge: string };
    expect(b64(client.challenge)).toEqual(sha(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(hashOf(d.terms.terms), "hex")])));
    return verify("sha256", Buffer.concat([b64(r.assertion.authenticatorData), sha(b64(r.assertion.clientDataJSON))]), createPublicKey({ key: r.public_key as never, format: "jwk" }), b64(r.assertion.signature));
  }
  const lines = (files: Map<string, Buffer>) => { const [head, ...rows] = files.get("payments.csv")!.toString("utf8").trim().split("\r\n"); return rows.map((r) => Object.fromEntries(head!.split(",").map((h, i) => [h, r.split(",")[i]!]))); };
  const read = (files: Map<string, Buffer>, path: string) => JSON.parse(files.get(path)!.toString("utf8")) as Dossier;

  it("two payments of one batch: the batch's own signature is in the file and names both, also when it was signed before the period", async () => {
    const sign = await enrol();
    await upload(EN); await upload(THIRD);
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ["AP-0001", "AP-0002"] } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const batch = r.json.proposal as Filed;
    await sign(batch);
    const paid = (r.json.planned as { proposal_id: string }[]).map((x) => x.proposal_id);
    const check = (files: Map<string, Buffer>) => {
      expect(sums().status).toBe(0);
      expect(lines(files).map((x) => [x.payment, x.approved_how, x.signature_in])).toEqual(paid.map((id) => [id, "signed with a passkey through a batch", `signed/${batch.id}/dossier.json`]));
      const b = read(files, `signed/${batch.id}/dossier.json`);
      expect([hashOf(b.terms.terms), signed(b)]).toEqual([batch.terms_sha256, true]);
      expect(verifyDossier(b).checks.filter((x) => !x.ok && !x.not_tied)).toEqual([]);
      const listed = b.terms.terms.lines as { proposal_id: string; terms_sha256: string }[];
      for (const id of paid) {
        const d = read(files, `payments/${id}/dossier.json`);
        expect(signed(d)).toBe(false);
        // The offline verifier passes no line on its own: it sends the reader to the batch.
        expect(verifyDossier(d).checks.filter((x) => !x.ok && !x.not_tied)).toMatchObject([{ check: "signatures", detail: expect.stringContaining(batch.id) }]);
        expect(listed.find((l) => l.proposal_id === id)!.terms_sha256).toBe(hashOf(d.terms.terms));
        expect(lines(files).find((l) => l.payment === id)!.terms_sha256).toBe(hashOf(d.terms.terms));
        expect((d as unknown as { signature: object }).signature).toMatchObject({ verifies: true, by: "batch", signed_in: batch.id });
      }
      // One batch, in the file once, though two payments stand on it.
      expect([...files.keys()].filter((p) => p.startsWith("signed/"))).toEqual([`signed/${batch.id}/dossier.json`]);
      const top = files.get("START-HERE.txt")!.toString("utf8"), how = files.get("HOW-TO-CHECK.txt")!.toString("utf8");
      expect(top).toMatch(/2 signed with a passkey through a batch/);
      expect(top).toMatch(/0 signed with a passkey on the payment itself/);
      expect(how).toContain("terms.terms.lines");
    };
    check(unpack(await zipOf((await make(A)).url)));
    // A month later something else happens to both payments: the batch was signed before, and is in that month's file too.
    c.clock.now = new Date("2026-12-02T12:00:00Z"); vi.setSystemTime(c.clock.now);
    A.session = await signIn(c, "northwind", A.ownerPasskey);
    for (const id of paid) audit(ledgers.get(A.id)!, "system", "proposal.looked_at", id, {}, c.clock.now);
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
    const later = unpack(await zipOf((await make(A, "2026-12")).url));
    expect(later.get("audit/log-0001.jsonl")!.toString("utf8")).not.toContain("batch.filed");
    check(later);
  }, 110_000);

  it("a payment by code within the signed limit is no signed payment: each kind in its own words and its own number, in both languages", async () => {
    const sign = await enrol();
    const limit = (await c.req("POST", "/v1/engine/policy/security", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { changes: [{ key: "ap.alone_eur", to: "500.00" }] } })).json.proposal as Filed;
    await sign(limit);
    await upload(SMALL); await upload(EN); await upload(THIRD);
    const alone = await pay("AP-0001");
    expect(alone.status).not.toBe("PENDING_APPROVAL");
    const mine = await pay("AP-0002"), waits = await pay("AP-0003");
    await sign(mine);
    const files = unpack(await zipOf((await make(A)).url));
    const at = (id: string) => { const l = lines(files).find((x) => x.payment === id)!; return [l.approved_how, l.signature_in]; };
    expect(at(alone.id)).toEqual(["by code within the limit a person signed", `signed/${limit.id}/dossier.json`]);
    expect(at(mine.id)).toEqual(["signed with a passkey on the payment itself", `payments/${mine.id}/dossier.json`]);
    expect(at(waits.id)).toEqual(["not approved", ""]);
    // The limit a person signed: its signature checks from the zip, over terms that name the amount.
    const l = read(files, `signed/${limit.id}/dossier.json`);
    expect([signed(l), hashOf(l.terms.terms)]).toEqual([true, limit.terms_sha256]);
    expect(l.terms.terms.changes).toMatchObject([{ key: "ap.alone_eur", to: "500.00" }]);
    expect(signed(read(files, `payments/${mine.id}/dossier.json`))).toBe(true);
    const top = files.get("START-HERE.txt")!.toString("utf8");
    for (const n of ["1 signed with a passkey on the payment itself", "0 signed with a passkey through a batch", "1 by code within the limit a person signed", "1 not approved"]) expect(top).toContain(n);
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
    const nl = unpack(await zipOf((await make(A, "2026-11", { lang: "nl" })).url));
    expect(lines(nl).map((x) => x.approved_how).sort()).toEqual(["door code binnen de limiet die een mens tekende", "getekend met een passkey op de betaling zelf", "niet goedgekeurd"]);
    const boven = nl.get("START-HERE.txt")!.toString("utf8");
    for (const n of ["1 getekend met een passkey op de betaling zelf", "0 getekend met een passkey via een batch", "1 door code binnen de limiet die een mens tekende", "1 niet goedgekeurd"]) expect(boven).toContain(n);
  }, 110_000);

  it("a signature that no longer checks is counted as neither", async () => {
    await onePayment();
    const db = ledgers.get(A.id)!;
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'passkey_assertions'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${t.name}`);
    db.prepare("DELETE FROM passkey_assertions").run();
    const files = unpack(await zipOf((await make(A)).url));
    expect(lines(files).map((x) => [x.approved_how, x.signature_in])).toEqual([["an approval on record that does not check", ""]]);
    const top = files.get("START-HERE.txt")!.toString("utf8");
    expect(top).toContain("0 signed with a passkey on the payment itself");
    expect(top).toContain("1 an approval on record that does not check");
  }, 90_000);
});

describe("the time it may take, and what must be written first", () => {
  const next = async (id: string) => c.req("POST", `/v1/records/proof/${id}/next`, { key: A.session });
  const on = async (min: number) => { c.clock.now = new Date(c.clock.now.getTime() + min * 60_000); A.session = await signIn(c, "northwind", A.ownerPasskey); };

  it("parts that keep coming keep it alive past 15 minutes; one that stands still is given up; a day ends it anyway", async () => {
    await onePayment();
    // Three parts: the log, the payment, the last one. Ten minutes between them: 30 in all.
    const slow = (await start(A)).json.id as string;
    for (const status of ["building", "building", "ready"]) { await on(10); const r = await next(slow); expect([r.status, r.json.status], JSON.stringify(r.json)).toEqual([200, status]); }
    const still = (await start(A)).json.id as string;
    expect((await next(still)).json.status).toBe("building");
    await on(16);
    const r = await next(still);
    expect([r.status, r.json.code]).toEqual([409, "ended"]);
    expect((await c.env.blobs.list(`exports/${A.id}/${still}/`)).length).toBe(0);
    const long = (await start(A)).json.id as string;
    await c.env.sql.run("UPDATE exports SET expires_at = ? WHERE tenant_id = ? AND id = ?", [new Date(c.clock.now.getTime() + 20 * 60_000).toISOString(), A.id, long]);
    await on(10); expect((await next(long)).status).toBe(200);
    await on(11); expect((await next(long)).json.code).toBe("ended");
  }, 90_000);

  it("no link while it cannot be written down that the file was made; asked again, it comes", async () => {
    await c.env.sql.exec("CREATE TRIGGER no_notice BEFORE INSERT ON security_events WHEN NEW.kind = 'records.proof_made' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    const id = (await start(A)).json.id as string;
    let r = await next(id);
    while (r.json.status === "building") r = await next(id);
    expect([r.status, r.json.code, r.json.url]).toEqual([503, "not_told", undefined]);
    expect((await c.env.sql.first<{ status: string }>("SELECT status FROM exports WHERE id = ?", [id]))!.status).toBe("building");
    await c.env.sql.exec("DROP TRIGGER no_notice");
    const ok = await next(id);
    expect([ok.status, ok.json.status], JSON.stringify(ok.json)).toEqual([200, "ready"]);
    const files = unpack(await zipOf(ok.json.url as string));
    expect(files.get("START-HERE.txt")!.toString("utf8")).toContain("in the company's security events, which every owner can read");
    expect(await c.env.sql.all("SELECT actor FROM security_events WHERE kind = 'records.proof_made'")).toHaveLength(1);
  }, 90_000);

  it("a key or a card number typed into a label does not leave in the file", async () => {
    // Made here and valid nowhere: only the form of a key.
    const key = ["sk", "ant", "api03", "x".repeat(40)].join("-"), card = "4111 1111 1111 1111";
    for (const kind of ["key.created", "access_review.signed"]) await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [A.id, `se_${kind}`, c.clock.now.toISOString(), kind, A.owner, JSON.stringify({ label: `bank ${key}`, note: `card ${card}` })]);
    const files = unpack(await zipOf((await make(A)).url)), all = [...files.values()].map((b) => b.toString("utf8")).join("\n");
    expect(all).not.toContain(key);
    expect(all).not.toContain(card);
    expect(files.get("cloud-events.csv")!.toString("utf8")).toContain("[redacted]");
    expect(files.get("access-reviews.json")!.toString("utf8")).toContain("[redacted]");
  }, 90_000);

  it("a period with too many rows is refused on their count", async () => {
    await onePayment();
    const db = ledgers.get(A.id)!, period = { from: "2026-11-01", to: "2026-11-30" };
    expect(proofOutline(db, period, 3)).toMatchObject({ ok: false, rows: expect.any(Number) });
    expect(proofOutline(db, period, 1000).ok).toBe(true);
  }, 90_000);
});

describe("refused", () => {
  it("a clerk, a viewer, the CFO and a key; an owner without a fresh passkey; a period that is none", async () => {
    for (const role of ["clerk", "viewer", "accountant", "cfo"] as const) {
      const p = await addPerson(c, "northwind", A.session, role);
      expect((await c.req("POST", "/v1/records/proof", { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey), body: { period: "2026-11" } })).status, role).toBe(403);
    }
    expect((await c.req("POST", "/v1/records/proof", { key: A.key, body: { period: "2026-11" } })).status).toBe(403);
    expect((await c.req("POST", "/v1/records/proof", { key: A.session, body: { period: "2026-11" } })).json.code).toBe("step_up_required");
    for (const period of ["2026-13", "2026-Q5", "2027", "2026-12", "../x"]) expect((await start(A, period)).status, period).toBe(400);
    expect(await c.env.sql.all("SELECT id FROM exports")).toEqual([]);
  }, 90_000);

  it("another company's file, another owner's work, and a link used twice, changed or too old", async () => {
    const s = await start(A);
    expect((await c.req("POST", `/v1/records/proof/${s.json.id as string}/next`, { key: B.session })).status).toBe(404);
    expect((await c.req("POST", `/v1/records/proof/${s.json.id as string}/next`, { key: A.key })).status).toBe(403);
    const bea = await addPerson(c, "northwind", A.session, "owner", "Bea");
    expect((await c.req("POST", `/v1/records/proof/${s.json.id as string}/next`, { key: bea.session })).status).toBe(404);
    const made = await make(A);
    // Starting another ended the first.
    expect((await c.req("POST", `/v1/records/proof/${s.json.id as string}/next`, { key: A.session })).status).toBe(409);
    expect((await get(made.url.replace(`t=${A.id}`, `t=${B.id}`))).status).toBe(403);
    expect((await get(made.url)).status).toBe(200);
    expect((await get(made.url)).status).toBe(403);
    const late = await make(A);
    c.clock.now = new Date(c.clock.now.getTime() + 16 * 60_000);
    expect((await get(late.url)).status).toBe(403);
  }, 90_000);

  it("an audit log that does not verify: no file, and it says why", async () => {
    await onePayment();
    const db = ledgers.get(A.id)!;
    for (const n of AUDIT_GUARDS) db.exec(`DROP TRIGGER ${n}`);
    db.prepare("UPDATE audit_log SET actor = 'human' WHERE seq = 2").run();
    const r = await start(A);
    expect([r.status, r.json.code]).toEqual([409, "chain_broken"]);
    expect(r.json.error).toMatch(/row 2/);
    expect(await c.env.sql.all("SELECT id FROM exports")).toEqual([]);
  }, 90_000);

  it("a log changed while the file is made: the file is not made", async () => {
    await onePayment();
    const s = await start(A);
    const db = ledgers.get(A.id)!;
    for (const n of AUDIT_GUARDS) db.exec(`DROP TRIGGER ${n}`);
    db.prepare("UPDATE audit_log SET actor = 'human' WHERE seq = 2").run();
    const r = await c.req("POST", `/v1/records/proof/${s.json.id as string}/next`, { key: A.session });
    expect([r.status, r.json.code]).toEqual([409, "chain_broken"]);
    expect((await c.env.blobs.list(`exports/${A.id}/`)).length).toBe(0);
  }, 90_000);
});
