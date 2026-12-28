// A person whose access ended gets no new approval key (24 Dec 2026). Their keys were revoked when they left, but a
// registration they had open could still be finished, and one could still be started in the moment between the engine's
// step and the database's: src/engine/host.ts forgetPasskey now closes both and remembers it; admitPasskey lifts it.
// Breaks if a removed person starts or finishes any approval key, vouches for one, or if a person taken back cannot.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "engine.test", ORIGIN = `https://${RP}`;
function world() {
  const db = openDb(":memory:");
  useDocStore(db, { put: () => "mem:none", get: () => { throw new Error("no document"); } });
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const clock = { now: new Date("2026-12-24T09:00:00Z") };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: RP, origin: ORIGIN }, company: { name: "Leaver Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  const start = (person: string, add = false) => host.passkeyStart(undefined, add ? { person } : undefined, { person });
  const finish = (person: string, s: { code: string; challenge: string }, phone: FakeAuthenticator, more: Record<string, unknown> = {}) =>
    host.passkeyFinish({ code: s.code, credential: phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: person, person, coolingOffMs: 0, ...more });
  const active = () => (db.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE status = 'ACTIVE'").get() as { n: number }).n;
  return { db, host, start, finish, active };
}
const NO = /access ended|does not approve/;

describe("a person whose access ended", () => {
  for (const why of ["deactivation", "erasure"] as const) {
    it(`${why}: a registration started before is not finished after, and none is started`, async () => {
      const w = world();
      const s = await w.start("u_carla");
      await w.host.forgetPasskey("u_carla", why === "erasure" ? {} : { why });
      const out = await w.finish("u_carla", s, new FakeAuthenticator("platform"));
      expect(out).toMatchObject({ ok: false });
      expect(out.ok ? "" : out.reason).toMatch(NO);
      await expect(w.start("u_carla")).rejects.toThrow(NO);
      expect(w.active()).toBe(0);
    });
  }

  it("started and finished between the engine's step and the database's: refused; a co-signature or a recovery does not help", async () => {
    const w = world();
    const dirk = new FakeAuthenticator("platform");
    await w.finish("u_dirk", await w.start("u_dirk"), dirk);
    const s = await w.start("u_carla");
    const phone = new FakeAuthenticator("platform");
    expect(await w.finish("u_carla", s, phone)).toMatchObject({ ok: false, code: "endorsement_required" });
    await w.host.forgetPasskey("u_carla", { why: "deactivation" });
    for (const more of [{ cosigned: { by: "u_dirk" } }, { recovered: { by: "recovery 1" } }, { endorsement: dirk.sign({ challenge: endorsementChallenge(phone.credentialId, phone.spkiSha256), origin: ORIGIN, rpId: RP, counter: 1 }) }]) {
      const out = await w.finish("u_carla", s, phone, more);
      expect(out.ok ? "enrolled" : out.reason).toMatch(NO);
    }
    await expect(w.start("u_carla")).rejects.toThrow(NO);
    expect(w.active()).toBe(1);
  });

  it("vouches for nobody: not with their key, not as the second owner", async () => {
    const w = world();
    const carla = new FakeAuthenticator("platform"), dirk = new FakeAuthenticator("platform"), vera = new FakeAuthenticator("platform");
    await w.finish("u_carla", await w.start("u_carla"), carla);
    await w.finish("u_dirk", await w.start("u_dirk"), dirk, { cosigned: { by: "u_carla" } });
    await w.host.forgetPasskey("u_carla", { why: "deactivation" });
    const s = await w.start("u_vera");
    const signed = carla.sign({ challenge: endorsementChallenge(vera.credentialId, vera.spkiSha256), origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await w.finish("u_vera", s, vera, { endorsement: signed })).toMatchObject({ ok: false, code: "endorsement_refused" });
    expect(await w.finish("u_vera", s, vera, { cosigned: { by: "u_carla" } })).toMatchObject({ ok: false, code: "endorsement_refused" });
    expect(w.active()).toBe(1);
    // The one who stayed still can.
    expect(await w.finish("u_vera", s, vera, { cosigned: { by: "u_dirk" } })).toMatchObject({ ok: true });
  });

  it("adds no security key either; taken back, they enrol again", async () => {
    const w = world();
    const carla = new FakeAuthenticator("platform");
    await w.finish("u_carla", await w.start("u_carla"), carla);
    expect(await w.host.securityKeyStart({ label: "u_carla", person: "u_carla" })).toMatchObject({ ok: true });
    await w.host.forgetPasskey("u_carla", { why: "deactivation" });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM security_key_windows WHERE status = 'OPEN'").get()).toEqual({ n: 0 });
    expect(await w.host.securityKeyStart({ label: "u_carla", person: "u_carla" })).toMatchObject({ ok: false, reason: expect.stringMatching(NO) as string });
    expect(await w.host.securityKeyFinish({ label: "u_carla", person: "u_carla", credential: {} })).toMatchObject({ ok: false, reason: expect.stringMatching(NO) as string });
    await w.host.admitPasskey("u_carla");
    expect(await w.finish("u_carla", await w.start("u_carla"), new FakeAuthenticator("platform"))).toMatchObject({ ok: true, how: "restart" });
  });

  it("another person's open registration is left alone; a recovery closes nobody out", async () => {
    const w = world();
    const s = await w.start("u_vera");
    await w.host.forgetPasskey("u_carla", { why: "deactivation" });
    expect(await w.finish("u_vera", s, new FakeAuthenticator("platform"))).toMatchObject({ ok: true });
    await w.host.forgetPasskey("u_vera", { why: "recovery", enrolledBefore: "2026-12-24T09:00:00Z" });
    expect(await w.finish("u_vera", await w.start("u_vera"), new FakeAuthenticator("platform"))).toMatchObject({ ok: true });
  });
});
