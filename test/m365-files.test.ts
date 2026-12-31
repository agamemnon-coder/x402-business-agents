// Paid invoices, their proof and the month's workbook in one folder at Microsoft (cloud/node-host/azure/m365Files.ts,
// m365Workbook.ts): nothing of somebody else's is overwritten, nothing twice, names and words from outside are inert, and
// one company's papers never reach another's folder. Microsoft is a stand-in (./support/fakeMicrosoft.ts); no network.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { fileWords, sharePointFolder } from "../cloud/node-host/azure/m365Files.js";
import { monthWorkbook, workbook } from "../cloud/node-host/azure/m365Workbook.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { connect, FakeMicrosoft, OTHER_APP, withM365, type Account } from "./support/fakeMicrosoft.js";

let c: TestCloud, ms: FakeMicrosoft, m: Awaited<ReturnType<typeof withM365>>, A: TestTenant, B: TestTenant, anna: Account, up: Record<string, string>;
let kind = "supplier_payment", asked: string[] = [];
/** Only what the filing asks of an engine: the payment's dossier. */
const engine = (t: string) => ({ dossier: async (id: string) => { asked.push(`${t} ${id}`); return { payment: { kind } }; }, dossierPdf: async (id: string) => new TextEncoder().encode(`%PDF proof of ${id} for ${t}`) }) as unknown as EngineApi;
beforeEach(async () => {
  kind = "supplier_payment"; asked = [];
  c = testCloud();
  ms = await new FakeMicrosoft().init();
  m = await withM365(c, ms, { engine });
  A = await c.tenant("company-a"); B = await c.tenant("company-b");
  anna = ms.account("aaaaaaaa-0000-4000-8000-000000000001", "invoices@made-up.example");
  up = await stepUpHeaders(c, A.session, A.ownerPasskey);
}, 60_000);
afterEach(() => { m.off(); c.close(); });

async function paid(t: TestTenant, id: string, o: { vendor?: string; no?: string; at?: string; status?: string; bytes?: string; keep?: boolean } = {}): Promise<void> {
  const bytes = new TextEncoder().encode(o.bytes ?? `%PDF invoice ${id}`), sha = createHash("sha256").update(bytes).digest("hex"), key = `t/${t.id}/docs/${sha}.pdf`, at = o.at ?? "2026-11-08T11:00:00.000Z";
  if (o.keep !== false) await c.env.blobs.put(key, bytes, { mime: "application/pdf" });
  await c.env.sql.run("INSERT OR IGNORE INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'x.pdf', 'application/pdf', ?, ?, ?)", [t.id, sha, bytes.length, key, at]);
  const body = { id, vendor: o.vendor ?? "Bergtex Textil GmbH", invoice_no: o.no ?? "BTX-21", issue_date: "2026-11-02", due_date: "2026-11-16", currency: "EUR", subtotal: "1554.62", tax: "295.38", total: "1850.00", doc_kind: "invoice", proposal_id: "P-0001", paid_at: at };
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-11-16', 'EUR', '1850.00', ?, ?, ?, ?, 1, ?, 'x')", [t.id, id, body.vendor, body.invoice_no, o.status ?? "paid", sha, at, at, JSON.stringify(body)]);
}
const to = (body: unknown, headers = up, t = A) => c.req("POST", "/v1/m365/files", { key: t.session, headers, body });
const LINK = "https://made-up.sharepoint.com/sites/Finance/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2FFinance%2FShared%20Documents%2FPaid&viewid=1";
const pdfs = () => anna.names().filter((n) => n.endsWith(".pdf"));
const books = () => anna.files.filter((f) => f.name.endsWith(".xlsx"));
const told = async (t = A) => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'm365.files_wait'", [t.id])).map((e) => JSON.parse(e.detail_json) as Record<string, string>);
const hour = () => { c.clock.now = new Date(c.clock.now.getTime() + 61 * 60_000); };
const unzip = (b: Uint8Array): Record<string, string> => { const out: Record<string, string> = {}, v = Buffer.from(b); let at = 0; while (v.readUInt32LE(at) === 0x04034b50) { const n = v.readUInt16LE(at + 26), packed = v.readUInt32LE(at + 18), name = v.toString("utf8", at + 30, at + 30 + n); out[name] = inflateRawSync(v.subarray(at + 30 + n, at + 30 + n + packed)).toString("utf8"); at += 30 + n + packed; } return out; };

