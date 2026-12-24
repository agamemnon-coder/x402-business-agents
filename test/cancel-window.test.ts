// Layer 4, "what you see is what you sign" (30 Nov): a swapped script on the phone can show one waiting payment and ask
// the CFO's passkey to sign another. Two things narrow it, both outside the page's script: after a person approves a
// payment, a confirmation built here from the signed terms goes out on a second channel; and, when the CFO sets a cancel
// window (approval.cooldown_minutes, off by default), the approved payment does not run before it ends, and the CFO can
// cancel it in the meantime. Breaks if the execution guard lets a payment run inside its window, if editing the approval
// row or the policy row shortens the window, if a wait is recorded as a block, if the phone could shorten the window, if
// a cancel is not audited or lets the payment run after all, or if the confirmation says anything but the signed terms.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, cancelApproved, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { createBatch } from "../src/policy/batch.js";
import { blockedApprovals } from "../src/policy/blocked.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { loosens } from "../src/policy/loosens.js";
import { currentPolicy, validateChange } from "../src/policy/rules.js";
import { cancelWindowOf, confirmationOf, confirmationText, COOLDOWN_KEY, cooldownRefusal, dueAfterWindow, planningFor } from "../src/policy/cooldown.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ApprovalNotifier } from "../src/integrations/approvalNotify.js";
import { RelayRunner } from "../src/relay/runner.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-11-30T10:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
let tickets = 0;
let counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });

async function enrol(db: DB, label: string): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label }, NOW);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  return phone;
}

function payment(db: DB, o: { amount?: string; payee?: string; kind?: string } = {}): { id: string; hash: string } {
  const id = nextProposalId(db);
  const payee = o.payee ?? "Bergtex Textil GmbH";
  const terms = {
    schema: TERMS_SCHEMA, kind: o.kind ?? "invoice_payment", proposal_id: id, expires_at: "2026-12-01T10:00:00Z", amount: o.amount ?? "1850.00", currency: "EUR",
    vendor: payee, beneficiary_name: payee, iban_last4: "3000", invoice_no: `BTX-${id}`, test_money: true,
  } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  return { id, hash: termsHash(terms) };
}

const sign = (phone: FakeAuthenticator, id: string, hash: string) =>
  item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id);
const setPolicy = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const message = (f: () => unknown) => { try { f(); return null; } catch (e) { return (e as Error).message; } };

async function approved(minutes: number): Promise<{ db: DB; id: string; hash: string; phone: FakeAuthenticator }> {
  const db = openDb(":memory:");
  const phone = await enrol(db, "max");
  if (minutes) setPolicy(db, COOLDOWN_KEY, String(minutes));
  const { id, hash } = payment(db);
  expect((await processAssertion(db, sign(phone, id, hash), NOW)).status).toBe("approved");
  return { db, id, hash, phone };
}

describe("the cancel window in the CFO policy", () => {
  it("is off by default, shown with the other approval rules, and set only to listed minutes", () => {
    const db = openDb(":memory:");
    const rule = currentPolicy(db).find((r) => r.key === COOLDOWN_KEY)!;
    expect(rule).toMatchObject({ value: "0", kind: "choice" });
    expect(rule.display).toMatch(/off/);
    expect(validateChange(db, { key: COOLDOWN_KEY, from: "0", to: "30" })).toBeNull();
    expect(validateChange(db, { key: COOLDOWN_KEY, from: "0", to: "7" })).toMatch(/must be one of/);
  });

  it("a payment planned while a window is set lives that much longer, and its FX quote is asked for that long", () => {
    expect(planningFor(0, 20 * 60_000)).toEqual({ ttlMs: 20 * 60_000, quoteValidity: null });
    expect(planningFor(10, 20 * 60_000)).toEqual({ ttlMs: 30 * 60_000, quoteValidity: "MIN_30" });
    expect(planningFor(30, 20 * 60_000)).toEqual({ ttlMs: 50 * 60_000, quoteValidity: "HR_1" });
  });

  it("only a longer window tightens: shorter, off or unreadable loosens, so the phone cannot shorten it", () => {
    expect(loosens({ key: COOLDOWN_KEY, from: "0", to: "30" })).toBe(false);
    expect(loosens({ key: COOLDOWN_KEY, from: "30", to: "60" })).toBe(false);
    expect(loosens({ key: COOLDOWN_KEY, from: "60", to: "30" })).toBe(true);
    expect(loosens({ key: COOLDOWN_KEY, from: "30", to: "0" })).toBe(true);
    expect(loosens({ key: COOLDOWN_KEY, from: "30", to: "" })).toBe(true);
    expect(loosens({ key: COOLDOWN_KEY, from: "30", to: "soon" })).toBe(true);
  });
});

