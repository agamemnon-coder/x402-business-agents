// One page of a company's own website, read on the owner's click (the Growth desk, 21 Dec 2026). One page at a time, no
// crawl and no list: the address is held to Purser's outbound rules and the request forgery rules (../lib/publicUrl.ts)
// at every hop, the site's robots.txt is read first and obeyed (RFC 9309), and the reader says who it is. Bounded: at
// most three redirects, eight seconds a request, one megabyte. A refusal is a reason for the owner in plain words; the
// caller never logs it, because it may name the company.
import { publicPageUrl } from "../lib/publicUrl.js";
import { htmlToText, tidy } from "./pageText.js";

/** The name robots.txt files can address, and the user agent the reader sends. */
export const ROBOTS_NAME = "purser";
export const USER_AGENT = "Purser/1.0 (+https://purseragent.com; one page, read once, on a person's request)";
export const MAX_HOPS = 3;
export const READ_TIMEOUT_MS = 8_000;
const MAX_PAGE_BYTES = 1_000_000;
const MAX_ROBOTS_BYTES = 100_000;
/** The most of a page's words that go on to the agent. */
export const MAX_PAGE_CHARS = 12_000;

export type PageRead = { ok: true; url: string; text: string } | { ok: false; why: string };
export type PageReader = (address: string) => Promise<PageRead>;

/** Whether `path` matches a robots.txt pattern ("*" any run, "$" at the end the end), without a regular expression. */
function robotsMatch(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (const p of parts.slice(1, anchored ? -1 : undefined)) {
    const i = path.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
  }
  if (!anchored) return true;
  if (parts.length === 1) return at === path.length;
  const last = parts.at(-1)!;
  return path.length - last.length >= at && path.endsWith(last);
}

/** Whether a robots.txt lets this reader read `path`: its own group if there is one, else "*"; the longest rule wins, allow on a tie. */
export function robotsAllow(robots: string, path: string, name = ROBOTS_NAME): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let open = false;
  for (const raw of robots.split(/\r\n|\r|\n/)) {
    const line = raw.split("#")[0]!, colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase(), value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
      open = true;
    } else if ((key === "allow" || key === "disallow") && groups.length) {
      open = false;
      if (value) groups.at(-1)!.rules.push({ allow: key === "allow", pattern: value });
    }
  }
  const own = groups.filter((g) => g.agents.includes(name));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules).filter((r) => robotsMatch(r.pattern, path));
  let best: { allow: boolean; length: number } | null = null;
  for (const r of rules) {
    const length = r.pattern.length;
    if (!best || length > best.length || (length === best.length && r.allow)) best = { allow: r.allow, length };
  }
  return best?.allow ?? true;
}

/** At most `max` bytes of an answer as text; the rest is not read. */
async function bodyText(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader(), chunks: Uint8Array[] = [];
  let n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const all = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all.subarray(0, max));
}

/** The reader over a fetch (the Worker's; a fake in the tests). */
export function pageReader(fetcher: (url: string, init: RequestInit) => Promise<Response>, timeoutMs = READ_TIMEOUT_MS): PageReader {
  const get = (url: string, accept: string) => fetcher(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": USER_AGENT, accept } });
  const isRedirect = (r: Response) => [301, 302, 303, 307, 308].includes(r.status) && !!r.headers.get("location");
  const next = (r: Response, from: string) => { try { return publicPageUrl(new URL(r.headers.get("location")!, from).href); } catch { return { ok: false as const, why: "the site sent the reader to something that is not an address" }; } };

  /** The site's robots.txt; "" when it has none (4xx), null when it could not be read (then nothing is read). */
  const robotsOf = async (origin: string): Promise<string | null> => {
    let url = `${origin}/robots.txt`;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const res = await get(url, "text/plain, */*;q=0.1");
      if (isRedirect(res)) { const to = next(res, url); if (!to.ok) return null; url = to.url; continue; }
      if (res.status >= 400 && res.status < 500) return "";
      return res.ok ? bodyText(res, MAX_ROBOTS_BYTES) : null;
    }
    return null;
  };

  return async (address) => {
    const first = publicPageUrl(address);
    if (!first.ok) return first;
    const seen = new Map<string, string | null>();
    let url = first.url;
    try {
      for (let hop = 0; hop <= MAX_HOPS; hop++) {
        const u = new URL(url);
        if (!seen.has(u.origin)) seen.set(u.origin, await robotsOf(u.origin));
        const robots = seen.get(u.origin)!;
        if (robots === null) return { ok: false, why: "the site's robots.txt could not be read, so the page was not read. Paste the text instead" };
        if (!robotsAllow(robots, u.pathname)) return { ok: false, why: "the site's robots.txt asks readers like this one not to read that page. Paste the text instead" };
        const res = await get(url, "text/html, text/plain;q=0.9");
        if (isRedirect(res)) {
          const to = next(res, url);
          if (!to.ok) return { ok: false, why: `the site sent the reader elsewhere: ${to.why}` };
          url = to.url;
          continue;
        }
        if (!res.ok) return { ok: false, why: `the site answered ${res.status}. Paste the text instead` };
        const type = (res.headers.get("content-type") ?? "").toLowerCase();
        if (!/^\s*(?:text\/html|application\/xhtml\+xml|text\/plain)\b/.test(type)) return { ok: false, why: "that address is not a web page" };
        const body = await bodyText(res, MAX_PAGE_BYTES);
        const text = (/plain/.test(type) ? tidy(body) : htmlToText(body)).slice(0, MAX_PAGE_CHARS);
        return text.length < 40 ? { ok: false, why: "the page has almost no words without its scripts. Paste the text instead" } : { ok: true, url, text };
      }
      return { ok: false, why: "the site redirects too often. Paste the text instead" };
    } catch {
      return { ok: false, why: "the site did not answer. Paste the text instead" };
    }
  };
}
