// Whom an erasure and a correction touch, and whom not (24 Dec 2026, the review of the auditor's visit): a person is
// matched by id, by e-mail address or by a whole field, never by a word in a text. Each test here failed on the first
// version, which took every word that was a name.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eraseUser } from "../cloud/src/privacy.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeAll(async () => { c = testCloud(); A = await c.tenant("match-co"); });
afterAll(() => c.close());

const labels = async () => (await c.env.sql.all<{ name: string }>("SELECT name FROM api_keys WHERE tenant_id = ? ORDER BY rowid", [A.id])).map((k) => k.name);
const make = async (name: string) => { const r = await c.req("POST", "/v1/keys", { key: A.session, body: { name, scopes: ["read"] } }); expect(r.status, JSON.stringify(r.json)).toBe(201); return r.json as { id: string; key: string }; };
const propose = async (path: string, body: unknown) => { const r = await c.req("POST", path, { key: A.key, body }); expect(r.status, JSON.stringify(r.json)).toBe(202); return (r.json.change as { id: string }).id; };
const change = async (id: string) => (await c.env.sql.first<{ status: string; decided_by: string | null; decided_at: string | null; body: string; body_mac: string }>("SELECT status, decided_by, decided_at, body, body_mac FROM pending_changes WHERE tenant_id = ? AND id = ?", [A.id, id]))!;
const erase = async (id: string) => c.req("POST", `/v1/users/${id}/erase`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });

describe("a correction of a name", () => {
  it("changes no key: a viewer who was first called Runner cannot rename the company's keys", async () => {
    await make("Runner"); await make(`Runner ${"x".repeat(70)}`);
    const before = await labels();
    const v = await addPerson(c, "match-co", A.session, "viewer", "Vera Viewer");
    for (const display_name of ["Runner", "y".repeat(100)]) expect((await c.req("POST", "/v1/me/name", { key: v.session, body: { display_name } })).status).toBe(200);
    expect(await labels()).toEqual(before);
    // An owner's correction of somebody else changes none either.
    await c.env.sql.run("UPDATE users SET display_name = 'Runner' WHERE tenant_id = ? AND id = ?", [A.id, v.id]);
    expect((await c.req("POST", `/v1/users/${v.id}/profile`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { display_name: "Vera" } })).status).toBe(200);
    expect(await labels()).toEqual(before);
  });
});

