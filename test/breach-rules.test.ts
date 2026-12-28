// The breach desk's rules on their own (src/breach/): the clocks, the early signs at and under their limits, what a
// note may not hold, the drafts' promises, and the committed pages equal to the code that writes them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTION_WORDS, clocksOf, freezePlan, KINDS, nextStep, personalIn, stateOf, type Answers, type Event } from "../src/breach/cases.js";
import { customerNotice, gapsIn, peopleMessage, supervisorFields } from "../src/breach/papers.js";
import { OWNER_CHOICES, RULES } from "../src/breach/law.js";
import { LIMITS, signsIn, type SignEvent } from "../src/breach/signs.js";
import { breachPages } from "../scripts/breach-pages.js";

const T0 = "2026-11-08T12:00:00.000Z", at = (h: number) => new Date(Date.parse(T0) + h * 3_600_000).toISOString();
const A: Answers = { kind: "unknown", since: null, companies: null, own_data: true, ongoing: "no" };
type Loose = Record<string, unknown> & { kind: string };
const state = (a: Partial<Answers>, ...more: (Loose & { h: number })[]) => stateOf("BR-2026-001", [{ kind: "opened", answers: { ...A, ...a }, drill: false, n: 1, at: T0, by: "x" }, ...more.map(({ h, ...e }, i) => ({ ...e, n: i + 2, at: at(h), by: "x" }))] as unknown as Event[]);
const sure = (h: number, since = h) => ({ kind: "aware", certain: "yes", since: at(since), reason: "because of it", h });

describe("the clocks", () => {
  it("72 hours count from being sure, run late one minute after, and a later 'sure' never moves them", () => {
    const s = state({}, sure(5), sure(30));
    const due = at(77), sup = (now: string) => clocksOf(s, now).find((c) => c.id === "supervisor")!;
    expect(sup(at(31))).toMatchObject({ due, state: "running" });
    expect(sup(due).state).toBe("running");
    expect(sup(at(77.02)).state).toBe("late");
  });
  it("a customer's clock has no number: the law gives none, and none is made up", () => {
    const c = clocksOf(state({ own_data: false, companies: ["t1"] }, { kind: "company", tenant: "t1", h: 0 }, sure(1)), at(90))[0]!;
    expect(c).toMatchObject({ id: "customers", due: null, state: "running" });
    expect(RULES.find((r) => r.id === "gdpr-33-2")!.hours).toBeNull();
  });
  it("the supervisor goes before the customers when its last day has begun", () => {
    const s = state({ companies: ["t1"] }, { kind: "company", tenant: "t1", h: 0 }, { kind: "counted", tenant: "t1", impact: {}, h: 0 }, sure(0));
    expect(nextStep(s, at(10)).code).toBe("tell_company");
    expect(nextStep(s, at(50)).code).toBe("decide_supervisor");
  });
  it("a freeze that failed is the next step, whatever else waits, also after an earlier success", () => {
    const f = (ok: boolean, h: number) => ({ kind: "froze", action: "end_sessions", ok, count: null, note: null, h });
    expect(nextStep(state({}, f(true, 0), f(false, 1)), at(2))).toMatchObject({ code: "retry_freeze", action: "end_sessions" });
    expect(nextStep(state({}, f(false, 0), f(true, 1)), at(2)).code).not.toBe("retry_freeze");
  });
});

it("wherever people are signed out, what was made in the period stops with it; every kind keeps the evidence", () => {
  for (const kind of KINDS) for (const ongoing of ["yes", "no", "unknown"] as const) {
    const p = freezePlan({ kind, ongoing, companies: ["t1"] });
    expect(p.auto.includes("end_sessions"), kind).toBe(p.auto.includes("end_new_access"));
    expect(p.auto).toContain("seal_evidence");
  }
});

it("finds an address, an account number, a phone number and a key in a note, and leaves plain words alone", () => {
  for (const [t, k] of [["a@b.nl", "email"], ["NL91ABNA0417164300", "iban"], ["06 12 34 56 78", "phone"], ["pck_kAbCdEfGh1234_xyz", "key"]] as const) expect(personalIn(`it was ${t} there`), t).toBe(k);
  for (const t of ["BR-2026-001 at 14:30 on 8 November 2026", "60 invoices of 12 suppliers", "One supplier called at 9"]) expect(personalIn(t), t).toBeNull();
});

