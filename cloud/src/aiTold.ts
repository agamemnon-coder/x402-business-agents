// Each person was told what the AI gets wrong (24 Dec 2026; docs/compliance/ai-literacy.md). One card on Home, five short
// sentences without a figure, and "I have read this": kept as the person's own security event (ai.told) with the
// version of the text, as the privacy notice is (./app.ts POST /v1/auth/enrol). Another text is another version and asks
// again. It says "told", never "trained": a click is no knowledge. Not having read it blocks nothing. No table of its own.
import { randomToken } from "./crypto.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** The text a person reads. Change a word, change the version: everyone is asked again (test/ai-told.test.ts pins the two together). */
export const AI_TOLD = {
  version: "2026-12-24",
  en: ["The AI can misread an amount or a VAT code.", "Text inside an invoice can fool it.", "Its advice is not a decision: fixed rules check it, and a person signs above your limits.",
    "Read the payee, the account and the amount before you use Face ID.", "Something wrong? An owner or whoever approves can stop all payments in Settings."],
  nl: ["De AI kan een bedrag of btw-code verkeerd lezen.", "Tekst in een factuur kan de AI misleiden.", "Het advies van de AI is geen besluit: vaste regels controleren het, en boven je limieten tekent een mens.",
    "Lees de ontvanger, de rekening en het bedrag voordat je Face ID gebruikt.", "Klopt er iets niet? Een eigenaar of wie goedkeurt, kan bij Instellingen alle betalingen stoppen."],
} as const;
export const TOLD_KIND = "ai.told";

export interface Told { at: string; version: string }

/** When each person last said they read it, and which version. Only what the person recorded themselves: the actor. */
export async function toldOf(sql: Sql, tenantId: string, userId?: string): Promise<Map<string, Told>> {
  const rows = await new TenantDb(sql, tenantId).select<{ actor: string; at: string; detail_json: string }>("security_events", { kind: TOLD_KIND, ...(userId ? { actor: userId } : {}) }, { order: ["at"] });
  return new Map(rows.map((r) => [r.actor, { at: r.at, version: String((JSON.parse(r.detail_json) as { version?: unknown }).version) }]));
}

/** Records it for the signed-in person, once per version. False: not the text of today. */
export async function recordTold(sql: Sql, a: { tenantId: string; userId: string; version: string; now: Date }): Promise<Told | false> {
  if (a.version !== AI_TOLD.version) return false;
  const had = (await toldOf(sql, a.tenantId, a.userId)).get(a.userId);
  if (had?.version === a.version) return had;
  const db = new TenantDb(sql, a.tenantId), at = a.now.toISOString();
  await db.apply([db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at, kind: TOLD_KIND, actor: a.userId, detail_json: JSON.stringify({ version: a.version }) })]);
  return { at, version: a.version };
}
