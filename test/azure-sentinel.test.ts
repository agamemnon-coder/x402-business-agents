// The seven rules that Microsoft Sentinel asks of Purser's security log (infra/azure/services/sentinel/), each asked of rows as Azure gets them: written by the
// cloud's own code, most of them by a real request, and sent by the shipper of the server (cloud/node-host/azure/monitorLog.ts). Each rule has an honest twin that
// looks like the attack and is none: that one has to stay silent. A field that is renamed in the code breaks a test here. No network; whether Azure takes the queries is
// asked of Microsoft's parser by hand (sentinel.md), and nobody has seen an incident in Azure yet.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shipToAzure } from "../cloud/node-host/azure/monitorLog.js";
import { TAB_KEYS } from "../cloud/src/consoleShell.js";
import { recordSecurityEvent, type SecurityEvent } from "../cloud/src/securityLog.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { kql, type Row } from "./support/kql.js";

/** The mark of a supplier for the log (cloud/src/payeeMarks.ts), which one test makes fail. */
const marks = vi.hoisted(() => ({ fail: false }));
vi.mock("../cloud/src/payeeMarks.js", async (real) => { const m = await real<typeof import("../cloud/src/payeeMarks.js")>(); return { payeeMarks: (...a: Parameters<typeof m.payeeMarks>) => (marks.fail ? Promise.reject(new Error("no mark")) : m.payeeMarks(...a)) }; });

const AT = "infra/azure/services/sentinel", MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, text = (f: string) => readFileSync(f, "utf8"), BICEP = text(`${AT}.bicep`), PAGE = text(`${AT}.md`);
interface Rule { title: string; severity: string; tactics: string[]; techniques: string[]; every: string; back: string; page: string }
const RULES = JSON.parse(text(`${AT}/rules.json`)) as Record<string, Rule>, NAMES = Object.keys(RULES);
const ms = (iso: string): number => { const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso)!; return Number(m[1] ?? 0) * DAY + Number(m[2] ?? 0) * HOUR + Number(m[3] ?? 0) * MIN; };
/** Where the networks of these tests are, as Azure would say it. The addresses are those kept for examples. */
const PLACES: Record<string, { country: string; latitude: number; longitude: number }> = {
  "203.0.113.0": { country: "Netherlands", latitude: 52.37, longitude: 4.9 }, "198.51.100.0": { country: "Brazil", latitude: -23.55, longitude: -46.63 }, "192.0.2.0": { country: "Belgium", latitude: 51.05, longitude: 3.72 }, "2001:db8:9::": { country: "Portugal", latitude: 38.72, longitude: -9.14 },
};
const HOME = "203.0.113.9", FAR = "198.51.100.7", NEAR = "192.0.2.5";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined); c = testCloud({ engine: true }); t = await c.tenant("acme", { sandbox: true }); });
afterEach(() => { c.close(); vi.restoreAllMocks(); });

