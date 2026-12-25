// Who may vouch for another person's approval key, and which passkey of a CFO signs for an agent (24 Dec 2026,
// cloud/src/keyVouch.ts; the rule in words: docs/security/roles.md "Who confirms a new approval key"). One owner must
// not be able to make a second CFO for themselves: while another CFO holds an approval key past its cooling-off, only a
// CFO's key confirms a new one; otherwise the owner who added or last invited the person does not confirm their key
// while another owner can. A small company (one owner, one CFO) is never locked out: the owner may then confirm, the
// key waits its 72 hours and everyone who holds an approval key is told. The same holds for a key on the CFO's own
// account: while the CFO's key works, an owner who put a passkey of their own on it confirms nothing there.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { passportChallenge, signSpend } from "../src/agentpass/passport.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { addPerson, cloudAssertion, ORIGIN, RP, signIn, signInAssertion, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const HOUR = 3_600_000;
const START = new Date("2026-11-10T09:00:00Z");
// A company with an engine, some with a dozen signatures: more than the default 5 seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); });
afterAll(() => { vi.useRealTimers(); });

interface World { c: TestCloud; t: TestTenant; ownerKey: FakeAuthenticator; mails: { to: string; subject: string; text: string }[] }
/** Moves the cloud's clock and the engine's (the system time) together. */
const at = (c: TestCloud, d: Date) => { vi.setSystemTime(d); c.clock.now = d; };
const later = (c: TestCloud, hours: number) => at(c, new Date(c.clock.now.getTime() + hours * HOUR));

/** A company with one owner, who holds its first approval key. */
async function world(): Promise<World> {
  const c = testCloud({ engine: true });
  at(c, START);
  const mails: World["mails"] = [];
  c.env.alerts = { email: { name: "test", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } };
  c.env.retryDelayMs = 0;
  const t = await c.tenant("acme");
  await mail(c, t, t.owner, "owner@acme.test");
  const ownerKey = new FakeAuthenticator();
  const r = await enrol(c, t.session, ownerKey);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { c, t, ownerKey, mails };
}
const mail = (c: TestCloud, t: TestTenant, id: string, to: string) => c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND id = ?", [to, t.id, id]);

