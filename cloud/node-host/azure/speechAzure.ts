// Azure AI Speech, the two calls Purser makes of it (31 Dec 2026; infra/azure/services/speech.md): what somebody said, as text, and a
// text out loud. Microsoft's pages, read on 31 December 2026, under learn.microsoft.com/azure/ai-services/speech-service/:
//   fast-transcription-create   POST <resource>/speechtotext/transcriptions:transcribe?api-version=2025-10-15, multipart: audio, definition
//   rest-text-to-speech         SSML to /cognitiveservices/v1; with Entra the token is "aad#<resource id>#<token>"; an address of one's own begins with /tts
//   regions                     both are in Sweden Central
// and ai-foundry/responsible-ai/speech-service/: neither the sound nor the text is kept, for both of these; they stay in the resource's region.
//
// Settings: a token of the container's managed identity and no key. Off without them; half set, the server does not start.
import { z } from "zod";
import { fallbackRecorded, ownerSaidYes } from "../../../src/compliance/recordedServices.js";
import { AzureFailed, type TokenSource } from "../../../src/azure/http.js";
import { managedIdentity } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";

export interface SpeechSettings { endpoint: string; resource: string; identity: string; /** The most a day all of it may cost, in cents of a US dollar. */ dayCents: number }
export type SpeechLang = "en" | "nl";
const GUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const SETTINGS = {
  AZURE_SPEECH_ENDPOINT: ["endpoint", "the resource's own address: https://<name>.cognitiveservices.azure.com", /^https:\/\/[a-z0-9][a-z0-9-]{0,62}[a-z0-9]\.cognitiveservices\.azure\.com$/],
  AZURE_SPEECH_RESOURCE: ["resource", "the resource's id at Azure (/subscriptions/...)", new RegExp(`^/subscriptions/${GUID}/resourceGroups/[\\w.()-]{1,90}/providers/Microsoft\\.CognitiveServices/accounts/[\\w-]{2,64}$`, "i")],
  AZURE_SPEECH_IDENTITY: ["identity", "the client id of the server's managed identity", new RegExp(`^${GUID}$`, "i")],
  AZURE_SPEECH_DAY_CENTS: ["dayCents", "the most a day it may cost, in whole cents of a US dollar, from 10 to 1000", /^(?:[1-9]\d{1,2}|1000)$/],
} as const satisfies Record<string, readonly [keyof SpeechSettings, string, RegExp]>;

/** Null: this part is off. Half set, or wrong: every problem at once, by name and never by value. */
export function readSpeechSettings(env: Record<string, string | undefined>): SpeechSettings | null {
  const at = (n: string): string => env[n]?.trim() ?? "", problems: string[] = [], out: Record<string, string | number> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_SPEECH_") && at(n)).sort();
  if (!set.length) return null;
  for (const n of set) if (!Object.hasOwn(SETTINGS, n)) problems.push(`${n} is no setting of this server`);
  for (const [n, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(n)) problems.push(`${n} is not set, and another setting of Azure AI Speech is (${what})`);
    else if (!right.test(at(n))) problems.push(`${n} is not ${what}`);
    else out[key] = key === "dayCents" ? Number(at(n)) : at(n);
  }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as unknown as SpeechSettings;
}
/** Why it is not used although it is set, or null. A voice is a person's: it goes to nobody the register does not hold in full, and not before the owner said yes to this by itself. */
export const speechOff = (recorded = fallbackRecorded("microsoft-azure"), yes = ownerSaidYes("azure-speech")): string | null =>
  (!recorded ? "Microsoft's row in docs/compliance/third-parties.json is not recorded in full" : !yes ? "the owner has not said yes to a voice going there (src/compliance/recordedServices.ts)" : null);

const RESOURCE = "https://cognitiveservices.azure.com";
/** Made before the environment is emptied (../managedIdentity.ts). */
export const speechToken = (s: SpeechSettings): TokenSource => managedIdentity({ resource: RESOURCE, clientId: s.identity });

/** What each costs, in micro-dollars: 0.36 USD an hour of sound, 15 USD a million characters (prices.azure.com, Sweden Central, read on 31 December 2026; the dearest that applies). */
export const HEAR_MICROS_A_SECOND = 100, SAY_MICROS_A_CHARACTER = 15;
const VOICE = { en: ["en-GB", "en-GB-SoniaNeural"], nl: ["nl-NL", "nl-NL-FennaNeural"] } as const satisfies Record<SpeechLang, readonly [string, string]>;
/** Words of Purser's own that a general model hears as something else. */
const OUR_WORDS = ["Purser", "Face ID", "passkey", "btw", "IBAN"];
const HEAR_MS = 15_000, SAY_MS = 15_000, TEXT_MAX = 64 * 1024, SOUND_MAX = 4 * 1024 * 1024;
const Said = z.object({ combinedPhrases: z.array(z.object({ text: z.string() })).max(4) });

