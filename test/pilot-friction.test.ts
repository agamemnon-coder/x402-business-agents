// The pilot's first-use friction (16 Dec 2026, pilot readiness): what a busy owner reads when they open Onboarding
// progress, hit the month's invoice quota or a test-money cap, and want to tell Purser something.
//   - Onboarding progress names the one next step, says what to do in plain words (en and nl) and links to the page
//     where it is done; record kinds stay in the API, never the only thing a person reads.
//   - The quota and the caps say what happened, that nothing was filed (or sent), when it starts again and who raises
//     it, in Dutch too; an e-mailed invoice refused at the quota is counted, so the pilot's pages can say so.
//   - The Feedback box is on the pilot's own pages, not only at the end of Settings.
// Breaks if a step loses its words or its link, if a link leaves the console, if another company's records move this
// company's next step or count, if a refusal stops refusing, or if the Dutch page shows the refusal in English.
import { COMPANY_JS } from "../cloud/src/consoleCompany.js";
import { describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { ensureSchema } from "../cloud/src/app.js";
import { pilotProgress, STEP_IDS } from "../cloud/src/pilotProgress.js";
import { capRefusedWords, intakeUsage, nextMonthStart, overCap, pilotPrecheck, PilotRefused, QUOTA_MAIL_NOTE, quotaUsedWords, reserveIntake, setCompanyMode, SPEND_TABLE } from "../cloud/src/pilot.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { PILOT_JS } from "../cloud/src/consolePilot.js";
import { consolePage } from "../cloud/src/console.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { testCloud } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";
import { recordTestKyb } from "./support/pilotKyb.js";

const NOW = new Date("2026-12-16T10:00:00Z");
let n = 0;
async function event(sql: ReturnType<typeof sqliteSql>, tenant: string, kind: string, detail: Record<string, string> = {}) {
  await sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [tenant, `se_${++n}`, `2026-12-16T0${n % 10}:00:00.000Z`, kind, "u_owner", JSON.stringify(detail)]);
}
const fresh = async () => { const sql = sqliteSql(":memory:"); await ensureSchema(sql); return sql; };

/** The page's own translator (NL_JS) on the Dutch catalogue's tables, as test/cloud-console-nl.test.ts runs it. */
const nx = (new Function("L", "NL", `${NL_JS}; return { nx };`)({ x: NL_EXACT, p: NL_PATTERNS }, true) as { nx: (s: string) => string }).nx;
/** English that a Dutch refusal never holds. */
const ENGLISH = /\b(nothing|filed|sent|What to do|ask Purser|starts again|raise|cap|payment|invoices|smaller|Feedback box|intro call|test money)\b/;

/** A stand-in page (elements that keep their children, text and properties), as test/cloud-pilot-logic.test.ts runs the pilot's pages. */
interface FakeEl { tag: string; cls: string; kids: FakeEl[]; text: string; attrs: Record<string, string>; href?: string }
async function renderView(fn: string, answers: Record<string, unknown>, who: unknown): Promise<FakeEl> {
  const mk = (tag: string, cls = "", kids?: unknown): FakeEl => {
    const e = { tag, cls, kids: [] as FakeEl[], text: "", attrs: {} as Record<string, string>, style: {} } as FakeEl & Record<string, unknown>;
    const add = (k: unknown): void => { if (k == null || k === false) return; if (Array.isArray(k)) { k.forEach(add); return; } if (typeof k === "object") e.kids.push(k as FakeEl); else e.kids.push({ ...mk("#text"), text: String(k) }); };
    Object.assign(e, { append: (...k: unknown[]) => add(k), replaceChildren: (...k: unknown[]) => { e.kids = []; add(k); }, setAttribute: (a: string, v: string) => { e.attrs[a] = v; } });
    add(kids);
    return e;
  };
  let root = mk("main");
  const env: Record<string, unknown> = { running: () => () => true,
    el: mk, ic: () => mk("i"), t: (k: string, v?: unknown) => (v ? `${k}${JSON.stringify(v)}` : k), tk: (k: string) => k, head: (h: string, sub: string) => mk("div", "head", [h, sub]),
    title: () => undefined, view: () => ({ replaceChildren: (...k: unknown[]) => { root = mk("main", "", k); } }), api: async (path: string) => answers[path], me: async () => who,
    note: (text: string, kind?: string) => mk("p", `note ${kind ?? ""}`, text), stamp: (x: string) => x, Expired: class {}, feedbackCard: () => mk("section", "feedback"),
  };
  const views = new Function(...Object.keys(env), `${PILOT_JS}\nreturn { onboardingView };`)(...Object.values(env)) as Record<string, () => Promise<void>>;
  await views[fn]!();
  return root;
}
const textOf = (e: FakeEl): string => [e.text, ...e.kids.map(textOf)].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
const linksOf = (e: FakeEl): string[] => [...(e.tag === "a" && e.href ? [e.href] : []), ...e.kids.flatMap(linksOf)];