const now = () => c.clock.now.getTime(), pass = (by: number): void => { c.clock.now = new Date(now() + by); };
/** The table as Azure has it: every row the server would have sent, five minutes after it was written. */
async function table(): Promise<Row[]> {
  const out: Row[] = [];
  for (let more = true; more;) {
    const s = await shipToAzure({ target: { endpoint: "https://x.ingest.monitor.azure.com", rule: "dcr-1" }, token: { get: async () => "t", forget: () => undefined }, sql: c.env.sql, now: c.clock.now,
      fetch: async (_u, i) => { out.push(...JSON.parse(String(i.body)) as Row[]); return new Response(null, { status: 204 }); } });
    more = s.backlog > 0;
  }
  return out.map((r) => { const at = new Date(String(r.At)); return { ...r, At: at, TimeGenerated: at, $here: new Date(at.getTime() + 5 * MIN) }; });
}
/** What a rule answers when Azure asks it six minutes from now, of what is in its reach by then. */
function ask(name: string, rows: Row[], later = 6 * MIN): Row[] {
  const clock = now() + later;
  return kql(text(`${AT}/${name}.kql`), { PurserSecurity_CL: rows.filter((r) => (r.$here as Date).getTime() <= clock && (r.TimeGenerated as Date).getTime() > clock - ms(RULES[name]!.back)) }, clock, (a) => PLACES[a] ?? null);
}
const put = (e: SecurityEvent): Promise<void> => recordSecurityEvent(c.env.sql, e, c.clock.now);
/** A sign-in with the owner's passkey from this address. Wrong: an answer to another question than was asked. */
async function login(of: TestTenant, slug: string, ip: string, right = true): Promise<number> {
  const { pk, credential_id } = of.ownerPasskey, b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url"), headers = { "cf-connecting-ip": ip };
  const ch = (await c.req("POST", "/v1/auth/challenge", { headers, body: { tenant: slug } })).json as { challenge_id: string; challenge: string };
  const a = pk.assert("0x00", { challenge: signInChallengeFor(right ? ch.challenge : "bm90LXRoaXMtb25l"), origin: ORIGIN, rpId: RP });
  return (await c.req("POST", "/v1/auth/login", { headers, body: { tenant: slug, challenge_id: ch.challenge_id, credential_id, assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } })).status;
}
/** Two weeks in which this person signs in from the usual place, every day at nine. */
async function usual(who: string, company: string, days = 12): Promise<void> {
  const back = c.clock.now;
  for (let d = days; d > 1; d--) { c.clock.now = new Date(back.getTime() - d * DAY); await put({ kind: "passkey.success", tenant: company, actor: who, ip: HOME, route: "POST /v1/auth/login", status: 200, detail: { credential_id: "abcdefghijkl" } }); }
  c.clock.now = back;
}
const one = (rows: Row[]): Row => { expect(rows).toHaveLength(1); return rows[0]!; };

describe("a passkey that was tried until one was right", () => {
  it("rings once, with who, where and what to do; two slips of an owner do not", async () => {
    for (let n = 0; n < 2; n++) expect(await login(t, "acme", HOME, false)).toBe(401);
    expect(await login(t, "acme", HOME)).toBe(200);
    expect(ask("guessed", await table())).toEqual([]);
    pass(2 * HOUR);
    for (let n = 0; n < 5; n++) { expect(await login(t, "acme", FAR, false)).toBe(401); pass(MIN); }
    // A stranger who gets nowhere is no incident of this rule, and neither is the owner who signs in at home meanwhile.
    expect(await login(t, "acme", HOME)).toBe(200);
    const before = await table();
    expect(ask("guessed", before)).toEqual([]);
    expect(await login(t, "acme", FAR)).toBe(200);
    const rows = [...before, ...await table()], r = one(ask("guessed", rows));
    expect(r).toMatchObject({ Company: t.id, Who: t.owner, Ip: "198.51.100.0/24" });
    expect(r.en).toContain("After 5 passkeys that were not right, one was"); expect(r.nl).toContain("Na 5 passkeys die niet klopten");
    // Sent twice by Azure's own fault: still one, and five.
    expect(one(ask("guessed", [...rows, ...rows])).en).toBe(r.en);
    // Looked at a quarter of an hour later there is nothing new to say.
    expect(ask("guessed", rows, 26 * MIN)).toEqual([]);
  });
});

