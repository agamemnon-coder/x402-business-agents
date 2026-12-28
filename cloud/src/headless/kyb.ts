// Know your business, in the SANDBOX (docs/go-live.md, docs/headless.md): the details a bank or EMI partner asks of a
// company before real money (company, ultimate beneficial owners, documents), kept so the flow can be practised. No
// check runs against any register, no document is uploaded (placeholders only) and nothing is sent to anyone: the
// status "sandbox_complete" means the form is complete, never that a business was verified. Real KYB is the partner's.
// The company's details and its owners' names stand sealed in the database (24 Dec 2026, ../sealedContent.ts).

import { z } from "zod";
import type { Caller } from "../auth.js";
import { TenantDb } from "../tenant.js";
import { HeadlessRefused } from "./asks.js";

const Name = z.string().min(1).max(120).regex(/^[\p{L}\p{N} .,'&()/-]+$/u);
export const KybBody = z.strictObject({
  company: z.strictObject({ legal_name: Name, registration_no: z.string().regex(/^[A-Za-z0-9 .-]{2,30}$/), country: z.string().regex(/^[A-Z]{2}$/), address: z.string().min(3).max(200).regex(/^[\p{L}\p{N} .,'/#-]+$/u) }),
  ubos: z.array(z.strictObject({ name: Name, ownership_pct: z.number().min(0).max(100), country: z.string().regex(/^[A-Z]{2}$/) })).max(10),
});
export const KYB_DOCUMENTS = ["certificate_of_incorporation", "ubo_register_extract", "proof_of_address", "director_id"] as const;

const LABEL = "SANDBOX: a practice form. No register was checked, no document uploaded, nothing sent; real KYB is done by the bank or EMI partner.";

interface KybRow { id: string; company_json: string; ubos_json: string; status: string; updated_at: string; updated_by: string }

function ownerOnly(caller: Caller | null): Caller & { user: string } {
  if (!caller || caller.kind !== "session" || !caller.user || caller.role !== "owner") throw new HeadlessRefused(403, "owner_only", "an owner, signed in, fills in the company's KYB (sandbox)");
  return caller as Caller & { user: string };
}

export async function kybView(db: TenantDb) {
  const r = await db.one<KybRow>("headless_kyb", { id: "kyb" });
  const [company] = r ? await db.openPapers("headless_kyb", "company_json", [{ id: "kyb", v: r.company_json }]) : [null];
  const [ubos] = r ? await db.openPapers("headless_kyb", "ubos_json", [{ id: "kyb", v: r.ubos_json }]) : ["[]"];
  // Refused, not shown empty: a form that looks blank would be read as never filled in.
  if (r && (company == null || ubos == null)) throw new HeadlessRefused(409, "kyb_does_not_open", "the company's KYB form does not open with the keys in use: it is not shown; an owner can fill it in again");
  return { label: LABEL, sandbox: true, status: r?.status ?? "not_started", company: company ? JSON.parse(company) as unknown : null, ubos: JSON.parse(ubos ?? "[]") as unknown,
    documents: KYB_DOCUMENTS.map((kind) => ({ kind, status: "placeholder: uploaded to the partner, never to Purser" })), updated_at: r?.updated_at ?? null };
}

export async function saveKyb(db: TenantDb, caller: Caller | null, b: z.infer<typeof KybBody>, now: Date) {
  const who = ownerOnly(caller);
  const pct = b.ubos.reduce((s, u) => s + u.ownership_pct, 0);
  if (pct > 100) throw new HeadlessRefused(400, "ownership", "the owners' shares add up to more than 100%");
  const status = b.ubos.length > 0 ? "sandbox_complete" : "draft";
  const row = { company_json: await db.sealPaper("headless_kyb", "company_json", "kyb", JSON.stringify(b.company)), ubos_json: await db.sealPaper("headless_kyb", "ubos_json", "kyb", JSON.stringify(b.ubos)), status, updated_at: now.toISOString(), updated_by: who.user };
  const n = await db.change(db.update("headless_kyb", { id: "kyb" }, row));
  if (n === 0) await db.apply([db.insert("headless_kyb", { id: "kyb", ...row })]);
  return kybView(db);
}
