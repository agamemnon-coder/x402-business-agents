// The files the malware scan refused, for a person to look at in Purser Cloud (P11-029; src/ap/fileQuarantine.ts, the
// routes /v1/engine/stopped-files, cloud/src/consoleStopped.ts). Refusals first: a virus or a file that does things by
// itself is never let in by anybody; a key, an agent, the AP clerk and another company let nothing in; a file let in is
// always held, on every later check too, and pays nothing by itself. Breaks if any of that stops being so, if the bytes
// of a deleted or expired file stay, or if the mail's own reasons to hold an invoice are lost on the way. Test money.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { STOPPED_JS, STOPPED_LINE_JS, STOPPED_LINE_WORDS, STOPPED_NL, STOPPED_WORDS } from "../cloud/src/consoleStopped.js";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { decideQuarantined, HELD_DAYS, MAX_HELD_BYTES, mayRelease, purgeQuarantine, quarantinedFiles, quarantineFile, toRelease } from "../src/ap/fileQuarantine.js";
import { recheck } from "../src/ap/inbox.js";
import { DocUnopenable } from "../src/db/ledgerSeal.js";
import type { DB } from "../src/db/open.js";
import { openDb } from "../src/db/open.js";
import { FILE_REFUSED } from "../src/lib/fileRefusal.js";
import { eicarForTests } from "../src/lib/fileScan.js";
import { CLEARABLE_HOLDS } from "../src/lib/holdClear.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, render } from "./fakes/pdf.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-25T09:00:00Z"), DAY = 86_400_000;
const INSIDE = "a PDF with a file attached inside it (an e-invoice such as Factur-X): send the PDF without the attachment, or the XML on its own";
/** A supplier's e-invoice: the page a person reads, with a file inside it. */
const facturX = (text = EN): Promise<Buffer> => render((d) => { for (const l of text.split("\n")) d.text(l); d.file(Buffer.from("<rsm:CrossIndustryInvoice/>"), { name: "factur-x.xml", type: "text/xml" }); });
const script = () => Buffer.from("%PDF-1.7\n1 0 obj\n<< /OpenAction << /S /JavaScript /JS (x) >> >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const WHY = "I called the supplier on the number we have";

describe("the quarantine over a ledger's own document store", () => {
  const world = () => {
    const kept = new Map<string, Buffer>(), db = openDb(":memory:");
    const docs: DocStore = { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => { const b = kept.get(p); if (!b) throw new Error("gone"); return b; }, drop: (p) => { kept.delete(p); } };
    useDocStore(db, docs);
    return { kept, db };
  };
  const hold = (db: DB, bytes: string | Buffer, finding: string, now = NOW) => quarantineFile(db, "/no-folder", { bytes: Buffer.from(bytes), filename: "a.pdf", source: "email", finding }, now);

  it("refuses to let in: a script, a virus, two files at once, what an agent asks, a note of nothing, one decided or past its time", () => {
    const { db, kept } = world();
    for (const f of ["a PDF with active content (/JavaScript)", "the EICAR anti-malware test signature", "an image that also carries a PDF", "the virus scanner found Win.Test"]) {
      const id = hold(db, f, f);
      expect(mayRelease(quarantinedFiles(db).find((q) => q.id === id)!), f).toBe(false);
      expect(() => toRelease(db, "/no-folder", id, { by: "Anna", note: WHY, actor: "human" }, NOW), f).toThrow(/never let in/);
    }
    const id = hold(db, "factur-x", INSIDE);
    expect(() => toRelease(db, "/no-folder", id, { by: "Agent", note: WHY, actor: "agent" }, NOW)).toThrow();
    expect(() => toRelease(db, "/no-folder", id, { by: "Anna", note: "ok", actor: "human" }, NOW)).toThrow();
    expect(() => toRelease(db, "/no-folder", "Q-nope", { by: "Anna", note: WHY, actor: "human" }, NOW)).toThrow(/no quarantined file/);
    expect(toRelease(db, "/no-folder", id, { by: "Anna", note: WHY, actor: "human" }, NOW).bytes.toString()).toBe("factur-x");
    // Bytes that are not the refused file's are never let in.
    const at = [...kept].find(([, b]) => b.toString() === "factur-x")![0];
    kept.set(at, Buffer.from("another file"));
    expect(() => toRelease(db, "/no-folder", id, { by: "Anna", note: WHY, actor: "human" }, NOW)).toThrow(/not the file that was refused/);
    expect(() => toRelease(db, "/no-folder", id, { by: "Anna", note: WHY, actor: "human" }, new Date(NOW.getTime() + HELD_DAYS * DAY))).toThrow(/gone/);
    expect(kept.size).toBe(0);
  });

  it("is bounded in bytes, and what a purge removes is the quarantine's own, never a filed document's", () => {
    const { db, kept } = world();
    const third = Buffer.alloc(Math.floor(MAX_HELD_BYTES / 3) + 1, 1);
    for (let i = 0; i < 3; i++) { third[0] = i; hold(db, third, INSIDE, new Date(NOW.getTime() + i)); }
    expect(kept.size).toBe(2);
    expect(quarantinedFiles(db).filter((q) => q.purged_at)).toHaveLength(1);
    const w = world(), id = hold(w.db, "same", INSIDE), sha = quarantinedFiles(w.db).find((q) => q.id === id)!.sha256;
    w.db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, 'a', 'application/pdf', 4, ?, 'upload', '{}', 0, ?)").run(sha, `mem:${sha}`, NOW.toISOString());
    expect(purgeQuarantine(w.db, "/no-folder", new Date(NOW.getTime() + HELD_DAYS * DAY))).toBe(1);
    expect(w.kept.size).toBe(1);
  });

  it("the same mail tried again adds no second row; another mail with the same file does", () => {
    const { db } = world();
    const keep = (carry: object) => quarantineFile(db, "/no-folder", { bytes: Buffer.from("same"), filename: "a.pdf", source: "email", sender: "b@example.com", finding: INSIDE, carry }, NOW);
    const first = keep({ meta: { message_id: "<1@example.com>" } });
    expect(keep({ meta: { message_id: "<1@example.com>" } })).toBe(first);
    expect(quarantinedFiles(db)).toHaveLength(1);
    // What the other mail said is another reason to hold it: never lost behind the first.
    expect(keep({ meta: { message_id: "<2@example.com>", sender_auth: "fail" } })).not.toBe(first);
    decideQuarantined(db, "/no-folder", first, { decision: "delete", by: "Anna", note: "not ours" }, NOW);
    expect(keep({ meta: { message_id: "<1@example.com>" } })).not.toBe(first);
  });

  it("a store without its key keeps no row of a file it could not keep: the mail is taken again later", () => {
    const { db, kept } = world();
    useDocStore(db, { put: () => { throw new DocUnopenable("no key now"); }, get: () => { throw new DocUnopenable("no key now"); } });
    expect(() => hold(db, "x", INSIDE)).toThrow(DocUnopenable);
    expect(quarantinedFiles(db)).toEqual([]);
    expect(kept.size).toBe(0);
  });

  it("takes a ledger from before the new columns", () => {
    const { db } = world();
    db.exec("DROP TABLE IF EXISTS ap_file_quarantine; CREATE TABLE ap_file_quarantine (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, filename TEXT NOT NULL, source TEXT NOT NULL, sender TEXT, finding TEXT NOT NULL, bytes INTEGER NOT NULL, received_at TEXT NOT NULL, status TEXT NOT NULL, purge_after TEXT NOT NULL, decided_by TEXT, decided_at TEXT, note TEXT, purged_at TEXT)");
    expect(quarantinedFiles(db)).toEqual([]);
    hold(db, "x", INSIDE);
    expect(quarantinedFiles(db)[0]).toMatchObject({ status: "HELD", invoice_id: null });
  });
});

