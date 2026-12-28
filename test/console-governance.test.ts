// What Home and Records say about a data breach, who gets the data and one person's data (cloud/src/consoleGov.ts), with
// the page's own script (./support/pageScript.ts): Home never says that nothing waits while a clock runs or cannot be read,
// and a search that could not open every invoice never says that nobody is in them.
import { NOT_FOUND, notFound, SEARCHED } from "../src/lib/personSearch.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { GOV_WORDS } from "../cloud/src/consoleGov.js";
import { WAIT_WORDS } from "../cloud/src/consoleWait.js";
import { AI_TOLD } from "../cloud/src/aiTold.js";
import { SECURITY_ROUTES } from "../cloud/src/securityAudit.js";
import { PROOF_WORDS } from "../cloud/src/consoleProof.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer } from "./support/pageScript.js";

const ORIGIN = "https://app.example";
const page = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], guest: false, tells: { email: false, push: false } });
const open = <F>(expose: string, lang: "en" | "nl" = "en", answer?: (m: string, path: string) => PageAnswer): F => runPage<F>(page, expose, {
  origin: ORIGIN, meta: "purser-cloud", ...(answer ? { answer } : {}),
  stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) },
});
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
const all = (n: FakeElement, tag: string) => n.descendants().filter((e) => e.tagName === tag);
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000 + 60_000).toISOString();
const OWNER = { kind: "session", role: "owner", approves: true, scopes: ["admin", "ap", "approve"], tenant: { name: "Acme" }, user: { id: "u1" } };
type Clocks = { hours: number; running: { id: string; due_at: string; source: string; again?: true }[] } | null;
const top = (clocks: Clocks | undefined, items: object[] = [], lang: "en" | "nl" = "en") => {
  const p = open<{ top(m: unknown, items: unknown, H: unknown, o: unknown): { now: FakeElement[] }; clock(m: unknown, c: unknown): unknown }>("({top:todayTop,clock:gvClock})", lang);
  const out = p.top(OWNER, items, null, { now: Date.now(), pilot: null, stopped: false, breach: p.clock(OWNER, clocks) }).now;
  return { h1: out.flatMap((e) => [e, ...e.descendants()]).find((e) => e.tagName === "h1")!.textContent, all: out.map((e) => e.textContent).join(" | "), links: out.flatMap((e) => e.descendants()).filter((e) => e.tagName === "a").map((a) => a.href) };
};
const one = (o: object = {}) => ({ hours: 72, running: [{ id: "inc_1", due_at: inHours(50), source: "company", ...o }] });
const ready = { id: "AP-1", status: "ready", vendor: "Bergtex", currency: "EUR", total: "10.00", findings: [] };

describe("Home while the 72 hours of a data breach run", () => {
  it("makes the breach the heading when nothing else waits, and never says that nothing waits", () => {
    const h = top(one());
    expect(h.h1).toBe("Data breach: 2 days left to report it");
    expect(h.all).not.toContain("Nothing waits for you.");
    expect(h.links).toContain("#/records/incidents");
    // Once, not twice.
    expect(h.all.split("2 days left").length).toBe(2);
    expect(top(one(), [], "nl").h1).toBe("Datalek: nog 2 dagen om het te melden");
  });

  it("stands above what else waits for this person", () => {
    const h = top(one(), [ready]);
    expect(h.h1).not.toContain("Data breach");
    expect(h.all.indexOf("Data breach: 2 days left")).toBeGreaterThanOrEqual(0);
    expect(h.all.indexOf("Data breach: 2 days left")).toBeLessThan(h.all.indexOf(h.h1));
  });

  it("asks to look again when Purser sent more after 'not reported', and says it when the hours are over", () => {
    expect(top(one({ again: true })).h1).toMatch(/^Data breach: there is more to know\. Look again/);
    expect(top(one({ due_at: inHours(-3) })).h1).toBe("Data breach: the 72 hours to report it are over");
  });

  it("says in one line that the clocks could not be read, and does not say that nothing waits", () => {
    const h = top(null);
    expect(h.all).toContain(GOV_WORDS.en.home_unread);
    expect(h.all).not.toContain("Nothing waits for you.");
    expect(h.h1).toBe(GOV_WORDS.en.home_pay0);
  });

  it("is as before when no clock runs", () => {
    const h = top({ hours: 72, running: [] });
    expect(h.h1).toBe("Nothing waits for you.");
    expect(h.links).not.toContain("#/records/incidents");
  });
});

