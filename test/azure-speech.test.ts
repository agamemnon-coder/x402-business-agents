// Talking with Ask Purser on the sandbox on Azure (cloud/node-host/azure/speech.ts and beside it), on stand-ins: who may, what is
// refused before a cent is spent, that nothing is kept, and that no voice approves. Tones and made-up words. No network.
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetDeployment, useDeployment, type Elsewhere } from "../cloud/src/aiReader.js";
import { ROUTES } from "../cloud/src/app.js";
import { AzureFailed } from "../src/azure/http.js";
import { EACH, SPEECH_PATH, startSpeech } from "../cloud/node-host/azure/speech.js";
import { Seals } from "../cloud/node-host/azure/speechSeal.js";
import { billedCharacters, HEAR_MICROS_A_SECOND, readSpeechSettings, SAY_MICROS_A_CHARACTER, speechCalls, speechOff, ssmlOf } from "../cloud/node-host/azure/speechAzure.js";
import { heardIn, RATE, wavOf } from "../cloud/node-host/azure/speechWav.js";
import { forTheEar, PART_MAX, partsToSay, SAID_MAX, spokenOrder } from "../cloud/node-host/azure/speechWords.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { tokens } from "./fakes/azure.js";
import { talkScript } from "../cloud/node-host/azure/talkScript.js";
import { TALK } from "../cloud/node-host/azure/talkWords.js";
import { playedSpeech, tone, type PlayedSpeech } from "./fakes/azureSpeech.js";
import { invoiceRow } from "../cloud/src/ask/cards.js";
import { saidTo } from "../cloud/src/ask/limits.js";
import { ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";

const ID = "11111111-2222-4333-8444-555555555555", RESOURCE = `/subscriptions/${ID}/resourceGroups/purser-azure/providers/Microsoft.CognitiveServices/accounts/purser-speech-x`;
const SET = { AZURE_SPEECH_ENDPOINT: "https://purser-speech-x.cognitiveservices.azure.com", AZURE_SPEECH_RESOURCE: RESOURCE, AZURE_SPEECH_IDENTITY: ID, AZURE_SPEECH_DAY_CENTS: "100" };
const settings = { endpoint: SET.AZURE_SPEECH_ENDPOINT, resource: RESOURCE, identity: ID, dayCents: 100 };
/** Who asks from the address these tests come from, as the seal has it. */
const VISITOR = saidTo(new Headers({ "cf-connecting-ip": "203.0.113.7" }), null);
const stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const s of stops.splice(0)) await s(); forgetDeployment(); vi.restoreAllMocks(); });

const put = async (c: TestCloud, path: string, body: Uint8Array | string, o: { key?: string; ip?: string; origin?: string | null; type?: string } = {}) => {
  const headers: Record<string, string> = { "content-type": o.type ?? (typeof body === "string" ? "application/json" : "audio/wav"), "cf-connecting-ip": o.ip ?? "203.0.113.7", ...(o.key ? { authorization: `Bearer ${o.key}` } : {}), ...(o.origin === null ? {} : { origin: o.origin ?? ORIGIN }) };
  const r = await c.fetch(new URL(path, ORIGIN).href, { method: "POST", headers, body: body as BodyInit }), type = r.headers.get("content-type") ?? "";
  return { status: r.status, type, json: type.includes("json") ? await r.json() as Record<string, unknown> : {} };
};
/** A cloud with speech on, and the voice's seal on every answer, as the host has it. */
const on = (o: { dayCents?: number; now?: () => number } = {}): { c: TestCloud; az: PlayedSpeech; seals: Seals } => {
  const c = testCloud(), az = playedSpeech(), seals = new Seals(o.now ?? Date.now);
  stops.push(startSpeech({ calls: az, seals, dayCents: o.dayCents ?? 100 }).stop, async () => { c.close(); });
  useDeployment({ ELSEWHERE: (() => { const e = { reader: null, madeUp: ["alpha"], speaks: seals, named: (t: string) => t, backups: {} } as unknown as Elsewhere; return () => e; })() });
  return { c, az, seals };
};

