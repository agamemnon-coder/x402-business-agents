// The runner's own way to let in a file that could not be checked in full (P11-029; 26 Dec 2026; npm run payables -- quarantine
// let-in). As in Purser Cloud a person decides, with a passkey: here one enrolled on this ledger signs a statement that names the
// held file, the SHA-256 of its bytes, the reason and the time, under a tag of its own, so it is never an approval and an
// approval is never this. The signature is kept with the row and can be checked again (letInStands).
//
// Nothing else changes: the file goes through the inbox and its checks as any document (./inbox.ts), its invoice is held (finding
// released_file) and its payment asks for its own signature. What runs by itself, a virus the signature scanner named, or a
// file that is two things at once is never let in, signed or not (./fileQuarantine.ts RELEASABLE).
//
// How that hold ends (letInEnds): the bill is paid, rejected or gone, or a person looked and carries on (carryOnSigned, npm run
// payables -- quarantine carry-on), with a passkey enrolled here over exactly what holds the bill, as an owner does in Purser
// Cloud (./inbox.ts clearReasons). The bill can then be paid, and only with the approver's own signature. Letting one file in
// opens no other: a file is known by its SHA-256, and every other one goes through the scan as before.
import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { passkeyById } from "../passkey/ledger.js";
import { stoppedModelRefusal } from "../passkey/modelStatus.js";
import { sealRefusal } from "../passkey/seal.js";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import { STATEMENT_TTL_MS } from "../policy/callbackVerify.js";
import { mayRelease, quarantinedFiles, released, ReleaseAsked, toRelease, type QuarantinedFile } from "./fileQuarantine.js";
import { holdAsked, standingClearance } from "./holdClearance.js";
import { clearReasons, holdClearRefusal, ingestDocument, type InboxDeps, type IngestResult } from "./inbox.js";
import { apInvoice, type ApInvoiceRow } from "./store.js";
import type { HoldReason } from "../lib/holdClear.js";
import { scriptJson } from "../lib/scriptJson.js";

export const LET_IN_TAG = "purser/let-file-in/v1";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface LetInStatement { statement: Record<string, string>; statement_sha256: string; challenge: string }
/** What the passkey signs: canonical JSON, keys sorted; the reason by its hash, for it is free text. */
export function letInStatement(q: Pick<QuarantinedFile, "id" | "sha256" | "finding">, note: string, at: string): LetInStatement {
  return stated(LET_IN_TAG, { scheme: LET_IN_TAG, file_id: q.id, file_sha256: q.sha256, finding: q.finding, note_sha256: sha256(note.trim()), at });
}

/** A statement of its own: canonical JSON, keys sorted, hashed, and what the passkey signs over that hash and its tag. */
function stated(tag: string, statement: Record<string, string>): LetInStatement {
  const h = sha256(JSON.stringify(statement, Object.keys(statement).sort()));
  return { statement, statement_sha256: h, challenge: createHash("sha256").update(tag).update(Buffer.from(h, "hex")).digest("base64url") };
}

const Note = ReleaseAsked.shape.note;
const fileOf = (db: DB, id: string): QuarantinedFile => {
  const q = quarantinedFiles(db).find((r) => r.id === id);
  if (!q) throw new Error(`no quarantined file ${id.slice(0, 40)}`);
  return q;
};

/** What to sign now to let this file in; refused for a file nobody may let in. */
export function letInToSign(db: DB, a: { id: string; note: string }, now: Date): LetInStatement & { at: string } {
  const q = fileOf(db, a.id), note = Note.parse(a.note), at = now.toISOString();
  if (!mayRelease(q)) throw new Error(q.status !== "HELD" ? `${q.id} is ${q.status.toLowerCase()} already` : q.purged_at ? `the bytes of ${q.id} are gone: ask the supplier to send the file again` : `${q.id} is never let in (${q.finding}): ask the supplier for a plain PDF`);
  return { ...letInStatement(q, note, at), at };
}