describe("one incident on its page", () => {
  const line = (o: object) => ({ id: "l", at: "2026-12-20T10:00:00.000Z", by: "u1", kind: "opened", aware_at: null, people_about: null, records_about: null, data: [], people: [], reported_at: null, ...o });
  const card = (i: object) => open<{ el: FakeElement }>(`({el:gvCard(${JSON.stringify({ id: "inc_1", purser_ref: null, source: "company", late: false, notice_text: { en: "", nl: "" }, ...i })},72,{},()=>{})})`).el;
  it("Purser's own first notice keeps its day when the company corrects when it knew, and a reopened choice is said", () => {
    const e = card({ source: "purser", purser_ref: "INC-2026-001", status: "running", again: true, aware_at: "2026-12-22T10:00:00.000Z", due_at: "2026-12-25T10:00:00.000Z", lines: [line({ by: "platform:x", aware_at: "2026-12-20T10:00:00.000Z" })] });
    expect(all(e, "h2")[0]!.textContent).toMatch(/Purser told you on 20 December/);
    expect(e.textContent).toContain(GOV_WORDS.en.again_p);
    expect(e.textContent).toContain(GOV_WORDS.en.s_again);
    expect(all(e, "button").map((b) => b.textContent)).toEqual(expect.arrayContaining([GOV_WORDS.en.b_reported, GOV_WORDS.en.b_not]));
  });
  it("asks why it was late when an earlier time makes a report late, and only then", () => {
    const e = card({ status: "reported", aware_at: "2026-12-20T10:00:00.000Z", due_at: "2026-12-23T10:00:00.000Z", lines: [line({ aware_at: "2026-12-20T10:00:00.000Z" }), line({ kind: "reported", reported_at: "2026-12-21T10:00:00.000Z", reference: "AP-1" })] });
    (all(e, "button").find((b) => b.textContent === GOV_WORDS.en.b_add)!.onclick as () => void)();
    const late = e.descendants().find((x) => x.className === "gv-f" && x.textContent.startsWith("Why is it later"))!, aware = all(e, "input").find((x) => x.type === "datetime-local")!;
    expect(late.hidden).toBe(true);
    aware.value = "2026-12-10T10:00"; (aware.oninput as () => void)();
    expect(late.hidden).toBe(false);
    aware.value = "2026-12-20T09:00"; (aware.oninput as () => void)();
    expect(late.hidden).toBe(true);
  });
});

describe("the search for one person", () => {
  it("no answer says a flat \"not found\": every one names the text it looked in, and says to look yourself", () => {
    // Each sentence the search, its API answer and the erasure of a contact person can say, in both languages.
    for (const lang of ["en", "nl"] as const) {
      expect(notFound(lang)).toMatch(/^(Not found in the text Purser can read\.|Niet gevonden in de tekst die Purser kan lezen\.) .*(look yourself|kijk zelf)/);
      const words = [...Object.entries(GOV_WORDS[lang]).filter(([k]) => k.startsWith("ps_")).map(([, v]) => v), SEARCHED[lang], notFound(lang), ...Object.entries(MESSAGES[lang]).filter(([k]) => k.startsWith("cs.rec.da.c_")).map(([, v]) => String(v))];
      expect(words.length).toBeGreaterThan(20);
      for (const w of words) expect(w.replace(NOT_FOUND[lang].said, "")).not.toMatch(/not found|no invoice|none found|nothing found|niet gevonden|geen factuur|niets gevonden/i);
    }
  });
  const LOOKED = "We looked at the text of each invoice.";
  const search = async (r: object | object[], lang: "en" | "nl" = "en") => {
    const answers = [r].flat();
    const el = open<{ el: FakeElement }>("({el:gvPersonSearch()})", lang, (_m, path) => (path.startsWith("/v1/engine/person-search") ? answers.length ? { status: 200, json: { found_in: [], not_opened: [], looked: 1, total: 1, next: null, stays: "These invoices stay.", searched: LOOKED, ...answers.shift() } } : { status: 503, json: { error: "the engine is away" } } : { status: 404, json: { error: "none" } })).el;
    all(el, "input")[0]!.value = "Vera";
    await (all(el, "form")[0]!.onsubmit as (e: object) => Promise<void>)({ preventDefault: () => undefined });
    await settle();
    return el.descendants().find((e) => e.className === "gv-res")!;
  };
  it("never says that no invoice names the person: only that they were not found, and in what", async () => {
    for (const lang of ["en", "nl"] as const) {
      const r = await search({}, lang);
      expect(all(r, "b")[0]!.textContent).toBe(GOV_WORDS[lang].ps_none);
      expect(`${GOV_WORDS[lang].ps_none} ${GOV_WORDS[lang].ps_none_then}`).toBe(notFound(lang));
      expect(r.textContent).toContain(NOT_FOUND[lang].then);
      expect(r.textContent).toContain(LOOKED);
      expect(JSON.stringify(GOV_WORDS[lang])).not.toMatch(/No invoice names this person|staat op geen factuur/);
    }
    expect((await search({ found_in: ["AP-1"] })).textContent).toContain(LOOKED);
  });
  it("goes on until every invoice was looked at, and adds the parts up", async () => {
    const r = await search([{ found_in: ["AP-1"], looked: 50, total: 90, next: "AP-0050" }, { found_in: ["AP-7"], not_opened: ["AP-8"], looked: 40, total: 90 }]);
    expect(all(r, "b")[0]!.textContent).toBe("2 invoices name this person.");
    expect(all(r, "a").map((a) => a.textContent)).toEqual(["AP-1", "AP-7", "AP-8"]);
  });
  it("cut off half way, it says how far it came, not that the person was not found", async () => {
    const r = await search([{ looked: 50, total: 90, next: "AP-0050" }]);
    expect(r.textContent).toContain("50 of 90");
    expect(r.textContent).not.toContain(GOV_WORDS.en.ps_none);
    expect(r.textContent).toContain("the engine is away");
  });
  it("with nothing found and some not opened, it does not say that no invoice names the person", async () => {
    for (const lang of ["en", "nl"] as const) {
      const r = await search({ not_opened: ["AP-1", "AP-2", "AP-3"] }, lang);
      expect(all(r, "b")[0]!.textContent).toBe(NOT_FOUND[lang].said);
      expect(r.textContent).toContain(NOT_FOUND[lang].then);
      expect(all(r, "a").map((a) => a.textContent)).toEqual(["AP-1", "AP-2", "AP-3"]);
    }
    expect(all(await search({}), "b")[0]!.textContent).toBe(GOV_WORDS.en.ps_none);
  });
});

