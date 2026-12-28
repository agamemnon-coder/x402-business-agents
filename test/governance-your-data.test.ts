// "Your data" (22 Dec 2026, governance; cloud/src/yourData.ts). The refusals first: a legal hold, which may name an
// order, is shown to an owner only, and another company's hold never; nothing here deletes or exports by itself. Then:
// who processes the data is the register the compliance documents use, how long it stays is the purge's own constants
// (never a second list), and what an erasure keeps says which and how long. No network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLOSE_DAYS } from "../cloud/src/pilotEnd.js";
import { ARCHIVE_YEARS, KEPT_PAST_PURGE, OFFBOARD_GRACE_DAYS, STATUTORY_TABLES } from "../cloud/src/privacy.js";
import { FILE_KEY_TABLES } from "../cloud/src/sealedFiles.js";
import { SECURITY_LOG_KEEP_DAYS } from "../cloud/src/securityLog.js";
import { IDEMPOTENCY_HOURS } from "../cloud/src/idempotency.js";
import { RECOVERY_APPROVED_KEEP_DAYS } from "../cloud/src/recovery.js";
import { BACKUP_DAYS, erasureKeeps, retention, SEALED_SAID, sealedData } from "../cloud/src/yourData.js";
import { USUAL_WAY_LINE } from "../src/redesign/privacy.js";
import { ADMIN_TOKEN, addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("data-co"); B = await c.tenant("other-data"); });
afterEach(() => c.close());
type Data = { processors: { name: string }[]; retention: { kind: string; how_long: string; then: string }[]; erasure_keeps: { what: string }[]; legal_hold?: { since: string; reason: string } | null };
const read = async (key: string, q = "") => (await c.req("GET", `/v1/records/data${q}`, { key })).json as Data;

describe("the refusals", () => {
  it("a legal hold is an owner's to read, this company's only; a viewer and a key without admin see none", async () => {
    const hold = await c.req("POST", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN, body: { reason: "Request of the tax office, ref. 42" } });
    expect(hold.status, JSON.stringify(hold.json)).toBeLessThan(300);
    expect((await read(A.session)).legal_hold).toMatchObject({ reason: "Request of the tax office, ref. 42" });
    const v = await addPerson(c, "data-co", A.session, "viewer", "Vic Viewer");
    expect("legal_hold" in (await read(v.session))).toBe(false);
    const k = (await c.req("POST", "/v1/keys", { key: A.key, body: { name: "read", scopes: ["read"] } })).json.api_key as string;
    if (k) expect("legal_hold" in (await read(k))).toBe(false);
    // Never for a key, not even one with every scope (the reason may name an order).
    expect("legal_hold" in (await read(A.key))).toBe(false);
    expect((await read(B.session)).legal_hold).toBeNull();
    // Reads only: no route under it writes.
    expect((await c.req("POST", "/v1/records/data", { key: A.session, body: {} })).status).toBe(405);
  });
});

