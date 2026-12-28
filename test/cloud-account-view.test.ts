// Rights per field (P11-001, ASVS 5.0 V8.2.3; cloud/src/accountView.ts): a viewer and a key that only reads get a bank
// account's last four, whichever route answers. The walk below asks every read route with real ids of a company with a
// paid-from-own-bank bill, as a viewer, a read-only key and an auditor's key; none holds a whole account.
// The owner's own answers do, or the walk would prove nothing.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountsFor, readsWholeAccounts } from "../cloud/src/accountView.js";
import { ROUTES } from "../cloud/src/app.js";
import type { Caller, Role, Scope } from "../cloud/src/auth.js";
import { ibanValid } from "../src/lib/iban.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, setOwnAccount, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const OWN = { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" };
let c: TestCloud, t: TestTenant;
const readers: Record<string, string> = {};

/** Every whole IBAN in a text, however it is spaced. */
const whole = (text: string): string[] => [...text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}/g)].flatMap((m) => {
  const flat = m[0].replace(/ /g, "");
  for (let n = 15; n <= Math.min(34, flat.length); n++) if (ibanValid(flat.slice(0, n))) return [flat.slice(0, n)];
  return [];
});

beforeAll(async () => {
  c = testCloud({ engine: true });
  t = await c.tenant("acme");
  await setOwnAccount(c, t, OWN);
  for (const [name, text] of [["bergtex.pdf", EN], ["zeeland.pdf", NL]] as const) {
    const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: name, mime: "application/pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
  }
  expect((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: t.session, body: { from: "own_bank" } })).status).toBeLessThan(500);
  await c.req("POST", "/v1/engine/sync", { key: t.session });
  // A message in the company's log that somebody typed an account into: free words, not an account field.
  await c.req("POST", "/v1/engine/invoices/AP-0002/notes", { key: t.session, body: { text: "They say the new account is NL20 INGB 0001 2345 67, ask first." } });
  const up = () => stepUpHeaders(c, t.session, t.ownerPasskey);
  readers.viewer = (await addPerson(c, "acme", t.session, "viewer")).session;
  readers["a read-only key"] = (await c.req("POST", "/v1/keys", { key: t.session, headers: await up(), body: { name: "r", scopes: ["read"] } })).json.api_key as string;
  readers["an auditor's key"] = (await c.req("POST", "/v1/security/auditor-keys", { key: t.session, headers: await up(), body: { name: "auditor" } })).json.api_key as string;
  for (const [who, key] of Object.entries(readers)) expect(key, who).toBeTruthy();
}, 120_000);
afterAll(() => c.close());

/** Every GET route a reader may ask, with ids the owner's own answers hold. */
async function walk(key: string, only?: readonly (readonly [string, string])[]): Promise<{ asked: number; answered: number; hits: string[]; found: [string, string][] }> {
  const gets = ROUTES.filter((r) => r.method === "GET" && !["public", "platform"].includes(r.need));
  const ids = new Set<string>();
  const collect = (v: unknown, k = ""): void => {
    if (Array.isArray(v)) v.forEach((x) => collect(x, k));
    else if (v && typeof v === "object") for (const [kk, x] of Object.entries(v)) collect(x, kk);
    else if (typeof v === "string" && /(?:^|_)(?:id|sha256|invoice|proposal|payment|vendor)$/.test(k) && /^[A-Za-z0-9_.:-]{1,120}$/.test(v)) ids.add(v);
  };
  if (!only) for (const r of gets.filter((x) => !x.path.includes("{"))) collect((await c.req("GET", r.path, { key: t.session })).json);
  const pool = [...ids].filter((x) => /^(AP|P)-|^[0-9a-f]{64}$/.test(x)).concat([...ids].filter((x) => !/^(AP|P)-|^[0-9a-f]{64}$/.test(x)).slice(0, 25)).slice(0, 45);
  const hits: string[] = [], found: [string, string][] = [];
  let asked = 0, answered = 0;
  for (const r of gets) {
    // A reader is asked for what the owner found, and for every route once more with an id that is nobody's.
    for (const id of only ? [...only.filter(([p]) => p === r.path).map(([, id]) => id), "none"] : r.path.includes("{") ? pool : [""]) {
      const res = await c.fetch(`https://cloud.test${r.path.replace(/\{[^}]+\}/g, id)}`.replace("https://cloud.test", new URL(c.env.origin).origin), { headers: { authorization: `Bearer ${key}` } });
      asked++;
      if (res.status !== 200) continue;
      answered++;
      found.push([r.path, id]);
      // The paper itself is the company's record: it stays as it came (accountView.ts says so).
      if (/pdf|octet-stream|zip|image|message\/rfc822/.test(res.headers.get("content-type") ?? "")) continue;
      for (const x of new Set(whole(await res.text()))) hits.push(`${r.path} ${id}: ${x}`);
    }
  }
  return { asked, answered, hits, found };
}

