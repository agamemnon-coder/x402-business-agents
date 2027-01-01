// What a person is told when it is not Claude that reads their invoices (cloud/src/aiReader.ts; the sandbox on Azure): the
// list of who gets the data and every sentence about the reader name the company the text really goes to, a company's own
// invoices are not taken in while the agreement and the owner's consent name another one, and what a model wrote is said to
// be a model's. And on the live product, where Claude reads, not a letter of it changed. No network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { forgetDeployment, keeperRow, named, readerRow, useDeployment } from "../cloud/src/aiReader.js";
import { approveViewPage } from "../cloud/src/approveView.js";
import type { OtherReader } from "../cloud/src/engine/claudeAccess.js";
import { engineStands } from "../cloud/src/engine/placed.js";
import { openHost, type HostEnv } from "../cloud/src/engine/hostWorker.js";
import { SettingsRefused } from "../cloud/src/wrappedEnv.js";
import { consoleResponse } from "../cloud/src/console.js";
import worker, { opened, type Bindings } from "../cloud/src/worker.js";
import { consolePage } from "../cloud/src/console.js";
import { copyList } from "../cloud/src/copiesElsewhere.js";
import { feedLine } from "../cloud/src/dashboard.js";
import { OWN_READ_TEXT, ownReadState } from "../cloud/src/ownReadConsent.js";
import { ownInvoicesState, requireOwnInvoicesOpen } from "../cloud/src/pilotAgreement.js";
import { COMPANY_OFF } from "../cloud/src/pilotReads.js";
import { whoGets } from "../cloud/src/whoGets.js";
import { receivers, retentionHere, sealedData, yourData } from "../cloud/src/yourData.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { timeline } from "../src/ap/detail.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import { azureParts, readParts } from "../cloud/node-host/azure/parts.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { azureAsker } from "../src/azure/readers.js";
import { fallbackRecorded } from "../src/compliance/recordedServices.js";
import { transferGaps, type TransferRow } from "../src/compliance/transferRecord.js";
import { parseReview } from "../src/dashboard/snapshot.js";
import { openDb } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { publicEvent } from "../src/engine/events.js";
import { eventWords, readBy } from "../src/engine/recordsPdf.js";
import { parseApFallback } from "../src/ap/reading.js";
import { aiProvenancePins } from "../src/provenance/aiPins.js";
import { verifyPaymentAiProvenance } from "../src/provenance/aiVerify.js";
import { detailPage } from "../src/servers/payablesPage.js";
import { eventLine } from "../src/ui/engineEvents.js";
import { BOTH, azureFetch, LARGE, said, settingsOf, SMALL, tokens, type Answer } from "./fakes/azure.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";

/** The sandbox on Azure, as its host says it: another reader, and with it who keeps the data. */
const READER: OtherReader = () => ({ ask: async () => { throw new Error("not asked here"); } });
const THERE = azureElsewhere(READER), azure = (): void => { forgetDeployment(); useDeployment({ ELSEWHERE: THERE }); };
const AZURE = "microsoft-azure", TEXT_CHECK = "azure-content-safety", TRANSLATOR = "azure-translator", CFG = { origin: "https://x.example", rpId: "x.example", mailDomain: "" };
afterEach(() => forgetDeployment());

