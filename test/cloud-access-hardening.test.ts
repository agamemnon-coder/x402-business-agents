// Access hardening in Purser Cloud (5 Dec 2026; docs/controls.md A4f, A8; ASVS V1.2.4, V2.5.5):
//   A4f  step-up is on by default, for a new company and for one whose "off" predates the new default; a policy, limit,
//        payee, role or key change needs a fresh passkey check always; an API key (admin scope or not) only PROPOSES a
//        key, a person, an enrolment, an erasure or a pinned sync key, and a signed-in owner's fresh passkey assertion
//        confirms it, once, before it expires; a key revoking a key (a tightening) still works on its own.
//   A8   an optional IP allowlist for the company's API keys, fail closed when set: a key call from another address, or
//        with none, is refused; sessions are not held to it; only a signed-in owner with a fresh assertion sets it.
//   V2.5.5 the person whose passkey changed is told by e-mail too, not only the owners.
// Each refusal is tested beside the success.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STEP_UP_HEADER, STEP_UP_OFF_CHOSEN, stepUpOn } from "../cloud/src/stepUp.js";
import { PENDING_CHANGE_TTL_MS } from "../cloud/src/pendingChanges.js";
import { inRanges, parseRange } from "../cloud/src/keyNetwork.js";
import { tellEveryOwner } from "../cloud/src/ownerNotice.js";
import { addPerson, confirmChange, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { c = testCloud(); t = await c.tenant("acme"); });
afterEach(() => c.close());
const later = (min: number) => { c.clock.now = new Date(c.clock.now.getTime() + min * 60_000); };
const up = (session = t.session) => stepUpHeaders(c, session, t.ownerPasskey);
const IP = { "cf-connecting-ip": "198.51.100.7" };

describe("A4f: step-up on by default", () => {
  it("is on for a new company, and an old 'off' (before the new default) reads as on", async () => {
    expect((await c.req("GET", "/v1/security/settings", { key: t.session })).json).toEqual({ step_up: true });
    // A row written before 5 Dec that said off: the old default, read as on (the D1 migration 0021 writes it on too).
    await c.env.sql.run("INSERT INTO security_settings (tenant_id, id, step_up, updated_at, updated_by) VALUES (?, 'main', 0, '2026-11-20T00:00:00.000Z', 'u_old')", [t.id]);
    expect(await stepUpOn(c.env.sql, t.id)).toBe(true);
    await c.env.sql.run("UPDATE security_settings SET step_up = ? WHERE tenant_id = ?", [STEP_UP_OFF_CHOSEN, t.id]);
    expect(await stepUpOn(c.env.sql, t.id)).toBe(false);
  });

  it("asks a session older than five minutes for a fresh passkey check before a sensitive setting", async () => {
    later(6);
    const r = await c.req("POST", "/v1/company", { key: t.session, body: { name: "Acme renamed" } });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/company", { key: t.session, headers: await up(), body: { name: "Acme renamed" } })).status).toBeLessThan(300);
  });

  it("a key or role change needs a fresh check even when an owner switched step-up off", async () => {
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, headers: await up(), body: { step_up: false } })).json).toEqual({ step_up: false });
    later(6);
    for (const [path, body] of [["/v1/keys", { name: "late", scopes: ["read"] }], ["/v1/users", { display_name: "Late Person", role: "viewer" }]] as const) {
      const r = await c.req("POST", path, { key: t.session, body });
      expect(r.json.code, path).toBe("step_up_required");
      expect((await c.req("POST", path, { key: t.session, headers: await up(), body })).status, path).toBe(201);
    }
    // Not a control route: the owner's choice of off holds there.
    expect((await c.req("POST", "/v1/company", { key: t.session, body: { name: "Acme again" } })).status).toBeLessThan(300);
  });
});

