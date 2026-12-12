// The proof parsers (P18-014): what a verifier reads from outside Purser, years later perhaps, and must refuse cleanly
// or read whole. The first input byte picks the parser; the rest is its input:
//   0  an RFC 4998 evidence record (src/ers/ers.ts decodeEvidenceRecord, then verifyEvidenceRecord over a document);
//   1  a signed note / checkpoint and a cosigned head (src/witness/tlog.ts parseNote, readCheckpointText,
//      verifyCosignedCheckpoint against a fixed log key);
//   2  a vkey (src/witness/tlog.ts parseVkey);
//   3  a witness list chain as JSON (src/witness/membership.ts verifyWitnessChain).
// Findings: a decoder throwing anything but its own refusal (ErsError, or a plain Error for a vkey); a record that decodes
// but does not encode back to the same bytes; a verifier that promises a verdict (verifyEvidenceRecord,
// verifyCosignedCheckpoint, verifyWitnessChain) throwing instead; a chain verified "ok" without a single version.
import { generateKeyPairSync } from "node:crypto";
import { decodeEvidenceRecord, encodeEvidenceRecord, ErsError, verifyEvidenceRecord } from "../../src/ers/ers.js";
import { logVkey } from "../../src/witness/keys.js";
import { verifyWitnessChain } from "../../src/witness/membership.js";
import { parseNote, parseVkey, readCheckpointText, verifyCosignedCheckpoint } from "../../src/witness/tlog.js";
import { Finding } from "./util.js";

const LOG = logVkey("purser.test/fuzz-heads", generateKeyPairSync("ed25519").privateKey);
const GENESIS = "0".repeat(64);
const NOW = new Date("2026-12-12T00:00:00Z");

const verdict = <T>(what: string, f: () => T): T => { try { return f(); } catch (e) { throw new Finding(`${what} promises a verdict and threw`, e); } };

export function fuzz(data: Buffer): void {
  if (!data.length) return;
  const pick = data[0]! % 4, rest = data.subarray(1);
  if (pick === 0) {
    let er: ReturnType<typeof decodeEvidenceRecord>;
    try { er = decodeEvidenceRecord(rest); } catch (e) {
      if (e instanceof ErsError) return;
      throw new Finding("decodeEvidenceRecord threw something other than ErsError", e);
    }
    // What decoded encodes back to bytes that decode to the same record (DER is one encoding per value).
    let again: Buffer;
    try { again = encodeEvidenceRecord(er); } catch (e) { throw new Finding("a decoded evidence record does not encode", e); }
    if (JSON.stringify(decodeEvidenceRecord(again)) !== JSON.stringify(er)) throw new Finding("an evidence record does not survive encode, decode");
    verdict("verifyEvidenceRecord", () => verifyEvidenceRecord(Buffer.from("a document"), er, { now: NOW }));
    return;
  }
  const text = rest.toString("utf8");
  if (pick === 1) {
    const n = verdict("parseNote", () => parseNote(text));
    if (n) verdict("readCheckpointText", () => readCheckpointText(n.text));
    const c = verdict("verifyCosignedCheckpoint", () => verifyCosignedCheckpoint(text, LOG, [], 1, NOW));
    if (c.ok) throw new Finding("a checkpoint verified against a log key no input can sign with");
    return;
  }
  if (pick === 2) {
    try { parseVkey(text); } catch (e) {
      if (e instanceof Error && e.constructor === Error) return;
      throw new Finding("parseVkey threw something other than its own refusal", e);
    }
    return;
  }
  let json: unknown;
  try { json = JSON.parse(text); } catch { return; }
  const m = verdict("verifyWitnessChain", () => verifyWitnessChain(json, GENESIS));
  // The genesis pin is no version's hash any input can reach (all zeros): nothing may verify.
  if (m.ok) throw new Finding("a witness chain verified against a genesis pin no version hashes to");
}
