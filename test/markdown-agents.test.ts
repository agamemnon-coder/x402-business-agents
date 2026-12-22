// Markdown for agents (21 Dec 2026; Cloudflare offers it on the Pro plan only, the site is on Free, so the Worker does
// it): an agent whose Accept header prefers text/markdown gets a public page's content as Markdown, at the page's own
// address and at <path>.md; a browser keeps the HTML. Vary: Accept on both, the HTML page as canonical, the page's
// security headers; no HTML tag in the Markdown, every link absolute; every sitemap page has its variant, linked from
// its head. No network: the Worker's own pageResponse answers.
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS, SITEMAP_URLS, canonicalUrl } from "../src/lib/siteIndex.js";
import { SEO_PAGES } from "../src/lib/seo.js";
import { acceptRanges, markdownPath, prefersMarkdown } from "../src/lib/acceptMarkdown.js";
import { htmlToMarkdown, parseHtml } from "../src/lib/htmlMarkdown.js";
import { markdownResponse, pageResponse, PAGE_HEADERS } from "../worker/src/core.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { tryPage as cloudTryPage } from "../cloud/src/tryPage.js";

const pages = buildPages();
const get = (path: string, accept?: string) => pageResponse(new Request(`${SITE_URL}${path}`, accept ? { headers: { accept } } : {}), pages)!;
/** The Markdown without its code (inline and fenced): code may quote markup, as code. */
const prose = (md: string) => md.replace(/^```\n[\s\S]*?\n```$/gm, "").split("\n").map((l) => l.replace(/(`+)[\s\S]*?\1/g, "")).join("\n");
const links = (md: string) => [...prose(md).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);

describe("the Accept header", () => {
  it("prefers Markdown only when it ranks above HTML, q-values respected", () => {
    const yes = ["text/markdown", "text/markdown, text/html;q=0.9", "text/html;q=0.5, text/markdown", "text/markdown, */*", "text/markdown;q=0.9, text/plain, */*;q=0.1", "TEXT/MARKDOWN", "text/markdown;charset=utf-8"];
    const no = [null, "", "*/*", "text/html", "text/html, text/markdown", "text/markdown, text/html", "text/markdown;q=0.5, text/html;q=0.9", "text/markdown;q=0", "text/*", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "text/markdown;q=oops, text/html;q=0.1", "text/plain"];
    for (const a of yes) expect({ a, md: prefersMarkdown(a) }).toEqual({ a, md: true });
    for (const a of no) expect({ a, md: prefersMarkdown(a) }).toEqual({ a, md: false });
    expect(acceptRanges("text/markdown;q=0.4, garbage, text/html")).toEqual([{ type: "text", sub: "markdown", q: 0.4 }, { type: "text", sub: "html", q: 1 }]);
    expect(markdownPath("/")).toBe("/home.md");
    expect(markdownPath("/agents/sourcing")).toBe("/agents/sourcing.md");
  });
});

describe("the Worker's answer", () => {
  it("gives a browser the HTML, an agent that asks the Markdown, both with Vary: Accept and the same canonical", async () => {
    for (const path of ["/", "/home", "/proof", "/nl", "/agents/sourcing", "/airwallex/calls"]) {
      const html = get(path, "text/html,application/xhtml+xml,*/*;q=0.8"), md = get(path, "text/markdown, text/html;q=0.5");
      const canonical = `<${canonicalUrl(path)}>; rel="canonical"`;
      expect({ path, type: html.headers.get("content-type"), vary: html.headers.get("vary"), link: html.headers.get("link")?.split(", ")[0] }).toEqual({ path, type: "text/html; charset=utf-8", vary: "Accept", link: canonical });
      expect({ path, status: md.status, type: md.headers.get("content-type"), vary: md.headers.get("vary"), link: md.headers.get("link") }).toEqual({ path, status: 200, type: "text/markdown; charset=utf-8", vary: "Accept", link: canonical });
      // The page's security headers, a policy that allows nothing, and never indexed itself (the HTML page is).
      for (const [k, v] of Object.entries(PAGE_HEADERS)) if (k !== "content-type") expect({ path, k, v: md.headers.get(k) }).toEqual({ path, k, v });
      expect(md.headers.get("content-security-policy")).toBe("default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      expect(md.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await md.text()).toBe(pages.markdown![new URL(canonicalUrl(path)).pathname]);
    }
    // No Accept, or */*: the HTML.
    expect(get("/proof").headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(get("/proof", "*/*").headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("answers <path>.md whatever the Accept header, and nothing for a page that is not public", async () => {
    const r = get("/proof.md");
    expect(r.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(r.headers.get("link")).toBe(`<${SITE_URL}/proof>; rel="canonical"`);
    expect(await r.text()).toBe(pages.markdown!["/proof"]);
    expect((await get("/home.md").text()).startsWith(`# ${SEO_PAGES["/home"]!.title}\n`)).toBe(true);
    // The dashboard, a phone page, an API and an unknown .md are never Markdown.
    for (const path of ["/?dashboard", "/approve/P-0001", "/enrol", "/policy", "/api/state"]) {
      const res = pageResponse(new Request(`${SITE_URL}${path}`, { headers: { accept: "text/markdown" } }), pages);
      expect({ path, md: res?.headers.get("content-type") === "text/markdown; charset=utf-8" }).toEqual({ path, md: false });
    }
    for (const path of ["/approve.md", "/inbox.md", "/x.md", "/proof.json.md"]) expect(markdownResponse(new Request(`${SITE_URL}${path}`), pages), path).toBeNull();
    expect(markdownResponse(new Request(`${SITE_URL}/proof.md`, { method: "POST" }), pages)).toBeNull();
  });
});

