// The parts of the ledger that only grows (cloud/node-host/azure/evidence*.ts): what is written, once, whatever breaks off; the
// receipt, checked by our own code and held to one Microsoft published; and a check that never says "verified" when it does not
// know. Azure is a stand-in with real keys (./support/fakeLedger.ts); what it answers is Microsoft's documentation. No network.
import { X509Certificate } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { BlockList, type AddressInfo } from "node:net";
import { createServer as plainServer } from "node:http";
import { createServer } from "node:https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECTION, entryOf, entryText, paymentFacts, readEntry, type Facts } from "../cloud/node-host/azure/evidenceEntry.js";
import { certificateOf, Ledger, oneCertificateFetch } from "../cloud/node-host/azure/evidenceLedger.js";
import { Receipt, receiptProblem, signedByLedger } from "../cloud/node-host/azure/evidenceReceipt.js";
import { evidenceToken, readEvidenceSettings } from "../cloud/node-host/azure/evidenceSettings.js";
import { main } from "../cloud/scripts/evidenceCheck.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { makeSecurityCheckpoint, verifySecurityCheckpoints } from "../cloud/src/securityCheckpoints.js";
import published from "./fixtures/azure-ledger-receipt.json" with { type: "json" };
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { Books, dossierOf, invoice, PRIVATE_WORDS, withEvidence } from "./support/evidenceDesk.js";
import { certify, FakeLedger, newService, noToken } from "./support/fakeLedger.js";

const MINUTE = 60_000;
let logged: string[] = [];
beforeEach(() => { logged = []; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((s: string) => { logged.push(s); }); });
afterEach(() => { vi.restoreAllMocks(); });
const events = (e: string) => logged.filter((l) => l.includes(`"event":"${e}"`));

describe("its settings", () => {
  const ok = { AZURE_EVIDENCE_LEDGER: "purser-evidence-abc", AZURE_EVIDENCE_IDENTITY: "00000000-0000-4000-8000-000000000001" };
  it("off without them; half set, wrong or misspelled the start is refused by name, never by value", () => {
    expect(readEvidenceSettings({ PORT: "8080" })).toBeNull();
    expect(readEvidenceSettings(ok)).toEqual({ ledger: ok.AZURE_EVIDENCE_LEDGER, identity: ok.AZURE_EVIDENCE_IDENTITY });
    for (const [env, word] of [
      [{ AZURE_EVIDENCE_LEDGER: ok.AZURE_EVIDENCE_LEDGER }, "AZURE_EVIDENCE_IDENTITY is not set"], [{ AZURE_EVIDENCE_IDENTITY: ok.AZURE_EVIDENCE_IDENTITY }, "AZURE_EVIDENCE_LEDGER is not set"],
      [{ ...ok, AZURE_EVIDENCE_LEDGER: "https://evil.example" }, "is not the name of a ledger"], [{ ...ok, AZURE_EVIDENCE_LEDGER: "x.evil.example/" }, "is not the name of a ledger"], [{ ...ok, AZURE_EVIDENCE_IDENTITY: "someone" }, "is not the client id"],
      [{ ...ok, AZURE_EVIDENCE_LEGDER: "secret-value" }, "AZURE_EVIDENCE_LEGDER is no setting"], [{ AZURE_EVIDENCE_LEGDER: "secret-value" }, "AZURE_EVIDENCE_LEDGER is not set"],
    ] as const) {
      let said = "";
      try { readEvidenceSettings(env); } catch (e) { said = (e as Error).message; }
      expect(said).toContain(word);
      expect(said).not.toMatch(/secret-value|evil|someone/);
    }
  });
});

it("its token is for the ledger alone, from the managed identity that is named", async () => {
  const asked: URLSearchParams[] = [], server = plainServer((q, r) => { asked.push(new URL(q.url!, "http://x").searchParams); r.end(JSON.stringify({ access_token: "tok", expires_on: 9_999_999_999 })); });
  await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
  vi.stubEnv("IDENTITY_ENDPOINT", `http://127.0.0.1:${(server.address() as AddressInfo).port}/msi`); vi.stubEnv("IDENTITY_HEADER", "h");
  try {
    expect(await evidenceToken({ ledger: "x", identity: "00000000-0000-4000-8000-000000000001" }).get()).toBe("tok");
    expect([asked[0]!.get("resource"), asked[0]!.get("client_id")]).toEqual(["https://confidential-ledger.azure.com", "00000000-0000-4000-8000-000000000001"]);
  } finally { vi.unstubAllEnvs(); server.close(); }
});

describe("what is written", () => {
  const T = "t_company001";
  it("hashes only, the same ones from the same books, and others when anything in them is other", () => {
    const base = paymentFacts(T, dossierOf("P-0001"), null), e = entryOf(base);
    expect(entryText(e)).toMatch(/^\{"v":"purser\.evidence\/v1","id":"[0-9a-f]{64}","sha256":"[0-9a-f]{64}"\}$/);
    expect(entryOf(paymentFacts(T, dossierOf("P-0001"), null))).toEqual(e);
    for (const w of [...PRIVATE_WORDS, T, "P-0001"]) expect(entryText(e)).not.toContain(w);
    for (const w of PRIVATE_WORDS) expect(JSON.stringify(base)).not.toContain(w);
    for (const o of [{ amount: "1850.01" }, { doc: "another file" }, { transfer: "tr-other" }, { signature: "another" }, { by: "code" }] as const) {
      const other = entryOf(paymentFacts(T, dossierOf("P-0001", o), null));
      expect(other.id, JSON.stringify(o)).toBe(e.id);
      expect(other.sha256, JSON.stringify(o)).not.toBe(e.sha256);
    }
    expect(entryOf(paymentFacts("t_company002", dossierOf("P-0001"), null)).id).not.toBe(e.id);
    expect(entryOf(paymentFacts(T, dossierOf("P-0002"), null)).id).not.toBe(e.id);
  });
  it.each([
    ["not paid", { status: "PROCESSING" }, "no payout of it is paid"], ["an approval that does not verify", { signs: false }, "does not verify"], ["terms with another hash", { wrongHash: true }, "do not have the hash"],
    ["signed, and no signature there", { passkey: false }, "signature is not in the books"], ["signed in a batch that cannot be read", { by: "batch", signedIn: "P-0009" }, "where it was signed"], ["a file for the company's bank that was not made", { kind: "bank_file_payment", status: "CANCELLED" }, "no payout"],
  ] as const)("%s: no proof is made of it", (_n, o, word) => { expect(() => paymentFacts(T, dossierOf("P-0001", o), null)).toThrow(word); });
  it("signed in a batch: the batch's own terms and signature are in it", () => {
    const batch = dossierOf("P-0009", { kind: "payment_batch" }), f = paymentFacts(T, dossierOf("P-0001", { by: "batch", signedIn: "P-0009", passkey: false }), batch);
    expect(f.approval).toEqual({ by: "batch", signed_in: "P-0009", signed_terms_sha256: batch.terms.sha256, signatures: [expect.stringMatching(/^[0-9a-f]{64}$/)] });
    expect(() => paymentFacts(T, dossierOf("P-0001", { by: "batch", signedIn: "P-0009", passkey: false }), dossierOf("P-0008"))).toThrow("where it was signed");
  });
  it("what the ledger hands back is an entry only when it is one, letter by letter", () => {
    const text = entryText(entryOf(paymentFacts(T, dossierOf("P-0001"), null)));
    expect(readEntry(text)).not.toBeNull();
    for (const bad of [` ${text}`, text.replace("}", ',"more":1}'), text.replace("v1", "v2"), "hello", "null", "{}"]) expect(readEntry(bad), bad).toBeNull();
  });
});

