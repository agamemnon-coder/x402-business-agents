// npm run indexnow: tells the search engines that take part in IndexNow (Bing, which ChatGPT and Copilot search
// through, Yandex, Seznam, Naver and others) that the site's public pages changed: one POST of /sitemap.xml's URLs to
// api.indexnow.org, with the site's key (public by design; src/lib/indexNow.ts). Run by the owner after a deploy that
// changed pages, once the live site serves /<key>.txt. `--dry-run` prints the request and sends nothing.
import { SITEMAP_URLS } from "../src/lib/siteIndex.js";
import { indexNowRequest, readIndexNowKey, submitIndexNow } from "../src/lib/indexNow.js";

const key = readIndexNowKey();
if (process.argv.includes("--dry-run")) {
  const req = indexNowRequest(SITEMAP_URLS, key);
  console.log(`POST ${req.url}\n${JSON.stringify(req.body, null, 2)}`);
} else {
  const r = await submitIndexNow(SITEMAP_URLS, key, (url, init) => fetch(url, init));
  console.log(`IndexNow: ${r.submitted} URLs, answer ${r.status}: ${r.meaning}`);
  if (!r.ok) process.exitCode = 1;
}
