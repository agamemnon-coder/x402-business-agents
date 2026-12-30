// The two places the copy of the audit logs can be kept in (cloud/node-host/azure/auditCopy.ts), each with its stand-in, behind one
// set of words: so what is claimed of the copy is tried on both. ./fakeAuditPg.ts is the database, ./fakeCopyBlobs.ts the files.
import { azureAuditCopy, type AuditCopyOptions } from "../../cloud/node-host/azure/auditCopy.js";
import { ADD, NEWEST } from "../../cloud/node-host/azure/auditCopySql.js";
import { BOUND, FakeAuditPg, PARSED, READY, refused } from "./fakeAuditPg.js";
import { COPY_URL, FakeCopyBlobs, type CopyRow, type Instead } from "./fakeCopyBlobs.js";
import { certFor } from "./pgCert.js";

export const PG_NAME = "made-up.postgres.database.azure.com";
let cert: ReturnType<typeof certFor> | undefined;
export const pgCert = (): ReturnType<typeof certFor> => (cert ??= certFor(PG_NAME));

/** One question to the copy: for its newest row of a company, or to add some. */
export interface Question { what: "newest" | "add"; company: string }
/** What comes of it: its own answer; none at all, and nothing is done; done, and the answer lost; a no; its own answer once that is over. */
export type Say = "answer" | "silence" | "lost" | "refused" | Promise<unknown>;
type Go = { restart: number; seq: number; hash: string };
type Kept = { rows: Map<string, CopyRow[]>; accepted: Map<string, Go[]> };

export interface CopyStand {
  copy(o?: Pick<AuditCopyOptions, "now" | "createMs" | "timeoutMs">): ReturnType<typeof azureAuditCopy>;
  /** Asked at each question; null: it answers. */
  when: ((q: Question) => Say) | null;
  readonly asked: Question[];
  newest(company: string): Go;
  rows(company: string): CopyRow[];
  /** As another host, or a hand with more rights than ours: its rows are these. */
  put(company: string, rows: readonly CopyRow[]): void;
  accept(company: string, all: readonly Go[]): void;
  kept(): Kept;
  keep(k: Kept): void;
  /** false: whoever asks could change what is kept. */
  onlyGrows(is: boolean): void;
  /** false: it is gone, for whoever comes from now on. */
  there(is: boolean): void;
  /** All that was sent to it, as text. */
  sent(): string;
  stop(): Promise<void>;
}

abstract class Stand {
  when: ((q: Question) => Say) | null = null;
  readonly asked: Question[] = [];
  protected readonly copies: { close(): void }[] = [];
  protected say(q: Question): Say { this.asked.push(q); return this.when?.(q) ?? "answer"; }
  protected made(o: AuditCopyOptions): ReturnType<typeof azureAuditCopy> { const c = azureAuditCopy(o); this.copies.push(c); return c; }
}

class Database_ extends Stand implements CopyStand {
  private companies = new Set<string>();
  constructor(readonly pg: FakeAuditPg) {
    super();
    pg.instead = (steps, own) => {
      const sql = steps[0]!.sql;
      if (sql !== NEWEST && sql !== ADD) return own();
      const say = this.say({ what: sql === NEWEST ? "newest" : "add", company: steps[0]!.values[0]! });
      this.companies.add(steps[0]!.values[0]!);
      if (say === "answer") return own();
      if (say === "silence") return null;
      if (say === "lost") { own(); return null; }
      if (say === "refused") return Buffer.concat([PARSED, BOUND, refused("57014"), READY]);
      const answer = own();
      void say.then(() => { pg.say(answer); });
      return null;
    };
  }
  copy(o: Parameters<CopyStand["copy"]>[0] = {}) { return this.made({ host: PG_NAME, address: "127.0.0.1", port: this.pg.port, ca: pgCert().cert, timeoutMs: 300, token: { get: async () => "test.token", forget: () => undefined }, ...o }); }
  newest(c: string) { return this.pg.newest(c); }
  rows(c: string) { return this.pg.chain.get(c) ?? []; }
  put(c: string, rows: readonly CopyRow[]) { if (rows.length) this.pg.chain.set(c, [...rows]); else this.pg.chain.delete(c); }
  accept(c: string, all: readonly Go[]) { this.pg.accepted.set(c, [...all]); }
  kept() { return structuredClone({ rows: this.pg.chain as Map<string, CopyRow[]>, accepted: this.pg.accepted as Map<string, Go[]> }); }
  keep(k: Kept) { this.pg.chain.clear(); this.pg.accepted.clear(); for (const [c, r] of k.rows) this.put(c, r); for (const [c, a] of k.accepted) this.accept(c, a); }
  onlyGrows(is: boolean) { this.pg.rights = is ? ["false", "6"] : ["true", "6"]; }
  there(is: boolean) { this.pg.tls = Buffer.from(is ? "S" : "N"); if (!is) this.pg.cut(); }
  sent() { return JSON.stringify(this.pg.asked); }
  async stop() { for (const c of this.copies) c.close(); await this.pg.stop(); }
}

class Files extends Stand implements CopyStand {
  constructor(readonly store = new FakeCopyBlobs()) {
    super();
    store.before = async (c): Promise<Instead> => {
      const what = c.what === "properties" && c.container === "audit-copy-accepted" ? "newest" : c.what === "append" && c.name.startsWith("t_") ? "add" : null;
      if (!what) return undefined;
      const say = this.say({ what, company: c.name.split("/")[0]! });
      if (say === "answer") return undefined;
      if (say === "refused") return [503, "ServerBusy"];
      if (typeof say === "string") return say;
      await say;
      return undefined;
    };
  }
  copy(o: Parameters<CopyStand["copy"]>[0] = {}) { return this.made({ blobs: COPY_URL, fetch: this.store.fetch, full: this.store.full, timeoutMs: 300, token: this.store.token(), ...o }); }
  newest(c: string) { return this.store.newest(c); }
  rows(c: string) { return this.store.rows(c); }
  put(c: string, rows: readonly CopyRow[]) { this.store.put(c, rows); }
  accept(c: string, all: readonly Go[]) { this.store.accept(c, all); }
  kept() {
    const names = [...new Set([...this.store.blobs.keys()].map((k) => k.split("/")[1]!))].filter((n) => n.startsWith("t_"));
    return { rows: new Map(names.map((n) => [n, this.store.rows(n)])), accepted: new Map(names.map((n) => [n, this.store.accepted(n)]).filter(([, a]) => a!.length) as [string, Go[]][]) };
  }
  keep(k: Kept) { this.store.blobs.clear(); for (const [c, a] of k.accepted) this.accept(c, a); for (const [c, r] of k.rows) this.put(c, r); }
  onlyGrows(is: boolean) { this.store.containers["audit-copy"]!.rights.server = is ? ["read", "add"] : ["read", "add", "delete"]; }
  there(is: boolean) { this.store.closed = !is; }
  sent() { return this.store.calls.map((c) => `${c.method} ${c.container}/${c.name} ${c.body}`).join("\n"); }
  async stop() { for (const c of this.copies) c.close(); }
}

/** Each by the name parts.json has for it. */
export const STANDS: readonly (readonly ["file" | "database", () => Promise<CopyStand>])[] = [
  ["file", async () => new Files()],
  ["database", async () => new Database_(await FakeAuditPg.start(pgCert()))],
];
