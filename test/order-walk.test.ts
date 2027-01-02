// A random walk over purchase orders and bills (1 January 2027): orders recorded, goods in, orders closed, bills that name none, one or several
// orders, links by a person and their taking back, in any order, with a recount of its own beside it. After every step: of no order is more
// ready or paid than came in on it, every bill that the order check ever held is ready on one order that it names or that a person said, and
// closing an order lets no held bill go. The recount never asks the code under test which order a bill is about. Made-up names, no network.
import { describe, expect, it } from "vitest";
import { linkedOrder } from "../src/ap/purchaseOrders.js";
import { caseWorld, SUPPLIERS } from "./support/caseWorld.js";

// Short, and each of these three finds a fault that was there once: a closing that frees a bill (1, 10), and a draw that stays on another order (6).
const SEEDS = [1, 6, 10], STEPS = 34, person = "Sanne";
/** The same numbers on every machine. */
const dice = (seed: number) => { let s = seed * 2654435761 >>> 0; return (n: number): number => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) % n; }; };
const eur = (n: number) => `${n}.00`;

async function walk(seed: number): Promise<{ steps: string[]; closed: number; links: number; waited: number; ready: number }> {
  const w = caseWorld({ suppliers: ["hout"] }), d = dice(seed), pick = <T>(xs: readonly T[]): T | undefined => xs[d(xs.length)];
  const numbers = ["PO-118", "PO-119", "PO-120", "PO-900"], orders = new Map<string, { ordered: number; came: number; open: boolean }>();
  const bills = new Map<string, { total: number; names: string[]; said: string | null; held: boolean }>(), steps: string[] = [], count = { closed: 0, links: 0, waited: 0, ready: 0 };
  const status = (id: string) => w.view(id).status, open = () => [...orders].filter(([, o]) => o.open).map(([po]) => po), say = (o: Parameters<typeof w.host.recordOrder>[0]) => w.host.recordOrder(o);
  for (let n = 0; n < STEPS; n++) {
    const before = new Map([...bills.keys()].map((id) => [id, status(id)])), kind = d(12);
    let did = "";
    if (kind < 2) {
      const po = pick(numbers.filter((x) => !orders.has(x))), ordered = 100 * (2 + d(7));
      if (po) { did = `add ${po} ${ordered}`; expect(await say({ person, do: "add", po_no: po, vendor: SUPPLIERS.hout.name, currency: "EUR", amount: eur(ordered) })).toMatchObject({ ok: true }); orders.set(po, { ordered, came: 0, open: true }); }
    } else if (kind < 5) {
      const po = pick(open()), amount = 100 * (1 + d(4));
      if (po) { did = `receive ${po} ${amount}`; if ((await say({ person, do: "receive", po_no: po, amount: eur(amount) })).ok) orders.get(po)!.came += amount; }
    } else if (kind < 6) {
      const po = pick(open());
      if (po) { did = `close ${po}`; expect(await say({ person, do: "close", po_no: po })).toMatchObject({ ok: true }); orders.get(po)!.open = false; count.closed++; }
    } else if (kind < 9 && bills.size < 9) {
      const names = numbers.filter(() => d(3) === 0), total = 100 * (1 + d(5)) - bills.size;
      did = `bill ${total} ${names.join("+")}`;
      const id = await w.file({ who: "hout", no: `HL-${seed}${String(n).padStart(3, "0")}`, total: eur(total), more: names.length ? [`Your order: ${names.join(" and ")}`] : [] });
      bills.set(id, { total, names, said: null, held: false });
    } else if (kind < 11) {
      const id = pick([...bills.keys()].filter((x) => status(x) === "needs_review")), po = pick(open());
      if (id && po) { did = `link ${id} ${po}`; if ((await say({ person, do: "link", po_no: po, invoice_id: id })).ok) { bills.get(id)!.said = po; count.links++; } }
    } else {
      const id = pick([...bills].filter(([, b]) => b.said).map(([x]) => x));
      if (id) { did = `unlink ${id}`; if ((await say({ person, do: "unlink", invoice_id: id })).ok) bills.get(id)!.said = null; }
    }
    if (!did) continue;
    steps.push(did);
    const ctx = `seed ${seed}: ${steps.join(", ")}`, used = new Map<string, number>();
    for (const [id, b] of bills) {
      const now = status(id), v = w.view(id);
      if (v.findings.some((f) => f.level === "review" && (f.code === "amount_not_expected" || f.code === "order_closed"))) { if (!b.held) count.waited++; b.held = true; }
      if (did.startsWith("close") && before.get(id) === "needs_review") expect(now, `${id} was let go by a closing. ${ctx}`).toBe("needs_review");
      if (b.said === null) expect(linkedOrder(w.db, id), `${id} has a link that nobody made. ${ctx}`).toBeNull();
      if (now !== "ready") continue;
      const row = w.db.prepare("SELECT po_no, cents FROM purchase_order_invoices WHERE invoice_id = ?").get(id) as { po_no: string; cents: number } | undefined;
      // One that never waited, of a supplier with no open order then, is no bill of an order.
      if (!row) { expect(b.held, `${id} is ready on no order. ${ctx}`).toBe(false); continue; }
      if (b.held) { count.ready++; expect([...b.names, b.said], `${id} is ready on an order nobody named. ${ctx}`).toContain(row.po_no); }
      expect(row.cents, ctx).toBe(b.total * 100); used.set(row.po_no, (used.get(row.po_no) ?? 0) + b.total);
    }
    for (const [po, sum] of used) expect(sum, `more is ready on ${po} than came in. ${ctx}`).toBeLessThanOrEqual(orders.get(po)!.came);
  }
  return { steps, ...count };
}

describe("orders and bills in any order of events", () => {
  it("no order carries more than came in on it, and a closing lets no held bill go", async () => {
    const all: Awaited<ReturnType<typeof walk>>[] = []; for (const seed of SEEDS) all.push(await walk(seed));
    // The walk went where it should: closings, links, bills that waited, and bills that were let go for a good reason.
    const sum = (k: "closed" | "links" | "waited" | "ready") => all.reduce((n, x) => n + x[k], 0);
    expect({ closed: sum("closed") > 5, links: sum("links") > 4, waited: sum("waited") > 12, ready: sum("ready") > 8 }, JSON.stringify(all.map(({ steps, ...c }) => ({ n: steps.length, ...c })))).toEqual({ closed: true, links: true, waited: true, ready: true });
  }, 60_000);
});
