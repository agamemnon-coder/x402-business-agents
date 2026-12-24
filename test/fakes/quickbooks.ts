// A stand-in QuickBooks Online company. The field names it takes are those of Intuit's published schema (minor version
// 75, Finance.xsd); which of them a create needs, and what a query may filter on, is this stand-in's own reading, not
// proof. Test data only.
import type { HttpRequest, HttpResponse } from "../../src/erp/connector.js";
import type { Json } from "./shape.js";
import { cents, euros, reply, StandIn } from "./standIn.js";

const COMMON = ["TxnDate", "DocNumber", "PrivateNote", "CurrencyRef", "Line"];
const FIELDS: Record<string, string[]> = {
  Vendor: ["DisplayName", "CompanyName", "CurrencyRef", "PrimaryEmailAddr"],
  Bill: [...COMMON, "VendorRef", "DueDate", "GlobalTaxCalculation"],
  BillPayment: [...COMMON, "VendorRef", "PayType", "CheckPayment", "TotalAmt"],
  JournalEntry: COMMON,
};
const PERCENT: Record<string, number> = { "21": 21, "9": 9 };

export class FakeQuickbooks extends StandIn {
  readonly data: Record<string, Json[]> = {
    Account: [["91", "6200", "Expense"], ["92", "6900", "Expense"], ["93", "6800", "Expense"], ["94", "1200", "Bank"]].map(([Id, AcctNum, AccountType]) => ({ Id, AcctNum, AccountType, Name: `Account ${AcctNum}`, Active: true })),
    TaxCode: [{ Id: "21", Name: "21%", Description: "Purchases high" }], Vendor: [], Bill: [], BillPayment: [], JournalEntry: [],
  };
  /** Added to a bill's total, in cents. */
  totalOff = 0;
  /** Off: a repeat of a requestid makes a second one, so only the connector's own look-up protects. */
  keepsRequestIds = true;
  private readonly requests = new Map<string, HttpResponse>();
  private next = 7000;
  add(entity: string, x: Json) { const Id = String(this.next++); this.data[entity]!.push({ Id, ...x }); return Id; }
  bill(b: { vendorId: string; vendor?: string; number: string; gross: number; open?: number; currency?: string }) {
    return this.add("Bill", { DocNumber: b.number, DueDate: "2026-12-02", TotalAmt: euros(b.gross), Balance: euros(b.open ?? b.gross), VendorRef: { value: b.vendorId, name: b.vendor ?? "Voorbeeld BV" }, CurrencyRef: { value: b.currency ?? "EUR" } });
  }
  private bad(status: number, code: string, Message: string): HttpResponse { this.refused.push(Message); return reply({ Fault: { Error: [{ Message, Detail: "SECRET DETAIL", code }], type: "ValidationFault" } }, status); }

  protected answer(req: HttpRequest): HttpResponse {
    if (req.headers.authorization !== "Bearer test-token") return this.bad(401, "3200", "AuthenticationFailed");
    const u = new URL(req.url);
    const [path, id] = u.pathname.split("/").slice(4) as [string, string?];
    if (path === "query") {
      const [, entity, where, start, max] = /^SELECT \* FROM (\w+)(?: WHERE (.+?))? STARTPOSITION (\d+) MAXRESULTS (\d+)$/.exec(u.searchParams.get("query")!)!;
      const cond = where ? /^(\w+) (=|>) '(.*)'$/.exec(where)! : null;
      const v = cond?.[3]!.replace(/\\(.)/g, "$1");
      const rows = this.data[entity!]!.filter((x) => !cond || (cond[2] === "=" ? String(x[cond[1]!]) === v : Number(x[cond[1]!]) > Number(v))).slice(Number(start) - 1, Number(start) - 1 + Number(max));
      return reply({ QueryResponse: rows.length ? { [entity!]: rows } : {} });
    }
    const entity = Object.keys(FIELDS).find((e) => e.toLowerCase() === path)!;
    if (req.method === "GET") { const x = this.data[entity]!.find((y) => y.Id === id); return x ? reply({ [entity]: x }) : this.bad(400, "610", "Object Not Found"); }
    const key = u.searchParams.get("requestid")!;
    if (!key || key.length > 50) return this.bad(400, "2020", "requestid missing or too long");
    if (this.keepsRequestIds && this.requests.has(key)) return this.requests.get(key)!;
    const body = JSON.parse(req.body as string) as Json;
    const unknown = Object.keys(body).filter((k) => !FIELDS[entity]!.includes(k));
    if (unknown.length || String(body.DocNumber ?? "").length > 21) return this.bad(400, "2010", `Request has invalid or unsupported property: ${unknown.join(", ")}`);
    const lines = (body.Line ?? []) as { Amount: number; AccountBasedExpenseLineDetail?: { TaxCodeRef: { value: string } }; LinkedTxn?: { TxnId: string }[] }[];
    if (entity === "Vendor" && this.data.Vendor!.some((x) => x.DisplayName === body.DisplayName)) return this.bad(400, "6240", "Duplicate Name Exists Error");
    if (entity === "Bill") {
      const total = lines.reduce((s, l) => s + cents(l.Amount) + Math.round((cents(l.Amount) * (PERCENT[l.AccountBasedExpenseLineDetail!.TaxCodeRef.value] ?? 0)) / 100), this.totalOff);
      Object.assign(body, { TotalAmt: euros(total), Balance: euros(total) });
    }
    if (entity === "BillPayment") for (const l of lines) {
      const bill = this.data.Bill!.find((b) => b.Id === l.LinkedTxn![0]!.TxnId)!;
      bill.Balance = euros(cents(bill.Balance) - cents(l.Amount));
    }
    const res = reply({ [entity]: { ...body, Id: this.add(entity, body) } });
    this.requests.set(key, res);
    return res;
  }
}
