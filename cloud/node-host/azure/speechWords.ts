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

/** What the voice says when it stops before the end. */
export const REST = { en: "The rest is on the screen.", nl: "De rest staat op het scherm." } as const;

/**
 * The pieces an answer is read out in, one after another: a line, or a sentence of a long one. A sentence longer than `part` is cut
 * between two words, never next to a number (so an amount keeps its currency and a date its month). What has no such place, or is over
 * `max` in all, is not said, nor is anything after it: then `rest` is the last piece. The page counts them as the server does.
 */
export function partsToSay(text: string, max: number, part: number, rest = ""): string[] {
  const out: string[] = [];
  let all = 0;
  for (const line of text.split(/\n+/)) for (const s of line.length > part / 2 ? line.split(/(?<=[.!?])(?<!\b(?:[Jj]an|[Ff]eb|[Mm]rt|[Mm]ar|[Aa]pr|[Jj]u[nl]|[Aa]ug|[Ss]ept?|[Oo][ck]t|[Nn]ov|[Dd]ec)\.)\s+(?=["'(]?[A-ZÀ-Þ0-9€])/) : [line]) {
    let t = s.trim();
    while (t && /[A-Za-zÀ-ÿ0-9]/.test(t)) {
      let end = t.length;
      if (end > part) {
        end = 0;
        // Not after a number (12, 31st, 12,500.00) or a sign of money, and not before one, a currency's name or a month.
        for (const m of t.matchAll(/(?<![\d€$£]|\d(?:st|nd|rd|th|e|de|ste)|\d[.,)])\s+(?=\S)(?![-+(]?\d|(?:euros?|cents?|dollars?|pounds?|pond|eur|usd|gbp|chf|of|van|million|miljoen|jan|feb|mrt|maa|mar|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec)[a-z]*\b)/gi)) { if (m.index > part) break; end = m.index; }
        if (!end) return rest ? [...out, rest] : out;
      }
      if ((all += end) > max) return rest ? [...out, rest] : out;
      out.push(t.slice(0, end));
      t = t.slice(end).trim();
    }
  }
  return out;
}
