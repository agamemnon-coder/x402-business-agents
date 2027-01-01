// What an isolate keeps between requests (21 December 2026, production: app.purseragent.com answered 500 to about one
// request in six). A Worker's promise belongs to the request that made it: when that request ends first (its visitor
// left during the 15 seconds a cold start took), the promise never settles, and every later request of the isolate that
// waited on it failed. So nothing pending is shared: what is kept is that a set-up is done, or a value.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { oncePerDb } from "../cloud/src/oncePerDb.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { d1Sql, splitScript, type D1Like, type Sql } from "../cloud/src/store.js";

const never = new Promise<never>(() => {});
const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<"stuck">((r) => setTimeout(() => r("stuck"), 200))]);

/** A D1 binding that counts its round trips; `hang` leaves the calls made while it is on unanswered. */
function fakeD1() {
  const s = { trips: 0, statements: [] as string[], hang: false, fail: false };
  const answer = async <T>(v: T, sqls: string[]): Promise<T> => {
    s.trips++;
    if (s.hang) return never;
    if (s.fail) throw new Error("D1_ERROR: no such luck");
    s.statements.push(...sqls);
    return v;
  };
  const stmt = (sql: string) => {
    const me = { sql, bind: () => me, all: () => answer({ results: [] }, [sql]), first: () => answer(null, [sql]), run: () => answer({ meta: { changes: 0 } }, [sql]) };
    return me;
  };
  const db = { prepare: stmt, batch: (all: { sql: string }[]) => answer([], all.map((x) => x.sql)), exec: (sql: string) => answer(undefined, [sql]) };
  return { s, db: db as unknown as D1Like };
}

describe("the schema on a cold start", () => {
  it("goes to the database in one round trip, every statement in order", async () => {
    const { s, db } = fakeD1();
    await ensureSchema(d1Sql(db));
    expect(s.trips).toBe(1);
    expect(s.statements).toEqual(splitScript(SCHEMA));
    await ensureSchema(d1Sql(db));
    expect(s.trips).toBe(1);
  });

  it("a visitor who leaves during it does not take the next visitors down", async () => {
    const { s, db } = fakeD1();
    s.hang = true;
    void ensureSchema(d1Sql(db));
    s.hang = false;
    expect(await soon(ensureSchema(d1Sql(db)))).toBeUndefined();
    expect(s.statements).toHaveLength(splitScript(SCHEMA).length);
  });
});

describe("oncePerDb", () => {
  const sqlOf = (db: D1Like): Sql => d1Sql(db);

  it("runs its statements in one round trip, once per database", async () => {
    const a = fakeD1(), b = fakeD1();
    const table = oncePerDb(["CREATE TABLE IF NOT EXISTS x (a)", "CREATE INDEX IF NOT EXISTS y ON x (a)"]);
    await table(sqlOf(a.db)); await table(sqlOf(a.db)); await table(sqlOf(b.db));
    expect([a.s.trips, b.s.trips]).toEqual([1, 1]);
    expect(a.s.statements).toHaveLength(2);
  });

  it("a failure is thrown and not remembered", async () => {
    const { s, db } = fakeD1();
    const table = oncePerDb(["CREATE TABLE IF NOT EXISTS x (a)"]);
    s.fail = true;
    await expect(table(sqlOf(db))).rejects.toThrow("no such luck");
    s.fail = false;
    await table(sqlOf(db));
    expect(s.statements).toHaveLength(1);
  });
});

