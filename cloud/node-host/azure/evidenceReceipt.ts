// The receipt Azure Confidential Ledger gives for one entry, checked by our own code and by nobody's library. What it shows:
// the ledger, as the certificate names it, has taken in this very text in this collection, as this transaction.
//   https://learn.microsoft.com/azure/confidential-ledger/write-transaction-receipts and .../verify-write-transaction-receipts
//   (both of 25 Nov 2026, read 30 Dec 2026)
//
//   the claim      HMACs of the collection and of the text, hashed together: the claims digest in the receipt
//   the leaf       SHA-256(write set digest || SHA-256(commit evidence) || claims digest)
//   the root       the leaf hashed with each neighbour of the path, left or right of it
//   the signature  one node of the ledger signs the root (ECDSA over that very hash)
//   the node       its certificate is signed by the ledger's own certificate, through those the ledger had before, if any
// The dates in the certificates are not looked at, as Microsoft's own check does not: a node's certificate lasts months, and a
// receipt is for years.
//
// What it does not show: when it was (a receipt holds no time), and that no other entry says something else of the same payment.
import { createHash, createHmac, verify, X509Certificate } from "node:crypto";
import { z } from "zod";

/** The one certificate this text is; null for a text with a second one in it, or with anything else. Node reads the first of
 *  several and says nothing of the others, and TLS trusts them all. */
export function oneCertificate(pem: string): X509Certificate | null {
  const body = /^-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----\s*$/.exec(pem)?.[1];
  if (!body) return null;
  try { const der = Buffer.from(body, "base64"), c = new X509Certificate(der); return c.raw.equals(der) ? c : null; } catch { return null; }
}

const Hash = z.string().regex(/^[0-9a-f]{64}$/i).transform((s) => s.toLowerCase()), Pem = z.string().max(8_000).refine((s) => oneCertificate(s) !== null);
const Side = z.union([z.object({ left: Hash }).strict(), z.object({ right: Hash }).strict()]);
export const Receipt = z.object({
  /** One claim, of an entry with its text. The other kind Microsoft has holds only a digest, and Purser writes none of those. */
  applicationClaims: z.tuple([z.object({ kind: z.literal("LedgerEntry"), ledgerEntry: z.object({
    protocol: z.literal("LedgerEntryV1"), collectionId: z.string().max(256), contents: z.string().max(8_192), secretKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  }) })]),
  receipt: z.object({
    cert: Pem, nodeId: Hash,
    leafComponents: z.object({ claimsDigest: Hash, commitEvidence: z.string().regex(/^ce:\d{1,20}\.\d{1,20}:[0-9a-f]{64}$/i), writeSetDigest: Hash }),
    proof: z.array(Side).max(64), serviceEndorsements: z.array(Pem).max(32).default([]), signature: z.string().regex(/^[A-Za-z0-9+/]{40,300}={0,2}$/),
  }),
  transactionId: z.string().regex(/^\d{1,20}\.\d{1,20}$/),
});
export type Receipt = z.infer<typeof Receipt>;

const hash = (...parts: Uint8Array[]): Buffer => { const h = createHash("sha256"); for (const p of parts) h.update(p); return h.digest(); };
const hex = (s: string): Buffer => Buffer.from(s, "hex");

/** The digest of the claim, as the ledger makes it. */
function claimsDigest(c: Receipt["applicationClaims"][0]["ledgerEntry"]): string {
  const key = Buffer.from(c.secretKey, "base64"), mac = (s: string) => createHmac("sha256", key).update(s, "utf8").digest();
  const claim = hash(Buffer.from(c.protocol, "utf8"), hash(mac(c.collectionId), mac(c.contents)));
  // How many claims there are stands first, in four bytes with the lowest in front.
  return hash(Buffer.from([1, 0, 0, 0]), claim).toString("hex");
}

/** The ledger's own certificate, or null for what is none: it has to be one that signs others, and to be signed by itself. */
export function ledgerCertificate(pem: string): X509Certificate | null {
  try {
    const c = oneCertificate(pem);
    return c?.ca && c.publicKey.asymmetricKeyType === "ec" && c.verify(c.publicKey) ? c : null;
  } catch { return null; }
}
/** What a person compares a ledger's certificate by. Null: it is not exactly one certificate of a ledger. */
export const fingerprint = (pem: string): string | null => ledgerCertificate(pem)?.fingerprint256.replaceAll(":", "").toLowerCase() ?? null;

/** Why this is no receipt for that text in that collection under that transaction; null when it is one. Never throws. */
export function receiptProblem(r: Receipt, wanted: { collection: string; contents: string; transaction: string }): string | null {
  const claim = r.applicationClaims[0].ledgerEntry, { leafComponents: leaf, proof, signature, cert, nodeId } = r.receipt;
  if (claim.collectionId !== wanted.collection || claim.contents !== wanted.contents) return "it is the receipt of another entry";
  if (r.transactionId !== wanted.transaction || leaf.commitEvidence.split(":")[1] !== wanted.transaction) return "it is the receipt of another transaction";
  if (claimsDigest(claim) !== leaf.claimsDigest) return "the entry's text is not the one that was signed";
  // The root is not hashed again when it is signed, so the last step's own input is what the signature is checked over.
  let last = Buffer.concat([hex(leaf.writeSetDigest), hash(Buffer.from(leaf.commitEvidence, "utf8")), hex(leaf.claimsDigest)]);
  for (const p of proof) last = "left" in p ? Buffer.concat([hex(p.left), hash(last)]) : Buffer.concat([hash(last), hex(p.right)]);
  try {
    const node = new X509Certificate(cert).publicKey;
    if (node.asymmetricKeyType !== "ec" || hash(node.export({ type: "spki", format: "der" })).toString("hex") !== nodeId) return "its certificate is not that of the node it names";
    if (!verify("sha256", last, node, Buffer.from(signature, "base64"))) return "its signature does not verify";
  } catch { return "its certificate or signature cannot be read"; }
  return null;
}

/** Whether the node that signed belongs to the ledger with this certificate, now or through the ones it had before. Never throws. */
export function signedByLedger(r: Receipt, certificate: string): boolean {
  const ledger = ledgerCertificate(certificate);
  if (!ledger) return false;
  try {
    let c = new X509Certificate(r.receipt.cert);
    for (const before of r.receipt.serviceEndorsements) { const by = new X509Certificate(before); if (!c.verify(by.publicKey)) return false; c = by; }
    return c.verify(ledger.publicKey);
  } catch { return false; }
}
