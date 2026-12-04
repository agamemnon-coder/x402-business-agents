// The store of shared fraud intelligence (docs/security/fraud-intel.md): the reported tags, and nothing that names an
// account. A tag is HKDF-SHA256 of an RFC 9497 PRF output under the evaluator's key; its report (a category and the
// month it was reported) is sealed under a key from the same output, so only a participant who evaluated the SAME
// account can open it. The store never holds the OPRF key and is meant to run apart from the evaluator (another
// service, another operator): either alone learns nothing; together they could test guesses offline.
//
// What it refuses, each before anything is stored or served:
//   - a caller who is not a participant in that role (a contributor stores, a checker reads), or a body that does not
//     parse (zod), or tags made under another evaluator key;
//   - more contributions a day than a contributor's budget;
//   - a snapshot while the list is too small: fewer than minEntries tags, or from fewer than minContributors
//     contributors. A short list says too much about who reported it (with two contributors, each knows the other's
//     reports), so it is not served at all: a check then answers "unavailable", never "no match".
// A snapshot carries tags and sealed reports only: never who reported what, never when it arrived beyond the month.
// Who contributed a tag stays here, for a withdrawal and for counting contributors; it is never served.

import { z } from "zod";
import { FraudIntelError } from "./errors.js";
import { requireSuite } from "./suite.js";
import { TenantId } from "./transport.js";
import type { Role } from "./evaluator.js";

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
export const ContributionSchema = z.strictObject({
  evaluator_kid: Hex64,
  entries: z.array(z.strictObject({ tag: Hex64, report: z.string().regex(/^[A-Za-z0-9_-]{40,400}$/) })).min(1).max(20),
});
export type Contribution = z.infer<typeof ContributionSchema>;

export interface Snapshot { evaluator_kid: string; count: number; entries: { tag: string; reports: string[] }[] }
export const SnapshotSchema = z.strictObject({
  evaluator_kid: Hex64,
  count: z.number().int().min(0).max(10_000_000),
  entries: z.array(z.strictObject({ tag: Hex64, reports: z.array(z.string().regex(/^[A-Za-z0-9_-]{40,400}$/)).min(1).max(64) })),
});

export interface StoreLimits { minEntries: number; minContributors: number; contributionsPerDay: number; retentionMonths: number }
export const DEFAULT_STORE_LIMITS: StoreLimits = { minEntries: 25, minContributors: 3, contributionsPerDay: 20, retentionMonths: 24 };

interface Row { tag: string; report: string; contributor: string; month: string }

export class FraudIntelStore {
  readonly #rows: Row[] = [];
  readonly #perDay = new Map<string, number>();
  readonly #participants: ReadonlyMap<string, ReadonlySet<Role>>;
  readonly #limits: StoreLimits;
  readonly #kid: string;
  readonly #now: () => Date;

  constructor(o: { evaluatorKid: string; participants: Record<string, Role[]>; limits?: Partial<StoreLimits>; now?: () => Date }) {
    this.#kid = o.evaluatorKid;
    this.#participants = new Map(Object.entries(o.participants).map(([t, r]) => [t, new Set(r)]));
    this.#limits = { ...DEFAULT_STORE_LIMITS, ...o.limits };
    this.#now = o.now ?? (() => new Date());
  }

  #need(tenant: string, role: Role): void {
    requireSuite();
    if (!TenantId.safeParse(tenant).success || !this.#participants.get(tenant)?.has(role)) throw new FraudIntelError("not_participant", `the caller is not a ${role} of shared fraud intelligence`);
  }

  #month(): string { return this.#now().toISOString().slice(0, 7); }
  #fresh(r: Row): boolean {
    const [y, m] = this.#month().split("-").map(Number) as [number, number];
    const [ry, rm] = r.month.split("-").map(Number) as [number, number];
    return (y - ry) * 12 + (m - rm) < this.#limits.retentionMonths;
  }

  /** A contributor's tags and sealed reports, as the caller authenticated; the same tag from the same contributor once. */
  contribute(authenticatedTenant: string, body: unknown): { added: number; already: number } {
    this.#need(authenticatedTenant, "contributor");
    const p = ContributionSchema.safeParse(body);
    if (!p.success) throw new FraudIntelError("malformed", "not a contribution of tags and sealed reports");
    if (p.data.evaluator_kid !== this.#kid) throw new FraudIntelError("malformed", "the tags were made under another evaluator key");
    const day = `${authenticatedTenant}|${this.#now().toISOString().slice(0, 10)}`;
    const spent = this.#perDay.get(day) ?? 0;
    if (spent + p.data.entries.length > this.#limits.contributionsPerDay) throw new FraudIntelError("budget", `today's ${this.#limits.contributionsPerDay} contributions are spent`);
    let added = 0, already = 0;
    for (const e of p.data.entries) {
      if (this.#rows.some((r) => r.tag === e.tag && r.contributor === authenticatedTenant)) { already++; continue; }
      this.#rows.push({ tag: e.tag, report: e.report, contributor: authenticatedTenant, month: this.#month() });
      added++;
    }
    this.#perDay.set(day, spent + p.data.entries.length);
    return { added, already };
  }

  /** A contributor takes back its own report of a tag (a mistake, a case closed); another's is not its to withdraw. */
  withdraw(authenticatedTenant: string, tag: unknown): boolean {
    this.#need(authenticatedTenant, "contributor");
    const t = Hex64.safeParse(tag);
    if (!t.success) throw new FraudIntelError("malformed", "not a tag");
    const i = this.#rows.findIndex((r) => r.tag === t.data && r.contributor === authenticatedTenant);
    if (i < 0) return false;
    this.#rows.splice(i, 1);
    return true;
  }

  /** The list for a checker: tags and sealed reports, or list_too_small. Never who reported what. */
  snapshot(authenticatedTenant: string): Snapshot {
    this.#need(authenticatedTenant, "checker");
    const live = this.#rows.filter((r) => this.#fresh(r));
    const tags = new Map<string, string[]>();
    for (const r of live) tags.set(r.tag, [...(tags.get(r.tag) ?? []), r.report]);
    const contributors = new Set(live.map((r) => r.contributor)).size;
    if (tags.size < this.#limits.minEntries || contributors < this.#limits.minContributors) {
      throw new FraudIntelError("list_too_small", `the shared list is not served below ${this.#limits.minEntries} accounts from ${this.#limits.minContributors} participants: a short list says who reported it`);
    }
    // Sorted by tag: the order says nothing about who reported what, or when.
    const entries = [...tags].sort(([a], [b]) => (a < b ? -1 : 1)).map(([tag, reports]) => ({ tag, reports: [...reports].sort() }));
    return { evaluator_kid: this.#kid, count: entries.length, entries };
  }

  /** Everything the store keeps, as it keeps it (what a breach of the store would expose). */
  exportState(): { tag: string; report: string; contributor: string; month: string }[] {
    return this.#rows.map((r) => ({ ...r }));
  }
}