describe("a new supplier's account, and paid at once in an unusual way", () => {
  const HOW = { how: "Practice supplier, nobody to call", street: "Practice street 1", city: "Practice town", postcode: "0000" };
  /** A made-up bill of a supplier nobody knows, put on file and paid, by real requests from this address. */
  async function paid(ip: string): Promise<void> {
    const phone = new FakeAuthenticator(), key = t.session, headers = { "cf-connecting-ip": ip }, ask_ = (method: string, path: string, body?: unknown) => c.req(method, path, { key, headers, ...(body === undefined ? {} : { body }) });
    const s = await ask_("POST", "/v1/engine/passkey/start");
    expect((await ask_("POST", "/v1/engine/passkey/finish", { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) })).status).toBe(200);
    const bill = "Zeeland Verpakkingen B.V.\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ZV-1\nFactuurdatum: 01-11-2026\nVervaldatum: 01-12-2026\nFactuur aan: acme\nVerpakkingen 1 x 400,00 400,00\nSubtotaal EUR 400,00\nBTW 21% EUR 84,00\nTotaal te betalen EUR 484,00\nIBAN: NL91 ABNA 0417 1643 00\nBIC: ABNANL2A";
    const up = await ask_("POST", "/v1/engine/documents", { filename: "ZV-1.pdf", base64: (await pdfOf(bill)).toString("base64") }), id = (up.json.invoice as { id: string }).id;
    const on = await ask_("POST", `/v1/engine/invoices/${id}/practice-supplier`, HOW);
    expect(on.status, JSON.stringify(on.json)).toBe(201);
    const pay = await ask_("POST", `/v1/engine/invoices/${id}/pay`), p = pay.json.proposal as { id: string; terms_sha256: string };
    const yes = await ask_("POST", `/v1/engine/proposals/${p.id}/approve`, { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: 1 }) });
    expect(yes.json.status, JSON.stringify(yes.json)).toBe("approved");
  }
  const log = async () => (await c.env.sql.all<{ kind: string; route: string; detail_json: string }>("SELECT kind, route, detail_json FROM security_log WHERE route LIKE '%practice-supplier' OR route LIKE '%/approve' ORDER BY seq")).map((r) => ({ kind: r.kind, ...(JSON.parse(r.detail_json) as { signed_for: string; payees: string }) }));

  it("a mark that cannot be made changes no answer: the supplier is on file, the signed payment is approved, and the log has both without it", async () => {
    marks.fail = true;
    // paid() asks for 201 and for "approved": a signature that counted must never look like one that failed, or it is given again.
    try { await paid(HOME); } finally { marks.fail = false; }
    const rows = await log();
    expect(rows).toMatchObject([{ kind: "access.change", signed_for: "payee_add" }, { kind: "passkey.success", signed_for: "supplier_payment" }]);
    for (const r of rows) expect(r).not.toHaveProperty("payees");
  });
  it("rings when it comes from a network that person never used; the log names the supplier by a mark and not by its name", async () => {
    await usual(t.owner, t.id);
    await paid(FAR);
    const [put_, signed] = await log();
    expect([put_, signed]).toMatchObject([{ kind: "access.change", signed_for: "payee_add" }, { kind: "passkey.success", signed_for: "supplier_payment" }]);
    expect(put_!.payees).toMatch(/^s_[0-9a-f]{12}$/); expect(signed!.payees).toBe(put_!.payees);
    const rows = await table();
    expect(JSON.stringify(rows)).not.toMatch(/Zeeland/i);
    const r = one(ask("account", rows));
    expect(r).toMatchObject({ Company: t.id, Who: t.owner, Ip: "198.51.100.0/24" });
    expect(r.en).toContain("from a network they had not used before"); expect(r.nl).toContain("vanaf een netwerk dat die persoon nog niet gebruikte");
  }, 60_000);

  it("a first bill of a new supplier, put on file and paid from the usual place, is an ordinary day; so is a person of whom nothing is known yet", async () => {
    const add = async (ip: string, more: object = {}) => {
      await put({ kind: "access.change", tenant: t.id, actor: t.owner, ip, route: "POST /v1/engine/invoices/{id}/practice-supplier", status: 201, detail: { signed_for: "payee_add", payees: "s_0123456789ab" } }); pass(HOUR);
      await put({ kind: "passkey.success", tenant: t.id, actor: t.owner, ip, route: "POST /v1/engine/proposals/{id}/approve", status: 200, detail: { signed_for: "invoice_payment", payees: "s_0123456789ab", ...more } });
    };
    await add(FAR);
    expect(ask("account", await table())).toEqual([]);
    pass(3 * DAY); await usual(t.owner, t.id); await add(HOME);
    // From the far place too, and to another supplier: the one that is new was paid from home.
    await put({ kind: "passkey.success", tenant: t.id, actor: t.owner, ip: FAR, route: "POST /v1/engine/proposals/{id}/approve", status: 200, detail: { signed_for: "invoice_payment", payees: "s_ba9876543210" } });
    const rows = await table();
    expect(ask("account", rows)).toEqual([]);
    // The same day at home, with a passkey that is a day old: that is said.
    pass(-DAY); await put({ kind: "passkey.enrolled", tenant: t.id, actor: t.owner, ip: HOME, route: "POST /v1/engine/passkey/finish", status: 200 }); pass(DAY);
    expect(one(ask("account", [...rows, ...await table()])).en).toContain("with a passkey that is a few days old");
  });
});