// ── The source ──
// Every place in the cloud, the site Worker and the code they share that keeps a promise beyond the call that made it.
// Keep the settled value instead, as oncePerDb.ts does; a place is listed here only once a person has looked at it and
// can say why no other request ever waits there. A place that is gone must leave the list too.
const NODE = "runs in Node only, where no request ends under a promise (the test below: neither Worker's code reaches it)";
const OBJECT = "a field of one Durable Object's desk: all its requests share that object's own context, which a visitor who leaves does not end";
const COMPANY = "a field of one company's engine, inside that company's own Durable Object: no other company or request context shares it";
const REVIEWED: Readonly<Record<string, string>> = {
  "src/redteam/doorSurface.ts world": "the red team's two companies in memory: it runs in Node, for one night's attempts, never in a Worker",
  "cloud/src/agentPassRoutes.ts seen": "one looker's own: askers() is made anew for every request that lists or opens asks",
  "cloud/src/approvallog/setup.ts turn": COMPANY,
  "cloud/src/ask/routes.ts last": "one answer's own: streamed() makes it for one question and waits on it before that answer's stream closes",
  "cloud/src/engine/checkpoints.ts telling": COMPANY,
  "cloud/src/engine/client.ts stub": "one request's own: engineStubs is made anew for every request (cloud/src/worker.ts envOf)",
  "cloud/src/engine/fileKey.ts asking": COMPANY,
  "cloud/src/engine/node.ts engines": "the engines of a runner in Node, which keeps no request to end",
  "cloud/src/engine/object.ts host": COMPANY,
  "cloud/src/engine/keyModelsLoad.ts running": COMPANY,
  "cloud/src/engine/sanctionsLoad.ts running": COMPANY,
  "cloud/src/sealedContent.ts had": "one listing's own: oncePerRead is made anew for every listing that opens many values, inside that request",
  "cloud/src/savingsPdf.ts done": "a field of the one sheet drawn for one download: made and awaited inside that request, never kept",
  "src/accounting/t0Sink.ts running": COMPANY,
  "src/agents/sourcing.ts recordingQueue": NODE,
  "src/airi/cli.ts checked": "one client's check of a program on this machine's disk: it runs where the program does, never in a Worker",
  "src/airwallex/client.ts queue": "one client's own calls, in Node: a Worker makes no such client, its engine has no Airwallex key (worker/src/awxGateway.ts has)",
  "src/anchor/rootSeal.ts libs": NODE,
  "src/ap/pdfText.ts queues": "per company (its ledger): test/no-shared-waits.test.ts",
  "src/ap/pdfText.ts threadQueue": "the Node worker thread's only, where every read ends at its timeout; an isolate reads through usePdfReader, which never waits here",
  "src/approve/client.ts spcProbe": "runs in the visitor's own browser page",
  "src/cli/relay.ts adopting": NODE,
  "src/cli/relay.ts declines": NODE,
  "src/cli/reliability.ts letThroughDone": NODE,
  "src/crypto/falcon.ts lib": NODE,
  "src/engine/host.ts earlies": COMPANY,
  "src/engine/host.ts tail": COMPANY,
  "src/engine/host.ts notes": COMPANY,
  "src/engine/host.ts notesPaid": COMPANY,
  "src/engine/host.ts making": COMPANY,
  "src/engine/host.ts quiet": COMPANY,
  "src/engine/host.ts looking": COMPANY, // the Controller's looks at a month, one after the other (docs/month-end.md)
  "src/engine/host.ts looksAt": COMPANY,
  "src/fhe/seal.ts runtime": NODE,
  "src/finance/awxBadge.ts inFlight": OBJECT,
  "src/fuzz/properties.ts named": NODE,
  "src/metal/recordRefusal.ts creating": NODE,
  "src/notary/client.ts made": "one ledger's own transport (useNotaryTransport): in Purser Cloud one company's, inside its own Durable Object",
  "src/ops/streamSecrets.ts done": NODE,
  "src/policy/payoutLock.ts queues": "per company (its ledger): test/mutation-kills-floor.test.ts",
  "src/proof/mpcTls.ts loaded": NODE,
  "src/proof/starkNode.ts loaded": NODE,
  "src/verified/guardCore.ts loaded": NODE,
  "src/verified/zkGuard.ts loaded": NODE,
  "worker/src/altaTx.ts inflight": OBJECT,
  "worker/src/awxPayout.ts making": OBJECT,
  "worker/src/awxPayout.ts queue": OBJECT,
  "worker/src/awxRead.ts inFlight": OBJECT,
  "worker/src/awxRead.ts loggingIn": OBJECT,
  "worker/src/companyDesk.ts looking": OBJECT,
  "worker/src/crmDesk.ts turn": OBJECT,
  "worker/src/metalInspector.ts inflight": OBJECT,
  "worker/src/pilotDesk.ts key": OBJECT,
  "worker/src/pilotSeal.ts keys": OBJECT,
};
// An entry fixed on a branch that has the file open stays here until that branch lands; none now.
const LEAVING: ReadonlySet<string> = new Set<string>();

