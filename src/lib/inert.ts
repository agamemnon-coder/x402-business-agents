// Words from outside Purser (a payee's name, an invoice number, a reason) as they go into a message a person reads on
// another channel: inert. Moved here from src/integrations/approvalNotify.ts (30 Nov) so the cancel window's
// confirmation (src/policy/cooldown.ts) says outside words the same way, without importing the runner's notifier.

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** For a pattern that takes a word whole, so a long one is read once: a link where it found one, else the word as it is. */
const LINK = (all: string, found?: string): string => (found === undefined ? all : "(link removed)");

/**
 * Words from outside Purser as they go into a chat message: one line, no control or direction characters, no link (a
 * URL, a domain, an e-mail address, a markdown link), no markup a chat app acts on (< > * _ ~ ` | [ ] ! \), no mention
 * (@ becomes a full-width ＠), at most `max` characters.
 */
export function inert(raw: unknown, max = 80): string {
  const s = String(raw ?? "")
    .replace(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu, " ")
    .replace(/\[([^\]]*)(?:\]\([^)]*(?:(\))|$))?/g, (all: string, words: string, whole?: string) => (whole ? `${words} (link removed)` : all))
    .replace(/\b(?:https?|ftp|mailto|slack|tel):\/*[^\s<>|)\]]+/gi, "(link removed)")
    .replace(/\bwww\.[^\s<>|)\]]+/gi, "(link removed)")
    .replace(/\b[\w.+-]+(@[\w-]+(?:\.[\w-]+)+)?/g, LINK)
    .replace(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}\b)(?:\/[^\s<>|)\]]*)?|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+/gi, LINK)
    .replace(/[<>*_~`|[\]!\\]/g, " ")
    .replace(/@/g, "＠")
    .replace(/\s+/g, " ")
    .trim();
  return clip(s, max);
}

/** 1309.00 → 1,309.00, from the string (no float); anything else made inert. */
export function grouped(amount: unknown): string {
  const m = /^(\d+)(\.\d{2})$/.exec(String(amount ?? ""));
  return m ? `${m[1]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[2]}` : inert(amount, 24);
}
