// What Microsoft wrote about a mail's sender when it came into a mailbox of theirs (1 Jan 2027): Outlook.com's, or one of
// Microsoft 365. LOOK ONLY: nothing decides by it. It is shown beside the hold, which stays (src/ap/inbox.ts senderFinding),
// until real mails are on record and an owner switches that on, and no such switch exists yet.
//
// Microsoft writes one line, without a server's name in it, unlike any other receiver:
//   Authentication-Results: spf=pass (sender IP is ...) smtp.mailfrom=a.example; dkim=pass (signature was verified)
//    header.d=a.example;dmarc=pass action=none header.from=a.example;compauth=pass reason=100
// (learn.microsoft.com/defender-office-365/message-headers-eop-mdo, read 1 Jan 2027). No page promises what happens to a field of
// that name that the SENDER wrote, so a line counts as Microsoft's only where all of this holds:
//   - there is exactly one Authentication-Results in the mail, beside those a later server of ours wrote on top (`after`)
//   - every server above it that took the mail on is Microsoft's, and the first one below it is Microsoft's own front door
//     (*.mail.protection.outlook.com): it was written between coming in and being put away. No front door stands above it, or the
//     sender wrote both the line and a way through Microsoft below the real one
//   - it names no server, says DMARC once, and the chain of results is whole
//   - it says nothing of a mail from inside the organisation (AuthAs: Internal)
// "passed" then means dmarc=pass for the very domain of the one address in the From line. `bestguesspass`, compauth alone, a
// pass for a domain above or below it: not that.
//
// One thing no header can tell: whoever can write in the mailbox can put a mail there with a line he made up. What holds then is
// what holds anyway: an account on file that the CFO signed, the limits, the same bill, and a sender that was paid before.
import { alignedOnce, fieldMethods, headersOf, senderAddressOf } from "./mailAuth.js";

export type ExchangeWhy = "no_line" | "more_lines" | "place" | "unreadable" | "inside" | "no_address" | "no_dmarc" | "guess" | "failed" | "other_domain";
/** passed: Microsoft says that the mail is from its From line's domain. failed: it says that it is not. unclear: no line that is plainly Microsoft's, or one that does not say. */
export interface ExchangeSays { said: "passed" | "failed" | "unclear"; why: ExchangeWhy | null }

/** A Received field's own server: the word after the last "by" that stands outside a comment. */
function takenBy(value: string): string {
  const words = value.replace(/\([^()]*\)/g, " ").split(/\s+/), at = words.findLastIndex((w) => w.toLowerCase() === "by");
  return at < 0 ? "" : (words[at + 1] ?? "").toLowerCase().replace(/[;.]+$/, "");
}
const MICROSOFTS = /^[a-z0-9.-]+\.outlook\.com$/, FRONT_DOOR = /^[a-z0-9-]+\.mail\.protection\.outlook\.com$/;

/** `after`: the servers' names that took the mail on after the mailbox, whose fields on top are not Microsoft's (Cloudflare's, where a rule redirects). */
export function exchangeSays(raw: Uint8Array, after: readonly string[] = []): ExchangeSays {
  const no = (why: ExchangeWhy, said: ExchangeSays["said"] = "unclear"): ExchangeSays => ({ said, why });
  const hs = headersOf(raw), results = hs.flatMap((h, i) => (h.name === "authentication-results" ? [{ i, ...fieldMethods(h) }] : []));
  // Those of a server that came after the mailbox stand on top, without anything of the mailbox's between them.
  let top = 0;
  while (top < results.length && results[top]!.by !== "" && after.includes(results[top]!.by)) top++;
  const rest = results.slice(top);
  if (!rest.length) return no("no_line");
  if (rest.length > 1) return no("more_lines");
  const line = rest[0]!, from = top ? results[top - 1]!.i : -1;
  if (hs.some((h) => h.name === "authentication-results-original")) return no("more_lines");
  const taken = hs.flatMap((h, i) => (h.name === "received" && i > from ? [{ i, by: takenBy(h.value) }] : []));
  const above = taken.filter((r) => r.i < line.i), below = taken.find((r) => r.i > line.i);
  if (!above.length || !above.every((r) => MICROSOFTS.test(r.by) && !FRONT_DOOR.test(r.by)) || !below || !FRONT_DOOR.test(below.by)) return no("place");
  if (line.methods === null || line.named) return no("unreadable");
  if (hs.some((h) => /^x-ms-exchange-(?:organization|crosstenant)-authas$/.test(h.name) && !/^anonymous$/i.test(h.value.trim()))) return no("inside");
  const chain = hs.filter((h, i) => i > from && h.name === "arc-authentication-results").map((h) => Number(/^\s*i\s*=\s*(\d{1,3})\s*;/i.exec(h.value)?.[1] ?? 0));
  if (chain.some((n, k) => n !== chain.length - k)) return no("place");
  const address = senderAddressOf(raw);
  if (!address) return no("no_address");
  const dmarc = line.methods.filter((m) => m.name === "dmarc");
  if (dmarc.length !== 1) return no("no_dmarc");
  const r = dmarc[0]!.result;
  if (r === "bestguesspass") return no("guess");
  if (r === "fail" || r === "permerror") return no("failed", "failed");
  if (r !== "pass") return no("no_dmarc");
  return alignedOnce(dmarc[0]!, address.split("@")[1]!) ? { said: "passed", why: null } : no("other_domain");
}
