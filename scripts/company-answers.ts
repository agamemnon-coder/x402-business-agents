// npm run company:answers: what the Support agent may answer from beside Ask Purser's own pack (cloud/src/ask/pack.gen.ts):
// the site's answer pages in both languages, the pilot's pages and the Dutch privacy summary. Made from those pages into
// docs/evidence/company-answers.json and never typed; test/company-support.test.ts makes it again and compares.
import { readFileSync, writeFileSync } from "node:fs";
import { chunksOf } from "../src/ask/pack.js";
import { SUPPORT_PACK, type SupportPage } from "../src/company/support.js";
import { ANSWERS, answerDoc, answerPath, parseAnswer } from "../src/redesign/answers.js";
import { DUTCH_SUMMARY } from "../src/redesign/privacy.js";

const SITE = "https://purseragent.com";
/** Pages for people who run a pilot. What is only for whoever builds Purser stays out. */
const PILOT_PAGES = [["docs/pilot/sandbox.md", "The pilot sandbox"], ["docs/pilot/guide.md", "Your pilot guide"]] as const;

export function supportPages(): SupportPage[] {
  const read = (p: string) => readFileSync(p, "utf8").replaceAll("\r\n", "\n"), out: Omit<SupportPage, "id">[] = [];
  for (const { slug } of ANSWERS) { const a = parseAnswer(read(answerDoc(slug))); out.push({ doc: answerDoc(slug), title: a.question, url: `${SITE}${answerPath(slug)}`, text: a.short, lang: a.lang, whole: true }); }
  for (const l of DUTCH_SUMMARY) out.push({ doc: "src/redesign/privacy.ts", title: `Privacy: ${l.split(/[:?]/)[0]!}`, url: `${SITE}/privacy`, text: l, lang: "nl", whole: true });
  for (const [path, label] of PILOT_PAGES) for (const c of chunksOf(path, read(path), label, 12)) if (!/Not built yet/.test(c.title)) out.push({ ...c, lang: "en" });
  return out.map((p, i) => ({ id: 10_001 + i, ...p }));
}
export const supportText = (): string => `${JSON.stringify({ format: "purser-company-answers/v1", note: "Made by npm run company:answers from the pages it names. Never edit it: change the page.", pages: supportPages() }, null, 1)}\n`;

if (process.argv[1]?.endsWith("company-answers.ts")) { writeFileSync(SUPPORT_PACK, supportText()); console.log(`${SUPPORT_PACK} written.`); }
