// A stand-in AFAS administration. Field names, enums and lengths are checked against AFAS's own published file
// (test/fixtures/afas/openapi-subset.json); amounts and flags are strings, as in AFAS's own samples. That a creditor's
// line shows the creditor's number as its account, and the sign of an outstanding bill, is this stand-in's own reading,
// not proof. Test data only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { HttpRequest, HttpResponse } from "../../src/erp/connector.js";
import type { Json } from "./shape.js";
import { cents, euros, reply, StandIn } from "./standIn.js";

type Field = { type?: string; enum?: string[]; maxLength?: number };
const SPEC = JSON.parse(readFileSync(resolve(import.meta.dirname, "../fixtures/afas/openapi-subset.json"), "utf8")) as { entry: Record<string, Field>; line: Record<string, Field>; rows: Record<string, Record<string, Field>> };
const wrongFields = (spec: Record<string, Field>, o: Json) => Object.entries(o).flatMap(([k, v]) => {
  const f = spec[k];
  if (!f) return [`${k}: not a field AFAS knows`];
  return typeof v !== "string" || (f.maxLength && v.length > f.maxLength) || (f.enum && !f.enum.includes(v)) ? [`${k}: ${JSON.stringify(v)} does not fit`] : [];
});

export class FakeAfas extends StandIn {
  readonly rows: Record<string, Json[]> = {
    Profit_Accounts: ["6200", "6900", "6800", "1200", "1500"].map((Account) => ({ Account, Description: `Account ${Account}`, Blocked: false })),
    Profit_Creditor: [], Profit_Creditor_Invoices: [], Profit_Transactions: [],
  };
  /** Added to the creditor's line as it is stored, in cents. */
  totalOff = 0;
  private entry = 48000;

  creditor(c: { id: string; name: string; iban?: string; vat?: string; blocked?: boolean }) { this.rows.Profit_Creditor!.push({ CreditorId: c.id, CreditorName: c.name, IBAN: c.iban ?? "", "Btw-nummer": c.vat ?? "", Blocked: c.blocked ?? false, TempBlocked: false }); return c.id; }
  bill(b: { creditor: string; number: string; gross: number; paid?: number; blocked?: boolean; unit?: number }) {
    const UnitId = b.unit ?? 1;
    this.rows.Profit_Creditor_Invoices!.push({ UnitId, CreditorId: b.creditor, InvoiceNr: b.number, CurrencyId: "EUR", AmtInvoice: euros(-b.gross), ExpDate: "2026-12-02T00:00:00Z", Blocked: b.blocked ?? false });
    const row = (AmtDebit: number, AmtCredit: number) => this.rows.Profit_Transactions!.push({ UnitId, EntryNo: ++this.entry, SeqNo: 1, AccountNo: b.creditor, AmtDebit: euros(AmtDebit), AmtCredit: euros(AmtCredit), InvoiceId: b.number, VoucherNo: "by hand" });
    row(0, b.gross);
    if (b.paid) row(b.paid, 0);
    return `${b.creditor}/${b.number}`;
  }
  entries() { return [...new Set(this.rows.Profit_Transactions!.map((r) => r.EntryNo))].length; }
  private bad(externalMessage: string, status = 500): HttpResponse { this.refused.push(externalMessage); return reply({ externalMessage, errorNumber: 0, profitLogReference: "SECRET-LOG" }, status); }

  protected answer(req: HttpRequest): HttpResponse {
    if (req.headers.authorization !== "Bearer test-token") return this.bad("Unauthorized", 401);
    const u = new URL(req.url);
    const name = u.pathname.split("/").pop()!;
    if (req.method === "GET") {
      const q = u.searchParams;
      const fields = q.get("filterfieldids")?.split(",") ?? [];
      const values = q.get("filtervalues")?.split(",") ?? [];
      for (const f of [...fields, q.get("orderbyfieldids")!]) if (!SPEC.rows[name]![f]) return this.bad(`Unknown field ${f}`, 400);
      const rows = this.rows[name]!.filter((r) => fields.every((f, i) => String(r[f] ?? "") === values[i]));
      const unknown = rows.flatMap((r) => Object.keys(r)).filter((k) => !SPEC.rows[name]![k]);
      if (unknown.length) throw new Error(`the stand-in's own ${name} has unknown fields: ${unknown.join(", ")}`);
      return reply({ skip: Number(q.get("skip")), take: Number(q.get("take")), rows: rows.slice(Number(q.get("skip")), Number(q.get("skip")) + Number(q.get("take"))) });
    }
    const el = (JSON.parse(req.body as string) as { FiEntryPar: { Element: { Fields: Json; Objects: { FiEntries: { Element: { Fields: Record<string, string> }[] } } } } }).FiEntryPar.Element;
    const lines = el.Objects.FiEntries.Element.map((x) => x.Fields);
    const wrong = [...wrongFields(SPEC.entry, el.Fields), ...lines.flatMap((l) => wrongFields(SPEC.line, l))];
    if (wrong.length) return this.bad(wrong.join("; "));
    if (lines.reduce((s, l) => s + cents(l.AmDe) - cents(l.AmCr), 0) !== 0) return this.bad("Entry is not balanced");
    const EntryNo = ++this.entry;
    for (const [i, l] of lines.entries()) {
      const off = l.VaAs === "3" ? this.totalOff : 0;
      this.rows.Profit_Transactions!.push({ UnitId: Number(el.Fields.UnId), EntryNo, SeqNo: i + 1, JournalId: el.Fields.JoCo, AccountNo: l.AcNr, AmtDebit: Number(l.AmDe), AmtCredit: cents(l.AmCr) ? euros(cents(l.AmCr) + off) : 0, InvoiceId: l.InId ?? "", VoucherNo: l.BpNr });
      if (l.VaAs === "3" && cents(l.AmCr)) this.rows.Profit_Creditor_Invoices!.push({ UnitId: Number(el.Fields.UnId), CreditorId: l.AcNr, InvoiceNr: l.InId, CurrencyId: "EUR", AmtInvoice: euros(-cents(l.AmCr)), ExpDate: l.DaEx, Blocked: l.BlPa === "1" });
    }
    return reply({ results: { FiEntryPar: { UnId: el.Fields.UnId, EnNo: String(EntryNo) } } }, 201);
  }
}
