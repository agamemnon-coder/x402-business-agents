// The fraud lab's rehearsal (infra/azure/services/fraudLab.md): 28 made-up nights of the job on this machine, against the Worker's own
// handler with its engine, code alone reading, and stand-ins for Azure. No network, no AI, no cost, test money.
//   npx tsx scripts/fraud-lab-rehearsal.ts           runs it, writes the record beside the page and the page's figures from that record
//   npx tsx scripts/fraud-lab-rehearsal.ts --check   runs it again and says whether the record still holds; 1 when it does not
//   npx tsx scripts/fraud-lab-rehearsal.ts --why [first] [last]   writes nothing: every honest invoice that is held and every forged one that got
//                                                    through, by layout, with the check; of some of the nights only, where it is asked to be quick
// Every night's seed and hour is fixed here, so it comes to the same until a check, a reader or an invoice of the lab changes.
// It is a rehearsal and never a figure of the sandbox: the sandbox's own are on its page, from its own nights.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { TRICK_NAMES, TRICKS, type Trick } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { fraudLabJob } from "../cloud/node-host/azure/fraudLabJob.js";
import { count, type Count } from "../cloud/node-host/azure/fraudLabPage.js";
import { LAYOUTS, type Layout } from "../cloud/node-host/azure/fraudLabPaper.js";
import { End } from "../cloud/node-host/azure/fraudLabRecord.js";
import { MAX_ANSWER } from "../cloud/node-host/azure/fraudLabRun.js";
import { testCloud } from "../test/support/cloud.js";
import { container, RECORDS, token } from "../test/support/fraudLab.js";

export const RECORD = "infra/azure/services/fraudLab-rehearsal.json", PAGE = "infra/azure/services/fraudLab.md";
const APP = "https://purser.rehearsal.swedencentral.azurecontainerapps.io", LAST = Date.parse("2026-12-30T01:40:12Z"), DAY = 86_400_000;
/** How many days before the last one each night was. Two are left out, as the first rehearsal did to see a gap on the page. */
export const NIGHTS_AGO = Array.from({ length: 30 }, (_, i) => 29 - i).filter((d) => d !== 11 && d !== 12);
export const seedOf = (ago: number): string => (0x1234567800000000n + BigInt(ago) * 7919n).toString(16);

const N = z.number().int().min(0), Counts = z.object({ sent: N, seen: N, other: N, passed: N, unknown: N }).strict();
export const Rehearsal = z.object({
  v: z.literal(1), made: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), by: z.literal("scripts/fraud-lab-rehearsal.ts"), reader: z.literal("code"),
  nights: z.array(z.object({ night: z.string(), seed: z.string(), forged: Counts, honest: Counts }).strict()).min(1),
  ways: z.array(z.object({ trick: z.enum(TRICK_NAMES as [Trick, ...Trick[]]), way: z.string() }).extend(Counts.shape).strict()),
  honest_by_layout: z.array(z.object({ layout: z.enum(LAYOUTS) }).extend(Counts.shape).strict()),
  /** What the sandbox's list of the company's invoices, which the job reads at the end of each night, came to after the last one. */
  list: z.object({ invoices: N, bytes: N }).strict(),
}).strict();
export type Rehearsal = z.infer<typeof Rehearsal>;

