// Talking with Ask Purser on the sandbox on Azure (31 Dec 2026; infra/azure/services/speech.md). Two doors with the same three routes:
// a visitor's, over the demo company, and a signed-in person's, over their own.
//   POST /v1/speech/hear?lang=   a WAV file of at most half a minute -> { text, order }: what was said, back to the person and to nobody else
//   POST /v1/speech/say          { text, seal, part } -> MP3: one piece of an answer Purser itself gave, and no other text
//   GET  /v1/speech/today?lang=  what waits, written by code, each line with its invoice, and its seal
//   the same under /v1/speech/company/, for a session of that company
//
//   nothing is kept     the sound lies in this process's memory for as long as the call takes; no file, no row and no line in the log
//                       has the sound, a word that was said or one that was read
//   it is not sent on   what was heard goes back to the screen. The person reads it, and asks it by hand (POST /v1/ask, as if typed)
//   it approves nothing no route here writes, proposes or pays. Words that sound like an order are called that, and the page stops there
//   the browser never meets Azure   through this server, so its policy stays as strict as it was, no script of Microsoft's is loaded, no
//                       token leaves the server, and every second and every letter is counted before it is paid for
import { z } from "zod";
import { AzureFailed } from "../../../src/azure/http.js";
import { cappedBytes, cappedText } from "../../../src/lib/cappedBody.js";
import { ROUTES } from "../../src/app.js";
import { bump, withinRate } from "../../src/auth.js";
import { langOf } from "../../src/ask/plain.js";
import { maskAccounts, QUESTION_MAX, tidy } from "../../src/ask/core.js";
import { saidTo } from "../../src/ask/limits.js";
import { DEMO_END, DEMO_NAME, DEMO_TENANT, ensureDemoCompany, GUEST_USER, isDemoTenant } from "../../src/guest/guest.js";
import { logEvent } from "../../src/log.js";
import { ownInvoicesRefusal } from "../../src/pilotAgreement.js";
import { companyClaudeOff } from "../../src/pilotReads.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { addressKey } from "../../src/try/start.js";
import { billedCharacters, HEAR_MICROS_A_SECOND, SAY_MICROS_A_CHARACTER, type SpeechCalls, type SpeechLang } from "./speechAzure.js";
import type { Seals } from "./speechSeal.js";
import { readToday } from "./speechToday.js";
import { heardIn, WAV_MAX } from "./speechWav.js";
import { forTheEar, PART_MAX, partsToSay, REST, SAID_MAX, spokenOrder } from "./speechWords.js";

type Route = (typeof ROUTES)[number];
type Ctx = Parameters<Route["run"]>[0];
export const SPEECH_PATH = "/v1/speech";
/** For one person: calls a minute of each kind (an answer is read out in pieces), seconds of speech and characters read out a day. */
export const EACH = { minute: { hear: 12, say: 60, today: 20 }, seconds: 600, characters: 20_000 } as const;
const DAY = 86_400;

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex" };
const json = (status: number, body: unknown, more: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, "content-type": "application/json; charset=utf-8", ...more } });
const NO = {
  here: [403, "this is pressed on Purser's own page"], person: [403, "this is for a person who is signed in"], guest: [403, "the demo company is read at the visitor's door"], real: [403, "speech is for made-up companies here"], ai_off: [403, "your company reads without AI, so no voice goes to Azure either"],
  form: [400, "send half a minute of sound at most: WAV, 16,000 samples a second, 16 bits, one channel"], short: [400, "that was too short to hear"], long: [413, "at most half a minute at a time"], silent: [422, "nothing was heard: is the microphone on?"],
  words: [400, "send { text, seal, part }"], seal: [403, "Purser reads out only an answer it gave itself, for a quarter of an hour"], part: [404, "there is no such piece"],
  minute: [429, "wait a minute and try again"], day: [429, "this was your share for today; you can still type and read"], money: [429, "today's budget for speech is used; you can still type and read"], away: [503, "speech does not answer now; you can still type and read"], nothing: [422, "no words were heard"],
} as const satisfies Record<string, readonly [number, string]>;
type No = keyof typeof NO;
const no = (why: No): Response => json(NO[why][0], { error: NO[why][1], code: why }, NO[why][0] === 429 ? { "retry-after": "60" } : {});

