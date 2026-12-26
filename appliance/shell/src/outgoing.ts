// P06-032: the one step in front of every way a log leaves this machine: the collector the owner names (syslog, OTLP),
// the journal to the Security agent on N1, the exported audit log, and what the assistant is given to read. What goes is
// when, which unit, how serious and what kind of thing happened. What never goes: a key or a token in any form Purser
// knows, a password or a PIN, a passkey's id, a bank account, a mail address, a name of an account's owner.
//
// The forms are the runner's own (src/lib/secretForms.ts, src/lib/personalData.ts), one list. Three rules more, because a
// log is lines and not a text:
//   two lines       a secret may be cut over two lines of one unit: each line is read together with the one before it, and
//                   where only the two together hold something, both are cut. A private key is cut to its last line.
//   a long code     a run of 22 or more letters and digits with capitals, small letters and figures in it is taken for a
//                   key or a passkey's id. A hash (hex) and a version number are not, and stay.
//   not readable    a line that is no text (the journal keeps bytes as numbers) is not sent; that there was one is.
import { withoutSecretForms } from "../../../src/lib/secretForms.js";
import { withoutAccountsOrAddresses, withoutNames } from "../../../src/lib/personalData.js";

export interface LogEvent { ts: number; unit: string; priority: number; message: string }
/** As the journal gives it: the message is text, a list of bytes, or nothing. */
export type RawEvent = Omit<LogEvent, "message"> & { message: unknown };

export const NOT_READABLE = "[a line that could not be read: not sent]";
export const OVER_TWO_LINES = "[cut: something secret ran over two lines]";

const MORE: readonly [RegExp, string][] = [
  [/\bpc[ks][._][A-Za-z0-9._-]{16,}/g, "[redacted]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]"],
  [/(\\?["']?\b(?:pin|totp|otp|passcode|token|secret|recovery[_ -]?key|cookie|authorization)\b\\?["']?\s*[:=]\s*\\?["']?)[^\s"'\\,;}]{4,}/gi, "$1[redacted]"],
  [/(\\?["']?\b(?:credential[_ -]?id|cred_id|key_handle|passkey)\b\\?["']?\s*[:=]\s*\\?["']?)[^\s"'\\,;}]{4,}/gi, "$1[passkey]"],
  [/(?<![A-Za-z0-9+/_=-])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{22,}={0,2}/g, "[code]"],
  // systemd's recovery key: eight groups of eight letters.
  [/\b(?:[cbdefghijklnrtuv]{8}-){7}[cbdefghijklnrtuv]{8}\b/g, "[recovery key]"],
];
/** A unit's own name looks like a mail address and is none (purser-update-install@2026.12.25.1.service). */
const UNIT_AT = /@(?=[\w.:\\-]*\.(?:service|socket|timer|mount|slice|scope|target|path|device)\b)/g;

/** One text, cleaned. `extra`: values this machine knows are secret (a token it just used). */
export function cleanText(text: string, extra: readonly string[] = [], names: readonly string[] = []): string {
  let out = text;
  for (const x of extra) if (x && x.length >= 8) out = out.split(x).join("[redacted]");
  out = withoutSecretForms(out);
  for (const [re, to] of MORE) out = out.replace(re, to);
  out = withoutAccountsOrAddresses(out.replace(UNIT_AT, "\u0001")).replaceAll("\u0001", "@");
  return names.length ? withoutNames(out, names) : out;
}
const SECRET_FIELD = /^(?:pin|totp|otp|passcode|password|passwd|(?:access|refresh|auth)?[_-]?token|(?:client[_-]?)?secret|(?:api|private|recovery)[_-]?key|cookie|authorization|credential[_-]?id)$/i;
/** The same over every string in a value; a field whose name says it is secret goes whole, whatever is in it. */
export function cleanJson<T>(v: T, extra: readonly string[] = [], names: readonly string[] = []): T {
  if (typeof v === "string") return cleanText(v, extra, names) as T;
  if (Array.isArray(v)) return v.map((x) => cleanJson(x as unknown, extra, names)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_FIELD.test(k) && (typeof x === "string" || typeof x === "number") ? "[redacted]" : cleanJson(x as unknown, extra, names)])) as T;
  return v;
}

/** Lines of one unit, in order: each cleaned, and cut where a secret ran on from the line before. */
export function cleanLines(lines: readonly string[], extra: readonly string[] = [], names: readonly string[] = []): string[] {
  const out: string[] = [], clean = (s: string) => cleanText(s, extra, names);
  let open = "";
  lines.forEach((l, i) => {
    const one = clean(l);
    // What the line before leaves open: together they hold something that neither holds alone.
    const before = i > 0 && open !== "" ? clean(open) : null, both = before === null ? "" : clean(open + l);
    if (before !== null && both !== before + one) {
      // The line before was cut to its end already: what it held may run on, so this line loses its first word, not more.
      const rest = both.startsWith(before) && before.endsWith("]") ? both.slice(before.length) : null;
      if (rest === null) out[i - 1] = OVER_TWO_LINES;
      out.push(rest || OVER_TWO_LINES);
      open += l;
      return;
    }
    out.push(one); open = l;
  });
  return out;
}

/** Every event as it may leave: nothing else in this program writes a log line to anywhere outside it. */
export function outgoing(events: readonly RawEvent[], o: { extra?: readonly string[]; names?: readonly string[] } = {}): LogEvent[] {
  const text = events.map((e) => (typeof e.message === "string" && !e.message.includes("\ufffd") ? e.message : null));
  const said = text.map((t) => t ?? NOT_READABLE), of = new Map<string, number[]>();
  events.forEach((e, i) => { if (text[i] !== null) of.set(e.unit, [...(of.get(e.unit) ?? []), i]); });
  for (const at of of.values()) cleanLines(at.map((i) => text[i]!), o.extra, o.names).forEach((l, n) => { said[at[n]!] = l; });
  return events.map((e, i) => ({ ts: Number.isFinite(e.ts) ? e.ts : 0, unit: cleanText(e.unit).slice(0, 80), priority: Number.isInteger(e.priority) ? e.priority : 6, message: said[i]! }));
}

/** The names of the people with an account on this machine (the comment field of /etc/passwd, uid 1000 and up). */
export const peopleOf = (passwd: string): string[] => passwd.split("\n").map((l) => l.split(":")).filter((f) => f.length === 7 && Number(f[2]) >= 1000 && Number(f[2]) < 60_000).map((f) => f[4]!.split(",")[0]!.trim()).filter((n) => n.length >= 3 && !/^purser\b/i.test(n));
