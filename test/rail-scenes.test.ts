// Home's four scenes (22 Dec 2026, the owner: "show Airwallex, Alta and Visa cards with agents", "also add the T:0"): each is
// drawn from a committed record, and it drops out together with its row when the record no longer shows it. The figures
// stand beside the scene as text; the scene itself is a picture with a name, complete without a script.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AWARDS } from "../src/redesign/awards.js";
import { readFileSync as readFile } from "node:fs";
import { T0_READBACK_FILE, type ReadBackRecord } from "../src/accounting/t0Readback.js";
import { transferReadback } from "../src/redesign/airwallexProof.js";
import { builtOnRows } from "../src/redesign/builtOnRows.js";
import { builtHtml, homePage } from "../src/redesign/home.js";
import { airwallexRail, altaRail, t0Rail, visaRail } from "../src/redesign/railFacts.js";
import { agentRun, type AgentRun } from "../src/redesign/run.js";
import { vic3Run, type Vic3Record } from "../src/redesign/vic3Run.js";
import { ASSET_VERSIONS } from "../src/ui/assetVersions.js";
import { RAIL_STILLS, RAIL_STILLS_OF, RAILS_BODY, RAILS_FILE, RAILS_JS, RAILS_SRI, railSceneHtml, railStamp, railsTag } from "../src/ui/railScenes.js";
import { HOME_CSP, LOGOS, VISA_CSP } from "../src/servers/dashboard.js";

const run = agentRun();
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** The run with its ledger's events changed, and nothing else. */
const withEvents = (f: (e: { event: string; subject: string | null; payload: Record<string, unknown> }) => boolean): AgentRun => {
  const r = copy(run); (r.record.ledger as { events: unknown[] }).events = (r.record.ledger!.events as never[]).filter(f); return r;
};
const vicWith = (f: (p: Vic3Record["purchases"][number]) => void): Vic3Record => { const v = copy(vic3Run()!); v.purchases.forEach(f); return v; };
const t0 = (): ReadBackRecord => JSON.parse(readFile(new URL(`../${T0_READBACK_FILE}`, import.meta.url), "utf8")) as ReadBackRecord;
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe("the facts of each scene", () => {
  it("are the records' own", () => {
    const t = transferReadback()!, a = airwallexRail()!;
    expect(a).toMatchObject({ sha: t.rec.transfer.metadata!.approval_sha256, transfer: t.rec.transfer.id, currency: t.rec.transfer.transfer_currency });
    expect(Number(a.amount)).toBe(Number(t.rec.transfer.transfer_amount));
    const m = altaRail()!;
    expect(m.paid.length).toBeGreaterThan(1);
    for (const p of m.paid) expect(Number(p)).toBeLessThanOrEqual(Number(m.limit));
    expect(Number(m.refused)).toBeGreaterThan(Number(m.limit));
    const v = visaRail()!, b = vic3Run()!.purchases.find((p) => p.step === "B")!;
    expect(v).toMatchObject({ amount: b.request!.amount, currency: b.request!.currency }); expect(v.last4).toMatch(/^\d{4}$/);
    const b0 = t0(), l = t0Rail()!, e = b0.entries.find((x) => x.memo === `Invoice ${l.bill}`)!;
    expect(l).toMatchObject({ entries: b0.close_check.matched, currency: "USD", month: "November" }); expect(b0.close_check).toMatchObject({ agrees: true, month: "2026-11", problems: [] });
    expect(e.lines.map((x) => [x.side, (x.cents / 100).toFixed(2)])).toEqual([["debit", l.amount], ["credit", l.amount]]);
  });

  it("are gone when the record no longer shows them", () => {
    const t = copy(transferReadback()!); t.rec.transfer.metadata = { approval_sha256: "0".repeat(64) };
    expect(airwallexRail(run.record, t)).toBeNull();
    const unpaid = copy(transferReadback()!); unpaid.rec.transfer.status = "CANCELLED";
    expect(airwallexRail(run.record, unpaid)).toBeNull();
    expect(airwallexRail(withEvents((e) => e.event !== "proposal.approved").record)).toBeNull();
    expect(altaRail(withEvents((e) => e.event !== "upstream.refused_on_chain"))).toBeNull();
    expect(visaRail(vicWith((p) => { if (p.step === "F2") p.outcome = { ...p.outcome!, status: "succeeded", code: "SUCCEEDED" }; }))).toBeNull();
    expect(visaRail(vicWith((p) => { if (p.step === "F2") p.request!.amount = "46.00"; }))).toBeNull();
    expect(visaRail(null)).toBeNull();
    // T:0: an entry whose sides differ, a cent off in any entry, a missing entry, or a close check that did not agree.
    const bill = (b: ReadBackRecord) => b.entries.find((x) => x.memo === `Invoice ${t0Rail()!.bill}`)!;
    const oneSide = t0(); bill(oneSide).lines[1]!.cents += 1; expect(t0Rail(oneSide)).toBeNull();
    const cent = t0(); cent.entries.at(-1)!.lines.forEach((x) => { x.cents += 1; }); expect(t0Rail(cent)).toBeNull();
    const short = t0(); short.entries.pop(); expect(t0Rail(short)).toBeNull();
    const said = t0(); said.close_check.agrees = false; expect(t0Rail(said)).toBeNull();
    expect(t0Rail(null)).toBeNull();
  });
});