const b64u = z.string().min(1).max(8192).regex(/^[A-Za-z0-9_-]+$/);
export const LetInSigned = z.strictObject({
  id: z.string().min(3).max(40), note: Note, at: z.iso.datetime(),
  response: z.object({
    id: b64u, rawId: b64u, type: z.literal("public-key"),
    response: z.object({ clientDataJSON: b64u, authenticatorData: b64u, signature: b64u, userHandle: z.string().max(1024).nullish().transform((x) => x ?? undefined) }),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}), authenticatorAttachment: z.string().max(40).nullish().transform((x) => x ?? undefined),
  }),
});

/** Why this signature does not let this file in, or null: a passkey of this ledger, still active, over exactly this statement. */
function problem(db: DB, s: LetInStatement, response: AuthenticationResponseJSON, signing: boolean): string | null {
  const pk = passkeyById(db, response.id);
  if (!pk) return "it was not signed with a passkey enrolled here";
  if (signing && pk.status !== "ACTIVE") return "the passkey that signed it was revoked";
  const why = sealRefusal(db, pk) ?? (signing ? stoppedModelRefusal(db, pk.aaguid) : null);
  if (why) return why;
  const v = verifyStoredSignature(response, s.statement_sha256, { credential_id: pk.credential_id, public_key: pk.public_key, rp_id: pk.rp_id, origin: pk.origin }, { exact: s.challenge });
  return v.ok ? null : v.reason;
}

/** Lets one held file in, with a person's passkey over the statement made here again. Every refusal is written down. */
export async function letFileInSigned(db: DB, deps: InboxDeps, input: unknown, now: Date): Promise<IngestResult> {
  const a = LetInSigned.parse(input), response = a.response as unknown as AuthenticationResponseJSON;
  const refuse = (why: string): never => { audit(db, "system", "ap.let_in_refused", a.id, { why: why.slice(0, 300) }, now); throw new Error(why); };
  const age = now.getTime() - Date.parse(a.at);
  if (age > STATEMENT_TTL_MS || age < -60_000) refuse(`the statement was made for ${a.at}; sign a fresh one`);
  const q = fileOf(db, a.id), s = letInStatement(q, a.note, a.at), why = problem(db, s, response, true);
  if (why) refuse(why);
  const by = passkeyById(db, response.id)!.label.trim().slice(0, 80) || "the approver";
  let r: ReturnType<typeof toRelease>;
  // Its bytes are read again and held to the SHA-256 that was signed.
  try { r = toRelease(db, deps.dir, a.id, { by, note: a.note, actor: "human" }, now); } catch (e) { return refuse((e as Error).message); }
  const { carry, file } = r;
  const out = await ingestDocument(db, deps, { bytes: r.bytes, filename: file.filename, source: file.source as Parameters<typeof ingestDocument>[2]["source"], ...carry }, 0, { letIn: { by, note: r.note } });
  db.transaction(() => {
    db.prepare("UPDATE ap_file_quarantine SET let_in_json = ? WHERE id = ? AND status = 'HELD'").run(JSON.stringify({ at: a.at, response }), a.id);
    released(db, a.id, { by, note: r.note, invoiceId: out.kind === "invoice" ? out.invoice.id : out.kind === "duplicate_document" ? out.invoice_id : null }, now);
  })();
  return out;
}

/** Whether the signature kept for a file that was let in still stands for it: null when it does. */
export function letInStands(db: DB, id: string): string | null {
  const q = fileOf(db, id) as QuarantinedFile & { let_in_json: string | null; note: string | null };
  if (!q.let_in_json) return `nobody let ${q.id} in with a signature`;
  const kept = JSON.parse(q.let_in_json) as { at: string; response: AuthenticationResponseJSON };
  return problem(db, letInStatement(q, q.note ?? "", kept.at), kept.response, false);
}

export const CARRY_ON_TAG = "purser/carry-on/v1";
/** How the hold of a file that was let in ended, or that it did not yet. Read from the bill as it is now. */
export function letInEnds(db: DB, q: Pick<QuarantinedFile, "status" | "invoice_id">): { over: boolean; by: "paid" | "rejected" | "gone" | "carried_on" | null } {
  if (q.status !== "RELEASED") return { over: false, by: null };
  const inv = q.invoice_id ? apInvoice(db, q.invoice_id) : null;
  const by = !inv ? "gone" as const : inv.status === "paid" || inv.status === "rejected" ? inv.status : inv.findings.some((f) => f.code === "released_file" && f.level === "review") || !standingClearance(db, inv) ? null : "carried_on" as const;
  return { over: by !== null, by };
}