describe("who gets the data", () => {
  const draw = (r: object, lang: "en" | "nl" = "en") => open<{ el: FakeElement }>(`({el:gvWho(${JSON.stringify(r)})})`, lang).el;
  const claude = { id: "anthropic", name: "Anthropic (Claude API)", does: "x", place: "us", group: "on", switch_at: "#/pilot" };
  it("says that Claude can be switched off, and where; and Cloudflare's place with its limit", () => {
    const e = draw({ processors: [claude, { id: "cloudflare", name: "Cloudflare", does: "x", place: "eu_in_part", group: "always" }] });
    expect(e.textContent).toMatch(/You can switch this off/);
    expect(all(e, "a").map((a) => a.href)).toContain("#/pilot");
    expect(e.textContent).toContain(GOV_WORDS.en.who_eu_in_part);
    expect(all(e, "span").map((s) => s.textContent)).not.toContain("EU");
    expect(draw({ processors: [{ ...claude, group: "always", switch_at: undefined }] }).textContent).not.toMatch(/You can switch this off/);
  });
  it("a change that began already is said to have begun", () => {
    const c = { id: "x", what: "service", from: "A", to: "B", says: "Mail.", starts_on: "2027-01-10", sooner_because: "A stopped." };
    expect(draw({ processors: [], coming: [{ ...c, began: true }] }).textContent).toMatch(/Since 10 January 2027: A became B/);
    expect(draw({ processors: [], coming: [c] }).textContent).toMatch(/This changes soon.*From 10 January 2027: A becomes B/);
  });
  it("every word is there in both languages", () => { expect(Object.keys(GOV_WORDS.nl).sort()).toEqual(Object.keys(GOV_WORDS.en).sort()); });
});

