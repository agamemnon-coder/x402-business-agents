// A person who no longer works here hears of no payment (24 Dec 2026). Deactivating ended their sessions and keys, but
// their own e-mail address stayed an alert target: they went on reading every payee and amount that waited, until they
// were also erased. Breaks if the address stays, if another person's or a shared address goes with it, or if the owner
// is not told which targets are left for them to look at (a phone or a chat names no person).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { liveTargetsOf } from "../cloud/src/alerts.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, b: TestPerson;
beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("leaver");
  b = await addPerson(c, "leaver", A.session, "accountant", "Bea Books");
  await c.env.sql.run("UPDATE users SET email = 'Bea@example.com' WHERE id = ?", [b.id]);
});
afterEach(() => c.close());
const asOwner = async (method: string, path: string, body?: unknown) => c.req(method, path, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), ...(body !== undefined ? { body } : {}) });
const add = async (channel: string, target: string) => { const r = await asOwner("POST", "/v1/alerts/targets", { channel, target }); expect(r.status, JSON.stringify(r.json)).toBe(201); };
const later = () => new Date(c.clock.now.getTime() + 48 * 3_600_000);
const hears = async () => (await liveTargetsOf(c.env.sql, A.id, later())).map((t) => t.target).sort();

describe("deactivating someone who hears the alerts", () => {
  it("their address goes with their access; everyone else's stays, and the owner reads what is left, masked", async () => {
    await add("email", "bea@example.com");
    await add("email", "owner@example.com");
    await add("whatsapp", "+31612345678");
    const r = await asOwner("POST", `/v1/users/${b.id}/deactivate`, {});
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await hears()).toEqual(["+31612345678", "owner@example.com"]);
    expect(r.json).toMatchObject({ alert_targets_removed: 1, alert_targets_left: expect.arrayContaining([{ channel: "email", to: "o***@example.com" }, expect.objectContaining({ channel: "whatsapp" })]) as unknown });
    expect(JSON.stringify(r.json)).not.toMatch(/owner@example|612345678/);
    const events = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string; detail: Record<string, unknown> }[];
    expect(events.find((e) => e.kind === "alert.target_removed")?.detail).toMatchObject({ channel: "email", to: "b***@example.com", person: b.id });
    // Reactivated, they hear nothing until an owner adds the address again (and it waits out its own delay).
    expect((await asOwner("POST", `/v1/users/${b.id}/reactivate`, {})).status).toBe(200);
    expect(await hears()).toHaveLength(2);
  });

  it("says so when nobody is alerted any more", async () => {
    await add("email", "bea@example.com");
    const r = await asOwner("POST", `/v1/users/${b.id}/deactivate`, {});
    expect(r.json).toMatchObject({ alert_targets_removed: 1, alert_targets_left: [], alerts_note: expect.stringMatching(/nobody/) as string });
  });

  it("an address someone else still here has too stays; a deactivation that is refused removes nothing", async () => {
    await add("email", "bea@example.com");
    await c.env.sql.run("UPDATE users SET email = 'bea@example.com' WHERE id = ?", [A.owner]);
    expect((await asOwner("POST", `/v1/users/${A.owner}/deactivate`, {})).status).toBe(409);
    expect(await hears()).toEqual(["bea@example.com"]);
    expect((await asOwner("POST", `/v1/users/${b.id}/deactivate`, {})).json).toMatchObject({ alert_targets_removed: 0 });
    expect(await hears()).toEqual(["bea@example.com"]);
  });
});
