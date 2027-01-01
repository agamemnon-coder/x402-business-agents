// The screen where a person asks Purser, with a model of Azure's, with a voice, or with both (./parts.ts): GET /v1/azure/ask. For a
// visitor over the demo company; for somebody who is signed in in this tab over their own. It holds no data itself: its script asks
// POST /v1/ask or /v1/ask/company and the routes of ./speech.ts, each with its own rights and limits.
import { ROUTES } from "../../src/app.js";
import { randomToken } from "../../src/crypto.js";
import { talkHeaders, talkPage } from "./talkPage.js";

export interface TalkOptions { /** There is a voice (./speech.ts). */ voice: boolean; /** The model that answers, or null: code does. */ model: string | null }
export const TALK_PATH = "/v1/azure/ask";

export function startTalk(o: TalkOptions): { stop(): Promise<void> } {
  if (ROUTES.some((r) => r.path === TALK_PATH)) throw new Error("the screen to ask on is there already");
  const mine: (typeof ROUTES)[number] = { method: "GET", path: TALK_PATH, need: "public", summary: "Ask Purser on the sandbox on Microsoft Azure: type or, where speech is on, hold a button and talk; the answer in words and out loud. A page, in English and Dutch (?lang=nl). It reads only, and no voice approves.", run: async (c) => {
    const lang = c.url.searchParams.get("lang") === "nl" ? "nl" as const : "en" as const, nonce = randomToken(16);
    return new Response(talkPage({ ...o, lang, nonce }), { status: 200, headers: talkHeaders(nonce, lang, o.voice) });
  } };
  ROUTES.push(mine);
  return { stop: async () => { const i = ROUTES.indexOf(mine); if (i >= 0) ROUTES.splice(i, 1); } };
}