describe("one person at work from two far places", () => {
  const read = (ip: string, actor = t.owner) => put({ kind: "data.access", tenant: t.id, actor, ip, route: "GET /v1/engine/invoices", status: 200 });
  it("rings when nobody could have travelled that far in the time", async () => {
    expect(await login(t, "acme", HOME)).toBe(200); pass(20 * MIN); expect(await login(t, "acme", FAR)).toBe(200);
    const r = one(ask("places", await table()));
    expect(r).toMatchObject({ Company: t.id, Who: t.owner, Ip: "198.51.100.0/24" });
    expect(r.en).toMatch(/from Netherlands \(203\.0\.113\.0\/24\) and 20 minutes later from Brazil \(198\.51\.100\.0\/24\), about 9\d{3} kilometres away/);
    expect(r.nl).toMatch(/zo'n 9\d{3} kilometer verderop/);
  });
  it("a flight, a border nearby, two people, and a network nobody can place stay silent", async () => {
    await read(HOME); pass(13 * HOUR); await read(FAR); pass(13 * HOUR); await read("2001:db8:9::1"); pass(4 * HOUR); await read(HOME); pass(MIN); await read(NEAR); pass(MIN);
    await read(FAR, "u_somebodyelse"); pass(MIN); await read("not-an-address"); await read("100.64.1.1");
    expect(ask("places", await table())).toEqual([]);
  });
});

describe("an API key does what it never did", () => {
  const KEY = "k0123456789ab";
  /** Two weeks of a program that reads the invoices at six in the morning, and an hour later once a week. */
  async function habit(days = 12): Promise<void> {
    const back = c.clock.now;
    for (let d = days; d > 0; d--) for (const h of d % 7 ? [6, 6.5] : [6, 7]) { c.clock.now = new Date(Date.UTC(2026, 10, 20 - d) + h * HOUR); await put({ kind: "data.access", tenant: t.id, actor: KEY, ip: HOME, route: "GET /v1/invoices", status: 200 }); }
    c.clock.now = back;
  }
  beforeEach(() => { c.clock.now = new Date("2026-11-20T06:30:00Z"); });
  it("rings for a route it never asked, also one it is refused, and for an hour it never works at", async () => {
    await habit();
    await put({ kind: "data.export", tenant: t.id, actor: KEY, ip: FAR, route: "GET /v1/export", status: 200 });
    await put({ kind: "auth.failure", tenant: t.id, ip: FAR, route: "GET /v1/users", status: 401, detail: { key_id: KEY } });
    const rows = await table(), r = one(ask("key", rows));
    expect(r).toMatchObject({ Company: t.id, Who: KEY }); expect(r.en).toContain("asked for something it never asked for before, 2 times: GET /v1/export, GET /v1/users");
    c.clock.now = new Date("2026-11-20T02:10:00Z");
    const night = rows.filter((x) => (x.At as Date).getTime() < now());
    await put({ kind: "data.access", tenant: t.id, actor: KEY, ip: HOME, route: "GET /v1/invoices", status: 200 });
    expect(one(ask("key", [...night, ...await table()])).nl).toContain("is gebruikt op een uur waarop hij nooit werkt, 1 keer");
  });
  it("its ordinary round, a round an hour late because the clocks changed, and a key of three days stay silent", async () => {
    await habit(); c.clock.now = new Date("2026-11-20T08:00:00Z");
    await put({ kind: "data.access", tenant: t.id, actor: KEY, ip: HOME, route: "GET /v1/invoices", status: 200 });
    await put({ kind: "data.export", tenant: t.id, actor: "kNEWNEWNEW123", ip: HOME, route: "GET /v1/export", status: 200 });
    // A person who opens what they never opened is no key.
    await put({ kind: "data.export", tenant: t.id, actor: t.owner, ip: HOME, route: "GET /v1/export", status: 200 });
    expect(ask("key", await table())).toEqual([]);
  });
});

describe("somebody touched the bait", () => {
  it("a planted key, a phrase of a decoy page and an account of nobody ring; a robot on the decoy pages and a made-up key of that form do not", async () => {
    await put({ kind: "decoy.followed", ip: FAR, route: "decoy", detail: { pages: 80 } });
    await put({ kind: "honeytoken.used", ip: FAR, route: "GET /v1/me", status: 401, detail: { honeytoken_id: "kH0neyMadeUp1" } });
    await put({ kind: "tamper.alarm", tenant: t.id, actor: "purser", detail: { what: "canary_tripped", alarm: "no: a /try test company's planted sample" } });
    await put({ kind: "tamper.alarm", tenant: t.id, actor: "purser", detail: { what: "engine_ledger_older" } });
    const quiet = await table();
    expect(ask("decoy", quiet)).toEqual([]);
    await put({ kind: "honeytoken.used", ip: FAR, route: "GET /v1/me", status: 401, detail: { honeytoken_id: "kH0neyPlanted", planted: true } });
    await put({ kind: "decoy.tried", ip: NEAR, route: "POST /v1/auth/login", status: 400, detail: { phrase_id: "ph1" } });
    await put({ kind: "tamper.alarm", tenant: t.id, actor: "purser", detail: { what: "canary_tripped", canary: "iban-1", where: "payee_add" } });
    const got = ask("decoy", [...quiet, ...await table()]);
    expect(got.map((r) => [r.Company ?? "", r.Ip])).toEqual(expect.arrayContaining([["", "198.51.100.0/24"], ["", "192.0.2.0/24"], [t.id, "unknown"]])); expect(got).toHaveLength(3);
    expect(got.map((r) => String(r.nl)).join("\n")).toMatch(/een sleutel die als lokaas was neergelegd vanaf het netwerk 198\.51\.100\.0\/24[\s\S]*een inlogwoord[\s\S]*een rekeningnummer dat van geen leverancier is bij bedrijf t_\w+, 1 keer/);
  });
});

describe("an owner out and a limit up, within a day", () => {
  /** A second owner, made and taken out by real requests. */
  async function second(role: string): Promise<string> {
    const r = await c.req("POST", "/v1/users", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { display_name: "Robin Made-Up", role } });
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    return (r.json.user as { id: string } | undefined)?.id ?? String(r.json.id);
  }
  const out = async (id: string) => { const r = await c.req("POST", `/v1/users/${id}/deactivate`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) }); expect(r.status, JSON.stringify(r.json)).toBe(200); };
  const up = (loosens: boolean) => put({ kind: "passkey.success", tenant: t.id, actor: t.owner, ip: HOME, route: "POST /v1/engine/proposals/{id}/approve", status: 200, detail: { proposal: "P-1", signed_for: "policy_change", loosens } });
  it("rings, whichever came first, and says who and what", async () => {
    const id = await second("owner"); await up(true); pass(3 * MIN); await out(id);
    const r = one(ask("control", await table()));
    expect(r).toMatchObject({ Company: t.id, Who: t.owner }); expect(r.en).toContain(`${id} lost the role of owner and a limit went up`); expect(r.nl).toContain(`${id} is geen owner meer en een grens ging omhoog`);
  });
  it("the platform's own admin who raises what may be paid counts too; more invoices a month does not", async () => {
    await put({ kind: "access.change", tenant: t.id, actor: t.owner, ip: HOME, route: "POST /v1/users/{id}/role", status: 200, detail: { person: "u_robin", role: "clerk", was: "cfo" } });
    await put({ kind: "admin.action", actor: "platform:ops", ip: HOME, route: "POST /v1/admin/tenants/{id}/pilot", status: 200, detail: { company: t.id, raised: "invoice_quota" } });
    const rows = await table(); expect(ask("control", rows)).toEqual([]);
    await put({ kind: "admin.action", actor: "platform:ops", ip: HOME, route: "POST /v1/admin/tenants/{id}/pilot", status: 200, detail: { company: t.id, raised: "day_eur invoice_quota" } });
    expect(one(ask("control", [...rows, ...await table()]))).toMatchObject({ Who: "platform:ops", Company: t.id });
  });
  it("a clerk who leaves, a limit that goes down, and an owner who left last week stay silent", async () => {
    const boss = await second("owner"); await out(boss); pass(8 * DAY); t.session = await fresh();
    const clerk = await second("clerk"); await out(clerk); await up(true);
    expect(ask("control", await table())).toEqual([]);
    pass(2 * DAY); t.session = await fresh(); const next = await second("owner"); await out(next); await up(false);
    expect(ask("control", await table())).toEqual([]);
  });
  const fresh = async () => (await import("./support/cloud.js")).signIn(c, "acme", t.ownerPasskey);
});