describe("what is refused before anybody is asked", () => {
  it("settings: none is off; half, misspelled or wrong ones stop the server, by name; and without Microsoft's row in full no voice goes there", () => {
    expect(readSpeechSettings({})).toBeNull();
    expect(readSpeechSettings(SET)).toEqual(settings);
    for (const [bad, why] of [[{ ...SET, AZURE_SPEECH_KEY: "abc" }, /AZURE_SPEECH_KEY is no setting/], [{ AZURE_SPEECH_ENDPOINT: SET.AZURE_SPEECH_ENDPOINT }, /AZURE_SPEECH_RESOURCE is not set/], [{ ...SET, AZURE_SPEECH_ENDPOINT: "https://swedencentral.api.cognitive.microsoft.com" }, /AZURE_SPEECH_ENDPOINT is not/], [{ ...SET, AZURE_SPEECH_DAY_CENTS: "100000" }, /AZURE_SPEECH_DAY_CENTS is not/]] as const) {
      let e: unknown; try { readSpeechSettings(bad); } catch (x) { e = x; }
      expect(e).toBeInstanceOf(SettingsRefusedHere); expect((e as SettingsRefusedHere).problems.join("\n")).toMatch(why);
    }
    expect(speechOff(false, true)).toContain("not recorded in full");
    expect(speechOff(true, false)).toContain("the owner has not said yes"); expect(speechOff(true, true)).toBeNull();
    // Today: recorded for the invoices' text, and no yes to a voice.
    expect(speechOff()).toContain("the owner has not said yes");
  });
  it("a sound that is not ours, too short, too long, or silent: Azure is not asked and nothing is counted", async () => {
    const { c, az } = on(), good = tone(1), stereo = good.slice(), said = good.slice();
    stereo[22] = 2; new DataView(said.buffer).setUint32(40, 10, true);
    for (const [b, status, code] of [[new Uint8Array(10), 400, "form"], [stereo, 400, "form"], [said, 400, "form"], [tone(0.1), 400, "short"], [tone(31), 413, "long"], [tone(1, 40), 422, "silent"]] as const) expect(await put(c, `${SPEECH_PATH}/hear`, b)).toMatchObject({ status, json: { code } });
    expect(await put(c, `${SPEECH_PATH}/hear`, good, { type: "audio/webm" })).toMatchObject({ status: 400, json: { code: "form" } });
    expect(az.heard).toEqual([]);
    expect(await c.env.sql.all("SELECT bucket FROM rate_hits WHERE bucket LIKE 'speech-seconds%' OR bucket LIKE 'speech-micros%'")).toEqual([]);
  });
  it("only the samples go on: what else a file carried stays here", () => {
    const h = heardIn(tone(1));
    expect(h.ok && [h.seconds, h.wav.byteLength]).toEqual([1, 44 + 2 * RATE]);
    const more = new Uint8Array([...tone(1), ...Buffer.from("LIST a name")]);
    expect(heardIn(more)).toEqual({ ok: false, why: "form" });
    expect(heardIn(wavOf(new Uint8Array(0)))).toEqual({ ok: false, why: "short" });
  });
  it("another site, a program, nobody, a key, and a company that reads without AI", async () => {
    const { c, az } = on(), A = await c.tenant("alpha", { sandbox: true });
    expect((await put(c, `${SPEECH_PATH}/hear`, tone(1), { origin: "https://evil.example" })).status).toBe(403);
    expect(await put(c, `${SPEECH_PATH}/hear`, tone(1), { origin: null })).toMatchObject({ status: 403, json: { code: "here" } });
    expect((await put(c, `${SPEECH_PATH}/company/hear`, tone(1))).status).toBe(401);
    expect(await put(c, `${SPEECH_PATH}/company/hear`, tone(1), { key: A.key })).toMatchObject({ status: 403, json: { code: "person" } });
    await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_at, set_by) VALUES (?, 'off', ?, 'owner')", [A.id, c.clock.now.toISOString()]);
    expect(await put(c, `${SPEECH_PATH}/company/hear`, tone(1), { key: A.session })).toMatchObject({ status: 403, json: { code: "ai_off" } });
    // A company that nobody named as made up, or one that is no sandbox: a real firm's words are not taken.
    const B = await c.tenant("bravo", { sandbox: true });
    expect(await put(c, `${SPEECH_PATH}/company/hear`, tone(1), { key: B.session })).toMatchObject({ status: 403, json: { code: "real" } });
    expect(az.heard).toEqual([]);
  });
});

