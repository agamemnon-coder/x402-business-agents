// Azure AI Content Safety, Prompt Shields for documents, as one more opinion on an invoice's words (../../../src/ap/textOpinion.ts):
// does this text try to steer the software that reads it? infra/azure/services/shield.md says what it does and does not do.
//   POST https://<resource>.cognitiveservices.azure.com/contentsafety/text:shieldPrompt?api-version=2024-09-01
//   { "documents": ["<text>"] }  ->  { "documentsAnalysis": [{ "attackDetected": false }] }
// What leaves is the invoice's text and nothing else: no file, no name of a company, no number of Purser's own. Every question
// goes over the container's managed identity; the resource takes no key. No answer, a wrong one, or one that is late is
// thrown, and the invoice then waits for a person. Off without its settings; with half of them the server does not start.
//
// Limits (learn.microsoft.com/azure/ai-services/content-safety/language-support, "Service limits", read 29 Dec 2026): five
// documents a request, together 10,000 characters. So one part a request, each beginning some way back in the one before it:
// a sentence that lies across a cut is whole in one of the two.
import { z } from "zod";
import { TEXT_MAX } from "../../../src/ap/textBounds.js";
import { NoTextOpinion, type TextAnswer, type TextOpinion } from "../../../src/ap/textOpinion.js";
import { fallbackRecorded } from "../../../src/compliance/recordedServices.js";
import { logEvent } from "../../src/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";

export interface ShieldSettings { endpoint: string; identity: string }

const SETTINGS = {
  AZURE_SHIELD_ENDPOINT: ["endpoint", "the resource's own address: https://<name>.cognitiveservices.azure.com", /^https:\/\/[a-z0-9][a-z0-9-]{0,62}[a-z0-9]\.cognitiveservices\.azure\.com$/],
  AZURE_SHIELD_IDENTITY: ["identity", "the client id of the server's managed identity", /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i],
} as const satisfies Record<string, readonly [keyof ShieldSettings, string, RegExp]>;

/**
 * Null: this part is off. Half set, or wrong: a SettingsRefusedHere with every problem at once, by name and never by value.
 * `recorded`: whether the register of third parties holds Microsoft's row for it in full. Until it does the server does not
 * start with it: quietly off, somebody would think every invoice had this second look.
 */
