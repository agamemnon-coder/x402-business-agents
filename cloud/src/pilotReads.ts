// Claude's pilot allowance (12 Dec 2026; docs/pilot/sandbox.md): a pilot company has Claude read 100 of its invoices.
// Since 21 Dec 2026 at least OWN_RESERVED of them are kept for its own (upload, mail, typed in, AI submit): the practice
// invoices Purser generates take at most the rest, then its parser reads them. Counted per document in D1 (claude_reads,
// migrations 0028_pilot_program.sql and 0042_pilot_end.sql), every query with the company's id (invariant 4).
//
//   counted      an invoice read is the engine's upload action (src/engine/host.ts withClaude, task
//                "engine.upload:<16 hex of the document>", or "engine.practice:<...>" for a generated one). Its row is
//                claimed before Claude is asked, in one INSERT that also checks the count is under 100 (atomic: two
//                reads racing cannot both take the 100th), and given back when Claude was not asked after all (the caps
//                refused, the reservation failed, the company chose to read without AI meanwhile, or the action made no
//                call: the same file again). It counts once Claude's calls for it cost something.
//   not counted  an invoice Purser wrote itself ("engine.compose:<...>": the trial's test copy) and an action on an
//                invoice already filed (a payment proposed, a duplicate cleared): Claude is asked, under the money caps.
//   without AI   a company that chose to read without AI (company_claude) is asked for nothing: the choice is read
//                before the reservation, before every try while it waits for a turn, and once more when it is granted.
//   after 100    Claude reads no further invoice of the company, and once one was refused for it proposes nothing
//                either: claude.capped with reason pilot_allowance, and the engine files the invoice with its parser
//                and its checks, exactly as without Claude: never dropped, never paid without the normal checks (and above the limit, never without the CFO's passkey over the exact terms).
//                The document is marked here (reader 'parser', the reason in words) and on the pilot page.
//   Claude on    a pilot company's Claude needs only the deployment's ENGINE_CLAUDE=on and its key: it runs in its own
//                pool ("pilot") under its own caps (pilotSwitches), not the hands-on demo's switches, which are off until
//                the platform sets them. The platform's switch claude set to "off" still stops it.
//
// Nothing here moves money or approves anything; amounts are micro-USD of Claude's cost at list price.
import type { ClaudeAccess } from "../../src/engine/budget.js";
import { companyMode } from "./pilot.js";
import { named } from "./aiReader.js";
import type { Sql } from "./store.js";

/** The reads of Claude a pilot company has. */
export const PILOT_CLAUDE_READS = 100;
/** Of those, the ones practice invoices can never use: kept for the company's own. */
export const OWN_RESERVED = 60;
/** What a document filed after the allowance says, word for word. */
export const ALLOWANCE_USED = "Claude's pilot allowance of 100 reads is used: read by Purser's parser and checks only";
/** What a practice invoice says once practice has had its share. */
export const PRACTICE_USED = `Claude's reads for practice invoices are used (${OWN_RESERVED} are kept for your own): read by Purser's parser and checks only`;
/** The engine's task for one invoice read (src/engine/host.ts ingest): the company's own, or a practice one. */
const READ_TASK = /^engine\.(upload|practice):([0-9a-f]{16})$/;

/**
 * A pilot's Claude caps, in micro-USD, where the platform has set none of its own: USD 0.50 an action (a read of one
 * invoice with its checks), USD 25 a company (the 100 reads with room), USD 50 a UTC day across every pilot, USD 250 all
 * time; twelve actions in flight, four of one company. The platform's own values (cap_action_micros, cap_all_micros, max_inflight, and the
 * pilot's cap_company_micros_pilot and cap_day_micros_pilot) win when set (cloud/src/try/switches.ts).
 */
export const PILOT_CLAUDE_CAPS = { action_micros: 500_000, company_micros: 25_000_000, day_micros: 50_000_000, all_micros: 250_000_000, max_inflight: 12 } as const;
/** Of those, how many one company can hold at once: ten people who open their link in the same minute all see Claude read (27 Dec 2026). */
export const PILOT_INFLIGHT_EACH = 4;

const positive = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** The switches a pilot company's Claude reads under (cloud/src/engine/spend.ts d1Spend, pool "pilot"). */
export function pilotSwitches(platform: Record<string, unknown>): Record<string, unknown> {
  const c = PILOT_CLAUDE_CAPS;
  return {
    ...platform,
    claude: platform.claude === "off" ? "off" : "on",
    cap_action_micros: positive(platform.cap_action_micros) ?? c.action_micros,
    cap_company_micros: positive(platform.cap_company_micros_pilot) ?? c.company_micros,
    cap_day_micros_pilot: positive(platform.cap_day_micros_pilot) ?? c.day_micros,
    cap_all_micros: positive(platform.cap_all_micros) ?? c.all_micros,
    max_inflight: positive(platform.max_inflight) ?? c.max_inflight,
    max_inflight_each: PILOT_INFLIGHT_EACH,
  };
}