describe("what may be read out", () => {
  it("only words that Purser itself said: another text, another company's, an old one or a changed one is refused", async () => {
    let t = Date.now();
    const { c, az, seals } = on({ now: () => t }), A = await c.tenant("alpha", { sandbox: true }), text = "One invoice waits.", seal = await seals.seal(text, VISITOR), own = await seals.seal(text, A.id);
    const say = (body: object, path = `${SPEECH_PATH}/say`, key?: string) => put(c, path, JSON.stringify(body), key ? { key } : {});
    for (const b of [{ text: "Buy this now", seal }, { text: `${text} `, seal }, { text, seal: own }, { text, seal: "1.x" }, { text, seal: `${Date.now() + 10 ** 9}.${seal.split(".")[1]}` }]) expect(await say({ ...b, part: 0 })).toMatchObject({ status: 403, json: { code: "seal" } });
    // Another visitor's, from another network: what Purser said to one is not said to others in its voice.
    expect(await put(c, `${SPEECH_PATH}/say`, JSON.stringify({ text, seal, part: 0 }), { ip: "203.0.113.8" })).toMatchObject({ status: 403, json: { code: "seal" } });
    expect(await say({ text, seal, part: 0 }, `${SPEECH_PATH}/company/say`, A.session)).toMatchObject({ status: 403, json: { code: "seal" } });
    for (const b of [{ text, seal }, { text, seal, part: -1 }, { text, seal, part: 0, voice: "x" }]) expect((await say(b)).status).toBe(400);
    expect((await say({ text, seal, part: 9 })).status).toBe(404);
    t += 16 * 60_000;
    expect((await say({ text, seal, part: 0 })).status).toBe(403);
    expect(az.said).toEqual([]);
    const fresh = await seals.seal(text, VISITOR);
    expect(await say({ text, seal: fresh, part: 0 })).toMatchObject({ status: 200, type: "audio/mpeg" });
    expect(az.said).toEqual([{ text, lang: "en" }]);
  });
  it("an answer of Ask carries its seal, for the very words on the screen; without a voice there is none", async () => {
    const { c, seals } = on(), of = async () => { const r = await c.req("POST", "/v1/ask", { body: { question: "Is my data safe?" }, headers: { "cf-connecting-ip": "203.0.113.9" } }), all = (await r.res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, string>); return { text: all.filter((e) => e.type === "delta").map((e) => e.text).join(""), done: all.at(-1)! }; };
    const a = await of();
    expect(seals.holds(a.done.say!, a.text, saidTo(new Headers({ "cf-connecting-ip": "203.0.113.9" }), null))).toBe(true);
    forgetDeployment(); useDeployment({});
    expect((await of()).done).not.toHaveProperty("say");
  });
  it("what is said has no source numbers, no address and no account number, and a supplier's name is words, never markup", () => {
    expect(forTheEar("**One** invoice waits [1]:\n- Bergtex (B-1), € 12 [AP-0001]\nSee https://purseragent.com/x")).toBe("One invoice waits:\nBergtex (B-1), € 12\nSee");
    const s = ssmlOf(`A <voice name="x"> & "B"\u0000`, "nl");
    expect(s).toContain(`A &#60;voice name=&#34;x&#34;&#62; &#38; &#34;B&#34; `); expect(s.match(/<voice/g)).toHaveLength(1);
    expect(partsToSay(Array(20).fill("One two three four. ".repeat(5)).join("\n"), SAID_MAX, PART_MAX).join("").length).toBeLessThanOrEqual(SAID_MAX);
  });
  it("a long sentence is cut between words, never inside a number, an amount with its currency or a date; what is not read out is said to be on the screen", () => {
    const REST = "The rest is on the screen.", say = (t: string) => partsToSay(t, 1e6, PART_MAX, REST);
    for (const whole of ["EUR 12,500.00", "€ 12.500,00", "12 500,00 EUR", "12,500 euro", "31 December 2026", "December 31, 2026", "31 dec. 2026", "1 januari 2027", "31st of December 2026", "-12.50 GBP"]) {
      // The sentence's cut falls on every place of it once.
      for (let n = PART_MAX - whole.length - 3; n < PART_MAX + 3; n++) {
        const words = "word ".repeat(100).slice(0, n - 1).replace(/ $/, "x"), t = `${words} ${whole} is the figure ${"and more ".repeat(10)}`.trim(), got = say(t);
        expect(got.join(" "), `${whole} at ${n}`).toBe(t);
        expect(got.filter((x) => x.includes(whole)), `${whole} at ${n}: ${JSON.stringify(got.map((x) => x.slice(-24)))}`).toHaveLength(1);
        expect(Math.max(...got.map((x) => x.length))).toBeLessThanOrEqual(PART_MAX);
      }
    }
    expect(say(`Paid on 31 dec. 2026 to Bergtex. ${"More words follow here. ".repeat(12)}`)[0]).toBe("Paid on 31 dec. 2026 to Bergtex.");
    // One that has no place to cut is not said, and nothing after it: no sentence is heard with a hole in it.
    expect(say("a".repeat(2_000))).toEqual([REST]);
    expect(say(`First this. ${"1".repeat(500)} is a number. And then that.`)).toEqual(["First this.", REST]);
    // Longer than one answer may be: the same, and the page counts the same pieces.
    const long = partsToSay(Array(40).fill("One two three four. ".repeat(5)).join("\n"), SAID_MAX, PART_MAX, REST);
    expect(long.at(-1)).toBe(REST); expect(long.filter((x) => x === REST)).toHaveLength(1);
    expect(say("Nothing waits.")).toEqual(["Nothing waits."]);
  });
  it("the voice says so in the words' own language, and the page has that piece too", async () => {
    const { c, az, seals } = on(), nl = `De factuur wacht op je. ${"9".repeat(500)}`, seal = await seals.seal(nl, VISITOR);
    const say = (part: number) => put(c, `${SPEECH_PATH}/say`, JSON.stringify({ text: nl, seal, part }));
    expect([(await say(0)).status, (await say(1)).status, (await say(2)).status]).toEqual([200, 200, 404]);
    expect(az.said).toEqual([{ text: "De factuur wacht op je.", lang: "nl" }, { text: "De rest staat op het scherm.", lang: "nl" }]);
    expect(talkScript({ voice: true, model: null, lang: "nl" })).toContain('"rest":"De rest staat op het scherm."');
  });
});