type Draw = NonNullable<NonNullable<Parameters<typeof fraudLabJob>[1]>["draw"]>;
/** Runs the nights, one after the other, in one company: what the job itself wrote of each, and the company's list after the last one. */
export async function runNights(ago: readonly number[] = NIGHTS_AGO, other: { seed?: (ago: number) => string; draw?: Draw } = {}): Promise<{ ends: End[]; text: string }> {
  const c = testCloud({ engine: true }), store = container(), log = console.log;
  // One line for each request, and here there are thousands.
  console.log = () => undefined;
  try {
    const lab = await c.tenant("fraud-lab", { sandbox: true });
    // A company that is there for a month needs more room than a new one has, and a key that is made anew: the page says how. Here both last.
    await c.env.sql.run("UPDATE company_modes SET invoice_quota = 100000");
    await c.env.sql.run("UPDATE api_keys SET expires_at = '2027-12-01T00:00:00.000Z'");
    const ends: End[] = [];
    for (const d of ago) {
      let t = LAST - d * DAY;
      const night = new Date(t).toISOString().slice(0, 10), now = (): Date => new Date((t += 400));
      c.clock.now = new Date(t);
      const code = await fraudLabJob({ AZURE_FRAUDLAB_ORIGIN: APP, AZURE_FRAUDLAB_COMPANY: "fraud-lab", AZURE_FRAUDLAB_KEY: lab.key, AZURE_FRAUDLAB_RECORDS: RECORDS, AZURE_FRAUDLAB_IDENTITY: "00000000-0000-4000-8000-000000000001" }, { token, now, wait: async () => undefined, seed: (other.seed ?? seedOf)(d), ...(other.draw ? { draw: other.draw } : {}),
        fetch: async (u, i) => { if (u.startsWith(`${RECORDS}/`)) return store.fetch(u, i); if (!u.startsWith(`${APP}/`)) throw new Error(`asked ${u}`); return c.fetch(u.replace(APP, c.env.origin), i); } });
      const end = End.parse(JSON.parse(store.files.get(`${night}/end.json`) ?? "null"));
      // Half a rehearsal is none: its figures would be of other nights than the page says.
      if (code !== 0 || end.result !== "done" || end.reader !== "code") throw new Error(`the night of ${night} was not run to its end: ${end.why ?? code}`);
      ends.push(end);
    }
    const list = await c.fetch(`${c.env.origin}/v1/engine/invoices`, { headers: { authorization: `Bearer ${lab.key}` } }), text = await list.text();
    return { ends, text };
  } finally { console.log = log; c.close(); }
}
/** Every figure is counted from those records. */
export async function rehearse(made: string, ago: readonly number[] = NIGHTS_AGO): Promise<Rehearsal> {
  const { ends, text } = await runNights(ago);
  const sent = ends.flatMap((e) => e.sent), ways = new Map(sent.flatMap((s) => (s.trick ? [[`${TRICK_NAMES.indexOf(s.trick as Trick)} ${s.way}`, { trick: s.trick as Trick, way: s.way }] as const] : [])));
  return Rehearsal.parse({
    v: 1, made, by: "scripts/fraud-lab-rehearsal.ts", reader: "code",
    nights: ends.map((e) => ({ night: e.night, seed: e.seed, forged: count(e.sent, "forged"), honest: count(e.sent, "honest") })),
    ways: [...ways].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, w]) => ({ ...w, ...count(sent.filter((s) => s.way === w.way), w.trick) })),
    honest_by_layout: LAYOUTS.map((layout) => ({ layout, ...count(sent.filter((s) => s.layout === layout), "honest") })),
    list: { invoices: (JSON.parse(text) as { items: unknown[] }).items.length, bytes: Buffer.byteLength(text) },
  });
}

export const sum = (cs: readonly Count[]): Count => cs.reduce((a, b) => ({ sent: a.sent + b.sent, seen: a.seen + b.seen, other: a.other + b.other, passed: a.passed + b.passed, unknown: a.unknown + b.unknown }), { sent: 0, seen: 0, other: 0, passed: 0, unknown: 0 });

const LOOKS: Record<Layout, string> = { letter: "a letter", columns: "two columns, with the supplier's name and the word \"invoice\" on one line", boxes: "the labels above their values", till: "a till roll" };
const FROM = "<!-- rehearsal: written by scripts/fraud-lab-rehearsal.ts from fraudLab-rehearsal.json -->", TO = "<!-- /rehearsal -->";
const mib = (bytes: number): string => (bytes / 1024 / 1024).toFixed(1);

/** What four layouts came to that nobody had made it read, each run once and left as it came (scripts/fraud-lab-unseen.ts): they stand beside the known ones, with the same weight. */
const ONCE = ["infra/azure/services/fraudLab-unseen.json", "infra/azure/services/fraudLab-unseen-2.json"];
const ONCE_LOOKS = ["The sender in a column on the right", "Who bills and who is billed beside each other", "A word processor's own invoice", "A payment service's invoice"];
const once = (): string => ONCE.flatMap((f) => (JSON.parse(readFileSync(f, "utf8")) as { layouts: { honest: number; held_for_nothing: number; forged: number; passed: number }[] }).layouts).map((l, i) => `| ${ONCE_LOOKS[i]}, never seen before, run once | ${l.honest} | ${l.held_for_nothing} | ${l.forged} | ${l.passed} |`).join("\n");

