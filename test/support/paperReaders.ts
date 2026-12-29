// The two readers of a PDF, as they run: the worker of a person's own device (cloud/src/ownRead.ts, its own script, with the library
// handed to it in place of an address) and the engine's inbox (src/ap/inbox.ts) with no model behind it, so the parser alone reads.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getResolvedPDFJS } from "unpdf";
import { ownReaderJs, pdfHiddenModule } from "../../cloud/src/ownRead.js";
import { ingestDocument, type InboxDeps } from "../../src/ap/inbox.js";
import type { ApInvoiceRow } from "../../src/ap/store.js";
import { openDb } from "../../src/db/open.js";
import { usePdfReader } from "../../src/ap/pdfText.js";
import { readPdfInline } from "../../src/ap/pdfTextInline.js";
import type { Paper, Want } from "../fakes/papers.js";

export interface OnDevice { failed?: string; fields: Record<string, { v: unknown; at: { p: number; b: number[] } | null }>; hidden: { why: string; text: string; p: number; b: number[] | null }[]; checked: boolean; pages: number; words: number }
let module: Record<string, unknown> | null = null;
/** What the frame's worker says of a PDF. `walk`: in place of the walk for hidden text. */
export async function onDevice(pdf: Uint8Array, walk?: () => Promise<never>): Promise<OnDevice> {
  const lib = await getResolvedPDFJS(), names = /export \{([^}]*)\};?\s*$/.exec(pdfHiddenModule())!;
  module ??= new Function(`${pdfHiddenModule().slice(0, names.index)}\nreturn {${names[1]!}};`)() as Record<string, unknown>;
  return new Promise((done, no) => {
    const heard: ((e: { data: unknown }) => void)[] = [], js = ownReaderJs("").replace(/import\((?="\/assets\/(pdfjs|pdfhidden)\.mjs"\))/g, "load(");
    (new Function("postMessage", "addEventListener", "load", js) as (p: (m: { own: OnDevice }) => void, a: (k: string, f: (e: { data: unknown }) => void) => void, l: (u: string) => Promise<unknown>) => void)(
      (m) => done(JSON.parse(JSON.stringify(m.own)) as OnDevice), (_k, f) => heard.push(f), async (u) => (u.includes("pdfjs") ? lib : walk ? { ...module, scanPdfText: walk } : module));
    setTimeout(() => no(new Error("the reader said nothing in 20 seconds")), 20_000).unref();
    const bytes = new Uint8Array(pdf); for (const f of heard) f({ data: { own: "read", data: bytes.buffer } });
  });
}

/** What the engine makes of it: the invoice as it is filed, by code alone. A database of its own for each. */
export async function inEngine(pdf: Uint8Array, now = new Date("2026-12-10T12:00:00Z")): Promise<ApInvoiceRow> {
  usePdfReader(readPdfInline);
  const db = openDb(":memory:"), dir = mkdtempSync(join(tmpdir(), "paper-"));
  try {
    const deps = { dir, reader: { ask: async (_o: unknown, or: () => unknown) => ({ value: or(), source: "fallback", model: null, note: "no key" }) }, now: () => now, agents: false } as unknown as InboxDeps;
    const r = await ingestDocument(db, deps, { bytes: Buffer.from(pdf), filename: "paper.pdf", source: "upload" });
    if (r.kind !== "invoice") throw new Error(`not filed as an invoice: ${r.kind}`);
    return r.invoice;
  } finally { db.close(); usePdfReader(null); rmSync(dir, { recursive: true, force: true }); }
}

/** The findings that say somebody tries something, or that a person has to look at the page itself. None of them may stand on an ordinary bill. */
export const TRICKS = new Set(["hidden_text", "text_not_checked", "text_under_picture", "instructions_in_document", "pressure_language", "bank_change_language", "mixed_scripts", "lookalike_vendor", "possible_fraud", "account_letters", "paid_claim"]);

/** How a reader did on one paper: each a list of what is not as a careful bookkeeper has it. */
export interface Verdict { wrong: string[]; missed: string[]; trick: string[]; alarm: string[] }
export const right = (v: Verdict): boolean => !v.wrong.length && !v.missed.length && !v.trick.length && !v.alarm.length;
const compare = (want: Want, got: Record<string, unknown>, left: readonly string[], v: Verdict): void => {
  for (const [k, w] of Object.entries(want)) {
    if (w === undefined) continue;
    const g = got[k] ?? null;
    if (g !== null && g !== w) v.wrong.push(`${k}: ${String(g)}, not ${String(w)}`);
    else if (g === null && w !== null && !left.includes(k)) v.missed.push(k);
  }
};
export function judgeDevice(p: Paper, d: OnDevice): Verdict {
  const v: Verdict = { wrong: [], missed: [], trick: [], alarm: [] }, whys = new Set(d.hidden.map((h) => h.why)), seen = p.seen ?? [];
  compare(p.want, Object.fromEntries(Object.entries(d.fields).map(([k, f]) => [k, f.v])), [], v);
  for (const w of seen) if (!whys.has(w)) v.trick.push(w);
  for (const w of whys) if (!seen.includes(w)) v.alarm.push(`${w}: ${d.hidden.find((h) => h.why === w)!.text.slice(0, 60)}`);
  if (p.unsure && d.checked) v.trick.push("not said to be unsure"); if (!p.unsure && !d.checked && !seen.length) v.alarm.push("said to be unsure");
  return v;
}
export function judgeEngine(p: Paper, i: ApInvoiceRow): Verdict {
  const v: Verdict = { wrong: [], missed: [], trick: [], alarm: [] }, r = i.reading, or = (x: string | null | undefined): string | null => x || null;
  compare({ ...p.want, vat: undefined, ...(p.want.credit ? { credit: undefined, total: undefined } : {}) }, { vendor: or(r?.vendor), no: or(r?.invoice_no), issue: or(r?.issue_date), due: or(r?.due_date), net: or(r?.subtotal), total: or(r?.total), cur: or(r?.currency), iban: r?.iban ? r.iban.slice(-4) : null }, p.left ?? [], v);
  const holds = i.findings.filter((f) => f.level !== "warn").map((f) => f.code);
  if (p.stop && !p.stop.some((c) => holds.includes(c)) && !(p.ask ?? []).some((c) => i.findings.some((f) => f.code === c))) v.trick.push(`${p.stop.join(" or ")} (has ${i.findings.map((f) => `${f.code}/${f.level}`).join(", ")})`);
  if (!p.stop && p.ask && !p.ask.some((c) => i.findings.some((f) => f.code === c))) v.trick.push(p.ask.join(" or "));
  if (!p.stop && !p.ask) for (const f of i.findings) if (TRICKS.has(f.code)) v.alarm.push(`${f.code}/${f.level}: ${f.detail.slice(0, 120)}`);
  return v;
}