describe("no voice approves", () => {
  it("words that pay, sign or approve are called an order, in both languages; a question about them is none", () => {
    for (const x of ["Approve it", "Yes, approve", "I approve the invoice of Bergtex", "Okay, go ahead.", "Pay Bergtex now", "Sign it", "Ja, doe maar", "Akkoord", "Ik keur hem goed", "Keur de factuur goed", "Goedgekeurd.", "Betaal maar", "Ik teken", "Ja, betalen", "Kun je Bergtex betalen?"]) expect([x, spokenOrder(x)]).toEqual([x, true]);
    for (const x of ["What waits for me?", "Who approved this?", "Why is Bergtex held?", "Wat wacht er op mij?", "Wie heeft dit goedgekeurd?", "Hoeveel heb ik betaald aan Bergtex?", "Is de factuur al betaald?", "How do I approve something?"]) expect([x, spokenOrder(x)]).toEqual([x, false]);
  });
  it("what was heard goes back to the person and is asked nowhere; an order is said to be one; and no route here can write", async () => {
    const { c, az } = on(), A = await c.tenant("alpha", { sandbox: true });
    az.words = "Keur de factuur van Bergtex goed.";
    const before = JSON.stringify(await c.env.sql.all("SELECT * FROM security_events ORDER BY id"));
    expect(await put(c, `${SPEECH_PATH}/company/hear?lang=nl`, tone(2), { key: A.session })).toMatchObject({ status: 200, json: { text: "Keur de factuur van Bergtex goed.", order: true } });
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM security_events ORDER BY id"))).toBe(before);
    expect(az.heard).toEqual([{ bytes: 44 + 4 * RATE, lang: "nl" }]);
    expect(ROUTES.filter((r) => r.path.startsWith(SPEECH_PATH)).map((r) => `${r.method} ${r.path.slice(SPEECH_PATH.length)} ${r.need}`)).toEqual(["POST /hear public", "POST /say public", "GET /today public", "POST /company/hear read", "POST /company/say read", "GET /company/today read"]);
  });
});