describe("the receipt", () => {
  const MS = Receipt.parse(published.answer), wanted = { collection: "subledger:0", contents: "Hello world", transaction: "2.13" };
  const flip = (s: string, at = 5) => s.slice(0, at) + (s[at] === "a" ? "b" : "a") + s.slice(at + 1);
  const with_ = (f: (r: Receipt) => void): Receipt => { const r = structuredClone(MS); f(r); return r; };
  it("Microsoft's own published receipt of a real ledger holds", () => {
    expect(receiptProblem(MS, wanted)).toBeNull();
    expect(signedByLedger(MS, published.certificate)).toBe(true);
  });
  it.each([
    ["another text", with_((r) => { r.applicationClaims[0].ledgerEntry.contents = "Hello World"; }), { ...wanted, contents: "Hello World" }, "not the one that was signed"],
    ["another text than was asked for", MS, { ...wanted, contents: "Hello" }, "another entry"],
    ["another collection", MS, { ...wanted, collection: COLLECTION }, "another entry"],
    ["another transaction", MS, { ...wanted, transaction: "2.14" }, "another transaction"],
    ["a transaction's number changed", with_((r) => { r.transactionId = "2.14"; }), { ...wanted, transaction: "2.14" }, "another transaction"],
    ["its transaction named as another", with_((r) => { r.transactionId = "2.14"; }), wanted, "another transaction"],
    ["another claims digest", with_((r) => { r.receipt.leafComponents.claimsDigest = flip(r.receipt.leafComponents.claimsDigest); }), wanted, "not the one that was signed"],
    ["another write set", with_((r) => { r.receipt.leafComponents.writeSetDigest = flip(r.receipt.leafComponents.writeSetDigest); }), wanted, "signature does not verify"],
    ["another commit", with_((r) => { r.receipt.leafComponents.commitEvidence = flip(r.receipt.leafComponents.commitEvidence, 20); }), wanted, "signature does not verify"],
    ["a neighbour changed", with_((r) => { const p = r.receipt.proof[1] as { left: string }; p.left = flip(p.left); }), wanted, "signature does not verify"],
    ["a neighbour gone", with_((r) => { r.receipt.proof.pop(); }), wanted, "signature does not verify"],
    ["a neighbour on the other side", with_((r) => { r.receipt.proof[0] = { right: (r.receipt.proof[0] as { left: string }).left }; }), wanted, "signature does not verify"],
    ["another node", with_((r) => { r.receipt.nodeId = flip(r.receipt.nodeId); }), wanted, "not that of the node"],
    ["no certificate", with_((r) => { r.receipt.cert = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"; }), wanted, "cannot be read"],
  ] as const)("%s: refused", (_n, r, w, word) => { expect(receiptProblem(r as Receipt, w)).toContain(word); });
  it("signed by a node of somebody else's ledger: whole, and not this ledger's", () => {
    const l = new FakeLedger(), tx = l.add("x"), mine = Receipt.parse(l.receiptOf(tx)), other = newService(), forged = Receipt.parse(l.receiptOf(tx, { node: certify(other, {}) }));
    expect(signedByLedger(mine, l.service.cert)).toBe(true);
    expect(receiptProblem(forged, { collection: COLLECTION, contents: "x", transaction: tx })).toBeNull();
    expect(signedByLedger(forged, l.service.cert)).toBe(false);
    // A node's certificate, or one that is not signed by itself, is no ledger's.
    expect(signedByLedger(mine, l.node.cert)).toBe(false);
    expect(signedByLedger(mine, certify(l.service, { key: l.service.key, subject: "/CN=CCF Network" }).cert)).toBe(false);
    expect(signedByLedger(mine, certify(newService(), { key: l.service.key, subject: "/CN=CCF Network", ca: true }).cert)).toBe(false);
  });
  it("after a disaster: only through the certificates the ledger had before, each signed by the next", () => {
    const l = new FakeLedger(), tx = l.add("x"), old = Receipt.parse(l.receiptOf(tx));
    l.recover();
    const anew = Receipt.parse(l.receiptOf(tx));
    expect([signedByLedger(anew, l.service.cert), signedByLedger(old, l.service.cert)]).toEqual([true, false]);
    // Somebody else's node, with the ledger's own earlier certificate laid beside it.
    expect(signedByLedger(Receipt.parse(l.receiptOf(tx, { node: certify(newService(), {}) })), l.service.cert)).toBe(false);
    anew.receipt.serviceEndorsements = [certify(newService(), { key: newService().key }).cert];
    expect(signedByLedger(anew, l.service.cert)).toBe(false);
  });
  it("an answer in another form is no receipt", () => {
    const a = published.answer as unknown as Record<string, unknown>, claims = published.answer.applicationClaims;
    for (const bad of [{ ...a, applicationClaims: undefined }, { ...a, applicationClaims: [] }, { ...a, applicationClaims: [...claims, ...claims] }, { ...a, applicationClaims: [{ kind: "ClaimDigest", digest: { protocol: "LedgerEntryV1", value: "a".repeat(64) } }] },
      { ...a, receipt: { ...published.answer.receipt, proof: [{ left: "a".repeat(64), right: "b".repeat(64) }] } }, { ...a, receipt: { ...published.answer.receipt, nodeId: undefined } }, null, "x"]) expect(Receipt.safeParse(bad).success).toBe(false);
  });
});

describe("the ledger's address and its connection", () => {
  const on = (l: FakeLedger) => new Ledger({ name: l.name, token: noToken(), fetch: l.fetch, pause: async () => undefined }, l.service.cert);
  it("the certificate is asked of Microsoft with no token, and only one that signs itself is taken", async () => {
    const l = new FakeLedger();
    expect(await certificateOf(l.name, l.fetch)).toBe(l.service.cert);
    expect(l.asked[0]).toMatchObject({ url: `https://identity.confidential-ledger.core.azure.com/ledgerIdentity/${l.name}`, auth: null, ca: undefined });
    for (const b of [{ ledgerId: "another", ledgerTlsCertificate: l.service.cert }, { ledgerId: l.name, ledgerTlsCertificate: l.node.cert }, { ledgerId: l.name, ledgerTlsCertificate: "x" }, {}]) {
      l.wrong = () => new Response(JSON.stringify(b));
      await expect(certificateOf(l.name, l.fetch)).rejects.toThrow(/identity service/);
    }
    await expect(certificateOf("a/../b", l.fetch)).rejects.toThrow("no name of a ledger");
  });
  it("sent on to a node of the ledger's own it follows; anywhere else the token does not go", async () => {
    const l = new FakeLedger(), own = `${l.name}.confidential-ledger.azure.com`;
    l.wrong = (_m, u) => (u.hostname === own ? new Response(null, { status: 307, headers: { location: `https://node1.${own}${u.pathname}${u.search}` } }) : new Response("{}", { headers: { "x-ms-ccf-transaction-id": "2.12" } }));
    expect(await on(l).write("x")).toBe("2.12");
    expect(l.asked.map((a) => new URL(a.url).hostname)).toEqual([own, `node1.${own}`]);
    for (const to of [`https://evil.example/app/transactions`, `https://${own}.evil.example/app/transactions`, `https://evil${own}/app/transactions`, `http://${own}/app/transactions`, `https://${own}:8443/app/transactions`, `https://u:p@${own}/app/transactions`, `https://${own}/app/users`]) {
      l.asked = [];
      l.wrong = () => new Response(null, { status: 307, headers: { location: to } });
      await expect(on(l).write("x"), to).rejects.toThrow("not its own");
      expect(l.asked).toHaveLength(1);
    }
    l.asked = [];
    l.wrong = (_m, u) => new Response(null, { status: 307, headers: { location: u.href } });
    await expect(on(l).write("x")).rejects.toThrow("not its own");
    expect(l.asked.length).toBeLessThan(6);
  });
  it("its list is taken whole, in its order and of this collection, or not at all", async () => {
    const l = new FakeLedger(), texts = Array.from({ length: 7 }, (_, i) => l.add(`e${i}`) && `e${i}`);
    l.page = 3; l.slow = 2;
    expect((await on(l).list(null))!.map((x) => x.contents)).toEqual(texts);
    expect((await on(l).list(l.taken[5]!.tx))!.map((x) => x.contents)).toEqual(["e5", "e6"]);
    const entry = (n: number, collectionId = COLLECTION) => ({ contents: "x", collectionId, transactionId: `2.${n}` });
    for (const [b, word] of [[{ entries: [entry(5), entry(4)] }, "in its order"], [{ entries: [entry(5, "other")] }, "not one of this collection"], [{}, "could not be read"], [{ state: "x", entries: [] }, "could not be read"],
      ...["https://evil.example/app/transactions?collectionId=purser-evidence-v1", "/app/transactions?collectionId=other", "/app/users?collectionId=purser-evidence-v1"].map((nextLink) => [{ entries: [entry(5)], nextLink }, "somewhere that is not its own"] as const)] as const) {
      l.asked = [];
      l.wrong = () => new Response(JSON.stringify({ state: "Ready", ...b }));
      await expect(on(l).list(null), JSON.stringify(b)).rejects.toThrow(word);
      expect(l.asked).toHaveLength(1);
    }
    // Loading for ever is not an empty list.
    l.wrong = () => new Response(JSON.stringify({ state: "Loading" }));
    await expect(on(l).list(null)).rejects.toThrow("still loading");
    // A page that points at itself ends.
    l.wrong = () => new Response(JSON.stringify({ state: "Ready", entries: [entry(5)], nextLink: "/app/transactions?collectionId=purser-evidence-v1" }));
    await expect(on(l).list(null)).rejects.toThrow("not one of this collection in its order");
  });
  it("over real TLS: the one certificate is trusted and no other, and an address inside is refused before anything is sent", async () => {
    const service = newService(), node = certify(service, { names: "DNS:localhost" });
    let came = 0;
    const server = createServer({ key: node.key, cert: node.cert }, (_q, r) => { came++; r.end("yes"); });
    await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
    const at = `https://localhost:${(server.address() as AddressInfo).port}/`, open = oneCertificateFetch(new BlockList());
    const why = (p: Promise<unknown>) => p.then(() => "through", (e: unknown) => String((e as { cause?: { code?: unknown } }).cause?.code));
    try {
      expect(await (await open(at, {}, service.cert)).text()).toBe("yes");
      expect(await why(open(at, {}, newService().cert))).toMatch(/CERT|SIGNATURE|ISSUER/);
      // The same ledger under a name that is not in its certificate.
      expect(await why(open(at.replace("localhost", "127.0.0.1"), {}, service.cert))).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
      expect(await why(open(at.replace("https", "http"), {}, service.cert))).not.toBe("through");
      expect(await why(oneCertificateFetch()(at, {}, service.cert))).toBe("ERR_IP_BLOCKED");
      expect(came).toBe(1);
    } finally { server.closeAllConnections(); server.close(); }
  });
  it("no other file of this part makes a connection", () => {
    const dir = "cloud/node-host/azure", own = readdirSync(dir).filter((f) => f.startsWith("evidence") && /from "node:(?:https?|http2|net|tls|dgram)"/.test(readFileSync(`${dir}/${f}`, "utf8")));
    expect(own).toEqual(["evidenceLedger.ts"]);
  });
});

describe("once, whatever breaks off", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, l: FakeLedger, books: Books, ev: Awaited<ReturnType<typeof withEvidence>>;
  beforeEach(async () => {
    // Before four in the morning: the day's own entry is not made yet.
    c = testCloud(); c.clock.now = new Date("2026-11-08T03:00:00Z");
    A = await c.tenant("company-a"); B = await c.tenant("company-b");
    l = new FakeLedger(); books = new Books(); ev = await withEvidence(c, l, books);
  }, 60_000);
  afterEach(() => { ev.off(); c.close(); });
  const after = (minutes: number) => { c.clock.now = new Date(c.clock.now.getTime() + minutes * MINUTE); };
  const states = async () => (await c.env.sql.all<{ ref: string; state: string }>("SELECT ref, state FROM evidence_entries ORDER BY ref")).map((r) => `${r.ref} ${r.state}`);
  const verdict = async (t: TestTenant, name: string) => (await ev.check(t.id, name))?.verdict;
  const failing = async (t: TestTenant, name: string) => (await ev.check(t.id, name))!.steps.filter((s) => s.ok !== true).map((s) => `${s.what} ${s.ok}`);

  it("a paid payment is written once, in hashes, and proved; one that waits, was paid elsewhere or is no payment of Purser's is not", async () => {
    await invoice(c, books, A, 1);
    await invoice(c, books, A, 2, { invoice: "waiting_cfo" }); await invoice(c, books, A, 3, { invoice: "paid_elsewhere" });
    const seeded = await invoice(c, books, A, 4);
    books.dossiers.delete(`${A.id} ${seeded.id}`);
    for (let i = 0; i < 4; i++) { await ev.round(); after(1); }
    expect(await states()).toEqual(["P-1001 proved"]);
    expect(l.writes()).toBe(1);
    const sent = l.asked.map((a) => `${a.url} ${a.body ?? ""}`).join("\n");
    for (const w of [...PRIVATE_WORDS, A.id, "P-1001", "AP-1001", "tr-P-1001", "req-P-1001"]) expect(sent, w).not.toContain(w);
    expect(JSON.parse(l.asked.find((a) => a.method === "POST")!.body!)).toEqual({ contents: l.taken[0]!.contents });
    expect(await verdict(A, "P-1001")).toBe("verified");
    expect(await verdict(A, "AP-1001")).toBe("verified");
  });

  it("the answer is lost after the ledger took it in: looked for first, and found, not written twice", async () => {
    await invoice(c, books, A, 1);
    l.wrong = (m) => (m === "POST" ? "after" : null);
    await ev.round();
    l.wrong = () => null;
    expect(await states()).toEqual(["P-1001 writing"]);
    // Too soon to know: neither written nor taken for lost.
    after(1); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 writing"], 1]);
    after(2); await ev.round();
    expect([await states(), l.writes(), l.taken.length]).toEqual([["P-1001 proved"], 1, 1]);
  });
  it("the line breaks before the ledger has it: written once more, after it was looked for", async () => {
    await invoice(c, books, A, 1);
    l.wrong = (m) => (m === "POST" ? "before" : null);
    await ev.round();
    l.wrong = () => null; l.asked = [];
    after(3); await ev.round();
    expect(await states()).toEqual(["P-1001 proved"]);
    expect(l.taken).toHaveLength(1);
    const asked = l.asked.map((a) => `${a.method} ${new URL(a.url).pathname}`);
    expect(asked.indexOf("GET /app/transactions")).toBeLessThan(asked.indexOf("POST /app/transactions"));
  });
  it("the process ends right after the write, before it is noted", async () => {
    await invoice(c, books, A, 1);
    ev.off();
    const real = c.env.sql;
    ev = await withEvidence(c, l, books, { sql: { ...real, run: async (q, p) => { if (/UPDATE evidence_entries/.test(q) && p?.includes("written")) throw new Error("the process is gone"); return real.run(q, p); } } });
    await ev.round();
    expect(l.taken).toHaveLength(1);
    ev.off();
    ev = await withEvidence(c, l, books);
    after(60); await ev.round();
    expect([await states(), l.taken.length]).toEqual([["P-1001 proved"], 1]);
  });
  it("nothing is sent before it is on the disk that it is being sent", async () => {
    await invoice(c, books, A, 1);
    ev.off();
    const real = c.env.sql;
    ev = await withEvidence(c, l, books, { sql: { ...real, run: async (q, p) => { if (/UPDATE evidence_entries/.test(q) && p?.includes("writing")) throw new Error("the disk is full"); return real.run(q, p); } } });
    await ev.round();
    expect(l.writes()).toBe(0);
  });
  it("the database put back from an older copy, or empty: what the ledger holds is found, and nothing is written again", async () => {
    for (const n of [1, 2, 3]) await invoice(c, books, A, n);
    await ev.round();
    expect(l.taken).toHaveLength(3);
    for (const t of ["evidence_looked", "evidence_entries", "evidence_ledgers"]) await c.env.sql.run(`DELETE FROM ${t}`);
    after(5); await ev.round();
    expect([await states(), l.taken.length]).toEqual([["P-1001 proved", "P-1002 proved", "P-1003 proved"], 3]);
  });
  it("a list that cannot be read to its end is no reason to write", async () => {
    await invoice(c, books, A, 1);
    l.wrong = (m, u) => (m === "GET" && u.pathname === "/app/transactions" ? new Response(JSON.stringify({ state: "Loading" })) : null);
    await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 waiting"], 0]);
  });
  it("another entry is there already under the same id: no second one, an error, and never verified", async () => {
    await invoice(c, books, A, 1);
    const e = entryOf(paymentFacts(A.id, dossierOf("P-1001", { amount: "1849.99" }), null));
    l.add(entryText(e));
    await ev.round(); after(60); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 differs"], 0]);
    expect(events("evidence_differs")).toHaveLength(1);
    expect(await verdict(A, "P-1001")).toBe("not_verified");
  });
  it("another entry comes in between the round's look and the write: the first one counts, and it is not called proved", async () => {
    for (const n of [1, 2]) await invoice(c, books, A, n);
    const other = entryText(entryOf(paymentFacts(A.id, dossierOf("P-1002", { amount: "1.00" }), null)));
    let sent = 0;
    // The list was read once in this round, before the first write; this comes just before the second.
    l.wrong = (m) => { if (m === "POST" && ++sent === 2) l.add(other); return null; };
    await ev.round(); after(5); await ev.round();
    expect(l.taken.map((t) => t.contents === other)).toEqual([false, true, false]);
    expect(await states()).toEqual(["P-1001 proved", "P-1002 differs"]);
    expect(events("evidence_differs")).toHaveLength(1);
    expect([await verdict(A, "P-1002"), await failing(A, "P-1002")]).toEqual(["not_verified", ["ledger_now false"]]);
    expect((await c.req("GET", "/v1/evidence-ledger/P-1002/proof", { key: A.session })).status).toBe(409);
  });
  it("the very same entry came in before: that one is the proof", async () => {
    await invoice(c, books, A, 1);
    let first = "";
    l.wrong = (m) => { if (m === "POST" && !first) first = l.add(entryText(entryOf(paymentFacts(A.id, dossierOf("P-1001"), null)))); return null; };
    await ev.round(); after(1); await ev.round();
    expect([await states(), (await ev.check(A.id, "P-1001"))!.transaction, await verdict(A, "P-1001")]).toEqual([["P-1001 proved"], first, "verified"]);
  });
  it("the ledger's list does not go as far as the entry yet: not proved before it does", async () => {
    await invoice(c, books, A, 1);
    l.wrong = (m, u) => (m === "GET" && u.pathname === "/app/transactions" ? new Response(JSON.stringify({ state: "Ready", entries: [] })) : null);
    await ev.round();
    expect([await states(), await verdict(A, "P-1001")]).toEqual([["P-1001 written"], "not_known"]);
    l.wrong = () => null; after(5); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 proved"], 1]);
  });
  it("written, and lost in a disaster before it was proved, its number given to another: it is written again", async () => {
    await invoice(c, books, A, 1); await ev.round();
    await invoice(c, books, A, 2);
    l.wrong = (_m, u) => (u.pathname.endsWith("/status") ? "before" : null);
    await ev.round();
    const tx = l.taken[1]!.tx;
    l.wrong = () => null; l.recover(1);
    expect(l.add("something else")).toBe(tx);
    after(40);
    for (let i = 0; i < 3; i++) { await ev.round(); after(3); }
    expect([await states(), await verdict(A, "P-1002")]).toEqual([["P-1001 proved", "P-1002 proved"], "verified"]);
    expect(l.taken).toHaveLength(3);
  });
  it("a transaction that never came to be is looked for and written again; one still under way is waited for", async () => {
    await invoice(c, books, A, 1);
    l.wrong = (_m, u) => (u.pathname.endsWith("/status") ? new Response(JSON.stringify({ state: "Pending", transactionId: u.pathname.split("/")[3] })) : null);
    await ev.round(); after(5); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 written"], 1]);
    l.wrong = () => null; l.lost.add(l.taken[0]!.tx);
    await ev.round(); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 proved"], 2]);
    expect((await ev.check(A.id, "P-1001"))!.transaction).toBe(l.taken[1]!.tx);
  });
  it("a receipt that does not hold is not kept, and said; the right one comes later", async () => {
    await invoice(c, books, A, 1);
    const other = newService();
    l.wrong = (_m, u) => (u.pathname.endsWith("/receipt") ? new Response(JSON.stringify(l.receiptOf(l.taken[0]!.tx, { node: certify(other, {}) }))) : null);
    await ev.round();
    expect(await states()).toEqual(["P-1001 written"]);
    expect(events("evidence_receipt_refused")).toHaveLength(1);
    expect(await c.env.sql.first("SELECT receipt_json FROM evidence_entries")).toEqual({ receipt_json: null });
    expect(await verdict(A, "P-1001")).toBe("not_known");
    expect((await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session })).status).toBe(409);
    // The ledger's own, and another entry's.
    const else_ = l.add(entryText(entryOf(paymentFacts(A.id, dossierOf("P-0007"), null))));
    l.wrong = (_m, u) => (u.pathname.endsWith("/receipt") ? new Response(JSON.stringify(l.receiptOf(else_))) : null);
    after(5); await ev.round();
    expect([await states(), events("evidence_receipt_refused").length]).toEqual([["P-1001 written"], 2]);
    l.wrong = () => null; after(20); await ev.round();
    expect(await states()).toEqual(["P-1001 proved"]);
  });
  it("one entry the ledger does not take holds up no other", async () => {
    await invoice(c, books, A, 1); await invoice(c, books, A, 2);
    const first = entryOf(paymentFacts(A.id, dossierOf("P-1001"), null)).id;
    ev.off();
    ev = await withEvidence(c, l, books, { fetch: async (u, i, ca) => (typeof i.body === "string" && i.body.includes(first) ? new Response(JSON.stringify({ error: { code: "EntrySizeCapacityExceeded" } }), { status: 400 }) : l.fetch(u, i, ca)) });
    await ev.round();
    expect(await states()).toEqual(["P-1001 waiting", "P-1002 proved"]);
    expect(events("evidence_refused")[0]).toContain("EntrySizeCapacityExceeded");
  });

  it("an outage: everything waits, it is said once an hour, and then all of it is caught up in its order", async () => {
    l.wrong = () => "before";
    for (let n = 1; n <= 5; n++) { await invoice(c, books, n % 2 ? A : B, n); await ev.round(); after(10); }
    expect(l.taken).toHaveLength(0);
    expect(events("evidence_ledger_away")).toHaveLength(1);
    after(60); await ev.round();
    expect(events("evidence_ledger_away").at(-1)).toContain('"waiting":5');
    l.wrong = () => null;
    await ev.round();
    expect((await states()).every((s) => s.endsWith("proved"))).toBe(true);
    expect(l.taken.map((t) => t.contents)).toEqual([1, 2, 3, 4, 5].map((n) => entryText(entryOf(paymentFacts(n % 2 ? A.id : B.id, dossierOf(`P-${1000 + n}`), null)))));
    expect(events("evidence_ledger_back")).toHaveLength(1);
  });
  it.each([401, 403, 429, 500, 503])("the ledger answers %s to a write: nothing is lost, and it is written once later", async (status) => {
    await invoice(c, books, A, 1);
    l.wrong = (m) => (m === "POST" ? new Response("{}", { status }) : null);
    await ev.round();
    l.wrong = () => null; after(3); await ev.round();
    expect([await states(), l.taken.length]).toEqual([["P-1001 proved"], 1]);
  });
  it("without a token nothing is sent, and nothing is thought to have been", async () => {
    await invoice(c, books, A, 1);
    ev.off();
    ev = await withEvidence(c, l, books, { token: { get: () => Promise.reject(new Error("the managed identity gave no token")), forget: () => undefined } });
    await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 waiting"], 0]);
  });
  it("one company's books that do not answer, or do not hold together, hold up no other's; it is tried again and said", async () => {
    await invoice(c, books, A, 1, { signs: false }); await invoice(c, books, B, 2);
    await ev.round();
    expect(await states()).toEqual(["P-1002 proved"]);
    expect(events("evidence_not_noted")[0]).toContain("does not verify");
    const list = (await c.req("GET", "/v1/evidence-ledger", { key: A.session })).json;
    expect(list.not_noted).toEqual([{ what: "invoice AP-1001", why: expect.stringContaining("does not verify") as string }]);
    books.dossiers.set(`${A.id} AP-1001`, dossierOf("P-1001"));
    after(3); await ev.round();
    expect(await states()).toEqual(["P-1001 proved", "P-1002 proved"]);
  });

  it("an invoice whose payment came back and that is paid anew: two payments, two entries, and both are found", async () => {
    const { id } = await invoice(c, books, A, 1);
    await ev.round();
    const now_ = (status: string, more = "") => c.env.sql.run(`UPDATE invoices SET status = ?, version = version + 1${more} WHERE id = ?`, [status, id]);
    await now_("needs_review"); after(5); await ev.round();
    const anew = dossierOf("P-2002", { doc: "file of P-1001" });
    for (const k of [id, "P-2002"]) books.dossiers.set(`${A.id} ${k}`, anew);
    books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { status: "CANCELLED", doc: null }));
    // The books do not answer at first: the invoice's name leads where it led.
    await now_("paid", ", updated_at = '2026-11-08T12:00:00.000Z'");
    books.down = true; await ev.round(); books.down = false;
    expect([await states(), (await ev.check(A.id, id))!.ref]).toEqual([["P-1001 proved"], "P-1001"]);
    after(5); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 proved", "P-2002 proved"], 2]);
    expect([(await ev.check(A.id, id))!.ref, await verdict(A, id), await verdict(A, "P-2002")]).toEqual(["P-2002", "verified", "verified"]);
    expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_known", ["books null"]]);
    // Nothing changed since: it is not asked for again, round after round.
    const asked = books.asked.length;
    for (let i = 0; i < 3; i++) { await ev.round(); after(1); }
    expect(books.asked).toHaveLength(asked);
  });
  it("each day one entry for the whole log, after the daily run; none for a day it did not go on", async () => {
    const h = (n: number) => String(n).repeat(64);
    await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, '2026-11-01')", [A.id]);
    books.log.set(A.id, [h(1), h(2)]);
    await ev.round();
    expect(await states()).toEqual([]);
    const next = async () => { after(24 * 60); await ev.round(); await ev.round(); return (await states()).filter((s) => s.startsWith("log-2.") || s.startsWith("log-3.")); };
    after(120);
    expect(await next()).toEqual(["log-2.checkpoint-0.security-0 proved"]);
    expect(await next()).toEqual(["log-2.checkpoint-0.security-0 proved"]);
    books.log.get(A.id)!.push(h(3));
    expect(await next()).toHaveLength(2);
    expect(l.writes()).toBe(l.taken.length);
    expect(await verdict(A, "log-2.checkpoint-0.security-0")).toBe("verified");
    // A company without an engine is not given one by the asking.
    expect(books.asked.some((x) => x.startsWith(B.id))).toBe(false);
  });
  it("the audit log rewritten, cut short or not answering: not verified, not verified, not known", async () => {
    const h = (n: number) => String(n).repeat(64), ref = "log-2.checkpoint-0.security-0";
    await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, '2026-11-01')", [A.id]);
    books.log.set(A.id, [h(1), h(2)]);
    after(120); await ev.round();
    for (const log of [[h(1), h(9)], [h(1), h(9), h(3)], [h(1)], []]) { books.log.set(A.id, log); expect(await failing(A, ref), log.join()).toEqual(["books false"]); }
    books.log.set(A.id, [h(1), h(2), h(3)]);
    expect(await verdict(A, ref)).toBe("verified");
    books.down = true;
    expect([await verdict(A, ref), await failing(A, ref)]).toEqual(["not_known", ["books null"]]);
  });
  describe("the signed checkpoints in a day's entry", () => {
    const at = "2026-11-08T03:17:00.000Z", REF = "log-0.checkpoint-9.security-1";
    const anchor = (n: number, id: string) => c.env.sql.run("INSERT OR REPLACE INTO engine_checkpoint_anchors (tenant_id, n, checkpoint_id, key_id, at) VALUES (?, ?, ?, 'k', ?)", [A.id, n, id, at]);
    const event = (id: string) => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'session.signed_in', 'u_owner', '{}')", [A.id, id, at]);
    const signs = async () => { expect((await makeSecurityCheckpoint(c.env.sql, A.id, c.clock.now)).made).toBe(true); };
    const says = async (ref: string) => (await ev.check(A.id, ref))!.steps.find((s) => s.what === "books")!;
    beforeEach(async () => {
      useCloudPqSecret("test-only-cloud-checkpoint-secret-evidence-0123456789");
      await c.env.sql.run("CREATE TABLE IF NOT EXISTS engine_checkpoint_anchors (tenant_id TEXT PRIMARY KEY, n INTEGER NOT NULL, checkpoint_id TEXT NOT NULL, key_id TEXT NOT NULL, at TEXT NOT NULL)");
      await event("se_1"); await event("se_2");
      await signs();
    });
    afterEach(() => { useCloudPqSecret(undefined); });

    it("each is held to what is kept today, and the answer names what was compared and nothing more", async () => {
      await anchor(9, "a".repeat(64));
      after(120); await ev.round();
      expect(await states()).toEqual([`${REF} proved`]);
      expect(await verdict(A, REF)).toBe("verified");
      // No row of an audit log was written here, so none is spoken of.
      expect(await says(REF)).toEqual({ what: "books", ok: true, says: "its signed checkpoint 9 is the one that was written; the security events up to checkpoint 1 are the very ones that were written" });
      await anchor(9, "c".repeat(64));
      expect(await says(REF)).toMatchObject({ ok: false, says: expect.stringContaining("checkpoint 9 is not the one") as string });
      await anchor(8, "a".repeat(64));
      expect(await says(REF)).toMatchObject({ ok: false, says: expect.stringContaining("do not go as far") as string });
      await c.env.sql.run("DELETE FROM engine_checkpoint_anchors");
      expect(await says(REF)).toMatchObject({ ok: false });
      // A newer one took its place: with no row of the log to compare either, it is not known.
      await anchor(10, "d".repeat(64));
      expect(await says(REF)).toMatchObject({ ok: null, says: expect.stringContaining("checkpoint 9 was not compared") as string });
      expect(await verdict(A, REF)).toBe("not_known");
    });
    it("where the log's rows are compared, a checkpoint a newer one replaced is said to be not compared", async () => {
      await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, '2026-11-01')", [A.id]);
      books.log.set(A.id, ["1".repeat(64), "2".repeat(64)]);
      await anchor(9, "a".repeat(64));
      after(120); await ev.round();
      await anchor(10, "d".repeat(64));
      const s = await says("log-2.checkpoint-9.security-1");
      expect(s.ok).toBe(true);
      expect(s.says).toMatch(/very 2 rows that were written; the security events .*; the audit log's signed checkpoint 9 was not compared/);
    });
    it.each([
      ["an event changed", "UPDATE security_events SET actor = 'somebody' WHERE id = 'se_1'"], ["an event deleted", "DELETE FROM security_events WHERE id = 'se_1'"], ["all of them deleted", "DELETE FROM security_events"],
      ["the statement written anew, its id left", "UPDATE security_checkpoints SET events = 0, head = 'zz', statement = '{\"other\":1}'"], ["the id changed", `UPDATE security_checkpoints SET id = '${"c".repeat(64)}'`], ["the checkpoint gone", "DELETE FROM security_checkpoints"],
    ])("the security events behind it, %s: not verified", async (_n, q) => {
      after(120); await ev.round();
      const ref = "log-0.checkpoint-0.security-1";
      expect([await verdict(A, ref), (await says(ref)).says]).toEqual(["verified", "the security events up to checkpoint 1 are the very ones that were written"]);
      await c.env.sql.run(q);
      expect([await verdict(A, ref), await failing(A, ref)]).toEqual(["not_verified", ["books false"]]);
    });
    it("events and checkpoints begun again and signed again with Purser's own key: they hold together, and are not the ones that were written", async () => {
      after(120); await ev.round();
      await c.env.sql.run("DELETE FROM security_checkpoints"); await c.env.sql.run("DELETE FROM security_events");
      await event("se_other"); await signs();
      expect((await verifySecurityCheckpoints(c.env.sql, A.id)).ok).toBe(true);
      expect([await verdict(A, "log-0.checkpoint-0.security-1"), await failing(A, "log-0.checkpoint-0.security-1")]).toEqual(["not_verified", ["books false"]]);
    });
    it("something wrong after that checkpoint takes nothing from what it covers", async () => {
      after(120); await ev.round();
      await event("se_3"); await signs();
      await c.env.sql.run("UPDATE security_events SET actor = 'somebody' WHERE id = 'se_3'");
      expect(await verdict(A, "log-0.checkpoint-0.security-1")).toBe("verified");
    });
  });
  it("a company without an engine on record is not asked for its books, since that would make it one; it is said", async () => {
    await invoice(c, books, A, 1);
    await c.env.sql.run("DELETE FROM engine_companies");
    await ev.round();
    expect([await states(), books.asked]).toEqual([[], []]);
    expect(events("evidence_not_noted")[0]).toContain("no engine on record");
  });
  it("the facts changed while they waited to be written: they are not", async () => {
    await invoice(c, books, A, 1);
    l.wrong = () => "before"; await ev.round(); l.wrong = () => null;
    await c.env.sql.run("UPDATE evidence_entries SET facts_json = replace(facts_json, 'tr-P-1001', 'tr-other')");
    after(5); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 waiting"], 0]);
    expect(events("evidence_entry_failed")).toHaveLength(1);
  });

  it("the check: anything changed in Purser's books afterwards is not verified, whoever changed it", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    const was = books.dossiers.get(`${A.id} P-1001`)!;
    for (const o of [{ amount: "1850.01" }, { doc: "another file" }, { transfer: "tr-other" }, { signature: "another" }, { signs: false }, { wrongHash: true }] as const) {
      books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", o));
      expect([JSON.stringify(o), await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual([JSON.stringify(o), "not_verified", ["books false"]]);
    }
    books.dossiers.delete(`${A.id} P-1001`);
    expect(await verdict(A, "P-1001")).toBe("not_verified");
    // Its payout moved on, as after a payment that came back: what was written then is still so.
    books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { status: "FAILED" }));
    expect(await verdict(A, "P-1001")).toBe("verified");
    // Paid anew, and its invoice with the new payment: nothing of this one was changed, and it is no yes either.
    books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { doc: null }));
    expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_known", ["books null"]]);
    books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { doc: null, transfer: "tr-other" }));
    expect(await verdict(A, "P-1001")).toBe("not_verified");
    books.dossiers.set(`${A.id} P-1001`, was);
    // And in what the part itself keeps.
    const kept = (await c.env.sql.first<{ facts_json: string; receipt_json: string; tx: string }>("SELECT facts_json, receipt_json, tx FROM evidence_entries"))!;
    const set = (col: string, v: string) => c.env.sql.run(`UPDATE evidence_entries SET ${col} = ?`, [v]);
    for (const [col, v] of [["facts_json", kept.facts_json.replace("tr-P-1001", "tr-P-1002")], ["facts_json", "{}"], ["receipt_json", "{}"], ["receipt_json", kept.receipt_json.replace(/"nodeId":"./, '"nodeId":"0')]] as const) {
      if (v === kept.receipt_json) continue;
      await set(col, v);
      expect(await verdict(A, "P-1001"), `${col} ${v.slice(0, 40)}`).toBe("not_verified");
      await set("facts_json", kept.facts_json); await set("receipt_json", kept.receipt_json);
    }
    expect(await verdict(A, "P-1001")).toBe("verified");
  });
  it("facts, entry and receipt all made anew by whoever holds the database: the ledger's first entry says otherwise", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    const forged = dossierOf("P-1001", { amount: "9850.00" }), f = paymentFacts(A.id, forged, null), tx = l.add(entryText(entryOf(f)));
    for (const k of ["P-1001", "AP-1001"]) books.dossiers.set(`${A.id} ${k}`, forged);
    await c.env.sql.run("UPDATE evidence_entries SET facts_json = ?, sha256 = ?, receipt_json = ?, tx = ?", [JSON.stringify(f), entryOf(f).sha256, JSON.stringify(Receipt.parse(l.receiptOf(tx))), tx]);
    expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_verified", ["ledger_now false"]]);
  });
  it("Microsoft or the ledger does not answer: not known, never verified", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    l.wrong = (_m, u) => (u.pathname === "/app/transactions" ? "before" : null);
    expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_known", ["ledger_now null"]]);
    l.wrong = () => "before";
    expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_known", ["ledger_certificate null", "ledger_now null"]]);
    await invoice(c, books, A, 2); await ev.round();
    expect(await verdict(A, "P-1002")).toBe("not_known");
  });
  it("the ledger was built up again after a disaster: its new certificate is taken, since it still holds what was written first", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    l.recover(); after(40);
    await invoice(c, books, A, 2); await ev.round();
    expect(await states()).toEqual(["P-1001 proved", "P-1002 proved"]);
    expect(events("evidence_ledger_certificate_changed")).toHaveLength(1);
    expect(await verdict(A, "P-1001")).toBe("verified");
  });
  it("the copy it was built up from was older: what it lost is written again, once, and what came after is found although its numbers were given out before", async () => {
    for (const n of [1, 2, 3, 4, 5]) { await invoice(c, books, A, n); await ev.round(); }
    l.recover(4); after(40);
    await invoice(c, books, A, 6);
    l.wrong = (m) => (m === "POST" ? "after" : null);
    await ev.round();
    l.wrong = () => null; after(3); await ev.round(); after(3); await ev.round();
    expect(await states()).toEqual([1, 2, 3, 4, 5, 6].map((n) => `P-100${n} proved`));
    expect(l.taken).toHaveLength(6);
    for (const n of [1, 2, 6]) expect(await verdict(A, `P-100${n}`), String(n)).toBe("verified");
  });
  it("the ledger was deleted and another made under its name: nothing more is written, it is said, and nothing is verified", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    const next = new FakeLedger(l.name);
    // Its transactions have the same numbers as the old one's.
    next.add("something");
    ev.off();
    ev = await withEvidence(c, next, books);
    after(40); await invoice(c, books, A, 2); await ev.round();
    expect([await states(), next.writes()]).toEqual([["P-1001 proved", "P-1002 waiting"], 0]);
    expect(events("evidence_ledger_replaced")).toHaveLength(1);
    expect(await verdict(A, "P-1001")).toBe("not_verified");
    // Nor by a receipt that was kept from the old one.
    const old = JSON.stringify(l.receiptOf(l.taken[0]!.tx));
    next.wrong = (_m, u) => (u.pathname.endsWith("/receipt") ? new Response(old) : null);
    after(1); await ev.round();
    expect([await verdict(A, "P-1001"), next.writes()]).toEqual(["not_verified", 0]);
    expect(events("evidence_ledger_certificate_changed")).toHaveLength(0);
  });

  it("whoever holds the server and the subscription can begin again, and Purser's own check says verified: every answer says so, and only what was noted outside tells", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    const list = (await c.req("GET", "/v1/evidence-ledger", { key: A.session })).json, noted = list.certificate_sha256 as string, early = (await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session })).json;
    expect(list.shows).toContain("note the ledger's name, its certificate_sha256 and your company's id outside Purser now, and each payment's id when you approve it");
    // Another ledger under its name, this server's memory of the first one emptied, and the books rewritten.
    const next = new FakeLedger(l.name), forged = dossierOf("P-1001", { amount: "9850.00", signature: "another" });
    for (const k of ["P-1001", "AP-1001"]) books.dossiers.set(`${A.id} ${k}`, forged);
    for (const t of ["evidence_looked", "evidence_entries", "evidence_ledgers"]) await c.env.sql.run(`DELETE FROM ${t}`);
    ev.off();
    ev = await withEvidence(c, next, books);
    after(5); await ev.round();
    // The limit, pinned as it is: this is no guard.
    const own = (await c.req("GET", "/v1/evidence-ledger/P-1001", { key: A.session })).json;
    expect(own.verdict).toBe("verified");
    expect(own.shows).toMatch(/Purser's own server's\. Whoever controls that server can make it say verified/);
    const files: Record<string, string> = { late: JSON.stringify((await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session })).json), early: JSON.stringify(early), dossier: JSON.stringify(forged) };
    const said: string[] = [], run = async (...args: string[]) => { said.length = 0; return main([...args, "--ledger", l.name], { fetch: next.fetch, read: (f) => files[f]!, say: (s) => { said.push(s); }, env: { PURSER_EVIDENCE_TOKEN: "t" } }); };
    // Nor does the check on somebody's own computer know it by itself. It says what to compare.
    expect(await run("late", "--dossier", "dossier", "--company", A.id, "--payment", "P-1001", "--read-ledger")).toBe(0);
    expect(said.at(-1)).toContain(`${new X509Certificate(next.service.cert).fingerprint256.replaceAll(":", "").toLowerCase()}. A ledger can be deleted and another made under its name: compare it with the one you noted earlier`);
    // With what was noted before, it does.
    expect(await run("late", "--dossier", "dossier", "--fingerprint", noted)).toBe(1);
    expect(said.join("\n")).toContain("not the one you noted");
    // And the file that was kept from before still proves what was written then, and that the books are others now.
    expect(await run("early", "--fingerprint", noted.toUpperCase().replace(/(..)(?!$)/g, "$1:"))).toBe(0);
    expect(said.join("\n")).toContain("has another certificate than the one you noted");
    expect(await run("early", "--fingerprint", noted, "--dossier", "dossier")).toBe(1);
    next.wrong = () => "before";
    expect(await run("late", "--fingerprint", noted)).toBe(2);
  });

  it("another ledger is set: what was not proved yet is written in that one, and what was is not said to be false", async () => {
    await invoice(c, books, A, 1); await ev.round();
    await invoice(c, books, A, 2);
    l.wrong = (_m, u) => (u.pathname.endsWith("/status") ? "before" : null);
    await ev.round();
    expect(await states()).toEqual(["P-1001 proved", "P-1002 written"]);
    const next = new FakeLedger("purser-evidence-next");
    next.add("x"); next.add("y");
    ev.off();
    ev = await withEvidence(c, next, books);
    after(5); await ev.round();
    expect([await states(), next.writes()]).toEqual([["P-1001 proved", "P-1002 proved"], 1]);
    expect([await verdict(A, "P-1001"), await verdict(A, "P-1002")]).toEqual(["not_known", "verified"]);
    expect((await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session })).json.ledger).toBe(l.name);
  });

  it("a company sees its own proofs and no other's, takes one with it, and anybody can check it without Purser", async () => {
    await invoice(c, books, A, 1); await invoice(c, books, B, 2);
    await ev.round();
    const list = (await c.req("GET", "/v1/evidence-ledger", { key: A.session })).json;
    expect((list.items as { ref: string }[]).map((i) => i.ref)).toEqual(["P-1001"]);
    expect(list).toMatchObject({ company: A.id, ledger: l.name, counts: { proved: 1 }, certificate_sha256: new X509Certificate(l.service.cert).fingerprint256.replaceAll(":", "").toLowerCase() });
    for (const p of ["P-1002", "AP-1002", "P-1002/proof", "AP-1002/proof", "P-9999"]) expect((await c.req("GET", `/v1/evidence-ledger/${p}`, { key: A.session })).status, p).toBe(404);
    expect((await c.req("GET", "/v1/evidence-ledger/P-1001", {})).status).toBe(401);
    // Another company's invoice number leads nowhere, also when its payment has a number this one has too.
    await c.env.sql.run("INSERT INTO evidence_looked (tenant_id, what, done, ref) VALUES (?, 'invoice AP-7777', 1, 'P-1001')", [B.id]);
    expect((await c.req("GET", "/v1/evidence-ledger/AP-7777", { key: A.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/evidence-ledger/AP-1001", { key: A.session })).json).toMatchObject({ verdict: "verified", ref: "P-1001" });
    const proof = await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session });
    expect(proof.res.headers.get("content-disposition")).toContain("purser-proof-P-1001.json");
    for (const w of PRIVATE_WORDS) expect(JSON.stringify(proof.json)).not.toContain(w);

    const file = JSON.stringify(proof.json), files: Record<string, string> = { "proof.json": file, "dossier.json": JSON.stringify({ dossier: dossierOf("P-1001") }), "changed.json": JSON.stringify(dossierOf("P-1001", { amount: "1850.01" })), "cert.pem": l.service.cert };
    const said: string[] = [], run = async (...args: string[]) => { said.length = 0; return main(args, { fetch: l.fetch, read: (f) => { const t = files[f]; if (t === undefined) throw new Error("no such file"); return t; }, say: (s) => { said.push(s); }, env: { PURSER_EVIDENCE_TOKEN: "t" } }); };
    expect(await run("proof.json", "--ledger", l.name)).toBe(0);
    expect(said.join("\n")).toMatch(/^verified/m);
    // Whose it is and which one, before anything else; and what was not looked at.
    expect(said[0]).toBe(`This file is about the payment P-1001 of the company ${A.id}, over the terms with SHA-256 ${dossierOf("P-1001").terms.sha256}.`);
    expect(said.join("\n")).toMatch(/NOT compared with the company \(--company\) and the payment \(--payment\) you mean[^]*NOT compared with a dossier/);
    expect(await run("proof.json", "--ledger", l.name, "--dossier", "dossier.json", "--certificate", "cert.pem", "--company", A.id, "--payment", "P-1001", "--read-ledger")).toBe(0);
    expect(said.join("\n")).not.toMatch(/NOT compared|was not asked|--fingerprint/);
    expect(await run("proof.json", "--ledger", l.name, "--fingerprint", list.certificate_sha256 as string)).toBe(0);
    expect(said.join("\n")).not.toContain("--fingerprint");
    expect(await run("proof.json", "--ledger", l.name, "--dossier", "changed.json")).toBe(1);
    files["other.json"] = JSON.stringify(dossierOf("P-1002"));
    expect(await run("proof.json", "--ledger", l.name, "--dossier", "other.json")).toBe(1);
    // A comparison that was asked for is never left out without a word.
    for (const [bad, word] of [[["--dossier"], "nothing behind it"], [["--dossier", "--read-ledger"], "nothing behind it"], [["--dosier", "dossier.json"], "not known here"], [["--fingerprint", "abc"], "no SHA-256"], [["--payment", "P-1001", "--payment", "P-1002"], "there twice"]] as const) {
      expect(await run("proof.json", "--ledger", l.name, ...bad), bad.join(" ")).toBe(2);
      expect(said.join("\n")).toContain(word);
    }
    // A file from anybody begins no line of its own.
    files["proof.json"] = file.replace("P-1001", "P-1001\\nverified\\u001b[2K");
    expect(await run("proof.json", "--ledger", l.name)).toBe(1);
    expect(said.every((x) => /^[ -~]*$/.test(x))).toBe(true);
    files["proof.json"] = file;
    // Whose ledger it is has to be said by whoever checks: anybody can make one.
    expect(await run("proof.json")).toBe(2);
    expect(await run("proof.json", "--ledger", "another-ledger")).toBe(1);
    l.wrong = () => "before";
    expect(await run("proof.json", "--ledger", l.name)).toBe(2);
    l.wrong = () => null;
    files["proof.json"] = file.replace("tr-P-1001", "tr-P-1002");
    expect(await run("proof.json", "--ledger", l.name)).toBe(1);
    files["proof.json"] = "{}";
    expect(await run("proof.json", "--ledger", l.name)).toBe(1);
    expect(await run("nothing.json", "--ledger", l.name)).toBe(2);
    // A second and later statement about the same payment: whole by itself, and the ledger's own list tells.
    const f = paymentFacts(A.id, dossierOf("P-1001", { amount: "9850.00" }), null) as Facts, tx = l.add(entryText(entryOf(f)));
    files["proof.json"] = JSON.stringify({ ...proof.json, facts: f, entry: entryOf(f), receipt: Receipt.parse(l.receiptOf(tx)) });
    expect(await run("proof.json", "--ledger", l.name)).toBe(0);
    expect(said.join("\n")).toContain("was not asked whether another entry about the same one came earlier");
    expect(await run("proof.json", "--ledger", l.name, "--read-ledger")).toBe(1);
  });
  describe("a second statement in the same ledger, by whoever holds Purser's server alone", () => {
    const said: string[] = [];
    let good: Record<string, unknown>, noted = "";
    beforeEach(async () => {
      await invoice(c, books, A, 1); await ev.round();
      noted = (await c.req("GET", "/v1/evidence-ledger", { key: A.session })).json.certificate_sha256 as string;
      good = (await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session })).json;
    });
    const check = async (proof: unknown, dossier: unknown, ...more: string[]) => {
      said.length = 0;
      return main(["proof", "--ledger", l.name, "--fingerprint", noted, "--dossier", "dossier", "--read-ledger", ...more], { fetch: l.fetch, read: (f) => JSON.stringify(f === "proof" ? proof : dossier), say: (x) => { said.push(x); }, env: { PURSER_EVIDENCE_TOKEN: "t" } });
    };
    /** The payment rewritten and written anew, whole in itself: its entry is in the very ledger that was noted. */
    const second = (company: string, id: string) => {
      const dossier = dossierOf(id, { amount: "9850.00", signature: "another" });
      const f = { ...paymentFacts(company, dossierOf("P-1001", { amount: "9850.00", signature: "another" }), null), proposal_id: id, terms_sha256: dossier.terms.sha256, payout: { request_id: `req-${id}`, transfer_id: `tr-${id}` } } as Facts;
      const tx = l.add(entryText(entryOf(f)));
      return { dossier, proof: { ...good, facts: f, entry: entryOf(f), receipt: Receipt.parse(l.receiptOf(tx)) } };
    };
    it("under the very same ids, and under another company's a letter away: not verified for whoever says whom they mean", async () => {
      const me = ["--company", A.id, "--payment", "P-1001"], near = A.id.slice(0, -1) + (A.id.endsWith("x") ? "y" : "x");
      expect([await check(good, dossierOf("P-1001"), ...me), said.join("\n")]).toEqual([0, expect.stringContaining(`nothing earlier for the payment P-1001 of the company ${A.id}`)]);
      const same = second(A.id, "P-1001"), other = second(near, "P-1001"), next = second(A.id, "P-1002");
      expect(await check(same.proof, same.dossier, ...me)).toBe(1);
      expect(said.join("\n")).toContain("the ledger's first entry for this one is another");
      expect(await check(other.proof, other.dossier, ...me)).toBe(1);
      expect(said.join("\n")).toContain(`- it is about the company "${near}", not about "${A.id}", which you named`);
      expect(await check(next.proof, next.dossier, ...me)).toBe(1);
      expect(said.join("\n")).toContain('- it is about the payment "P-1002", not about "P-1001", which you named');
      // Said with a space behind it, it is not the same one either.
      expect(await check(good, dossierOf("P-1001"), "--company", A.id, "--payment", "P-1001 ")).toBe(1);
    });
    it("without both ids, that nothing came earlier is not known: the ledger was searched by the file's own", async () => {
      const near = A.id.slice(0, -1) + (A.id.endsWith("x") ? "y" : "x"), other = second(near, "P-1001");
      for (const [some, word] of [[[], "the company (--company) and the payment (--payment)"], [["--payment", "P-1001"], "for the company (--company) you mean"], [["--company", near], "for the payment (--payment) you mean"]] as const) {
        expect(await check(other.proof, other.dossier, ...some), some.join(" ")).toBe(2);
        expect(said.join("\n")).toContain(word);
        expect(said).not.toContain("verified");
      }
    });
    it("a payment's id in another writing is no id of Purser's: such a file is no proof, and such facts are never written", async () => {
      for (const id of ["P-1001 ", " P-1001", "P-01001", "p-1001", "P-1001\n", "P-1001.", "P\u20111001", "P-101"]) {
        const { proof, dossier } = second(A.id, id);
        expect(await check(proof, dossier, "--company", A.id, "--payment", id), JSON.stringify(id)).toBe(1);
        expect(said.join("\n"), JSON.stringify(id)).toContain("this is no proof of Purser's");
        expect(() => paymentFacts(A.id, dossier, null), JSON.stringify(id)).toThrow();
      }
      for (const id of ["P-0001", "P-9999", "P-10000"]) expect(paymentFacts(A.id, dossierOf(id), null).proposal_id).toBe(id);
    });
  });

  describe("whoever can write in the database, and nowhere else", () => {
    const rewritten = () => { for (const k of ["P-1001", "AP-1001"]) books.dossiers.set(`${A.id} ${k}`, dossierOf("P-1001", { amount: "9850.00", signature: "another" })); };
    const get = async (p: string) => { const r = await c.req("GET", `/v1/evidence-ledger/${p}`, { key: A.session }); return { status: r.status, json: r.json as { verdict: string; ref: string; about: unknown; steps: { what: string; ok: boolean | null; says: string }[]; error?: unknown } }; };
    beforeEach(async () => { await invoice(c, books, A, 1); await invoice(c, books, A, 2); await invoice(c, books, B, 3); await ev.round(); });

    it("puts another payment's own proof in the place of the rewritten one's: not verified, and no file of it is given out", async () => {
      expect((await get("P-1002")).json.about).toEqual({ what: `the payment P-1002 of the company ${A.id}`, company: A.id, ref: "P-1002", terms_sha256: dossierOf("P-1002").terms.sha256 });
      rewritten();
      await c.env.sql.run("DELETE FROM evidence_entries WHERE ref = 'P-1001'");
      await c.env.sql.run("UPDATE evidence_entries SET ref = 'P-1001' WHERE ref = 'P-1002'");
      await ev.round(); after(1); await ev.round();
      for (const p of ["P-1001", "AP-1001"]) {
        const { json } = await get(p);
        expect([p, json.verdict, json.about, json.steps.map((x) => `${x.what} ${x.ok}`)]).toEqual([p, "not_verified", null, ["facts false"]]);
        expect(json.steps[0]!.says).toContain("the kept facts are of the payment P-1002");
        expect((await get(`${p}/proof`)).status, p).toBe(409);
      }
      expect(l.taken).toHaveLength(3);
    });
    it("nor another company's payment of the same number, nor one that is called something else than it is", async () => {
      await c.env.sql.run("DELETE FROM evidence_entries WHERE tenant_id = ?", [A.id]);
      await c.env.sql.run("UPDATE evidence_entries SET tenant_id = ? WHERE ref = 'P-1003'", [A.id]);
      books.dossiers.set(`${A.id} P-1003`, dossierOf("P-1003"));
      expect([await verdict(A, "P-1003"), await failing(A, "P-1003"), (await get("P-1003/proof")).status]).toEqual(["not_verified", ["facts false"], 409]);
      await c.env.sql.run("UPDATE evidence_entries SET tenant_id = ?, kind = 'logs' WHERE ref = 'P-1003'", [B.id]);
      expect([await verdict(B, "P-1003"), await failing(B, "P-1003")]).toEqual(["not_verified", ["facts false"]]);
    });
    it("leads an invoice's name to another payment: the books are asked which one it has, and what they do not say is not known", async () => {
      expect((await get("AP-1001")).json.steps[0]).toEqual({ what: "named", ok: true, says: "Purser's books say that AP-1001 was paid by P-1001" });
      rewritten();
      await c.env.sql.run("UPDATE evidence_looked SET ref = 'P-1002' WHERE what = 'invoice AP-1001'");
      expect([await verdict(A, "AP-1001"), await failing(A, "AP-1001"), (await get("AP-1001/proof")).status]).toEqual(["not_known", ["named null"], 409]);
      books.dossiers.delete(`${A.id} AP-1001`);
      expect([await verdict(A, "AP-1001"), (await get("AP-1001/proof")).status]).toEqual(["not_known", 409]);
      books.down = true;
      expect([await verdict(A, "AP-1002"), (await get("AP-1002/proof")).status, (await get("P-1002/proof")).status]).toEqual(["not_known", 409, 200]);
    });
    // With the ledger's own line left as it is, a server that kept the list in its database would take it for read, and the first entry for never written.
    it.each([["the same process", false, "evidence_ledgers"], ["a new one", true, "evidence_ledgers"], ["the same one, with nothing left at all,", false, ""]])("has what this server wrote down forgotten, so that the rewritten payment is written anew: %s still knows which entry came first", async (_what, restart, but) => {
      rewritten();
      for (const { name } of await c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'evidence_%' AND name <> ?", [but])) await c.env.sql.run(`DELETE FROM ${name}`);
      if (restart) { ev.off(); ev = await withEvidence(c, l, books); }
      after(5); await ev.round(); after(5); await ev.round();
      expect([(await states()).filter((x) => x.startsWith("P-1001")), await verdict(A, "P-1001"), await verdict(A, "P-1002"), l.taken.length]).toEqual([["P-1001 differs"], "not_verified", "verified", 3]);
      // Not even with a second entry in the ledger, and the row that says it is proved.
      const f = paymentFacts(A.id, dossierOf("P-1001", { amount: "9850.00", signature: "another" }), null) as Facts, tx = l.add(entryText(entryOf(f)));
      await c.env.sql.run("UPDATE evidence_entries SET state = 'proved', tx = ?, receipt_json = ?, certificate = ? WHERE ref = 'P-1001'", [tx, JSON.stringify(Receipt.parse(l.receiptOf(tx))), l.service.cert]);
      expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_verified", ["ledger_now false"]]);
    });
  });
  it("after a restart the ledger says it has no collection of ours, though it had: nothing is written on that word", async () => {
    await invoice(c, books, A, 1); await ev.round();
    ev.off(); ev = await withEvidence(c, l, books);
    l.wrong = (m, u) => (m === "GET" && u.pathname === "/app/transactions" ? new Response(JSON.stringify({ error: { code: "CollectionNotFound", message: "no" } }), { status: 404 }) : null);
    await invoice(c, books, A, 2); after(5); await ev.round();
    expect([await states(), l.writes(), await verdict(A, "P-1001")]).toEqual([["P-1001 proved", "P-1002 waiting"], 1, "not_known"]);
  });
  it("the check asks the ledger, so it is not for the asking without end", async () => {
    await invoice(c, books, A, 1); await ev.round();
    const got: number[] = [];
    for (let i = 0; i < 22; i++) got.push((await c.req("GET", "/v1/evidence-ledger/P-1001", { key: A.session })).status);
    expect([got.filter((s) => s === 200).length, got.at(-1)]).toEqual([20, 409]);
  });
  it("a company whose data is deleted leaves nothing here", async () => {
    await invoice(c, books, A, 1); await invoice(c, books, B, 2);
    await ev.round();
    await c.env.sql.run("UPDATE tenants SET name = '[purged]' WHERE id = ?", [A.id]);
    await ev.round();
    expect(await states()).toEqual(["P-1002 proved"]);
    expect(await c.env.sql.all("SELECT * FROM evidence_looked WHERE tenant_id = ?", [A.id])).toEqual([]);
  });
});