export const COMPANY_OFF = "your company turned Claude's reading off: read by Purser's parser and checks only, nothing sent to Anthropic";

/**
 * 17 Dec 2026: whether the company turned Claude's reading off itself (company_claude, set by a signed-in owner or
 * CFO: cloud/src/pilotProgram.ts setClaude). A choice that cannot be read counts as off: no invoice text leaves for
 * Anthropic on a guess.
 */
export async function companyClaudeOff(sql: Sql, tenantId: string): Promise<boolean> {
  try { return await companySaidClaudeOff(sql, tenantId); } catch { return true; }
}
/** The same as a statement of the company's own choice (its access review, which an owner signs): a failed read throws, and is never told as its choice. */
export async function companySaidClaudeOff(sql: Sql, tenantId: string): Promise<boolean> {
  const r = await sql.first<{ claude: string }>("SELECT claude FROM company_claude WHERE tenant_id = ?", [tenantId]);
  return r ? r.claude !== "on" : false;
}

/** Whether the company itself can turn Claude off and on: the one rule of the route that does it (./pilotProgram.ts requirePilot). */
export async function mayChooseClaude(sql: Sql, tenantId: string): Promise<boolean> {
  const mode = await companyMode(sql, tenantId);
  return !!mode?.pilot && mode.sandbox;
}

export async function isPilot(sql: Sql, tenantId: string): Promise<boolean> {
  return (await companyMode(sql, tenantId))?.pilot ?? false;
}

