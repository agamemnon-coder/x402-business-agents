// The company's own record of data breaches (GDPR Art. 33(5)), with the 72-hour clock of Art. 33(1), and Purser's own
// notice to a company whose data a breach at Purser touched (Art. 33(2)): cloud/src/incidents.ts.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { INCIDENT_SCHEMA, NOTIFY_HOURS } from "../cloud/src/incidents.js";
import { resealAll } from "../cloud/src/sealedFields.js";
import { exportTenant, purgeExpired } from "../cloud/src/privacy.js";
import { ADMIN_TOKEN, addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("alpha"); B = await c.tenant("bravo"); });
afterEach(() => c.close());

const at = (hours: number) => new Date(c.clock.now.getTime() + hours * 3_600_000).toISOString();
const OPEN = () => ({ aware_at: at(-2), what: "A laptop with the payroll export was lost on a train.", data: ["contact", "bank"], people_about: 12, records_about: 12, effects: "Someone could try to misuse a bank account number.", done: "The laptop was wiped from a distance." });
type Item = { id: string; status: string; source: string; aware_at: string; due_at: string; late: boolean; lines: { kind: string; by: string; what?: string; reason?: string; reference?: string }[]; notice_text: { en: string; nl: string } };
const list = async (key = A.session) => (await c.req("GET", "/v1/incidents", { key })).json as unknown as { hours: number; items: Item[] };
const open = async (body: Record<string, unknown> = OPEN(), key = A.session) => c.req("POST", "/v1/incidents", { key, body });
const line = (id: string, body: Record<string, unknown>, key = A.session) => c.req("POST", `/v1/incidents/${id}/lines`, { key, body });

describe("the honest use", () => {
  it("an owner writes a breach down; the clock runs 72 hours from when they knew; reported with a reference ends it", async () => {
    const r = await open();
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const id = r.json.id as string;
    let i = (await list()).items[0]!;
    expect(i).toMatchObject({ id, status: "running", source: "company", aware_at: at(-2), late: false });
    expect(Date.parse(i.due_at) - Date.parse(i.aware_at)).toBe(NOTIFY_HOURS * 3_600_000);
    // Home asks only whether a clock runs, without the text.
    const home = await c.req("GET", "/v1/incidents?running=1", { key: A.session });
    expect(home.json).toEqual({ hours: NOTIFY_HOURS, running: [{ id, due_at: i.due_at, source: "company" }] });
    expect((await line(id, { kind: "added", what: "It was 14 people, not 12.", people_about: 14 })).status).toBe(201);
    expect((await line(id, { kind: "reported", reported_at: at(0), reference: "AP-2026-1234" })).status).toBe(201);
    i = (await list()).items[0]!;
    expect(i.status).toBe("reported");
    expect(i.lines.map((l) => l.kind)).toEqual(["opened", "added", "reported"]);
    expect(i.lines[0]!.what).toMatch(/laptop/);
    expect((await c.req("GET", "/v1/incidents?running=1", { key: A.session })).json.running).toEqual([]);
  });

  it("the ready text holds the four points of Art. 33(3), in English and Dutch, and leaves what is unknown open", async () => {
    await open();
    const t = (await list()).items[0]!.notice_text;
    for (const s of ["About 12 people", "bank account", "misuse a bank account", "wiped from a distance", "[fill in"]) expect(t.en).toContain(s);
    for (const s of ["Ongeveer 12 mensen", "rekeningnummer", "[vul in"]) expect(t.nl).toContain(s);
    expect(t.en).toMatch(/1\..*\n[\s\S]*2\.[\s\S]*3\.[\s\S]*4\./);
    // Not Purser's report: the company sends it itself.
    expect(t.en).not.toMatch(/Purser/);
  });

  it("the CFO may write and read it too, every owner is told that one was opened, never what it says", async () => {
    const cfo = await addPerson(c, "alpha", A.session, "cfo", "Carla");
    expect((await open(OPEN(), cfo.session)).status).toBe(201);
    const ev = await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'incident.opened'", [A.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.detail_json).not.toMatch(/laptop|payroll/);
  });

  it("not reported, with a reason, ends the clock; a later report may still follow", async () => {
    const id = (await open()).json.id as string;
    expect((await line(id, { kind: "not_reported", reason: "The disk was encrypted and the key is safe." })).status).toBe(201);
    expect((await list()).items[0]!.status).toBe("not_reported");
    expect((await line(id, { kind: "reported", reported_at: at(0), reference: "AP-1" })).status).toBe(201);
    expect((await list()).items[0]!.status).toBe("reported");
    // The other way round is refused: what was sent stays sent.
    expect((await line(id, { kind: "not_reported", reason: "We changed our mind." })).status).toBe(409);
  });
});