describe("what one person made less strict (cloud/src/consoleWait.ts)", () => {
  const starts = inHours(20);
  const item = { id: "lw_1", kind: "setting", what: "step_up", changes: [{ key: "step_up", from: true, to: false }], asked_by: "u2", asked_by_name: "Bea Owner", asked_at: starts, starts_at: starts, statement: "purser/second-person/v1\nt_1\nlw_1\nabc", mine: false, can_confirm: true };
  const card = async (items: object[], others: object[], lang: "en" | "nl" = "en", role = "owner") => {
    const p = open<(m: unknown) => Promise<FakeElement | null>>("waitCard", lang, (_m, path) => ({ status: 200, json: path.startsWith("/v1/waiting") ? { items, others } : {} }));
    return p({ ...OWNER, role });
  };

  it("says when it starts and who asked; only a second person gets the button to start it, everyone who decides can stop it", async () => {
    const c = (await card([item], [{ id: "u2", name: "Bea Owner" }]))!;
    expect(c.textContent).toContain("“Ask again before sensitive changes” goes off");
    expect(c.textContent).toMatch(/Starts (today|tomorrow) at \d\d:\d\d\. Bea Owner asked for this\. Until then nothing changes\./);
    expect(all(c, "button").map((b) => b.textContent)).toEqual([WAIT_WORDS.en.b_go, WAIT_WORDS.en.b_stop]);
    const mine = (await card([{ ...item, mine: true, can_confirm: false }], [{ id: "u2", name: "Bea Owner" }]))!;
    expect(all(mine, "button").map((b) => b.textContent)).toEqual([WAIT_WORDS.en.b_stop]);
    expect(mine.textContent).toContain(WAIT_WORDS.en.can);
  });

  it("who may not start it sooner reads why in one short line, and can stop it", async () => {
    for (const lang of ["en", "nl"] as const) for (const why of ["too_new", "asker_renamed", "asker_new", "own_change"] as const) {
      const c = (await card([{ ...item, asked_by: "u2", can_confirm: false, why_not: why }], [{ id: "u2", name: "Bea Owner" }], lang))!;
      expect(all(c, "button").map((b) => b.textContent)).toEqual([WAIT_WORDS[lang].b_stop]);
      expect(c.textContent).toContain(WAIT_WORDS[lang][why]);
      expect(WAIT_WORDS[lang][why].length).toBeLessThan(120);
    }
    // Their own change says who can start it, not that an account has their name.
    expect((await card([{ ...item, asked_by: "u1", mine: true, can_confirm: false, why_not: "own_change" }], [{ id: "u2", name: "Bea Owner" }]))!.textContent).not.toContain(WAIT_WORDS.en.own_change);
    expect((await card([item], [{ id: "u2", name: "Bea Owner" }]))!.textContent).not.toContain("not start it sooner");
  });

  it("a CFO who is being removed reads it as theirs, everyone else by name, with only Stop: nobody starts it sooner", async () => {
    const leaves = { ...item, id: "cl_1", kind: "removal", what: "cfo", changes: [{ key: "cfo", label: "you", from: "Cleo CFO", to: "" }], statement: "", can_confirm: false, why_not: null };
    const mine = (await card([leaves], [{ id: "u2", name: "Bea Owner" }], "en", "cfo"))!, other = (await card([{ ...leaves, changes: [{ ...leaves.changes[0]!, label: "other" }] }], [{ id: "u2", name: "Bea Owner" }], "nl"))!;
    expect(mine.textContent).toMatch(/You are removed as CFO.*Starts (today|tomorrow).*Bea Owner asked for this\..*The CFO can stop this with their own passkey/);
    expect(other.textContent).toMatch(/Cleo CFO wordt verwijderd als CFO.*Tot dan verandert er niets/);
    for (const [c, stop] of [[mine, WAIT_WORDS.en.b_stop], [other, WAIT_WORDS.nl.b_stop]] as const) expect(all(c, "button").map((b) => b.textContent)).toEqual([stop]);
  });

  it("one person alone reads that it starts at once; an accountant gets no card", async () => {
    expect((await card([], [], "nl"))!.textContent).toContain("Je bent hier de enige die beslist.");
    expect(await card([item], [], "en", "accountant")).toBeNull();
  });

  it("Home says it in one line, and says so when it could not be read", () => {
    const line = open<(m: unknown, r: unknown) => FakeElement | null>("waitLine");
    expect(line(OWNER, { items: [item], others: [] })!.textContent).toMatch(/A rule gets less strict (today|tomorrow) at/);
    expect(line(OWNER, { items: [], others: [] })).toBeNull();
    expect(line(OWNER, null)!.textContent).toContain(WAIT_WORDS.en.home_unread);
    expect(line({ ...OWNER, role: "viewer" }, null)).toBeNull();
  });

  it("on Home a data breach stands first, and the change that waits under it", () => {
    const run = open<(breach: unknown) => FakeElement[]>("((b)=>{const w=el('div','');w.id='td-waiting';return todayTop({role:'owner',scopes:['admin'],tenant:{name:'Northwind'}},[],null,{now:new Date(),breach:b,waits:w}).now})");
    const ids = (b: unknown) => run(b).map((x) => x.id).filter((x) => x === "td-incident" || x === "td-waiting");
    expect(ids({ text: "Data breach: 52 hours left to report it" })).toEqual(["td-incident", "td-waiting"]);
    expect(ids({ text: "We could not see whether a data breach is open.", unread: true })).toEqual(["td-incident", "td-waiting"]);
    expect(ids(null)).toEqual(["td-waiting"]);
  });

  it("the first steps stand right under the heading, also when something stands above it; Home has no field of its own to ask or search in", () => {
    const run = open<(breach: unknown, waits: boolean) => FakeElement[]>("((b,x)=>{const w=el('div','');w.id='td-waiting';return todayTop({role:'owner',scopes:['admin'],tenant:{name:'Northwind',sandbox:true}},[],null,{now:new Date(),breach:b,waits:x?w:null,box:{time:null,claude:null}}).now})");
    const breach = { text: "Data breach: 52 hours left to report it" }, unread = { text: "We could not see whether a data breach is open.", unread: true };
    for (const [b, w] of [[null, false], [null, true], [breach, false], [breach, true], [unread, true]] as const) {
      const out = run(b, w), head = out.findIndex((x) => x.className.split(" ").includes("td-h")), way = out.findIndex((x) => [x, ...x.descendants()].some((y) => y.id === "td-welcome"));
      expect(head).toBeGreaterThanOrEqual(0); // Nothing else to do: they are the heading's own button (28 Dec 2026); a breach or its unread clocks as the heading: right under it.
      expect([head, head + 1], JSON.stringify([b, w])).toContain(way);
      expect(out.flatMap((x) => [x, ...x.descendants()]).filter((x) => ["form", "input"].includes(x.tagName))).toEqual([]);
    }
    expect(page).not.toContain("td-ask");
  });

  it("has every word in both languages", () => { expect(Object.keys(WAIT_WORDS.nl).sort()).toEqual(Object.keys(WAIT_WORDS.en).sort()); });
});

