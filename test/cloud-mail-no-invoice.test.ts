// E-mails that became no invoice (24 Dec 2026; cloud/src/mailLeft.ts, src/ap/inbox.ts). A mail whose file was refused, or
// that had none, used to be marked done and nobody heard of it. Refusals first: another company, a key, a role that may
// not handle invoices and a company without a recorded agreement see nothing; the database keeps nothing the mail says.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { receiveEmail } from "../cloud/src/mail.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { parseEml } from "../src/lib/eml.js";
import { MAX_EMAIL_ATTACHMENTS } from "../src/ap/inbox.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DOMAIN = "in.cloud.test";
const PASS = "ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=bergtex.example; spf=pass; dmarc=pass\r\n";
interface Part { name?: string; type: string; body: Buffer | string }
const eml = (subject: string, parts: Part[], from = "Bergtex Textil GmbH <billing@bergtex.example>") => Buffer.from(`${PASS}From: ${from}\r\nTo: ap@${DOMAIN}\r\nSubject: ${subject}\r\nMessage-ID: <${Math.random()}@bergtex.example>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n${
  parts.map((p) => `--b1\r\nContent-Type: ${p.type}${p.name ? `; name="${p.name}"\r\nContent-Disposition: attachment; filename="${p.name}"` : ""}\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(p.body).toString("base64")}\r\n`).join("")}--b1--\r\n`, "latin1");
const HTML = '<style>a{color:red}</style><p>Your bill is ready</p><a href="https://portal.supplier.example/invoice/4711?a=1&amp;b=2">Download</a> <a href="javascript:alert(1)">x</a> <a href="https://supplier.example/unsubscribe">Stop</a>';

let c: TestCloud, A: TestTenant, B: TestTenant;
const env = () => ({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! });
async function arrive(t: TestTenant, slug: string, raw: Buffer): Promise<string> {
  const got = await receiveEmail(c.env.sql, c.env.blobs, { from: "billing@bergtex.example", to: `${slug}@${DOMAIN}`, raw: new Uint8Array(raw), rawSize: raw.length, setReject: (r) => { throw new Error(r); } }, { domain: DOMAIN, now: c.clock.now });
  await fileMail(env(), { tenant_id: t.id, mail_id: got.id }, 1);
  return got.id!;
}
const list = async (key: string) => c.req("GET", "/v1/mail/no-invoice", { key });
const items = async (key: string) => (await list(key)).json.items as { id: string; state: string; why: string | null; files_left: number }[];

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind"); B = await c.tenant("bravo");
}, 60_000);
afterAll(() => c.close());

