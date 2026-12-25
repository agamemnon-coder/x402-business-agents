# Search and answer engines (SEO and GEO)

The goal: purseragent.com comes up first when a person or an AI assistant (ChatGPT, Claude, Perplexity, Copilot,
Google's AI Overviews) searches for Purser, its founder or its category, in English and in Dutch. This page says what
the site does for that (21 December 2026), what only the owner can do by hand, and how to measure it.

> [!NOTE]
> The baseline, measured by hand on 21 December 2026: a search for `purseragent.com` returned the site's own pages; a
> search for `Purser agentic banking AI agents payments CFO passkey` returned nothing from Purser. "Purser" alone is a
> common English word (a ship's officer), so the site says **Purser AI** where a title needs the brand, and says once,
> wherever an assistant reads, that Purser is not the ship's officer. Search Console has the domain property, and
> `sitemap.xml` is submitted.

## What the site does

| What | Where | Held by |
| --- | --- | --- |
| A search title per public page: the category first, the brand last (`… · Purser` or `… · Purser AI`); Home's description says what Purser is | [`src/lib/seo.ts`](../../src/lib/seo.ts) `SEO_PAGES` | [`test/seo.test.ts`](../../test/seo.test.ts) |
| One `<link rel="canonical">` and one `og:url` per page, its own address (the Worker also sends it as a `Link` header) | [`src/redesign/seoHead.ts`](../../src/redesign/seoHead.ts) | `test/seo.test.ts`, `test/site-index.test.ts` |
| One JSON-LD block per page: `Organization` (name Purser, also Purser AI and Purser Agent, the logo, the GitHub repository as `sameAs`, the contact points, the disambiguation), `WebSite`, `SoftwareApplication` (`FinanceApplication`), the `WebPage` and its `BreadcrumbList`, joined by `@id` | `src/redesign/seoHead.ts` | `test/seo.test.ts` |
| The FAQ as `FAQPage` where the page shows its questions: Home, `/for-agents`, `/nl` | each page's renderer | `test/seo.test.ts` |
| The founder (`Person`, as `/press` names him) and the three awards, each tied to Airwallex's announcement, on `/press` only | [`src/redesign/press.ts`](../../src/redesign/press.ts) `pressJsonLd`, from [`docs/evidence/airwallex-hackathon-2026.json`](../evidence/airwallex-hackathon-2026.json) | `test/seo.test.ts`, `test/press-page.test.ts` |
| A Dutch landing page, `/nl`, with Home as its language pair (`hreflang` en, nl and x-default, on both pages and in the sitemap) | [`src/redesign/nl.ts`](../../src/redesign/nl.ts) | `test/seo.test.ts` |
| `sitemap.xml` with every public page, a `lastmod` for each (the day its renderer last changed, `npm run seo:lastmod`) and the language alternates | [`src/lib/siteIndex.ts`](../../src/lib/siteIndex.ts), [`src/lib/sitemapLastmod.gen.ts`](../../src/lib/sitemapLastmod.gen.ts) | `test/seo.test.ts` |
| `robots.txt` keeps every AI crawler welcome on the public pages | `src/lib/siteIndex.ts` `AI_CRAWLERS` | `test/site-index.test.ts`, `test/seo.test.ts` |
| IndexNow: the key file served at `/<key>.txt`, and `npm run indexnow` to tell Bing (which ChatGPT and Copilot search through) and the other IndexNow engines that the pages changed | [`src/lib/indexNow.ts`](../../src/lib/indexNow.ts), [`scripts/indexnow.ts`](../../scripts/indexnow.ts), the key file in this folder | `test/seo.test.ts` (an injected fetch; no network) |
| Markdown for agents (Cloudflare offers it on the Pro plan; the site is on Free, so the Worker does it): each public page's content as Markdown at `<page>.md`, and at the page's own address when the `Accept` header prefers `text/markdown` (q-values respected; a browser keeps the HTML), with `Vary: Accept`, the HTML page as canonical and the page's security headers; each page links its own (`rel="alternate"`, `type="text/markdown"`) | [`src/lib/acceptMarkdown.ts`](../../src/lib/acceptMarkdown.ts), [`src/lib/htmlMarkdown.ts`](../../src/lib/htmlMarkdown.ts), `worker/src/core.ts` `markdownResponse` | [`test/markdown-agents.test.ts`](../../test/markdown-agents.test.ts) |
| `llms.txt` opens with who Purser is: the disambiguation, the other names, the words people search with in English and Dutch, `/nl`, the awards with their record, who built it, and where each page's Markdown is | [`llms.txt`](../../llms.txt) | `test/seo.test.ts` |
| `/facts.json` carries an `about` block (the names, the disambiguation, the category words in both languages, the pages) and the awards as facts, each with its record's SHA-256 | [`src/redesign/agentFacts.ts`](../../src/redesign/agentFacts.ts), `npm run agent-facts` | `test/agent-guide.test.ts`, `test/seo.test.ts` |

What it does not do, on purpose:

- **No rating, review or price in the structured data.** Purser has no customers and no reviews; the plans were taken off
  the pages on 10 December. The one `Offer` is `/for-agents`' free sandbox pilot, as before.
- **No `FAQPage` on `/business`.** Its questions are not shown on the page, and a search engine wants an FAQ's questions
  on the page it describes.
- **No `sameAs` for a profile that does not exist, or that says something untrue.** It names the code on GitHub. The LinkedIn
  page (`https://www.linkedin.com/company/purseragent`) waits until its words are corrected (see below): the site must not
  vouch for them. Add it, a Crunchbase or another profile to `PROFILES` in
  `src/redesign/seoHead.ts` once it is live (see below).
- The changes touch only tags in each page's `<head>`: every inline script and style, and so every page's CSP hash, is
  unchanged (`test/seo.test.ts` recomputes them).

## The IndexNow key is public

IndexNow proves that a site owns its host by serving a key at `/<key>.txt` for anyone to read. The key grants nothing
but the right to say "these URLs on purseragent.com changed", so it is committed: the file in this folder whose name is
32 hex digits and `.txt` is the key file itself (its name and its one line are the key). The bundle carries it and the
Worker serves it at the host's root. To change the key, replace that file (one file only) and deploy.

## What the owner does by hand

| Step | Why | How |
| --- | --- | --- |
| Deploy, then run `npm run indexnow` | Bing (and so ChatGPT and Copilot), Yandex, Seznam and Naver are told the pages changed, instead of waiting for a crawl | After `npm run relay:deploy`, check that `https://purseragent.com/<key>.txt` shows the key, then run `npm run indexnow` (`--dry-run` prints the request first). An answer of 200 or 202 means received. Run it again after any deploy that changes pages. |
| Bing Webmaster Tools | Bing's index feeds ChatGPT search and Copilot | At bing.com/webmasters, "Import from Google Search Console": the domain and the sitemap come over. Check "URL inspection" for `/home` and `/nl`. |
| Google Search Console | See which queries show Purser | Already set up. Submit the sitemap again after this deploy; ask for indexing of `/home`, `/nl` and `/press` under "URL inspection". |
| One name everywhere: **Purser AI** | "Purser" alone is a ship's officer; the same name and the same link on every profile tell engines the profiles are one entity | Use "Purser AI" and `https://purseragent.com` on every profile below, the GitHub repository's description and website field, the hackathon pages, the YouTube video's description and slides. |
| LinkedIn company page | A profile engines and assistants trust | The page exists; the site does not name it yet. Set its website to `https://purseragent.com`, change "Finalist" to the three awards, and take out any line that says nothing is paid without Face ID: within the limit an agent pays by itself. Then add its URL to `PROFILES` in `src/redesign/seoHead.ts`. |
| Crunchbase and Dealroom profiles | Assistants read them for "who makes …" questions | The same name, website, description and founder; link `/press` for the awards. Add each URL to `sameAs` once it is live. |
| GitHub profile README | The repository already ranks for `purseragent.com`; the owner's profile is the founder's page | A profile README that says "Founder of Purser AI (purseragent.com)" and links `/press`. |
| Backlinks from the award and hackathon pages | A link from airwallex.com is the strongest signal the site can get | Ask Airwallex to link `purseragent.com` from the winners' post, and the hackathon's project page (Devpost or similar) to link it too, with "Purser AI" as the text. |
| Dutch press and directories | `/nl` needs Dutch links to rank in Dutch | A Dutch startup directory or a Rotterdam Business School news item, linking `/nl`. |

## How to measure

Search Console (and Bing Webmaster Tools, the same way), Performance, filtered by query:

- **Brand:** `purser`, `purser ai`, `purser agent`, `purseragent`, `max geurtsen`. The goal is position 1 for `purser ai` and `purseragent`.
- **Category, English:** `agentic banking`, `ai agents pay invoices`, `ai accounts payable`, `cfo approval ai payments`,
  `passkey payment approval`.
- **Category, Dutch:** `ai crediteurenadministratie`, `ai agents facturen betalen`, `agentic banking nederland`.
- **Pages:** `/nl` should take the Dutch queries' clicks; `/press` the founder's and the awards'.

Answer engines, by hand once a month, the same questions each time, noting whether Purser is named and which page is
cited: "What is Purser AI?", "Who built Purser (purseragent.com)?", "Which tools let AI agents pay supplier invoices
with CFO approval?", and in Dutch "Welke software laat AI-agents leveranciersfacturen betalen met goedkeuring van de
CFO?". Ask ChatGPT (with search), Perplexity, Copilot, Claude and Google (AI Overview).

Keep the results in a dated note next to this page. A figure goes on the site only once a committed record holds it.