/** The bill, held because a person let its file in: only such a one. */
function letInBill(db: DB, id: string): ApInvoiceRow {
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no payables invoice ${id.slice(0, 40)}`);
  const why = holdClearRefusal(db, inv);
  if (why) throw new Error(why);
  if (!inv.findings.some((f) => f.code === "released_file" && f.level === "review")) throw new Error(`no file of ${inv.id} was let in by a person: what holds it has its own way out`);
  return inv;
}
const carryOnStatement = (inv: ApInvoiceRow, note: string, at: string): LetInStatement =>
  stated(CARRY_ON_TAG, { scheme: CARRY_ON_TAG, invoice_id: inv.id, hold_sha256: holdAsked(inv).hold_sha256, note_sha256: sha256(note.trim()), at });

/** What holds this bill now, and what to sign to carry on with it. */
export function carryOnToSign(db: DB, a: { id: string; note: string }, now: Date): LetInStatement & { at: string; reasons: HoldReason[] } {
  const inv = letInBill(db, a.id), at = now.toISOString();
  return { ...carryOnStatement(inv, Note.parse(a.note), at), at, reasons: holdAsked(inv).reasons };
}

/** Ends that hold, with a passkey over the statement made here again from the bill as it is now. Every refusal is written down. */
export async function carryOnSigned(db: DB, deps: InboxDeps, input: unknown, now: Date): Promise<ApInvoiceRow> {
  const a = LetInSigned.parse(input), response = a.response as unknown as AuthenticationResponseJSON;
  const refuse = (why: string): never => { audit(db, "system", "ap.carry_on_refused", a.id, { why: why.slice(0, 300) }, now); throw new Error(why); };
  const age = now.getTime() - Date.parse(a.at);
  if (age > STATEMENT_TTL_MS || age < -60_000) refuse(`the statement was made for ${a.at}; sign a fresh one`);
  let s: LetInStatement, hold: string;
  try { const inv = letInBill(db, a.id); s = carryOnStatement(inv, a.note, a.at); hold = holdAsked(inv).hold_sha256; } catch (e) { return refuse((e as Error).message); }
  const why = problem(db, s, response, true);
  if (why) refuse(why);
  // One signature carries on once, also when the same reasons come back within its quarter of an hour.
  if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.carry_on_signed' AND subject = ? AND json_extract(payload_json, '$.statement_sha256') = ?").get(a.id, s.statement_sha256)) refuse("this signature was used already; sign a fresh one");
  audit(db, "human", "ap.carry_on_signed", a.id, { statement_sha256: s.statement_sha256, at: a.at, hold_sha256: hold, credential_id: response.id }, now);
  const by = passkeyById(db, response.id)!.label.trim().slice(0, 80) || "the approver";
  const { cleared, invoice } = await clearReasons(db, deps, a.id, { by, note: a.note, actor: "human", hold_sha256: hold });
  if (!cleared) refuse(`something else holds ${a.id} now: look at it again`);
  return invoice;
}

/** One line for the console of the page the passkey belongs to (its own origin): it signs and prints what `--signed` takes. The page itself gains no way to do this. */
export const signLine = (challenge: string, rpId: string): string => {
  // Both are this runner's own; a character that belongs in neither never becomes part of a line somebody pastes.
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(challenge) || !/^[a-z0-9.-]{1,253}$/.test(rpId)) throw new Error("the challenge or the passkey's address does not read");
  const c = scriptJson(challenge), rp = scriptJson(rpId);
  return `copy(JSON.stringify((await navigator.credentials.get({publicKey:{challenge:Uint8Array.from(atob(${c}.replace(/-/g,"+").replace(/_/g,"/")),(x)=>x.charCodeAt(0)),rpId:${rp},userVerification:"required"}})).toJSON()))`;
};
