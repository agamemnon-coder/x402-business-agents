// A person's rights over their pilot request (21 Dec 2026, GDPR Arts. 15, 17 and 20; docs/privacy/data-subject-requests.md):
// the owner, behind the inbox key, exports everything held for one e-mail address or reference, or erases it. Another
// person's request is never returned or touched; a wrong key is refused; the address never reaches a log line or a URL.
// Fakes only: no network.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { INBOX_KEY_MIN, PilotDesk } from "../worker/src/pilotDesk.js";
import { PILOT_REQUEST_PATH, PILOT_SUBJECT_PATH, PilotSubjectBody } from "../src/business/pilotRequest.js";
import { inboxSessionRequest } from "../worker/src/inboxSession.js";

const BASE = "https://kit11.example.workers.dev";
const TOKEN = "relay-token-for-tests";
const INBOX = "i".repeat(INBOX_KEY_MIN) + "nbox-key";
let ip = 0;

function setup() {
  const db = new Database(":memory:");
  const logs: Record<string, unknown>[] = [];
  let n = 0;
  const d = new PilotDesk(sqlOver(db), { adminToken: TOKEN, inboxKey: INBOX, now: () => new Date("2026-12-21T09:00:00Z"), reference: () => `PR-${String(++n).padStart(10, "A")}`, log: (l) => logs.push(l) });
  return { d, db, logs };
}
const send = (d: PilotDesk, body: Record<string, unknown>) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++ip}` }, body: JSON.stringify({ idempotency_key: `test-key-${String(ip).padStart(8, "0")}`, ...body }) }));
const ask = (d: PilotDesk, body: unknown, key = INBOX) => d.fetch(new Request(`${BASE}${PILOT_SUBJECT_PATH}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "cf-connecting-ip": `192.0.2.${++ip % 200}` }, body: JSON.stringify(body) }));
const count = (db: Database.Database, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

type Exported = { action: string; requests: { reference: string; name: string; email: string; phone: string | null; comments: string | null; status: string; deleted_after: string }[]; elsewhere: string };

describe("a pilot request's data-subject rights (Arts. 15, 17, 20)", () => {
  it("exports everything held for one e-mail address, without case, and nothing of another person", async () => {
    const { d, logs } = setup();
    expect((await send(d, { name: "Ada Jansen", email: "ada@northwind.example", phone: "+31 6 1234 5678", comments: "300 invoices a month" })).status).toBe(201);
    expect((await send(d, { name: "Bo Visser", email: "bo@other.example", comments: "BO-PRIVATE-NOTE" })).status).toBe(201);
    const r = await ask(d, { action: "export", email: "ADA@Northwind.example" });
    expect(r.status).toBe(200);
    const out = (await r.json()) as Exported;
    expect(out.action).toBe("export");
    expect(out.requests).toHaveLength(1);
    expect(out.requests[0]).toMatchObject({ name: "Ada Jansen", email: "ada@northwind.example", phone: "+31 6 1234 5678", comments: "300 invoices a month", status: "new" });
    expect(out.requests[0]!.deleted_after).toBe("2027-12-21T09:00:00.000Z");
    expect(JSON.stringify(out)).not.toMatch(/Bo Visser|bo@other|BO-PRIVATE-NOTE/);
    expect(out.elsewhere).toMatch(/delete those by hand/);
    // The log names the action and the count, never the address.
    const line = logs.find((l) => l.event === "pilot_subject_request")!;
    expect(line).toEqual({ level: "info", event: "pilot_subject_request", action: "export", requests: 1 });
    expect(JSON.stringify(logs.filter((l) => l.event === "pilot_subject_request"))).not.toMatch(/@/);
  });

  it("exports by reference too, and answers an empty copy for a person it holds nothing about", async () => {
    const { d } = setup();
    await send(d, { name: "Ada Jansen", email: "ada@northwind.example" });
    const byRef = (await (await ask(d, { action: "export", reference: "PR-AAAAAAAAA1" })).json()) as Exported;
    expect(byRef.requests.map((x) => x.email)).toEqual(["ada@northwind.example"]);
    const none = (await (await ask(d, { action: "export", email: "nobody@example.com" })).json()) as Exported;
    expect(none.requests).toEqual([]);
  });

  it("erases one person's requests and every row beside them, and leaves another person's untouched", async () => {
    const { d, db, logs } = setup();
    await send(d, { name: "Ada Jansen", email: "ada@northwind.example", phone: "+31 6 1234 5678" });
    await send(d, { name: "Ada J.", email: "Ada@Northwind.example", comments: "a second request" });
    await send(d, { name: "Bo Visser", email: "bo@other.example", comments: "keep me" });
    db.prepare("INSERT INTO pilot_status (ref, status, at) VALUES (?, ?, ?)").run("PR-AAAAAAAAA1", "replied", 1);
    db.prepare("INSERT INTO pilot_signin (ref, provider) VALUES (?, ?)").run("PR-AAAAAAAAA2", "github");
    db.prepare("INSERT INTO pilot_files (ref, name, size, sha256, data, at) VALUES (?, ?, ?, ?, ?, ?)").run("PR-AAAAAAAAA1", "a.pdf", 3, "00", Buffer.from("pdf"), Date.parse("2026-12-21T08:00:00Z"));
    // The pilot terms each accepted (money-path review, 21 Dec): Ada's in her export and erased with her; Bo's kept.
    for (const ref of ["PR-AAAAAAAAA1", "PR-AAAAAAAAA3"]) db.prepare("INSERT OR REPLACE INTO pilot_terms (ref, version, sha256, at) VALUES (?, ?, ?, ?)").run(ref, "pilot-terms-v1", "ab".repeat(32), Date.parse("2026-12-21T08:30:00Z"));
    const before = (await (await ask(d, { action: "export", email: "ada@northwind.example" })).json()) as { requests: { reference: string; terms_accepted: { version: string } | null }[] };
    expect(before.requests.map((x) => [x.reference, x.terms_accepted?.version ?? null])).toEqual([["PR-AAAAAAAAA1", "pilot-terms-v1"], ["PR-AAAAAAAAA2", null]]);
    const r = await ask(d, { action: "erase", email: "ada@northwind.example" });
    expect(r.status).toBe(200);
    const out = (await r.json()) as { erased: string[]; counts: Record<string, number> };
    expect(out.erased).toEqual(["PR-AAAAAAAAA1", "PR-AAAAAAAAA2"]);
    expect(out.counts).toMatchObject({ requests: 2, status: 1, signin: 1, files: 1, extra: 2, idem: 4, terms: 1 });
    expect(db.prepare("SELECT ref FROM pilot_terms").all()).toEqual([{ ref: "PR-AAAAAAAAA3" }]);
    expect(db.prepare("SELECT email FROM pilot_requests").all()).toEqual([{ email: "bo@other.example" }]);
    for (const t of ["pilot_status", "pilot_signin", "pilot_files"]) expect(count(db, t), t).toBe(0);
    // Bo's optional field stays, sealed at rest (worker/src/pilotSeal.ts), and reads as he sent it.
    expect(db.prepare("SELECT ref FROM pilot_extra").all()).toEqual([{ ref: "PR-AAAAAAAAA3" }]);
    expect(((await (await ask(d, { action: "export", email: "bo@other.example" })).json()) as Exported).requests[0]!.comments).toBe("keep me");
    expect(db.prepare("SELECT DISTINCT ref FROM pilot_idem").all()).toEqual([{ ref: "PR-AAAAAAAAA3" }]);
    expect(count(db, "pilot_requests")).toBe(1);
    // Gone for good: the export finds nothing, a second erasure erases nothing.
    expect(((await (await ask(d, { action: "export", email: "ada@northwind.example" })).json()) as Exported).requests).toEqual([]);
    expect(((await (await ask(d, { action: "erase", email: "ada@northwind.example" })).json()) as { erased: string[] }).erased).toEqual([]);
    expect(JSON.stringify(logs.filter((l) => l.event === "pilot_subject_request"))).not.toMatch(/@|Ada/);
  });

  it("refuses without the owner's key, and refuses a body that names nobody, both, or anything else", async () => {
    const { d, db } = setup();
    await send(d, { name: "Ada Jansen", email: "ada@northwind.example" });
    for (const key of ["", "wrong-key", INBOX.slice(0, -1)]) {
      const r = await ask(d, { action: "export", email: "ada@northwind.example" }, key);
      expect(r.status, key).toBe(401);
      expect(await r.text()).not.toMatch(/Ada|northwind/);
    }
    expect((await ask(d, { action: "erase", email: "ada@northwind.example" }, "wrong-key")).status).toBe(401);
    expect(count(db, "pilot_requests")).toBe(1);
    for (const bad of [{ action: "export" }, { action: "export", email: "ada@northwind.example", reference: "PR-AAAAAAAAA1" }, { action: "delete", email: "ada@northwind.example" }, { action: "export", email: "ada@northwind.example", extra: 1 }, { action: "export", email: "%" }]) {
      expect((await ask(d, bad, INBOX)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(PilotSubjectBody.safeParse({ action: "erase", reference: "PR-AAAAAAAAA1" }).success).toBe(true);
    // Never by GET: the address would travel in a URL.
    expect((await d.fetch(new Request(`${BASE}${PILOT_SUBJECT_PATH}?email=ada@northwind.example`, { headers: { authorization: `Bearer ${INBOX}` } }))).status).toBe(405);
  });

  it("matches the address exactly, never as a pattern", async () => {
    const { d, db } = setup();
    await send(d, { name: "Ada Jansen", email: "ada@northwind.example" });
    await send(d, { name: "Adam", email: "adam@northwind.example" });
    const out = (await (await ask(d, { action: "erase", email: "ad_@northwind.example" })).json()) as { erased: string[] };
    expect(out.erased).toEqual([]);
    expect(count(db, "pilot_requests")).toBe(2);
  });

  it("is an owner path the /inbox session may call", async () => {
    // With no session cookie the request goes on as it came: no key added.
    const req = new Request(`${BASE}${PILOT_SUBJECT_PATH}`, { method: "POST", headers: { "sec-fetch-site": "same-origin" } });
    const out = await inboxSessionRequest(req, { PILOT_INBOX_KEY: INBOX, RELAY_TOKEN: TOKEN }, Date.now());
    expect(out.headers.get("authorization")).toBeNull();
  });
});
