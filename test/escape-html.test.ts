// Text as text (src/lib/escapeHtml.ts): the five characters, everywhere the Workers serve a page, from one place (28 Dec 2026).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { escapeHtml } from "../src/lib/escapeHtml.js";

describe("text in a page", () => {
  it("cannot open a tag, leave an attribute or end one, and an ampersand comes first", () => {
    expect(escapeHtml(`<img src=x onerror='a("b")'>&lt;`)).toBe("&lt;img src=x onerror=&#39;a(&quot;b&quot;)&#39;&gt;&amp;lt;");
    expect(escapeHtml(null)).toBe("null"); expect(escapeHtml(12)).toBe("12");
  });
  it("no Worker file writes its own again", () => {
    const own = execFileSync("git", ["ls-files", "cloud/src/*.ts", "worker/src/*.ts"], { encoding: "utf8" }).trim().split("\n").filter((f) => !f.endsWith(".gen.ts"))
      .filter((f) => /^(export )?(const|function) (esc|escAttr|escHtml|escapeHtml)\b.*&lt;/m.test(readFileSync(f, "utf8")));
    expect(own).toEqual([]);
  });
});