describe("the pages' own sentences", () => {
  it("name Azure OpenAI wherever they named Claude as the reader, in both languages; Claude as an app a person connects stays Claude", () => {
    azure();
    const page = consolePage("n", CFG);
    // What is on the reviewer's list, word for word.
    for (const s of ["AI-generated: Azure OpenAI read these details from the invoice.", "Door AI gemaakt: Azure OpenAI las deze gegevens van de factuur.", "Azure OpenAI read it: supplier, amount, due date", "Azure OpenAI las hem: leverancier, bedrag",
      "Azure OpenAI read it. Purser's checks let it through.", "Azure OpenAI las hem. De controles van Purser lieten hem door.", "Azure OpenAI could not be reached", "Azure OpenAI was niet bereikbaar", "Off: Purser sends nothing to Microsoft", "Uit: Purser stuurt niets naar Microsoft",
      "Your company turned Azure OpenAI's reading off. No invoice text goes to Microsoft", "lezen door Azure OpenAI uitgezet. Er gaat geen factuurtekst naar Microsoft", "Azure OpenAI was asked and its answer was used."]) expect(page).toContain(s);
    for (const s of ["In Claude, open Settings", "Claude reads your books and answers your questions", "Claude, ChatGPT of een andere AI-app leest je boeken", "Claude Desktop"]) expect(page).toContain(s);
    // No sentence is left in which Claude is the one that reads, is asked, answers or gets the text. (An owner's tick of before is a fact about that day.)
    const left = page.split(/[."`\n]/).filter((x) => /\bClaude\b/.test(x)).filter((x) => /\b(?:reads?|reading|las|leest|lezen|gelezen|asked|gevraagd|answer(?:ed|s)?|antwoord|reached|bereikbaar|nothing to|niets naar)\b/.test(x) && !/your books|je boek|ChatGPT|Cursor|vink|ticked|about your company|over je bedrijf/.test(x));
    // The service rows of Anthropic and Amazon, and the consent, are not shown there (below).
    expect(left.filter((x) => !/^\s*(?:Claude \(Microsoft\)|(?:A second way|Een tweede weg)|Purser (?:and|en) Claude \(AI)/.test(x.trim()))).toEqual([]);
    expect(() => new Function(`return async()=>{${/<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(page)![1]!.replace(/^\s*import .*$/gm, "")}}`)).not.toThrow();
  });

  it("the CFO's own approval page too, in both languages", () => {
    const page = () => approveViewPage("n", { origin: "https://x.example", rpId: "x.example" });
    expect(page()).toMatch(/AI-generated: Claude read[\s\S]*Door AI gemaakt: Claude las/);
    azure();
    expect(page()).toContain("AI-generated: Azure OpenAI read these details from the invoice. Compare them with it before you sign.");
    expect(page()).toContain("Door AI gemaakt: Azure OpenAI las deze gegevens van de factuur. Vergelijk ze met de factuur voordat je tekent.");
    expect(page()).not.toMatch(/Claude|Anthropic|Cloudflare/);
  });

  it("who keeps the data: Microsoft, in both languages, also where only that is said and Claude reads", () => {
    azure();
    for (const s of ["The storage they are in is encrypted by Microsoft Azure", "De opslag waar ze in staan is versleuteld door Microsoft Azure", '"cs.rec.acc.r.microsoft-azure":"Keeps everything Purser holds for your company: invoices, books and people, and its AI reads the invoices until your company turns that off."',
      '"cs.rec.acc.r.microsoft-azure":"Bewaart alles wat Purser van je bedrijf heeft: facturen, boekhouding en mensen, en de AI ervan leest de facturen tot je bedrijf dat uitzet."', "Runs Purser and keeps your data, and its AI reads the invoices", "Hier draait Purser en staan je gegevens, en de AI ervan leest de facturen", "sv_microsoft-azure"]) expect(consolePage("n", CFG)).toContain(s);
    forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null) });
    const page = consolePage("n", CFG);
    expect(page).toContain("AI-generated: Claude read these details from the invoice.");
    expect(page).toContain("The storage they are in is encrypted by Microsoft Azure");
    expect(page).not.toContain("its AI reads the invoices");
    expect([keeperRow(), readerRow()]).toEqual([AZURE, "anthropic"]);
  });

  it("on the live product: every text is letter for letter what the same code makes without this switch in it", async () => {
    type Mods = { consolePage: typeof consolePage; approveViewPage: typeof approveViewPage; sealedData: typeof sealedData; retentionHere: typeof retentionHere; engineStands: typeof engineStands };
    const own = testCloud(), T = await own.tenant("letter-for-letter");
    const texts = async (m: Mods) => {
      const sql = own.env.sql, out: unknown[] = [m.consolePage("n", CFG), m.approveViewPage("n", CFG)];
      for (const nl of [false, true]) out.push(m.sealedData(nl), await m.retentionHere(sql, T.id, nl), await m.engineStands(sql, T.id, nl));
      return out;
    };
    const live = await texts({ consolePage, approveViewPage, sealedData, retentionHere, engineStands });
    vi.resetModules();
    const id = <T>(x: T): T => x;
    vi.doMock("../cloud/src/aiReader.js", () => ({ AZURE, connectPiece: () => "", named: id, allNamed: id, elsewhere: () => null, otherReader: () => null, keeperRow: () => "cloudflare", readerRow: () => "anthropic", notHere: (x: string) => [AZURE, TEXT_CHECK, TRANSLATOR].includes(x), TEXT_CHECK, TRANSLATOR, useDeployment: () => undefined }));
    const [a, b, c, d] = await Promise.all([import("../cloud/src/console.js"), import("../cloud/src/approveView.js"), import("../cloud/src/yourData.js"), import("../cloud/src/engine/placed.js")]);
    const without = await texts({ consolePage: a.consolePage, approveViewPage: b.approveViewPage, sealedData: c.sealedData, retentionHere: c.retentionHere, engineStands: d.engineStands });
    vi.doUnmock("../cloud/src/aiReader.js"); vi.resetModules();
    own.close();
    expect(a.consolePage).not.toBe(consolePage);
    live.forEach((x, k) => expect(x === without[k] || JSON.stringify(x) === JSON.stringify(without[k]), `text ${k}`).toBe(true));
    // Settled by the first request, as the Worker does, it is no different.
    useDeployment({});
    expect(consolePage("n", CFG) === live[0]).toBe(true);
    expect(live[0]).not.toMatch(/Azure OpenAI|Microsoft Azure/);
    expect(named(COMPANY_OFF)).toBe(COMPANY_OFF);
    azure();
    expect(named(COMPANY_OFF)).toBe("your company turned Azure OpenAI's reading off: read by Purser's parser and checks only, nothing sent to Microsoft");
  }, 60_000);
});