const Say = z.object({ text: z.string().min(1).max(8_000), seal: z.string().max(80), part: z.number().int().min(0).max(60) }).strict();
interface Who { key: string; tenantId: string | null; /** Whose seals this door takes and gives. */ whose: string }

/** Without `calls` there is no voice: then only what waits today is there, for the screen (./talk.ts) to show. */
export interface SpeechOptions { calls: SpeechCalls | null; seals: Seals | null; dayCents: number }

export function speechRoutes(o: SpeechOptions): Route[] {
  const dayOf = (now: Date) => Math.floor(now.getTime() / 1000 / DAY) * DAY, most = o.dayCents * 10_000;
  /** Counts before it is paid for; what does not fit is given back. Visitors together get half of the day, so a company is never left without. */
  const take = async (sql: Sql, w: Who, now: Date, what: "seconds" | "characters", n: number, micros: number): Promise<No | null> => {
    const day = dayOf(now), counts: [string, number, number, No][] = [[`speech-${what}:${w.key}`, n, EACH[what], "day"], ...(w.tenantId === null ? [["speech-micros-visitors", micros, most / 2, "money"] as [string, number, number, No]] : []), ["speech-micros", micros, most, "money"]];
    for (const [i, [bucket, amount, limit, why]] of counts.entries()) if ((await bump(sql, bucket, day, amount)) > limit) {
      for (const [b, a] of counts.slice(0, i + 1)) await bump(sql, b, day, -a);
      return why;
    }
    return null;
  };
  const lang = (c: Ctx): SpeechLang => (c.url.searchParams.get("lang") === "nl" ? "nl" : "en");
  const away = (what: string, e: unknown, now: Date): Response => {
    // Which kind, never a word: neither what was said nor what the service answered.
    logEvent("warn", "azure_speech_failed", { what, why: e instanceof AzureFailed ? e.message : "no answer" }, now);
    return no("away");
  };

  /** Who asks at this door, or why not. A program that names no page is not one of our visitors; another site's page is refused by the router. */
  const at = async (c: Ctx, own: boolean, what: keyof typeof EACH.minute): Promise<Who | No> => {
    const caller = c.caller;
    let who: Who;
    if (!own) {
      if (c.req.method !== "GET" && c.req.headers.get("origin") === null) return "here";
      who = { tenantId: null, whose: saidTo(c.req.headers, null), key: await addressKey(c.env.sql, c.req.headers.get("cf-connecting-ip") ?? "unknown", c.now) };
    } else {
      if (!caller || caller.kind !== "session" || !caller.user) return "person";
      if (caller.user === GUEST_USER || isDemoTenant(caller.tenantId)) return "guest";
      if (await companyClaudeOff(c.env.sql, caller.tenantId)) return "ai_off";
      // As with the model: of a company that is not one of the made-up ones no word goes there (../../src/pilotAgreement.ts).
      if (await ownInvoicesRefusal(c.env.sql, caller.tenantId, c.now)) return "real";
      who = { tenantId: caller.tenantId, whose: saidTo(c.req.headers, caller.tenantId), key: `${caller.tenantId}:${caller.user}` };
    }
    return (await withinRate(c.env.sql, `speech-minute-${what}:${who.key}`, c.now, { windowSec: 60, max: EACH.minute[what] })) ? who : "minute";
  };

  const hear = async (c: Ctx, w: Who): Promise<Response> => {
    if (!/^audio\/wav\b/i.test(c.req.headers.get("content-type") ?? "")) return no("form");
    const body = await cappedBytes(c.req, WAV_MAX);
    if (!body) return no("long");
    const h = heardIn(body);
    if (!h.ok) return no(h.why);
    const full = await take(c.env.sql, w, c.now, "seconds", Math.ceil(h.seconds), Math.ceil(h.seconds) * HEAR_MICROS_A_SECOND);
    if (full) return no(full);
    try {
      const text = tidy(await o.calls!.hear(h.wav, lang(c))).slice(0, QUESTION_MAX);
      return text ? json(200, { text, order: spokenOrder(text) }) : no("nothing");
    } catch (e) { return away("hear", e, c.now); }
  };
  const say = async (c: Ctx, w: Who): Promise<Response> => {
    const raw = await cappedText(c.req, 40_000);
    let sent: unknown = null;
    try { sent = raw === null ? null : JSON.parse(raw); } catch { /* said below */ }
    const p = Say.safeParse(sent);
    if (!p.success) return no("words");
    if (!o.seals!.holds(p.data.seal, p.data.text, w.whose)) return no("seal");
    // The voice of the words' own language, whatever the page is in.
    const l = langOf(p.data.text), piece = partsToSay(forTheEar(maskAccounts(p.data.text)), SAID_MAX, PART_MAX, REST[l])[p.data.part];
    if (!piece) return no("part");
    const n = billedCharacters(piece), full = await take(c.env.sql, w, c.now, "characters", n, n * SAY_MICROS_A_CHARACTER);
    if (full) return no(full);
    try { return new Response((await o.calls!.say(piece, l)) as Uint8Array<ArrayBuffer>, { status: 200, headers: { ...HEADERS, "content-type": "audio/mpeg" } }); } catch (e) { return away("say", e, c.now); }
  };
  const today = async (c: Ctx, w: Who): Promise<Response> => {
    if (w.tenantId === null && c.env.blobs) await ensureDemoCompany(c.env.sql, c.env.blobs, c.now);
    const l = lang(c), day = w.tenantId === null ? DEMO_END.slice(0, 10) : c.now.toISOString().slice(0, 10), t = await readToday(new TenantDb(c.env.sql, w.tenantId ?? DEMO_TENANT), l, day), text = t.lines.map((x) => x.text).join("\n");
    return json(200, { company: w.tenantId === null ? DEMO_NAME : null, ...t, text, say: (await o.seals?.seal(text, w.whose)) ?? null });
  };

  const door = (own: boolean): Route[] => {
    const base = own ? `${SPEECH_PATH}/company` : SPEECH_PATH, need = own ? "read" as const : "public" as const, whose = own ? "a signed-in person, for their own company" : "a visitor of Purser's own page, for the demo company";
    const with_ = (what: keyof typeof EACH.minute, f: (c: Ctx, w: Who) => Promise<Response>) => async (c: Ctx): Promise<Response> => { const w = await at(c, own, what); return typeof w === "string" ? no(w) : f(c, w); };
    return [
      ...(o.calls ? [{ method: "POST" as const, path: `${base}/hear`, need, run: with_("hear", hear), summary: `What was said, as text, for ${whose}: a WAV file of at most 30 seconds (audio/wav; 16,000 samples a second, 16 bits, one channel), ?lang=en or nl. Answers { text, order }: order is true for words that tell Purser to pay, sign or approve, which no voice can. The sound goes to Azure AI Speech in the region of the sandbox; nothing of it is kept. At most ${EACH.minute.hear} calls a minute and ${EACH.seconds} seconds a day for one person, and a most in money for all (429 { code }).` },
      { method: "POST" as const, path: `${base}/say`, need, run: with_("say", say), summary: `One piece of an answer out loud, for ${whose}: { text, seal, part }, where text and seal are those of an answer Purser gave (POST /v1/ask, or today) less than a quarter of an hour ago. Answers audio/mpeg. Any other text is refused (403 { code: seal }). At most ${EACH.characters} characters a day for one person.` }] : []),
      { method: "GET", path: `${base}/today`, need, run: with_("today", today), summary: `What waits today, to be read out, for ${whose}: { lines: [{ text, item? }], text, say }, written by Purser's code from the records, without a model. It signs and pays nothing.` },
    ];
  };
  return [...door(false), ...door(true)];
}

/** Adds them to the Worker's routes. Called once, before the first request. */
export function startSpeech(o: SpeechOptions): { stop(): Promise<void> } {
  if (ROUTES.some((r) => r.path.startsWith(`${SPEECH_PATH}/`))) throw new Error("speech has its routes already");
  const mine = speechRoutes(o);
  ROUTES.push(...mine);
  if (o.calls) logEvent("info", "azure_speech_on", {});
  return { stop: async () => { for (const r of mine) { const i = ROUTES.indexOf(r); if (i >= 0) ROUTES.splice(i, 1); } } };
}
