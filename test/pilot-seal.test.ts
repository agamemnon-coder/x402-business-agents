// The pilot desk's personal data sealed at rest (worker/src/pilotSeal.ts, 21 Dec 2026): a sample invoice and the optional
// fields never reach the Durable Object's SQLite in the clear; each row has its own key (HKDF from PILOT_SEAL_KEY, or the
// relay token under its own salt); a changed bit, a value moved to another row or column, or a changed SHA-256 is refused,
// never served. Rows stored plain before are sealed by the sweep, and still read.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { PILOT_INVOICE_PATH, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_SUBJECT_PATH } from "../src/business/pilotRequest.js";
import { INVOICE_REFUSED, PilotDesk, UNREADABLE } from "../worker/src/pilotDesk.js";
import { KEY_ID, PilotSealer, SEALED_FILE_MAGIC, SEALED_TEXT_PREFIX, SealRefused, sha256Hex } from "../worker/src/pilotSeal.js";

const BASE = "https://kit11.example.workers.dev";
const SEAL = "s".repeat(16) + "-pilot-seal-key-for-tests-only";
const PHONE = "+31 6 1234 5678", RESIDENCE = "Utrecht", COMMENT = "Our IBAN NL91ABNA0417164300 is on every invoice";
const GOOD = { name: "Ada Jansen", email: "ada@northwind.example", phone: PHONE, residence: RESIDENCE, comments: COMMENT };
const INVOICE_TEXT = "Invoice 2026-031 to Jan de Vries, IBAN NL91ABNA0417164300";
const pdf = () => new TextEncoder().encode(`%PDF-1.7\n${INVOICE_TEXT}\n%%EOF`);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
let ip = 0;
const post = (d: PilotDesk, body: unknown) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++ip % 250}` }, body: JSON.stringify(body) }));
const owner = (d: PilotDesk, path: string, init: RequestInit = {}) => d.fetch(new Request(`${BASE}${path}`, { ...init, headers: { "cf-connecting-ip": "192.0.2.10", authorization: "Bearer relay-token", ...(init.headers as Record<string, string> | undefined) } }));
type Row = { phone?: string; residence?: string; comments?: string; reference: string };
const list = async (d: PilotDesk) => ((await (await owner(d, PILOT_REQUESTS_ADMIN_PATH)).json()) as { requests: Row[] }).requests;

function setup(o: { sealKey?: string; relay?: string } = {}, db = new Database(":memory:")) {
  const logs: Record<string, unknown>[] = [];
  const d = new PilotDesk(sqlOver(db), { adminToken: o.relay ?? "relay-token", log: (l) => logs.push(l), ...(o.sealKey ? { sealKey: o.sealKey } : {}) });
  return { d, db, logs };
}
let person = 0;
async function stored(d: PilotDesk): Promise<string> {
  const res = await post(d, { ...GOOD, email: `ada${++person}@northwind.example`, invoice: { name: "march.pdf", data: b64(pdf()) } });
  expect(res.status).toBe(201);
  return ((await res.json()) as { reference: string }).reference;
}
/** Everything the database holds, as text: no personal value may appear in it. */
const dump = (db: Database.Database) => JSON.stringify(["pilot_files", "pilot_extra"].map((t) => db.prepare(`SELECT * FROM ${t}`).all().map((r) => Object.values(r as Record<string, unknown>).map((v) => (Buffer.isBuffer(v) ? v.toString("latin1") : String(v))))));

describe("the pilot desk seals what it stores", () => {
  it("never writes the sample invoice or the optional fields in the clear, and the owner reads them as sent", async () => {
    const { d, db } = setup({ sealKey: SEAL });
    const ref = await stored(d);
    const at = dump(db);
    for (const plain of [INVOICE_TEXT, "%PDF-", PHONE, RESIDENCE, COMMENT, "NL91ABNA0417164300"]) expect(at).not.toContain(plain);
    const file = db.prepare("SELECT data, sha256 FROM pilot_files WHERE ref = ?").get(ref) as { data: Buffer; sha256: string };
    expect([...file.data.subarray(0, 4)]).toEqual([...SEALED_FILE_MAGIC]);
    expect(file.data[4]).toBe(KEY_ID.seal);
    expect(file.sha256).toBe(await sha256Hex(pdf()));
    const extra = db.prepare("SELECT phone, residence, comments FROM pilot_extra WHERE ref = ?").get(ref) as Record<string, string>;
    for (const v of Object.values(extra)) expect(v.startsWith(SEALED_TEXT_PREFIX)).toBe(true);
    expect((await list(d))[0]).toMatchObject({ reference: ref, phone: PHONE, residence: RESIDENCE, comments: COMMENT });
    const dl = await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`);
    expect(dl.status).toBe(200);
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(pdf());
    const ex = await owner(d, PILOT_SUBJECT_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "export", reference: ref }) });
    expect(((await ex.json()) as { requests: Row[] }).requests[0]).toMatchObject({ phone: PHONE, residence: RESIDENCE, comments: COMMENT });
  });

  it("seals under the relay token, with its own salt, while PILOT_SEAL_KEY is not set or too short", async () => {
    for (const sealKey of [undefined, "short-key"]) {
      const { d, db } = setup(sealKey ? { sealKey } : {});
      const ref = await stored(d);
      const file = db.prepare("SELECT data FROM pilot_files WHERE ref = ?").get(ref) as { data: Buffer };
      expect(file.data[4]).toBe(KEY_ID.relay);
      expect(dump(db)).not.toContain(INVOICE_TEXT);
      expect((await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`)).status).toBe(200);
    }
  });

  it("refuses a sample invoice changed by one bit, moved to another request, or with another SHA-256, and serves none of its bytes", async () => {
    const { d, db, logs } = setup({ sealKey: SEAL });
    const a = await stored(d), b = await stored(d);
    const get = (ref: string) => db.prepare("SELECT data FROM pilot_files WHERE ref = ?").get(ref) as { data: Buffer };
    const refusedFor = async (ref: string) => {
      const res = await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`);
      expect(res.status).toBe(500);
      const body = await res.text();
      expect(JSON.parse(body)).toEqual({ error: INVOICE_REFUSED, code: "integrity" });
      expect(body).not.toContain(INVOICE_TEXT);
    };
    // One bit of the ciphertext.
    const flipped = Buffer.from(get(a).data); flipped[flipped.length - 20]! ^= 1;
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(flipped, a);
    await refusedFor(a);
    // b's sealed file copied onto a: another row's key and authenticated data.
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(get(b).data, a);
    await refusedFor(a);
    // b's SHA-256 changed: the authenticated data no longer holds.
    db.prepare("UPDATE pilot_files SET sha256 = ? WHERE ref = ?").run("0".repeat(64), b);
    await refusedFor(b);
    // A file that is neither sealed nor a PDF.
    db.prepare("UPDATE pilot_files SET data = ? WHERE ref = ?").run(Buffer.from("<html>"), b);
    await refusedFor(b);
    expect(logs.filter((l) => l.event === "pilot_seal_refused")).toHaveLength(4);
    expect(JSON.stringify(logs)).not.toContain("NL91");
  });

  it("shows an optional field whose seal does not hold as unreadable, never its stored bytes, and moved between columns is refused", async () => {
    const { d, db } = setup({ sealKey: SEAL });
    const ref = await stored(d);
    const x = db.prepare("SELECT phone, comments FROM pilot_extra WHERE ref = ?").get(ref) as { phone: string; comments: string };
    db.prepare("UPDATE pilot_extra SET phone = ?, comments = ? WHERE ref = ?").run(x.comments, x.phone, ref);
    const row = (await list(d))[0]!;
    expect(row.phone).toBe(UNREADABLE);
    expect(row.comments).toBe(UNREADABLE);
    expect(row.residence).toBe(RESIDENCE);
    db.prepare("UPDATE pilot_extra SET residence = ? WHERE ref = ?").run(`${SEALED_TEXT_PREFIX}AAAA`, ref);
    expect((await list(d))[0]!.residence).toBe(UNREADABLE);
  });

  it("a value sealed with PILOT_SEAL_KEY opens only with that key; a relay-token value keeps opening after the key is set", async () => {
    const db = new Database(":memory:");
    const before = setup({}, db);
    const old = await stored(before.d);
    const withKey = setup({ sealKey: SEAL }, db);
    const ref = await stored(withKey.d);
    expect((await owner(withKey.d, `${PILOT_INVOICE_PATH}?ref=${old}`)).status).toBe(200);
    expect((await owner(withKey.d, `${PILOT_INVOICE_PATH}?ref=${ref}`)).status).toBe(200);
    // The key gone, or another key: the sealed value is refused, never served plain.
    expect((await owner(setup({}, db).d, `${PILOT_INVOICE_PATH}?ref=${ref}`)).status).toBe(500);
    expect((await owner(setup({ sealKey: `${SEAL}-other` }, db).d, `${PILOT_INVOICE_PATH}?ref=${ref}`)).status).toBe(500);
    expect((await list(setup({ sealKey: `${SEAL}-other` }, db).d)).find((r) => r.reference === ref)?.phone).toBe(UNREADABLE);
  });

  it("seals the rows stored plain before, in place, and they read as before", async () => {
    const { d, db } = setup({ sealKey: SEAL });
    const at = Date.now();
    db.prepare("INSERT INTO pilot_requests (ref, name, company, email, message, at) VALUES (?, ?, '', ?, '', ?)").run("PR-AAAAAAAAA1", "Old", "old@northwind.example", at);
    db.prepare("INSERT INTO pilot_files (ref, name, size, sha256, data, at) VALUES (?, ?, ?, ?, ?, ?)").run("PR-AAAAAAAAA1", "old.pdf", pdf().length, await sha256Hex(pdf()), Buffer.from(pdf()), at);
    db.prepare("INSERT INTO pilot_extra (ref, phone, residence, comments) VALUES (?, ?, ?, ?)").run("PR-AAAAAAAAA1", PHONE, null, COMMENT);
    expect(await d.sealPending()).toEqual({ files: 1, fields: 2 });
    expect(dump(db)).not.toContain(PHONE);
    expect(dump(db)).not.toContain(INVOICE_TEXT);
    expect(await d.sealPending()).toEqual({ files: 0, fields: 0 });
    expect((await list(d))[0]).toMatchObject({ phone: PHONE, comments: COMMENT });
    expect(new Uint8Array(await (await owner(d, `${PILOT_INVOICE_PATH}?ref=PR-AAAAAAAAA1`)).arrayBuffer())).toEqual(pdf());
  });

  it("without any key, the invoice and the optional fields are refused, never stored plain; the request alone still goes", async () => {
    const { d, db } = setup({ relay: "" });
    const res = await post(d, { ...GOOD, email: "nokey@northwind.example", invoice: { name: "march.pdf", data: b64(pdf()) } });
    expect(res.status).toBe(503);
    expect(dump(db)).toBe(JSON.stringify([[], []]));
    expect(db.prepare("SELECT COUNT(*) AS n FROM pilot_requests").get()).toEqual({ n: 0 });
    expect((await post(d, { name: "Ada Jansen", email: "nokey2@northwind.example" })).status).toBe(201);
  });

  it("the sealer refuses without a key, and a sealed text with a changed bit or another row's place", async () => {
    await expect(new PilotSealer({ relay: "" }).sealText("x", { table: "pilot_extra", column: "phone", ref: "PR-AAAAAAAAA1" })).rejects.toThrow(SealRefused);
    const s = new PilotSealer({ relay: "relay-token", seal: SEAL });
    const place = { table: "pilot_extra", column: "phone", ref: "PR-AAAAAAAAA1" } as const;
    const v = (await s.sealText(PHONE, place))!;
    expect(await s.openText(v, place)).toBe(PHONE);
    const bad = v.slice(0, -2) + (v.endsWith("A") ? "B" : "A") + v.slice(-1);
    await expect(s.openText(bad, place)).rejects.toThrow(SealRefused);
    await expect(s.openText(v, { ...place, ref: "PR-AAAAAAAAA2" })).rejects.toThrow(SealRefused);
    // Two seals of one value differ (a random IV each time).
    expect(await s.sealText(PHONE, place)).not.toBe(v);
  });
});
