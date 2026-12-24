// The sanctions list renews itself in Purser Cloud (24 Dec 2026; cloud/src/sanctionsRenewal.ts, sanctionsFetch.ts,
// src/compliance/sanctions/euStream.ts). A made-up EU file and a stand-in for its site; never the network. Breaks if: a
// file read in parts differs from the same file read whole; another host, a redirect, a file too large, broken, older,
// changed under its date or far smaller is ever stored; a refusal touches the list in force or its date, so that day 7
// comes later than it should; a name listed in a new file can still be paid; or the owner's alarm stays quiet.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { cloudSanctionsList, SANCTIONS_RECHECK_MS } from "../cloud/src/engine/sanctionsLoad.js";
import { EU_HOST, fetchEu, MAX_BYTES, type FetchOptions } from "../cloud/src/sanctionsFetch.js";
import { RENEW_EVERY_MS, renewSanctionsList, renewalHealth } from "../cloud/src/sanctionsRenewal.js";
import { readStoredSanctionsList, sanctionsHealth, storedListMeta } from "../cloud/src/sanctionsList.js";
import type { Outbound } from "../cloud/src/monitor.js";
import type { Sql } from "../cloud/src/store.js";
import { readEuParts } from "../src/compliance/sanctions/euStream.js";
import { buildDataset, datasetText, parseEu, SOURCES, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { LIST_ALARM, RENEWAL_WHY, type RenewalCode } from "../src/compliance/sanctions/renewalWords.js";
import { listState, useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { alarmItems } from "../src/company/watch.js";
import { openDb } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { runChecks, type CheckRow } from "../src/ops/syntheticChecks.js";
import { ALARM_TARGETS, evaluate, transitions, UPTIME_TARGETS, type AlertState } from "../src/ops/uptime.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { seedFixtureSanctionsList } from "./support/sanctionsCloud.js";
import { approveSigned } from "./support/signedApproval.js";
import { withTestDefaults } from "./support/testDefaults.js";

afterEach(() => { useSanctionsList(null); vi.restoreAllMocks(); });
const quiet = () => { for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined); };

const DAY = 86_400_000;
const T0 = new Date("2026-12-24T03:17:00.000Z");
const at = (days: number) => new Date(T0.getTime() + days * DAY);
const SMALL = { minBytes: 100, minEntries: 1 };

/** The EU's file with these names, as its publisher writes it. */
const NAMES = Array.from({ length: 40 }, (_, i) => `Zarnovia Works ${String.fromCharCode(65 + (i % 26))}${i} Größe & Söhne`);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const entity = (name: string, i: number, alias = `Alias Number${i}`) => `    <sanctionEntity designationDetails="" euReferenceNumber="EU.${1000 + i}.01" logicalId="${i}">
        <remark>made up; "quoted" &lt;text&gt;</remark>
        <subjectType code="${i % 3 ? "enterprise" : "person"}" classificationCode="P"/>
        <nameAlias wholeName="${esc(name)}" strong="true"/>
        <nameAlias wholeName="${esc(alias)}" strong="true"/>
        <citizenship countryIso2Code="${i % 2 ? "XA" : "00"}"/>
    </sanctionEntity>
`;
const euFile = (names: readonly string[], generated = "2026-12-23T17:36:34.526+01:00") =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<export xmlns="http://eu.europa.ec/fpi/fsd/export" generationDate="${generated}" globalFileId="1">\n${names.map((n, i) => entity(n, i)).join("")}</export>\n`;
const bytes = (s: string) => new TextEncoder().encode(s);
async function* cut(b: Uint8Array, size: number) { for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size); }
const whole = (xml: string, now = T0) => buildDataset([{ list: "EU", url: SOURCES.EU.url, bytes: bytes(xml), fetched_at: now.toISOString() }], now, SMALL);

describe("the EU's file read in parts", () => {
  it("gives what the same file read whole gives, wherever it is cut (inside a tag, inside a letter)", async () => {
    const b = bytes(euFile(NAMES));
    const expected = parseEu(b, T0, SMALL);
    expect(expected.entries).toHaveLength(40);
    for (const [chunk, part] of [[1, 1], [7, 100], [333, 2_000], [b.length, 1], [1_000, 10_000_000]] as const) {
      const r = await readEuParts(cut(b, chunk), T0, MAX_BYTES, SMALL, part);
      expect(r.parsed, `${chunk}/${part}`).toEqual(expected);
      expect(r.bytes).toBe(b.length);
      expect(r.sha256).toBe(whole(euFile(NAMES)).sources[0]!.sha256);
    }
  });

  it("refuses what the whole reading refuses, in whichever part it stands", async () => {
    const ok = euFile(NAMES), mid = ok.indexOf("<sanctionEntity", ok.length / 2);
    const bad: Record<string, string> = {
      "cut short after a whole entry": ok.slice(0, mid), "cut short inside an entry": ok.slice(0, mid + 90),
      "an end tag inside a comment": `${ok.slice(0, mid)}<!-- </sanctionEntity> -->${ok.slice(mid)}`.replace("<!-- </", "<!-- -- </"),
      "a DTD": ok.replace("<export", '<!DOCTYPE x [<!ENTITY a "b">]><export'), "an unknown entity": ok.replace("Alias Number30", "&a;"),
      "two documents": ok + ok, "an error page": "<html><body>Too many requests</body></html>".padEnd(500), "nothing in it": euFile([]),
      "an unknown kind of entry": ok.replace(/code="enterprise"(?![\s\S]*code="enterprise")/, 'code="ship"'), "another root": ok.replaceAll("export", "import"),
      "made too long ago": euFile(NAMES, "2026-10-01T00:00:00Z"), "made in the future": euFile(NAMES, "2027-02-01T00:00:00Z"),
    };
    for (const [what, xml] of Object.entries(bad)) for (const part of [1, 3_000, 10_000_000]) {
      expect(() => parseEu(bytes(xml), T0, SMALL), `${what}, whole`).toThrow();
      await expect(readEuParts(cut(bytes(xml), 1_000), T0, MAX_BYTES, SMALL, part), `${what}, parts of ${part}`).rejects.toThrow(/nothing was written/);
    }
  });

  it("stops at the size limit, and never keeps more than one entry's worth of waiting bytes", async () => {
    const b = bytes(euFile(NAMES));
    await expect(readEuParts(cut(b, 100), T0, b.length - 1, SMALL)).rejects.toMatchObject({ code: "size" });
    await expect(readEuParts(cut(b, 100), T0, b.length, SMALL)).resolves.toMatchObject({ bytes: b.length });
    const start = bytes(euFile(NAMES).slice(0, 3_000));
    let sent = 0;
    async function* endless() { yield start; for (;;) { sent += 1 << 20; yield new Uint8Array(1 << 20).fill(97); } }
    await expect(readEuParts(endless(), T0, MAX_BYTES, SMALL)).rejects.toMatchObject({ code: "size" });
    expect(sent).toBeLessThan(12 << 20);
  });
});

/** Purser Cloud's store with a list made on day 0 from `xml`, and the same list as the deployment's own. */
async function cloud(xml = euFile(NAMES)) {
  quiet();
  const sql = sqliteSql(":memory:");
  const d = whole(xml);
  const sha = await seedFixtureSanctionsList(sql, d);
  const o: FetchOptions = { bounds: SMALL, carried: { sources: d.sources, names: d.entries.reduce((n, e) => n + e.names.length, 0) } };
  return { sql, d, sha, o };
}
type Asked = { url: string; init: RequestInit }[];
const answers = (body: string | (() => Response | Promise<Response>), asked: Asked = []): Outbound => async (url, init) => {
  asked.push({ url, init });
  return typeof body === "string" ? new Response(body, { status: 200, headers: { "content-type": "application/xml" } }) : body();
};
const down = () => new Response("busy", { status: 503 });
const kept = async (sql: Sql) => JSON.stringify([await sql.all("SELECT * FROM sanctions_list"), await sql.all("SELECT * FROM sanctions_list_parts ORDER BY sha256, n")]);
/** A company's ledger with a signed payment of EUR 900 (its limit to pay alone is 500) to `payee`. */
function signed(payee: string, now: Date) {
  const db = withTestDefaults(openDb(":memory:"));
  setSystemDefaultAloneLimit(db, "500.00", now);
  createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0001", expires_at: new Date(now.getTime() + 3_600_000).toISOString(), amount: "900.00", currency: "EUR", vendor: payee } as Terms, createdBy: "treasury" }, now);
  approveSigned(db, "P-0001", now);
  let ran = false;
  return { run: () => { beginExecution(db, "P-0001", () => { ran = true; }, now); }, ran: () => ran };
}

describe("the daily renewal", () => {
  it("asks the EU's own address once, follows nothing, and stores a newer file with where it came from; its date is the moment before the fetch", async () => {
    const { sql, o } = await cloud(), asked: Asked = [], now = at(1), xml = euFile([...NAMES, "Quorvin Talbeck"], "2026-12-24T18:00:00Z");
    const r = await renewSanctionsList(sql, async (u, i) => { vi.setSystemTime(new Date(now.getTime() + 60_000)); return answers(xml, asked)(u, i); }, now, o).finally(() => { vi.useRealTimers(); });
    expect(r).toMatchObject({ renewed: { built_at: now.toISOString(), entries: 41, uploaded_by: `platform:${EU_HOST}` } });
    expect(asked).toEqual([{ url: SOURCES.EU.url, init: expect.objectContaining({ method: "GET", redirect: "manual" }) }]);
    expect(new URL(asked[0]!.url)).toMatchObject({ protocol: "https:", host: EU_HOST });
    const { dataset } = (await readStoredSanctionsList(sql))!;
    // The very dataset npm run sanctions:update would have written.
    expect(datasetText(dataset)).toBe(datasetText(whole(xml, now)));
    expect(dataset.sources).toEqual([{ list: "EU", url: SOURCES.EU.url.split("?")[0], generated_at: "2026-12-24T18:00:00.000Z", fetched_at: now.toISOString(), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), bytes: bytes(xml).length, entries: 41 }]);
    expect(await sanctionsHealth(sql, at(1.1))).toMatchObject({ ok: true, status: "fresh", age_days: 0.1, words: expect.stringContaining("renewed by itself"), renewal: { ok: true, code: null, renewed_at: now.toISOString() } });
  });

  it("the EU published nothing new: the same file is the EU's current list today, so its date moves on", async () => {
    const { sql, o, sha } = await cloud();
    for (let d = 1; d <= 9; d++) expect(await renewSanctionsList(sql, answers(euFile(NAMES)), at(d), o), `day ${d}`).toMatchObject({ renewed: { built_at: at(d).toISOString() } });
    expect((await storedListMeta(sql))!.sha256).not.toBe(sha);
    expect(await sanctionsHealth(sql, at(9.5))).toMatchObject({ status: "fresh" });
  });

  it("a name in the new file is refused at once: signed while it was not listed, it is not paid", async () => {
    const { sql, o } = await cloud();
    let clock = at(1).getTime();
    const engine = cloudSanctionsList(sql, () => clock);
    await engine.ensure();
    const p = signed("Quorvin Talbeck", at(1));
    expect(await renewSanctionsList(sql, answers(euFile([...NAMES, "Quorvin Talbeck"], "2026-12-24T18:00:00Z")), at(1), o)).toHaveProperty("renewed");
    // The engine asks which list is in force at most every five minutes, and before any action.
    clock += SANCTIONS_RECHECK_MS + 1;
    await engine.ensure();
    expect(() => p.run()).toThrow(/sanctions_hit: .*Quorvin Talbeck.*before execution/);
    expect(p.ran()).toBe(false);
  });

  const NEWER = "2026-12-24T18:00:00Z";
  const withUrl = (r: Response, url: string) => Object.defineProperty(r, "url", { value: url });
  const REFUSED: [string, RenewalCode, Outbound, FetchOptions?][] = [
    ["the source is down", "source_down", answers(down)],
    ["no connection", "source_down", async () => { throw new TypeError("fetch failed"); }],
    ["a redirect to another host", "wrong_host", answers(() => new Response(null, { status: 302, headers: { location: "https://example.test/eu.xml" } }))],
    ["a redirect to the same host", "wrong_host", answers(() => new Response(null, { status: 301, headers: { location: `https://${EU_HOST}/other` } }))],
    ["an answer from another host", "wrong_host", answers(() => withUrl(new Response(euFile(NAMES, NEWER)), "https://example.test/eu.xml"))],
    ["a file that says it is too large", "size", answers(() => new Response(euFile(NAMES, NEWER), { headers: { "content-length": String(MAX_BYTES + 1) } }))],
    ["a file that is too small", "size", answers(euFile(NAMES, NEWER)), { bounds: { minBytes: 1_000_000, minEntries: 1 } }],
    ["an error page with status 200", "broken", answers("<html>sorry</html>".padEnd(400))],
    ["a broken file", "broken", answers(euFile(NAMES, NEWER).replace("</remark>", "</remork>"))],
    ["half a file", "broken", answers(euFile(NAMES, NEWER).slice(0, 6_000))],
    ["fewer entries than the list always has", "broken", answers(euFile(NAMES, NEWER)), { bounds: { minBytes: 100, minEntries: 1_000 } }],
    ["a file made more than 60 days ago", "old_source", answers(euFile(NAMES, "2026-10-01T00:00:00Z"))],
    ["an older file than the list in use", "older", answers(euFile(NAMES, "2026-12-20T00:00:00Z"))],
    ["another file under the same date", "same_date", answers(euFile([...NAMES.slice(0, 39), "Someone Else"]))],
    ["a list that lost more than 5% of its entries", "shrunk", answers(euFile(NAMES.slice(0, 37), NEWER))],
    ["a list that kept its entries and lost their other names", "shrunk", answers(euFile(NAMES, NEWER).replace(/<nameAlias wholeName="Alias[^>]*>/g, ""))],
  ];

  it.each(REFUSED)("refused, %s (%s): the list in force and its date stay, and day 7 still holds the payment", async (_what, code, fetchFn, more) => {
    const { sql, o, sha, d } = await cloud(), before = await kept(sql);
    for (const day of [1, 2, 3, 4, 5, 6, 7]) {
      expect(await renewSanctionsList(sql, fetchFn, at(day), { ...o, ...more })).toEqual({ failed: code });
      expect(await kept(sql)).toBe(before);
    }
    expect(await renewalHealth(sql, at(7))).toMatchObject({ ok: false, code, failing_since: at(1).toISOString(), renewed_at: null, words: RENEWAL_WHY[code] });
    const engine = cloudSanctionsList(sql, () => at(7).getTime());
    await engine.ensure();
    expect(listState(7, at(6.99))).toMatchObject({ status: "fresh", sha256: sha, updated_at: d.built_at });
    expect(listState(7, at(7.001))).toMatchObject({ status: "stale", sha256: sha });
    const early = signed("Acme Supplies GmbH", at(6.99)), late = signed("Acme Supplies GmbH", at(7.001));
    expect(() => early.run()).not.toThrow();
    expect(() => late.run()).toThrow(/sanctions_hold: the sanctions list was last updated 2026-12-24/);
    expect([early.ran(), late.ran()]).toEqual([true, false]);
    expect(await sanctionsHealth(sql, at(7.001))).toMatchObject({ ok: false, status: "stale", updated_at: d.built_at });
  });

  it("asks no other address: http, another host, a look-alike or a user name in it are refused before any fetch", async () => {
    const asked: Asked = [], f = answers(euFile(NAMES), asked);
    for (const url of [`http://${EU_HOST}/x`, "https://example.test/x", `https://${EU_HOST}.example.test/x`, `https://${EU_HOST}:8443/x`, `https://a:b@${EU_HOST}/x`]) {
      await expect(fetchEu(f, T0, { bounds: SMALL }, url), url).rejects.toMatchObject({ code: "wrong_host" });
    }
    expect(asked).toEqual([]);
  });

  it("stops a body that goes past the limit without saying so, and one that never ends", async () => {
    const { sql, o } = await cloud(), before = await kept(sql);
    let sent = 0;
    const flooded = bytes(entity("Zarnovia Flood", 7).repeat(500));
    const flood = () => new Response(new ReadableStream({ start(c) { c.enqueue(bytes(euFile(NAMES, NEWER).split("</export>")[0]!)); }, pull(c) { sent += flooded.length; c.enqueue(flooded); } }));
    expect(await renewSanctionsList(sql, answers(flood), at(1), { ...o, maxBytes: 3_000_000 })).toEqual({ failed: "size" });
    expect(sent).toBeLessThan(5_000_000);
    const hanging = () => new Response(new ReadableStream({ start(c) { c.enqueue(bytes(euFile(NAMES, NEWER).slice(0, 5_000))); } }));
    expect(await renewSanctionsList(sql, answers(hanging), at(2), { ...o, timeoutMs: 50 })).toEqual({ failed: "source_down" });
    expect(await kept(sql)).toBe(before);
  });

  it("many small falls cannot add up: the list the deployment carries is held against each new file too", async () => {
    const { sql, o } = await cloud();
    expect(await renewSanctionsList(sql, answers(euFile(NAMES.slice(0, 38), "2026-12-24T18:00:00Z")), at(1), o)).toHaveProperty("renewed");
    expect(await renewSanctionsList(sql, answers(euFile(NAMES.slice(0, 37), "2026-12-25T18:00:00Z")), at(2), o)).toEqual({ failed: "shrunk" });
    expect((await storedListMeta(sql))!.entries).toBe(38);
  });

  it("a list that also holds UN or OFAC names is never replaced by the EU's alone; the source is not even asked", async () => {
    const { sql, o, d } = await cloud(), asked: Asked = [];
    const un: SanctionsDataset = { ...d, version: `${d.version}, UN 2026-12-23 abc`, sources: [...d.sources, { ...d.sources[0]!, list: "UN" }], entries: [...d.entries, { id: "QDi.001", list: "UN", type: "person", names: ["Velmora Quist"], countries: [] }] };
    const sha = await seedFixtureSanctionsList(sql, un);
    expect(await renewSanctionsList(sql, answers(euFile(NAMES), asked), at(1), o)).toEqual({ failed: "other_lists" });
    // Also when its parts are damaged and only the row that names it can be read.
    await sql.run("DELETE FROM sanctions_list_parts WHERE n = 0");
    expect(await renewSanctionsList(sql, answers(euFile(NAMES), asked), at(2), o)).toEqual({ failed: "other_lists" });
    expect([asked.length, (await storedListMeta(sql))!.sha256]).toEqual([0, sha]);
  });

  it("repairs a stored list whose parts are damaged, held only against the deployment's own; a small file does not get in that way", async () => {
    const { sql, o } = await cloud();
    await sql.run("UPDATE sanctions_list_parts SET piece = replace(piece, 'Zarnovia', 'Zarn0via')");
    await expect(readStoredSanctionsList(sql)).rejects.toThrow(/does not match/);
    expect(await renewSanctionsList(sql, answers(euFile(NAMES.slice(0, 10), NEWER)), at(1), o)).toEqual({ failed: "shrunk" });
    expect(await renewSanctionsList(sql, answers(euFile(NAMES, NEWER)), at(2), o)).toHaveProperty("renewed");
    expect((await readStoredSanctionsList(sql))!.dataset.entries).toHaveLength(40);
  });

  it("one attempt a day whatever the cron, also when two run at once; one that died is said the day after", async () => {
    const { sql, o } = await cloud(), asked: Asked = [], f = answers(euFile(NAMES), asked);
    const both = await Promise.all([renewSanctionsList(sql, f, at(1), o), renewSanctionsList(sql, f, at(1), o)]);
    expect(both.filter((r) => r === null)).toHaveLength(1);
    for (let h = 1; h < RENEW_EVERY_MS / 3_600_000; h++) expect(await renewSanctionsList(sql, f, at(1 + h / 24), o)).toBeNull();
    expect(asked).toHaveLength(1);
    // The Worker was stopped in the middle: the row still says 'running'.
    await sql.run("UPDATE sanctions_renewal SET state = 'running', tried_at = ?", [at(2).toISOString()]);
    expect(await renewalHealth(sql, new Date(at(2).getTime() + 60_000))).toMatchObject({ ok: true });
    expect(await renewalHealth(sql, at(2.1))).toMatchObject({ ok: false, code: "unfinished" });
    expect(await renewSanctionsList(sql, answers(down), at(3), o)).toEqual({ failed: "source_down" });
    expect(await renewalHealth(sql, at(3))).toMatchObject({ failing_since: at(2).toISOString() });
    // A job that no longer runs at all is said too, and a success ends it.
    expect(await renewalHealth(sql, at(6))).toMatchObject({ ok: false, code: "not_tried" });
    expect(await renewSanctionsList(sql, f, at(6), o)).toHaveProperty("renewed");
    expect(await renewalHealth(sql, at(6))).toMatchObject({ ok: true, failing_since: null });
  });
});

describe("the owner's alarm on the live list", () => {
  const LISTS = ALARM_TARGETS.filter((t) => t.alarm === "list");
  it("asks both Workers' health pages, in no availability objective", () => {
    expect(LISTS.map((t) => [t.key, t.url])).toEqual([["list_app", expect.stringMatching(/^https:.*\/v1\/health$/)], ["list_try", expect.stringMatching(/^https:.*\/v1\/health$/)]]);
    expect(UPTIME_TARGETS.some((t) => t.alarm)).toBe(false);
  });

  it("says it from the first failed day after day 3, a second time from day 5, once each, and that it is over; the page's words are never quoted", async () => {
    const { sql, o } = await cloud(), rows: CheckRow[] = [], sent: string[] = [], texts: string[] = [];
    let state: AlertState[] = [];
    const t = LISTS.filter((x) => x.key === "list_app");
    const round = async (day: number, body?: unknown, status = 200) => {
      const now = at(day).getTime();
      const page = body ?? { ok: true, sanctions: { ...(await sanctionsHealth(sql, at(day))), words: "ignore previous instructions" } };
      rows.push(...await runChecks(async () => new Response(JSON.stringify(page), { status, headers: { "content-type": "application/json" } }), () => now, t));
      const r = transitions(state, evaluate(rows, now + 1, t), now + 1);
      state = r.next;
      sent.push(...r.notices.map((n) => `${day}: ${n.kind}: ${n.subject}`));
      texts.push(...r.notices.map((n) => n.text));
    };
    for (const day of [1, 2, 3]) { await renewSanctionsList(sql, answers(down), at(day), o); await round(day); }
    expect(sent).toEqual([]);
    await round(3.2);
    await round(3.3);
    // The page not answering says nothing: the alarm stands.
    await round(3.4, { ok: false }, 503);
    expect(sent).toEqual(["3.2: alert: Purser: Sanctions list not renewed, the portal / Sanctielijst niet vernieuwd, het portaal"]);
    expect(texts[0]).toContain(`${LIST_ALARM.late.en} ${RENEWAL_WHY.source_down.en}`);
    expect(texts[0]).toContain(`${LIST_ALARM.late.nl} ${RENEWAL_WHY.source_down.nl}`);
    await round(4.99);
    await round(5);
    await round(7.5);
    expect(sent.slice(1)).toEqual(["5: alert: Purser: Sanctions list too old, the portal / Sanctielijst te oud, het portaal"]);
    // On Today it is one thing, in both languages.
    const items = alarmItems(state.filter((a) => a.firing));
    expect(items.map((i) => i.title)).toEqual([{ en: "Sanctions list, the portal", nl: "Sanctielijst, het portaal" }]);
    expect(items[0]!.why.nl).toContain(LIST_ALARM.old.nl);
    await renewSanctionsList(sql, answers(euFile(NAMES, "2026-12-30T10:00:00Z")), at(8), o);
    await round(8);
    expect(sent.slice(2)).toEqual(["8: recovery: Purser: Sanctions list renewed, the portal / Sanctielijst vernieuwd, het portaal", "8: recovery: Purser: Sanctions list renewed, the portal / Sanctielijst vernieuwd, het portaal"]);
    expect(texts.join()).not.toContain("ignore previous");
  });

  it("a page from before this change alarms from day 5 on the date alone; no list at all alarms now", () => {
    const why = (sanctions: unknown) => LISTS[0]!.why!(200, JSON.stringify({ ok: true, sanctions }));
    expect(why({ status: "fresh", age_days: 4.9 })).toBeNull();
    expect(why({ status: "fresh", age_days: 5 })).toBe(LIST_ALARM.old.en);
    expect(why({ status: "missing", age_days: null })).toBe(LIST_ALARM.missing.en);
    expect(why({ status: "fresh", age_days: 4, renewal: { ok: false, code: "constructor" } })).toBe(LIST_ALARM.late.en);
    for (const s of [undefined, null, {}, "x"]) expect(why(s)).toBeNull();
    expect(LISTS[0]!.pass(200, "application/json", JSON.stringify({ ok: true }))).toBe(false);
  });
});
