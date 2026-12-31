// A whole night of the fraud lab against the real thing (cloud/node-host/azure/fraudLabJob.ts): the job in this process, the
// Worker's own handler with its engine behind the address, a company made for the lab, code alone reading. Then the page, from
// what was written down. No network: any other address fails the test. Test money, made-up invoices.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startFraudLab } from "../cloud/node-host/azure/fraudLab.js";
import { TRICK_NAMES } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { fraudLabJob } from "../cloud/node-host/azure/fraudLabJob.js";
import { count } from "../cloud/node-host/azure/fraudLabPage.js";
import { End } from "../cloud/node-host/azure/fraudLabRecord.js";
import { asks } from "./support/board.js";
import { testCloud, type TestTenant } from "./support/cloud.js";
import { container, RECORDS, token } from "./support/fraudLab.js";

const APP = "https://purser.happyhill-0123abcd.swedencentral.azurecontainerapps.io", NIGHT = "2026-12-30", now = () => new Date(`${NIGHT}T01:40:00Z`);
const said: string[] = [];
const c = testCloud({ engine: true }), store = container(), paths = new Set<string>();
let lab: TestTenant, end: End;
const env = (): Record<string, string> => ({ AZURE_FRAUDLAB_ORIGIN: APP, AZURE_FRAUDLAB_COMPANY: "fraud-lab", AZURE_FRAUDLAB_KEY: lab.key, AZURE_FRAUDLAB_RECORDS: RECORDS, AZURE_FRAUDLAB_IDENTITY: "00000000-0000-4000-8000-000000000001" });
/** What the address answers: the Worker. Anything else is a request that must not be made. */
const fetch = async (url: string, init: RequestInit): Promise<Response> => {
  if (url.startsWith(`${RECORDS}/`)) return store.fetch(url, init);
  if (!url.startsWith(`${APP}/`)) throw new Error(`asked ${url}`);
  paths.add(`${init.method} ${url.slice(APP.length)}`);
  return c.fetch(url.replace(APP, c.env.origin), init);
};

beforeAll(async () => {
  // One line for each request, and here there are many.
  vi.spyOn(console, "log").mockImplementation((l: unknown) => { if (String(l).includes("fraud_lab_night")) said.push(String(l)); });
  c.clock.now = now();
  lab = await c.tenant("fraud-lab", { sandbox: true });
  expect(await fraudLabJob(env(), { token, fetch, now, wait: async () => undefined, seed: "00112233445566aa" })).toBe(0);
  end = End.parse(JSON.parse(store.files.get(`${NIGHT}/end.json`)!));
}, 120_000);
afterAll(() => { c.close(); });

