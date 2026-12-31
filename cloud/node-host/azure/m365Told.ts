// What Microsoft 365 did not bring or did not take, told to every owner (./m365Mail.ts, ./m365Files.ts): an invoice that does not come is
// one nobody in the company sees, and the count on the Connections page is only for who looks there. Once a day at most for each kind.
import { bump } from "../../src/auth.js";
import { logEvent } from "../../src/log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../../src/ownerNotice.js";
import type { Sql } from "../../src/store.js";

/** What passes at Microsoft is waited for this many times more, once an hour: two weeks. */
export const HOURLY_TRIES = 14 * 24;

/** What did not work in this run: just late (`waits`), and now given up. */
export interface Missed { waits: number; given_up: number }

/** `detail`: counts and nothing else. Never throws: the run goes on, and the log has it. */
export async function tellMissed(d: { sql: Sql; tell: OwnerNoticeEnv }, tenantId: string, kind: `m365.${string}`, say: string, detail: Record<string, string>, now: Date): Promise<void> {
  try {
    if ((await bump(d.sql, `${kind}:${tenantId}`, Math.floor(now.getTime() / 86_400_000) * 86_400, 1)) !== 1) return;
    await tellEveryOwner(d.tell, tenantId, { kind, actor: "purser", hook: `security.${kind.replace(".", "_")}`, detail, say: `${say}\n\nThis notice approves nothing and carries no link.` }, now);
  } catch (e) { logEvent("error", "m365_untold", { tenant: tenantId, kind, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
}