describe("the early signs", () => {
  const now = at(0), e = (min: number, kind: string, o: Partial<SignEvent> = {}): SignEvent => ({ at: new Date(Date.parse(now) - min * 60_000).toISOString(), kind, tenant: "t1", actor: "u1", country: null, route: "GET /v1/x", ...o });
  const many = (n: number, kind: string, o: (i: number) => Partial<SignEvent> = () => ({})) => Array.from({ length: n }, (_, i) => e(50 - i * 0.5, kind, o(i)));
  it("a mass download at the limit, not one under it, and not when the caller always does that", () => {
    expect(signsIn(many(LIMITS.downloads, "data.export"), now).map((s) => s.kind)).toEqual(["mass_download"]);
    expect(signsIn(many(LIMITS.downloads - 1, "data.export"), now)).toEqual([]);
    const usual = Array.from({ length: 20 }, (_, i) => e(8 * 1440 - i, "data.export"));
    expect(signsIn([...usual, ...many(LIMITS.downloads, "data.export")], now)).toEqual([]);
  });
  it("a new country then an export; not from the usual country, not for a person never seen, not hours later", () => {
    const home = [5, 4, 3].map((d) => e(d * 1440, "passkey.success", { country: "NL" }));
    expect(signsIn([...home, e(50, "passkey.success", { country: "BR" }), e(10, "data.export")], now).map((s) => s.kind)).toEqual(["new_place_export"]);
    expect(signsIn([...home, e(50, "passkey.success", { country: "NL" }), e(10, "data.export")], now)).toEqual([]);
    expect(signsIn([e(50, "passkey.success", { country: "BR" }), e(10, "data.export")], now)).toEqual([]);
    expect(signsIn([...home, e(200, "passkey.success", { country: "BR" }), e(10, "data.export")], now)).toEqual([]);
  });
  it("one key from two countries; never two companies' keys together, and never the platform's own", () => {
    const k = "k0123456789ab", two = (o: Partial<SignEvent>) => signsIn([e(60, "data.access", { actor: k, country: "NL" }), e(20, "data.access", { actor: k, country: "BR", ...o })], now);
    expect(two({}).map((s) => s.kind)).toEqual(["key_two_countries"]);
    expect(two({ tenant: "t2" })).toEqual([]);
    expect(signsIn(many(60, "data.export", () => ({ actor: "platform:x" })), now)).toEqual([]);
  });
  it("many refused reads over several pages, not one page asking again", () => {
    expect(signsIn(many(LIMITS.refused, "access.denied", (i) => ({ route: `GET /v1/${i % 4}` })), now).map((s) => s.kind)).toEqual(["refused_reads"]);
    expect(signsIn(many(90, "access.denied"), now)).toEqual([]);
  });
});

describe("the drafts", () => {
  it("promise no hours to a customer and tell it nothing is certain that is not", () => {
    for (const kind of KINDS) for (const l of ["en", "nl"] as const) {
      const s = state({ kind, companies: ["t1"] }, { kind: "company", tenant: "t1", h: 0 }, ...freezePlan({ kind, ongoing: "yes", companies: ["t1"] }).auto.map((action) => ({ kind: "froze", action, ok: true, count: 1, note: null, h: 0 })));
      const n = customerNotice(s, "Made-up firm", null, l);
      expect(n.text).not.toMatch(/\b(24|48)\b/);
      expect(n.text, kind).not.toMatch(/these companies|deze bedrijven/);
      expect(gapsIn(peopleMessage(s, l, null).text)).toBeGreaterThan(0);
      expect(supervisorFields(s, null, l, null).length).toBeGreaterThan(20);
    }
    expect(OWNER_CHOICES[0]!.en).toMatch(/no signed agreement/);
    for (const w of Object.values(ACTION_WORDS)) expect(w.en && w.nl).toBeTruthy();
  });
});

describe("the committed pages", () => {
  it("are what the code writes", () => { for (const [path, text] of Object.entries(breachPages())) expect(readFileSync(path, "utf8"), `${path}: npm run breach:pages`).toBe(text); });
  it("the drill's record: three cases, and the newest run found nothing missing", () => {
    const d = JSON.parse(readFileSync("docs/compliance/breach-drill.json", "utf8")) as { runs: { cases: { checks: { ok: boolean }[] }[] }[] };
    expect(d.runs.length).toBeGreaterThan(1);
    expect(d.runs.at(-1)!.cases).toHaveLength(3);
    expect(d.runs.at(-1)!.cases.flatMap((x) => x.checks).filter((x) => !x.ok)).toEqual([]);
    expect(d.runs[0]!.cases.flatMap((x) => x.checks).some((x) => !x.ok)).toBe(true);
  });
  it("the signs' measurement was made with today's limits", () => expect((JSON.parse(readFileSync("docs/compliance/breach-signs.json", "utf8")) as { limits: unknown }).limits).toEqual({ ...LIMITS }));
});