describe("onboarding progress: the one next step, in words, with its page", () => {
  it("names the first open step, its page, and moves on as the records come in; another company's records move nothing", async () => {
    const sql = await fresh();
    await recordTestKyb(sql, "t_pilot", NOW);
    await setCompanyMode(sql, "t_pilot", { sandbox: true, pilot: true }, "u_admin", NOW);
    const p0 = await pilotProgress(sql, "t_pilot");
    expect(p0.steps.map((s) => s.id)).toEqual([...STEP_IDS]);
    expect(p0.next).toEqual({ n: 4, id: "passkey", href: "#/settings?at=continuity" });
    // An outside step (a call), the agreement Purser records and the sandbox Purser makes have no page in the console.
    for (const id of ["request", "agreement", "sandbox"]) expect(p0.steps.find((s) => s.id === id)!.href).toBeNull();
    // Another company's passkey is not this one's.
    await event(sql, "t_other", "approval_key.added", { person: "u_x" });
    await event(sql, "t_other", "approval_key.pq_bound", { person: "u_x" });
    expect((await pilotProgress(sql, "t_pilot")).next!.id).toBe("passkey");
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    await event(sql, "t_pilot", "approval_key.pq_bound", { person: "u_owner" });
    expect((await pilotProgress(sql, "t_pilot")).next).toEqual({ n: 5, id: "alerts", href: "#/connections?at=alerts" });
    await event(sql, "t_pilot", "alert.target_added");
    expect((await pilotProgress(sql, "t_pilot")).next).toEqual({ n: 6, id: "second_approver", href: "#/settings?at=people" });
    await event(sql, "t_pilot", "approval_key.added", { person: "u_cfo" });
    await event(sql, "t_pilot", "policy.signed");
    await event(sql, "t_pilot", "supplier_contact.added");
    expect((await pilotProgress(sql, "t_pilot")).next).toEqual({ n: 9, id: "invoices", href: "#/sandbox" });
    await sql.run("INSERT INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, ?, ?, ?)", ["t_pilot", "2026-12", "upload", 2, NOW.toISOString()]);
    expect((await pilotProgress(sql, "t_pilot")).next).toEqual({ n: 10, id: "payment", href: "#/pilot" });
    await sql.exec(SPEND_TABLE);
    await sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, ?, ?, ?, ?, ?)", ["k1", "t_pilot", "2026-12-16", "transfer", "EUR", 50_000, NOW.toISOString()]);
    // The walkthrough's link goes to the first of its three parts still missing.
    expect((await pilotProgress(sql, "t_pilot")).next).toEqual({ n: 11, id: "walkthrough", href: "#/register" });
    await event(sql, "t_pilot", "payment.cancelled");
    expect((await pilotProgress(sql, "t_pilot")).next!.href).toBe("#/settings?at=estop");
    await event(sql, "t_pilot", "emergency_stop.on");
    expect((await pilotProgress(sql, "t_pilot")).next!.href).toBe("#/callbacks");
    await event(sql, "t_pilot", "callback.recorded");
    // The agreement waits on Purser, so it is named last; once recorded, nothing is left.
    expect((await pilotProgress(sql, "t_pilot")).next).toEqual({ n: 2, id: "agreement", href: null });
    await recordTestAgreement(sql, "t_pilot", NOW);
    const done = await pilotProgress(sql, "t_pilot");
    expect(done.next).toBeNull();
    expect(done).toMatchObject({ done: 10, shown_here: 10 });
    expect(JSON.stringify(done)).not.toContain("Test Signatory");
    expect(JSON.stringify(done)).not.toMatch(/u_owner|u_cfo|u_x/);
  });

  it("every link opens a page of this console, and every step has its words in English and Dutch", async () => {
    const sql = await fresh();
    const p = await pilotProgress(sql, "t_none");
    const page = consolePage("n0nce", { origin: "https://app.example", rpId: "app.example", mailDomain: "mail.example", engine: true });
    for (const s of p.steps) {
      for (const lang of ["en", "nl"] as const) {
        const m = MESSAGES[lang] as Record<string, string>;
        expect(m[`cs.ob.s.${s.id}`], `${lang} cs.ob.s.${s.id}`).toBeTruthy();
        if (s.href !== null || s.id === "sandbox") expect(m[`cs.ob.do.${s.id}`], `${lang} cs.ob.do.${s.id}`).toBeTruthy();
      }
      if (s.href === null) continue;
      // Only a page of the console (the view's own guard is the same shape): never another origin or a script.
      expect(s.href).toMatch(/^#\/[a-z-]+(\?at=[a-z-]{1,30})?$/);
      expect(page, s.href).toContain(`'/${s.href.slice(2).replace(/\?.*$/, "")}':`);
      // A Settings anchor is a card the Settings page draws.
      const at = /\?at=([a-z-]+)$/.exec(s.href)?.[1];
      if (at) expect(page, at).toMatch(new RegExp(`\\.id='${at}'`));
    }
    for (const k of ["payment.cancelled", "emergency_stop.on", "callback.recorded"]) for (const lang of ["en", "nl"] as const) expect((MESSAGES[lang] as Record<string, string>)[`cs.ob.k.${k}`]).toBeTruthy();
    // The Dutch is Dutch.
    for (const id of STEP_IDS) expect((MESSAGES.nl as Record<string, string>)[`cs.ob.s.${id}`]).not.toBe((MESSAGES.en as Record<string, string>)[`cs.ob.s.${id}`]);
  });

  it("the Onboarding page renders the next step's words and link first, the quota when it is used, and the Feedback box", async () => {
    const sql = await fresh();
    await recordTestKyb(sql, "t_pilot", NOW);
    await setCompanyMode(sql, "t_pilot", { sandbox: true, pilot: true }, "u_admin", NOW);
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    const progress = JSON.parse(JSON.stringify(await pilotProgress(sql, "t_pilot")));
    const usage = { month: "2026-12", used: 100, quota: 100, resets_on: "2027-01-01", mail_refused_at_quota: 3 };
    const root = await renderView("onboardingView", { "/v1/pilot/progress": progress, "/v1/usage": usage }, { sandbox: { pilot: true }, demo: false });
    const [, quota, next, list, feedback] = root.kids;
    expect(textOf(quota!)).toMatch(/cs\.quota\.used_h.*cs\.quota\.used\{"quota":"100","month":"2026-12","reset":"2027-01-01"\}.*cs\.quota\.mail\{"n":"3","reset":"2027-01-01"\}.*cs\.quota\.ask/);
    expect(quota!.attrs.role).toBe("alert");
    expect(textOf(next!)).toMatch(/cs\.ob\.next_h 4 cs\.ob\.s\.passkey cs\.ob\.do\.passkey/);
    expect(linksOf(next!)).toEqual(["#/settings?at=continuity"]);
    // In the list, a link on each open step that has a page; none on a step done, or outside, or Purser's.
    expect(linksOf(list!)).toEqual(["#/settings?at=continuity", "#/connections?at=alerts", "#/settings?at=people", "#/settings?at=security", "#/callbacks", "#/sandbox", "#/pilot", "#/register"]);
    expect(textOf(list!)).not.toMatch(/approval_key\.|policy\.signed|supplier_contact/);
    expect(feedback!.cls).toBe("feedback");
    // A link the API answers that is not a page of this console is not drawn.
    progress.next.href = "https://evil.example/#/settings"; progress.steps[3].href = "javascript:alert(1)";
    const bad = await renderView("onboardingView", { "/v1/pilot/progress": progress, "/v1/usage": null }, { sandbox: { pilot: true }, demo: false });
    expect(linksOf(bad)).not.toContain("https://evil.example/#/settings");
    expect(linksOf(bad)).not.toContain("javascript:alert(1)");
    // Under 75% of the quota, no notice; from 75%, a warning with the reset day.
    expect((await renderView("onboardingView", { "/v1/pilot/progress": progress, "/v1/usage": { ...usage, used: 10 } }, { sandbox: { pilot: true } })).kids.some((k) => /cs\.quota/.test(textOf(k)))).toBe(false);
    // E-mails that wait for a place (24 Dec 2026) are said at any count of the quota, and only while there are some.
    const waits = await renderView("onboardingView", { "/v1/pilot/progress": progress, "/v1/usage": { ...usage, used: 0, mail_refused_at_quota: 0, mail_waiting_new_senders: 4 } }, { sandbox: { pilot: true } });
    expect(textOf(waits.kids[1]!)).toBe('cs.quota.waiting{"n":"4"}');
    // From whom, those only typed apart; and while the pilot stands still, what then holds, with the refused ones.
    const from = [{ sender: "newsupplier.nl", checked: true, emails: 2 }, { sender: "jan@gmail.com", checked: true, emails: 1 }, { sender: "bergtex.example", checked: false, emails: 1 }];
    const ended = await renderView("onboardingView", { "/v1/pilot/progress": progress, "/v1/usage": { ...usage, used: 30, mail_refused_at_quota: 2, mail_waiting_new_senders: 4, mail_waiting_from: from, intake_ended: "days" } }, { sandbox: { pilot: true } });
    expect(textOf(ended.kids[1]!)).toBe('cs.quota.waiting_ended{"n":"4"} cs.quota.waiting_from{"who":"newsupplier.nl (2), jan@gmail.com"} cs.quota.waiting_typed{"who":"bergtex.example"} cs.quota.mail_ended{"n":"2"}');
    for (const lang of ["en", "nl"] as const) for (const [k, v] of [["waiting", "{n}"], ["waiting_ended", "{n}"], ["mail_ended", "{n}"], ["waiting_from", "{who}"], ["waiting_typed", "{who}"]] as const) expect((MESSAGES[lang] as Record<string, string>)[`cs.quota.${k}`]).toContain(v);
    expect(textOf((await renderView("onboardingView", { "/v1/pilot/progress": progress, "/v1/usage": { ...usage, used: 80, mail_refused_at_quota: 0 } }, { sandbox: { pilot: true } })).kids[1]!)).toMatch(/cs\.quota\.near\{"used":"80","quota":"100","reset":"2027-01-01"\}/);
  });

  it("the Onboarding and Pilot programme pages draw the next step, the quota when it bites, and the Feedback box", () => {
    const onboarding = PILOT_JS.slice(PILOT_JS.indexOf("async function onboardingView"), PILOT_JS.indexOf("async function menuPagesCard"));
    expect(onboarding).toMatch(/obNext\(P\)/);
    expect(onboarding).toMatch(/ppQuota\(U\)/);
    expect(onboarding).toMatch(/feedbackCard\(m\)/);
    const pilot = PILOT_JS.slice(PILOT_JS.indexOf("async function pilotView"), PILOT_JS.indexOf("// --- Onboarding progress"));
    expect(pilot).toMatch(/ppQuota\(U\),ppWaiting\(U\)/);
    // And beside the inbox address in Settings, where an owner looks for an invoice that did not come.
    expect(consolePage("n0nce", { origin: "https://app.example", rpId: "app.example", mailDomain: "" })).toMatch(/\{id:'invoice-address'\}\),held,/);
    // 18 Dec 2026: the pilot page's feedback is the pilot desk (the corner button on every pilot page, consoleCompany.ts
    // feedbackFab); the page itself ends with Discover more.
    expect(pilot).toMatch(/ppMore\(\)/);
    expect(COMPANY_JS).toContain("function feedbackFab(){");
    // The view never shows a raw record kind as the thing to do: the step's words, then the link.
    expect(onboarding).not.toMatch(/s\.missing\.join/);
  });
});