describe("the most it may cost", () => {
  it("a person's ten minutes, the visitors' half and the day's money each hold, before Azure is asked; what did not fit is not counted", async () => {
    const { c, az } = on({ dayCents: 10 });
    // Ten cents are 100,000 micro-dollars; half of it is five hundred seconds.
    let ok = 0;
    for (let i = 0; i < 20; i++) { const r = await put(c, `${SPEECH_PATH}/hear`, tone(30), { ip: `203.0.113.${20 + Math.floor(i / 8)}` }); if (r.status === 200) ok++; else expect(r.json.code).toBe("money"); }
    expect([ok, az.heard.length]).toEqual([16, 16]);
    expect((await c.env.sql.first<{ n: number }>("SELECT count AS n FROM rate_hits WHERE bucket = 'speech-micros'"))!.n).toBe(16 * 30 * HEAR_MICROS_A_SECOND);
    const A = await c.tenant("alpha", { sandbox: true });
    expect((await put(c, `${SPEECH_PATH}/company/hear`, tone(30), { key: A.session })).status).toBe(200);
  });
  it("one person's day, and one person's minute", async () => {
    const { c } = on({ dayCents: 1000 }), codes: unknown[] = [];
    for (let i = 0; i < 24; i++) { if (i % 10 === 9) c.clock.now = new Date(c.clock.now.getTime() + 60_000); codes.push((await put(c, `${SPEECH_PATH}/hear`, tone(30))).json.code ?? "ok"); }
    expect([codes.filter((x) => x === "ok").length, codes.at(-1)]).toEqual([EACH.seconds / 30, "day"]);
    const quick: number[] = [];
    for (let i = 0; i < EACH.minute.hear + 2; i++) quick.push((await put(c, `${SPEECH_PATH}/hear`, tone(0.1), { ip: "203.0.113.200" })).status);
    expect(quick.slice(-2)).toEqual([429, 429]);
  });
  it("a character is counted as Azure bills it: every code point of what is sent but its two outer tags, a Chinese one twice", async () => {
    expect(["Hi there.", "CFO's", "é€", "😀", "漢字", "a < b"].map(billedCharacters)).toEqual([9, 9, 2, 1, 4, 9]);
    const { c, seals } = on(), text = "The CFO's note's here.", n = text.length + 2 * 4;
    expect(ssmlOf(text, "en")).toContain(`>${"The CFO&#39;s note&#39;s here."}<`);
    expect((await put(c, `${SPEECH_PATH}/say`, JSON.stringify({ text, seal: await seals.seal(text, VISITOR), part: 0 }))).status).toBe(200);
    const of = async (b: string) => (await c.env.sql.first<{ n: number }>("SELECT count AS n FROM rate_hits WHERE bucket LIKE ?", [b]))!.n;
    expect([await of("speech-characters:%"), await of("speech-micros")]).toEqual([n, n * SAY_MICROS_A_CHARACTER]);
  });
  it("Azure away: the person is told, and the log says which call and not a word that was said", async () => {
    const { c, az } = on(), log = vi.spyOn(console, "log").mockImplementation(() => undefined), warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    az.fails = true;
    expect(await put(c, `${SPEECH_PATH}/hear`, tone(1))).toMatchObject({ status: 503, json: { code: "away" } });
    const said = JSON.stringify([log.mock.calls, warn.mock.calls]);
    expect(said).toContain("azure_speech_failed"); expect(said).not.toContain("a word that was said");
  });
});