describe("an erasure", () => {
  it("erases Jan, not Jan Jansen: his proposal waits on, the word in another key's label stays and is named to the owner", async () => {
    const jan = await addPerson(c, "match-co", A.session, "viewer", "Jan");
    const whole = await make("jan"), among = await make("laptop of Jan");
    const other = await propose("/v1/users", { display_name: "Jan Jansen", email: "jan.jansen@else.example", role: "viewer" });
    const his = await propose("/v1/users", { display_name: "J.", email: "JAN@match.example", role: "accountant" }), bare = await propose("/v1/users", { display_name: "Jan", role: "viewer" });
    await c.env.sql.run("UPDATE users SET email = 'jan@match.example' WHERE tenant_id = ? AND id = ?", [A.id, jan.id]);
    const r = await erase(jan.id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await change(other)).toMatchObject({ status: "pending", decided_by: null, body: expect.stringContaining("Jan Jansen") });
    expect(r.json).toMatchObject({ changes_refused: [his], key_names_to_check: expect.arrayContaining([whole.id, among.id]), changes_to_check: [bare] });
    // A name alone may be a namesake's: that proposal waits on, whole, and every owner reads which ones to look at.
    expect(await change(bare)).toMatchObject({ status: "pending", decided_by: null, body: expect.stringContaining("Jan") });
    const left = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'person.name_left'", [A.id]);
    expect(left.map((x) => JSON.parse(x.detail_json) as unknown)).toEqual([expect.objectContaining({ person: jan.id, keys: expect.stringContaining(among.id), changes: bare, owners_told: expect.stringContaining(A.owner) })]);
    const names = Object.fromEntries((await c.env.sql.all<{ id: string; name: string }>("SELECT id, name FROM api_keys WHERE tenant_id = ?", [A.id])).map((k) => [k.id, k.name]));
    expect([names[whole.id], names[among.id]]).toEqual(["jan", "laptop of Jan"]);
    // What was asked stays, never of whom; the body's keyed hash stays on the row.
    const kept = await change(his);
    expect(kept).toMatchObject({ status: "rejected", decided_by: "purser:person_erased" });
    expect(JSON.parse(kept.body)).toEqual({ erased: true, role: "accountant" });
    expect(kept.body_mac).toMatch(/.{40}/);
    // Every owner reads which change was refused, and the erasure's record counts them on their own.
    const e = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'change.rejected'", [A.id]);
    expect(e.map((x) => JSON.parse(x.detail_json) as unknown)).toEqual([expect.objectContaining({ person: jan.id, reason: "erased", changes: his, owners_told: expect.stringContaining(A.owner) })]);
    expect((await c.env.sql.first<{ detail: string }>("SELECT detail FROM erasures WHERE tenant_id = ? AND subject = ?", [A.id, jan.id]))!.detail).toMatch(/; 1 waiting change\(s\) refused$/);
  });

  it("a person called read is in no key's list of rights", async () => {
    const read = await addPerson(c, "match-co", A.session, "viewer", "read");
    const id = await propose("/v1/keys", { name: "reports", scopes: ["read"] });
    expect((await erase(read.id)).json).toMatchObject({ changes_refused: [] });
    expect((await change(id)).status).toBe("pending");
  });

  it("never renames a key made for one purpose: a supplier called as the person keeps its binding", async () => {
    const sup = await addPerson(c, "match-co", A.session, "owner", "Bakker");
    await c.env.sql.run("INSERT INTO api_keys (tenant_id, id, name, scopes, secret_sha256, created_by, created_by_user, purpose, created_at, expires_at) VALUES (?, 'k_sup', 'A2A: Bakker', '[\"read\"]', 'x', ?, ?, 'a2a-supplier:abc', '2026-11-01', '2027-11-01')", [A.id, sup.id, sup.id]);
    expect((await erase(sup.id)).status).toBe(200);
    // Not renamed, but not passed over in silence either.
    expect((await c.env.sql.first<{ detail: string }>("SELECT detail FROM erasures WHERE tenant_id = ? AND subject = ?", [A.id, sup.id]))!.detail).toMatch(/1 other key name\(s\) hold their name and were kept: k_sup/);
    expect((await c.env.sql.first<{ name: string }>("SELECT name FROM api_keys WHERE id = 'k_sup'"))!.name).toBe("A2A: Bakker");
  });

  it("a namesake with another address, and a viewer who takes a name first, take nobody else's key or proposal with them", async () => {
    const key = await make("Payroll"), v = await addPerson(c, "match-co", A.session, "viewer", "Somebody");
    const real = await propose("/v1/users", { display_name: "Petra Payroll", email: "petra@else.example", role: "cfo" });
    expect((await c.req("POST", "/v1/me/name", { key: v.session, body: { display_name: "petra@else.example" } })).status).toBe(200);
    expect((await erase(v.id)).json).toMatchObject({ changes_refused: [], changes_to_check: [] });
    const w = await addPerson(c, "match-co", A.session, "viewer", "Petra Payroll"), x = await addPerson(c, "match-co", A.session, "viewer", "Payroll");
    expect((await erase(w.id)).json).toMatchObject({ changes_refused: [], changes_to_check: [real] });
    expect((await erase(x.id)).json).toMatchObject({ key_names_to_check: [key.id] });
    expect((await change(real)).status).toBe("pending");
    expect(await labels()).toContain("Payroll");
  });

  it("a proposed key with the name in its label is named to the owner; an expired proposal is never called refused", async () => {
    const p = await addPerson(c, "match-co", A.session, "viewer", "Ella Eerder");
    const label = await propose("/v1/keys", { name: "laptop of Ella Eerder", scopes: ["read"] }), past = await propose("/v1/users", { display_name: "Ella Eerder", email: "ella@match.example", role: "viewer" }), invite = await propose(`/v1/users/${p.id}/enrolment`, undefined);
    await c.env.sql.run("UPDATE users SET email = 'ella@match.example' WHERE tenant_id = ? AND id = ?", [A.id, p.id]);
    await c.env.sql.run("UPDATE pending_changes SET expires_at = '2026-11-01T00:00:00.000Z' WHERE tenant_id = ? AND id IN (?, ?)", [A.id, past, invite]);
    expect((await erase(p.id)).json).toMatchObject({ changes_refused: [], changes_to_check: [label] });
    expect(await change(past)).toMatchObject({ status: "pending", decided_by: null, decided_at: null, body: '{"erased":true,"role":"viewer"}' });
    expect(await change(invite)).toMatchObject({ status: "pending", decided_by: null });
  });

  it("a change confirmed while the erasure is under way keeps its decision, who took it and when", async () => {
    const p = await addPerson(c, "match-co", A.session, "viewer", "Mila Midden");
    const id = await propose("/v1/users", { display_name: "Mila Midden", email: "mila@match.example", role: "viewer" });
    await c.env.sql.run("UPDATE users SET email = 'mila@match.example' WHERE tenant_id = ? AND id = ?", [A.id, p.id]);
    const sql = { ...c.env.sql, batch: async (s: Parameters<typeof c.env.sql.batch>[0]) => {
      await c.env.sql.run("UPDATE pending_changes SET status = 'confirmed', decided_by = 'u_boss', decided_at = '2026-11-10T09:00:00.000Z' WHERE tenant_id = ? AND id = ?", [A.id, id]);
      await c.env.sql.batch(s);
    } };
    const out = await eraseUser(sql, A.id, p.id, A.owner, c.clock.now);
    expect(await change(id)).toMatchObject({ status: "confirmed", decided_by: "u_boss", decided_at: "2026-11-10T09:00:00.000Z", body: '{"erased":true,"role":"viewer"}' });
    expect(out.changes_refused).toEqual([]);
    expect((await c.env.sql.first<{ detail: string }>("SELECT detail FROM erasures WHERE tenant_id = ? AND subject = ?", [A.id, p.id]))!.detail).toMatch(/; 0 waiting change\(s\) refused$/);
  });

  it("the feedback a person sent with a key they made is in their copy and goes with them; another's stays", async () => {
    const o = await addPerson(c, "match-co", A.session, "owner", "Olga Owner");
    await c.env.sql.run("INSERT INTO api_keys (tenant_id, id, name, scopes, secret_sha256, created_by, created_by_user, created_at, expires_at) VALUES (?, 'k_olga', 'books', '[\"read\"]', 'y', ?, ?, '2026-11-01', '2027-11-01')", [A.id, o.id, o.id]);
    for (const [id, by] of [["fb_1", "k_olga"], ["fb_2", A.owner]] as const) await c.env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, ?, ?, ?, '2026-11-09')", [A.id, id, by, `note ${id}`]);
    // An alert address this Worker cannot open: the copy says that there is one, not that there is none.
    await c.env.sql.run("UPDATE users SET email = 'olga@else.example' WHERE tenant_id = ? AND id = ?", [A.id, o.id]);
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_x', 'email', 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '2026-11-01', 'x')", [A.id]);
    const copy = (await c.req("GET", "/v1/me/data", { key: o.session })).json as { messages: { text: string }[]; alert_addresses_not_opened: number };
    expect(copy.messages.map((f) => f.text)).toEqual(["note fb_1"]);
    expect(copy.alert_addresses_not_opened).toBe(1);
    expect((await erase(o.id)).status).toBe(200);
    expect((await c.env.sql.all<{ id: string }>("SELECT id FROM pilot_feedback WHERE tenant_id = ?", [A.id])).map((f) => f.id)).toEqual(["fb_2"]);
  });

  it("what still holds the name reaches the owners, also when the engine's step fails; the console shows it", async () => {
    const p = await addPerson(c, "match-co", A.session, "viewer", "Nora Later"), key = await make("phone of Nora Later");
    const real = c.env.engine!;
    c.env.engine = ((id: string) => ({ ...real(id), forgetPasskey: async () => { throw new Error("down"); } })) as unknown as typeof real;
    try { expect((await erase(p.id)).status).toBe(502); } finally { c.env.engine = real; }
    const told = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'person.name_left'", [A.id]);
    expect(told.map((x) => JSON.parse(x.detail_json) as Record<string, unknown>).filter((x) => x.person === p.id)).toEqual([expect.objectContaining({ keys: key.id, changes: null })]);
    expect(readFileSync("cloud/src/console.ts", "utf8")).toMatch(/r\.key_names_to_check.*r\.changes_to_check.*cs\.erase_left/);
  });
});