export function readShieldSettings(env: Record<string, string | undefined>, recorded = fallbackRecorded("azure-content-safety")): ShieldSettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Partial<ShieldSettings> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_SHIELD_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!Object.hasOwn(SETTINGS, name)) problems.push(`${name} is no setting of this server`);
  for (const [name, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another setting of Azure AI Content Safety is (${what})`);
    else if (!right.test(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (!recorded) problems.push("Azure AI Content Safety is not recorded in full in docs/compliance/third-parties.json (azure-content-safety), so no invoice's text may go there");
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as ShieldSettings;
}

/** What the token is made out to. */
const RESOURCE = "https://cognitiveservices.azure.com";
/** Made before the environment is emptied (../managedIdentity.ts). */
export const shieldToken = (s: ShieldSettings, env?: Record<string, string | undefined>): TokenSource =>
  managedIdentity({ resource: RESOURCE, clientId: s.identity, ...(env ? { env } : {}) });

/** The most of one request, and how far a part begins back in the one before. */
export const PART = 10_000, BACK = 1_000;
/** No invoice the checks read is longer (../../../src/ap/textBounds.ts), so none needs more parts. */
const PARTS_MAX = Math.ceil(TEXT_MAX / (PART - BACK)) + 1;
/** For all the parts of one invoice together: its company's other work waits this long at most. */
export const ANSWER_MS = 20_000;
const BUSY_WAIT_MS = 1_000, ANSWER_MAX = 64 * 1024;

export interface Part { from: number; to: number }
/** The text in parts, by their places in it. None begins or ends inside a pair of code units that make one character. */
export function partsOf(text: string): Part[] {
  const split = (at: number): boolean => at > 0 && at < text.length && /[\uD800-\uDBFF]/.test(text[at - 1]!) && /[\uDC00-\uDFFF]/.test(text[at]!);
  const parts: Part[] = [];
  for (let from = 0; from < text.length;) {
    let to = Math.min(from + PART, text.length);
    if (split(to)) to--;
    parts.push({ from, to });
    if (to === text.length) break;
    from = to - BACK;
    if (split(from)) from--;
  }
  return parts;
}

/** Exactly one document was sent. */
const Answer = z.object({ documentsAnalysis: z.array(z.object({ attackDetected: z.boolean() })).length(1) });

async function textOf(res: Response): Promise<string> {
  const reader = res.body?.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  for (let r = await reader?.read(); r && !r.done; r = await reader!.read()) {
    parts.push(r.value);
    if ((size += r.value.byteLength) > ANSWER_MAX) { await reader!.cancel().catch(() => undefined); throw new NoTextOpinion("unreadable"); }
  }
  return Buffer.concat(parts).toString("utf8");
}

export interface ShieldOptions {
  settings: ShieldSettings;
  token: TokenSource;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function promptShield(o: ShieldOptions): TextOpinion {
  const now = o.now ?? Date.now, fetchFn = o.fetch ?? ((u: string, i: RequestInit) => fetch(u, i)), sleep = o.sleep ?? ((ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); }));
  const url = `${o.settings.endpoint}/contentsafety/text:shieldPrompt?api-version=2024-09-01`;

  /** One part: whether an attack was found in it. Throws a NoTextOpinion for anything that is no plain answer. */
  const askPart = async (text: string, until: number): Promise<boolean> => {
    for (let renewed = false, waited = false; ;) {
      const token = await o.token.get(), left = until - now();
      if (left <= 0) throw new NoTextOpinion("late");
      let res: Response, body: string;
      try {
        res = await fetchFn(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(left), headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ documents: [text] }) });
        body = await textOf(res);
      } catch (e) {
        if (e instanceof NoTextOpinion) throw e;
        throw new NoTextOpinion(e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "late" : "no_answer");
      }
      if (res.status === 200) {
        let json: unknown;
        try { json = JSON.parse(body); } catch { throw new NoTextOpinion("unreadable"); }
        const a = Answer.safeParse(json);
        if (!a.success) throw new NoTextOpinion("unreadable");
        return a.data.documentsAnalysis[0]!.attackDetected;
      }
      // A role given a moment ago can still be refused with the token at hand: once more with a new one.
      if (res.status === 401 && !renewed) { renewed = true; o.token.forget(); continue; }
      if (res.status === 429 || res.status === 503) {
        const asked = Number(res.headers.get("retry-after")), wait = asked > 0 ? asked * 1000 : BUSY_WAIT_MS;
        if (waited || now() + wait >= until) throw new NoTextOpinion("busy");
        waited = true;
        await sleep(wait);
        continue;
      }
      throw new NoTextOpinion(res.status >= 500 || res.status === 408 ? "no_answer" : "refused");
    }
  };

  return {
    name: "Azure AI Content Safety",
    ask: async (text): Promise<TextAnswer> => {
      const parts = partsOf(text), until = now() + ANSWER_MS;
      let chars = 0;
      try {
        if (parts.length > PARTS_MAX) throw new NoTextOpinion("partial");
        for (const { from, to } of parts) {
          // Where a part would begin past the one before it, nothing after that counts as seen.
          if (from > chars) break;
          if (await askPart(text.slice(from, to), until)) return { attack: true, chars: to };
          chars = to;
        }
        return { attack: false, chars };
      } catch (e) {
        const why = e instanceof NoTextOpinion ? e.why : "no_answer";
        // Which, never what: no word of the invoice and none of the service's.
        logEvent("warn", "azure_shield_no_answer", { why, parts: parts.length, seen: chars });
        throw e instanceof NoTextOpinion ? e : new NoTextOpinion("no_answer");
      }
    },
  };
}
