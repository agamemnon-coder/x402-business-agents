// The pilot form's sample invoice (15 Dec 2026, the owner: "upload an invoice in the pilot form"): one PDF up to 2 MB,
// checked by its bytes, stored with the request, attached to the owner's e-mail, downloadable by the owner only, kept
// 90 days. Every refusal is tested.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { PILOT_INVOICE_MAX_BYTES, PILOT_INVOICE_PATH, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, checkPilotRequest, invoiceName } from "../src/business/pilotRequest.js";
import { INVOICE_DAY_CAP, PilotDesk, isPilotPath, pilotNotifier } from "../worker/src/pilotDesk.js";
import type { SendEmailBinding } from "../worker/src/pilotMail.js";

const BASE = "https://kit11.example.workers.dev";
const GOOD = { name: "Ada Jansen", email: "ada@northwind.example" };
const pdf = (n = 64) => { const b = new Uint8Array(n); b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); return b; };
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
let ip = 0;
const post = (d: PilotDesk, body: unknown) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++ip % 250}` }, body: JSON.stringify(body) }));
const owner = (d: PilotDesk, path: string) => d.fetch(new Request(`${BASE}${path}`, { headers: { "cf-connecting-ip": "192.0.2.10", authorization: "Bearer relay-token" } }));

describe("the sample invoice", () => {
  it("takes a PDF by its first bytes, up to 2 MB, and a name the owner can read", () => {
    const ok = checkPilotRequest({ ...GOOD, invoice: { name: "Factuur <2026>/03.pdf", data: b64(pdf()) } });
    expect(ok.ok && ok.value.invoice?.name).toBe("Factuur _2026_03.pdf");
    expect(ok.ok && ok.value.invoice?.bytes.length).toBe(64);
    expect(invoiceName("../../etc/passwd")).toBe("etc_passwd.pdf");
    expect(invoiceName("")).toBe("invoice.pdf");
    for (const [bad, why] of [
      [{ name: "x.pdf", data: b64(new TextEncoder().encode("<html>not a pdf</html>")) }, "a PDF only"],
      [{ name: "x.pdf", data: "%%%%" }, "not a file"],
      [{ name: "x.pdf", data: "" }, "not a file"],
      [{ name: "x.pdf", data: b64(pdf(PILOT_INVOICE_MAX_BYTES + 1)) }, "at most 2 MB"],
    ] as const) expect(checkPilotRequest({ ...GOOD, invoice: bad })).toEqual({ ok: false, errors: { invoice: why } });
    expect(checkPilotRequest({ ...GOOD, invoice: { name: "x.pdf", data: b64(pdf()), extra: 1 } }).ok).toBe(false);
    expect(checkPilotRequest({ ...GOOD, invoice: "x" }).ok).toBe(false);
  });

  it("stores it with the request, attaches it to the owner's e-mail, and lets only the owner download it, as a download", async () => {
    const sent: Parameters<SendEmailBinding["send"]>[0][] = [];
    const b: SendEmailBinding = { send: async (m) => { sent.push(m); return {}; } };
    const d = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token", log: () => {}, notify: pilotNotifier({ PILOT_EMAIL: b, PILOT_EMAIL_TO: "owner@outlook.example" }, async () => { throw new Error("no network"); }) });
    const res = await post(d, { ...GOOD, invoice: { name: "march.pdf", data: b64(pdf()) } });
    expect(res.status).toBe(201);
    const ref = ((await res.json()) as { reference: string }).reference;
    expect(sent[0]!.attachments).toEqual([{ content: b64(pdf()), filename: "march.pdf", type: "application/pdf", disposition: "attachment" }]);
    expect(sent[0]!.text).toContain("Sample invoice: march.pdf (1 KB), attached to the e-mail and in /inbox");
    const list = await (await owner(d, PILOT_REQUESTS_ADMIN_PATH)).json() as { requests: { invoice?: unknown }[] };
    expect(list.requests[0]!.invoice).toEqual({ name: "march.pdf", size: 64 });
    const dl = await owner(d, `${PILOT_INVOICE_PATH}?ref=${ref}`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("application/pdf");
    expect(dl.headers.get("content-disposition")).toBe('attachment; filename="march.pdf"');
    expect(dl.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(pdf());
    expect((await d.fetch(new Request(`${BASE}${PILOT_INVOICE_PATH}?ref=${ref}`, { headers: { "cf-connecting-ip": "192.0.2.11", authorization: "Bearer wrong" } }))).status).toBe(401);
    expect((await d.fetch(new Request(`${BASE}${PILOT_INVOICE_PATH}?ref=${ref}`, { headers: { "cf-connecting-ip": "192.0.2.12" } }))).status).toBe(401);
    expect((await owner(d, `${PILOT_INVOICE_PATH}?ref=../x`)).status).toBe(400);
    expect((await owner(d, `${PILOT_INVOICE_PATH}?ref=PR-ZZZZZZZZZZ`)).status).toBe(404);
    expect(isPilotPath(PILOT_INVOICE_PATH)).toBe(true);
  });

  it("takes at most a day's cap of files, and keeps each 90 days", async () => {
    let now = new Date("2026-12-15T12:00:00Z");
    const d = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token", now: () => now, log: () => {} });
    for (let i = 0; i < INVOICE_DAY_CAP; i++) expect((await post(d, { name: `A${i}`, email: `a${i}@northwind.example`, invoice: { name: "x.pdf", data: b64(pdf()) } })).status).toBe(201);
    const over = await post(d, { name: "Late", email: "late@northwind.example", invoice: { name: "x.pdf", data: b64(pdf()) } });
    expect(over.status).toBe(429);
    expect((await post(d, { name: "Late", email: "late@northwind.example" })).status).toBe(201);
    now = new Date("2027-03-16T12:00:00Z");
    const list = await (await owner(d, PILOT_REQUESTS_ADMIN_PATH)).json() as { requests: { invoice?: unknown }[] };
    expect(list.requests.length).toBe(INVOICE_DAY_CAP + 1);
    expect(list.requests.filter((r) => r.invoice)).toEqual([]);
  });
});
