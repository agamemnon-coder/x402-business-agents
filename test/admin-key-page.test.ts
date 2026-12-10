// /tools/admin-key (src/ops/adminKeyPage.ts): the owner makes a Purser Cloud platform admin key in his browser, with no
// terminal, and pastes only its public entry into the Worker secret ADMIN_KEYS. The page runs the very text of
// cloud/src/adminKeys.ts adminKeyOf, the function npm run cloud:admin-key runs, so the two cannot drift. Held here: that
// text, run as the page runs it, makes the same key and entry as the CLI's function from the same bytes; an entry it
// makes is one parseAdminKeys accepts and a key it makes signs in at the platform routes (and only for its scopes and
// days); the CLI itself, run as the owner runs it, does the same; the page refuses what the CLI refuses; and the page
// sends nothing, stores nothing and is served under a hash CSP with connect-src 'none'.
import { spawnSync } from "node:child_process";
import { createHash, getRandomValues } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_KEY_MAX_DAYS, ADMIN_SCOPES, adminKeyOf, parseAdminKeys, platformAdmin } from "../cloud/src/adminKeys.js";
import { ADMIN_KEY_DASHBOARD_STEPS, ADMIN_KEY_PATH, adminKeyPage, adminKeyScriptCore } from "../src/ops/adminKeyPage.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

type Made = { key: string; entry: string; expires: string };
/** adminKeyOf exactly as the page has it: its text, run on its own, with nothing of this module around it. */
const pageAdminKeyOf = new Function(`${adminKeyScriptCore()}\nreturn adminKeyOf;`)() as typeof adminKeyOf;
const NOW = new Date("2026-11-08T12:00:00Z");
const bytes = () => getRandomValues(new Uint8Array(32));
const args = (o: { id: string; scopes: string[]; days: number; random: Uint8Array }) => ({ ...o, now: NOW.getTime(), allScopes: ADMIN_SCOPES, maxDays: ADMIN_KEY_MAX_DAYS });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
/** The page's one inline script, found without a regex; a second script tag (any case) is refused. */
const scriptOf = (html: string): string => {
  const lower = html.toLowerCase();
  const open = lower.indexOf("<script>");
  const close = lower.indexOf("</script>", open);
  if (open < 0 || close < 0 || lower.indexOf("<script", open + 1) >= 0) throw new Error("expected exactly one <script> element");
  return html.slice(open + "<script>".length, close);
};