describe("the month's invoice quota: what happened and what to do", () => {
  it("refuses past the quota with nothing counted, says when it starts again and who raises it, and counts e-mails refused there", async () => {
    const c = testCloud({ engine: true });
    try {
      const P = await c.tenant("quota-pilot", { pilot: true });
      const O = await c.tenant("quota-other", { pilot: true });
      const now = new Date();
      await setCompanyMode(c.env.sql, P.id, { sandbox: true, pilot: true, invoice_quota: 1 }, "u_admin", now);
      await reserveIntake(c.env.sql, P.id, "upload", now);
      const refused = await reserveIntake(c.env.sql, P.id, "upload", now).then(() => null, (e: unknown) => e);
      expect(refused).toBeInstanceOf(PilotRefused);
      expect((refused as PilotRefused).code).toBe("invoice_quota");
      expect((refused as PilotRefused).message).toBe(quotaUsedWords(1, now));
      expect((refused as PilotRefused).message).toMatch(new RegExp(`nothing was filed\\. The count starts again on ${nextMonthStart(now)}; to go on sooner, ask Purser to raise the quota \\(the Feedback box`));
      expect((await intakeUsage(c.env.sql, P.id, now)).used).toBe(1);
      // An own e-mail (a member's) at the quota: refused, nothing filed, marked as the quota's. A new sender's never
      // counts against it, so it is not refused there (test/mail-new-senders.test.ts).
      await c.env.sql.run("UPDATE users SET email = 'owner@quota.example' WHERE tenant_id = ?", [P.id]);
      const mail = async (tenant: string, id: string) => {
        await c.env.blobs.put(`t/${tenant}/mail/${id}.eml`, new TextEncoder().encode("Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=quota.example\r\nFrom: owner@quota.example\r\nSubject: invoice\r\n\r\nsee attached\r\n"));
        await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [tenant, id, `t/${tenant}/mail/${id}.eml`, id, 10, now.toISOString()]);
        return fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: tenant, mail_id: id }, 1);
      };
      const out = await mail(P.id, "m_over");
      expect(out.outcome).toBe("refused");
      const row = await c.env.sql.first<{ status: string; note: string }>("SELECT status, note FROM inbound_mail WHERE tenant_id = ? AND id = ?", [P.id, "m_over"]);
      expect(row).toMatchObject({ status: "refused" });
      expect(row!.note.startsWith(QUOTA_MAIL_NOTE)).toBe(true);
      expect((await c.env.engine!(P.id).invoices()).length).toBe(0);
      // Another company's refused mail, or one refused for another reason, is not this company's count.
      await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, ?, ?, ?, ?, ?, 'refused', ?)", [O.id, "m_o", "k", "s", 1, now.toISOString(), `${QUOTA_MAIL_NOTE}x`]);
      await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, ?, ?, ?, ?, ?, 'refused', ?)", [P.id, "m_gone", "k2", "s2", 1, now.toISOString(), "the stored e-mail is gone; nothing was filed"]);
      const u = await intakeUsage(c.env.sql, P.id, now);
      expect(u).toMatchObject({ used: 1, quota: 1, remaining: 0, resets_on: nextMonthStart(now), mail_refused_at_quota: 1 });
      // The route answers the same fields, for the company's own key only.
      const r = await c.req("GET", "/v1/usage", { key: P.key });
      expect(r.json).toMatchObject({ resets_on: expect.stringMatching(/^\d{4}-\d{2}-01$/) });
      expect((await c.req("GET", "/v1/usage", { key: O.key })).json).toMatchObject({ used: 0, mail_refused_at_quota: 0 });
    } finally { c.close(); }
  }, 60_000);

  it("starts again on the first of the next UTC month, across a year", () => {
    expect(nextMonthStart(new Date("2026-12-31T23:59:59Z"))).toBe("2027-01-01");
    expect(nextMonthStart(new Date("2027-02-10T00:00:00Z"))).toBe("2027-03-01");
  });
});

