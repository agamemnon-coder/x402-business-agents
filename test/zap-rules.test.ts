// .zap/rules.tsv, the accepted findings of the nightly ZAP baseline (.github/workflows/dast-zap-nightly.yml). ZAP 2.17's
// zap-baseline.py runs through the Automation Framework, which turns each OUTOFSCOPE line into an alert filter with
// `urlRegex: true`; ZAP matches that regex against the WHOLE alert URL (Java's Matcher.matches), not a prefix. A
// prefix pattern therefore filtered nothing and failed every nightly run from the first. Each out-of-scope line is checked here as ZAP reads it: a whole-URL match, on the URL
// it is for, and on no other page.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";
import { buildPages } from "../src/relay/assets.js";
import { tryPageResponse } from "../cloud/src/tryPage.js";
import { pilotFivePageResponse } from "../cloud/src/try/pilotFivePage.js";
import { pageResponse } from "../worker/src/core.js";
import { REPORT_TO, withBaseline } from "../cloud/src/baseHeaders.js";
import { ORIGIN, testCloud } from "./support/cloud.js";

const lines = readFileSync(".zap/rules.tsv", "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#"));
const rows = lines.map((l) => l.split("\t"));
const outOfScope = (rule: string) => rows.filter((r) => r[0] === rule && r[1] === "OUTOFSCOPE").map((r) => r[2]!);
/** As ZAP's alert filter matches a URL regex: the whole URL. */
const filtered = (rule: string, url: string) => outOfScope(rule).some((p) => new RegExp(`^(?:${p})$`).test(url));
// The kit11 Worker as the nightly scan reads it: on its public address (its workers.dev address answers 301 since 21 Dec 2026).
const KIT11 = "https://purseragent.com";