describe("proof of a period and who may do what, on the page", () => {
  it("names each export of the month in words, by a person's name: never an address or an id", async () => {
    const routes = Object.entries(SECURITY_ROUTES).filter(([, k]) => k === "data.export").map(([r]) => r);
    expect(routes.length).toBeGreaterThan(8);
    for (const lang of ["en", "nl"] as const) {
      const p = open<{ run(b: FakeElement): Promise<void>; body: FakeElement; name(r: string): string }>("({run:REC_PAGES.monthly,body:el('div',''),name:pfExport})", lang, (_m, path) => ({ status: 200, json: path === "/v1/records/digests"
        ? { items: [], mail_ready: false, mail_on: false, this_month: { month: "2026-12", paid: [], paid_total: {}, held: [], limits: [], suppliers: [], reads: ["u_1", "u_gone", "key_9"].map((by) => ({ what: "export", route: "GET /v1/users/{id}/data", by, at: "2026-12-24T10:00:00.000Z" })) } }
        : path.startsWith("/v1/users") ? { items: [{ id: "u_1", display_name: "Bea Visser" }] } : OWNER }));
      await p.run(p.body);
      const said = p.body.textContent;
      expect(said).toContain("Bea Visser");
      expect(said).not.toMatch(/GET |u_1|u_gone|key_9|\{id\}/);
      // Every export the cloud writes down has words of its own.
      for (const r of routes) expect([PROOF_WORDS[lang].x_other, "x_other"], r).not.toContain(p.name(r));
    }
  });

  it("offers 12 months, 4 quarters and 2 years, over a new year too, with last month chosen", () => {
    const p = open<{ periods(d: Date): Record<string, string[]>; name(p: string): string }>("({periods:pfPeriods,name:pfName})", "nl");
    const x = p.periods(new Date("2027-01-15T10:00:00Z"));
    expect([x.months!.length, x.months![0], x.months![1], x.months!.at(-1)]).toEqual([12, "2027-01", "2026-12", "2026-02"]);
    expect([x.quarters, x.years]).toEqual([["2027-Q1", "2026-Q4", "2026-Q3", "2026-Q2"], ["2027", "2026"]]);
    expect(p.name("2026-Q4")).toBe("Kwartaal 4, 2026");
    expect(Object.keys(PROOF_WORDS.nl).sort()).toEqual(Object.keys(PROOF_WORDS.en).sort());
  });

  it("makes the file part by part and gives the download; a log that does not add up gets no file and says so", async () => {
    let n = 0;
    const mk = (broken: boolean) => open<(o: boolean) => FakeElement[]>("pfCards", "en", (_m, path) => broken ? { status: 409, json: { error: "row 2", code: "chain_broken" } } : path.endsWith("/next") ? { status: 200, json: ++n < 2 ? { status: "building", done: 1, of: 2 } : { status: "ready", url: "https://app.example/v1/export/download/xp_1/zip?x", files: 12, bytes: 40_000, signed: false } } : { status: 201, json: { id: "xp_1", done: 0, of: 2 } });
    const [file] = mk(false)(true);
    await (all(file!, "button")[0] as unknown as { onclick(): Promise<void> }).onclick();
    expect(file!.textContent).toContain("Your file is ready: 12 files, 40 kB.");
    expect(file!.textContent).toContain(PROOF_WORDS.en.unsigned);
    expect(all(file!, "a").map((a) => a.href)).toEqual(["https://app.example/v1/export/download/xp_1/zip?x"]);
    const [no] = mk(true)(true);
    await (all(no!, "button")[0] as unknown as { onclick(): Promise<void> }).onclick();
    expect(no!.textContent).toContain(PROOF_WORDS.en.broken);
    expect(all(no!, "a")).toEqual([]);
    expect(mk(false)(false)).toEqual([]);
  });

  it("the card about the AI shows until it is read; a person's rights read as sentences, with the limit in force", () => {
    const p = open<{ card(m: unknown): FakeElement | null; say(m: string[], from: string | null): string; one(r: unknown): FakeElement | null }>("({card:aiCard,say:mySay,one:myOne})");
    expect(all(p.card({ ...OWNER, ai_told_due: AI_TOLD.version })!, "li").map((l) => l.textContent)).toEqual([...AI_TOLD.en]);
    expect(p.card({ ...OWNER, ai_told_due: null })).toBeNull();
    expect(p.say(["approve", "read"], "5000.00")).toBe("Approves payments with their own passkey, together with a second person from €5,000. Sees everything.");
    expect(p.say(["nothing"], null)).toBe("May do nothing: no longer has access.");
    expect(p.one({ may: { one_approver: "Bea", no_approver: false } })!.textContent).toContain("Only Bea can approve a payment.");
    expect(all(p.one({ may: { one_approver: null, no_approver: true } })!, "a").map((x) => x.href)).toEqual(["#/settings?at=passkeys"]);
    expect(p.one({ may: { one_approver: null, no_approver: false } })).toBeNull();
  });

  it("after a CFO was erased without the wait nobody can approve, and the page says until when; no button makes it sooner", async () => {
    const until = "2026-11-11T12:00:00.000Z";
    const page = (me: object) => open<{ wait(): Promise<FakeElement | null>; one(r: unknown): FakeElement | null; say(m: string[], n: null, at: string): string }>("({wait:async()=>{await me();return cfoWait()},one:myOne,say:mySay})", "en", (_m, path) => ({ status: 200, json: path === "/v1/me" ? { ...OWNER, ...me } : {} }));
    for (const me of [{ cfo_wait: { until } }, { approves_from: until, cfo_wait: { until } }]) {
      const p = page(me), box = (await p.wait())!;
      expect(box.textContent).toContain("Nobody can approve until 2026-11-11 12:00 UTC.");
      expect(all(box, "button")).toEqual([]);
      // The access review names the wait, not a missing approval key.
      expect(p.one({ may: { one_approver: null, no_approver: true, approves_from: until } })!.textContent).toContain("Nobody can approve until 2026-11-11 12:00 UTC");
      expect(p.say(["not_approve_wait"], null, until)).toBe("May not approve a payment until 2026-11-11 12:00 UTC: the last CFO was removed.");
    }
    expect(await page({}).wait()).toBeNull();
  });

  it("after a passkey is removed the page names the API keys that ended and the ones that go on", () => {
    for (const [lang, ended, kept] of [["en", "These API keys stopped: Books import, Till.", "These keep working: Payroll."], ["nl", "Deze API-sleutels zijn gestopt: Books import, Till.", "Deze blijven werken: Payroll."]] as const) {
      const p = open<{ said(d: unknown): string }>("({said:keysEnded})", lang);
      expect(p.said({ keys_ended: [{ name: "Books import" }, { name: "Till" }], keys_kept: [{ name: "Payroll" }] })).toBe(`${ended} ${kept}`);
      expect(p.said({ keys_ended: [], keys_kept: [] })).toBe("");
    }
  });
});
