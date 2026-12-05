// Red team round 4 (cloud, 9 November): API keys. A key a key made (before 5 Dec; since then a key only proposes one,
// A4f) dies with its maker; a key minted
// while its person is erased never outlives them; an owner enrolment racing an owner's erasure is checked at commit.
import { describe, expect, it } from "vitest";
import type { Sql, SqlValue } from "../cloud/src/store.js";
import { legacyChildKey, testCloud } from "./support/cloud.js";

describe("red team 4, cloud keys", () => {
  it("2: a key no longer makes a key (it only proposes one); a chain a key made before is revoked with its maker", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const short = await c.req("POST", "/v1/keys", { key: t.session, body: { name: "erp, 1 day, admin only", scopes: ["admin"], expires_in_days: 1 } });
      const sk = short.json.api_key as string;
      // Since 5 Dec (A4f): a key gets a proposal, never a key, and never one wider than itself; an owner's passkey decides.
      const wider = await c.req("POST", "/v1/keys", { key: sk, body: { name: "wider", scopes: ["read", "sync", "admin"], expires_in_days: 365 } });
      expect(wider.status).toBe(403);
      expect(JSON.stringify(wider.json)).not.toMatch(/pck_/);
      const same = await c.req("POST", "/v1/keys", { key: sk, body: { name: "same", scopes: ["admin"], expires_in_days: 365 } });
      expect(same.status).toBe(202);
      expect(JSON.stringify(same.json)).not.toMatch(/pck_/);
      // A chain made before then (rows as the old route wrote them) still dies with its maker.
      const ck = await legacyChildKey(c, sk, ["admin"]);
      const gk = await legacyChildKey(c, ck, ["admin"]);
      const rev = await c.req("DELETE", `/v1/keys/${short.json.id}`, { key: t.key });
      expect(rev.json.also_revoked).toEqual(expect.arrayContaining([/^pck_(k[A-Za-z0-9]{12})_/.exec(ck)![1], /^pck_(k[A-Za-z0-9]{12})_/.exec(gk)![1]]));
      expect((await c.req("GET", "/v1/me", { key: ck })).status).toBe(401);
      expect((await c.req("GET", "/v1/me", { key: gk })).status).toBe(401);
    } finally { c.close(); }
  });

  it("2b: a child key stops working when its maker is revoked, even with no cascade (rows from before it)", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const parent = await c.req("POST", "/v1/keys", { key: t.session, body: { name: "p", scopes: ["read", "admin"] } });
      const child = await legacyChildKey(c, parent.json.api_key as string, ["read"]);
      expect((await c.req("GET", "/v1/invoices", { key: child })).status).toBe(200);
      await c.env.sql.run("UPDATE api_keys SET revoked_at = ? WHERE id = ?", [c.clock.now.toISOString(), parent.json.id as string]);
      expect((await c.req("GET", "/v1/invoices", { key: child })).status).toBe(401);
    } finally { c.close(); }
  });

  for (const mode of ["natural", "gated"] as const) {
    it(`1 (${mode}): a key minted while its person is erased never works, and no owner passkey can be had with it`, async () => {
      const c = testCloud();
      try {
        // The owner has a passkey (the test company's first run made it). Since 5 Dec (A4f) a key only proposes a key or
        // an erasure, so the race is the owner's own session minting a key while that owner is erased.
        const t = await c.tenant("acme");
        const o2 = await c.req("POST", "/v1/users", { key: t.session, body: { display_name: "second owner", role: "owner" } });
        let release: () => void = () => {};
        if (mode === "gated") {
          const sql = c.env.sql; const held = new Promise<void>((r) => { release = r; });
          const wrapped: Sql = { ...sql, all: (s, p) => sql.all(s, p), first: (s, p) => sql.first(s, p), run: (s, p) => sql.run(s, p), exec: (s) => sql.exec(s),
            batch: async (st) => { if (st.some((x) => x.sql.startsWith("INSERT INTO api_keys"))) await held; return sql.batch(st); } };
          c.env.sql = wrapped;
        }
        const pMint = c.req("POST", "/v1/keys", { key: t.session, body: { name: "survivor", scopes: ["read", "sync", "admin"], expires_in_days: 365 } });
        const pErase = c.req("POST", `/v1/users/${t.owner}/erase`, { key: t.session }).then((r) => { release(); return r; });
        const [mint, erase] = await Promise.all([pMint, pErase]);
        expect(erase.status).toBe(200);
        if (mint.status === 201) {
          const k2 = mint.json.api_key as string;
          expect((await c.req("GET", "/v1/me", { key: k2 })).status).toBe(401);
          expect((await c.req("POST", `/v1/users/${o2.json.id}/enrolment`, { key: k2 })).status).toBe(401);
        } else expect(mint.status).toBe(401);
      } finally { c.close(); }
    });
  }

  it("3: an owner enrolment counted while no owner had a passkey is refused if one has by commit time", async () => {
    const c = testCloud();
    try {
      // A new company: the starter key starts the first owner's enrolment while no owner has a passkey (red team round 5:
      // the starter key enrols its own owner only).
      const t = await c.tenant("acme", { bare: true });
      const sql = c.env.sql;
      let release: () => void = () => {};
      let counted: () => void = () => {};
      const held = new Promise<void>((r) => { release = r; });
      const reached = new Promise<void>((r) => { counted = r; });
      // The enrolment counts owner passkeys (none yet), then waits; meanwhile the first owner enrols one.
      c.env.sql = { ...sql, all: (s, p) => sql.all(s, p), run: (s, p) => sql.run(s, p), exec: (s) => sql.exec(s), batch: (s) => sql.batch(s),
        first: (async (s: string, p?: SqlValue[]) => { const r = await sql.first(s, p); if (s.includes("FROM credentials") && s.includes(" IN (")) { counted(); await held; } return r; }) as Sql["first"] };
      const pEnr = c.req("POST", `/v1/users/${t.owner}/enrolment`, { key: t.key });
      await reached;
      await sql.run("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, counter, created_at) VALUES ((SELECT id FROM tenants WHERE slug = 'acme'), 'cred-o1', ?, 'x', 'y', 0, ?)", [t.owner, c.clock.now.toISOString()]);
      release();
      expect((await pEnr).status).toBe(403);
    } finally { c.close(); }
  });
});
