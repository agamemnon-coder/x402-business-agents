// The access review's page (cloud/src/consoleRecords.ts, 24 Dec 2026), the page's own code on a small stand-in for the
// document. Refusals first: a service in Purser's register that gets company data and is not on the page fails here; the
// page never says "nowhere"; and an auditor's link is not stopped before the owner said yes. No network.
import { notHere } from "../cloud/src/aiReader.js";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accessList, fingerprintOf } from "../cloud/src/accessReviewSign.js";
import { RECORDS_JS } from "../cloud/src/consoleRecords.js";
import { MESSAGES, t as words, type Key, type Lang } from "../src/ui/i18n.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const hasKey = (k: string) => k in MESSAGES.en && k in MESSAGES.nl;
type Row = { id: string; name: string; criticality: string; location: string; data_shared: { level: string; what: string }[]; transfer?: { data_country?: string; not_verified?: string[] } };
const REGISTER = JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { as_of: string; providers: Row[] };
/** Read from the register here again, by its own words: company data is what docs/security/data-classification.md calls Restricted. */
const GETS_DATA = REGISTER.providers.filter((p) => !notHere(p.id) && p.criticality !== "not-in-product" && p.data_shared.some((d) => d.level === "Restricted"));

class Node_ {
  kids: (Node_ | string)[] = []; type = ""; id = ""; href = ""; disabled = false; hidden = false; onclick: (() => Promise<void>) | null = null;
  constructor(readonly tag: string, readonly cls: string, kids?: unknown) { this.append(...(Array.isArray(kids) ? kids : [kids])); }
  append(...k: unknown[]) { for (const x of k) if (x !== null && x !== undefined) this.kids.push(x instanceof Node_ ? x : String(x)); }
  replaceChildren(...k: unknown[]) { this.kids = []; this.append(...k); }
  setAttribute() { /* roles are the browser check's */ }
  all(): Node_[] { return this.kids.flatMap((k) => (k instanceof Node_ ? [k, ...k.all()] : [])); }
  querySelector(s: string) { return this.all().find((n) => `.${n.cls}` === s) ?? null; }
  get text(): string { return this.kids.map((k) => (k instanceof Node_ ? k.text : k)).join(" "); }
}
const EMPTY = { people: [], keys: [], agents: [], links: [], outlets: [], receivers: [], register_as_of: REGISTER.as_of, fingerprint: "ab".repeat(32), last_sign_off: null, due_at: "2099-01-01T00:00:00Z" };
/** The Access page as an owner sees it after the passkey check. */
async function drawn(answer: object, lang: Lang = "en", yes = true) {
  const sent: string[] = [], asked: string[] = [], body = new Node_("div", "");
  const t = (k: string, v?: Record<string, string>) => words(lang, k as Key, v), el = (tag: string, cls: string, kids?: unknown) => new Node_(tag, cls, kids);
  const PAGES = (new Function("el", "t", "tk", "btn", "api", "me", "cap", "day", "note", "S", "NL", "confirm", "Expired", "addEventListener", "myOne", "myRow", "inLang", "ic", `${RECORDS_JS}; return REC_PAGES;`)(
    el, t, (k: string, or: string) => (hasKey(k) ? t(k) : or), (s: string, c: string) => el("button", c, s),
    async (path: string) => { sent.push(path); return answer; }, async () => ({ kind: "session", role: "owner" }), (s: string) => s, (s: string) => s.slice(0, 10), (s: string) => el("p", "note", s),
    { up: { exp: Date.now() + 60_000 } }, lang === "nl", (q: string) => { asked.push(q); return yes; }, class extends Error {}, () => undefined, () => null, (li: unknown) => li, (w: string[]) => w[lang === "nl" ? 1 : 0], () => null)) as { access: (b: Node_) => Promise<void> };
  await PAGES.access(body);
  const sections = body.all().filter((n) => n.tag === "section"), under = (head: string) => sections.find((s) => s.querySelector(".rec-h")?.text === head);
  return { body, sent, asked, under };
}

let c: TestCloud, A: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("page-co", { pilot: true }); });
afterEach(() => c.close());