describe("the refusals", () => {
  it("another company's entry is a 404, read or written", async () => {
    const id = (await open()).json.id as string;
    expect((await line(id, { kind: "added", what: "Mine now?" }, B.session)).status).toBe(404);
    expect((await list(B.session)).items).toEqual([]);
    expect((await list()).items[0]!.lines).toHaveLength(1);
  });

  it("a key, a viewer, a clerk and an accountant read and write nothing", async () => {
    const id = (await open()).json.id as string;
    const who = [A.key, ...(await Promise.all((["viewer", "clerk", "accountant"] as const).map(async (r) => (await addPerson(c, "alpha", A.session, r)).session)))];
    for (const key of who) {
      expect((await c.req("GET", "/v1/incidents", { key })).status).toBe(403);
      expect((await c.req("GET", "/v1/incidents?running=1", { key })).status).toBe(403);
      expect((await open(OPEN(), key)).status).toBe(403);
      expect((await line(id, { kind: "added", what: "x more" }, key)).status).toBe(403);
    }
  });

  it("aware in the future, not reported without a reason, reported without a reference, and late without why", async () => {
    expect((await open({ ...OPEN(), aware_at: at(1) })).status).toBe(400);
    expect((await open({ ...OPEN(), what: "" })).status).toBe(400);
    const id = (await open({ ...OPEN(), aware_at: at(-80) })).json.id as string;
    expect((await list()).items[0]!.late).toBe(true);
    expect((await line(id, { kind: "not_reported" })).status).toBe(400);
    expect((await line(id, { kind: "reported", reported_at: at(0) })).status).toBe(400);
    expect((await line(id, { kind: "reported", reported_at: at(2), reference: "AP-1", late_reason: "We found it late." })).status).toBe(400);
    expect((await line(id, { kind: "reported", reported_at: at(-90), reference: "AP-1" })).status).toBe(400);
    const late = await line(id, { kind: "reported", reported_at: at(0), reference: "AP-1" });
    expect(late.status).toBe(400);
    expect(late.json.error).toMatch(/72 hours/);
    expect((await line(id, { kind: "reported", reported_at: at(0), reference: "AP-1", late_reason: "The person was on leave." })).status).toBe(201);
  });

  it("no route changes or deletes an entry, and the database refuses it too", async () => {
    expect(ROUTES.filter((r) => /\/incidents/.test(r.path)).map((r) => `${r.method} ${r.path}`).sort()).toEqual(["GET /v1/incidents", "POST /v1/incidents", "POST /v1/incidents/{id}/lines"]);
    await open();
    await expect(c.env.sql.run("UPDATE incident_entries SET aware_at = ? WHERE tenant_id = ?", [at(0), A.id])).rejects.toThrow(/append-only/);
    await expect(c.env.sql.run("DELETE FROM incident_entries WHERE tenant_id = ?", [A.id])).rejects.toThrow(/kept/);
    expect((await list()).items).toHaveLength(1);
  });
});

describe("Purser tells a company whose data a breach at Purser touched", () => {
  const notice = (over: Record<string, unknown> = {}) => ({ confirm_name: "alpha test company", reference: "INC-2026-001", aware_at: at(-5), what: "A backup file could be read by a wrong key.", data: ["invoice", "bank"], effects: "Bank account numbers of suppliers could be seen.", done: "The key was replaced.", propose: "Look out for false invoices.", unknown: "How long it was open.", ...over });
  const send = (id: string, b = notice(), key: string = ADMIN_TOKEN) => c.req("POST", `/v1/admin/tenants/${id}/breach-notice`, { key, body: b });

  it("opens an entry there, its clock from this notice, and tells every owner in the template's words", async () => {
    const mails: { to: string; subject: string; text: string }[] = [];
    c.env.alerts = { email: { send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { ok: true }; } } } as unknown as NonNullable<TestCloud["env"]["alerts"]>;
    await c.env.sql.run("UPDATE users SET email = 'owner@alpha.example' WHERE id = ?", [A.owner]);
    const r = await send(A.id);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const i = (await list()).items[0]!;
    expect(i).toMatchObject({ source: "purser", status: "running", aware_at: c.clock.now.toISOString() });
    expect(i.lines[0]!.what).toMatch(/backup file/);
    expect(mails).toHaveLength(1);
    for (const s of ["clause 8", "You are the controller", "When we became aware", "backup file", "Not known yet"]) expect(mails[0]!.text).toContain(s);
    expect((await list(B.session)).items).toEqual([]);
    // More becomes known: a next line in the same entry.
    const more = await send(A.id, { ...notice({ what: "It was open for two days." }), incident: r.json.incident as string });
    expect(more.status).toBe(201);
    expect((await list()).items[0]!.lines.map((l) => l.kind)).toEqual(["opened", "added"]);
  });

  it("refuses a wrong name, the owner, a key, and an entry that is not this company's own from Purser", async () => {
    expect((await send(A.id, notice({ confirm_name: "bravo test company" }))).status).toBe(400);
    for (const key of [A.session, A.key]) expect([401, 403]).toContain((await send(A.id, notice(), key)).status);
    expect((await send("t_nosuchcompany")).status).toBe(404);
    const own = (await open()).json.id as string;
    expect((await send(A.id, { ...notice(), incident: own })).status).toBe(404);
    expect((await list()).items).toHaveLength(1);
  });
});

describe("how it is kept", () => {
  it("the words are sealed in the database, open in the company's export, stay sealed after a reseal, and go with the purge", async () => {
    await open();
    const row = (await c.env.sql.first<Record<string, unknown>>("SELECT * FROM incident_entries WHERE tenant_id = ?", [A.id]))!;
    expect(JSON.stringify(row)).not.toMatch(/laptop|payroll|misuse/);
    await resealAll(c.env.sql, c.clock.now);
    expect((await list()).items[0]!.lines[0]!.what).toMatch(/laptop/);
    const ex = JSON.stringify((await exportTenant(c.env.sql, A.id)).incident_entries);
    expect(ex).toMatch(/laptop/);
    expect(ex).not.toMatch(/text_sealed/);
    await c.env.sql.run("UPDATE tenants SET closed_at = ?, purge_after = '2026-01-01' WHERE id = ?", [c.clock.now.toISOString(), A.id]);
    expect(await purgeExpired(c.env.sql, c.env.blobs, c.clock.now)).toEqual([A.id]);
    expect(await c.env.sql.all("SELECT id FROM incident_entries WHERE tenant_id = ?", [A.id])).toEqual([]);
  });

  it("the migration holds the same statements as the code", () => {
    const m = readFileSync(new URL("../cloud/migrations/0067_incidents.sql", import.meta.url), "utf8");
    for (const s of INCIDENT_SCHEMA) expect(m).toContain(s);
  });
});
