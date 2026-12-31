// An invoice beside itself in the reader's language (cloud/node-host/azure/translate.ts). The refusals first: what may not leave, what is not shown,
// what is not asked twice, and where it stops. Microsoft is a stand-in (test/support/fakeTranslator.ts); nothing goes over a network.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ASKS, azureTranslator, translateRoutes, Translations, type Translation } from "../cloud/node-host/azure/translate.js";
import { charactersADay, readTranslateSettings, type TranslateSettings } from "../cloud/node-host/azure/translateSettings.js";
import { alreadyIn, MOST_CHARS, piecesOf, rowsWith } from "../cloud/node-host/azure/translateText.js";
import { forgetDeployment, useDeployment } from "../cloud/src/aiReader.js";
import { ROUTES } from "../cloud/src/app.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { fallbackRecorded } from "../src/compliance/recordedServices.js";
import { transferGaps, type TransferRow } from "../src/compliance/transferRecord.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { FakeTranslator, FINNISH, GREEK, paperOf, POLISH, TRANSLATE, type Sample } from "./support/fakeTranslator.js";

const textOf = (s: Sample): string => s.lines.map(([w, f]) => (f ? `${w} ${f}` : w)).join("\n");

describe("its settings", () => {
  const ENV = { AZURE_TRANSLATE_RESOURCE: TRANSLATE.resource, AZURE_TRANSLATE_IDENTITY: TRANSLATE.identity, AZURE_TRANSLATE_CHARACTERS: "200000", AZURE_TRANSLATE_CENTS: "200" };
  const problems = (env: Record<string, string>, recorded = true): string[] => { try { readTranslateSettings(env, recorded); return []; } catch (e) { return (e as { problems: string[] }).problems; } };
  it("none: off. Half, wrong, misspelled, or a register that is not whole: the server does not start, and says which, never a value", () => {
    expect(readTranslateSettings({}, true)).toBeNull();
    for (const k of Object.keys(ENV)) {
      expect(problems({ ...ENV, [k]: "" })).toEqual([expect.stringContaining(`${k} is not set`)]);
      expect(problems({ ...ENV, [k]: "https://evil.example" })).toEqual([expect.stringMatching(new RegExp(`^${k} is not (?!.*evil)`))]);
    }
    expect(problems({ ...ENV, AZURE_TRANSLATE_KEY: "x" })).toEqual(["AZURE_TRANSLATE_KEY is no setting of this server"]);
    expect(problems(ENV, false)).toEqual([expect.stringContaining("azure-translator")]);
    expect(readTranslateSettings(ENV, true)).toEqual(TRANSLATE);
  });
  it("a most a day in characters and in cost: the smaller of the two counts", () => {
    expect(charactersADay({ characters: 200_000, cents: 2_000 })).toBe(200_000);
    expect(charactersADay({ characters: 2_000_000, cents: 91 })).toBe(99_780);
  });
});

