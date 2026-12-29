// A change is told before it starts (24 Dec 2026, governance; src/lib/announced.ts, cloud/src/announcedTold.ts). The
// first test is the one that stops a build: a new service that gets a company's data, or a new model, that nobody was
// told of. Then the same rule on made-up lists, the daily job (once per company, never the demo's), and the public log.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_MODEL } from "../cloud/src/ask/model.js";
import { ANNOUNCED_SCHEMA, announcedTable, tellAnnounced } from "../cloud/src/announcedTold.js";
import { notHere } from "../cloud/src/aiReader.js";
import { READER_MODELS, PILOT_READER_MODELS } from "../cloud/src/engine/claudeAccess.js";
import { RULES } from "../cloud/src/whoGets.js";
import { comingWords } from "../cloud/src/yourData.js";
import { EVALUATED_MODELS, ROLE_MODELS } from "../src/claude/models.js";
import { announceProblems, ANNOUNCED, BASELINE, coming, logRows, NOTICE_DAYS, type Announcement } from "../src/lib/announced.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const change = (o: Partial<Announcement> = {}): Announcement => ({
  id: "2027-01-new-mail", what: "service", adds: "newmail", from: "Resend", to: "NewMail", says: { en: "Alerts go out through another service, in the EU.", nl: "Meldingen gaan via een andere dienst, in de EU." }, announced_on: "2027-01-01", starts_on: "2027-02-01", ...o,
});
const none = { services: [], models: [] }, own = { services: ["a"], models: ["m"] };
const model = change({ id: "2027-01-model", what: "model", adds: "claude-next", from: "Claude Haiku 5.5", to: "Claude Next" });

describe("the build stops on a change nobody was told of", () => {
  it("every service that can get a company's data and every model Purser may ask is in the baseline or announced in time", () => {
    const models = new Set([...EVALUATED_MODELS, ...Object.values(ROLE_MODELS).flat(), ...Object.values(READER_MODELS), ...Object.values(PILOT_READER_MODELS), ASK_MODEL]);
    expect(announceProblems({ services: Object.keys(RULES).filter((id) => !notHere(id)), models: [...models] }, new Date().toISOString().slice(0, 10))).toEqual([]);
  });

  it("a new service or model that nobody was told of is a problem; the ones in use are not", () => {
    expect(announceProblems({ services: ["a", "newmail"], models: ["m", "claude-next"] }, "2027-03-01", [], own)).toEqual([expect.stringMatching(/^newmail: a new service/), expect.stringMatching(/^claude-next: a new model/)]);
    expect(announceProblems(own, "2027-03-01", [], own)).toEqual([]);
  });

  it("told, a service passes; a model passes on its first day, not a day before", () => {
    expect(announceProblems({ services: ["newmail"], models: [] }, "2027-01-05", [change()], none)).toEqual([]);
    expect(announceProblems({ services: [], models: ["claude-next"] }, "2027-01-31", [model], none)).toEqual([expect.stringMatching(/used before 2027-02-01/)]);
    expect(announceProblems({ services: [], models: ["claude-next"] }, "2027-02-01", [model], none)).toEqual([]);
  });

  it(`a start sooner than ${NOTICE_DAYS} days is refused, unless it is an emergency that says why`, () => {
    const soon = change({ starts_on: "2027-01-30" });
    expect(announceProblems(none, "2027-01-02", [soon], none)).toEqual([expect.stringMatching(/starts 29 days after/)]);
    expect(announceProblems(none, "2027-01-02", [{ ...soon, starts_on: "2027-01-31" }], none)).toEqual([]);
    expect(announceProblems(none, "2027-01-02", [{ ...soon, emergency: { en: "short", nl: "kort" } }], none)).toEqual([expect.stringMatching(/an emergency says why/)]);
    expect(announceProblems(none, "2027-01-02", [{ ...soon, emergency: { en: "Resend stopped sending on 1 January.", nl: "Resend stuurt sinds 1 januari niets meer." } }], none)).toEqual([]);
    expect(announceProblems(none, "2027-01-02", [change(), change()], none)).toEqual([expect.stringMatching(/announced twice/)]);
    expect(announceProblems(none, "2027-01-02", [change({ starts_on: "soon" })], none)).toEqual([expect.stringMatching(/not YYYY-MM-DD/)]);
    expect(announceProblems(none, "2026-12-31", [change()], none)).toEqual([expect.stringMatching(/still to come/)]);
  });
});

