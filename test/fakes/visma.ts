// A stand-in Visma eAccounting company. Every request body and answer is checked against Visma's own OpenAPI shapes
// (test/fixtures/visma/openapi-subset.json). What the file leaves open is this stand-in's own reading, not proof: which
// fields a $filter takes, and that a draft holds only cost rows. Test data only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { HttpRequest, HttpResponse } from "../../src/erp/connector.js";
import { shapeErrors, type Json } from "./shape.js";
import { cents, euros, reply, StandIn } from "./standIn.js";

const SPEC = JSON.parse(readFileSync(resolve(import.meta.dirname, "../fixtures/visma/openapi-subset.json"), "utf8")) as { schemas: Record<string, Json> };
export const guid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COLLECTIONS: Record<string, string> = { accounts: "AccountApi", vatcodes: "VatCodeApi", bankaccounts: "BankAccountApi", suppliers: "SupplierApi", supplierinvoicedrafts: "SupplierInvoiceDraftApi", supplierinvoices: "SupplierInvoiceApi", voucherdrafts: "VoucherDraftApi", vouchers: "VoucherApi", attachments: "AttachmentUploadApi" };

export class FakeVisma extends StandIn {
  readonly data: Record<string, Json[]> = {
    accounts: ["6200", "6900", "6800", "1200", "1600"].map((Number) => ({ Number, Name: `Account ${Number}`, FiscalYearId: guid(1), IsActive: true })),
    vatcodes: [{ Id: guid(21), Code: "21", Description: "Inkoop hoog", VatRate: 0.21 }],
    bankaccounts: [{ Id: guid(12), Name: "Airwallex", BankAccountType: 1, LedgerAccountNumber: 1200, IsActive: true }],
    suppliers: [], supplierinvoicedrafts: [], supplierinvoices: [], voucherdrafts: [], vouchers: [], attachments: [],
  };
  readonly payments: Json[] = [];
  pageSize = 1000;
  /** Added to a draft's total, in cents: the package adds up differently. */
  totalOff = 0;
  private next = 7000;

  supplier(s: Json) { const Id = guid(this.next++); this.data.suppliers!.push({ Id, TermsOfPaymentId: guid(30), IsActive: true, ...s }); return Id; }
  bill(b: { supplierId: string; number: string; gross: number; open?: number; paymentStatus?: number; status?: number; draftId?: string; currency?: string }) {
    const Id = guid(this.next++);
    this.data.supplierinvoices!.push({ Id, SupplierId: b.supplierId, InvoiceNumber: b.number, DueDate: "2026-12-02T00:00:00Z", CurrencyCode: b.currency ?? "EUR", TotalAmount: euros(b.gross), RemainingAmount: euros(b.open ?? b.gross), RemainingAmountInvoiceCurrency: euros(b.open ?? b.gross), Status: b.status ?? 1, PaymentStatus: b.paymentStatus ?? 3, IsCreditInvoice: false, CreatedFromDraftId: b.draftId ?? null });
    return Id;
  }
  /** What the bookkeeper does: the draft becomes a booked bill with an id of its own. */
  convert(draftId: string) {
    const d = this.data.supplierinvoicedrafts!.find((x) => x.Id === draftId)!;
    this.data.supplierinvoicedrafts = this.data.supplierinvoicedrafts!.filter((x) => x !== d);
    const id = this.bill({ supplierId: d.SupplierId as string, number: d.InvoiceNumber as string, gross: cents(d.TotalAmount), draftId });
    this.data.supplierinvoices!.find((x) => x.Id === id)!.Vat = d.Vat;
    return id;
  }

  private bad(status: number, DeveloperErrorMessage: string): HttpResponse { this.refused.push(DeveloperErrorMessage); return reply({ ErrorCode: 4000, DeveloperErrorMessage, ErrorId: guid(9) }, status); }
  private checked(schema: string, x: Json): Json {
    const wrong = shapeErrors("Visma eAccounting", SPEC.schemas[schema]!, x);
    if (wrong.length) throw new Error(`the stand-in's own answer is not a ${schema}: ${wrong.join("; ")}`);
    return x;
  }
  private matches(filter: string, x: Json): boolean {
    return filter.split(" and ").every((f) => {
      const text = /^contains\((\w+),'(.*)'\)$/.exec(f);
      if (text) return String(x[text[1]!] ?? "").includes(text[2]!);
      const [, field, op, value] = /^(\w+) (eq|gt) (.+)$/.exec(f)!;
      const v = value!.replace(/^'|'$/g, "").replace(/''/g, "'");
      return op === "gt" ? Number(x[field!]) > Number(v) : String(x[field!]) === v;
    });
  }

  protected answer(req: HttpRequest): HttpResponse {
    if (req.headers.authorization !== "Bearer test-token") return this.bad(401, "Unauthorized");
    const u = new URL(req.url);
    const [, , collection, id, action] = u.pathname.split("/") as [string, string, string, string?, string?];
    const all = this.data[collection]!;
    const schema = COLLECTIONS[collection]!;
    if (req.method === "GET") {
      if (id) { const x = all.find((y) => y.Id === id); return x ? reply(this.checked(schema, x)) : this.bad(404, "Not found"); }
      const rows = all.filter((x) => !u.searchParams.get("$filter") || this.matches(u.searchParams.get("$filter")!, x)).map((x) => this.checked(schema, x));
      const page = Number(u.searchParams.get("$page"));
      return reply({ Meta: { CurrentPage: page, PageSize: this.pageSize, TotalNumberOfPages: Math.ceil(rows.length / this.pageSize), TotalNumberOfResults: rows.length, ServerTimeUtc: "2026-12-24T10:00:00Z" }, Data: rows.slice((page - 1) * this.pageSize, page * this.pageSize) });
    }
    const body = JSON.parse(req.body as string) as Json;
    const wrong = shapeErrors("Visma eAccounting", SPEC.schemas[action === "payments" ? "InvoicePaymentApi" : schema]!, body);
    if (wrong.length) return this.bad(400, wrong.join("; "));
    if (action === "payments") {
      const bill = all.find((x) => x.Id === id);
      if (!bill || cents(body.PaymentAmount) > cents(bill.RemainingAmountInvoiceCurrency)) return this.bad(400, "Payment exceeds the remaining amount");
      const left = euros(cents(bill.RemainingAmountInvoiceCurrency) - cents(body.PaymentAmount));
      Object.assign(bill, { RemainingAmount: left, RemainingAmountInvoiceCurrency: left, PaymentStatus: left ? 5 : 6 });
      this.payments.push(body);
      return reply(body, 201);
    }
    const made = { ...body, Id: guid(this.next++), ...(collection === "supplierinvoicedrafts" ? { TotalAmount: euros(cents(body.TotalAmount) + this.totalOff) } : {}) };
    all.push(made);
    return reply(made, 201);
  }
}
