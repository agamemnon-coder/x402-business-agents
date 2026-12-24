// Code review 13 Nov: removing a passkey ends the person's sessions by bumping session_gen. It was set from a value read
// before the write (read + 1), so a sign-out and a new sign-in between that read and the commit left a session at the
// same generation: it survived the removal. As enrolPasskey's recovery does, the bump is now done in SQL at commit.
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { describe, expect, it } from "vitest";
import { softPasskey } from "../src/metal/softPasskey.js";
import { ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";

const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
type Pk = { pk: ReturnType<typeof softPasskey>; credential_id: string };
async function redeem(c: TestCloud, slug: string, e: { enrolment_id: string; token: string }): Promise<{ status: number } & Pk> {
  const pk = softPasskey();
  const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url");
  const y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
  const a = pk.assert("0x00", { challenge: signInChallengeFor(e.token), origin: ORIGIN, rpId: RP });
  const r = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.enrolment_id, token: e.token, credential_id, x, y,
    assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
  return { status: r.status, pk, credential_id };
}
async function login(c: TestCloud, slug: string, p: Pk): Promise<{ status: number; session: string }> {
  const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: slug } });
  const a = p.pk.assert("0x00", { challenge: signInChallengeFor(ch.json.challenge as string), origin: ORIGIN, rpId: RP });
  const r = await c.req("POST", "/v1/auth/login", { body: { tenant: slug, challenge_id: ch.json.challenge_id, credential_id: p.credential_id,
    assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
  return { status: r.status, session: r.json.session as string };
}

describe("removing a passkey ends every session of the person, even one made while the removal is being written", () => {
  it("a sign-out and sign-in racing the removal's write does not keep a session (session_gen is incremented at commit)", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      // An accountant: the company's last CFO keeps their last passkey since 12 Dec 2026 (409 last_cfo).
      const u = await c.req("POST", "/v1/users", { key: t.session, body: { display_name: "Fleur", role: "accountant" } });
      const uid = u.json.id as string;
      const e = await c.req("POST", `/v1/users/${uid}/enrolment`, { key: t.session });
      const cfo = await redeem(c, "acme", e.json as { enrolment_id: string; token: string });
      expect(cfo.status).toBe(201);
      const sql = c.env.sql as unknown as { batch: (s: { sql: string; params: unknown[] }[]) => Promise<unknown> };
      const orig = sql.batch.bind(sql);
      let raced: { status: number; session: string } | null = null;
      let armed = true;
      sql.batch = async (stmts) => {
        if (armed && stmts.some((s) => /DELETE FROM credentials/i.test(s.sql) && s.params.includes(cfo.credential_id))) {
          armed = false;
          // After the route read session_gen, before its write commits: the person signs out (gen + 1) and in again.
          const s0 = await login(c, "acme", cfo);
          await c.req("POST", "/v1/auth/logout", { key: s0.session });
          raced = await login(c, "acme", cfo);
        }
        return orig(stmts);
      };
      expect((await c.req("DELETE", `/v1/users/${uid}/passkeys/${cfo.credential_id}`, { key: t.session })).status).toBe(200);
      expect(armed).toBe(false);
      expect(raced!.status).toBe(200);
      expect((await c.req("GET", "/v1/me", { key: raced!.session })).status).toBe(401);
    } finally { c.close(); }
  });
});

