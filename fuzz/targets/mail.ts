// A raw e-mail as it reaches the intake: its parts (src/ap/eml.ts, which promises never to throw), the receiving
// server's SPF, DKIM and DMARC results (src/lib/mailAuth.ts) and the words that say a supplier collects the money
// itself (src/policy/directDebit.ts). Findings: anything thrown; attachments larger together than the mail they came
// in; or a "pass" judged from a server that is not trusted.
import { parseEml } from "../../src/ap/eml.js";
import { headersOf, senderAuthOf } from "../../src/lib/mailAuth.js";
import { attachedDebit, directDebitClaim } from "../../src/policy/directDebit.js";
import { Finding } from "./util.js";

const TRUSTED = "mx.trusted.example";

export function fuzz(data: Buffer): void {
  try {
    const m = parseEml(data);
    const bytes = m.attachments.reduce((n, a) => n + a.bytes.length, 0);
    if (bytes > data.length) throw new Finding(`${bytes} bytes of attachments out of a mail of ${data.length}`);
    directDebitClaim(`${m.subject}\n${m.text}`);
    attachedDebit(m.xml);
    const auth = senderAuthOf(data, TRUSTED);
    if (auth.verdict !== "none" && !headersOf(data).some((h) => h.name.endsWith("authentication-results") && h.value.toLowerCase().includes(TRUSTED))) throw new Finding("a result judged that no trusted server wrote");
  } catch (e) {
    if (e instanceof Finding) throw e;
    throw new Finding("reading a mail threw", e);
  }
}