describe("the stopped files in Purser Cloud", () => {
  const ledgers = new Map<string, DB>();
  let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, viewer: TestPerson, cfo: TestPerson;
  const upload = (bytes: Buffer, filename = "rechnung.pdf") => c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename, mime: "application/pdf", base64: bytes.toString("base64") } });
  const files = async (key = A.session) => (await c.req("GET", "/v1/engine/stopped-files", { key })).json.items as { id: string; status: string; reason: string; may_let_in: boolean; invoice_id: string | null; filename: string; from: string }[];
  const letIn = async (id: string, key?: string, note = WHY) => {
    const owner = key === A.session ? A.ownerPasskey : key === B.session ? B.ownerPasskey : null;
    return c.req("POST", `/v1/engine/stopped-files/${id}/let-in`, { ...(key ? { key } : {}), ...(owner ? { headers: await stepUpHeaders(c, key!, owner) } : {}), body: { note } });
  };
  const del = (id: string, key?: string) => c.req("POST", `/v1/engine/stopped-files/${id}/delete`, { ...(key ? { key } : {}), body: {} });
  beforeAll(async () => {
    c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
    A = await c.tenant("alpha"); B = await c.tenant("bravo");
    clerk = await addPerson(c, "alpha", A.session, "clerk", "Carl Clerk"); viewer = await addPerson(c, "alpha", A.session, "viewer"); cfo = await addPerson(c, "alpha", A.session, "cfo");
  }, 120_000);
  afterAll(() => c.close());

  it("a refused upload is listed with its reason, and its bytes never leave", async () => {
    expect((await upload(await facturX(), "<b>rechnung</b>.pdf")).status).toBe(422);
    expect((await upload(script())).status).toBe(422);
    expect((await upload(Buffer.concat([await pdfOf(EN), Buffer.from(eicarForTests())]))).status).toBe(422);
    const got = await files(clerk.session);
    expect(got.map((f) => [f.reason, f.status, f.may_let_in]).sort()).toEqual([["active", "HELD", false], ["inside", "HELD", true], ["virus", "HELD", false]]);
    expect(JSON.stringify(got)).not.toMatch(/base64|sha256|carry/);
    expect((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items).toEqual([]);
  }, 90_000);

  it("refused: no sign-in, a key, a viewer, the CFO's role, the clerk, another company, and a file that is never let in", async () => {
    const all = await files(), inside = all.find((f) => f.reason === "inside")!;
    for (const [key, status] of [[undefined, 401], [A.key, 403], [viewer.session, 403], [cfo.session, 403], [clerk.session, 403]] as const) expect((await letIn(inside.id, key)).status, String(status)).toBe(status);
    for (const [key, status] of [[undefined, 401], [A.key, 403], [viewer.session, 403], [cfo.session, 403]] as const) expect((await del(inside.id, key)).status, String(status)).toBe(status);
    // The owner's own session without a fresh passkey check: a stolen one lets nothing in.
    expect((await c.req("POST", `/v1/engine/stopped-files/${inside.id}/let-in`, { key: A.session, body: { note: WHY } })).json.code).toBe("step_up_required");
    expect((await c.req("GET", "/v1/engine/stopped-files", { key: viewer.session })).status).toBe(403);
    expect(await files(B.session)).toEqual([]);
    expect((await letIn(inside.id, B.session)).status).toBe(404);
    expect((await del(inside.id, B.session)).status).toBe(404);
    expect((await letIn(inside.id, A.session, "ok")).status).toBe(400);
    for (const f of all.filter((x) => x.reason !== "inside")) {
      const r = await letIn(f.id, A.session);
      expect(r.status).toBe(409);
      expect(r.json.error).toMatch(/is never let in/);
    }
    expect(await files()).toEqual(all);
  });

  it("an owner lets one in: it is held, stays held on every check, and is not paid; the same file again is its copy", async () => {
    const inside = (await files()).find((f) => f.reason === "inside")!;
    const r = await letIn(inside.id, A.session), db = ledgers.get(A.id)!;
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const inv = r.json.invoice as { id: string; status: string; payable: boolean; findings: { code: string; level: string; message: string }[] };
    expect(inv.payable).toBe(false);
    expect(["needs_review", "blocked"]).toContain(inv.status);
    const held = () => (JSON.parse((db.prepare("SELECT findings_json FROM ap_invoices WHERE id = ?").get(inv.id) as { findings_json: string }).findings_json) as { code: string; level: string; detail: string }[]).find((f) => f.code === "released_file");
    expect(held()).toMatchObject({ level: "review", detail: expect.stringContaining(WHY) });
    // The supplier on file and every other check clean: the hold is still there, and a payment is refused.
    await recheck(db, { now: () => NOW }, [inv.id]);
    expect(held()).toMatchObject({ level: "review" });
    expect((await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session, body: {} })).status).toBeGreaterThanOrEqual(400);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    expect((await files()).find((f) => f.id === inside.id)).toMatchObject({ status: "RELEASED", invoice_id: inv.id, may_let_in: false });
    expect((await letIn(inside.id, A.session)).status).toBe(409);
    expect((await del(inside.id, A.session)).status).toBe(409);
    expect((db.prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'ap.quarantine_released'").all() as { actor: string }[]).map((x) => x.actor)).toEqual(["human"]);
    const again = await upload(await facturXAs(db, inv.id));
    expect(again.json.kind, JSON.stringify(again.json)).toBe("duplicate_document");
  }, 90_000);
  /** The very bytes that were let in (a PDF made anew has another date in it). */
  const facturXAs = async (db: DB, id: string): Promise<Buffer> => {
    const { doc_sha256: sha } = db.prepare("SELECT doc_sha256 FROM ap_invoices WHERE id = ?").get(id) as { doc_sha256: string };
    const { readDoc } = await import("../src/ap/docStore.js");
    return readDoc(db, (db.prepare("SELECT path FROM ap_documents WHERE sha256 = ?").get(sha) as { path: string }).path);
  };

  it("one that came by e-mail keeps what its mail said: a sender that did not check out still holds it", async () => {
    const pdf = await facturX(EN.replace(/BTX-2026-\d+/g, "BTX-2026-77"));
    const eml = Buffer.from(["From: Berg <billing@berg.example>", "To: alpha@in.example", "Subject: Invoice", "Message-ID: <m1@berg.example>", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=\"b\"", "", "--b", "Content-Type: application/pdf", "Content-Disposition: attachment; filename=\"r.pdf\"", "Content-Transfer-Encoding: base64", "", pdf.toString("base64").replace(/(.{76})/g, "$1\r\n"), "--b--", ""].join("\r\n"));
    // Nothing of the mail was filed, so whoever sent it is told why (src/ap/inbox.ts ingestEmail); the file is kept apart all the same.
    await expect(c.env.engine!(A.id).upload({ bytes: eml, filename: "m.eml", mime: "message/rfc822", sender_auth: "fail (dmarc=fail)" })).rejects.toThrow(/refused by the malware scan/);
    const f = (await files()).find((x) => x.from !== "upload" && x.status === "HELD")!;
    expect(f).toMatchObject({ reason: "inside", from: expect.stringContaining("berg.example") });
    const r = await letIn(f.id, A.session);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((r.json.invoice as { findings: { code: string }[] }).findings.map((x) => x.code)).toEqual(expect.arrayContaining(["released_file", "sender_unverified"]));
  }, 90_000);

  it("one whose letting in stopped half way is read when the owner tries again, and is held all the same", async () => {
    const db = ledgers.get(A.id)!, pdf = await facturX(EN.replace(/BTX-2026-\d+/g, "BTX-2026-78"));
    expect((await upload(pdf)).status).toBe(422);
    const f = (await files()).find((x) => x.reason === "inside" && x.status === "HELD")!;
    // As the engine left it when it stopped after filing the document and before its invoice.
    const q = db.prepare("SELECT sha256, path, bytes FROM ap_file_quarantine WHERE id = ?").get(f.id) as { sha256: string; path: string; bytes: number };
    db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, 'r.pdf', 'application/pdf', ?, ?, 'upload', ?, 0, ?)")
      .run(q.sha256, q.bytes, q.path, JSON.stringify({ quarantine_finding: INSIDE, quarantine_by: "Anna", quarantine_note: WHY }), NOW.toISOString());
    const r = await letIn(f.id, A.session);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.invoice, "it is in and waits for a person").not.toBeNull();
    expect((r.json.invoice as { findings: { code: string }[] }).findings.map((x) => x.code)).toContain("released_file");
  }, 90_000);

  it("the clerk deletes one: its bytes are gone and its row says who", async () => {
    const virus = (await files()).find((f) => f.reason === "virus")!;
    expect((await del(virus.id, clerk.session)).json).toEqual({ deleted: true });
    expect((await files()).find((f) => f.id === virus.id)).toMatchObject({ status: "DELETED", decided_by: "Carl Clerk" });
    expect((await del(virus.id, clerk.session)).status).toBe(409);
  });

  it("a file still held is on the page, however many came after it and are gone", async () => {
    const db = ledgers.get(A.id)!, now = new Date((db.prepare("SELECT MAX(received_at) AS t FROM ap_file_quarantine").get() as { t: string }).t), at = new Date(now.getTime() + 1000);
    const old = quarantineFile(db, "/no-folder", { bytes: Buffer.from("still held"), filename: "held.pdf", source: "upload", finding: INSIDE }, now);
    for (let i = 0; i < 205; i++) decideQuarantined(db, "/no-folder", quarantineFile(db, "/no-folder", { bytes: Buffer.from(`n${i}`), filename: "n.pdf", source: "email", finding: INSIDE }, at), { decision: "delete", by: "Anna", note: "not ours" }, at);
    expect((await files()).map((f) => f.id)).toContain(old);
  }, 90_000);
});