describe("removing a passkey ends every unused invite the person opened (an outside reading, 24 Dec 2026)", () => {
  it("refused: an invite opened with a stolen owner passkey makes no passkey once that one is removed; another owner's invite still does", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const person = async (role: string) => (await c.req("POST", "/v1/users", { key: t.session, body: { display_name: `A ${role}`, role } })).json.id as string;
      const invite = async (key: string, id: string) => (await c.req("POST", `/v1/users/${id}/enrolment`, { key })).json as { enrolment_id: string; token: string };
      const second = await person("owner"), stolen = await redeem(c, "acme", await invite(t.session, second));
      const thief = await login(c, "acme", stolen);
      const [forOwner, forViewer, honest] = [await person("owner"), await person("viewer"), await person("viewer")];
      const opened = [await invite(thief.session, forOwner), await invite(thief.session, forViewer), await invite(thief.session, second)];
      const kept = await invite(t.session, honest);
      const removed = await c.req("DELETE", `/v1/users/${second}/passkeys/${stolen.credential_id}`, { key: t.session });
      expect(removed.status).toBe(200);
      for (const e of opened) expect((await redeem(c, "acme", e)).status).toBe(401);
      expect((await redeem(c, "acme", kept)).status).toBe(201);
    } finally { c.close(); }
  });

  /** An owner whose passkey is stolen, the thief's session, and a person to invite. */
  async function stolenPasskey(c: TestCloud) {
    const t = await c.tenant("acme");
    const person = async (role: string) => (await c.req("POST", "/v1/users", { key: t.session, body: { display_name: `A ${role}`, role } })).json.id as string;
    const invite = async (key: string, id: string) => (await c.req("POST", `/v1/users/${id}/enrolment`, { key })).json as { enrolment_id: string; token: string };
    const uid = await person("owner"), stolen = await redeem(c, "acme", await invite(t.session, uid));
    const thief = await login(c, "acme", stolen);
    return { t, person, invite, uid, thief, remove: () => c.req("DELETE", `/v1/users/${uid}/passkeys/${stolen.credential_id}`, { key: t.session }) };
  }

  it("refused: an invite being redeemed at the moment of the removal makes no passkey", async () => {
    const c = testCloud();
    try {
      const { person, invite, thief, remove } = await stolenPasskey(c);
      const id = await person("viewer"), opened = await invite(thief.session, id);
      const sql = c.env.sql as unknown as { batch: (s: { sql: string; params: unknown[] }[]) => Promise<unknown> };
      const orig = sql.batch.bind(sql);
      let removed = 0;
      sql.batch = async (stmts) => {
        // The invite is marked used and the new passkey not written yet: the owner's removal commits here.
        if (!removed && stmts.some((s) => /INSERT INTO credentials/i.test(s.sql))) { removed = 1; removed = (await remove()).status; }
        return orig(stmts);
      };
      expect((await redeem(c, "acme", opened)).status).toBe(401);
      expect(removed).toBe(200);
      expect((await c.env.sql.all("SELECT 1 FROM credentials WHERE user_id = ?", [id]))).toEqual([]);
    } finally { c.close(); }
  });

  it("refused: an admin key made with the stolen passkey, and a key that one made, ask for nothing after the removal; the person's other keys are named", async () => {
    const c = testCloud();
    try {
      const { t, person, thief, remove } = await stolenPasskey(c);
      const make = async (key: string, name: string, scopes: string[]) => (await c.req("POST", "/v1/keys", { key, body: { name, scopes } })).json as { id: string; api_key: string };
      const admin = await make(thief.session, "thief", ["read", "admin"]), child = await make(thief.session, "thief's child", ["read"]);
      await c.env.sql.run("UPDATE api_keys SET parent_key = ? WHERE id = ?", [admin.id, child.id]);
      const sync = await make(thief.session, "runner", ["sync"]), other = await make(t.session, "the honest owner's", ["read", "admin"]);
      const id = await person("viewer");
      // A key's invite waits for an owner's passkey (202, ../cloud/src/pendingChanges.ts); a live key could still ask.
      expect((await c.req("POST", `/v1/users/${id}/enrolment`, { key: admin.api_key })).status).toBe(202);
      const r = await remove();
      expect(r.status).toBe(200);
      expect((r.json.keys_ended as { id: string }[]).map((k) => k.id).sort()).toEqual([admin.id, child.id].sort());
      expect(r.json.keys_still_live).toEqual([expect.objectContaining({ id: sync.id, name: "runner", scopes: "sync" })]);
      expect((await c.req("POST", `/v1/users/${id}/enrolment`, { key: admin.api_key })).status).toBe(401);
      expect((await c.req("GET", "/v1/me", { key: child.api_key })).status).toBe(401);
      expect((await c.req("POST", `/v1/users/${id}/enrolment`, { key: other.api_key })).status).toBe(202);
    } finally { c.close(); }
  });
});