describe("the page's function and the CLI's are one", () => {
  it("the page's script carries adminKeyOf's own text; npm run cloud:admin-key calls newAdminKey, which calls adminKeyOf", () => {
    const script = scriptOf(adminKeyPage());
    expect(script).toContain(adminKeyOf.toString());
    expect(adminKeyScriptCore()).not.toMatch(/\b__[A-Za-z]+\(/);
    expect(readFileSync("cloud/scripts/adminKey.ts", "utf8")).toMatch(/await newAdminKey\(/);
    expect(readFileSync("cloud/src/adminKeys.ts", "utf8")).toMatch(/return adminKeyOf\(\{ id: a\.id, scopes: a\.scopes, days: a\.days, now: a\.now\.getTime\(\), random: secureRandomBytes\(32\),/);
  });

  it("from the same bytes, the page's text and the CLI's function make the same key and the same entry", async () => {
    const random = bytes();
    const a = await pageAdminKeyOf(args({ id: "max-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, random }));
    const b = await adminKeyOf(args({ id: "max-2026q4", scopes: ["tenants", "recovery", "read", "try"], days: 30, random }));
    expect(a).toEqual(b);
    expect(a.key).toMatch(/^pak_max-2026q4_[A-Za-z0-9_-]{43}$/);
    expect(a.entry).toBe(`max-2026q4:${sha(a.key)}:tenants+recovery+read+try:2026-12-08`);
    expect(a.expires).toBe("2026-12-08");
    expect(a.entry).not.toContain(a.key.slice("pak_max-2026q4_".length));
    // The key is the bytes, base64url, nothing else.
    expect(a.key.slice("pak_max-2026q4_".length)).toBe(Buffer.from(random).toString("base64url"));
  });

  it("the page refuses what the CLI refuses: an id that is not a plain name, an unknown scope, no scope, 0 or 91 days, and bytes that are not 32 random ones", async () => {
    const bad: [string, Parameters<typeof args>[0]][] = [
      ["id", { id: "Max!", scopes: ["read"], days: 30, random: bytes() }],
      ["id", { id: "ab", scopes: ["read"], days: 30, random: bytes() }],
      ["scope", { id: "max", scopes: ["root"], days: 30, random: bytes() }],
      ["scope", { id: "max", scopes: [], days: 30, random: bytes() }],
      ["days", { id: "max", scopes: ["read"], days: 0, random: bytes() }],
      ["days", { id: "max", scopes: ["read"], days: ADMIN_KEY_MAX_DAYS + 1, random: bytes() }],
      ["days", { id: "max", scopes: ["read"], days: 1.5, random: bytes() }],
      ["random", { id: "max", scopes: ["read"], days: 30, random: bytes().slice(0, 31) }],
      ["random", { id: "max", scopes: ["read"], days: 30, random: new Uint8Array(32) }],
    ];
    for (const [what, a] of bad) {
      await expect(pageAdminKeyOf(args(a)), what).rejects.toThrow();
      await expect(adminKeyOf(args(a)), what).rejects.toThrow();
    }
  });
});

describe("a key made by the page's text works at Purser Cloud, as one from the CLI", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud(); });
  afterEach(() => { c.close(); });

  it("its entry is accepted by parseAdminKeys, next to others; the key signs in for its scopes only, until its last day", async () => {
    const k: Made = await pageAdminKeyOf(args({ id: "max-ops", scopes: ["read"], days: 2, random: bytes() }));
    const { keys, skipped } = parseAdminKeys(`other:${"a".repeat(64)}:tenants:2027-01-01\n${k.entry}`);
    expect(skipped).toEqual([]);
    expect(keys.map((x) => [x.id, [...x.scopes].join("+"), x.expires])).toEqual([["other", "tenants", "2027-01-01"], ["max-ops", "read", k.expires]]);
    const cfg = { adminKeys: `other:${"a".repeat(64)}:tenants:2027-01-01\n${k.entry}`, adminTokenSha256: "" };
    const bearer = (t: string) => `Bearer ${t}`;
    expect(await platformAdmin(cfg, bearer(k.key), "GET /v1/admin/companies", NOW)).toEqual({ ok: true, id: "max-ops" });
    expect(await platformAdmin(cfg, bearer(k.key), "POST /v1/admin/tenants", NOW)).toMatchObject({ ok: false, status: 403, id: "max-ops" });
    expect(await platformAdmin(cfg, bearer(`${k.key.slice(0, -1)}${k.key.endsWith("A") ? "B" : "A"}`), "GET /v1/admin/companies", NOW)).toMatchObject({ ok: false, status: 401 });
    expect(await platformAdmin(cfg, bearer(k.key), "GET /v1/admin/companies", at(3))).toMatchObject({ ok: false, status: 401, why: expect.stringMatching(/expired/) });
    // And through the Worker's own handler: the platform route answers it.
    const made = await pageAdminKeyOf({ ...args({ id: "max-ops", scopes: ["read", "tenants"], days: 30, random: bytes() }), now: c.clock.now.getTime() });
    c.env.adminKeys = made.entry;
    expect((await c.req("GET", "/v1/admin/companies", { key: made.key })).status).toBe(200);
    expect((await c.req("POST", "/v1/admin/tenants", { key: made.key, body: { slug: "acme", name: "Acme", owner: { display_name: "Owner" } } })).status).toBe(201);
  });

  it("npm run cloud:admin-key, run as the owner would: its printed entry parses and its printed key signs in", async () => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "cloud/scripts/adminKey.ts", "--id", "max-cli", "--scopes", "tenants,read", "--days", "30"], { encoding: "utf8", timeout: 60_000 });
    expect(r.status, r.stderr).toBe(0);
    const key = /^ {2}(pak_max-cli_[A-Za-z0-9_-]{43})$/m.exec(r.stdout)?.[1];
    const entry = /^ {2}(max-cli:[0-9a-f]{64}:tenants\+read:\d{4}-\d{2}-\d{2})$/m.exec(r.stdout)?.[1];
    expect(key && entry, r.stdout).toBeTruthy();
    expect(entry).toBe(`max-cli:${sha(key!)}:tenants+read:${entry!.slice(-10)}`);
    expect(parseAdminKeys(entry).keys.map((x) => x.id)).toEqual(["max-cli"]);
    expect(await platformAdmin({ adminKeys: entry!, adminTokenSha256: "" }, `Bearer ${key}`, "GET /v1/admin/companies", new Date())).toEqual({ ok: true, id: "max-cli" });
  }, 60_000);
});

describe("/tools/admin-key, the page", () => {
  it("is served at /tools/admin-key under its own hash CSP that allows no connection, not indexed, with no inline handler", async () => {
    const { ADMIN_KEY_CSP, ADMIN_KEY_PAGE } = await import("../src/servers/dashboard.js");
    const { pageResponse } = await import("../worker/src/core.js");
    const script = scriptOf(ADMIN_KEY_PAGE);
    expect(ADMIN_KEY_CSP).toContain(`script-src 'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`);
    expect(ADMIN_KEY_CSP).toMatch(/(^|; )default-src 'none'(;|$)/);
    expect(ADMIN_KEY_CSP).toContain("connect-src 'none'");
    expect(ADMIN_KEY_CSP).toContain("form-action 'none'");
    expect(ADMIN_KEY_CSP).not.toMatch(/unsafe-inline|unsafe-eval|https?:|\*/);
    expect(ADMIN_KEY_PAGE).not.toMatch(/\son[a-z]+=/i);
    const pages = { adminKey: ADMIN_KEY_PAGE, csp: { adminKey: ADMIN_KEY_CSP } } as unknown as Parameters<typeof pageResponse>[1];
    const r = pageResponse(new Request(`https://kit11.example${ADMIN_KEY_PATH}`), pages);
    expect(r?.status).toBe(200);
    expect(r?.headers.get("content-security-policy")).toBe(ADMIN_KEY_CSP);
    expect(r?.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(r?.headers.get("cache-control")).toBe("no-store");
    expect(await r!.text()).toBe(ADMIN_KEY_PAGE);
  }, 30_000);

  it("sends nothing and keeps nothing: no form, no fetch, no storage, no URL; the bytes from crypto.getRandomValues; the key wiped on leaving", () => {
    const html = adminKeyPage();
    const script = scriptOf(html);
    expect(html).not.toMatch(/<form\b/i);
    expect(script).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|location\.|history\.|Math\.random/);
    expect(script).toContain("crypto.getRandomValues(new Uint8Array(32))");
    expect(script).toContain('window.addEventListener("pagehide", wipeKey);');
    expect(script).toMatch(/function wipeKey\(\) \{\n\s*if \(made\) \{ made\.random\.fill\(0\); made = null; \}\n\s*\$\("k-key"\)\.textContent = "";/);
    // The key's box starts empty and hidden; no key or entry is in the page as served.
    expect(html).toContain('<code class="value" id="k-key"></code>');
    expect(html).not.toMatch(/pak_[a-z0-9-]+_[A-Za-z0-9_-]{43}/);
  });

  it("offers the CLI's choices (each scope, 1 to 90 days, 30 by default) and the dashboard's steps", () => {
    const html = adminKeyPage();
    for (const s of ADMIN_SCOPES) expect(html).toContain(`<input type="checkbox" id="k-scope-${s}" value="${s}">`);
    expect(html).toContain(`<input type="number" id="k-days" min="1" max="${ADMIN_KEY_MAX_DAYS}" step="1" value="30"`);
    const steps = ADMIN_KEY_DASHBOARD_STEPS.join(" ");
    for (const w of ["Workers & Pages", "purser-cloud", "Settings", "Variables and Secrets", "ADMIN_KEYS", "Type Secret", "one per line", "Deploy"]) expect(steps).toContain(w);
    expect(html).toContain("Workers &amp; Pages");
  });
});
