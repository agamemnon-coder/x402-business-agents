// A sign-in from somewhere new, and a session that turns up elsewhere (cloud/src/newPlace.ts; P08-035, ASVS 5.0 V6.3.5 and
// V8.2.4): a known browser says nothing, a new country tells once, a first sign-in ever is not strange, and a stolen session
// makes no key and no setting less strict without its person's passkey. The notice carries no link and no address.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PLACES_SCHEMA, placeOf, prunePlaces } from "../cloud/src/newPlace.js";
import { addPerson, signIn, signInAssertion, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const from = (ua: string, country: string) => ({ "user-agent": ua, "cf-ipcountry": country, "cf-connecting-ip": "203.0.113.77" });
const HOME = from(CHROME, "NL"), AWAY = from(CHROME, "BR"), OTHER = from(FIREFOX, "NL");
const DAY = 86_400_000;
let c: TestCloud, t: TestTenant, ann: TestPerson, mails: { to: string; subject: string; text: string }[];

const events = () => c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'session.new_place' ORDER BY at", [t.id]);
const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
const me = (session: string, headers: Record<string, string>) => c.req("GET", "/v1/me", { key: session, headers });
/** Signed in and first seen there. */
async function at(headers: Record<string, string>, person: TestPerson = ann): Promise<string> { const s = await signIn(c, "acme", person.passkey); expect((await me(s, headers)).status).toBe(200); return s; }
/** A fresh check of this session with the person's own passkey, from where they are. */
async function stepUp(session: string, headers: Record<string, string>): Promise<Record<string, string>> {
  const ch = await c.req("POST", "/v1/auth/step-up/start", { key: session, headers });
  const r = await c.req("POST", "/v1/auth/step-up", { key: session, headers, body: { challenge_id: ch.json.challenge_id, credential_id: ann.passkey.credential_id, assertion: signInAssertion(ann.passkey, ch.json.challenge as string) } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { "x-purser-step-up": r.json.step_up as string };
}
const makeKey = (session: string, headers: Record<string, string>) => c.req("POST", "/v1/keys", { key: session, headers, body: { name: "k", scopes: ["read"] } });

beforeEach(async () => {
  c = testCloud(); mails = [];
  t = await c.tenant("acme");
  ann = await addPerson(c, "acme", t.session, "owner", "Ann");
  await c.env.sql.run("UPDATE users SET email = CASE id WHEN ? THEN 'first@acme.example' ELSE 'ann@acme.example' END WHERE tenant_id = ?", [t.owner, t.id]);
  c.env.alerts = { email: { send: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { ok: true, id: "x" }; } } } as never;
  await c.env.sql.run("DELETE FROM session_places"); await c.env.sql.run("DELETE FROM sign_in_places");
});
afterEach(() => c.close());

describe("a sign-in from somewhere new", () => {
  it("the first one ever is not strange, nor is a known browser, on any number of sign-ins and requests", async () => {
    for (let i = 0; i < 3; i++) { const s = await at(HOME); await Promise.all([me(s, HOME), me(s, HOME), me(s, HOME)]); expect((await makeKey(s, HOME)).status).toBe(201); later(DAY); }
    expect(await events()).toEqual([]);
    expect(mails.filter((m) => m.subject.includes("not used before"))).toEqual([]);
  });

  it("a new country tells the person and every owner once, not ten times, with no link and no address", async () => {
    await at(HOME); later(DAY);
    const s = await signIn(c, "acme", ann.passkey);
    await Promise.all(Array.from({ length: 10 }, () => me(s, AWAY)));
    const [one, ...more] = await events();
    expect(more).toEqual([]);
    expect(JSON.parse(one!.detail_json)).toMatchObject({ person: ann.id, browser: "Chrome", country: "BR" });
    const told = mails.filter((m) => m.subject.includes("not used before"));
    expect(told.map((m) => m.to).sort()).toEqual(["ann@acme.example", "first@acme.example"]);
    // Without the person's own id: it is random, and one of them ended in the browser's version (140).
    for (const m of told) expect(m.text.replaceAll(ann.id, "")).not.toMatch(/https?:|203\.0\.113|Windows|140/);
    // The next sign-in from there is known; a new browser at home is another first.
    later(DAY); await at(AWAY);
    expect(await events()).toHaveLength(1);
    later(DAY); await at(OTHER);
    expect(await events()).toHaveLength(2);
  });

  it("until the person confirms with their passkey in it, that session makes no key, whatever the company's setting says; then it does", async () => {
    await at(HOME); later(DAY);
    const s = await at(AWAY);
    // Signed in with the passkey a moment ago, and still refused: that is what a stolen fresh session looks like too.
    expect((await makeKey(s, AWAY)).json).toMatchObject({ code: "step_up_required" });
    await c.env.sql.run("INSERT INTO security_settings (tenant_id, id, step_up, updated_at, updated_by) VALUES (?, 'main', -1, '', '')", [t.id]);
    expect((await c.req("POST", "/v1/company", { key: s, headers: AWAY, body: { language: "en" } })).json).toMatchObject({ code: "step_up_required" });
    // It reads as before: nobody is locked out by a journey.
    expect((await c.req("GET", "/v1/invoices", { key: s, headers: AWAY })).status).toBe(200);
    const up = await stepUp(s, AWAY);
    expect((await makeKey(s, { ...AWAY, ...up })).status).toBe(201);
    // At home the setting holds again as the owner chose it.
    later(DAY);
    expect((await c.req("POST", "/v1/company", { key: await at(HOME), headers: HOME, body: { language: "en" } })).status).toBe(200);
  });

  it("a session taken along to another browser or country is refused there, tells once, and goes on where it was signed in", async () => {
    const s = await at(HOME);
    for (const thief of [OTHER, AWAY, from(FIREFOX, "BR")]) {
      expect((await makeKey(s, thief)).json, thief["cf-ipcountry"]).toMatchObject({ code: "step_up_required" });
      expect((await makeKey(s, thief)).status).toBe(403);
    }
    expect(await events()).toHaveLength(3);
    // The place the thief showed first does not become the session's own.
    expect((await makeKey(s, HOME)).status).toBe(201);
    expect((await c.req("POST", "/v1/keys", { key: s, headers: HOME, body: { name: "k2", scopes: ["read"] } })).status).toBe(201);
  });

  it("a session taken along behind Tor is somewhere else, not a country nobody knows", async () => {
    const s = await at(HOME);
    expect((await makeKey(s, from(CHROME, "T1"))).json).toMatchObject({ code: "step_up_required" });
    expect(await events()).toHaveLength(1);
  });

  it("a country Cloudflare does not name says nothing, and a database that fails asks for the passkey instead of letting it pass", async () => {
    const s = await at(HOME);
    expect((await makeKey(s, { "user-agent": CHROME })).status).toBe(201);
    expect(await events()).toEqual([]);
    later(DAY);
    const s2 = await signIn(c, "acme", ann.passkey), run = c.env.sql.run;
    c.env.sql.run = async (q, p) => { if (q.includes("session_places")) throw new Error("D1 is away"); return run(q, p); };
    try { expect((await makeKey(s2, HOME)).json).toMatchObject({ code: "step_up_required" }); expect((await me(s2, HOME)).status).toBe(200); } finally { c.env.sql.run = run; }
  });

  it("only the browser's name and the country are kept, 90 days; the migration has the same tables", async () => {
    await at(HOME);
    expect(await c.env.sql.all("SELECT browser, country, strange FROM sign_in_places")).toEqual([{ browser: "Chrome", country: "NL", strange: 0 }]);
    expect(JSON.stringify([await c.env.sql.all("SELECT * FROM sign_in_places"), await c.env.sql.all("SELECT * FROM session_places")])).not.toMatch(/203\.0|Mozilla|140/);
    expect([FIREFOX, CHROME, `${CHROME} Edg/140.0`, "curl/8", ""].map((ua) => placeOf(new Headers({ "user-agent": ua, "cf-ipcountry": "XX" })))).toEqual(["Firefox", "Chrome", "Edge", "other", "other"].map((browser) => ({ browser, country: "" })));
    expect(await prunePlaces(c.env.sql, new Date(c.clock.now.getTime() + 89 * DAY))).toBe(1);
    expect(await prunePlaces(c.env.sql, new Date(c.clock.now.getTime() + 91 * DAY))).toBe(1);
    for (const f of ["0156_key_kinds_and_places", "0001_init"]) for (const q of PLACES_SCHEMA) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${q};`);
  });
});
