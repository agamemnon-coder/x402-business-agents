// npm run log:check -- <file.ndjson>... [--head <hash>] [--after <hash>]: checks a downloaded copy of the shipped security log
// (src/ops/logShip.ts, P20-004): every line's own hash, that each follows the one before it, in order, and that no batch
// lost a line. A line that came twice, because the sink's answer was lost, is counted and is no error.
//   --head   the newest Head from the Worker's own log ("log_shipping.sent"): the copy must end there. Without it a copy
//            whose end was cut off, or one written anew as a whole, still looks right; the run says so.
//   --after  the last hash before this copy begins, when it does not hold the log's start.
// Offline; reads the files and prints no event's content. Exits 1 on any problem, 2 on a wrong call.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { BATCH_EVENT, CHAIN_START, lineHash } from "./logShip.js";

export interface SourceReport { source: string; events: number; repeated: number; batches: number; head: string }
const HASH = /^[0-9a-f]{64}$/;

export async function checkShippedLog(text: string, o: { after?: string } = {}): Promise<{ sources: SourceReport[]; problems: string[] }> {
  const problems: string[] = [];
  const by = new Map<string, { known: Set<string>; lines: { hash: string; prev: string; row: unknown }[]; repeated: number; batches: { head: string; count: number }[] }>();
  let n = 0;
  for (const raw of text.split("\n")) {
    n++;
    if (!raw.trim()) continue;
    let l: Record<string, unknown>;
    try { l = JSON.parse(raw) as Record<string, unknown>; } catch { problems.push(`line ${n} is not JSON`); continue; }
    if (!l || typeof l !== "object" || typeof l.Source !== "string" || typeof l.Hash !== "string") { problems.push(`line ${n} carries no source or hash`); continue; }
    if (await lineHash(l) !== l.Hash) { problems.push(`line ${n} was changed: its hash is another`); continue; }
    const s = by.get(l.Source) ?? { known: new Set<string>(), lines: [], repeated: 0, batches: [] };
    by.set(l.Source, s);
    if (l.Event === BATCH_EVENT) { s.batches.push({ head: String(l.Head), count: Number(l.Count) }); continue; }
    if (s.known.has(l.Hash)) { s.repeated++; continue; }
    s.known.add(l.Hash);
    s.lines.push({ hash: l.Hash, prev: String(l.Prev), row: l.RowId });
  }
  const sources: SourceReport[] = [];
  for (const [source, s] of [...by].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let head = CHAIN_START;
    const place = new Map<string, number>([[head, 0]]);
    s.lines.forEach((l, i) => {
      if (l.prev !== head && !(i === 0 && l.prev === o.after)) problems.push(`${source}: a line is missing or out of place before row ${Number(l.row)}`);
      head = l.hash;
      place.set(head, i + 1);
    });
    for (const b of s.batches) {
      const at = place.get(b.head);
      if (at === undefined) problems.push(`${source}: a batch of ${b.count} ends at a line that is not here`);
      else if (at < b.count && o.after === undefined) problems.push(`${source}: a batch says ${b.count} line(s) and only ${at} are here`);
    }
    if (s.lines.length && !s.batches.some((b) => b.head === head)) problems.push(`${source}: the last lines have no batch line behind them, so what followed is missing`);
    sources.push({ source, events: s.lines.length, repeated: s.repeated, batches: s.batches.length, head });
  }
  return { sources, problems };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2).filter((a) => a !== "--"), files: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) { if (args[i]!.startsWith("--")) { opt[args[i]!] = args[i + 1] ?? ""; i++; } else files.push(args[i]!); }
  if (!files.length || Object.entries(opt).some(([k, v]) => !["--head", "--after"].includes(k) || !HASH.test(v))) { console.error("npm run log:check -- <file.ndjson>... [--head <hash>] [--after <hash>]"); process.exit(2); }
  const text = files.map((f) => { const b = readFileSync(f); return (b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b).toString("utf8"); }).join("\n");
  const r = await checkShippedLog(text, opt["--after"] ? { after: opt["--after"] } : {});
  if (!r.sources.length) r.problems.push("there is no shipped line in it");
  if (opt["--head"] && !r.sources.some((s) => s.head === opt["--head"])) r.problems.push("the copy does not end where the Worker's own log says the chain stands");
  for (const s of r.sources) console.log(`${s.source}: ${s.events} event(s) in ${s.batches} batch(es), ${s.repeated} sent twice, ends at ${s.head}`);
  for (const p of r.problems) console.log(`PROBLEM  ${p}`);
  if (!opt["--head"] && !r.problems.length) console.log("whole in itself; compare the end with the newest log_shipping.sent in the Worker's log (--head) to know that nothing after it was cut off");
  process.exit(r.problems.length ? 1 : 0);
}