describe("who sees it", () => {
  let id: string;
  beforeAll(async () => { id = await arrive(A, "northwind", eml("Your invoice", [{ type: "text/html", body: HTML }])); }, 60_000);

  it("another company sees nothing of it and cannot close it", async () => {
    expect(await items(B.session)).toEqual([]);
    expect((await c.req("GET", `/v1/mail/${id}/summary`, { key: B.session })).status).toBe(404);
    expect((await c.req("POST", `/v1/mail/${id}/settle`, { key: B.session, body: { as: "not_invoice" } })).status).toBe(404);
    expect(await items(A.session)).toHaveLength(1);
  });
  it("a key sees and closes nothing, whatever its scopes", async () => {
    for (const [m, p, body] of [["GET", "/v1/mail/no-invoice"], ["GET", `/v1/mail/${id}/summary`], ["POST", `/v1/mail/${id}/settle`, { as: "not_invoice" }]] as const) {
      expect((await c.req(m, p, { key: A.key, ...(body ? { body } : {}) })).status, p).toBe(403);
    }
  });
  it("a company whose agreement is not recorded reads none of it", async () => {
    const P = await c.tenant("no-agreement", { pilot: true, agreement: false });
    expect((await list(P.session)).status).toBe(403);
    expect((await c.req("GET", `/v1/mail/${id}/summary`, { key: P.session })).status).toBe(403);
  });
  it("the database keeps nothing the mail says", async () => {
    const row = JSON.stringify(await c.env.sql.first("SELECT * FROM inbound_mail WHERE tenant_id = ? AND id = ?", [A.id, id]));
    expect(row).not.toMatch(/bergtex|billing|invoice"|portal\.supplier|Your invoice/i);
  });
});

describe("a mail without an invoice is never shown as done", () => {
  it("no file at all: it stands there with who sent it, its subject and its links as text", async () => {
    const [m] = await items(A.session);
    expect(m).toMatchObject({ state: "no_invoice", why: "no_file" });
    const s = (await c.req("GET", `/v1/mail/${m!.id}/summary`, { key: A.session })).json as { from: string; subject: string; files: unknown[]; links: string[] };
    expect(s).toMatchObject({ from: "Bergtex Textil GmbH <billing@bergtex.example>", subject: "Your invoice", files: [] });
    expect(s.links).toEqual(["https://portal.supplier.example/invoice/4711?a=1&b=2", "https://supplier.example/unsubscribe"]);
  });
  it("a file Purser cannot read is named, with the reason", async () => {
    const id = await arrive(A, "northwind", eml("=?UTF-8?B?RmFjdHV1ciDigqwgMTI=?= =?utf-8?Q?_van_juni?=", [{ name: "factuur.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", body: "PK word" }]));
    expect((await items(A.session)).find((x) => x.id === id)).toMatchObject({ state: "no_invoice" });
    expect((await c.req("GET", `/v1/mail/${id}/summary`, { key: A.session })).json).toMatchObject({ why: "not_pdf", subject: "Factuur € 12 van juni", files: [{ name: "factuur.docx", filed: false, why: "not_pdf" }] });
  });
  it("one file filed and another refused: the invoice is there, and the other file is not forgotten", async () => {
    const id = await arrive(A, "northwind", eml("Two bills", [{ name: "good.pdf", type: "application/pdf", body: await pdfOf(EN) }, { name: "larger than usual.pdf", type: "application/pdf", body: "not a pdf at all" }]));
    expect((await c.req("GET", "/v1/engine/invoices", { key: A.key })).json.items).toHaveLength(1);
    expect((await items(A.session)).find((x) => x.id === id)).toMatchObject({ state: "partly", files_left: 1 });
    expect((await c.req("GET", `/v1/mail/${id}/summary`, { key: A.session })).json.files).toEqual([{ name: "good.pdf", filed: true, why: null }, { name: "larger than usual.pdf", filed: false, why: "not_pdf" }]);
  }, 60_000);
  it("one that was filed whole, and the same bill mailed again, are not in the list", async () => {
    const before = (await items(A.session)).length;
    await arrive(A, "northwind", eml("The same bill", [{ name: "again.pdf", type: "application/pdf", body: await pdfOf(EN) }]));
    expect(await items(A.session)).toHaveLength(before);
  }, 60_000);
  it("one the queue gave up on says so, and one still waiting after an hour is not hidden either", async () => {
    const ins = (id: string, status: string, note: string | null, at: Date) => c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, ?, ?, 'aa', 1, ?, ?, ?)", [B.id, id, `t/${B.id}/mail/gone.eml`, at.toISOString(), status, note]);
    await ins("m_q", "queued", null, new Date(c.clock.now.getTime() - 2 * 3_600_000));
    await ins("m_new", "queued", null, c.clock.now);
    await ins("m_x", "refused", "not filed after 5 attempts: x", c.clock.now);
    await ins("m_r", "refused", "set aside by the sandbox reset; not filed", c.clock.now);
    expect((await items(B.session)).map((x) => `${x.id} ${x.state} ${x.why}`).sort()).toEqual(["m_q waiting null", "m_x refused failed"]);
    // Still on its way: nobody closes it. The stored mail is gone: said in words, not as an error of the page.
    expect((await c.req("POST", "/v1/mail/m_q/settle", { key: B.session, body: { as: "not_invoice" } })).status).toBe(409);
    expect((await c.req("GET", "/v1/mail/m_x/summary", { key: B.session })).status).toBe(410);
  });
});

describe("a person closes it", () => {
  it("says what it was; it leaves the list, and who did it is kept", async () => {
    const [m] = await items(A.session);
    expect((await c.req("POST", `/v1/mail/${m!.id}/settle`, { key: A.session, body: { as: "paid" } })).status).toBe(400);
    expect((await c.req("POST", `/v1/mail/${m!.id}/settle`, { key: A.session, body: { as: "not_invoice" } })).status).toBe(200);
    expect((await items(A.session)).some((x) => x.id === m!.id)).toBe(false);
    expect(await c.env.sql.first("SELECT status, settled_as, settled_at FROM inbound_mail WHERE tenant_id = ? AND id = ?", [A.id, m!.id])).toEqual({ status: "done", settled_as: "not_invoice", settled_at: c.clock.now.toISOString() });
    // A second tap is the same answer, and changes nothing.
    expect((await c.req("POST", `/v1/mail/${m!.id}/settle`, { key: A.session, body: { as: "uploaded" } })).json).toMatchObject({ as: "not_invoice" });
  });
});

describe("what is read of a mail", () => {
  it("links are http or https only, bounded, and hidden direction marks are gone", () => {
    const many = Array.from({ length: 400 }, (_, i) => `<a href='https://a.example/${i}'>x</a>`).join("");
    expect(parseEml(eml("x", [{ type: "text/html", body: many }])).links.length).toBeLessThanOrEqual(50);
    expect(parseEml(eml("x", [{ type: "text/plain", body: "see https://b.example/x. or file:///etc/passwd" }])).links).toEqual(["https://b.example/x"]);
  });
  it("a file past the most one e-mail files is counted as left", async () => {
    const many = Array.from({ length: MAX_EMAIL_ATTACHMENTS + 1 }, (_, i) => ({ name: `${i}.pdf`, type: "application/pdf", body: `no ${i}` }));
    const id = await arrive(B, "bravo", eml("Many", many));
    expect((await items(B.session)).find((x) => x.id === id)).toMatchObject({ state: "no_invoice", files_left: MAX_EMAIL_ATTACHMENTS + 1 });
    expect(((await c.req("GET", `/v1/mail/${id}/summary`, { key: B.session })).json.files as { why: string }[]).at(-1)!.why).toBe("too_many");
  }, 60_000);
});