describe("who reads a whole account number", () => {
  it("one function says so, and anyone it does not name reads the last four", () => {
    const person = (role: Role): Pick<Caller, "kind" | "role" | "scopes"> => ({ kind: "session", role, scopes: new Set<Scope>(["read"]) });
    const key = (...scopes: Scope[]): Pick<Caller, "kind" | "role" | "scopes"> => ({ kind: "key", scopes: new Set(scopes) });
    expect((["owner", "cfo", "accountant", "clerk", "viewer"] as Role[]).filter((r) => readsWholeAccounts(person(r)))).toEqual(["owner", "cfo", "accountant", "clerk"]);
    expect([key("read"), key("read", "propose"), key("read", "sync"), key("admin")].map(readsWholeAccounts)).toEqual([false, false, true, true]);
    expect(readsWholeAccounts({ kind: "session", scopes: new Set<Scope>(["read"]) })).toBe(false);
  });

  it("a walk over every read route with a viewer and with keys that only read finds no whole account; the owner's finds some", async () => {
    const mine = await walk(t.session);
    expect(mine.hits.length).toBeGreaterThan(0);
    expect(mine.found.length).toBe(mine.answered);
    for (const [who, key] of Object.entries(readers)) {
      const theirs = await walk(key, mine.found);
      expect(theirs.answered, who).toBeGreaterThan(20);
      expect(theirs.hits, who).toEqual([]);
    }
  }, 240_000);

  it("names the account by its last four, and leaves hashes, ids and every other word as they were", async () => {
    const body = { iban: "DE89 3704 0044 0532 0130 00", note: "pay to NL91ABNA0417164300 today", sha256: "be68539007547034".repeat(4), id: "AP-0001", n: 1.5, list: ["GB29NWBK60161331926819"] };
    const viewer = { kind: "session" as const, role: "viewer" as const, scopes: new Set<Scope>(["read"]) };
    const answer = () => new Response(JSON.stringify(body), { status: 201, headers: { "content-type": "application/json", "x-kept": "1" } });
    const r = await accountsFor(answer(), viewer);
    expect([r.status, r.headers.get("x-kept")]).toEqual([201, "1"]);
    expect(await r.json()).toEqual({ ...body, iban: "…3000", note: "pay to …4300 today", list: ["…6819"] });
    expect(await (await accountsFor(new Response("a,NL91ABNA0417164300\n", { headers: { "content-type": "text/csv; charset=utf-8" } }), viewer)).text()).toBe("a,…4300\n");
    // Who needs it gets the very same answer back.
    const same = answer();
    expect(await accountsFor(same, { ...viewer, role: "clerk" })).toBe(same);
    // The deployment's own agent card goes out as it was signed; any other answer to a supplier's agent does not.
    const agent = { kind: "key" as const, role: undefined, scopes: new Set<Scope>(["read"]) } as unknown as Caller, rpc = (result: object) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
    const card = { protocolVersion: "0.3.0", skills: [], "x-purser-counterparty": { supplier: "S" }, example: { iban: "DE89370400440532013000" } };
    expect((await (await accountsFor(rpc(card), agent)).json() as { result: unknown }).result).toEqual(card);
    expect((await (await accountsFor(rpc({ kind: "message", iban: "DE89370400440532013000" }), agent)).json() as { result: unknown }).result).toEqual({ kind: "message", iban: "…3000" });
  });
});