export interface SpeechCalls {
  /** What was said in this WAV file. */
  hear(wav: Uint8Array, lang: SpeechLang): Promise<string>;
  /** This text out loud, as MP3. */
  say(text: string, lang: SpeechLang): Promise<Uint8Array>;
}

// eslint-disable-next-line no-control-regex -- the three control characters that XML may have
const xml = (s: string): string => s.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, " ").replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** The text as the service takes it: words and nothing that is markup. */
export const ssmlOf = (text: string, lang: SpeechLang): string => `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${VOICE[lang][0]}"><voice name="${VOICE[lang][1]}">${xml(text)}</voice></speak>`;

/**
 * How many characters Azure bills for a text (text-to-speech#billable-characters, read on 31 December 2026): every code point in the
 * request but the <speak> and <voice> tags, a Chinese character twice. It does not say whether an escaped one (&#39;) is one or all five
 * of them, so the larger is counted.
 */
export const billedCharacters = (text: string): number => { const sent = xml(text); return [...sent].length + (sent.match(/\p{Script=Han}/gu)?.length ?? 0); };

export function speechCalls(o: { settings: SpeechSettings; token: TokenSource; fetch?: typeof fetch; hearMs?: number }): SpeechCalls {
  const go = o.fetch ?? ((u, i) => fetch(u, i));
  const read = async (res: Response, most: number): Promise<Uint8Array> => {
    const parts: Uint8Array[] = [];
    let size = 0;
    if (res.body) for await (const p of res.body as unknown as AsyncIterable<Uint8Array>) { if ((size += p.byteLength) > most) throw new AzureFailed("malformed", "its answer is too long", true); parts.push(p); }
    return new Uint8Array(Buffer.concat(parts));
  };
  const call = async (path: string, make: (token: string) => RequestInit, ms: number, most: number): Promise<{ type: string; body: Uint8Array }> => {
    for (let renewed = false; ;) {
      let token: string;
      try { token = await o.token.get(); } catch { throw new AzureFailed("unavailable", "no token for the service", false); }
      let res: Response, body: Uint8Array;
      try {
        res = await go(`${o.settings.endpoint}${path}`, { ...make(token), method: "POST", redirect: "error", signal: AbortSignal.timeout(ms) });
        body = await read(res, most);
      } catch (e) { if (e instanceof AzureFailed) throw e; throw new AzureFailed("unavailable", e instanceof Error && /Timeout|Abort/.test(e.name) ? "timed out" : "the connection failed", true); }
      if (res.ok) return { type: res.headers.get("content-type") ?? "", body };
      if (res.status === 401 && !renewed) { renewed = true; o.token.forget(); continue; }
      throw new AzureFailed("unavailable", `it answered ${res.status}`, false);
    }
  };
  return {
    hear: async (wav, lang) => {
      const { body } = await call("/speechtotext/transcriptions:transcribe?api-version=2025-10-15", (token) => {
        const f = new FormData();
        f.append("audio", new Blob([wav as Uint8Array<ArrayBuffer>], { type: "audio/wav" }), "question.wav");
        f.append("definition", JSON.stringify({ locales: [VOICE[lang][0]], phraseList: { phrases: OUR_WORDS } }));
        return { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, body: f };
      }, o.hearMs ?? HEAR_MS, TEXT_MAX);
      let json: unknown;
      try { json = JSON.parse(Buffer.from(body).toString("utf8")); } catch { throw new AzureFailed("malformed", "its answer is not JSON", true); }
      const p = Said.safeParse(json);
      if (!p.success) throw new AzureFailed("malformed", "its answer does not fit", true);
      return p.data.combinedPhrases.map((x) => x.text).join(" ");
    },
    say: async (text, lang) => {
      const { type, body } = await call("/tts/cognitiveservices/v1", (token) => ({ headers: { authorization: `Bearer aad#${o.settings.resource}#${token}`, "content-type": "application/ssml+xml", "x-microsoft-outputformat": "audio-24khz-48kbitrate-mono-mp3", "user-agent": "purser" }, body: ssmlOf(text, lang) }), SAY_MS, SOUND_MAX);
      if (!/^audio\//.test(type) || !body.byteLength) throw new AzureFailed("malformed", "its answer is no sound", true);
      return body;
    },
  };
}