describe("one network tries the doors of many companies", () => {
  it("rings from three companies and six refusals on; a bookkeeper of three companies who slips at one does not", async () => {
    const more = [t, await c.tenant("bravo"), await c.tenant("carol")], slugs = ["acme", "bravo", "carol"];
    for (const [n, x] of more.entries()) expect(await login(x, slugs[n]!, HOME)).toBe(200);
    for (let n = 0; n < 6; n++) expect(await login(t, "acme", HOME, false)).toBe(401);
    expect(ask("companies", await table())).toEqual([]);
    pass(2 * HOUR);
    for (const [n, x] of more.entries()) for (let k = 0; k < 2; k++) expect(await login(x, slugs[n]!, FAR, false)).toBe(401);
    const r = one(ask("companies", await table()));
    expect(r).toMatchObject({ Ip: "198.51.100.0/24", Company: "" }); expect(r.en).toContain("was refused 6 times at 3 companies within an hour"); for (const x of more) expect(r.nl).toContain(x.id);
  });
});

describe("the template", () => {
  it("has each query once, a technique, both languages, and a page of Purser that there is", () => {
    expect(NAMES.map((n) => `${n}.kql`).concat("mail.kql").sort()).toEqual(readdirSync(AT).filter((f) => f.endsWith(".kql")).sort());
    for (const n of NAMES) {
      const r = RULES[n]!, q = text(`${AT}/${n}.kql`);
      expect(BICEP, n).toContain(`${n}: loadTextContent('sentinel/${n}.kql')`);
      expect(q.length, n).toBeLessThan(9_000); expect(q).not.toMatch(/search \*|union \*/);
      // Microsoft Sentinel: a rule that looks back two days or more is asked once an hour at most. And it hears of each row: what is new since it asked, with room.
      expect(ms(r.back) < 2 * DAY || ms(r.every) >= HOUR, n).toBe(true); expect(q, n).toContain(`ago(${ms(r.every) / MIN + 5}m)`);
      expect(r.techniques.length && r.tactics.length, n).toBeTruthy(); for (const x of r.techniques) expect([n, x, PAGE.includes(x)]).toEqual([n, x, true]);
      expect(q, n).toMatch(/\| project Company[^\n]*, Who[^\n]*, Ip, when,\n {4}en = [^\n]+,\n {4}nl = [^\n]+\n$/);
      const page = /^\/#\/([a-z]+)(?:\?at=[a-z]+)?$/.exec(r.page)![1]!; expect([n, page === "platform" || page in TAB_KEYS]).toEqual([n, true]);
      expect(PAGE, n).toContain(`\`${n}\``);
    }
  });
  it("tells and does nothing else: no playbook, no automation, no right to change anything", () => {
    expect([...BICEP.matchAll(/^resource \w+ '([^@]+)@/gm)].map((m) => m[1])).toEqual(["Microsoft.OperationalInsights/workspaces", "Microsoft.ManagedIdentity/userAssignedIdentities", "Microsoft.Insights/actionGroups", "Microsoft.SecurityInsights/onboardingStates", "Microsoft.SecurityInsights/alertRules", "Microsoft.Insights/scheduledQueryRules"]);
    expect(BICEP).not.toMatch(/automationRules|Microsoft\.Logic|roleAssignments/);
  });
  it("one mail for each new incident of ours, and none for one that was closed or is another's", () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 31, 12) - m * MIN), i = (IncidentNumber: number, Title: string, Status: string, m: number): Row => ({ TimeGenerated: at(m), IncidentNumber, Title, Severity: "High", Status });
    const rows = [i(1, "Purser: x", "New", 20), i(1, "Purser: x", "New", 5), i(2, "Purser: y", "New", 20), i(2, "Purser: y", "Closed", 4), i(3, "Something of Azure's", "New", 3), i(4, "Purser: z", "New", 90)];
    expect(kql(text(`${AT}/mail.kql`), { SecurityIncident: rows }, at(0).getTime())).toEqual([{ Incident: "1", Title: "Purser: x", Severity: "High" }]);
  });
});
