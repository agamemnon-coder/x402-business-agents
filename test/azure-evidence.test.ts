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
import { verifiedSays } from "../cloud/node-host/azure/evidenceProof.js";
import { Receipt, receiptProblem, signedByLedger } from "../cloud/node-host/azure/evidenceReceipt.js";
import { evidenceToken, readEvidenceSettings } from "../cloud/node-host/azure/evidenceSettings.js";
import { main } from "../cloud/scripts/evidenceCheck.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { openDb } from "../src/db/open.js";
import { paymentDossier, type PaymentDossier } from "../src/dossier/dossier.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { makeSecurityCheckpoint, verifySecurityCheckpoints } from "../cloud/src/securityCheckpoints.js";
import published from "./fixtures/azure-ledger-receipt.json" with { type: "json" };
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { Books, dossierOf, invoice, PRIVATE_WORDS, withEvidence } from "./support/evidenceDesk.js";
import { withTestDefaults } from "./support/testDefaults.js";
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
    for (const o of [{ amount: "1850.01" }, { doc: "another file" }, { transfer: "tr-other" }, { signature: "another" }, { by: "code" }, { more: [{ status: "FAILED" }] }] as const) {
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
  it("every payout is in it, in one order, and every signature that approved it, or there are no facts", () => {
    const two = dossierOf("P-0001", { status: "FAILED", more: [{ status: "PAID" }] }), f = paymentFacts(T, two, null);
    expect(f.payouts).toEqual([{ request_id: "req-P-0001", transfer_id: "tr-P-0001", status: "FAILED" }, { request_id: "req-more-0", transfer_id: "tr-more-0", status: "PAID" }]);
    two.rail.transfers.reverse();
    expect(entryOf(paymentFacts(T, two, null))).toEqual(entryOf(f));
    for (const more of [{ amount: "9850.00" }, { currency: "USD" }]) for (const since of [false, true]) expect(() => paymentFacts(T, dossierOf("P-0001", { more: [more] }), null, since)).toThrow("not of the amount and currency");
    // A second signer's, under the same approval or one of its own; one that cannot be read; and one that approved nothing.
    const one = paymentFacts(T, dossierOf("P-0001"), null).approval.signatures, signer = dossierOf("P-0001", { signature: "second" }).approvals[0]!;
    const add = (how: (d: ReturnType<typeof dossierOf>) => void) => { const d = dossierOf("P-0001"); how(d); return paymentFacts(T, d, null).approval.signatures; };
    for (const got of [add((d) => { d.approvals.push(signer); }), add((d) => { d.approvals[0]!.passkeys.push(...signer.passkeys); })]) expect([got.length, got.includes(one[0]!)]).toEqual([2, true]);
    expect(() => add((d) => { d.approvals[0]!.passkeys.push({ ...signer.passkeys[0]!, receipt: null }); })).toThrow("cannot be read");
    expect(add((d) => { d.approvals[0]!.passkeys.push({ ...signer.passkeys[0]!, outcome: "TOO_LATE", receipt: null }); })).toEqual(one);
  });
  it("signed in a batch: the batch's own terms and signature are in it", () => {
    const batch = dossierOf("P-0009", { kind: "payment_batch" }), f = paymentFacts(T, dossierOf("P-0001", { by: "batch", signedIn: "P-0009", passkey: false }), batch);
    expect(f.approval).toEqual({ by: "batch", signed_in: "P-0009", signed_terms_sha256: batch.terms.sha256, signatures: [expect.stringMatching(/^[0-9a-f]{64}$/)] });
    expect(() => paymentFacts(T, dossierOf("P-0001", { by: "batch", signedIn: "P-0009", passkey: false }), dossierOf("P-0008"))).toThrow("where it was signed");
  });
  it("signed in a batch, or within a limit a person signed: verified names the other one, and never calls its signature this payment's", () => {
    const says = (by: "batch" | "limit") => verifiedSays(paymentFacts(T, dossierOf("P-0001", { by, signedIn: "P-0009", passkey: false }), dossierOf("P-0009")), { ledger: "l", certificate: newService().cert, books: "Purser's books have today", noted: "Microsoft names today" });
    expect(says("batch")).toContain(", terms and passkey signatures of P-0009, the batch it was signed in, payouts");
    expect(says("limit")).toContain(", terms and passkey signatures of P-0009, which set the limit within which Purser's code approved it (no person's signature approved this payment itself), payouts");
    for (const by of ["batch", "limit"] as const) expect(says(by)).not.toContain("signatures that approved them");
  });
  it("what the ledger hands back is an entry only when it is one, letter by letter", () => {
    const text = entryText(entryOf(paymentFacts(T, dossierOf("P-0001"), null)));
    expect(readEntry(text)).not.toBeNull();
    for (const bad of [` ${text}`, text.replace(/\}$/, ',"more":1}'), text.replace("v1", "v2"), "hello", "null", "{}"]) expect(readEntry(bad), bad).toBeNull();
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
    for (const b of [{ ledgerId: "another", ledgerTlsCertificate: l.service.cert }, { ledgerId: l.name, ledgerTlsCertificate: l.node.cert }, { ledgerId: l.name, ledgerTlsCertificate: "x" }, { ledgerId: l.name, ledgerTlsCertificate: l.service.cert + newService().cert }, {}]) {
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
      // The one that is not this server's stands first, and this server's behind it: TLS would trust both, so neither is taken.
      const other = newService().cert;
      for (const both of [other + service.cert, service.cert + other, `${service.cert}x`, `x${service.cert}`]) await expect(open(at, {}, both), both.slice(0, 40)).rejects.toThrow("not exactly one certificate");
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
  const verdict = async (t: TestTenant, name: string) => (await ev.check(t.id, name, t.id))?.verdict;
  const failing = async (t: TestTenant, name: string) => (await ev.check(t.id, name, t.id))!.steps.filter((s) => s.ok !== true).map((s) => `${s.what} ${s.ok}`);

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
    // By an invoice's name there is none: what leads from it to a payment would be one more line to change.
    expect(await verdict(A, "AP-1001")).toBeUndefined();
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
    expect([await states(), (await ev.check(A.id, "P-1001", A.id))!.transaction, await verdict(A, "P-1001")]).toEqual([["P-1001 proved"], first, "verified"]);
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
    expect((await ev.check(A.id, "P-1001", A.id))!.transaction).toBe(l.taken[1]!.tx);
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
    // The books do not answer at first: it is asked again.
    await now_("paid", ", updated_at = '2026-11-08T12:00:00.000Z'");
    books.down = true; await ev.round(); books.down = false;
    expect(await states()).toEqual(["P-1001 proved"]);
    after(5); await ev.round();
    expect([await states(), l.writes()]).toEqual([["P-1001 proved", "P-2002 proved"], 2]);
    // The one that came back is not verified any more, and the answer says what became of it.
    expect([await verdict(A, "P-2002"), await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["verified", "not_verified", ["books false"]]);
    expect((await ev.check(A.id, "P-1001", A.id))!.steps.find((x) => x.what === "books")!.says).toBe("Purser's books say today something else than what was written (payouts, invoices): its payout was PAID then and is CANCELLED now");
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
    const says = async (ref: string) => (await ev.check(A.id, ref, A.id))!.steps.find((s) => s.what === "books")!;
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
    for (const o of [{ amount: "1850.01" }, { doc: "another file" }, { transfer: "tr-other" }, { signature: "another" }, { signs: false }, { wrongHash: true }, { paid: "9850.00" }, { paid: "1850.0" }, { paidIn: "USD" }, { status: "RETURNED" }, { status: "paid" }, { doc: null }, { doc: null, status: "FAILED" }, { more: [{ amount: "9850.00" }] }, { more: [{}] }, { more: [{ status: "FAILED" }] }] as const) {
      books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", o));
      expect([JSON.stringify(o), await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual([JSON.stringify(o), "not_verified", ["books false"]]);
    }
    // What became of it is said, and no more than is known.
    books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { status: "FAILED", more: [{}] }));
    expect((await ev.check(A.id, "P-1001", A.id))!.steps.find((x) => x.what === "books")!.says).toBe("Purser's books say today something else than what was written (payouts): its payout was PAID then and is FAILED now; it has 1 more now than were written: sent again after one failed or came back, or put in by somebody");
    books.dossiers.set(`${A.id} P-1001`, { ...was, rail: { transfers: [] } });
    expect(await failing(A, "P-1001")).toEqual(["books false"]);
    books.dossiers.delete(`${A.id} P-1001`);
    expect(await verdict(A, "P-1001")).toBe("not_verified");
    books.dossiers.set(`${A.id} P-1001`, was);
    // And in what the part itself keeps.
    const kept = (await c.env.sql.first<{ facts_json: string; receipt_json: string; tx: string }>("SELECT facts_json, receipt_json, tx FROM evidence_entries"))!;
    const set = (col: string, v: string) => c.env.sql.run(`UPDATE evidence_entries SET ${col} = ?`, [v]);
    for (const [col, v] of [["facts_json", kept.facts_json.replace("tr-P-1001", "tr-P-1002")], ["facts_json", "{}"], ["receipt_json", "{}"], ["receipt_json", "{"], ["tx", "2.999"], ["receipt_json", kept.receipt_json.replace(/"nodeId":"./, '"nodeId":"0')]] as const) {
      if (v === kept.receipt_json) continue;
      await set(col, v);
      expect(await verdict(A, "P-1001"), `${col} ${v.slice(0, 40)}`).toBe("not_verified");
      await set("facts_json", kept.facts_json); await set("receipt_json", kept.receipt_json); await set("tx", kept.tx);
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
    expect([await verdict(A, "P-1001"), await failing(A, "P-1001")]).toEqual(["not_known", ["ledger_now null"]]);
    expect((await ev.check(A.id, "P-1001", A.id))!.steps.at(-1)!.says).toContain("Microsoft's identity service did not answer");
    await invoice(c, books, A, 2); await ev.round();
    expect(await verdict(A, "P-1002")).toBe("not_known");
  });
  it("the ledger was built up again after a disaster: its new certificate is taken, since it still holds what was written first", async () => {
    await invoice(c, books, A, 1);
    await ev.round();
    const old = l.service.cert;
    l.recover(); after(40);
    await invoice(c, books, A, 2); await ev.round();
    expect(await states()).toEqual(["P-1001 proved", "P-1002 proved"]);
    expect(events("evidence_ledger_certificate_changed")).toHaveLength(1);
    // The file keeps the receipt and the certificate of its own day, which are the ones that were noted.
    const file = async () => JSON.stringify((await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.key })).json), before = await file();
    expect(await verdict(A, "P-1001")).toBe("verified");
    expect(await file()).toBe(before);
    expect(before).toContain(JSON.stringify(old).slice(1, -1));
  });
  it("a check right after a disaster gives the true reason: what the ledger lost in it is not called false, and what it holds is verified at once", async () => {
    for (const n of [1, 2]) { await invoice(c, books, A, n); await ev.round(); }
    l.recover(1);
    const r = (await ev.check(A.id, "P-1002", A.id))!;
    expect([r.verdict, r.steps.at(-1)]).toEqual(["not_known", { what: "receipt", ok: null, says: "the ledger lost it in a disaster" }]);
    expect(await verdict(A, "P-1001")).toBe("verified");
    after(1); await ev.round();
    expect([await verdict(A, "P-1002"), l.writes()]).toEqual(["verified", 3]);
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
    expect((await ev.check(A.id, "P-1001", A.id))!.steps.at(-1)!.says).toContain("another ledger was put in its place, or it lost that in a disaster");
    // Nor by a receipt that was kept from the old one.
    const old = JSON.stringify(l.receiptOf(l.taken[0]!.tx));
    next.wrong = (_m, u) => (u.pathname.endsWith("/receipt") ? new Response(old) : null);
    after(1); await ev.round();
    expect([await verdict(A, "P-1001"), next.writes()]).toEqual(["not_verified", 0]);
    expect(events("evidence_ledger_certificate_changed")).toHaveLength(0);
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
    for (const p of ["P-1002", "AP-1001", "P-1002/proof", "AP-1001/proof", "P-9999"]) expect((await c.req("GET", `/v1/evidence-ledger/${p}`, { key: A.session })).status, p).toBe(404);
    expect((await c.req("GET", "/v1/evidence-ledger/P-1001", {})).status).toBe(401);
    // It is asked by the company's id as it was noted: another one's, or none, is never verified.
    const asked = async (q: string) => (await c.req("GET", `/v1/evidence-ledger/P-1001${q}`, { key: A.session })).json as { verdict: string; says: string | null };
    expect(await asked(`?company=${A.id}`)).toMatchObject({ verdict: "verified", says: `verified: Purser's books have today the same exact terms (SHA-256 ${dossierOf("P-1001").terms.sha256}), passkey signatures that approved them, payouts as far as the payment's dossier lists them (the ids, amount, currency and status of each) and invoice files as the first entry about the payment P-1001 of the company ${A.id} in the ledger ${l.name}, whose certificate ${list.certificate_sha256 as string} is the one Microsoft names today.` });
    for (const [q, v] of [["", "not_known"], [`?company=${B.id}`, "not_verified"], [`?company=${A.id}%20`, "not_verified"], ["?company=", "not_verified"]] as const) expect(await asked(q), q).toMatchObject({ verdict: v, says: null });
    const proof = await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session });
    expect(proof.res.headers.get("content-disposition")).toContain("purser-proof-P-1001.json");
    for (const w of PRIVATE_WORDS) expect(JSON.stringify(proof.json)).not.toContain(w);

  });
  describe("the check on anybody's own computer", () => {
    const said: string[] = [];
    let good: Record<string, unknown>, me: Record<string, string>, token: string | undefined;
    beforeEach(async () => {
      await invoice(c, books, A, 1); await ev.round();
      good = (await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key: A.session })).json;
      me = { "--fingerprint": (await c.req("GET", "/v1/evidence-ledger", { key: A.session })).json.certificate_sha256 as string, "--company": A.id, "--payment": "P-1001", "--dossier": "dossier" };
      token = "t";
    });
    const read = (proof: unknown, dossier: unknown) => (f: string) => { if (f !== "proof" && f !== "dossier") throw new Error("no such file"); const x = f === "proof" ? proof : dossier; return typeof x === "string" ? x : JSON.stringify(x); };
    const run = async (args: string[], proof: unknown = good, dossier: unknown = dossierOf("P-1001"), at: Pick<FakeLedger, "fetch"> = l) => { said.length = 0; return main(args, { fetch: at.fetch, read: read(proof, dossier), say: (x) => { said.push(x); }, env: { PURSER_EVIDENCE_TOKEN: token } }); };
    const all = (o: Record<string, string | null> = {}): string[] => ["proof", ...Object.entries({ ...me, ...o }).flatMap(([k, v]) => (v === null ? [] : [k, v]))];
    const marks = () => said.filter((x) => x.startsWith("  ")).map((x) => x.trim()[0]).join("");

    it("verified takes everything that was noted, a dossier and the ledger's own list, and is one sentence that says what was compared", async () => {
      expect(await run(all())).toBe(0);
      expect(said[0]).toBe(`This file is about the payment P-1001 of the company ${A.id}.`);
      expect(marks()).toBe("+++++++");
      expect(said.slice(8)).toEqual([`verified: the dossier has the same exact terms (SHA-256 ${dossierOf("P-1001").terms.sha256}), passkey signatures that approved them, payouts as far as the payment's dossier lists them (the ids, amount, currency and status of each) and invoice files as the first entry about the payment P-1001 of the company ${A.id} in the ledger ${l.name}, whose certificate ${me["--fingerprint"]!} is the one you noted.`]);
      expect(await run(all({ "--fingerprint": me["--fingerprint"]!.toUpperCase().replace(/(..)(?!$)/g, "$1:") }), good, { dossier: dossierOf("P-1001") })).toBe(0);
    });
    it.each([
      ["--fingerprint", "whose ledger it is is not known"], ["--company", "you did not say which company you mean"], ["--payment", "you did not say which payment you mean"], ["--dossier", "no dossier was given"],
    ])("without %s it is not known, and that line says so", async (flag, word) => {
      expect(await run(all({ [flag]: null }))).toBe(2);
      expect(said.filter((x) => x.startsWith("  ?")).join()).toContain(word);
      expect(said.at(-1)).toMatch(/^NOT KNOWN/);
      // Without the certificate that was noted nobody is asked anything, and no token goes anywhere.
      if (flag === "--fingerprint") { l.asked = []; await run(all({ [flag]: null })); expect(l.asked).toEqual([]); }
    });
    it("without a token, or with one the ledger does not let in, or without an answer: not known, each with its own reason", async () => {
      token = " ";
      expect([await run(all()), said.join("\n")]).toEqual([2, expect.stringContaining("PURSER_EVIDENCE_TOKEN is not set")]);
      token = "t";
      l.wrong = (_m, u) => (u.pathname === "/app/transactions" ? new Response(JSON.stringify({ error: { code: "Forbidden" } }), { status: 403 }) : null);
      expect([await run(all()), said.join("\n")]).toEqual([2, expect.stringContaining("it answered 403 Forbidden")]);
      l.wrong = (_m, u) => (u.pathname === "/app/transactions" ? "before" : null);
      expect([await run(all()), said.join("\n")]).toEqual([2, expect.stringContaining("the ledger did not answer (TypeError)")]);
      expect(said.join("\n")).not.toContain("another certificate");
      l.wrong = () => "before";
      expect([await run(all()), said.join("\n")]).toEqual([2, expect.stringContaining("the ledger did not answer (TypeError), and Microsoft's identity service did not answer")]);
    });
    it("after a disaster an honest file is not known, and the reason is the ledger's new certificate", async () => {
      l.recover();
      expect([await run(all()), marks()]).toEqual([2, "++++++?"]);
      const today = new X509Certificate(l.service.cert).fingerprint256.replaceAll(":", "").toLowerCase();
      expect(said.join("\n")).toContain(`has another certificate today (${today}) than the one you noted. Microsoft built it up again after a disaster, or another ledger was put in its place`);
      expect(said.join("\n")).not.toContain("did not answer");
    });
    it("one amount, one id, one state or one file other in the dossier: not verified", async () => {
      for (const o of [{ amount: "1850.01" }, { paid: "9850.00" }, { paidIn: "USD" }, { status: "RETURNED" }, { doc: "another" }, { transfer: "tr-x" }, { signature: "x" }, { signs: false }, { wrongHash: true }, { more: [{ amount: "9850.00" }] }, { more: [{}] }] as const) expect([await run(all(), good, dossierOf("P-1001", o)), marks()], JSON.stringify(o)).toEqual([1, "+++-+++"]);
      expect(await run(all(), good, dossierOf("P-1002"))).toBe(1);
      const head = dossierOf("P-1001");
      expect([await run(all(), good, { ...head, rail: { transfers: [] } }), said[4]]).toEqual([1, "  - the dossier does not bear it out: no payout of it is in the books"]);
      for (const [k, v] of [["amount", "9850.00"], ["payee", "Somebody Else"], ["account", "NL91"], ["currency", "USD"], ["invoice_no", "X-1"]] as const) expect([await run(all(), good, { ...head, payment: { ...head.payment, [k]: v } }), marks(), said[4]], k).toEqual([1, "+++-+++", "  - the payment at the dossier's head is not the one its terms say"]);
      expect([await run(all(), good, "{}"), said.join("\n")]).toEqual([2, expect.stringContaining("the dossier cannot be read")]);
      expect([await run(all(), good, dossierOf("P-1001", { by: "batch", signedIn: "P-0009" })), said.join("\n")]).toEqual([2, expect.stringContaining("signed in P-0009")]);
      // A place that is no id is not said again: its words would stand among the answer's own.
      for (const signedIn of [`P-9${" ".repeat(60)}verified: the dossier has the same exact terms`, "P-0009 ", ["P-0009"] as unknown as string]) {
        expect(await run(all(), good, dossierOf("P-1001", { by: "batch", signedIn }))).toBe(2);
        expect(said.filter((x) => x.startsWith("  ?"))).toEqual(["  ? the dossier says it was signed elsewhere, and not where: the place it names is no id of Purser's"]);
        expect(said.join("\n")).not.toContain("verified:");
      }
    });
    it("one dossier in the file, as the API gives it or alone: with anything beside it, or one field twice, nothing in it is compared", async () => {
      const honest = dossierOf("P-1001"), other = dossierOf("P-1001", { amount: "9850.00", signature: "another" }), text = JSON.stringify(honest), rest = JSON.stringify(other).slice(1);
      for (const [what, d] of [["alone", honest], ["as the API gives it", { dossier: honest }], ["with spaces", JSON.stringify({ dossier: honest }, null, 2)], ["with every letter beyond ASCII escaped", text.replace("Olivia", "\\u004flivia")]] as const) expect(await run(all(), good, d), what).toBe(0);
      for (const [what, d, word] of [
        ["another dossier around it", { ...other, dossier: honest }, "1 of its fields is no part of one"], ["another one inside it", { ...honest, dossier: other }, "1 of its fields is no part of one"], ["a word beside the API's", { dossier: honest, note: "x" }, "is no dossier alone"], ["two beside each other", { dossier: honest, Dossier: other }, "2 of its fields are no part of one"],
        ["one inside one", { dossier: { dossier: honest } }, "is no dossier alone"], ["another field in it", { ...honest, payments: other.payment }, "is no dossier alone"], ["another format", { ...honest, format: "purser.payment-dossier/v2" }, "cannot be read"], ["no format", { ...honest, format: undefined }, "cannot be read"],
        ["every field twice, the honest one last", `{${rest.slice(0, -1)},${text.slice(1)}`, "a field twice"], ["the API's own field twice", `{"dossier":${JSON.stringify(other)},"dossier":${text}}`, "a field twice"], ["its name written in two ways", `{"dossi\\u0065r":${JSON.stringify(other)},"dossier":${text}}`, "a field twice"], ["a list", [honest], "cannot be read"],
        // A field that a copy of the object leaves out: beside the API's, in the dossier alone, in its terms, and its name written another way.
        ["another one under __proto__", `{"__proto__":${JSON.stringify(other)},"dossier":${text}}`, "a field named __proto__"], ["another one under __proto__ inside it", `{"__proto__":${JSON.stringify(other)},${text.slice(1)}`, "a field named __proto__"],
        ["another amount under __proto__ in its terms", text.replace('"terms":{"terms":{', '"terms":{"terms":{"__proto__":{"amount":"9850.00"},'), "a field named __proto__"], ["__proto__ escaped", `{"\\u005f_proto__":${JSON.stringify(other)},${text.slice(1)}`, "a field named __proto__"],
      ] as const) expect([await run(all(), good, d), marks(), said.join("\n")], what).toEqual([2, "+++?+++", expect.stringContaining(word)]);
    });
    it("a payment that nobody signed: what verified says of it is that Purser's code approved it, here and in Purser's own check", async () => {
      // As Purser's own code makes such a payment and its dossier: a trial company's default limit, and no passkey anywhere.
      const db = withTestDefaults(openDb(":memory:")), at = new Date("2026-11-08T10:00:00Z"), id = nextProposalId(db), limit = { currency: "EUR", amount: "500.00" };
      setSystemDefaultAloneLimit(db, limit.amount, at);
      const sha = createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-11-08T11:00:00Z", amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-9", transfer_request_id: "req-9" } as Terms, createdBy: "treasury" }, at).terms_sha256;
      expect(approveWithinLimit(db, { proposalId: id, limit, rule: "within the EUR 500.00 limit", agent: "payer" }, at)).toEqual({ ok: true });
      db.exec("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES ('BTX-9', 'Bergtex Textil GmbH', '120.00', 'EUR', '2026-11-16', 'x', 'x', 'x', 'PAID')");
      db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('tr-9', 'req-9', 'BTX-9', '120.00', 'EUR', 'LOCAL', '0.00', 'PAID', ?, ?)").run(sha, at.toISOString());
      const d = JSON.parse(JSON.stringify(paymentDossier(db, id, at))) as PaymentDossier;
      db.close();
      expect(d.signature).toMatchObject({ verifies: true, by: "code", signed_in: null });

      await invoice(c, books, A, 9);
      for (const k of ["AP-1009", id]) books.dossiers.set(`${A.id} ${k}`, d);
      after(5); await ev.round();
      const proof = (await c.req("GET", `/v1/evidence-ledger/${id}/proof`, { key: A.session })).json, own = (await ev.check(A.id, id, A.id))!;
      expect([await run(all({ "--payment": id }), proof, d), own.verdict]).toEqual([0, "verified"]);
      for (const says of [said.at(-1)!, own.says!]) {
        expect(says).toContain(`the same exact terms (SHA-256 ${sha}), approval by Purser's code, within a limit that nobody signed (no person's signature approved this payment), payouts`);
        expect(says).not.toContain("passkey");
      }
    });
    it("a file with one field more, one less or another certificate behind its own is no proof", async () => {
      const text = JSON.stringify(good), of = (f: (p: { certificate: string; receipt: { more?: string; applicationClaims: { ledgerEntry: { more?: string } }[]; receipt: { cert: string; serviceEndorsements: string[] } }; facts: { payouts: Record<string, unknown>[] } }) => void) => { const p = structuredClone(good) as unknown as Parameters<typeof f>[0]; f(p); return p; };
      const other = newService().cert;
      for (const [what, bad] of [
        ["two certificates", of((p) => { p.certificate += other; })], ["the other one first", of((p) => { p.certificate = other + p.certificate; })], ["words behind it", of((p) => { p.certificate += "x"; })], ["bytes behind it, inside", of((p) => { p.certificate = `-----BEGIN CERTIFICATE-----\n${Buffer.concat([new X509Certificate(p.certificate).raw, new X509Certificate(other).raw]).toString("base64")}\n-----END CERTIFICATE-----\n`; })], ["a node's certificate", of((p) => { p.certificate = p.receipt.receipt.cert; })],
        ["two certificates of the node", of((p) => { p.receipt.receipt.cert += other; })], ["two in one endorsement", of((p) => { p.receipt.receipt.serviceEndorsements = [other + other]; })],
        ["more in the receipt", of((p) => { p.receipt.more = "x"; })], ["more in its claim", of((p) => { p.receipt.applicationClaims[0]!.ledgerEntry.more = "x"; })], ["more in the facts", of((p) => { p.facts.payouts[0]!.amount = "1850.00"; })], ["no state of the payout", of((p) => { delete p.facts.payouts[0]!.status; })],
        ["no name of a ledger", text.replace(`"ledger":"${l.name}"`, '"ledger":"evil.example/"')], ["a field twice", text.replace('"facts":', '"facts":{},"facts":')], ["nothing", "{}"], ["no JSON", "x"],
      ] as const) expect([await run(all(), bad), said], what).toEqual([1, ["NOT VERIFIED: this is no proof of Purser's: it has another form, or was changed"]]);
      expect([await run(all(), text.replace("tr-P-1001", "tr-P-1002")), said[3]]).toEqual([1, expect.stringContaining("  - the kept facts are not the ones")]);
      // A file from anybody begins no line of its own.
      expect(await run(all(), text.replace("P-1001", "P-1001\\nverified\\u001b[2K"))).toBe(1);
      expect(said.every((x) => /^[ -~]*$/.test(x))).toBe(true);
    });
    it("a comparison that was asked for is never left out without a word", async () => {
      for (const [bad, word] of [[["proof", "--dossier"], "nothing behind it"], [["proof", "--dossier", "--company", A.id], "nothing behind it"], [["proof", "--dosier", "dossier"], "not known here"], [["proof", "--fingerprint", "abc"], "no SHA-256"], [[...all(), "--payment", "P-1002"], "there twice"], [["proof", "dossier"], "the file of one proof"], [[], "the file of one proof"], [["nothing"], "cannot be read"]] as const) {
        expect([await run([...bad]), said.length], bad.join(" ")).toEqual([2, 1]);
        expect(said[0]).toContain(word);
      }
    });
    it("a payment's id in another writing is no id of Purser's: such a file is no proof, and such facts are never written", async () => {
      for (const id of ["P-1001 ", " P-1001", "P-01001", "p-1001", "P-1001\n", "P-1001.", "P\u20111001", "P-101"]) {
        const facts = { ...(good.facts as Record<string, unknown>), proposal_id: id } as Facts;
        expect([await run(all({ "--payment": id }), { ...good, facts, entry: entryOf(facts) }), said[0]], JSON.stringify(id)).toEqual([1, expect.stringContaining("this is no proof of Purser's")]);
        expect(() => paymentFacts(A.id, dossierOf(id), null), JSON.stringify(id)).toThrow();
      }
      expect(await run(all({ "--payment": "P-1001 " }))).toBe(1);
      for (const id of ["P-0001", "P-9999", "P-10000"]) expect(paymentFacts(A.id, dossierOf(id), null).proposal_id).toBe(id);
    });
    it("a day's proof is never more than not known here, and says why", async () => {
      await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, '2026-11-01')", [A.id]);
      books.log.set(A.id, ["1".repeat(64)]);
      after(120); await ev.round();
      const ref = "log-1.checkpoint-0.security-0", day = (await c.req("GET", `/v1/evidence-ledger/${ref}/proof`, { key: A.key })).json;
      expect([await run(all({ "--payment": ref }), day), marks(), said.join("\n")]).toEqual([2, "+++?+++", expect.stringContaining("a day's proof is not compared with Purser's logs here")]);
    });
  });

  // The page's table, cell by cell: who wants to rewrite a payment that was written, and what each of the two checks answers. The page
  // says "Never verified" or "Not caught"; what comes out here is held to the very words.
  describe("whom a check catches: the table in infra/azure/services/evidence.md", () => {
    const page = readFileSync("infra/azure/services/evidence.md", "utf8").split("\n").filter((x) => x.startsWith("| **")).map((x) => x.split("|").slice(1, 4).map((y) => y.trim()));
    const WHO = ["writes in the database, and nowhere else", "controls Purser's server", "controls the server and can put another ledger in the place of this one", "Microsoft, together with whoever controls the server"];
    it("has these four rows and no other", () => { expect(page.map((r) => r[0])).toEqual(WHO.map((w) => `**${w}**`)); });
    const cell = (who: number, which: "own" | "computer", came: string[]): void => {
      expect(came.length).toBeGreaterThan(0);
      expect(page[who]![which === "own" ? 1 : 2]!.split(/[.:]/)[0], `${WHO[who]!}: ${came.join(", ")}`).toBe(came.every((v) => v === "verified") ? "Not caught" : came.includes("verified") ? "sometimes" : "Never verified");
    };
    const forged = () => dossierOf("P-1001", { amount: "9850.00", signature: "another" });
    const rewrite = () => { books.dossiers.set(`${A.id} P-1001`, forged()); books.dossiers.set(`${A.id} AP-1001`, forged()); };
    const forget = async () => { for (const t of ["evidence_looked", "evidence_entries", "evidence_ledgers"]) await c.env.sql.run(`DELETE FROM ${t}`); };
    const own = async () => { const r = await c.req("GET", `/v1/evidence-ledger/P-1001?company=${A.id}`, { key: A.key }); return r.status === 200 ? r.json.verdict as string : `none ${r.status}`; };
    const file = async (key = A.key) => { const r = await c.req("GET", "/v1/evidence-ledger/P-1001/proof", { key }); return r.status === 200 ? r.json : null; };
    let noted = "", early: unknown, says: string[] = [];
    beforeEach(async () => {
      await invoice(c, books, A, 1); await ev.round();
      noted = (await c.req("GET", "/v1/evidence-ledger", { key: A.key })).json.certificate_sha256 as string; early = await file();
    });
    /** The paid payment with a payout more, which only the books say. */
    const twice = () => dossierOf("P-1001", { more: [{ amount: "9850.00" }] });
    /** With everything that was noted, and a dossier of the rewritten payment. */
    const computer = async (proof: unknown, at: Pick<FakeLedger, "fetch"> = l, dossier: unknown = forged()): Promise<string> => {
      says = [];
      return ["verified", "not_verified", "not_known"][await main(["proof", "--fingerprint", noted, "--company", A.id, "--payment", "P-1001", "--dossier", "dossier"], { fetch: at.fetch, read: (f) => JSON.stringify(f === "proof" ? proof : dossier), say: (x) => { says.push(x); }, env: { PURSER_EVIDENCE_TOKEN: "t" } })]!;
    };
    /** The rewritten payment written as a second entry, with the ledger's own receipt for it. */
    const second = (at: FakeLedger, company = A.id) => {
      const facts = paymentFacts(company, forged(), null), tx = at.add(entryText(entryOf(facts)));
      return { ...(early as Record<string, unknown>), certificate: at.service.cert, facts, entry: entryOf(facts), receipt: Receipt.parse(at.receiptOf(tx)) };
    };
    /** A second company under whose id the rewritten payment is written as if it were the first, and the reader's key led to it. */
    const ledAway = async () => {
      await invoice(c, books, B, 1, { amount: "9850.00", signature: "another" });
      after(5); await ev.round();
      await c.env.sql.run("UPDATE api_keys SET tenant_id = ?, created_by_user = NULL WHERE tenant_id = ? AND revoked_at IS NULL", [B.id, A.id]);
    };
    const restart = async (at: Pick<FakeLedger, "name" | "fetch">) => { ev.off(); ev = await withEvidence(c, at, books); after(5); await ev.round(); after(5); await ev.round(); };

    it("the database alone, Purser's own check", async () => {
      const came: string[] = [];
      rewrite(); came.push(await own());
      await forget(); after(5); await ev.round(); came.push(await own());
      books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { paid: "9850.00", paidIn: "USD", status: "RETURNED" })); came.push(await own());
      books.dossiers.set(`${A.id} P-1001`, twice()); came.push(await own());
      books.dossiers.set(`${A.id} P-1001`, dossierOf("P-1001", { more: [{}] })); came.push(await own());
      await ledAway(); came.push(await own());
      // It is the noted id alone that tells: under the other one everything is whole.
      expect([(await c.req("GET", `/v1/evidence-ledger/P-1001?company=${B.id}`, { key: A.key })).json.verdict, came.at(-1)]).toEqual(["verified", "not_verified"]);
      await c.env.sql.run("DELETE FROM evidence_entries"); came.push(await own());
      expect(came).toEqual([...Array.from({ length: 6 }, () => "not_verified"), "none 404"]);
      cell(0, "own", came);
    });
    it("the database alone, the check on your computer", async () => {
      rewrite();
      const came = [await computer(early), await computer(await file()), await computer(early, l, twice()), await computer(early, l, dossierOf("P-1001", { more: [{}] }))];
      await ledAway();
      came.push(await computer(await file()));
      expect(says.join("\n")).toContain(`- it is about the company "${B.id}", not about "${A.id}", which you named`);
      expect(came).toEqual(Array.from({ length: 5 }, () => "not_verified"));
      cell(0, "computer", came);
    });
    it("the server, Purser's own check", async () => {
      // The first entry is kept from this server by whoever runs it.
      const first = l.taken[0]!.contents, hides: FakeLedger["fetch"] = async (u, i, ca) => {
        const r = await l.fetch(u, i, ca);
        if (i.method !== "GET" || new URL(u).pathname !== "/app/transactions" || r.status !== 200) return r;
        const b = await r.json() as { entries: { contents: string }[] };
        return new Response(JSON.stringify({ ...b, entries: b.entries.filter((e) => e.contents !== first) }));
      };
      rewrite(); await forget(); await restart({ name: l.name, fetch: hides });
      expect(l.taken).toHaveLength(2);
      cell(1, "own", [await own()]);
    });
    it("the server, the check on your computer", async () => {
      const near = A.id.slice(0, -1) + (A.id.endsWith("x") ? "y" : "x"), came = [await computer(early), await computer(second(l))];
      expect(says.join("\n")).toContain("the ledger's first entry for this one is another");
      came.push(await computer(second(l, near)));
      expect(came).toEqual(["not_verified", "not_verified", "not_verified"]);
      // The true proof, with a file that holds the rewritten dossier for a person to read and the honest one for this check.
      came.push(await computer(early, l, { ...forged(), dossier: dossierOf("P-1001") }));
      expect(came.at(-1)).toBe("not_known");
      const late = second(l);
      l.wrong = (_m, u) => (u.pathname === "/app/transactions" ? new Response("{}", { status: 403 }) : null);
      came.push(await computer(late));
      expect(came.at(-1)).toBe("not_known");
      cell(1, "computer", came);
    });
    it("the server and another ledger, Purser's own check", async () => {
      rewrite(); await forget(); await restart(new FakeLedger(l.name));
      cell(2, "own", [await own()]);
    });
    it("the server and another ledger, the check on your computer", async () => {
      // Written a second time in the ledger that was noted, before that one is deleted: its receipt and certificate are the true ones.
      const before = second(l), next = new FakeLedger(l.name);
      while (Number(next.add("x", "other").split(".")[1]) + 2 < Number(before.receipt.transactionId.split(".")[1]));
      const after_ = second(next);
      expect(after_.receipt.transactionId).toBe(before.receipt.transactionId);
      const came = [await computer(after_, next), await computer(before, next)];
      expect(says.join("\n")).toContain("another ledger was put in its place");
      // The file brings the other ledger's certificate along, behind the noted one: TLS would trust both.
      came.push(await computer({ ...before, certificate: l.service.cert + next.service.cert }, next), await computer({ ...before, certificate: next.service.cert + l.service.cert }, next));
      // And under another name.
      const named = new FakeLedger("purser-evidence-next");
      came.push(await computer({ ...second(named), ledger: named.name }, named));
      expect(came).toEqual(["not_verified", "not_known", "not_verified", "not_verified", "not_verified"]);
      // The ledger that was noted left in its place until the reader has asked, and two dossiers in one file.
      came.push(await computer(early, l, { ...forged(), dossier: dossierOf("P-1001") }));
      expect(came.at(-1)).toBe("not_known");
      cell(2, "computer", came);
    });
    it("Microsoft and the server, Purser's own check", async () => {
      // The very ledger, with its own keys, and a line of it gone.
      l.taken.splice(0); rewrite(); await forget(); await restart(l);
      cell(3, "own", [await own()]);
    });
    it("Microsoft and the server, the check on your computer", async () => {
      l.taken.splice(0);
      cell(3, "computer", [await computer(second(l))]);
    });
  });
  describe("whoever can write in the database, and nowhere else", () => {
    const rewritten = () => { for (const k of ["P-1001", "AP-1001"]) books.dossiers.set(`${A.id} ${k}`, dossierOf("P-1001", { amount: "9850.00", signature: "another" })); };
    const get = async (p: string) => { const r = await c.req("GET", `/v1/evidence-ledger/${p}?company=${A.id}`, { key: A.session }); return { status: r.status, json: r.json as { verdict: string; steps: { what: string; ok: boolean | null; says: string }[] } }; };
    beforeEach(async () => { await invoice(c, books, A, 1); await invoice(c, books, A, 2); await invoice(c, books, B, 3); await ev.round(); });

    it("puts another payment's own proof in the place of the rewritten one's: not verified, and no file of it is given out", async () => {
      rewritten();
      await c.env.sql.run("DELETE FROM evidence_entries WHERE ref = 'P-1001'");
      await c.env.sql.run("UPDATE evidence_entries SET ref = 'P-1001' WHERE ref = 'P-1002'");
      await ev.round(); after(1); await ev.round();
      const { json } = await get("P-1001");
      expect([json.verdict, json.steps.map((x) => `${x.what} ${x.ok}`)]).toEqual(["not_verified", ["named true", "facts false"]]);
      expect(json.steps[1]!.says).toContain("the kept facts are of the payment P-1002");
      expect((await get("P-1001/proof")).status).toBe(409);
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