describe("the page", () => {
  /** The page run on a stand-in for the browser: elements as plain objects, the server's answers given, each request noted. */
  type Node = { tag: string; kids: unknown[]; value?: string; onclick?: () => unknown; href?: string; disabled?: boolean; replaceChildren(...k: unknown[]): void; setAttribute(): void; focus(): void };
  const text = (n: unknown): string => (typeof n === "string" ? n : n && typeof n === "object" ? ((n as Node).kids ?? []).map(text).join(" ") : "");
  const all = (n: unknown): Node[] => (n && typeof n === "object" ? [n as Node, ...((n as Node).kids ?? []).flatMap(all)] : []);
  const open = async (items: object[], scopes: string[], nl = false): Promise<{ page: () => Node; press: (label: string) => Promise<void>; sent: { path: string; body: unknown }[] }> => {
    const sent: { path: string; body: unknown }[] = [], make = (tag: string, kids: unknown[]): Node => ({ tag, kids, value: "", replaceChildren(...k: unknown[]) { this.kids = k; }, setAttribute() {}, focus() {} }), root = make("main", []);
    const el = (tag: string, _c: string, kids?: unknown): Node => make(tag, (Array.isArray(kids) ? kids : [kids]).filter((x) => x != null));
    await (runInNewContext(`${STOPPED_JS};stoppedView`, { NL: nl, el, ic: () => null, btn: (l: string) => el("button", "", l), fld: (l: string, c: unknown) => el("div", "", [l, c]), note: (m: string) => el("p", "", m), head: (h: string, p: string) => el("div", "", [h, p]), title() {}, view: () => root, day: (d: string) => d.slice(0, 10), Expired: class {}, engineStale() {},
      running: () => () => true, api: async () => ({ items }), me: async () => ({ scopes }), engineCall: async (path: string, o: { body: unknown }) => { sent.push({ path, body: o.body }); return { invoice: { id: "AP-0009" } }; } }) as () => Promise<void>)();
    return { page: () => root, sent, press: async (label) => { const b = all(root).find((n) => n.tag === "button" && text(n).trim() === label); if (!b) throw new Error(`no button ${label}`); await b.onclick!(); await new Promise((r) => setTimeout(r, 0)); } };
  };
  const FILE = { id: "Q-1", filename: "<i>r</i>.pdf", from: "upload", reason: "inside", received_at: "2026-12-25T09:00:00Z", status: "HELD", deleted_on: "2027-01-24T09:00:00Z", may_let_in: true, decided_by: null, invoice_id: null };

  it("an owner lets one in only with a reason, in two steps; the clerk is told an owner does; a virus has no such button", async () => {
    const o = await open([FILE], ["admin", "ap"]);
    expect(text(o.page())).toContain(FILE_REFUSED.inside.en);
    expect(text(o.page())).toContain("Deleted on 2027-01-24");
    await o.press("Let it in");
    await o.press("Let it in"); // without a reason
    expect(o.sent).toEqual([]);
    expect(text(o.page())).toContain("Write a little more.");
    all(o.page()).find((n) => n.tag === "input")!.value = WHY;
    await o.press("Let it in");
    expect(o.sent).toEqual([{ path: "/v1/engine/stopped-files/Q-1/let-in", body: { note: WHY } }]);
    expect(all(o.page()).some((n) => n.href === "#/invoices/AP-0009")).toBe(true);
    const clerk = await open([FILE], ["ap"], true);
    expect(text(clerk.page())).toContain("Alleen een eigenaar kan een bestand binnenlaten.");
    await expect(clerk.press("Toch binnenlaten")).rejects.toThrow(/no button/);
    await clerk.press("Nu verwijderen");
    expect(clerk.sent).toEqual([]);
    await clerk.press("Ja, verwijder het");
    expect(clerk.sent).toEqual([{ path: "/v1/engine/stopped-files/Q-1/delete", body: {} }]);
    const virus = await open([{ ...FILE, reason: "virus", may_let_in: false }, { ...FILE, status: "RELEASED", decided_by: "Anna", invoice_id: "AP-1" }, { ...FILE, status: "EXPIRED" }], ["admin", "ap"]);
    await expect(virus.press("Let it in")).rejects.toThrow(/no button/);
    expect(text(virus.page())).toContain("Let in by Anna");
    expect(text(virus.page())).toContain("its time was over");
    expect(text((await open([], ["admin", "ap"])).page())).toContain("No file was stopped.");
  });

  it("says every reason and state in both languages, and sets a file's name as text", () => {
    expect(Object.keys(STOPPED_WORDS.nl).sort()).toEqual(Object.keys(STOPPED_WORDS.en).sort());
    expect(Object.keys(STOPPED_LINE_WORDS.nl)).toEqual(Object.keys(STOPPED_LINE_WORDS.en));
    expect(STOPPED_JS + STOPPED_LINE_JS).not.toMatch(/innerHTML|insertAdjacent/);
    for (const nl of [false, true]) {
      const said = runInNewContext(`${STOPPED_JS};Object.keys(SF_WHY.en).map((k)=>SF_WHY[NL?'nl':'en'][k])`, { NL: nl }) as string[];
      expect([...said]).toEqual(Object.values(FILE_REFUSED).map((w) => (nl ? w.nl : w.en)));
    }
    for (const p of STOPPED_NL) expect(NL_PATTERNS).toContainEqual(p);
    expect(CLEARABLE_HOLDS.has("released_file")).toBe(true);
  });
});