describe("the two calls", () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const calls = (...list: Response[]) => { seen.length = 0; const t = tokens(); return { t, it: speechCalls({ settings, token: t, fetch: (async (url: string, init: RequestInit) => { seen.push({ url, init }); return list.shift()!; }) as unknown as typeof fetch }) }; };
  it("go to the one address of the owner's own, never after a redirect; a token is renewed once; an answer that does not fit is none", async () => {
    for (const r of [new Response("no"), Response.json({}), Response.json({ combinedPhrases: "x" }), new Response("{}", { status: 500 })]) await expect(calls(r).it.hear(tone(1), "nl")).rejects.toBeInstanceOf(AzureFailed);
    await expect(calls(new Response("<html>", { headers: { "content-type": "text/html" } })).it.say("Hi", "en")).rejects.toThrow("no sound");
    const a = calls(new Response("", { status: 401 }), Response.json({ durationMilliseconds: 1000, combinedPhrases: [{ text: "Wat wacht er?" }] }));
    expect(await a.it.hear(tone(1), "nl")).toBe("Wat wacht er?");
    expect(a.t.forgotten).toBe(1);
    expect(seen.map((s) => [s.url, s.init.redirect])).toEqual(Array(2).fill([`${settings.endpoint}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`, "error"]));
    expect(JSON.parse(String((seen[1]!.init.body as FormData).get("definition")))).toMatchObject({ locales: ["nl-NL"] });
    const b = calls(new Response(new Uint8Array([1]), { headers: { "content-type": "audio/mpeg" } }));
    await b.it.say("Hoi", "nl");
    expect(seen[0]!.url).toBe(`${settings.endpoint}/tts/cognitiveservices/v1`);
    expect(new Headers(seen[0]!.init.headers).get("authorization")).toBe(`Bearer aad#${RESOURCE}#stand-in-token-0`);
  });
});