describe("Built on names you know", () => {
  it("gives Airwallex, Alta, Visa and T:0 each a scene, and Claude its line", () => {
    const rows = builtOnRows();
    expect(names(rows)).toEqual(["Airwallex", "Alta", "Visa", "T:0", "Claude"]);
    expect(rows.map((r) => r.scene?.k ?? null)).toEqual(["airwallex", "alta", "visa", "t0", null]);
    expect(rows.map((r) => r.award).filter(Boolean).sort()).toEqual([...AWARDS.awards].sort());
  });

  it("drops a row whose record no longer says so", () => {
    const t = copy(transferReadback()!); t.rec.transfer.metadata = {};
    const cases: [string, ReturnType<typeof builtOnRows>][] = [
      ["Airwallex", builtOnRows(run, vic3Run(), t)],
      ["Alta", builtOnRows(withEvents((e) => e.event !== "upstream.refused_on_chain"))],
      ["Visa", builtOnRows(run, vicWith((p) => { if (p.step === "F2") p.outcome = { ...p.outcome!, code: "SOMETHING_ELSE" }; }))],
      ["Visa", builtOnRows(run, null)],
      ["T:0", builtOnRows(run, vic3Run(), transferReadback(), null)],
    ];
    for (const [gone, rows] of cases) {
      expect(names(rows)).toEqual(["Airwallex", "Alta", "Visa", "T:0", "Claude"].filter((n) => n !== gone));
      const html = builtHtml(rows);
      expect(html.match(/<li>/g)).toHaveLength(4); expect(html).not.toContain(`href="${{ Airwallex: "/airwallex", Alta: "/alta", Visa: "/visa", "T:0": "/books" }[gone]}"`);
    }
  });

  it("says on Home, in words, what each record shows (24 Dec 2026: the scenes stand on the partners' own pages)", () => {
    const html = homePage(), part = html.slice(html.indexOf('id="built"'), html.indexOf('class="cx-home"'));
    const text = part.replace(/<div [^>]*aria-label="([^"]*)"[^>]*>/g, " $1 ").replace(/<[^>]+>/g, " "); // the scene's own name is read out too
    const a = airwallexRail()!, m = altaRail()!, v = visaRail()!, l = t0Rail()!;
    for (const want of [`${a.currency} ${a.amount}`, m.limit, m.refused, `${v.currency} ${v.amount}`, `${l.entries} entries`]) expect({ want, there: text.includes(want) }).toEqual({ want, there: true });
    expect(text).not.toMatch(/\bpartner/i); expect(text).toContain("sandbox");
    expect(part).not.toMatch(/logo-visa|visa\.png/);
  });
});

describe("the scenes", () => {
  it("stand still and complete without a script: one picture per theme, with its size and a name", () => {
    for (const f of [airwallexRail()!, altaRail()!, visaRail()!, t0Rail()!]) {
      const html = railSceneHtml(f);
      expect(html).toMatch(/role="img" aria-label="[^"]{30,}"/);
      const imgs = [...html.matchAll(/<img [^>]*>/g)].map((x) => x[0]);
      expect(imgs).toHaveLength(2);
      for (const i of imgs) { expect(i).toMatch(/width="\d+" height="\d+"/); expect(i).toContain('alt=""'); }
      for (const file of Object.values(RAIL_STILLS[f.k])) {
        expect(html).toContain(`/assets/${file}?v=${ASSET_VERSIONS[file]}`);
        const body = LOGOS[file]!.body;
        expect(createHash("sha256").update(body).digest("hex").slice(0, 12)).toBe(ASSET_VERSIONS[file]);
        expect({ file, small: body.length < 60_000 }).toEqual({ file, small: true });
      }
    }
  });

  it("were pictured from today's facts (else: npx tsx scripts/rail-stills.ts)", () => {
    for (const f of [airwallexRail()!, altaRail()!, visaRail()!, t0Rail()!]) expect({ k: f.k, stamp: RAIL_STILLS_OF[f.k] }).toEqual({ k: f.k, stamp: railStamp(f) });
  });

  it("come as one file the page asks for by its hash; no library, no address, no request", () => {
    expect(railsTag()).toContain(`/assets/${RAILS_FILE}?v=${ASSET_VERSIONS[RAILS_FILE]}`); expect(railsTag()).toContain(RAILS_SRI);
    expect(createHash("sha256").update(RAILS_BODY).digest("hex").slice(0, 12)).toBe(ASSET_VERSIONS[RAILS_FILE]);
    expect(VISA_CSP).toContain(`'${RAILS_SRI}'`); expect(HOME_CSP).not.toContain(RAILS_SRI); // Home has no scene since 24 Dec 2026
    expect(RAILS_JS).not.toMatch(/https?:|fetch\(|XMLHttpRequest|import\(|eval\(|new Function/);
    // The script holds no figure: it draws what the page's own data says.
    for (const n of ["45.00", "240.00", "0.03", "1111", "268.30", "November", airwallexRail()!.sha]) expect({ n, typed: RAILS_JS.includes(n) }).toEqual({ n, typed: false });
  });
});