type Extra = (challenge: string) => Record<string, unknown>;
/** Start and finish an approval key; `extra` answers the engine's endorsement challenge. */
async function enrol(c: TestCloud, session: string, phone: FakeAuthenticator, extra?: Extra, add = false) {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session, ...(add ? { body: { add: true } } : {}) });
  if (s.status !== 200) throw new Error(JSON.stringify(s.json));
  const credential = phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  const first = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
  if (first.json.code !== "endorsement_required" || !extra) return first;
  return c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, ...extra((first.json.endorse as { challenge: string }).challenge) } });
}
const cosign = (p: { pk: ReturnType<typeof softPasskey>; credential_id: string }): Extra => (ch) => ({ cosign: { credential_id: p.credential_id, assertion: cloudAssertion(p, ch) } });
const endorse = (k: FakeAuthenticator): Extra => (ch) => ({ endorsement: k.sign({ challenge: ch, origin: ORIGIN, rpId: RP, counter: 1 + Math.floor(Date.now() / 1000) % 1_000_000_000 }) });
const keysOf = async (w: World, person: string) => ((await w.c.req("GET", "/v1/engine", { key: w.t.key })).json.passkeys as { person: string; credential_id: string }[]).filter((k) => k.person === person);
/** The owner, with a fresh passkey assertion. */
async function ownerDoes(w: World, path: string) {
  w.t.session = await signIn(w.c, "acme", w.t.ownerPasskey);
  const r = await w.c.req("POST", path, { key: w.t.session, headers: await stepUpHeaders(w.c, w.t.session, w.t.ownerPasskey) });
  expect(r.status, `${path}: ${JSON.stringify(r.json)}`).toBe(200);
}
const events = async (w: World, kind: string) => (await w.c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ? ORDER BY rowid", [w.t.id, kind])).map((r) => JSON.parse(r.detail_json) as Record<string, string>);

/** The company's real CFO, whose approval key the owner's own key vouched for, 73 hours ago. */
async function realCfo(w: World): Promise<{ cfo: TestPerson; key: FakeAuthenticator }> {
  const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
  await mail(w.c, w.t, cfo.id, "carla@acme.test");
  const key = new FakeAuthenticator();
  const r = await enrol(w.c, cfo.session, key, endorse(w.ownerKey));
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  expect(r.json.cooling_until).toBeTruthy();
  later(w.c, 73);
  w.t.session = await signIn(w.c, "acme", w.t.ownerPasskey);
  cfo.session = await signIn(w.c, "acme", cfo.passkey);
  w.mails.length = 0;
  return { cfo, key };
}

describe("one owner cannot make a second CFO for themselves", () => {
  it("while a CFO holds an approval key that approves, no owner confirms another person's: not with a co-signature, not with an old approval key of their own, not through a second owner they invited", async () => {
    const w = await world();
    try {
      const { key } = await realCfo(w);
      const puppet = await addPerson(w.c, "acme", w.t.session, "cfo", "Jan de Vries");
      for (const [how, extra] of [["the owner's co-signature", cosign(w.t.ownerPasskey)], ["the owner's approval key from before the CFO", endorse(w.ownerKey)]] as [string, Extra][]) {
        const r = await enrol(w.c, puppet.session, new FakeAuthenticator(), extra);
        expect(r.status, `${how}: ${JSON.stringify(r.json)}`).toBe(403);
        expect(r.json).toMatchObject({ code: "endorsement_refused", error: expect.stringMatching(/a CFO's own approval key/) });
      }
      const second = await addPerson(w.c, "acme", w.t.session, "owner", "Second Owner");
      const third = await enrol(w.c, puppet.session, new FakeAuthenticator(), cosign(second.passkey));
      expect(third.status, JSON.stringify(third.json)).toBe(403);
      expect(await keysOf(w, puppet.id)).toEqual([]);
      expect((await events(w, "approval_key.refused")).length).toBe(3);

      // The honest way: the CFO the company has confirms the new one with their own key. It cools off, and that CFO,
      // who is no owner, is told by e-mail and named in the log as told.
      w.mails.length = 0;
      const ok = await enrol(w.c, puppet.session, new FakeAuthenticator(), endorse(key));
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ how: "endorsed", cooling_until: expect.any(String) });
      expect(w.mails.filter((m) => m.subject === "[Purser] An approval key was added").map((m) => m.to)).toEqual(expect.arrayContaining(["owner@acme.test", "carla@acme.test"]));
    } finally { w.c.close(); }
  });

  it("the 409 says who can confirm: only a CFO's key is offered then", async () => {
    const w = await world();
    try {
      const { key } = await realCfo(w);
      const next = await addPerson(w.c, "acme", w.t.session, "cfo", "Jan de Vries");
      const r = await enrol(w.c, next.session, new FakeAuthenticator());
      expect(r.status).toBe(409);
      expect(r.json.endorse).toMatchObject({ needs: "cfo_key", keys: [key.credentialId] });
    } finally { w.c.close(); }
  });

  it("no lock-out with one owner and one CFO: the owner confirms the first CFO's key; when that CFO's phone is gone, the owner deactivates and reactivates them, and then confirms the new one", async () => {
    const w = await world();
    try {
      const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
      await mail(w.c, w.t, cfo.id, "carla@acme.test");
      const first = await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey));
      expect(first.status, JSON.stringify(first.json)).toBe(200);
      expect(first.json).toMatchObject({ how: "cosigned", cooling_until: expect.any(String) });
      later(w.c, 73);
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      // The company cannot see that the phone is gone: the key on it still works, so the owner alone confirms nothing.
      const no = await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey));
      expect(no.status, JSON.stringify(no.json)).toBe(403);
      expect(no.json.error).toMatch(/lost.*deactivates.*reactivates/);
      w.mails.length = 0;
      for (const what of ["deactivate", "reactivate"]) await ownerDoes(w, `/v1/users/${cfo.id}/${what}`);
      expect(w.mails.filter((m) => m.to === "carla@acme.test" && /was stopped/.test(m.text))).toHaveLength(1);
      expect(await keysOf(w, cfo.id)).toEqual([]);
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      w.mails.length = 0;
      const again = await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey));
      expect(again.status, JSON.stringify(again.json)).toBe(200);
      expect(again.json).toMatchObject({ how: "cosigned", cooling_until: expect.any(String) });
      expect(w.mails.filter((m) => m.subject === "[Purser] An approval key was added").map((m) => m.to).sort()).toEqual(["carla@acme.test", "owner@acme.test"]);
    } finally { w.c.close(); }
  });

  it("the whole way back after a lost phone: no key while deactivated, one after the reactivation, and after its 72 hours that key approves a payment", async () => {
    const w = await world();
    try {
      const { cfo, key } = await realCfo(w);
      const admitted = () => w.c.env.engine!(w.t.id).admitPasskey(cfo.id);
      await ownerDoes(w, `/v1/users/${cfo.id}/deactivate`);
      // The engine kept the mark that they get no key; asking lifts it once, so it is put back.
      expect(await admitted()).toEqual({ admitted: true });
      await w.c.env.engine!(w.t.id).forgetPasskey(cfo.id, { why: "deactivation" });
      await expect(w.c.env.engine!(w.t.id).passkeyStart(undefined, undefined, { person: cfo.id })).rejects.toThrow(/approve/);
      await ownerDoes(w, `/v1/users/${cfo.id}/reactivate`);
      expect(await admitted()).toEqual({ admitted: false }); // the reactivation lifted it already
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      const phone = new FakeAuthenticator();
      const made = await enrol(w.c, cfo.session, phone, cosign(w.t.ownerPasskey));
      expect(made.status, JSON.stringify(made.json)).toBe(200);
      expect(made.json).toMatchObject({ how: "cosigned", cooling_until: expect.any(String) });

      const file = async () => {
        w.t.session = await signIn(w.c, "acme", w.t.ownerPasskey);
        const up = await w.c.req("POST", "/v1/engine/samples/clean", { key: w.t.session });
        const r = await w.c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: w.t.session });
        expect(r.status, JSON.stringify(r.json)).toBe(200);
        return r.json.proposal as { id: string; terms_sha256: string; challenge: string };
      };
      let counter = 2_000_000_000;
      const approve = async (k: FakeAuthenticator, p: { id: string; terms_sha256: string; challenge: string }) =>
        w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: cfo.session, body: { terms_sha256: p.terms_sha256, credential: k.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
      later(w.c, 73);
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      const p = await file();
      // The lost phone's key approves nothing any more; the new one does.
      expect((await approve(key, p)).json).toMatchObject({ status: "refused", message: "this passkey was revoked" });
      const yes = await approve(phone, p);
      expect(yes.status, JSON.stringify(yes.json)).toBe(200);
      expect(yes.json.status, JSON.stringify(yes.json)).toBe("approved");
    } finally { w.c.close(); }
  });

  it("a passkey the owner puts on the CFO's own account gets no approval key there while the CFO's key works: not beside it, not in its place; the CFO's own key still confirms one", async () => {
    const w = await world();
    try {
      const { cfo, key } = await realCfo(w);
      const planted = await passkeyFor(w.c, w.t.session, cfo.id);
      for (const add of [true, false]) {
        for (const [how, extra] of [["the owner's co-signature", cosign(w.t.ownerPasskey)], ["the owner's approval key from before the CFO", endorse(w.ownerKey)]] as [string, Extra][]) {
          const r = await enrol(w.c, planted.session, new FakeAuthenticator(), extra, add);
          expect(r.status, `add ${add}, ${how}: ${JSON.stringify(r.json)}`).toBe(403);
          expect(r.json).toMatchObject({ code: "endorsement_refused", error: expect.stringMatching(/a CFO's own approval key/) });
        }
      }
      // Nor through a second owner they invited.
      const second = await addPerson(w.c, "acme", w.t.session, "owner", "Second Owner");
      expect((await enrol(w.c, planted.session, new FakeAuthenticator(), cosign(second.passkey), true)).status).toBe(403);
      expect(await keysOf(w, cfo.id)).toEqual([expect.objectContaining({ credential_id: key.credentialId, cooling_until: null })]);

      // The honest use: the CFO adds a second key, and then replaces the phone, each time with the key they hold.
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      const asked = await enrol(w.c, cfo.session, new FakeAuthenticator(), undefined, true);
      expect(asked.json.endorse).toMatchObject({ needs: "cfo_key", keys: [key.credentialId] });
      const safe = await enrol(w.c, cfo.session, new FakeAuthenticator(), endorse(key), true);
      expect(safe.status, JSON.stringify(safe.json)).toBe(200);
      expect(safe.json).toMatchObject({ how: "endorsed", cooling_until: expect.any(String) });
      later(w.c, 0.01); // the phone's signature counter goes up with the clock (endorse)
      const phone = await enrol(w.c, cfo.session, new FakeAuthenticator(), endorse(key));
      expect(phone.status, JSON.stringify(phone.json)).toBe(200);
    } finally { w.c.close(); }
  });

  it("while the CFO's new phone waits its 72 hours, no owner confirms a key: not on the CFO's account, where it would take the waiting key's place, nor for a person of their own; the CFO's new key confirms after that", async () => {
    const w = await world();
    try {
      const { cfo, key } = await realCfo(w);
      const phone = new FakeAuthenticator();
      const moved = await enrol(w.c, cfo.session, phone, endorse(key));
      expect(moved.status, JSON.stringify(moved.json)).toBe(200);
      expect(moved.json).toMatchObject({ how: "endorsed", cooling_until: expect.any(String) });
      expect((await keysOf(w, cfo.id)).map((k) => k.credential_id)).toEqual([phone.credentialId]);

      const planted = await passkeyFor(w.c, w.t.session, cfo.id);
      const puppet = await addPerson(w.c, "acme", w.t.session, "cfo", "Jan de Vries");
      const refused = async (what: string) => {
        for (const [whose, session, add] of [["the CFO's account", planted.session, false], ["the CFO's account, added", planted.session, true], ["a person of the owner's", puppet.session, false]] as const) {
          for (const extra of [cosign(w.t.ownerPasskey), endorse(w.ownerKey)]) {
            const r = await enrol(w.c, session, new FakeAuthenticator(), extra, add);
            expect(r.status, `${what}, ${whose}: ${JSON.stringify(r.json)}`).toBe(403);
            expect(r.json).toMatchObject({ code: "endorsement_refused", error: expect.stringMatching(/new approval key still waits.*deactivates and then reactivates them first\.? The new key was not enrolled/) });
          }
        }
        expect((await keysOf(w, cfo.id)).map((k) => k.credential_id)).toEqual([phone.credentialId]);
        expect(await keysOf(w, puppet.id)).toEqual([]);
      };
      await refused("a new phone");
      expect((await events(w, "approval_key.added")).at(-1)).toMatchObject({ person: cfo.id, confirmed_by_role: "cfo" });
      // Nobody can confirm one yet, so the answer names no key to sign with.
      expect((await enrol(w.c, puppet.session, new FakeAuthenticator())).json.endorse).toMatchObject({ needs: "cfo_key", keys: [] });
      // A log without the line that says who confirmed the CFO's key: the owner is refused still.
      await w.c.env.sql.run("DELETE FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.added'", [w.t.id]);
      await refused("no line in the log");

      later(w.c, 73);
      puppet.session = await signIn(w.c, "acme", puppet.passkey);
      const ok = await enrol(w.c, puppet.session, new FakeAuthenticator(), endorse(phone));
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    } finally { w.c.close(); }
  });

  it("no lock-out when the new phone is lost too, while it waits: the owner deactivates and reactivates the CFO, who is told, and then confirms", async () => {
    const w = await world();
    try {
      const { cfo, key } = await realCfo(w);
      expect((await enrol(w.c, cfo.session, new FakeAuthenticator(), endorse(key))).status).toBe(200);
      expect((await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey))).status).toBe(403);
      w.mails.length = 0;
      for (const what of ["deactivate", "reactivate"]) await ownerDoes(w, `/v1/users/${cfo.id}/${what}`);
      expect(w.mails.filter((m) => m.to === "carla@acme.test" && /was stopped/.test(m.text))).toHaveLength(1);
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      const again = await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey));
      expect(again.status, JSON.stringify(again.json)).toBe(200);
      expect(again.json).toMatchObject({ how: "cosigned", cooling_until: expect.any(String) });
    } finally { w.c.close(); }
  });

  it("while a first CFO's key that the owner's own approval key confirmed waits, that owner still confirms its replacement; not once the log no longer says an owner confirmed it", async () => {
    const w = await world();
    try {
      const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
      const first = await enrol(w.c, cfo.session, new FakeAuthenticator(), endorse(w.ownerKey));
      expect(first.status, JSON.stringify(first.json)).toBe(200);
      expect(first.json).toMatchObject({ how: "endorsed", cooling_until: expect.any(String) });
      expect((await events(w, "approval_key.added")).at(-1)).toMatchObject({ person: cfo.id, how: "endorsed", confirmed_by_role: "owner" });

      // The first phone is gone within its 72 hours: the owner confirms the next, with either thing they hold.
      for (const [how, extra] of [["endorsed", endorse(w.ownerKey)], ["cosigned", cosign(w.t.ownerPasskey)], ["endorsed", endorse(w.ownerKey)]] as [string, Extra][]) {
        later(w.c, 0.01); // the owner key's signature counter goes up with the clock (endorse)
        const phone = new FakeAuthenticator();
        const next = await enrol(w.c, cfo.session, phone, extra);
        expect(next.status, `${how}: ${JSON.stringify(next.json)}`).toBe(200);
        expect(next.json).toMatchObject({ how, cooling_until: expect.any(String) });
        expect((await keysOf(w, cfo.id)).map((k) => k.credential_id)).toEqual([phone.credentialId]);
      }

      // The same waiting key, its line without the role: it counts as a CFO's, so the owner is refused.
      const held = (await keysOf(w, cfo.id)).map((k) => k.credential_id);
      await w.c.env.sql.run("UPDATE security_events SET detail_json = json_remove(detail_json, '$.confirmed_by_role') WHERE tenant_id = ? AND kind = 'approval_key.added'", [w.t.id]);
      for (const extra of [endorse(w.ownerKey), cosign(w.t.ownerPasskey)]) {
        later(w.c, 0.01);
        const no = await enrol(w.c, cfo.session, new FakeAuthenticator(), extra);
        expect(no.status, JSON.stringify(no.json)).toBe(403);
        expect(no.json).toMatchObject({ code: "endorsement_refused", error: expect.stringMatching(/new approval key still waits/) });
      }
      expect((await keysOf(w, cfo.id)).map((k) => k.credential_id)).toEqual(held);
    } finally { w.c.close(); }
  });

  it("a CFO stops a key on their own account that they did not make, while it waits; the owner's planted key is gone", async () => {
    const w = await world();
    try {
      const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
      const key = new FakeAuthenticator();
      expect((await enrol(w.c, cfo.session, key, cosign(w.t.ownerPasskey))).status).toBe(200);
      // Planted while the CFO's first key still waits, the one time the only owner may still confirm there.
      later(w.c, 60);
      w.t.session = await signIn(w.c, "acme", w.t.ownerPasskey);
      const planted = await passkeyFor(w.c, w.t.session, cfo.id), theirs = new FakeAuthenticator();
      expect((await enrol(w.c, planted.session, theirs, cosign(w.t.ownerPasskey), true)).status).toBe(200);
      const stop = async () => { cfo.session = await signIn(w.c, "acme", cfo.passkey); return w.c.req("POST", `/v1/engine/passkeys/${theirs.credentialId}/revoke`, { key: cfo.session, headers: await stepUpHeaders(w.c, cfo.session, cfo.passkey) }); };
      // Both keys still wait: neither stops the other.
      expect((await stop()).status).toBe(409);
      later(w.c, 13);
      const r = await stop();
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ mode: "own", revoked: theirs.credentialId });
      expect((await keysOf(w, cfo.id)).map((k) => k.credential_id)).toEqual([key.credentialId]);
    } finally { w.c.close(); }
  });

  it("in a company of owners alone, the owner who invited another does not put a key on that one's account while their key works", async () => {
    const w = await world();
    try {
      const second = await addPerson(w.c, "acme", w.t.session, "owner", "Second Owner");
      const key = new FakeAuthenticator();
      expect((await enrol(w.c, second.session, key, cosign(w.t.ownerPasskey))).status).toBe(200);
      later(w.c, 73);
      w.t.session = await signIn(w.c, "acme", w.t.ownerPasskey);
      const planted = await passkeyFor(w.c, w.t.session, second.id);
      for (const extra of [cosign(w.t.ownerPasskey), endorse(w.ownerKey)]) {
        const no = await enrol(w.c, planted.session, new FakeAuthenticator(), extra, true);
        expect(no.status, JSON.stringify(no.json)).toBe(403);
        expect(no.json.error).toMatch(/own approval key/);
      }
      expect((await keysOf(w, second.id)).map((k) => k.credential_id)).toEqual([key.credentialId]);
      second.session = await signIn(w.c, "acme", second.passkey);
      expect((await enrol(w.c, second.session, new FakeAuthenticator(), endorse(key), true)).status).toBe(200);
      // The owner nobody invited, whose own key the other owner confirms: as before.
      expect((await enrol(w.c, w.t.session, new FakeAuthenticator(), cosign(second.passkey), true)).status).toBe(200);
    } finally { w.c.close(); }
  });

  it("a CFO who has only just enrolled, so whose key still waits, is told of the next one by e-mail and in the log", async () => {
    const w = await world();
    try {
      const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
      await mail(w.c, w.t, cfo.id, "carla@acme.test");
      expect((await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey))).status).toBe(200);
      const next = await addPerson(w.c, "acme", w.t.session, "cfo", "Jan de Vries");
      w.mails.length = 0;
      expect((await enrol(w.c, next.session, new FakeAuthenticator(), cosign(w.t.ownerPasskey))).status).toBe(200);
      const toCarla = w.mails.filter((m) => m.to === "carla@acme.test");
      expect(toCarla).toHaveLength(1);
      expect(toCarla[0]!.text).toContain("Jan de Vries");
      expect(toCarla[0]!.text).not.toMatch(/https?:\/\//);
      expect((await events(w, "approval_key.added")).at(-1)).toMatchObject({ person: next.id, approvers_told: cfo.id });
    } finally { w.c.close(); }
  });

  it("with another owner in the company, the owner who added or last invited the person is not the one who confirms", async () => {
    const w = await world();
    try {
      const second = await addPerson(w.c, "acme", w.t.session, "owner", "Second Owner");
      const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
      for (const extra of [cosign(w.t.ownerPasskey), endorse(w.ownerKey)]) {
        const no = await enrol(w.c, cfo.session, new FakeAuthenticator(), extra);
        expect(no.status, JSON.stringify(no.json)).toBe(403);
        expect(no.json.error).toMatch(/added or last invited/);
      }
      const yes = await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(second.passkey));
      expect(yes.status, JSON.stringify(yes.json)).toBe(200);
      expect(yes.json).toMatchObject({ how: "cosigned" });

      // Added by one owner, invited again by the other: with a third owner in the company, neither confirms.
      const u = await w.c.req("POST", "/v1/users", { key: w.t.session, body: { display_name: "Dora Deputy", role: "cfo" } });
      const dora = await passkeyFor(w.c, second.session, u.json.id as string);
      const third = await addPerson(w.c, "acme", second.session, "owner", "Third Owner");
      for (const p of [w.t.ownerPasskey, second.passkey]) expect((await enrol(w.c, dora.session, new FakeAuthenticator(), cosign(p))).status).toBe(403);
      expect((await enrol(w.c, dora.session, new FakeAuthenticator(), cosign(third.passkey))).status).toBe(200);
    } finally { w.c.close(); }
  });

  it("only an active owner confirms: a deactivated owner's passkey does not, and does again once they are reactivated", async () => {
    const w = await world();
    try {
      const second = await addPerson(w.c, "acme", w.t.session, "owner", "Second Owner");
      const cfo = await addPerson(w.c, "acme", w.t.session, "cfo", "Carla CFO");
      const change = async (what: string) => w.c.req("POST", `/v1/users/${second.id}/${what}`, { key: w.t.session, headers: await stepUpHeaders(w.c, w.t.session, w.t.ownerPasskey) });
      expect((await change("deactivate")).status).toBe(200);
      const no = await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(second.passkey));
      expect(no.status, JSON.stringify(no.json)).toBe(403);
      expect(no.json).toMatchObject({ code: "endorsement_refused", error: expect.stringMatching(/another owner/) });
      expect(await keysOf(w, cfo.id)).toEqual([]);
      expect(await events(w, "approval_key.refused")).toHaveLength(1);
      expect((await change("reactivate")).status).toBe(200);
      expect((await enrol(w.c, cfo.session, new FakeAuthenticator(), cosign(second.passkey))).status).toBe(200);
    } finally { w.c.close(); }
  });
});

