// The free invoice check as the site serves it (/check, /nl/factuur-check): it can send nothing, writes only text, is not
// counted, says only what it does, and its worker is the product's own checks without a model or a schema library.
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { CHECK_WORKER_PATH, PDFJS_PATH, checkWorkerCsp } from "../src/check/bundlePaths.js";
import { NOTHING } from "../src/check/words.js";
import { INVOICE_CHECK_JS } from "../src/redesign/invoiceCheckJs.js";
import { CHECK_TEXT } from "../src/redesign/invoiceCheckText.js";
import { pageResponse } from "../worker/src/core.js";
import { isTryEngineRequest } from "../worker/src/tryEngine.js";
import { countsPageView } from "../worker/src/webAnalytics.js";

const pages = await buildPages();
const get = (path: string) => pageResponse(new Request(`https://purseragent.com${path}`), pages, { webAnalyticsToken: "a".repeat(32) })!;

describe.each([["nl", "/nl/factuur-check"], ["en", "/check"]] as const)("%s: %s", (lang, path) => {
  it("is served, may start its worker and may connect to nothing", async () => {
    const r = get(path), csp = r.headers.get("content-security-policy")!, html = await r.text();
    expect(r.status).toBe(200);
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toMatch(/https?:|unsafe/);
    expect(html).toContain(`<html lang="${lang}"`);
    expect(countsPageView(path)).toBe(false);
    expect(html).not.toContain("cloudflareinsights");
  });
  it("its questions are on the page and in its data; the app is free", async () => {
    const html = await get(path).text(), ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as Record<string, unknown>[];
    const app = ld.find((n) => n["@type"] === "WebApplication")!, faq = ld.find((n) => n["@type"] === "FAQPage")!;
    expect(app).toMatchObject({ isAccessibleForFree: true, offers: { price: "0" }, inLanguage: lang });
    expect((faq.mainEntity as { name: string }[]).map((q) => q.name)).toEqual(CHECK_TEXT[lang].faq.items.map(([q]) => q));
    for (const q of faq.mainEntity as { name: string }[]) expect(html).toContain(`<dt>${q.name}</dt>`);
  });
  it("says what it can not see and never that an invoice is safe", () => {
    const all = JSON.stringify(CHECK_TEXT[lang]);
    expect(CHECK_TEXT[lang].nothing).toBe(NOTHING[lang]);
    expect(all).toMatch(lang === "nl" ? /gehackte mailbox/ : /hacked mailbox/);
    expect(all).not.toMatch(/\b(veilig|betrouwbaar|safe|genuine|trustworthy)\b/i);
  });
});

describe("the page's script and its worker", () => {
  it("the script writes text only and has no way to send", () => {
    expect(INVOICE_CHECK_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|cookie/);
    expect(() => new Function(INVOICE_CHECK_JS)).not.toThrow();
  });
  it("the worker is served with a policy of its own and stays small", async () => {
    const r = get(CHECK_WORKER_PATH), js = await r.text();
    expect(r.headers.get("content-type")).toContain("javascript");
    expect(r.headers.get("content-security-policy")).toBe(checkWorkerCsp("https://purseragent.com"));
    expect(checkWorkerCsp("https://purseragent.com")).toContain("connect-src 'none'");
    expect(js.length).toBeLessThan(500_000);
    expect(js).not.toMatch(/ZodError|XMLHttpRequest|sendBeacon|WebSocket/);
    expect([...js.matchAll(/\bimport\(([^)]*)\)/g)]).toHaveLength(1);
  });
  it("pdf.js comes from this site, passed on from Purser Cloud", () => {
    expect(isTryEngineRequest("GET", PDFJS_PATH)).toBe(true);
    expect(isTryEngineRequest("POST", PDFJS_PATH)).toBe(false);
  });
});