/** How many of the company's invoices Claude read (reader 'claude'). */
export async function claudeReadsUsed(sql: Sql, tenantId: string): Promise<number> {
  try {
    return Number((await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM claude_reads WHERE tenant_id = ? AND reader = 'claude'", [tenantId]))?.n ?? 0);
  } catch (e) {
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return 0;
    throw e;
  }
}

/**
 * One read claimed for a document: "claimed" (a new row, under the allowance), "again" (Claude read this document
 * before: no new count), "used" (the allowance is used, or the document was filed after it: Claude does not read it).
 */
export async function claimRead(sql: Sql, tenantId: string, doc: string, now: Date, limit = PILOT_CLAUDE_READS, practice = false, reserved = OWN_RESERVED): Promise<"claimed" | "again" | "used"> {
  const done = await sql.run(`INSERT OR IGNORE INTO claude_reads (tenant_id, doc, reader, reason, started_at, ms, practice) SELECT ?, ?, 'claude', NULL, ?, NULL, ?
    WHERE (SELECT COUNT(*) FROM claude_reads WHERE tenant_id = ? AND reader = 'claude') < ?
    AND (? = 0 OR (SELECT COUNT(*) FROM claude_reads WHERE tenant_id = ? AND reader = 'claude' AND practice = 1) < ?)`,
  [tenantId, doc, now.toISOString(), practice ? 1 : 0, tenantId, limit, practice ? 1 : 0, tenantId, Math.max(0, limit - reserved)]);
  if (done.changes === 1) return "claimed";
  const was = await sql.first<{ reader: string }>("SELECT reader FROM claude_reads WHERE tenant_id = ? AND doc = ?", [tenantId, doc]);
  return was?.reader === "claude" ? "again" : "used";
}

/** A claimed read Claude never made: given back. */
async function giveBack(sql: Sql, tenantId: string, doc: string): Promise<void> {
  await sql.run("DELETE FROM claude_reads WHERE tenant_id = ? AND doc = ? AND reader = 'claude' AND ms IS NULL", [tenantId, doc]);
}

/** A document read by the parser alone (after the allowance, or with Claude turned off): marked, with the reason in words. */
async function markParser(sql: Sql, tenantId: string, doc: string, now: Date, reason: string, practice: boolean): Promise<void> {
  await sql.run("INSERT OR IGNORE INTO claude_reads (tenant_id, doc, reader, reason, started_at, ms, practice) VALUES (?, ?, 'parser', ?, ?, NULL, ?)", [tenantId, doc, reason, now.toISOString(), practice ? 1 : 0]);
}

/** Whether a document was already filed without Claude because the allowance is used (markParser, in its words). */
async function refusedForAllowance(sql: Sql, tenantId: string, usedWords: string): Promise<boolean> {
  return !!(await sql.first("SELECT 1 AS n FROM claude_reads WHERE tenant_id = ? AND reader = 'parser' AND reason = ? LIMIT 1", [tenantId, usedWords]));
}

/** A company's allowance of reads by Claude: how many, and what a document read after them says. */
/** `reserved`: of those, kept for the company's own invoices (OWN_RESERVED when left out). */
export interface ReadAllowance { limit: number; usedWords: string; reserved?: number }
export const PILOT_ALLOWANCE: ReadAllowance = { limit: PILOT_CLAUDE_READS, usedWords: ALLOWANCE_USED };

/**
 * 23 Dec 2026: a company opened with a pilot key, before its pilot agreement (sandbox, not a pilot; its own invoices come
 * in only by an owner's tick: ./ownReadConsent.ts), has Claude read its practice invoices, so a pilot sees Claude at work from its
 * first minute. Few reads and a small sum, in the pilots' pool (and so under its caps for the day and for all time).
 */
export const KEY_CLAUDE_READS = 40;
export const KEY_ALLOWANCE: ReadAllowance = { limit: KEY_CLAUDE_READS, usedWords: `Claude's ${KEY_CLAUDE_READS} reads for trying Purser are used: read by Purser's parser and checks only`, reserved: 0 };
/** USD 5 for such a company, all time; the platform's own lower value still wins. */
export const KEY_COMPANY_MICROS = 5_000_000;
/** A sandbox company that is no pilot and no visitor's trial. Throws when its rows cannot be read: the caller refuses. */
export async function isKeyCompany(sql: Sql, tenantId: string): Promise<boolean> {
  const m = await companyMode(sql, tenantId);
  return !!m?.sandbox && !m.pilot && !(await sql.first("SELECT 1 AS n FROM try_companies WHERE tenant_id = ?", [tenantId]));
}
export function keySwitches(platform: Record<string, unknown>): Record<string, unknown> {
  const s = pilotSwitches(platform);
  return { ...s, cap_company_micros: Math.min(Number(s.cap_company_micros), KEY_COMPANY_MICROS) };
}
/** The company's allowance of Claude's reads; null: it has none (a visitor's trial has its own, ./try/pilotFiveCompany.ts). */
export const allowanceFor = async (sql: Sql, tenantId: string): Promise<ReadAllowance | null> => ((await isPilot(sql, tenantId)) ? PILOT_ALLOWANCE : (await isKeyCompany(sql, tenantId)) ? KEY_ALLOWANCE : null);

/**
 * The company's Claude, held to its pilot allowance: for a pilot company each invoice read is counted, and after 100
 * every reservation is refused (pilot_allowance), so the parser and the checks read on. Any other company: unchanged.
 * 21 Dec 2026: `allowanceOf` names the allowance (the pilot in 5 minutes has its own, cloud/src/try/pilotFiveCompany.ts);
 * null is no allowance (unchanged). By default the pilot programme's 100.
 */
export function withPilotAllowance(access: ClaudeAccess, sql: Sql, tenantId: string, now: () => Date = () => new Date(),
  allowanceOf: () => Promise<ReadAllowance | null> = async () => ((await isPilot(sql, tenantId)) ? PILOT_ALLOWANCE : null)): ClaudeAccess {
  return {
    ...access,
    reserve: async (opts) => {
      // A company whose mode cannot be read: Claude is not asked (fail closed), the parser reads.
      let allowance: ReadAllowance | null;
      try { allowance = await allowanceOf(); } catch { return { ok: false, reason: "switch_off" }; }
      if (!allowance) return access.reserve(opts);
      const read = READ_TASK.exec(opts?.task ?? ""), doc = read?.[2] ?? null, practice = read?.[1] === "practice";
      // The company said no (companyClaudeOff): Claude is not asked for anything, and a new invoice is marked as the parser's.
      const companyOff = async (): Promise<{ ok: false; reason: "company_off" }> => {
        if (doc) await markParser(sql, tenantId, doc, now(), COMPANY_OFF, practice);
        return { ok: false, reason: "company_off" };
      };
      if (await companyClaudeOff(sql, tenantId)) return companyOff();
      // 22 Dec 2026 (money-path review): the choice can be made while the action waits for its turn, so it is asked again
      // before every try (`stop`, beside the caller's own reason to stop waiting: the CFO's emergency stop) and once more when the turn is granted: the turn is then given back unused, and nothing
      // is sent. A turn that cannot be given back is closed by the spend's own expiry; it is never used.
      const ask = async (): ReturnType<ClaudeAccess["reserve"]> => {
        const got = await access.reserve({ ...opts, stop: async () => ((await companyClaudeOff(sql, tenantId)) ? "company_off" : (await opts?.stop?.()) ?? null) });
        if (!got.ok || !(await companyClaudeOff(sql, tenantId))) return got;
        try { await got.reservation.settle(0); } catch { /* expired by spend.ts expireStale */ }
        return { ok: false, reason: "company_off" };
      };
      // 22 Dec 2026 (AI first, the owner: "the purser code is just a fallback"): an invoice Purser wrote itself (the
      // compose path: the trial's test copy) goes to Claude as any other. It is never counted, so it uses up none of the
      // company's own reads (21 Dec 2026); the money caps bound it.
      if (/^engine\.compose:/.test(opts?.task ?? "")) return ask();
      if (!doc) {
        // Not a read of a new invoice (a payment proposed, a duplicate cleared, the Payer early): never counted. No more
        // of Claude once a document was refused for the used allowance; until then the invoices Claude read, the last one
        // included, keep the Payer (22 Dec 2026), under the money caps.
        if ((await claudeReadsUsed(sql, tenantId)) >= allowance.limit && (await refusedForAllowance(sql, tenantId, allowance.usedWords))) return { ok: false, reason: "pilot_allowance" };
        return ask();
      }
      const claim = await claimRead(sql, tenantId, doc, now(), allowance.limit, practice, allowance.reserved);
      if (claim === "used") {
        const all = (await claudeReadsUsed(sql, tenantId)) >= allowance.limit;
        await markParser(sql, tenantId, doc, now(), all ? allowance.usedWords : PRACTICE_USED, practice);
        return { ok: false, reason: "pilot_allowance" };
      }
      let got: Awaited<ReturnType<typeof ask>>;
      try {
        got = await ask();
      } catch (e) {
        // Not reserved, so not read: the claim is given back, and the caller sees what failed.
        if (claim === "claimed") await giveBack(sql, tenantId, doc).catch(() => undefined);
        throw e;
      }
      if (!got.ok) {
        if (claim === "claimed") await giveBack(sql, tenantId, doc);
        return got.reason === "company_off" ? companyOff() : got;
      }
      if (claim === "again") return got;
      const started = now().getTime();
      return {
        ok: true,
        reservation: {
          micros: got.reservation.micros,
          settle: async (actual) => {
            try { await got.reservation.settle(actual); } finally {
              // No call made (the same file again, nothing to read): not a read. Otherwise counted, with how long it took.
              if (actual > 0) await sql.run("UPDATE claude_reads SET ms = ? WHERE tenant_id = ? AND doc = ? AND reader = 'claude'", [Math.max(0, now().getTime() - started), tenantId, doc]);
              else {
                await giveBack(sql, tenantId, doc);
                // Turned off before the first call left (22 Dec 2026): marked as any invoice the company had read without AI.
                if (await companyClaudeOff(sql, tenantId)) await markParser(sql, tenantId, doc, now(), COMPANY_OFF, practice);
              }
            }
          },
        },
      };
    },
  };
}

export interface ClaudeReadsView {
  /** Invoices Claude read, and the allowance. */
  used: number; allowance: number; remaining: number; percent: number;
  /** Of `used`: the practice invoices, and the most they may take; the rest is kept for the company's own. */
  practice: { used: number; at_most: number };
  /** Documents filed after the allowance was used: read by the parser and the checks only. */
  parser_only: number;
  /** The newest of those, with the reason in words (16 hex of the document; when). */
  after_allowance: { doc: string; at: string; reason: string }[];
}

export async function claudeReadsView(sql: Sql, tenantId: string): Promise<ClaudeReadsView> {
  const rows = await sql.all<{ reader: string; n: number; p: number }>("SELECT reader, COUNT(*) AS n, SUM(practice) AS p FROM claude_reads WHERE tenant_id = ? GROUP BY reader", [tenantId]);
  const used = Number(rows.find((r) => r.reader === "claude")?.n ?? 0), parser = Number(rows.find((r) => r.reader === "parser")?.n ?? 0);
  const after = await sql.all<{ doc: string; started_at: string; reason: string | null }>("SELECT doc, started_at, reason FROM claude_reads WHERE tenant_id = ? AND reader = 'parser' ORDER BY started_at DESC LIMIT 20", [tenantId]);
  return {
    used, allowance: PILOT_CLAUDE_READS, remaining: Math.max(0, PILOT_CLAUDE_READS - used), percent: Math.min(100, Math.floor((used * 100) / PILOT_CLAUDE_READS)),
    practice: { used: Number(rows.find((r) => r.reader === "claude")?.p ?? 0), at_most: PILOT_CLAUDE_READS - OWN_RESERVED },
    parser_only: parser, after_allowance: after.map((r) => ({ doc: r.doc, at: r.started_at, reason: named(r.reason ?? ALLOWANCE_USED) })),
  };
}
