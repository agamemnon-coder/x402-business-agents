// What a program proposed about a person is kept only while a person may still say yes (24 Dec 2026). The body of a
// change a key proposes names people (a new person's name and e-mail address), and it stayed in pending_changes after it
// was confirmed, refused or expired: so an erased person was still named by GET /v1/changes and by the company's export.
// Breaks if a decided, expired or erased person's proposal still names them, if a body goes while a change can still be
// confirmed, or if anything of it goes under a legal hold.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetChanges } from "../cloud/src/pendingChanges.js";
import { exportTenant } from "../cloud/src/privacy.js";
import { confirmChange, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
let t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); });
afterEach(() => c.close());
const FLEUR = { display_name: "Fleur Example", email: "fleur@example.com", role: "clerk" };
const propose = (body: unknown = FLEUR) => c.req("POST", "/v1/users", { key: t.key, body });
const idOf = (p: { json: Record<string, unknown> }) => (p.json.change as { id: string }).id;
const bodies = async () => (await c.env.sql.all<{ id: string; status: string; body: string }>("SELECT id, status, body FROM pending_changes WHERE tenant_id = ? ORDER BY proposed_at", [t.id]));
const changes = async () => JSON.stringify((await c.req("GET", "/v1/changes", { key: t.key })).json);
const hold = (on: boolean) => on
  ? c.env.sql.run("INSERT INTO legal_holds (tenant_id, reason, set_by, set_at) VALUES (?, 'a case', 'platform', ?)", [t.id, c.clock.now.toISOString()])
  : c.env.sql.run("DELETE FROM legal_holds WHERE tenant_id = ?", [t.id]);
const erase = async (id: string) => c.req("POST", `/v1/users/${id}/erase`, { key: t.session, body: {}, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });

describe("a proposed change keeps what it asked only while it waits", () => {
  it("proposed, confirmed and the person erased: neither the changes nor the export names them", async () => {
    const done = await confirmChange(c, t, await propose());
    expect(done.status).toBe(201);
    expect((await bodies())[0]).toMatchObject({ status: "confirmed", body: "" });
    expect((await erase(done.json.id as string)).status).toBe(200);
    expect(await changes()).not.toMatch(/fleur/i);
    expect(JSON.stringify(await exportTenant(c.env.sql, t.id))).not.toMatch(/fleur/i);
  });

  it("while it waits an owner still reads it all; refused, or its key gone, it is empty and says null", async () => {
    const p = await propose();
    expect(await changes()).toContain("fleur@example.com");
    expect((await c.req("POST", `/v1/changes/${idOf(p)}/reject`, { key: t.session })).status).toBe(200);
    expect((await c.req("GET", "/v1/changes", { key: t.key })).json).toMatchObject({ items: [{ status: "rejected", body: null, route: "POST /v1/users" }] });
    const q = await propose();
    await c.env.sql.run("UPDATE api_keys SET expires_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), t.id]);
    expect((await confirmChange(c, t, q)).status).toBe(409);
    expect((await bodies()).map((r) => r.body)).toEqual(["", ""]);
  });

  it("the daily job empties the expired ones and those decided before this rule, never one that still waits", async () => {
    await propose();
    await c.env.sql.run("INSERT INTO pending_changes (tenant_id, id, route, params_json, body, body_mac, confirm_challenge, proposed_by, proposed_by_user, proposed_at, expires_at, status, decided_by, decided_at, result_status) VALUES (?, 'pc_old', 'POST /v1/users', '[]', ?, 'm', NULL, 'k', NULL, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', 'confirmed', 'u', '2026-01-01T01:00:00.000Z', 201)", [t.id, JSON.stringify(FLEUR)]);
    expect(await forgetChanges(c.env.sql, c.clock.now)).toBe(1);
    expect((await bodies()).map((r) => r.body !== "")).toEqual([false, true]);
    const later = new Date(c.clock.now.getTime() + 25 * 3_600_000);
    expect(await forgetChanges(c.env.sql, later)).toBe(1);
    expect((await bodies()).every((r) => r.body === "")).toBe(true);
    expect(await forgetChanges(c.env.sql, later)).toBe(0);
  });

  it("erasing someone voids what still waits about them, and leaves one about someone else, or about a namesake for an owner to look at", async () => {
    const id = (await confirmChange(c, t, await propose())).json.id as string;
    // About them by address and by the person's id in the route; one with their name alone may be a namesake's.
    const mail = await propose({ display_name: "F.", email: "FLEUR@example.com", role: "viewer" });
    const name = await propose({ display_name: "Fleur Example", email: "other@example.com", role: "viewer" });
    const byId = await c.req("POST", `/v1/users/${id}/erase`, { key: t.key, body: {} });
    const else_ = await propose({ display_name: "Sam Other", email: "sam@example.com", role: "clerk" });
    for (const p of [mail, name, byId, else_]) expect(p.status).toBe(202);
    expect((await erase(id)).status).toBe(200);
    const by = new Map((await bodies()).map((r) => [r.id, r]));
    for (const p of [mail, byId]) { expect(by.get(idOf(p))).toMatchObject({ status: "rejected" }); expect(by.get(idOf(p))!.body).not.toMatch(/fleur/i); }
    for (const p of [name, else_]) expect(by.get(idOf(p))!).toMatchObject({ status: "pending" });
    expect((await confirmChange(c, t, mail)).status).toBe(409);
    expect((await confirmChange(c, t, else_)).status).toBe(201);
  });

  it("under a legal hold nothing is emptied, by a decision or by the job; released, the job does it", async () => {
    await hold(true);
    const ok = await confirmChange(c, t, await propose());
    expect(ok.status).toBe(201);
    await c.req("POST", `/v1/changes/${idOf(await propose({ ...FLEUR, email: "fleur2@example.com" }))}/reject`, { key: t.session });
    expect(await forgetChanges(c.env.sql, new Date(c.clock.now.getTime() + 48 * 3_600_000))).toBe(0);
    expect((await bodies()).every((r) => /fleur/i.test(r.body))).toBe(true);
    await hold(false);
    expect(await forgetChanges(c.env.sql, c.clock.now)).toBe(2);
    expect(await changes()).not.toMatch(/fleur/i);
  });
});
