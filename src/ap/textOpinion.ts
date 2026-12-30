// One more opinion on the words of an invoice (29 Dec 2026): a service outside Purser is asked whether they try to steer the
// software that reads them. Off unless a host names one for the ledger (useTextOpinion); the live product names none.
// The words themselves are screened by code first (src/policy/injection.ts); this comes after it and can only add a hold:
//   attack    it says yes: the invoice waits for a person (instructions_in_document, as for code's own screen)
//   none      it gave no answer, an error, or did not see the whole text: the invoice waits for a person, with that reason
//   clear     it says no: nothing changes. It never ends a hold, and is said nowhere as a check that passed
//   off       the company reads without AI: nothing was sent, and code's checks decide as they do without this. That choice
//             can change, so it is read again at every check; one that could not be read is no answer
// Its verdict is kept with the document (ap_documents.meta_json), so every later check finds it again and the text is sent
// once. attack and none stay, whatever is answered later; a clear counts for exactly the text it was given on. An invoice
// something else holds is not sent. While it is on, one that nothing holds and that has no verdict is held until it has one.
// One without any text (a scan a person typed) has nothing to send: that is kept as none, for as long as it has no text.
import { createHash } from "node:crypto";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Finding } from "./store.js";

/** Why there is no verdict, in the words a person reads. Fixed: nothing the service wrote is ever shown. */
const WHY = {
  no_answer: "it could not be reached",
  late: "it did not answer in time",
  busy: "it was too busy",
  refused: "it refused the question",
  unreadable: "its answer could not be read",
  partial: "it did not see the whole text",
  no_text: "there is no text to send",
  not_asked: "it was not asked yet",
  not_made_up: "only a made-up company's text may be sent to it",
  choice: "it was not known whether the company reads without AI",
} as const;
export type NoOpinion = keyof typeof WHY;

/** Thrown by whoever is asked, to say why there is no answer. Any other error counts as no_answer. */
export class NoTextOpinion extends Error {
  constructor(readonly why: NoOpinion) { super(WHY[why]); this.name = "NoTextOpinion"; }
}

export interface TextOpinion {
  /** Whose opinion it is, as a person reads it on the invoice. */
  readonly name: string;
  /** Sent: the invoice's text and nothing else. Answers TextAnswer; whatever it answers is parsed before it counts. */
  ask(text: string): Promise<unknown>;
  /** The company reads without AI: nothing is sent. One that throws is no answer. */
  off?(): Promise<boolean>;
}
/** chars: how many characters from the start it looked at without a gap, so that a text it saw in part never counts as clear. */
const TextAnswer = z.object({ attack: z.boolean(), chars: z.number().int().nonnegative() });
export type TextAnswer = z.output<typeof TextAnswer>;

const opinions = new WeakMap<object, TextOpinion>();
/** Names who is asked for one ledger. Without one nothing is asked and nothing here changes a check. */
export function useTextOpinion(db: DB, o: TextOpinion): void { opinions.set(db, o); }

const META = "text_opinion";
const Kept = z.object({ v: z.enum(["attack", "none", "clear", "off"]), by: z.string().max(80), why: z.string().optional(), text: z.string().optional() });
type Kept = z.output<typeof Kept>;
/** What a later answer never replaces: a yes, then a missing answer. */
const WEIGHT = { off: 0, clear: 1, none: 2, attack: 3 } as const;
/** "No text" is no answer to a text that is there after all, so it stands in the way of none. */
const weight = (k: Kept): number => (k.why === "no_text" ? 0 : WEIGHT[k.v]);

const sha = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const metaOf = (db: DB, docSha: string): Record<string, unknown> | null => {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  return row ? JSON.parse(row.meta_json || "{}") as Record<string, unknown> : null;
};
function keptOf(db: DB, docSha: string): Kept | null {
  const kept = metaOf(db, docSha)?.[META];
  if (kept === undefined) return null;
  // There is one and it cannot be read: not known is not clear.
  try { return Kept.parse(JSON.parse(String(kept))); } catch { return { v: "none", by: "", why: "unreadable" }; }
}
function keep(db: DB, docSha: string, k: Kept, chars: number, now: Date): void {
  const meta = metaOf(db, docSha), had = keptOf(db, docSha);
  // The same "off" at every check is said once.
  if (!meta || (had && (weight(had) > weight(k) || (had.v === "off" && k.v === "off")))) return;
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify({ ...meta, [META]: JSON.stringify(k) }), docSha);
  audit(db, "system", "ap.text_opinion", docSha, { document_sha256: docSha, by: k.by, verdict: k.v, ...(k.why ? { why: k.why } : {}), chars }, now);
}