describe("a test-money cap: what happened and what to do", () => {
  const caps = { invoice_max_cents: 100_000, day_cents: 200_000, month_cents: 300_000, budget_cents: 400_000 };
  const reasons = {
    payment: overCap(caps, { day_cents: 0, month_cents: 0, total_cents: 0 }, 150_000)!,
    day: overCap(caps, { day_cents: 150_000, month_cents: 150_000, total_cents: 150_000 }, 90_000)!,
    month: overCap(caps, { day_cents: 0, month_cents: 250_000, total_cents: 250_000 }, 90_000)!,
    budget: overCap({ ...caps, month_cents: 10_000_000 }, { day_cents: 0, month_cents: 0, total_cents: 350_000 }, 90_000)!,
  };

  it("each cap's refusal says that nothing was filed or sent and what to do for that cap", () => {
    expect(capRefusedWords(reasons.payment, NOW)).toMatch(/: nothing was filed and nothing is sent\. What to do: pay a smaller invoice, or ask Purser to raise the cap per payment \(/);
    expect(capRefusedWords(reasons.day, NOW)).toMatch(/What to do: try again after midnight UTC/);
    expect(capRefusedWords(reasons.month, NOW)).toMatch(/What to do: the month's cap starts again on 2027-01-01/);
    expect(capRefusedWords(reasons.budget, NOW)).toMatch(/What to do: ask Purser to top up the pilot's test money/);
  });

  it("still refuses before anything is filed, with those words; under the caps it lets the payment through", async () => {
    const sql = await fresh();
    await recordTestKyb(sql, "t_cap", NOW);
    await setCompanyMode(sql, "t_cap", { sandbox: true, pilot: true, caps }, "u_admin", NOW);
    const no = await pilotPrecheck(sql, "t_cap", ["1500.00"], NOW).then(() => null, (e: unknown) => e);
    expect(no).toBeInstanceOf(PilotRefused);
    expect(no).toMatchObject({ status: 409, code: "pilot_cap" });
    expect((no as Error).message).toBe(capRefusedWords(reasons.payment, NOW));
    const day = await pilotPrecheck(sql, "t_cap", ["900.00", "900.00", "900.00"], NOW).then(() => null, (e: unknown) => e);
    expect((day as PilotRefused).code).toBe("pilot_cap");
    expect((day as Error).message).toMatch(/cap a day.*What to do: try again after midnight UTC/);
    await expect(pilotPrecheck(sql, "t_cap", ["900.00"], NOW)).resolves.toBeUndefined();
  });

  it("the Dutch page reads the quota and every cap refusal in Dutch, its amounts with a Dutch comma, its dates as they are", () => {
    const q = nx(quotaUsedWords(100, NOW));
    expect(q).toBe("de 100 facturen van dit bedrijf voor 2026-12 zijn gebruikt (fair use in de pilot); er is niets ingediend. De telling begint opnieuw op 2027-01-01; om eerder verder te gaan, vraag Purser het maximum te verhogen (het feedbackvak op de pagina Pilotprogramma of in Instellingen, of de e-mail die bij het introductiegesprek is afgesproken)");
    for (const [k, r] of Object.entries(reasons)) {
      const nl = nx(capRefusedWords(r, NOW));
      expect(nl, k).toMatch(/: er is niets ingediend en niets verstuurd\. Wat te doen: /);
      expect(nl.replace(/EUR [\d,.]+/g, ""), `${k}: ${nl}`).not.toMatch(ENGLISH);
      for (const amount of r.match(/EUR [\d,.]+/g) ?? []) expect(nl, k).toContain(amount.replace(/\.$/, "").replace(/[.,]/g, (c) => (c === "." ? "," : ".")));
    }
  });
});