describe("A4f: an admin API key only proposes", () => {
  it("a key proposing a new admin key changes nothing until an owner confirms with a passkey; the secret goes to the owner", async () => {
    const before = (await c.req("GET", "/v1/keys", { key: t.session })).json.items as unknown[];
    const p = await c.req("POST", "/v1/keys", { key: t.key, body: { name: "erp", scopes: ["read", "admin"] } });
    expect(p.status).toBe(202);
    expect(p.json.code).toBe("confirmation_required");
    expect(JSON.stringify(p.json)).not.toMatch(/pck_/);
    expect(((await c.req("GET", "/v1/keys", { key: t.session })).json.items as unknown[]).length).toBe(before.length);
    const listed = (await c.req("GET", "/v1/changes", { key: t.session })).json.items as { id: string; status: string; route: string; body: unknown }[];
    expect(listed[0]).toMatchObject({ status: "pending", route: "POST /v1/keys", body: { name: "erp", scopes: ["read", "admin"] } });
    const ok = await confirmChange(c, t, p);
    expect(ok.status).toBe(201);
    expect(ok.json.api_key).toMatch(/^pck_/);
    expect(((await c.req("GET", "/v1/keys", { key: t.session })).json.items as unknown[]).length).toBe(before.length + 1);
    // Every owner reads the proposal and the confirmation.
    const kinds = ((await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string }[]).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["change.proposed", "change.confirmed"]));
  });

  it("refuses to run a change twice, after a refusal, or after it expired", async () => {
    const p = await c.req("POST", "/v1/users", { key: t.key, body: { display_name: "Fleur", role: "cfo" } });
    expect(p.status).toBe(202);
    expect((await confirmChange(c, t, p)).status).toBe(201);
    const again = await confirmChange(c, t, p);
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("change_not_pending");

    const q = await c.req("POST", "/v1/users", { key: t.key, body: { display_name: "Mallory", role: "cfo" } });
    const id = (q.json.change as { id: string }).id;
    expect((await c.req("POST", `/v1/changes/${id}/reject`, { key: t.session })).status).toBe(200);
    expect((await confirmChange(c, t, q)).status).toBe(409);

    const old = await c.req("POST", "/v1/users", { key: t.key, body: { display_name: "Late", role: "cfo" } });
    later(PENDING_CHANGE_TTL_MS / 60_000 + 1);
    const fresh = await (async () => { const { signIn } = await import("./support/cloud.js"); return signIn(c, "acme", t.ownerPasskey); })();
    const r = await confirmChange(c, { session: fresh, ownerPasskey: t.ownerPasskey }, old);
    expect(r.status).toBe(409);
    const people = ((await c.req("GET", "/v1/users", { key: fresh })).json.items as { display_name: string }[]).map((u) => u.display_name);
    expect(people).toContain("Fleur");
    expect(people).not.toContain("Mallory");
    expect(people).not.toContain("Late");
  });

  it("never lets a key confirm, and never lets a session confirm without a fresh passkey assertion", async () => {
    const p = await c.req("POST", "/v1/keys", { key: t.key, body: { name: "x", scopes: ["read"] } });
    const id = (p.json.change as { id: string }).id;
    expect((await c.req("POST", `/v1/changes/${id}/confirm`, { key: t.key })).status).toBe(403);
    // A session fresh from sign-in is not enough: a stolen session is itself a fresh sign-in.
    expect((await c.req("POST", `/v1/changes/${id}/confirm`, { key: t.session })).json.code).toBe("step_up_required");
    const cfo = await addPerson(c, "acme", t.session, "cfo");
    const asCfo = await c.req("POST", `/v1/changes/${id}/confirm`, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) });
    expect(asCfo.status).toBe(403);
    expect((await c.req("GET", "/v1/changes", { key: t.session })).json.items).toEqual(expect.arrayContaining([expect.objectContaining({ id, status: "pending" })]));
  });

  it("a key cannot propose a role, an enrolment or an erasure that runs on its own; a bad body is refused at once", async () => {
    const cfo = await addPerson(c, "acme", t.session, "cfo");
    for (const [path, body] of [["/v1/users", { display_name: "Second owner", role: "owner" }], [`/v1/users/${cfo.id}/enrolment`, undefined], [`/v1/users/${cfo.id}/erase`, undefined]] as const) {
      const r = await c.req("POST", path, { key: t.key, ...(body ? { body } : {}) });
      expect(r.status, path).toBe(202);
    }
    expect(((await c.req("GET", "/v1/users", { key: t.session })).json.items as { role: string; erased_at: string | null }[]).filter((u) => u.role === "owner").length).toBe(1);
    expect((await c.req("GET", "/v1/me", { key: cfo.session })).status).toBe(200);
    expect((await c.req("POST", "/v1/keys", { key: t.key, body: { name: "x", scopes: ["root"] } })).status).toBe(400);
    expect((await c.req("POST", "/v1/keys", { key: t.key, raw: "{not json" })).status).toBe(400);
  });

  it("a key in another company cannot see or confirm this company's changes", async () => {
    const B = await c.tenant("bravo");
    const p = await c.req("POST", "/v1/keys", { key: t.key, body: { name: "x", scopes: ["read"] } });
    const id = (p.json.change as { id: string }).id;
    expect(((await c.req("GET", "/v1/changes", { key: B.session })).json.items as unknown[]).length).toBe(0);
    const r = await c.req("POST", `/v1/changes/${id}/confirm`, { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey) });
    expect(r.status).toBe(404);
    expect((await c.req("POST", `/v1/changes/${id}/reject`, { key: B.key })).status).toBe(404);
  });

  it("caps the changes waiting at once: a key cannot fill the table or flood the owners", async () => {
    for (let i = 0; i < 50; i++) expect((await c.req("POST", "/v1/users", { key: t.key, body: { display_name: `P ${i}`, role: "viewer" } })).status).toBe(202);
    const r = await c.req("POST", "/v1/users", { key: t.key, body: { display_name: "One too many", role: "viewer" } });
    expect(r.status).toBe(429);
    expect(r.json.code).toBe("too_many_pending_changes");
  });

  it("keeps the tighten-only path: a key still revokes a key", async () => {
    const made = await c.req("POST", "/v1/keys", { key: t.session, body: { name: "reader", scopes: ["read"] } });
    expect((await c.req("DELETE", `/v1/keys/${made.json.id as string}`, { key: t.key })).json).toMatchObject({ revoked: true });
  });
});

