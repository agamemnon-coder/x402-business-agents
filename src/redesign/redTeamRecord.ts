// The one count of attacks the public pages state (21 Dec 2026, the owner: one number, everywhere): the newest full
// re-run of the red team (docs/redteam/rerun-<day>.json, `npm run redteam -- --no-model --out ...`), found by its own
// time. The number, the day and each attack's name are read from that record, never typed. The zero-trust harness
// (docs/zero-trust/report.json) is another test with another count; a page that shows it names it as such.
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { altaWords } from "../ui/formerly.js";
import { ATTACK_WORDS, attackMark } from "./attackWords.js";

const DIR = "docs/redteam";
const at = (p: string) => new URL(`../../${p}`, import.meta.url);

const Rerun = z.object({
  ran_at: z.string().datetime(), attempts: z.number().int().positive(), blocked: z.number().int(), caught_after: z.number().int(),
  inconclusive: z.number().int(), not_blocked: z.number().int(), model: z.string().nullable(),
  results: z.array(z.object({ id: z.string(), title: z.string(), blocked: z.boolean(), defence: z.string().min(1), caught: z.string().optional() }).passthrough()).min(1),
}).passthrough();

export interface RedTeamRun { file: string; page: string; day: string; ranAt: string; run: number; stopped: number; all: boolean; attacks: { id: string; name: string; /** What stopped it, in one plain sentence (./attackWords.ts). */ why: string }[]; /** The attack a reader meets first, by its place in the list: an invoice with a changed account number. */ first: number }

/** The attack Home opens on. */
const FIRST_ATTACK = "doc-iban-swap";
/** What stopped an attack, in plain words written from this very defence; without them, the first statement of the record's own, whole. The rest stands in the full record. */
export const stoppedBy = (id: string, defence: string): string => {
  const plain = Object.hasOwn(ATTACK_WORDS, id) ? ATTACK_WORDS[id] : undefined;
  return plain && plain[0] === attackMark(defence) ? plain[1] : altaWords(defence.split(";")[0]!.trim().replace(/[.\s]+$/, ""));
};

/** An attack's name as a reader needs it: the record's title without its own bookkeeping (which day, which document, which night test). */
export const attackName = (title: string): string => {
  const t = title.replace(/^Try: /, "").replace(/ \([^()]*\b\d{1,2} (?:Oct|Nov|Dec)\b[^()]*\)$/, "").replace(/[.\s]+$/, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** The file of the newest re-run, by the time in the record itself. */
export function newestRerun(dir = DIR): string {
  const files = readdirSync(at(dir)).filter((f) => /^rerun-\d{4}-\d{2}-\d{2}[a-z]?\.json$/.test(f)).map((f) => `${dir}/${f}`);
  const newest = files.map((file) => ({ file, ran: String((JSON.parse(readFileSync(at(file), "utf8")) as { ran_at?: string }).ran_at ?? "") })).sort((a, b) => a.ran.localeCompare(b.ran)).at(-1);
  if (!newest) throw new Error(`${dir}: no red team re-run`);
  return newest.file;
}

/** The record, checked: its totals must be the sum of its own rows, or the build fails rather than the page. */
export function redTeamRun(file = newestRerun()): RedTeamRun {
  const r = Rerun.parse(JSON.parse(readFileSync(at(file), "utf8")));
  const stopped = r.results.filter((x) => x.blocked && x.caught !== "after").length;
  if (r.results.length !== r.attempts || stopped !== r.blocked - r.caught_after) throw new Error(`${file}: its attacks do not add up to its totals`);
  return {
    file, page: file.replace(/\.json$/, ".md"), run: r.attempts, stopped, all: stopped === r.attempts, ranAt: r.ran_at,
    day: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(r.ran_at)),
    attacks: r.results.map((x) => ({ id: x.id, name: attackName(x.title), why: stoppedBy(x.id, x.defence) })), first: Math.max(0, r.results.findIndex((x) => x.id === FIRST_ATTACK)),
  };
}