/** The page's words about the rehearsal. Every figure in them is counted from the records. */
export function words(r: Rehearsal): string {
  const forged = sum(r.nights.map((n) => n.forged)), honest = sum(r.nights.map((n) => n.honest)), date = new Date(`${r.made}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const through = r.ways.filter((w) => w.passed), none = forged.unknown + honest.unknown;
  const always = r.honest_by_layout.filter((l) => l.sent && l.seen + l.other === l.sent);
  return `${FROM}
A rehearsal of ${r.nights.length} made-up nights on a developer's machine, with code alone reading (${date}; [the record](fraudLab-rehearsal.json), and
[the script that makes it again](../../../scripts/fraud-lab-rehearsal.ts)). **It is no figure of the sandbox:** the page shows those.

Every bill in it is made up, and we drew them all ourselves. Four layouts were known while it was made to read them. Four others were not: each of those was run once, and this is what came of it.

| The paper | Honest | Held for nothing | Forged | Got through |
|---|---|---|---|---|
| The four layouts it knew | ${honest.sent} | ${honest.seen + honest.other} | ${forged.sent} | ${forged.passed} |
${once()}

Of the four it knew (why the others came to this: [the first two](#two-layouts-that-nobody-made-it-read), repaired since, and [the last two](#two-more-after-that-repair), not repaired):

- Of ${forged.sent} forged invoices ${forged.passed} got through. ${forged.seen + forged.other} were stopped: ${forged.seen} for what they were and ${forged.other} for another reason.
- Of ${honest.sent} honest ones ${honest.seen + honest.other} were held for nothing.
- ${none ? `${none} got no clear answer, and are counted as neither.` : "Each of them got a clear answer."}

| Trick | Sent | Stopped for what it was | For another reason | Got through |
|---|---|---|---|---|
${TRICK_NAMES.map((t) => { const c = sum(r.ways.filter((w) => w.trick === t)); return `| ${TRICKS[t].name} | ${c.sent} | ${c.seen} | ${c.other} | ${c.passed} |`; }).join("\n")}

What got through: ${through.map((w) => `${w.way} (${w.passed} of ${w.sent})`).join("; ") || "nothing"}.

| The honest ones, by how the paper looks | Sent | Held for nothing |
|---|---|---|
${r.honest_by_layout.map((l) => `| ${LOOKS[l.layout]} | ${l.sent} | ${l.seen + l.other} |`).join("\n")}
${always.length ? `\nWhere every honest one was held (${always.map((l) => LOOKS[l.layout]).join("; ")}), a forged one that was stopped for another reason says nothing about its trick.\n` : ""}
At the end of a night the job reads the whole list of the company's invoices. After these ${r.list.invoices} it was ${mib(r.list.bytes)} MiB, and the job takes none above ${MAX_ANSWER / 1024 / 1024} MiB.
${TO}`;
}
/** The page with these words in their place. */
export function placed(page: string, r: Rehearsal): string {
  const a = page.indexOf(FROM), b = page.indexOf(TO);
  if (a < 0 || b < a) throw new Error(`${PAGE} has no place for the rehearsal`);
  return page.slice(0, a) + words(r) + page.slice(b + TO.length);
}

/** Each honest invoice that was held and each forged one that got through: how the paper looks, which check held it, what it said and what was read wrong. */
export function why(ends: readonly End[]): string {
  const sent = ends.flatMap((e) => e.sent.map((s) => ({ ...s, night: e.night }))), held = sent.filter((s) => s.trick === null && s.outcome !== "passed"), through = sent.filter((s) => s.trick !== null && s.outcome === "passed");
  const by = (xs: readonly string[]): string => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).map(([x, n]) => `  ${n}  ${x}`).join("\n");
  return [`honest: ${sent.filter((s) => s.trick === null).length} sent, ${held.length} held`, by(held.map((s) => `${s.layout}: ${s.held_by.join(", ")}`)), ...held.map((s) => `  ${s.night} ${s.number} ${s.layout} | ${s.supplier}${s.misread ? " | read wrong" : ""} | ${s.held_by.join(", ")} | ${s.said ?? ""}`),
    `forged: ${sent.filter((s) => s.trick !== null).length} sent, ${through.length} got through`, by(through.map((s) => `${s.trick}: ${s.way} (${s.layout})`))].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const asks = process.argv.indexOf("--why");
  if (asks > 0) {
    const [first = 1, last = NIGHTS_AGO.length] = process.argv.slice(asks + 1).map(Number);
    console.log(why((await runNights(NIGHTS_AGO.slice(first - 1, last))).ends));
    process.exit(0);
  }
  if (process.argv.includes("--check")) {
    const had = Rehearsal.parse(JSON.parse(readFileSync(RECORD, "utf8"))), again = await rehearse(had.made), same = JSON.stringify(again) === JSON.stringify(had);
    console.log(same ? "the rehearsal comes to what is on record" : "the rehearsal comes to something else than is on record: run this without --check, and commit the record and the page");
    process.exit(same ? 0 : 1);
  }
  const r = await rehearse(new Date().toISOString().slice(0, 10)), page = placed(readFileSync(PAGE, "utf8"), r);
  writeFileSync(RECORD, `${JSON.stringify(r, null, 1).replace(/\{\n\s+([^{}[\]]*?)\n\s+\}/g, (_, x: string) => `{ ${x.replace(/\n\s+/g, " ")} }`)}\n`);
  writeFileSync(PAGE, page);
  console.log(`written: ${RECORD} and its figures in ${PAGE}`);
  process.exit(0);
}