const DIRS = ["cloud/src", "worker/src", "src"];
const sources = DIRS.flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.endsWith(".gen.ts")).map((f) => `${d}/${f}`));

/** The names a line keeps a promise under: a variable or field typed as one, a map of them, or `x ??= <a promise>`. */
function keeps(line: string): string | null {
  const typed = /^(?:export )?(?:const|let) (\w+)\s*:\s*Promise<(?!.*>\[\])/.exec(line)
    ?? /^\s*let (\w+)\s*:\s*(?:null \| )?Promise<(?!.*>\[\])/.exec(line)
    ?? /^\s+(?:(?:private|protected|public|readonly|static) )+#?(\w+)\??\s*:\s*(?:null \| )?Promise</.exec(line)
    ?? /(\w+)\s*(?::[^=]*)?=\s*new (?:Weak)?Map<.*Promise</.exec(line)
    ?? /^(?:export )?(?:const|let) (\w+) = (?:import\(|fetch\(|Promise\.|\(async )/.exec(line)
    ?? /([\w.]+)\s*\?\?=(?!\s*await\b)\s*(?:import\(|\(?async\b|Promise\.|[^;]*\)\.(?:then|catch|finally)\()/.exec(line);
  return typed ? typed[1]!.replace(/^this\./, "") : null;
}

/** Every file of ours an entry file imports, directly or not, types left out. */
function reachedFrom(entry: string): Set<string> {
  const seen = new Set([entry]), next = [entry];
  while (next.length) {
    const from = next.pop()!;
    for (const m of readFileSync(from, "utf8").matchAll(/^\s*(?:import|export)\b(?!\s+type\b)[^;"']*?\bfrom\s*"(\.[^"]+)"|^import\s*"(\.[^"]+)"|\bimport\s*\(\s*"(\.[^"]+)"\s*\)/gm)) {
      const to = relative(".", resolve(dirname(from), (m[1] ?? m[2] ?? m[3])!.replace(/\.js$/, ".ts")));
      if (!seen.has(to) && existsSync(to)) { seen.add(to); next.push(to); }
    }
  }
  return seen;
}

describe("the source keeps no promise between requests", () => {
  const kept = [...new Set(sources.flatMap((f) => readFileSync(f, "utf8").split("\n").map(keeps).filter((n) => n !== null).map((n) => `${f} ${n}`)))].sort();

  it("sees the ways one is kept", () => {
    for (const bad of [
      "let inflight: Promise<Answer> | null = null;", "export const ready: Promise<void> = start();", "const keys = new Map<string, Promise<CryptoKey>>();",
      "  let signer: Promise<Signer | null> | null = null;", "  private running: Promise<void> | null = null;", "  private readonly making = new Map<string, Promise<Answer>>();",
      "const lib = import(\"x\");", "  return (cspOnce ??= crypto.subtle.digest(\"SHA-256\", b).then((d) => d));", "  loaded ??= (async () => {",
    ]) expect(keeps(bad), bad).not.toBeNull();
    for (const fine of ["let kept: string | undefined;", "  const alerts: Promise<unknown>[] = [];", "  private async call(): Promise<void> {", "const one = (): Promise<void> => table(sql);", "  private powKey(): Promise<CryptoKey> {", "  lib ??= await import(\"x\");", "  key ??= await importKey(der).catch(() => null);"]) expect(keeps(fine), fine).toBeNull();
  });
  it("except where a person has looked, each with the reason", () => {
    expect(sources.length).toBeGreaterThan(1000);
    expect(kept.filter((k) => !(k in REVIEWED)), "new: keep the settled value, or say here why nobody else waits on it").toEqual([]);
    expect(Object.keys(REVIEWED).filter((k) => !kept.includes(k) && !LEAVING.has(k)), "gone: take it off the list").toEqual([]);
  });
  it("and what is listed as Node only is in neither Worker", () => {
    const workers = [reachedFrom("cloud/src/entry.ts"), reachedFrom("worker/src/index.ts")];
    expect(workers[0]!.size).toBeGreaterThan(500);
    expect(workers[1]!.size).toBeGreaterThan(100);
    expect(Object.entries(REVIEWED).filter(([, why]) => why === NODE).map(([k]) => k.split(" ")[0]!).filter((f) => workers.some((w) => w.has(f)))).toEqual([]);
  });
});
