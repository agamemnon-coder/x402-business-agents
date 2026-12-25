// Whose card is it? The one rule, for the routes that act on cards (./agentCards.ts) and for a company's export
// (./privacy.ts, ./exports.ts). All companies' cards are at one shared sandbox account, so a row in agent_cards gives
// the card to its company only when that company's own signed issue action made it (an outside reading, 24 Dec 2026).
import type { Sql } from "./store.js";

/** This company's own signed action made the card: what makes a row of agent_cards more than a note ("adopted" rows are none). */
export const madeHere = (t: string) => `EXISTS (SELECT 1 FROM card_actions a WHERE a.tenant_id = ${t}.tenant_id AND a.sha256 = ${t}.action_sha256 AND a.kind = 'issue')`;
/** A row that gives the card to its company: made here, and held by no other company. */
export const OWNED = `${madeHere("agent_cards")} AND NOT EXISTS (SELECT 1 FROM agent_cards o WHERE o.card_id = agent_cards.card_id AND o.tenant_id <> agent_cards.tenant_id AND ${madeHere("o")})`;

const noTable = (e: unknown) => /no such table/i.test(e instanceof Error ? e.message : String(e));

const cleared = new WeakSet<Sql>();
/**
 * Removes the rows the old code wrote for cards it matched by nickname, with what was read of those cards. An export
 * of such a company built before this may hold the card: it ends now (its sweep takes the parts). Nothing writes an
 * "adopted" row any more; asked once an isolate, because an isolate of the old code may still have written one.
 */
export async function dropAdoptions(sql: Sql): Promise<void> {
  if (cleared.has(sql)) return;
  const adopters = "SELECT tenant_id FROM agent_cards WHERE action_sha256 = 'adopted'";
  try {
    if (await sql.first(`${adopters} LIMIT 1`)) await sql.batch([
      { sql: `UPDATE exports SET expires_at = created_at WHERE status IN ('ready', 'building') AND tenant_id IN (${adopters})` },
      { sql: `DELETE FROM card_reads WHERE tenant_id IN (${adopters})` },
      { sql: "DELETE FROM agent_cards WHERE action_sha256 = 'adopted'" },
    ]);
  } catch (e) { if (!noTable(e)) throw e; }
  cleared.add(sql);
}

const WITHHELD = "[withheld]";
const WHY = "This action names a card that is not one your company issued. The card's ids and what was answered about it are withheld, so action_json here is not the text that sha256 was taken over.";
type Row = Record<string, unknown>;
const parsed = (v: unknown): Row | null => { try { const j = JSON.parse(String(v)) as unknown; return j && typeof j === "object" && !Array.isArray(j) ? j as Row : null; } catch { return null; } };

/** One signed action as its company's export gives it: whole, or without what it says of cards the company does not own. */
function exportedAction(r: Row, own: ReadonlySet<string>): Row {
  const a = parsed(r.action_json), mine = (id: unknown) => typeof id === "string" && own.has(id);
  const ids = a ? [a.card_id ?? null, ...(Array.isArray(a.card_ids) ? a.card_ids : [])].filter((x) => x !== null) : [];
  if (a && ids.every(mine)) return r;
  const res = parsed(r.result_json);
  return {
    ...r,
    action_json: a ? JSON.stringify({ ...a, card_id: a.card_id == null || mine(a.card_id) ? a.card_id ?? null : WITHHELD, card_ids: Array.isArray(a.card_ids) ? a.card_ids.map((x) => (mine(x) ? x : WITHHELD)) : null }) : WITHHELD,
    // Of the answer only that it ran and why not: the rest (last four, limits, purchases) is about the card.
    result_json: r.result_json == null ? null : JSON.stringify({ ...Object.fromEntries(["status", "kind", "agent", "sha256", "reason", "code"].flatMap((k) => (res && k in res ? [[k, res[k]]] : []))), card: WITHHELD }),
    withheld: WHY,
  };
}

/** What an action that ran answered, for the sign route's repeat: the same rule as the export, so nothing the export withholds is said there. */
export async function storedAnswer(sql: Sql, tenantId: string, r: { action_json: string; result_json: string | null }): Promise<Row> {
  const own = new Set((await sql.all<{ card_id: string }>(`SELECT card_id FROM agent_cards WHERE tenant_id = ? AND ${OWNED}`, [tenantId])).map((x) => x.card_id));
  const said = exportedAction({ action_json: r.action_json, result_json: r.result_json }, own);
  return { ...(parsed(said.result_json) ?? {}), ...(said.withheld ? { withheld: said.withheld } : {}) };
}

/** The company's agent_cards or card_actions rows for its export: never another company's card. */
export async function exportCardRows(sql: Sql, tenantId: string, table: "agent_cards" | "card_actions"): Promise<Row[]> {
  const cards = await sql.all<Row>(`SELECT * FROM agent_cards WHERE tenant_id = ? AND ${OWNED} ORDER BY rowid`, [tenantId]);
  if (table === "agent_cards") return cards;
  const own = new Set(cards.map((r) => String(r.card_id)));
  return (await sql.all<Row>("SELECT * FROM card_actions WHERE tenant_id = ? ORDER BY rowid", [tenantId])).map((r) => exportedAction(r, own));
}
