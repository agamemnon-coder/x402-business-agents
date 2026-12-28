// A mail that did not go is never claimed (24 Dec 2026). While this cloud has no mail provider, an owner's notice is in the
// portal and at the webhook only: the event, the log and Settings say "no e-mail was sent", the health answer says the
// mail is not ready, and the go-live check fails on it. No network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goLiveStatus, notReady, type Fetch } from "../ops/go-live/status.js";
import { tellEveryOwner, type NoticeResult, type OwnerNoticeEnv } from "../cloud/src/ownerNotice.js";
import { closedMails } from "../cloud/src/pilotEnd.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-24T09:00:00Z");
let c: TestCloud, A: TestTenant, hooks: string[];
beforeEach(async () => {
  c = testCloud(); A = await c.tenant("acme"); hooks = [];
  await c.env.sql.run("UPDATE users SET email = 'anna@acme.test' WHERE tenant_id = ? AND id = ?", [A.id, A.owner]);
  for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); c.close(); });

const logged = () => (["log", "info", "warn", "error"] as const).flatMap((k) => vi.mocked(console[k]).mock.calls.flat().map(String)).join("\n");
const tell = (env: Partial<OwnerNoticeEnv>, over: { event?: boolean } = {}): Promise<NoticeResult> =>
  tellEveryOwner({ sql: c.env.sql, outbound: (_u, i) => { hooks.push(String(i.body)); return Promise.resolve(new Response("ok")); }, retryDelayMs: 0, ...env }, A.id, { kind: "passkey.removed", actor: "anna", detail: { credential_id: "cred_1" }, hook: "security.passkey_removed", ...over }, NOW);
const detail = async () => ((await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string; detail: Record<string, string> }[]).filter((e) => e.kind === "passkey.removed").at(-1)?.detail;
const provider = (ok = true) => ({ email: { name: "test", send: () => Promise.resolve({ ok, status: ok ? 200 : 500, retryable: false }) } });

describe("an owner's notice without a mail provider", () => {
  it("says no e-mail was sent, in the event the owners read and in the log", async () => {
    expect(await tell({})).toMatchObject({ emails: [], no_mail: "no_provider" });
    expect((await detail())?.email).toBe("no e-mail was sent: this cloud has no mail provider");
    expect(logged()).toMatch(/security_notice_email.*no e-mail was sent: this cloud has no mail provider/);
  });

  it("says it at the company's webhook too", async () => {
    await c.env.sql.run("INSERT INTO webhooks (tenant_id, id, url, secret, created_at, created_by) VALUES (?, 'main', 'https://hooks.example.com/x', 'whsec_test', ?, 'anna')", [A.id, NOW.toISOString()]);
    await tell({});
    expect(hooks.join()).toContain("no e-mail was sent: this cloud has no mail provider");
  });

  it("logs it also where the caller wrote its own event", async () => {
    await tell({}, { event: false });
    expect(logged()).toContain("no e-mail was sent");
  });

  it("with a provider and no address at all, says that instead", async () => {
    await c.env.sql.run("UPDATE users SET email = NULL WHERE tenant_id = ?", [A.id]);
    expect((await tell({ alerts: provider() })).no_mail).toBe("no_address");
    expect((await detail())?.email).toBe("no e-mail was sent: no owner has an address");
  });

  it("says nothing of the kind when the mail went, and claims no mail that failed", async () => {
    const r = await tell({ alerts: provider() });
    expect([r.no_mail, r.emails.map((e) => e.status)]).toEqual([undefined, ["sent"]]);
    expect(await detail()).not.toHaveProperty("email");
    expect((await tell({ alerts: provider(false) })).emails.map((e) => e.status)).toEqual(["failed"]);
  });

  it("the last mail of a closed pilot: the log says it did not go", async () => {
    await closedMails({ sql: c.env.sql, origin: "https://app.example.test" }, A.id, [{ id: A.owner, role: "owner", email: "anna@acme.test" }], { nl: false, deletes: "2027-02-01", receipt: "r1" }, NOW);
    expect(logged()).toMatch(/pilot_closed_mail_failed.*no e-mail was sent/);
    vi.mocked(console.warn).mockClear();
    await closedMails({ sql: c.env.sql, origin: "https://app.example.test", alerts: provider(false) }, A.id, [{ id: A.owner, role: "owner", email: "anna@acme.test" }], { nl: false, deletes: "2027-02-01", receipt: "r1" }, NOW);
    expect(logged()).toContain("pilot_closed_mail_failed");
  });
});

describe("the portal", () => {
  it("shows it in Settings, Alerts, in both languages, only while there is no provider", () => {
    const page = readFileSync("cloud/src/console.ts", "utf8");
    expect(page).toContain("mail.replaceChildren(...(r.channels.email?[]:[note(t('cs.alerts.no_mail'),'bad')]))");
    expect(MESSAGES.en["cs.alerts.no_mail"]).toMatch(/^No e-mail was sent/);
    expect(MESSAGES.nl["cs.alerts.no_mail"]).toMatch(/^Er is geen e-mail verstuurd/);
  });

  it("never says a payment is announced at an e-mail address that gets nothing", () => {
    expect(readFileSync("cloud/src/console.ts", "utf8")).toContain("ch.value==='email'&&!mailOn?'cs.alerts.added_no_mail':'cs.alerts.added'");
    expect(MESSAGES.en["cs.alerts.added_no_mail"]).toMatch(/gets nothing/);
  });
});

describe("the readiness check", () => {
  const health = async () => (await c.req("GET", "/v1/health")).json as { ok: boolean; mail: unknown };
  const status = (answer: unknown, http = 200) => goLiveStatus({ root: process.cwd(), offline: false, env: {}, fetch: ((url: string) => Promise.resolve(url === "https://app.purseragent.com/v1/health" ? { ok: http === 200, status: http, json: () => Promise.resolve(answer) } : { ok: false, status: 404, json: () => Promise.resolve({}) })) as Fetch });

  it("the health answer says whether owners can be mailed, and only that", async () => {
    c.env.alerts = {};
    expect((await health()).mail).toEqual({ ok: false });
    c.env.alerts = provider();
    expect((await health()).mail).toEqual({ ok: true });
  });

  it("go-live:status fails while the live cloud has no mail provider, and passes with one", async () => {
    const off = await status({ ok: true, mail: { ok: false } });
    expect(off.find((l) => l.id === "owner-mail")).toMatchObject({ state: "off", detail: expect.stringContaining("no e-mail was sent") as string });
    expect(notReady(off).map((l) => l.id)).toContain("owner-mail");
    const on = await status({ ok: true, mail: { ok: true } });
    expect(on.find((l) => l.id === "owner-mail")?.state).toBe("on");
    expect(notReady(on).map((l) => l.id)).not.toContain("owner-mail");
  });

  it("an answer that does not say, or none, is never read as ready", async () => {
    for (const s of [await status({ ok: true }), await status({}, 503), await status({ mail: { ok: "yes" } })]) {
      expect(s.find((l) => l.id === "owner-mail")?.state).toBe("staged");
      expect(notReady(s).map((l) => l.id)).toContain("owner-mail");
    }
    const offline = await goLiveStatus({ root: process.cwd(), offline: true, env: {}, fetch: () => { throw new Error("the network was used"); } });
    expect(offline.find((l) => l.id === "owner-mail")?.detail).toContain("not checked");
  });
});