describe("one source for who reads and who keeps", () => {
  it("the Worker and the engine given different readers, or one of them none: refused, whichever came first; the same one: fine", () => {
    for (const [a, b] of [[THERE, undefined], [undefined, THERE], [THERE, azureElsewhere(READER)], [azureElsewhere(null), THERE]]) {
      forgetDeployment(); useDeployment({ ELSEWHERE: a });
      expect(() => useDeployment({ ELSEWHERE: b })).toThrow(SettingsRefused);
      expect(() => useDeployment({ ELSEWHERE: a })).not.toThrow();
    }
    // A setting or a binding of a Worker is none, whatever its name.
    for (const x of ["microsoft-azure", { reader: READER }, true]) { forgetDeployment(); useDeployment({ ELSEWHERE: x as never }); expect([keeperRow(), readerRow()]).toEqual(["cloudflare", "anthropic"]); }
  });

  it("an engine with another reader than the Worker's does not open, and a Worker with another than the engine's answers nothing", async () => {
    azure();
    await expect(openHost({ storage: {} } as never, { DB: {} } as unknown as HostEnv, "t_x")).rejects.toThrow(/not given the same answer/);
    const r = await worker.fetch(new Request("https://x.example/v1/health"), { SESSION_SECRET: "s".repeat(40) } as unknown as Bindings);
    expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([503, "settings_closed"]);
  });

  it("where another AI reads, no key and no road to Claude is left for Ask Purser or the guard; elsewhere the settings are what they were", async () => {
    const b = { ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: "stand-in-not-a-key", AI_BEDROCK_REGION: "eu-central-1", AI: { run: () => undefined }, RP_ID: "x.example" } as unknown as Bindings;
    expect(await opened(b)).toBe(b);
    forgetDeployment();
    const o = await opened({ ...b, ELSEWHERE: THERE });
    expect([o.ENGINE_CLAUDE, o.KIT11_ANTHROPIC_API_KEY, o.AI_BEDROCK_REGION, (o as { AI?: unknown }).AI, o.RP_ID]).toEqual([undefined, undefined, undefined, undefined, "x.example"]);
    // Every handler takes its settings from there, and nothing beside it opens them.
    const src = readFileSync("cloud/src/worker.ts", "utf8");
    expect(src.match(/await openedEnv\(b\)/g)).toHaveLength(1);
    expect(src.match(/await opened\(b\)/g)).toHaveLength(4);
  });
});

