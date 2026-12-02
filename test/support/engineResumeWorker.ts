// The Worker of test/cloud-engine-resume-workerd.test.ts: the cloud Worker itself (cloud/src/worker.ts) and the
// company engine's Durable Object (cloud/src/engine/object.ts) as cloud/src/entry.ts exports them, with three test-only
// methods on the object, reached at /__test/<tenant>/<what>, to make the object die where a crash would kill it:
//   die-at        the object dies (ctx.abort) at a chaos point of its next payment (src/policy/saga.ts checkpoint),
//                 after what it wrote so far is on disk (ctx.storage.sync);
//   approved-die  what host.approve commits before it pays (the signature verified, the approval stored), then it dies;
//   state         what the test reads back: the object's alarm, its resume rows, the proposals, payouts and events.
// A test fixture only: bundled by wrangler from the test's own configuration and run in local workerd, never deployed.
import worker from "../../cloud/src/worker.js";
import { CompanyEngine as Engine } from "../../cloud/src/engine/object.js";
import { doDb } from "../../src/db/doSql.js";
import { processAssertion } from "../../src/passkey/process.js";
import { chaos } from "../../src/policy/saga.js";

/** The parts of the object's state this fixture uses beyond the engine's own (the Workers runtime has them). */
interface TestCtx {
  storage: { sql: { exec(q: string, ...b: unknown[]): { toArray(): Record<string, unknown>[] } }; getAlarm(): Promise<number | null>; sync(): Promise<void> };
  abort(reason?: string): never;
}

export class CompanyEngine extends Engine {
  private get test(): TestCtx { return this.ctx as unknown as TestCtx; }

  /** The object dies at this chaos point of its next payment, once, after its writes so far are on disk. */
  async testDieAt(point: string): Promise<void> {
    chaos.at = async (at) => {
      if (at !== point) return;
      chaos.at = null;
      await this.test.storage.sync();
      this.test.abort(`test: the object died at ${point}`);
    };
  }

  /** Exactly what host.approve commits before it pays (src/passkey/process.ts), then the object dies. */
  async testApprovedThenDie(body: string): Promise<string | undefined> {
    const out = await processAssertion(doDb(this.ctx.storage, "company"), { ticket: "engine", kind: "assertion", proposal_id: null, body, received_at: new Date().toISOString() });
    if (out.status !== "approved") return out.status;
    await this.test.storage.sync();
    this.test.abort("test: the object died after the approval was stored");
  }

  /** The object dies with nothing under way: the next call starts a new one over the same storage (a deploy, an eviction). */
  async testRestart(): Promise<void> {
    this.test.abort("test: the object was restarted");
  }

  /** What the test reads back, from the object's own storage. */
  async testState(): Promise<Record<string, unknown>> {
    const q = (sql: string) => { try { return this.test.storage.sql.exec(sql).toArray(); } catch { return []; } };
    return {
      alarm: await this.test.storage.getAlarm(),
      resume: q("SELECT key, due FROM do_resume ORDER BY key"),
      reconcile_at: q("SELECT value FROM do_state WHERE key = 'reconcile_at'"),
      proposals: q("SELECT proposal_id, status FROM proposals ORDER BY proposal_id"),
      transfers: q("SELECT request_id, status FROM transfers ORDER BY rowid"),
      events: q("SELECT event, subject FROM audit_log WHERE event IN ('proposal.resumed', 'transfer.created', 'transfer.adopted', 'execution.started', 'approval.granted') ORDER BY seq"),
      // What the engine wrote last, for a test that fails to say why.
      recent: q("SELECT event, subject, substr(payload_json, 1, 300) AS payload FROM audit_log ORDER BY seq DESC LIMIT 12"),
      // The stand-in bank as the object kept it (src/engine/standInBank.ts): its transfers, and every create it was asked.
      bank: (() => {
        try {
          const t = q("SELECT value FROM do_state WHERE key = 'bank'")[0]?.value;
          const b = t ? JSON.parse(String(t)) as { transfers?: { requestId: string; status: string }[]; calls?: string[] } : null;
          return b ? { transfers: (b.transfers ?? []).map((x) => ({ request_id: x.requestId, status: x.status })), creates: (b.calls ?? []).filter((c) => c === "createTransfer").length } : null;
        } catch { return null; }
      })(),
    };
  }
}

interface Env { ENGINE: { idFromName(name: string): unknown; get(id: unknown): CompanyEngine } }

export default {
  ...worker,
  async fetch(req: Request, env: Env, ctx: unknown): Promise<Response> {
    const m = /^\/__test\/([A-Za-z0-9_]+)\/([a-z-]+)$/.exec(new URL(req.url).pathname);
    if (!m) return (worker.fetch as (r: Request, e: unknown, c: unknown) => Promise<Response>)(req, env, ctx);
    const stub = env.ENGINE.get(env.ENGINE.idFromName(m[1]!));
    const body = req.method === "POST" ? await req.text() : "";
    try {
      if (m[2] === "die-at") return Response.json(await stub.testDieAt(body));
      if (m[2] === "approved-die") return Response.json(await stub.testApprovedThenDie(body));
      if (m[2] === "restart") return Response.json(await stub.testRestart());
      if (m[2] === "state") return Response.json(await stub.testState());
      return new Response("not found", { status: 404 });
    } catch (e) {
      return Response.json({ died: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  },
};