describe("where the data goes", () => {
  it("every service in the register that gets company data is on a new company's page, in both languages; and it never reads 'nowhere'", async () => {
    const r = await c.req("GET", "/v1/access-review", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    expect(r.status).toBe(200);
    expect(GETS_DATA.length).toBeGreaterThan(5);
    for (const lang of ["en", "nl"] as const) {
      const p = await drawn(r.json, lang), goes = p.under(words(lang, "cs.rec.acc.receivers"));
      expect(goes, lang).toBeDefined();
      const names = goes!.all().filter((n) => n.cls === "rec-name").map((n) => n.text);
      expect(GETS_DATA.map((x) => x.name).filter((n) => !names.includes(n)), lang).toEqual([]);
      expect(p.body.text, lang).not.toMatch(/Nowhere|Nergens/);
      // The company's own list is empty, and says whose list it is.
      expect(p.under(words(lang, "cs.rec.acc.outlets"))!.text, lang).toContain(words(lang, "cs.rec.acc.no_outlets"));
    }
  });

  it("a service that joins the register tomorrow is drawn too, needed or optional, with what it gets", async () => {
    const add = (always: boolean) => ({ ...EMPTY, receivers: [{ id: "new-one", name: "New One", gets: "Invoice lines", where: "Oslo", always }] });
    for (const always of [true, false]) expect((await drawn(add(always))).under("Where your data goes")!.text).toMatch(/New One.*Invoice lines|Invoice lines.*New One/);
  });

  it("each service every company meets, and the mail service, has a sentence in both languages; the country it names is the register's", () => {
    for (const p of GETS_DATA.filter((x) => x.criticality !== "optional" || x.id === "resend")) {
      const key = `cs.rec.acc.r.${p.id}`;
      expect(hasKey(key), key).toBe(true);
      const [en, nl] = [words("en", key as Key), words("nl", key as Key)];
      expect(nl).not.toBe(en);
      const us = p.location.startsWith("United States") && p.transfer?.data_country === "US";
      expect([p.id, /United States/.test(en), /Verenigde Staten/.test(nl)]).toEqual([p.id, us, us]);
      // Where the register says that the country of the work itself is not verified, the country is only that of what is stored.
      if (p.transfer?.not_verified?.some((x) => /country where a request is read/.test(x))) {
        expect(en, p.id).toMatch(/what \w+ stores is stored in the United States\.$/);
        expect(nl, p.id).toMatch(/wat \w+ bewaart, staat in de Verenigde Staten\.$/);
        expect(`${en} ${nl}`, p.id).not.toMatch(/questions, in the|vragen, in de/);
      }
    }
  });

  it("the register row behind it still says so: a change there is a reason to look at the sentence again", () => {
    expect(REGISTER.providers.find((p) => p.id === "anthropic")!.transfer!.not_verified!.join(" ")).toMatch(/country where a request is read.*what it stores is stored in the United States/);
  });

  it("Claude also gets the security findings the guard has it sort (cloud/src/guard.ts): the register and the sentence say so", () => {
    const row = REGISTER.providers.find((p) => p.id === "anthropic")!;
    expect(row.data_shared.map((d) => d.what).join()).toMatch(/security findings/);
    expect(words("en", "cs.rec.acc.r.anthropic")).toMatch(/reads your invoices, your questions and Purser's security findings/);
    expect(words("nl", "cs.rec.acc.r.anthropic")).toMatch(/leest je facturen, je vragen en de beveiligingsmeldingen van Purser/);
  });

  it("what the owner signs holds these services: one more is another list", async () => {
    const l = await accessList(c.env.sql, A.id, c.clock.now), f = await fingerprintOf(l);
    expect(l.receivers.map((x) => x.name)).toEqual(GETS_DATA.map((x) => x.name));
    expect(await fingerprintOf({ ...l, receivers: [...l.receivers, { ...l.receivers[0]!, id: "new-one" }] })).not.toBe(f);
    const csv = await (await c.req("GET", "/v1/access-review.csv", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).res.text();
    for (const p of GETS_DATA) expect(csv, p.name).toContain(`"data_goes_to","${p.name}","purser_service"`);
  });
});

describe("what the page says of Claude is the company's own choice", () => {
  const seen = async (t: TestTenant) => (await c.req("GET", "/v1/access-review", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).json as { fingerprint: string; receivers: { id: string; always: boolean }[] };
  const csvRow = async (t: TestTenant, name: string) => (await (await c.req("GET", "/v1/access-review.csv", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) })).res.text()).split("\r\n").find((l) => l.startsWith(`"data_goes_to","${name}`))!;
  const sentence = async (answer: object, lang: Lang, name: string) => (await drawn(answer, lang)).body.all().find((n) => n.cls === "rec-row" && n.querySelector(".rec-name")!.text === name)!.querySelector(".rec-sub")!.text;
  const CLAUDE = "Anthropic (Claude API)", BEDROCK = "Amazon Web Services (Bedrock, Claude fallback)";
  const CAN = { en: "Your company can turn this off.", nl: "Je bedrijf kan dit uitzetten." }, OFF = { en: "Turned off by your company: Purser sends nothing to Claude.", nl: "Uitgezet door je bedrijf: Purser stuurt niets naar Claude." };
  const choose = async (t: TestTenant, claude: "on" | "off") => (await c.req("POST", "/v1/pilot/program/claude", { key: t.session, body: { claude } })).status;

  it("turned off: the page, the CSV and the list that is signed say so, for both ways to Claude; a look from before is not signed", async () => {
    const before = await seen(A);
    for (const lang of ["en", "nl"] as const) for (const n of [CLAUDE, BEDROCK]) expect(await sentence(before, lang, n), `${n} ${lang}`).toContain(CAN[lang]);
    expect(await choose(A, "off")).toBe(200);
    const off = await seen(A);
    for (const lang of ["en", "nl"] as const) for (const n of [CLAUDE, BEDROCK]) expect(await sentence(off, lang, n), `${n} ${lang}`).toBe(OFF[lang]);
    expect(off.receivers.filter((x) => ["anthropic", "aws-bedrock"].includes(x.id)).map((x) => x.always)).toEqual([false, false]);
    for (const n of [CLAUDE, BEDROCK]) { const row = await csvRow(A, n); expect(row).toContain('"turned off by the company: Purser sends nothing to Claude"'); expect(row).not.toContain("used by Purser"); }
    expect(off.fingerprint).not.toBe(before.fingerprint);
    const old = await c.req("POST", "/v1/access-review/challenge", { key: A.session, body: { fingerprint: before.fingerprint } });
    expect([old.status, old.json.code]).toEqual([409, "list_changed"]);
    expect(await choose(A, "on")).toBe(200);
    expect((await seen(A)).fingerprint).toBe(before.fingerprint);
    expect(await csvRow(A, CLAUDE)).toContain('"used by Purser; the company can turn this off"');
  });

  it("a choice that cannot be read is nobody's choice: the review fails, and says nothing of the company", async () => {
    const sql = c.env.sql, broken = Object.assign(Object.create(sql) as typeof sql, { first: async (q: string, p?: never) => { if (q.includes("company_claude")) throw new Error("D1 is not there"); return sql.first(q, p); } });
    await expect(accessList(broken, A.id, c.clock.now)).rejects.toThrow("D1 is not there");
  });

  it("a company that is not a pilot is not told it can turn Claude off: that call refuses it", async () => {
    const plain = await c.tenant("page-plain");
    expect(await choose(plain, "off")).toBe(403);
    const r = await seen(plain);
    for (const lang of ["en", "nl"] as const) for (const n of [CLAUDE, BEDROCK]) {
      const s = await sentence(r, lang, n);
      expect(s, `${n} ${lang}`).not.toContain(CAN[lang]);
      expect(s, `${n} ${lang}`).not.toBe(OFF[lang]);
    }
    expect(await csvRow(plain, CLAUDE)).toContain('"used by Purser"');
  });
});

describe("the route's own description", () => {
  it("says of the places data is sent that someone here sends it there, not that the mandates are where it goes", () => {
    const line = readFileSync("cloud/src/app.ts", "utf8").split("\n").find((l) => l.includes('path: "/v1/access-review", summary'))!;
    expect(line).toContain("signed mandates for agents), where someone here sends its data (outlets:");
    expect(line).toContain("masked, never a secret), and the services of Purser's register");
  });
});

describe("an auditor's link", () => {
  const one = { ...EMPTY, links: [{ kind: "auditor_link", id: "al_1", name: "Year-end audit", since: "2026-12-01", until: "2027-01-01", by: "Ann" }] };
  const stop = async (yes: boolean, lang: Lang = "en") => {
    const p = await drawn(one, lang, yes), b = p.body.all().find((n) => n.tag === "button" && n.text === words(lang, "cs.rec.acc.stop"))!;
    await b.onclick!();
    return p;
  };
  it("is not stopped before the owner said yes: it cannot be brought back", async () => {
    const no = await stop(false);
    expect(no.asked).toEqual(["Stop the link Year-end audit? The auditor can no longer read with it."]);
    expect(no.sent.filter((x) => x.includes("revoke"))).toEqual([]);
    const yes = await stop(true, "nl");
    expect(yes.asked).toEqual(["De link Year-end audit stoppen? De controleur kan er dan niet meer mee lezen."]);
    expect(yes.sent).toContain("/v1/headless/auditor-links/al_1/revoke");
  });
});