describe("who gets the data", () => {
  let c: TestCloud, T: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); T = await c.tenant("other-reader", { pilot: true, agreement: false }); await recordTestAgreement(c.env.sql, T.id, c.clock.now); }, 60_000);
  afterAll(() => c.close());
  const on = async () => (await whoGets(c.env.sql, T.id)).filter((p) => p.group !== "off").map((p) => p.id), all = async () => (await whoGets(c.env.sql, T.id)).map((p) => p.id);

  it("Microsoft in Anthropic's place, in each list; and on the live product no word of it", async () => {
    expect(await on()).toContain("anthropic");
    expect(await all()).not.toContain(AZURE);
    expect(receivers(null).map((r) => r.id)).not.toContain(AZURE);
    azure();
    expect(readerRow()).toBe(AZURE);
    expect(await on()).toContain(AZURE);
    for (const id of ["anthropic", "aws-bedrock", "cloudflare"]) expect(await all()).not.toContain(id);
    const list = receivers("can_turn_off");
    expect(list.find((r) => r.id === AZURE)).toMatchObject({ always: true });
    for (const id of ["anthropic", "cloudflare"]) expect(list.map((r) => r.id)).not.toContain(id);
  });

  it("the translator of that server: named to a company where it is on, with what it does in both languages, and nowhere else", async () => {
    azure(); expect(await all()).not.toContain(TRANSLATOR);
    forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, [], false, false, { more: [TRANSLATOR] }) }); expect(await on()).toContain(TRANSLATOR);
    const page = consolePage("n", CFG);
    for (const key of ["sv_", "cs.rec.acc.r."]) expect([key, [...page.matchAll(new RegExp(`"${key.replaceAll(".", "\\.")}${TRANSLATOR}":"([^"]+)"`, "g"))].map((m) => m[1]!.split(" ")[0]).sort()]).toEqual([key, ["Translates", "Vertaalt"]]);
  });

  it("where the nightly backup is on, Your data says so: how long what was erased is still in one, also a deleted e-mail", async () => {
    // The host names the part by its settings alone (cloud/node-host/azure/parts.ts).
    vi.stubEnv("IDENTITY_ENDPOINT", "http://localhost:42356/msi/token"); vi.stubEnv("IDENTITY_HEADER", "made-up");
    const parts = azureParts(readParts({ AZURE_BACKUP_SETS: "https://madeup.blob.core.windows.net/backups", AZURE_BACKUP_DRILLS: "https://madeup.blob.core.windows.net/backup-drills", AZURE_BACKUP_IDENTITY: "11111111-2222-4333-8444-555555555555" }));
    vi.unstubAllEnvs(); forgetDeployment(); useDeployment({ ELSEWHERE: parts.elsewhere });
    for (const nl of [false, true]) {
      const { retention } = await yourData(c.env.sql, T.id, false, nl), says = JSON.stringify(retention), row = (retention as { kind: string; how_long: string; then: string }[]).find((k) => /^Back-?ups/.test(k.kind))!;
      expect(row).toMatchObject({ how_long: nl ? "Tot 50 dagen" : "Up to 50 days" });
      expect(row.then).toMatch(nl ? /gewist .* nog/ : /erased .* still/);
      expect(says).not.toMatch(/No backup is made|geen back-up gemaakt/);
      expect(says).toMatch(nl ? /back-ups bewaren een verwijderd bericht nog tot 50 dagen/ : /backups keep a deleted message for up to 50 days/);
    }
  });

  it("Your data says who keeps it, that no backup is made, and names no Cloudflare and no D1, in both languages", async () => {
    azure();
    for (const nl of [false, true]) {
      const d = await yourData(c.env.sql, T.id, false, nl), says = JSON.stringify([d.retention, d.sealed, d.engine, d.processors]);
      expect(says.match(/.{0,60}(?:Cloudflare(?! R2)|\bD1\b|Durable|Anthropic).{0,30}/g)).toBeNull();
      expect(says).toContain(nl ? "Microsoft Azure versleutelt het in opslag" : "Microsoft Azure encrypts it at rest");
      const backups = (d.retention as { kind: string; how_long: string }[]).filter((k) => /^Back-?ups/.test(k.kind));
      expect(backups).toMatchObject([{ how_long: nl ? "Geen" : "None" }]);
      expect(says).not.toMatch(/backups keep a deleted|back-ups bewaren een verwijderd/);
    }
    // An engine that is not tied to the EU: who may keep it elsewhere.
    expect((await engineStands(c.env.sql, "t_without_a_row", false)).says).toContain("Microsoft Azure may keep it in another region");
    expect((await engineStands(c.env.sql, "t_without_a_row", true)).says).toContain("Microsoft Azure kan hem in een andere regio bewaren");
    // The rows that speak of an e-mail deleted on demand are among them, so the sentence about its copies was there to go.
    forgetDeployment();
    expect(JSON.stringify(await retentionHere(c.env.sql, T.id))).toMatch(/Cloudflare|D1 Time Travel/);
  });

  it("the public site's pages are not served there: privacy, terms and the list of services send a reader to the site", async () => {
    azure();
    for (const p of ["/privacy", "/privacy-statement", "/nl/privacy", "/terms", "/subprocessors", "/dpa"]) {
      const url = new URL(p, "https://sandbox.example"), r = await consoleResponse(new Request(url), url, c.env);
      expect([r.status, r.status === 404 || new URL(r.headers.get("location") ?? "about:blank").origin !== url.origin], p).toEqual([expect.toSatisfy((n: number) => n === 404 || (n >= 301 && n <= 308)), true]);
    }
  });

  it("a company that is erased has the copies at Microsoft asked back, not Anthropic's", async () => {
    const places = async () => JSON.stringify((await copyList(c.env.sql, T.id, "company", c.clock.now)).stmts.map((s) => s.params));
    expect(await places()).toContain('"anthropic"');
    azure();
    expect(await places()).toContain(`"${AZURE}"`);
    expect(await places()).not.toContain('"anthropic"');
  });

  it("a company's own invoices are closed there, whatever agreement, consent and register say: none names who would get them", async () => {
    const full: TransferRow = { contracting_entity: "Example Ltd", entity_country: "IE", data_country: "SE", dpf_checked: "2026-11-01: listed", mechanism: "SCCs", links: ["https://example.com/dpa"], checked: "2026-11-01", read_by: "a person" };
    const rows = new Map([...["cloudflare", "anthropic", AZURE, "resend", "twilio"].map((id) => [id, full] as const)]), now = c.clock.now;
    const owner = { kind: "session", user: T.owner, role: "owner" } as never;
    expect(await ownInvoicesState(c.env.sql, T.id, now, rows)).toBe("open");
    expect(await ownReadState(c.env.sql, T.id, owner, now, rows)).not.toBeNull();
    azure();
    await expect(requireOwnInvoicesOpen(c.env.sql, T.id, now, rows)).rejects.toMatchObject({ status: 403, code: "transfer_record_missing" });
    // The tick, whose words name Anthropic, is not offered.
    expect(await ownReadState(c.env.sql, T.id, owner, now, rows)).toBeNull();
    expect(OWN_READ_TEXT.en.lines.join(" ")).toContain("Anthropic");
    // Also when the company turned the AI off: who keeps the file is another company there too.
    await c.env.sql.run("INSERT OR REPLACE INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'u', '2026-12-01T00:00:00.000Z')", [T.id]);
    expect(await ownReadState(c.env.sql, T.id, owner, now, rows)).toBeNull();
    await expect(requireOwnInvoicesOpen(c.env.sql, T.id, now, rows)).rejects.toMatchObject({ code: "transfer_record_missing" });
    const up = await c.req("POST", "/v1/engine/documents", { key: T.session, body: { filename: "own.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
    expect([up.status, up.json.code]).toEqual([403, "transfer_record_missing"]);
  });

  it("open for a made-up company alone: named by the sandbox's owner, and made as a sandbox company", async () => {
    const own = testCloud(), M = await own.tenant("made-up", { sandbox: true, agreement: false }), N = await own.tenant("not-named", { sandbox: true }), P = await own.tenant("made-up-plain"), now = own.clock.now, { sql } = own.env;
    try {
      const on = (names: string[]) => { forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(READER, names) }); };
      on(["made-up", "made-up-plain"]);
      await expect(requireOwnInvoicesOpen(sql, M.id, now)).resolves.toBeUndefined();
      // Not named, or named and with real account numbers in it: closed as every company there.
      for (const t of [N, P]) await expect(requireOwnInvoicesOpen(sql, t.id, now), t.id).rejects.toMatchObject({ code: "transfer_record_missing" });
      on([]);
      await expect(requireOwnInvoicesOpen(sql, M.id, now)).rejects.toMatchObject({ code: "transfer_record_missing" });
      // On the live product there is no such list: a sandbox company of that name has no agreement, and stays closed.
      forgetDeployment(); useDeployment({});
      await expect(requireOwnInvoicesOpen(sql, M.id, now)).rejects.toMatchObject({ code: "agreement_missing" });
    } finally { own.close(); }
  });

  it("the register's row may not say that it is not in use once it is recorded as whole", () => {
    const row = (JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { id: string }[] }).providers.find((p) => p.id === AZURE);
    if (fallbackRecorded(AZURE)) expect(JSON.stringify(row)).not.toMatch(/No company uses it|once switched on|is planned/); else expect(JSON.stringify(row)).toMatch(/No company uses it/);
  });

  it("the row prepared for a person to confirm counts for nothing yet: two things are left to a person, and the register does not hold it", () => {
    const { row, note } = JSON.parse(readFileSync("docs/compliance/prepared/microsoft-azure.json", "utf8")) as { note: string; row: { id: string; transfer: TransferRow; code: string[]; hosts: string[] } };
    expect(row.id).toBe(AZURE);
    expect(transferGaps(row.transfer)).toEqual(["the Data Privacy Framework check", "the day it was checked"]);
    expect(transferGaps({ ...row.transfer, dpf_checked: "2027-01-05: listed", checked: "2027-01-05", read_by: "a person" })).toEqual([]);
    expect(JSON.stringify(row)).not.toMatch(/No company uses it|is planned|not recorded/);
    expect(note).toMatch(/for a person to check/);
    // What the register's row already says of the code and its hosts, so that it can take its place as it is.
    const now = (JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { id: string; code: string[]; hosts: string[] }[] }).providers.find((x) => x.id === AZURE)!;
    expect([row.code, row.hosts]).toEqual([now.code, now.hosts]);
    expect(fallbackRecorded(AZURE)).toBe(false);
  });
});