describe("where to", () => {
  it("Purser's own folder in OneDrive, or a folder of a site it was let into; with a fresh passkey", async () => {
    await connect(c, ms, A, anna, ["onedrive"]);
    expect(await to({ to: "onedrive" }, {})).toMatchObject({ status: 403, json: { code: "step_up_required" } });
    expect((await to({ to: "sharepoint", link: LINK })).status).toBe(409);
    expect((await to({ to: "onedrive" })).json.files).toMatchObject({ kind: "onedrive", folder: "Purser" });
    await connect(c, ms, A, anna, ["sharepoint"]);
    expect((await to({ to: "sharepoint", link: LINK })).json.files).toMatchObject({ kind: "sharepoint" });
    expect((await to({ to: null }, {})).json.files).toMatchObject({ kind: null });
  });
  it("a site Purser was not let into is said at once, and nothing is chosen", async () => {
    await connect(c, ms, A, anna, ["sharepoint"]);
    ms.wrong = (_m, u) => (u.pathname.startsWith("/v1.0/sites/") ? new Response(JSON.stringify({ error: { code: "accessDenied" } }), { status: 403 }) : null);
    expect(await to({ to: "sharepoint", link: LINK })).toMatchObject({ status: 403, json: { error: expect.stringContaining("administrator") as string } });
    expect(((await c.req("GET", "/v1/m365", { key: A.session })).json.files as { kind: null }).kind).toBeNull();
  });
  it("a folder it may read and not write in is refused when it is chosen", async () => {
    await connect(c, ms, A, anna, ["sharepoint"]);
    ms.wrong = (method, u) => (method === "POST" && u.pathname.endsWith("/children") ? new Response("{}", { status: 403 }) : null);
    expect((await to({ to: "sharepoint", link: LINK })).status).toBe(403);
    expect(await c.env.sql.all("SELECT * FROM m365_places")).toEqual([]);
  });
  it("only the address of a SharePoint folder", () => {
    expect(sharePointFolder(LINK)).toEqual({ host: "made-up.sharepoint.com", site: "/sites/Finance", path: "/Shared Documents/Paid" });
    expect(sharePointFolder("https://made-up.sharepoint.com/teams/Fin/Docs/2026/")).toEqual({ host: "made-up.sharepoint.com", site: "/teams/Fin", path: "/Docs/2026" });
    for (const bad of ["http://made-up.sharepoint.com/sites/F/D", "https://made-up.sharepoint.com.evil.example/sites/F/D", "https://evil.example/sites/F/D?id=/sites/F/D", "https://made-up-my.sharepoint.com/personal/x/Documents", "https://made-up.sharepoint.com/:f:/s/F/Eabc?e=1",
      "https://user@made-up.sharepoint.com/sites/F/D", "https://made-up.sharepoint.com/sites/F/D?id=%2Fsites%2FF%2F..%2F..%2FG", "https://made-up.sharepoint.com/sites/F:/D", "https://made-up.sharepoint.com/", "not an address"]) expect(sharePointFolder(bad), bad).toBeNull();
  });
});

