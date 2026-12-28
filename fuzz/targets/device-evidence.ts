// What a machine or another party hands over as proof of itself, in binary (P18-014, 25 December). The first input byte
// picks the reader; the rest is its input:
//   0  a TPM's public key, quote and signature (src/attest/tpm2.ts);        1  a TDX quote (src/attest/tdx.ts);
//   2  an AMD SEV-SNP report (src/attest/sevSnp.ts);                        3  a boot event log (src/attest/eventLog.ts);
//   4  a certificate and a revocation list, as DER (src/attest/der.ts);     5  a sealed envelope's frame (src/crypto/pqenc/envelope.ts);
//   6  an LMS or HSS public key and signature (src/crypto/lms/hss.ts), which promise a verdict and never throw.
// Findings: anything thrown but the reader's own refusal; a pass over 2 s; an LMS or HSS signature that verifies under a
// key no input can sign with; an event log whose replay throws once it was read.
import { AttestError, parseSnpReport } from "../../src/attest/sevSnp.js";
import { certParts, crlParts, DerError, parseDer } from "../../src/attest/der.js";
import { EventLogError, firmwareInventory, parseEventLog, replayEventLog } from "../../src/attest/eventLog.js";
import { parseTdxQuote } from "../../src/attest/tdx.js";
import { parseAttest, parsePublic, parseSignature, Tpm2Error } from "../../src/attest/tpm2.js";
import { hssVerify, lmsVerify, parseLmsPublicKey, parseLmsSignature } from "../../src/crypto/lms/hss.js";
import { parseEnvelope } from "../../src/crypto/pqenc/envelope.js";
import { PqEncError } from "../../src/crypto/pqenc/suites.js";
import { fields, Finding, only } from "./util.js";

/** How many inputs each reader read whole. */
export const read = { tpm: 0, tdx: 0, snp: 0, log: 0, der: 0, envelope: 0, lms: 0 };

/** A public key nobody has the private half of: its root is all zeros (LMS_SHA256_M32_H5, LMOTS_SHA256_N32_W8). */
const LMS_KEY = Buffer.concat([Buffer.from("0000000500000004", "hex"), Buffer.alloc(48)]);
const HSS_KEY = Buffer.concat([Buffer.from("00000001", "hex"), LMS_KEY]);
const MESSAGE = Buffer.from("a message nobody signed");

export function fuzz(data: Buffer): void {
  if (!data.length) return;
  const b = data.subarray(1);
  switch (data[0]! % 7) {
    case 0: {
      const p = only("parsePublic", [Tpm2Error], () => parsePublic(b)), a = only("parseAttest", [Tpm2Error], () => parseAttest(b)), s = only("parseSignature", [Tpm2Error], () => parseSignature(b));
      if (p || a || s) read.tpm++;
      return;
    }
    case 1: if (only("parseTdxQuote", [AttestError], () => parseTdxQuote(b))) read.tdx++; return;
    case 2: if (only("parseSnpReport", [AttestError], () => parseSnpReport(b))) read.snp++; return;
    case 3: {
      const log = only("parseEventLog", [EventLogError], () => parseEventLog(b));
      if (!log) return;
      read.log++;
      only("replayEventLog", [EventLogError], () => replayEventLog(log));
      only("firmwareInventory", [EventLogError], () => firmwareInventory(log));
      return;
    }
    case 4: if (only("parseDer", [DerError], () => parseDer(b))) read.der++; only("certParts", [DerError], () => certParts(b)); only("crlParts", [DerError], () => crlParts(b)); return;
    case 5: if (only("parseEnvelope", [PqEncError], () => parseEnvelope(b))) read.envelope++; return;
    default: {
      const [key, sig] = fields(b, 2) as [Buffer, Buffer];
      if (typeof only("parseLmsPublicKey", [], () => parseLmsPublicKey(key)) !== "string" && typeof only("parseLmsSignature", [], () => parseLmsSignature(sig)) !== "string") read.lms++;
      only("lmsVerify", [], () => lmsVerify(key, MESSAGE, sig)); only("hssVerify", [], () => hssVerify(key, MESSAGE, sig));
      if (only("lmsVerify", [], () => lmsVerify(LMS_KEY, MESSAGE, sig))!.ok || only("hssVerify", [], () => hssVerify(HSS_KEY, MESSAGE, sig))!.ok) throw new Finding("a hash-based signature verified under a key nobody can sign with");
    }
  }
}
