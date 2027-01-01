// The pilot's window (18 Dec 2026; cloud/src/pilotWindow.ts; the owner: "100 invoices, 30 days; after that the pilot
// can still be checked but no invoices will be sent or work unless you contact me and I approve"). The refusals first:
// past the invoices no own invoice is taken in; past the 30 days nothing is taken in, released, filed for payment or
// sent, also a payment approved before the end; everything stays readable; only the platform owner extends it.
import { describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { checkSwitch } from "../cloud/src/try/switches.js";
import { cloudGuard } from "../cloud/src/engine/awxGuard.js";
import { PilotRefused, pilotPrecheck, reserveIntake, setCompanyMode } from "../cloud/src/pilot.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { endedWords, extendPilotWindow, PILOT_WINDOW, pilotWindow } from "../cloud/src/pilotWindow.js";
import { ADMIN_ROUTE_SCOPES } from "../cloud/src/adminKeys.js";
import { ROUTES } from "../cloud/src/app.js";
import { platformCompanies } from "../cloud/src/platformView.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";
import { recordTestKyb } from "./support/pilotKyb.js";
import { consoleText } from "./support/consoleText.js";

const START = new Date("2026-12-18T09:00:00Z");
const at = (days: number) => new Date(START.getTime() + days * 86_400_000);

async function pilotDb(pilot = true) {
  const sql = sqliteSql(":memory:");
  await sql.exec(SCHEMA);
  // The company the guard acts for (since 22 Dec 2026 it reads its closed mark before anything is sent).
  await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES ('t_pilot_w', 't_pilot_w', 'Window Co', 'en', '2026-12-01')");
  const set = (k: string, v: string) => sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, checkSwitch(k, v)]);
  await set("awx_act", "on"); await set("awx_act_company_cents_day", "100000"); await set("awx_act_global_cents_day", "500000");
  if (pilot) await recordTestKyb(sql, "t_pilot_w", START);
  // Its signed agreement is on record: without one none of its own invoices is taken in (test/pilot-agreement.test.ts).
  await recordTestAgreement(sql, "t_pilot_w", START);
  await setCompanyMode(sql, "t_pilot_w", { sandbox: true, pilot, invoice_quota: 1_000 }, "platform:test", START);
  return sql;
}
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof PilotRefused ? e.code : String(e); } };

describe("what an ended pilot is told", () => {
  it("is one plain sentence with the way on, in English and Dutch", () => {
    const w = { started_at: "", ends_at: "2026-12-21T09:00:00.000Z", invoice_limit: 100, used: 3, days_left: 0, invoices_left: 97, ended: "days" as const, extended_at: null, extended_by: null };
    const en = endedWords(w, "intake");
    expect(en).toBe("Your pilot ended on 2026-12-21: no invoice was taken in. Everything stays readable. To go on, open Home and press \"See and choose\".");
    const nl = new Function("L", `const NL=true;${NL_JS};return nx`)({ lang: "nl", x: NL_EXACT, p: NL_PATTERNS, data: {} }) as (s: string) => string;
    expect(nl(en)).toBe("Je pilot is geëindigd op 2026-12-21: er is geen factuur ingelezen. Alles blijft leesbaar. Wil je verder, open dan Start en druk op \"Bekijk en kies\".");
    expect(nl(endedWords({ ...w, ended: "invoices" }, "intake"))).toMatch(/^De 100 facturen van je pilot zijn gebruikt: er is geen factuur ingelezen\./);
  });
});