describe("the execution guard keeps the window", () => {
  it("off (the default): an approved payment runs at once, and the approval row is as before", async () => {
    const { db, id } = await approved(0);
    expect(cancelWindowOf(db, id)).toBeNull();
    expect(beginExecution(db, id, () => {}, NOW)).toMatchObject({ proposal_id: id });
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.approved' AND subject = ?").get(id) as { payload_json: string };
    expect(JSON.parse(row.payload_json)).not.toHaveProperty("cancel_window");
  });

  it("on: nothing runs before approved_at + the window; the wait is not a block; it runs after", async () => {
    const { db, id } = await approved(30);
    expect(cancelWindowOf(db, id)).toMatchObject({ minutes: 30, approved_at: NOW.toISOString(), not_before: at(30).toISOString() });
    expect(message(() => beginExecution(db, id, () => {}, at(10)))).toMatch(/^cancel window: .* until 2026-11-30T10:30:00\.000Z/);
    expect(message(() => hashFirst(db, id, at(10)))).toMatch(/^cancel window/); // before any outside call too
    expect(status(db, id)).toBe("APPROVED");
    expect(blockedApprovals(db, at(10))).toEqual([]);
    expect(dueAfterWindow(db, at(10))).toEqual([]);
    expect(dueAfterWindow(db, at(30))).toEqual([id]);
    expect(beginExecution(db, id, () => {}, at(30))).toMatchObject({ proposal_id: id });
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("the window is recorded in the approval's audit row: editing the approval or the policy row does not shorten it", async () => {
    const { db, id } = await approved(30);
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.approved' AND subject = ?").get(id) as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ cancel_window: { minutes: 30, not_before: at(30).toISOString() } });
    db.prepare("UPDATE approvals SET created_at = ? WHERE proposal_id = ?").run("2026-11-29T10:00:00.000Z", id);
    setPolicy(db, COOLDOWN_KEY, "0");
    expect(cooldownRefusal(db, id, at(10))).toMatch(/cancel window/);
    expect(message(() => beginExecution(db, id, () => {}, at(10)))).toMatch(/cancel window/);
  });

  it("a window the CFO lengthens after the approval applies to it too", async () => {
    const { db, id } = await approved(15);
    setPolicy(db, COOLDOWN_KEY, "60");
    expect(cancelWindowOf(db, id)).toMatchObject({ minutes: 60 });
    expect(message(() => beginExecution(db, id, () => {}, at(30)))).toMatch(/cancel window/);
  });

  it("a proposal that moves no money never waits", async () => {
    const db = openDb(":memory:");
    const phone = await enrol(db, "max");
    const { id, hash } = payment(db, { kind: "dev_test" });
    setPolicy(db, COOLDOWN_KEY, "30");
    expect((await processAssertion(db, sign(phone, id, hash), NOW)).status).toBe("approved");
    expect(cancelWindowOf(db, id)).toBeNull();
  });
});

describe("cancelling in the window", () => {
  it("the CFO cancels: closed for good, audited with who and how, and the payment never runs", async () => {
    const { db, id, hash } = await approved(30);
    expect(cancelApproved(db, id, { by: "max", how: "passkey session in Purser Cloud" }, at(5))).toEqual({ ok: true, cancelled: [id] });
    expect(status(db, id)).toBe("NEEDS_REAPPROVAL");
    const row = db.prepare("SELECT actor, payload_json FROM audit_log WHERE event = 'proposal.cancelled' AND subject = ?").get(id) as { actor: string; payload_json: string };
    expect(row.actor).toBe("human");
    expect(JSON.parse(row.payload_json)).toMatchObject({ terms_sha256: hash, by: "max", how: "passkey session in Purser Cloud", not_before: at(30).toISOString() });
    expect(message(() => beginExecution(db, id, () => {}, at(31)))).toMatch(/NEEDS_REAPPROVAL, not approved/);
    expect(dueAfterWindow(db, at(31))).toEqual([]);
    // Once only: a second cancel (a replayed link, say) changes nothing.
    expect(cancelApproved(db, id, { by: "max", how: "again" }, at(6))).toMatchObject({ ok: false, reason: expect.stringMatching(/NEEDS_REAPPROVAL/) });
  });

  it("refuses what is not an approved payment waiting to run", async () => {
    const { db, id } = await approved(0);
    beginExecution(db, id, () => {}, NOW);
    expect(cancelApproved(db, id, { by: "max", how: "cli" }, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/EXECUTING/) });
  });

  it("a batch is cancelled with its lines, and a line alone is not", async () => {
    const db = openDb(":memory:");
    const phone = await enrol(db, "max");
    setPolicy(db, COOLDOWN_KEY, "30");
    const a = payment(db, { amount: "100.00" });
    const b = payment(db, { amount: "200.00", payee: "Nordlicht GmbH" });
    const batch = createBatch(db, [a.id, b.id], "treasury", NOW);
    expect((await processAssertion(db, sign(phone, batch.proposal_id, batch.terms_sha256), NOW)).status).toBe("approved");
    expect(message(() => beginExecution(db, a.id, () => {}, at(10)))).toMatch(/cancel window/);
    expect(cancelApproved(db, a.id, { by: "max", how: "cli" }, at(5))).toMatchObject({ ok: false, reason: expect.stringMatching(/batch/) });
    expect(cancelApproved(db, batch.proposal_id, { by: "max", how: "cli" }, at(5))).toEqual({ ok: true, cancelled: [batch.proposal_id, a.id, b.id] });
    expect([status(db, a.id), status(db, b.id)]).toEqual(["NEEDS_REAPPROVAL", "NEEDS_REAPPROVAL"]);
  });
});

describe("on the runner", () => {
  const RELAY = "https://kit11.example.workers.dev";
  const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/notarealwebhook1";
  const TEAMS = "https://default0000test.00.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/0123456789abcdef/triggers/manual/paths/invoke?api-version=1&sig=test-signature-not-real";

  async function runner(minutes: number, extra: { secureTime?: (db: DB) => Promise<unknown> } = {}) {
    const db = openDb(":memory:");
    const phone = await enrol(db, "max");
    if (minutes) setPolicy(db, COOLDOWN_KEY, String(minutes));
    const { id, hash } = payment(db);
    let clock = NOW;
    const inbox = [sign(phone, id, hash)];
    const acks: { ticket: string; status: string; message: string }[] = [];
    const relay = (async (_u: string, init: RequestInit) => {
      acks.push(...(JSON.parse(String(init.body)) as { acks: typeof acks }).acks);
      return new Response(JSON.stringify({ need_state: false, inbox: inbox.splice(0), hooks: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const posts: { url: string; body: string }[] = [];
    const hooks = async (url: string, init: RequestInit) => { posts.push({ url, body: String(init.body) }); return new Response("ok", { status: 200 }); };
    const ran: string[] = [];
    const log: string[] = [];
    const notify = new ApprovalNotifier({ targets: [{ channel: "slack", url: SLACK }, { channel: "teams", url: TEAMS }], fetch: hooks, link: (x) => `${RELAY}/approve/${x}`, log: (l) => log.push(l), retryDelayMs: 0 });
    const r = new RelayRunner({ db, cfg: { url: RELAY, origin: RELAY, rpId: "kit11.example.workers.dev", token: "t".repeat(64) }, now: () => clock, fetch: relay,
      execute: async (_db, x) => { ran.push(x); }, log: (l) => log.push(l), notify, ...extra });
    return { db, id, hash, r, acks, posts, ran, log, tick: (m: number) => { clock = at(m); } };
  }

  it("with a window: the approval does not run, the confirmation goes to Slack and Teams, and the tick runs it after the window", async () => {
    const w = await runner(30);
    await w.r.syncOnce();
    await w.r.idle();
    expect(w.ran).toEqual([]);
    expect(status(w.db, w.id)).toBe("APPROVED");
    const slack = w.posts.filter((p) => p.url === SLACK).map((p) => JSON.parse(p.body) as { text: string });
    const confirm = slack.find((s) => s.text.includes("You approved"))!;
    for (const s of ["EUR 1,850.00", "Bergtex Textil GmbH", "ending 3000", `BTX-${w.id}`, w.hash.slice(0, 12), "2026-11-30 10:30 UTC", `npm run cancel -- ${w.id}`]) expect(confirm.text).toContain(s);
    expect(w.posts.some((p) => p.url === TEAMS && p.body.includes("You approved"))).toBe(true);
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'confirm.sent' AND subject = ?").get(w.id) as { n: number }).n).toBe(2);
    await w.r.syncOnce();
    expect(w.acks.find((a) => a.status === "pending")?.message).toMatch(/cancel window.*10:30/);
    // Before the window ends the tick runs nothing; after, it hands the payment to the executor once.
    w.tick(20);
    expect(await w.r.runDueAfterWindow()).toEqual([]);
    w.tick(31);
    expect(await w.r.runDueAfterWindow()).toEqual([w.id]);
    await w.r.idle();
    expect(w.ran).toEqual([w.id]);
    // The confirmation is sent once, whatever happens next.
    await w.r.syncOnce();
    await w.r.idle();
    expect(w.posts.filter((p) => p.body.includes("You approved"))).toHaveLength(2);
  });

  // 4 Dec (payment controls, integration): the runner asks the Roughtime servers before the executor, and only after
  // hashFirst, so terms changed after the approval reach no outside party at all, not even a time server.
  it("asks for secure time only after hashFirst: changed terms never reach a time server", async () => {
    const asked: string[] = [];
    const secureTime = async () => { asked.push("roughtime"); };
    const ok = await runner(0, { secureTime });
    await ok.r.syncOnce();
    await ok.r.idle();
    expect([asked, ok.ran]).toEqual([["roughtime"], [ok.id]]);

    asked.length = 0;
    const bad = await runner(30, { secureTime });
    await bad.r.syncOnce();
    await bad.r.idle();
    const terms = JSON.parse((bad.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(bad.id) as { terms_json: string }).terms_json) as Record<string, unknown>;
    bad.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...terms, amount: "1850.01" }), bad.id);
    bad.tick(31);
    expect(await bad.r.runDueAfterWindow()).toEqual([bad.id]);
    await bad.r.idle();
    expect([asked, bad.ran]).toEqual([[], []]);
    expect(bad.log.some((l) => /terms do not match the approved hash/.test(l))).toBe(true);
  });

  it("without a window (the default): it runs at once, and the confirmation still goes out", async () => {
    const w = await runner(0);
    await w.r.syncOnce();
    await w.r.idle();
    expect(w.ran).toEqual([w.id]);
    expect(w.posts.some((p) => p.url === SLACK && p.body.includes("It runs now"))).toBe(true);
  });
});

describe("the confirmation on a second channel", () => {
  it("says what was signed, from the signed terms, with the window and how to cancel", async () => {
    const { db, id, hash } = await approved(30);
    const c = confirmationOf(db, id)!;
    expect(c).toMatchObject({ proposal_id: id, terms_sha256: hash, amount: "1850.00", currency: "EUR", payee: "Bergtex Textil GmbH", account_last4: "3000", invoice_no: `BTX-${id}`, not_before: at(30).toISOString(), test_money: true });
    const { subject, text } = confirmationText(c, "sign in to Purser Cloud and press Cancel");
    expect(subject).toBe(`[TEST MONEY] You approved EUR 1,850.00 to Bergtex Textil GmbH (${id})`);
    for (const s of ["EUR 1,850.00", "Bergtex Textil GmbH", "ending 3000", `BTX-${id}`, id, hash.slice(0, 12), "2026-11-30 10:30 UTC", "sign in to Purser Cloud and press Cancel", "If you did not approve exactly this"]) expect(text).toContain(s);
  });

  it("without a window it still goes out, saying the payment runs now", async () => {
    const { db, id } = await approved(0);
    const { text } = confirmationText(confirmationOf(db, id)!, "on the runner: npm run cancel");
    expect(text).toMatch(/runs now/);
  });

  it("is built only from terms that still hash to what was signed", async () => {
    const { db, id } = await approved(30);
    db.prepare("UPDATE proposals SET terms_json = replace(terms_json, '1850.00', '18.50') WHERE proposal_id = ?").run(id);
    expect(confirmationOf(db, id)).toBeNull();
  });

  it("makes outside words inert: no link, no markup from an invoice", async () => {
    const db = openDb(":memory:");
    const phone = await enrol(db, "max");
    const { id, hash } = payment(db, { payee: "Evil <a href=https://evil.example>Ltd</a> *pay* www.evil.example" });
    await processAssertion(db, sign(phone, id, hash), NOW);
    const { text, subject } = confirmationText(confirmationOf(db, id)!, "cancel");
    expect(`${subject}\n${text}`).not.toMatch(/https?:|www\.|evil\.example|<|>|\*/);
  });
});
