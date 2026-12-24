// The check a receiver copies (examples/webhook-check, Node and Python) and the TypeScript client's verifyWebhook, each
// against events cloud/src/monitor.ts really signed: accepted once; refused with one byte changed, an old or a future
// time, another secret, no header, a header that does not read, and a replay. A failed handler gets the event again.
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { notify, setWebhook } from "../cloud/src/monitor.js";
import { verifyWebhook, WebhookError } from "../sdk/typescript/src/index.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

interface Store { has(id: string, now?: number): boolean; add(id: string, now?: number): void }
interface Check {
  memoryStore(keepMs?: number, max?: number): Store;
  checkPurserEvent(o: { rawBody: Buffer | string; signature?: string; secret: string; store?: Store; now?: number }): { ok: boolean; why?: string; event?: { id: string; type: string } };
  server(o: { secret: string; handle: (e: { id: string }) => Promise<void> }): import("node:http").Server;
}
const FILE = "../examples/webhook-check/check.mjs";
const check = await import(FILE) as Check;

let c: TestCloud, secret: string, raw: string, signature: string, at: number;
beforeEach(async () => {
  c = testCloud();
  const t = await c.tenant("northwind");
  const sent: { body: string; headers: Record<string, string> }[] = [];
  const out = async (_u: string, i: RequestInit) => { sent.push({ body: String(i.body), headers: i.headers as Record<string, string> }); return new Response("ok"); };
  secret = (await setWebhook(c.env.sql, t.id, "https://hooks.example/x", t.owner, c.clock.now, { delayHours: 0, out })).secret;
  sent.length = 0;
  await notify(c.env.sql, t.id, "payment.paid", { invoice_id: "AP-1", proposal_id: "P-1", amount: "12.50", currency: "EUR", vendor_note: "é株" }, c.clock.now, out, 0);
  raw = sent[0]!.body; signature = sent[0]!.headers["x-purser-signature"]!; at = c.clock.now.getTime();
});
afterEach(() => c.close());

const sign = (t: number, body = raw, s = secret) => `t=${t},v1=${createHmac("sha256", s).update(`${t}.${body}`).digest("hex")}`;
/** Each refusal: what is changed, and whether the time or the signature is what is wrong. */
const refusals = () => {
  const s = Math.floor(at / 1000);
  return [
    { name: "one byte changed", rawBody: raw.replace("12.50", "12.51"), signature, secret, why: "bad" },
    { name: "a time put in after signing", rawBody: raw, signature: signature.replace(/^t=\d+/, `t=${s + 1}`), secret, why: "bad" },
    { name: "another secret", rawBody: raw, signature, secret: `${secret}x`, why: "bad" },
    { name: "no header", rawBody: raw, signature: "", secret, why: "none" },
    { name: "a header that does not read", rawBody: raw, signature: "v1=abc", secret, why: "bad" },
    { name: "a second signature behind the first", rawBody: raw, signature: `${signature},v1=${"0".repeat(64)}`, secret, why: "bad" },
    { name: "signed 301 seconds ago", rawBody: raw, signature: sign(s - 301), secret, why: "old" },
    { name: "signed 301 seconds from now", rawBody: raw, signature: sign(s + 301), secret, why: "old" },
    { name: "signed, but no event", rawBody: "[1]", signature: sign(s, "[1]"), secret, why: "body" },
    { name: "signed, but not JSON", rawBody: "{", signature: sign(s, "{"), secret, why: "body" },
  ];
};