describe("what a model of Azure's read and wrote is said to be a model's", () => {
  const NOTE = "Check the account with the supplier before this is paid.";
  const own = parseApFallback(EN), answer: Answer = (s) => { const t = JSON.stringify(s.body?.text ?? {}); return said(/"note"/.test(t) ? { note: NOTE } : /"kind"/.test(t) ? { kind: "invoice" } : own, { model: s.body!.model }); };
  const filed = async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "other-reader-")), db = openDb(":memory:"), awx = new FakeAirwallex(), now = new Date();
    await seedTreasury(db, awx, awx);
    const reader = azureAsker(db, settingsOf(), { openai: tokens(), documents: tokens() }, { budget: actionBudget(1e7), evaluated: BOTH, fetcher: azureFetch(Array.from({ length: 20 }, () => answer)).fetcher });
    const out = await ingestDocument(db, { dir, reader, now: () => now }, { bytes: await pdfOf(EN), filename: "i.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    const paid = await payApInvoice(db, awx, out.invoice.id, now, reader);
    if (paid.kind !== "proposed") throw new Error(paid.reason);
    return { db, id: out.invoice.id, proposal: paid.proposal.proposal_id, dir };
  };

  it("the advice beside a payment names the model, for the CFO and for machines; the detail page and the record too", async () => {
    const { db, id, proposal, dir } = await filed();
    const said = (db.prepare("SELECT explanation FROM proposals WHERE proposal_id = ?").get(proposal) as { explanation: string }).explanation;
    expect(said).toBe(`[${LARGE}] NOTE: ${NOTE}`);
    expect(parseReview(said)).toMatchObject({ model: LARGE, ai_generated: true });
    expect(timeline(db, id).find((t) => t.kind === "note")).toMatchObject({ detail: `by ${LARGE} (advisory)`, by: "Azure OpenAI", vars: { model: LARGE } });
    rmSync(dir, { recursive: true, force: true });
  });

  it("the payables page marks such a note as AI's and names the model; code's own stays code's", () => {
    const line = /const by=i\.review_by[^\n]*/.exec(detailPage("c", "n", "AP-1"))![0], card = /const noteCard=[^\n]*\n[^\n]*/.exec(detailPage("c", "n", "AP-1"))![0];
    const shown = (review_by: string | null) => runInNewContext(`(()=>{const el=(t,c,k)=>({k,attrs:{},setAttribute(a,v){this.attrs[a]=v}}),NL=true,t=(k,v)=>k+(v?':'+v.model:''),codeNote=()=>'code';${line}${card};return [noteCard.attrs['data-ai-generated'],noteCard.k[0].k,noteCard.k[1].k]})()`, { i: { review_by, review_note: "N" } }) as unknown[];
    expect([...shown(`azure:${LARGE}`)]).toEqual(["true", `dt.note_by_model:${LARGE}`, "N"]);
    expect([...shown("claude:claude-opus-5-5")]).toEqual(["true", "dt.note_by_model:claude-opus-5-5", "N"]);
    for (const by of ["code", null]) expect([...shown(by)]).toEqual(["false", "dt.note_by_code", "code"]);
  });

  const ev = (event: string, payload: Record<string, unknown>) => publicEvent({ seq: 1, ts: "2026-12-29T10:00:00Z", actor: "treasury", event, subject: "AP-1", payload_json: JSON.stringify(payload) });
  it("the engine's events: who asked, who read, who wrote; the same rows for Claude are what they were", () => {
    expect(ev("ap.review_note", { by: `azure:${LARGE}`, status: "ready" }).fields.by).toBe("azure");
    expect([ev("ap.review_note", { by: "claude:claude-opus-5-5" }).fields.by, ev("ap.review_note", { by: "code" }).fields.by]).toEqual(["claude", "code"]);
    expect(ev("azure.read", { model: SMALL, request_id: "r", cost_usd_micros: 5, latency_ms: 7, output: own }).fields).toMatchObject({ source: "azure", model: SMALL, request_id: "r", cost_usd_micros: 5, fields: { vendor: own.vendor, iban: "3000" } });
    expect(ev("claude.read", { model: "claude-haiku-5-5" }).fields.source).toBe("claude");
    expect(ev("azure.fallback", { model: SMALL }).fields.source).toBe("fallback");
    // A row of a name nobody listed still shows nothing of itself.
    expect(ev("azure.model_said", { secret: "x" })).toMatchObject({ subject: null, fields: {} });
    expect(eventLine(ev("azure.asking", { role: "read", model: SMALL }), "en")).toMatchObject({ who: SMALL, text: `${SMALL} is being asked. Its answer is not in yet.` });
    expect(eventLine(ev("azure.read", { model: SMALL }), "nl").text).toBe(`${SMALL} is gevraagd en het antwoord is gebruikt.`);
    expect(eventLine(ev("ap.received", { read_by: `azure:${SMALL}`, status: "ready" }), "en").who).toBe(SMALL);
    expect(eventLine(ev("ap.received", { read_by: "claude-scan:claude-haiku-5-5", status: "ready" }), "en").who).toBe("Claude Haiku 5.5");
  });

  it("the records' PDF names the model and never prints the ledger's own prefix", () => {
    expect([readBy(`azure:${SMALL}`), readBy(`azure-scan:${SMALL}`), readBy("claude:claude-haiku-5-5"), readBy("parser"), readBy("peppol-ubl")]).toEqual([SMALL, SMALL, "Claude Haiku 5.5", "Purser's code (the parser)", "peppol-ubl"]);
    expect(eventWords({ event: "azure.read", payload_json: "{}" } as never)).toBe("Azure's AI answered");
  });

  it("the feed: an invoice a model read was read by it, not by Purser's code (it said so of every invoice Claude read)", () => {
    const line = (read_by: string) => feedLine({ seq: 1, ts: "2026-12-29T10:00:00Z", actor: "treasury", event: "ap.received", subject: "AP-1", payload_json: JSON.stringify({ invoice_no: "7", read_by }) } as never)!.text;
    expect(line("claude:claude-haiku-5-5")).toBe("Invoice 7 received and read by Claude");
    expect(line("claude-scan:claude-haiku-5-5")).toBe("Invoice 7 received and read by Claude");
    expect(line(`azure:${SMALL}`)).toBe("Invoice 7 received and read by Azure OpenAI");
    expect(line("parser")).toBe("Invoice 7 received and read by Purser's code");
  });

  it("the pilot in 5 minutes says that Purser's parser read it only where it did (it said so always)", () => {
    const rule = /state\.invoices\.some\(\(i\)=>([^)]+)\)\)main\.append\(note\(C\.parserNote/.exec(readFileSync("cloud/src/try/pilotFivePage.ts", "utf8"))![1]!;
    const shown = (read_by: string) => runInNewContext(rule, { i: { read_by } }) as boolean;
    expect([shown("claude:claude-haiku-5-5"), shown("claude-scan:claude-haiku-5-5"), shown("parser")]).toEqual([false, false, true]);
  });

  it("the signed record of a reading: one of a model that was not evaluated is refused, an evaluated one of Azure's stands", async () => {
    const { db, proposal, dir } = await filed(), reader = (evaluated: readonly string[]) => verifyPaymentAiProvenance(db, proposal, aiProvenancePins(evaluated)).checks.filter((x) => x.step === "reader");
    expect(reader([])).toMatchObject([{ ok: false, code: "model_mismatch" }]);
    expect(reader([LARGE])).toMatchObject([{ ok: false, code: "model_mismatch" }]);
    expect(reader([SMALL])).toMatchObject([{ ok: true, code: null }]);
    // As it stands today none is evaluated.
    expect(verifyPaymentAiProvenance(db, proposal).checks.filter((x) => x.step === "reader")).toMatchObject([{ ok: false }]);
    rmSync(dir, { recursive: true, force: true });
  });
});