describe("the pilot's window: 30 days and 100 of its own invoices", () => {
  it("opens on its first read for 30 days and 100 invoices", async () => {
    const sql = await pilotDb();
    const w = (await pilotWindow(sql, "t_pilot_w", START))!;
    expect(w).toMatchObject({ started_at: START.toISOString(), invoice_limit: PILOT_WINDOW.invoices, used: 0, days_left: 30, invoices_left: 100, ended: null });
    expect(w.ends_at).toBe(at(30).toISOString());
  });

  it("refused: the 101st own invoice; practice invoices are not counted and still run", async () => {
    const sql = await pilotDb();
    for (let i = 0; i < 100; i++) await reserveIntake(sql, "t_pilot_w", i % 2 ? "upload" : "mail", at(1));
    expect(await code(reserveIntake(sql, "t_pilot_w", "upload", at(2)))).toBe("pilot_ended");
    expect(await code(reserveIntake(sql, "t_pilot_w", "manual", at(2)))).toBe("pilot_ended");
    expect(await code(reserveIntake(sql, "t_pilot_w", "generated", at(2)))).toBe("ok");
    // Payments of what was taken in still run until the 30 days are over.
    expect(await code(pilotPrecheck(sql, "t_pilot_w", ["100.00"], at(2)))).toBe("ok");
    expect((await pilotWindow(sql, "t_pilot_w", at(2)))!).toMatchObject({ used: 100, invoices_left: 0, ended: "invoices" });
  });

  it("refused after the 30 days: intake, practice and payment; the words say it stays readable and how to go on", async () => {
    const sql = await pilotDb();
    await pilotWindow(sql, "t_pilot_w", START);
    for (const ch of ["upload", "mail", "manual", "ai", "generated"] as const) expect(await code(reserveIntake(sql, "t_pilot_w", ch, at(30)))).toBe("pilot_ended");
    const e = await pilotPrecheck(sql, "t_pilot_w", ["10.00"], at(31)).catch((x: unknown) => x as PilotRefused);
    expect(e).toBeInstanceOf(PilotRefused);
    expect((e as PilotRefused).status).toBe(403);
    expect((e as PilotRefused).message).toMatch(/ended on 2027-01-17: no payment was filed or sent\. Everything stays readable\..*open Home and press "See and choose"/);
    // One day before the end everything still runs.
    const fresh = await pilotDb();
    await pilotWindow(fresh, "t_pilot_w", START);
    expect(await code(reserveIntake(fresh, "t_pilot_w", "upload", at(29)))).toBe("ok");
    expect(await code(pilotPrecheck(fresh, "t_pilot_w", ["10.00"], at(29)))).toBe("ok");
  });

  it("refused at the bank guard after the 30 days, also for a payment approved before the end; nothing is counted", async () => {
    const sql = await pilotDb();
    await recordTestKyb(sql, "t_pilot_w", START);
    await setCompanyMode(sql, "t_pilot_w", { sandbox: true, pilot: true, caps: { invoice_max_cents: 100_000, day_cents: 100_000, month_cents: 100_000, budget_cents: 100_000 } }, "platform:test", START);
    let now = at(29);
    await pilotWindow(sql, "t_pilot_w", START);
    const g = cloudGuard({ sql, tenantId: "t_pilot_w", gateway: true, cacheMs: 0, now: () => now });
    await g.spend({ key: "before-end", kind: "transfer", currency: "EUR", cents: 1_000 });
    now = at(30);
    await expect(g.spend({ key: "after-end", kind: "transfer", currency: "EUR", cents: 1_000 })).rejects.toThrow(/pilot ended .*no payment was filed or sent/);
    expect((await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM awx_act_spend WHERE tenant = 't_pilot_w'"))!.n).toBe(1);
  });

  it("an ordinary company has no window and is not affected", async () => {
    const sql = await pilotDb(false);
    expect(await pilotWindow(sql, "t_pilot_w", START)).toBeNull();
    expect(await code(reserveIntake(sql, "t_pilot_w", "upload", at(400)))).toBe("ok");
  });

  it("only the platform owner extends it: more days from its end or now, more invoices; then it runs again", async () => {
    const sql = await pilotDb();
    await pilotWindow(sql, "t_pilot_w", START);
    expect(await code(reserveIntake(sql, "t_pilot_w", "upload", at(40)))).toBe("pilot_ended");
    const w = await extendPilotWindow(sql, "t_pilot_w", { days: 14, invoices: 50 }, "platform:max", at(40));
    expect(w).toMatchObject({ ends_at: at(54).toISOString(), invoice_limit: 150, ended: null, extended_by: "platform:max" });
    expect(await code(reserveIntake(sql, "t_pilot_w", "upload", at(41)))).toBe("ok");
    const route = ROUTES.find((r) => r.method === "POST" && r.path === "/v1/admin/tenants/{id}/pilot/window")!;
    expect(route.need).toBe("platform");
    expect(ADMIN_ROUTE_SCOPES["POST /v1/admin/tenants/{id}/pilot/window"]).toBe("tenants");
  });

  it("the platform's list shows a started window and never starts one by looking", async () => {
    const sql = await pilotDb();
    await sql.run("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_pilot_w', 'pw', 'Pilot W', ?)", [START.toISOString()]).catch(() => undefined);
    const before = (await platformCompanies(sql, at(5))).companies.find((x) => x.id === "t_pilot_w");
    expect(before?.pilot ?? null).toBeNull();
    expect(await sql.first("SELECT 1 FROM pilot_window WHERE tenant_id = 't_pilot_w'")).toBeNull();
    await pilotWindow(sql, "t_pilot_w", at(5));
    const after = (await platformCompanies(sql, at(40))).companies.find((x) => x.id === "t_pilot_w");
    expect(after?.pilot).toMatchObject({ ended: "days", used: 0, invoice_limit: 100 });
  });

  // Red team, 18 Dec 2026: a burst of uploads at once must never pass the limit (the count and the check are one
  // statement), and a burst after the end must all be refused.
  it("attack: 200 own invoices at once take exactly 100; after the end 50 at once take none", async () => {
    const sql = await pilotDb();
    await pilotWindow(sql, "t_pilot_w", START);
    const tries = await Promise.all(Array.from({ length: 200 }, (_, i) => code(reserveIntake(sql, "t_pilot_w", (["upload", "mail", "manual", "ai"] as const)[i % 4]!, at(1)))));
    expect(tries.filter((x) => x === "ok")).toHaveLength(100);
    expect(tries.filter((x) => x !== "ok").every((x) => x === "pilot_ended")).toBe(true);
    expect((await pilotWindow(sql, "t_pilot_w", at(1)))!.used).toBe(100);
    const late = await pilotDb();
    await pilotWindow(late, "t_pilot_w", START);
    const after = await Promise.all(Array.from({ length: 50 }, () => code(reserveIntake(late, "t_pilot_w", "upload", at(31)))));
    expect(after.every((x) => x === "pilot_ended")).toBe(true);
  });

  it("attack: a window cannot be widened by a company: the extension route is the platform's alone, and no company route writes pilot_window", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("cloud/src/app.ts", "utf8") + readFileSync("cloud/src/pilotProgram.ts", "utf8") + consoleText();
    const writers = [...src.matchAll(/(UPDATE|INSERT[^;]*INTO)\s+pilot_window/g)];
    expect(writers).toHaveLength(0);
    for (const r of ROUTES.filter((x) => /pilot\/window/.test(x.path))) expect(r.need, r.path).toBe("platform");
  });
});
