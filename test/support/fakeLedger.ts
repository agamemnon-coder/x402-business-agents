// Azure Confidential Ledger as a stand-in, at its REST API of 2026-02-23 and Microsoft's identity service beside it: an append-only
// list, a certificate the ledger signs itself, nodes it certifies, and receipts that are really signed, the way Microsoft's page on
// receipts says (cloud/node-host/azure/evidenceReceipt.ts has the address). Keys are made at the moment with openssl. No network.
import { execFileSync } from "node:child_process";
import { createHash, createHmac, createPrivateKey, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LedgerFetch } from "../../cloud/node-host/azure/evidenceLedger.js";

const sha = (...p: Uint8Array[]) => { const h = createHash("sha256"); for (const x of p) h.update(x); return h.digest(); };
export interface Identity { key: string; cert: string }

/** `run` with a folder and openssl. */
function openssl<T>(run: (ssl: (...a: string[]) => void, at: (n: string) => string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "purser-ledger-")), at = (n: string) => join(dir, n);
  try { return run((...a) => { execFileSync("openssl", a, { stdio: "ignore" }); }, at); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const EC = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:secp384r1", "-nodes"];
/** A ledger's own certificate: signed by itself, and one that signs others. */
export const newService = (): Identity => openssl((ssl, at) => {
  ssl("req", "-x509", ...EC, "-days", "90", "-subj", "/CN=CCF Network", "-addext", "basicConstraints=critical,CA:TRUE", "-keyout", at("k"), "-out", at("c"));
  return { key: readFileSync(at("k"), "utf8"), cert: readFileSync(at("c"), "utf8") };
});
/** A certificate by `by`, for a node with these names, or for the key a ledger had before. */
export const certify = (by: Identity, o: { names?: string; key?: string; subject?: string; ca?: boolean }): Identity => openssl((ssl, at) => {
  writeFileSync(at("ck"), by.key); writeFileSync(at("cc"), by.cert); writeFileSync(at("x"), `subjectAltName=${o.names ?? "DNS:node"}\n${o.ca ? "basicConstraints=critical,CA:TRUE\n" : ""}`);
  if (o.key) { writeFileSync(at("k"), o.key); ssl("req", "-new", "-key", at("k"), "-subj", o.subject ?? "/CN=CCF Node", "-out", at("r")); } else ssl("req", "-new", ...EC, "-subj", o.subject ?? "/CN=CCF Node", "-keyout", at("k"), "-out", at("r"));
  ssl("x509", "-req", "-in", at("r"), "-CA", at("cc"), "-CAkey", at("ck"), "-CAcreateserial", "-days", "90", "-extfile", at("x"), "-out", at("c"));
  return { key: readFileSync(at("k"), "utf8"), cert: readFileSync(at("c"), "utf8") };
});

interface Taken { tx: string; collectionId: string; contents: string; key: Buffer }
/** What goes wrong with a request: an answer of its own, or the line that breaks before the ledger has it or after it took it in. */
export type Wrong = (method: string, u: URL) => Response | "before" | "after" | null;

export class FakeLedger {
  taken: Taken[] = [];
  asked: { method: string; url: string; ca: string | undefined; auth: string | null; body: string | null }[] = [];
  wrong: Wrong = () => null;
  /** How often "Loading" or "Pending" is said before the answer. */
  slow = 0;
  /** Transactions that were answered and never came to be. */
  lost = new Set<string>();
  service: Identity;
  node: Identity;
  /** The certificates of what it was before, each signed by the next. */
  before: string[] = [];
  /** Entries in one page of the list. */
  page = 1_000;
  private seq = 10;
  private readonly waits = new Map<string, number>();

  constructor(readonly name = "purser-evidence-test") { this.service = newService(); this.node = certify(this.service, { names: `DNS:${name}.confidential-ledger.azure.com` }); }

  /** Built up again after a disaster: another certificate, and everything in it but the last `gone`, whose numbers are given out again. */
  recover(gone = 0): void {
    if (gone) { this.taken.splice(-gone); this.seq -= 2 * gone; }
    const next = newService();
    this.before = [certify(next, { key: this.service.key, subject: "/CN=CCF Network" }).cert];
    this.endorsed = this.node;
    this.service = next;
  }
  private endorsed: Identity | null = null;

  private delayed(what: string): boolean { const n = this.waits.get(what) ?? 0; this.waits.set(what, n + 1); return n < this.slow; }
  writes = () => this.asked.filter((a) => a.method === "POST").length;
  add(contents: string, collectionId = "purser-evidence-v1"): string {
    const tx = `2.${this.seq += 2}`;
    this.taken.push({ tx, collectionId, contents, key: randomBytes(32) });
    return tx;
  }
  receiptOf(tx: string, by: { node?: Identity; contents?: string } = {}): Record<string, unknown> {
    const t = this.taken.find((x) => x.tx === tx)!, node = by.node ?? this.endorsed ?? this.node, contents = by.contents ?? t.contents;
    const mac = (s: string) => createHmac("sha256", t.key).update(s).digest(), claim = sha(Buffer.from("LedgerEntryV1"), sha(mac(t.collectionId), mac(contents)));
    const digest = sha(Buffer.from([1, 0, 0, 0]), claim), set = sha(Buffer.from(`set ${tx}`)), evidence = `ce:${tx}:${sha(Buffer.from(`ce ${tx}`)).toString("hex")}`;
    let last = Buffer.concat([set, sha(Buffer.from(evidence)), digest]);
    const proof = ["left", "right", "left"].map((side, i) => { const n = sha(Buffer.from(`${tx} ${i}`)); last = side === "left" ? Buffer.concat([n, sha(last)]) : Buffer.concat([sha(last), n]); return { [side]: n.toString("hex") }; });
    const key: KeyObject = createPrivateKey(node.key), spki = new X509Certificate(node.cert).publicKey.export({ type: "spki", format: "der" });
    return {
      applicationClaims: [{ kind: "LedgerEntry", ledgerEntry: { collectionId: t.collectionId, contents, protocol: "LedgerEntryV1", secretKey: t.key.toString("base64") } }],
      receipt: { cert: node.cert, nodeId: sha(spki).toString("hex"), leafComponents: { claimsDigest: digest.toString("hex"), commitEvidence: evidence, writeSetDigest: set.toString("hex") }, proof, ...(this.before.length ? { serviceEndorsements: this.before } : {}), signature: sign("sha256", last, key).toString("base64") },
      state: "Ready", transactionId: tx,
    };
  }

  fetch: LedgerFetch = async (url, init, ca) => {
    const u = new URL(url), method = init.method ?? "GET", body = typeof init.body === "string" ? init.body : null;
    this.asked.push({ method, url, ca, auth: new Headers(init.headers).get("authorization"), body });
    const json = (status: number, b: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers });
    const no = (status: number, code: string) => json(status, { error: { code, message: "no" } });
    const wrong = this.wrong(method, u);
    if (wrong instanceof Response) return wrong;
    if (wrong === "before") throw new TypeError("fetch failed");
    if (u.hostname === "identity.confidential-ledger.core.azure.com") {
      if (ca !== undefined) throw new Error("Microsoft's identity service has a public certificate");
      return u.pathname === `/ledgerIdentity/${this.name}` ? json(200, { ledgerId: this.name, ledgerTlsCertificate: this.service.cert }) : json(404, {});
    }
    // As the TLS of a real one: every certificate in the text is trusted, and with none of them this ledger's there is no connection.
    if (!ca?.includes(this.service.cert.trim())) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } });
    if (u.hostname !== `${this.name}.confidential-ledger.azure.com` || u.searchParams.get("api-version") !== "2026-02-23") return no(400, "InvalidApiVersion");
    const collection = u.searchParams.get("collectionId") ?? "subledger:0";
    if (method === "POST" && u.pathname === "/app/transactions") {
      const tx = this.add((JSON.parse(body!) as { contents: string }).contents, collection);
      if (wrong === "after") throw new TypeError("fetch failed");
      return json(200, { collectionId: collection }, { "x-ms-ccf-transaction-id": tx });
    }
    if (u.pathname === "/app/transactions") {
      const all = this.taken.filter((t) => t.collectionId === collection && !this.lost.has(t.tx));
      if (!all.length) return no(404, "CollectionNotFound");
      if (this.delayed("list")) return json(200, { state: "Loading" });
      const from = Number((u.searchParams.get("fromTransactionId") ?? "0.0").split(".")[1]), rest = all.filter((t) => Number(t.tx.split(".")[1]) >= from), some = rest.slice(0, this.page), next = rest[this.page];
      return json(200, { state: "Ready", entries: some.map((t) => ({ contents: t.contents, collectionId: t.collectionId, transactionId: t.tx })), ...(next ? { nextLink: `/app/transactions?api-version=2026-02-23&collectionId=${collection}&fromTransactionId=${next.tx}` } : {}) });
    }
    const m = /^\/app\/transactions\/([\d.]+)\/(status|receipt)$/.exec(u.pathname), t = m && this.taken.find((x) => x.tx === m[1]);
    if (!m || !t || this.lost.has(t.tx)) return no(404, "TransactionNotFound");
    if (m[2] === "status") return json(200, { state: this.delayed(`s${t.tx}`) ? "Pending" : "Committed", transactionId: t.tx });
    return json(200, this.delayed(`r${t.tx}`) ? { state: "Loading", transactionId: t.tx } : this.receiptOf(t.tx));
  };
}
export const noToken = () => ({ get: async () => "test-token", forget: () => undefined });