/** Another sign-in passkey for a person, from an enrolment `by` starts; signed in with it. */
async function passkeyFor(c: TestCloud, by: string, id: string): Promise<TestPerson> {
  const e = await c.req("POST", `/v1/users/${id}/enrolment`, { key: by });
  if (e.status !== 201) throw new Error(JSON.stringify(e.json));
  const pk = softPasskey(), credential_id = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
  const xy = (q: string) => Buffer.from(q.slice(2), "hex").toString("base64url");
  const en = await c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: "acme", enrolment_id: e.json.enrolment_id, token: e.json.token, credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signInAssertion({ pk }, e.json.token as string) } });
  if (en.status !== 201) throw new Error(JSON.stringify(en.json));
  return { id, passkey: { pk, credential_id }, session: await signIn(c, "acme", { pk, credential_id }) };
}

describe("an agent's passport and its asks: a CFO signs with a passkey the company has had time to see", () => {
  const agent = compositeSigner(new Uint8Array(32).fill(7));
  const agentKey = { scheme: agent.scheme, key_id: agent.key_id, ed25519: agent.ed25519, ml_dsa_65: agent.ml_dsa_65 };
  beforeAll(() => { useCloudPqSecret("agent-key-vouch-test-secret-not-a-real-one-0123456789"); });
  afterAll(() => { useCloudPqSecret(null); });

  async function issue(c: TestCloud, p: TestPerson) {
    const d = await c.req("POST", "/v1/agents/passports/draft", { key: p.session, body: { agent_id: "sourcing", agent_name: "Sourcing agent", agent_key: agentKey, currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: p.passkey.credential_id } });
    if (d.status !== 200) throw new Error(JSON.stringify(d.json));
    return c.req("POST", "/v1/agents/passports", { key: p.session, body: { body: d.json.body, assertion: cloudAssertion(p.passkey, passportChallenge(d.json.sha256 as string)) } });
  }
  async function ask(c: TestCloud, passport: string) {
    const s = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: passport, nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("base64url"), payee: "acct_supplier_7", amount_cents: 70_000, currency: "EUR", at: c.clock.now.toISOString() }, agent);
    const r = await c.req("POST", "/v1/agents/spend-check", { body: { company: "acme", passport_sha256: passport, request: s.request, signature: s.signature, charge: { payee: "acct_supplier_7", amount_cents: 70_000, currency: "EUR" } } });
    return { id: r.json.ask_id as string, sha: r.json.request_sha256 as string };
  }
  const approve = (c: TestCloud, session: string, passkey: TestPerson["passkey"], a: { id: string; sha: string }) => c.req("POST", `/v1/agents/asks/${a.id}/approve`, { key: session, body: { credential_id: passkey.credential_id, assertion: cloudAssertion(passkey, challengeFor(a.sha)) } });
  const status = async (c: TestCloud, id: string) => (await c.env.sql.first<{ status: string }>("SELECT status FROM agent_spend_asks WHERE id = ?", [id]))!.status;

  it("a CFO account the owner has just made signs nothing for an agent, also after 72 hours: it holds no approval key that approves", async () => {
    const w = await world();
    try {
      const { cfo } = await realCfo(w);
      const p = await issue(w.c, cfo);
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      const a = await ask(w.c, p.json.sha256 as string);
      const puppet = await addPerson(w.c, "acme", w.t.session, "cfo", "Jan de Vries");
      for (const wait of [0, 80]) {
        if (wait) { later(w.c, wait); puppet.session = await signIn(w.c, "acme", puppet.passkey); }
        const no = await approve(w.c, puppet.session, puppet.passkey, a);
        expect(no.status, JSON.stringify(no.json)).toBe(403);
        expect(no.json.code).toBe("no_approval_key");
        expect((await issue(w.c, puppet)).json.code).toBe("no_approval_key");
      }
      expect(await status(w.c, a.id)).toBe("waiting");
      // The CFO the company has, then the owner as the second person: as before.
      cfo.session = await signIn(w.c, "acme", cfo.passkey);
      expect((await approve(w.c, cfo.session, cfo.passkey, a)).json).toMatchObject({ status: "first_approved" });
      expect((await approve(w.c, await signIn(w.c, "acme", w.t.ownerPasskey), w.t.ownerPasskey, a)).json).toMatchObject({ status: "approved" });
    } finally { w.c.close(); }
  });

  it("a new sign-in passkey put on the CFO's own account signs nothing for an agent for 72 hours; the CFO's own passkey does at once", async () => {
    const w = await world();
    try {
      const { cfo } = await realCfo(w);
      const a = await ask(w.c, (await issue(w.c, cfo)).json.sha256 as string);
      const planted = await passkeyFor(w.c, w.t.session, cfo.id);
      const no = await approve(w.c, planted.session, planted.passkey, a);
      expect(no.status, JSON.stringify(no.json)).toBe(403);
      expect(no.json).toMatchObject({ code: "cooling_off" });
      expect((await issue(w.c, planted)).json.code).toBe("cooling_off");
      expect(await status(w.c, a.id)).toBe("waiting");
      // It was told to the CFO when it was made, so 72 hours later it counts (a new phone).
      later(w.c, 73);
      planted.session = await signIn(w.c, "acme", planted.passkey);
      expect((await approve(w.c, planted.session, planted.passkey, a)).json).toMatchObject({ status: "first_approved" });
    } finally { w.c.close(); }
  });

  it("a new company's first CFO signs on the first day: their approval key, made after the passkey, approves at once", async () => {
    const c = testCloud({ engine: true });
    try {
      at(c, START);
      const t = await c.tenant("acme");
      const cfo = await addPerson(c, "acme", t.session, "cfo", "Carla CFO");
      expect((await enrol(c, cfo.session, new FakeAuthenticator())).json).toMatchObject({ how: "first", cooling_until: null });
      const r = await issue(c, cfo);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
    } finally { c.close(); }
  });
});