describe("A8: the IP allowlist for the company's API keys", () => {
  it("parses ranges, refuses a bad one or one wide enough to mean everyone", () => {
    expect(inRanges("198.51.100.7", [parseRange("198.51.100.0/24")])).toBe(true);
    expect(inRanges("198.51.101.7", [parseRange("198.51.100.0/24")])).toBe(false);
    expect(inRanges("2001:db8::1", [parseRange("2001:db8::/48")])).toBe(true);
    expect(inRanges("::ffff:198.51.100.7", [parseRange("198.51.100.7")])).toBe(true);
    expect(inRanges("not an ip", [parseRange("198.51.100.0/24")])).toBe(false);
    for (const bad of ["0.0.0.0/0", "10.0.0.0/7", "::/0", "300.1.1.1", "1.2.3.4/33", "example.com"]) expect(() => parseRange(bad), bad).toThrow();
  });

  it("refuses key calls from elsewhere, or with no address, once set; sessions are not held to it", async () => {
    expect((await c.req("GET", "/v1/invoices", { key: t.key })).status).toBe(200);
    const set = await c.req("POST", "/v1/security/ip-allowlist", { key: t.session, headers: await up(), body: { cidrs: ["198.51.100.0/24"] } });
    expect(set.json).toEqual({ cidrs: ["198.51.100.0/24"], enforced: true });
    expect((await c.req("GET", "/v1/invoices", { key: t.key, headers: IP })).status).toBe(200);
    const away = await c.req("GET", "/v1/invoices", { key: t.key, headers: { "cf-connecting-ip": "203.0.113.9" } });
    expect(away.status).toBe(403);
    expect(away.json.code).toBe("ip_not_allowed");
    expect((await c.req("GET", "/v1/invoices", { key: t.key })).json.code).toBe("ip_not_allowed");
    expect((await c.req("GET", "/v1/invoices", { key: t.session, headers: { "cf-connecting-ip": "203.0.113.9" } })).status).toBe(200);
    const kinds = ((await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string }[]).map((e) => e.kind);
    expect(kinds).toContain("security.ip_allowlist_set");
  });

  it("fails closed when the stored list cannot be read", async () => {
    await c.req("POST", "/v1/security/ip-allowlist", { key: t.session, headers: await up(), body: { cidrs: ["198.51.100.0/24"] } });
    await c.env.sql.run("UPDATE key_ip_allowlist SET cidrs = 'not json' WHERE tenant_id = ?", [t.id]);
    const r = await c.req("GET", "/v1/invoices", { key: t.key, headers: IP });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe("ip_allowlist_unreadable");
  });

  it("only a signed-in owner with a fresh passkey assertion sets or clears it; never a key", async () => {
    expect((await c.req("POST", "/v1/security/ip-allowlist", { key: t.key, headers: IP, body: { cidrs: [] } })).status).toBe(403);
    expect((await c.req("POST", "/v1/security/ip-allowlist", { key: t.session, body: { cidrs: ["198.51.100.0/24"] } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/security/ip-allowlist", { key: t.session, headers: await up(), body: { cidrs: ["0.0.0.0/0"] } })).status).toBe(400);
    expect((await c.req("POST", "/v1/security/ip-allowlist", { key: t.session, headers: await up(), body: { cidrs: [] } })).json).toEqual({ cidrs: [], enforced: false });
    expect((await c.req("GET", "/v1/invoices", { key: t.key })).status).toBe(200);
  });

  it("one company's list never applies to another company's keys", async () => {
    const B = await c.tenant("bravo");
    await c.req("POST", "/v1/security/ip-allowlist", { key: t.session, headers: await up(), body: { cidrs: ["198.51.100.0/24"] } });
    expect((await c.req("GET", "/v1/invoices", { key: B.key, headers: { "cf-connecting-ip": "203.0.113.9" } })).status).toBe(200);
  });
});

describe("V2.5.5: the person whose factor changed is told too", () => {
  it("e-mails a non-owner whose passkey was removed, as well as the owners", async () => {
    const sent: { to: string; subject: string }[] = [];
    const cfo = await addPerson(c, "acme", t.session, "cfo");
    await c.env.sql.run("UPDATE users SET email = 'cfo@acme.example' WHERE tenant_id = ? AND id = ?", [t.id, cfo.id]);
    await c.env.sql.run("UPDATE users SET email = 'owner@acme.example' WHERE tenant_id = ? AND id = ?", [t.id, t.owner]);
    const out = await tellEveryOwner({ sql: c.env.sql, alerts: { email: { send: async (m: { to: string; subject: string }) => { sent.push(m); return { ok: true }; } } } as never }, t.id,
      { kind: "passkey.removed", actor: t.owner, detail: { person: cfo.id, route: "DELETE /v1/users/{id}/passkeys/{credential}" }, hook: "security.passkey.removed" }, c.clock.now);
    expect(sent.map((m) => m.to).sort()).toEqual(["cfo@acme.example", "owner@acme.example"]);
    expect(out.emails.map((e) => e.status)).toEqual(["sent", "sent"]);
    // A notice that is not about that person's own factor is not sent to them.
    sent.length = 0;
    await tellEveryOwner({ sql: c.env.sql, alerts: { email: { send: async (m: { to: string; subject: string }) => { sent.push(m); return { ok: true }; } } } as never }, t.id,
      { kind: "payment.cancelled", actor: t.owner, detail: { person: cfo.id }, hook: "security.payment_cancelled" }, c.clock.now);
    expect(sent.map((m) => m.to)).toEqual(["owner@acme.example"]);
  });
});

it("the step-up header name is the console's", () => expect(STEP_UP_HEADER).toBe("x-purser-step-up"));