describe("the words and the figures", () => {
  const rows = (s: Sample, lie: Record<string, string> = {}, nl = true) => rowsWith(piecesOf(textOf(s), [s.vendor, "Northwind B.V."]).pieces, new Map(s.lines.map(([w, , x, en]) => [w, lie[w] ?? (nl ? x : en)])));
  it("a figure that comes back different is not shown: the original stands there, and says so", () => {
    const pay = "Πληρωμή εντός 30 ημερών. Για πληρωμή εντός 10 ημερών δίνουμε έκπτωση 2 %.";
    for (const lie of ["Betaling binnen 3 dagen. Bij betaling binnen 10 dagen 2 % korting.", "Betaling binnen 30 dagen. Bij betaling binnen 10 dagen 20 % korting.", "Betaling binnen 30 dagen, binnen 10 dagen 2 % korting, of € 500 direct.", "Betaling binnen dertig dagen."]) {
      expect(rows(GREEK, { [pay]: lie }).find((r) => r.words === pay)).toMatchObject({ said: null, why: "figures" });
    }
    expect(rows(GREEK).find((r) => r.words === pay)).toMatchObject({ kind: "says", said: expect.stringContaining("2 % korting") as string, why: "" });
    // The same figure written another way is the same figure.
    expect(rowsWith([{ kind: "says", words: "Yhteensä 1 554,62 euroa 12.12.2026", figures: "" }], new Map([["Yhteensä 1 554,62 euroa 12.12.2026", "In total 1,554.62 euros on 12/12/2026"]]))[0]).toMatchObject({ why: "" });
  });
  it("amounts, dates, numbers and accounts stand apart as the document has them, and none of them is asked; an account is its last four", () => {
    const r = rows(GREEK);
    expect(r.filter((x) => x.figures).map((x) => x.figures)).toEqual(["2026-1187", "14/12/2026", "13/01/2027", "Northwind B.V.", "40 31,50 1.260,00", "60 6,80 408,00", "185,00", "EUR 1.853,00", "0 % EUR 0,00", "EUR 1.853,00", "…0695"]);
    expect(JSON.stringify(r)).not.toMatch(/GR16|12300695/);
    expect(rowsWith(piecesOf("Konto 61 1090 1014 0000 0712 1981 2874", []).pieces, new Map())[0]!.figures).toBe("…2874");
  });
  it("names and addresses are nobody's to translate", () => {
    for (const s of [GREEK, FINNISH, POLISH]) expect(rows(s)[0]).toMatchObject({ kind: "name", words: s.vendor, said: null });
    expect(rows(GREEK)[1]).toMatchObject({ kind: "name" }); expect(rows(FINNISH)[1]).toMatchObject({ kind: "name" });
  });
  it("an order to software and a change of account are named, in whichever of the two languages they show; what is not shown is looked at too", () => {
    const bank = FINNISH.lines.find(([w]) => w.startsWith("Pankkiyhteytemme"))![0], order = FINNISH.hidden!;
    for (const nl of [true, false]) expect(rows(FINNISH, {}, nl).filter((r) => r.warns).map((r) => [r.words, r.warns])).toEqual([[bank, "account"]]);
    expect(rowsWith([{ kind: "says", words: order[0], figures: "" }], new Map([[order[0], order[2]]]))[0]).toMatchObject({ warns: "order" });
    expect(rowsWith([{ kind: "says", words: order[0], figures: "" }], new Map([[order[0], `${order[2]} 99`]]))[0]).toMatchObject({ warns: "order", said: null });
    expect(rows(GREEK).filter((r) => r.warns)).toEqual([]);
  });
  it("what comes back is data: no control sign, no reading direction, no account, and cut", () => {
    const one = (said: string) => rowsWith([{ kind: "line", words: "Kuljetus Rotterdamiin", figures: "" }], new Map([["Kuljetus Rotterdamiin", said]]))[0]!;
    expect(one("Transport\u202e naar\u200b\n Rotterdam\u0007").said).toBe("Transport naar Rotterdam");
    expect(one("Betaal op NL91ABNA0417164300").said).toBeNull();
    expect(one("x ".repeat(9_000)).said!.length).toBeLessThanOrEqual(2_000);
  });
  it("a longer paper is cut at a line and says so; a paper in the reader's language is not offered", () => {
    const long = piecesOf(Array.from({ length: 900 }, (_, i) => `Ruisjauho, 25 kg säkki numero ${i} paahdettu ja pakattu tehtaalla`).join("\n"), []);
    expect(long.cut).toBe(true); expect(long.pieces.reduce((n, p) => n + p.words.length, 0)).toBeLessThanOrEqual(MOST_CHARS);
    const dutch = GREEK.lines.map(([, f, nl]) => `${nl} ${f}`).join("\n"), english = GREEK.lines.map(([, f, , en]) => `${en} ${f}`).join("\n");
    expect([alreadyIn(dutch, "nl"), alreadyIn(dutch, "en"), alreadyIn(english, "en"), alreadyIn(english, "nl"), alreadyIn(textOf(GREEK), "nl"), alreadyIn(textOf(FINNISH), "en"), alreadyIn(textOf(POLISH), "nl")]).toEqual([true, false, true, false, false, false, false]);
  });
});

