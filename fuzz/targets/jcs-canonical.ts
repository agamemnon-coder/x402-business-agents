// The canonical JSON encoders (RFC 8785, JCS): what Purser hashes and signs is the encoder's output, so two encoders
// that write one value differently would make a signature over "the same terms" fail, or pass for other bytes. The
// input is parsed as JSON; every encoder that accepts the value must write exactly the same text:
//   - the server's (src/lib/canonicalJson.ts, profiles "json" and "no-numbers");
//   - the phone's approval page (src/approve/client.ts canonicalize), built separately;
//   - the approval notary's, written independently on purpose (notary/src/canonical.ts, no numbers);
//   - metal-pay's jcs (credential hashes).
// Findings: two accepting encoders disagree; the no-number encoders disagree on accepting; an encoder's text that does
// not parse back to a value it writes the same way (not idempotent); or an encoder throwing something not an Error.
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { canonicalize } from "../../src/approve/client.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { canonical as notaryCanonical } from "../../notary/src/canonical.js";
import { Finding } from "./util.js";

const tryEnc = (name: string, f: () => string): string | null => {
  try { return f(); } catch (e) {
    if (!(e instanceof Error)) throw new Finding(`${name} threw a non-Error`, e);
    return null;
  }
};

export function fuzz(data: Buffer): void {
  let v: unknown;
  try { v = JSON.parse(data.toString("utf8")); } catch { return; }
  const out: [string, string | null][] = [
    ["canonicalJson/json", tryEnc("canonicalJson/json", () => canonicalJson(v, "json"))],
    ["phone canonicalize", tryEnc("phone canonicalize", () => canonicalize(v))],
    ["metal-pay jcs", tryEnc("metal-pay jcs", () => jcs(v as Json))],
  ];
  const ok = out.filter((x): x is [string, string] => x[1] !== null);
  for (const [name, text] of ok.slice(1)) {
    if (text !== ok[0]![1]) throw new Finding(`${name} wrote ${JSON.stringify(text.slice(0, 200))}, ${ok[0]![0]} ${JSON.stringify(ok[0]![1].slice(0, 200))}`);
  }
  // Without numbers: the server's profile and the notary's must agree on accepting, and on the text.
  const server = tryEnc("canonicalJson/no-numbers", () => canonicalJson(v, "no-numbers"));
  const notary = tryEnc("notary canonical", () => notaryCanonical(v));
  if ((server === null) !== (notary === null)) throw new Finding(`no-numbers: the server ${server === null ? "refused" : "accepted"}, the notary ${notary === null ? "refused" : "accepted"}`);
  if (server !== null && server !== notary) throw new Finding(`no-numbers: the notary wrote other text than the server`);
  if (server !== null && ok.length && server !== ok[0]![1]) throw new Finding(`no-numbers and json profiles wrote different text for a value without numbers`);
  // Idempotent: the text parses back to a value written the same way.
  for (const [name, text] of ok) {
    if (canonicalJson(JSON.parse(text) as unknown, "json") !== text) throw new Finding(`${name}'s text is not canonical when read back`);
  }
}
