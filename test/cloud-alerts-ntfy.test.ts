// X-591-050: a payment waiting for the CFO's Face ID can also reach the CFO's iPhone through ntfy (a topic on ntfy.sh or
// the company's own ntfy server). Like every alert it only tells: the amount, the payee made plain, why it waits and the
// link to Purser Cloud; nothing in it approves. The topic name is the topic's only lock on ntfy.sh, so it is sealed like
// every target and never shown: the settings show the host. Its URL passes the same egress rule as Slack and Teams.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alertText, cleanTarget, maskTarget, ntfyNotifier, TARGET_CHANNELS, type ApprovalAlert } from "../cloud/src/alerts.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { splitScript } from "../cloud/src/store.js";

const NTFY = "https://ntfy.sh/purser-cfo-x7Kq2mVb9";
const alert: ApprovalAlert = { key: "k1", invoice_id: "AP-0005", proposal_id: "P-0009", amount: "1309.00", currency: "EUR", payee: "Bergtex *Textil* <GmbH>\nline two", why: "over the limit", due_date: "2026-12-20", link: "https://app.purseragent.com/console#approvals", test_money: true };
type Sent = { url: string; headers: Record<string, string>; body: string };
const record = (status: number) => {
  const calls: Sent[] = [];
  const out = async (url: string, init: RequestInit) => { calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) }); return new Response("{}", { status }); };
  return { calls, out };
};

describe("ntfy approval alerts (X-591-050)", () => {
  it("is a channel a person can add, and the database takes it", () => {
    expect(TARGET_CHANNELS).toContain("ntfy");
    expect(SCHEMA).toMatch(/channel TEXT NOT NULL CHECK \(channel IN \('whatsapp', 'email', 'slack', 'teams',[^)]*'ntfy'[^)]*\)\)/);
    const migration = readFileSync("cloud/migrations/0027_alert_ntfy.sql", "utf8");
    expect(migration).toMatch(/CHECK \(channel IN \('whatsapp', 'email', 'slack', 'teams', 'ntfy'\)\)/);
    expect(migration).toMatch(/INSERT INTO alert_targets_with_ntfy .* SELECT .* FROM alert_targets/s);
  });

  it("the migration keeps every target of a database made before it, takes 'ntfy', and changes nothing run again", () => {
    // The table as it was before 0027 (0080 rebuilt it once more, with more channels and two columns: test/cloud-messages.test.ts).
    const before = "CREATE TABLE alert_targets (tenant_id TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email', 'slack', 'teams')), target TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));";
    const db = new Database(":memory:");
    for (const q of splitScript(before)) db.exec(q);
    db.prepare("INSERT INTO alert_targets VALUES ('t_a', 'at_1', 'slack', 'sealed:1', '2026-12-01', 'u_1')").run();
    db.prepare("INSERT INTO alert_targets VALUES ('t_b', 'at_2', 'email', 'sealed:2', '2026-12-02', 'u_9')").run();
    expect(() => db.prepare("INSERT INTO alert_targets VALUES ('t_a', 'at_x', 'ntfy', 's', '2026-12-11', 'u_1')").run()).toThrow(/CHECK/);
    const rows = () => db.prepare("SELECT * FROM alert_targets ORDER BY id").all();
    const kept = rows();
    const migration = readFileSync("cloud/migrations/0027_alert_ntfy.sql", "utf8");
    for (const q of splitScript(migration)) db.exec(q);
    expect(rows()).toEqual(kept);
    db.prepare("INSERT INTO alert_targets VALUES ('t_a', 'at_3', 'ntfy', 'sealed:3', '2026-12-11', 'u_1')").run();
    expect(() => db.prepare("INSERT INTO alert_targets VALUES ('t_a', 'at_4', 'pager', 's', '2026-12-11', 'u_1')").run()).toThrow(/CHECK/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'alert_targets_with_ntfy'").all()).toEqual([]);
    for (const q of splitScript(migration)) db.exec(q);
    expect(rows()).toHaveLength(3);
  });

  it("takes an https topic URL on a public host: one topic, no query, and refuses anything else", () => {
    expect(cleanTarget("ntfy", NTFY)).toBe(NTFY);
    expect(cleanTarget("ntfy", "https://ntfy.example-company.eu/cfo_alerts")).toBe("https://ntfy.example-company.eu/cfo_alerts");
    for (const bad of ["http://ntfy.sh/topic", "https://ntfy.sh/", "https://ntfy.sh/a/b", "https://ntfy.sh/topic?auth=x", "https://10.0.0.1/topic", "https://localhost/topic", "https://ntfy.sh/to pic", "ntfy.sh/topic"]) {
      expect(() => cleanTarget("ntfy", bad), bad).toThrow();
    }
  });

  it("never shows the topic: the settings show the host", () => {
    expect(maskTarget("ntfy", NTFY)).toBe("ntfy.sh (ntfy topic)");
  });

  it("sends the alert as plain text, says it cannot approve, an ASCII title and the link to open", async () => {
    const r = record(200);
    expect(await ntfyNotifier(r.out).send(NTFY, alert, "ad_1")).toEqual({ ok: true, status: 200, retryable: false });
    const c = r.calls[0]!;
    expect(c.url).toBe(NTFY);
    expect(c.body).toBe(alertText(alert));
    expect(c.body).toContain("cannot approve anything");
    expect(c.headers.title).toMatch(/^\[TEST MONEY\] A payment waits for you: EUR 1309\.00 to /);
    expect(c.headers.title).toMatch(/^[\x20-\x7e]+$/);
    expect(c.headers.click).toBe(alert.link);
    expect(c.headers.priority).toBe("high");
    expect(Object.keys(c.headers)).not.toContain("actions");
  });

  it("a server error is retried, a refusal is not, and a target stored past the egress rule is never called", async () => {
    expect((await ntfyNotifier(record(503).out).send(NTFY, alert, "x")).retryable).toBe(true);
    expect((await ntfyNotifier(record(403).out).send(NTFY, alert, "x")).retryable).toBe(false);
    const r = record(200);
    expect(await ntfyNotifier(r.out).send("https://127.0.0.1/topic", alert, "x")).toEqual({ ok: false, status: 0, retryable: false });
    expect(r.calls).toHaveLength(0);
  });
});