describe("the nightly ZAP rules file", () => {
  it("has a rule id, a level and a description or URL regex on every line, tab-separated", () => {
    for (const r of rows) {
      expect(r, r.join("|")).toHaveLength(3);
      expect(r[0]).toMatch(/^\d+$/);
      expect(["IGNORE", "OUTOFSCOPE", "WARN", "FAIL", "INFO"]).toContain(r[1]);
    }
  });

  const pilot = (query: string) => pilotFivePageResponse(new URL(`${KIT11}/pilot${query}`), { rpId: "purseragent.com", tryIt: {}, sql: null as never }, async () => true, async () => null);
  const tryFull = (query: string) => tryPageResponse(new Request(KIT11), new URL(`${KIT11}/try/full${query}`), { origin: KIT11, rpId: "purseragent.com" } as never);
  // A long word: the trial page holds random letters of its own (its bot check), and two of them turn up by chance.
  const HOSTILE = ['zqhostile9"onload=zqhostile9', "zqhostile9'><script>zqhostile9</script>", "robzqhostile9", "NLzqhostile9", "nl zqhostile9"];
  /** Every parameter a public page's link or form sends, and one that no page knows. */
  const PARAMS = ["lang", "ref", "run", "v", "tour", "present", "signin", "scenario", "bank", "amount", "iban", "payee_name", "invoice_no", "issue_date", "due_date", "note", "q", "zqhostile9"];

  it("10031 (a visitor's words in an attribute): ignored in ZAP; in code no public page gives back anything a visitor sends", async () => {
    expect(rows.find((r) => r[0] === "10031")?.[1]).toBe("IGNORE");
    const pages = buildPages() as never;
    let read = 0;
    for (const bad of HOSTILE) {
      const q = `?${PARAMS.map((k) => `${k}=${encodeURIComponent(bad)}`).join("&")}`;
      for (const path of [...INDEXABLE_PATHS, "/lab", "/offline", "/enrol", "/policy"]) {
        const res = pageResponse(new Request(`${KIT11}${path}${q}`), pages);
        if (!res || res.status !== 200) continue;
        read++;
        expect(await res.text(), `${path} ${bad}`).not.toContain("zqhostile9");
      }
      for (const res of [(await pilot(q))!, tryFull(q)]) {
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html, bad).toContain('<html lang="en"');
        expect(html, bad).not.toContain("zqhostile9");
      }
    }
    expect(read).toBeGreaterThan(20 * HOSTILE.length);
    for (const res of [(await pilot("?lang=nl"))!, tryFull("?lang=nl")]) expect(await res.text()).toContain('<html lang="nl"');
  }, 60_000);

  it("10096 (a number like a time): ignored in ZAP; every such number of the public pages is an amount in cents", async () => {
    expect(rows.find((r) => r[0] === "10096")?.[1]).toBe("IGNORE");
    const pages = buildPages() as never, like = /(?<![\w.])[12]\d{9}(?![\w.])/g;
    const text = async (p: string) => { const r = pageResponse(new Request(`${KIT11}${p}`), pages); return r?.status === 200 ? r.text() : ""; };
    const cents = new Set((await text("/t0-readback.json")).match(like) ?? []);
    expect(cents.size).toBeGreaterThan(0);
    const found: Record<string, string[]> = {};
    // /books carries each ledger account's total, in cents, under the account's five-digit number.
    const ledger = (t: string) => t.replace(/"\d{5}":-?\d+/g, "");
    for (const p of INDEXABLE_PATHS) { const n = (ledger(await text(p)).match(like) ?? []).filter((x) => !cents.has(x)); if (n.length) found[p] = [...new Set(n)]; }
    expect(found).toEqual({});
  }, 60_000);

  it("10050 (retrieved from cache): ignored in ZAP; in code only files named by their own bytes are kept, and the portal's pages never", async () => {
    expect(rows.find((r) => r[0] === "10050")?.[1]).toBe("IGNORE");
    const c = testCloud(), get = (p: string) => c.fetch(`${ORIGIN}${p}`);
    const home = await get("/"), html = await home.text();
    expect(home.headers.get("cache-control")).toBe("no-store");
    const files = [...new Set(html.match(/\/assets\/portal\/[\w.-]+/g) ?? [])];
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) {
      expect(f).toMatch(/\b[0-9a-f]{12}\.[a-z0-9]+$/);
      const res = await get(f);
      expect([f, res.status, res.headers.get("cache-control")]).toEqual([f, 200, "public, max-age=31536000, immutable"]);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });

  it("10055 (report-uri next to report-to): ignored in ZAP; in code both are sent and the policy itself has no hole", async () => {
    expect(rows.find((r) => r[0] === "10055")?.[1]).toBe("IGNORE");
    for (const res of [(await pilot(""))!, (await pilot("?lang=nl"))!, tryFull(""), pageResponse(new Request(`${KIT11}/rob`), buildPages() as never)!]) {
      const csp = withBaseline(res).headers.get("content-security-policy") ?? "";
      expect(csp).toMatch(/default-src 'none'/);
      expect(csp).toMatch(/base-uri 'none'/);
      expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|(?:^|[\s;])(?:\*|https?:)(?=[\s;]|$)/);
    }
    expect(REPORT_TO).toMatch(/report-uri \S+; report-to \S+/);
  });

  it("10202 (an anonymous form whose endpoint refuses any other Origin): only the /business page", () => {
    expect(filtered("10202", `${KIT11}/business`)).toBe(true);
    expect(filtered("10202", `${KIT11}/business?ref=x`)).toBe(true);
    expect(filtered("10202", `${KIT11}/businessplan`)).toBe(false);
    expect(filtered("10202", `${KIT11}/enrol`)).toBe(false);
    expect(filtered("10202", `${KIT11}/api/pilot-request`)).toBe(false);
    expect(filtered("10202", `https://purser-try.max-31b.workers.dev/business`)).toBe(false);
  });

  it("10063 (Permissions-Policy on a script file): only the relay's script files", () => {
    expect(filtered("10063", `${KIT11}/assets/approve.js`)).toBe(true);
    expect(filtered("10063", `${KIT11}/`)).toBe(false);
    expect(filtered("10063", `${KIT11}/assets/approve.js?x=<b>`)).toBe(false);
  });

  // 15 Dec 2026 (issue #668): an OUTOFSCOPE filter removed every 10098 instance, yet zap-baseline.py still counted
  // "WARN-NEW [10098] x 0" and failed the nightly. The rule is IGNORE now; where * may appear is pinned here in code.
  it("10098 (ACAO *): ignored in ZAP, and in code only on the public agent files and the x402 API, never with credentials", async () => {
    expect(rows.find((r) => r[0] === "10098")?.[1]).toBe("IGNORE");
    const pages = buildPages();
    const acao = (p: string) => pageResponse(new Request(`${KIT11}${p}`), pages)?.headers.get("access-control-allow-origin") ?? null;
    for (const p of ["/.well-known/agent-card.json", "/.well-known/agent.json", "/pilot.json", "/facts.json", "/for-agents/fit?bank=airwallex", "/for-agents/simulate", "/.well-known/api-catalog", "/auth.md", "/.well-known/ai-catalog.json"]) expect(acao(p), p).toBe("*");
    for (const p of ["/", "/business", "/for-agents", "/proof", "/policy", "/proof.json", "/receipt-sample.json", "/llms.txt", "/llms-full.txt", "/assets/approve.js"]) expect(acao(p), p).toBeNull();
    // Only three files in the Worker set the header (agentCommerce.ts: the public x402 discovery files), and none sends credentials with it (so no cookie rides a cross-origin read).
    const worker = readdirSync("worker/src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    const setters = worker.filter((f) => /access-control-allow-origin/i.test(readFileSync(join("worker/src", f), "utf8"))).sort();
    expect(setters).toEqual(["agentCommerce.ts", "core.ts", "x402.ts"]);
    for (const f of worker) expect(readFileSync(join("worker/src", f), "utf8"), f).not.toMatch(/access-control-allow-credentials/i);
    // In core.ts the header is in ANY_ORIGIN alone: the agent guide's json() (the AI Catalog too), the API catalog and /auth.md spread it.
    expect(readFileSync("worker/src/core.ts", "utf8").match(/access-control-allow-origin/gi)).toHaveLength(1);
  });

  it("10112 (session identified): ignored in ZAP; in code the token is the public demo one and the sign-in cookie is locked down", () => {
    expect(rows.find((r) => r[0] === "10112")?.[1]).toBe("IGNORE");
    expect(readFileSync("src/redesign/agentFiles.ts", "utf8")).toMatch(/token: DEMO_CONNECTOR_TOKEN/);
    expect(readFileSync("src/ui/more.ts", "utf8")).toContain('DEMO_CONNECTOR_TOKEN = "purser-demo-read-only"');
    const signin = readFileSync("worker/src/pilotSignin.ts", "utf8");
    expect(signin).toContain("Path=/; Max-Age=${maxAgeS}; HttpOnly; Secure; SameSite=Lax");
    expect([...signin.matchAll(/_COOKIE = "([^"]+)"/g)].map((m) => m[1]!.startsWith("__Host-"))).toEqual([true, true]);
  });

  // The one outside script (a visit counter) left the pages; since 1 Jan 2027 ZAP looks for one again.
  it("10017 and 90003 (a script from another host, without an integrity hash): looked for, and none on any public page", () => {
    for (const id of ["10017", "90003"]) expect(rows.filter((r) => r[0] === id), id).toEqual([]);
    const pages = buildPages() as never;
    for (const path of INDEXABLE_PATHS) {
      const res = pageResponse(new Request(`${KIT11}${path}`), pages);
      if (!res) continue;
      const csp = res.headers.get("content-security-policy") ?? "";
      const hosts = (/script-src ([^;]*)/.exec(csp)?.[1] ?? "").split(" ").filter((x) => /^https?:|^\*|^wss?:/.test(x));
      expect(hosts, path).toEqual([]);
    }
  });

  it("puts nothing out of scope for every rule ('*'), and every regex compiles", () => {
    expect(outOfScope("*")).toEqual([]);
    for (const r of rows.filter((x) => x[1] === "OUTOFSCOPE")) expect(() => new RegExp(r[2]!)).not.toThrow();
  });
});
