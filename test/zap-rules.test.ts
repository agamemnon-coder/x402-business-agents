// .zap/rules.tsv, the accepted findings of the nightly ZAP baseline (.github/workflows/dast-zap-nightly.yml). ZAP 2.17's
// zap-baseline.py runs through the Automation Framework, which turns each OUTOFSCOPE line into an alert filter with
// `urlRegex: true`; ZAP matches that regex against the WHOLE alert URL (Java's Matcher.matches), not a prefix. A
// prefix pattern such as `^https://…/lab\?run=` therefore filtered nothing, and 10031 on /lab?run=all failed every
// nightly run from the first. Each out-of-scope line is checked here as ZAP reads it: a whole-URL match, on the URL
// it is for, and on no other page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lines = readFileSync(".zap/rules.tsv", "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#"));
const rows = lines.map((l) => l.split("\t"));
const outOfScope = (rule: string) => rows.filter((r) => r[0] === rule && r[1] === "OUTOFSCOPE").map((r) => r[2]!);
/** As ZAP's alert filter matches a URL regex: the whole URL. */
const filtered = (rule: string, url: string) => outOfScope(rule).some((p) => new RegExp(`^(?:${p})$`).test(url));
const KIT11 = "https://kit11.max-31b.workers.dev";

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

  it("puts nothing out of scope for every rule ('*'), and every regex compiles", () => {
    expect(outOfScope("*")).toEqual([]);
    for (const r of rows.filter((x) => x[1] === "OUTOFSCOPE")) expect(() => new RegExp(r[2]!)).not.toThrow();
  });
});