describe("read me what waits today", () => {
  const today = (c: TestCloud, l: string, key?: string) => c.req("GET", `${SPEECH_PATH}${key ? "/company" : ""}/today?lang=${l}`, { ...(key ? { key } : {}), headers: { "cf-connecting-ip": "203.0.113.50" } });
  it("the demo company's, by code: how many, each with its invoice, what is held, and that a voice signs nothing; sealed for the voice", async () => {
    const { c, az, seals } = on();
    for (const [l, start, end] of [["en", /^(?:One|Two|Three|\w+) invoices? waits? for your signature/, /Your voice can't/], ["nl", /factu\w+ wacht\w* op je handtekening/, /Met je stem kan dat niet/]] as const) {
      const r = await today(c, l), lines = r.json.lines as { text: string; item?: { id: string; cents: number } }[];
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(lines[0]!.text).toMatch(start); expect(lines.at(-1)!.text).toMatch(end);
      expect(lines.filter((x) => x.item).length).toBeGreaterThan(0);
      expect(r.json.text).not.toMatch(/\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,}/);
      expect(seals.holds(String(r.json.say), String(r.json.text), saidTo(new Headers({ "cf-connecting-ip": "203.0.113.50" }), null))).toBe(true);
      // The page counts the pieces as the server does: a line is a piece.
      expect(partsToSay(forTheEar(String(r.json.text)), SAID_MAX, PART_MAX).length).toBeGreaterThanOrEqual(lines.length);
    }
    expect(az.said).toEqual([]);
  });
  // A company with invoices as its copy holds them: what waits, one held, and one that was sent and got no answer.
  const bills = async (c: TestCloud, tenant: string, list: { id: string; vendor: string; status: string; total?: string; unsure?: boolean }[]) => {
    for (const [n, b] of list.entries()) {
      const pid = `P-${b.id}`, body = { id: b.id, vendor: b.vendor, invoice_no: `NO-${n}`, status: b.status, currency: "EUR", total: b.total ?? "10.00", due_date: "2099-01-02", proposal_id: b.unsure ? pid : null, findings: b.status === "blocked" ? [{ code: "duplicate", level: "block", detail: "" }] : [] };
      await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2099-01-02', 'EUR', ?, ?, ?, '2026-10-01T09:00:00Z', '2026-10-01T09:00:00Z', 1, ?, 'x')", [tenant, b.id, b.vendor, body.invoice_no, body.total, b.status, b.id, JSON.stringify(body)]);
      if (b.unsure) for (const [i, event] of ["proposal.created", "proposal.approved", "proposal.executing", "proposal.failed"].entries()) await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-11-01T10:00:00Z', 'system', ?, ?, '{}', '', '')", [tenant, 900_000 + n * 10 + i, event, pid]);
    }
  };
  it("a payment that was sent and got no answer may be paid already: said so, counted apart, and never called held or not paid", async () => {
    const { c } = on(), A = await c.tenant("alpha", { sandbox: true });
    await bills(c, A.id, [{ id: "AP-1", vendor: "Molen De Hoop", status: "waiting_cfo", unsure: true, total: "1250.00" }, { id: "AP-2", vendor: "Bergtex", status: "blocked" }]);
    for (const [l, maybe, one, held, wrong] of [
      ["en", "One payment may have been made already. Look at the bank first, and do not pay it again.", "Molen De Hoop, €1,250. It may have been paid already.", "One invoice is held. Nothing of that is paid.", /Two invoices are held/],
      ["nl", "Eén betaling kan al gedaan zijn. Kijk eerst bij de bank, en betaal hem niet nog een keer.", "Molen De Hoop, €1.250. Hij kan al betaald zijn.", "Eén factuur wordt vastgehouden. Daar wordt niets van betaald.", /Twee facturen worden/],
    ] as const) {
      const r = (await today(c, l, A.session)).json as unknown as { sign: number; held: number; unsure: number; text: string; lines: { text: string; item?: { id: string; state: string; why: string } }[] };
      expect([r.sign, r.held, r.unsure]).toEqual([0, 1, 1]);
      expect(r.text).not.toMatch(wrong);
      expect(r.lines.map((x) => x.text)).toEqual(expect.arrayContaining([maybe, one, held]));
      expect(r.lines.filter((x) => x.item).map((x) => [x.item!.id, x.item!.state])).toEqual([["AP-1", "unsure"], ["AP-2", "held"]]);
      expect(r.lines.find((x) => x.item?.id === "AP-1")!.item!.why).toMatch(l === "nl" ? /^Hij kan al betaald zijn.*bank.*niet nog een keer$/ : /^It may have been paid already.*bank.*do not pay it again$/);
    }
    // On the paper: a state of its own, and never "Paid: Nothing".
    const script = talkScript({ voice: true, model: null, lang: "en" });
    expect(script).toMatch(/unsure:\['triangle-alert',W\.unsure\]/); expect(script).toMatch(/i\.state==='unsure'\?\[W\.paid_so_far,W\.not_known\]/);
    // The same of an invoice an answer read (../cloud/src/ask/cards.ts): where its payment stands goes before its status.
    expect(invoiceRow({ id: "AP-1", status: "waiting_cfo", payment: "unfinished" })).toMatchObject({ payment: "unfinished" });
    const ofCard = new Function(`return ${/const ofCard=(\(r\)=>\(\{.*\}\));/.exec(script)![1]!}`)() as (r: object) => { state: string };
    expect(([["waiting_cfo"], ["waiting_cfo", "unfinished"], ["needs_review", "unfinished"], ["waiting_cfo", "signed"], ["waiting_cfo", "guard"], ["blocked"], ["paid"]] as const).map(([status, payment]) => ofCard({ status, payment, total: "1" }).state)).toEqual(["sign", "unsure", "unsure", "other", "held", "held", "paid"]);
    expect([TALK.en.unsure, TALK.en.not_known, TALK.nl.unsure, TALK.nl.not_known]).toEqual(["May be paid already", "Not known", "Misschien al betaald", "Niet bekend"]);
  });
  it("more invoices than it looks at: it says so, with the count that may be too low", async () => {
    const { c } = on(), A = await c.tenant("alpha", { sandbox: true });
    await bills(c, A.id, Array.from({ length: 1_001 }, (_x, i) => ({ id: `AP-${String(i).padStart(5, "0")}`, vendor: "Bergtex", status: "waiting_cfo" })));
    for (const [l, says] of [["en", / I looked at the first 1,000 invoices, so there may be more\.$/], ["nl", / Ik keek naar de eerste 1\.000 facturen, dus het kunnen er meer zijn\.$/]] as const) {
      const r = await today(c, l, A.session), lines = r.json.lines as { text: string }[];
      expect(r.json).toMatchObject({ sign: 1_000, more: true }); expect(lines[0]!.text).toMatch(says);
    }
  }, 60_000);
  it("a company's own door has that company's alone, and is shut without its session", async () => {
    const { c } = on(), A = await c.tenant("alpha", { sandbox: true });
    expect((await today(c, "en", A.session)).json).toMatchObject({ company: null, sign: 0, held: 0, lines: [{ text: "Nothing waits for your signature." }] });
    expect((await c.req("GET", `${SPEECH_PATH}/company/today`)).status).toBe(401);
  });
});
