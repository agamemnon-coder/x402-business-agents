// The demo's invoices never run out of date. With one fixed due date (8 January 2027) they would have: within a week of
// it nothing is left to negotiate, and after it every sample is late. A test company's samples are dated by the day the
// company is made (src/engine/tryWorld.ts sampleSourcesOn, src/engine/host.ts tray) and stay the very same files for as
// long as it lives; a page that has no company yet says "in 14 days". Each day below starts new companies on that day.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { pilotPage } from "../cloud/src/try/pilotFivePage.js";
import { noscriptHtml } from "../cloud/src/tryPage.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { EXAMPLE_NOTE } from "../src/redesign/home.js";
import { windowHtml } from "../src/redesign/homeDemo.js";
import { samplePdf, sampleSourcesOn } from "../src/engine/tryWorld.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { LIBRARY, libraryOn } from "../src/try/scenarios/library.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud, type TestCloud } from "./support/cloud.js";

const DAYS = ["2026-12-24", "2027-01-02", "2027-01-09", "2027-01-16", "2027-12-31"];
const DAY = 86_400_000;
const after = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

interface Invoice { id: string; status: string; payable: boolean; invoice_no: string; due_date: string; findings: { code: string }[] }
interface Upload { kind: string; sha256: string; invoice: Invoice | null }
interface Row { key: string; row: { due_date: string }; expect: { kind: string; status?: string; finding?: string } }

let c: TestCloud, n = 0;
const at = (iso: string) => { vi.setSystemTime(new Date(iso)); c.clock.now = new Date(iso); };
beforeAll(async () => {
  c = testCloud({ engine: true, tryIt: { claude: false } });
  vi.useFakeTimers({ toFake: ["Date"] });
  at(`${DAYS[0]!}T09:00:00Z`);
  for (const [key, value] of [["starts", "on"], ["starts_per_address_hour", "50"], ["scenarios", "on"]]) expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key, value } })).status).toBe(200);
});
afterEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); c.close(); });

async function visitor(): Promise<string> {
  const r = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": `198.51.100.${++n}` } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.session as string;
}
const file = async (s: string, key: string) => {
  const r = await c.req("POST", `/v1/engine/samples/${key}`, { key: s });
  expect(r.status, `${key} ${JSON.stringify(r.json)}`).toBe(200);
  return r.json as unknown as Upload;
};