describe("the facts, from the code's own sources", () => {
  it("how long it stays is said with the purge's constants, in English and Dutch", async () => {
    const en = JSON.stringify(retention()), nl = JSON.stringify(retention(true));
    for (const s of [`${OFFBOARD_GRACE_DAYS} days`, `${ARCHIVE_YEARS} years`, `${CLOSE_DAYS} days after its end`, `${SECURITY_LOG_KEEP_DAYS} days`, `${RECOVERY_APPROVED_KEEP_DAYS} days`, `${IDEMPOTENCY_HOURS} hours`]) expect(en).toContain(s);
    for (const s of [`${OFFBOARD_GRACE_DAYS} dagen`, `${ARCHIVE_YEARS} jaar`, `${CLOSE_DAYS} dagen na het einde`]) expect(nl).toContain(s);
    expect(retention(true)).toHaveLength(retention().length);
    // Backups: point-in-time copies of D1 and the engines.
    expect(en).toContain(`Up to ${BACKUP_DAYS} days`);
    expect(BACKUP_DAYS).toBe(30);
    expect((await read(A.session, "?lang=nl")).retention[0]!.kind).toMatch(/^Boekhouding/);
  });

  it("an erasure keeps the signed terms, the hash chains, a name where it signed and the bookkeeping, and says how long", () => {
    const k = erasureKeeps();
    expect(k.map((x) => x.what)).toEqual(["The terms a person signed and their signature", "The hash-chained audit log and ledger", "A name where it signed: the engine's approvals, a payment's reasons (payment.rationale), signed_by in the monthly reports", `The bookkeeping (${STATUTORY_TABLES.length} kinds of record)`]);
    expect(k[2]!.why).toMatch(/^The name is part of the record of who approved \(the passkey signs the terms' hash; the name is kept beside it\), and the audit rows are hash-chained/);
    expect(JSON.stringify(erasureKeeps()) + JSON.stringify(erasureKeeps(true))).not.toMatch(/signature covers|handtekening dekt/i);
    expect(k[3]!.how_long).toContain(`${ARCHIVE_YEARS} years`);
    expect(erasureKeeps(true)).toHaveLength(4);
  });

  it("every table the purge leaves has its row, in English and Dutch: a new one in KEPT_PAST_PURGE cannot be missed", () => {
    for (const lang of [false, true]) {
      const tables = retention(lang).map((r) => r.table).filter(Boolean).sort();
      expect(tables).toEqual(Object.keys(KEPT_PAST_PURGE).sort());
    }
    expect(retention().find((r) => r.table === "pilot_kyb")!.how_long).toBe("To 31 December of the seventh year after the check");
    // A pilot in 5 minutes is a test company that lasts up to 7 days, not 24 hours.
    expect(retention().find((r) => r.table === "try_companies")!.how_long).toBe("Its data: 24 hours for the demo, up to 7 days for a pilot in 5 minutes");
  });

  it("what is encrypted with the company's own key, what is not, and what the purge does with the keys", async () => {
    const s = sealedData(), all = JSON.stringify(s);
    for (const t of ["tenant_deks", "sealed_files", "engine_file_keys", "bank_files", "filed_payouts"]) expect(all).toContain(t);
    for (const t of FILE_KEY_TABLES.filter((x) => x !== "file_seal_state")) expect(all).toContain(t);
    expect(s.find((x) => x.what.startsWith("Bank files"))).toMatchObject({ sealed: false, how: expect.stringMatching(/^Not encrypted by Purser/) });
    expect(s[0]!.purge).toMatch(/^Their keys first.*once the backups' 30 days are over; the nightly sealed copy .*no end date yet$/);
    // The text read from an invoice is not encrypted, the whole of it, full IBAN included.
    expect(s.find((x) => x.what.startsWith("What was read"))).toMatchObject({ sealed: false, what: expect.stringContaining("the full IBAN") });
    expect(all).not.toContain("last four");
    expect(SEALED_SAID.en).toBe("Encrypted with your company's own key; Purser can open them to do its work; not end to end.");
    expect(all).not.toMatch(/end-to-end/i);
    expect(sealedData(true)).toHaveLength(s.length);
    const r = (await c.req("GET", "/v1/records/data?lang=nl", { key: A.session })).json as { sealed: unknown[]; sealed_said: string };
    expect([r.sealed.length, r.sealed_said]).toEqual([s.length, SEALED_SAID.nl]);
  });

  it("how a person normally works: says when it starts, and never that the guard always sees somebody else", () => {
    const { attacks, limits } = JSON.parse(readFileSync("docs/security/behaviour-eval.json", "utf8")) as { attacks: Record<string, { planted: number; found: number }>; limits: { min_span_days: number } };
    // The committed measurement misses some: while it does, the words say so.
    expect(Object.values(attacks).some((a) => a.found < a.planted)).toBe(true);
    const kind = (nl: boolean) => retention(nl).find((r) => r.kind.startsWith(nl ? "Hoe iemand, een API-sleutel" : "How a person, an API key"))!.kind;
    const weeks = limits.min_span_days / 7;
    for (const words of [USUAL_WAY_LINE, kind(false)]) { expect(words).toMatch(/can notice .*not always/); expect(words).toContain(`after about ${weeks} weeks of use`); expect(words).not.toMatch(/So it sees|lets the guard see/); }
    expect(kind(true)).toMatch(/kan de bewaker merken .*niet altijd/);
    expect(kind(true)).toContain(`na ongeveer ${weeks} weken gebruik`);
  });
});