describe("every public page's Markdown", () => {
  it("exists for every sitemap URL, is linked from the page's head, and starts with its title", async () => {
    expect(Object.keys(pages.markdown!).sort()).toEqual(SITEMAP_URLS.map((u) => new URL(u).pathname).sort());
    for (const u of SITEMAP_URLS) {
      const path = new URL(u).pathname, md = pages.markdown![path]!;
      expect({ path, starts: md.startsWith(`# ${SEO_PAGES[path]!.title}\n`), source: md.includes(`Source: ${u}`), long: md.length > 400 }).toEqual({ path, starts: true, source: true, long: true });
      const h = await get(path).text();
      expect({ path, alt: h.includes(`<link rel="alternate" type="text/markdown" href="${SITE_URL}${markdownPath(path)}" title="This page in Markdown">`) }).toEqual({ path, alt: true });
      expect({ path, status: get(markdownPath(path)).status }).toEqual({ path, status: 200 });
    }
    for (const p of INDEXABLE_PATHS) expect(get(p, "text/markdown").headers.get("content-type"), p).toBe("text/markdown; charset=utf-8");
  });

  it("has no HTML tag, no script or style, no nav or footer chrome, and only absolute links", () => {
    for (const [path, md] of Object.entries(pages.markdown!)) {
      // (A "<" escaped as "\<" is text to a Markdown reader, not a tag.)
      expect({ path, tags: prose(md).match(/(?<!\\)<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/gi) ?? [] }).toEqual({ path, tags: [] });
      expect({ path, script: /addEventListener|function \(|@font-face|:root \{/.test(prose(md)) }).toEqual({ path, script: false });
      // The site's footer ("What's real?" fold, "Running commit") and menu are not in it.
      expect({ path, chrome: /Running commit|Skip to content/.test(md) }).toEqual({ path, chrome: false });
      for (const l of links(md)) expect({ path, l, absolute: /^(https:\/\/|mailto:)/.test(l) }).toEqual({ path, l, absolute: true });
      expect({ path, h1: (md.match(/^# /gm) ?? []).length }).toEqual({ path, h1: 1 });
    }
    // The page's own content is there: Home's heading, /nl's Dutch, /press's awards.
    expect(pages.markdown!["/home"]).toContain("## AI pays your invoices. Your Face ID signs the big ones.");
    expect(pages.markdown!["/nl"]).toContain("Alleen testgeld");
    expect(pages.markdown!["/press"]).toContain("Founder's Award");
    expect(pages.markdown!["/home"]).toContain("Test money only");
    // 21 Dec 2026: /try is Home's demo now, and /try.md leads to /home.md (worker/src/core.ts). The full demo's page, /try/full,
    // is an app, not a text: it names no Markdown twin.
    expect(cloudTryPage("bm9uY2U=", { origin: "https://x.test", rpId: "x.test" })).not.toContain("/try.md");
  });
});

describe("the converter, on the site's own markup", () => {
  it("finds a script's end where it is, also after letters whose small form is longer (review of 22 Dec 2026, finding 44)", () => {
    const md = htmlToMarkdown(`<html><body><main><p>${"İ".repeat(12)}</p><script>x()</script><p>Four</p></main></body></html>`, { url: "https://purseragent.com/" });
    expect(md).toContain("Four");
    expect(md).not.toContain("script");
  });

  it("writes headings, paragraphs, lists, tables, quotes and code, links made absolute, the rest left out", () => {
    const html = `<!doctype html><html><head><title>T &amp; T · Purser</title><meta name="description" content="D &quot;x&quot;"></head><body>
<header><nav><a href="/x">Menu</a></nav></header>
<main><h1>Big <em>one</em></h1><p>A <a href="proof#pf">proof</a>, <a href="/business#pilot">pilot</a>, <a href="https://github.com/x">code</a>, <a href="mailto:a@b.c">mail</a> and <a href="javascript:x()">no</a>; 1 &lt; 2 &amp; <code>&lt;b&gt;</code>.</p>
<script>var x = "<p>no</p>";</script><style>p{}</style><svg><text>drawn</text></svg><button>Press</button><p hidden>hidden</p><span aria-hidden="true">deco</span>
<ul><li><h3>Card</h3><p>Its line</p><ul><li>Sub</li></ul></li><li><b>262</b>checks</li></ul>
<ol><li>One</li><li>Two</li></ol>
<table><tr><th>A</th><th>B</th></tr><tr><td>1 | 2</td><td>x</td></tr></table>
<blockquote><p>Said</p></blockquote><pre>a &lt;b&gt;
c</pre><dl><div><dt>K</dt><dd>V</dd></div></dl>
<details><summary>More</summary><p>Inside</p></details>
<a href="/a">A</a><a href="/b">B</a></main><footer><p>Running commit x</p></footer></body></html>`;
    const md = htmlToMarkdown(html, { url: "https://purseragent.com/agents/sourcing" });
    expect(md).toBe(`# T & T · Purser

D "x"

Source: https://purseragent.com/agents/sourcing

## Big *one*

A [proof](https://purseragent.com/agents/proof#pf), [pilot](https://purseragent.com/business#pilot), [code](https://github.com/x), [mail](mailto:a@b.c) and no; 1 \\< 2 & \`<b>\`.

- **Card** Its line
  - Sub
- **262** checks

1. One
2. Two

| A | B |
| --- | --- |
| 1 \\| 2 | x |

> Said

\`\`\`
a <b>
c
\`\`\`

- **K**: V

**More**

Inside

[A](https://purseragent.com/a) [B](https://purseragent.com/b)
`);
    expect(parseHtml("<p>a<br>b<img src=x></p>").kids).toHaveLength(1);
  });
});