describe("a paid invoice and its proof", () => {
  beforeEach(async () => { await connect(c, ms, A, anna, ["onedrive"]); await to({ to: "onedrive" }); });
  it("each once, by year and month of the payment; one that waits is not filed, nor another company's", async () => {
    await paid(A, "AP-1001"); await paid(A, "AP-1002", { status: "waiting_cfo" }); await paid(B, "AP-1003");
    // Midnight in Amsterdam is an hour earlier in UTC: this one was paid on the first of December.
    await paid(A, "AP-1004", { at: "2026-11-30T23:30:00.000Z", no: "" });
    await m.run(A.id); await m.run(A.id);
    expect(pdfs()).toEqual(["2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001 proof.pdf", "2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001.pdf", "2026/12/2026-12-01 Bergtex Textil GmbH AP-1004 proof.pdf", "2026/12/2026-12-01 Bergtex Textil GmbH AP-1004.pdf"]);
    expect(new TextDecoder().decode(anna.files.find((f) => f.name.endsWith("AP-1001.pdf"))!.bytes)).toBe("%PDF invoice AP-1001");
    expect(asked.every((x) => x.startsWith(A.id))).toBe(true);
    // Chosen on the first of December in Amsterdam, that one is still found.
    await c.env.sql.run("UPDATE m365_places SET since = '2026-12-01'"); await c.env.sql.run("DELETE FROM m365_files"); anna.files = anna.files.filter((f) => !f.name.endsWith(".pdf"));
    await m.run(A.id);
    expect(pdfs()).toEqual(["2026/12/2026-12-01 Bergtex Textil GmbH AP-1004 proof.pdf", "2026/12/2026-12-01 Bergtex Textil GmbH AP-1004.pdf"]);
    await c.env.sql.run("UPDATE m365_places SET since = '2026-11-01'");
    // Paid before this month: not looked for.
    await paid(A, "AP-0900", { at: "2026-10-30T10:00:00.000Z" });
    await m.run(A.id);
    expect(pdfs()).toHaveLength(4);
  });
  it("a file of that name that is there already stays as it is", async () => {
    await paid(A, "AP-1001");
    await m.run(A.id);
    const f = anna.files.find((x) => x.name.endsWith("AP-1001.pdf"))!;
    f.bytes = new TextEncoder().encode("somebody's notes"); f.by = OTHER_APP; f.cTag = "theirs";
    await c.env.sql.run("DELETE FROM m365_files WHERE tenant_id = ?", [A.id]);
    await m.run(A.id);
    expect(new TextDecoder().decode(f.bytes)).toBe("somebody's notes");
    expect(pdfs()).toContain("2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001 (2).pdf");
    // And one that somebody took away is not put back.
    anna.files = anna.files.filter((x) => !x.name.includes("proof"));
    await m.run(A.id);
    expect(pdfs().filter((n) => n.includes("proof"))).toEqual([]);
  });
  it("stopped between writing and noting it: found again, not written twice", async () => {
    await paid(A, "AP-1001");
    const real = c.env.sql;
    let n = 0;
    m.off();
    m = await withM365(c, ms, { engine, sql: { ...real, run: async (...a: Parameters<typeof real.run>) => { if (/INTO m365_files/.test(a[0]) && a[1]?.includes("there") && ++n === 1) throw new Error("the process is gone"); return real.run(...a); } } });
    await m.run(A.id);
    hour(); await m.run(A.id);
    expect(pdfs().filter((x) => !x.includes("proof"))).toEqual(["2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001.pdf"]);
  });
  it("begun, and in the meantime somebody else put a file there under that very name: theirs stays, and is not taken for Purser's", async () => {
    await paid(A, "AP-1001");
    await m.run(A.id);
    const f = anna.files.find((x) => x.name.endsWith("AP-1001.pdf"))!;
    Object.assign(f, { bytes: new TextEncoder().encode("theirs"), by: OTHER_APP });
    await c.env.sql.run("UPDATE m365_files SET state = 'writing' WHERE tenant_id = ? AND what = 'AP-1001|invoice'", [A.id]);
    await m.run(A.id);
    expect(new TextDecoder().decode(f.bytes)).toBe("theirs");
    expect(pdfs()).toContain("2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001 (2).pdf");
  });
  it("the file that is filed is the very one that was read, or none", async () => {
    await paid(A, "AP-1001"); await paid(A, "AP-1002", { bytes: "%PDF not kept", keep: false });
    const d = (await c.env.sql.first<{ blob_key: string }>("SELECT d.blob_key FROM documents d JOIN invoices i ON i.tenant_id = d.tenant_id AND i.doc_sha256 = d.sha256 WHERE i.id = 'AP-1001'"))!;
    await c.env.blobs.put(d.blob_key, new TextEncoder().encode("%PDF another"), { mime: "application/pdf" });
    await m.run(A.id);
    expect(pdfs().filter((x) => !x.includes("proof"))).toEqual([]);
  });
  it("a payment from the company's own bank: its proof, with the whole account number, stays in Purser", async () => {
    kind = "bank_file_payment";
    await paid(A, "AP-1001");
    await m.run(A.id);
    expect(pdfs()).toEqual(["2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001.pdf"]);
  });
  it("a supplier's name makes no path, no hidden turn and no other place", async () => {
    await paid(A, "AP-1001", { vendor: "../../Secrets/\u202Efdp.exe\\x:*?\"<>|#%", no: "../1" });
    await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
    for (const n of pdfs()) expect(n).toMatch(/^2026\/11\/[A-Za-z0-9 .,&()_-]+\.pdf$/);
    for (const c2 of ms.graphCalls()) expect(c2).not.toMatch(/\.\.|Secrets%2F|%5C/);
    for (const [bad, good] of [["CON", ""], ["...", ""], ["  .hidden. ", "hidden"], ["x_vti_y", ""], ["Größe & Söhne (NL) B.V.", "Größe & Söhne (NL) B.V"], ["=1+1", "1 1"], ["日本商事", "日本商事"]] as const) expect(fileWords(bad, 60)).toBe(good);
  });
  it("one file Microsoft does not take is said and tried again, and the others are filed", async () => {
    await paid(A, "AP-1001"); await paid(A, "AP-1002");
    ms.wrong = (method, u) => (method === "PUT" && u.pathname.includes("AP-1001") ? new Response("{}", { status: 507 }) : null);
    await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
    ms.wrong = null;
    await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
    hour(); await m.run(A.id);
    expect(pdfs()).toHaveLength(4);
  });
  it("the platform is frozen in the middle: nothing more is written at Microsoft, the proof of that invoice neither; lifted, each is there once", async () => {
    await paid(A, "AP-1001"); await paid(A, "AP-1002");
    const freeze = (on: boolean) => setFreeze(c.env.sql, { on, by: "test", reason: "a test of the freeze", now: c.clock.now });
    m.off(); m = await withM365(c, ms, { engine, fetch: async (u, i) => { const r = await ms.fetch(u, i); if (i.method === "PUT" && u.includes("AP-1001.pdf")) await freeze(true); return r; } });
    await m.run(A.id);
    expect([pdfs(), books()]).toEqual([["2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001.pdf"], []]);
    await freeze(false);
    await m.run(A.id);
    expect([pdfs().length, new Set(pdfs()).size, books().length]).toEqual([4, 4, 1]);
  });
  it("the Outlook folder is gone: said, and what is paid is filed all the same", async () => {
    await connect(c, ms, A, anna, ["mail"]);
    await c.req("POST", "/v1/m365/mail", { key: A.session, headers: up, body: { folder_id: "f-invoices" } });
    await paid(A, "AP-1001");
    ms.wrong = (_m, u) => (u.pathname.endsWith("/messages/delta") ? new Response(JSON.stringify({ error: { code: "ErrorItemNotFound" } }), { status: 404 }) : null);
    await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
    expect((await c.req("GET", "/v1/m365", { key: A.session })).json.last_run).toMatchObject({ trouble: "not_found" });
  });
  it("disconnected, connected again and the same folder chosen: nothing is written a second time, and the workbook is still Purser's own", async () => {
    await paid(A, "AP-1001");
    await m.run(A.id);
    const was = anna.names();
    expect(was).toHaveLength(3);
    await c.req("DELETE", "/v1/m365", { key: A.session });
    expect((await c.req("GET", "/v1/m365", { key: A.session })).json.files).toMatchObject({ kind: null });
    await connect(c, ms, A, anna, ["onedrive"]); await to({ to: "onedrive" });
    await m.run(A.id);
    expect(anna.names()).toEqual(was);
    await paid(A, "AP-1002");
    hour(); await m.run(A.id);
    expect(books().map((f) => f.name)).toEqual(["Purser 2026-11.xlsx"]);
    expect(pdfs()).toHaveLength(4);
  });
  it("nor when a colleague's account is connected and the same SharePoint folder chosen", async () => {
    await connect(c, ms, A, anna, ["sharepoint"]); await to({ to: "sharepoint", link: LINK });
    await paid(A, "AP-1001");
    await m.run(A.id);
    const was = anna.names(), ben = ms.account("bbbbbbbb-0000-4000-8000-000000000002", "ben@made-up.example");
    ben.files = anna.files;
    await connect(c, ms, A, ben, ["sharepoint"]);
    expect((await c.req("GET", "/v1/m365", { key: A.session })).json.files).toMatchObject({ kind: null });
    await to({ to: "sharepoint", link: LINK }); await m.run(A.id);
    expect(anna.names()).toEqual(was);
  });
  it("given up after many attempts: chosen again, it is tried again, and one that was written after all is found", async () => {
    await paid(A, "AP-1001"); await m.run(A.id);
    const was = pdfs(), sql = c.env.sql;
    anna.files = anna.files.filter((f) => !f.name.includes("proof"));
    await sql.run("UPDATE m365_files SET state = 'stuck', tries = 12, why = 'Microsoft did not take this file' WHERE what LIKE 'AP-%'");
    await m.run(A.id);
    expect(pdfs()).toHaveLength(1);
    await to({ to: null }, {}); await to({ to: "onedrive" }); await m.run(A.id);
    expect(pdfs()).toEqual(was);
  });
  it("Microsoft takes no file for ten hours: every owner hears it once, and each file is there when it is over", async () => {
    await paid(A, "AP-1001");
    ms.wrong = (how, u) => (how === "PUT" && u.pathname.endsWith("/content") ? new Response("{}", { status: 503 }) : null);
    for (let i = 0; i < 18; i++) { await m.run(A.id); hour(); }
    expect(await c.env.sql.all("SELECT state FROM m365_files WHERE what LIKE 'AP-%'")).toEqual([{ state: "writing" }, { state: "writing" }]);
    expect(await told()).toMatchObject([{ files: "2", owners_told: A.owner }]);
    ms.wrong = null; await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
    expect(await told(B)).toEqual([]);
  });
  it("a file that Microsoft refuses for good is given up after twelve attempts, and every owner hears it", async () => {
    await paid(A, "AP-1001");
    ms.wrong = (how, u) => (how === "PUT" && decodeURIComponent(u.pathname).includes("proof.pdf") ? new Response("{}", { status: 400 }) : null);
    for (let i = 0; i < 14; i++) { await m.run(A.id); hour(); }
    expect(await c.env.sql.all("SELECT what, state FROM m365_files WHERE what LIKE 'AP-%' ORDER BY what")).toEqual([{ what: "AP-1001|invoice", state: "there" }, { what: "AP-1001|proof", state: "stuck" }]);
    expect(await told()).toMatchObject([{ files: "1" }]);
  });
  it("a file that is refused after the notice of that day is in the next day's, and none is told twice", async () => {
    c.clock.now = new Date("2026-11-11T00:01:00Z");
    await paid(A, "AP-1001");
    ms.wrong = (how, u) => (how === "PUT" && decodeURIComponent(u.pathname).includes("proof.pdf") ? new Response("{}", { status: 400 }) : null);
    const hours = async (n: number) => { for (let i = 0; i < n; i++) { await m.run(A.id); hour(); } }, said = async () => (await told()).map((x) => x.files);
    await hours(3); await paid(A, "AP-1002"); await paid(A, "AP-1003");
    await hours(17); expect(await said()).toEqual(["1"]);
    await hours(30); expect(await said()).toEqual(["1", "2"]);
  });
  it("every paid invoice gets its turn, however many were filed or are older than the choice", { timeout: 60_000 }, async () => {
    const { drive_id, item_id } = (await c.env.sql.first<{ drive_id: string; item_id: string }>("SELECT drive_id, item_id FROM m365_places"))!, many: { sql: string; params: string[] }[] = [];
    for (let i = 0; i < 10_600; i++) {
      // The first six hundred were paid before the folder was chosen and touched since; the others are there already.
      const id = `AP-${20_000 + i}`, old = i < 600, at = new Date(Date.parse("2026-11-01T06:00:00Z") + i * 1_000).toISOString();
      many.push({ sql: "INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'B', 'x', '2026-11-16', 'EUR', '1.00', 'paid', '', ?, ?, 1, ?, 'x')", params: [A.id, id, at, at, JSON.stringify({ paid_at: old ? "2026-09-01T10:00:00.000Z" : at })] });
      if (!old) for (const what of ["invoice", "proof"]) many.push({ sql: "INSERT INTO m365_files (tenant_id, place, what, state, name, at) VALUES (?, ?, ?, 'there', 'x', ?)", params: [A.id, `${drive_id} ${item_id}`, `${id}|${what}`, at] });
    }
    for (let i = 0; i < many.length; i += 500) await c.env.sql.batch(many.slice(i, i + 500));
    await paid(A, "AP-1001");
    await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
  });
  it("stopped by an owner: nothing more is written", async () => {
    await to({ to: null });
    await paid(A, "AP-1001");
    await m.run(A.id);
    expect(anna.names()).toEqual([]);
  });
});