describe("every company is told once, before it starts", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant;
  beforeEach(async () => { c = testCloud(); A = await c.tenant("told-a"); B = await c.tenant("told-b"); });
  afterEach(() => c.close());
  const events = (id: string) => c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'service.announced'", [id]);
  const mail = (ok: (to: string) => boolean = () => true) => { const sent: { to: string; subject: string; text: string; idempotencyKey: string }[] = []; return { sent, env: { sql: c.env.sql, alerts: { email: { channel: "email" as const, send: async (m: (typeof sent)[number]) => { sent.push(m); return { ok: ok(m.to), status: 200, id: "x" }; } } } } as never }; };
  const emergency = change({ id: "2027-01-now", announced_on: "2027-01-10", starts_on: "2027-01-10", emergency: { en: "Resend stopped sending on 10 January.", nl: "Resend stuurt sinds 10 januari niets meer." } });

  it("the owners of each open company, once; a closed one and a test company are not", async () => {
    await c.env.sql.run("UPDATE users SET email = 'o@a.example' WHERE id = ?", [A.owner]);
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-12-31T00:00:00.000Z' WHERE id = ?", [B.id]);
    await c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_try_abcdefgh', 'try-x', 'Try', '2027-01-01T00:00:00.000Z')", []);
    const m = mail(), day = new Date("2027-01-02T06:00:00Z");
    expect(await tellAnnounced(m.env, day, [change()])).toBe(1);
    expect(await tellAnnounced(m.env, new Date("2027-01-03T06:00:00Z"), [change()])).toBe(0);
    expect(await events(A.id)).toHaveLength(1);
    expect([...await events(B.id), ...await events("t_try_abcdefgh")]).toEqual([]);
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]!.text).toContain("From 2027-02-01, something changes in who handles your company's data");
    expect(m.sent[0]!.text).toContain("Resend wordt NewMail. Meldingen gaan via een andere dienst, in de EU.");
  });

  it("a company that came after the start is not told of it, and nothing at all is told while nothing is announced", async () => {
    await c.env.sql.run("UPDATE tenants SET created_at = '2027-02-02T00:00:00.000Z'", []);
    expect(await tellAnnounced(mail().env, new Date("2027-02-03T06:00:00Z"), [change()])).toBe(0);
    expect(await tellAnnounced(mail().env, new Date("2027-01-02T06:00:00Z"), ANNOUNCED.filter((a) => a.starts_on > "2090"))).toBe(0);
  });

  it("an emergency that began before the job first saw it is told once, as something that has begun, and Records shows it a while", async () => {
    await c.env.sql.run("UPDATE users SET email = 'o@a.example' WHERE id = ?", [A.owner]);
    const m = mail(), next = new Date("2027-01-11T03:17:00Z");
    expect(await tellAnnounced(m.env, next, [emergency])).toBe(2);
    expect(await tellAnnounced(m.env, new Date("2027-01-12T03:17:00Z"), [emergency])).toBe(0);
    expect(m.sent).toHaveLength(1);
    const t = m.sent[0]!.text;
    expect(t).toContain("Since 2027-01-10, something has changed in who handles your company's data");
    expect(t).toContain("Sinds 2027-01-10 is er iets veranderd");
    expect(t).toContain("Resend stopped sending on 10 January.");
    expect(t).not.toMatch(/something changes|before that day|voor die dag|starts soon/);
    expect(m.sent[0]!.subject).not.toMatch(/soon/);
    expect(comingWords(next, false, [emergency])).toEqual([expect.objectContaining({ id: "2027-01-now", began: true })]);
    expect(comingWords(new Date("2027-01-10T14:00:00Z"), false, [emergency])).toEqual([expect.not.objectContaining({ began: true })]);
    expect(comingWords(new Date("2027-02-10T03:17:00Z"), false, [emergency])).toEqual([]);
  });

  it("a failed e-mail is tried again the next day for that owner alone, without a second event; one that was sent is not", async () => {
    const two = await addPerson(c, "told-a", A.session, "owner", "Otto");
    await c.env.sql.run("UPDATE users SET email = 'one@a.example' WHERE id = ?", [A.owner]);
    await c.env.sql.run("UPDATE users SET email = 'two@a.example' WHERE id = ?", [two.id]);
    const day = (n: number) => new Date(Date.UTC(2027, 0, n, 6)), bad = mail((to) => to !== "two@a.example"), good = mail();
    await tellAnnounced(bad.env, day(2), [change()]);
    expect(bad.sent.map((m) => m.to).sort()).toEqual(["one@a.example", "two@a.example"]);
    expect(await tellAnnounced(good.env, day(3), [change()])).toBe(0);
    expect(good.sent.map((m) => m.to)).toEqual(["two@a.example"]);
    // The same key both times: a mail service that had taken the first one does not send it twice.
    expect(good.sent[0]!.idempotencyKey).toBe(bad.sent.find((m) => m.to === "two@a.example")!.idempotencyKey);
    await tellAnnounced(good.env, day(4), [change()]);
    expect(good.sent).toHaveLength(1);
    expect(await events(A.id)).toHaveLength(1);
  });

  it("without an e-mail service an error is logged each day, and the e-mail goes once there is one", async () => {
    await c.env.sql.run("UPDATE users SET email = 'o@a.example' WHERE id = ?", [A.owner]);
    const lines: string[] = [], err = vi.spyOn(console, "error").mockImplementation((x: string) => { lines.push(String(x)); });
    try {
      expect(await tellAnnounced({ sql: c.env.sql }, new Date("2027-01-02T06:00:00Z"), [change()])).toBe(2);
      expect(lines.filter((l) => l.includes("announced_no_email_service"))).toHaveLength(1);
      await tellAnnounced({ sql: c.env.sql }, new Date("2027-01-03T06:00:00Z"), [change()]);
      expect(lines.filter((l) => l.includes("announced_no_email_service"))).toHaveLength(2);
    } finally { err.mockRestore(); }
    const m = mail();
    await tellAnnounced(m.env, new Date("2027-01-04T06:00:00Z"), [change()]);
    expect(m.sent.map((x) => x.to)).toEqual(["o@a.example"]);
    expect(await events(A.id)).toHaveLength(1);
  });

  it("told again the next day when it could not be written down", async () => {
    await announcedTable(c.env.sql);
    await c.env.sql.run("CREATE TRIGGER no_events BEFORE INSERT ON security_events WHEN NEW.kind = 'service.announced' BEGIN SELECT RAISE(ABORT, 'full'); END", []);
    expect(await tellAnnounced(mail().env, new Date("2027-01-02T06:00:00Z"), [change()])).toBe(0);
    await c.env.sql.run("DROP TRIGGER no_events", []);
    expect(await tellAnnounced(mail().env, new Date("2027-01-03T06:00:00Z"), [change()])).toBe(2);
  });
});

