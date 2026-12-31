// Azure AI Speech, played, in the shapes of Microsoft's documentation (read 31 December 2026). And sound made here: a tone, no voice.
import type { SpeechCalls } from "../../cloud/node-host/azure/speechAzure.js";
import { RATE, wavOf } from "../../cloud/node-host/azure/speechWav.js";
export const tone = (seconds: number, loud = 6_000): Uint8Array => { const s = new Int16Array(Math.round(seconds * RATE)); for (let i = 0; i < s.length; i++) s[i] = Math.round(loud * Math.sin(i / 8)); return wavOf(new Uint8Array(s.buffer)); };
export interface PlayedSpeech extends SpeechCalls { heard: { bytes: number; lang: string }[]; said: { text: string; lang: string }[]; words: string; fails: boolean }
export function playedSpeech(words = "What waits for me?"): PlayedSpeech {
  const p: PlayedSpeech = {
    heard: [], said: [], words, fails: false,
    hear: async (wav, lang) => { p.heard.push({ bytes: wav.byteLength, lang }); if (p.fails) throw new Error("away: a word that was said"); return p.words; },
    say: async (text, lang) => { p.said.push({ text, lang }); if (p.fails) throw new Error("away"); return new Uint8Array([0xff, 0xfb, 1, 2]); },
  };
  return p;
}
