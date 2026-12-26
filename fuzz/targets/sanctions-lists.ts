// The official sanctions lists as their publishers send them (P18-014, 26 December): the files are fetched from outside,
// and every payee is screened against what is read from them. The first input byte picks the list: 0 the EU's XML, 1 the
// UN's XML, 2 OFAC's CSV.
// Findings: anything thrown but the reader's own refusal; a pass over 2 s; an entry kept that screening could never match
// (no name with letters it reads), of another list, or with an address that is none; and for the EU's file, which Purser
// Cloud reads in parts (src/compliance/sanctions/euStream.ts): parts taken where the whole file is refused, or read as
// other entries. A list read short would leave a listed name out in silence.
import { readEuParts } from "../../src/compliance/sanctions/euStream.js";
import { parseEu, PARSERS, SanctionsIngestRefused, type ListName, type Parsed } from "../../src/compliance/sanctions/list.js";
import { nameTokens } from "../../src/compliance/sanctions/normalise.js";
import { Finding, only } from "./util.js";

/** How many files each reader took whole. */
export const read = { EU: 0, UN: 0, OFAC: 0, parts: 0 };

const NOW = new Date("2026-12-26T10:00:00Z"), ANY = { minBytes: 0, minEntries: 0 };
const LISTS = ["EU", "UN", "OFAC"] as const satisfies readonly ListName[];

function checked(list: ListName, p: Parsed): void {
  for (const e of p.entries) {
    if (e.list !== list || !e.names.length || e.names.some((n) => !nameTokens(n).length)) throw new Finding(`an entry of ${list} was kept that screening cannot match`);
    if (e.addresses?.some((a) => !/^0x[0-9a-f]{40}$/.test(a))) throw new Finding("an address was kept that is none");
  }
  if (Date.parse(p.generated_at) > NOW.getTime() + 86_400_000) throw new Finding("a list from the future was taken");
}

export async function fuzz(data: Buffer): Promise<void> {
  if (!data.length) return;
  const list = LISTS[data[0]! % 3]!, b = data.subarray(1);
  const whole = only(`the reader of ${list}`, [SanctionsIngestRefused], () => PARSERS[list](b, NOW, ANY));
  if (whole) { read[list]++; checked(list, whole); }
  if (list !== "EU") return;
  // As the Worker reads it: in small parts, from pieces that end anywhere.
  const pieces = async function* () { for (let i = 0; i < b.length; i += 37) yield b.subarray(i, i + 37); };
  let parts: Parsed | null = null;
  try { parts = (await readEuParts(pieces(), NOW, b.length, ANY, 200)).parsed; } catch (e) {
    if (!(e instanceof SanctionsIngestRefused)) throw new Finding("readEuParts threw something other than its own refusal", e);
  }
  if (!parts) return;
  read.parts++;
  const again = whole ?? only("parseEu", [SanctionsIngestRefused], () => parseEu(b, NOW, ANY));
  if (!again) throw new Finding("the EU's file was taken in parts and refused whole");
  if (JSON.stringify(parts) !== JSON.stringify(again)) throw new Finding("the EU's file reads differently in parts");
}
