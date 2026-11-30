// The PDF pre-check that runs on the main thread before any PDF library sees an upload (src/ap/pdfText.ts
// checkDecodedSize): it finds every stream, follows its filter chain (ASCIIHex, ASCII85, Flate up to four deep) and
// refuses a file that would decode past the budget or names an expanding filter. Findings: anything thrown other than
// its two refusals, or a pass that takes over 2 s. The budget is 1 MB here (64 MB in the product) so the fuzzer reaches
// the refusal often.
import { checkDecodedSize } from "../../src/ap/pdfText.js";
import { Finding, refusesOnly } from "./util.js";

const BUDGET = 1024 * 1024;

export async function fuzz(data: Buffer): Promise<void> {
  const t0 = performance.now();
  await refusesOnly("checkDecodedSize", [/a compression bomb\?\); it was not read$/, /filter, which an invoice never needs; it was not read$/], () => checkDecodedSize(new Uint8Array(data), BUDGET));
  const ms = performance.now() - t0;
  if (ms > 2_000) throw new Finding(`checkDecodedSize took ${Math.round(ms)} ms on ${data.length} bytes`);
}