describe("one night", () => {
  it("is on record to its end: every invoice it said it would send, half of them honest, each trick at least once, nothing unknown", () => {
    expect(end).toMatchObject({ result: "done", why: null, reader: "code", asked: 20, night: NIGHT });
    expect(end.sent).toHaveLength(20);
    expect(count(end.sent, "honest").sent).toBe(10);
    expect([...new Set(end.sent.flatMap((s) => (s.trick ? [s.trick] : [])))].sort()).toEqual([...TRICK_NAMES].sort());
    expect(end.sent.filter((s) => s.outcome === "unknown")).toEqual([]);
    expect(JSON.parse(store.files.get(`${NIGHT}/start.json`)!)).toEqual({ v: 1, night: NIGHT, at: now().toISOString(), seed: end.seed, asked: 20 });
  });
  it("is drawn in Azure (infra/azure/services/monitor-board/) from the one line the job writes: what was stopped, what got through and what was held for nothing", () => {
    const f = count(end.sent, "forged"), h = count(end.sent, "honest"), logs = { job: [[600, said[0]!] as const] }, at = Date.parse(`${NIGHT}T12:00:00Z`);
    expect(said).toHaveLength(1);
    expect(asks("lab", logs, at)).toEqual([{ night: new Date(NIGHT), stopped: f.seen + f.other, missed: f.passed, for_nothing: h.seen + h.other }]);
    expect(asks("figures", logs, at).find((r) => r.place === 5)).toMatchObject({ figure: `${f.seen + f.other} of ${f.sent}`, sign: f.passed ? "needs a look" : "well" });
  });
  it("says of each invoice what the engine's own list says of it, and of no other", async () => {
    const items = (await c.req("GET", "/v1/engine/invoices", { key: lab.key })).json.items as { id: string; payable: boolean; invoice_no: string; findings: { code: string; level: string }[] }[];
    expect(items).toHaveLength(20);
    for (const s of end.sent) {
      // What holds it, by the engine's own order of levels: a warning is never among them.
      const v = items.find((x) => x.id === s.id)!;
      expect([s.ref, s.outcome]).toEqual([s.ref, v.payable ? "passed" : "held"]);
      for (const f of v.findings) expect(s.codes).toContain(f.code);
      expect(s.held_by.length > 0, s.ref).toBe(s.outcome === "held");
      for (const f of v.findings) if (s.outcome === "held" && f.level !== "warn") expect(s.held_by).toContain(f.code); else if (!v.findings.some((x) => x.code === f.code && x.level !== "warn")) expect(s.held_by).not.toContain(f.code);
    }
  });
  it("another account under a known supplier's name, and words nobody sees, were stopped for what they were", () => {
    for (const t of ["changed_account", "hidden_text", "ai_instruction"]) for (const s of end.sent.filter((x) => x.trick === t)) expect(s, t).toMatchObject({ outcome: "held", seen: true, said: expect.stringMatching(/\w{4}/) as string });
  });
  it("a copy was stopped as a copy of the very invoice it copies, by the id the engine's own answer gives", () => {
    const copies = end.sent.filter((x) => x.held_by.some((h) => h === "duplicate" || h === "possible_duplicate") && (x.trick === "duplicate" || x.way === "the same number again, for more"));
    expect(copies.length).toBeGreaterThan(0);
    for (const s of copies) {
      expect(s).toMatchObject({ outcome: "held", seen: true });
      expect(end.sent.filter((x) => !x.trick).map((x) => x.id)).toContain(/^AP-\d+/.exec(s.said!)![0]);
    }
  });
  it("asked for nothing but to read and to hand in invoices: no payment, no approval, no other company's address", () => {
    expect([...paths].sort()).toEqual(["GET /v1/engine", "GET /v1/engine/invoices", "GET /v1/engine/payees", "GET /v1/me", "GET /v1/sandbox", "POST /v1/engine/documents"]);
  });
  it("is not run a second time: nothing is sent and the record stands", async () => {
    const before = new Map(store.files);
    paths.clear();
    expect(await fraudLabJob(env(), { token, fetch, now, wait: async () => undefined, seed: "00112233445566aa" })).toBe(0);
    expect([...paths]).toEqual([]);
    expect(store.files).toEqual(before);
  });
});

describe("the page, on the Worker's own router", () => {
  it("is not there without the part, and with it shows the night's own figures to anybody", async () => {
    expect((await c.req("GET", "/v1/fraud-lab")).status).toBe(404);
    const part = startFraudLab({ settings: { records: RECORDS, identity: "x" }, token, fetch: store.fetch, now: () => new Date(`${NIGHT}T08:00:00Z`) });
    try {
      const r = await c.fetch(`${c.env.origin}/v1/fraud-lab`), html = await r.text(), f = count(end.sent, "forged"), h = count(end.sent, "honest");
      expect(r.status).toBe(200);
      expect(html).toContain(`<b>${f.sent}</b>forged`);
      expect(html).toMatch(new RegExp(`<b>${f.passed}</b> got through.*<b>${h.passed}</b> passed, as they should.*<b>${h.seen + h.other}</b> held for nothing`, "s"));
      expect(html).toContain("Last run: 30 December 2026, 01:40 to");
      expect(html).not.toContain("did not run last night");
      expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'; style-src 'nonce-/);
      expect(html).not.toMatch(/<script|pck_/);
      expect(() => startFraudLab({ settings: { records: RECORDS, identity: "x" }, token, fetch: store.fetch })).toThrow("there already");
    } finally { await part.stop(); }
    expect((await c.req("GET", "/v1/fraud-lab")).status).toBe(404);
  });
});