describe("while a run is under way", () => {
  beforeEach(async () => { await connect(c, ms, A, anna, ["onedrive"]); await to({ to: "onedrive" }); });
  const STOP = "DELETE FROM m365_places WHERE tenant_id = ?", DISCONNECT = "UPDATE m365_connections SET status = 'disconnected', access_sealed = NULL, refresh_sealed = NULL WHERE tenant_id = ?";
  /** What an owner did in the moment Microsoft was asked for the first of these. */
  const at = (method: string, what: RegExp, sql: string) => { let done = false; ms.wrong = (m_, u) => { if (!done && m_ === method && what.test(decodeURIComponent(u.pathname))) { done = true; void c.env.sql.run(sql, [A.id]); } return null; }; };
  const writes = () => ms.calls.filter((x) => x.method !== "GET" && x.url.includes("graph.microsoft.com")).length;

  it.each([["stopped", STOP], ["disconnected", DISCONNECT]])("%s by an owner: the file on its way arrives, and not one more, not even its proof", async (_what, sql) => {
    for (const n of [1, 2, 3]) await paid(A, `AP-100${n}`);
    at("PUT", /AP-1001\.pdf/, sql);
    await m.run(A.id);
    expect(anna.names()).toEqual(["2026/11/2026-11-08 Bergtex Textil GmbH BTX-21 AP-1001.pdf"]);
    // Nothing is held against the files that were left: chosen again, each of them is written, and the first is not written twice.
    expect(await c.env.sql.all("SELECT what FROM m365_files WHERE tries > 0 OR why IS NOT NULL")).toEqual([]);
    if (sql === DISCONNECT) await connect(c, ms, A, anna, ["onedrive"]);
    await to({ to: "onedrive" }); await m.run(A.id);
    expect(pdfs()).toHaveLength(6);
    expect(books()).toHaveLength(1);
  });
  it("another folder chosen: nothing more in the one before, all the rest in the new one", async () => {
    for (const n of [1, 2, 3]) await paid(A, `AP-100${n}`);
    anna.files.push({ ...anna.files[0]!, id: "right-one", name: "The right one" });
    at("PUT", /AP-1001\.pdf/, "UPDATE m365_places SET item_id = 'right-one' WHERE tenant_id = ?");
    await m.run(A.id);
    const under = (id: string): string[] => anna.files.filter((f) => f.parent === id).flatMap((f) => (f.folder ? under(f.id) : [f.name]));
    expect(under("root-item").filter((n) => n.endsWith(".pdf"))).toHaveLength(1);
    expect(under("root-item").filter((n) => n.endsWith(".xlsx"))).toHaveLength(0);
    await m.run(A.id);
    expect(under("root-item")).toHaveLength(1);
    expect(under("right-one").filter((n) => n.endsWith(".pdf"))).toHaveLength(6);
  });
  it("stopped while Purser looks for the folder of the month: none is made", async () => {
    await paid(A, "AP-1001");
    // The year stands there since the folder was chosen; the month does not.
    at("GET", /:\/11$/, STOP);
    const was = writes();
    await m.run(A.id);
    expect(writes()).toBe(was);
  });
  it("stopped after the last invoice, or while Purser looks at the workbook: it is not written", async () => {
    await paid(A, "AP-1001"); await paid(A, "AP-1000", { at: "2026-11-09T11:00:00.000Z" });
    at("PUT", /AP-1001 proof\.pdf/, STOP);
    await m.run(A.id);
    expect([pdfs().length, books().length]).toEqual([2, 0]);
    // Nor is anything looked for there after it.
    expect(ms.calls.at(-1)!.method).toBe("PUT");
    await to({ to: "onedrive" }); await m.run(A.id);
    const book = books()[0]!, was = book.cTag;
    await paid(A, "AP-1002"); await m.run(A.id);
    hour(); at("GET", new RegExp(`/items/${book.id}$`), STOP);
    await m.run(A.id);
    expect([books().length, book.cTag]).toEqual([1, was]);
  });
  it("stopped after the workbook of the month before: this month's is not looked at", async () => {
    await c.env.sql.run("UPDATE m365_places SET since = '2026-10-01'");
    at("PUT", /Purser 2026-10\.xlsx/, STOP);
    await m.run(A.id);
    expect(books().map((f) => f.name)).toEqual(["Purser 2026-10.xlsx"]);
    expect(ms.calls.at(-1)!.method).toBe("PUT");
  });
});

