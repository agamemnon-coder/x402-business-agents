// npm run po -- add <po_no> <vendor> <currency> <amount> | receive <po_no> <amount> | close <po_no> | list
// npm run po -- import <orders.csv> [--source <system>]   an ERP's CSV export (po_no, vendor, currency, amount[, received]):
//   all of it or nothing (src/ap/purchaseOrders.ts importPurchaseOrdersCsv)
// Purchase orders and goods receipts (P13-011, src/ap/purchaseOrders.ts) on this ledger (KIT11_DB): an invoice that
// names an open order of its supplier is checked against what was received. Written as "human" in the audit log, by
// PURSER_USER or "operator".
import { readFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { addPurchaseOrder, closePurchaseOrder, importPurchaseOrdersCsv, PoRefused, recordReceipt } from "../ap/purchaseOrders.js";

const [cmd, ...a] = process.argv.slice(2);
const db = openDb(process.env.KIT11_DB ?? "data/kit11.sqlite");
const by = (process.env.PURSER_USER ?? "operator").slice(0, 80);
const now = new Date();
try {
  if (cmd === "add" && a.length === 4) addPurchaseOrder(db, { po_no: a[0]!, vendor: a[1]!, currency: a[2]!, amount: a[3]!, by }, now);
  else if (cmd === "receive" && a.length === 2) recordReceipt(db, { po_no: a[0]!, amount: a[1]!, by }, now);
  else if (cmd === "close" && a.length === 1) closePurchaseOrder(db, { po_no: a[0]!, by }, now);
  else if (cmd === "import" && a.length >= 1) {
    const i = a.indexOf("--source");
    const r = importPurchaseOrdersCsv(db, readFileSync(a[0]!, "utf8"), { by, source: i >= 0 ? a[i + 1] ?? "csv" : "csv" }, now);
    console.log(`imported ${r.added} order(s), ${r.received} with a receipt`);
  }
  else if (cmd !== "list") { console.error("usage: npm run po -- add <po_no> <vendor> <currency> <amount> | receive <po_no> <amount> | close <po_no> | import <orders.csv> [--source <system>] | list"); process.exit(2); }
  for (const o of db.prepare("SELECT po_no, vendor, currency, ordered_cents, received_cents, status FROM purchase_orders ORDER BY po_no").all() as { po_no: string; vendor: string; currency: string; ordered_cents: number; received_cents: number; status: string }[]) {
    console.log(`${o.status.padEnd(6)} ${o.po_no}  ${o.vendor}  ${o.currency} ${(o.received_cents / 100).toFixed(2)} of ${(o.ordered_cents / 100).toFixed(2)} received`);
  }
} catch (e) {
  if (e instanceof PoRefused) { console.error(`refused: ${e.message}`); process.exit(1); }
  throw e;
}
