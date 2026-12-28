// .zap/rules.tsv, the accepted findings of the nightly ZAP baseline (.github/workflows/dast-zap-nightly.yml). ZAP 2.17's
// zap-baseline.py runs through the Automation Framework, which turns each OUTOFSCOPE line into an alert filter with
// `urlRegex: true`; ZAP matches that regex against the WHOLE alert URL (Java's Matcher.matches), not a prefix. A
// prefix pattern such as `^https://…/lab\?run=` therefore filtered nothing, and 10031 on /lab?run=all failed every
// nightly run from the first. Each out-of-scope line is checked here as ZAP reads it: a whole-URL match, on the URL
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

  it("10031 (a fixed id=\"all\" link, the parameter not reflected): only /lab?run=…, as the whole URL", () => {
    expect(filtered("10031", `${KIT11}/lab?run=all`)).toBe(true);
    expect(filtered("10031", `${KIT11}/lab?run=billing`)).toBe(true);
    expect(filtered("10031", `${KIT11}/lab`)).toBe(false);
    expect(filtered("10031", `${KIT11}/try?run=all`)).toBe(false);
    expect(filtered("10031", `https://purser-try.max-31b.workers.dev/lab?run=all`)).toBe(false);
  });

  // 24 Dec 2026 (issue #728): ZAP sees lang=nl in the address and <html lang="nl"> in the page.
  it("10031 on /pilot?lang=nl: that one address; any other value of lang gives the English page and is not in it", async () => {
    expect(filtered("10031", `${KIT11}/pilot?lang=nl`)).toBe(true);
    for (const u of ["/pilot", "/pilot?lang=en", "/pilot?lang=nl&x=1", "/pilot?lang=nl%22", "/pilot?signin=failed&lang=nl"]) expect(filtered("10031", KIT11 + u), u).toBe(false);
    // A long word: the page holds random letters of its own (its bot check), and two of them turn up by chance.
    const html = async (lang: string) => {
      const r = await pilotFivePageResponse(new URL(`${KIT11}/pilot?lang=${encodeURIComponent(lang)}`), { rpId: "purseragent.com", tryIt: {}, sql: null as never }, async () => true, async () => null);
      expect(r?.status).toBe(200);
      return r!.text();
    };
    expect(await html("nl")).toContain('<html lang="nl"');
    for (const bad of ['zqhostile"onload=zqhostile1', "zqhostile'><script>zqhostile2</script>", "NLzqhostile3", "nl zqhostile4", "zqhostile5"]) {
      const page = await html(bad);
      expect(page, bad).toContain('<html lang="en"');
      expect(page, bad).not.toContain("zqhostile");
    }
  });

  it("10031 on /try/full?lang=nl: the same, that one address", async () => {
    expect(filtered("10031", `${KIT11}/try/full?lang=nl`)).toBe(true);
    for (const u of ["/try/full", "/try/full?lang=en", "/try/full?lang=nl&x=1", "/try/full?lang=nl%22", "/try/fuller?lang=nl"]) expect(filtered("10031", KIT11 + u), u).toBe(false);
    const html = (lang: string) => tryPageResponse(new Request(KIT11), new URL(`${KIT11}/try/full?lang=${encodeURIComponent(lang)}`), { origin: KIT11, rpId: "purseragent.com" } as never).text();
    expect(await html("nl")).toContain('<html lang="nl"');
    for (const bad of ['zqhostile9"onload=zqhostile9', "zqhostile9'><script>zqhostile9</script>", "NLzqhostile9", "nl zqhostile9"]) {
      const page = await html(bad);
      expect(page, bad).toContain('<html lang="en"');
      expect(page, bad).not.toContain("zqhostile9");
    }
  });

  const pilot = (query: string) => pilotFivePageResponse(new URL(`${KIT11}/pilot${query}`), { rpId: "purseragent.com", tryIt: {}, sql: null as never }, async () => true, async () => null);
  const tryFull = (query: string) => tryPageResponse(new Request(KIT11), new URL(`${KIT11}/try/full${query}`), { origin: KIT11, rpId: "purseragent.com" } as never);
  const HOSTILE = ['zqhostile9"onload=zqhostile9', "zqhostile9'><script>zqhostile9</script>", "robzqhostile9"];

  it("10031 on /rob?… and /pilot?ref=rob: those addresses, and nothing sent to either page is in it", async () => {
    for (const u of ["/rob?amount=3&iban=x", "/rob?note", "/pilot?ref=rob"]) expect(filtered("10031", KIT11 + u), u).toBe(true);
    for (const u of ["/rob", "/robots?x=1", "/pilot?ref=robin", "/pilot?ref=rob&x=1", "/pilot?ref=x"]) expect(filtered("10031", KIT11 + u), u).toBe(false);
    const pages = buildPages() as never;
    for (const bad of HOSTILE) {
      const v = encodeURIComponent(bad);
      const rob = pageResponse(new Request(`${KIT11}/rob?amount=${v}&iban=${v}&payee_name=${v}&${v}=1`), pages);
      expect(rob?.status).toBe(200);
      expect(await rob!.text(), bad).not.toContain("zqhostile9");
      expect(await (await pilot(`?ref=${v}`))!.text(), bad).not.toContain("zqhostile9");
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

  it("10017 and 90003 (a script from another host, without an integrity hash): none, on any public page", () => {
    for (const id of ["10017", "90003"]) expect(rows.find((r) => r[0] === id)?.[1], id).toBe("IGNORE");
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