describe("the month's workbook", () => {
  beforeEach(async () => { await connect(c, ms, A, anna, ["onedrive"]); await to({ to: "onedrive" }); });
  it("is renewed while Purser was the last to write it, once an hour, and only when something changed", async () => {
    await m.run(A.id);
    expect(books().map((f) => f.name)).toEqual(["Purser 2026-11.xlsx"]);
    const first = books()[0]!.cTag;
    hour(); await m.run(A.id);
    expect(books()[0]!.cTag).toBe(first);
    await paid(A, "AP-1001");
    await m.run(A.id);
    expect(books()[0]!.cTag).toBe(first);
    // SharePoint touched it itself since: still Purser's.
    books()[0]!.cTag = "c-by-sharepoint";
    hour(); await m.run(A.id);
    expect(books()).toHaveLength(1);
    expect(unzip(books()[0]!.bytes)["xl/worksheets/sheet2.xml"]).toContain("AP-1001");
  });
  it("one a person changed is theirs: it stays, and Purser goes on beside it", async () => {
    await m.run(A.id);
    Object.assign(books()[0]!, { bytes: new TextEncoder().encode("the bookkeeper's"), by: OTHER_APP, cTag: "theirs", eTag: "theirs" });
    await paid(A, "AP-1001");
    hour(); await m.run(A.id); hour(); await m.run(A.id);
    expect(books().map((f) => f.name)).toEqual(["Purser 2026-11.xlsx", "Purser 2026-11 (2).xlsx"]);
    expect(new TextDecoder().decode(books()[0]!.bytes)).toBe("the bookkeeper's");
  });
  it("changed in the moment between Purser's look and its writing: not overwritten either", async () => {
    await m.run(A.id);
    await paid(A, "AP-1001");
    const f = books()[0]!;
    ms.wrong = (method, u) => { if (method === "PUT" && u.pathname.endsWith(`/${f.id}/content`)) Object.assign(f, { bytes: new TextEncoder().encode("just now"), by: OTHER_APP, eTag: "just-now" }); return null; };
    hour(); await m.run(A.id);
    expect(new TextDecoder().decode(f.bytes)).toBe("just now");
    expect(books()).toHaveLength(2);
  });
  it("open in Excel: an hour later again, and nothing else stops for it", async () => {
    await m.run(A.id);
    await paid(A, "AP-1001");
    ms.wrong = (method, u) => (method === "PUT" && /\/items\/i\d+\/content$/.test(u.pathname) ? new Response(JSON.stringify({ error: { code: "resourceLocked" } }), { status: 423 }) : null);
    hour(); await m.run(A.id);
    expect(pdfs()).toHaveLength(2);
    expect(((await c.env.sql.first<{ trouble: string | null }>("SELECT trouble FROM m365_runs WHERE tenant_id = ?", [A.id])))!.trouble).toBeNull();
    ms.wrong = null;
    hour(); await m.run(A.id);
    expect(books()).toHaveLength(1);
    expect(unzip(books()[0]!.bytes)["xl/worksheets/sheet2.xml"]).toContain("AP-1001");
  });
  it("a name that begins like a formula is text in the file itself, and so is all else from outside", async () => {
    const odd = ["=HYPERLINK(\"https://evil.example\",\"x\")", "+1", "-1", "@SUM(A1)", "\t=1", "＝1+1", "_x003D_1", "<c r=\"A1\"><f>1</f></c>", "\u0000\u0001&"];
    for (const [i, v] of odd.entries()) await paid(A, `AP-20${i}`, { vendor: v, no: v });
    const { bytes, sheets } = await monthWorkbook(c.env.sql, A.id, "2026-11"), files = unzip(bytes), all = Object.values(files).join("");
    expect(sheets.map((s) => s.rows.length)).toEqual([0, odd.length, odd.length, 5]);
    expect(all).not.toMatch(/<f[ >]|externalLink|hyperlink |vbaProject|DDE/);
    const sheet = files["xl/worksheets/sheet2.xml"]!, cells = [...sheet.matchAll(/<c r="B(\d+)"([^>]*)>(.*?)<\/c>/g)].slice(1);
    expect(cells).toHaveLength(odd.length);
    for (const x of cells) { expect(x[2]).toContain("t=\"inlineStr\""); expect(x[3]).toMatch(/^<is><t xml:space="preserve">[^<]*<\/t><\/is>$/); }
    // Excel's own mark for "this is text" on those that begin like one.
    expect(cells.filter((x) => x[2]!.includes("s=\"4\"")).length).toBe(6);
    expect(sheet).toContain("_x005F_x003D_1");
    expect(files["xl/styles.xml"]).toContain("quotePrefix=\"1\"");
  });
  it("numbers and days are numbers and days; the same month gives the same bytes; only a month is asked for", async () => {
    await paid(A, "AP-1001");
    const a = await monthWorkbook(c.env.sql, A.id, "2026-11"), b = await monthWorkbook(c.env.sql, A.id, "2026-11");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(unzip(a.bytes)["xl/worksheets/sheet2.xml"]).toContain('<c r="A2" s="2"><v>46334</v></c>');
    expect(unzip(a.bytes)["xl/worksheets/sheet2.xml"]).toContain('<c r="E2" s="1"><v>1850.00</v></c>');
    expect((await monthWorkbook(c.env.sql, B.id, "2026-11")).sheets.slice(0, 3).map((s) => s.rows)).toEqual([[], [], []]);
    const r = await c.req("GET", "/v1/m365/workbook/2026-11", { key: A.session });
    expect(r.res.headers.get("content-disposition")).toBe('attachment; filename="purser-2026-11.xlsx"');
    expect((await c.req("GET", "/v1/m365/workbook/2026-13", { key: A.session })).status).toBe(400);
    expect((await c.req("GET", "/v1/m365/workbook/2026-11", { key: A.key })).status).toBe(403);
    expect(Object.keys(unzip(workbook([{ name: "a", head: ["x"], wide: [9], rows: [] }]))).length).toBe(6);
  });
});