describe.each(DAYS)("a test company made on %s", (day) => {
  it("has samples due two weeks later, each with the outcome the tray expects and none of them late", async () => {
    at(`${day}T09:00:00Z`);
    const s = await visitor(), rows = (await c.req("GET", "/v1/engine/samples", { key: s })).json.items as Row[];
    expect(Object.fromEntries(rows.map((r) => [r.key, r.row.due_date]))).toEqual({ clean: after(day, 14), again: after(day, 10), renumbered: after(day, 10), bank: after(day, 14), unknown: after(day, 14), within: after(day, 14), cash: after(day, 21) });
    for (const r of rows) {
      const u = await file(s, r.key);
      expect(u.kind, r.key).toBe(r.expect.kind);
      if (r.expect.status) expect(u.invoice!.status, r.key).toBe(r.expect.status);
      const codes = u.invoice!.findings.map((f) => f.code);
      if (r.expect.finding) expect(codes, r.key).toContain(r.expect.finding);
      // Two small ones in a week are together above the limit: said on the second, on any day. Nothing says late.
      if (r.expect.status === "ready") expect(codes.filter((x) => x !== "possible_split"), r.key).toEqual([]);
      expect(u.invoice!.due_date, r.key).toBe(r.row.due_date);
    }
  });

  it("negotiates on the clean sample: its due date leaves room, and the agreed day is before it", async () => {
    at(`${day}T09:00:00Z`);
    const s = await visitor(), inv = (await file(s, "clean")).invoice!;
    const r = await c.req("POST", "/v1/try/negotiate", { key: s, body: { invoice_id: inv.id } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const a = r.json.agreement as { invoice_no: string; pay_by: string };
    expect(r.json).toMatchObject({ mode: "recorded", outcome: "agreed" });
    expect(a.invoice_no).toBe("BTX-2026-21");
    expect(a.pay_by > day && a.pay_by <= inv.due_date).toBe(true);
  });

  it("keeps the same files and the same signed terms past midnight, and the signature over them counts", async () => {
    at(`${day}T23:58:00Z`);
    const s = await visitor(), tray = async () => (await c.req("GET", "/v1/engine/samples", { key: s })).json.items;
    const before = await tray(), first = await file(s, "within"), clean = await file(s, "clean");
    const p = (await c.req("POST", `/v1/engine/invoices/${clean.invoice!.id}/pay`, { key: s })).json.proposal as { id: string; terms_sha256: string; challenge: string };
    const phone = new FakeAuthenticator(), st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    at(`${after(day, 1)}T00:03:00Z`);
    expect(await tray()).toEqual(before);
    expect(await file(s, "within")).toMatchObject({ kind: "duplicate_document", sha256: first.sha256 });
    expect(await file(s, "again")).toMatchObject({ kind: "duplicate_document", invoice: { status: "paid" } });
    expect(((await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json as { terms_sha256: string }).terms_sha256).toBe(p.terms_sha256);
    const a = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved" });
  });

  it("plays a scenario with invoices of that day", async () => {
    at(`${day}T09:00:00Z`);
    const i = LIBRARY.findIndex((s) => s.id === "financeable-en"), r = await c.req("POST", `/v1/try/scenarios/${i}`, { key: await visitor() });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ decided: { action: "pay" }, answer: { invoice: { due_date: after(day, 60) } } });
  });
});

it("the same day makes the same bytes, and another day other ones", async () => {
  const of = async (day: string) => Promise.all(sampleSourcesOn(day).map(async (s) => (await samplePdf(s)).toString("base64")));
  const one = await of("2027-01-02");
  expect(await of("2027-01-02")).toEqual(one);
  (await of("2027-01-03")).forEach((b, i) => expect(b).not.toBe(one[i]));
});

it("the scenarios keep their ids, titles and right answers on any day", () => {
  const facts = (l: typeof LIBRARY) => l.map((s) => ({ id: s.id, title: s.title, expect: s.expect, files: s.files.map((f) => f.filename) }));
  for (const day of DAYS) expect(facts(libraryOn(day))).toEqual(facts(LIBRARY));
});

it("a page without a company names no due date", () => {
  const fixed = /8 (?:Jan(?:uary)?|januari)|2027/;
  expect(noscriptHtml()).toContain("14 days after you start");
  expect(noscriptHtml()).not.toMatch(fixed);
  expect(windowHtml()).toContain("due in 14 days");
  expect(windowHtml()).not.toMatch(fixed);
  expect(EXAMPLE_NOTE.due).toBe("in 14 days");
  const example = (lang: "en" | "nl") => /"example":\{[^}]*\}/.exec(pilotPage("n", { rpId: "localhost", open: true } as never, lang))![0];
  expect(example("en")).toContain('"due":"in 14 days"');
  expect(example("nl")).toContain('"due":"over 14 dagen"');
});

it("a company that started with the committed files keeps them", async () => {
  at("2026-12-24T09:00:00Z");
  const t = await c.tenant("made-before"), old = SAMPLES.find((s) => s.key === "again")!;
  const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: old.filename, mime: "application/pdf", base64: old.base64 } });
  expect(up.status, JSON.stringify(up.json)).toBe(200);
  const rows = (await c.req("GET", "/v1/engine/samples", { key: t.session })).json.items as Row[];
  expect(rows.map((r) => r.row.due_date)).toEqual(SAMPLES.map((s) => s.row!.due_date));
  expect((await file(t.session, "again")).kind).toBe("duplicate_document");
});
