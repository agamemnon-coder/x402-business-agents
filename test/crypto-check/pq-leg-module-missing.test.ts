// The post-quantum half of an approval when its module does not load: the console's own ceremony code (PQ_LEG_JS,
// cloud/src/pqHybridUi.ts) runs here with a stand-in Worker, against Purser Cloud's real routes and a company that has
// a post-quantum key. A module that cannot start, is refused or is damaged ends the approval on the page with a plain
// sentence and sends nothing; and the engine refuses the passkey's signature sent on its own, so no page can leave the
// second signature out. The positive control: with the module, the same press sends both and is approved.
// Breaks if: the page sends one signature when the module is missing; its worker is left running; the message is
// missing in a language; or the engine approves a hybrid company's payment on the passkey alone.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DB } from "../../src/db/open.js";
import { prfExtension, withoutPrf } from "../../src/passkey/pqClient.js";
import { handle, type PqRequest } from "../../src/passkey/pqWorker.js";
import { MESSAGES } from "../../src/ui/i18n.js";
import { PQ_LEG_JS, PQ_WORKER_PATH } from "../../cloud/src/pqHybridUi.js";
import { ORIGIN, RP, testCloud, type TestCloud } from "../support/cloud.js";
import { PrfAuthenticator } from "../support/prfAuthenticator.js";

const SALT = prfExtension().prf.eval.first;
const NO_WORKER = MESSAGES.en["cs.pq.no_worker"]!;
const C = { origin: ORIGIN, rpId: RP };
const buf = (s: string) => Uint8Array.from(Buffer.from(s, "base64url")).buffer;

/** How the module behaves: there, refused by the browser at once, or failing while it loads (a 404, a cut connection, damaged code). */
type Module = "there" | "refused" | "fails to load";
interface Proposal { id: string; challenge: string; terms_sha256: string }
interface Page { pqEnrol(): Promise<unknown>; approvalBody(c: unknown, p: Proposal): Promise<{ pq?: unknown; credential: unknown }> }

describe("a post-quantum module that does not load", () => {
  let c: TestCloud, session: string, proposal: Proposal;
  const phone = new PrfAuthenticator();
  let counter = 0;
  const started: { path: string; ended: boolean }[] = [];

  /** The browser's credential object for one Face ID over `challenge`, its PRF output included. */
  const faceId = (challenge: string) => {
    const a = phone.assert({ challenge, ...C, counter: ++counter }, SALT);
    const prf = (a.clientExtensionResults as { prf?: { results?: { first?: string } } }).prf!.results!.first!;
    const first = typeof prf === "string" ? buf(prf) : prf;
    return { json: withoutPrf(a), rawId: buf(a.rawId), getClientExtensionResults: () => ({ prf: { results: { first } } }) };
  };

  /** The page's own code, with a Worker that answers as src/passkey/pqWorker.ts does, or does not start. */
  function page(module: Module): Page {
    class StandInWorker {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      private readonly me: { path: string; ended: boolean };
      constructor(path: string) {
        if (module === "refused") throw new Error("SecurityError");
        this.me = { path, ended: false };
        started.push(this.me);
        if (module === "fails to load") setTimeout(() => this.onerror?.(), 0);
      }
      postMessage(m: PqRequest) { if (module === "there") void handle(m).then((data) => this.onmessage?.({ data })); }
      terminate() { this.me.ended = true; }
    }
    const engineCall = async (path: string, o: { method?: string; body?: unknown } = {}) => {
      const r = await c.req(o.method ?? "GET", path, { key: session, ...(o.body ? { body: o.body } : {}) });
      if (r.status !== 200) throw new Error(JSON.stringify(r.json));
      return r.json;
    };
    const text = (b: ArrayBuffer) => Buffer.from(b).toString("base64url");
    const navigator = { credentials: { get: async (o: { publicKey: { challenge: ArrayBuffer } }) => faceId(text(o.publicKey.challenge)) } };
    return new Function("Worker", "CFG", "location", "navigator", "b64u", "fromB64u", "signedOf", "engineCall", "engineStale", "t", "Expired", `${PQ_LEG_JS}\nreturn { pqEnrol, approvalBody };`)(
      StandInWorker, { rpId: RP }, { origin: ORIGIN }, navigator, text, buf, (x: { json: unknown }) => x.json, engineCall, () => {}, (k: string) => (MESSAGES.en as Record<string, string>)[k] ?? k, class extends Error {},
    ) as Page;
  }
  const approve = (body: unknown) => c.req("POST", `/v1/engine/proposals/${proposal.id}/approve`, { key: session, body });
  const status = async () => ((await c.req("GET", `/v1/engine/proposals/${proposal.id}`, { key: session })).json.proposal as { status: string }).status;

  beforeAll(async () => {
    const ledgers = new Map<string, DB>();
    c = testCloud({ engine: true, onLedger: (tenant, db) => { ledgers.set(tenant, db); } });
    const company = await c.tenant("northwind");
    session = company.session;
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: session });
    // The requirement a real company starts with (Purser Cloud's default); a test company's own values leave it out.
    for (const db of ledgers.values()) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.pq_required', 'on', '2026-11-08T12:00:00Z') ON CONFLICT(key) DO UPDATE SET value = 'on'").run();
    const f = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential: withoutPrf(phone.registerWithPrf({ challenge: s.json.challenge as string, ...C })) } });
    expect(f.status, JSON.stringify(f.json)).toBe(200);
    await page("there").pqEnrol();
    expect((await c.req("GET", "/v1/engine", { key: session })).json.require_hybrid).toMatchObject({ on: true, enforced: true });
    const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: session })).json.invoice as { id: string }).id;
    proposal = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: session })).json.proposal as Proposal;
  }, 60_000);
  afterAll(() => c.close());

  it.each(["refused", "fails to load"] as const)("the module %s: the page says so, gives no body to send, and leaves no worker running", async (module) => {
    started.length = 0;
    await expect(page(module).approvalBody(faceId(proposal.challenge), proposal)).rejects.toThrow(NO_WORKER);
    expect(started.every((w) => w.ended && w.path === PQ_WORKER_PATH)).toBe(true);
    expect(started).toHaveLength(module === "refused" ? 0 : 1);
    expect(await status()).toBe("PENDING_APPROVAL");
  });

  it("the sentence says nothing was sent, in English and Dutch", () => {
    expect(NO_WORKER).toContain("nothing was sent");
    expect(MESSAGES.nl["cs.pq.no_worker"]).toContain("niets verstuurd");
  });

  it("the engine refuses the passkey's signature sent on its own, or with a damaged second one; nothing is approved", async () => {
    const { pq, ...alone } = await page("there").approvalBody(faceId(proposal.challenge), proposal) as { pq: { response: { signature: string } }; credential: unknown };
    const none = await approve(alone);
    expect(none.json).toMatchObject({ status: "refused" });
    expect(none.json.message).toContain("the post-quantum one is missing");
    const signature = Buffer.from(pq.response.signature, "base64url");
    signature[100]! ^= 1;
    expect((await approve({ ...alone, pq: { ...pq, response: { ...pq.response, signature: signature.toString("base64url") } } })).json).toMatchObject({ status: "refused" });
    expect(await status()).toBe("PENDING_APPROVAL");
  });

  it("with the module there, the same press sends both signatures and is approved", async () => {
    started.length = 0;
    const body = await page("there").approvalBody(faceId(proposal.challenge), proposal);
    expect(body.pq).toBeDefined();
    expect(started).toEqual([{ path: PQ_WORKER_PATH, ended: true }]);
    expect((await approve(body)).json).toMatchObject({ status: "approved" });
  });
});