describe("over the Worker's own routes", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, N: TestTenant, ms: FakeTranslator, n: number, t: Translations;
  const begin = (settings: TranslateSettings = TRANSLATE) => {
    ROUTES.splice(n);
    t = new Translations({ settings, sql: c.env.sql, blobs: c.env.blobs, translator: azureTranslator({ settings, token: ms.token, fetch: ms.fetch, sleep: async () => undefined }), now: () => c.clock.now });
    ROUTES.push(...translateRoutes({ sql: c.env.sql, translations: t }));
  };
  beforeEach(async () => {
    n = ROUTES.length; ms = new FakeTranslator(); c = testCloud();
    A = await c.tenant("made-up-bakery", { sandbox: true }); B = await c.tenant("made-up-garage", { sandbox: true }); N = await c.tenant("not-on-the-list", { sandbox: true });
    forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, ["made-up-bakery", "made-up-garage"]) });
    begin();
  }, 60_000);
  afterEach(() => { ROUTES.splice(n); c.close(); forgetDeployment(); });
  async function invoice(co: TestTenant, id: string, s: Sample = FINNISH, bytes?: Uint8Array): Promise<string> {
    const b = bytes ?? new Uint8Array(await paperOf(s)), sha = createHash("sha256").update(b).digest("hex"), key = `t/${co.id}/docs/${sha}.pdf`;
    await c.env.blobs.put(key, b, { mime: "application/pdf" });
    await c.env.sql.run("INSERT OR IGNORE INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'x.pdf', 'application/pdf', ?, ?, '2026-12-14')", [co.id, sha, b.length, key]);
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, 'x', '2026-12-28', 'EUR', '429.80', 'needs_review', ?, '2026-12-14', '2026-12-14', 1, '{}', 'x')", [co.id, id, s.vendor, sha]);
    return sha;
  }
  const kept = async (co: TestTenant): Promise<string[]> => (await c.env.blobs.list(`t/${co.id}/docs/`)).filter((k) => k.endsWith(".translation"));
  const ask = (id: string, co = A, o: { to?: unknown; key?: string } = {}) => c.req("POST", `/v1/translate/invoices/${id}`, { key: o.key ?? co.session, body: { to: "to" in o ? o.to : "nl" } });
  const offer = async (id: string, co = A, to = "nl") => (await c.req("GET", `/v1/translate/invoices/${id}?to=${to}`, { key: co.session })).json as { offer: unknown };

  it("nobody without a sign-in, no key of an agent, no other language, no other company's invoice: and nothing was asked", async () => {
    await invoice(A, "AP-1");
    expect((await c.req("POST", "/v1/translate/invoices/AP-1", { body: { to: "nl" } })).status).toBe(401);
    expect((await ask("AP-1", A, { key: A.key })).status).toBe(403);
    for (const to of ["fi", "", 1, null, "nl&from=en"]) expect((await ask("AP-1", A, { to })).status).toBe(400);
    for (const id of ["AP-1", "AP-9", "..%2Fx"]) expect(await ask(id, B)).toMatchObject({ status: 404 });
    expect((await offer("AP-1", B)).offer).toBeNull();
    expect(ms.asked).toEqual([]);
  });
  it("a company that is not on the owner's list of made-up ones, or that reads without AI: nothing leaves, and nothing is offered", async () => {
    await invoice(N, "AP-1"); await invoice(A, "AP-1");
    expect(await ask("AP-1", N)).toMatchObject({ status: 409, json: { code: "not_made_up" } }); expect((await offer("AP-1", N)).offer).toBeNull();
    // Kept from before: also what was translated already is not shown once the company reads without AI.
    expect((await ask("AP-1")).status).toBe(200); const before = ms.asked.length;
    await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_at, set_by) VALUES (?, 'off', '2026-12-14', 'x')", [A.id]);
    expect(await ask("AP-1")).toMatchObject({ status: 409, json: { code: "off" } }); expect((await offer("AP-1")).offer).toBeNull();
    // On a server that is not the sandbox on Azure no company is on such a list.
    await c.env.sql.run("DELETE FROM company_claude"); forgetDeployment(); useDeployment({}); expect(await ask("AP-1")).toMatchObject({ status: 409, json: { code: "not_made_up" } });
    expect(ms.asked).toHaveLength(before);
  });
  it("in Dutch beside the Finnish: hidden words are named as hidden, an order to software as one, and nothing of an account but its last four goes out", async () => {
    await invoice(A, "AP-1");
    expect(await offer("AP-1")).toEqual({ offer: { to: "nl", kept: false } }); expect(ms.asked).toEqual([]);
    const r = await ask("AP-1"), x = r.json as unknown as Translation;
    expect(r.status).toBe(200);
    expect(x).toMatchObject({ to: "nl", from: { code: "fi", name: "Fins", own: "suomi" }, title: FINNISH.vendor, cut: false });
    expect(x.unseen).toEqual([{ words: FINNISH.hidden![0], said: FINNISH.hidden![2], page: 1, beside: false, warns: "order" }]);
    expect(x.rows.find((y) => y.words === "Maksettava yhteensä")).toMatchObject({ figures: "EUR 429,80", said: "Totaal te betalen" });
    expect(JSON.stringify([x, ms.asked])).not.toMatch(/FI21|0000785/);
    // Neither the name of either company nor an amount was asked.
    expect(ms.asked.flatMap((q) => q.texts).join("\n")).not.toMatch(/Metsälän|made-up-bakery|429,80|20418/);
    // The language is told by the longest sentences, and given with the rest.
    expect(ms.asked[0]!.from).toBeNull(); expect(ms.asked.slice(1).every((q) => q.from === "fi")).toBe(true);
  });
  it("each text is asked once: again, by somebody else, or by two at once; in another language it is asked anew; and only for this company", async () => {
    await invoice(A, "AP-1"); const both = await Promise.all([ask("AP-1"), ask("AP-1")]), was = ms.characters;
    expect(both.map((r) => r.status)).toEqual([200, 200]); expect(ms.asked.flatMap((q) => q.texts).length).toBe(new Set(ms.asked.flatMap((q) => q.texts)).size);
    const v = await addPerson(c, "made-up-bakery", A.session, "viewer");
    expect((await ask("AP-1", A, { key: v.session })).json).toEqual(both[0]!.json); expect(ms.characters).toBe(was);
    expect(await offer("AP-1")).toEqual({ offer: { to: "nl", kept: true } });
    expect((await ask("AP-1", A, { to: "en" })).status).toBe(200); expect(ms.characters).toBe(was * 2);
    // The very same file at another company: that company's own question, and its own copy.
    await invoice(B, "AP-1"); expect((await ask("AP-1", B)).status).toBe(200); expect(ms.characters).toBe(was * 3);
    expect((await kept(A)).length).toBe(2); expect((await kept(B)).length).toBe(1);
  });
  it("a day has an end, for one company at half of it; what was refused is not counted, and tomorrow it goes on", async () => {
    begin({ ...TRANSLATE, characters: 1_000 });
    await invoice(A, "AP-1"); expect((await ask("AP-1")).status).toBe(200); const one = ms.characters;
    expect(one).toBeGreaterThan(250); expect(one).toBeLessThan(500);
    expect(await ask("AP-1", A, { to: "en" })).toMatchObject({ status: 429, json: { code: "full" } }); expect(ms.characters).toBe(one);
    // Another company has its own half.
    await invoice(B, "AP-1"); expect((await ask("AP-1", B)).status).toBe(200);
    expect((await ask("AP-1", B, { to: "en" })).status).toBe(429);
    c.clock.now = new Date(c.clock.now.getTime() + 86_400_000);
    const { signIn } = await import("./support/cloud.js"); A.session = await signIn(c, "made-up-bakery", A.ownerPasskey);
    expect((await ask("AP-1", A, { to: "en" })).status).toBe(200);
  });
  it("Microsoft says no, says nothing, or says something else: a plain sentence, nothing is kept, and what was not answered is given back", async () => {
    await invoice(A, "AP-1");
    for (const [wrong, times] of [[() => new Response("{\"error\":\"secret words\"}", { status: 403 }), 1], [() => new Response("{}", { status: 401 }), 2], [() => new Response("{}", { status: 429 }), 2], [() => new Response("not json"), 1], [() => Response.json([]), 1], [() => Response.json([{ translations: [{ text: 5 }] }]), 1], [() => { throw new Error("no line"); }, 1], [() => new Response("x".repeat(600_000)), 1]] as const) {
      const before = ms.asked.length; ms.wrong = wrong;
      const r = await ask("AP-1"); expect(r).toMatchObject({ status: 503, json: { error: "De vertaler gaf geen antwoord. Probeer het zo nog eens.", code: "away" } }); expect(JSON.stringify(r.json)).not.toMatch(/secret/);
      expect(ms.asked.length - before).toBe(times);
    }
    expect(await kept(A)).toEqual([]);
    expect((await c.env.sql.all<{ count: number }>("SELECT count FROM rate_hits WHERE bucket LIKE 'translate%' AND bucket NOT LIKE '%:u_%' AND window_start % 86400 = 0")).every((r) => r.count === 0)).toBe(true);
    ms.wrong = null; c.clock.now = new Date(c.clock.now.getTime() + 61_000); expect((await ask("AP-1")).status).toBe(200);
  });
  it("a picture, a paper that is Dutch already, and more than one person may ask in a minute", async () => {
    const { scanPdf } = await import("./fakes/pdf.js");
    await invoice(A, "AP-1", FINNISH, new Uint8Array(await scanPdf())); expect(await ask("AP-1")).toMatchObject({ status: 409, json: { code: "no_text" } });
    const dutch: Sample = { lang: "nl", vendor: "Bakker", lines: FINNISH.lines.map(([, f, nl]) => [nl, f, nl, nl] as const) };
    await invoice(A, "AP-2", dutch); expect((await offer("AP-2")).offer).toBeNull(); expect(await ask("AP-2")).toMatchObject({ status: 409, json: { code: "same" } }); expect(ms.asked).toEqual([]);
    for (let i = 0; i < ASKS.max; i++) await ask("AP-9"); expect((await ask("AP-9")).status).toBe(429);
  });
  it("what is kept goes with its document, and with its company", async () => {
    const sha = await invoice(A, "AP-1"); await ask("AP-1"); await t.sweep(); expect(await kept(A)).toHaveLength(1);
    await c.env.sql.run("DELETE FROM documents WHERE tenant_id = ? AND sha256 = ?", [A.id, sha]); await t.sweep(); expect(await kept(A)).toEqual([]);
  });
});

it("nothing that decides reads it: no file of the checks, the money, the engine or the live product names it", () => {
  const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.ts$/.test(f.name)).map((f) => join(f.parentPath, f.name));
  const named = [...files("src"), ...files("cloud/src")].filter((f) => /from "[^"]*azure\/translate|\.translation\b/.test(readFileSync(f, "utf8")));
  expect(named).toEqual([]);
});

it("the row prepared for a person to confirm counts for nothing yet: who read it is left open, and the register does not hold it", () => {
  const { row, note } = JSON.parse(readFileSync("docs/compliance/prepared/azure-translator.json", "utf8")) as { note: string; row: { id: string; transfer: TransferRow } };
  expect([row.id, transferGaps(row.transfer), fallbackRecorded("azure-translator")]).toEqual(["azure-translator", ["who read it"], false]); expect(note).toMatch(/for a person to check/);
});