describe("where it is said", () => {
  it("Records and Agents show what is still to come, in the reader's language", () => {
    expect(coming("2027-01-15", [model, change()]).map((a) => a.id)).toEqual(["2027-01-model", "2027-01-new-mail"]);
    expect(comingWords(new Date("2027-01-15T00:00:00Z"), true, [model])).toEqual([{ id: "2027-01-model", what: "model", from: "Claude Haiku 5.5", to: "Claude Next", says: model.says.nl, starts_on: "2027-02-01", sooner_because: null }]);
    expect(comingWords(new Date("2027-02-02T00:00:00Z"), true, [model])).toEqual([]);
  });

  it("the public log holds exactly this list, row for row", () => {
    const md = readFileSync("docs/compliance/templates/subprocessor-changes.md", "utf8");
    const table = md.slice(md.indexOf("| Announced | Applies from |")).split("\n\n")[0]!.split("\n").slice(2);
    expect(table).toEqual(logRows());
    expect(logRows([change()])).toEqual(["| 2027-01-01 | 2027-02-01 | Resend becomes NewMail. Alerts go out through another service, in the EU. | 2027-01-new-mail |"]);
    // The baseline is a point in time: what comes after it is announced, never added to it.
    expect(BASELINE.services).toHaveLength(20);
    expect(BASELINE.models).toHaveLength(3);
    expect(readFileSync("cloud/migrations/0068_announced_told.sql", "utf8")).toContain(ANNOUNCED_SCHEMA[0]);
  });
});
