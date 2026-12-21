// IndexNow (21 Dec 2026, the owner: be found by Bing, which ChatGPT and Copilot search through, and the other engines
// that share IndexNow's submissions). The site tells the engines its public pages changed; they fetch them from there.
//
// The IndexNow key is PUBLIC BY DESIGN, NOT A SECRET: IndexNow proves a site owns its host by serving the key at
// /<key>.txt for anyone to read (https://www.indexnow.org/documentation). It grants nothing but the right to say
// "these URLs of purseragent.com changed". It was generated at random (16 bytes, hex) for this site on 21 Dec 2026 and
// is committed as the key file itself, docs/growth/<key>.txt (the file's name and its one line are the key), so no
// literal of it sits in code. The bundle carries it (src/relay/assets.ts) and the site's Worker serves it at
// /<key>.txt (worker/src/core.ts); `npm run indexnow` (scripts/indexnow.ts) submits the sitemap's URLs, run by the
// owner. Tests never call the network: the fetch is injected (test/seo.test.ts).

import { readdirSync, readFileSync } from "node:fs";
import { SITE_URL } from "../ui/siteUrl.js";

/** Where the committed key file lives, relative to the repository's root. */
export const INDEXNOW_KEY_DIR = "docs/growth";
/** An IndexNow key as this site makes them: 32 lower-case hex digits. */
export const INDEXNOW_KEY_SHAPE = /^[0-9a-f]{32}$/;

/** The site's IndexNow key, read from its committed key file: exactly one <32 hex>.txt whose one line is its own name. */
export function readIndexNowKey(root: URL = new URL("../../", import.meta.url)): string {
  const dir = new URL(`${INDEXNOW_KEY_DIR}/`, root);
  const files = readdirSync(dir).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
  if (files.length !== 1) throw new Error(`expected one IndexNow key file in ${INDEXNOW_KEY_DIR}, found ${files.length}`);
  const key = files[0]!.slice(0, -4);
  if (readFileSync(new URL(files[0]!, dir), "utf8").trim() !== key) throw new Error("the IndexNow key file does not hold its own name");
  return key;
}
/** The shared endpoint: one submission reaches every engine that takes part (Bing, Yandex, Seznam, Naver and others). */
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
/** IndexNow takes at most 10,000 URLs in one request. */
export const INDEXNOW_MAX_URLS = 10_000;

export interface IndexNowBody { host: string; key: string; keyLocation: string; urlList: string[] }

/** The request IndexNow expects: a JSON POST naming the host, the key, where the key is, and the URLs on that host. */
export function indexNowRequest(urls: readonly string[], key: string, site = SITE_URL): { url: string; init: { method: "POST"; headers: Record<string, string>; body: string }; body: IndexNowBody } {
  if (!INDEXNOW_KEY_SHAPE.test(key)) throw new Error("not an IndexNow key of this site's shape (32 hex digits)");
  const host = new URL(site).host;
  const list = [...new Set(urls)];
  if (!list.length) throw new Error("no URLs to submit");
  if (list.length > INDEXNOW_MAX_URLS) throw new Error(`IndexNow takes at most ${INDEXNOW_MAX_URLS} URLs in one request`);
  for (const u of list) if (new URL(u).host !== host) throw new Error(`${u} is not on ${host}`);
  const body: IndexNowBody = { host, key, keyLocation: `${site}/${key}.txt`, urlList: list };
  return { url: INDEXNOW_ENDPOINT, init: { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body) }, body };
}

/** What IndexNow's answer means (its documented status codes). */
export function indexNowMeaning(status: number): string {
  switch (status) {
    case 200: return "OK: the URLs were received";
    case 202: return "Accepted: the URLs were received; the key is still being checked";
    case 400: return "Bad request: the format is wrong";
    case 403: return "Forbidden: the key is not valid (is /<key>.txt served on the live site?)";
    case 422: return "Unprocessable: a URL is not on the host, or the key does not match the file";
    case 429: return "Too many requests: try again later";
    default: return `Unexpected answer ${status}`;
  }
}

/** Submits the URLs with the given fetch (the script passes the real one; tests a fake). */
export async function submitIndexNow(urls: readonly string[], key: string, fetchFn: (url: string, init: RequestInit) => Promise<{ status: number }>, site = SITE_URL): Promise<{ status: number; ok: boolean; meaning: string; submitted: number }> {
  const req = indexNowRequest(urls, key, site);
  const res = await fetchFn(req.url, req.init);
  return { status: res.status, ok: res.status === 200 || res.status === 202, meaning: indexNowMeaning(res.status), submitted: req.body.urlList.length };
}