describe("the Node file", () => {
  const WHY: Record<string, RegExp> = { bad: /signature that/, none: /^no signature$/, old: /^too old$/, body: /body that does not read/ };
  it("takes Purser's event, as bytes or text, and refuses every changed one", () => {
    expect(check.checkPurserEvent({ rawBody: Buffer.from(raw), signature, secret, now: at })).toMatchObject({ ok: true, event: { type: "payment.paid" } });
    expect(check.checkPurserEvent({ rawBody: raw, signature, secret, now: at + 299_000 }).ok).toBe(true);
    for (const r of refusals()) { const got = check.checkPurserEvent({ ...r, now: at }); expect({ name: r.name, ok: got.ok }).toEqual({ name: r.name, ok: false }); expect(got.why, r.name).toMatch(WHY[r.why]!); }
    expect(() => check.checkPurserEvent({ rawBody: raw, signature, secret: "" })).toThrow("no webhook secret");
  });
  it("knows an event it has seen, also when Purser sent it again under a new signature, and forgets after three days", () => {
    const store = check.memoryStore(), first = check.checkPurserEvent({ rawBody: raw, signature, secret, store, now: at });
    store.add(first.event!.id, at);
    const later = at + 24 * 3_600_000;
    expect(check.checkPurserEvent({ rawBody: raw, signature: sign(later / 1000), secret, store, now: later })).toMatchObject({ ok: false, why: "replay" });
    expect(store.has(first.event!.id, at + 73 * 3_600_000)).toBe(false);
    const small = check.memoryStore(1e9, 3);
    for (const id of ["a", "b", "c", "d"]) small.add(id, at);
    expect(["a", "b", "c", "d"].map((id) => small.has(id, at))).toEqual([false, true, true, true]);
  });
  it("as a server: 200 once handled, 200 for a replay without handling it, 400 for a forgery, 500 to get it again", async () => {
    const handled: string[] = []; let fail = true;
    const s = check.server({ secret, handle: async (e) => { if (fail) throw new Error("down"); handled.push(e.id); } });
    await new Promise<void>((r) => { s.listen(0, "127.0.0.1", r); });
    try {
      const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
      const send = async (sig?: string) => (await fetch(url, { method: "POST", body: raw, headers: sig ? { "x-purser-signature": sig } : {} })).status;
      const now = sign(Math.floor(Date.now() / 1000));
      expect(await send(now)).toBe(500);
      fail = false;
      expect([await send(now), await send(now), await send(signature), await send()]).toEqual([200, 200, 400, 400]);
      expect(handled).toHaveLength(1);
      expect((await fetch(url)).status).toBe(405);
    } finally { s.close(); s.closeAllConnections(); }
  });
});

const python = spawnSync("python3", ["--version"]).status === 0;
if (!python) console.warn("python3 is not on this machine: examples/webhook-check/check.py is not checked here");
describe.skipIf(!python)("the Python file (needs python3)", () => {
  it("answers as the Node file does, for the same events", () => {
    const cases = [{ name: "as sent", rawBody: raw, signature, secret, why: "" }, ...refusals()];
    const program = `
import json, sys, importlib.util
spec = importlib.util.spec_from_file_location("check", sys.argv[1]); check = importlib.util.module_from_spec(spec); spec.loader.exec_module(check)
o = json.load(sys.stdin); out = []
for c in o["cases"]:
    event, why = check.check_purser_event(c["rawBody"].encode(), c["signature"], c["secret"], None, o["now"])
    out.append(why or event["type"])
store = check.MemoryStore(); c = o["cases"][0]
event, why = check.check_purser_event(c["rawBody"].encode(), c["signature"], c["secret"], store, o["now"]); store.add(event["id"], o["now"])
out.append(check.check_purser_event(c["rawBody"].encode(), c["signature"], c["secret"], store, o["now"])[1])
print(json.dumps(out))`;
    const said = JSON.parse(execFileSync("python3", ["-B", "-c", program, "examples/webhook-check/check.py"], { input: JSON.stringify({ cases, now: at / 1000 }), encoding: "utf8" })) as string[];
    const node = cases.map((r) => { const g = check.checkPurserEvent({ ...r, now: at }); return g.why ?? g.event!.type; });
    expect(said).toEqual([...node, "replay"]);
  });
});

describe("the TypeScript client's verifyWebhook", () => {
  it("returns Purser's event, and throws with a code for every changed one", async () => {
    const now = new Date(at), CODE: Record<string, string> = { bad: "bad_signature", none: "no_signature", old: "too_old", body: "bad_body" };
    expect(await verifyWebhook({ rawBody: raw, signature, secret, now })).toMatchObject({ type: "payment.paid", data: { invoice_id: "AP-1" } });
    expect(await verifyWebhook({ rawBody: new TextEncoder().encode(raw), signature, secret, now })).toMatchObject({ type: "payment.paid" });
    for (const r of refusals()) {
      const e = await verifyWebhook({ ...r, now }).catch((x: unknown) => x);
      expect(e, r.name).toBeInstanceOf(WebhookError);
      expect((e as WebhookError).code, r.name).toBe(CODE[r.why]);
      expect((e as Error).message).not.toContain(secret);
    }
    await expect(verifyWebhook({ rawBody: raw, signature, secret: "" })).rejects.toThrow("needs the webhook's secret");
    // The real clock when none is given: the test cloud's event is long past or to come.
    await expect(verifyWebhook({ rawBody: raw, signature, secret })).rejects.toMatchObject({ code: "too_old" });
  });
});
