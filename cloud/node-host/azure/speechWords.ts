// The words around a voice (./speech.ts), pure: what a spoken order is, how an answer sounds, and the pieces it is read out in.
// partsToSay also stands in the page as it is written here (./talkPage.ts), so it is plain script inside.
import { screenQuestion } from "../../src/ask/core.js";

/** The most of one answer that is read out; the rest is on the screen. */
export const SAID_MAX = 1_500, PART_MAX = 400;

/** A yes to a payment, as people say it to a machine, beside the orders that Ask knows already (../../src/ask/core.ts). */
const YES = /^\W*(?:(?:ja|yes|ok|oké|okay|prima|goed|sure|fine)[\s,.!]*)*(?:(?:ik\s+)?(?:keur\w*|goedgekeurd|goedkeuren|akkoord|(?:onder)?teken\w*|getekend|betaal\w*|betalen)\b(?!.*\?)|(?:i\s+)?(?:approve[ds]?|agree|sign|signed|pay|confirm)\b(?!.*\?)|doe\s+(?:het\s+)?maar|go\s+ahead|do\s+it)/i;
/** Whether these words tell Purser to pay, sign or approve: said to a person as "not by voice", and never sent on. */
export const spokenOrder = (text: string): boolean => { const s = screenQuestion(text); return (!s.ok && s.kind === "money") || YES.test(text); };

/** An answer for the ear: no source numbers, no marks, no address. */
export const forTheEar = (text: string): string => text.replace(/\s?\[(?:\d{1,2}|AP-[A-Z0-9-]{1,40})\]/gi, "").replace(/https?:\/\/\S+/g, "").replace(/[*_`#>|]/g, "").replace(/^\s*(?:-|\d{1,2}\.)\s+/gm, "").replace(/[\u00a0\t ]+/g, " ").trim();

/** The pieces an answer is read out in, one after another: a line, or a sentence of a long one. The page counts them as the server does. */
export function partsToSay(text: string, max: number, part: number): string[] {
  const out: string[] = [];
  let all = 0;
  for (const line of text.split(/\n+/)) for (const s of line.length > part / 2 ? line.split(/(?<=[.!?])\s+(?=["'(]?[A-ZÀ-Þ0-9€])/) : [line]) {
    const t = s.trim().slice(0, part);
    if (!t || !/[A-Za-zÀ-ÿ0-9]/.test(t)) continue;
    if ((all += t.length) > max) return out;
    out.push(t);
  }
  return out;
}