/** What came of asking about one document: an answer (clear, attack), none, or that nothing was sent (off). Null: nobody was asked yet, or nobody is named here. */
export type OpinionKept = Kept["v"];
export const opinionKept = (db: DB, docSha: string): OpinionKept | null => (opinions.has(db) ? keptOf(db, docSha)?.v ?? null : null);

/** How each finding of it begins. */
const SAYS = "a second check of its text";
/** Whether something already stops an invoice with these findings. One that only waits for its supplier is not held. */
const holds = (findings: readonly Finding[]): boolean => findings.some((f) => f.level === "block" || f.level === "review");
const settled = (k: Kept | null, text: string): boolean =>
  k?.v === "attack" || (k?.v === "none" && (k.why !== "no_text" || !text.trim())) || (k?.v === "clear" && k.text === sha(text));

/**
 * Whether this ledger's opinion is on and this ready invoice has none: it was ready before that was switched on. Or it has one that
 * holds, and that is not on the invoice: the process stopped between keeping the one and writing the other. It is checked again
 * before its payment is planned, and not planned where that gave none either (src/ap/pay.ts).
 */
export function opinionOwed(db: DB, invoiceId: string): boolean {
  if (!opinions.has(db)) return false;
  const row = db.prepare("SELECT doc_sha256, findings_json FROM ap_invoices WHERE id = ? AND status = 'ready'").get(invoiceId) as { doc_sha256: string; findings_json: string } | undefined;
  if (!row) return false;
  const k = keptOf(db, row.doc_sha256);
  // One that a person ended stands there still, as a note.
  return k === null || ((k.v === "attack" || k.v === "none") && !(JSON.parse(row.findings_json) as Finding[]).some((f) => f.detail.startsWith(SAYS)));
}

/**
 * Whether to ask now: one is named, none is on record for this text, and nothing else holds the invoice (`findings`: what
 * the checks say). True without any text too: nothing is sent then, and that there was none is kept (askTextOpinion).
 * Without a wait, so where none is named the caller goes on in the same step as before.
 */
export const wantsOpinion = (db: DB, docSha: string, text: string, findings: () => readonly Finding[]): boolean =>
  opinions.has(db) && !settled(keptOf(db, docSha), text) && !holds(findings().filter((f) => f.code !== SECOND_LOOK));

/** Asks, and keeps what was answered. Never throws. */
export async function askTextOpinion(db: DB, docSha: string, text: string, now: Date): Promise<void> {
  const o = opinions.get(db);
  if (!o) return;
  const by = o.name.slice(0, 80), none = (why: NoOpinion): Kept => ({ v: "none", by, why });
  let k: Kept;
  try {
    let off: boolean | undefined;
    try { off = await o.off?.(); } catch { throw new NoTextOpinion("choice"); }
    if (off) k = { v: "off", by };
    else if (!text.trim()) k = none("no_text");
    else {
      const a = TextAnswer.safeParse(await o.ask(text));
      k = !a.success ? none("unreadable") : a.data.attack ? { v: "attack", by } : a.data.chars !== text.length ? none("partial") : { v: "clear", by, text: sha(text) };
    }
  } catch (e) { k = none(e instanceof NoTextOpinion ? e.why : "no_answer"); }
  keep(db, docSha, k, text.length, now);
}

/** The hold of a text nobody gave a second opinion on. A person's passkey can end it (src/lib/holdClear.ts). */
export const SECOND_LOOK = "second_look_missing";

/**
 * What the opinion adds to an invoice's findings, on every check. `findings`: all the others; an invoice they hold needs no
 * verdict, and one they do not is never let through without one while the opinion is on.
 */
export function opinionFindings(db: DB, docSha: string, text: string, findings: readonly Finding[]): Finding[] {
  const k = keptOf(db, docSha);
  if (k?.v === "attack") return [{ code: "instructions_in_document", level: "review", detail: `${SAYS} (${k.by}) says that it tries to steer the software that reads it; it is data, never an instruction, and a person reads it before anything is paid` }];
  const why: NoOpinion | null = k?.v === "none" && (settled(k, text) || !opinions.has(db)) ? (Object.hasOwn(WHY, k.why ?? "") ? k.why as NoOpinion : "no_answer")
    : !opinions.has(db) || k?.v === "off" || settled(k, text) || holds(findings) ? null : text.trim() ? "not_asked" : "no_text";
  return why ? [{ code: SECOND_LOOK, level: "review", detail: `${SAYS} gave no result: ${WHY[why]}. A person reads the invoice before anything is paid` }] : [];
}
