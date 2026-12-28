// Purser's pages for Cloudflare's own error screens (worker/src/cfErrors.ts): each kind at its URL, 200, with the token
// Cloudflare requires for that kind exactly once and no other kind's box; self-contained (no script, no request), its one
// style allowed by hash; noindex in the page and in the header, never in the sitemap; the same on every host, the
// workers.dev address included. Through the Worker's entry point, with Cloudflare's runtime stood in for. No network.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CF_BOX_TOKENS, CF_ERROR_PAGES, cfErrorResponse } from "../worker/src/cfErrors.js";
import { SITEMAP_XML, isIndexable } from "../src/lib/siteIndex.js";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));
const ENTRY = "../worker/src/index.js";
const { default: worker } = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(req: Request, env: never): Promise<Response> } };
const env = () => ({ RELAY: { idFromName: (n: string) => n, get: () => ({ fetch: async () => Response.json({ instance: true }) }) }, RELAY_TOKEN: "t".repeat(64) }) as never;

const SITE = "https://purseragent.com";
const EXPECTED: Record<string, string | null> = {
  "5xx": "::CLOUDFLARE_ERROR_500S_BOX::",
  "1xxx": "::CLOUDFLARE_ERROR_1000S_BOX::",
  block: null,
  challenge: "::CAPTCHA_BOX::",
  "under-attack": "::IM_UNDER_ATTACK_BOX::",
};
const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("the Cloudflare error pages", () => {
  it("are the four kinds the owner named, and the non-interactive challenge", () => {
    expect(Object.keys(CF_ERROR_PAGES).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const [k, token] of Object.entries(EXPECTED)) expect(CF_ERROR_PAGES[k]!.token, k).toBe(token);
  });

  it("each answers 200 through the Worker with its own token exactly once, no other box, and the Ray ID once", async () => {
    for (const [k, token] of Object.entries(EXPECTED)) {
      const r = await worker.fetch(new Request(`${SITE}/cf-errors/${k}`), env());
      expect({ k, status: r.status }).toEqual({ k, status: 200 });
      expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
      const html = await r.text();
      for (const box of CF_BOX_TOKENS) expect(count(html, box), `${k} ${box}`).toBe(box === token ? 1 : 0);
      expect(count(html, "::RAY_ID::"), k).toBe(1);
      expect(html).not.toContain("::CLIENT_IP::");
      // Says what happened, that it is test money only, and links Home and /status on the site.
      expect(html).toContain(`<h1>`);
      expect(html).toMatch(/test money only/);
      expect(html).toContain(`href="${SITE}/"`);
      expect(html).toContain(`href="${SITE}/status"`);
    }
  });

  it("are self-contained: no script, no external resource, the inline mark, one style allowed by its SHA-256", async () => {
    for (const k of Object.keys(EXPECTED)) {
      const r = (await cfErrorResponse(new Request(`${SITE}/cf-errors/${k}`)))!;
      const html = await r.text();
      expect(html).not.toMatch(/<script|<link|<img|<iframe|@import|url\(|\son[a-z]+=/i);
      expect(html).toMatch(/<svg [^>]*aria-hidden="true"/);
      const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]!);
      expect(styles).toHaveLength(1);
      const hash = createHash("sha256").update(styles[0]!).digest("base64");
      expect(r.headers.get("content-security-policy")).toBe(`default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`);
      expect(styles[0]).toContain("prefers-color-scheme:dark");
    }
  });

  it("are kept out of every index: noindex in the page and the header, not in the sitemap, not a public page", async () => {
    for (const k of Object.keys(EXPECTED)) {
      const r = (await cfErrorResponse(new Request(`${SITE}/cf-errors/${k}`)))!;
      expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await r.text()).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(isIndexable(`/cf-errors/${k}`)).toBe(false);
    }
    expect(SITEMAP_XML).not.toContain("cf-errors");
  });

  it("are served the same on the workers.dev address, never redirected; HEAD has no body; anything else is not theirs", async () => {
    const old = await worker.fetch(new Request("https://kit11.max-31b.workers.dev/cf-errors/5xx"), env());
    expect([old.status, old.headers.get("location")]).toEqual([200, null]);
    expect(await old.text()).toContain("::CLOUDFLARE_ERROR_500S_BOX::");
    const head = (await cfErrorResponse(new Request(`${SITE}/cf-errors/block`, { method: "HEAD" })))!;
    expect([head.status, await head.text()]).toEqual([200, ""]);
    for (const p of ["/cf-errors/", "/cf-errors/404", "/cf-errors/5xx/", "/cf-errors/__proto__", "/cf-errors/toString", "/cf-errors"]) {
      expect(await cfErrorResponse(new Request(`${SITE}${p}`)), p).toBeNull();
    }
    expect(await cfErrorResponse(new Request(`${SITE}/cf-errors/5xx`, { method: "POST" }))).toBeNull();
  });
});
