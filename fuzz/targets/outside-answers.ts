// What another server says to Purser, and Purser reads before it trusts any of it (P18-014, 25 December). The first
// input byte picks the reader; the rest is its input:
//   0  an e-mail's header fields: who sent it, as the receiving server wrote it (src/lib/mailAuth.ts);
//   1  the signature headers of an agent at a checkout, Visa's Trusted Agent Protocol (src/visa/tapSig.ts);
//   2  a time stamp from a time-stamping authority, RFC 3161 (src/eidas/tsa.ts);
//   3  a Roughtime server's answer, RFC 10049 (src/time/roughtime.ts).
// Findings: anything thrown but the reader's own refusal (the first two and the stamp's check promise a verdict and never
// throw); a pass over 2 s; a sender shown to be who they say while no line names the trusted server; an accepted
// signature that is not 64 bytes; a stamp accepted over a digest nobody stamped; an answer accepted from a Roughtime
// server whose key nobody has.
import { envelopeShown, fromAddressOf, headersOf, senderAuthOf, TRUSTED_AUTHSERV } from "../../src/lib/mailAuth.js";
import { tokenOfResponse, verifyTimestampToken } from "../../src/eidas/tsa.js";
import { decodeMessage, encodeMessage, RoughtimeError, unpacket, verifyResponse } from "../../src/time/roughtime.js";
import { parseContentDigest, parseSig1, parseSig2 } from "../../src/visa/tapSig.js";
import { fields, Finding, only } from "./util.js";

/** How many inputs each reader read whole (a sender passed, a signature or a stamp taken out, an answer decoded). */
export const read = { mail: 0, tap: 0, stamp: 0, roughtime: 0 };

const NOBODYS_DIGEST = new Uint8Array(32).fill(0x5a), NOBODYS_KEY = new Uint8Array(32).fill(1);

export function fuzz(data: Buffer): void {
  if (!data.length) return;
  const b = data.subarray(1);
  switch (data[0]! % 4) {
    case 0: {
      only("headersOf", [], () => headersOf(b));
      only("fromAddressOf", [], () => fromAddressOf(b));
      const a = only("senderAuthOf", [], () => senderAuthOf(b))!, shown = only("envelopeShown", [], () => envelopeShown(b));
      if (a.verdict === "pass") read.mail++;
      if ((a.verdict !== "none" || shown) && !b.toString("latin1").toLowerCase().includes(TRUSTED_AUTHSERV)) throw new Finding("a sender's result counted while no line names the trusted server");
      return;
    }
    case 1: {
      const [input, signature, digest] = fields(b, 3).map((x) => x.toString("latin1")) as [string, string, string];
      const one = only("parseSig1", [], () => parseSig1(input, signature))!, two = only("parseSig2", [], () => parseSig2(input, signature))!, d = only("parseContentDigest", [], () => parseContentDigest(digest))!;
      for (const s of [one, two]) if (s.ok) { read.tap++; if (s.value.signature.length !== 64) throw new Finding(`a signature of ${s.value.signature.length} bytes was read`); }
      if (d.ok && d.value.length !== 32) throw new Finding(`a digest of ${d.value.length} bytes was read`);
      return;
    }
    case 2: {
      const token = only("tokenOfResponse", [Error], () => tokenOfResponse(b));
      if (token) read.stamp++;
      for (const t of token ? [token, b] : [b]) if (only("verifyTimestampToken", [], () => verifyTimestampToken(t, NOBODYS_DIGEST))!.ok) throw new Finding("a time stamp was accepted over a digest nobody stamped");
      return;
    }
    default: {
      const [request, answer] = fields(b, 2) as [Buffer, Buffer];
      const m = only("decodeMessage", [RoughtimeError], () => decodeMessage(unpacket(answer)));
      if (m?.size) { read.roughtime++; only("encodeMessage", [RoughtimeError], () => encodeMessage(m)); }
      if (only("verifyResponse", [RoughtimeError], () => verifyResponse(request, answer, NOBODYS_KEY))) throw new Finding("an answer was accepted from a server whose key nobody has");
    }
  }
}
