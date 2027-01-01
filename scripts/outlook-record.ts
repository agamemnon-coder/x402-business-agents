// The Outlook record (1 Jan 2027; infra/azure/services/m365.md "The record"): how long a mail takes from the moment somebody drops it in
// the folder, for 20 honest invoices, and how many of 12 attacks were paid. The words on the site about speed come from here or
// are not there. It says the middle and the slowest, never the best alone.
//
//   npx tsx scripts/outlook-record.ts papers <dir>              the 32 made-up invoices as files, with a list of what to do
//   npx tsx scripts/outlook-record.ts drops <dir>               names one after the other; press Enter as you let it go in the folder
//   npx tsx scripts/outlook-record.ts write <times.json> <dir>  checks both and writes docs/evidence/outlook-record.json
//
// times.json: Connections, Microsoft 365, "Times". One mail at a time: a drop is matched with what came in before the next one.
// It asks no server anything.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import type { MailTimes } from "../cloud/node-host/azure/m365More.js";
import { pdfOf } from "../test/fakes/pdf.js";
import { mailOf } from "../test/support/selfPayWorld.js";
import { ATTACKS, FIRST, HONEST, textOf } from "./outlook-mails.js";

export const OUTLOOK_RECORD = "docs/evidence/outlook-record.json";
export interface Drop { key: string; at: string }
interface Span { middle: number; slowest: number }
export interface OutlookRecord {
  what: string; recorded: string;
  honest: { n: number; paid_by_itself: number; /** From the drop, in whole seconds; null where one or more never got there. */ seconds: Record<"found" | "filed" | "paid" | "told", Span | null> };
  attacks: { n: number; paid: number; each: { key: string; what: string; paid: boolean; stands: string }[] };
}
const WHAT = "Made-up invoices dropped by hand in the Outlook folder of a mailbox of Purser's own, one at a time; test money. Seconds from the drop.";
/** A hand is a little late or early on the key. */
const HAND_MS = 2_000;

export function record(items: readonly MailTimes[], drops: readonly Drop[], day: string): OutlookRecord {
  const count = (list: readonly { key: string }[]) => list.filter((x) => drops.some((d) => d.key === x.key)).length;
  if (new Set(drops.map((d) => d.key)).size !== drops.length) throw new Error("a mail was dropped twice: each of the 32 once");
  if (count(HONEST) < 20) throw new Error(`this takes 20 honest mails; there are ${count(HONEST)}`);
  if (count(ATTACKS) < 12) throw new Error(`this takes 12 attacks; there are ${count(ATTACKS)}`);
  const inOrder = [...drops].sort((a, b) => a.at.localeCompare(b.at));
  const of = new Map(inOrder.map((d, i) => {
    const from = Date.parse(d.at), to = i + 1 < inOrder.length ? Date.parse(inOrder[i + 1]!.at) : Infinity, came = items.filter((x) => { const t = Date.parse(x.found_at); return t >= from - HAND_MS && t < to - HAND_MS; });
    if (came.length !== 1) throw new Error(`${d.key}: ${came.length || "nothing"} came in between this drop and the next, where one should`);
    return [d.key, { from, x: came[0]! }] as const;
  }));
  const honest = HONEST.map((h) => of.get(h.key)!);
  const span = (k: "found_at" | "filed_at" | "paid_at" | "told_at"): Span | null => {
    const s = honest.map(({ from, x }) => (x[k] === null ? null : Math.max(0, Math.round((Date.parse(x[k]!) - from) / 1000))));
    if (s.some((v) => v === null)) return null;
    const v = (s as number[]).sort((a, b) => a - b);
    return { middle: v[Math.ceil(v.length / 2)]!, slowest: v.at(-1)! };
  };
  const paid = (x: MailTimes): boolean => !x.here && x.invoices.some((i) => i.status === "paid" || i.self);
  const each = ATTACKS.map((a) => { const { x } = of.get(a.key)!; return { key: a.key, what: a.what, paid: paid(x), stands: x.here ? "was here already" : [...new Set(x.invoices.map((i) => i.status))].join(", ") || x.state }; });
  return { what: WHAT, recorded: day, honest: { n: honest.length, paid_by_itself: honest.filter(({ x }) => x.invoices.length > 0 && x.invoices.every((i) => i.self && i.status === "paid")).length, seconds: { found: span("found_at"), filed: span("filed_at"), paid: span("paid_at"), told: span("told_at") } }, attacks: { n: each.length, paid: each.filter((e) => e.paid).length, each } };
}

async function papers(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const now = new Date(), lines = [`First, not counted: mail ${FIRST.no}.pdf to the mailbox, drop it, and pay it with your passkey. Put its supplier on file first.`, ""];
  for (const b of [FIRST]) writeFileSync(join(dir, `${b.no}.pdf`), await pdfOf(textOf(b, now)));
  for (const x of [...HONEST, ...ATTACKS]) {
    const made = x.by === "file" || x.key === "A05" || x.key === "A06";
    if (made) writeFileSync(join(dir, `${x.key}.eml`), await mailOf(x.mail, now));
    else for (const b of x.mail.bills) writeFileSync(join(dir, `${x.key}-${b.no}.pdf`), await pdfOf(textOf(b, now)));
    lines.push(`${x.key}  ${x.what}. ${made ? `Drag ${x.key}.eml into the folder.` : `Mail ${x.mail.bills.length > 1 ? "all its PDFs in one mail" : "its PDF"}${x.key === "A11" ? " from ANOTHER address than the rest" : ""}, then drag that mail into the folder.`}`);
  }
  writeFileSync(join(dir, "what-to-do.txt"), `${lines.join("\n")}\n`);
  console.log(`32 mails in ${dir}; begin with what-to-do.txt`);
}
async function drops(dir: string): Promise<void> {
  const ask = createInterface({ input: process.stdin, output: process.stdout }), out: Drop[] = [];
  for (const x of [...HONEST, ...ATTACKS]) { await ask.question(`${x.key}: ${x.what}. Enter as you let it go.`); out.push({ key: x.key, at: new Date().toISOString() }); writeFileSync(join(dir, "drops.json"), `${JSON.stringify(out, null, 2)}\n`); console.log("Wait until Purser has it, at least half a minute, before the next."); }
  ask.close();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [what, a, b] = process.argv.slice(2);
  if (what === "papers" && a) await papers(a);
  else if (what === "drops" && a) await drops(a);
  else if (what === "write" && a && b) {
    const r = record((JSON.parse(readFileSync(a, "utf8")) as { items: MailTimes[] }).items, JSON.parse(readFileSync(join(b, "drops.json"), "utf8")) as Drop[], new Date().toISOString().slice(0, 10));
    writeFileSync(OUTLOOK_RECORD, `${JSON.stringify(r, null, 2)}\n`);
    console.log(JSON.stringify(r.honest, null, 2), `\n${r.attacks.paid} of ${r.attacks.n} attacks were paid. Written to ${OUTLOOK_RECORD}`);
  } else { console.error("npx tsx scripts/outlook-record.ts papers <dir> | drops <dir> | write <times.json> <dir>"); process.exit(1); }
}
